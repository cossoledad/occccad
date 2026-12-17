package workspace

import (
	"math"
	"testing"
)

func TestDrawingSupportDomains(t *testing.T) {
	line := func(a, b float64, hidden bool) ProjectionCurve {
		return ProjectionCurve{SupportID: "wall", Kind: "LINE", Hidden: hidden, Points: []SketchPoint2{{X: a, Y: 6}, {X: b, Y: 6}}}
	}
	p := PartProjection{shapes: map[string]DrawingEntity{}, Curves: []ProjectionCurve{line(0, 4, false), line(12, 8, false), line(8, 4, true)}}
	p.resolveDomains()
	if got := p.measurementCurves(); len(got) != 1 || got[0].Hidden || got[0].Points[1].X != 12 {
		t.Fatal(got)
	}
	if _, ok := projectionDomain(p.Curves[:2]); ok {
		t.Fatal("bridged gap")
	}
	p.Curves[2].Points[1].Y = 7
	if _, ok := projectionDomain(p.Curves); ok {
		t.Fatal("accepted incompatible branch")
	}
	arc := func(a, b float64) ProjectionCurve {
		return ProjectionCurve{Kind: "ARC", Center: &SketchPoint2{}, Radius: 3, StartAngle: a, EndAngle: b}
	}
	if c, ok := projectionDomain([]ProjectionCurve{arc(-math.Pi, 0), arc(0, math.Pi)}); !ok || c.Kind != "CIRCLE" {
		t.Fatal(c)
	}
	if c, ok := projectionDomain([]ProjectionCurve{arc(-1, 0), arc(0, 1)}); !ok || c.Kind != "ARC" || math.Abs(c.EndAngle-c.StartAngle-2) > 1e-10 {
		t.Fatal(c)
	}
	a, b := line(0, 3, true), line(3, 0, true)
	b.SupportID = "other"
	if got := visibleDrawingCurves([]ProjectionCurve{a, b}); len(got) != 1 || got[0].SupportID != "" || len(got[0].Candidates) != 2 {
		t.Fatal(got)
	}
}

func TestDrawingCavityMeasurementAndVisibility(t *testing.T) {
	page := newDrawing()
	page.Views = []DrawingView{{ID: "section", Direction: "FRONT", Scale: 1, ShowHidden: true}}
	edge := func(id string, x0, x1, y float64, hidden bool) ProjectionCurve {
		return ProjectionCurve{Kind: "LINE", Hidden: hidden, SupportID: id, Points: []SketchPoint2{{X: x0, Y: y}, {X: x1, Y: y}}}
	}
	p := &PartProjection{shapes: map[string]DrawingEntity{}, Curves: []ProjectionCurve{
		edge("top", 0, 20, 20, false), edge("bottom", 0, 20, 0, false), edge("floor", 4, 9, 6, true), edge("floor", 9, 15, 6, true),
		{Kind: "CIRCLE", SupportID: "hole", Center: &SketchPoint2{X: 6, Y: 16}, Radius: 2},
	}}
	p.resolveDomains()
	projections := map[string]*PartProjection{"FRONT": p}
	key := func(id string) string { return supportKey("section", id) }
	shapes := page.supports(projections)
	if !page.displayedSupports(projections)[key("floor")] {
		t.Fatal("hidden line missing")
	}
	page.Views[0].ShowHidden = false
	if page.displayedSupports(projections)[key("floor")] || page.supports(projections)[key("floor")].Kind != "LINE" {
		t.Fatal("visibility changed identity")
	}
	for _, tc := range []struct {
		other string
		want  float64
	}{{"top", 14}, {"bottom", 6}, {"hole", 10}} {
		d := DrawingDimension{Kind: "DISTANCE", EntityID: key("floor"), SecondID: key(tc.other)}
		m, err := drawingMeasure(d, shapes[d.EntityID], shapes[d.SecondID])
		if err != nil || math.Abs(math.Hypot(m.End.X-m.Start.X, m.End.Y-m.Start.Y)-tc.want) > 1e-7 {
			t.Fatal(tc, m, err)
		}
	}
}
