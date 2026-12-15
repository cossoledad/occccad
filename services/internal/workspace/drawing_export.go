package workspace

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode"
)

func (s *Service) DrawingForExport(ctx context.Context, id, revision, actor string) (DrawingBook, error) {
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
	if err := doc.Drawing.validate(); err != nil {
		return doc.Drawing, err
	}
	return doc.Drawing, s.requireDrawingSource(ctx, actor, doc.Drawing)
}

func (s *Service) DrawingExport(ctx context.Context, id, revision, format, actor string) ([]byte, string, error) {
	m, err := s.DrawingForExport(ctx, id, revision, actor)
	if err != nil {
		return nil, "", err
	}
	projections, err := s.drawingProjections(ctx, m)
	if err != nil {
		return nil, "", err
	}
	return renderBook(ctx, m, format, projections)
}

func (s *Service) drawingProjections(ctx context.Context, m DrawingBook) (map[string]*PartProjection, error) {
	projections := map[string]*PartProjection{}
	if source := m.source(); source != nil {
		snap, err := s.ReadModelSnapshot(ctx, source.PartID, source.RevisionID)
		if err != nil {
			return nil, err
		}
		for _, page := range m.Sheets {
			for _, v := range page.Views {
				if projections[v.Direction] != nil {
					continue
				}
				proj, err := s.drawingProjection(ctx, snap, v.Direction)
				if err != nil {
					return nil, err
				}
				projections[v.Direction] = proj
			}
		}
	}
	return projections, nil
}

func renderBook(ctx context.Context, b DrawingBook, format string, projections map[string]*PartProjection) ([]byte, string, error) {
	if err := b.validate(); err != nil {
		return nil, "", err
	}
	var pdf *sheetPDF
	var zipData bytes.Buffer
	var archive *zip.Writer
	if format == "DXF" && len(b.Sheets) > 1 {
		archive = zip.NewWriter(&zipData)
	}
	for i, page := range b.Sheets {
		if err := ctx.Err(); err != nil {
			return nil, "", err
		}
		page.Sheet.number, page.Sheet.total = i+1, len(b.Sheets)
		if format == "PDF" {
			if pdf == nil {
				pdf = newSheetPDF(page.Sheet)
			} else {
				pdf.addSheet(page.Sheet)
			}
			if err := emitSheet(ctx, page, pdf, projections); err != nil {
				return nil, "", err
			}
			continue
		}
		data, media, err := renderDrawing(ctx, page, format, projections)
		if err != nil || archive == nil {
			return data, media, err
		}
		// Keep a single, portable filename per sheet. The numeric prefix
		// disambiguates names even if sanitizing them makes them identical.
		name := strings.Map(func(r rune) rune {
			if strings.ContainsRune(`/\:*?"<>|`, r) || unicode.Is(unicode.Cf, r) {
				return '_'
			}
			return r
		}, strings.TrimSpace(page.Name))
		entry, err := archive.Create(fmt.Sprintf("%02d-%s.dxf", i+1, name))
		if err != nil {
			return nil, "", err
		}
		if _, err = entry.Write(data); err != nil {
			return nil, "", err
		}
	}
	if pdf != nil {
		data, err := pdf.finish()
		return data, "application/pdf", err
	}
	if err := archive.Close(); err != nil {
		return nil, "", err
	}
	return zipData.Bytes(), "application/zip", nil
}

// Export into the sheet's model space. The local coordinates stay intact
// until after dimension layout so values are independent of view scale.
type sheetTransform struct {
	sheet DrawingSheet
	view  DrawingView
}

func (t sheetTransform) point(p SketchPoint2) SketchPoint2 {
	v, s := t.view, t.sheet
	sin, cos := math.Sincos(v.Rotation)
	x, y := (p.X-v.Origin.X)*v.Scale, (p.Y-v.Origin.Y)*v.Scale
	return SketchPoint2{s.Center.X + (v.Position.X+x*cos-y*sin)/s.Scale, s.Center.Y + (v.Position.Y+x*sin+y*cos)/s.Scale}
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
	if e.Kind == "ARC" || e.Kind == "ANGLE" {
		e.StartAngle += t.view.Rotation
		e.EndAngle += t.view.Rotation
	}
	e.Radius *= t.view.Scale / t.sheet.Scale
	return e
}
func emitProjections(ctx context.Context, w drawingWriter, m DrawingModel, projections map[string]*PartProjection) error {
	for _, layer := range m.projectionLayers() {
		if layer.Hidden {
			continue
		}
		if err := w.layer(layer); err != nil {
			return err
		}
		for _, v := range m.Views {
			if layer.Dashed && !v.ShowHidden {
				continue
			}
			t := sheetTransform{m.Sheet, v}
			for _, c := range projections[v.Direction].Curves {
				if c.Hidden != layer.Dashed || c.Tangent && !v.ShowTangent {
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
	text(SketchPoint2, string, float64, string, float64) error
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
	if err := emitSheet(ctx, m, w, projections); err != nil {
		return nil, "", err
	}
	data, err := w.finish()
	return data, content, err
}

func emitSheet(ctx context.Context, m DrawingModel, w drawingWriter, projections map[string]*PartProjection) error {
	if len(m.Views) > 0 {
		for _, v := range m.Views {
			if projections[v.Direction] == nil {
				return ErrValidation
			}
		}
		if err := emitProjections(ctx, w, m, projections); err != nil {
			return err
		}
	}
	find := drawingInputs(m.Entities, m.supports(projections))
	omitted := map[string]bool{}
	for _, e := range m.Entities {
		if e.Construction != nil && e.Construction.Detached {
			omitted[e.ID] = true
		}
	}
	for _, l := range m.Links {
		if l.Detached {
			omitted[l.EntityID] = true
		}
	}
	for _, c := range m.Constraints {
		if c.Detached {
			for _, r := range c.References {
				if !projected(r.EntityID) {
					omitted[r.EntityID] = true
				}
			}
		}
	}
	for _, l := range m.Layers {
		if l.Hidden {
			continue
		}
		if err := w.layer(l); err != nil {
			return err
		}
		for _, e := range m.Entities {
			if e.LayerID != l.ID || omitted[e.ID] || e.Construction != nil {
				continue
			}
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := w.entity(e); err != nil {
				return err
			}
		}
		for _, d := range m.Dimensions {
			if len(d.Frozen) > 0 || d.LayerID != l.ID || omitted[d.EntityID] || omitted[d.SecondID] {
				continue
			}
			if err := ctx.Err(); err != nil {
				return err
			}
			a, b := find(d.EntityID), find(d.SecondID)
			e, err := drawingMeasure(d, a, b)
			if err != nil {
				return err
			}
			factor, paper := measurementScale(a, b, m.Sheet.Scale)
			e.Isometric = a.Isometric || a.Construction != nil && a.Construction.ISO
			g := scaledDimensionLayout(d, e, m.Sheet.Scale, factor, paper)
			if d.Kind == "ANGLE" {
				d.Position = g.label
			}
			g.scaled = factor != 1 || paper
			if err := w.dimension(d, e, g); err != nil {
				return err
			}
		}
	}
	for _, l := range m.Layers {
		if l.Hidden {
			continue
		}
		started := false
		for _, e := range m.Entities {
			if e.LayerID != l.ID || omitted[e.ID] || e.Construction == nil {
				continue
			}
			if err := ctx.Err(); err != nil {
				return err
			}
			if !started {
				l.Name += " - Center"
				l.Width = min(l.Width, .25)
				l.CenterLine = true
				l.Dashed = false
				if err := w.layer(l); err != nil {
					return err
				}
				started = true
			}
			for _, stroke := range constructionInk(e, m.Sheet.Scale) {
				if err := w.entity(stroke); err != nil {
					return err
				}
			}
		}
	}
	if err := emitPaper(w, m.Sheet); err != nil {
		return err
	}
	return nil
}

func layerRGB(l DrawingLayer) (int, int, int) {
	n, _ := strconv.ParseUint(l.Color[1:], 16, 24)
	return int(n >> 16), int(n >> 8 & 255), int(n & 255)
}

type dimensionGraphic struct {
	label  SketchPoint2
	scaled bool
	text   string
	lines  [][2]SketchPoint2
	rim    SketchPoint2
}

// Keep the paper-space line breaks, leaders and text placement in sync with
// dimensionMark in vectors.ts. Geometry and numeric values are in model mm.
func measurementScale(a, b DrawingEntity, scale float64) (float64, bool) {
	basis := func(e DrawingEntity) (string, float64) {
		if e.Construction != nil {
			return e.Construction.ViewID, e.Construction.Scale
		}
		if projected(e.ID) {
			id, _ := supportParts(e.ID)
			return id, e.SourceScale
		}
		return "", 0
	}
	va, sa := basis(a)
	vb, sb := basis(b)
	if sa == 0 && sb == 0 {
		return 1, false
	}
	if sa > 0 && (b.ID == "" || sb > 0 && va == vb) {
		return scale / sa, false
	}
	return scale, true
}

func dimensionLayout(d DrawingDimension, e DrawingEntity, scale float64) dimensionGraphic {
	return scaledDimensionLayout(d, e, scale, 1, false)
}
func scaledDimensionLayout(d DrawingDimension, e DrawingEntity, scale, factor float64, paper bool) dimensionGraphic {
	var g dimensionGraphic
	suffix := ""
	if paper {
		suffix = " (P)"
	} else if e.Isometric {
		suffix = " (ISO)"
	}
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
	if e.Kind == "ANGLE" {
		center := *e.Center
		sweep := e.EndAngle - e.StartAngle
		g.text = number(sweep*180/math.Pi) + "°"
		g.text += suffix
		r := math.Max(6*u, length(minus(d.Position, center)))
		at := func(t float64, rad float64) SketchPoint2 {
			return plus(center, SketchPoint2{rad * math.Cos(t), rad * math.Sin(t)})
		}
		mid := e.StartAngle + sweep/2
		g.label = at(mid, r)
		gap := (1.1*float64(len([]rune(g.text))) + 1) * u / r
		outside := gap+3*u/r > sweep/2
		sign := 1.
		if outside {
			sign = -1
			gap = 0
			g.label = at(mid, r+3.5*u)
		}
		for i, t := range []float64{e.StartAngle, e.EndAngle} {
			base := []*SketchPoint2{e.Start, e.End}[i]
			line(*base, at(t, r+1.6*u))
			arrow(at(t, r), mul(SketchPoint2{-math.Sin(t), math.Cos(t)}, sign))
			sign = -sign
		}
		for _, a := range []float64{e.StartAngle, mid + gap} {
			extent := sweep/2 - gap
			count := int(math.Ceil(extent * math.Sqrt(r/(.08*u))))
			count = min(1024, max(1, count))
			for i := 0; i < count; i++ {
				line(at(a+extent*float64(i)/float64(count), r), at(a+extent*float64(i+1)/float64(count), r))
			}
		}
	} else if e.Kind == "LINE" {
		delta := minus(*e.End, *e.Start)
		axis := unit(delta)
		n := normal(axis)
		off := dot(n, minus(d.Position, *e.Start))
		shift := mul(n, off)
		a, b := plus(*e.Start, shift), plus(*e.End, shift)
		size := length(delta)
		g.text = number(size * factor)
		g.text += suffix
		along := dot(minus(d.Position, a), axis)
		gap := u * (1.1*float64(len(g.text)) + 1.1)
		for i, tip := range []SketchPoint2{a, b} {
			from := *e.Start
			if i == 1 {
				from = *e.End
				if e.Point != nil {
					from = *e.Point
				}
			}
			distance := dot(minus(tip, from), n)
			if math.Abs(distance) > 1e-7 {
				line(from, plus(tip, mul(n, math.Copysign(1.6*u, distance))))
			}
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
		g.text = "R" + number(e.Radius*factor)
		if d.Kind == "DIAMETER" {
			g.text = "Ø" + number(2*e.Radius*factor)
		}
		g.text += suffix
		gap := u * (1.1*float64(len([]rune(g.text))) + 1)
		if length(delta) > gap {
			line(g.rim, minus(d.Position, mul(leader, gap)))
		}
	}
	return g
}
