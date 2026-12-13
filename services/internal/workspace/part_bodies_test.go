package workspace

import (
	"encoding/json"
	"testing"
)

func TestFeatureOwnedBodyDeletionLifecycle(t *testing.T) {
	m := newPartModel()
	m.Features = append(m.Features, testRectangleSketch("profile", "XY"))
	normalizePartModel(&m)
	before, _ := json.Marshal(m)
	payload, _ := json.Marshal(createFeaturePayload{Feature: Feature{ID: "extrude", Type: "LINEAR_EXTRUDE", Profile: "profile", Operation: "NEW_BODY", Length: 10}})
	created, _, err := applyCreateFeature(before, payload)
	if err != nil {
		t.Fatal(err)
	}
	var solid PartModel
	json.Unmarshal(created, &solid)
	if len(solid.Bodies) != 2 || solid.Bodies[1].CreatedByFeatureID != "extrude" {
		t.Fatal("missing generator ownership")
	}
	deletion, _ := json.Marshal(deleteNodePayload{TargetKind: "FEATURE", TargetID: "extrude"})
	after, changes, err := applyDeletePartNode(created, deletion)
	if err != nil {
		t.Fatal(err)
	}
	var result PartModel
	json.Unmarshal(after, &result)
	if len(result.Bodies) != 1 || len(result.Features) != 1 || result.Features[0].ID != "profile" || result.ActiveBodyID != m.ActiveBodyID {
		t.Fatal("generator deletion did not preserve the profile and original Body")
	}
	if err = changes.Finalize(); err != nil {
		t.Fatal(err)
	}
	values, err := modelValues("PART", after, changes)
	if err != nil {
		t.Fatal(err)
	}
	restoredValues, err := changes.Compensate(values)
	if err != nil {
		t.Fatal(err)
	}
	restored, err := applyModelValues("PART", after, restoredValues)
	if err != nil {
		t.Fatal(err)
	}
	json.Unmarshal(restored, &result)
	if len(result.Bodies) != 2 || result.Bodies[1].CreatedByFeatureID != "extrude" || result.ActiveBodyID != solid.ActiveBodyID {
		t.Fatal("compensation lost Body ownership")
	}

	// Later operations must never vanish as a side effect of generator deletion.
	solid.Features = append(solid.Features, Feature{ID: "later", BodyID: solid.ActiveBodyID, Type: "LINEAR_EXTRUDE", Profile: "profile", Operation: "ADD", Length: 20})
	dependent, _ := json.Marshal(solid)
	retained, _, err := applyDeletePartNode(dependent, deletion)
	if err != nil {
		t.Fatal(err)
	}
	var kept PartModel
	json.Unmarshal(retained, &kept)
	if len(kept.Features) != 2 || kept.Features[1].ID != "later" || len(kept.Bodies) != 2 || kept.Bodies[1].CreatedByFeatureID != "" {
		t.Fatal("surviving definitions or Body ownership lost")
	}

}

func TestBodyRejectsMissingCreatingFeature(t *testing.T) {
	m := newPartModel()
	m.Bodies[0].CreatedByFeatureID = "missing"
	if err := validatePartStructure(m); err == nil {
		t.Fatal("dangling Body owner accepted")
	}
}

func TestPartTreeLocalizesOnlyBodyIssues(t *testing.T) {
	m := newPartModel()
	m.Features = []Feature{{ID: "failed", Type: "FILLET", BodyID: m.ActiveBodyID, EvaluationStatus: "FAILED"}, {ID: "blocked", Type: "SKETCH", BodyID: m.ActiveBodyID, EvaluationStatus: "BLOCKED"}}
	v := DocumentView{Part: &m, StructureTree: &DocumentStructureNode{Kind: "PART", VersionID: "v"}}
	v.Document.VersionID = "v"
	health := map[string]*DocumentHealth{"v": {Severity: HealthError}}
	applyDocumentHealth(&v, health)
	if v.StructureTree.Health != nil || v.Document.Health != health["v"] {
		t.Fatal("local issue should not duplicate on the tree root or clear revision health")
	}
	previous := clonePartModel(m)
	m.Features = append(m.Features, Feature{ID: "added", Type: "LINEAR_EXTRUDE", BodyID: m.ActiveBodyID, EvaluationStatus: "BLOCKED"})
	if inheritedPartFailures(previous, m) {
		t.Fatal("new blocked feature classified as inherited")
	}
	m.DatumPoints = append(m.DatumPoints, DatumPoint{ID: "point", EvaluationStatus: "FAILED"})
	applyDocumentHealth(&v, health)
	if v.StructureTree.Health != health["v"] {
		t.Fatal("Part-level failure disappeared")
	}
	previous = clonePartModel(m)
	m.Features = append(m.Features, Feature{ID: "independent", Type: "SKETCH", BodyID: m.ActiveBodyID})
	if !inheritedPartFailures(previous, m) {
		t.Fatal("unchanged datum failure blocked independent work")
	}
	m.DatumPoints[len(m.DatumPoints)-1].EvaluationStatus = "BLOCKED"
	if inheritedPartFailures(previous, m) {
		t.Fatal("change of failure status was ignored")
	}
	if inheritedPartFailures(previous, newPartModel()) {
		t.Fatal("error without a failed definition was ignored")
	}
}
