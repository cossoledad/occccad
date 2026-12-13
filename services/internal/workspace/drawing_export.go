package workspace

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
)

func (s *Service) DrawingForExport(ctx context.Context, id, revision, actor string) (DrawingModel, error) {
	var doc drawingDocument
	if revision == "" {
		return doc.Drawing, ErrValidation
	}
	snap, err := s.ReadModelSnapshot(ctx, id, revision)
	if err != nil {
		return doc.Drawing, err
	}
	if snap.DocumentType != "DRAWING" {
		return doc.Drawing, ErrValidation
	}
	if err = json.Unmarshal(snap.Model, &doc); err != nil {
		return doc.Drawing, err
	}
	return doc.Drawing, s.requireDrawingSource(ctx, actor, doc.Drawing)
}

func (s *Service) DrawingExport(ctx context.Context, id, revision, format, actor string) ([]byte, string, error) {
	m, err := s.DrawingForExport(ctx, id, revision, actor)
	if err != nil {
		return nil, "", err
	}
	projections := map[string]*PartProjection{}
	if len(m.Views) > 0 {
		source := m.Views[0]
		snap, err := s.ReadModelSnapshot(ctx, source.PartID, source.RevisionID)
		if err != nil {
			return nil, "", err
		}
		for _, v := range m.Views {
			if projections[v.Direction] != nil {
				continue
			}
			proj, err := s.drawingProjection(ctx, snap, v.Direction)
			if err != nil {
				return nil, "", err
			}
			projections[v.Direction] = proj
		}
	}
	return renderDrawing(ctx, m, format, projections)
}

// Export into the sheet's model space. The local coordinates stay intact
// until after dimension layout so values are independent of view scale.
type sheetTransform struct {
	sheet DrawingSheet
	view  DrawingView
}

func (t sheetTransform) point(p SketchPoint2) SketchPoint2 {
	v, s := t.view, t.sheet
	return SketchPoint2{s.Center.X + (v.Position.X+(p.X-v.Origin.X)*v.Scale)/s.Scale, s.Center.Y + (v.Position.Y+(p.Y-v.Origin.Y)*v.Scale)/s.Scale}
}
func (t sheetTransform) entity(e DrawingEntity) DrawingEntity {
	convert := func(p *SketchPoint2) *SketchPoint2 {
		if p == nil {
			return nil
		}
		q := t.point(*p)
		return &q
	}
	e.Center, e.Start, e.End, e.Point = convert(e.Center), convert(e.Start), convert(e.End), convert(e.Point)
	e.Radius *= t.view.Scale / t.sheet.Scale
	return e
}
func emitProjections(ctx context.Context, w drawingWriter, m DrawingModel, projections map[string]*PartProjection) error {
	for _, layer := range []DrawingLayer{{Name: "投影虚线", Color: "#63788e", Width: .25, Dashed: true}, {Name: "投影轮廓", Color: "#20364c", Width: .5}} {
		if err := w.layer(layer); err != nil {
			return err
		}
		for _, v := range m.Views {
			if layer.Dashed && !v.ShowHidden {
				continue
			}
			t := sheetTransform{m.Sheet, v}
			for _, c := range projections[v.Direction].Curves {
				if c.Hidden != layer.Dashed {
					continue
				}
				if err := ctx.Err(); err != nil {
					return err
				}
				if c.Kind == "POLYLINE" {
					for i := 1; i < len(c.Points); i++ {
						if err := w.entity(t.entity(DrawingEntity{Kind: "LINE", Start: &c.Points[i-1], End: &c.Points[i]})); err != nil {
							return err
						}
					}
				} else if err := w.entity(t.entity(c.entity())); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

type drawingWriter interface {
	layer(DrawingLayer) error
	entity(DrawingEntity) error
	dimension(DrawingDimension, DrawingEntity, dimensionGraphic) error
	finish() ([]byte, error)
}

func renderDrawing(ctx context.Context, m DrawingModel, format string, projections map[string]*PartProjection) ([]byte, string, error) {
	if _, err := m.planarInput(); err != nil {
		return nil, "", err
	}
	var w drawingWriter
	var content string
	switch format {
	case "PDF":
		w = newSheetPDF(m.Sheet)
		content = "application/pdf"
	case "DXF":
		d, err := newSheetDXF(m.Sheet)
		if err != nil {
			return nil, "", err
		}
		w = d
		content = "image/vnd.dxf"
	default:
		return nil, "", fmt.Errorf("%w: drawing export format", ErrValidation)
	}
	if len(m.Views) > 0 {
		for _, v := range m.Views {
			if projections[v.Direction] == nil {
				return nil, "", ErrValidation
			}
		}
		if err := emitProjections(ctx, w, m, projections); err != nil {
			return nil, "", err
		}
	}
	views := append([]DrawingView{}, m.Views...)
	views = append(views, DrawingView{Entities: m.Entities, Dimensions: m.Dimensions, Scale: m.Sheet.Scale, Origin: m.Sheet.Center})
	sources := map[string]map[string]DrawingEntity{}
	for _, v := range views {
		byID := map[string]DrawingEntity{}
		for _, e := range v.Entities {
			byID[e.ID] = e
		}
		sources[v.ID] = byID
	}
	for _, l := range m.Layers {
		if l.Hidden {
			continue
		}
		if err := w.layer(l); err != nil {
			return nil, "", err
		}
		for _, v := range views {
			t := sheetTransform{m.Sheet, v}
			for _, e := range v.Entities {
				if l.ID != e.LayerID {
					continue
				}
				if err := ctx.Err(); err != nil {
					return nil, "", err
				}
				if err := w.entity(t.entity(e)); err != nil {
					return nil, "", err
				}
			}
			for _, d := range v.Dimensions {
				if l.ID != d.LayerID {
					continue
				}
				if err := ctx.Err(); err != nil {
					return nil, "", err
				}
				e, ok := sources[v.ID][d.EntityID]
				if !ok && v.ID != "" {
					e, ok = projections[v.Direction].shapes[d.EntityID]
				}
				if !ok {
					return nil, "", fmt.Errorf("%w: DRAWING_SUPPORT_INVALID", ErrValidation)
				}
				g := dimensionLayout(d, e, v.Scale)
				g.scaled = v.Scale != m.Sheet.Scale
				for i, line := range g.lines {
					g.lines[i] = [2]SketchPoint2{t.point(line[0]), t.point(line[1])}
				}
				g.rim = t.point(g.rim)
				d.Position = t.point(d.Position)
				if err := w.dimension(d, t.entity(e), g); err != nil {
					return nil, "", err
				}
			}
		}
	}
	data, err := w.finish()
	return data, content, err
}

func layerRGB(l DrawingLayer) (int, int, int) {
	n, _ := strconv.ParseUint(l.Color[1:], 16, 24)
	return int(n >> 16), int(n >> 8 & 255), int(n & 255)
}

type dimensionGraphic struct {
	scaled bool
	text   string
	lines  [][2]SketchPoint2
	rim    SketchPoint2
}

// Keep the paper-space line breaks, leaders and text placement in sync with
// dimensionMark in vectors.ts. Geometry and numeric values are in model mm.
func dimensionLayout(d DrawingDimension, e DrawingEntity, scale float64) dimensionGraphic {
	var g dimensionGraphic
	u := 1 / scale
	plus := func(a, b SketchPoint2) SketchPoint2 { return SketchPoint2{a.X + b.X, a.Y + b.Y} }
	minus := func(a, b SketchPoint2) SketchPoint2 { return SketchPoint2{a.X - b.X, a.Y - b.Y} }
	mul := func(a SketchPoint2, k float64) SketchPoint2 { return SketchPoint2{a.X * k, a.Y * k} }
	normal := func(a SketchPoint2) SketchPoint2 { return SketchPoint2{-a.Y, a.X} }
	length := func(a SketchPoint2) float64 { return math.Hypot(a.X, a.Y) }
	unit := func(a SketchPoint2) SketchPoint2 {
		if length(a) == 0 {
			return SketchPoint2{X: 1}
		}
		return mul(a, 1/length(a))
	}
	dot := func(a, b SketchPoint2) float64 { return a.X*b.X + a.Y*b.Y }
	line := func(a, b SketchPoint2) {
		if a != b {
			g.lines = append(g.lines, [2]SketchPoint2{a, b})
		}
	}
	arrow := func(p, dir SketchPoint2) {
		foot := plus(p, mul(dir, 2.65*u))
		v := mul(normal(dir), .52*u)
		line(p, plus(foot, v))
		line(p, minus(foot, v))
	}
	number := func(n float64) string {
		return strings.TrimRight(strings.TrimRight(strconv.FormatFloat(n, 'f', 3, 64), "0"), ".")
	}
	if e.Kind == "LINE" {
		delta := minus(*e.End, *e.Start)
		axis := unit(delta)
		n := normal(axis)
		off := dot(n, minus(d.Position, *e.Start))
		shift := mul(n, off)
		a, b := plus(*e.Start, shift), plus(*e.End, shift)
		size := length(delta)
		g.text = number(size)
		along := dot(minus(d.Position, a), axis)
		gap := u * (1.1*float64(len(g.text)) + 1.1)
		ext := off
		if off != 0 {
			ext += math.Copysign(1.6*u, off)
		}
		for _, p := range []SketchPoint2{*e.Start, *e.End} {
			line(p, plus(p, mul(n, ext)))
		}
		sign, tail := 1., 0.
		if size < 2*gap+6*u {
			sign, tail = -1., 4*u
		}
		arrow(a, mul(axis, sign))
		arrow(b, mul(axis, -sign))
		at := func(v float64) SketchPoint2 { return plus(a, mul(axis, v)) }
		if along-gap > -tail {
			line(at(-tail), at(along-gap))
		}
		if along+gap < size+tail {
			line(at(along+gap), at(size+tail))
		}
	} else {
		dir := unit(minus(d.Position, *e.Center))
		if e.Kind == "ARC" {
			t := math.Mod(math.Atan2(dir.Y, dir.X)-e.StartAngle, 2*math.Pi)
			if t < 0 {
				t += 2 * math.Pi
			}
			if t > e.EndAngle-e.StartAngle {
				a := (e.StartAngle + e.EndAngle) / 2
				dir = SketchPoint2{math.Cos(a), math.Sin(a)}
			}
		}
		g.rim = plus(*e.Center, mul(dir, e.Radius))
		delta := minus(d.Position, g.rim)
		leader := unit(delta)
		arrow(g.rim, leader)
		g.text = "R" + number(e.Radius)
		if d.Kind == "DIAMETER" {
			g.text = "Ø" + number(2*e.Radius)
		}
		gap := u * (1.1*float64(len([]rune(g.text))) + 1)
		if length(delta) > gap {
			line(g.rim, minus(d.Position, mul(leader, gap)))
		}
	}
	return g
}
