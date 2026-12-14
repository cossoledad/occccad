package workspace

import "testing"

func TestDrawingHiddenCurves(t *testing.T) {
	line := func(a, b float64, h bool) ProjectionCurve {
		return ProjectionCurve{Kind: "LINE", Points: []SketchPoint2{{a, a}, {b, b}}, Hidden: h}
	}
	circle := ProjectionCurve{Kind: "CIRCLE", Center: &SketchPoint2{X: 1}, Radius: 3}
	hidden := circle
	hidden.Hidden = true
	partial := line(7, 15, true)
	arc := ProjectionCurve{Kind: "POLYLINE", Hidden: true, Points: []SketchPoint2{{2, 2}, {3, 4}, {2, 2}}}
	folded := ProjectionCurve{Kind: "POLYLINE", Hidden: true, Points: []SketchPoint2{{2, 2}, {7, 7}, {4, 4}, {2, 2}}}
	items := []ProjectionCurve{hidden, folded, partial, line(15, 7, true), circle, line(0, 10, false), line(2, 4, false), line(3, 9, true), arc}
	got := visibleDrawingCurves(items)
	if len(got) != 5 || got[0].Points[1].X != 15 || got[1].Kind != "CIRCLE" || got[4].Kind != "POLYLINE" {
		t.Fatal(got)
	}
}

func TestDrawingHiddenOverlap(t *testing.T) {
	line := func(a, b float64, h bool, id string) ProjectionCurve {
		return ProjectionCurve{Kind: "LINE", Points: []SketchPoint2{{a, 0}, {b, 0}}, Hidden: h, SupportID: id}
	}
	curves := []ProjectionCurve{line(3, 0, false, "a"), line(3, 8, false, "b"), line(0, 8, true, "back"), line(10, 15, true, "hole1"), line(15+1e-13, 10, true, "hole2"), line(18, 24, true, "hole3")}
	got := visibleDrawingCurves(curves)
	if len(got) != 4 || got[0].SupportID != "a" || got[1].SupportID != "b" || got[2].SupportID != "" || got[3].SupportID != "hole3" {
		t.Fatal(got)
	}
}
