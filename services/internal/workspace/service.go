package workspace

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"unicode/utf8"

	"github.com/google/uuid"
	workerv1 "github.com/occccad/occccad/gen/worker/v1"
	artifactstore "github.com/occccad/occccad/internal/artifact"
	"github.com/occccad/occccad/internal/database"
	"github.com/occccad/occccad/internal/debugartifact"
	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
	perf "github.com/occccad/occccad/internal/performance"
	"go.opentelemetry.io/otel/trace"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
)

const geometryValidationPolicy = "occccad.geometry.brep-valid.v1"

const evaluatorVersion = "part-sketch-profile-v108-occt-fb4a17b508257b7fd375ead67d019146"

// Representation changes qualify newly evaluated artifacts independently of
// the semantic Naming policy, exact shape identity and dependency manifest.
const namingHistoryStorageVersion = "predecessor-adjacency-v2"
const displayStrategyVersion = "planar-cdt-v1/association-table-v1"

var (
	ErrNotFound   = errors.New("document not found")
	ErrValidation = errors.New("invalid workspace command")
)

func (service *Service) ListWorkspaces(ctx context.Context, documentID string) ([]WorkspaceSummary, error) {
	rows, err := service.database.Query(ctx, `SELECT id::text,name,head_revision_id::text,head_sequence,base_revision_id::text FROM occccad.workspaces WHERE document_id=$1 ORDER BY created_at,id`, documentID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []WorkspaceSummary{}
	for rows.Next() {
		var item WorkspaceSummary
		if err := rows.Scan(&item.ID, &item.Name, &item.HeadRevisionID, &item.HeadSequence, &item.BaseRevisionID); err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

func (service *Service) BranchWorkspace(ctx context.Context, documentID string, request CreateWorkspaceRequest) (WorkspaceSummary, error) {
	name := strings.TrimSpace(request.Name)
	if name == "" || len(name) > 100 {
		return WorkspaceSummary{}, fmt.Errorf("%w: workspace name is required and limited to 100 characters", ErrValidation)
	}
	var belongs bool
	if err := service.database.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM occccad.document_versions WHERE id=$1 AND document_id=$2)`, request.RevisionID, documentID).Scan(&belongs); err != nil {
		return WorkspaceSummary{}, err
	}
	if !belongs {
		return WorkspaceSummary{}, fmt.Errorf("%w: branch revision does not belong to this document", ErrValidation)
	}
	var result WorkspaceSummary
	err := service.database.QueryRow(ctx, `INSERT INTO occccad.workspaces(document_id,name,head_revision_id,head_sequence,base_revision_id) VALUES($1,$2,$3,0,$3) RETURNING id::text,name,head_revision_id::text,head_sequence,base_revision_id::text`, documentID, name, request.RevisionID).Scan(&result.ID, &result.Name, &result.HeadRevisionID, &result.HeadSequence, &result.BaseRevisionID)
	if isUniqueViolation(err) {
		return WorkspaceSummary{}, fmt.Errorf("%w: workspace name already exists", ErrValidation)
	}
	return result, err
}

type Service struct {
	drawingViews             immutableViewCache[*PartProjection]
	drawingSuggestions       immutableViewCache[*[]DrawingSuggestion]
	prepared                 preparedCache
	namingSeeds              immutableViewCache[*namingAssociationSeed]
	namingViews              namingViewCache
	namingBlocks             immutableViewCache[*decodedNamingBlock]
	database                 database.DB
	worker                   *geometry.Client
	artifacts                *artifactstore.Service
	artifactCacheMu          sync.RWMutex
	artifactCache            map[string]Artifact
	artifactCacheOrder       []string
	debugArtifacts           *debugartifact.Store
	diagnosticArtifacts      *debugartifact.Store
	debugArtifactWrites      chan debugArtifactWrite
	debugArtifactQueuedBytes atomic.Int64
	interactionCandidates    interactionCandidateCache
	assemblyWarmStarts       assemblyWarmStartCache
	assemblyInteractions     assemblyInteractionCache
	assemblyEngineering      assemblyEngineeringCache
	mechanismSessions        mechanismSessionCache
}

func New(database database.DB, worker *geometry.Client) *Service {
	return &Service{database: database, worker: worker, artifactCache: map[string]Artifact{}}
}

func NewWithArtifacts(database database.DB, worker *geometry.Client, artifacts *artifactstore.Service) *Service {
	return &Service{database: database, worker: worker, artifacts: artifacts, artifactCache: map[string]Artifact{}}
}

func newID(prefix string) string {
	buffer := make([]byte, 10)
	if _, err := rand.Read(buffer); err != nil {
		panic(err)
	}
	return prefix + "-" + hex.EncodeToString(buffer)
}

func requestID(value string) string {
	if strings.TrimSpace(value) != "" {
		return value
	}
	return newID("request")
}

func actorID(value string) string {
	if _, err := uuid.Parse(strings.TrimSpace(value)); err == nil {
		return strings.TrimSpace(value)
	}
	return "00000000-0000-7000-8000-000000000001"
}

func (service *Service) ListDocuments(ctx context.Context, options DocumentListOptions) (DocumentPage, error) {
	scope := strings.ToLower(strings.TrimSpace(options.Scope))
	if scope == "" {
		scope = "active"
	}
	if scope != "active" && scope != "trash" && scope != "all" {
		return DocumentPage{}, fmt.Errorf("%w: document scope must be active, trash or all", ErrValidation)
	}
	documentType := strings.ToUpper(strings.TrimSpace(options.Type))
	if documentType != "" {
		if _, err := documentAdapters.Lookup(documentType); err != nil {
			return DocumentPage{}, err
		}
	}
	folderID := strings.TrimSpace(options.FolderID)
	if folderID != "" {
		if _, err := uuid.Parse(folderID); err != nil {
			return DocumentPage{}, fmt.Errorf("%w: folder id is invalid", ErrValidation)
		}
	}
	limit := options.Limit
	if limit == 0 {
		limit = 50
	}
	if limit < 1 || limit > 200 || options.Offset < 0 {
		return DocumentPage{}, fmt.Errorf("%w: pagination is outside the supported range", ErrValidation)
	}
	orderBy := "d.updated_at DESC,d.name"
	switch strings.ToLower(strings.TrimSpace(options.Sort)) {
	case "", "updated":
	case "name":
		orderBy = "lower(d.name),d.updated_at DESC"
	case "created":
		orderBy = "d.created_at DESC,d.name"
	case "recent":
		orderBy = "d.last_opened_at DESC NULLS LAST,d.name"
	default:
		return DocumentPage{}, fmt.Errorf("%w: unsupported document sort", ErrValidation)
	}
	query := strings.TrimSpace(options.Query)
	principalID := actorID(options.ActorID)
	// Owners have the maximum effective role. Keep the exact inherited/team
	// resolution for other users without expanding its recursive ACL per own row.
	var total int
	if err := service.database.QueryRow(ctx, `
		SELECT count(*) FROM occccad.documents d
		WHERE ($1='all' OR ($1='active' AND d.deleted_at IS NULL) OR
		       ($1='trash' AND d.deleted_at IS NOT NULL))
		  AND ($1='all' OR d.folder_id IS NULL OR EXISTS(
		       SELECT 1 FROM occccad.folders parent WHERE parent.id=d.folder_id AND parent.deleted_at IS NULL))
		  AND ($2='' OR lower(d.name) LIKE lower('%' || $2 || '%') OR lower(d.description) LIKE lower('%' || $2 || '%'))
		  AND ($3='' OR d.document_type=$3)
		  AND ($6 OR (($4='' AND d.folder_id IS NULL) OR ($4<>'' AND d.folder_id=$4::uuid)))
		  AND (NOT $5 OR d.last_opened_at IS NOT NULL)
		  AND (CASE WHEN d.owner_user_id=$7 THEN 30 ELSE occccad.effective_document_role(d.id,$7) END) >= 10
		  AND (NOT $8 OR (CASE WHEN d.owner_user_id=$7 THEN 30 ELSE occccad.effective_document_role(d.id,$7) END) < 30)`,
		scope, query, documentType, folderID, options.Recent, options.AllFolders, principalID, options.Shared).Scan(&total); err != nil {
		return DocumentPage{}, err
	}
	rows, err := service.database.Query(ctx, `
		SELECT d.id::text,d.name,d.description,d.document_type,d.head_version_id::text,
		       d.created_at::text,
		       d.updated_at::text,d.deleted_at::text,d.folder_id::text,d.last_opened_at::text,
		       d.copied_from_document_id::text,d.workspace_name,
		       occccad.role_name((CASE WHEN d.owner_user_id=$9 THEN 30 ELSE occccad.effective_document_role(d.id,$9) END))
		FROM occccad.documents d
		WHERE ($1='all' OR ($1='active' AND d.deleted_at IS NULL) OR
		       ($1='trash' AND d.deleted_at IS NOT NULL))
		  AND ($1='all' OR d.folder_id IS NULL OR EXISTS(
		       SELECT 1 FROM occccad.folders parent WHERE parent.id=d.folder_id AND parent.deleted_at IS NULL))
		  AND ($2='' OR lower(d.name) LIKE lower('%' || $2 || '%') OR lower(d.description) LIKE lower('%' || $2 || '%'))
		  AND ($3='' OR d.document_type=$3)
		  AND ($6 OR (($4='' AND d.folder_id IS NULL) OR ($4<>'' AND d.folder_id=$4::uuid)))
		  AND (NOT $5 OR d.last_opened_at IS NOT NULL)
		  AND (CASE WHEN d.owner_user_id=$9 THEN 30 ELSE occccad.effective_document_role(d.id,$9) END) >= 10
		  AND (NOT $10 OR (CASE WHEN d.owner_user_id=$9 THEN 30 ELSE occccad.effective_document_role(d.id,$9) END) < 30)
		ORDER BY `+orderBy+`
		LIMIT $7 OFFSET $8`, scope, query, documentType, folderID, options.Recent,
		options.AllFolders, limit, options.Offset, principalID, options.Shared)
	if err != nil {
		return DocumentPage{}, err
	}
	defer rows.Close()
	result := []DocumentSummary{}
	for rows.Next() {
		var item DocumentSummary
		if err := rows.Scan(&item.ID, &item.Name, &item.Description, &item.Type, &item.VersionID,
			&item.CreatedAt, &item.LastUpdated,
			&item.DeletedAt, &item.FolderID, &item.LastOpenedAt, &item.CopiedFromID,
			&item.WorkspaceName, &item.Permission); err != nil {
			return DocumentPage{}, err
		}

		result = append(result, item)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return DocumentPage{}, err
	}
	versions := make([]string, len(result))
	for i := range result {
		versions[i] = result[i].VersionID
	}
	health, err := service.revisionHealth(ctx, versions)
	if err != nil {
		return DocumentPage{}, err
	}
	for i := range result {
		result[i].Health = health[result[i].VersionID]
	}
	if !options.OmitHistory {
		if err := service.populateHistoryCapabilities(ctx, result, options.ActorID); err != nil {
			return DocumentPage{}, err
		}
	}

	return DocumentPage{Documents: result, Total: total, Limit: limit, Offset: options.Offset}, rows.Err()
}

func normalizeOptionalUUID(value *string, field string) (*string, error) {
	if value == nil || strings.TrimSpace(*value) == "" {
		return nil, nil
	}
	parsed, err := uuid.Parse(strings.TrimSpace(*value))
	if err != nil {
		return nil, fmt.Errorf("%w: %s is invalid", ErrValidation, field)
	}
	normalized := parsed.String()
	return &normalized, nil
}

func validateNameAndDescription(name, description, object string) (string, string, error) {
	name = strings.TrimSpace(name)
	description = strings.TrimSpace(description)
	if name == "" || utf8.RuneCountInString(name) > 120 {
		return "", "", fmt.Errorf("%w: %s name is required and must not exceed 120 characters", ErrValidation, object)
	}
	if utf8.RuneCountInString(description) > 500 {
		return "", "", fmt.Errorf("%w: %s description must not exceed 500 characters", ErrValidation, object)
	}
	return name, description, nil
}

func (service *Service) ListFolders(ctx context.Context, parentIDValue, principalID string, shared bool) ([]FolderSummary, error) {
	var parentID *string
	if strings.TrimSpace(parentIDValue) != "" {
		parentID = &parentIDValue
	}
	normalized, err := normalizeOptionalUUID(parentID, "parent folder id")
	if err != nil {
		return nil, err
	}
	rows, err := service.database.Query(ctx, `
		SELECT f.id::text,f.parent_id::text,f.name,f.description,
		       (SELECT count(*) FROM occccad.documents d WHERE d.folder_id=f.id AND d.deleted_at IS NULL),
		       (SELECT count(*) FROM occccad.documents d WHERE d.folder_id=f.id AND d.deleted_at IS NOT NULL),
		       (SELECT count(*) FROM occccad.folders child WHERE child.parent_id=f.id AND child.deleted_at IS NULL),
		       f.created_at::text,f.updated_at::text,
		       occccad.role_name(occccad.effective_folder_role(f.id,$2))
		FROM occccad.folders f
		WHERE ((NOT $3 AND (($1::text IS NULL AND f.parent_id IS NULL) OR f.parent_id=$1::uuid)) OR
		       ($3 AND occccad.effective_folder_role(f.id,$2) BETWEEN 10 AND 29 AND
		        (f.parent_id IS NULL OR occccad.effective_folder_role(f.parent_id,$2) NOT BETWEEN 10 AND 29)))
		  AND f.deleted_at IS NULL
		  AND occccad.effective_folder_role(f.id,$2) >= 10
		ORDER BY lower(f.name)`, normalized, actorID(principalID), shared)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []FolderSummary{}
	for rows.Next() {
		var item FolderSummary
		if err := rows.Scan(&item.ID, &item.ParentID, &item.Name, &item.Description,
			&item.DocumentCount, &item.TrashCount, &item.ChildCount, &item.CreatedAt, &item.UpdatedAt,
			&item.Permission); err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

func (service *Service) FolderBreadcrumbs(ctx context.Context, folderID, principalID string) ([]FolderSummary, error) {
	if _, err := uuid.Parse(strings.TrimSpace(folderID)); err != nil {
		return nil, fmt.Errorf("%w: folder id is invalid", ErrValidation)
	}
	rows, err := service.database.Query(ctx, `
		WITH RECURSIVE path AS (
			SELECT f.*,0 AS depth FROM occccad.folders f WHERE f.id=$1
			UNION ALL
			SELECT parent.*,path.depth+1 FROM occccad.folders parent
			JOIN path ON path.parent_id=parent.id
		)
		SELECT id::text,parent_id::text,name,description,0,0,0,created_at::text,updated_at::text,
		       occccad.role_name(occccad.effective_folder_role(id,$2))
		FROM path ORDER BY depth DESC`, folderID, actorID(principalID))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []FolderSummary{}
	for rows.Next() {
		var item FolderSummary
		if err := rows.Scan(&item.ID, &item.ParentID, &item.Name, &item.Description,
			&item.DocumentCount, &item.TrashCount, &item.ChildCount, &item.CreatedAt, &item.UpdatedAt,
			&item.Permission); err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	if len(result) == 0 {
		return nil, ErrNotFound
	}
	return result, rows.Err()
}

func (service *Service) CreateFolder(ctx context.Context, request CreateFolderRequest) (FolderSummary, error) {
	name, description, err := validateNameAndDescription(request.Name, request.Description, "folder")
	if err != nil {
		return FolderSummary{}, err
	}
	parentID, err := normalizeOptionalUUID(request.ParentID, "parent folder id")
	if err != nil {
		return FolderSummary{}, err
	}
	if parentID != nil {
		var exists bool
		if err := service.database.QueryRow(ctx,
			`SELECT EXISTS(SELECT 1 FROM occccad.folders WHERE id=$1 AND deleted_at IS NULL)`, *parentID).Scan(&exists); err != nil {
			return FolderSummary{}, err
		}
		if !exists {
			return FolderSummary{}, ErrNotFound
		}
	}
	var result FolderSummary
	err = service.database.QueryRow(ctx, `
		INSERT INTO occccad.folders(parent_id,name,description,owner_user_id) VALUES($1,$2,$3,$4)
		RETURNING id::text,parent_id::text,name,description,0,0,0,created_at::text,updated_at::text,'OWNER'`,
		parentID, name, description, actorID(request.ActorID)).Scan(&result.ID, &result.ParentID, &result.Name,
		&result.Description, &result.DocumentCount, &result.TrashCount, &result.ChildCount,
		&result.CreatedAt, &result.UpdatedAt, &result.Permission)
	if isUniqueViolation(err) {
		return FolderSummary{}, fmt.Errorf("%w: a folder with this name already exists here", ErrValidation)
	}
	return result, err
}

func (service *Service) UpdateFolder(
	ctx context.Context, folderID string, request UpdateFolderRequest,
) (FolderSummary, error) {
	name, description, err := validateNameAndDescription(request.Name, request.Description, "folder")
	if err != nil {
		return FolderSummary{}, err
	}
	var result FolderSummary
	err = service.database.QueryRow(ctx, `
		UPDATE occccad.folders SET name=$1,description=$2,updated_at=now() WHERE id=$3 AND deleted_at IS NULL
		RETURNING id::text,parent_id::text,name,description,
		  (SELECT count(*) FROM occccad.documents d WHERE d.folder_id=$3 AND d.deleted_at IS NULL),
		  (SELECT count(*) FROM occccad.documents d WHERE d.folder_id=$3 AND d.deleted_at IS NOT NULL),
		  (SELECT count(*) FROM occccad.folders child WHERE child.parent_id=$3),
		  created_at::text,updated_at::text`, name, description, folderID).Scan(
		&result.ID, &result.ParentID, &result.Name, &result.Description,
		&result.DocumentCount, &result.TrashCount, &result.ChildCount, &result.CreatedAt, &result.UpdatedAt)
	if errors.Is(err, database.ErrNoRows) {
		return FolderSummary{}, ErrNotFound
	}
	if isUniqueViolation(err) {
		return FolderSummary{}, fmt.Errorf("%w: a folder with this name already exists here", ErrValidation)
	}
	return result, err
}

func (service *Service) DeleteFolder(ctx context.Context, folderID string) error {
	tx, err := service.database.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var active bool
	if err := tx.QueryRow(ctx, `SELECT deleted_at IS NULL FROM occccad.folders WHERE id=$1 FOR UPDATE`, folderID).Scan(&active); errors.Is(err, database.ErrNoRows) {
		return ErrNotFound
	} else if err != nil {
		return err
	}
	if !active {
		return fmt.Errorf("%w: folder is already in the trash", ErrValidation)
	}
	if _, err := tx.Exec(ctx, `WITH RECURSIVE tree(id) AS (
		SELECT id FROM occccad.folders WHERE id=$1
		UNION ALL SELECT child.id FROM occccad.folders child JOIN tree ON child.parent_id=tree.id
	) UPDATE occccad.folders SET deleted_at=now(),trashed_by_folder_id=$1
	  WHERE id IN (SELECT id FROM tree) AND deleted_at IS NULL`, folderID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (service *Service) RestoreFolder(ctx context.Context, folderID string) error {
	tx, err := service.database.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var root bool
	if err := tx.QueryRow(ctx, `SELECT f.deleted_at IS NOT NULL AND f.trashed_by_folder_id=f.id
		AND (f.parent_id IS NULL OR EXISTS(SELECT 1 FROM occccad.folders parent WHERE parent.id=f.parent_id AND parent.deleted_at IS NULL))
		FROM occccad.folders f WHERE f.id=$1 FOR UPDATE`, folderID).Scan(&root); errors.Is(err, database.ErrNoRows) {
		return ErrNotFound
	} else if err != nil {
		return err
	}
	if !root {
		return fmt.Errorf("%w: folder is not a trash root", ErrValidation)
	}
	if _, err := tx.Exec(ctx, `UPDATE occccad.folders SET deleted_at=NULL,trashed_by_folder_id=NULL
		WHERE trashed_by_folder_id=$1`, folderID); err != nil {
		if isUniqueViolation(err) {
			return fmt.Errorf("%w: a folder with this name already exists here", ErrValidation)
		}
		return err
	}
	return tx.Commit(ctx)
}

func (service *Service) ListTrashedFolders(ctx context.Context, principalID string) ([]FolderSummary, error) {
	rows, err := service.database.Query(ctx, `SELECT f.id::text,f.parent_id::text,f.name,f.description,
		(SELECT count(*) FROM occccad.documents d WHERE d.folder_id=f.id AND d.deleted_at IS NULL),
		0,(SELECT count(*) FROM occccad.folders child WHERE child.parent_id=f.id),
		f.created_at::text,f.updated_at::text,f.deleted_at::text,
		occccad.role_name(occccad.effective_folder_role(f.id,$1))
		FROM occccad.folders f WHERE f.deleted_at IS NOT NULL AND f.trashed_by_folder_id=f.id
		AND (f.parent_id IS NULL OR EXISTS(SELECT 1 FROM occccad.folders parent WHERE parent.id=f.parent_id AND parent.deleted_at IS NULL))
		AND occccad.effective_folder_role(f.id,$1) >= 10 ORDER BY f.deleted_at DESC`, actorID(principalID))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []FolderSummary{}
	for rows.Next() {
		var item FolderSummary
		if err := rows.Scan(&item.ID, &item.ParentID, &item.Name, &item.Description, &item.DocumentCount,
			&item.TrashCount, &item.ChildCount, &item.CreatedAt, &item.UpdatedAt, &item.DeletedAt, &item.Permission); err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

func isUniqueViolation(err error) bool {
	return database.IsUniqueViolation(err)
}

func (service *Service) UpdateDocument(ctx context.Context, documentID string, request UpdateDocumentRequest) (DocumentView, error) {
	name, description, err := validateNameAndDescription(request.Name, request.Description, "document")
	if err != nil {
		return DocumentView{}, err
	}
	request.RequestID = requestID(request.RequestID)
	head := request.VersionID
	if head == "" {
		return DocumentView{}, fmt.Errorf("%w: document properties require a base Revision", ErrValidation)
	}
	properties := &PropertyUpdateRequest{Targets: []PropertyTarget{{Kind: "DOCUMENT", ID: documentID}}, Name: &name, Description: &description}
	// Retry the original frozen request, rather than changing its base Revision.
	var previousJSON []byte
	err = service.database.QueryRow(ctx, `SELECT payload FROM occccad.commands WHERE document_id=$1 AND request_id=$2 AND command_type='SET_PROPERTIES' AND status='SUCCEEDED'`, documentID, request.RequestID).Scan(&previousJSON)
	if err == nil {
		var previous CommandRequest
		if json.Unmarshal(previousJSON, &previous) != nil || previous.VersionID != request.VersionID || !reflect.DeepEqual(previous.Properties, properties) {
			return DocumentView{}, fmt.Errorf("%w: IDEMPOTENCY_KEY_REUSED", ErrValidation)
		}
		head = previous.VersionID
	} else if !errors.Is(err, database.ErrNoRows) {
		return DocumentView{}, err
	}
	return service.ApplyCommand(ctx, documentID, CommandRequest{RequestID: request.RequestID, ActorID: request.ActorID, Type: "SET_PROPERTIES", VersionID: head, Properties: properties})
}

func (service *Service) DeleteDocument(ctx context.Context, documentID, requestID string) error {
	return service.changeDocumentMetadata(ctx, documentID, requestID,
		"DELETE_DOCUMENT", map[string]string{"requestId": requestID}, "", "")
}

func (service *Service) RestoreDocument(ctx context.Context, documentID, requestID string) (DocumentView, error) {
	if err := service.changeDocumentMetadata(ctx, documentID, requestID,
		"RESTORE_DOCUMENT", map[string]string{"requestId": requestID}, "", ""); err != nil {
		return DocumentView{}, err
	}
	return service.GetDocument(ctx, documentID)
}

// PurgeDocument permanently removes a document only after it has entered the trash.
// Immutable artifact objects are retained for the artifact garbage collector; all
// document-owned relational state is removed through database cascades.
func (service *Service) PurgeDocument(ctx context.Context, documentID string) error {
	tx, err := service.database.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `DELETE FROM occccad.resource_grants
		WHERE resource_type='DOCUMENT' AND resource_id=$1`, documentID); err != nil {
		return err
	}
	result, err := tx.Exec(ctx, `DELETE FROM occccad.documents WHERE id=$1 AND deleted_at IS NOT NULL`, documentID)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 1 {
		return tx.Commit(ctx)
	}
	var exists bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM occccad.documents WHERE id=$1)`, documentID).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return ErrNotFound
	}
	return fmt.Errorf("%w: move the document to trash before permanent deletion", ErrValidation)
}

func (service *Service) MoveDocument(
	ctx context.Context, documentID, requestIDValue string, request MoveDocumentRequest,
) (DocumentView, error) {
	folderID, err := normalizeOptionalUUID(request.FolderID, "folder id")
	if err != nil {
		return DocumentView{}, err
	}
	tx, err := service.database.Begin(ctx)
	if err != nil {
		return DocumentView{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var headVersion string
	if err := tx.QueryRow(ctx, `
		SELECT head_version_id::text FROM occccad.documents
		WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, documentID).Scan(&headVersion); errors.Is(err, database.ErrNoRows) {
		return DocumentView{}, ErrNotFound
	} else if err != nil {
		return DocumentView{}, err
	}
	if folderID != nil {
		var exists bool
		if err := tx.QueryRow(ctx,
			`SELECT EXISTS(SELECT 1 FROM occccad.folders WHERE id=$1)`, *folderID).Scan(&exists); err != nil {
			return DocumentView{}, err
		}
		if !exists {
			return DocumentView{}, ErrNotFound
		}
	}
	payload, _ := json.Marshal(request)
	traceID, spanID := traceIDs(ctx)
	var commandID string
	if err := tx.QueryRow(ctx, `
		INSERT INTO occccad.commands(request_id,command_type,document_id,payload,status,completed_at,trace_id,span_id)
		VALUES($1,'MOVE_DOCUMENT',$2,$3,'SUCCEEDED',now(),$4,$5) RETURNING id::text`,
		requestID(requestIDValue), documentID, payload, traceID, spanID).Scan(&commandID); err != nil {
		return DocumentView{}, err
	}
	if _, err := tx.Exec(ctx,
		`UPDATE occccad.documents SET folder_id=$1,updated_at=now() WHERE id=$2`, folderID, documentID); err != nil {
		return DocumentView{}, err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO occccad.document_changes(document_id,version_id,command_id,change_type)
		VALUES($1,$2,$3,'MOVE_DOCUMENT')`, documentID, headVersion, commandID); err != nil {
		return DocumentView{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return DocumentView{}, err
	}
	return service.GetDocument(ctx, documentID)
}

func (service *Service) CopyDocument(
	ctx context.Context, sourceDocumentID string, request CopyDocumentRequest,
) (DocumentView, error) {
	name, _, err := validateNameAndDescription(request.Name, "", "document")
	if err != nil {
		return DocumentView{}, err
	}
	var documentType, description string
	var sourceFolderID *string
	var modelJSON []byte
	if err := service.database.QueryRow(ctx, `
		SELECT d.document_type,d.description,d.folder_id::text,v.model_json
		FROM occccad.documents d JOIN occccad.document_versions v ON v.id=d.head_version_id
		WHERE d.id=$1 AND d.deleted_at IS NULL`, sourceDocumentID).Scan(
		&documentType, &description, &sourceFolderID, &modelJSON); errors.Is(err, database.ErrNoRows) {
		return DocumentView{}, ErrNotFound
	} else if err != nil {
		return DocumentView{}, err
	}
	if documentType == "DRAWING" {
		var source drawingDocument
		if err := json.Unmarshal(modelJSON, &source); err != nil {
			return DocumentView{}, err
		}
		if err := service.requireDrawingSource(ctx, request.ActorID, source.Drawing); err != nil {
			return DocumentView{}, err
		}
		// A copy starts a new document. Keep the layout and geometry, but
		// never transfer an approval, drawing number, or issue date to it.
		if err := service.initializeDrawingTitles(ctx, &source, request.ActorID, name); err != nil {
			return DocumentView{}, err
		}
		modelJSON, err = json.Marshal(source)
		if err != nil {
			return DocumentView{}, err
		}
	}
	targetFolderID := sourceFolderID
	if request.FolderID != nil {
		targetFolderID, err = normalizeOptionalUUID(request.FolderID, "folder id")
		if err != nil {
			return DocumentView{}, err
		}
	}
	versionUUID, err := uuid.NewV7()
	if err != nil {
		return DocumentView{}, err
	}
	versionID := versionUUID.String()
	documentUUID, err := uuid.NewV7()
	if err != nil {
		return DocumentView{}, err
	}
	documentID := documentUUID.String()
	if documentType == "PRODUCT" {
		modelJSON, err = rebaseCopiedPropertyPaths(modelJSON, sourceDocumentID, documentID, versionID)
		if err != nil {
			return DocumentView{}, err
		}
	}
	modelJSON, err = seedDocumentMetadata(modelJSON, name, description)
	if err != nil {
		return DocumentView{}, err
	}
	modelJSON, modelHash, initialGraph, initialManifest, dependencyDigest, err := prepareInitialEvaluation(documentType, versionID, modelJSON)
	if err != nil {
		return DocumentView{}, err
	}
	tx, err := service.database.Begin(ctx)
	if err != nil {
		return DocumentView{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if targetFolderID != nil {
		var exists bool
		if err := tx.QueryRow(ctx,
			`SELECT EXISTS(SELECT 1 FROM occccad.folders WHERE id=$1)`, *targetFolderID).Scan(&exists); err != nil {
			return DocumentView{}, err
		}
		if !exists {
			return DocumentView{}, ErrNotFound
		}
	}
	var commandID string
	if err := tx.QueryRow(ctx, `
		INSERT INTO occccad.documents(id,document_type,name,description,folder_id,copied_from_document_id,owner_user_id)
		VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id::text`, documentID, documentType, name, description,
		targetFolderID, sourceDocumentID, actorID(request.ActorID)).Scan(&documentID); err != nil {
		return DocumentView{}, err
	}
	payload, _ := json.Marshal(map[string]any{"sourceDocumentId": sourceDocumentID, "name": name})
	traceID, spanID := traceIDs(ctx)
	if err := tx.QueryRow(ctx, `
		INSERT INTO occccad.commands(request_id,command_type,document_id,payload,status,completed_at,trace_id,span_id)
		VALUES($1,'COPY_DOCUMENT',$2,$3,'SUCCEEDED',now(),$4,$5) RETURNING id::text`,
		requestID(request.RequestID), documentID, payload, traceID, spanID).Scan(&commandID); err != nil {
		return DocumentView{}, err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO occccad.document_versions(id,document_id,sequence,model_json,state,created_by_command_id,model_hash)
		VALUES($1,$2,1,$3,'READY',$4,$5)`,
		versionID, documentID, modelJSON, commandID, modelHash); err != nil {
		return DocumentView{}, err
	}
	adapter, err := documentAdapters.Lookup(documentType)
	if err != nil {
		return DocumentView{}, err
	}
	if err := adapter.Persist(ctx, tx, versionID, modelJSON); err != nil {
		return DocumentView{}, err
	}

	if _, err := tx.Exec(ctx,
		`UPDATE occccad.documents SET head_version_id=$1 WHERE id=$2`, versionID, documentID); err != nil {
		return DocumentView{}, err
	}
	var workspaceID string
	if err := tx.QueryRow(ctx, `
		INSERT INTO occccad.workspaces(document_id,name,head_revision_id,head_sequence,base_revision_id)
		VALUES($1,'main',$2,1,$2) RETURNING id::text`, documentID, versionID).Scan(&workspaceID); err != nil {
		return DocumentView{}, err
	}
	if err := persistEvaluationProjection(ctx, tx, versionID, documentType, modelHash, dependencyDigest, initialGraph, initialManifest); err != nil {
		return DocumentView{}, err
	}
	if err := persistInitialTransaction(ctx, tx, workspaceID, documentID, versionID, actorID(request.ActorID), modelHash, "occccad://document/copy", modelJSON); err != nil {
		return DocumentView{}, err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO occccad.document_history(document_id,position,version_id,command_id)
		VALUES($1,0,$2,$3)`, documentID, versionID, commandID); err != nil {
		return DocumentView{}, err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO occccad.document_changes(document_id,version_id,command_id,change_type)
		VALUES($1,$2,$3,'COPY_DOCUMENT')`, documentID, versionID, commandID); err != nil {
		return DocumentView{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return DocumentView{}, err
	}
	return service.GetDocument(ctx, documentID, request.ActorID)
}

func (service *Service) changeDocumentMetadata(
	ctx context.Context, documentID, requestIDValue, changeType string,
	payloadValue any, name, description string,
) error {
	tx, err := service.database.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var headVersion string
	var deletedAt *string
	if err := tx.QueryRow(ctx, `
		SELECT head_version_id::text,deleted_at::text FROM occccad.documents
		WHERE id=$1 FOR UPDATE`, documentID).Scan(&headVersion, &deletedAt); errors.Is(err, database.ErrNoRows) {
		return ErrNotFound
	} else if err != nil {
		return err
	}
	if changeType == "DELETE_DOCUMENT" && deletedAt != nil {
		return fmt.Errorf("%w: document is already in trash", ErrValidation)
	}
	if changeType == "RESTORE_DOCUMENT" && deletedAt == nil {
		return fmt.Errorf("%w: document is not in trash", ErrValidation)
	}
	if changeType == "UPDATE_DOCUMENT" && deletedAt != nil {
		return fmt.Errorf("%w: restore the document before editing it", ErrValidation)
	}
	payload, err := json.Marshal(payloadValue)
	if err != nil {
		return err
	}
	traceID, spanID := traceIDs(ctx)
	var commandID string
	if err := tx.QueryRow(ctx, `
		INSERT INTO occccad.commands(request_id,command_type,document_id,payload,status,completed_at,trace_id,span_id)
		VALUES($1,$2,$3,$4,'SUCCEEDED',now(),$5,$6) RETURNING id::text`,
		requestID(requestIDValue), changeType, documentID, payload, traceID, spanID).Scan(&commandID); err != nil {
		return err
	}
	var updateResult database.Result
	switch changeType {
	case "DELETE_DOCUMENT":
		updateResult, err = tx.Exec(ctx, `
			UPDATE occccad.documents SET deleted_at=now(),updated_at=now() WHERE id=$1`, documentID)
	case "RESTORE_DOCUMENT":
		updateResult, err = tx.Exec(ctx, `
			UPDATE occccad.documents SET deleted_at=NULL,updated_at=now() WHERE id=$1`, documentID)
	default:
		return fmt.Errorf("%w: unsupported document metadata change", ErrValidation)
	}
	if err != nil {
		return err
	}
	if updateResult.RowsAffected() != 1 {
		return ErrNotFound
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO occccad.document_changes(document_id,version_id,command_id,change_type)
		VALUES($1,$2,$3,$4)`, documentID, headVersion, commandID, changeType); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (service *Service) ListHistory(ctx context.Context, documentID string) ([]HistoryEntry, error) {
	if err := service.requireActiveDocument(ctx, documentID); err != nil {
		return nil, err
	}
	rows, err := service.database.Query(ctx, `
		WITH line AS (
			SELECT dc.*,(row_number() OVER (ORDER BY dc.id)-1)::integer AS position
			FROM occccad.document_changes dc WHERE dc.document_id=$1
		)
		SELECT line.position,line.version_id::text,v.sequence,line.change_type,line.created_at::text,
		       line.id=(SELECT max(dc.id) FROM occccad.document_changes dc WHERE dc.document_id=line.document_id),
		       CASE WHEN line.change_type='CREATE_VERSION' THEN coalesce(v.version_name,'') ELSE '' END
		FROM line
		JOIN occccad.documents d ON d.id=line.document_id
		JOIN occccad.document_versions v ON v.id=line.version_id
		ORDER BY line.id DESC`, documentID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []HistoryEntry{}
	for rows.Next() {
		var item HistoryEntry
		if err := rows.Scan(&item.Position, &item.VersionID, &item.Sequence,
			&item.CommandType, &item.CreatedAt, &item.IsHead, &item.VersionName); err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

func (service *Service) CreateVersion(
	ctx context.Context, documentID string, request CreateVersionRequest,
) ([]HistoryEntry, error) {
	if err := service.requireActiveDocument(ctx, documentID); err != nil {
		return nil, err
	}
	name := strings.TrimSpace(request.Name)
	if name == "" || utf8.RuneCountInString(name) > 120 {
		return nil, fmt.Errorf("%w: version name is required and must not exceed 120 characters", ErrValidation)
	}
	tx, err := service.database.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var headVersion string
	if err := tx.QueryRow(ctx,
		`SELECT head_version_id::text FROM occccad.documents WHERE id=$1 FOR UPDATE`, documentID).
		Scan(&headVersion); errors.Is(err, database.ErrNoRows) {
		return nil, ErrNotFound
	} else if err != nil {
		return nil, err
	}
	result, err := tx.Exec(ctx, `
		UPDATE occccad.document_versions SET version_name=$1,version_description=$2
		WHERE id=$3 AND version_name IS NULL`, name, strings.TrimSpace(request.Description), headVersion)
	if err != nil {
		return nil, fmt.Errorf("create named version: %w", err)
	}
	if result.RowsAffected() == 0 {
		return nil, fmt.Errorf("%w: current history point already has a named version", ErrValidation)
	}
	payload, _ := json.Marshal(request)
	traceID, spanID := traceIDs(ctx)
	var commandID string
	if err := tx.QueryRow(ctx, `
		INSERT INTO occccad.commands(request_id,command_type,document_id,payload,status,completed_at,trace_id,span_id)
		VALUES($1,'CREATE_VERSION',$2,$3,'SUCCEEDED',now(),$4,$5) RETURNING id::text`,
		requestID(request.RequestID), documentID, payload, traceID, spanID).Scan(&commandID); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO occccad.document_changes(document_id,version_id,command_id,change_type)
		VALUES($1,$2,$3,'CREATE_VERSION')`, documentID, headVersion, commandID); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return service.ListHistory(ctx, documentID)
}

// Empty imports still use the ordinary idempotent document transaction. They
// have no fake Feature, geometry key or persistent topology allocation.
func (service *Service) CommitImportedEmptyPart(ctx context.Context, actor, folderID, reqID, name, fileName string) (DocumentView, error) {
	var folder *string
	if folderID != "" {
		folder = &folderID
	}
	return service.CreateDocument(ctx, CreateDocumentRequest{hideDefaultReferences: true, RequestID: reqID + "/document", Name: name,
		Type: "PART", FolderID: folder, ActorID: actor, Description: "导入文件：" + fileName})
}

// Imported geometry is immutable. Retries reuse published source evaluations;
// document creation still allocates independent persistent topology identities.
func (service *Service) ReusableImportGeometry(ctx context.Context, key, brepSHA string) (bool, error) {
	var available bool
	err := service.database.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM occccad.geometry_artifacts a JOIN occccad.geometry_representations r ON r.geometry_key=a.geometry_key AND r.role='BREP' JOIN occccad.artifact_objects o ON o.id=r.object_id WHERE a.geometry_key=$1 AND o.sha256=$2)`, key, brepSHA).Scan(&available)
	return available, err
}

func (service *Service) CommitImportedPart(ctx context.Context, actor, folderID, reqID, name,
	fileName, format, geometryKey string, evaluation *workerv1.EvaluatePartResponse, sources ...*ImportSource) (DocumentView, error) {
	var source *ImportSource
	if len(sources) > 0 {
		source = sources[0]
	}
	digest, err := service.storeImportElements(ctx, geometryKey, evaluation, source)
	if err != nil {
		return DocumentView{}, err
	}
	var folder *string
	if strings.TrimSpace(folderID) != "" {
		folder = &folderID
	}
	view, err := service.CreateDocument(ctx, CreateDocumentRequest{hideDefaultReferences: true, RequestID: reqID + "/document",
		Name: name, Type: "PART", FolderID: folder, ActorID: actor})
	if err != nil {
		return DocumentView{}, err
	}
	return service.ApplyCommand(ctx, view.Document.ID, CommandRequest{RequestID: reqID + "/import",
		Type: "IMPORT_EXCHANGE", GeometryKey: geometryKey, ImportGraphDigest: digest, FileName: strings.TrimSpace(fileName),
		SourceFormat: strings.ToUpper(format), ActorID: actor, ImportSource: source})
}

func (service *Service) storeImportElements(ctx context.Context, key string, evaluation *workerv1.EvaluatePartResponse, source *ImportSource) (string, error) {
	if source == nil || len(source.Elements) == 0 {
		return "", service.storeImportEvaluation(ctx, key, evaluation)
	}
	type member struct {
		Name, Key  string
		Visible    *bool
		Appearance *workerv1.ExchangeAppearance
	}
	members := make([]member, 0, len(source.Elements))
	for _, item := range source.Elements {
		if err := service.storeImportEvaluation(ctx, item.GeometryKey, item.Evaluation); err != nil {
			return "", err
		}
		members = append(members, member{item.Name, item.GeometryKey, item.Source.Visible, item.Source.Appearance})
	}
	raw, err := json.Marshal(members)
	return modelcore.ValueDigest(raw), err
}

func (service *Service) storeImportEvaluation(ctx context.Context, geometryKey string, evaluation *workerv1.EvaluatePartResponse) error {
	// Adopt consumes staging objects. A retry must reuse the adopted snapshot.
	var exists bool
	if err := service.database.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM occccad.geometry_artifacts WHERE geometry_key=$1)`, geometryKey).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		if err := service.storeEvaluationDomain(ctx, geometryKey, evaluation, visualizationManifest(newPartModel()), false, true); err != nil {
			return err
		}
	}
	return nil
}

func (service *Service) RecoverImportedPart(ctx context.Context, actor, documentID, requestID, fileName, format, key string, evaluation *workerv1.EvaluatePartResponse, source *ImportSource, baseline *CommandBaseline) (DocumentView, error) {
	if baseline == nil {
		return DocumentView{}, ErrValidation
	}
	digest, err := service.storeImportElements(ctx, key, evaluation, source)
	if err != nil {
		return DocumentView{}, err
	}
	return service.ApplyCommand(ctx, documentID, CommandRequest{ActorID: actor, RequestID: requestID + "/import", Type: "IMPORT_EXCHANGE", ImportGraphDigest: digest, GeometryKey: key, FileName: fileName, SourceFormat: format, ImportSource: source, ExpectedHead: baseline})
}

// CommitImportedProduct uses the same typed instance command, CAS and history
// path as interactive insertion. Only the trusted import coordinator can supply
// explicit reference versions and occurrence identities.
func (service *Service) CommitImportedProduct(ctx context.Context, actor, folderID, reqID, name string,
	instances []ProductInstance) (DocumentView, error) {
	var folder *string
	if folderID != "" {
		folder = &folderID
	}
	view, err := service.CreateDocument(ctx, CreateDocumentRequest{RequestID: reqID + "/document", Name: name, Type: "PRODUCT", FolderID: folder, ActorID: actor})
	if err != nil {
		return DocumentView{}, err
	}
	for offset := 0; offset < len(instances); offset += 128 {
		batch := instances[offset:min(offset+128, len(instances))]
		encoded, _ := json.Marshal(batch)
		view, err = service.ApplyCommand(ctx, view.Document.ID, CommandRequest{RequestID: fmt.Sprintf("%s/instances/%d", reqID, offset), Type: "IMPORT_PRODUCT_INSTANCES", ActorID: actor, importInstances: batch, ImportGraphDigest: modelcore.ValueDigest(encoded)})
		if err != nil {
			return DocumentView{}, err
		}
	}
	return view, nil
}

func (service *Service) brepArtifactReference(ctx context.Context, geometryKey string) (geometry.ArtifactReference, error) {
	return assemblyRead(ctx, assemblyReadKey{"brep-reference", geometryKey, ""}, func() (geometry.ArtifactReference, error) {
		return service.loadBrepArtifactReference(ctx, geometryKey)
	})
}

func (service *Service) loadBrepArtifactReference(ctx context.Context, key string) (geometry.ArtifactReference, error) {
	object, err := service.representationObject(ctx, key, "BREP")
	if err != nil {
		return geometry.ArtifactReference{}, err
	}
	return geometry.ArtifactReference{Backend: object.Backend, ObjectKey: object.Key, SHA256: object.SHA256, Size: object.Size, ContentType: object.ContentType}, nil
}

func (service *Service) CreateDocument(
	ctx context.Context, request CreateDocumentRequest,
) (DocumentView, error) {
	if request.MountPartID != "" && strings.TrimSpace(request.RequestID) == "" {
		return DocumentView{}, fmt.Errorf("%w: mounting a drawing requires a request ID", ErrValidation)
	}
	if stableRequestID := strings.TrimSpace(request.RequestID); stableRequestID != "" {
		var existingDocumentID string
		err := service.database.QueryRow(ctx, `SELECT document_id::text FROM occccad.commands
			WHERE request_id=$1 AND command_type='CREATE_DOCUMENT' AND status='SUCCEEDED'`, stableRequestID).
			Scan(&existingDocumentID)
		if err == nil {
			return service.GetDocument(ctx, existingDocumentID, request.ActorID)
		}
		if !errors.Is(err, database.ErrNoRows) {
			return DocumentView{}, err
		}
	}
	documentType := strings.ToUpper(strings.TrimSpace(request.Type))
	if request.MountPartID != "" {
		if documentType != "DRAWING" {
			return DocumentView{}, ErrValidation
		}
		if err := service.checkMountHost(ctx, request.MountPartID, request.ActorID); err != nil {
			return DocumentView{}, err
		}
	}
	adapter, err := documentAdapters.Lookup(documentType)
	if err != nil {
		return DocumentView{}, err
	}
	name, description, err := validateNameAndDescription(request.Name, request.Description, "document")
	if err != nil {
		return DocumentView{}, err
	}
	folderID, err := normalizeOptionalUUID(request.FolderID, "folder id")
	if err != nil {
		return DocumentView{}, err
	}
	if folderID != nil {
		var exists bool
		if err := service.database.QueryRow(ctx,
			`SELECT EXISTS(SELECT 1 FROM occccad.folders WHERE id=$1)`, *folderID).Scan(&exists); err != nil {
			return DocumentView{}, err
		}
		if !exists {
			return DocumentView{}, ErrNotFound
		}
	}
	request.RequestID = requestID(request.RequestID)
	model, err := adapter.Initialize(ctx, service, request)
	if err != nil {
		return DocumentView{}, err
	}
	modelJSON, err := json.Marshal(model)
	if err != nil {
		return DocumentView{}, err
	}
	versionUUID, err := uuid.NewV7()
	if err != nil {
		return DocumentView{}, err
	}
	versionID := versionUUID.String()
	modelJSON, err = seedCreationAppearance(modelJSON, documentType, request.DefaultAppearance)
	if err != nil {
		return DocumentView{}, err
	}
	modelJSON, err = seedDocumentMetadata(modelJSON, name, description)
	if err != nil {
		return DocumentView{}, err
	}
	modelJSON, modelHash, initialGraph, initialManifest, dependencyDigest, err := prepareInitialEvaluation(documentType, versionID, modelJSON)
	if err != nil {
		return DocumentView{}, err
	}
	tx, err := service.database.Begin(ctx)
	if err != nil {
		return DocumentView{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var documentID, commandID string
	if err := tx.QueryRow(ctx, `
		INSERT INTO occccad.documents(document_type,name,description,folder_id,owner_user_id) VALUES($1,$2,$3,$4,$5)
		RETURNING id::text`, documentType, name, description, folderID,
		actorID(request.ActorID)).Scan(&documentID); err != nil {
		return DocumentView{}, fmt.Errorf("create document: %w", err)
	}
	traceID, spanID := traceIDs(ctx)
	if err := tx.QueryRow(ctx, `
		INSERT INTO occccad.commands(request_id,command_type,document_id,payload,status,completed_at,trace_id,span_id)
		VALUES($1,'CREATE_DOCUMENT',$2,$3,'SUCCEEDED',now(),$4,$5) RETURNING id::text`,
		requestID(request.RequestID), documentID, modelJSON, traceID, spanID).Scan(&commandID); err != nil {
		return DocumentView{}, err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO occccad.document_versions(id,document_id,sequence,model_json,state,created_by_command_id,model_hash)
		VALUES($1,$2,1,$3,'READY',$4,$5)`,
		versionID, documentID, modelJSON, commandID, modelHash); err != nil {
		return DocumentView{}, err
	}
	if _, err := tx.Exec(ctx,
		`UPDATE occccad.documents SET head_version_id=$1,updated_at=now() WHERE id=$2`,
		versionID, documentID); err != nil {
		return DocumentView{}, err
	}
	var workspaceID string
	if err := tx.QueryRow(ctx, `
		INSERT INTO occccad.workspaces(document_id,name,head_revision_id,head_sequence,base_revision_id)
		VALUES($1,'main',$2,1,$2) RETURNING id::text`, documentID, versionID).Scan(&workspaceID); err != nil {
		return DocumentView{}, err
	}
	if err := persistEvaluationProjection(ctx, tx, versionID, documentType, modelHash, dependencyDigest, initialGraph, initialManifest); err != nil {
		return DocumentView{}, err
	}
	if err := persistInitialTransaction(ctx, tx, workspaceID, documentID, versionID, actorID(request.ActorID), modelHash, "occccad://document/create", modelJSON); err != nil {
		return DocumentView{}, err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO occccad.document_history(document_id,position,version_id,command_id)
		VALUES($1,0,$2,$3)`, documentID, versionID, commandID); err != nil {
		return DocumentView{}, err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO occccad.document_changes(document_id,version_id,command_id,change_type)
		VALUES($1,$2,$3,'CREATE_DOCUMENT')`, documentID, versionID, commandID); err != nil {
		return DocumentView{}, err
	}
	if request.MountPartID != "" {
		if err := recordMount(ctx, tx, request.MountPartID, documentID, request.ActorID, "create/"+request.RequestID, true); err != nil {
			return DocumentView{}, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return DocumentView{}, err
	}
	return service.GetDocument(ctx, documentID)
}

func (service *Service) GetDocument(ctx context.Context, documentID string, actors ...string) (DocumentView, error) {
	finishModel := perf.Start(ctx, "document-model")
	var summary DocumentSummary
	var modelJSON []byte
	err := service.database.QueryRow(ctx, `
		SELECT d.id::text,d.name,d.description,d.document_type,d.head_version_id::text,
		       d.created_at::text,
		       d.updated_at::text,d.deleted_at::text,d.folder_id::text,d.last_opened_at::text,
		       d.copied_from_document_id::text,d.workspace_name,
		       v.model_json
		FROM occccad.documents d
		JOIN occccad.document_versions v ON v.id=d.head_version_id
		WHERE d.id=$1 AND d.deleted_at IS NULL`, documentID).Scan(
		&summary.ID, &summary.Name, &summary.Description, &summary.Type, &summary.VersionID,
		&summary.CreatedAt, &summary.LastUpdated,
		&summary.DeletedAt, &summary.FolderID, &summary.LastOpenedAt, &summary.CopiedFromID,
		&summary.WorkspaceName,
		&modelJSON)
	if errors.Is(err, database.ErrNoRows) {
		return DocumentView{}, ErrNotFound
	}
	if err != nil {
		finishModel()
		return DocumentView{}, err
	}
	finishModel()
	if len(actors) > 0 {
		summary.CanUndo, summary.CanRedo, err = service.historyCapabilities(ctx, documentID, actors[0])
		if err != nil {
			return DocumentView{}, err
		}
	}
	adapter, err := documentAdapters.Lookup(summary.Type)
	if err != nil {
		return DocumentView{}, err
	}
	view, err := adapter.Project(ctx, service, summary, modelJSON)
	if err != nil {
		return view, err
	}
	if view.Drawing != nil && view.Drawing.source() != nil {
		actor := ""
		if len(actors) > 0 {
			actor = actors[0]
		}
		if err = service.requireDrawingSource(ctx, actor, *view.Drawing); err != nil {
			return DocumentView{}, err
		}
	}
	health, err := service.revisionHealth(ctx, []string{summary.VersionID})
	if err == nil {
		applyDocumentHealth(&view, health)
	}
	return view, err
}

// MarkDocumentOpened belongs to the explicit navigation lifecycle. Resource
// reads and dependency resolution must not change recent-document state.
func (service *Service) MarkDocumentOpened(ctx context.Context, documentID string) error {
	_, err := service.database.Exec(ctx, `UPDATE occccad.documents SET last_opened_at=now()
		WHERE id=$1 AND deleted_at IS NULL AND (last_opened_at IS NULL OR last_opened_at < now()-interval '5 minutes')`, documentID)
	return err
}

func datumPlanes() []DatumPlane {
	return []DatumPlane{
		{ID: "datum-xy", Name: "XY Plane", Plane: "XY", Normal: [3]float64{0, 0, 1}, UDirection: [3]float64{1, 0, 0}, Size: 180},
		{ID: "datum-xz", Name: "XZ Plane", Plane: "XZ", Normal: [3]float64{0, -1, 0}, UDirection: [3]float64{1, 0, 0}, Size: 180},
		{ID: "datum-yz", Name: "YZ Plane", Plane: "YZ", Normal: [3]float64{1, 0, 0}, UDirection: [3]float64{0, 1, 0}, Size: 180},
	}
}

func defaultAxisSystems() []AxisSystem {
	return []AxisSystem{{ID: "axis-system-default", Name: "Absolute Axis System",
		XDirection: [3]float64{1, 0, 0}, YDirection: [3]float64{0, 1, 0}, ZDirection: [3]float64{0, 0, 1}}}
}

func resolveRevolveAxis(model PartModel, sketch Feature, reference string) ([2]float64, [2]float64, error) {
	var zero [2]float64
	if sketch.Sketch == nil {
		return zero, zero, fmt.Errorf("%w: revolve profile is not a sketch", ErrValidation)
	}
	for _, entity := range sketch.Sketch.Entities {
		if (reference == entity.ID || reference == "SKETCH:"+entity.ID) && entity.Kind == "LINE" && entity.Start != nil && entity.End != nil {
			return [2]float64{entity.Start.X, entity.Start.Y}, [2]float64{entity.End.X, entity.End.Y}, nil
		}
	}
	var origin, direction [3]float64
	found := false
	parts := strings.Split(reference, ":")
	if len(parts) == 3 && parts[0] == "SKETCH_LINE" {
		for _, source := range model.Features {
			if source.ID != parts[1] || source.Sketch == nil {
				continue
			}
			sourceOrigin, sourceU, sourceNormal, hasFrame := supportFrame(model, source.Sketch.Support)
			if !hasFrame {
				break
			}
			cross := func(a, b [3]float64) [3]float64 {
				return [3]float64{a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]}
			}
			v := cross(sourceNormal, sourceU)
			toWorld := func(point SketchPoint2) [3]float64 {
				return [3]float64{
					sourceOrigin[0] + sourceU[0]*point.X + v[0]*point.Y,
					sourceOrigin[1] + sourceU[1]*point.X + v[1]*point.Y,
					sourceOrigin[2] + sourceU[2]*point.X + v[2]*point.Y}
			}
			for _, entity := range source.Sketch.Entities {
				if entity.ID == parts[2] && entity.Kind == "LINE" && entity.Start != nil && entity.End != nil {
					origin = toWorld(*entity.Start)
					end := toWorld(*entity.End)
					direction = [3]float64{end[0] - origin[0], end[1] - origin[1], end[2] - origin[2]}
					found = true
					break
				}
			}
			break
		}
	} else if len(parts) == 3 && parts[0] == "AXIS_SYSTEM" {
		for _, system := range model.AxisSystems {
			if system.ID != parts[1] {
				continue
			}
			origin = system.Origin
			switch parts[2] {
			case "X":
				direction = system.XDirection
			case "Y":
				direction = system.YDirection
			case "Z":
				direction = system.ZDirection
			default:
				continue
			}
			found = true
			break
		}
	} else if len(parts) == 2 && parts[0] == "DATUM_AXIS" {
		for _, axis := range model.DatumAxes {
			if axis.ID == parts[1] {
				origin, direction, found = axis.Origin, axis.Direction, true
				break
			}
		}
	}
	if !found {
		return zero, zero, fmt.Errorf("%w: revolve axis %s is missing", ErrValidation, reference)
	}
	return projectRevolveAxis(model, sketch, origin, direction)
}
func projectRevolveAxis(model PartModel, sketch Feature, origin, direction [3]float64) ([2]float64, [2]float64, error) {
	var zero [2]float64
	frameOrigin, frameU, frameNormal, hasFrame := supportFrame(model, sketch.Sketch.Support)
	if !hasFrame {
		return zero, zero, fmt.Errorf("%w: sketch support plane is missing", ErrValidation)
	}
	dot := func(a, b [3]float64) float64 { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2] }
	cross := func(a, b [3]float64) [3]float64 {
		return [3]float64{a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]}
	}
	n, u := frameNormal, frameU
	v := cross(n, u)
	rel := [3]float64{origin[0] - frameOrigin[0], origin[1] - frameOrigin[1], origin[2] - frameOrigin[2]}
	if math.Abs(dot(direction, n)) > 1e-8 || math.Abs(dot(rel, n)) > 1e-6 {
		return zero, zero, fmt.Errorf("%w: revolve axis must lie in the sketch support plane", ErrValidation)
	}
	start := [2]float64{dot(rel, u), dot(rel, v)}
	endRel := [3]float64{rel[0] + direction[0], rel[1] + direction[1], rel[2] + direction[2]}
	end := [2]float64{dot(endRel, u), dot(endRel, v)}
	return start, end, nil
}

func newPartModelFor(identity string) PartModel {
	model := newPartModel()
	model.Bodies[0].ID = commandEntityID("body", identity)
	model.ActiveBodyID = model.Bodies[0].ID
	return model
}

func newPartModel() PartModel {
	return PartModel{Bodies: []PartBody{{Order: 1, ID: "body-main", Name: "Body.1", Visible: true}}, ActiveBodyID: "body-main", Units: "mm", DatumPlanes: datumPlanes(), AxisSystems: defaultAxisSystems(), DatumAxes: []DatumAxis{}, Features: []Feature{}, Parameters: []modelcore.ParameterDefinition{}, Publications: []Publication{}}
}

func normalizePartModel(model *PartModel) {
	normalizeBodies(model)
	if model.Units == "" {
		model.Units = "mm"
	}
	if len(model.DatumPlanes) == 0 {
		model.DatumPlanes = datumPlanes()
	}
	for index := range model.DatumPlanes {
		plane := &model.DatumPlanes[index]
		if plane.UDirection != [3]float64{} {
			continue
		}
		switch strings.ToUpper(plane.Plane) {
		case "YZ":
			plane.UDirection = [3]float64{0, 1, 0}
		default:
			plane.UDirection = [3]float64{1, 0, 0}
		}
	}
	if len(model.AxisSystems) == 0 {
		model.AxisSystems = defaultAxisSystems()
	}
	if model.DatumAxes == nil {
		model.DatumAxes = []DatumAxis{}
	}
	if model.Features == nil {
		model.Features = []Feature{}
	}
	if model.Parameters == nil {
		model.Parameters = []modelcore.ParameterDefinition{}
	}
	if model.Publications == nil {
		model.Publications = []Publication{}
	}
	for featureIndex := range model.Features {
		feature := &model.Features[featureIndex]
		if feature.Sketch != nil && feature.Sketch.Support.Plane != "" {
			feature.Plane = feature.Sketch.Support.Plane
		}
		if feature.ProfileSelection != nil {
			selection := *feature.ProfileSelection
			selection.RegionIDs = append([]string(nil), selection.RegionIDs...)
			slices.Sort(selection.RegionIDs)
			feature.ProfileSelection = &selection
		}
		if feature.Sketch == nil || feature.Sketch.Support.Type != "DATUM_PLANE" {
			continue
		}
		if origin, xDirection, normal, ok := datumSupportFrame(*model, feature.Sketch.Support); ok {
			feature.Sketch.Support.Origin = origin
			feature.Sketch.Support.XDirection = xDirection
			feature.Sketch.Support.Normal = normal
			feature.Sketch.Support.OrientationRule = sketchSupportOrientationRule
			feature.Sketch.Support.Status = "CONNECTED"
		}
	}
	normalizeReferenceConstructions(model)
	ensureFeatureParameters(model)
}

func referenceGeometry(model PartModel) ReferenceGeometry {
	normalizePartModel(&model)
	return ReferenceGeometry{DatumPlanes: model.DatumPlanes, AxisSystems: model.AxisSystems, DatumAxes: model.DatumAxes, DatumPoints: model.DatumPoints, Appearances: partObjectAppearances(model)}
}

func visualizationManifest(model PartModel) VisualizationManifest {
	normalizePartModel(&model)
	manifest := VisualizationManifest{
		SchemaVersion:     1,
		ReferenceGeometry: referenceGeometry(model),
		Primitives:        []VisualPrimitive{},
	}
	for _, feature := range visualizationSketchFeatures(model) {
		if feature.Sketch == nil || feature.EvaluationStatus == "BLOCKED" || feature.Sketch.Support.Status == "FAILED_SUPPORT" || feature.Sketch.Support.Status == "BLOCKED" {
			continue
		}
		plane := strings.ToUpper(feature.Sketch.Support.Plane)
		if plane == "" {
			plane = strings.ToUpper(feature.Plane)
		}
		if plane == "" {
			plane = "XY"
		}
		frameOrigin, frameU, frameNormal, hasFrame := supportFrame(model, feature.Sketch.Support)
		toWorld := func(point SketchPoint2) [3]float64 {
			if hasFrame {
				u, n := frameU, frameNormal
				v := [3]float64{n[1]*u[2] - n[2]*u[1], n[2]*u[0] - n[0]*u[2], n[0]*u[1] - n[1]*u[0]}
				return [3]float64{frameOrigin[0] + u[0]*point.X + v[0]*point.Y,
					frameOrigin[1] + u[1]*point.X + v[1]*point.Y,
					frameOrigin[2] + u[2]*point.X + v[2]*point.Y}
			}
			switch plane {
			case "XZ":
				return [3]float64{point.X, 0, point.Y}
			case "YZ":
				return [3]float64{0, point.X, point.Y}
			default:
				return [3]float64{point.X, point.Y, 0}
			}
		}
		patternEntities, patternErr := evaluatedSketchEntities(*feature.Sketch)
		if patternErr != nil {
			continue
		} // Failed candidates never reach an accepted artifact.
		for _, entity := range patternEntities {
			if entity.Suppressed {
				continue
			}
			primitive := VisualPrimitive{ID: entity.ID, DisplayEntityID: entity.ID, FeatureID: feature.ID,
				EntityType: entity.Kind, Role: entity.Role, Status: sketchEntityDefinitionStatus(*feature.Sketch, entity), Selectable: true}
			switch entity.Kind {
			case "POINT":
				if entity.Point == nil {
					continue
				}
				primitive.Kind = "POINTS"
				primitive.PointReference = &SketchGeometryRef{Target: "ENTITY", EntityID: entity.ID, SubElement: "POINT"}
				primitive.Semantic = "SKETCH_POINT"
				primitive.Positions = [][3]float64{toWorld(*entity.Point)}
			case "LINE":
				if entity.Start == nil || entity.End == nil {
					continue
				}
				primitive.Kind = "POLYLINE"
				primitive.Semantic = "SKETCH_CURVE"
				primitive.Positions = [][3]float64{toWorld(*entity.Start), toWorld(*entity.End)}
			case "CIRCLE", "ARC", "SPLINE", "ELLIPSE", "ELLIPTICAL_ARC":
				points := sampleProfileCurve(profileCurve(entity, false))
				if len(points) < 2 {
					continue
				}
				primitive.Kind, primitive.Semantic = "POLYLINE", "SKETCH_CURVE"
				for _, point := range points {
					primitive.Positions = append(primitive.Positions, toWorld(point))
				}
			default:
				continue
			}
			manifest.Primitives = append(manifest.Primitives, primitive)
			auxiliaryPoints := []struct {
				suffix string
				point  SketchPoint2
			}{}
			if (entity.Kind == "CIRCLE" || entity.Kind == "ARC" || entity.Kind == "ELLIPSE" || entity.Kind == "ELLIPTICAL_ARC") && entity.Center != nil {
				auxiliaryPoints = append(auxiliaryPoints, struct {
					suffix string
					point  SketchPoint2
				}{"center", *entity.Center})
			}
			if entity.Kind == "LINE" || entity.Kind == "ARC" || entity.Kind == "ELLIPTICAL_ARC" {
				if first, last, ok := entityProfileEndpoints(entity); ok {
					auxiliaryPoints = append(auxiliaryPoints, struct {
						suffix string
						point  SketchPoint2
					}{"start", first}, struct {
						suffix string
						point  SketchPoint2
					}{"end", last})
				}
			}
			if entity.Kind == "SPLINE" {
				for index, point := range entity.ControlPoints {
					auxiliaryPoints = append(auxiliaryPoints, struct {
						suffix string
						point  SketchPoint2
					}{fmt.Sprintf("fit-%d", index), point})
				}
			}
			for _, auxiliary := range auxiliaryPoints {
				reference := SketchGeometryRef{Target: "ENTITY", EntityID: entity.ID, SubElement: strings.ToUpper(auxiliary.suffix)}
				switch auxiliary.suffix {
				case "start":
					reference.PointID = entity.StartPointID
				case "end":
					reference.PointID = entity.EndPointID
				}
				manifest.Primitives = append(manifest.Primitives, VisualPrimitive{ID: entity.ID + ":" + auxiliary.suffix, DisplayEntityID: entity.ID, FeatureID: feature.ID,
					Kind: "POINTS", Semantic: "SKETCH_POINT", EntityType: "REFERENCE_POINT", Role: entity.Role,
					PointReference: &reference, Status: primitive.Status, Positions: [][3]float64{toWorld(auxiliary.point)}, Selectable: auxiliary.suffix == "center" || auxiliary.suffix == "start" || auxiliary.suffix == "end"})
			}
		}
		for _, external := range feature.Sketch.ExternalGeometry {
			if external.Snapshot == nil {
				continue
			}
			snapshot := external.Snapshot
			primitive := VisualPrimitive{ID: external.ID, FeatureID: feature.ID, EntityType: snapshot.Kind,
				Role: "CONSTRUCTION", Status: external.Status, Selectable: true, Semantic: "SKETCH_EXTERNAL"}
			switch snapshot.Kind {
			case "POINT":
				if snapshot.Point == nil {
					continue
				}
				primitive.Kind, primitive.Positions = "POINTS", [][3]float64{toWorld(*snapshot.Point)}
			case "LINE":
				if snapshot.Start == nil || snapshot.End == nil {
					continue
				}
				primitive.Kind, primitive.Positions = "POLYLINE", [][3]float64{toWorld(*snapshot.Start), toWorld(*snapshot.End)}
			case "CIRCLE", "ARC", "ELLIPSE", "ELLIPTICAL_ARC":
				if snapshot.Center == nil {
					continue
				}
				entity := snapshot.entity(external.ID)
				primitive.Kind = "POLYLINE"
				for _, point := range sampleProfileCurve(profileCurve(entity, false)) {
					primitive.Positions = append(primitive.Positions, toWorld(point))
				}
			default:
				continue
			}
			manifest.Primitives = append(manifest.Primitives, primitive)
			if snapshot.Center != nil {
				manifest.Primitives = append(manifest.Primitives, VisualPrimitive{ID: external.ID + ":center", DisplayEntityID: external.ID, FeatureID: feature.ID, EntityType: "REFERENCE_POINT", Kind: "POINTS", Role: "CONSTRUCTION", Status: external.Status, Semantic: "SKETCH_POINT", Selectable: true, PointReference: &SketchGeometryRef{Target: "EXTERNAL", EntityID: external.ID, SubElement: "CENTER"}, Positions: [][3]float64{toWorld(*snapshot.Center)}})
			}
		}
		entities := make(map[string]SketchEntity, len(feature.Sketch.Entities)+len(feature.Sketch.ExternalGeometry))
		for _, entity := range feature.Sketch.Entities {
			entities[entity.ID] = entity
		}
		for _, external := range feature.Sketch.ExternalGeometry {
			if external.Snapshot != nil {
				entities[external.ID] = external.Snapshot.entity(external.ID)
			}
		}
		for _, constraint := range feature.Sketch.Constraints {
			visual, ok := constraintVisual(constraint, entities)
			if !ok {
				continue
			}
			primitive := VisualPrimitive{
				ID: constraint.ID, FeatureID: feature.ID, Kind: visual.Kind,
				EntityType: constraint.Kind, Semantic: "SKETCH_CONSTRAINT",
				Status: feature.Sketch.Solve.Status, Label: visual.Label, Selectable: true,
			}
			seenRelated := map[string]bool{}
			for _, reference := range constraint.References {
				if reference.EntityID != "" && !seenRelated[reference.EntityID] {
					primitive.RelatedEntityIDs = append(primitive.RelatedEntityIDs, reference.EntityID)
					seenRelated[reference.EntityID] = true
				}
			}
			for _, point := range visual.Positions {
				primitive.Positions = append(primitive.Positions, toWorld(point))
			}
			if visual.LabelPosition != nil {
				worldPosition := toWorld(*visual.LabelPosition)
				primitive.LabelPosition = &worldPosition
			}
			manifest.Primitives = append(manifest.Primitives, primitive)
		}
	}
	// Separate member IDs enter the same GLB snapshot as their exact geometry.
	members := map[string]sketchPatternMember{}
	for _, f := range model.Features {
		for _, m := range spatialSketchMembers(f) {
			members[m.ID] = m
		}
	}
	for i := range manifest.Primitives {
		p := &manifest.Primitives[i]
		if m, ok := members[p.FeatureID]; ok {
			p.PatternID = m.PatternID
			p.SketchMemberID = m.ID
			slot := m.Slot
			p.PatternMemberSlot = &slot
		}
	}
	return manifest
}

// Body representations carry immutable 3D display and Naming associations.
// Revision-scoped sketches are projected independently from the parametric model.
func bodyDisplayMetadata(model PartModel) VisualizationManifest {
	return VisualizationManifest{SchemaVersion: 1, ReferenceGeometry: referenceGeometry(model), Primitives: []VisualPrimitive{}}
}

// ApplyCommand is the in-process convenience boundary for callers that also
// need a full projection. Realtime returns a receipt and queries that projection
// separately, so it does not construct and discard a second DocumentView.
func (service *Service) ApplyCommand(ctx context.Context, documentID string, request CommandRequest) (DocumentView, error) {
	if err := service.ExecuteCommand(ctx, documentID, request); err != nil {
		return DocumentView{}, err
	}
	return service.GetDocument(ctx, documentID, request.ActorID)
}

func (service *Service) ExecuteCommand(ctx context.Context, documentID string, request CommandRequest) error {
	ctx = withEvaluationRuntime(ctx)
	if err := service.requireActiveDocument(ctx, documentID); err != nil {
		return err
	}
	request.Type = strings.ToUpper(strings.TrimSpace(request.Type))
	var applyErr error
	switch request.Type {
	case "UNDO", "REDO":
		applyErr = service.applyCompensatingHistory(ctx, documentID, request)
	case "RESTORE":
		applyErr = service.applyRestoreRevision(ctx, documentID, request)
	default:
		applyErr = service.applyDomainMutation(ctx, documentID, request)
	}
	if applyErr != nil {
		// A concurrent retry can observe the pre-commit Head and then fail adaptation
		// after the first attempt commits. Resolve only this exact committed intent;
		// never rebase or retry an uncommitted command automatically.
		if !service.committedRequestMatches(ctx, documentID, request) {
			return applyErr
		}
	}

	return nil
}

func (service *Service) requireActiveDocument(ctx context.Context, documentID string) error {
	var exists bool
	if err := service.database.QueryRow(ctx, `
		SELECT EXISTS(SELECT 1 FROM occccad.documents WHERE id=$1 AND deleted_at IS NULL)`,
		documentID).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return ErrNotFound
	}
	return nil
}

func mutatePart(model *PartModel, request CommandRequest) error {
	switch request.Type {
	case "CREATE_SKETCH":
		plane := strings.ToUpper(request.Plane)
		datumID := strings.TrimSpace(request.DatumPlaneID)
		if datumID == "" {
			if plane != "XY" && plane != "XZ" && plane != "YZ" {
				return fmt.Errorf("%w: select a datum plane", ErrValidation)
			}
			datumID = "datum-" + strings.ToLower(plane)
		} else {
			found := false
			for _, datum := range model.DatumPlanes {
				if datum.ID == datumID {
					plane, found = datum.Plane, true
					break
				}
			}
			if !found {
				return fmt.Errorf("%w: selected datum plane does not exist", ErrValidation)
			}
		}
		model.Features = append(model.Features, Feature{
			ID: newID("sketch"), Type: "SKETCH",
			Name:  numberedFeatureName(model.Features, "SKETCH", "Sketch"),
			Plane: plane, Sketch: &SketchFeature{SchemaVersion: SketchSchemaVersion, Support: SketchSupport{Type: "DATUM_PLANE", DatumPlaneID: datumID, Plane: plane, Status: "CONNECTED"}, Entities: []SketchEntity{}, Constraints: []SketchConstraint{}, Solve: SketchSolveState{Status: "EMPTY", DefinitionStatus: "EMPTY"}},
		})
	case "EDIT_SKETCH":
		for index := range model.Features {
			if model.Features[index].ID == request.SketchID && model.Features[index].Sketch != nil {
				return applySketchOperations(model.Features[index].Sketch, request.Operations)
			}
		}
		return fmt.Errorf("%w: selected sketch does not exist", ErrValidation)
	case "PAD_SKETCH":
		if !positiveFinite(request.Length) {
			return fmt.Errorf("%w: pad length must be a positive finite value", ErrValidation)
		}
		var sketch *Feature
		for index := range model.Features {
			if model.Features[index].ID == request.SketchID &&
				strings.Contains(strings.ToUpper(model.Features[index].Type), "SKETCH") {
				sketch = &model.Features[index]
				break
			}
		}
		if sketch == nil {
			return fmt.Errorf("%w: selected sketch does not exist", ErrValidation)
		}
		model.Features = append(model.Features, Feature{
			ID: newID("extrude"), Type: "PAD",
			Name:    numberedFeatureName(model.Features, "PAD", "Extrude"),
			Profile: sketch.ID, Length: request.Length, Operation: "ADD",
		})
	case "CREATE_SOLID_FEATURE":
		generator := strings.ToUpper(request.Generator)
		operation := strings.ToUpper(request.Operation)
		if generator != "LINEAR_EXTRUDE" && generator != "REVOLVE" {
			return fmt.Errorf("%w: unsupported solid generator", ErrValidation)
		}
		if operation != "NEW_BODY" && operation != "ADD" && operation != "REMOVE" && operation != "INTERSECT" {
			return fmt.Errorf("%w: invalid BodyOperation", ErrValidation)
		}
		var sketch *Feature
		for index := range model.Features {
			if model.Features[index].ID == request.SketchID && model.Features[index].Sketch != nil {
				sketch = &model.Features[index]
				break
			}
		}
		if sketch == nil {
			return fmt.Errorf("%w: selected sketch does not exist", ErrValidation)
		}
		if generator == "REVOLVE" && request.AxisReference == nil {
			if _, _, err := resolveRevolveAxis(*model, *sketch, request.AxisEntityID); err != nil {
				return err
			}
		}
		label := "Extrude"
		if generator == "REVOLVE" {
			label = "Revolve"
		}
		model.Features = append(model.Features, Feature{ID: newID(strings.ToLower(label)), Type: generator,
			Name: numberedFeatureName(model.Features, generator, label), Profile: sketch.ID,
			Length: request.Length, Angle: request.Angle, Operation: operation,
			AxisEntityID: request.AxisEntityID, AxisReference: request.AxisReference, Reversed: request.Reversed})
	case "IMPORT_EXCHANGE":
		if strings.TrimSpace(request.GeometryKey) == "" {
			return fmt.Errorf("%w: imported geometry key is required", ErrValidation)
		}
		if len(model.Features) != 0 {
			return fmt.Errorf("%w: STEP import requires an empty Part", ErrValidation)
		}
		name := strings.TrimSpace(request.FileName)
		if name == "" {
			name = "Imported STEP"
		}
		model.Features = append(model.Features, Feature{
			ID: newID("import"), Type: "IMPORT_BODY", Name: "Import " + name,
			GeometryKey: request.GeometryKey, FileName: name, SourceFormat: strings.ToUpper(request.SourceFormat),
		})
	default:
		return fmt.Errorf("%w: command %s is not valid for a Part", ErrValidation, request.Type)
	}
	return nil
}

func numberedFeatureName(features []Feature, featureType, label string) string {
	names := make([]string, 0, len(features))
	for _, f := range features {
		names = append(names, f.Name)
	}
	return nextAutomaticName(label, names)
}

func (service *Service) mutateProduct(
	ctx context.Context, tx database.Tx, documentID string, model *ProductModel, request CommandRequest,
) error {
	switch request.Type {
	case "INSERT_INSTANCE":
		var referenceID, versionID, name string
		if err := tx.QueryRow(ctx, `
			SELECT id::text,head_version_id::text,name FROM occccad.documents WHERE id=$1`,
			request.ReferencedDocumentID).Scan(&referenceID, &versionID, &name); errors.Is(err, database.ErrNoRows) {
			return fmt.Errorf("%w: referenced document does not exist", ErrValidation)
		} else if err != nil {
			return err
		}
		if referenceID == documentID {
			return fmt.Errorf("%w: a Product cannot contain itself", ErrValidation)
		}
		var createsCycle bool
		if err := tx.QueryRow(ctx, `
			WITH RECURSIVE graph(document_id) AS (
				SELECT $1::uuid UNION
				SELECT pi.referenced_document_id FROM graph g
				JOIN occccad.documents d ON d.id=g.document_id
				JOIN occccad.product_instances pi ON pi.product_version_id=d.head_version_id
			)
			SELECT EXISTS(SELECT 1 FROM graph WHERE document_id=$2::uuid)`,
			referenceID, documentID).Scan(&createsCycle); err != nil {
			return err
		}
		if createsCycle {
			return fmt.Errorf("%w: Product reference would create a cycle", ErrValidation)
		}
		instanceName := nextInstanceName(*model, name)
		model.Instances = append(model.Instances, ProductInstance{
			ID: newID("instance"), Name: instanceName,
			ReferencedDocumentID: referenceID, ReferencedVersionID: versionID,
			Translation:   request.Translation,
			ReferenceMode: "FOLLOW_HEAD",
		})
	case "MOVE_INSTANCE":
		if !finite(request.Translation[0]) || !finite(request.Translation[1]) || !finite(request.Translation[2]) {
			return fmt.Errorf("%w: translation must be finite", ErrValidation)
		}
		found := false
		for index := range model.Instances {
			if model.Instances[index].ID == request.InstanceID {
				model.Instances[index].Translation = request.Translation
				found = true
				break
			}
		}
		if !found {
			return fmt.Errorf("%w: selected instance does not exist", ErrValidation)
		}
	case "SET_REFERENCE_MODE":
		mode := strings.ToUpper(request.ReferenceMode)
		if mode != "FOLLOW_HEAD" && mode != "FOLLOW_WORKSPACE_WITH_ACCEPT" && mode != "PINNED" {
			return fmt.Errorf("%w: reference mode must be FOLLOW_HEAD or PINNED", ErrValidation)
		}
		found := false
		for index := range model.Instances {
			instance := &model.Instances[index]
			if instance.ID != request.InstanceID {
				continue
			}
			instance.ReferenceMode = mode
			if mode == "PINNED" {
				if err := tx.QueryRow(ctx,
					`SELECT head_version_id::text FROM occccad.documents WHERE id=$1`,
					instance.ReferencedDocumentID).Scan(&instance.ReferencedVersionID); err != nil {
					return err
				}
			}
			instance.ResolvedVersionID = ""
			instance.HeadChanged = false
			found = true
			break
		}
		if !found {
			return fmt.Errorf("%w: selected instance does not exist", ErrValidation)
		}
	default:
		return fmt.Errorf("%w: command %s is not valid for a Product", ErrValidation, request.Type)
	}
	return nil
}

func partGeometryKey(baseKey string, solidFeatures []geometry.ProfilePad, visualization VisualizationManifest) (string, error) {
	return partGeometryKeyForPolicy(modelcore.TopologyNamingPolicyDigest, baseKey, solidFeatures, visualization)
}

func partGeometryKeyForPolicy(policyDigest, baseKey string, solidFeatures []geometry.ProfilePad, visualization VisualizationManifest) (string, error) {
	displayStrategy := ""
	if visualization.SchemaVersion != 0 {
		displayStrategy = displayStrategyVersion
	}
	canonical, err := json.Marshal(struct {
		EvaluatorVersion     string                `json:"evaluatorVersion"`
		TopologyPolicyDigest string                `json:"topologyPolicyDigest"`
		NamingStorage        string                `json:"namingStorage"`
		BaseGeometryKey      string                `json:"baseGeometryKey,omitempty"`
		SolidFeatures        []geometry.ProfilePad `json:"solidFeatures"`
		Visualization        VisualizationManifest `json:"visualization"`
		DisplayStrategy      string                `json:"displayStrategy,omitempty"`
	}{evaluatorVersion, policyDigest, namingHistoryStorageVersion, baseKey, solidFeatures, visualization, displayStrategy})
	if err != nil {
		return "", fmt.Errorf("canonicalize Part evaluation: %w", err)
	}
	digest := sha256.Sum256(canonical)
	return "sha256:" + hex.EncodeToString(digest[:]), nil
}

func (service *Service) buildBody(ctx context.Context, reqID string, model PartModel, fullModels ...PartModel) (string, error) {
	compiled := perf.Start(ctx, "part-compile")
	normalizePartModel(&model)
	fullModel := model
	if len(fullModels) > 0 {
		fullModel = fullModels[0]
	}
	sketches := map[string]Feature{}
	solidFeatures := []geometry.ProfilePad{}
	baseKey := ""
	var importSeed *workerv1.ImportTopologySeed
	bodyTipFeatureID := ""
	checkpoint, err := service.partCheckpoint(ctx, model)
	if err != nil {
		return "", err
	}
	if checkpoint.continuation != nil {
		baseKey, bodyTipFeatureID = checkpoint.key, checkpoint.continuation.FeatureId
	}
	visualization := bodyDisplayMetadata(model)
	missingMember := ""
	for position, feature := range model.Features {
		if feature.Suppressed {
			if feature.Type == "PATTERN_RESULT" && feature.PatternMemberSlot > 0 {
				missingMember = feature.ID
			}
			continue
		}
		if missingMember != "" && isBodyFeature(feature.Type) {
			return "", fmt.Errorf("FEATURE_FAILED[%s]: PATTERN_RESULT_UNAVAILABLE: %s", feature.ID, missingMember)
		}
		if checkpoint.continuation != nil && position <= checkpoint.position && isBodyFeature(feature.Type) {
			continue
		}
		switch strings.ToUpper(feature.Type) {
		case "CYLINDRICAL_WRAP", "SECTION_SOLID", "THICKEN", "CLOSE_SURFACE", "MOVE_PLANAR_FACE", "RESIZE_BORE", "RESIZE_SHAFT", "TRANSLATE_FACE", "ROTATE_FACE":
			sourceModel := fullModel
			for i, f := range fullModel.Features {
				if f.ID == feature.ID {
					sourceModel.Features = append([]Feature(nil), fullModel.Features[:i]...)
					break
				}
			}
			spec, err := service.geometryFeatureSpec(ctx, reqID, sourceModel, feature)
			if err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			solidFeatures = append(solidFeatures, geometry.ProfilePad{FeatureID: feature.ID, BodyID: feature.BodyID, InputFeatureID: bodyTipFeatureID, Generator: feature.Type, BodyOperation: feature.Operation, GeometryGenerator: spec.GeometryFeatureSpec})
			bodyTipFeatureID = feature.ID
		case "HOLE":
			spec, err := service.holeInput(ctx, reqID, fullModel, feature)
			if err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			if feature.Extent == "TO_SURFACE" {
				spec.TerminationSurface, spec.Tools, err = service.resolveTerminationSurface(ctx, reqID, fullModel, feature)
				if err != nil {
					return "", fmt.Errorf("FEATURE_FAILED[%s]: TO_SURFACE_REFERENCE_UNRESOLVED: %w", feature.ID, err)
				}
			}
			if feature.Extent == "TO_PLANE" {
				spec.TerminationOrigin, spec.TerminationNormal, err = service.resolveReferencedPlane(ctx, reqID, fullModel, feature.ID, feature.TerminationPlaneID, feature.TerminationPlane)
				if err != nil {
					if !errors.Is(err, ErrValidation) {
						return "", err
					}
					return "", fmt.Errorf("FEATURE_FAILED[%s]: TO_PLANE_TARGET_UNRESOLVED: %w", feature.ID, err)
				}
			}
			spec.InputFeatureID = bodyTipFeatureID
			solidFeatures = append(solidFeatures, spec)
			bodyTipFeatureID = feature.ID
		case "LOFT":
			spec := geometry.ProfilePad{FeatureID: feature.ID, BodyID: feature.BodyID, InputFeatureID: bodyTipFeatureID, Generator: "LOFT", BodyOperation: feature.Operation, Ruled: feature.Ruled}
			sections, err := service.loftGeometrySections(ctx, reqID, fullModel, feature, sketches)
			if err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			spec.Sections = sections
			spec.LoftGuides, err = service.loftGuideInputs(ctx, reqID, fullModel, feature.LoftGuides)
			if err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			var startTools, endTools []geometry.BodyToolInput
			spec.LoftStart, startTools, err = service.loftBoundaryInput(ctx, reqID, fullModel, feature, feature.LoftStart)
			if err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			spec.LoftEnd, endTools, err = service.loftBoundaryInput(ctx, reqID, fullModel, feature, feature.LoftEnd)
			if err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			seenTools := map[string]bool{}
			for _, tool := range append(startTools, endTools...) {
				key := tool.BodyID + "/" + tool.BRep.SHA256
				if !seenTools[key] {
					spec.Tools = append(spec.Tools, tool)
					seenTools[key] = true
				}
			}
			solidFeatures = append(solidFeatures, spec)
			bodyTipFeatureID = feature.ID
		case "PATTERN_RESULT":
			spec, err := service.patternResultInput(ctx, reqID, fullModel, feature)
			if err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			spec.InputFeatureID = bodyTipFeatureID
			solidFeatures = append(solidFeatures, spec)
			bodyTipFeatureID = feature.ID
		case "SPLIT_BODY", "SPLIT_RESULT":
			spec, err := service.splitBodyInput(ctx, reqID, fullModel, feature)
			if err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			spec.InputFeatureID = bodyTipFeatureID
			solidFeatures = append(solidFeatures, spec)
			bodyTipFeatureID = feature.ID
		case "FILLET", "CHAMFER", "DRAFT", "SHELL", "DELETE_FACE", "MERGE_FACES", "REPLACE_FACE", "SPLIT_FACE":
			if bodyTipFeatureID == "" {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: MODIFIER_STOCK_MISSING: 目标 Body 在此特征前没有可用实体", feature.ID)
			}
			spec, err := service.modifierInput(ctx, reqID, fullModel, feature)
			if err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			spec.InputFeatureID = bodyTipFeatureID
			solidFeatures = append(solidFeatures, spec)
			bodyTipFeatureID = feature.ID
		case "SOLID_PATTERN":
			if feature.Pattern == nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: pattern missing", feature.ID)
			}
			layout := feature
			var omit map[int]bool
			if feature.Pattern.Kind == "FOLLOW" {
				upstream := map[string]Feature{}
				for _, up := range fullModel.Features {
					if up.ID == feature.ID {
						break
					}
					upstream[up.ID] = up
				}
				layout, omit, err = referencedLayout(feature.Pattern, upstream)
				if err != nil {
					return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
				}
			}
			placements, err := service.solidPatternPlacements(ctx, reqID, fullModel, layout)
			if len(omit) > 0 {
				placements = slices.DeleteFunc(placements, func(p PatternPlacement) bool { return omit[p.Slot] })
			}
			if err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			seeds := effectivePatternSeeds(fullModel, feature.Pattern)
			if len(seeds) == 0 {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: PATTERN_SEED_SET_INVALID", feature.ID)
			}
			primary := seeds[0]
			spec := geometry.ProfilePad{FeatureID: feature.ID, BodyID: feature.BodyID, InputFeatureID: bodyTipFeatureID, Generator: "SOLID_PATTERN", BodyOperation: feature.Operation, PatternSourceFeatureID: primary.Source.FeatureID, PatternSourceKind: primary.SourceKind, PatternStartFeatureID: primary.StartFeatureID, PatternResultMode: feature.Pattern.ResultMode}
			if path := layout.Pattern.Path; path != nil {
				input := *path
				input.Reversed = input.Reversed != layout.Pattern.Reversed
				spec.PatternPath, err = service.geometrySource(ctx, reqID, fullModel, input)
				if err != nil {
					return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
				}
				spec.PatternPathCount = uint32(layout.Pattern.Count)
			}
			for _, seed := range seeds[1:] {
				spec.AdditionalPatternSources = append(spec.AdditionalPatternSources, geometry.PatternSource{FeatureID: seed.Source.FeatureID, SourceKind: seed.SourceKind, StartFeatureID: seed.StartFeatureID})
			}
			placements, err = service.compilePatternOutput(ctx, reqID, fullModel, feature, &spec, placements)
			if err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			for _, placement := range placements {
				spec.PatternPlacements = append(spec.PatternPlacements, geometry.PatternPlacement{Slot: uint32(placement.Slot), Matrix: placement.Matrix})
			}
			solidFeatures = append(solidFeatures, spec)
			bodyTipFeatureID = feature.ID
		case "BOOLEAN":
			tools, err := service.booleanToolInputs(ctx, reqID, fullModel, feature)
			if err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			solidFeatures = append(solidFeatures, geometry.ProfilePad{FeatureID: feature.ID, BodyID: feature.BodyID, InputFeatureID: bodyTipFeatureID, Generator: "BOOLEAN", BodyOperation: feature.Operation, Tools: tools, BooleanResult: feature.BooleanResult})
			bodyTipFeatureID = feature.ID
		case "IMPORT_BODY":
			baseKey = feature.GeometryKey
			bodyTipFeatureID = feature.ID
			if feature.ImportDefinitionID != "" {
				var seedErr error
				importSeed, seedErr = service.importSeed(ctx, feature)
				if seedErr != nil {
					return "", seedErr
				}
			}
		case "SKETCH", "SKETCH_PATTERN":
			sketches[feature.ID] = feature
		case "PAD", "LINEAR_EXTRUDE", "REVOLVE", "SWEEP":
			sketch, regions, origins, err := service.generatorProfileRegions(ctx, fullModel, feature, reqID+"/profile/"+feature.ID)
			if err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			plane := sketch.Plane
			if sketch.Sketch != nil && sketch.Sketch.Support.Plane != "" {
				plane = sketch.Sketch.Support.Plane
			}
			if plane == "" {
				plane = "XY"
			}
			generator := "LINEAR_EXTRUDE"
			var sweepPath *geometry.SweepPath
			if feature.Type == "SWEEP" {
				generator = "SWEEP"
				sweepPath, err = service.sweepPath(ctx, fullModel, feature)
				if err != nil {
					return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
				}
			}
			angle := 0.0
			axisStart, axisEnd := [2]float64{}, [2]float64{}
			if strings.EqualFold(feature.Type, "REVOLVE") {
				generator = "REVOLVE"
				angle = feature.Angle * math.Pi / 180
				if feature.AxisReference != nil {
					var frame datumFrame
					frame, err = service.solidAxisFrame(ctx, reqID, fullModel, *feature.AxisReference)
					if err == nil {
						axisStart, axisEnd, err = projectRevolveAxis(model, sketch, frame.origin, frame.direction)
					}
				} else {
					axisStart, axisEnd, err = resolveRevolveAxis(model, sketch, feature.AxisEntityID)
				}
				if err != nil {
					return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
				}
			}
			operation := strings.ToUpper(feature.Operation)
			if operation == "" {
				operation = "ADD"
			}
			var planeOrigin, planeNormal, planeU [3]float64
			if sketch.Sketch != nil {
				var frameOK bool
				planeOrigin, planeU, planeNormal, frameOK = supportFrame(model, sketch.Sketch.Support)
				if !frameOK {
					return "", fmt.Errorf("%w: FAILED_SUPPORT: sketch %s support frame is unavailable", ErrValidation, sketch.ID)
				}
			}
			extent := feature.Extent
			if generator == "REVOLVE" && (extent == "SYMMETRIC" || extent == "TWO_SIDED") {
				planeOrigin, planeU, planeNormal, angle, err = revolveFrame(feature, axisStart, axisEnd, planeOrigin, planeU, planeNormal)
				if err != nil {
					return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
				}
				extent = "FINITE"
			}
			pad := geometry.ProfilePad{FeatureID: feature.ID, BodyID: feature.BodyID,
				InputFeatureID: bodyTipFeatureID, ProfileFeatureID: sketch.ID, Rib: feature.ThinWall != nil && feature.ThinWall.Rib,
				ExtrusionDraft: extrusionDraftDegrees(feature) * math.Pi / 180, OppositeExtent: feature.OppositeExtent, OppositeOffset: feature.OppositeOffset,
				StartOffset: feature.StartOffset, EndOffset: feature.EndOffset, ProfileOrigins: origins, SweepPath: sweepPath,

				Regions: regions, Length: feature.Length, Extent: extent, Length2: feature.Length2,
				Plane: plane, BodyOperation: operation, Generator: generator, RevolveAngle: angle,
				AxisStart: axisStart, AxisEnd: axisEnd, Reversed: feature.Reversed,
				PlaneOrigin: planeOrigin, PlaneNormal: planeNormal, PlaneUDirection: planeU}
			if err := service.extrusionReferences(ctx, reqID, fullModel, feature, &pad); err != nil {
				return "", fmt.Errorf("FEATURE_FAILED[%s]: %w", feature.ID, err)
			}
			solidFeatures = append(solidFeatures, pad)
			bodyTipFeatureID = feature.ID
		}
	}
	if len(solidFeatures) == 0 && importSeed == nil {
		if baseKey != "" {
			return service.ensureVisualizationVariant(ctx, baseKey, visualization)
		}
		return service.ensureVisualizationArtifact(ctx, model)
	}
	cacheBaseKey := baseKey
	if importSeed != nil {
		seedJSON, _ := json.Marshal(importSeed)
		sum := sha256.Sum256(append([]byte(baseKey+"|"+importPolicy+"|"), seedJSON...))
		cacheBaseKey = "sha256:" + hex.EncodeToString(sum[:])
	}
	if checkpoint.continuation != nil {
		cacheBaseKey += "|accepted-prefix|" + checkpoint.continuation.Naming.Sha256
	}
	keyVisualization := visualization
	if geometry.PartRuntime(ctx).ExactOnly {
		keyVisualization = VisualizationManifest{}
	}
	key, err := partGeometryKey(cacheBaseKey, solidFeatures, keyVisualization)
	if err != nil {
		return "", err
	}
	compiled()
	// The compiled key includes the Body inputs, frozen dependencies and display
	// policy. Reuse it within this operation without hashing the full Part again.
	runtime, _ := ctx.Value(evaluationRuntimeKey{}).(*evaluationRuntime)
	memoKey := bodyEvaluationKey{key, geometry.PartRuntime(ctx).ForceCold}
	if runtime != nil {
		runtime.mu.Lock()
		done := runtime.bodies[memoKey]
		runtime.mu.Unlock()
		if done {
			return key, ctx.Err()
		}
	}
	var exists bool
	if err := service.database.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM occccad.geometry_artifacts WHERE geometry_key=$1)`, key).
		Scan(&exists); err != nil {
		return "", err
	}
	if exists && !geometry.PartRuntime(ctx).ForceCold {
		for _, f := range solidFeatures {
			recordEvaluation(ctx, "feature:"+f.FeatureID, true, key, 0)
		}
		return key, nil
	}
	var evaluation *workerv1.EvaluatePartResponse
	if service.artifacts != nil {
		var base geometry.ArtifactReference
		if baseKey != "" {
			base, err = service.brepArtifactReference(ctx, baseKey)
			if err != nil {
				return "", err
			}
		}
		// An intent ID may be reused by successive previews or by a lost-ack
		// retry. Staging belongs to this evaluation attempt, not that intent.
		attempt := reqID + "/" + newID("artifact-attempt")
		options := geometry.PartRuntime(ctx)
		options.Affinity = "body-runtime:" + model.ActiveBodyID
		options.Continuation = checkpoint.continuation
		if baseKey != "" && !options.ForceCold && !options.ExactOnly {
			if object, e := service.representationObject(ctx, baseKey, "MESH_SEED"); e == nil {
				options.BaseMeshSeed = &workerv1.ArtifactReference{Backend: object.Backend, ObjectKey: object.Key, Sha256: object.SHA256, SizeBytes: uint64(object.Size), ContentType: object.ContentType}
			}
		}
		options.BaseStage, err = service.importBaseStage(ctx, baseKey, base, importSeed, fullModel)
		if err != nil {
			return "", err
		}
		if plan := executionPlan(ctx); plan != nil && !options.ForceCold && options.Continuation == nil {
			if sourceKey := plan.acceptedBodies[model.ActiveBodyID]; sourceKey != "" {
				object, e := service.representationObject(ctx, sourceKey, "NAMING")
				if e != nil && !errors.Is(e, database.ErrNoRows) {
					return "", e
				}
				if e == nil {
					options.NamingSource = &workerv1.ArtifactReference{Backend: object.Backend, ObjectKey: object.Key, Sha256: object.SHA256, SizeBytes: uint64(object.Size), ContentType: object.ContentType}
				}
			}
		}
		workerContext := geometry.WithPartRuntime(ctx, options)
		evaluation, err = service.worker.EvaluateProfilePartFromArtifact(workerContext, reqID, key, solidFeatures, base,
			artifactstore.StagingKey(attempt, "shape.brep"), artifactstore.StagingKey(attempt, "mesh.glb"), importSeed)
	} else {
		return "", fmt.Errorf("persistent evaluation requires ArtifactStore")
	}
	if err != nil {
		// A missing or rejected derived checkpoint can be rebuilt from
		// immutable Feature inputs. Failures in the new Feature still surface.
		if ctx.Err() == nil && checkpoint.continuation != nil && status.Code(err) == codes.FailedPrecondition {
			return service.buildBody(context.WithValue(ctx, skipPartCheckpointKey{}, true), reqID, model, fullModels...)
		}
		return "", err
	}
	recordWorkerEvaluation(ctx, evaluation)
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	defer perf.Start(ctx, "part-adopt")()
	if checkpoint.naming != nil && !geometry.PartRuntime(ctx).ExactOnly {
		ctx = context.WithValue(ctx, namingContinuationKey{}, checkpoint)
	}
	if err := service.storeEvaluation(ctx, key, evaluation, visualization); err != nil {
		return "", err
	}
	if runtime != nil {
		runtime.mu.Lock()
		runtime.bodies[memoKey] = true
		runtime.mu.Unlock()
	}
	return key, nil
}

func validateTopologyManifestDigests(expected, referenced, adopted string) error {
	if expected == "" || referenced != expected {
		return fmt.Errorf("topology manifest artifact reference digest mismatch")
	}
	if adopted != "" && adopted != expected {
		return fmt.Errorf("adopted topology manifest digest mismatch")
	}
	return nil
}

func (service *Service) ensureArtifactVisualization(ctx context.Context, key string, model PartModel) error {
	var stored []byte
	if err := service.database.QueryRow(ctx, `
		SELECT reference_geometry_json FROM occccad.geometry_artifacts WHERE geometry_key=$1`, key).
		Scan(&stored); err != nil {
		return err
	}
	var current VisualizationManifest
	expected := bodyDisplayMetadata(model)
	expected.Primitives = nil
	if err := json.Unmarshal(stored, &current); err != nil {
		return err
	}
	current.FeatureContributions = nil
	if !reflect.DeepEqual(current, expected) {
		return fmt.Errorf("%w: visualization artifact does not match the Part revision", ErrValidation)
	}
	return nil
}

func protoBBox(source *workerv1.BoundingBox) map[string]any {
	return map[string]any{"min": []float64{source.GetMinX(), source.GetMinY(), source.GetMinZ()},
		"max": []float64{source.GetMaxX(), source.GetMaxY(), source.GetMaxZ()}}
}

func topologyProperties(source []*workerv1.TopologyProperty) map[string]any {
	result := make(map[string]any, len(source))
	for _, property := range source {
		switch value := property.GetValue().(type) {
		case *workerv1.TopologyProperty_NumberValue:
			result[property.GetName()] = value.NumberValue
		case *workerv1.TopologyProperty_IntegerValue:
			result[property.GetName()] = value.IntegerValue
		case *workerv1.TopologyProperty_BoolValue:
			result[property.GetName()] = value.BoolValue
		case *workerv1.TopologyProperty_TextValue:
			result[property.GetName()] = value.TextValue
		case *workerv1.TopologyProperty_VectorValue:
			result[property.GetName()] = [3]float64{value.VectorValue.GetX(), value.VectorValue.GetY(), value.VectorValue.GetZ()}
		}
	}
	return result
}

func (service *Service) GetTopologyElementProperties(
	ctx context.Context, documentID, geometryKey, kind string, localID uint64,
) (TopologyElementProperties, error) {
	return service.GetTopologyElementPropertiesAtVersion(ctx, documentID, "", geometryKey, kind, localID)
}

func (service *Service) GetTopologyElementPropertiesAtVersion(
	ctx context.Context, documentID, versionID, geometryKey, kind string, localID uint64,
) (TopologyElementProperties, error) {
	kind = strings.ToUpper(strings.TrimSpace(kind))
	if (kind == "BODY" && localID != 0) || (kind != "BODY" && ((kind != "FACE" && kind != "EDGE" && kind != "VERTEX") || localID == 0)) {
		return TopologyElementProperties{}, fmt.Errorf("%w: kind must be BODY with localId 0, or FACE, EDGE, VERTEX with a positive localId", ErrValidation)
	}
	finishAuthorize := perf.Start(ctx, "topology-authorize")
	var documentType string
	var allowed bool
	err := service.database.QueryRow(ctx, `SELECT d.document_type,
		(EXISTS(SELECT 1 FROM occccad.document_versions v CROSS JOIN LATERAL jsonb_array_elements(v.model_json->'bodies') body WHERE v.document_id=d.id AND body->>'geometryKey'=$2) OR EXISTS(SELECT 1 FROM occccad.document_versions v CROSS JOIN LATERAL jsonb_array_elements(v.model_json->'features') feature WHERE v.document_id=d.id AND feature->'result'->>'geometryKey'=$2))
		FROM occccad.documents d WHERE d.id=$1 AND d.deleted_at IS NULL`, documentID, geometryKey).Scan(&documentType, &allowed)
	if errors.Is(err, database.ErrNoRows) {
		finishAuthorize()
		return TopologyElementProperties{}, ErrNotFound
	}
	if err != nil {
		finishAuthorize()
		return TopologyElementProperties{}, err
	}
	if documentType == "PRODUCT" && !allowed {
		// Product occurrence authorization still needs recursive resolution; keep
		// that colder path correct without penalizing normal Part inspection.
		view, viewErr := service.GetDocument(ctx, documentID)
		if viewErr != nil {
			finishAuthorize()
			return TopologyElementProperties{}, viewErr
		}
		_, allowed = view.Artifacts[geometryKey]
	}
	finishAuthorize()
	if !allowed {
		return TopologyElementProperties{}, ErrNotFound
	}
	if kind == "BODY" {
		// Body has stable ownership; localId=0 means the complete exact
		// snapshot, not a synthetic persistent face or an array identity.
		if versionID != "" && documentType == "PART" {
			var owned bool
			err := service.database.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM occccad.document_versions v CROSS JOIN LATERAL jsonb_array_elements(v.model_json->'bodies') b WHERE v.document_id=$1 AND v.id=$2 AND b->>'geometryKey'=$3)`, documentID, versionID, geometryKey).Scan(&owned)
			if err != nil {
				return TopologyElementProperties{}, err
			}
			if !owned {
				return TopologyElementProperties{}, ErrNotFound
			}
		}
		return service.bodyProperties(ctx, geometryKey)
	}
	result, err := service.getTopologyElementPropertiesFromArtifact(ctx, geometryKey, kind, localID)
	if err != nil {
		return TopologyElementProperties{}, err
	}
	if versionID == "" {
		_ = service.database.QueryRow(ctx, `SELECT head_version_id::text FROM occccad.documents WHERE id=$1`, documentID).Scan(&versionID)
	}
	if versionID != "" {
		selection, bindErr := service.BindPersistentSelection(ctx, documentID, BindPersistentSelectionRequest{SourceVersionID: versionID, GeometryKey: geometryKey, Kind: kind, LocalID: localID})
		if bindErr == nil {
			resolution, resolveErr := service.ResolvePersistentSelection(ctx, documentID, ResolvePersistentSelectionRequest{Selection: selection, SourceVersionID: versionID, TargetVersionID: versionID, PolicyDigest: modelcore.TopologyNamingPolicyDigest})
			if resolveErr != nil {
				return result, resolveErr
			}

			var raw []byte
			if e := service.database.QueryRow(ctx, `SELECT model_json FROM occccad.document_versions WHERE document_id=$1 AND id=$2`, documentID, versionID).Scan(&raw); e != nil {
				return result, e
			}
			var model PartModel
			if e := json.Unmarshal(raw, &model); e != nil {
				return result, e
			}
			element := partElementPresentation(model, PublicationTarget{Kind: "TOPOLOGY", PersistentSelection: &selection})
			result.Element = &element
			result.PersistentSelection, result.NamingResolution = &selection, &resolution
			result.NamingStatus = string(resolution.Status)
		} else if diagnostic, ok := namingDiagnostic(bindErr); ok {
			result.NamingStatus, result.NamingDiagnostic = diagnostic.Status, &diagnostic
		} else if errors.Is(bindErr, ErrNotFound) {
			result.NamingStatus = "UNAVAILABLE"
		} else {
			return result, bindErr
		}
	}
	return result, nil
}

// getTopologyElementPropertiesFromArtifact reads an exact, immutable geometry
// artifact. Authorization belongs to the public document-scoped entry point;
// evaluators also use this after producing an artifact that is not attached to
// a committed document revision yet.
func (service *Service) getTopologyElementPropertiesFromArtifact(
	ctx context.Context, geometryKey, kind string, localID uint64,
) (TopologyElementProperties, error) {
	return assemblyRead(ctx, assemblyTopologyKey{geometryKey, kind, localID}, func() (TopologyElementProperties, error) {
		return service.loadTopologyElementPropertiesFromArtifact(ctx, geometryKey, kind, localID)
	})
}

func (service *Service) loadTopologyElementPropertiesFromArtifact(
	ctx context.Context, geometryKey, kind string, localID uint64,
) (TopologyElementProperties, error) {
	defer perf.Start(ctx, "topology-properties")()

	kind = strings.ToUpper(strings.TrimSpace(kind))
	if (kind != "FACE" && kind != "EDGE" && kind != "VERTEX") || localID == 0 {
		return TopologyElementProperties{}, fmt.Errorf("%w: kind must be FACE, EDGE, or VERTEX and localId must be positive", ErrValidation)
	}
	type metadata struct{ geometryID, workerID, occtVersion string }
	artifact, err := assemblyRead(ctx, assemblyReadKey{"topology-metadata", geometryKey, ""}, func() (metadata, error) {
		var value metadata
		err := service.database.QueryRow(ctx, `SELECT geometry_id,worker_id,occt_version FROM occccad.geometry_artifacts WHERE geometry_key=$1`, geometryKey).Scan(&value.geometryID, &value.workerID, &value.occtVersion)
		return value, err
	})
	if err != nil {
		return TopologyElementProperties{}, err
	}
	geometryID, workerID, occtVersion := artifact.geometryID, artifact.workerID, artifact.occtVersion
	var response *workerv1.GetTopologyResponse
	var servingWorkerID string
	finishWorker := perf.Start(ctx, "topology-worker")
	defer finishWorker()
	if service.artifacts != nil {
		reference, referenceErr := service.brepArtifactReference(ctx, geometryKey)
		if referenceErr != nil {
			return TopologyElementProperties{}, referenceErr
		}
		finishRPC := perf.Start(ctx, "topology-rpc")
		var wire []byte
		wire, err = preparedResult(ctx, &service.prepared, "@topology-properties", struct {
			GeometryID string
			Reference  geometry.ArtifactReference
			Kind       string
			LocalID    uint64
		}{geometryID, reference, kind, localID}, func() ([]byte, error) {
			var e error
			var result *workerv1.GetTopologyResponse
			result, servingWorkerID, e = service.worker.GetTopologyFromArtifact(ctx, geometryID, reference, kind, localID)
			if e != nil {
				return nil, e
			}
			return proto.Marshal(result)
		})
		if err == nil {
			response = &workerv1.GetTopologyResponse{}
			err = proto.Unmarshal(wire, response)
		}
		finishRPC()
	} else {
		return TopologyElementProperties{}, fmt.Errorf("geometry requires ArtifactStore")
	}
	if err != nil {
		return TopologyElementProperties{}, err
	}
	result := TopologyElementProperties{GeometryKey: geometryKey, GeometryID: geometryID, Kind: kind,
		LocalID: localID, Properties: map[string]any{}, WorkerID: workerID, OCCTVersion: occtVersion}
	if servingWorkerID != "" {
		result.WorkerID = servingWorkerID
	}
	surfaceTypes := map[int32]string{0: "PLANE", 1: "CYLINDER", 2: "CONE", 3: "SPHERE", 4: "TORUS",
		5: "BSPLINE_SURFACE", 6: "BEZIER_SURFACE", 7: "EXTRUSION_SURFACE", 8: "REVOLUTION_SURFACE",
		9: "OFFSET_SURFACE", -1: "OTHER_SURFACE"}
	curveTypes := map[int32]string{0: "LINE", 1: "CIRCLE", 2: "ELLIPSE", 3: "BSPLINE_CURVE",
		4: "HYPERBOLA", 5: "PARABOLA", 6: "BEZIER_CURVE", 7: "OFFSET_CURVE", -1: "OTHER_CURVE"}
	switch kind {
	case "FACE":
		if len(response.GetFaces()) == 0 {
			return result, ErrNotFound
		}
		item := response.GetFaces()[0]
		result.RecognizedKind, result.CoaxialFaces, result.TangentFaces = item.GetRecognizedKind(), item.GetCoaxialFaces(), item.GetTangentFaces()
		result.GeometryType = surfaceTypes[item.GetSurfaceType()]
		if result.GeometryType == "" {
			result.GeometryType = "OTHER_SURFACE"
		}
		result.BBox, result.Properties = protoBBox(item.GetBbox()), topologyProperties(item.GetProperties())
	case "EDGE":
		if len(response.GetEdges()) == 0 {
			return result, ErrNotFound
		}
		item := response.GetEdges()[0]
		result.GeometryType = curveTypes[item.GetCurveType()]
		if result.GeometryType == "" {
			result.GeometryType = "OTHER_CURVE"
		}
		result.BBox, result.Properties = protoBBox(item.GetBbox()), topologyProperties(item.GetProperties())
	case "VERTEX":
		if len(response.GetVertices()) == 0 {
			return result, ErrNotFound
		}
		item := response.GetVertices()[0]
		result.GeometryType = "POINT"
		point := item.GetPoint()
		value := [3]float64{point.GetX(), point.GetY(), point.GetZ()}
		result.Point, result.Properties = &value, topologyProperties(item.GetProperties())
	}
	return result, nil
}

func insertProductInstances(ctx context.Context, tx database.Tx, versionID string, model ProductModel) error {
	batch := &database.Batch{}
	for _, instance := range model.Instances {
		batch.Queue(`
			INSERT INTO occccad.product_instances(
				product_version_id,instance_key,display_name,referenced_document_id,
				referenced_version_id,translation_x,translation_y,translation_z)
			VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, versionID, instance.ID, instance.Name,
			instance.ReferencedDocumentID, instance.ReferencedVersionID,
			instance.Translation[0], instance.Translation[1], instance.Translation[2])
	}
	return database.ExecBatch(ctx, tx, batch)
}

func featureStructureNode(feature Feature, path, documentID, versionID, definitionDigest string, deletable, childrenEditable bool) DocumentStructureNode {
	kind := strings.ToUpper(feature.Type)
	switch {
	case strings.Contains(kind, "SKETCH"):
		kind = "SKETCH"
	case kind == "PAD", kind == "LINEAR_EXTRUDE":
		kind = "PAD"
	case kind == "REVOLVE":
		kind = "REVOLVE"
	case kind == "IMPORT_BODY":
		kind = "IMPORT"
	default:
		kind = "FEATURE"
	}
	node := DocumentStructureNode{ID: path + "/" + strings.ToLower(kind) + ":" + feature.ID,
		Kind: kind, Name: feature.Name, EntityID: feature.ID, EntityType: feature.Type,
		DocumentID: documentID, VersionID: versionID, DefinitionDigest: definitionDigest,
		BodyID: feature.BodyID, Operation: feature.Operation}
	if kind == "SKETCH" {
		visible := visibleOrDefault(feature.Visible)
		node.LocalVisible = &visible
	}
	if feature.Type == "GEOMETRY" {
		node.LocalVisible = boolPointer(visibleOrDefault(feature.Visible))
	}
	if node.Name == "" {
		node.Name = strings.Title(strings.ToLower(kind))
	}
	if kind == "PAD" && feature.Operation == "REMOVE" && (feature.Name == "" || strings.HasPrefix(feature.Name, "Pad")) {
		node.Name = strings.Replace(node.Name, "Pad", "Pocket", 1)
	}
	if deletable && feature.Type != "SCOPE_RESULT" && feature.Type != "SPLIT_RESULT" && feature.Type != "PATTERN_RESULT" {
		node.Capabilities = []string{"DELETE"}
	}
	if childrenEditable && ((isBodyFeature(feature.Type) || feature.Type == "SKETCH_PATTERN" || feature.Type == "GEOMETRY") && feature.Type != "IMPORT_BODY" && feature.Type != "SCOPE_RESULT" && feature.Type != "SPLIT_RESULT" && feature.Type != "PATTERN_RESULT" && !(feature.Geometry != nil && feature.Geometry.Kind == "IMPORTED")) {
		node.Capabilities = append(node.Capabilities, "EDIT", "SUPPRESS")
	}
	node.Suppressed = feature.Suppressed
	if feature.EvaluationStatus != "" {
		node.EvaluationStatus = feature.EvaluationStatus
		node.Diagnostic = feature.EvaluationStatus + ": " + feature.Diagnostic
	}
	if feature.Sketch != nil {
		if feature.Sketch.Support.Status == "FAILED_SUPPORT" {
			node.Diagnostic = feature.Sketch.Support.DiagnosticCode
			if feature.Sketch.Support.Diagnostic != "" {
				node.Diagnostic += ": " + feature.Sketch.Support.Diagnostic
			}
		}
		node.Children = sketchStructureChildren(*feature.Sketch, node.ID, feature.ID, documentID, versionID, childrenEditable)
	}
	for _, member := range spatialSketchMembers(feature) {
		slot := member.Slot
		node.Children = append(node.Children, DocumentStructureNode{ID: node.ID + "/member:" + member.ID, Kind: "SKETCH_PATTERN_MEMBER", Name: fmt.Sprintf("关联草图 %d", slot+1), EntityID: member.ID, OwnerEntityID: feature.ID, PatternID: feature.ID, PatternMemberSlot: &slot, BodyID: feature.BodyID, DocumentID: documentID, VersionID: versionID})
	}
	return node
}

func sketchStructureChildren(sketch SketchFeature, path, sketchID, documentID, versionID string, editable bool) []DocumentStructureNode {
	geometry := DocumentStructureNode{ID: path + "/geometry", Kind: "SKETCH_GEOMETRY_SET", Name: "Geometry",
		OwnerEntityID: sketchID, DocumentID: documentID, VersionID: versionID, Children: []DocumentStructureNode{}}
	for _, entity := range sketch.Entities {
		name := entity.Name
		if name == "" {
			name = automaticTypePrefix(entity.Kind)
		}
		node := DocumentStructureNode{ID: geometry.ID + "/entity:" + entity.ID, Kind: "SKETCH_ENTITY", Name: name,
			EntityID: entity.ID, OwnerEntityID: sketchID, EntityType: entity.Kind, Role: entity.Role,
			DocumentID: documentID, VersionID: versionID, Suppressed: entity.Suppressed}
		visible := visibleOrDefault(entity.Visible)
		node.LocalVisible = &visible
		if editable {
			node.Capabilities = []string{"DELETE", "SUPPRESS"}
		}
		geometry.Children = append(geometry.Children, node)
	}
	externals := DocumentStructureNode{ID: path + "/external-geometry", Kind: "SKETCH_EXTERNAL_GEOMETRY_SET", Name: "External Geometry",
		OwnerEntityID: sketchID, DocumentID: documentID, VersionID: versionID, Children: []DocumentStructureNode{}}
	for _, external := range sketch.ExternalGeometry {
		name := external.Name
		if name == "" {
			name = "External"
		}
		if external.Snapshot != nil && external.Snapshot.Kind != "" {
			if external.Name == "" {
				name = "External" + automaticTypePrefix(external.Snapshot.Kind)
			}
		}
		node := DocumentStructureNode{ID: externals.ID + "/external:" + external.ID, Kind: "SKETCH_EXTERNAL_GEOMETRY", Name: name,
			EntityID: external.ID, OwnerEntityID: sketchID, EntityType: "EXTERNAL", Role: "CONSTRUCTION",
			DocumentID: documentID, VersionID: versionID}
		if external.Status != "CONNECTED" {
			node.Diagnostic = strings.Trim(external.DiagnosticCode+": "+external.Diagnostic, ": ")
		}
		if editable {
			node.Capabilities = []string{"DETACH", "RECONNECT", "DELETE"}
			if external.DatumReference != nil && external.Snapshot != nil && external.Snapshot.Kind == "LINE" {
				node.Name = name
				node.Capabilities = []string{"RECONNECT", "DELETE"}
			}
		}
		externals.Children = append(externals.Children, node)
	}
	constraints := DocumentStructureNode{ID: path + "/constraints", Kind: "SKETCH_CONSTRAINT_SET", Name: "Constraints",
		OwnerEntityID: sketchID, DocumentID: documentID, VersionID: versionID, Children: []DocumentStructureNode{}}
	logical := DocumentStructureNode{ID: constraints.ID + "/logical", Kind: "SKETCH_LOGICAL_CONSTRAINT_SET", Name: "Geometric Constraints",
		OwnerEntityID: sketchID, DocumentID: documentID, VersionID: versionID, Children: []DocumentStructureNode{}}
	dimensions := DocumentStructureNode{ID: constraints.ID + "/dimensions", Kind: "SKETCH_DIMENSION_SET", Name: "Dimensions",
		OwnerEntityID: sketchID, DocumentID: documentID, VersionID: versionID, Children: []DocumentStructureNode{}}
	for _, constraint := range sketch.Constraints {
		name := constraint.Name
		if name == "" {
			name = automaticTypePrefix(constraint.Kind)
		}
		parent := &logical
		if isDimensionalConstraint(constraint.Kind) {
			parent = &dimensions
		}
		node := DocumentStructureNode{ID: parent.ID + "/constraint:" + constraint.ID, Kind: "SKETCH_CONSTRAINT", Name: name,
			EntityID: constraint.ID, OwnerEntityID: sketchID, EntityType: constraint.Kind,
			DocumentID: documentID, VersionID: versionID, Suppressed: constraint.Suppressed}
		if slices.Contains(sketch.Solve.ConflictingConstraintIDs, constraint.ID) {
			node.Diagnostic = "CONFLICTING"
		}
		if slices.Contains(sketch.Solve.RedundantConstraintIDs, constraint.ID) {
			node.Diagnostic = "REDUNDANT"
		}
		if editable {
			node.Capabilities = []string{"DELETE", "SUPPRESS"}
			if !constraint.Internal && constraint.Kind != "MIRROR" && constraint.Kind != "SAME_SUPPORT" {
				node.Capabilities = append(node.Capabilities, "EDIT")
			}
		}
		parent.Children = append(parent.Children, node)
	}
	constraints.Children = append(constraints.Children, logical, dimensions)
	if len(externals.Children) > 0 {
		return append([]DocumentStructureNode{geometry, externals, constraints}, sketchDerivedNodes(sketch, path, sketchID, documentID, versionID, editable)...)
	}
	return append([]DocumentStructureNode{geometry, constraints}, sketchDerivedNodes(sketch, path, sketchID, documentID, versionID, editable)...)
}

func partStructureChildren(model PartModel, path, documentID, versionID string, editable bool) []DocumentStructureNode {
	normalizePartModel(&model)
	return normalizedPartStructureChildren(model, path, documentID, versionID, editable)
}

func normalizedPartStructureChildren(model PartModel, path, documentID, versionID string, editable bool) []DocumentStructureNode {
	planes := model.DatumPlanes
	origin := DocumentStructureNode{ID: path + "/origin", Kind: "ORIGIN", Name: "Origin", EntityID: "origin", LocalVisible: boolPointer(visibleOrDefault(model.OriginVisible)),
		DocumentID: documentID, VersionID: versionID,
		Children: make([]DocumentStructureNode, 0, len(planes)+len(model.AxisSystems)+len(model.DatumAxes))}
	for _, plane := range planes {
		capabilities := []string{}
		if editable && !isStandardDatumPlane(plane.ID) {
			capabilities = append(capabilities, "EDIT", "DELETE")
		}
		origin.Children = append(origin.Children, DocumentStructureNode{
			ID: path + "/origin/plane:" + plane.ID, Kind: "PLANE", Name: plane.Name,
			EntityID: plane.ID, DocumentID: documentID, VersionID: versionID, Plane: plane.Plane, LocalVisible: boolPointer(visibleOrDefault(plane.Visible)), Capabilities: capabilities,
		})
	}
	for _, axis := range model.AxisSystems {
		origin.Children = append(origin.Children, DocumentStructureNode{
			ID: path + "/origin/axis:" + axis.ID, Kind: "AXIS_SYSTEM", Name: axis.Name, LocalVisible: boolPointer(visibleOrDefault(axis.Visible)),
			EntityID: axis.ID, DocumentID: documentID, VersionID: versionID, Children: []DocumentStructureNode{
				{ID: path + "/origin/axis:" + axis.ID + "/point", Kind: "DATUM_POINT", Name: "Origin Point", OwnerEntityID: axis.ID, LocalVisible: boolPointer(visibleOrDefault(axis.PointVisible)), EntityID: axis.ID, DocumentID: documentID, VersionID: versionID},
				{ID: path + "/origin/axis:" + axis.ID + "/x", Kind: "AXIS", Name: "X Axis", OwnerEntityID: axis.ID, LocalVisible: boolPointer(axisDisplayVisible(axis, "X")), EntityID: axis.ID, Axis: "X", DocumentID: documentID, VersionID: versionID},
				{ID: path + "/origin/axis:" + axis.ID + "/y", Kind: "AXIS", Name: "Y Axis", OwnerEntityID: axis.ID, LocalVisible: boolPointer(axisDisplayVisible(axis, "Y")), EntityID: axis.ID, Axis: "Y", DocumentID: documentID, VersionID: versionID},
				{ID: path + "/origin/axis:" + axis.ID + "/z", Kind: "AXIS", Name: "Z Axis", OwnerEntityID: axis.ID, LocalVisible: boolPointer(axisDisplayVisible(axis, "Z")), EntityID: axis.ID, Axis: "Z", DocumentID: documentID, VersionID: versionID},
			},
		})
	}
	for _, axis := range model.DatumAxes {
		capabilities := []string{}
		if editable {
			capabilities = append(capabilities, "EDIT", "DELETE")
		}
		origin.Children = append(origin.Children, DocumentStructureNode{ID: path + "/origin/datum-axis:" + axis.ID,
			Kind: "DATUM_AXIS", Name: axis.Name, LocalVisible: boolPointer(visibleOrDefault(axis.Visible)), EntityID: axis.ID, DocumentID: documentID, VersionID: versionID, Capabilities: capabilities})
	}
	sketches := make(map[string]Feature)
	uses := make(map[string][]Feature)
	consumed := make(map[string]bool)
	features := make(map[string]*Feature, len(model.Features))
	featuresByBody := map[string][]*Feature{}
	sourcesByFeature := map[string]map[string]modelcore.ValueSource{}
	for _, parameter := range model.Parameters {
		owner := parameter.OwnerFeatureID
		if owner != "" {
			if sourcesByFeature[owner] == nil {
				sourcesByFeature[owner] = map[string]modelcore.ValueSource{}
			}
			sourcesByFeature[owner][parameter.PropertySlot] = parameter.Source
		}
	}
	for i := range model.Features {
		feature := model.Features[i]
		features[feature.ID] = &model.Features[i]
		featuresByBody[feature.BodyID] = append(featuresByBody[feature.BodyID], &model.Features[i])
		if strings.Contains(strings.ToUpper(feature.Type), "SKETCH") {
			sketches[feature.ID] = feature
		}
		seen := map[string]bool{}
		for _, input := range featureInputs(feature) {
			if !seen[input.FeatureID] {
				uses[input.FeatureID] = append(uses[input.FeatureID], feature)
				seen[input.FeatureID] = true
			}
		}
	}
	for sketchID, consumers := range uses {
		sketch, exists := sketches[sketchID]
		consumed[sketchID] = false
		if exists && sketch.Type == "SKETCH" && len(consumers) == 1 && consumers[0].BodyID == sketch.BodyID {
			for _, input := range featureInputs(consumers[0]) {
				if input.FeatureID == sketchID && (input.Role == "PROFILE" || input.Role == "SECTION" || input.Role == "SECTION_POINT") {
					consumed[sketchID] = true
				}
			}
		}
	}
	canMove := movableFeatures(model)
	bodies := []DocumentStructureNode{}
	for _, definition := range model.Bodies {
		body := DocumentStructureNode{ID: path + "/body:" + definition.ID, Kind: "BODY", Consumed: definition.Consumed, Name: definition.Name, EntityID: definition.ID, GeometryKey: definition.GeometryKey,
			DocumentID: documentID, VersionID: versionID, Children: []DocumentStructureNode{}}
		visible := definition.Visible
		body.LocalVisible = &visible
		if editable {
			body.Capabilities = []string{"DELETE"}
		}
		for _, entry := range featuresByBody[definition.ID] {
			feature := *entry
			if featureUnavailable(feature) && body.EvaluationStatus != "FAILED" {
				body.EvaluationStatus = feature.EvaluationStatus
			}
			if consumed[feature.ID] {
				continue
			}
			digest, _ := normalizedFeatureDefinitionDigest(feature, sourcesByFeature[feature.ID])
			node := featureStructureNode(feature, body.ID, documentID, versionID, digest, editable, editable)
			if editable && feature.Sketch != nil {
				node.Capabilities = append(node.Capabilities, "MOVE")
			}
			if editable && !feature.ScopeSkipped && feature.Type != "SCOPE_RESULT" && (isBodyFeature(feature.Type) || feature.Sketch != nil) && !feature.Suppressed && feature.EvaluationStatus == "" {
				node.Capabilities = append(node.Capabilities, "INSERT_AFTER")
			}
			if editable && canMove[feature.ID] {
				node.Capabilities = append(node.Capabilities, "MOVE")
			}
			collected := map[string]bool{}
			for order, input := range featureInputs(feature) {
				inputOrder := order
				if input.Role == "SECTION" || input.Role == "SECTION_POINT" {
					inputOrder = input.SectionOrder
				}
				if input.EntityKind != "FEATURE" {
					ref := DocumentStructureNode{ID: fmt.Sprintf("%s/input:%d", node.ID, order), Kind: "DATUM_INPUT_REFERENCE", EntityType: input.EntityKind, EntityID: input.FeatureID, OwnerEntityID: feature.ID, DocumentID: documentID, VersionID: versionID, PresentationRole: "INPUT_REFERENCE", InputRole: input.Role, InputOrder: inputOrder}
					for _, plane := range model.DatumPlanes {
						if plane.ID == input.FeatureID {
							ref.Name = plane.Name
							ref.Plane = plane.Plane
						}
					}
					for _, axis := range model.DatumAxes {
						if axis.ID == input.FeatureID {
							ref.Name = axis.Name
							ref.Axis = "DATUM"
						}
					}
					for _, axis := range model.AxisSystems {
						if axis.ID == input.FeatureID {
							ref.Name = axis.Name
							ref.Axis = input.EntityID
						}
					}
					if ref.Name != "" {
						node.Children = append(node.Children, ref)
					}
					continue
				}
				if sketch, exists := sketches[input.FeatureID]; exists {
					if consumed[sketch.ID] && (input.Role == "PROFILE" || input.Role == "SECTION" || input.Role == "SECTION_POINT") && !collected[sketch.ID] {
						child := featureStructureNode(sketch, node.ID, documentID, versionID, "", false, editable)
						if sketch.Visible == nil {
							hidden := false
							child.LocalVisible = &hidden
						}
						child.PresentationRole = "FEATURE_INPUT"
						child.InputRole, child.InputOrder = input.Role, inputOrder
						node.Children = append(node.Children, child)
						collected[sketch.ID] = true
					} else {
						node.Children = append(node.Children, DocumentStructureNode{ID: fmt.Sprintf("%s/input:%d", node.ID, order), Kind: "SKETCH_INPUT_REFERENCE", Name: sketch.Name, EntityID: sketch.ID, BodyID: sketch.BodyID, DocumentID: documentID, VersionID: versionID, OwnerEntityID: feature.ID, PresentationRole: "INPUT_REFERENCE", InputRole: input.Role, InputEntityID: input.EntityID, InputOrder: inputOrder, PatternMemberSlot: input.MemberSlot})
					}
				} else if source := features[input.FeatureID]; source != nil {
					node.Children = append(node.Children, DocumentStructureNode{ID: fmt.Sprintf("%s/input:%d", node.ID, order), Kind: "FEATURE_INPUT_REFERENCE", Name: source.Name, EntityID: source.ID, EntityType: source.Type, BodyID: source.BodyID, DocumentID: documentID, VersionID: versionID, OwnerEntityID: feature.ID, PresentationRole: "INPUT_REFERENCE", InputRole: input.Role, InputOrder: inputOrder})
				}
			}
			body.Children = append(body.Children, node)
		}
		bodies = append(bodies, body)
	}
	publications := DocumentStructureNode{ID: path + "/publications", Kind: "PUBLICATION_SET", Name: "发布",
		DocumentID: documentID, VersionID: versionID, Children: []DocumentStructureNode{}}
	for _, publication := range model.Publications {
		publicationCopy := publication
		element := partElementPresentation(model, publication.Target)
		publicationCopy.Resolution.Element = &element
		diagnostic := ""
		if publication.Resolution.Status != "CONNECTED" {
			diagnostic = strings.TrimSpace(publication.Resolution.DiagnosticCode + ": " + publication.Resolution.Diagnostic)
		}
		node := DocumentStructureNode{ID: publications.ID + "/publication:" + publication.ID, Kind: "PUBLICATION",
			Name: publication.Name, EntityID: publication.ID, EntityType: publication.Type, DocumentID: documentID,
			VersionID: versionID, OwnerEntityID: publication.Target.DatumID, Axis: publication.Target.Axis,
			GeometryKey: publication.Resolution.GeometryKey, TopologyID: publication.Resolution.LocalID,
			Diagnostic: diagnostic, ResolutionStatus: publication.Resolution.Status,
			ConnectionStatus: publication.Resolution.Status,
			SourceRevisionID: publication.Resolution.ResolvedVersionID, SourceDisplayPath: partElementPresentation(model, publication.Target).Path, Publication: &publicationCopy}
		if editable {
			node.Capabilities = []string{"EDIT", "DELETE"}
		}
		if publication.Target.Kind == "DATUM" {
			for _, plane := range model.DatumPlanes {
				if plane.ID == publication.Target.DatumID {
					node.Plane = plane.Plane
				}
			}
		}
		publications.Children = append(publications.Children, node)
	}
	parameters := DocumentStructureNode{ID: path + "/parameters", Kind: "PARAMETER_SET", Name: "参数",
		DocumentID: documentID, VersionID: versionID}
	groups := map[string]int{}
	for _, parameter := range model.Parameters {
		name := presentPartParameter(model, parameter, features[parameter.OwnerFeatureID]).QualifiedDisplayPath
		capabilities := []string{"EDIT"}
		if parameter.Lifecycle == "USER" {
			capabilities = append(capabilities, "DELETE")
		}
		owner := parameter.OwnerFeatureID
		group, indexed := groups[owner]
		if !indexed {
			label := "用户参数"
			if f := features[owner]; f != nil {
				label = f.Name
				if label == "" {
					label = f.ID
				}
			}
			for _, p := range model.DatumPlanes {
				if p.ID == owner {
					label = p.Name
				}
			}
			for _, p := range model.DatumAxes {
				if p.ID == owner {
					label = p.Name
				}
			}
			group = len(parameters.Children)
			groups[owner] = group
			parameters.Children = append(parameters.Children, DocumentStructureNode{ID: parameters.ID + "/owner:" + owner, Kind: "PARAMETER_GROUP", Name: label, DocumentID: documentID, VersionID: versionID})
		}
		parameters.Children[group].Children = append(parameters.Children[group].Children, DocumentStructureNode{ID: parameters.ID + "/parameter:" + parameter.ParameterID,
			Kind: "PARAMETER", Name: name, EntityID: parameter.ParameterID, ParameterAlias: parameter.Key,
			DocumentID: documentID, VersionID: versionID, Capabilities: capabilities})
	}
	contexts := DocumentStructureNode{ID: path + "/context-references", Kind: "CONTEXT_REFERENCE_SET", Name: "Context References",
		DocumentID: documentID, VersionID: versionID, Children: []DocumentStructureNode{}}
	for _, reference := range model.ContextReferences {
		diagnostic := ""
		if reference.Resolution.Status != "CONNECTED" {
			diagnostic = strings.TrimSpace(reference.Resolution.DiagnosticCode + ": " + reference.Resolution.Diagnostic)
		}
		capabilities := []string{}
		if editable && reference.ReferenceMode != "ISOLATED" {
			capabilities = append(capabilities, "DETACH", "REFRESH")
		}
		contexts.Children = append(contexts.Children, DocumentStructureNode{ID: contexts.ID + "/context:" + reference.ID,
			Kind: "CONTEXT_REFERENCE", Name: reference.Name, EntityID: reference.ID, EntityType: reference.Publication.ExpectedType,
			OwnerEntityID: reference.LocalTargetID, DocumentID: documentID, VersionID: versionID,
			ReferenceMode: reference.ReferenceMode, ResolutionStatus: reference.Resolution.Status,
			ConnectionStatus: reference.Resolution.Status,
			SourceDocumentID: reference.SourceDocumentID, SourceRevisionID: reference.ResolvedRevisionID,
			SourceDisplayPath: func() string {
				if reference.SourceInstancePath != nil {
					return reference.SourceInstancePath.Display
				}
				return ""
			}(),
			Diagnostic: diagnostic, Capabilities: capabilities})
	}
	inputs := DocumentStructureNode{ID: path + "/context-inputs", Kind: "CONTEXT_INPUT_SET", Name: "Context Inputs",
		DocumentID: documentID, VersionID: versionID, Children: []DocumentStructureNode{}}
	for _, input := range model.ContextInputs {
		copy := input
		inputs.Children = append(inputs.Children, DocumentStructureNode{ID: inputs.ID + "/input:" + input.ID,
			Kind: "CONTEXT_INPUT", Name: input.Name, EntityID: input.ID, EntityType: input.Type,
			OwnerEntityID: input.Target.TargetID, DocumentID: documentID, VersionID: versionID,
			Capabilities: []string{"EDIT", "DELETE"}, ContextInput: &copy})
	}
	result := append(referenceStructure(model, origin.Children, path, documentID, versionID, editable, sourcesByFeature), bodies...)

	if len(inputs.Children) > 0 {
		result = append(result, inputs)
	}
	if len(contexts.Children) > 0 {
		result = append(result, contexts)
	}
	if len(publications.Children) > 0 {
		result = append(result, publications)
	}
	if len(parameters.Children) > 0 {
		result = append(result, parameters)
	}
	return result
}

func (service *Service) buildDocumentStructure(
	ctx context.Context, versionID, path, displayName string, occurrenceIdentity InstancePath, visiting map[string]bool,
) (DocumentStructureNode, error) {
	var documentID, documentType, storedName string
	var modelJSON []byte
	if err := service.database.QueryRow(ctx, `
		SELECT d.id::text,d.document_type,d.name,v.model_json
		FROM occccad.document_versions v JOIN occccad.documents d ON d.id=v.document_id
		WHERE v.id=$1`, versionID).Scan(&documentID, &documentType, &storedName, &modelJSON); err != nil {
		return DocumentStructureNode{}, err
	}
	if draft, ok := ctx.Value(propertyPreviewSnapshotKey{}).(propertyPreviewSnapshot); ok && draft.Revision == versionID {
		modelJSON = draft.Model
	}
	if displayName == "" {
		displayName = storedName
	}
	root := DocumentStructureNode{ID: path, Kind: documentType, Name: displayName, ReferenceName: storedName,
		DocumentID: documentID, DocumentType: documentType, VersionID: versionID}
	if len(occurrenceIdentity.Segments) > 0 {
		root.InstancePath = &occurrenceIdentity
	}
	if visiting[documentID] {
		root.Kind = "REFERENCE_CYCLE"
		return root, nil
	}
	adapter, err := documentAdapters.Lookup(documentType)
	if err != nil {
		return DocumentStructureNode{}, err
	}
	return adapter.Structure(ctx, service, root, modelJSON, occurrenceIdentity, visiting)
}

func applyOccurrenceVisibilityProjection(root *DocumentStructureNode, overrides []OccurrenceVisibility) {
	if len(overrides) == 0 {
		return
	}
	byAddress := make(map[string]string, len(overrides))
	for _, override := range overrides {
		byAddress[override.InstancePath.Canonical+"\x00"+override.EntityKind+"\x00"+override.EntityID] = override.Mode
	}
	var visit func(*DocumentStructureNode)
	visit = func(node *DocumentStructureNode) {
		if node.InstancePath != nil && node.EntityID != "" {
			node.VisibilityMode = byAddress[node.InstancePath.Canonical+"\x00"+node.Kind+"\x00"+node.EntityID]
		}
		for i := range node.Children {
			visit(&node.Children[i])
		}
	}
	visit(root)
}

func bindStructureReferenceCurrency(root *DocumentStructureNode, updates []ReferenceUpdate) {
	byConsumer := make(map[string]ReferenceUpdate, len(updates))
	for _, update := range updates {
		byConsumer[update.ConsumerKind+":"+update.ConsumerID] = update
	}
	var visit func(*DocumentStructureNode)
	visit = func(node *DocumentStructureNode) {
		kind := ""
		switch node.Kind {
		case "CONTEXT_REFERENCE":
			kind = "CONTEXT_REFERENCE"
		case "PARAMETER":
			kind = "EXTERNAL_PARAMETER"
		}
		if update, exists := byConsumer[kind+":"+node.EntityID]; kind != "" && exists {
			node.CurrencyStatus = update.Status
			if update.Status == "BROKEN" {
				node.ConnectionStatus = "BROKEN"
			}
		}
		for index := range node.Children {
			visit(&node.Children[index])
		}
	}
	visit(root)
}

// The projection carries identity independently of its display path. This also
// covers children of a referenced Part without creating a second Part builder.
func annotateStructure(node *DocumentStructureNode, ownerDocumentID, bodyID string) {
	if node.DocumentID != "" {
		ownerDocumentID = node.DocumentID
	}
	if node.Kind == "BODY" {
		bodyID = node.EntityID
	}
	if node.BodyID != "" {
		bodyID = node.BodyID
	}
	if node.OwnerDocumentID == "" {
		node.OwnerDocumentID = ownerDocumentID
	}
	if node.BodyID == "" && bodyID != "" {
		node.BodyID = bodyID
	}
	entityID, subjectDocumentID, subjectKind := node.EntityID, node.DocumentID, node.Kind
	if node.Kind == "PART" || node.Kind == "PRODUCT" {
		entityID = node.DocumentID
	}
	if node.Kind == "INSTANCE" {
		subjectDocumentID = node.OwnerDocumentID
	}
	if node.Kind == "SKETCH_INPUT_REFERENCE" || node.Kind == "SKETCH_PATTERN_MEMBER" {
		subjectKind = "SKETCH"
	}
	if node.Kind == "DATUM_INPUT_REFERENCE" {
		subjectKind = node.EntityType
	}
	if node.Kind == "FEATURE_INPUT_REFERENCE" {
		subjectKind = "FEATURE"
	}
	if node.Kind == "SKETCH_PATTERN_ENTITY" {
		subjectKind = "SKETCH_ENTITY"
	}

	if entityID != "" && subjectDocumentID != "" {
		node.Subject = &StructureEntityRef{DocumentID: subjectDocumentID, EntityKind: subjectKind, EntityID: entityID}
	}
	if node.InstancePath != nil && len(node.InstancePath.Segments) > 0 {
		node.Occurrence = &StructureOccurrenceRef{RootDocumentID: node.InstancePath.RootDocumentID,
			InstancePath: *node.InstancePath}
	}
	if node.VersionID != "" {
		node.Snapshot = &StructureSnapshotScope{RevisionID: node.VersionID,
			ContextVariantKey: node.ContextVariantKey, GeometryKey: node.GeometryKey}
	}
	if node.PresentationRole == "" {
		if strings.HasSuffix(node.Kind, "_SET") || node.Kind == "ORIGIN" {
			node.PresentationRole = "GROUP"
		} else {
			node.PresentationRole = "DEFINITION"
		}
	}
	if len(node.Children) > 0 {
		node.ChildrenState = "COMPLETE"
	} else {
		node.ChildrenState = "EMPTY"
	}
	for index := range node.Children {
		annotateStructure(&node.Children[index], ownerDocumentID, bodyID)
	}
}

func bindStructureVariants(root *DocumentStructureNode, variants []ContextVariantSnapshot) {
	byOccurrence := make(map[string]ContextVariantSnapshot, len(variants))
	for _, variant := range variants {
		byOccurrence[variant.OwningInstancePath.Canonical] = variant
	}
	var visit func(*DocumentStructureNode)
	visit = func(node *DocumentStructureNode) {
		if node.InstancePath != nil {
			if variant, exists := byOccurrence[node.InstancePath.Canonical]; exists {
				node.ContextVariantKey = variant.VariantKey
				if variant.Status != "READY" {
					node.GeometryKey = ""
					if node.Kind == "BODY" || node.Kind == "INSTANCE" {
						node.EvaluationStatus = "FAILED"
					}
				}
				if node.Kind == "BODY" && variant.Status == "READY" {
					for _, body := range variant.Bodies {
						if body.ID == node.BodyID {
							node.GeometryKey = body.GeometryKey
							break
						}
					}
				}
				if node.Snapshot != nil {
					node.Snapshot.ContextVariantKey = node.ContextVariantKey
					node.Snapshot.GeometryKey = node.GeometryKey
				}
			}
		}
		for index := range node.Children {
			visit(&node.Children[index])
		}
	}
	visit(root)
}

// Follow subscriptions come from Product reference edges at current Heads,
// independent of which structure-tree branches the client has opened.
func (service *Service) followedProductDocuments(ctx context.Context, root ProductModel) ([]string, []string, error) {
	result := map[string]bool{}
	visited := map[string]bool{}
	productIDs := []string{}
	var visitParameters func(PartModel, int) error
	visitParameters = func(model PartModel, depth int) error {
		if depth > 32 || len(result) > 4096 {
			return fmt.Errorf("%w: parameter subscription graph budget exceeded", ErrValidation)
		}
		for _, source := range partUpdateSources(model) {
			id := source.documentID
			result[id] = true
			if visited[id] {
				continue
			}
			visited[id] = true
			var kind string
			var raw []byte
			err := service.database.QueryRow(ctx, `SELECT d.document_type,v.model_json FROM occccad.documents d JOIN occccad.document_versions v ON v.id=d.head_version_id WHERE d.id=$1 AND d.deleted_at IS NULL`, id).Scan(&kind, &raw)
			if errors.Is(err, database.ErrNoRows) {
				continue
			}
			if err != nil {
				return err
			}
			if kind == "PART" {
				var child PartModel
				if err = json.Unmarshal(raw, &child); err != nil {
					return err
				}
				if err = visitParameters(child, depth+1); err != nil {
					return err
				}
			}
		}
		return nil
	}
	var visit func(ProductModel, int) error
	visit = func(model ProductModel, depth int) error {
		if depth > 32 {
			return fmt.Errorf("%w: Product reference nesting exceeds 32", ErrValidation)
		}
		for _, instance := range model.Instances {
			if instance.ReferenceMode == "PINNED" {
				continue
			}
			id := instance.ReferencedDocumentID
			result[id] = true
			if visited[id] {
				continue
			}
			visited[id] = true
			var documentType string
			var raw []byte
			err := service.database.QueryRow(ctx, `SELECT d.document_type,v.model_json FROM occccad.documents d
				JOIN occccad.document_versions v ON v.id=d.head_version_id
				WHERE d.id=$1 AND d.deleted_at IS NULL`, id).Scan(&documentType, &raw)
			if errors.Is(err, database.ErrNoRows) {
				// Keep the reference in the subscription projection. The accepted
				// revision remains inspectable even if its source is now unavailable.
				continue
			}
			if err != nil {
				return err
			}
			if documentType != "PRODUCT" {
				if documentType == "PART" {
					var child PartModel
					if err = json.Unmarshal(raw, &child); err != nil {
						return err
					}
					if err = visitParameters(child, 0); err != nil {
						return err
					}
				}
				continue
			}
			var child ProductModel
			if err := json.Unmarshal(raw, &child); err != nil {
				return err
			}
			if err := visit(child, depth+1); err != nil {
				return err
			}
			productIDs = append(productIDs, id)
		}
		return nil
	}
	if err := visit(root, 0); err != nil {
		return nil, nil, err
	}
	ids := make([]string, 0, len(result))
	for id := range result {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	return ids, productIDs, nil
}

func assemblyConstraintStructureCapabilities(constraint AssemblyConstraint, status modelcore.AssemblyConstraintEvaluationStatus) []string {
	capabilities := []string{"EDIT", "DELETE", "SUPPRESS"}
	if constraint.Suppressed {
		capabilities = append(capabilities, "ACTIVATE")
	} else {
		capabilities = append(capabilities, "DEACTIVATE")
	}
	capabilities = append(capabilities, "REFRESH")
	if !constraint.Suppressed && status == modelcore.AssemblyConstraintNotUpdated {
		capabilities = append(capabilities, "UPDATE")
	}
	return capabilities
}

func (service *Service) resolveProduct(
	ctx context.Context, versionID string, parent InstancePose, path string, instancePath InstancePath, treePath string, visiting map[string]bool,
	artifacts map[string]Artifact, output *[]ResolvedInstance, constraintScopes *[]ConstraintDisplayScope,
	rules ...occurrenceAppearanceRule,
) error {
	var documentID, documentType, name string
	var modelJSON []byte
	if err := service.database.QueryRow(ctx, `
		SELECT d.id::text,d.document_type,d.name,v.model_json
		FROM occccad.document_versions v JOIN occccad.documents d ON d.id=v.document_id
		WHERE v.id=$1`, versionID).Scan(&documentID, &documentType, &name, &modelJSON); err != nil {
		return err
	}
	if draft, ok := ctx.Value(propertyPreviewSnapshotKey{}).(propertyPreviewSnapshot); ok && draft.Revision == versionID {
		modelJSON = draft.Model
	}
	if visiting[documentID] {
		return fmt.Errorf("product reference cycle detected at %s", name)
	}
	if documentType == "PART" {
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return err
		}
		normalizePartModel(&model)
		if err := service.captureReferenceDisplayScope(ctx, documentID, versionID, instancePath, parent, model, artifacts, rules); err != nil {
			return err
		}
		if capture, ok := ctx.Value(occurrenceRulesKey{}).(map[string][]occurrenceAppearanceRule); ok {
			capture[instancePath.Canonical] = append([]occurrenceAppearanceRule(nil), rules...)
		}
		for _, body := range model.Bodies {
			key := body.GeometryKey
			if key == "" || body.Consumed {
				continue
			}
			if _, exists := artifacts[key]; !exists {
				artifact, err := service.loadArtifact(ctx, key)
				if err != nil {
					return err
				}
				artifact.BodyID = body.ID
				artifacts[key] = artifact
			}
			appearance, err := service.bodyAppearanceWithDefaults(ctx, body, model.DefaultAppearance)
			if err != nil {
				return err
			}
			appearance, err = service.applyOccurrenceAppearance(ctx, documentID, body, appearance, instancePath.Canonical, rules)
			if err != nil {
				return err
			}
			if capture, ok := ctx.Value(occurrenceRulesKey{}).(map[string][]occurrenceAppearanceRule); ok {
				capture[instancePath.Canonical] = append([]occurrenceAppearanceRule(nil), rules...)
			}
			*output = append(*output, ResolvedInstance{
				Appearance: appearance,
				ID:         path + "/body:" + body.ID, Name: name, DocumentID: documentID,
				BodyID: body.ID, BodyVisible: body.Visible, OwnedSketchIDs: ownedSketchIDs(model, body.ID), GeometryKey: body.GeometryKey,
				Translation: parent.Translation, Rotation: parent.Rotation,
				OccurrencePath: instancePath.Canonical, InstancePath: instancePath, BodyTreeNodeID: treePath + "/body:" + body.ID,
			})
		}
		return nil
	}
	visiting[documentID] = true
	defer delete(visiting, documentID)
	var model ProductModel
	if err := json.Unmarshal(modelJSON, &model); err != nil {
		return err
	}
	if instancePath.Canonical != "" {
		*constraintScopes = append(*constraintScopes, ConstraintDisplayScope{DocumentID: documentID, VersionID: versionID, InstancePath: instancePath, TreeNodeID: treePath, Constraints: model.Constraints})
	}
	rules = occurrenceAppearanceRules(model, instancePath.Canonical, rules)
	for _, instance := range model.Instances {
		childPose := composeInstancePose(parent, InstancePose{Translation: instance.Translation, Rotation: normalizedInstanceRotation(instance.Rotation)})
		resolvedVersionID := instance.ReferencedVersionID
		childPath := appendInstancePath(instancePath, InstancePathSegment{
			OwnerDocumentID: documentID, OwnerVersionID: versionID, InstanceID: instance.ID,
			InstanceName: instance.Name, ReferencedDocumentID: instance.ReferencedDocumentID,
			ResolvedVersionID: resolvedVersionID,
		})
		childRules := append([]occurrenceAppearanceRule(nil), rules...)
		if instance.Color != "" || instance.Opacity != nil {
			childRules = append(childRules, occurrenceAppearanceRule{Path: childPath.Canonical, Imported: true, OwnerDepth: len(instancePath.Segments) + 1, Appearance: &SurfaceAppearance{GraphicProperties: instance.GraphicProperties, Color: instance.Color}})
		}
		if err := service.resolveProduct(ctx, resolvedVersionID, childPose,
			path+"/"+instance.ID,
			childPath,
			treePath+"/instance:"+instance.ID+"/reference", visiting, artifacts, output, constraintScopes, childRules...); err != nil {
			return err
		}
	}
	return nil
}

func composeInstancePose(parent, child InstancePose) InstancePose {
	rotate := func(q [4]float64, v [3]float64) [3]float64 {
		u := [3]float64{q[0], q[1], q[2]}
		dot := u[0]*v[0] + u[1]*v[1] + u[2]*v[2]
		cross := [3]float64{u[1]*v[2] - u[2]*v[1], u[2]*v[0] - u[0]*v[2], u[0]*v[1] - u[1]*v[0]}
		uu := u[0]*u[0] + u[1]*u[1] + u[2]*u[2]
		return [3]float64{2*dot*u[0] + (q[3]*q[3]-uu)*v[0] + 2*q[3]*cross[0], 2*dot*u[1] + (q[3]*q[3]-uu)*v[1] + 2*q[3]*cross[1], 2*dot*u[2] + (q[3]*q[3]-uu)*v[2] + 2*q[3]*cross[2]}
	}
	rotated := rotate(normalizedInstanceRotation(parent.Rotation), child.Translation)
	a, b := normalizedInstanceRotation(parent.Rotation), normalizedInstanceRotation(child.Rotation)
	return InstancePose{Translation: [3]float64{parent.Translation[0] + rotated[0], parent.Translation[1] + rotated[1], parent.Translation[2] + rotated[2]}, Rotation: [4]float64{
		a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1], a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0], a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3], a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2]}}
}

func positiveFinite(value float64) bool { return value > 0 && finite(value) }
func finite(value float64) bool         { return !math.IsNaN(value) && !math.IsInf(value, 0) }

func traceIDs(ctx context.Context) (any, any) {
	spanContext := trace.SpanContextFromContext(ctx)
	if !spanContext.IsValid() {
		return nil, nil
	}
	return spanContext.TraceID().String(), spanContext.SpanID().String()
}
