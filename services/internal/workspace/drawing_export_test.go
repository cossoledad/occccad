package workspace

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"image/png"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/yofu/dxf"
	"github.com/yofu/dxf/entity"
	"github.com/yofu/dxf/insunit"
)

func TestDrawingTitleWithoutUnicodeFont(t *testing.T) {
	t.Setenv("OCCCCAD_DRAWING_FONT", t.TempDir()+"/missing.ttf")
	m := newDrawing()
	setDrawingTitle(&m.Sheet, "Plate", "Test", time.Unix(0, 0))
	if _, _, err := renderDrawing(t.Context(), m, "PDF", nil); err == nil || !strings.Contains(err.Error(), "OCCCCAD_DRAWING_FONT") {
		t.Fatalf("missing font should give an actionable error: %v", err)
	}
	if data, _, err := renderDrawing(t.Context(), m, "DXF", nil); err != nil || !bytes.Contains(data, []byte("草稿")) {
		t.Fatalf("DXF title text missing without local fonts: %v", err)
	}
	m.Sheet.NoFrame = true
	if _, _, err := renderDrawing(t.Context(), m, "PDF", nil); err != nil {
		t.Fatal("hidden title block requested a font", err)
	}
}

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
	v := DrawingView{ID: "front", PartID: "00000000-0000-7000-8000-000000000001", RevisionID: "00000000-0000-7000-8000-000000000002", Direction: "FRONT", Scale: .5, Origin: SketchPoint2{X: 10}, Position: SketchPoint2{X: 30}}
	m.Dimensions = []DrawingDimension{{ID: "diam", LayerID: "annotation", Kind: "DIAMETER", EntityID: supportKey(v.ID, "projected-bore"), Position: SketchPoint2{X: 45}}}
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
	if _, err := next.compile(map[string]DrawingEntity{}); err == nil {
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
	old := DrawingModel{ID: "front", Dimensions: []DrawingDimension{{ID: "d", Kind: "DISTANCE", EntityID: a.ID, SecondID: b.ID}}}
	next := old
	next.Dimensions = append([]DrawingDimension{}, old.Dimensions...)
	issues := detachInvalidMeasurements(old, &next, map[string]DrawingEntity{a.ID: a, b.ID: b}, map[string]DrawingEntity{a.ID: a, b.ID: tilted})
	d := next.Dimensions[0]
	if len(issues) != 1 || len(d.Frozen) != 2 || d.Frozen[1].End.Y != 2 || d.EntityID != "" || d.SecondID != "" {
		t.Fatal(d, issues)
	}
	if preservesDetached(old, next) || preservesDetached(next, old) {
		t.Fatal("ordinary edit forged or rebound snapshot")
	}
}

func TestDrawingAnchorLoss(t *testing.T) {
	edge := DrawingEntity{ID: "projected-a", Kind: "LINE", Start: &SketchPoint2{}, End: &SketchPoint2{X: 8}}
	before := &PartProjection{shapes: map[string]DrawingEntity{edge.ID: edge}}
	upright := edge
	upright.End = &SketchPoint2{Y: 8}
	after := &PartProjection{shapes: map[string]DrawingEntity{edge.ID: upright}}
	old := DrawingModel{ID: "front", Dimensions: []DrawingDimension{{ID: "span", Kind: "DISTANCE", EntityID: edge.ID, SecondID: edge.ID, Anchor: "X_MIN", SecondAnchor: "X_MAX"}}}
	next := old
	next.Dimensions = append([]DrawingDimension{}, old.Dimensions...)
	issues := detachInvalidMeasurements(old, &next, before.shapes, after.shapes)
	frozen := next.Dimensions[0]
	if len(issues) != 1 || len(frozen.Frozen) != 2 || frozen.SecondAnchor != "X_MAX" || frozen.Frozen[1].End.X != 8 || frozen.SecondID != "" || frozen.EntityID != "" {
		t.Fatal(frozen, issues)
	}
	altered := next
	altered.Dimensions = append([]DrawingDimension{}, next.Dimensions...)
	altered.Dimensions[0].Anchor = "MID"
	if preservesDetached(next, altered) {
		t.Fatal("edited frozen point role")
	}
}

func TestDrawingDetachedExport(t *testing.T) {
	m := newDrawing()
	m.Sheet.NoFrame = true
	v := DrawingView{ID: "front", PartID: "00000000-0000-7000-8000-000000000001", RevisionID: "00000000-0000-7000-8000-000000000002", Direction: "FRONT", Scale: 0.5}
	hole := DrawingEntity{ID: "hole", LayerID: "outline", Kind: "CIRCLE", Center: &SketchPoint2{}, Radius: 4}
	valid := hole
	valid.ID, valid.Radius = "valid", 7
	m.Entities = []DrawingEntity{valid}
	m.Dimensions = append(m.Dimensions, DrawingDimension{ID: "valid-dim", LayerID: "annotation", Kind: "DIAMETER", EntityID: valid.ID, Position: SketchPoint2{X: 25}})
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
	m.Entities = append(m.Entities, hole)
	m.Links = append(m.Links, DrawingLink{ID: "lost", EntityID: hole.ID, Detached: true})
	m.Dimensions = append(m.Dimensions,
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
			if e.Radius != 7 {
				t.Fatal(e)
			}
		case *entity.Dimension:
			if e.Text != "" && e.Text != "Ø14" {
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
	v := DrawingView{ID: "view", PartID: "00000000-0000-7000-8000-000000000001", RevisionID: "00000000-0000-7000-8000-000000000002", Direction: "TOP", Scale: .5, Rotation: math.Pi / 2, Origin: SketchPoint2{X: 3}, Position: SketchPoint2{X: 10}}
	m.Dimensions = []DrawingDimension{{ID: "d", LayerID: "annotation", Kind: "LENGTH", EntityID: supportKey(v.ID, "projected-edge"), Position: SketchPoint2{7.5, 5}}}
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
	m.Sheet.Notes = []DrawingNote{{ID: "n", Text: "Finish", Rotation: math.Pi / 2, Height: 3.5, Position: SketchPoint2{30, 15}}}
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
	if a := texts["Finish"]; a == nil || a.Rotation != 90 || a.Height != 7 || a.Coord1[0] != 70 || a.Coord1[1] != 50 || texts["1:2"] == nil || texts["Flange"] == nil {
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

func TestDrawingPointMeasurements(t *testing.T) {
	line := DrawingEntity{ID: "edge", Kind: "LINE", Start: &SketchPoint2{0, 0}, End: &SketchPoint2{6, 0}}
	first := DrawingEntity{ID: "first", Kind: "CIRCLE", Center: &SketchPoint2{0, 0}, Radius: 2}
	second := DrawingEntity{ID: "second", Kind: "CIRCLE", Center: &SketchPoint2{3, 4}, Radius: 2}
	arc := DrawingEntity{ID: "arc", Kind: "ARC", Center: &SketchPoint2{}, Radius: 4, EndAngle: math.Pi / 2}
	for _, tc := range []struct {
		a, b                    DrawingEntity
		role, role2, kind, want string
	}{
		{first, second, "CENTER", "CENTER", "DISTANCE", "5"},
		{first, second, "CENTER", "CENTER", "X", "3"},
		{first, second, "CENTER", "CENTER", "Y", "4"},
		{line, second, "MID", "CENTER", "DISTANCE", "4"},
		{line, line, "START", "END", "DISTANCE", "6"},
		{first, first, "QUAD_E", "QUAD_W", "DISTANCE", "4"},
		{arc, first, "ARC_END", "CENTER", "DISTANCE", "4"},
		{arc, first, "QUAD_S", "CENTER", "DISTANCE", ""},
		{first, first, "CENTER", "CENTER", "DISTANCE", ""},
		{line, arc, "CENTER", "ARC_END", "DISTANCE", ""},
		{line, arc, "START", "ARC_END", "ANGLE", ""},
		{line, arc, "Y_MIN", "CENTER", "X", ""},
	} {
		d := DrawingDimension{Kind: tc.kind, EntityID: tc.a.ID, SecondID: tc.b.ID, Anchor: tc.role, SecondAnchor: tc.role2, Position: SketchPoint2{10, 20}}
		m, err := drawingMeasure(d, tc.a, tc.b)
		if tc.want == "" {
			if err == nil {
				t.Errorf("accepted invalid roles %+v", d)
			}
			continue
		}
		if err != nil || dimensionLayout(d, m, 1).text != tc.want {
			t.Errorf("%+v want %s, got %+v, %v", d, tc.want, m, err)
		}
	}
}

func TestDrawingHiddenPointExport(t *testing.T) {
	m := newDrawing()
	m.Sheet.NoFrame = true
	a := ProjectionCurve{Kind: "LINE", Hidden: true, SupportID: "projected-left", Points: []SketchPoint2{{-8, 20}, {-8, 0}}}
	b := ProjectionCurve{Kind: "LINE", Hidden: true, SupportID: "projected-right", Points: []SketchPoint2{{8, 0}, {8, 20}}}
	shapes := map[string]DrawingEntity{a.SupportID: a.entity(), b.SupportID: b.entity()}
	projections := map[string]*PartProjection{"TOP": {Curves: []ProjectionCurve{a, b}, shapes: shapes}}
	d := DrawingDimension{ID: "hole", LayerID: "annotation", Kind: "DISTANCE", EntityID: a.SupportID, Anchor: "Y_MIN", SecondID: b.SupportID, SecondAnchor: "Y_MIN", Position: SketchPoint2{0, -12}}
	m.Views = []DrawingView{{ID: "top", PartID: "00000000-0000-7000-8000-000000000001", RevisionID: "00000000-0000-7000-8000-000000000002", Direction: "TOP", Scale: 0.5}}
	d.EntityID = supportKey("top", a.SupportID)
	d.SecondID = supportKey("top", b.SupportID)
	m.Dimensions = []DrawingDimension{d}
	bad := d
	bad.Anchor = "START"
	if _, err := drawingMeasure(bad, a.entity(), b.entity()); err == nil {
		t.Fatal("accepted unstable projected endpoint")
	}
	for _, show := range []bool{false, true} {
		m.Views[0].ShowHidden = show
		if _, _, err := renderDrawing(t.Context(), m, "PDF", projections); err != nil {
			t.Fatal(err)
		}
		data, _, err := renderDrawing(t.Context(), m, "DXF", projections)
		if err != nil {
			t.Fatal(err)
		}
		file, err := dxf.FromReader(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		var labels []string
		for _, item := range file.Entities() {
			if dim, ok := item.(*entity.Dimension); ok {
				labels = append(labels, dim.Text)
			}
		}
		if len(labels) != 1 || labels[0] != "16" {
			t.Errorf("show=%t got %v", show, labels)
		}
	}
}

func TestDrawingCoverUsesFirstSheetAndPrintVisibility(t *testing.T) {
	first := newDrawing()
	first.Sheet.NoFrame = true
	second := drawingFixture()
	second.ID, second.Name = "other", "Other"
	render := func() []byte {
		t.Helper()
		data, err := renderDrawingThumbnail(t.Context(), drawingBook(first, second), nil)
		if err != nil {
			t.Fatal(err)
		}
		img, err := png.Decode(bytes.NewReader(data))
		if err != nil || img.Bounds().Dx() != 640 || img.Bounds().Dy() != 400 {
			t.Fatal("cover PNG", err)
		}
		return data
	}
	blank := render()
	second.Sheet.Format = "A0"
	if !bytes.Equal(blank, render()) {
		t.Fatal("second page changed cover")
	}
	first.Entities = []DrawingEntity{{ID: "cross", Kind: "LINE", LayerID: "outline", Start: &SketchPoint2{X: -1e7}, End: &SketchPoint2{X: 1e7}}}
	if bytes.Equal(blank, render()) {
		t.Fatal("crossing stroke missing")
	}
	first.Layers[0].Hidden = true
	if !bytes.Equal(blank, render()) {
		t.Fatal("hidden stroke printed")
	}
	first.Sheet.Notes = []DrawingNote{{ID: "title", Text: "Drawing", Height: 8, Rotation: .7}}
	if bytes.Equal(blank, render()) {
		t.Fatal("rotated note missing")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := renderDrawingThumbnail(ctx, drawingBook(first), nil); !errors.Is(err, context.Canceled) {
		t.Fatal("cancellation", err)
	}
}

func TestDrawingInstanceIdentityAndPaperDimensions(t *testing.T) {
	m := newDrawing()
	m.Sheet.Scale = .5
	m.Sheet.NoFrame = true
	a := DrawingView{ID: "first", PartID: "00000000-0000-7000-8000-000000000001", RevisionID: "00000000-0000-7000-8000-000000000002", Direction: "FRONT", Scale: 2, Rotation: math.Pi / 2}
	b := a
	b.ID = "second"
	b.Position.X = 30
	b.Scale = 1
	m.Views = []DrawingView{a, b}
	c := ProjectionCurve{SupportID: "projected-line", Kind: "LINE", Points: []SketchPoint2{{0, 0}, {12, 0}}}
	projections := map[string]*PartProjection{"FRONT": {Curves: []ProjectionCurve{c}, shapes: map[string]DrawingEntity{c.SupportID: c.entity()}}}
	shapes := m.supports(projections)
	left, right := supportKey(a.ID, c.SupportID), supportKey(b.ID, c.SupportID)
	if len(shapes) != 2 || math.Abs(anchorPoint(shapes[left], "X_MAX").Y-48) > 1e-6 {
		t.Fatal("rotated support", shapes)
	}
	m.Dimensions = []DrawingDimension{{ID: "gap", Kind: "DISTANCE", EntityID: left, SecondID: right, Anchor: "X_MIN", SecondAnchor: "X_MIN", LayerID: "annotation", Position: SketchPoint2{Y: -10}}}
	data, _, err := renderDrawing(t.Context(), m, "DXF", projections)
	if err != nil || !bytes.Contains(data, []byte("30 (P)")) {
		t.Fatal("paper measurement", err)
	}
	m.Constraints = []DrawingConstraint{{ID: "fixed-pair", Kind: "PARALLEL", References: []DrawingReference{{left, "WHOLE"}, {right, "WHOLE"}}}}
	if _, err = m.compile(shapes); err == nil {
		t.Fatal("read-only pair must not be solved")
	}
	m.Constraints = []DrawingConstraint{{ID: "incidence", Kind: "POINT_ON_OBJECT", References: []DrawingReference{{"point", "POINT"}, {left, "WHOLE"}}}}
	m.Entities = []DrawingEntity{{ID: "point", Kind: "POINT", LayerID: "detail", Point: &SketchPoint2{Y: 49}}}
	if err = checkFiniteDrawingSupports(m, shapes); err == nil {
		t.Fatal("extension was treated as edge")
	}
	m.Entities[0].Point.Y = 48
	if err = checkFiniteDrawingSupports(m, shapes); err != nil {
		t.Fatal(err)
	}
}

func TestDrawingIsometricPrint(t *testing.T) {
	m := newDrawing()
	m.Views = []DrawingView{{ID: "iso", Direction: "ISO", PartID: "00000000-0000-7000-8000-000000000001", RevisionID: "00000000-0000-7000-8000-000000000002", Scale: 2}}
	c := ProjectionCurve{SupportID: "projected-edge", Kind: "LINE", Points: []SketchPoint2{{0, 0}, {12, 0}}}
	hidden := ProjectionCurve{Kind: "LINE", Hidden: true, Points: []SketchPoint2{{1, 1}, {9, 4}}}
	p := map[string]*PartProjection{"ISO": {Curves: []ProjectionCurve{c, hidden}, shapes: map[string]DrawingEntity{c.SupportID: c.entity()}}}
	m.Dimensions = []DrawingDimension{{ID: "dim", Kind: "LENGTH", EntityID: supportKey("iso", c.SupportID), LayerID: "annotation", Position: SketchPoint2{Y: 7}}}
	m.Sheet.NoFrame = true
	data, _, err := renderDrawing(t.Context(), m, "DXF", p)
	if err != nil || !bytes.Contains(data, []byte("12 (ISO)")) {
		t.Fatal("projected length", err)
	}
	m.Views[0].ShowHidden = true
	visible, _, err := renderDrawing(t.Context(), m, "DXF", p)
	if err != nil || bytes.Count(visible, []byte("\nLINE\n")) != 1+bytes.Count(data, []byte("\nLINE\n")) {
		t.Fatal("hidden line switch", err)
	}
}
