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
