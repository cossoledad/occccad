package workspace

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/occccad/occccad/internal/database"
	"github.com/occccad/occccad/internal/modelcore"
)

// Snapshot the document creator once, before hashing the initial revision.
// Never consult mutable account data while replaying or exporting a drawing.
func (s *Service) initializeDrawingTitles(ctx context.Context, doc *drawingDocument, actor, title string) error {
	var name string
	if err := s.database.QueryRow(ctx, `SELECT display_name FROM occccad.users WHERE id=$1`, actorID(actor)).Scan(&name); err != nil {
		return err
	}
	now := time.Now().UTC()
	for i := range doc.Drawing.Sheets {
		setDrawingTitle(&doc.Drawing.Sheets[i].Sheet, title, strings.TrimSpace(name), now)
	}
	return doc.Drawing.validate()
}

func setDrawingTitle(sheet *DrawingSheet, title, name string, created time.Time) {
	// A clipped personal name could identify a different person.
	sheet.Fields = map[string]string{"drawnDate": created.UTC().Format(time.DateOnly), "type": "工程图", "status": "草稿"}
	for _, key := range []string{"owner", "creator"} {
		if validPaperText(name, titleFieldLimits[key]) && name != "" {
			sheet.Fields[key] = name
		}
	}
	if len([]rune(title)) > 40 {
		title = string([]rune(title)[:39]) + "…"
	}
	sheet.Title = ""
	if validPaperText(title, 40) {
		sheet.Title = title
	}
}

func drawingAdapter() DocumentAdapter {
	return DocumentAdapter{
		ID: "DRAWING",
		Initialize: func(ctx context.Context, s *Service, req CreateDocumentRequest) (any, error) {
			title := strings.TrimSpace(req.Name)
			if req.MountPartID != "" {
				if err := s.database.QueryRow(ctx, `SELECT name FROM occccad.documents WHERE id=$1 AND document_type='PART' AND deleted_at IS NULL`, req.MountPartID).Scan(&title); err != nil {
					return nil, err
				}
			}
			doc := drawingDocument{Drawing: drawingBook(newDrawing())}
			if err := s.initializeDrawingTitles(ctx, &doc, req.ActorID, title); err != nil {
				return nil, err
			}
			return doc, nil
		},
		PrepareCommandModel: func(*preparedDomainMutation) error { return nil },
		Prepare:             prepareDrawing,
		Persist:             func(context.Context, database.Tx, string, json.RawMessage) error { return nil },
		AdaptCommand: func(ctx context.Context, s *Service, id string, raw json.RawMessage, req CommandRequest) (string, any, error) {
			if req.Type == "SET_PROPERTIES" {
				_, input, err := s.adaptProperties(ctx, id, "DRAWING", raw, req)
				return typeSetDrawingProperties, input, err
			}
			if req.Type == "EDIT_DRAWING" && req.DrawingUpdate != nil {
				var doc drawingDocument
				if err := json.Unmarshal(raw, &doc); err != nil {
					return "", nil, err
				}
				if doc.Drawing.source() == nil || req.Drawing != nil || doc.Drawing.source().RevisionID == req.DrawingUpdate.RevisionID {
					return "", nil, fmt.Errorf("%w: invalid drawing update", ErrValidation)
				}
				for _, page := range doc.Drawing.Sheets {
					for i := range page.Views {
						page.Views[i].RevisionID = req.DrawingUpdate.RevisionID
					}
				}
				return typeEditDrawing, doc.Drawing, nil
			}
			if req.Type != "EDIT_DRAWING" || req.Drawing == nil {
				return "", nil, fmt.Errorf("%w: expected EDIT_DRAWING", ErrValidation)
			}
			return typeEditDrawing, *req.Drawing, nil
		},
		Project: func(_ context.Context, _ *Service, d DocumentSummary, raw []byte) (DocumentView, error) {
			var doc drawingDocument
			err := json.Unmarshal(raw, &doc)
			if err != nil {
				return DocumentView{}, err
			}
			if err = doc.Drawing.validate(); err != nil {
				return DocumentView{}, err
			}
			frames := map[string]DrawingFrame{}
			for i, page := range doc.Drawing.Sheets {
				frames[page.ID] = drawingFrame(page.Sheet, i+1, len(doc.Drawing.Sheets))
			}
			return DocumentView{Document: d, Drawing: &doc.Drawing, DrawingFrames: frames}, err
		},
		Structure: func(_ context.Context, _ *Service, root DocumentStructureNode, raw []byte, _ InstancePath, _ map[string]bool) (DocumentStructureNode, error) {
			var doc drawingDocument
			if err := json.Unmarshal(raw, &doc); err != nil {
				return root, err
			}
			for _, l := range doc.Drawing.Sheets {
				root.Children = append(root.Children, DocumentStructureNode{Kind: "DRAWING_SHEET", ID: l.ID, Name: l.Name})
			}
			return root, nil
		},
		HistoryValues: drawingHistoryValues, ApplyHistoryValues: applyDrawingHistory,
		EvaluateHistory: func(ctx context.Context, s *Service, h historyCommit, revisionID string) (documentEvaluationResult, error) {
			var restored drawingDocument
			if err := json.Unmarshal(h.modelJSON, &restored); err != nil {
				return documentEvaluationResult{}, err
			}
			if err := s.requireDrawingSource(ctx, h.actorID, restored.Drawing); err != nil {
				return documentEvaluationResult{}, err
			}
			// Replay the accepted coordinates exactly, without re-solving free DOFs.
			return drawingEvaluation(h.modelJSON, h.changes, revisionID)
		},
		Preview: func(ctx context.Context, s *Service, in documentPreviewInput) (CommandPreview, *PartModel, error) {
			doc, err := decodeDrawing(in.nextJSON)
			if err != nil {
				return CommandPreview{}, nil, err
			}
			issues, digest, err := s.evaluateDrawingViews(ctx, in.prepared, &doc.Drawing, in.request.DrawingUpdate)
			if err != nil {
				return CommandPreview{}, nil, err
			}
			return CommandPreview{BaseVersionID: in.prepared.headRevision, BaseSequence: in.prepared.headSequence, Drawing: &doc.Drawing, DrawingIssues: issues, DrawingDigest: digest}, nil, nil
		},
		Evaluate: func(ctx context.Context, s *Service, in documentEvaluationInput) (documentEvaluationResult, error) {
			doc, err := decodeDrawing(in.nextJSON)
			if err != nil {
				return documentEvaluationResult{}, err
			}
			_, digest, err := s.evaluateDrawingViews(ctx, in.prepared, &doc.Drawing, in.request.DrawingUpdate)
			if err != nil {
				return documentEvaluationResult{}, err
			}
			if update := in.request.DrawingUpdate; update != nil && (digest == "" || digest != update.Digest) {
				return documentEvaluationResult{}, fmt.Errorf("%w: DRAWING_PREVIEW_CHANGED", ErrValidation)
			}
			raw, err := json.Marshal(doc)
			if err != nil {
				return documentEvaluationResult{}, err
			}
			return drawingEvaluation(raw, in.changes, in.revisionID)
		},
	}
}

func (s *Service) evaluateDrawingViews(ctx context.Context, p preparedDomainMutation, next *DrawingBook, update *DrawingUpdate) ([]DrawingIssue, string, error) {
	var old drawingDocument
	if err := json.Unmarshal(p.modelJSON, &old); err != nil {
		return nil, "", err
	}
	if err := s.requireDrawingSource(ctx, p.actorID, old.Drawing); err != nil {
		return nil, "", err
	}
	return s.updateBook(ctx, p, old.Drawing, next, update)
}
func decodeDrawing(next json.RawMessage) (drawingDocument, error) {
	var doc drawingDocument
	if err := json.Unmarshal(next, &doc); err != nil {
		return doc, err
	}
	return doc, nil
}

func drawingEvaluation(raw json.RawMessage, changes modelcore.ChangeSet, rev string) (documentEvaluationResult, error) {
	out := documentEvaluationResult{changes: changes, revisionState: "READY", evaluationStatus: "SUCCEEDED"}
	var err error
	out.nextJSON, out.modelHash, out.graph, out.manifest, err = prepareDrawing(rev, raw)
	return out, err
}
func prepareDrawing(rev string, raw []byte) ([]byte, string, *modelcore.DependencyGraph, modelcore.EvaluationManifest, error) {
	var doc drawingDocument
	var manifest modelcore.EvaluationManifest
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, "", nil, manifest, err
	}
	if err := doc.Drawing.validate(); err != nil {
		return nil, "", nil, manifest, err
	}
	encoded, err := json.Marshal(doc)
	if err != nil {
		return nil, "", nil, manifest, err
	}
	hash := canonicalModelHash(encoded)
	graph, err := modelcore.ScheduleEvaluationGraph([]modelcore.DependencyNode{{Key: "drawing", Type: "DRAWING", CanonicalInput: encoded}}, nil)
	if err != nil {
		return nil, "", nil, manifest, err
	}
	manifest, err = graph.Evaluate(rev, hash, evaluatorVersion, "units-mm-v1", nil, nil, func(n modelcore.DependencyNode, _ map[modelcore.DependencyKey]modelcore.NodeResult) (string, error) {
		return modelcore.ValueDigest(n.CanonicalInput), nil
	})
	return encoded, hash, graph, manifest, err
}

func drawingHistoryValues(raw json.RawMessage, set modelcore.ChangeSet) (map[modelcore.PropertyAddress]json.RawMessage, error) {
	var doc drawingDocument
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	values := map[modelcore.PropertyAddress]json.RawMessage{}
	for _, ch := range set.Changes {
		switch {
		case ch.Target.SlotID == "document.model":
			values[ch.Target] = raw
		case ch.Target.SlotID == "document.metadata":
			values[ch.Target], _ = json.Marshal(doc.Metadata)
		case ch.Target == drawingAddress:
			v, err := json.Marshal(doc.Drawing)
			if err != nil {
				return nil, err
			}
			values[drawingAddress] = v
		}
	}
	return values, nil
}
func applyDrawingHistory(raw json.RawMessage, values map[modelcore.PropertyAddress]json.RawMessage) (json.RawMessage, error) {
	var doc drawingDocument
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	for addr, v := range values {
		switch addr.SlotID {
		case "document.model":
			return preserveDocumentMetadata(v, raw)
		case "document.metadata":
			if err := json.Unmarshal(v, &doc.Metadata); err != nil {
				return nil, err
			}
		}
	}
	if v, ok := values[drawingAddress]; ok {
		// History contains a full definition. Decoding onto the current slices
		// would retain omitted fields such as views, rotation and secondId.
		var restored DrawingBook
		if err := json.Unmarshal(v, &restored); err != nil {
			return nil, err
		}
		doc.Drawing = restored
	}
	return json.Marshal(doc)
}
