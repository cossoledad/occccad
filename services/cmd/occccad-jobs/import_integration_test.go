//go:build integration

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	workerv1 "github.com/occccad/occccad/gen/worker/v1"
	"github.com/occccad/occccad/internal/access"
	"github.com/occccad/occccad/internal/artifact"
	"github.com/occccad/occccad/internal/control"
	"github.com/occccad/occccad/internal/database"
	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/geometryrpc"
	"github.com/occccad/occccad/internal/jobs"
	"github.com/occccad/occccad/internal/testsupport"
	"github.com/occccad/occccad/internal/workspace"
	"google.golang.org/grpc"
)

// Opt-in integration writes only its own user's test folder, then trashes it.
// It uses the real import handler, PostgreSQL, storage, Router and C++ workers.
func TestXdeImportSharedDefinitionsAndRoundTrip(t *testing.T) {
	sourcePath, binary := os.Getenv("OCCCCAD_TEST_EXCHANGE_STEP"), os.Getenv("OCCCCAD_GEOMETRY_WORKER_BIN")
	testURL := testsupport.Environment(t).DatabaseURL
	if binary == "" {
		t.Fatal("configured Geometry Worker is required")
	}
	db, err := database.Open(t.Context(), testURL)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := database.Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	runID := uuid.NewString()
	var actor string
	if err := db.QueryRow(t.Context(), `INSERT INTO occccad.users(email,display_name) VALUES($1,'Import regression') RETURNING id::text`, runID+"@import-test.invalid").Scan(&actor); err != nil {
		t.Fatal(err)
	}
	defer db.Exec(context.Background(), `UPDATE occccad.users SET status='DISABLED' WHERE id=$1`, actor)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close()
	root := testsupport.Environment(t).DataDirectory
	// Large resident capacity must still scale busy native workers; capacity=1
	// masks the historical single-process pileup and health-probe failure.
	pool := control.NewGeometryPool(t.Context(), control.GeometryPoolConfig{WorkerBinary: binary, WorkerHost: "127.0.0.1", FirstWorkerPort: port, DataDirectory: root, LogDirectory: testsupport.Environment(t).LogDirectory, MinimumWorkers: 1, MaximumWorkers: 4, GeometryCapacity: 100})
	defer pool.Close()
	if err := pool.Start(); err != nil {
		t.Fatal(err)
	}
	routerListener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := grpc.NewServer(geometryrpc.ServerOptions()...)
	defer server.Stop()
	workerv1.RegisterGeometryWorkerServer(server, pool)
	go server.Serve(routerListener)
	store, local, err := artifact.OpenConfigured(t.Context(), root)
	if err != nil {
		t.Fatal(err)
	}
	client, err := geometry.Open(routerListener.Addr().String(), geometry.ArtifactStaging(store, local))
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	artifacts := artifact.NewService(db, store, local)
	service := workspace.NewWithArtifacts(db, client, artifacts)
	folder, err := service.CreateFolder(t.Context(), workspace.CreateFolderRequest{Name: "Import regression " + runID, ActorID: actor})
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := service.DeleteFolder(context.Background(), folder.ID); err != nil {
			t.Error(err)
		}
	}()
	defer db.Exec(context.Background(), `UPDATE occccad.jobs SET state='CANCELED',cancel_requested_at=now(),completed_at=now() WHERE requested_by_user_id=$1 AND state IN ('QUEUED','RETRY_WAIT','RUNNING')`, actor)
	generated := sourcePath == ""
	var source artifact.Object
	if generated {
		evaluation, err := client.EvaluatePartFromArtifact(t.Context(), runID+"/fixture", runID+"/fixture", []geometry.RectangularPad{{Width: 20, Height: 10, Length: 5, Plane: "XY"}}, geometry.ArtifactReference{}, artifact.StagingKey(runID, "fixture.brep"), artifact.StagingKey(runID, "fixture.mesh.glb"))
		if err != nil {
			t.Fatal(err)
		}
		object, err := artifacts.Adopt(t.Context(), artifact.KindBREP, "application/vnd.opencascade.brep", evaluation.BrepArtifact.ObjectKey)
		if err != nil {
			t.Fatal(err)
		}
		ref := &workerv1.ArtifactReference{Backend: object.Backend, ObjectKey: object.Key, Sha256: object.SHA256, SizeBytes: uint64(object.Size), ContentType: object.ContentType}
		occurrence := func(id, target string, x float64) *workerv1.ExchangeOccurrence {
			return &workerv1.ExchangeOccurrence{Id: id, Name: id, DefinitionId: target, Translation: &workerv1.Vec3{X: x}, Rotation: &workerv1.Quaternion{W: 1}}
		}
		sub := &workerv1.ExchangeDefinition{Id: "sub", Name: "Sub Product", Kind: "PRODUCT"}
		for i := 0; i < 100; i++ {
			child := occurrence(fmt.Sprintf("Pin.%d", i), "pin", float64(i)*30)
			if i >= 98 {
				child.Name = "Repeated Pin"
			}
			sub.Children = append(sub.Children, child)
		}
		graph := &geometry.ExchangeGraph{Definitions: []*workerv1.ExchangeDefinition{{Id: "pin", Name: "Shared Pin", Kind: "PART", Brep: ref}, {Id: "other", Name: "Identical But Distinct", Kind: "PART", Brep: ref}, sub, {Id: "root", Name: "Root Product", Kind: "PRODUCT", Children: []*workerv1.ExchangeOccurrence{occurrence("Sub.1", "sub", 0), occurrence("Sub.2", "sub", 100), occurrence("Other.1", "other", 200)}}}, Roots: []*workerv1.ExchangeOccurrence{occurrence("root", "root", 0)}}
		alpha, faceAlpha, instanceAlpha := .6, .25, .4
		graph.Definitions[0].Appearance = &workerv1.ExchangeAppearance{Color: "#d64a3a", Opacity: &alpha, Faces: []*workerv1.ExchangeFaceColor{{LocalId: 1, Color: "#000000", Opacity: &faceAlpha}}}
		graph.Definitions[1].Appearance = &workerv1.ExchangeAppearance{Color: "#3978bd"}
		graph.Definitions[3].Children[1].Color = "#e8b541"
		graph.Definitions[3].Children[1].Opacity = &instanceAlpha
		exported, err := client.ExportExchange(t.Context(), runID+"/fixture-export", "STEP", artifact.StagingKey(runID, "fixture.step"), graph)
		if err != nil {
			t.Fatal(err)
		}
		source, err = artifacts.Adopt(t.Context(), artifact.KindExchangeSource, exported.ContentType, exported.ObjectKey)
		if err != nil {
			t.Fatal(err)
		}
	} else {
		file, err := os.Open(sourcePath)
		if err != nil {
			t.Fatal(err)
		}
		source, err = artifacts.Put(t.Context(), artifact.KindExchangeSource, "model/step", file)
		file.Close()
		if err != nil {
			t.Fatal(err)
		}
	}
	payload, _ := json.Marshal(map[string]string{"fileName": "regression-" + runID[:8] + ".step", "folderId": folder.ID, "format": "STEP", "requestId": runID})
	owner := "import-test-" + runID
	var jobID string
	// Claim only this fixture. Never consume another user's queued job.
	if err := db.QueryRow(t.Context(), `INSERT INTO occccad.jobs(job_type,requested_by_user_id,input_object_id,payload,idempotency_key,user_visible,state,lease_owner,lease_expires_at,attempt_count) VALUES('EXCHANGE_IMPORT',$1,$2,$3,$4,true,'RUNNING',$5,now()+interval '1 hour',1) RETURNING id::text`, actor, source.ID, payload, runID, owner).Scan(&jobID); err != nil {
		t.Fatal(err)
	}
	queue := jobs.New(db)
	job, err := queue.Get(t.Context(), jobID)
	if err != nil {
		t.Fatal(err)
	}
	h := handler{importBudget: newImportBudget(importConcurrency(os.Getenv("OCCCCAD_IMPORT_CONCURRENCY"))), workerID: owner, database: db, queue: queue, artifacts: artifacts, access: access.New(db), geometry: client, workspace: service}
	poll, stop := context.WithCancel(t.Context())
	var monitor sync.WaitGroup
	monitor.Add(1)
	go func() {
		defer monitor.Done()
		ticker := time.NewTicker(200 * time.Millisecond)
		defer ticker.Stop()
		last, printed := 0, -1
		for {
			select {
			case <-poll.Done():
				return
			case <-ticker.C:
				current, err := queue.Get(poll, jobID)
				if err != nil {
					continue
				}
				if current.Progress < last {
					t.Errorf("progress regressed %d -> %d", last, current.Progress)
				}
				last = current.Progress
				if current.Progress/10 != printed {
					printed = current.Progress / 10
					t.Logf("import progress=%d%%", current.Progress)
				}
			}
		}
	}()
	started := time.Now()
	err = h.execute(t.Context(), job)
	stop()
	monitor.Wait()
	if err != nil {
		t.Fatal(err)
	}
	finished, err := queue.Get(t.Context(), jobID)
	if err != nil {
		t.Fatal(err)
	}
	if finished.State != "SUCCEEDED" || finished.Progress != 100 || finished.DocumentID == nil {
		t.Fatalf("incomplete job: %+v", finished)
	}
	product, err := service.GetDocument(t.Context(), *finished.DocumentID)
	if err != nil {
		t.Fatal(err)
	}
	if product.Product == nil {
		t.Fatal("missing root Product")
	}
	graph, err := service.ExchangeExportGraph(t.Context(), product.Document.ID, workspace.ExchangeExportOptions{})
	if err != nil {
		t.Fatal(err)
	}
	expected := len(graph.Definitions)
	if generated {
		// Accepted business documents remain shared (four below). STEP needs
		// definition variants to carry inherited colors on Compound instances.
		if expected != 6 || len(product.Product.Instances) != 3 || len(product.ResolvedInstances) != 201 {
			t.Fatalf("graph lost sharing: defs=%d root=%d leaves=%d", expected, len(product.Product.Instances), len(product.ResolvedInstances))
		}
		for _, instance := range product.ResolvedInstances {
			if instance.Appearance.UnresolvedFaces != 0 || (instance.Appearance.Color != "#d64a3a" && instance.Appearance.Color != "#3978bd" && instance.Appearance.Color != "#e8b541") {
				t.Fatalf("import lost occurrence color: %+v", instance.Appearance)
			}
			if instance.Appearance.Color == "#d64a3a" && (instance.Appearance.Opacity == nil || math.Abs(*instance.Appearance.Opacity-.6) > 1e-6) {
				t.Fatal("import lost Body opacity")
			}
			if instance.Appearance.Color == "#e8b541" && (instance.Appearance.Opacity == nil || math.Abs(*instance.Appearance.Opacity-.4) > 1e-6) {
				t.Fatal("import lost occurrence opacity")
			}
			if instance.Appearance.Color == "#d64a3a" && len(instance.Appearance.Faces) != 1 {
				t.Fatal("import lost black face override")
			}
		}
		if product.Product.Instances[0].ReferencedDocumentID != product.Product.Instances[1].ReferencedDocumentID {
			t.Fatal("Sub Product duplicated")
		}
		var count int
		if err := db.QueryRow(t.Context(), `SELECT count(*) FROM occccad.documents WHERE folder_id=$1 AND deleted_at IS NULL`, folder.ID).Scan(&count); err != nil || count != 4 {
			t.Fatalf("unique documents=%d err=%v", count, err)
		}
	}
	if generated {
		// Exercise host-owned nested style/face overrides through the real Command,
		// Router, STEP writer and reader, preserving the shared source definition.
		leaf := product.ResolvedInstances[0]
		last := leaf.InstancePath.Segments[len(leaf.InstancePath.Segments)-1]
		alias := "Host Pin Alias"
		styled, err := service.ApplyCommand(t.Context(), product.Document.ID, workspace.CommandRequest{Type: "SET_PROPERTIES", ActorID: actor, RequestID: runID + "/host-style", VersionID: product.Document.VersionID, Properties: &workspace.PropertyUpdateRequest{Targets: []workspace.PropertyTarget{{Kind: "INSTANCE", ID: last.InstanceID, InstancePath: &leaf.InstancePath}}, Name: &alias, Appearance: map[string]json.RawMessage{"color": json.RawMessage(`"#2176ff"`), "opacity": json.RawMessage("0.35")}}})
		if err != nil {
			t.Fatal(err)
		}
		var target workspace.ResolvedInstance
		for _, item := range styled.ResolvedInstances {
			if item.OccurrencePath == leaf.OccurrencePath && item.BodyID == leaf.BodyID {
				target = item
			}
		}
		var faceID uint64
		for id := range leaf.Appearance.Faces {
			faceID = id
			break
		}
		if faceID == 0 {
			t.Fatal("fixture requires stable colored face")
		}
		styled, err = service.ApplyCommand(t.Context(), product.Document.ID, workspace.CommandRequest{Type: "SET_PROPERTIES", ActorID: actor, RequestID: runID + "/host-face", VersionID: styled.Document.VersionID, Properties: &workspace.PropertyUpdateRequest{Targets: []workspace.PropertyTarget{{Kind: "FACE", ID: leaf.BodyID, BodyID: leaf.BodyID, GeometryKey: leaf.GeometryKey, LocalID: faceID, InstancePath: &target.InstancePath}}, Appearance: map[string]json.RawMessage{"color": json.RawMessage(`"#000000"`), "opacity": json.RawMessage("0")}}})
		if err != nil {
			t.Fatal(err)
		}
		for _, item := range styled.ResolvedInstances {
			if item.OccurrencePath == leaf.OccurrencePath && item.BodyID == leaf.BodyID {
				if item.Name != alias || item.Appearance.Color != "#2176ff" || item.Appearance.FaceProperties[faceID].Opacity == nil || *item.Appearance.FaceProperties[faceID].Opacity != 0 {
					t.Fatalf("host scope projection: %+v", item)
				}
			} else if item.DocumentID == leaf.DocumentID && item.Appearance.Color == "#2176ff" {
				t.Fatal("host override escaped into shared sibling")
			}
		}
		styledGraph, err := service.ExchangeExportGraph(t.Context(), product.Document.ID, workspace.ExchangeExportOptions{})
		if err != nil {
			t.Fatal(err)
		}
		styledFile, err := client.ExportExchange(t.Context(), runID+"/host-export", "STEP", artifact.StagingKey(runID, "host.step"), styledGraph)
		if err != nil {
			t.Fatal(err)
		}
		inspected, err := client.InspectExchange(t.Context(), runID+"/host-inspect", "STEP", styledFile)
		if err != nil {
			t.Fatal(err)
		}
		foundStyle, foundAlias := false, false
		for _, def := range inspected.Definitions {
			for _, child := range def.Children {
				if child.Name == alias {
					foundAlias = true
				}
			}
			if def.Appearance != nil && def.Appearance.Color == "#2176ff" && def.Appearance.Opacity != nil && math.Abs(*def.Appearance.Opacity-.35) < 1e-6 {
				for _, face := range def.Appearance.Faces {
					if face.Color == "#000000" && face.Opacity != nil && *face.Opacity == 0 {
						foundStyle = true
					}
				}
			}
		}
		if !foundStyle || !foundAlias {
			t.Fatalf("host STEP lost appearance/alias: %v/%v", foundStyle, foundAlias)
		}
		for i := 0; i < 2; i++ {
			if _, err = service.ApplyCommand(t.Context(), product.Document.ID, workspace.CommandRequest{Type: "UNDO", ActorID: actor, RequestID: fmt.Sprintf("%s/host-undo-%d", runID, i)}); err != nil {
				t.Fatal(err)
			}
		}
	}
	var docs []string
	rows, err := db.Query(t.Context(), `SELECT id::text FROM occccad.documents WHERE folder_id=$1 AND document_type='PART' AND deleted_at IS NULL`, folder.ID)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		docs = append(docs, id)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	rows.Close()
	for _, id := range docs {
		part, err := service.GetDocument(t.Context(), id)
		if err != nil {
			t.Fatal(err)
		}
		if len(part.Part.Bodies) != 1 || !part.Artifacts[part.Part.Bodies[0].GeometryKey].Naming.CanBind {
			t.Fatal("missing import naming")
		}
		if _, err := service.BindPersistentSelection(t.Context(), id, workspace.BindPersistentSelectionRequest{SourceVersionID: part.Document.VersionID, GeometryKey: part.Part.Bodies[0].GeometryKey, Kind: "FACE", LocalID: 1}); err != nil {
			t.Fatal(err)
		}
		if generated {
			body := part.Part.Bodies[0]
			before, _ := json.Marshal(body.Appearance)
			for index, request := range []workspace.CommandRequest{{Type: "SET_BODY_COLOR", BodyID: body.ID, Color: "#3b9863"}, {Type: "SET_BODY_COLOR", BodyID: body.ID, Color: "#e8b541"}, {Type: "UNDO"}, {Type: "UNDO"}, {Type: "REDO"}, {Type: "REDO"}, {Type: "UNDO"}, {Type: "UNDO"}} {
				request.ActorID, request.RequestID = actor, fmt.Sprintf("%s/colors/%d", id, index)
				updated, err := service.ApplyCommand(t.Context(), id, request)
				if err != nil {
					t.Fatal(request.Type, err)
				}
				if updated.Part.Bodies[0].GeometryKey != body.GeometryKey {
					t.Fatal("color history recomputed geometry")
				}
				if index == 3 || index == 7 {
					actual, _ := json.Marshal(updated.Part.Bodies[0].Appearance)
					if string(actual) != string(before) {
						t.Fatalf("Undo failed to restore imported semantic colors: %s != %s", actual, before)
					}
				}
			}
		}
	}
	exported, err := client.ExportExchange(t.Context(), runID+"/roundtrip", "STEP", artifact.StagingKey(runID, "roundtrip.step"), graph)
	if err != nil {
		t.Fatal(err)
	}
	roundtrip, err := client.InspectExchange(t.Context(), runID+"/roundtrip-inspect", "STEP", exported)
	if err != nil {
		t.Fatal(err)
	}
	if len(roundtrip.Definitions) != expected {
		t.Fatalf("roundtrip definitions %d != %d", len(roundtrip.Definitions), expected)
	}
	if generated {
		parts, products, occurrences := 0, 0, 0
		for _, def := range roundtrip.Definitions {
			if def.Name == "Sub Product" {
				duplicates := 0
				for _, child := range def.Children {
					if child.Name == "Repeated Pin" {
						duplicates++
					}
				}
				if duplicates != 2 {
					t.Fatal("roundtrip lost original duplicate source names")
				}
			}
			if def.Kind == "PART" {
				parts++
			} else {
				products++
			}
			occurrences += len(def.Children)
		}
		if parts != 3 || products != 3 || occurrences != 203 {
			t.Fatalf("roundtrip graph %d/%d/%d", parts, products, occurrences)
		}
	}
	if generated {
		// Undo/Redo must replay the stored typed occurrence payload, including
		// duplicate source display names and explicit local poses.
		subID := product.Product.Instances[0].ReferencedDocumentID
		before, err := service.GetDocument(t.Context(), subID)
		if err != nil {
			t.Fatal(err)
		}
		undone, err := service.ApplyCommand(t.Context(), subID, workspace.CommandRequest{Type: "UNDO", ActorID: actor, RequestID: runID + "/undo"})
		if err != nil || len(undone.Product.Instances) != 0 {
			t.Fatalf("import Undo: %v", err)
		}
		redone, err := service.ApplyCommand(t.Context(), subID, workspace.CommandRequest{Type: "REDO", ActorID: actor, RequestID: runID + "/redo"})
		if err != nil || len(redone.Product.Instances) != 100 {
			t.Fatalf("import Redo: %v", err)
		}
		originals := map[string]workspace.ProductInstance{}
		replayed := map[string]workspace.ProductInstance{}
		for _, instance := range before.Product.Instances {
			originals[instance.ID] = instance
		}
		for _, instance := range redone.Product.Instances {
			replayed[instance.ID] = instance
		}
		a, _ := json.Marshal(originals)
		b, _ := json.Marshal(replayed)
		if string(a) != string(b) {
			t.Fatalf("import replay changed occurrence data: before=%s after=%s", a, b)
		}
	}
	if generated {
		// Re-import the actual exported STEP through the same Jobs coordinator.
		object, err := artifacts.Adopt(t.Context(), artifact.KindExchangeSource, exported.ContentType, exported.ObjectKey)
		if err != nil {
			t.Fatal(err)
		}
		nextPayload, _ := json.Marshal(map[string]string{"fileName": "roundtrip.step", "folderId": folder.ID, "format": "STEP", "requestId": runID + "/reimport"})
		var nextID string
		if err := db.QueryRow(t.Context(), `INSERT INTO occccad.jobs(job_type,requested_by_user_id,input_object_id,payload,idempotency_key,user_visible,state,lease_owner,lease_expires_at,attempt_count) VALUES('EXCHANGE_IMPORT',$1,$2,$3,$4,true,'RUNNING',$5,now()+interval '1 hour',1) RETURNING id::text`, actor, object.ID, nextPayload, runID+"/reimport", owner).Scan(&nextID); err != nil {
			t.Fatal(err)
		}
		next, err := queue.Get(t.Context(), nextID)
		if err != nil {
			t.Fatal(err)
		}
		if err := h.execute(t.Context(), next); err != nil {
			t.Fatal(err)
		}
		next, err = queue.Get(t.Context(), nextID)
		if err != nil || next.DocumentID == nil {
			t.Fatalf("reimport: %v", err)
		}
		restored, err := service.GetDocument(t.Context(), *next.DocumentID)
		if err != nil {
			t.Fatal(err)
		}
		if len(restored.ResolvedInstances) != 201 || len(restored.Product.Instances) != 3 {
			t.Fatal("reimport lost shared hierarchy")
		}
		var total int
		if err := db.QueryRow(t.Context(), `SELECT count(*) FROM occccad.documents WHERE folder_id=$1 AND deleted_at IS NULL`, folder.ID).Scan(&total); err != nil || total != 10 {
			t.Fatalf("roundtrip duplicated definitions %d %v", total, err)
		}
		for i, original := range product.ResolvedInstances {
			actual := restored.ResolvedInstances[i]
			alpha := func(value *float64) float64 {
				if value == nil {
					return 1
				}
				return *value
			}
			if math.Abs(alpha(actual.Appearance.Opacity)-alpha(original.Appearance.Opacity)) > 1e-6 {
				t.Fatalf("roundtrip lost opacity: %v != %v", actual.Appearance.Opacity, original.Appearance.Opacity)
			}
			for id, color := range actual.Appearance.Faces {
				if color == "#000000" && math.Abs(alpha(actual.Appearance.FaceProperties[id].Opacity)-.25) > 1e-6 {
					t.Fatal("roundtrip lost face opacity")
				}
			}

			if actual.Appearance.Color != original.Appearance.Color || len(actual.Appearance.Faces) != len(original.Appearance.Faces) || actual.Appearance.UnresolvedFaces != 0 {
				counts := map[string]int{}
				for _, item := range restored.ResolvedInstances {
					counts[item.Appearance.Color]++
				}
				t.Logf("restored color counts=%v; root=%+v; exported occurrences=%+v", counts, restored.Product.Instances, graph.Definitions[len(graph.Definitions)-1].Children)
				t.Fatalf("roundtrip lost colors: %+v != %+v", actual.Appearance, original.Appearance)
			}
			for j := 0; j < 3; j++ {
				if math.Abs(actual.Translation[j]-original.Translation[j]) > 1e-6 {
					t.Fatal("roundtrip changed occurrence placement")
				}
			}
		}
	}
	// Retry/older phase progress cannot rewind the displayed high-water mark.
	if _, err := db.Exec(t.Context(), `UPDATE occccad.jobs SET state='RUNNING',lease_owner=$2,progress=70,attempt_count=2 WHERE id=$1`, jobID, owner); err != nil {
		t.Fatal(err)
	}
	if err := queue.UpdateProgressDetail(t.Context(), jobID, owner, 30, &jobs.ProgressDetail{Phase: "EVALUATING", Completed: 1, Total: expected}); err != nil {
		t.Fatal(err)
	}
	retained, err := queue.Get(t.Context(), jobID)
	if err != nil || retained.Progress != 70 {
		t.Fatalf("retry progress: %d %v", retained.Progress, err)
	}
	if err := queue.SucceedImport(t.Context(), jobID, owner, *finished.DocumentID, nil); err != nil {
		t.Fatal(err)
	}
	t.Logf("%s: %d unique definitions, hierarchical Product, all FACE bindings valid, monotonic progress; elapsed=%s", filepath.Base(sourcePath), expected, time.Since(started).Round(time.Second))
	if generated {
		verifyEngineeringOpenImportJobs(t, h, actor, folder.ID, runID)
	}
}

// The complete handler path must accept non-material definitions after the
// Worker has normalized them, including frozen naming and queued-job results.
func verifyEngineeringOpenImportJobs(t *testing.T, h handler, actor, folderID, runID string) {
	t.Helper()
	ctx := t.Context()
	view, err := h.workspace.CreateDocument(ctx, workspace.CreateDocumentRequest{RequestID: uuid.NewString(), ActorID: actor, Name: "Engineering exchange", Type: "PART", FolderID: &folderID})
	if err != nil {
		t.Fatal(err)
	}
	id := view.Document.ID
	apply := func(feature workspace.Feature) workspace.Feature {
		t.Helper()
		kind := "CREATE_GEOMETRY_FEATURE"
		if feature.Type == "THICKEN" {
			kind = "CREATE_SOLID_FEATURE"
		}
		view, err = h.workspace.ApplyCommand(ctx, id, workspace.CommandRequest{RequestID: uuid.NewString(), ActorID: actor, Type: kind, Feature: &feature})
		if err != nil {
			t.Fatal(err)
		}
		f := view.Part.Features[len(view.Part.Features)-1]
		if f.EvaluationStatus != "" {
			t.Fatal(f.Diagnostic)
		}
		return f
	}
	wire := apply(workspace.Feature{Type: "GEOMETRY", Geometry: &workspace.GeometricFeatureDefinition{Kind: "LINE", Curve: &workspace.GeometryCurveDefinition{Points: []workspace.GeometryControlPoint{{ID: "start"}, {ID: "end", Position: [3]float64{20, 0, 0}}}}}})
	input := func(f workspace.Feature) workspace.GeometricInput {
		return workspace.GeometricInput{Kind: "RESULT", FeatureID: f.ID, ResultID: "result"}
	}
	sheet := apply(workspace.Feature{Type: "GEOMETRY", Geometry: &workspace.GeometricFeatureDefinition{Kind: "SURFACE_EXTRUDE", Inputs: []workspace.GeometricInput{input(wire)}, Parameters: workspace.GeometryOperationParameters{Direction: [3]float64{0, 0, 1}, Distance: 10}}})
	apply(workspace.Feature{Type: "GEOMETRY", Geometry: &workspace.GeometricFeatureDefinition{Kind: "POINT_ON_CURVE", Inputs: []workspace.GeometricInput{input(wire)}, Parameters: workspace.GeometryOperationParameters{Start: .5}}})
	execute := func(kind string, sourceID string, format string) jobs.Job {
		t.Helper()
		request := uuid.NewString()
		payload, _ := json.Marshal(map[string]string{"fileName": "engineering." + strings.ToLower(format), "folderId": folderID, "format": format, "requestId": request})
		var jobID string
		var doc, revision, inputObject any
		if kind == "EXCHANGE_EXPORT" {
			doc = id
			revision = view.Document.VersionID
		} else {
			inputObject = sourceID
		}
		if err := h.database.QueryRow(ctx, `INSERT INTO occccad.jobs(job_type,requested_by_user_id,document_id,version_id,input_object_id,payload,idempotency_key,user_visible,state,lease_owner,lease_expires_at,attempt_count) VALUES($1,$2,$3,$4,$5,$6,$7,true,'RUNNING',$8,now()+interval '1 hour',1) RETURNING id::text`, kind, actor, doc, revision, inputObject, payload, request, h.workerID).Scan(&jobID); err != nil {
			t.Fatal(err)
		}
		job, err := h.queue.Get(ctx, jobID)
		if err != nil {
			t.Fatal(err)
		}
		if err := h.execute(ctx, job); err != nil {
			t.Fatal(kind, format, err)
		}
		done, err := h.queue.Get(ctx, jobID)
		if err != nil || done.State != "SUCCEEDED" || done.Progress != 100 {
			t.Fatal("unfinished exchange job", done, err)
		}
		return done
	}
	for _, mixed := range []bool{false, true} {
		if mixed {
			apply(workspace.Feature{Type: "THICKEN", Operation: "NEW_BODY", Geometry: &workspace.GeometricFeatureDefinition{Kind: "THICKEN", Inputs: []workspace.GeometricInput{input(sheet)}, Parameters: workspace.GeometryOperationParameters{Distance: 2}}})
		}
		for _, format := range []string{"STEP", "BREP"} {
			t.Run(fmt.Sprintf("engineering/%t/%s", mixed, format), func(t *testing.T) {
				exported := execute("EXCHANGE_EXPORT", "", format)
				if exported.ResultObjectID == nil {
					t.Fatal("export missing file")
				}
				object, reader, err := h.artifacts.Open(ctx, *exported.ResultObjectID)
				if err != nil {
					t.Fatal(err)
				}
				source, err := h.artifacts.Put(ctx, artifact.KindExchangeSource, object.ContentType, reader)
				reader.Close()
				if err != nil {
					t.Fatal(err)
				}
				imported := execute("EXCHANGE_IMPORT", source.ID, format)
				if imported.DocumentID == nil {
					t.Fatal("import missing document")
				}
				opened, err := h.workspace.GetDocument(ctx, *imported.DocumentID)
				if err != nil {
					t.Fatal(err)
				}
				if format == "STEP" {
					domains := map[string]int{}
					for _, f := range opened.Part.Features {
						if f.Type == "IMPORT_BODY" {
							domains["SOLID_SET"]++
							continue
						}
						if f.Type != "GEOMETRY" || f.Result == nil || f.GeometricalSetID == "" || f.BodyID != "" {
							t.Fatal("invalid independent import", f)
						}
						a := opened.Artifacts[f.Result.GeometryKey]
						domains[a.GeometryDomain]++
						kind := map[string]string{"SHEET_SET": "FACE", "WIRE_SET": "EDGE", "POINT_SET": "VERTEX"}[a.GeometryDomain]
						if kind == "" || !a.Naming.CanBind {
							t.Fatal("invalid element domain/naming", a.GeometryDomain)
						}
						if _, err := h.workspace.BindPersistentSelection(ctx, opened.Document.ID, workspace.BindPersistentSelectionRequest{SourceVersionID: opened.Document.VersionID, GeometryKey: a.GeometryKey, Kind: kind, LocalID: 1}); err != nil {
							t.Fatal(err)
						}
					}
					if len(opened.Part.GeometricalSets) != 1 || domains["SHEET_SET"] != 1 || domains["WIRE_SET"] != 1 || domains["POINT_SET"] != 1 || (domains["SOLID_SET"] == 1) != mixed {
						t.Fatalf("imported domains %+v", domains)
					}
					return
				}
				if opened.Part == nil || len(opened.Part.Features) != 1 {
					t.Fatal("independent import did not create one Part definition")
				}
				f := opened.Part.Features[0]
				if f.Type != "GEOMETRY" || f.Geometry.Kind != "IMPORTED" || f.BodyID != "" || f.Result == nil {
					t.Fatal("independent import gained a fake material owner")
				}
				a := opened.Artifacts[f.Result.GeometryKey]
				if a.GeometryDomain != "MIXED_SET" || !a.Naming.CanBind {
					t.Fatal("import domain/naming", a.GeometryDomain, a.Naming)
				}
				solids, _ := a.Topology["solids"].(float64)
				if (solids > 0) != mixed {
					t.Fatal("solid/open domain lost")
				}
				if _, err := h.workspace.BindPersistentSelection(ctx, opened.Document.ID, workspace.BindPersistentSelectionRequest{SourceVersionID: opened.Document.VersionID, GeometryKey: a.GeometryKey, Kind: "FACE", LocalID: 1}); err != nil {
					t.Fatal(err)
				}
			})
		}
	}
}
