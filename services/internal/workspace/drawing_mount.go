package workspace

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/occccad/occccad/internal/access"
	"github.com/occccad/occccad/internal/database"
)

type DrawingMountCommand struct {
	RequestID string `json:"requestId"`
	DrawingID string `json:"drawingId"`
	Mounted   bool   `json:"mounted"`
}
type DrawingMount struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Type      string `json:"type"`
	VersionID string `json:"versionId"`
}

func (s *Service) checkMountHost(ctx context.Context, part, actor string) error {
	if _, err := access.New(s.database).RequireDocument(ctx, part, actor, access.RoleEditor); err != nil {
		return err
	}
	var exists bool
	if err := s.database.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM occccad.documents WHERE id=$1 AND document_type='PART' AND deleted_at IS NULL)`, part).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return access.ErrValidation
	}
	return nil
}
func recordMount(ctx context.Context, tx database.Tx, part, drawing, actor, request string, on bool) error {
	_, err := tx.Exec(ctx, `INSERT INTO occccad.drawing_mount_events(part_id,drawing_id,actor_id,request_id,mounted)
 SELECT p.id,d.id,$3,$4,$5 FROM occccad.documents p CROSS JOIN occccad.documents d
 WHERE p.id=$1 AND p.document_type='PART' AND d.id=$2 AND d.document_type='DRAWING'
 AND p.deleted_at IS NULL AND d.deleted_at IS NULL ON CONFLICT(actor_id,request_id) DO NOTHING`, part, drawing, actor, request, on)
	if err != nil {
		return err
	}
	var same bool
	err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM occccad.drawing_mount_events WHERE part_id=$1 AND drawing_id=$2 AND actor_id=$3 AND request_id=$4 AND mounted=$5)`, part, drawing, actor, request, on).Scan(&same)
	if err != nil {
		return err
	}
	if !same {
		return access.ErrValidation
	}
	return nil
}
func (s *Service) EditDrawingMount(ctx context.Context, part, actor string, in DrawingMountCommand) error {
	if uuid.Validate(in.RequestID) != nil {
		return access.ErrValidation
	}
	if err := s.checkMountHost(ctx, part, actor); err != nil {
		return err
	}
	if _, err := access.New(s.database).RequireDocument(ctx, in.DrawingID, actor, access.RoleViewer); err != nil {
		return err
	}
	tx, err := s.database.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if err = recordMount(ctx, tx, part, in.DrawingID, actor, in.RequestID, in.Mounted); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) DrawingMounts(ctx context.Context, id, actor string) ([]DrawingMount, error) {
	acl := access.New(s.database)
	if _, err := acl.RequireDocument(ctx, id, actor, access.RoleViewer); err != nil {
		return nil, err
	}
	rows, err := s.database.Query(ctx, `SELECT d.id::text,d.name,d.document_type,d.head_version_id::text
 FROM occccad.drawing_mount_events m JOIN occccad.documents d ON d.id=CASE WHEN m.part_id=$1 THEN m.drawing_id ELSE m.part_id END
 WHERE (m.part_id=$1 OR m.drawing_id=$1) AND m.mounted AND d.deleted_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM occccad.drawing_mount_events n WHERE n.part_id=m.part_id AND n.drawing_id=m.drawing_id AND n.sequence>m.sequence)
 ORDER BY d.name,d.id`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []DrawingMount
	for rows.Next() {
		var item DrawingMount
		if err := rows.Scan(&item.ID, &item.Name, &item.Type, &item.VersionID); err != nil {
			return nil, err
		}
		all = append(all, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	visible := []DrawingMount{}
	for _, item := range all {
		if _, err := acl.RequireDocument(ctx, item.ID, actor, access.RoleViewer); err == nil {
			visible = append(visible, item)
		} else if !errors.Is(err, access.ErrForbidden) {
			return nil, err
		}
	}
	return visible, nil
}
