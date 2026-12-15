package workspace

import (
	"bytes"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/image/font/gofont/goregular"
)

func TestDrawingConstructionGeometry(t *testing.T) {
	p := func(x, y float64) DrawingInput { return DrawingInput{Point: &SketchPoint2{x, y}} }
	points := []DrawingInput{p(0, 0), p(6, 0), p(0, 8)}
	for _, tc := range []struct {
		kind   string
		count  int
		radius float64
	}{{"axis", 2, 0}, {"pitch2", 2, 6}, {"pitch3", 3, 5}} {
		c := DrawingConstruction{Kind: tc.kind, Inputs: points[:tc.count]}
		e, ok := makeConstruction(DrawingEntity{Construction: &c}, make([]DrawingEntity, tc.count))
		if !ok || e.Radius != tc.radius {
			t.Fatalf("%s: %+v", tc.kind, e)
		}
		if tc.count == 3 && *e.Center != (SketchPoint2{3, 4}) {
			t.Fatal(e.Center)
		}
	}
	bad := DrawingConstruction{Kind: "pitch3", Inputs: []DrawingInput{p(0, 0), p(1, 0), p(2, 1e-12)}}
	if _, ok := makeConstruction(DrawingEntity{Construction: &bad}, make([]DrawingEntity, 3)); ok {
		t.Fatal("nearly collinear pitch circle")
	}
	l := func(id string, a, b SketchPoint2) DrawingEntity {
		return DrawingEntity{ID: id, Kind: "LINE", Start: &a, End: &b}
	}
	lines := []DrawingEntity{l("x", SketchPoint2{}, SketchPoint2{5, 0}), l("y", SketchPoint2{12, 4}, SketchPoint2{12, 6})}
	c := DrawingConstruction{Kind: "sharp", Inputs: []DrawingInput{{EntityID: "x"}, {EntityID: "y"}}}
	v, ok := makeConstruction(DrawingEntity{Construction: &c}, lines)
	if !ok || *v.Point != (SketchPoint2{12, 0}) {
		t.Fatalf("virtual intersection %+v", v)
	}
	c.Kind = "bisector"
	u, ok := makeConstruction(DrawingEntity{Construction: &c}, lines)
	c.Alternate = true
	w, other := makeConstruction(DrawingEntity{Construction: &c}, lines)
	if !ok || !other || math.Abs(drawDot(drawingVector(*u.Start, *u.End), drawingVector(*w.Start, *w.End))) > 1e-7 {
		t.Fatal("bisector branch")
	}
	lines[1] = l("y", SketchPoint2{10, 6}, SketchPoint2{3, 6})
	u, ok = makeConstruction(DrawingEntity{Construction: &c}, lines)
	if !ok || *u.Start != (SketchPoint2{0, 3}) || *u.End != (SketchPoint2{10, 3}) {
		t.Fatalf("parallel %+v", u)
	}
	c.Kind = "sharp"
	if _, ok := makeConstruction(DrawingEntity{Construction: &c}, lines); ok {
		t.Fatal("parallel intersection")
	}
}

func TestDrawingConstructionLifecycle(t *testing.T) {
	m := newDrawing()
	ref := supportKey("v", "projected-rim")
	rim := DrawingEntity{Kind: "CIRCLE", ID: ref, Center: &SketchPoint2{4, 8}, Radius: 3, SourceScale: .5}
	shapes := map[string]DrawingEntity{ref: rim}
	m.Entities = []DrawingEntity{
		{ID: "axis", LayerID: "outline", Construction: &DrawingConstruction{Kind: "axis", Inputs: []DrawingInput{{EntityID: "mark"}, {EntityID: ref, Role: "QUAD_E"}}, Arms: [4]float64{2, 3}}},
		{ID: "mark", LayerID: "outline", Construction: &DrawingConstruction{Kind: "mark", Inputs: []DrawingInput{{EntityID: ref}}, Arms: [4]float64{2, 2, 2, 2}}},
	}
	if _, err := m.rebuildConstructions(DrawingModel{}, shapes, false); err != nil {
		t.Fatal(err)
	}
	axis := m.Entities[0]
	if *axis.Start != *rim.Center || axis.End.X != 7 || axis.Construction.ViewID != "v" {
		t.Fatalf("derived %+v", axis)
	}
	if f, p := measurementScale(axis, rim, 1); f != 2 || p {
		t.Fatal(f, p)
	}
	if *constructionInk(axis, 1)[0].End != (SketchPoint2{10, 8}) || axis.End.X != 7 {
		t.Fatal("extensions changed measurement")
	}
	m.Dimensions = []DrawingDimension{{ID: "dim", LayerID: "annotation", Kind: "LENGTH", EntityID: axis.ID, Position: SketchPoint2{2, 6}}}
	for _, format := range []string{"DXF", "PDF"} {
		data, _, err := renderDrawing(t.Context(), m, format, nil)
		if err != nil || len(data) == 0 || format == "DXF" && !bytes.Contains(data, []byte("CENTER")) {
			t.Fatalf("export %s: %v", format, err)
		}
	}
	old := m
	m.Entities = append([]DrawingEntity{}, old.Entities...)
	if _, err := m.rebuildConstructions(old, nil, false); err == nil {
		t.Fatal("missing support silently accepted")
	}
	if issues, err := m.rebuildConstructions(old, nil, true); err != nil || len(issues) != 2 || !m.Entities[0].Construction.Detached {
		t.Fatal(issues, err)
	}
	if preserveConstructions(old, m) {
		t.Fatal("client forged detached construction")
	}
	q := newDrawing()
	q.Entities = []DrawingEntity{{ID: "loop", Construction: &DrawingConstruction{Kind: "mark", Inputs: []DrawingInput{{EntityID: "loop"}}}}}
	if _, err := q.rebuildConstructions(DrawingModel{}, nil, false); err == nil {
		t.Fatal("cycle")
	}
}

func TestDrawingCoverFontRecovery(t *testing.T) {
	var cache drawingCoverAssets
	file := filepath.Join(t.TempDir(), "font.ttf")
	path := func() string { return file }
	now := time.Now()
	missing, _ := cache.load(now, path)
	if err := os.WriteFile(file, goregular.TTF, 0600); err != nil {
		t.Fatal(err)
	}
	if v, _ := cache.load(now, path); v != missing {
		t.Fatal("retried too soon")
	}
	got, font := cache.load(now.Add(3*time.Second), path)
	if got == missing {
		t.Fatal("temporary read failure persisted")
	}
	if _, err := font(); err != nil {
		t.Fatal(err)
	}
	if v, _ := cache.load(now.Add(time.Minute), func() string { t.Fatal("unexpected reread"); return "" }); v != got {
		t.Fatal("unstable cover version")
	}
}
