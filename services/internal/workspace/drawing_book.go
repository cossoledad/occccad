package workspace

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

func drawingBook(pages ...DrawingModel) DrawingBook { return DrawingBook{Sheets: pages} }
func (b DrawingBook) source() *DrawingView {
	for _, s := range b.Sheets {
		if len(s.Views) > 0 {
			return &s.Views[0]
		}
	}
	return nil
}
func (b DrawingBook) page(id string) DrawingModel {
	for _, p := range b.Sheets {
		if p.ID == id {
			return p
		}
	}
	return DrawingModel{}
}
func (b DrawingBook) validate() error {
	if len(b.Sheets) < 1 || len(b.Sheets) > 64 {
		return fmt.Errorf("%w: drawing sheet count", ErrValidation)
	}
	ids, names := map[string]bool{}, map[string]bool{}
	first := b.source()
	count := 0
	for _, p := range b.Sheets {
		name := strings.ToLower(strings.TrimSpace(p.Name))
		if !drawingID.MatchString(p.ID) || ids[p.ID] || names[name] || name == "" || !validPaperText(p.Name, 64) {
			return fmt.Errorf("%w: drawing sheet identity", ErrValidation)
		}
		ids[p.ID], names[name] = true, true
		if _, err := p.planarInput(); err != nil {
			return err
		}
		count += len(p.Views)
		if count > 64 || len(p.Views) > 0 && (p.Views[0].PartID != first.PartID || p.Views[0].RevisionID != first.RevisionID) {
			return fmt.Errorf("%w: drawing book view sources or limit", ErrValidation)
		}
	}
	return nil
}

func (s *Service) updateBook(ctx context.Context, p preparedDomainMutation, old DrawingBook, next *DrawingBook, update *DrawingUpdate) ([]DrawingIssue, string, error) {
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	if err := next.validate(); err != nil {
		return nil, "", err
	}
	if err := s.requireDrawingSource(ctx, p.actorID, *next); err != nil {
		return nil, "", err
	}
	if a, b := old.source(), next.source(); a != nil && b != nil && (a.PartID != b.PartID || update == nil && a.RevisionID != b.RevisionID) {
		return nil, "", fmt.Errorf("%w: DRAWING_UPDATE_REQUIRED", ErrValidation)
	}
	var issues []DrawingIssue
	var digests []string
	for i := range next.Sheets {
		page := &next.Sheets[i]
		if len(page.Views) == 0 && len(old.page(page.ID).Views) == 0 && update != nil {
			continue
		}
		changes, digest, err := s.updateDrawingViews(ctx, p, old.page(page.ID), page, update)
		if err != nil {
			return nil, "", err
		}
		for _, issue := range changes {
			issue.SheetID = page.ID
			issues = append(issues, issue)
		}
		digests = append(digests, digest)
	}
	if update == nil {
		return nil, "", nil
	}
	raw, err := json.Marshal([]any{p.headRevision, digests, next})
	return issues, fmt.Sprintf("%x", sha256.Sum256(raw)), err
}
