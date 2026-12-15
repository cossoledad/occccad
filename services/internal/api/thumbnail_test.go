package api

import (
	"bytes"
	"encoding/json"
	"github.com/occccad/occccad/internal/access"
	"github.com/occccad/occccad/internal/artifact"
	"github.com/occccad/occccad/internal/database"
	"github.com/occccad/occccad/internal/jobs"
	"github.com/occccad/occccad/internal/thumbnail"
	"github.com/occccad/occccad/internal/workspace"
	"image/png"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

func TestDefaultThumbnailResponseIsPNG(t *testing.T) {
	response := httptest.NewRecorder()
	writeThumbnail(response, thumbnail.DefaultForType("PART"), "default")
	if response.Header().Get("Content-Type") != "image/png" || response.Header().Get("X-OCCCCAD-Thumbnail-State") != "default" {
		t.Fatal(response.Header())
	}
	config, err := png.DecodeConfig(bytes.NewReader(response.Body.Bytes()))
	if err != nil || config.Width != thumbnail.Width || config.Height != thumbnail.Height {
		t.Fatalf("invalid default PNG: %v %v", config, err)
	}
	if response.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatal("pending placeholder must not become a permanently cached image")
	}
}

// Internal Workspace writers bypass HTTP mutation callbacks. Reading a missing
// derived preview must repair it without opening or editing the document.
func TestMissingThumbnailRepairsWithoutOpeningDocument(t *testing.T) {
	db, err := database.Open(t.Context(), "sqlite:"+filepath.Join(t.TempDir(), "previews.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err = database.Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	local, err := artifact.NewLocalStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	artifacts := artifact.NewService(db, local)
	domain := workspace.NewWithArtifacts(db, nil, artifacts)
	server := &Server{database: db, workspace: domain, access: access.New(db), artifacts: artifacts, jobs: jobs.New(db)}
	for _, kind := range []string{"PART", "PRODUCT", "DRAWING"} {
		t.Run(kind, func(t *testing.T) {
			view, err := domain.CreateDocument(t.Context(), workspace.CreateDocumentRequest{ActorID: access.DefaultUserID, Type: kind, Name: "preview repair"})
			if err != nil {
				t.Fatal(err)
			}
			get := func() *httptest.ResponseRecorder {
				r := httptest.NewRequest("GET", "/preview", nil)
				r.SetPathValue("documentID", view.Document.ID)
				r = r.WithContext(access.WithPrincipal(r.Context(), access.User{ID: access.DefaultUserID}))
				w := httptest.NewRecorder()
				server.documentPreview(w, r)
				return w
			}
			for i := 0; i < 2; i++ {
				w := get()
				if w.Code != 200 || w.Header().Get("X-OCCCCAD-Thumbnail-State") != "pending" {
					t.Fatalf("missing preview not pending: %d %v", w.Code, w.Header())
				}
				config, err := png.DecodeConfig(bytes.NewReader(w.Body.Bytes()))
				if err != nil || config.Width != thumbnail.Width {
					t.Fatal("pending image", err)
				}
			}
			// A realtime receipt has document and revision IDs only. It must
			// reuse the repair job with the actual document's renderer.
			receipt := workspace.DocumentView{Document: workspace.DocumentSummary{ID: view.Document.ID, VersionID: view.Document.VersionID}}
			if err := server.enqueueDocumentPreviews(t.Context(), receipt, access.DefaultUserID); err != nil {
				t.Fatal(err)
			}
			var count int
			if err = db.QueryRow(t.Context(), `SELECT count(*) FROM occccad.jobs WHERE document_id=$1 AND job_type='THUMBNAIL_RENDER'`, view.Document.ID).Scan(&count); err != nil || count != 1 {
				t.Fatalf("non-idempotent repair: %d %v", count, err)
			}
			var events int
			if err = db.QueryRow(t.Context(), `SELECT count(*) FROM occccad.outbox_events e JOIN occccad.jobs j ON e.aggregate_id=j.id::text WHERE e.aggregate_type='JOB' AND j.document_id=$1`, view.Document.ID).Scan(&events); err != nil || events != 1 {
				t.Fatalf("poll emitted extra events %d %v", events, err)
			}
			if _, err = db.Exec(t.Context(), `UPDATE occccad.jobs SET state='FAILED',attempt_count=3,completed_at=now() WHERE document_id=$1`, view.Document.ID); err != nil {
				t.Fatal(err)
			}
			if w := get(); w.Header().Get("X-OCCCCAD-Thumbnail-State") != "failed" {
				t.Fatal(w.Header())
			}
			if _, err = db.Exec(t.Context(), `UPDATE occccad.jobs SET completed_at=now()-interval '11 minutes' WHERE document_id=$1`, view.Document.ID); err != nil {
				t.Fatal(err)
			}
			if w := get(); w.Header().Get("X-OCCCCAD-Thumbnail-State") != "pending" {
				t.Fatal(w.Header())
			}
			if _, err = db.Exec(t.Context(), `UPDATE occccad.jobs SET state='SUCCEEDED',completed_at=now() WHERE document_id=$1`, view.Document.ID); err != nil {
				t.Fatal(err)
			}
			if w := get(); w.Header().Get("X-OCCCCAD-Thumbnail-State") != "pending" {
				t.Fatal(w.Header())
			}
			var state string
			if err = db.QueryRow(t.Context(), `SELECT state FROM occccad.jobs WHERE document_id=$1`, view.Document.ID).Scan(&state); err != nil || state != "QUEUED" {
				t.Fatalf("missing derived image left with completed job: %s %v", state, err)
			}
			if err = server.enqueueDocumentPreviews(t.Context(), view, access.DefaultUserID); err != nil {
				t.Fatal("mutation scheduling", err)
			}
			object, err := artifacts.Put(t.Context(), artifact.KindThumbnail, thumbnail.ContentType, bytes.NewReader(thumbnail.Default(view)))
			if err != nil {
				t.Fatal(err)
			}
			_, err = db.Exec(t.Context(), `INSERT INTO occccad.document_previews(document_id,version_id,preview_identity,renderer_version,object_id,state) VALUES($1,$2,$3,$4,$5,'READY')`, view.Document.ID, view.Document.VersionID, "test-ready", thumbnail.VersionFor(kind), object.ID)
			if err != nil {
				t.Fatal(err)
			}
			w := get()
			if w.Header().Get("X-OCCCCAD-Thumbnail-State") != "ready" || w.Header().Get("ETag") == "" {
				t.Fatal("completed preview not served", w.Header())
			}
			if kind == "DRAWING" {
				// In this isolated database, simulate an inaccessible source on
				// an already cached head. An ETag must not bypass the check.
				view.Drawing.Sheets[0].Views = []workspace.DrawingView{{
					ID: "front", PartID: "00000000-0000-7000-8000-000000000001", RevisionID: "00000000-0000-7000-8000-000000000002", Direction: "FRONT", Scale: 1,
				}}
				raw, err := json.Marshal(map[string]any{"drawing": view.Drawing})
				if err != nil {
					t.Fatal(err)
				}
				if _, err = db.Exec(t.Context(), `UPDATE occccad.document_versions SET model_json=$2 WHERE id=$1`, view.Document.VersionID, raw); err != nil {
					t.Fatal(err)
				}
				r := httptest.NewRequest("GET", "/preview", nil)
				r.SetPathValue("documentID", view.Document.ID)
				r.Header.Set("If-None-Match", w.Header().Get("ETag"))
				r = r.WithContext(access.WithPrincipal(r.Context(), access.User{ID: access.DefaultUserID}))
				rejected := httptest.NewRecorder()
				server.documentPreview(rejected, r)
				if rejected.Code != 403 && rejected.Code != 404 {
					t.Fatalf("source check %d, %s", rejected.Code, rejected.Header())
				}
				return
			}
			current, err := domain.GetDocument(t.Context(), view.Document.ID)
			if err != nil || current.Document.VersionID != view.Document.VersionID {
				t.Fatal("preview changed document head", err)
			}
		})
	}
}
