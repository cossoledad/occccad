package workspace

import (
	"math"
	"testing"

	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
)

func TestLocalModifierParameterDomains(t *testing.T) {
	value, steep := 2., 90.
	edge := FeatureSelection{Selection: modelcore.PersistentSelection{ExpectedType: modelcore.PersistentTopologyEdge}, LocalValue: &value}
	opening := FeatureSelection{Selection: modelcore.PersistentSelection{ExpectedType: modelcore.PersistentTopologyFace}}
	wall := opening
	wall.LocalValue = &value
	side := opening
	side.LocalValue = &steep
	for name, f := range map[string]Feature{
		"no opening":        {Type: "SHELL", Selections: []FeatureSelection{wall}},
		"outward":           {Type: "SHELL", Selections: []FeatureSelection{opening, wall}, Reversed: true},
		"edge on wall":      {Type: "SHELL", Selections: []FeatureSelection{opening, edge}},
		"draft limit":       {Type: "DRAFT", Selections: []FeatureSelection{side}},
		"face radius":       {Type: "FILLET", Selections: []FeatureSelection{wall}},
		"dynamic":           {Type: "FILLET", EdgeScope: "LOOP", Selections: []FeatureSelection{edge}},
		"conflicting group": {Type: "FILLET", FilletMode: "TWO_RADII", Selections: []FeatureSelection{edge}},
		"nonuniform":        {Type: "CHAMFER", ChamferMode: "TWO_DISTANCES", Selections: []FeatureSelection{edge}},
		"split misuse":      {Type: "FILLET", SplitOffset: 1},
		"split invalid":     {Type: "SPLIT_FACE", SplitOffset: math.NaN()},
	} {
		if validateModifierValues(f) == nil {
			t.Errorf("%s accepted", name)
		}
	}
	for _, positions := range [][]float64{{0}, {.5}, {1}, {.2, .2}, {.8, .2}, {math.NaN()}} {
		f := Feature{Type: "FILLET", FilletMode: "VARIABLE_MIDPOINT"}
		for _, u := range positions {
			f.FilletStations = append(f.FilletStations, geometry.FilletStation{Position: u, Radius: 1})
		}
		if validateModifierValues(f) == nil {
			t.Errorf("stations %v accepted", positions)
		}
	}
}
