package workspace

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/occccad/occccad/internal/modelcore"
	"strings"
)

func evaluatePartHistory(ctx context.Context, service *Service, input historyCommit, revisionID string) (documentEvaluationResult, error) {
	modelHash := canonicalModelHash(input.modelJSON)
	revisionState, evaluationStatus := "READY", "SUCCEEDED"
	var graph *modelcore.DependencyGraph
	var manifest modelcore.EvaluationManifest
	var err error
	failure := func() error {
		var model PartModel
		if err = json.Unmarshal(input.modelJSON, &model); err != nil {
			return err
		}
		normalizePartModel(&model)
		var previous PartModel
		var beforePartJSON, priorJSON []byte
		if err = service.database.QueryRow(ctx, `SELECT model_json,evaluation_manifest FROM occccad.document_versions WHERE id=$1`, input.headRevision).Scan(&beforePartJSON, &priorJSON); err != nil {
			return err
		}
		if err = json.Unmarshal(beforePartJSON, &previous); err != nil {
			return err
		}
		normalizePartModel(&previous)
		var prior *modelcore.EvaluationManifest
		if len(priorJSON) > 0 {
			if err = json.Unmarshal(priorJSON, &prior); err != nil {
				return err
			}
		}
		// Display compensation uses the same frozen geometry as a display command.
		// No parameter/publication preparation or solid evaluation is necessary.
		displayOnly := len(input.changes.Changes) > 0
		propertiesOnly := displayPropertiesOnly(input.changes) || measurementsOnly(input.changes) || derivedOnly(input.changes) || geometricalSetChangesOnly(input.changes)
		if partConsumesMeasurementOutputs(model) && derivedOnly(input.changes) {
			propertiesOnly = false
		}
		for _, change := range input.changes.Changes {
			if !strings.HasPrefix(change.Target.SlotID, "display.") && change.Target.SlotID != "body.appearance" {
				displayOnly = false
				break
			}
		}
		if !displayOnly && !propertiesOnly {
			if err = resolveRuntimeParameters(ctx, &model); err != nil {
				return err
			}
			// Compensation has the same dependency boundary as a forward
			// command. Re-resolving an unchanged support against a newly built
			// display variant would rewrite sketch.model after its history
			// digest was checked, making the next Undo conflict.
			if len(model.ContextInputs) == 0 {
				ctx, err = preparePartExecution(ctx, previous, model, prior, input.changes.ImpactSeeds)
				if err != nil {
					return err
				}
			}
			if err = service.resolveAndSolveSketches(ctx, input.documentID, input.requestID, &model); err != nil {
				return err
			}
			if err = service.resolvePartPublications(ctx, input.documentID, input.requestID, revisionID, &model); err != nil {
				return err
			}
		}
		if displayOnly || propertiesOnly {
			if partHasFailedFeature(model) {
				revisionState, evaluationStatus = "FAILED", "FAILED"
			}
		} else {
			err = service.evaluatePartBodies(ctx, input.requestID, &model)
			var failed *solidEvaluationFailure
			if errors.As(err, &failed) {
				revisionState, evaluationStatus = "FAILED", "FAILED"
				err = nil
			}
		}
		if err == nil {
			if partHasFailedFeature(model) {
				revisionState, evaluationStatus = "FAILED", "FAILED"
			}
			if onlySuppressionFailures(model) {
				revisionState, evaluationStatus = "READY", "SUCCEEDED"
			}
			retainFailedBodyDisplay(&model, previous, input.headRevision)
			refreshPartMeasurementCurrency(&model)
			if err := syncMeasurementParameters(&model.Parameters, model.Measurements); err != nil {
				return err
			}
			if _, err := resolveParameterDefinitions(model.Parameters); err != nil {
				return err
			}
			refreshPartParameterPublications(&model, revisionID)
			clearMeasurementProjection(model.Measurements)
			input.modelJSON, _ = json.Marshal(model)
			modelHash = canonicalModelHash(input.modelJSON)
			graph, manifest, err = buildPartEvaluation(model, revisionID, modelHash, input.changes.ImpactSeeds, prior)
			attachEvaluationRuntime(ctx, &manifest)
		}
		return err
	}()
	return documentEvaluationResult{nextJSON: input.modelJSON, modelHash: modelHash, graph: graph, manifest: manifest, changes: input.changes, revisionState: revisionState, evaluationStatus: evaluationStatus}, failure
}
func evaluateProductHistory(ctx context.Context, service *Service, input historyCommit, revisionID string) (documentEvaluationResult, error) {
	modelHash := canonicalModelHash(input.modelJSON)
	revisionState, evaluationStatus := "READY", "SUCCEEDED"
	var graph *modelcore.DependencyGraph
	var manifest modelcore.EvaluationManifest
	var err error
	failure := func() error {
		var model ProductModel
		if err = json.Unmarshal(input.modelJSON, &model); err == nil {
			if err = resolveProductParameters(&model, revisionID); err != nil {
				return err
			}
			var before json.RawMessage
			if err = service.database.QueryRow(ctx, `SELECT model_json FROM occccad.document_versions WHERE id=$1`, input.headRevision).Scan(&before); err != nil {
				return err
			}
			var previous ProductModel
			if err = json.Unmarshal(before, &previous); err != nil {
				return err
			}
			if !productParameterChangesOnly(model, input.changes) && !displayPropertiesOnly(input.changes) && !measurementsOnly(input.changes) && !derivedOnly(input.changes) && !constraintVisibilityOnlyHistory(previous, model, input.changes) && !kinematicsOnlyHistory(previous, model, input.changes) && !spatialOnlyHistory(previous, model, input.changes) {
				if err = service.verifyAssemblyHistory(ctx, input.documentID, revisionID, input.requestID, model); err != nil {
					return err
				}
			}
			input.changes = appendAssemblyEvaluationChanges(input.changes, previous, model)
			if !displayPropertiesOnly(input.changes) && !measurementsOnly(input.changes) && !derivedOnly(input.changes) {
				service.resolveProductPublications(ctx, &model)
			}
			if err := service.refreshProductMeasurementParameters(ctx, input.documentID, input.headRevision, revisionID, &model); err != nil {
				return err
			}
			clearMeasurementProjection(model.Measurements)
			input.modelJSON, err = json.Marshal(model)
			if err != nil {
				return err
			}
			input.changes, err = reconcilePersistedChanges("PRODUCT", before, input.modelJSON, input.changes)
			if err != nil {
				return err
			}
			modelHash = canonicalModelHash(input.modelJSON)
			graph, manifest, err = buildProductEvaluation(model, revisionID, modelHash, input.changes.ImpactSeeds, nil)
		}
		return err
	}()
	return documentEvaluationResult{nextJSON: input.modelJSON, modelHash: modelHash, graph: graph, manifest: manifest, changes: input.changes, revisionState: revisionState, evaluationStatus: evaluationStatus}, failure
}
