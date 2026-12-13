//go:build integration

package control

import (
	"encoding/json"
	"fmt"
	"math"
	"net"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/occccad/occccad/internal/artifact"
	"github.com/occccad/occccad/internal/database"
	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
	"github.com/occccad/occccad/internal/testsupport"
	"github.com/occccad/occccad/internal/workspace"
)

func TestSolidBooleanLifecycleThroughRouter(t *testing.T) {
	binary, url := os.Getenv("OCCCCAD_GEOMETRY_WORKER_BIN"), os.Getenv("OCCCCAD_DATABASE_URL")
	if binary == "" || url == "" {
		t.Skip("requires configured development database and Worker")
	}
	db, err := database.Open(t.Context(), url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	if err = database.Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	_ = listener.Close()
	directory := testsupport.Environment(t).DataDirectory
	pool := NewGeometryPool(t.Context(), GeometryPoolConfig{WorkerBinary: binary, WorkerHost: "127.0.0.1", FirstWorkerPort: port, DataDirectory: directory, LogDirectory: testsupport.Environment(t).LogDirectory})
	t.Cleanup(pool.Close)
	if err = pool.Start(); err != nil {
		t.Fatal(err)
	}
	client, err := openDevelopmentGeometry(t, pool)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = client.Close() })
	store, developmentStaging, err := artifact.OpenConfigured(t.Context(), testsupport.Environment(t).DataDirectory)
	if err != nil {
		t.Fatal(err)
	}
	artifacts := artifact.NewService(db, store, developmentStaging)
	service := workspace.NewWithArtifacts(db, client, artifacts)
	diagnostics := openDevelopmentDiagnostics(t)
	service.SetDiagnosticArtifactStore(diagnostics)
	view, err := service.CreateDocument(t.Context(), workspace.CreateDocumentRequest{ActorID: p6Actor, Type: "PART", Name: "Solid Boolean lifecycle"})
	if err != nil {
		t.Fatal(err)
	}
	doc := view.Document.ID
	sequence := 0
	apply := func(request workspace.CommandRequest) workspace.DocumentView {
		t.Helper()
		sequence++
		request.ActorID = p6Actor
		request.RequestID = fmt.Sprintf("%s-solid-%d", doc, sequence)
		if request.Type == "CREATE_MODIFY_FEATURE" || (request.Type == "CREATE_SOLID_FEATURE" && request.Feature != nil && request.Feature.Type == "LOFT") {
			head := view.Document.VersionID
			candidate, e := service.PreviewCommand(t.Context(), doc, request)
			if e != nil || candidate.Artifact == nil || measuredArtifactVolume(t, candidate.Artifact) <= 0 {
				t.Fatalf("%s preview: %v %+v", request.Type, e, candidate.Artifact)
			}
			if candidate.PreviewFeatureID == "" {
				t.Fatalf("%s preview has no feature contribution identity", request.Type)
			}
			unchanged, e := service.GetDocument(t.Context(), doc, p6Actor)
			if e != nil || unchanged.Document.VersionID != head {
				t.Fatal("feature preview changed Head")
			}
		}
		v, e := service.ApplyCommand(t.Context(), doc, request)
		if e != nil {
			t.Fatalf("%s: %v", request.Type, e)
		}
		return v
	}
	rectangle := func(x, y, w, h, length float64) workspace.Feature {
		t.Helper()
		view = apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
		sketch := view.Part.Features[len(view.Part.Features)-1].ID
		view = apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: sketch, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: x, Y: y}, Second: &workspace.SketchPoint2{X: x + w, Y: y + h}}}})
		view = apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", SketchID: sketch, Generator: "LINEAR_EXTRUDE", Operation: "NEW_BODY", Length: length})
		return view.Part.Features[len(view.Part.Features)-1]
	}
	base := rectangle(0, 0, 20, 20, 10)
	// The snapshot used for naming must be exactly the one used for expansion.
	edgeRequest := workspace.FeatureInputRequest{VersionID: view.Document.VersionID, BodyID: base.BodyID, Kind: "EDGE", LocalID: 1, EdgeScope: "SIMILAR"}
	for _, body := range view.Part.Bodies {
		if body.ID == base.BodyID {
			edgeRequest.GeometryKey = body.GeometryKey
		}
	}
	for _, tc := range []struct {
		scope, kind string
		count       int
		problem     string
	}{
		{"SIMILAR", "EDGE", 4, ""}, {"TANGENT", "EDGE", 1, ""}, {"CONTINUOUS", "EDGE", 0, "EDGE_SCOPE_BRANCH"},
		{"LOOP", "EDGE", 0, "EDGE_SCOPE_BRANCH"}, {"OUTER", "FACE", 4, ""}, {"INNER", "FACE", 0, "EDGE_SCOPE_NO_BOUNDARY"},
		{"OUTER", "EDGE", 0, "EDGE_SCOPE_INVALID"},
	} {
		request := edgeRequest
		request.Kind, request.EdgeScope = tc.kind, tc.scope
		got, err := service.GetFeatureInput(t.Context(), doc, request)
		if tc.problem != "" {
			if err == nil || !strings.Contains(err.Error(), tc.problem) {
				t.Fatalf("%s: expected %s, got %v", tc.scope, tc.problem, err)
			}
			continue
		}
		if err != nil || len(got.Edges) != tc.count {
			t.Fatalf("%s: got %d edges: %v", tc.scope, len(got.Edges), err)
		}
		for _, m := range got.Edges {
			if m.LocalID == 0 || m.Definition.Selection.SourceBodyID != base.BodyID || m.Definition.Selection.ExpectedType != modelcore.PersistentTopologyEdge || m.Definition.Selection.Validate() != nil {
				t.Fatal("unbound member")
			}
		}
	}
	tool := rectangle(5, 5, 5, 5, 20)
	if _, err := service.GetFeatureInput(t.Context(), doc, edgeRequest); err == nil {
		t.Fatal("accepted stale edge query")
	}
	before := view.Document.VersionID
	input := workspace.CommandRequest{Type: "CREATE_BOOLEAN_FEATURE", BodyID: base.BodyID, Operation: "REMOVE", Tools: []workspace.FeatureStageRef{{BodyID: tool.BodyID, FeatureID: tool.ID}}, RequestID: doc + "-preview", ActorID: p6Actor}
	preview, err := service.PreviewCommand(t.Context(), doc, input)
	if err != nil {
		t.Fatal(err)
	}
	if preview.Artifact == nil || math.Abs(measuredArtifactVolume(t, preview.Artifact)-3750) > 1e-6 {
		t.Fatalf("incorrect exact preview: %+v", preview.Artifact)
	}
	reopened, err := service.GetDocument(t.Context(), doc, p6Actor)
	if err != nil {
		t.Fatal(err)
	}
	if reopened.Document.VersionID != before {
		t.Fatal("preview mutated head")
	}
	view = apply(input)
	boolean := view.Part.Features[len(view.Part.Features)-1]
	check := func(v workspace.DocumentView, volume float64, consumed bool) {
		t.Helper()
		for _, b := range v.Part.Bodies {
			if b.ID == base.BodyID {
				if a := v.Artifacts[b.GeometryKey]; math.Abs(measuredArtifactVolume(t, a)-volume) > 1e-6 {
					t.Fatalf("volume %v want %v", measuredArtifactVolume(t, a), volume)
				}
			}
			if b.ID == tool.BodyID && (b.Consumed != consumed || !b.Visible) {
				t.Fatal("incorrect tool output/visibility")
			}
		}
	}
	check(view, 3750, true)
	view = apply(workspace.CommandRequest{Type: "UNDO"})
	check(view, 4000, false)
	view = apply(workspace.CommandRequest{Type: "REDO"})
	check(view, 3750, true)
	var digest string
	var find func([]workspace.DocumentStructureNode)
	find = func(nodes []workspace.DocumentStructureNode) {
		for _, n := range nodes {
			if n.EntityID == boolean.ID {
				digest = n.DefinitionDigest
			}
			find(n.Children)
		}
	}
	find([]workspace.DocumentStructureNode{*view.StructureTree})
	boolean.KeepTools = true
	view = apply(workspace.CommandRequest{Type: "EDIT_FEATURE", TargetID: boolean.ID, ExpectedFeatureDigest: digest, Feature: &boolean})
	check(view, 3750, false)
	// Change both target and explicit tool stage; Body identities remain stable.
	digest = ""
	find([]workspace.DocumentStructureNode{*view.StructureTree})
	swapped := boolean
	swapped.BodyID = tool.BodyID
	swapped.Tools = []workspace.FeatureStageRef{{BodyID: base.BodyID, FeatureID: base.ID}}
	swapped.Operation = "INTERSECT"
	view = apply(workspace.CommandRequest{Type: "EDIT_FEATURE", TargetID: boolean.ID, ExpectedFeatureDigest: digest, Feature: &swapped})
	for _, body := range view.Part.Bodies {
		if body.ID == tool.BodyID && math.Abs(measuredArtifactVolume(t, view.Artifacts[body.GeometryKey])-250) > 1e-6 {
			t.Fatal("editing Boolean target/tool failed")
		}
	}
	view = apply(workspace.CommandRequest{Type: "UNDO"})
	check(view, 3750, false)
	service = workspace.NewWithArtifacts(db, client, artifacts)
	service.SetDiagnosticArtifactStore(diagnostics)
	reopened, err = service.GetDocument(t.Context(), doc, p6Actor)
	if err != nil {
		t.Fatal(err)
	}
	check(reopened, 3750, false)
	view = apply(workspace.CommandRequest{Type: "DELETE_NODE", TargetKind: "FEATURE", TargetID: boolean.ID})
	check(view, 4000, false)
	view = apply(workspace.CommandRequest{Type: "UNDO"})
	check(view, 3750, false)
	// First acceptance chain: cross-Body cut -> persistent edge chamfer -> upstream edit.
	view = apply(workspace.CommandRequest{Type: "SET_ACTIVE_BODY", BodyID: base.BodyID})
	pick := findP7TopologyPick(t, service, view, "EDGE", func(_ workspace.TopologyElementProperties, selection modelcore.PersistentSelection) bool {
		return selection.Anchor.FeatureID == base.ID && strings.HasPrefix(selection.Anchor.OutputSlot, "VERTICAL_FROM_PROFILE_ENDPOINTS/")
	})
	modifier := workspace.Feature{Type: "CHAMFER", BodyID: base.BodyID, Length: 1, Selections: []workspace.FeatureSelection{{Selection: pick.Selection, SourceVersionID: pick.SourceVersionID}}}
	view = apply(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &modifier})
	chamfer := view.Part.Features[len(view.Part.Features)-1]
	pick = findP7TopologyPick(t, service, view, "EDGE", func(properties workspace.TopologyElementProperties, _ modelcore.PersistentSelection) bool {
		return properties.GeometryType == "LINE"
	})
	view = apply(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &workspace.Feature{Type: "FILLET", BodyID: base.BodyID, Length: 0.5, Selections: []workspace.FeatureSelection{{Selection: pick.Selection, SourceVersionID: pick.SourceVersionID}}}})
	// Editing restores the exact upstream edge instead of picking the final
	// fillet result. A replacement pick carries its immutable source stage.
	editedFillet := view.Part.Features[len(view.Part.Features)-1]
	editingInput, inputErr := service.GetFeatureInput(t.Context(), doc, workspace.FeatureInputRequest{VersionID: view.Document.VersionID, FeatureID: editedFillet.ID})
	if inputErr != nil {
		t.Fatal(inputErr)
	}
	if len(editingInput.Picks) != 1 || editingInput.SourceFeatureID != chamfer.ID {
		t.Fatal("editing did not restore exact upstream selection")
	}
	expanded, inputErr := service.GetFeatureInput(t.Context(), doc, workspace.FeatureInputRequest{VersionID: view.Document.VersionID, FeatureID: editedFillet.ID, GeometryKey: editingInput.Artifact.GeometryKey, Kind: "EDGE", LocalID: editingInput.Picks[0].LocalID, EdgeScope: "SIMILAR"})
	if inputErr != nil || len(expanded.Edges) == 0 || expanded.Edges[0].Definition.SourceFeatureID != chamfer.ID {
		t.Fatalf("editor edge scope: %v", inputErr)
	}
	rebound, inputErr := service.GetFeatureInput(t.Context(), doc, workspace.FeatureInputRequest{VersionID: view.Document.VersionID, FeatureID: editedFillet.ID, GeometryKey: editingInput.Artifact.GeometryKey, Kind: editingInput.Picks[0].Kind, LocalID: editingInput.Picks[0].LocalID})
	if inputErr != nil || rebound.Selection == nil {
		t.Fatalf("input rebind: %v", inputErr)
	}
	if _, inputErr = service.GetFeatureInput(t.Context(), doc, workspace.FeatureInputRequest{VersionID: view.Document.VersionID, FeatureID: editedFillet.ID, GeometryKey: "wrong-body", Kind: "EDGE", LocalID: editingInput.Picks[0].LocalID}); inputErr == nil {
		t.Fatal("accepted foreign stage geometry")
	}
	unchanged, inputErr := service.GetDocument(t.Context(), doc)
	if inputErr != nil || unchanged.Document.VersionID != view.Document.VersionID {
		t.Fatal("input query changed Head")
	}
	editedFillet.Selections = []workspace.FeatureSelection{*rebound.Selection}
	var inputDigest string
	var findInputDigest func([]workspace.DocumentStructureNode)
	findInputDigest = func(nodes []workspace.DocumentStructureNode) {
		for _, node := range nodes {
			if node.EntityID == editedFillet.ID {
				inputDigest = node.DefinitionDigest
			}
			findInputDigest(node.Children)
		}
	}
	findInputDigest([]workspace.DocumentStructureNode{*view.StructureTree})
	view = apply(workspace.CommandRequest{Type: "EDIT_FEATURE", TargetID: editedFillet.ID, ExpectedFeatureDigest: inputDigest, Feature: &editedFillet})
	if math.Abs(measuredArtifactVolume(t, activeBodyArtifact(t, view))-measuredArtifactVolume(t, activeBodyArtifact(t, unchanged))) > 1e-7 {
		t.Fatal("stage selection edit changed geometry")
	}

	downstream := view.Part.Features[len(view.Part.Features)-1].ID
	expectedVolume := measuredArtifactVolume(t, activeBodyArtifact(t, view))
	if !(expectedVolume < 3750 && expectedVolume > 3700) {
		t.Fatalf("bad chamfer volume %g", expectedVolume)
	}
	view = apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: "parameter:" + base.ID + ":length", Value: 12, Unit: "mm"})
	if measuredArtifactVolume(t, activeBodyArtifact(t, view)) <= expectedVolume {
		t.Fatal("upstream edit did not recompute chamfer")
	}
	// Excessive radius/distance fails without pretending the previous result is current.
	digest = ""
	var findFeature func([]workspace.DocumentStructureNode, string)
	findFeature = func(nodes []workspace.DocumentStructureNode, id string) {
		for _, n := range nodes {
			if n.EntityID == id && n.PresentationRole != "INPUT_REFERENCE" {
				digest = n.DefinitionDigest
			}
			findFeature(n.Children, id)
		}
	}
	findFeature([]workspace.DocumentStructureNode{*view.StructureTree}, chamfer.ID)
	lastReadyKey := activeBodyArtifact(t, view).GeometryKey
	chamfer.Length = 1000
	view = apply(workspace.CommandRequest{Type: "EDIT_FEATURE", TargetID: chamfer.ID, ExpectedFeatureDigest: digest, Feature: &chamfer})
	var revisionState string
	if e := db.QueryRow(t.Context(), `SELECT state FROM occccad.document_versions WHERE id=$1`, view.Document.VersionID).Scan(&revisionState); e != nil {
		t.Fatal(e)
	}
	for _, f := range view.Part.Features {
		if f.ID == downstream && f.EvaluationStatus != "BLOCKED" {
			t.Fatal("failed descendant is not blocked")
		}
	}
	if revisionState != "FAILED" {
		t.Fatalf("failed feature accepted as %s", revisionState)
	}
	assertArchivedRevision := func(v workspace.DocumentView, mode string) {
		t.Helper()
		items, e := diagnostics.List(t.Context(), doc, 50)
		if e != nil {
			t.Fatal(e)
		}
		for _, item := range items {
			_, raw, e := diagnostics.Read(t.Context(), doc, item.ID, "")
			if e != nil {
				t.Fatal(e)
			}
			var record workspace.OperationDiagnostic
			if e = json.Unmarshal(raw, &record); e != nil {
				t.Fatal(e)
			}
			if record.ResultRevisionID != v.Document.VersionID {
				continue
			}
			if record.Outcome != "ACCEPTED_FAILED_REVISION" || record.Mode != mode || record.Stage != "COMMITTED" || record.BaseRevisionID == "" || len(record.Candidate) == 0 {
				t.Fatal("accepted failure lost its committed snapshot")
			}
			var persistedRaw []byte
			if e = db.QueryRow(t.Context(), `SELECT model_json FROM occccad.document_versions WHERE id=$1`, record.ResultRevisionID).Scan(&persistedRaw); e != nil {
				t.Fatal(e)
			}
			var persisted, candidate any
			if json.Unmarshal(persistedRaw, &persisted) != nil || json.Unmarshal(record.Candidate, &candidate) != nil || !reflect.DeepEqual(persisted, candidate) {
				t.Fatal("archive candidate differs from the committed failed Revision")
			}
			return
		}
		t.Fatal("accepted failed Revision has no retained diagnostic")
	}
	assertArchivedRevision(view, "APPLY")
	assertHidden := func(v workspace.DocumentView) {
		t.Helper()
		for _, b := range v.Part.Bodies {
			if b.ID != base.BodyID {
				continue
			}
			if _, stale := v.Artifacts[lastReadyKey]; b.GeometryKey != "" || stale {
				t.Fatalf("failed Body still exposes stale material: %+v", b)
			}
		}
	}
	assertHidden(view)
	reopened, err = service.GetDocument(t.Context(), doc, p6Actor)
	if err != nil {
		t.Fatal(err)
	}
	assertHidden(reopened)
	if _, e := service.ExchangeExportGraph(t.Context(), doc, workspace.ExchangeExportOptions{}); e == nil {
		t.Fatal("failed Part exported stale result")
	}
	view = apply(workspace.CommandRequest{Type: "RENAME_FEATURE", TargetID: chamfer.ID, Name: "Failed chamfer"})
	assertHidden(view)
	if e := db.QueryRow(t.Context(), `SELECT state FROM occccad.document_versions WHERE id=$1`, view.Document.VersionID).Scan(&revisionState); e != nil || revisionState != "FAILED" {
		t.Fatal("metadata edit cleared failed Revision state")
	}
	view = apply(workspace.CommandRequest{Type: "UNDO"}) // Undo metadata while geometry is still failed.
	assertArchivedRevision(view, "HISTORY")
	assertHidden(view)
	view = apply(workspace.CommandRequest{Type: "UNDO"}) // Undo the invalid dimension.
	view = apply(workspace.CommandRequest{Type: "REDO"}) // Failed definitions are still replayable history.
	assertArchivedRevision(view, "HISTORY")
	if e := db.QueryRow(t.Context(), `SELECT state FROM occccad.document_versions WHERE id=$1`, view.Document.VersionID).Scan(&revisionState); e != nil || revisionState != "FAILED" {
		t.Fatal("redo lost failed definition")
	}
	view = apply(workspace.CommandRequest{Type: "UNDO"})
	for _, body := range view.Part.Bodies {
		if body.ID == base.BodyID && body.GeometryKey == "" {
			t.Fatal("recovery lost geometry")
		}
	}
	if measuredArtifactVolume(t, activeBodyArtifact(t, view)) <= expectedVolume {
		t.Fatal("undo did not recover evaluated output")
	}
	edit := func(feature workspace.Feature) workspace.DocumentView {
		t.Helper()
		digest = ""
		findFeature([]workspace.DocumentStructureNode{*view.StructureTree}, feature.ID)
		return apply(workspace.CommandRequest{Type: "EDIT_FEATURE", TargetID: feature.ID, ExpectedFeatureDigest: digest, Feature: &feature})
	}
	assertReady := func(v workspace.DocumentView) {
		t.Helper()
		for _, f := range v.Part.Features {
			if f.EvaluationStatus == "FAILED" || f.EvaluationStatus == "BLOCKED" {
				t.Fatalf("unexpected %s %s: %s", f.ID, f.EvaluationStatus, f.Diagnostic)
			}
		}
	}
	// Second acceptance chain: draft all walls, shell, then cut a through opening.
	secondBase := rectangle(40, 0, 20, 20, 10)
	view = apply(workspace.CommandRequest{Type: "SET_ACTIVE_BODY", BodyID: secondBase.BodyID})
	var sides []workspace.FeatureSelection
	artifactValue := activeBodyArtifact(t, view)
	for id := uint64(1); id <= p6TopologyCount(t, artifactValue.Topology, "faces"); id++ {
		properties, e := service.GetTopologyElementPropertiesAtVersion(t.Context(), doc, view.Document.VersionID, artifactValue.GeometryKey, "FACE", id)
		if e != nil {
			t.Fatal(e)
		}
		if properties.PersistentSelection != nil && strings.HasPrefix(properties.PersistentSelection.Anchor.OutputSlot, "SIDE_FROM_PROFILE_EDGE/") {
			sides = append(sides, workspace.FeatureSelection{Selection: *properties.PersistentSelection, SourceVersionID: view.Document.VersionID})
		}
	}
	neutral := findP6FacePick(t, service, view, func(properties workspace.TopologyElementProperties, selection modelcore.PersistentSelection) bool {
		return strings.HasPrefix(selection.Anchor.OutputSlot, "START_CAP/")
	})
	view = apply(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &workspace.Feature{Type: "DRAFT", BodyID: secondBase.BodyID, Angle: 5, NeutralPlane: &workspace.FeatureSelection{Selection: neutral.Selection, SourceVersionID: view.Document.VersionID}, Selections: sides}})
	draftFeature := view.Part.Features[len(view.Part.Features)-1]
	draftInput, err := service.GetFeatureInput(t.Context(), doc, workspace.FeatureInputRequest{VersionID: view.Document.VersionID, FeatureID: draftFeature.ID})
	if err != nil || draftInput.NeutralPick == nil || draftInput.NeutralPick.BodyID != secondBase.BodyID || len(draftInput.Picks) != len(sides) {
		t.Fatalf("draft planar input restore: %v %+v", err, draftInput)
	}
	top := findP6FacePick(t, service, view, func(properties workspace.TopologyElementProperties, selection modelcore.PersistentSelection) bool {
		return strings.HasPrefix(selection.Anchor.OutputSlot, "END_CAP/")
	})
	view = apply(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &workspace.Feature{Type: "SHELL", BodyID: secondBase.BodyID, Length: 1, Selections: []workspace.FeatureSelection{{Selection: top.Selection, SourceVersionID: view.Document.VersionID}}}})
	shellFeature := view.Part.Features[len(view.Part.Features)-1]
	shellVolume := measuredArtifactVolume(t, activeBodyArtifact(t, view))
	opening := rectangle(49, -1, 2, 4, 20)
	view = apply(workspace.CommandRequest{Type: "CREATE_BOOLEAN_FEATURE", BodyID: secondBase.BodyID, Operation: "REMOVE", Tools: []workspace.FeatureStageRef{{BodyID: opening.BodyID, FeatureID: opening.ID}}})
	view = apply(workspace.CommandRequest{Type: "SET_ACTIVE_BODY", BodyID: secondBase.BodyID})
	if measuredArtifactVolume(t, activeBodyArtifact(t, view)) >= shellVolume {
		t.Fatal("shell opening did not remove material")
	}
	secondBefore := measuredArtifactVolume(t, activeBodyArtifact(t, view))
	view = apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: "parameter:" + secondBase.ID + ":length", Value: 12, Unit: "mm"})
	assertReady(view)
	if math.Abs(measuredArtifactVolume(t, activeBodyArtifact(t, view))-secondBefore) < 1 {
		t.Fatal("draft/shell chain did not recompute")
	}
	brokenShell := shellFeature
	brokenShell.Length = 1000
	view = edit(brokenShell)
	if view.Part.Features[len(view.Part.Features)-1].EvaluationStatus != "BLOCKED" {
		t.Fatalf("shell failure did not block cut: %s", view.Part.Features[len(view.Part.Features)-1].EvaluationStatus)
	}
	view = edit(shellFeature)
	assertReady(view)
	// Third acceptance chain: three offset datum sections -> loft -> Boolean -> fillet.
	var sections []workspace.LoftSection
	for i := 0; i < 3; i++ {
		view = apply(workspace.CommandRequest{Type: "CREATE_DATUM_PLANE", Name: fmt.Sprintf("Section %d", i), Origin: [3]float64{0, 0, float64(i * 10)}, Normal: [3]float64{0, 0, 1}, UDirection: [3]float64{1, 0, 0}})
		plane := view.Part.DatumPlanes[len(view.Part.DatumPlanes)-1].ID
		view = apply(workspace.CommandRequest{Type: "CREATE_SKETCH", DatumPlaneID: plane})
		sketch := view.Part.Features[len(view.Part.Features)-1].ID
		view = apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: sketch, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: 80, Y: 0}, Second: &workspace.SketchPoint2{X: 100, Y: 20}}}})
		length := 20.0
		sectionSketch := view.Part.Features[len(view.Part.Features)-1]
		view = apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: sketch, Operations: []workspace.SketchOperation{{Type: "ADD_CONSTRAINT", Constraint: &workspace.SketchConstraint{ID: fmt.Sprintf("section-width-%d", i), Kind: "LENGTH", Unit: "mm", Value: &length, References: []workspace.SketchGeometryRef{{Target: "ENTITY", EntityID: sectionSketch.Sketch.Entities[0].ID, SubElement: "WHOLE"}}}}}})
		sections = append(sections, workspace.LoftSection{SketchID: sketch})
	}
	view = apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Feature: &workspace.Feature{Type: "LOFT", Operation: "NEW_BODY", Sections: sections}})
	loft := view.Part.Features[len(view.Part.Features)-1]
	hole := rectangle(85, 5, 5, 5, 25)
	view = apply(workspace.CommandRequest{Type: "CREATE_BOOLEAN_FEATURE", BodyID: loft.BodyID, Operation: "REMOVE", Tools: []workspace.FeatureStageRef{{BodyID: hole.BodyID, FeatureID: hole.ID}}})
	view = apply(workspace.CommandRequest{Type: "SET_ACTIVE_BODY", BodyID: loft.BodyID})
	pick = findP7TopologyPick(t, service, view, "EDGE", func(properties workspace.TopologyElementProperties, _ modelcore.PersistentSelection) bool {
		return properties.GeometryType == "LINE"
	})
	view = apply(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &workspace.Feature{Type: "FILLET", BodyID: loft.BodyID, Length: 0.5, Selections: []workspace.FeatureSelection{{Selection: pick.Selection, SourceVersionID: pick.SourceVersionID}}}})
	if measuredArtifactVolume(t, activeBodyArtifact(t, view)) >= 7500 {
		t.Fatal("loft Boolean/fillet chain volume")
	}
	last := view.Part.Features[len(view.Part.Features)-1]
	finalVolume := measuredArtifactVolume(t, activeBodyArtifact(t, view))
	digest = ""
	findFeature([]workspace.DocumentStructureNode{*view.StructureTree}, last.ID)
	suppress := true
	view = apply(workspace.CommandRequest{Type: "SET_FEATURE_SUPPRESSION", TargetID: last.ID, ExpectedFeatureDigest: digest, Suppressed: &suppress})
	assertReady(view)
	if math.Abs(measuredArtifactVolume(t, activeBodyArtifact(t, view))-7500) > 1e-5 {
		t.Fatalf("suppression did not restore Boolean input: %.12g", measuredArtifactVolume(t, activeBodyArtifact(t, view)))
	}
	if view.Part.Features[len(view.Part.Features)-1].EvaluationStatus != "SUPPRESSED" {
		t.Fatal("suppression was confused with failure")
	}
	view = apply(workspace.CommandRequest{Type: "UNDO"})
	assertReady(view)
	if math.Abs(measuredArtifactVolume(t, activeBodyArtifact(t, view))-finalVolume) > 1e-6 {
		t.Fatal("modifier undo failed")
	}
	view = apply(workspace.CommandRequest{Type: "REDO"})
	assertReady(view)
	digest = ""
	findFeature([]workspace.DocumentStructureNode{*view.StructureTree}, last.ID)
	suppress = false
	view = apply(workspace.CommandRequest{Type: "SET_FEATURE_SUPPRESSION", TargetID: last.ID, ExpectedFeatureDigest: digest, Suppressed: &suppress})
	assertReady(view)
	view = apply(workspace.CommandRequest{Type: "DELETE_NODE", TargetKind: "FEATURE", TargetID: last.ID})
	if math.Abs(measuredArtifactVolume(t, activeBodyArtifact(t, view))-7500) > 1e-5 {
		t.Fatal("modifier delete failed")
	}
	view = apply(workspace.CommandRequest{Type: "UNDO"})
	assertReady(view)
	loft.Ruled = true
	view = edit(loft)
	assertReady(view)
	if math.Abs(measuredArtifactVolume(t, activeBodyArtifact(t, view))-finalVolume) > 1e-4 {
		t.Fatal("loft edit changed straight prism volume")
	}
	view = apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: "parameter:" + sections[1].SketchID + ":constraint:section-width-1:value", Value: 21, Unit: "mm"})
	assertReady(view)
	if measuredArtifactVolume(t, activeBodyArtifact(t, view)) <= finalVolume {
		t.Fatal("upstream section parameter did not recompute loft/Boolean/fillet")
	}
	view = apply(workspace.CommandRequest{Type: "UNDO"})
	assertReady(view)
	if math.Abs(measuredArtifactVolume(t, activeBodyArtifact(t, view))-finalVolume) > 1e-4 {
		t.Fatal("section history did not recover original loft")
	}
	last.Length = 1000
	view = edit(last)
	if view.Part.Features[len(view.Part.Features)-1].EvaluationStatus != "FAILED" {
		t.Fatal("bad loft-chain fillet not failed")
	}
	view = apply(workspace.CommandRequest{Type: "UNDO"})
	assertReady(view)
	graph, e := service.ExchangeExportGraph(t.Context(), doc, workspace.ExchangeExportOptions{RevisionID: view.Document.VersionID})
	if e != nil {
		t.Fatal(e)
	}
	expectedBodies, expectedSolids := 0, 0
	for _, b := range view.Part.Bodies {
		if b.GeometryKey != "" && !b.Consumed {
			expectedBodies++
			if measuredArtifactVolume(t, view.Artifacts[b.GeometryKey]) > 0 {
				expectedSolids++
			}
		}
	}
	exportedBodies := 0
	for _, d := range graph.Definitions {
		exportedBodies += len(d.Bodies)
	}
	if exportedBodies != expectedSolids {
		t.Fatalf("export includes consumed body: %d want %d", exportedBodies, expectedSolids)
	}
	exported, e := client.ExportExchange(t.Context(), doc+"-export", "STEP", artifact.StagingKey(doc, "solid-chains.step"), graph)
	if e != nil || exported.Size == 0 {
		t.Fatalf("STEP chain export: %v", e)
	}
	product, e := service.CreateDocument(t.Context(), workspace.CreateDocumentRequest{ActorID: p6Actor, Type: "PRODUCT", Name: "Solid Feature output acceptance"})
	if e != nil {
		t.Fatal(e)
	}
	product, e = service.ApplyCommand(t.Context(), product.Document.ID, workspace.CommandRequest{ActorID: p6Actor, RequestID: doc + "-insert", Type: "INSERT_INSTANCE", ReferencedDocumentID: doc})
	if e != nil {
		t.Fatal(e)
	}
	if len(product.ResolvedInstances) != expectedBodies {
		t.Fatalf("Product output count %d want %d", len(product.ResolvedInstances), expectedBodies)
	}
	for _, instance := range product.ResolvedInstances {
		for _, body := range view.Part.Bodies {
			if instance.BodyID == body.ID && body.Consumed {
				t.Fatal("Product exposes consumed Body")
			}
		}
	}
	boolean.KeepTools = false
	view = edit(boolean)
	assertReady(view)
	plan, e := service.GetProductUpdatePlan(t.Context(), product.Document.ID)
	if e != nil || !plan.CanAccept || !plan.HasUpdates {
		t.Fatalf("Product update plan: %+v %v", plan, e)
	}
	product, e = service.ApplyCommand(t.Context(), product.Document.ID, workspace.CommandRequest{ActorID: p6Actor, RequestID: doc + "-update-output", Type: "UPDATE_REFERENCES", UpdatePlanDigest: plan.Digest})
	if e != nil {
		t.Fatal(e)
	}
	if len(product.ResolvedInstances) != expectedBodies-1 {
		t.Fatal("Product did not accept changed tool output participation")
	}
	for _, instance := range product.ResolvedInstances {
		if instance.BodyID == tool.BodyID {
			t.Fatal("Product retained consumed tool")
		}
	}
	pool.Close()
	coldPool := NewGeometryPool(t.Context(), GeometryPoolConfig{WorkerBinary: binary, WorkerHost: "127.0.0.1", FirstWorkerPort: port, DataDirectory: directory, LogDirectory: testsupport.Environment(t).LogDirectory})
	t.Cleanup(coldPool.Close)
	if err = coldPool.Start(); err != nil {
		t.Fatal(err)
	}
	coldClient, err := geometry.Open(serveGeometry(t, coldPool))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = coldClient.Close() })
	coldService := workspace.NewWithArtifacts(db, coldClient, artifacts)
	reopened, err = coldService.GetDocument(t.Context(), doc, p6Actor)
	if err != nil {
		t.Fatal(err)
	}
	if activeBodyArtifact(t, reopened).GeometryID != activeBodyArtifact(t, view).GeometryID {
		t.Fatal("saved chain changed after reopen")
	}
	coldArtifact := activeBodyArtifact(t, reopened)
	properties, e := coldService.GetTopologyElementPropertiesAtVersion(t.Context(), doc, reopened.Document.VersionID, coldArtifact.GeometryKey, "FACE", 1)
	if e != nil || properties.PersistentSelection == nil {
		t.Fatalf("cold BREP/Naming restore: %v", e)
	}

}

func TestDynamicEdgeIntentThroughRouter(t *testing.T) {
	x := newInsertionScene(t)
	x.apply(workspace.CommandRequest{Type: "UNDO"}) // start on the undressed stock
	doc := x.v.Document.ID
	pick := findP7TopologyPick(t, x.s, x.v, "EDGE", func(_ workspace.TopologyElementProperties, p modelcore.PersistentSelection) bool {
		return strings.HasPrefix(p.Anchor.OutputSlot, "VERTICAL_FROM_PROFILE_ENDPOINTS/")
	})
	initial, err := x.s.GetFeatureInput(t.Context(), doc, workspace.FeatureInputRequest{VersionID: x.v.Document.VersionID, BodyID: x.base.BodyID, Kind: "EDGE", GeometryKey: pick.GeometryKey, LocalID: pick.LocalID, EdgeScope: "SIMILAR"})
	if err != nil || len(initial.Edges) != 4 {
		t.Fatalf("initial scope %d: %v", len(initial.Edges), err)
	}
	seed, exclude := initial.Edges[0].Definition, initial.Edges[1].Definition
	exclude.EdgeExcluded = true
	f := workspace.Feature{Type: "CHAMFER", BodyID: x.base.BodyID, Length: 1, EdgeScope: "SIMILAR", Selections: []workspace.FeatureSelection{exclude, seed}}
	for _, tc := range []struct {
		picks []workspace.FeatureSelection
		code  string
	}{
		{[]workspace.FeatureSelection{seed, seed}, "EDGE_SCOPE_INVALID"},
		{[]workspace.FeatureSelection{exclude, seed, exclude}, "EDGE_SCOPE_EXCLUSIONS_MERGED"},
	} {
		invalid := f
		invalid.Selections = tc.picks
		if _, e := x.s.PreviewCommand(t.Context(), doc, x.request(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &invalid})); e == nil || !strings.Contains(e.Error(), tc.code) {
			t.Fatalf("expected %s, got %v", tc.code, e)
		}
	}
	x.apply(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &f})
	featureID := x.v.Part.Features[len(x.v.Part.Features)-1].ID
	check := func(count int, volume float64) {
		t.Helper()
		saved := x.v.Part.Features[len(x.v.Part.Features)-1]
		if saved.ID != featureID || saved.EdgeScope != "SIMILAR" || len(saved.Selections) != 2 || saved.EvaluationStatus != "" {
			t.Fatalf("dynamic definition lost: %s %s", saved.EdgeScope, saved.Diagnostic)
		}
		stage, e := x.s.GetFeatureInput(t.Context(), doc, workspace.FeatureInputRequest{VersionID: x.v.Document.VersionID, FeatureID: featureID})
		if e != nil || len(stage.Edges) != count || len(stage.Picks) != 2 {
			t.Fatalf("editor members %d: %v %s", len(stage.Edges), e, stage.EdgeProblem)
		}
		if got := measuredArtifactVolume(t, activeBodyArtifact(t, x.v)); math.Abs(got-volume) > 1e-5 {
			t.Fatalf("volume %g want %g", got, volume)
		}
	}
	check(4, 8000-30)
	edit := x.request(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: x.base.Profile, AnalyzeSketchPreview: true, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: -3, Y: -3}, Second: &workspace.SketchPoint2{X: 3, Y: 3}}}})
	preview, err := x.s.PreviewCommand(t.Context(), doc, edit)
	if err != nil || len(preview.MemberChanges) != 1 || len(preview.MemberChanges[0].Added) != 4 {
		t.Fatalf("edge delta: %+v %v", preview.MemberChanges, err)
	}
	edit.PreviewID = preview.PreviewID
	x.apply(edit)
	check(8, 8000-720-30+40)
	x.apply(workspace.CommandRequest{Type: "UNDO"})
	check(4, 8000-30)
	x.apply(workspace.CommandRequest{Type: "REDO"})
	check(8, 8000-720-30+40)
}

func TestMaterialScopeThroughRouter(t *testing.T) {
	x := newInsertionScene(t)
	rectangle := func(left, right, low, high float64) string {
		x.apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
		id := x.v.Part.Features[len(x.v.Part.Features)-1].ID
		x.apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: id, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: left, Y: low}, Second: &workspace.SketchPoint2{X: right, Y: high}}}})
		return id
	}
	second := ""
	for _, left := range []float64{20, 40} {
		id := rectangle(left, left+10, -5, 5)
		x.apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", SketchID: id, Generator: "LINEAR_EXTRUDE", Operation: "NEW_BODY", Length: 10})
		if left == 20 {
			second = x.v.Part.Features[len(x.v.Part.Features)-1].BodyID
		}
	}
	x.apply(workspace.CommandRequest{Type: "CREATE_DATUM_PLANE", Name: "Unaffected", Origin: [3]float64{0, 0, 4}, Normal: [3]float64{0, 0, 1}, UDirection: [3]float64{1, 0, 0}})
	tool := rectangle(-2, 40, -1, 1)
	req := workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", BodyID: x.base.BodyID, SketchID: tool, Generator: "LINEAR_EXTRUDE", Operation: "REMOVE", Length: 5}
	head := x.v.Document.VersionID
	req.MaterialScope = &workspace.MaterialScope{Mode: "SELECTED", BodyIDs: []string{x.base.BodyID, x.v.Part.Bodies[len(x.v.Part.Bodies)-1].ID}}
	if _, err := x.s.ApplyCommand(t.Context(), x.v.Document.ID, x.request(req)); err == nil {
		t.Fatal("non-intersecting explicit target accepted")
	}
	req.MaterialScope = &workspace.MaterialScope{Mode: "INTERSECTING"}
	req = x.request(req)
	preview, err := x.s.PreviewCommand(t.Context(), x.v.Document.ID, req)
	if err != nil {
		t.Fatal(err)
	}
	if len(preview.MemberChanges) != 1 || len(preview.MemberChanges[0].Added) != 2 {
		t.Fatalf("membership %+v", preview.MemberChanges)
	}
	req.PreviewID = preview.PreviewID
	x.apply(req)
	check := func(first, next, third float64) {
		t.Helper()
		for _, b := range x.v.Part.Bodies {
			want := third
			if b.ID == x.base.BodyID {
				want = first
			} else if b.ID == second {
				want = next
			}
			a := x.v.Artifacts[b.GeometryKey]
			if got := measuredArtifactVolume(t, &a); math.Abs(got-want) > 1e-6 {
				t.Fatalf("%s: %f != %f", b.Name, got, want)
			}
		}
	}
	check(7870, 900, 1000)
	if x.v.Document.VersionID == head {
		t.Fatal("unchanged revision")
	}
	x.apply(workspace.CommandRequest{Type: "UNDO"})
	check(7990, 1000, 1000)
	x.apply(workspace.CommandRequest{Type: "REDO"})
	check(7870, 900, 1000)
	// A disconnected addition to the tool sketch reaches the third stock.
	edit := x.request(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: tool, AnalyzeSketchPreview: true, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: 42, Y: -1}, Second: &workspace.SketchPoint2{X: 44, Y: 1}}}})
	delta, err := x.s.PreviewCommand(t.Context(), x.v.Document.ID, edit)
	if err != nil || len(delta.MemberChanges) != 1 || len(delta.MemberChanges[0].Added) != 1 {
		t.Fatalf("edit %v %+v", err, delta.MemberChanges)
	}
	edit.PreviewID = delta.PreviewID
	x.apply(edit)
	check(7870, 900, 980)
	x.apply(workspace.CommandRequest{Type: "UNDO"})
	check(7870, 900, 1000)
	x.apply(workspace.CommandRequest{Type: "UNDO"})
	req.MaterialScope = &workspace.MaterialScope{Mode: "SELECTED", BodyIDs: []string{x.base.BodyID, second}}
	req.RequestID = ""
	req.PreviewID = ""
	x.apply(req)
	check(7870, 900, 1000)
}

func TestBatchPlaneThroughRouter(t *testing.T) {
	x := newInsertionScene(t)
	x.apply(workspace.CommandRequest{Type: "UNDO"})
	x.apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	second := x.v.Part.Features[len(x.v.Part.Features)-1].ID
	x.apply(workspace.CommandRequest{Type: "CREATE_DATUM_PLANE", Name: "Offset 4", Origin: [3]float64{0, 0, 4}, Normal: [3]float64{0, 0, 1}, UDirection: [3]float64{1, 0, 0}})
	plane := x.v.Part.DatumPlanes[len(x.v.Part.DatumPlanes)-1].ID
	source := x.v.Part.Features[0].Sketch.Support.DatumPlaneID
	request := x.request(workspace.CommandRequest{Type: "REPLACE_PLANE_REFERENCES", VersionID: x.v.Document.VersionID, PlaneReplacement: &workspace.PlaneReplacement{From: source, To: plane, FeatureIDs: []string{x.base.Profile, second}}})
	preview, err := x.s.PreviewCommand(t.Context(), x.v.Document.ID, request)
	if err != nil || preview.Artifact == nil {
		t.Fatalf("preview %v", err)
	}
	request.PreviewID = preview.PreviewID
	x.apply(request)
	check := func(want string) {
		t.Helper()
		count := 0
		for _, f := range x.v.Part.Features {
			if f.Sketch != nil {
				count++
				if f.Sketch.Support.DatumPlaneID != want {
					t.Fatalf("wrong support %+v", f.Sketch.Support)
				}
			}
		}
		if count != 2 {
			t.Fatal(count)
		}
	}
	check(plane)
	x.apply(workspace.CommandRequest{Type: "UNDO"})
	check(source)
	x.apply(workspace.CommandRequest{Type: "REDO"})
	check(plane)
	request.PlaneReplacement.From = plane
	request.PlaneReplacement.To = "datum-yz"
	request.VersionID = x.v.Document.VersionID
	request.PreviewID = ""
	request.RequestID = ""
	if _, err = x.s.ApplyCommand(t.Context(), x.v.Document.ID, x.request(request)); err == nil {
		t.Fatal("cross-direction replacement accepted")
	}
}

func TestTransferSolidThroughRouter(t *testing.T) {
	x := newInsertionScene(t)
	x.apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	id := x.v.Part.Features[len(x.v.Part.Features)-1].ID
	x.apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: id, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: -1, Y: -1}, Second: &workspace.SketchPoint2{X: 1, Y: 1}}}})
	x.apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", BodyID: x.base.BodyID, SketchID: id, Generator: "LINEAR_EXTRUDE", Operation: "REMOVE", Length: 5})
	cut := x.v.Part.Features[len(x.v.Part.Features)-1]
	x.apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", SketchID: x.base.Profile, Generator: "LINEAR_EXTRUDE", Operation: "NEW_BODY", Length: 10})
	stock := x.v.Part.Features[len(x.v.Part.Features)-1]
	move := x.request(workspace.CommandRequest{Type: "MOVE_FEATURE", BodyID: stock.BodyID, VersionID: x.v.Document.VersionID, FeatureIDs: []string{cut.ID}, ExpectedFeatureDigests: map[string]string{cut.ID: findP6FeatureDigest(t, x.v.StructureTree, cut.ID)}, ExpectedFeatureOrderDigest: x.v.FeatureOrderDigest, AnchorFeatureID: stock.ID, Placement: "AFTER"})
	result, err := x.s.PreviewCommand(t.Context(), x.v.Document.ID, move)
	if err != nil || len(result.OutputArtifacts) != 1 {
		t.Fatalf("transfer preview %v %d", err, len(result.OutputArtifacts))
	}
	move.PreviewID = result.PreviewID
	x.apply(move)
	check := func(left, right float64) {
		t.Helper()
		for _, b := range x.v.Part.Bodies {
			want := left
			if b.ID == stock.BodyID {
				want = right
			}
			a := x.v.Artifacts[b.GeometryKey]
			if math.Abs(measuredArtifactVolume(t, &a)-want) > 1e-6 {
				t.Fatal("unexpected volume", b.Name)
			}
		}
	}
	check(7990, 3980)
	x.apply(workspace.CommandRequest{Type: "UNDO"})
	check(7970, 4000)
}

func TestEngineeringModifierValuesThroughRouter(t *testing.T) {
	for _, kind := range []string{"FILLET", "VARIABLE", "CHAMFER", "SHELL", "DRAFT", "SPLIT_BODY", "SPLIT_FACE"} {
		t.Run(kind, func(t *testing.T) {
			x := newInsertionScene(t)
			x.apply(workspace.CommandRequest{Type: "UNDO"})
			body := x.base.BodyID
			edge := func(xc, yc float64) workspace.FeatureSelection {
				p, _ := x.pick(x.base.ID, [3]float64{xc, yc, 10})
				return p
			}
			face := func(xc, yc, zc float64) workspace.FeatureSelection {
				p, _ := x.face(x.base.ID, body, body, [3]float64{xc, yc, zc}, false)
				return p
			}
			local := func(p workspace.FeatureSelection, v float64) workspace.FeatureSelection { p.LocalValue = &v; return p }
			f := workspace.Feature{Type: kind, BodyID: body}
			want := 0.
			switch kind {
			case "FILLET", "CHAMFER":
				f.Length = 1
				f.Selections = []workspace.FeatureSelection{local(edge(10, 10), 2), edge(-10, 10), local(edge(-10, -10), 3)}
				want = 8000 - 20.*14/2
				if kind == "FILLET" {
					want = 8000 - 20.*14*(1-math.Pi/4)
				}
			case "VARIABLE":
				f.Type = "FILLET"
				f.Length = 1
				f.Length2 = 2
				f.FilletMode = "VARIABLE_MIDPOINT"
				f.Selections = []workspace.FeatureSelection{edge(10, 10)}
				f.FilletStations = []geometry.FilletStation{{Position: .25, Radius: 1.8}, {Position: .75, Radius: 1.8}}
			case "SHELL":
				f.Length = 1
				f.Selections = []workspace.FeatureSelection{face(0, 0, 20), local(face(10, 0, 10), 3), local(face(0, 0, 0), 2)}
				want = 8000 - 16*18*18
			case "DRAFT":
				f.Angle = 2
				f.NeutralPlaneID = "datum-xy"
				f.Selections = []workspace.FeatureSelection{face(10, 0, 10), local(face(-10, 0, 10), -2)}
				want = 8000
			case "SPLIT_BODY", "SPLIT_FACE":
				f.NeutralPlaneID = "datum-xy"
				f.SplitOffset = 6
				if kind == "SPLIT_BODY" {
					f.SplitKeepSide = "POSITIVE"
					want = 5600
				} else {
					f.Selections = []workspace.FeatureSelection{face(10, 0, 10)}
					want = 8000
				}
			}
			req := x.request(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &f})
			preview, err := x.s.PreviewCommand(t.Context(), x.v.Document.ID, req)
			if err != nil || preview.Artifact == nil {
				t.Fatalf("preview %v", err)
			}
			x.apply(req)
			check := func() {
				for _, b := range x.v.Part.Bodies {
					a := x.v.Artifacts[b.GeometryKey]
					v := measuredArtifactVolume(t, &a)
					target := want
					if b.ID != body {
						target = 8000 - want
					}
					if target == 0 && !(v < 8000 && v > 7960) || target != 0 && math.Abs(v-target) > 1e-4 {
						t.Fatalf("%s volume %.8g want %g", b.ID, v, target)
					}
				}
			}
			check()
			x.apply(workspace.CommandRequest{Type: "UNDO"})
			x.apply(workspace.CommandRequest{Type: "REDO"})
			check()
			if kind == "SPLIT_BODY" {
				for _, owner := range x.v.Part.Features {
					if owner.Type != "SPLIT_BODY" {
						continue
					}
					x.apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: "parameter:" + owner.ID + ":splitOffset", Unit: "mm", Value: 8})
					want = 4800
					check()
				}
			}
		})
	}
}
