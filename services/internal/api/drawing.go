package api

import (
	"net/http"

	"github.com/occccad/occccad/internal/access"
	"github.com/occccad/occccad/internal/workspace"
)

func (s *Server) previewPartProjection(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireDocument(w, r, access.RoleViewer); !ok {
		return
	}
	var in struct {
		RevisionID  string `json:"revisionId"`
		Direction   string `json:"direction"`
		Suggestions *int   `json:"suggestions,omitempty"`
	}
	if !decodeJSON(w, r, &in) {
		return
	}
	if in.Suggestions != nil {
		page, err := s.workspace.PreviewDrawingSuggestions(r.Context(), r.PathValue("documentID"), in.RevisionID, in.Direction, *in.Suggestions)
		if err != nil {
			writeTopologySelectionError(w, err)
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		writeJSON(w, http.StatusOK, page)
		return
	}
	out, err := s.workspace.PreviewPartProjection(r.Context(), r.PathValue("documentID"), in.RevisionID, in.Direction)
	if err != nil {
		writeTopologySelectionError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) listDrawingMounts(w http.ResponseWriter, r *http.Request) {
	items, err := s.workspace.DrawingMounts(r.Context(), r.PathValue("documentID"), principal(r).ID)
	if err != nil {
		writeAccessError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}
func (s *Server) editDrawingMount(w http.ResponseWriter, r *http.Request) {
	var in workspace.DrawingMountCommand
	if !decodeJSON(w, r, &in) {
		return
	}
	if err := s.workspace.EditDrawingMount(r.Context(), r.PathValue("documentID"), principal(r).ID, in); err != nil {
		writeAccessError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"mounted": in.Mounted})
}

func (s *Server) drawingSource(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireDocument(w, r, access.RoleViewer); !ok {
		return
	}
	var info workspace.DrawingMount
	err := s.database.QueryRow(r.Context(), `SELECT id::text,name,document_type,head_version_id::text FROM occccad.documents WHERE id=$1 AND deleted_at IS NULL AND document_type='PART'`, r.PathValue("documentID")).Scan(&info.ID, &info.Name, &info.Type, &info.VersionID)
	if err != nil {
		writeError(w, http.StatusNotFound, "drawing source unavailable")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusOK, info)
}
