package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"time"

	workerv1 "github.com/occccad/occccad/gen/worker/v1"
	"github.com/occccad/occccad/internal/access"
	"github.com/occccad/occccad/internal/artifact"
	"github.com/occccad/occccad/internal/exchange"
	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/jobs"
	"github.com/occccad/occccad/internal/workspace"
	"golang.org/x/sync/errgroup"
	"golang.org/x/sync/semaphore"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func importConcurrency(raw string) int {
	value, err := strconv.Atoi(raw)
	if err != nil || value < 1 {
		return 4
	}
	return value
}

// Shared by every import in one Jobs process. Limits active work, not cached
// Router processes; the Router separately enforces its global process budget.
type importBudget struct {
	maximum int
	slots   *semaphore.Weighted
}

func newImportBudget(maximum int) *importBudget {
	return &importBudget{maximum: maximum, slots: semaphore.NewWeighted(int64(maximum))}
}
func (b *importBudget) run(ctx context.Context, operation func() error) error {
	if err := b.slots.Acquire(ctx, 1); err != nil {
		return err
	}
	defer b.slots.Release(1)
	return operation()
}
func retryableImportError(err error) bool {
	return !errors.Is(err, workspace.ErrValidation) && status.Code(err) != codes.InvalidArgument
}

// Only the import worker can declare a definition unrepresentable. Storage,
// integrity, transport and cancellation errors still fail the attempt.
func unsupportedImportDisplay(err error) string {
	var rpcFailure interface{ GRPCStatus() *status.Status }
	if !errors.As(err, &rpcFailure) {
		return ""
	}
	failure := rpcFailure.GRPCStatus()
	if failure.Code() == codes.FailedPrecondition {
		detail, ok := strings.CutPrefix(failure.Message(), "EXCHANGE_UNSUPPORTED_GEOMETRY:")
		if ok {
			return detail
		}
	}
	return ""
}

// Import phases are explicit and counts are persisted after actual completion.
// Mutex orders progress writes without serializing component computation.
func (h handler) importProgress(ctx context.Context, job jobs.Job, phase string, start, end, total int) func() error {
	var mu sync.Mutex
	completed := 0
	return func() error {
		mu.Lock()
		defer mu.Unlock()
		completed++
		return h.queue.UpdateProgressDetail(ctx, job.ID, h.workerID, start+(end-start)*completed/total, &jobs.ProgressDetail{Phase: phase, Completed: completed, Total: total})
	}
}

func (h handler) executeImport(ctx context.Context, job jobs.Job, fileName, folderID, format, requestID, recoveryDefinition string) error {
	started := time.Now()
	if job.InputObjectID == nil {
		return errors.New("exchange import has no source object")
	}
	if folderID != "" {
		if _, err := h.access.RequireFolder(ctx, folderID, job.RequestedBy, access.RoleEditor); err != nil {
			return fmt.Errorf("import destination access changed: %w", err)
		}
	}
	var recovery *workspace.CommandBaseline
	if recoveryDefinition != "" {
		if job.DocumentID == nil || job.VersionID == nil {
			return errors.New("missing recovery target")
		}
		if _, err := h.access.RequireDocument(ctx, *job.DocumentID, job.RequestedBy, access.RoleEditor); err != nil {
			return err
		}
		baseline, err := h.workspace.ReadModelSnapshot(ctx, *job.DocumentID, *job.VersionID)
		if err != nil {
			return err
		}
		recovery = &baseline.CommandBaseline
	}
	source, err := h.artifacts.Get(ctx, *job.InputObjectID)
	if err != nil {
		return err
	}
	format = strings.ToUpper(format)
	phaseStarted := time.Now()
	if err := h.queue.UpdateProgressDetail(ctx, job.ID, h.workerID, 5, &jobs.ProgressDetail{Phase: "PREPARING"}); err != nil {
		return err
	}
	ref := geometry.ArtifactReference{Backend: source.Backend, ObjectKey: source.Key, SHA256: source.SHA256, Size: source.Size, ContentType: source.ContentType}
	budget := h.importBudget
	if budget == nil {
		return errors.New("import scheduler is not configured")
	}
	if err := budget.slots.Acquire(ctx, 1); err != nil {
		return err
	}
	inspection, err := h.geometry.PrepareExchange(ctx, requestID+"/prepare", format, ref, artifact.StagingKey(job.ID, "components"), recoveryDefinition)
	budget.slots.Release(1)
	if err != nil {
		return err
	}
	if err := workspace.ValidateImportGraph(inspection); err != nil {
		return err
	}
	if inspection.KernelVersion == "" {
		return errors.New("exchange preparation did not identify its kernel version")
	}
	report := &exchange.Report{SchemaVersion: 1, SourceSHA256: source.SHA256, SourceSchema: inspection.SourceSchema, KernelVersion: inspection.KernelVersion, Definitions: len(inspection.Definitions), TimingsMS: map[string]float64{}}
	for _, warning := range inspection.Warnings {
		report.Warnings = append(report.Warnings, exchange.Warning{Code: warning.Code, Message: exchange.WarningMessage(warning.Code, warning.Message), Detail: warning.Message, DefinitionID: warning.DefinitionId, Count: warning.Count})
	}
	components := []*workerv1.ExchangeDefinition{}
	for _, def := range inspection.Definitions {
		if def.Kind == "PART" && (recoveryDefinition == "" || def.Id == recoveryDefinition) {
			components = append(components, def)
			if def.Empty {
				report.EmptyParts++
			}
		}
	}
	count := len(components)
	if recovery != nil {
		if count != 1 || components[0].Empty {
			return fmt.Errorf("%w: 源零件没有可恢复的精确几何", workspace.ErrValidation)
		}
		report.Definitions = 1
		report.Warnings = nil
		for _, w := range inspection.Warnings {
			if w.DefinitionId == recoveryDefinition {
				report.Warnings = append(report.Warnings, exchange.Warning{Code: w.Code, Message: exchange.WarningMessage(w.Code, w.Message), DefinitionID: w.DefinitionId, Detail: w.Message, Count: w.Count})
			}
		}
	}
	report.TimingsMS["prepare"] = float64(time.Since(phaseStarted).Microseconds()) / 1000
	slog.Info("exchange preparation completed", "job_id", job.ID, "components", count, "concurrency_limit", min(count, budget.maximum), "duration_ms", time.Since(phaseStarted).Milliseconds())
	phaseStarted = time.Now()
	if count == 0 {
		if err := h.queue.UpdateProgressDetail(ctx, job.ID, h.workerID, 70, &jobs.ProgressDetail{Phase: "CREATING_PARTS", Total: 1}); err != nil {
			return err
		}
		view, err := h.workspace.CommitImportedEmptyPart(ctx, job.RequestedBy, folderID, requestID+"/empty", exchange.ImportedDocumentName(fileName), fileName)
		if err != nil {
			return err
		}
		report.EmptyParts = 1
		report.Warnings = append(report.Warnings, exchange.Warning{Code: "EXCHANGE_EMPTY_PART", Message: exchange.WarningMessage("EXCHANGE_EMPTY_PART", ""), Count: 1, DocumentID: view.Document.ID, PartName: view.Document.Name})
		report.TimingsMS["total"] = float64(time.Since(started).Microseconds()) / 1000
		return h.queue.SucceedImport(ctx, job.ID, h.workerID, view.Document.ID, report)
	}
	if err := h.queue.UpdateProgressDetail(ctx, job.ID, h.workerID, 15, &jobs.ProgressDetail{Phase: "EVALUATING", Total: count}); err != nil {
		return err
	}
	type imported struct {
		warnings   []exchange.Warning
		elements   []workspace.ImportElement
		key        string
		evaluation *workerv1.EvaluatePartResponse
		skipped    string
	}
	results := make([]imported, count)
	group, groupContext := errgroup.WithContext(ctx)
	group.SetLimit(min(count, budget.maximum))
	evaluated := h.importProgress(groupContext, job, "EVALUATING", 15, 65, count)
	for index, component := range components {
		group.Go(func() error {
			return budget.run(groupContext, func() error {
				if err := groupContext.Err(); err != nil {
					return err
				}
				if component.Empty {
					return evaluated()
				}
				evaluateMember := func(snapshotRef *workerv1.ArtifactReference, member int) (imported, error) {
					if snapshotRef.GetObjectKey() == "" {
						return imported{}, errors.New("worker did not prepare definition-local import snapshots")
					}
					snapshot, err := h.artifacts.Adopt(groupContext, artifact.KindBREP, "application/vnd.opencascade.brep", snapshotRef.GetObjectKey())
					if err != nil {
						return imported{}, err
					}
					if snapshot.SHA256 != snapshotRef.GetSha256() || snapshot.Size != int64(snapshotRef.GetSizeBytes()) {
						return imported{}, errors.New("prepared component integrity mismatch")
					}
					input := geometry.ArtifactReference{Backend: snapshot.Backend, ObjectKey: snapshot.Key, SHA256: snapshot.SHA256, Size: snapshot.Size, ContentType: snapshot.ContentType}
					digest := sha256.Sum256([]byte("exchange-xde-local-v4-trimmed-face-refinement\x00" + inspection.KernelVersion + "\x00" + source.SHA256 + "/" + component.Id + "/" + snapshot.SHA256))
					key := "sha256:" + hex.EncodeToString(digest[:])
					available, err := h.workspace.ReusableImportGeometry(groupContext, key, snapshot.SHA256)
					if err != nil {
						return imported{}, err
					}
					if available {
						return imported{key: key}, nil
					}
					prefix := fmt.Sprintf("%s/component-%d/member-%d", job.ID, index+1, member)
					evaluation, err := h.geometry.ImportExchange(groupContext, requestID+fmt.Sprintf("/component/%d/member/%d", index+1, member), key, "BREP", input, "", artifact.StagingKey(prefix, "shape.brep"), artifact.StagingKey(prefix, "mesh.glb"))
					if err != nil {
						if detail := unsupportedImportDisplay(err); detail != "" {
							if recovery != nil {
								return imported{}, fmt.Errorf("%w: 零件仍未通过显示检查：%s", workspace.ErrValidation, detail)
							}
							return imported{skipped: detail}, nil
						}
						return imported{}, fmt.Errorf("component %d (%s): %w", index+1, component.Name, err)
					}
					if evaluation.GetTopology().GetFaceCount()+evaluation.GetTopology().GetEdgeCount()+evaluation.GetTopology().GetVertexCount() == 0 {
						return imported{}, fmt.Errorf("%w: prepared definition has no geometry", workspace.ErrValidation)
					}
					return imported{key: key, evaluation: evaluation}, nil
				}
				if len(component.PreparedElements) == 0 {
					result, err := evaluateMember(component.Brep, 0)
					if err != nil {
						return err
					}
					results[index] = result
				} else {
					for i, member := range component.PreparedElements {
						item, err := evaluateMember(member.Brep, i)
						if err != nil {
							return err
						}
						if item.skipped != "" {
							results[index].warnings = append(results[index].warnings, exchange.Warning{Code: "EXCHANGE_UNSUPPORTED_GEOMETRY", Message: exchange.WarningMessage("EXCHANGE_UNSUPPORTED_GEOMETRY", ""), DefinitionID: component.Id, Detail: member.Name + ": " + item.skipped, Count: 1})
							continue
						}
						if len(results[index].elements) == 0 {
							results[index].key = item.key
							results[index].evaluation = item.evaluation
						}
						itemSource := &workspace.ImportSource{Visible: member.Visible, ObjectID: source.ID, SHA256: source.SHA256, Format: format, DefinitionID: component.Id, Appearance: member.Appearance, AppearanceBRepSHA256: member.GetBrep().GetSha256()}
						results[index].elements = append(results[index].elements, workspace.ImportElement{Name: member.Name, GeometryKey: item.key, Evaluation: item.evaluation, Source: itemSource})
					}
					if len(results[index].elements) == 0 {
						results[index].skipped = "No independently displayable elements"
					}
				}
				return evaluated()
			})
		})
	}
	if err := group.Wait(); err != nil {
		return err
	}
	report.TimingsMS["evaluate"] = float64(time.Since(phaseStarted).Microseconds()) / 1000
	slog.Info("exchange component evaluation completed", "job_id", job.ID, "components", count, "concurrency_limit", min(count, budget.maximum), "duration_ms", time.Since(phaseStarted).Milliseconds())
	phaseStarted = time.Now()
	// Preserve the existing cancellation boundary before any document is created.
	if err := h.queue.UpdateProgressDetail(ctx, job.ID, h.workerID, 70, &jobs.ProgressDetail{Phase: "CREATING_PARTS", Total: count}); err != nil {
		return err
	}
	for i, result := range results {
		report.Warnings = append(report.Warnings, result.warnings...)
		if result.skipped != "" {
			report.EmptyParts++
			report.Warnings = append(report.Warnings, exchange.Warning{
				Code: "EXCHANGE_COMPONENT_DISPLAY_UNSUPPORTED", Message: exchange.WarningMessage("EXCHANGE_COMPONENT_DISPLAY_UNSUPPORTED", ""),
				DefinitionID: components[i].Id, Detail: components[i].Name + ": " + result.skipped, Count: 1,
			})
		}
	}
	parts := make([]workspace.DocumentView, count)
	baseName := exchange.ImportedDocumentName(fileName)
	group, groupContext = errgroup.WithContext(ctx)
	group.SetLimit(min(count, budget.maximum))
	committed := h.importProgress(groupContext, job, "CREATING_PARTS", 70, 94, count)
	for index, result := range results {
		group.Go(func() error {
			return budget.run(groupContext, func() error {
				if err := groupContext.Err(); err != nil {
					return err
				}
				name := components[index].Name
				if strings.TrimSpace(name) == "" {
					name = baseName
				}
				var view workspace.DocumentView
				var err error
				sourceDefinition := &workspace.ImportSource{Elements: result.elements, Visible: components[index].Visible, ObjectID: source.ID, SHA256: source.SHA256, Format: format, DefinitionID: components[index].Id, Appearance: components[index].Appearance, AppearanceBRepSHA256: components[index].GetBrep().GetSha256()}
				if recovery != nil {
					view, err = h.workspace.RecoverImportedPart(groupContext, job.RequestedBy, *job.DocumentID, requestID, fileName, format, result.key, result.evaluation, sourceDefinition, recovery)
				} else if components[index].Empty || result.skipped != "" {
					view, err = h.workspace.CommitImportedEmptyPart(groupContext, job.RequestedBy, folderID, requestID+"/definition/"+components[index].Id, name, fileName)
				} else {
					view, err = h.workspace.CommitImportedPart(groupContext, job.RequestedBy, folderID, requestID+"/definition/"+components[index].Id, name, fileName, format, result.key, result.evaluation, sourceDefinition)
				}
				if err != nil {
					return err
				}
				// Product construction needs identity, not another copy of each mesh.
				parts[index] = workspace.DocumentView{Document: view.Document}
				results[index].evaluation = nil
				if err := h.enqueuePreview(groupContext, job.RequestedBy, view); err != nil {
					slog.Warn("enqueue imported document preview", "job_id", job.ID, "error", err)
				}
				return committed()
			})
		})
	}
	if err := group.Wait(); err != nil {
		return err
	}
	slog.Info("exchange Part creation completed", "job_id", job.ID, "components", count, "concurrency_limit", min(count, budget.maximum), "duration_ms", time.Since(phaseStarted).Milliseconds())
	report.TimingsMS["createParts"] = float64(time.Since(phaseStarted).Microseconds()) / 1000
	phaseStarted = time.Now()
	documents := map[string]workspace.DocumentView{}
	for i, def := range components {
		documents[def.Id] = parts[i]
	}
	if recovery != nil {
		bindWarningDocuments(report, documents)
		report.TimingsMS["total"] = float64(time.Since(started).Microseconds()) / 1000
		return h.queue.SucceedImport(ctx, job.ID, h.workerID, *job.DocumentID, report)
	}
	if err := h.queue.UpdateProgressDetail(ctx, job.ID, h.workerID, 95, &jobs.ProgressDetail{Phase: "ASSEMBLING", Completed: count, Total: count}); err != nil {
		return err
	}
	root, err := h.workspace.CommitImportedGraph(ctx, job.RequestedBy, folderID, requestID, baseName, inspection, documents)
	if err != nil {
		return err
	}
	if err := h.enqueuePreview(ctx, job.RequestedBy, root); err != nil {
		slog.Warn("enqueue imported Product preview", "job_id", job.ID, "error", err)
	}

	slog.Info("exchange assembly completed", "job_id", job.ID, "components", count, "concurrency_limit", min(count, budget.maximum), "duration_ms", time.Since(phaseStarted).Milliseconds())
	report.TimingsMS["assemble"] = float64(time.Since(phaseStarted).Microseconds()) / 1000
	report.TimingsMS["total"] = float64(time.Since(started).Microseconds()) / 1000
	bindWarningDocuments(report, documents)
	return h.queue.SucceedImport(ctx, job.ID, h.workerID, root.Document.ID, report)
}

func bindWarningDocuments(report *exchange.Report, documents map[string]workspace.DocumentView) {
	for i := range report.Warnings {
		w := &report.Warnings[i]
		if view, ok := documents[w.DefinitionID]; ok {
			w.DocumentID = view.Document.ID
			if view.Document.Type == "PART" {
				w.PartName = view.Document.Name
			}
		}
	}
}
