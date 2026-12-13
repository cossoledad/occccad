package workspace

import (
	"math"
	"testing"
)

func TestExtrusionLimitRolesAndInactiveInputs(t *testing.T) {
	stock := Feature{ID: "base", BodyID: "stock", Type: "LINEAR_EXTRUDE"}
	earlier := map[string]Feature{"base": stock}
	f := Feature{ID: "cut", BodyID: stock.BodyID, Type: stock.Type, Operation: "REMOVE", Extent: "TO_LAST", OppositeExtent: "TO_NEXT", EndOffset: -1, OppositeOffset: 2}
	if err := validateSolidStage(f, earlier); err != nil {
		t.Fatal(err)
	}
	slots := map[string]float64{}
	for _, p := range extrudeParameters(f) {
		slots[p.slot] = p.value
	}
	if slots["oppositeOffset"] != 2 || slots["endOffset"] != -1 || hasSecondLength(f) || featureHasDrivingLength(f) {
		t.Fatal("limit roles", slots)
	}
	if err := validateSolidStage(f, nil); err == nil {
		t.Fatal("accepted missing stock")
	}
	for _, change := range []func(*Feature){
		func(v *Feature) { v.OppositeOffset = math.Inf(1) },
		func(v *Feature) { v.OppositeExtent = "FINITE" },
		func(v *Feature) { v.Extent = "SYMMETRIC" },
		func(v *Feature) { v.Operation = "NEW_BODY" },
		func(v *Feature) { v.ExtrusionVector = &[3]float64{} },
		func(v *Feature) { angle := 90.; v.ExtrusionDraft = &angle },
		func(v *Feature) { *v = Feature{Type: "HOLE", ExtrusionVector: &[3]float64{0, 0, 1}} },
	} {
		bad := f
		change(&bad)
		if err := validateSolidStage(bad, earlier); err == nil {
			t.Fatalf("invalid limit accepted %+v", bad)
		}
	}
}

func TestExtrusionReferenceRoles(t *testing.T) {
	earlier := map[string]Feature{"first": {ID: "first", Type: "SKETCH", Sketch: &SketchFeature{}}, "other": {ID: "other", Type: "SKETCH", Sketch: &SketchFeature{}}}
	f := Feature{ID: "pad", Type: "LINEAR_EXTRUDE", Operation: "ADD", Profile: "first", AdditionalProfiles: []SketchProfileInput{{SketchID: "other"}}, Extent: "TO_PLANE", TerminationPlaneID: "upper", OppositeExtent: "TO_PLANE", OppositePlaneID: "lower", ExtrusionDirection: &GeometricInput{Kind: "PLANE", PlaneID: "direction"}}
	if err := validateSolidStage(f, earlier); err != nil {
		t.Fatal(err)
	}
	roles := map[string]string{}
	for _, v := range featureInputs(f) {
		roles[v.FeatureID] = v.Role
	}
	for id, role := range map[string]string{"first": "PROFILE", "other": "PROFILE", "upper": "TERMINATION_PLANE", "lower": "OPPOSITE_PLANE", "direction": "EXTRUSION_DIRECTION"} {
		if roles[id] != role {
			t.Fatal(id, roles)
		}
	}
	for _, mutate := range []func(*Feature){
		func(b *Feature) { b.OppositePlaneID = "" },
		func(b *Feature) { b.OppositeExtent = "FINITE"; b.Length2 = 2 },
		func(b *Feature) { b.OppositeExtent = "TO_SURFACE"; b.OppositePlaneID = "" },
		func(b *Feature) { b.AdditionalProfiles = []SketchProfileInput{{SketchID: "first"}} },
		func(b *Feature) { b.AdditionalProfiles = []SketchProfileInput{{SketchID: "later"}} },
		func(b *Feature) { b.ExtrusionVector = &[3]float64{0, 0, 1} },
		func(b *Feature) { b.ProfileFace = &FeatureSelection{} },
	} {
		invalid := f
		mutate(&invalid)
		if err := validateSolidStage(invalid, earlier); err == nil {
			t.Fatal("conflicting extrusion references accepted", invalid)
		}
	}
}
