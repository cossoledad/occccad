package workspace

import (
	"errors"
	"slices"
	"testing"

	"github.com/occccad/occccad/internal/modelcore"
)

func TestPreviewScopeUsesFeatureDependencies(t *testing.T) {
	m := deletionFixture()
	sketch := testRectangleSketch("input", "XY")
	sketch.BodyID = m.ActiveBodyID
	solid := Feature{ID: "pad", Type: "LINEAR_EXTRUDE", Operation: "ADD", Profile: sketch.ID, Length: 5, BodyID: m.ActiveBodyID}
	m.Features = append(m.Features, sketch, solid)
	normalizePartModel(&m)
	edit := modelcore.DomainCommand{TypeURI: typeEditSketch}
	seeds := []modelcore.DependencyKey{"feature:line"}
	scope, err := resolvePreviewScope(t.Context(), m, m, edit, seeds, Feature{}, m.ActiveBodyID, nil)
	if err != nil || scope.bodyID != "" || scope.geometryID != "line" || !slices.Equal(scope.otherGeometry, []string{"surface"}) {
		t.Fatal("lost independent geometry results", scope, err)
	}
	seeds = append(seeds, "feature:input")
	scope, err = resolvePreviewScope(t.Context(), m, m, edit, seeds, Feature{}, m.ActiveBodyID, nil)
	if err != nil || scope.bodyID != solid.BodyID || scope.geometryID != "" || !slices.Equal(scope.otherGeometry, []string{"line", "surface"}) {
		t.Fatal("mixed consumers", scope, err)
	}

	sketch.Sketch.Support.Status = "FAILED_SUPPORT"
	sketch.Sketch.Support.DiagnosticCode = "INPUT_REFERENCE_MISSING"
	scope, err = resolvePreviewScope(t.Context(), m, m, edit, seeds, Feature{}, m.ActiveBodyID, nil)
	if err != nil || scope.bodyID != "" || scope.geometryID != "line" || len(scope.issues) != 1 || scope.issues[0].FeatureID != sketch.ID {
		t.Fatal("blocked support leaked into independent results", scope, err)
	}
	create := modelcore.DomainCommand{TypeURI: typeCreateSolidFeature}
	if _, err = resolvePreviewScope(t.Context(), m, m, create, []modelcore.DependencyKey{"feature:pad"}, solid, solid.BodyID, nil); !errors.Is(err, ErrValidation) {
		t.Fatal("accepted a feature with unavailable inputs", err)
	}
	sketch.Sketch.Support.Status = "CONNECTED"
	scope, err = resolvePreviewScope(t.Context(), m, m, create, []modelcore.DependencyKey{"feature:pad"}, solid, solid.BodyID, nil)
	if err != nil || scope.definitionOnly || scope.bodyID != solid.BodyID || len(scope.issues) > 0 {
		t.Fatal("repaired support still blocks preview", scope, err)
	}
}
