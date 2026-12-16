package workspace

import (
	"fmt"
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
	m := newDrawing()
	m.Views = []DrawingView{{ID: "v", Direction: "FRONT"}}
	m.Dimensions = []DrawingDimension{{Kind: "DISTANCE", ID: "dim", EntityID: supportKey("v", "projected-bore"), SecondID: supportKey("v", "projected-end"), Anchor: "CENTER", Source: &rows[0].Source}}
	projections := func(string) ([]DrawingSuggestion, error) { return rows, nil }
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

func TestDrawingFeatureSources(t *testing.T) {
	param := func(id, slot string, x float64) modelcore.ParameterDefinition {
		q, _ := modelcore.NewQuantity(x, "mm")
		return modelcore.ParameterDefinition{ParameterID: id, OwnerFeatureID: "extrude", PropertySlot: slot, DisplayUnit: "mm", EvaluatedValue: &q, Role: "INPUT"}
	}
	part := PartModel{Features: []Feature{{ID: "extrude", Name: "Pad", Type: "LINEAR_EXTRUDE", Extent: "TWO_SIDED"}}, Parameters: []modelcore.ParameterDefinition{param("forward", "length", 10), param("back", "length2", 17)}}
	p := PartProjection{Direction: "TOP", sources: map[string]modelcore.PersistentSelection{}, shapes: map[string]DrawingEntity{}}
	add := func(id, slot string, c ProjectionCurve) {
		c.SupportID = id
		p.Curves = append(p.Curves, c)
		p.sources[id] = modelcore.PersistentSelection{Anchor: modelcore.SemanticTopologyRef{FeatureID: "extrude", OutputSlot: slot, SourceIDs: []string{"region", "profile"}}}
		p.shapes[id] = c.entity()
	}
	add("a", "START_BOUNDARY_FROM_PROFILE_EDGE/profile", ProjectionCurve{Kind: "LINE", Points: []SketchPoint2{{-17, -2}, {-17, 2}}})
	add("b", "END_BOUNDARY_FROM_PROFILE_EDGE/profile", ProjectionCurve{Kind: "LINE", Points: []SketchPoint2{{10, -2}, {10, 2}}})
	rows := dimensionSuggestions(part, &p)
	r := rows[0]
	if r.Kind != "DISTANCE" || r.EntityID != "a" || r.SecondID != "b" || r.Source.ParameterID != "forward" || r.Source.SecondParameterID != "back" || r.Value != 27 || r.Reason != "" {
		t.Fatal(rows)
	}
	m := newDrawing()
	m.Views = []DrawingView{{ID: "v", Direction: "TOP"}}
	source := r.Source
	m.Dimensions = []DrawingDimension{{ID: "dim", Kind: r.Kind, Source: &source, EntityID: supportKey("v", "a"), SecondID: supportKey("v", "b")}}
	load := func(string) ([]DrawingSuggestion, error) { return rows, nil }
	if err := validateSuggestionSources(DrawingModel{}, m, load); err != nil {
		t.Fatal(err)
	}
	source.SecondParameterID = "other"
	if validateSuggestionSources(DrawingModel{}, m, load) == nil {
		t.Fatal("forged second driver")
	}
	source = r.Source
	if err := validateSuggestionSources(m, m, func(string) ([]DrawingSuggestion, error) {
		t.Fatal("ordinary edit scanned parameters")
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	for _, extent := range []string{"THROUGH_ALL", "TO_PLANE"} {
		part.Features[0].Extent = extent
		for _, s := range dimensionSuggestions(part, &p) {
			if s.Reason == "" {
				t.Fatalf("inactive length %s: %+v", extent, s)
			}
		}
	}
	part.Features[0].Extent = "TWO_SIDED"
	p.Direction = "ISO"
	if dimensionSuggestions(part, &p)[0].Reason == "" {
		t.Fatal("isometric length")
	}
	p.Direction = "TOP"
	part.Features[0].Suppressed = true
	if dimensionSuggestions(part, &p)[0].Reason == "" {
		t.Fatal("suppressed")
	}
	part.Features[0].Suppressed = false
	part.Parameters[0] = param("forward", "length", 12)
	if dimensionSuggestions(part, &p)[0].Reason == "" {
		t.Fatal("trimmed span")
	}
	// A circle of the right diameter belonging to a different operation cannot be used.
	part.Features[0] = Feature{ID: "extrude", Name: "Hole", Type: "HOLE", Extent: "BLIND"}
	part.Parameters = []modelcore.ParameterDefinition{param("bore", "diameter", 8), param("drill", "depth", 27)}
	add("mouth", "START_BOUNDARY_FROM_PROFILE_EDGE/profile", ProjectionCurve{Kind: "CIRCLE", Center: &SketchPoint2{}, Radius: 4})
	add("other", "SIDE_FROM_PROFILE_EDGE/profile", ProjectionCurve{Kind: "CIRCLE", Center: &SketchPoint2{}, Radius: 4})
	holes := dimensionSuggestions(part, &p)
	if holes[0].EntityID != "mouth" || holes[0].Kind != "DIAMETER" || holes[1].Value != 27 || holes[1].Reason != "" {
		t.Fatal(holes)
	}
	part.Features[0].DrillTipAngle = 1.5
	part.Features[0].DepthConvention = "TIP"
	if dimensionSuggestions(part, &p)[1].Kind != "PARAMETER" {
		t.Fatal("tip depth on cylinder")
	}
}

func TestDrawingParameterVolume(t *testing.T) {
	part := PartModel{}
	for range 600 {
		part.Parameters = append(part.Parameters, modelcore.ParameterDefinition{ParameterID: fmt.Sprint(len(part.Parameters)), DisplayUnit: "mm"})
	}
	rows := dimensionSuggestions(part, &PartProjection{Direction: "TOP"})
	if len(rows) != 600 || !rows[599].Unavailable || rows[599].Reason == "" {
		t.Fatal("parameter list truncated or unavailable value treated as zero")
	}
}
