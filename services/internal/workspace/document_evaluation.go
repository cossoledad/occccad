package workspace

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
	perf "github.com/occccad/occccad/internal/performance"
)

type documentEvaluationInput struct {
	documentID, revisionID string
	prepared               preparedDomainMutation
	request                CommandRequest
	candidate              interactionCandidate
	promoted               bool
	nextJSON               json.RawMessage
	changes                modelcore.ChangeSet
	diagnostic             *OperationDiagnostic
}
type documentEvaluationResult struct {
	nextJSON                        json.RawMessage
	modelHash                       string
	graph                           *modelcore.DependencyGraph
	manifest                        modelcore.EvaluationManifest
	changes                         modelcore.ChangeSet
	revisionState, evaluationStatus string
	diagnosticModel                 *PartModel
}

func evaluatePartDocument(ctx context.Context, service *Service, input documentEvaluationInput) (result documentEvaluationResult, err error) {
	documentID, revisionID, prepared, promoted, nextJSON, changes, diagnostic := input.documentID, input.revisionID, input.prepared, input.promoted, input.nextJSON, input.changes, input.diagnostic
	var modelHash string
	var graph *modelcore.DependencyGraph
	var manifest modelcore.EvaluationManifest
	var diagnosticModel *PartModel
	revisionState, evaluationStatus := "READY", "SUCCEEDED"
	err = func() error {
		var model PartModel
		beforeModel := *prepared.basePart
		if err := json.Unmarshal(nextJSON, &model); err != nil {
			return err
		}
		// A suppression candidate records the dependency impact and may have no tip.
		// Measurement consumers also require full evaluation at acceptance.
		if prepared.command.TypeURI == typeSetFeatureSuppression || partConsumesMeasurementOutputs(model) {
			promoted = false
		}
		for i := range model.ContextInputs {
			if model.ContextInputs[i].Target.Kind != "SKETCH_EXTERNAL_GEOMETRY" {
				if err := captureContextInputDefault(model, &model.ContextInputs[i]); err != nil {
					return err
				}
			}
		}
		diagnosticModel = &model
		for _, f := range model.Features {
			if err := qualifyGeometryInputs(documentID, f); err != nil {
				return err
			}
		}
		if err := service.validateInsertionSource(ctx, documentID, prepared.headRevision, prepared.command, beforeModel, commandReadScope(input.request)); err != nil {
			return err
		}
		normalizePartModel(&model)
		normalizePartModel(&beforeModel)
		metadataOnly := isPartMetadataCommand(prepared.command)
		if (prepared.command.TypeURI == typeSetMeasurements || prepared.command.TypeURI == typeUpdateDerived) && partConsumesMeasurementOutputs(model) {
			metadataOnly = false
		}
		if !promoted && !metadataOnly {
			if err := resolveRuntimeParameters(ctx, &model); err != nil {
				return err
			}
			if prepared.contextRootID == "" {
				var err error
				ctx, err = preparePartExecution(ctx, beforeModel, model, prepared.priorManifest, changes.ImpactSeeds)
				if err != nil {
					return err
				}
			}
			diagnostic.stage("SKETCH_INPUTS")
			finishSolve := perf.Start(ctx, "support-resolve-sketch-solve")
			if err := service.resolveAndSolveSketches(ctx, documentID, prepared.requestID, &model); err != nil {
				finishSolve()
				return err
			}
			finishSolve()
			if err := service.protectInterruptedHoles(ctx, prepared.command, beforeModel, model, prepared.requestID); err != nil {
				return err
			}
		}
		if !metadataOnly {
			if err := resolveRuntimeParameters(ctx, &model); err != nil {
				return err
			}
			if promoted && prepared.contextRootID == "" {
				var err error
				ctx, err = preparePartExecution(ctx, beforeModel, model, prepared.priorManifest, changes.ImpactSeeds)
				if err != nil {
					return err
				}
			}
		}
		if err := rejectExplicitBrokenSupport(prepared.command, model); err != nil {
			return err
		}
		if err := service.rejectExplicitUnresolvedExternal(ctx, documentID, prepared.command, model); err != nil {
			return err
		}
		if !metadataOnly {
			if err := service.resolvePartPublications(ctx, documentID, prepared.requestID, revisionID, &model); err != nil {
				return err
			}
		}
		if err := rejectExplicitBrokenPublication(prepared.command, model); err != nil {
			return err
		}
		if !metadataOnly {
			changes = appendEvaluatedDatumChanges(appendEvaluatedSketchChanges(changes, beforeModel, model), beforeModel, model)
		}
		if metadataOnly {
			if partHasFailedFeature(model) {
				revisionState, evaluationStatus = "FAILED", "FAILED"
			}
			// Display metadata and readable names do not change geometry inputs.
			// Keep the frozen per-Body results without entering the evaluator.
			for i := range model.Bodies {
				for _, previous := range beforeModel.Bodies {
					if previous.ID == model.Bodies[i].ID {
						model.Bodies[i].GeometryKey = previous.GeometryKey
						break
					}
				}
			}
		} else {
			diagnostic.stage("GEOMETRY")
			// An explicit region or modifier edit must resolve all required inputs.
			// Upstream/parameter changes may still create inspectable FAILED
			// revisions; accepting such a revision is not a repair confirmation.
			if !promoted && prepared.command.TypeURI == typeEditFeature {
				var edit editFeaturePayload
				if err := json.Unmarshal(prepared.command.Payload, &edit); err != nil {
					return err
				}
				for _, feature := range model.Features {
					if feature.ID == edit.FeatureID && feature.Type == "LOFT" && !feature.Suppressed {
						if _, _, err := service.loftBoundaryInput(ctx, prepared.requestID+"/validate-loft-start", model, feature, feature.LoftStart); err != nil {
							return err
						}
						if _, _, err := service.loftBoundaryInput(ctx, prepared.requestID+"/validate-loft-end", model, feature, feature.LoftEnd); err != nil {
							return err
						}
					}
					if feature.ID == edit.FeatureID && feature.Type == "HOLE" && !feature.Suppressed {
						if _, err := service.holeInput(ctx, prepared.requestID, model, feature); err != nil {
							return err
						}
					}
					if feature.ID == edit.FeatureID && feature.Extent == "TO_PLANE" && !feature.Suppressed {
						if _, _, err := service.resolveReferencedPlane(ctx, prepared.requestID+"/validate-termination", model, feature.ID, feature.TerminationPlaneID, feature.TerminationPlane); err != nil {
							return err
						}
					}
					if feature.ID == edit.FeatureID && feature.Extent == "TO_SURFACE" && !feature.Suppressed {
						if _, _, err := service.resolveTerminationSurface(ctx, prepared.requestID+"/validate-termination", model, feature); err != nil {
							return err
						}
					}

					if feature.ID == edit.FeatureID && isSolidGenerator(feature.Type) && (feature.ThinWall != nil || feature.ProfileSelection != nil && feature.ProfileSelection.Mode == "REGIONS") && !feature.Suppressed {
						if _, _, err := service.featureProfileRegions(ctx, model, feature, prepared.requestID+"/validate-profile"); err != nil {
							return err
						}
					}
					if feature.ID == edit.FeatureID && isLocalModifier(feature.Type) && !feature.Suppressed {
						if _, err := service.modifierInput(ctx, prepared.requestID+"/validate-input", model, feature); err != nil {
							return featureInputStageError(model, feature.ID, err)
						}
						break
					}
				}
			}
			finishGeometry := perf.Start(ctx, "geometry-evaluate")
			if requiresOrderedEvaluation(prepared.command) {
				err = service.evaluateOrderedBodies(ctx, documentID, prepared.requestID, &model, orderMutationBlocker(prepared.command))
			} else {
				err = service.evaluatePartBodies(ctx, prepared.requestID, &model)
			}
			finishGeometry()
			if err != nil {
				// A Boolean definition edit is a result confirmation.
				// Its target chain must pass the same geometry gate as preview,
				// even for API clients that do not supply a preview token.
				// Editing an upstream tool still retains inspectable failures.
				if prepared.command.TypeURI == typeEditFeature {
					var edit editFeaturePayload
					if parseErr := json.Unmarshal(prepared.command.Payload, &edit); parseErr != nil {
						return parseErr
					}
					for _, feature := range model.Features {
						if feature.ID == edit.FeatureID && (feature.Type == "GEOMETRY" || isGeometryBodyFeature(feature.Type)) && feature.EvaluationStatus == "FAILED" {
							return err
						}
						if feature.ID != edit.FeatureID || feature.Type != "BOOLEAN" || feature.Suppressed {
							continue
						}
						for _, dependent := range model.Features {
							if dependent.BodyID == feature.BodyID && (dependent.EvaluationStatus == "FAILED" || dependent.EvaluationStatus == "BLOCKED") {
								return err
							}
						}
					}
				}
				var failed *solidEvaluationFailure
				if !errors.Is(err, ErrDerivedInputUpdateRequired) && (!errors.As(err, &failed) || (!inheritedSuppressionFailures(beforeModel, model) && !partObjectDeletionCommand(prepared.command.TypeURI, prepared.command.Payload) && prepared.command.TypeURI != typeEditFeature && prepared.command.TypeURI != typeSetFeatureSuppression && prepared.command.TypeURI != typeSetParameterLiteral && prepared.command.TypeURI != typeSetParameterExpression && prepared.command.TypeURI != typeEditParameter && prepared.command.TypeURI != typeEditSketch && prepared.command.TypeURI != typeEditDatum)) {
					return err
				}
				revisionState, evaluationStatus = "FAILED", "FAILED"
			}
		}
		if partHasFailedFeature(model) {
			revisionState, evaluationStatus = "FAILED", "FAILED"
		}
		if onlySuppressionFailures(model) {
			revisionState, evaluationStatus = "READY", "SUCCEEDED"
		}
		retainFailedBodyDisplay(&model, beforeModel, prepared.headRevision)
		if prepared.contextRootID != "" {
			projection := clonePartModel(model)
			if err := service.resolveVariantModel(ctx, documentID, prepared.contextKey, &projection, prepared.contextBindings); err != nil {
				return err
			}
			if requiresOrderedEvaluation(prepared.command) {
				err = service.evaluateOrderedBodies(ctx, documentID, prepared.requestID+"/accepted-context", &projection, orderMutationBlocker(prepared.command))
			} else {
				err = service.evaluatePartBodies(ctx, prepared.requestID+"/accepted-context", &projection)
			}
			if err != nil {
				return err
			}
		}
		refreshPartMeasurementCurrency(&model)
		if err := syncMeasurementParameters(&model.Parameters, model.Measurements); err != nil {
			return err
		}
		if _, err := resolveParameterDefinitions(model.Parameters); err != nil {
			return err
		}
		refreshPartParameterPublications(&model, revisionID)
		clearMeasurementProjection(model.Measurements)
		pruneRetiredReferences(&model)
		addPropertyChange(&changes, "part", "part.retired-references", beforeModel.RetiredReferences, model.RetiredReferences)
		finishManifest := perf.Start(ctx, "part-manifest")
		nextJSON, _ = json.Marshal(model)
		modelHash = canonicalModelHash(nextJSON)
		graph, manifest, err = buildPartEvaluation(model, revisionID, modelHash, changes.ImpactSeeds, prepared.priorManifest)
		attachEvaluationRuntime(ctx, &manifest)
		finishManifest()
		if err != nil {
			return err
		}
		return nil
	}()
	if diagnosticModel != nil && requiresOrderedEvaluation(prepared.command) {
		err = orderEvaluationError(*diagnosticModel, err, orderMutationBlocker(prepared.command))
	}
	return documentEvaluationResult{nextJSON, modelHash, graph, manifest, changes, revisionState, evaluationStatus, diagnosticModel}, err
}
func evaluateProductDocument(ctx context.Context, service *Service, input documentEvaluationInput) (result documentEvaluationResult, err error) {
	documentID, revisionID, prepared, request, candidate, promoted, nextJSON, changes := input.documentID, input.revisionID, input.prepared, input.request, input.candidate, input.promoted, input.nextJSON, input.changes
	modelHash := canonicalModelHash(nextJSON)
	var graph *modelcore.DependencyGraph
	var manifest modelcore.EvaluationManifest
	var diagnosticModel *PartModel
	revisionState, evaluationStatus := "READY", "SUCCEEDED"
	err = func() error {
		var model ProductModel
		if err := json.Unmarshal(nextJSON, &model); err != nil {
			return err
		}
		if err := resolveProductParameters(&model, revisionID); err != nil {
			return err
		}
		if len(model.ContextBindings) > 0 && prepared.command.TypeURI != typeSetSpatialAnalyses && prepared.command.TypeURI != typeSetMeasurements && prepared.command.TypeURI != typeUpdateDerived && prepared.command.TypeURI != typeReplaceInstance {
			if _, err := service.contextVariantsForProductModel(ctx, model); err != nil {
				return err
			}
		}
		if prepared.command.TypeURI == typeUpdateReferences {
			for index := range model.ContextBindings {
				model.ContextBindings[index].Accepted.RootProductRevisionID = revisionID
				if len(model.ContextBindings[index].SourceInstancePath.Segments) > 0 {
					model.ContextBindings[index].SourceInstancePath.Segments[0].OwnerVersionID = revisionID
				}
				if len(model.ContextBindings[index].OwningInstancePath.Segments) > 0 {
					model.ContextBindings[index].OwningInstancePath.Segments[0].OwnerVersionID = revisionID
				}
			}
		}
		if promoted && !assemblyConstraintUpdateCommand(prepared.command.TypeURI) && !publicationDefinitionOnly(prepared.command.TypeURI) && !productParameterChangesOnly(model, changes) && !candidate.definitionOnly && prepared.command.TypeURI != typeReplaceInstance && prepared.command.TypeURI != typeSetKinematics && prepared.command.TypeURI != typeSetSpatialAnalyses && prepared.command.TypeURI != typeSetMeasurements && prepared.command.TypeURI != typeUpdateDerived && (len(model.Constraints) > 0 || request.SessionID != "") {
			if err = service.promoteAssemblySolveManifest(ctx, documentID, revisionID, prepared.requestID, candidate.assemblyPreviewRequestID, canonicalModelHash(nextJSON)); err != nil {
				return err
			}
		}
		if assemblyConstraintUpdateCommand(prepared.command.TypeURI) {
			if err := service.evaluateAssemblyConstraintUpdate(ctx, documentID, revisionID, prepared.requestID, prepared.command, &model); err != nil {
				return err
			}
		}
		if publicationDefinitionOnly(prepared.command.TypeURI) {
			if err := service.refreshPublicationEditConsumers(ctx, &model); err != nil {
				return err
			}
		}
		if !promoted && !assemblyConstraintUpdateCommand(prepared.command.TypeURI) && !publicationDefinitionOnly(prepared.command.TypeURI) && !productParameterChangesOnly(model, changes) && prepared.command.TypeURI != typeReplaceInstance && prepared.command.TypeURI != typeOccurrenceVisibility && prepared.command.TypeURI != typeConstraintVisibility && prepared.command.TypeURI != typeSetKinematics && prepared.command.TypeURI != typeSetSpatialAnalyses && prepared.command.TypeURI != typeSetMeasurements && prepared.command.TypeURI != typeUpdateDerived && prepared.command.TypeURI != typeSetProductProperties {
			finishSolve := perf.Start(ctx, "assembly-solve")
			drivenInstanceID := ""
			var solveIntent *geometry.AssemblySolveIntent
			if prepared.command.TypeURI == typeMoveInstance {
				var payload moveInstancePayload
				_ = json.Unmarshal(prepared.command.Payload, &payload)
				drivenInstanceID = payload.InstanceID
			} else {
				solveIntent = assemblyConstraintSolveIntent(prepared.command, model)
			}
			if err = service.solveAssembly(ctx, documentID, revisionID, prepared.requestID, drivenInstanceID, solveIntent, &model, ""); err != nil {
				allowFailure := retainsAssemblyDefinition(prepared.command.TypeURI) || prepared.command.TypeURI == typeUpdateReferences
				if err = acceptAssemblyEvaluationFailure(&model, err, allowFailure); err != nil {
					finishSolve()
					return err
				}
			}
			finishSolve()
			if prepared.command.TypeURI == typeApplyMotionFrame || prepared.command.TypeURI == typeAdoptMechanismPose {
				var p motionApplyPayload
				_ = json.Unmarshal(prepared.command.Payload, &p)
				for _, v := range p.Model.Instances {
					i := slices.IndexFunc(model.Instances, func(n ProductInstance) bool { return n.ID == v.ID })
					if i < 0 || !conflictPoseClose(geometry.AssemblyPose{Translation: model.Instances[i].Translation, Rotation: model.Instances[i].Rotation}, geometry.AssemblyPose{Translation: v.Translation, Rotation: v.Rotation}, 1e-7, 1e-8) {
						return fmt.Errorf("%w: formal assembly evaluation changed selected motion frame", ErrValidation)
					}
				}
			}
		}
		var assignmentBefore ProductModel
		if assignmentMutation(request) {
			if err := json.Unmarshal(prepared.modelJSON, &assignmentBefore); err != nil {
				return err
			}
			if err := service.checkInputAssignmentCandidate(ctx, &model, assignmentBefore, request); err != nil {
				return err
			}
			changes, err = appendInputAssignmentChanges(prepared.modelJSON, model, changes)
			if err != nil {
				return err
			}
		}
		if !displayPropertiesOnly(changes) && !measurementsOnly(changes) && !derivedOnly(changes) {
			service.resolveProductPublications(ctx, &model)
		}
		if err := service.refreshProductMeasurementParameters(ctx, documentID, prepared.headRevision, revisionID, &model); err != nil {
			return err
		}
		clearMeasurementProjection(model.Measurements)
		nextJSON, _ = json.Marshal(model)
		modelHash = canonicalModelHash(nextJSON)

		var priorProduct ProductModel
		_ = json.Unmarshal(prepared.modelJSON, &priorProduct)
		changes = appendAssemblyEvaluationChanges(changes, priorProduct, model)
		graph, manifest, err = buildProductEvaluation(model, revisionID, modelHash, changes.ImpactSeeds, prepared.priorManifest)
		if err != nil {
			return err
		}
		return nil
	}()
	return documentEvaluationResult{nextJSON, modelHash, graph, manifest, changes, revisionState, evaluationStatus, diagnosticModel}, err
}
