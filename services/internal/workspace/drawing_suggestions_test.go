package workspace

import (
	"testing"

	"github.com/occccad/occccad/internal/modelcore"
)

func TestDrawingProfileSuggestions(t *testing.T) {
	distance, height := 29., 22.
	center := SketchGeometryRef{Target: "ENTITY", EntityID: "bore", SubElement: "CENTER"}
	sketch := SketchFeature{Support: SketchSupport{Normal: [3]float64{0, 0, 1}, XDirection: [3]float64{1, 0, 0}}, Constraints: []SketchConstraint{
		{ID: "width", Kind: "DISTANCE", Value: &distance, Unit: "mm", References: []SketchGeometryRef{center, {Target: "ENTITY", EntityID: "end", SubElement: "WHOLE"}}},
		{ID: "height", Kind: "DISTANCE", Value: &height, Unit: "mm", References: []SketchGeometryRef{center, {Target: "SKETCH_X_AXIS", SubElement: "DIRECTION"}}},
	}}
	part := PartModel{Features: []Feature{{ID: "sketch", Type: "SKETCH", Sketch: &sketch}, {ID: "pad", Type: "LINEAR_EXTRUDE", Profile: "sketch"}}}
	p := PartProjection{Direction: "FRONT", sources: map[string]modelcore.PersistentSelection{}, shapes: map[string]DrawingEntity{}}
	add := func(id string, curve ProjectionCurve) {
		curve.SupportID = "projected-" + id
		p.Curves = append(p.Curves, curve)
		p.sources[curve.SupportID] = modelcore.PersistentSelection{Anchor: modelcore.SemanticTopologyRef{FeatureID: "pad", OutputSlot: "END_BOUNDARY_FROM_PROFILE_EDGE/" + id, SourceIDs: []string{"region", id}}}
		p.shapes[curve.SupportID] = curve.entity()
	}
	add("bore", ProjectionCurve{Kind: "CIRCLE", Center: &SketchPoint2{0, 22}, Radius: 5})
	add("end", ProjectionCurve{Kind: "LINE", Points: []SketchPoint2{{29, 6}, {29, 10}}})
	add("bottom", ProjectionCurve{Kind: "LINE", Points: []SketchPoint2{{6, 0}, {29, 0}}})
	add("tangent", ProjectionCurve{Kind: "LINE", Tangent: true, Points: []SketchPoint2{{6, 0}, {29, 0}}})
	rows := dimensionSuggestions(part, &p)
	if len(rows) != 2 || rows[0].Reason != "" || rows[0].SecondID != "projected-end" || rows[0].Datum || rows[1].Reason != "" || !rows[1].Datum || rows[1].SecondID != "projected-bottom" {
		t.Fatalf("%+v", rows)
	}
	p.Suggestions = rows
	m := newDrawing()
	m.Views = []DrawingView{{ID: "v", Direction: "FRONT"}}
	m.Dimensions = []DrawingDimension{{Kind: "DISTANCE", ID: "dim", EntityID: supportKey("v", "projected-bore"), SecondID: supportKey("v", "projected-end"), Anchor: "CENTER", Source: &rows[0].Source}}
	projections := map[string]*PartProjection{"FRONT": &p}
	if err := validateSuggestionSources(DrawingModel{}, m, projections); err != nil {
		t.Fatal(err)
	}
	m.Dimensions[0].SecondID = supportKey("v", "projected-bottom")
	if err := validateSuggestionSources(DrawingModel{}, m, projections); err == nil {
		t.Fatal("forged source binding")
	}
	add("other", ProjectionCurve{Kind: "LINE", Points: []SketchPoint2{{5, 0}, {6, 0}}})
	if dimensionSuggestions(part, &p)[1].Reason == "" {
		t.Fatal("ambiguous datum")
	}
	distance = 19
	if dimensionSuggestions(part, &p)[0].Reason == "" {
		t.Fatal("shortened measurement")
	}
	p.Direction = "ISO"
	if len(dimensionSuggestions(part, &p)) > 0 {
		t.Fatal("isometric dimension")
	}
}
