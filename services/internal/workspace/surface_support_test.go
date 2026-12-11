package workspace

import (
	"context"
	"slices"
	"testing"
)

func TestSurfaceSupportFollowsOnlyPreservedCarriers(t *testing.T) {
	service := &Service{}
	m := newPartModel()
	plane := func(id string) GeometricInput { return GeometricInput{Kind: "PLANE", PlaneID: id} }
	ref := func(id string) GeometricInput {
		return GeometricInput{Kind: "RESULT", FeatureID: id, ResultID: "result"}
	}
	sketch := GeometricInput{Kind: "SKETCH", FeatureID: "sketch"}
	m.Features = append(m.Features, Feature{ID: "sketch", Sketch: &SketchFeature{Support: SketchSupport{Type: "DATUM_PLANE", DatumPlaneID: "datum-xy"}}})
	add := func(id, op string, inputs ...GeometricInput) {
		m.Features = append(m.Features, Feature{ID: id, Geometry: &GeometricFeatureDefinition{Kind: op, Inputs: inputs}})
	}
	add("free", "LINE")
	add("cut", "TRIM", sketch, ref("free"))
	add("flat", "COMPOSITE", sketch, ref("cut"))
	add("mixed", "COMPOSITE", ref("flat"), ref("free"))
	add("shift", "TRANSLATE", sketch)
	add("projected", "PROJECT", ref("free"), plane("datum-yz"))
	add("intersection", "INTERSECTION", plane("datum-xy"), plane("datum-yz"))
	tests := []struct {
		input GeometricInput
		want  []string
	}{
		{sketch, []string{"datum-xy"}}, {ref("cut"), []string{"datum-xy"}},
		{ref("flat"), []string{"datum-xy"}}, {ref("mixed"), nil}, {ref("shift"), nil}, {ref("free"), nil},
		{ref("projected"), []string{"datum-yz"}}, {ref("intersection"), []string{"datum-xy", "datum-yz"}},
	}
	for _, tc := range tests {
		options, err := service.surfaceSupportOptions(context.Background(), "doc", m, []GeometricInput{tc.input})
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, o := range options[0] {
			got = append(got, o.Input.PlaneID)
		}
		if !slices.Equal(got, tc.want) {
			t.Errorf("%s supports = %v, want %v", tc.input.FeatureID, got, tc.want)
		}
	}
}
