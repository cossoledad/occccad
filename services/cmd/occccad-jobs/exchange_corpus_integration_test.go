//go:build integration

package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"math"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	workerv1 "github.com/occccad/occccad/gen/worker/v1"
	"github.com/occccad/occccad/internal/access"
	"github.com/occccad/occccad/internal/artifact"
	"github.com/occccad/occccad/internal/config"
	"github.com/occccad/occccad/internal/control"
	"github.com/occccad/occccad/internal/exchange"
	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/geometryrpc"
	"github.com/occccad/occccad/internal/jobs"
	"github.com/occccad/occccad/internal/modelcore"
	"github.com/occccad/occccad/internal/testsupport"
	"github.com/occccad/occccad/internal/workspace"
	"google.golang.org/grpc"
)

type exchangeFixture struct {
	h             handler
	actor, folder string
}

func newExchangeFixture(t *testing.T) exchangeFixture {
	t.Helper()
	environment := testsupport.Environment(t)
	db := testsupport.OpenDevelopmentDatabase(t)
	id := uuid.NewString()
	var actor string
	if err := db.QueryRow(t.Context(), `INSERT INTO occccad.users(email,display_name) VALUES($1,'Exchange regression') RETURNING id::text`, id+"@exchange-test.invalid").Scan(&actor); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Exec(context.Background(), `UPDATE occccad.users SET status='DISABLED' WHERE id=$1`, actor) })
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close()
	pool := control.NewGeometryPool(t.Context(), control.GeometryPoolConfig{WorkerBinary: os.Getenv("OCCCCAD_GEOMETRY_WORKER_BIN"), WorkerHost: "127.0.0.1", FirstWorkerPort: port, DataDirectory: environment.DataDirectory, LogDirectory: environment.LogDirectory, MinimumWorkers: 1, MaximumWorkers: 4, GeometryCapacity: 100})
	if err := pool.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	listener, err = net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := grpc.NewServer(geometryrpc.ServerOptions()...)
	workerv1.RegisterGeometryWorkerServer(server, pool)
	go server.Serve(listener)
	t.Cleanup(server.Stop)
	store, local, err := artifact.OpenConfigured(t.Context(), environment.DataDirectory)
	if err != nil {
		t.Fatal(err)
	}
	client, err := geometry.Open(listener.Addr().String(), geometry.ArtifactStaging(store, local))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { client.Close() })
	artifacts := artifact.NewService(db, store, local)
	service := workspace.NewWithArtifacts(db, client, artifacts)
	folder, err := service.CreateFolder(t.Context(), workspace.CreateFolderRequest{Name: "Exchange regression " + id, ActorID: actor})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := service.DeleteFolder(context.Background(), folder.ID); err != nil {
			t.Error(err)
		}
	})
	t.Cleanup(func() {
		db.Exec(context.Background(), `UPDATE occccad.jobs SET state='CANCELED',cancel_requested_at=now(),completed_at=now() WHERE requested_by_user_id=$1 AND state IN ('QUEUED','RETRY_WAIT','RUNNING')`, actor)
	})
	return exchangeFixture{handler{importBudget: newImportBudget(4), workerID: "exchange-" + id, database: db, queue: jobs.New(db), artifacts: artifacts, access: access.New(db), geometry: client, workspace: service}, actor, folder.ID}
}

func (f exchangeFixture) importFile(t *testing.T, name string, data []byte) (jobs.Job, error) {
	t.Helper()
	source, err := f.h.artifacts.Put(t.Context(), artifact.KindExchangeSource, "model/step", bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	id := uuid.NewString()
	payload, _ := json.Marshal(map[string]string{"fileName": name, "format": "STEP", "folderId": f.folder, "requestId": id})
	var jobID string
	if err := f.h.database.QueryRow(t.Context(), `INSERT INTO occccad.jobs(job_type,requested_by_user_id,input_object_id,payload,idempotency_key,user_visible,state,lease_owner,lease_expires_at,attempt_count) VALUES('EXCHANGE_IMPORT',$1,$2,$3,$4,true,'RUNNING',$5,now()+interval '1 hour',1) RETURNING id::text`, f.actor, source.ID, payload, id, f.h.workerID).Scan(&jobID); err != nil {
		t.Fatal(err)
	}
	job, err := f.h.queue.Get(t.Context(), jobID)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.h.execute(t.Context(), job); err != nil {
		return job, err
	}
	return f.h.queue.Get(t.Context(), jobID)
}

const metadataOnlySTEP = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('metadata-only import regression'),'2;1');
FILE_NAME('metadata.step','2026-11-11T00:00:00',(''),(''),'occccad','occccad','');
FILE_SCHEMA(('CONFIG_CONTROL_DESIGN'));
ENDSEC;
DATA;
#1=APPLICATION_CONTEXT('configuration controlled 3d designs of mechanical parts and assemblies');
#2=APPLICATION_PROTOCOL_DEFINITION('international standard','config_control_design',1994,#1);
#3=PRODUCT_CONTEXT('',#1,'mechanical');
#4=PRODUCT('metadata','Metadata only','',(#3));
#5=PRODUCT_DEFINITION_FORMATION('','',#4);
#6=PRODUCT_DEFINITION_CONTEXT('part definition',#1,'design');
#7=PRODUCT_DEFINITION('design','',#5,#6);
ENDSEC;
END-ISO-10303-21;
`

func TestReadableUnsupportedContentCreatesEmptyPartAndWarnings(t *testing.T) {
	f := newExchangeFixture(t)
	job, err := f.importFile(t, "metadata.step", []byte(metadataOnlySTEP))
	if err != nil {
		t.Fatal(err)
	}
	if job.State != "SUCCEEDED" || job.DocumentID == nil {
		t.Fatalf("no successful document: %+v", job)
	}
	view, err := f.h.workspace.GetDocument(t.Context(), *job.DocumentID)
	if err != nil || view.Part == nil || len(view.Part.Features) != 0 {
		t.Fatal("empty Part was not created", err)
	}
	var payload struct {
		Exchange exchange.Report `json:"exchange"`
	}
	if err := json.Unmarshal(job.Payload, &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Exchange.EmptyParts != 1 || len(payload.Exchange.Warnings) == 0 || payload.Exchange.SourceSHA256 == "" || payload.Exchange.KernelVersion == "" {
		t.Fatalf("completion lost warning/provenance: %s", job.Payload)
	}
	// Re-read through a fresh service, as the message center does after reload.
	stored, err := jobs.New(f.h.database).Get(t.Context(), job.ID)
	if err != nil || !bytes.Equal(stored.Payload, job.Payload) {
		t.Fatal("warnings were not durable", err)
	}
	if _, err := f.importFile(t, "broken.step", []byte("not a STEP file")); err == nil {
		t.Fatal("corrupt file was accepted")
	}
	// Supplemental curves need not be Part geometry (graphical PMI uses them).
	// Their presence cannot turn a readable metadata-only file into rejection.
	curves := strings.Replace(metadataOnlySTEP, "ENDSEC;\nEND-ISO-10303-21;", `#8=CARTESIAN_POINT('',(0.,0.,0.));
#9=CARTESIAN_POINT('',(1.,0.,0.));
#10=POLYLINE('',(#8,#9));
#11=GEOMETRIC_CURVE_SET('',(#10));
ENDSEC;
END-ISO-10303-21;`, 1)
	supplemental, err := f.importFile(t, "supplemental-only.step", []byte(curves))
	if err != nil || supplemental.State != "SUCCEEDED" || supplemental.DocumentID == nil || len(supplemental.Warnings) == 0 {
		t.Fatal("supplemental content prevented document creation", err)
	}
}

func TestNistSTEPImportCorpus(t *testing.T) {
	root, err := config.ProjectRoot()
	if err != nil {
		t.Fatal(err)
	}
	directory := filepath.Join(os.Getenv("OCCCCAD_TEST_RESOURCES_DIR"), "nist-step")
	manifest, err := os.ReadFile(filepath.Join(root, "tests/exchange-corpus/manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	var corpus struct {
		Packages []struct {
			ID    string
			Files []struct {
				Path, SHA256 string
				Bytes        int
				Tessellated  bool
				SolidCount   int
			}
		}
	}
	if err := json.Unmarshal(manifest, &corpus); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(directory); err != nil {
		t.Skip("NOT_APPLICABLE: NIST corpus is not prepared; see tests/exchange-corpus/README.md")
	}
	f := newExchangeFixture(t)
	var evidence []map[string]any
	defer func() {
		data, _ := json.MarshalIndent(evidence, "", "  ")
		os.WriteFile(filepath.Join(directory, "import-results.json"), append(data, '\n'), 0600)
	}()
	for _, pkg := range corpus.Packages {
		for _, entry := range pkg.Files {
			t.Run(pkg.ID+"/"+filepath.Base(entry.Path), func(t *testing.T) {
				data, err := os.ReadFile(filepath.Join(directory, entry.SHA256+".stp"))
				if err != nil {
					t.Fatal(err)
				}
				digest := sha256.Sum256(data)
				if len(data) != entry.Bytes || hex.EncodeToString(digest[:]) != entry.SHA256 {
					t.Fatal("corpus integrity mismatch")
				}
				started := time.Now()
				job, err := f.importFile(t, filepath.Base(entry.Path), data)
				row := map[string]any{"package": pkg.ID, "file": entry.Path, "sha256": entry.SHA256, "wallMs": float64(time.Since(started).Microseconds()) / 1000}
				evidence = append(evidence, row)
				if err != nil {
					row["error"] = err.Error()
					t.Fatal(err)
				}
				row["state"] = job.State
				row["payload"] = json.RawMessage(job.Payload)
				if job.State != "SUCCEEDED" || job.DocumentID == nil {
					t.Fatal("no document")
				}
				view, err := workspace.NewWithArtifacts(f.h.database, f.h.geometry, f.h.artifacts).GetDocument(t.Context(), *job.DocumentID)
				if err != nil {
					t.Fatal(err)
				}
				if entry.SolidCount > 0 && view.Part != nil && len(view.Part.Features) == 0 {
					t.Fatal("supported solid silently became an empty Part")
				}
				// The source BREP is retained as input and has no business Naming.
				// Check the accepted Feature/Body outputs, not those source artifacts.
				if view.Part != nil {
					for _, body := range view.Part.Bodies {
						if body.GeometryKey != "" && view.Artifacts[body.GeometryKey].BRepBytes > 0 && !view.Artifacts[body.GeometryKey].Naming.CanBind {
							t.Fatal("Body lost stable selection")
						}
					}
					for _, feature := range view.Part.Features {
						if feature.Result != nil && feature.Result.GeometryKey != "" && !view.Artifacts[feature.Result.GeometryKey].Naming.CanBind {
							t.Fatal("independent result lost stable selection")
						}
					}
				}
			})
		}
	}
}

func TestAP242ImportedBoundaryFillThroughRouter(t *testing.T) {
	for _, sample := range []struct {
		file  string
		count int
	}{{"issue-4-fill.step", 4}, {"fill-four-splines.step", 6}} {
		t.Run(sample.file, func(t *testing.T) {
			file, err := os.ReadFile(filepath.Join("..", "..", "..", "tests", "test.data", sample.file))
			if err != nil {
				t.Fatal(err)
			}
			area := checkImportedFill(t, sample.file, file, sample.count)
			if sample.count == 6 {
				// This fixture uses only Cartesian positions, normalized curve parameters,
				// and one uncertainty in the representation length unit.
				points := regexp.MustCompile(`(?s)CARTESIAN_POINT\('',\(([^)]*)\)\)`)
				cm := points.ReplaceAllStringFunc(string(file), func(record string) string {
					coords := strings.Split(points.FindStringSubmatch(record)[1], ",")
					for i, x := range coords {
						v, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
						if err != nil {
							t.Fatal(err)
						}
						coords[i] = strconv.FormatFloat(v/10, 'G', 17, 64)
					}
					return "CARTESIAN_POINT('',(" + strings.Join(coords, ",") + "))"
				})
				cm = strings.ReplaceAll(cm, "SI_UNIT(.MILLI.,.METRE.)", "SI_UNIT(.CENTI.,.METRE.)")
				cm = strings.ReplaceAll(cm, "LENGTH_MEASURE(1.E-07)", "LENGTH_MEASURE(1.E-08)")
				converted := checkImportedFill(t, "centimetres.step", []byte(cm), 6)
				if math.Abs(area-converted) > 1e-6 {
					t.Fatalf("unit conversion changed area: %g vs %g mm2", area, converted)
				}
			}
		})
	}
}
func checkImportedFill(t *testing.T, filename string, file []byte, count int) float64 {
	f := newExchangeFixture(t)
	job, err := f.importFile(t, filename, file)
	if err != nil || job.DocumentID == nil {
		t.Fatal("STEP import", err)
	}
	view, err := f.h.workspace.GetDocument(t.Context(), *job.DocumentID)
	if err != nil {
		t.Fatal(err)
	}
	inputs := []workspace.GeometricInput{}
	for _, feat := range view.Part.Features {
		if feat.Result != nil && feat.Result.Domain == "WIRE_SET" {
			inputs = append(inputs, workspace.GeometricInput{Kind: "RESULT", FeatureID: feat.ID, ResultID: "result"})
		}
	}
	if len(inputs) != count || len(view.Part.GeometricalSets) != 1 {
		t.Fatalf("boundary inputs=%d geometry sets=%d", len(inputs), len(view.Part.GeometricalSets))
	}
	type identity struct{ feature, seed, set, brep, naming string }
	snapshot := func(v workspace.DocumentView) []identity {
		t.Helper()
		var got []identity
		for _, f := range v.Part.Features {
			if f.Result == nil || f.Result.Domain != "WIRE_SET" {
				t.Fatal("missing imported member", f.ID)
			}
			a := v.Artifacts[f.Result.GeometryKey]
			got = append(got, identity{f.ID, f.ImportDefinitionID, f.GeometricalSetID, a.Representations["BREP"].Digest, a.Representations["NAMING"].Digest})
		}
		return got
	}
	before := snapshot(view)
	applyHistory := func(kind string) {
		view, err = f.h.workspace.ApplyCommand(t.Context(), view.Document.ID, workspace.CommandRequest{ActorID: f.actor, RequestID: uuid.NewString(), Type: kind})
		if err != nil {
			t.Fatal(kind, err)
		}
	}
	applyHistory("UNDO")
	if len(view.Part.Features) != 0 {
		t.Fatal("partial import after undo")
	}
	applyHistory("REDO")
	if !slices.Equal(before, snapshot(view)) {
		t.Fatal("import identities or artifacts changed after redo")
	}
	return checkFillWorkflow(t, f, view, inputs[count-4:], filename)
}

func checkFillWorkflow(t *testing.T, f exchangeFixture, view workspace.DocumentView, inputs []workspace.GeometricInput, filename string) float64 {
	t.Helper()
	count := len(view.Part.Features)
	var err error
	applyHistory := func(kind string) { view = f.command(t, view.Document.ID, workspace.CommandRequest{Type: kind}) }
	req := workspace.CommandRequest{ActorID: f.actor, RequestID: uuid.NewString(), Type: "CREATE_GEOMETRY_FEATURE", Feature: &workspace.Feature{Type: "GEOMETRY", Geometry: &workspace.GeometricFeatureDefinition{Kind: "SURFACE_FILL", Inputs: inputs}}}
	start := time.Now()
	preview, err := f.h.workspace.PreviewCommand(t.Context(), view.Document.ID, req)
	if err != nil {
		t.Fatal("fill preview", err)
	}
	previewElapsed := time.Since(start)
	start = time.Now()
	req.PreviewID = preview.PreviewID
	view, err = f.h.workspace.ApplyCommand(t.Context(), view.Document.ID, req)
	if err != nil {
		t.Fatal("fill commit", err)
	}
	commitElapsed := time.Since(start)
	result := view.Part.Features[len(view.Part.Features)-1].Result
	if result == nil || result.Domain != "SHEET_SET" || view.Artifacts[result.GeometryKey].Representations["BREP"].Digest == "" {
		t.Fatal("missing committed sheet BREP", result)
	}
	feature := view.Part.Features[len(view.Part.Features)-1]
	originalRevision := view.Document.VersionID
	original := view.Artifacts[result.GeometryKey]
	sel, err := f.h.workspace.BindPersistentSelection(t.Context(), view.Document.ID, workspace.BindPersistentSelectionRequest{SourceVersionID: originalRevision, GeometryKey: result.GeometryKey, Kind: "FACE", LocalID: 1})
	if err != nil {
		t.Fatal("bind single fill face", err)
	}
	applyHistory("UNDO")
	if len(view.Part.Features) != count {
		t.Fatal("undo fill")
	}
	applyHistory("REDO")
	restored := view.Part.Features[count]
	if restored.ID != feature.ID || restored.Result == nil {
		t.Fatal("lost fill identity")
	}
	for _, k := range []string{"BREP", "NAMING"} {
		if view.Artifacts[restored.Result.GeometryKey].Representations[k].Digest != original.Representations[k].Digest {
			t.Fatal("restored artifact changed", k)
		}
	}
	resolution, err := f.h.workspace.ResolvePersistentSelection(t.Context(), view.Document.ID, workspace.ResolvePersistentSelectionRequest{Selection: sel, SourceVersionID: originalRevision, TargetVersionID: view.Document.VersionID, PolicyDigest: modelcore.TopologyNamingPolicyDigest})
	if err != nil || resolution.Status != modelcore.SelectionResolved || len(resolution.Candidates) != 1 {
		t.Fatal("lost original face", err, resolution.Status)
	}
	var digest string
	var visit func(*workspace.DocumentStructureNode)
	visit = func(n *workspace.DocumentStructureNode) {
		if n.EntityID == feature.ID && n.DefinitionDigest != "" {
			digest = n.DefinitionDigest
		}
		for i := range n.Children {
			visit(&n.Children[i])
		}
	}
	visit(view.StructureTree)
	fresh := workspace.NewWithArtifacts(f.h.database, f.h.geometry, f.h.artifacts)
	start = time.Now()
	edit := workspace.CommandRequest{ActorID: f.actor, RequestID: uuid.NewString(), Type: "EDIT_FEATURE", Feature: &restored, TargetID: restored.ID, ExpectedFeatureDigest: digest}
	coldContext := workspace.WithColdEvaluation(t.Context())
	cold, err := fresh.PreviewCommand(coldContext, view.Document.ID, edit)
	if err != nil || cold.Artifact == nil {
		t.Fatal("cold fill", err)
	}
	t.Logf("%s preview=%v commit=%v coldPreview=%v", filename, previewElapsed, commitElapsed, time.Since(start))
	if cold.Artifact.GeometryID != original.GeometryID {
		t.Fatal("cold BREP changed", cold.Artifact.GeometryID, original.GeometryID)
	}
	edit.PreviewID = cold.PreviewID
	view, err = fresh.ApplyCommand(coldContext, view.Document.ID, edit)
	if err != nil {
		t.Fatal("accept cold reconstruction", err)
	}
	resolution, err = fresh.ResolvePersistentSelection(t.Context(), view.Document.ID, workspace.ResolvePersistentSelectionRequest{Selection: sel, SourceVersionID: originalRevision, TargetVersionID: view.Document.VersionID, PolicyDigest: modelcore.TopologyNamingPolicyDigest})
	if err != nil || resolution.Status != modelcore.SelectionResolved || len(resolution.Candidates) != 1 {
		t.Fatal("reference after cold reconstruction", err, resolution.Status)
	}
	// Extrude one original boundary as a wall and sew it to the filled face.
	createSheet := func(d *workspace.GeometricFeatureDefinition) workspace.Feature {
		t.Helper()
		view, err = fresh.ApplyCommand(t.Context(), view.Document.ID, workspace.CommandRequest{ActorID: f.actor, RequestID: uuid.NewString(), Type: "CREATE_GEOMETRY_FEATURE", Feature: &workspace.Feature{Type: "GEOMETRY", Geometry: d}})
		if err != nil {
			t.Fatal(d.Kind, err)
		}
		return view.Part.Features[len(view.Part.Features)-1]
	}
	wall := createSheet(&workspace.GeometricFeatureDefinition{Kind: "SURFACE_EXTRUDE", Inputs: inputs[:1], Parameters: workspace.GeometryOperationParameters{Direction: [3]float64{0, 0, 1}, Distance: .05}})
	joined := createSheet(&workspace.GeometricFeatureDefinition{Kind: "SURFACE_SEW", Inputs: []workspace.GeometricInput{{Kind: "RESULT", FeatureID: feature.ID, ResultID: "result"}, {Kind: "RESULT", FeatureID: wall.ID, ResultID: "result"}}})
	if joined.Result == nil || view.Artifacts[joined.Result.GeometryKey].Topology["faces"] != float64(2) {
		t.Fatal("expected sewn two-face sheet", joined.Result)
	}
	// A nonzero offset exercises the entire fitted interior and all four trims.
	thick := workspace.Feature{Type: "THICKEN", Operation: "NEW_BODY", Geometry: &workspace.GeometricFeatureDefinition{Kind: "THICKEN", Inputs: []workspace.GeometricInput{{Kind: "RESULT", FeatureID: feature.ID, ResultID: "result"}}, Parameters: workspace.GeometryOperationParameters{Distance: .01}}}
	view, err = f.h.workspace.ApplyCommand(t.Context(), view.Document.ID, workspace.CommandRequest{ActorID: f.actor, RequestID: uuid.NewString(), Type: "CREATE_SOLID_FEATURE", Feature: &thick})
	if err != nil || len(view.Part.Bodies) == 0 || view.Part.Bodies[len(view.Part.Bodies)-1].GeometryKey == "" {
		t.Fatal("thicken verified fill", err)
	}
	historic, err := fresh.GetTopologyElementPropertiesAtVersion(t.Context(), view.Document.ID, originalRevision, result.GeometryKey, "FACE", 1)
	if err != nil {
		t.Fatal("read original revision", err)
	}
	area, ok := historic.Properties["area"].(float64)
	if !ok || !(area > 0) {
		t.Fatal("historical fill area", historic.Properties)
	}
	return area
}

func TestNativeSplineSideFillThroughRouter(t *testing.T) {
	f := newExchangeFixture(t)
	view := f.document(t, "PART", "Interpolated stiffener boundary")
	create := func(d workspace.GeometricFeatureDefinition) workspace.Feature {
		view = f.command(t, view.Document.ID, workspace.CommandRequest{Type: "CREATE_GEOMETRY_FEATURE", Feature: &workspace.Feature{Type: "GEOMETRY", Geometry: &d}})
		return view.Part.Features[len(view.Part.Features)-1]
	}
	a, m, b, c := [3]float64{}, [3]float64{0, 100, 0}, [3]float64{0, 70, 100}, [3]float64{20, 0, 0}
	curve := func(kind string, points ...[3]float64) workspace.Feature {
		d := workspace.GeometryCurveDefinition{}
		for i, p := range points {
			d.Points = append(d.Points, workspace.GeometryControlPoint{ID: strconv.Itoa(i + 1), Position: p})
		}
		return create(workspace.GeometricFeatureDefinition{Kind: kind, Curve: &d})
	}
	result := func(feat workspace.Feature) workspace.GeometricInput {
		return workspace.GeometricInput{Kind: "RESULT", FeatureID: feat.ID, ResultID: feat.Result.ID}
	}
	spline := curve("SPLINE", a, m, b)
	sheet := create(workspace.GeometricFeatureDefinition{Kind: "SURFACE_EXTRUDE", Inputs: []workspace.GeometricInput{result(spline)}, Parameters: workspace.GeometryOperationParameters{Direction: [3]float64{1, 0, 0}, Distance: 20}})
	line := curve("LINE", b, c)
	inputs := []workspace.GeometricInput{}
	for local := 1; local <= 4; local++ {
		sel, err := f.h.workspace.BindPersistentSelection(t.Context(), view.Document.ID, workspace.BindPersistentSelectionRequest{SourceVersionID: view.Document.VersionID, GeometryKey: sheet.Result.GeometryKey, Kind: "EDGE", LocalID: uint64(local)})
		if err != nil {
			t.Fatal(err)
		}
		e := sel.CreationEvidence
		if (e.GeometryType == "BSPLINE" && strings.HasPrefix(sel.Anchor.OutputSlot, "extrude/start/")) || (e.GeometryType == "LINE" && e.Origin == a) {
			inputs = append(inputs, workspace.GeometricInput{Kind: "TOPOLOGY", Selection: &workspace.FeatureSelection{Selection: sel, SourceVersionID: view.Document.VersionID, SourceFeatureID: sheet.ID}})
		}
	}
	if len(inputs) != 2 {
		t.Fatalf("expected initial spline and side through A, got %d", len(inputs))
	}
	// Use the independent diagonal as the edge for the downstream extruded sewing wall.
	inputs = append([]workspace.GeometricInput{result(line)}, inputs...)
	area := checkFillWorkflow(t, f, view, inputs, "native interpolated spline")
	if math.Abs(area-7098.22) > 1 {
		t.Fatalf("unexpected native fill area %g", area)
	}
	reopened, err := f.h.workspace.GetDocument(t.Context(), view.Document.ID)
	if err != nil {
		t.Fatal(err)
	}
	var parameter string
	for _, p := range reopened.Part.Parameters {
		if p.OwnerFeatureID == spline.ID && p.PropertySlot == "geometry:point:2:y" {
			parameter = p.ParameterID
		}
	}
	if parameter == "" {
		t.Fatal("missing interpolated point Y parameter")
	}
	var before workspace.Feature
	for _, feat := range reopened.Part.Features {
		if feat.Geometry != nil && feat.Geometry.Kind == "SURFACE_FILL" {
			before = feat
		}
	}
	if before.Result == nil {
		t.Fatal("missing reopened fill")
	}
	ref, err := f.h.workspace.BindPersistentSelection(t.Context(), view.Document.ID, workspace.BindPersistentSelectionRequest{
		SourceVersionID: reopened.Document.VersionID, GeometryKey: before.Result.GeometryKey, Kind: "FACE", LocalID: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	edited := f.command(t, view.Document.ID, workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: parameter, Value: 105, Unit: "mm"})
	resolution, err := f.h.workspace.ResolvePersistentSelection(t.Context(), view.Document.ID, workspace.ResolvePersistentSelectionRequest{Selection: ref, SourceVersionID: reopened.Document.VersionID, TargetVersionID: edited.Document.VersionID, PolicyDigest: modelcore.TopologyNamingPolicyDigest})
	if err != nil || resolution.Status != modelcore.SelectionResolved || len(resolution.Candidates) != 1 {
		t.Fatal("lost fill after spline edit", err, resolution.Status)
	}
	face := resolution.Candidates[0]
	measured, err := f.h.workspace.GetTopologyElementPropertiesAtVersion(t.Context(), view.Document.ID, edited.Document.VersionID, face.GeometryKey, "FACE", face.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	changed, ok := measured.Properties["area"].(float64)
	if !ok || math.Abs(changed-area) < 1 || len(edited.Part.Bodies) == 0 || edited.Part.Bodies[len(edited.Part.Bodies)-1].GeometryKey == "" {
		t.Fatal("upstream edit did not regenerate the supported sheet and thick solid", changed)
	}
	t.Logf("spline fit point Y 100 -> 105 mm; fill area %g -> %g mm2", area, changed)

}
