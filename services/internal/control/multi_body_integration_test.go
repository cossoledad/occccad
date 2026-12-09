//go:build integration

package control

import (
	"encoding/json"
	"fmt"
	"math"
	"net"
	"os"
	"reflect"
	"testing"

	"github.com/occccad/occccad/internal/artifact"
	"github.com/occccad/occccad/internal/database"
	"github.com/occccad/occccad/internal/modelcore"
	"github.com/occccad/occccad/internal/testsupport"
	"github.com/occccad/occccad/internal/workspace"
)

func TestMultiBodyIndependentGeometryAndHistory(t *testing.T) {
	binary, url := os.Getenv("OCCCCAD_GEOMETRY_WORKER_BIN"), os.Getenv("OCCCCAD_DATABASE_URL")
	if binary == "" || url == "" {
		t.Skip("requires configured development database and real Worker")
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
	listener.Close()
	dir := testsupport.Environment(t).DataDirectory
	pool := NewGeometryPool(t.Context(), GeometryPoolConfig{WorkerBinary: binary, WorkerHost: "127.0.0.1", FirstWorkerPort: port, DataDirectory: dir, LogDirectory: testsupport.Environment(t).LogDirectory})
	t.Cleanup(pool.Close)
	if err = pool.Start(); err != nil {
		t.Fatal(err)
	}
	client, err := openDevelopmentGeometry(t, pool)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { client.Close() })
	local, developmentStaging, err := artifact.OpenConfigured(t.Context(), testsupport.Environment(t).DataDirectory)
	if err != nil {
		t.Fatal(err)
	}
	store := artifact.NewService(db, local, developmentStaging)
	service := workspace.NewWithArtifacts(db, client, store)
	part, err := service.CreateDocument(t.Context(), workspace.CreateDocumentRequest{ActorID: p6Actor, Type: "PART", Name: "Multi Body"})
	if err != nil {
		t.Fatal(err)
	}
	seq := 0
	apply := func(req workspace.CommandRequest) workspace.DocumentView {
		t.Helper()
		seq++
		req.ActorID = p6Actor
		req.RequestID = fmt.Sprintf("%s-%d", part.Document.ID, seq)
		v, e := service.ApplyCommand(t.Context(), part.Document.ID, req)
		if e != nil {
			t.Fatalf("%s: %v", req.Type, e)
		}
		part = v
		return v
	}
	rectangle := func(body string, x, y, w, h float64) string {
		t.Helper()
		apply(workspace.CommandRequest{Type: "CREATE_SKETCH", BodyID: body, Plane: "XY"})
		id := part.Part.Features[len(part.Part.Features)-1].ID
		apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: id, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: x, Y: y}, Second: &workspace.SketchPoint2{X: x + w, Y: y + h}}}})
		return id
	}
	extrude := func(body, sketch, op string, length float64) {
		t.Helper()
		apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", BodyID: body, SketchID: sketch, Generator: "LINEAR_EXTRUDE", Operation: op, Length: length})
	}
	first := part.Part.ActiveBodyID
	extrude(first, rectangle(first, 0, 0, 10, 10), "ADD", 10)
	apply(workspace.CommandRequest{Type: "CREATE_BODY"})
	second := part.Part.ActiveBodyID
	extrude(second, rectangle(second, 30, 0, 10, 10), "ADD", 10)
	if len(part.Part.Bodies) != 2 || part.Artifact != nil {
		t.Fatal("Part must expose bodies, not one artifact")
	}
	baseline := part
	secondKey := part.Part.Bodies[1].GeometryKey
	for _, b := range part.Part.Bodies {
		a := part.Artifacts[b.GeometryKey]
		if len(a.Representations) != 3 || a.BodyID != b.ID || !a.Naming.CanBind {
			t.Fatalf("incomplete body: %+v %+v", b, a)
		}
		for _, r := range a.Representations {
			_, reader, e := store.Open(t.Context(), r.ObjectID)
			if e != nil {
				t.Fatal(e)
			}
			reader.Close()
		}
	}
	// Pick the outside walls by their measured position in the fixture. Persist
	// the returned semantic selection, never the traversal index.
	wall := func(bodyID, geometryKey string, x float64) modelcore.PersistentSelection {
		t.Helper()
		count := p6TopologyCount(t, part.Artifacts[geometryKey].Topology, "faces")
		for i := uint64(1); i <= count; i++ {
			p, err := service.GetTopologyElementPropertiesAtVersion(t.Context(), part.Document.ID, baseline.Document.VersionID, geometryKey, "FACE", i)
			if err != nil {
				t.Fatal(err)
			}
			if math.Abs(queriedTopologyCenter(t, p)[0]-x) < 1e-7 && p.PersistentSelection != nil && p.PersistentSelection.SourceBodyID == bodyID {
				return *p.PersistentSelection
			}
		}
		t.Fatalf("missing stock wall at x=%v", x)
		return modelcore.PersistentSelection{}
	}
	baselineFirstKey := part.Part.Bodies[0].GeometryKey
	selections := map[string]modelcore.PersistentSelection{first: wall(first, baselineFirstKey, 0), second: wall(second, secondKey, 30)}
	splitWall := wall(first, baselineFirstKey, 10)
	if _, e := service.BindPersistentSelection(t.Context(), part.Document.ID, workspace.BindPersistentSelectionRequest{BodyID: first, SourceVersionID: part.Document.VersionID, GeometryKey: secondKey, Kind: "FACE", LocalID: 1}); e == nil {
		t.Fatal("cross Body locator accepted")
	}
	extrude(first, rectangle(first, 2, 2, 2, 2), "REMOVE", 10)
	if part.Part.Bodies[1].GeometryKey != secondKey || part.Artifacts[secondKey].Representations["NAMING"] != baseline.Artifacts[secondKey].Representations["NAMING"] {
		t.Fatal("unmodified Body regenerated")
	}
	resolution, e := service.ResolvePersistentSelection(t.Context(), part.Document.ID, workspace.ResolvePersistentSelectionRequest{Selection: selections[second], SourceVersionID: baseline.Document.VersionID, TargetVersionID: part.Document.VersionID, PolicyDigest: modelcore.TopologyNamingPolicyDigest})
	if e != nil || resolution.Status != modelcore.SelectionResolved {
		t.Fatalf("unchanged body resolve: %+v %v", resolution, e)
	}

	// ADD and preview promotion retain the other Body's frozen representation.
	sketch := rectangle(first, 8, 2, 4, 4)
	seq++
	request := workspace.CommandRequest{ActorID: p6Actor, RequestID: fmt.Sprintf("%s-%d", part.Document.ID, seq), Type: "CREATE_SOLID_FEATURE", BodyID: first, SketchID: sketch, Generator: "LINEAR_EXTRUDE", Operation: "ADD", Length: 10}
	preview, e := service.PreviewCommand(t.Context(), part.Document.ID, request)
	if e != nil || preview.Artifact == nil || preview.Artifact.BodyID != first {
		t.Fatalf("Body preview: %+v %v", preview, e)
	}
	request.PreviewID = preview.PreviewID
	part, e = service.ApplyCommand(t.Context(), part.Document.ID, request)
	if e != nil {
		t.Fatal(e)
	}
	if part.Part.Bodies[1].GeometryKey != secondKey {
		t.Fatal("preview commit changed sibling Body")
	}
	beforeDelete := part
	resolve := func(sel modelcore.PersistentSelection, v workspace.DocumentView) modelcore.SelectionResolution {
		t.Helper()
		r, err := service.ResolvePersistentSelection(t.Context(), part.Document.ID, workspace.ResolvePersistentSelectionRequest{Selection: sel, SourceVersionID: baseline.Document.VersionID, TargetVersionID: v.Document.VersionID, PolicyDigest: modelcore.TopologyNamingPolicyDigest})
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	originalFaces := map[string]modelcore.SelectionResolution{}
	for id, sel := range selections {
		r := resolve(sel, beforeDelete)
		if r.Status != modelcore.SelectionResolved || len(r.Candidates) != 1 {
			t.Fatal("stock wall not unique before delete", id, r.Status)
		}
		originalFaces[id] = r
	}
	if r := resolve(splitWall, beforeDelete); r.Status != modelcore.SelectionAmbiguous || len(r.Candidates) != 2 {
		t.Fatal("split wall must require reselection", r.Status, len(r.Candidates))
	}
	apply(workspace.CommandRequest{Type: "DELETE_BODY", BodyID: first})
	if len(part.Part.Bodies) != 1 {
		t.Fatal("delete")
	}
	apply(workspace.CommandRequest{Type: "UNDO"})
	if len(part.Part.Bodies) != 2 {
		t.Fatal("undo did not restore two bodies")
	}
	for _, prior := range beforeDelete.Part.Bodies {
		var restored workspace.Artifact
		for _, body := range part.Part.Bodies {
			if body.ID == prior.ID {
				restored = part.Artifacts[body.GeometryKey]
			}
		}
		original := beforeDelete.Artifacts[prior.GeometryKey]
		// GeometryKey also identifies the frozen computation prefix. Compare the
		// actual BREP/Naming and the same source selection in both revisions.
		if original.Representations["BREP"].Digest == "" || restored.Representations["BREP"].Digest != original.Representations["BREP"].Digest || restored.GeometryID != original.GeometryID || restored.Representations["NAMING"].Digest != original.Representations["NAMING"].Digest {
			t.Fatal("undo changed Body contents", prior.ID)
		}
		old, now := originalFaces[prior.ID], resolve(selections[prior.ID], part)
		if now.Status != modelcore.SelectionResolved || len(now.Candidates) != 1 {
			t.Fatal("restored wall is not unique", prior.ID, now.Status)
		}
		if old.Candidates[0].Evidence.EvidenceDigest != now.Candidates[0].Evidence.EvidenceDigest || !reflect.DeepEqual(old.Candidates[0].SemanticRef, now.Candidates[0].SemanticRef) {
			t.Fatal("undo changed face identity", prior.ID)
		}
	}
	apply(workspace.CommandRequest{Type: "REDO"})
	if len(part.Part.Bodies) != 1 {
		t.Fatal("redo")
	}
	apply(workspace.CommandRequest{Type: "UNDO"})
	apply(workspace.CommandRequest{Type: "SET_BODY_VISIBILITY", BodyID: second, Visible: false})
	if part.Part.Bodies[1].Visible {
		t.Fatal("hide")
	}
	apply(workspace.CommandRequest{Type: "RENAME_BODY", BodyID: second, Name: "Second"})
	apply(workspace.CommandRequest{Type: "SET_ACTIVE_BODY", BodyID: first})
	product, e := service.CreateDocument(t.Context(), workspace.CreateDocumentRequest{ActorID: p6Actor, Type: "PRODUCT", Name: "Multi Body Product"})
	if e != nil {
		t.Fatal(e)
	}
	product, e = service.ApplyCommand(t.Context(), product.Document.ID, workspace.CommandRequest{ActorID: p6Actor, RequestID: product.Document.ID + "-insert", Type: "INSERT_INSTANCE", ReferencedDocumentID: part.Document.ID})
	if e != nil {
		t.Fatal(e)
	}
	if len(product.ResolvedInstances) != 2 || len(product.Artifacts) != 2 {
		t.Fatalf("occurrence bodies: %+v", product.ResolvedInstances)
	}
	raw, _ := json.Marshal(part)
	var view map[string]json.RawMessage
	json.Unmarshal(raw, &view)
	if _, ok := view["artifact"]; ok {
		t.Fatal("single Part artifact remains")
	}
	graph, e := service.ExchangeExportGraph(t.Context(), part.Document.ID, workspace.ExchangeExportOptions{Visibility: "ALL"})
	if e != nil {
		t.Fatal(e)
	}
	if len(graph.Definitions) != 1 || len(graph.Definitions[0].Bodies) != 2 {
		t.Fatal("export split business Part definition")
	}
	exported, e := client.ExportExchange(t.Context(), part.Document.ID+"-export", "STEP", artifact.StagingKey(part.Document.ID, "multi.step"), graph)
	if e != nil {
		t.Fatal(e)
	}
	inspected, e := client.InspectExchange(t.Context(), part.Document.ID+"-inspect", "STEP", exported)
	if e != nil {
		t.Fatal(e)
	}
	if len(inspected.Definitions) != 1 || inspected.Definitions[0].Kind != "PART" {
		t.Fatal("multi-body export changed Part business identity")
	}
	// NEW_BODY is structural and Undo/Redo must cover its Body and feature together.
	thirdSketch := rectangle(first, 50, 0, 2, 2)
	extrude(first, thirdSketch, "NEW_BODY", 2)
	if len(part.Part.Bodies) != 3 || part.Part.ActiveBodyID == first {
		t.Fatal("NEW_BODY did not create a Body")
	}
	apply(workspace.CommandRequest{Type: "UNDO"})
	if len(part.Part.Bodies) != 2 {
		t.Fatal("NEW_BODY undo")
	}
	apply(workspace.CommandRequest{Type: "REDO"})
	if len(part.Part.Bodies) != 3 {
		t.Fatal("NEW_BODY redo")
	}

	// Deleting the generator removes its Body, retaining the independent profile.
	explicitFeature := part.Part.Features[len(part.Part.Features)-1].ID
	apply(workspace.CommandRequest{Type: "DELETE_NODE", TargetKind: "FEATURE", TargetID: explicitFeature})
	if len(part.Part.Bodies) != 2 {
		t.Fatal("orphaned explicit generator Body")
	}
	apply(workspace.CommandRequest{Type: "UNDO"})
	if len(part.Part.Bodies) != 3 {
		t.Fatal("generator deletion undo lost Body")
	}
	apply(workspace.CommandRequest{Type: "REDO"})
	if len(part.Part.Bodies) != 2 {
		t.Fatal("generator deletion redo retained Body")
	}

	// A new generator-owned Body requires explicit NEW_BODY intent. An
	// ordinary ADD keeps TARGET_BODY even for a disconnected solid; it must not
	// infer a new business Body from geometric connectivity.
	isolatedSketch := rectangle(first, 80, 0, 4, 4)
	firstKey := part.Part.Bodies[0].GeometryKey
	seq++
	autoRequest := workspace.CommandRequest{ActorID: p6Actor, RequestID: fmt.Sprintf("%s-%d", part.Document.ID, seq), Type: "CREATE_SOLID_FEATURE", BodyID: first, SketchID: isolatedSketch, Generator: "LINEAR_EXTRUDE", Operation: "NEW_BODY", Length: 5}
	ordinary := autoRequest
	ordinary.RequestID += "-target-body"
	ordinary.Operation = "ADD"
	ordinaryPreview, e := service.PreviewCommand(t.Context(), part.Document.ID, ordinary)
	if e != nil || ordinaryPreview.Artifact == nil || ordinaryPreview.Artifact.BodyID != first {
		t.Fatalf("ordinary ADD inferred a new CAD Body: %+v %v", ordinaryPreview, e)
	}
	autoPreview, e := service.PreviewCommand(t.Context(), part.Document.ID, autoRequest)
	if e != nil || autoPreview.Artifact == nil || autoPreview.Artifact.BodyID == first {
		t.Fatalf("disconnected preview: %+v %v", autoPreview, e)
	}
	autoRequest.PreviewID = autoPreview.PreviewID
	part, e = service.ApplyCommand(t.Context(), part.Document.ID, autoRequest)
	if e != nil {
		t.Fatal(e)
	}
	autoBody := part.Part.Bodies[len(part.Part.Bodies)-1]
	autoFeature := part.Part.Features[len(part.Part.Features)-1]
	if len(part.Part.Bodies) != 3 || autoBody.ID != autoPreview.Artifact.BodyID || autoFeature.BodyID != autoBody.ID || autoBody.CreatedByFeatureID != autoFeature.ID || part.Part.Bodies[0].GeometryKey != firstKey {
		t.Fatal("explicit generated Body identity or sibling geometry changed")
	}
	if len(part.Artifacts[autoBody.GeometryKey].Representations) != 3 {
		t.Fatal("auto Body lacks authoritative artifacts")
	}
	autoSelection, e := service.BindPersistentSelection(t.Context(), part.Document.ID, workspace.BindPersistentSelectionRequest{BodyID: autoBody.ID, SourceVersionID: part.Document.VersionID, GeometryKey: autoBody.GeometryKey, Kind: "FACE", LocalID: 1})
	if e != nil || autoSelection.SourceBodyID != autoBody.ID {
		t.Fatalf("auto Body naming: %+v %v", autoSelection, e)
	}
	apply(workspace.CommandRequest{Type: "UNDO"})
	if len(part.Part.Bodies) != 2 {
		t.Fatal("auto create undo")
	}
	apply(workspace.CommandRequest{Type: "REDO"})
	if len(part.Part.Bodies) != 3 || part.Part.Bodies[2].GeometryKey != autoBody.GeometryKey {
		t.Fatal("auto create redo")
	}
	apply(workspace.CommandRequest{Type: "DELETE_NODE", TargetKind: "FEATURE", TargetID: autoFeature.ID})
	if len(part.Part.Bodies) != 2 || part.Part.Bodies[0].GeometryKey != firstKey {
		t.Fatal("auto generator delete")
	}
	apply(workspace.CommandRequest{Type: "UNDO"})
	if len(part.Part.Bodies) != 3 || part.Part.Bodies[2].GeometryKey != autoBody.GeometryKey {
		t.Fatal("auto delete undo")
	}
	apply(workspace.CommandRequest{Type: "REDO"})
	if len(part.Part.Bodies) != 2 {
		t.Fatal("auto delete redo")
	}
	// The non-preview path uses the same explicit intent and keeps REMOVE failures.
	extrude(first, isolatedSketch, "NEW_BODY", 5)
	if len(part.Part.Bodies) != 3 {
		t.Fatal("direct NEW_BODY did not create Body")
	}
	seq++
	_, e = service.ApplyCommand(t.Context(), part.Document.ID, workspace.CommandRequest{ActorID: p6Actor, RequestID: fmt.Sprintf("%s-%d", part.Document.ID, seq), Type: "CREATE_SOLID_FEATURE", BodyID: first, SketchID: isolatedSketch, Generator: "LINEAR_EXTRUDE", Operation: "REMOVE", Length: 5})
	if e == nil {
		t.Fatal("non-intersecting REMOVE must fail instead of creating Body")
	}

}
