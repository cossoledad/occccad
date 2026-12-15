package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/occccad/occccad/internal/access"
	"github.com/occccad/occccad/internal/artifact"
	"github.com/occccad/occccad/internal/database"
	"github.com/occccad/occccad/internal/exchange"
	"github.com/occccad/occccad/internal/jobs"
	"github.com/occccad/occccad/internal/thumbnail"
	"github.com/occccad/occccad/internal/workspace"
)

func exchangeUploadLimit() int64 {
	raw := os.Getenv("OCCCCAD_EXCHANGE_MAX_BYTES")
	if n, err := strconv.ParseInt(raw, 10, 64); err == nil && n > 0 && strings.Trim(raw, "0123456789") == "" {
		return n
	}
	return 16 << 30
}

func exchangeFormat(value string) (string, string, string, bool) {
	switch strings.ToUpper(strings.TrimSpace(value)) {
	case "STEP", "STP":
		return "STEP", ".step", "application/step", true
	case "BREP", "BRP":
		return "BREP", ".brep", "application/vnd.opencascade.brep", true
	default:
		return "", "", "", false
	}
}

// The export dialog and server-side validation use the same format list.
// Import remains a separate, narrower contract.
var exportFormats = map[string][]string{"PART": {"STEP", "BREP"}, "PRODUCT": {"STEP", "BREP"}, "DRAWING": {"PDF", "DXF"}}

func (server *Server) exchangeCapabilities(writer http.ResponseWriter, _ *http.Request) {
	writeJSON(writer, http.StatusOK, map[string]any{
		"formats": []string{"STEP", "BREP"}, "documentTypes": []string{"PART", "PRODUCT"},
		"maxUploadBytes": exchangeUploadLimit(),
		"exportFormats":  exportFormats,
	})
}

// startExchangeImport streams the raw request body into ArtifactStore. It does
// not parse multipart data or retain the model in an API-process byte slice.
func (server *Server) startExchangeImport(writer http.ResponseWriter, request *http.Request) {
	format, _, contentType, ok := exchangeFormat(request.URL.Query().Get("format"))
	if !ok {
		writeError(writer, http.StatusBadRequest, "format must be STEP or BREP")
		return
	}
	if request.ContentLength == 0 {
		writeError(writer, http.StatusBadRequest, "exchange file is empty")
		return
	}
	if request.ContentLength > exchangeUploadLimit() {
		writeError(writer, http.StatusRequestEntityTooLarge, fmt.Sprintf("exchange file exceeds the %d byte limit", exchangeUploadLimit()))
		return
	}
	fileName := exchange.ImportedDocumentName(request.URL.Query().Get("fileName"))
	if fileName == "." || fileName == "" {
		writeError(writer, http.StatusBadRequest, "fileName is required")
		return
	}
	folderID := strings.TrimSpace(request.URL.Query().Get("folderId"))
	if folderID != "" {
		if _, err := server.access.RequireFolder(request.Context(), folderID, principal(request).ID, access.RoleEditor); err != nil {
			writeAccessError(writer, err)
			return
		}
	}
	request.Body = http.MaxBytesReader(writer, request.Body, exchangeUploadLimit())
	stored, err := server.artifacts.Put(request.Context(), artifact.KindExchangeSource, contentType, request.Body)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(writer, http.StatusRequestEntityTooLarge, fmt.Sprintf("exchange file exceeds the %d byte limit", exchangeUploadLimit()))
			return
		}
		writeError(writer, http.StatusInternalServerError, "store exchange source: "+err.Error())
		return
	}
	if stored.Size == 0 {
		writeError(writer, http.StatusBadRequest, "exchange file is empty")
		return
	}
	requestID := strings.TrimSpace(request.Header.Get("X-Request-ID"))
	if requestID == "" {
		requestID = uuid.NewString()
	}
	idempotencyKey := "import-" + principal(request).ID + "-" + requestID
	job, err := server.jobs.Enqueue(request.Context(), jobs.EnqueueRequest{Type: "EXCHANGE_IMPORT",
		RequestedBy: principal(request).ID, InputObjectID: stored.ID, IdempotencyKey: idempotencyKey,
		UserVisible: true,
		Payload: map[string]any{"fileName": fileName, "folderId": folderID, "format": format,
			"requestId": requestID}})
	if err != nil {
		writeError(writer, http.StatusInternalServerError, err.Error())
		return
	}
	var imported struct{ FileName, FolderID, Format string }
	_ = json.Unmarshal(job.Payload, &imported)
	if job.InputObjectID == nil || *job.InputObjectID != stored.ID || imported.FileName != fileName || imported.FolderID != folderID || imported.Format != format {
		writeError(writer, http.StatusConflict, "import request ID was already used for different input")
		return
	}
	writeJSON(writer, http.StatusAccepted, job)
}

func (server *Server) startExchangeExport(writer http.ResponseWriter, request *http.Request) {
	var input struct {
		DocumentID    string `json:"documentId"`
		Format        string `json:"format"`
		ExcludeHidden *bool  `json:"excludeHidden"`
		StepSchema    string `json:"stepSchema"`
	}
	if !decodeJSON(writer, request, &input) {
		return
	}
	format, extension, _, ok := exchangeFormat(input.Format)
	requested := strings.ToUpper(strings.TrimSpace(input.Format))
	drawing := slices.Contains(exportFormats["DRAWING"], requested)
	if drawing {
		if input.StepSchema != "" || input.ExcludeHidden != nil {
			writeError(writer, http.StatusBadRequest, "drawing export does not accept model options")
			return
		}
		format, extension = requested, "."+strings.ToLower(requested)
	} else if !ok {
		writeError(writer, http.StatusBadRequest, "unsupported export format")
		return
	}
	if !drawing && input.StepSchema == "" {
		input.StepSchema = "AP242"
	}
	if !drawing && input.StepSchema != "AP242" && input.StepSchema != "AP214IS" {
		writeError(writer, http.StatusBadRequest, "stepSchema must be AP242 or AP214IS")
		return
	}
	excludeHidden := input.ExcludeHidden == nil || *input.ExcludeHidden
	if _, err := server.access.RequireDocument(request.Context(), input.DocumentID, principal(request).ID, access.RoleViewer); err != nil {
		writeAccessError(writer, err)
		return
	}
	view, err := server.workspace.GetDocument(request.Context(), input.DocumentID, principal(request).ID)
	if err != nil {
		writeWorkspaceResult(writer, workspace.DocumentView{}, err)
		return
	}
	if !slices.Contains(exportFormats[view.Document.Type], format) {
		writeError(writer, http.StatusBadRequest, "export format does not match document type")
		return
	}
	fileName, versionID := view.Document.Name, &view.Document.VersionID
	idempotencyKey := strings.TrimSpace(request.Header.Get("X-Request-ID"))
	if idempotencyKey == "" {
		identity := view.Document.VersionID
		idempotencyKey = fmt.Sprintf("export-%s-%s-%s-%s-%t-%s", principal(request).ID, view.Document.ID, identity, format, excludeHidden, input.StepSchema)
	} else {
		idempotencyKey = "export-" + principal(request).ID + "-" + idempotencyKey
	}
	payload := map[string]any{"fileName": fileName + extension, "format": format, "requestId": idempotencyKey}
	if !drawing {
		payload["excludeHidden"] = excludeHidden
		payload["stepSchema"] = input.StepSchema
	}
	job, err := server.jobs.Enqueue(request.Context(), jobs.EnqueueRequest{Type: "EXCHANGE_EXPORT",
		DocumentID: view.Document.ID, VersionID: versionID,
		RequestedBy: principal(request).ID, IdempotencyKey: idempotencyKey,
		UserVisible: true,
		Payload:     payload})
	if err != nil {
		writeError(writer, http.StatusInternalServerError, err.Error())
		return
	}
	var exported struct {
		Format, StepSchema string
		ExcludeHidden      bool
	}
	_ = json.Unmarshal(job.Payload, &exported)
	if job.DocumentID == nil || *job.DocumentID != input.DocumentID || job.VersionID == nil || *job.VersionID != *versionID || exported.Format != format || exported.StepSchema != input.StepSchema || (!drawing && exported.ExcludeHidden != excludeHidden) {
		writeError(writer, http.StatusConflict, "export request ID was already used for a different snapshot or options")
		return
	}
	writeJSON(writer, http.StatusAccepted, job)
}

func (server *Server) listJobs(writer http.ResponseWriter, request *http.Request) {
	items, err := server.jobs.ListForUser(request.Context(), principal(request).ID, 100)
	if err != nil {
		writeError(writer, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"jobs": items})
}

func (server *Server) getJob(writer http.ResponseWriter, request *http.Request) {
	job, ok := server.authorizedJob(writer, request)
	if !ok {
		return
	}
	writeJSON(writer, http.StatusOK, job)
}

func (server *Server) cancelJob(writer http.ResponseWriter, request *http.Request) {
	job, ok := server.ownedJob(writer, request)
	if !ok {
		return
	}
	actor := principal(request)
	updated, err := server.jobs.RequestCancel(request.Context(), job.ID, actor.ID, actor.PlatformRole == "ADMIN")
	if errors.Is(err, jobs.ErrNotFound) {
		writeError(writer, http.StatusNotFound, err.Error())
		return
	}
	if errors.Is(err, jobs.ErrNotCancelable) {
		writeError(writer, http.StatusConflict, err.Error())
		return
	}
	if err != nil {
		writeError(writer, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(writer, http.StatusOK, updated)
}

const importCreationRevision = `SELECT v.document_id::text,v.id::text
 FROM occccad.commands c JOIN occccad.document_versions v
 ON v.document_id=c.document_id AND v.sequence=1 AND v.created_by_command_id=c.id
 WHERE c.request_id=$1 AND c.command_type='CREATE_DOCUMENT' AND c.status='SUCCEEDED'`

// Recovery resolves the target from the original import transaction. A source
// definition label only has meaning inside that job's immutable input.
func (server *Server) recoverImportedPart(w http.ResponseWriter, r *http.Request) {
	job, ok := server.ownedJob(w, r)
	if !ok {
		return
	}
	var input struct {
		DefinitionID string `json:"definitionId"`
	}
	if !decodeJSON(w, r, &input) {
		return
	}
	var original struct {
		FileName, Format, RequestID string
		Exchange                    exchange.Report
	}
	if job.Type != "EXCHANGE_IMPORT" || job.State != "SUCCEEDED" || job.InputObjectID == nil || json.Unmarshal(job.Payload, &original) != nil || original.RequestID == "" {
		writeError(w, http.StatusConflict, "该任务没有可恢复的源零件")
		return
	}
	found := false
	for _, warning := range original.Exchange.Warnings {
		if warning.Code == "EXCHANGE_COMPONENT_DISPLAY_UNSUPPORTED" && warning.DefinitionID == input.DefinitionID && input.DefinitionID != "" {
			found = true
			break
		}
	}
	if !found {
		writeError(w, http.StatusBadRequest, "源零件不在导入失败清单中")
		return
	}
	var documentID, versionID string
	err := server.database.QueryRow(r.Context(), importCreationRevision, original.RequestID+"/definition/"+input.DefinitionID+"/document").Scan(&documentID, &versionID)
	if err != nil {
		writeWorkspaceResult(w, workspace.DocumentView{}, err)
		return
	}
	actor := principal(r).ID
	if _, err := server.access.RequireDocument(r.Context(), documentID, actor, access.RoleEditor); err != nil {
		writeAccessError(w, err)
		return
	}
	current, err := server.workspace.ReadModelSnapshot(r.Context(), documentID, "")
	if err != nil {
		writeWorkspaceResult(w, workspace.DocumentView{}, err)
		return
	}
	if current.RevisionID != versionID {
		writeError(w, http.StatusConflict, "零件已修改，请打开当前版本查看")
		return
	}
	key := "recover/" + actor + "/" + job.ID + "/" + documentID + "/" + versionID
	result, err := server.jobs.Enqueue(r.Context(), jobs.EnqueueRequest{Type: "EXCHANGE_IMPORT", RequestedBy: actor, DocumentID: documentID, VersionID: &versionID, InputObjectID: *job.InputObjectID, IdempotencyKey: key, UserVisible: true, Payload: map[string]any{"fileName": original.FileName, "format": original.Format, "requestId": key, "recoveryDefinition": input.DefinitionID}})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if result.CanRetry {
		result, err = server.jobs.Retry(r.Context(), result.ID, actor, principal(r).PlatformRole == "ADMIN")
		if err != nil {
			writeError(w, http.StatusConflict, err.Error())
			return
		}
	}
	writeJSON(w, http.StatusAccepted, result)
}

func (server *Server) retryJob(writer http.ResponseWriter, request *http.Request) {
	job, ok := server.ownedJob(writer, request)
	if !ok {
		return
	}
	actor := principal(request)
	updated, err := server.jobs.Retry(request.Context(), job.ID, actor.ID, actor.PlatformRole == "ADMIN")
	if errors.Is(err, jobs.ErrNotFound) {
		writeError(writer, http.StatusNotFound, err.Error())
		return
	}
	if errors.Is(err, jobs.ErrNotRetryable) {
		writeError(writer, http.StatusConflict, err.Error())
		return
	}
	if err != nil {
		writeError(writer, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(writer, http.StatusOK, updated)
}

func (server *Server) downloadJob(writer http.ResponseWriter, request *http.Request) {
	job, ok := server.authorizedJob(writer, request)
	if !ok {
		return
	}
	if job.State != "SUCCEEDED" || job.ResultObjectID == nil {
		writeError(writer, http.StatusConflict, "job result is not ready")
		return
	}
	var export struct{ Format string }
	var preview struct{ RendererVersion string }
	drawingExport := job.Type == "EXCHANGE_EXPORT" && json.Unmarshal(job.Payload, &export) == nil && (export.Format == "PDF" || export.Format == "DXF")
	drawingCover := job.Type == "THUMBNAIL_RENDER" && json.Unmarshal(job.Payload, &preview) == nil && strings.HasPrefix(preview.RendererVersion, "png-drawing-")
	if drawingExport || drawingCover {
		if job.DocumentID == nil || job.VersionID == nil {
			writeError(writer, http.StatusConflict, "missing drawing revision")
			return
		}
		if _, err := server.workspace.DrawingForExport(request.Context(), *job.DocumentID, *job.VersionID, principal(request).ID); err != nil {
			writeAccessError(writer, err)
			return
		}
	}
	object, reader, err := server.artifacts.Open(request.Context(), *job.ResultObjectID)
	if err != nil {
		writeError(writer, http.StatusNotFound, "job result is unavailable")
		return
	}
	defer reader.Close()
	writer.Header().Set("Content-Type", object.ContentType)
	writer.Header().Set("Content-Length", fmt.Sprint(object.Size))
	fileName := "occccad-export.bin"
	var payload struct {
		FileName string `json:"fileName"`
	}
	if json.Unmarshal(job.Payload, &payload) == nil && strings.TrimSpace(payload.FileName) != "" {
		fileName = filepath.Base(payload.FileName)
	}
	if export.Format == "DXF" && object.ContentType == "application/zip" {
		fileName = strings.TrimSuffix(fileName, filepath.Ext(fileName)) + ".zip"
	}
	writer.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": fileName}))
	if _, err := io.Copy(writer, reader); err != nil {
		return
	}
}

func (server *Server) documentPreview(writer http.ResponseWriter, request *http.Request) {
	if _, ok := server.requireDocument(writer, request, access.RoleViewer); !ok {
		return
	}
	documentType, versionID := "PART", ""
	if err := server.database.QueryRow(request.Context(), `SELECT document_type,head_version_id::text
		FROM occccad.documents WHERE id=$1 AND deleted_at IS NULL`, request.PathValue("documentID")).Scan(&documentType, &versionID); err != nil {
		writeThumbnail(writer, thumbnail.DefaultForType(documentType), "default")
		return
	}
	if documentType == "DRAWING" {
		if _, err := server.workspace.DrawingForExport(request.Context(), request.PathValue("documentID"), versionID, principal(request).ID); err != nil {
			writeAccessError(writer, err)
			return
		}
	}
	var objectID string
	err := server.database.QueryRow(request.Context(), `SELECT p.object_id::text
		FROM occccad.document_previews p
		JOIN occccad.documents d ON d.id=p.document_id AND d.head_version_id=p.version_id
		WHERE p.document_id=$1 AND p.state='READY' AND p.object_id IS NOT NULL AND p.renderer_version=$2 AND p.version_id=$3
		ORDER BY p.updated_at DESC LIMIT 1`, request.PathValue("documentID"), thumbnail.VersionFor(documentType), versionID).Scan(&objectID)
	if err != nil {
		if !errors.Is(err, database.ErrNoRows) {
			writeError(writer, http.StatusInternalServerError, "thumbnail lookup failed")
			return
		}
		server.writePendingThumbnail(writer, request, documentType, versionID)
		return
	}
	object, reader, err := server.artifacts.Open(request.Context(), objectID)
	if err != nil {
		writeThumbnail(writer, thumbnail.DefaultForType(documentType), "default")
		return
	}
	defer reader.Close()
	writer.Header().Set("Content-Type", object.ContentType)
	// A FOLLOW_HEAD Product can change when a referenced document changes even
	// though the Product's own version ID remains stable.
	writer.Header().Set("Cache-Control", "private, no-cache")
	etag := `"` + object.SHA256 + `"`
	writer.Header().Set("ETag", etag)
	writer.Header().Set("X-OCCCCAD-Thumbnail-State", "ready")
	if request.Header.Get("If-None-Match") == etag {
		writer.WriteHeader(http.StatusNotModified)
		return
	}
	_, _ = io.Copy(writer, reader)
}

// Reading a missing derived preview repairs only the artifact queue, never the document Revision.
func (server *Server) writePendingThumbnail(writer http.ResponseWriter, request *http.Request, documentType, versionID string) {
	documentID := request.PathValue("documentID")
	job, err := server.ensurePreview(request.Context(), documentID, versionID, principal(request).ID, documentType)
	state := "pending"
	if err != nil {
		slog.ErrorContext(request.Context(), "schedule missing document preview", "error", err)
		writeError(writer, http.StatusServiceUnavailable, "thumbnail scheduling unavailable")
		return
	}
	if job.State == "FAILED" || job.State == "CANCELED" {
		state = "failed"
	} else {
		writer.Header().Set("Retry-After", "2")
	}
	writeThumbnail(writer, thumbnail.DefaultForType(documentType), state)
}

func (server *Server) ensurePreview(ctx context.Context, documentID, versionID, actorID, documentType string) (jobs.Job, error) {
	version := thumbnail.VersionFor(documentType)
	digest := sha256.Sum256([]byte(documentID + ":" + versionID + ":" + version))
	identity := hex.EncodeToString(digest[:])
	return server.jobs.EnsureThumbnail(ctx, jobs.EnqueueRequest{Type: "THUMBNAIL_RENDER", DocumentID: documentID, VersionID: &versionID, RequestedBy: actorID, IdempotencyKey: identity,
		Payload: map[string]any{"previewIdentity": identity, "rendererVersion": version}})
}

func writeThumbnail(writer http.ResponseWriter, payload []byte, state string) {
	writer.Header().Set("Content-Type", thumbnail.ContentType)
	writer.Header().Set("Cache-Control", "private, no-store")
	writer.Header().Set("X-OCCCCAD-Thumbnail-State", state)
	writer.Header().Set("Content-Length", fmt.Sprint(len(payload)))
	_, _ = writer.Write(payload)
}

func (server *Server) authorizedJob(writer http.ResponseWriter, request *http.Request) (jobs.Job, bool) {
	job, err := server.jobs.Get(request.Context(), request.PathValue("jobID"))
	if errors.Is(err, jobs.ErrNotFound) {
		writeError(writer, http.StatusNotFound, err.Error())
		return jobs.Job{}, false
	}
	if err != nil {
		writeError(writer, http.StatusInternalServerError, err.Error())
		return jobs.Job{}, false
	}
	actor := principal(request)
	if actor.PlatformRole == "ADMIN" {
		return job, true
	}
	if job.DocumentID != nil {
		if _, err := server.access.RequireDocument(request.Context(), *job.DocumentID, actor.ID, access.RoleViewer); err == nil {
			return job, true
		}
	} else if job.RequestedBy == actor.ID {
		return job, true
	}
	writeError(writer, http.StatusForbidden, "job access denied")
	return jobs.Job{}, false
}

func (server *Server) ownedJob(writer http.ResponseWriter, request *http.Request) (jobs.Job, bool) {
	job, err := server.jobs.Get(request.Context(), request.PathValue("jobID"))
	if errors.Is(err, jobs.ErrNotFound) {
		writeError(writer, http.StatusNotFound, err.Error())
		return jobs.Job{}, false
	}
	if err != nil {
		writeError(writer, http.StatusInternalServerError, err.Error())
		return jobs.Job{}, false
	}
	actor := principal(request)
	if actor.PlatformRole == "ADMIN" || job.RequestedBy == actor.ID {
		return job, true
	}
	writeError(writer, http.StatusForbidden, "job action denied")
	return jobs.Job{}, false
}

func (server *Server) deleteMotionResult(writer http.ResponseWriter, request *http.Request) {
	job, ok := server.ownedJob(writer, request)
	if !ok {
		return
	}
	actor := principal(request)
	updated, err := server.jobs.DeleteMotionResult(request.Context(), job.ID, actor.ID, actor.PlatformRole == "ADMIN")
	if errors.Is(err, jobs.ErrNotDismissible) {
		writeError(writer, http.StatusConflict, err.Error())
		return
	}
	if err != nil {
		writeError(writer, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(writer, http.StatusOK, updated)
}
