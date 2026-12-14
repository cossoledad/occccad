package workspace

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"math"
	"testing"

	"github.com/yofu/dxf"
	"github.com/yofu/dxf/entity"
	"github.com/yofu/dxf/insunit"
)

func TestDrawingExport(t *testing.T) {
	m := drawingFixture()
	m.Sheet = DrawingSheet{NoFrame: true, Format: "A4", Scale: .5, Portrait: true, Center: SketchPoint2{X: 20}}
	m.Layers[2].Hidden = true
	m.Entities = append(m.Entities,
		DrawingEntity{ID: "hole", LayerID: "outline", Kind: "CIRCLE", Center: &SketchPoint2{X: 13}, Radius: 5},
		DrawingEntity{ID: "curve", LayerID: "detail", Kind: "ARC", Center: &SketchPoint2{Y: 2}, Radius: 6, StartAngle: -math.Pi / 2, EndAngle: math.Pi / 2},
		DrawingEntity{ID: "off", LayerID: "hidden", Kind: "POINT", Point: &SketchPoint2{X: 29}})
	m.Dimensions = append(m.Dimensions, DrawingDimension{ID: "diam", LayerID: "annotation", EntityID: "hole", Kind: "DIAMETER", Position: SketchPoint2{X: 36, Y: 24}})
	pdf, media, err := renderDrawing(t.Context(), m, "PDF", nil)
	if err != nil || media != "application/pdf" || !bytes.HasPrefix(pdf, []byte("%PDF")) || !bytes.Contains(pdf, []byte("595.28 841.89")) {
		t.Fatal(err, media, len(pdf))
	}
	data, media, err := renderDrawing(t.Context(), m, "DXF", nil)
	if err != nil || media != "image/vnd.dxf" {
		t.Fatal(err)
	}
	file, err := dxf.FromReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	if file.Header().InsUnit != insunit.Millimeters || len(file.Entities()) != 5 || file.Layers["虚线"] != nil {
		t.Fatal("units, visibility or entity count", file.Header().InsUnit, len(file.Entities()))
	}
	var dims int
	for _, item := range file.Entities() {
		switch e := item.(type) {
		case *entity.Circle:
			if e.Center[0] != 13 || e.Radius != 5 || e.Layer() != file.Layers["轮廓线"] {
				t.Fatal(e)
			}
		case *entity.Arc:
			if e.Angle[0] != 270 || e.Angle[1] != 90 {
				t.Fatal(e)
			}
		case *entity.Dimension:
			dims++
			if e.Type == entity.DIM_DIAMETER && (math.Abs(e.Measurement-10) > 1e-6 || e.TextMid[0] != 36 || e.TextMid[1] != 24) {
				t.Fatal(e)
			}
		case *entity.Line:
			if e.End[0] != 12 {
				t.Fatal(e)
			}
		default:
			t.Fatalf("unexpected entity %T", e)
		}
	}
	if dims != 2 {
		t.Fatal("dimensions lost")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, _, err = renderDrawing(ctx, m, "PDF", nil); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if _, _, err = renderDrawing(t.Context(), m, "STEP", nil); !errors.Is(err, ErrValidation) {
		t.Fatal(err)
	}
}

func TestDrawingProjectedExport(t *testing.T) {
	m := newDrawing()
	m.Sheet.NoFrame = true
	v := DrawingView{ID: "front", PartID: "00000000-0000-7000-8000-000000000001", RevisionID: "00000000-0000-7000-8000-000000000002", Direction: "FRONT", Scale: .5, Origin: SketchPoint2{X: 10}, Position: SketchPoint2{X: 30}, Entities: []DrawingEntity{}, Constraints: []DrawingConstraint{}, Links: []DrawingLink{}, Dimensions: []DrawingDimension{{ID: "diam", LayerID: "annotation", Kind: "DIAMETER", EntityID: "projected-bore", Position: SketchPoint2{X: 40}}}}
	m.Views = []DrawingView{v}
	bore := ProjectionCurve{SupportID: "projected-bore", Kind: "CIRCLE", Center: &SketchPoint2{X: 12}, Radius: 10}
	hidden := ProjectionCurve{Kind: "POLYLINE", Hidden: true, Points: []SketchPoint2{{}, {X: 2}, {X: 3, Y: 1}}}
	projections := map[string]*PartProjection{"FRONT": {Curves: []ProjectionCurve{bore, hidden}, shapes: map[string]DrawingEntity{bore.SupportID: bore.entity()}}}
	for _, show := range []bool{false, true} {
		m.Views[0].ShowHidden = show
		data, _, err := renderDrawing(t.Context(), m, "DXF", projections)
		if err != nil {
			t.Fatal(err)
		}
		file, err := dxf.FromReader(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		count := 0
		for _, item := range file.Entities() {
			switch e := item.(type) {
			case *entity.Circle:
				if e.Center[0] != 31 || e.Radius != 5 {
					t.Fatal(e)
				}
			case *entity.Dimension:
				if e.Text != "Ø20" || e.TextMid[0] != 45 {
					t.Fatalf("scaled text %q at %v", e.Text, e.TextMid)
				}
			case *entity.Line:
				count++
			}
		}
		if show && count != 2 || !show && count != 0 || len(file.Entities()) != count+2 {
			t.Fatal("hidden lines", count)
		}
	}
	m.Layers[3].Locked = true
	next := m
	next.Views = nil
	if checkViewLocks(m, next) == nil {
		t.Fatal("removed locked annotation with its view")
	}
	next.Views = []DrawingView{v, v}
	if _, err := next.planarInput(); err == nil {
		t.Fatal("accepted repeated view id")
	}
}

func TestDrawingChangedMeasurement(t *testing.T) {
	a := DrawingEntity{ID: "projected-a", Kind: "LINE", Start: &SketchPoint2{}, End: &SketchPoint2{X: 4}}
	b := DrawingEntity{ID: "projected-b", Kind: "LINE", Start: &SketchPoint2{Y: 2}, End: &SketchPoint2{X: 4, Y: 2}}
	tilted := b
	tilted.End = &SketchPoint2{X: 4, Y: 3}
	old := DrawingView{ID: "front", Dimensions: []DrawingDimension{{ID: "d", Kind: "DISTANCE", EntityID: a.ID, SecondID: b.ID}}}
	next := old
	next.Dimensions = append([]DrawingDimension{}, old.Dimensions...)
	issues := detachInvalidMeasurements(old, &next, &PartProjection{shapes: map[string]DrawingEntity{a.ID: a, b.ID: b}}, &PartProjection{shapes: map[string]DrawingEntity{a.ID: a, b.ID: tilted}})
	d := next.Dimensions[0]
	if len(issues) != 1 || len(d.Frozen) != 2 || d.Frozen[1].End.Y != 2 || d.EntityID != "" || d.SecondID != "" {
		t.Fatal(d, issues)
	}
	if preservesDetached(old, next) || preservesDetached(next, old) {
		t.Fatal("ordinary edit forged or rebound snapshot")
	}
}

func TestDrawingDetachedExport(t *testing.T) {
	m := newDrawing()
	m.Sheet.NoFrame = true
	v := DrawingView{ID: "front", PartID: "00000000-0000-7000-8000-000000000001", RevisionID: "00000000-0000-7000-8000-000000000002", Direction: "FRONT", Scale: 0.5, Constraints: []DrawingConstraint{}, Links: []DrawingLink{}, Dimensions: []DrawingDimension{}}
	hole := DrawingEntity{ID: "hole", LayerID: "outline", Kind: "CIRCLE", Center: &SketchPoint2{}, Radius: 4}
	valid := hole
	valid.ID, valid.Radius = "valid", 7
	v.Entities = []DrawingEntity{valid}
	v.Dimensions = append(v.Dimensions, DrawingDimension{ID: "valid-dim", LayerID: "annotation", Kind: "DIAMETER", EntityID: valid.ID, Position: SketchPoint2{X: 25}})
	m.Views = []DrawingView{v}
	projections := map[string]*PartProjection{"FRONT": {}}
	render := func(format string) []byte {
		data, _, err := renderDrawing(t.Context(), m, format, projections)
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	stream := func(data []byte) []byte {
		_, body, ok := bytes.Cut(data, []byte("stream\n"))
		page, _, end := bytes.Cut(body, []byte("endstream"))
		if !ok || !end || len(page) == 0 {
			t.Fatal("missing page stream")
		}
		return page
	}
	before := stream(render("PDF"))
	v.Entities = append(v.Entities, hole)
	v.Links = append(v.Links, DrawingLink{ID: "lost", EntityID: hole.ID, Detached: true})
	v.Dimensions = append(v.Dimensions,
		DrawingDimension{ID: "old", LayerID: "annotation", Kind: "DIAMETER", Frozen: []DrawingEntity{hole}},
		DrawingDimension{ID: "local", LayerID: "annotation", Kind: "DIAMETER", EntityID: hole.ID})
	m.Views[0] = v
	if !bytes.Equal(before, stream(render("PDF"))) {
		t.Fatal("detached items changed PDF content")
	}
	file, err := dxf.FromReader(bytes.NewReader(render("DXF")))
	if err != nil {
		t.Fatal(err)
	}
	if len(file.Entities()) != 2 {
		t.Fatalf("expected only the live circle and dimension, got %d entities", len(file.Entities()))
	}
	for _, item := range file.Entities() {
		switch e := item.(type) {
		case *entity.Circle:
			if e.Radius != 3.5 {
				t.Fatal(e)
			}
		case *entity.Dimension:
			if e.Text != "Ø14" {
				t.Fatal(e.Text)
			}
		default:
			t.Fatalf("unexpected entity %T", item)
		}
	}
}

func TestDrawingDimensionMatrix(t *testing.T) {
	line := func(id string, x, y float64) DrawingEntity {
		return DrawingEntity{ID: id, LayerID: "outline", Kind: "LINE", Start: &SketchPoint2{}, End: &SketchPoint2{x, y}}
	}
	a, b := line("base", 10, 0), line("diag", 10, 10)
	parallel := line("offset", 15, 7)
	parallel.Start = &SketchPoint2{12, 7}
	c := DrawingEntity{ID: "center", Kind: "CIRCLE", LayerID: "outline", Center: &SketchPoint2{3, 4}, Radius: 2}
	point := DrawingEntity{ID: "p", Kind: "POINT", LayerID: "detail", Point: &SketchPoint2{}}
	m := newDrawing()
	m.Entities = []DrawingEntity{a, b, parallel, c, point}
	for _, tc := range []struct {
		id, kind, want string
		a, b           DrawingEntity
	}{
		{"acute", "ANGLE", "45°", a, b}, {"supplement", "ANGLE", "135°", b, a},
		{"width", "DISTANCE", "7", a, parallel}, {"fromCenter", "DISTANCE", "4", c, a},
		{"centers", "DISTANCE", "5", point, c}, {"dx", "X", "3", point, c}, {"dy", "Y", "10", b, DrawingEntity{}},
		{"radius", "RADIUS", "R2", c, DrawingEntity{}},
	} {
		d := DrawingDimension{ID: tc.id, Kind: tc.kind, LayerID: "annotation", EntityID: tc.a.ID, SecondID: tc.b.ID, Position: SketchPoint2{30, 12}}
		measured, err := drawingMeasure(d, tc.a, tc.b)
		if err != nil {
			t.Fatal(tc.id, err)
		}
		if got := dimensionLayout(d, measured, .5); got.text != tc.want || len(got.lines) == 0 {
			t.Fatal(tc.id, got.text)
		}
		m.Dimensions = append(m.Dimensions, d)
	}
	measure, err := drawingMeasure(m.Dimensions[2], a, parallel)
	if err != nil || measure.Start.X != 15 || measure.Point.X != 10 {
		t.Fatal("extensions crossed the source lines", measure, err)
	}
	for _, format := range []string{"PDF", "DXF"} {
		data, _, err := renderDrawing(t.Context(), m, format, nil)
		if err != nil {
			t.Fatal(format, err)
		}
		if format == "DXF" {
			file, err := dxf.FromReader(bytes.NewReader(data))
			if err != nil {
				t.Fatal(err)
			}
			var n int
			for _, item := range file.Entities() {
				if _, ok := item.(*entity.Dimension); ok {
					n++
				}
			}
			if n != len(m.Dimensions) {
				t.Fatal("missing native dimensions", n)
			}
		}
	}
	for _, pair := range []struct {
		kind   string
		second DrawingEntity
	}{{"ANGLE", parallel}, {"DISTANCE", b}, {"ANGLE", line("zero", 0, 0)}, {"DISTANCE", point}} {
		if _, err := drawingMeasure(DrawingDimension{Kind: pair.kind, EntityID: a.ID, SecondID: pair.second.ID}, a, pair.second); err == nil {
			t.Fatal("invalid pair accepted", pair)
		}
	}
}
func TestDrawingRotatedUnderlay(t *testing.T) {
	m := newDrawing()
	v := DrawingView{ID: "view", PartID: "00000000-0000-7000-8000-000000000001", RevisionID: "00000000-0000-7000-8000-000000000002", Direction: "TOP", Scale: .5, Rotation: math.Pi / 2, Origin: SketchPoint2{X: 3}, Position: SketchPoint2{X: 10}, Entities: []DrawingEntity{}, Constraints: []DrawingConstraint{}, Links: []DrawingLink{}, Dimensions: []DrawingDimension{{ID: "d", LayerID: "annotation", Kind: "LENGTH", EntityID: "projected-edge", Position: SketchPoint2{13, 5}}}}
	m.Views = []DrawingView{v}
	c := ProjectionCurve{SupportID: "projected-edge", Kind: "LINE", Points: []SketchPoint2{{3, 0}, {23, 0}}}
	projections := map[string]*PartProjection{"TOP": {Curves: []ProjectionCurve{c}, shapes: map[string]DrawingEntity{c.SupportID: c.entity()}}}
	m.Sheet.NoFrame = true
	m.ProjectionLayers = m.projectionLayers()
	for _, hide := range []bool{false, true} {
		m.ProjectionLayers[1].Hidden = hide
		data, _, err := renderDrawing(t.Context(), m, "DXF", projections)
		if err != nil {
			t.Fatal(err)
		}
		file, err := dxf.FromReader(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		if (file.Layers["投影轮廓"] == nil) != hide {
			t.Fatal("projection layer visibility")
		}
		labels := 0
		for _, item := range file.Entities() {
			switch e := item.(type) {
			case *entity.Line:
				if hide || math.Abs(e.End[0]-10) > 1e-7 || math.Abs(e.End[1]-10) > 1e-7 {
					t.Fatal(e)
				}
			case *entity.Dimension:
				labels++
				if e.Text != "20" || math.Abs(e.TextMid[0]-7.5) > 1e-7 || math.Abs(e.TextMid[1]-5) > 1e-7 {
					t.Fatal(e)
				}
			}
		}
		if labels != 1 {
			t.Fatal("annotation layer lost")
		}
	}
	m.Entities = []DrawingEntity{{ID: "p", Kind: "POINT", LayerID: "projection-visible", Point: &SketchPoint2{}}}
	if _, err := m.planarInput(); err == nil {
		t.Fatal("underlay accepted local geometry")
	}
}

func TestDrawingPaperNotes(t *testing.T) {
	m := newDrawing()
	m.Sheet.Scale = .5
	m.Sheet.Center = SketchPoint2{10, 20}
	m.Sheet.Title = "Flange"
	m.Sheet.Notes = []DrawingNote{{ID: "n", Text: "Finish", Height: 3.5, Position: SketchPoint2{30, 15}}}
	data, _, err := renderDrawing(t.Context(), m, "DXF", nil)
	if err != nil {
		t.Fatal(err)
	}
	file, err := dxf.FromReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	texts := map[string]*entity.Text{}
	for _, e := range file.Entities() {
		if a, ok := e.(*entity.Text); ok {
			texts[a.Value] = a
		}
	}
	if a := texts["Finish"]; a == nil || a.Height != 7 || a.Coord1[0] != 70 || a.Coord1[1] != 50 || texts["1:2"] == nil || texts["Flange"] == nil {
		t.Fatal(texts)
	}
	if _, _, err := renderDrawing(t.Context(), m, "PDF", nil); err != nil {
		t.Fatal(err)
	}
	m.Sheet.Notes[0].Text = "x\n0"
	if _, err := m.planarInput(); err == nil {
		t.Fatal("accepted line break")
	}
}

func TestDrawingBookPages(t *testing.T) {
	a, b := newDrawing(), newDrawing()
	b.ID, b.Name, b.Sheet.Format = "sheet-b", "局部/详图:2", "A3"
	book := drawingBook(a, b)
	pdf, kind, err := renderBook(t.Context(), book, "PDF", nil)
	if err != nil || kind != "application/pdf" || bytes.Count(pdf, []byte("/Type /Page\n")) != 2 {
		t.Fatal(err, kind, len(pdf))
	}
	data, kind, err := renderBook(t.Context(), book, "DXF", nil)
	if err != nil || kind != "application/zip" {
		t.Fatal(err, kind)
	}
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil || len(z.File) != 2 {
		t.Fatal(err)
	}
	for i, item := range z.File {
		if item.Name != []string{"01-图页 1.dxf", "02-局部_详图_2.dxf"}[i] {
			t.Fatal(item.Name)
		}
		r, err := item.Open()
		if err != nil {
			t.Fatal(err)
		}
		file, err := dxf.FromReader(r)
		r.Close()
		if err != nil {
			t.Fatal(err)
		}
		ok := false
		marks := 0
		for _, o := range file.Entities() {
			if segment, yes := o.(*entity.LwPolyline); yes && segment.ConstantWidth == 5 {
				marks++
			}
			if tx, yes := o.(*entity.Text); yes && tx.Value == []string{"1 / 2", "2 / 2"}[i] {
				ok = true
			}
		}
		if marks != 8 {
			t.Fatal("missing trim marks", marks)
		}
		if !ok {
			t.Fatal("missing page number", i)
		}
	}
	if drawingBook(a, a).validate() == nil || drawingBook().validate() == nil {
		t.Fatal("accepted invalid sheets")
	}
	line := DrawingEntity{Kind: "LINE", Start: &SketchPoint2{X: 20}, End: &SketchPoint2{}}
	if anchorPoint(line, "MID").X != 10 || anchorPoint(line, "X_MIN").X != 0 || anchorPoint(line, "Y_MAX") != nil {
		t.Fatal("anchor role")
	}
}
