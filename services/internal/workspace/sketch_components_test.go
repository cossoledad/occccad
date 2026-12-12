package workspace

import (
	"errors"
	"reflect"
	"testing"

	"github.com/occccad/occccad/internal/geometry"
)

func TestSketchComponentsDragClosure(t *testing.T) {
	entity := func(id string) geometry.SketchReference {
		return geometry.SketchReference{Target: "ENTITY", EntityID: id}
	}
	axis := geometry.SketchReference{Target: "SKETCH_X_AXIS"}
	input := geometry.SketchModel{
		Lines:          []geometry.SketchLine{{ID: "other"}, {ID: "b"}, {ID: "a"}},
		Points:         []geometry.SketchPoint{{ID: "joint"}, {ID: "outside"}},
		Circles:        []geometry.SketchCircle{{ID: "external"}},
		Arcs:           []geometry.SketchArc{{ID: "arc"}},
		Ellipses:       []geometry.SketchEllipse{{ID: "ellipse"}},
		EllipticalArcs: []geometry.SketchEllipticalArc{{ID: "elliptical"}},
		Splines:        []geometry.SketchSpline{{ID: "spline"}},
		Constraints: []geometry.SketchConstraint{
			{ID: "other-axis", References: []geometry.SketchReference{entity("other"), axis}},
			{ID: "a-axis", References: []geometry.SketchReference{axis, entity("a")}},
			{ID: "joint-a", References: []geometry.SketchReference{entity("a"), entity("joint")}},
			{ID: "joint-b", References: []geometry.SketchReference{entity("joint"), entity("b")}},
			{ID: "b-circle", References: []geometry.SketchReference{entity("b"), entity("external")}},
			{ID: "external-fixed-circle", References: []geometry.SketchReference{entity("external")}},
			{ID: "ternary", References: []geometry.SketchReference{entity("arc"), entity("ellipse"), entity("elliptical")}},
		},
	}
	groups, err := sketchComponents(input)
	if err != nil || len(groups) != 5 {
		t.Fatalf("groups=%+v err=%v", groups, err)
	}
	if !reflect.DeepEqual(groups[0].ids, []string{"a", "b", "external", "joint"}) {
		t.Fatal(groups[0].ids)
	}
	input.DragTargets = []geometry.SketchDragTarget{{Reference: entity("a")}, {Reference: entity("spline")}, {Reference: entity("elliptical")}}
	groups, err = sketchComponents(input)
	if err != nil || len(groups) != 1 {
		t.Fatalf("groups=%+v err=%v", groups, err)
	}
	want := input
	want.Lines = input.Lines[1:]
	want.Points = input.Points[:1]
	want.Constraints = input.Constraints[1:]
	if !reflect.DeepEqual(groups[0].model, want) {
		t.Fatalf("target closure or equation order changed: %+v", groups[0].model)
	}
	input.DragTargets[0].Reference = entity("missing")
	if _, err := sketchComponents(input); !errors.Is(err, ErrValidation) {
		t.Fatalf("missing target: %v", err)
	}
	input.DragTargets = nil
	input.Constraints[2].References[0] = entity("missing")
	if _, err := sketchComponents(input); !errors.Is(err, ErrValidation) {
		t.Fatalf("missing reference: %v", err)
	}
}

func TestSketchDragConstantEquationKeepsFullInput(t *testing.T) {
	input := geometry.SketchModel{Lines: []geometry.SketchLine{{ID: "a"}, {ID: "b"}},
		Constraints: []geometry.SketchConstraint{{ID: "constant", References: []geometry.SketchReference{{Target: "SKETCH_ORIGIN"}, {Target: "SKETCH_Y_AXIS"}}}},
		DragTargets: []geometry.SketchDragTarget{{Reference: geometry.SketchReference{Target: "ENTITY", EntityID: "a"}}}}
	groups, err := sketchComponents(input)
	if err != nil || len(groups) != 1 || !reflect.DeepEqual(groups[0].model, input) {
		t.Fatalf("missing constant equation: %+v %v", groups, err)
	}
}
