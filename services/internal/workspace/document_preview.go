package workspace

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
	perf "github.com/occccad/occccad/internal/performance"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type documentPreviewInput struct {
	documentID     string
	prepared       preparedDomainMutation
	request        CommandRequest
	nextJSON       json.RawMessage
	previewChanges modelcore.ChangeSet
	diagnostic     *OperationDiagnostic
}

func previewPartDocument(ctx context.Context, service *Service, input documentPreviewInput) (CommandPreview, *PartModel, error) {
	if input.prepared.command.TypeURI == typeSetFeatureSuppression {
		return previewSuppression(ctx, service, input)
	}

	documentID, prepared, request, nextJSON, previewChanges, diagnostic := input.documentID, input.prepared, input.request, input.nextJSON, input.previewChanges, input.diagnostic
	var diagnosticModel *PartModel
	var err error
	result, failure := func() (CommandPreview, error) {

		var model PartModel
		finish := perf.Start(ctx, "preview-model-inputs")
		beforeModel := *prepared.basePart
		if err = json.Unmarshal(nextJSON, &model); err != nil {
			return CommandPreview{}, err
		}
		for _, binding := range prepared.contextBindings {
			if err := materializeContextBindingVariant(&model, binding); err != nil {
				return CommandPreview{}, err
			}
		}
		diagnosticModel = &model
		for _, f := range model.Features {
			if err := qualifyGeometryInputs(documentID, f); err != nil {
				return CommandPreview{}, err
			}
		}
		if err := service.validateInsertionSource(ctx, documentID, prepared.headRevision, prepared.command, beforeModel, commandReadScope(request)); err != nil {
			return CommandPreview{}, err
		}
		diagnostic.stage("PARAMETERS")
		normalizePartModel(&model)
		normalizePartModel(&beforeModel)
		finish()
		if err = resolveRuntimeParameters(ctx, &model); err != nil {
			return CommandPreview{}, err
		}
		if prepared.contextRootID == "" {
			ctx, err = preparePartExecution(ctx, beforeModel, model, prepared.priorManifest, previewChanges.ImpactSeeds)
			if err != nil {
				return CommandPreview{}, err
			}
		}
		diagnostic.stage("SKETCH_INPUTS")
		finishSolve := perf.Start(ctx, "support-resolve-sketch-solve")
		if err = service.resolveAndSolveSketches(ctx, documentID, "preview/"+prepared.requestID, &model); err != nil {
			finishSolve()
			return CommandPreview{}, err
		}
		finishSolve()
		if err := service.protectInterruptedHoles(ctx, prepared.command, beforeModel, model, "preview/"+prepared.requestID); err != nil {
			return CommandPreview{}, err
		}
		if err = resolveRuntimeParameters(ctx, &model); err != nil {
			return CommandPreview{}, err
		}
		if err := rejectExplicitBrokenSupport(prepared.command, model); err != nil {
			return CommandPreview{}, err
		}
		if err = service.rejectExplicitUnresolvedExternal(ctx, documentID, prepared.command, model); err != nil {
			return CommandPreview{}, err
		}
		if err = service.resolvePartPublications(ctx, documentID, "preview/"+prepared.requestID,
			prepared.headRevision, &model); err != nil {
			return CommandPreview{}, err
		}
		if err = rejectExplicitBrokenPublication(prepared.command, model); err != nil {
			return CommandPreview{}, err
		}
		finish = perf.Start(ctx, "preview-changes")
		previewChanges = appendEvaluatedDatumChanges(appendEvaluatedSketchChanges(previewChanges, beforeModel, model), beforeModel, model)
		// Candidates carry the write set and impact seeds. Promotion reconciles
		// values against the final evaluated Revision, including evaluator changes.
		if err := previewChanges.Finalize(); err != nil {
			return CommandPreview{}, err
		}
		finish()
		bodyID := previewBodyID(prepared.command.Payload, model)
		definition := previewFeature(prepared.command.Payload, model)
		var membership []SolidMemberChange
		var affected []FeaturePreviewIssue
		if prepared.command.TypeURI == typeEditSketch {
			if request.AnalyzeSketchPreview {
				var edit editSketchPayload
				if err := json.Unmarshal(prepared.command.Payload, &edit); err != nil {
					return CommandPreview{}, err
				}
				membership, affected = memberChanges(beforeModel, model, edit.SketchID)
				for _, consumer := range model.Features {
					if consumer.ThinWall != nil && consumer.ThinWall.Follow != "" && slices.ContainsFunc(affected, func(issue FeaturePreviewIssue) bool { return issue.FeatureID == consumer.ID }) {
						continue
					}
					if consumer.Suppressed || !slices.ContainsFunc(sketchProfileInputs(consumer), func(p SketchProfileInput) bool { return p.SketchID == edit.SketchID }) || !isSolidGenerator(consumer.Type) {
						continue
					}
					_, regions, _, resolveErr := service.generatorProfileRegions(ctx, model, consumer, "preview/"+prepared.requestID+"/profile/"+consumer.ID)
					if ctx.Err() != nil {
						return CommandPreview{}, ctx.Err()
					}
					if resolveErr != nil && !errors.Is(resolveErr, ErrValidation) {
						return CommandPreview{}, resolveErr
					}
					if resolveErr == nil && len(regions) == 0 {
						resolveErr = fmt.Errorf("profile has no closed regions")
					}
					if resolveErr != nil {
						affected = append(affected, FeaturePreviewIssue{FeatureID: consumer.ID, Name: consumer.Name, Diagnostic: resolveErr.Error()})
					}
				}
			}
		}
		scope, err := resolvePreviewScope(ctx, beforeModel, model, prepared.command, input.previewChanges.ImpactSeeds, definition, bodyID, affected)
		if err != nil {
			return CommandPreview{}, err
		}
		bodyID = scope.bodyID
		// If some consumers need repair, still return the other exact results.
		// An independent sketch or datum may have no material at all.
		if scope.definitionOnly {
			nextJSON, err = json.Marshal(model)
			if err != nil {
				return CommandPreview{}, err
			}
			previewID := newID("preview")
			service.interactionCandidates.put(interactionCandidate{contextKey: prepared.contextKey, id: previewID, documentID: documentID, actorID: prepared.actorID,
				headRevision: prepared.headRevision, headSequence: prepared.headSequence, commandType: prepared.command.TypeURI,
				payloadDigest: modelcore.ValueDigest(prepared.command.Payload), intentPayload: prepared.command.Payload, nextJSON: nextJSON, changes: previewChanges,
				expiresAt: time.Now().Add(interactionCandidateTTL)})
			return CommandPreview{PreviewID: previewID, BaseVersionID: prepared.headRevision, BaseSequence: prepared.headSequence, ModelHash: canonicalModelHash(nextJSON),
				ReferenceGeometry: datumPreviewReferences(prepared.command, model), ParameterCandidates: parameterPreviewCandidates(prepared.command, model),
				MemberChanges: membership, RepairRequired: scope.issues, SketchCandidates: service.sketchPreviewProjection(ctx, prepared.command, model, request.AnalyzeSketchPreview)}, nil
		}
		diagnostic.stage("GEOMETRY")
		finishGeometry := perf.Start(ctx, "geometry-evaluate")
		if partConsumesMeasurementOutputs(model) {
			graph, _, err := buildPartEvaluation(model, "", "", nil, nil)
			if err != nil {
				return CommandPreview{}, err
			}
			blocked := derivedBlockedFeatures(model, graph)
			for _, feature := range model.Features {
				if blocked[feature.ID] && ((bodyID != "" && feature.BodyID == bodyID) || slices.Contains(scope.otherBodies, feature.BodyID) || feature.ID == scope.geometryID || slices.Contains(scope.otherGeometry, feature.ID)) {
					return CommandPreview{}, fmt.Errorf("%w: update the source measurement before editing this dependent Body", ErrDerivedInputUpdateRequired)
				}
			}
		}
		var geometryKey string
		repairRequired := scope.issues
		geometryFeatureID := scope.geometryID
		if geometryFeatureID != "" {
			geometryKey, err = service.evaluateGeometricFeature(ctx, "preview/"+prepared.requestID, &model, geometryFeatureID)
		} else if requiresOrderedEvaluation(prepared.command) {
			err = service.evaluateOrderMutation(ctx, documentID, "preview/"+prepared.requestID, &model, beforeModel, prepared, input.previewChanges.ImpactSeeds)
			if i := bodyIndex(model, bodyID); i >= 0 {
				geometryKey = model.Bodies[i].GeometryKey
			}
		} else {
			geometryKey, err = service.evaluateBodyPrefix(ctx, "preview/"+prepared.requestID, model, bodyID, true)
			if err != nil && definition.MaterialScope == nil && prepared.command.TypeURI == typeEditFeature && (errors.Is(err, ErrValidation) || status.Code(err) == codes.InvalidArgument) {
				// A valid solid feature edit can remove a downstream role. Preview the exact target
				// stage and report the real blocker; commit still evaluates the full model.
				var payload editFeaturePayload
				if parseErr := json.Unmarshal(prepared.command.Payload, &payload); parseErr != nil {
					return CommandPreview{}, parseErr
				}
				matches := featureFailurePattern.FindAllStringSubmatch(err.Error(), -1)
				for i, f := range model.Features {
					if f.ID != payload.FeatureID || (!isBodyFeature(f.Type) || f.Type == "IMPORT_BODY") {
						continue
					}
					if len(matches) > 0 {
						for _, downstream := range model.Features[i+1:] {
							if downstream.ID != matches[len(matches)-1][1] {
								continue
							}
							prefix := model
							prefix.Features = append([]Feature(nil), model.Features[:i+1]...)
							var prefixErr error
							geometryKey, prefixErr = service.evaluateBodyPrefix(ctx, "preview/"+prepared.requestID+"/edited-stage", prefix, bodyID, true)
							if prefixErr == nil {
								repairRequired = append(repairRequired, FeaturePreviewIssue{FeatureID: downstream.ID, Name: downstream.Name, Diagnostic: err.Error()})
								err = nil
							} else {
								err = prefixErr
							}
							break
						}
					}
					break
				}
			}
		}
		finishGeometry()
		if err != nil {
			return CommandPreview{}, err
		}
		if err := service.validateContextInsertionPreview(ctx, documentID, prepared, request, input.nextJSON); err != nil {
			return CommandPreview{}, err
		}
		diagnostic.stage("ARTIFACT")
		finishArtifact := perf.Start(ctx, "artifact-load")
		artifact, err := service.loadArtifact(ctx, geometryKey)
		finishArtifact()
		if err != nil {
			return CommandPreview{}, err
		}
		artifact.BodyID = bodyID
		if geometryFeatureID != "" {
			artifact.Result = &modelcore.GeometryResultReference{FeatureID: geometryFeatureID, ResultID: "result"}
		}
		var splitResultArtifact *Artifact
		var outputArtifacts []*Artifact
		outputBodies := scope.otherBodies
		outputBodies, membership = scopePreview(beforeModel, model, definition, bodyID, outputBodies, membership)
		previousOutputs := map[string]bool{}
		for _, f := range beforeModel.Features {
			if definition.ID != "" && f.PatternParentID == definition.ID && !f.Suppressed {
				previousOutputs[f.ID] = true
			}
		}
		for _, f := range model.Features {
			if definition.ID != "" && f.PatternParentID == definition.ID && (!f.Suppressed || previousOutputs[f.ID]) {
				outputBodies = append(outputBodies, f.BodyID)
			}
		}
		var splitVisuals = map[string]bool{}
		if definition.Type == "SPLIT_BODY" && !definition.Suppressed {
			outputBodies = append(outputBodies, definition.SplitBodyID)
		}
		for _, id := range scope.otherGeometry {
			key, e := service.evaluateGeometricFeature(ctx, "preview/"+prepared.requestID+"/geometry/"+id, &model, id)
			if e != nil {
				return CommandPreview{}, e
			}
			output, e := service.loadArtifact(ctx, key)
			if e != nil {
				return CommandPreview{}, e
			}
			output.Result = &modelcore.GeometryResultReference{FeatureID: id, ResultID: "result"}
			output.RepresentationKind = "TRANSIENT_PREVIEW"
			outputArtifacts = append(outputArtifacts, &output)
			splitVisuals[output.Representations["VISUAL"].ObjectID] = true
		}
		seenBodies := map[string]bool{bodyID: true}
		for _, outputBody := range outputBodies {
			if seenBodies[outputBody] {
				continue
			}
			seenBodies[outputBody] = true
			index := bodyIndex(model, outputBody)
			if index < 0 {
				return CommandPreview{}, fmt.Errorf("%w: missing preview output Body", ErrValidation)
			}
			sibling := &model.Bodies[index]
			key := sibling.GeometryKey
			if !requiresOrderedEvaluation(prepared.command) || key == "" {
				key, err = service.evaluateBodyPrefix(ctx, "preview/"+prepared.requestID+"/sibling", model, sibling.ID, true)
				if err != nil {
					return CommandPreview{}, err
				}
			}
			output, e := service.loadArtifact(ctx, key)
			if e != nil {
				return CommandPreview{}, e
			}
			sibling.GeometryKey = key
			output.BodyID, output.RepresentationKind = sibling.ID, "TRANSIENT_PREVIEW"
			if definition.Type == "SPLIT_BODY" {
				splitResultArtifact = &output
			} else {
				outputArtifacts = append(outputArtifacts, &output)
			}
			splitVisuals[output.Representations["VISUAL"].ObjectID] = true
		}
		bodyName := ""
		bodyAssignment := "TARGET_BODY"
		if index := bodyIndex(model, bodyID); index >= 0 {
			model.Bodies[index].GeometryKey = geometryKey
			bodyName = model.Bodies[index].Name
			if bodyIndex(beforeModel, bodyID) < 0 {
				bodyAssignment = "EXPLICIT_NEW_BODY"
			}
		}
		finish = perf.Start(ctx, "preview-freeze")
		nextJSON, err = json.Marshal(model)
		if err != nil {
			return CommandPreview{}, err
		}
		modelHash := canonicalModelHash(nextJSON)
		previewID := newID("preview")
		service.interactionCandidates.put(interactionCandidate{contextKey: prepared.contextKey, id: previewID, documentID: documentID, actorID: prepared.actorID,
			headRevision: prepared.headRevision, headSequence: prepared.headSequence, commandType: prepared.command.TypeURI,
			payloadDigest: modelcore.ValueDigest(prepared.command.Payload), intentPayload: prepared.command.Payload, nextJSON: nextJSON, geometryKey: geometryKey, visualObjectID: artifact.Representations["VISUAL"].ObjectID, visualObjectIDs: splitVisuals,
			changes: previewChanges, expiresAt: time.Now().Add(interactionCandidateTTL)})
		finish()
		artifact.RepresentationKind = "TRANSIENT_PREVIEW"
		var loftSections []LoftSection
		var loftSeams [][]LoftPreviewSeam
		var loftConnections [][][3]float64
		if request.Feature != nil && request.Feature.Type == "LOFT" {
			target := request.TargetID
			if target == "" {
				target = commandEntityID("loft", request.RequestID)
			}
			earlier := map[string]Feature{}
			for _, f := range model.Features {
				if f.ID == target {
					loftSections = f.Sections
					inputs, e := service.loftGeometrySections(ctx, request.RequestID+"/connections", model, f, earlier)
					if e != nil {
						return CommandPreview{}, e
					}
					resolved, e := service.worker.ResolveLoftCorrespondence(ctx, request.RequestID+"/connections", inputs)
					if e != nil {
						return CommandPreview{}, e
					}
					if len(resolved) != len(loftSections) || len(resolved) == 0 || len(resolved[0].BoundaryPoints) == 0 {
						return CommandPreview{}, errors.New("LOFT_CONNECTION_PREVIEW_MISMATCH")
					}
					count := len(resolved[0].BoundaryPoints)
					loftSeams = make([][]LoftPreviewSeam, len(resolved))
					for i, s := range resolved {
						if len(s.BoundaryPoints) != count || (loftSections[i].Point == nil && len(s.SeamChoices) != count) {
							return CommandPreview{}, errors.New("LOFT_CONNECTION_PREVIEW_MISMATCH")
						}
						for _, choice := range s.SeamChoices {
							loftSeams[i] = append(loftSeams[i], LoftPreviewSeam{EntityID: choice.EntityID, Angle: choice.Angle * 180 / math.Pi})
						}
					}
					for j := range resolved[0].BoundaryPoints {
						line := make([][3]float64, len(resolved))
						for i := range resolved {
							line[i] = resolved[i].BoundaryPoints[j]
						}
						loftConnections = append(loftConnections, line)
					}
					break
				}
				earlier[f.ID] = f
			}
		}
		membership = append(membership, service.edgeMemberChanges(ctx, "preview/"+prepared.requestID, beforeModel, model, bodyID, outputBodies)...)
		if ctx.Err() != nil {
			return CommandPreview{}, ctx.Err()
		}
		var resolvedMembers []string
		if id, _, resolve := memberResolver(definition); resolve != nil {
			for _, source := range model.Features {
				if source.ID == id {
					resolvedMembers, err = resolve(source)
					if err != nil {
						return CommandPreview{}, err
					}
					break
				}
			}
		}
		return CommandPreview{
			PreviewFeatureID: definition.ID, ResolvedMembers: resolvedMembers, MemberChanges: membership, RepairRequired: repairRequired, LoftSections: loftSections, LoftConnections: loftConnections, LoftSeams: loftSeams,
			ReferenceGeometry: datumPreviewReferences(prepared.command, model), ParameterCandidates: parameterPreviewCandidates(prepared.command, model),
			PreviewID: previewID, BaseVersionID: prepared.headRevision,
			BaseSequence: prepared.headSequence, ModelHash: modelHash, Artifact: &artifact,
			OutputArtifacts: outputArtifacts, SplitResultArtifact: splitResultArtifact, ResultBodyID: bodyID, ResultBodyName: bodyName, BodyAssignment: bodyAssignment,
			SketchCandidates: service.sketchPreviewProjection(ctx, prepared.command, model, request.AnalyzeSketchPreview),
		}, nil
	}()
	if diagnosticModel != nil && requiresOrderedEvaluation(prepared.command) {
		failure = orderEvaluationError(*diagnosticModel, failure, orderMutationBlocker(prepared.command))
	}
	return result, diagnosticModel, failure
}
func previewProductDocument(ctx context.Context, service *Service, input documentPreviewInput) (CommandPreview, *PartModel, error) {
	documentID, prepared, request, nextJSON, previewChanges := input.documentID, input.prepared, input.request, input.nextJSON, input.previewChanges
	var diagnosticModel *PartModel
	var err error
	result, failure := func() (CommandPreview, error) {
		var model ProductModel
		if err = json.Unmarshal(nextJSON, &model); err != nil {
			return CommandPreview{}, err
		}
		driven := ""
		var solveIntent *geometry.AssemblySolveIntent
		if prepared.command.TypeURI == typeMoveInstance {
			var payload moveInstancePayload
			_ = json.Unmarshal(prepared.command.Payload, &payload)
			driven = payload.InstanceID
		} else {
			solveIntent = assemblyConstraintSolveIntent(prepared.command, model)
		}
		var assemblyResult geometry.AssemblySolve
		kinematicsPreview := prepared.command.TypeURI == typeSetKinematics || prepared.command.TypeURI == typeSetSpatialAnalyses || productParameterChangesOnly(model, previewChanges)
		retainedFailure := false
		warmStartKey := ""
		if request.InteractionID != "" {
			warmStartKey = documentID + "|" + prepared.actorID + "|" + request.InteractionID
		}
		// The adapter has already qualified the independent mechanism. Product
		// equations belong to Product application/exit, never this confirmation.
		solveRequestID := "preview/" + prepared.requestID
		if assemblyConstraintUpdateCommand(prepared.command.TypeURI) {
			if err := service.evaluateAssemblyConstraintUpdate(ctx, documentID, prepared.headRevision, solveRequestID, prepared.command, &model); err != nil {
				return CommandPreview{}, err
			}
		}
		if publicationDefinitionOnly(prepared.command.TypeURI) {
			if err := service.refreshPublicationEditConsumers(ctx, &model); err != nil {
				return CommandPreview{}, err
			}
		}
		if !kinematicsPreview && !assemblyConstraintUpdateCommand(prepared.command.TypeURI) && !publicationDefinitionOnly(prepared.command.TypeURI) && prepared.command.TypeURI != typeReplaceInstance {
			if err = service.solveAssembly(ctx, documentID, prepared.headRevision, "preview/"+prepared.requestID, driven, solveIntent, &model, warmStartKey, &assemblyResult); err != nil {
				if retained := acceptAssemblyEvaluationFailure(&model, err, retainsAssemblyDefinition(prepared.command.TypeURI)); retained == nil {
					retainedFailure = true
				} else {
					return CommandPreview{}, err
				}
			}
		}
		if assignmentMutation(request) {
			var before ProductModel
			if err := json.Unmarshal(prepared.modelJSON, &before); err != nil {
				return CommandPreview{}, err
			}
			if err := service.checkInputAssignmentCandidate(ctx, &model, before, request); err != nil {
				return CommandPreview{}, err
			}
			previewChanges, err = appendInputAssignmentChanges(prepared.modelJSON, model, previewChanges)
			if err != nil {
				return CommandPreview{}, err
			}
		}
		if !displayPropertiesOnly(previewChanges) && !measurementsOnly(previewChanges) && !derivedOnly(previewChanges) {
			service.resolveProductPublications(ctx, &model)
		}
		nextJSON, err = json.Marshal(model)
		if err != nil {
			return CommandPreview{}, err
		}
		constraintID := ""
		switch prepared.command.TypeURI {
		case typeAddAssemblyConstraint:
			var payload addAssemblyConstraintPayload
			if json.Unmarshal(prepared.command.Payload, &payload) == nil {
				constraintID = payload.Constraint.ID
			}
		case typeEditAssemblyConstraint:
			var payload editAssemblyConstraintPayload
			if json.Unmarshal(prepared.command.Payload, &payload) == nil {
				constraintID = payload.ConstraintID
			}
		}
		// A valid definition isolated by admission can still be committed.
		// It carries failure evidence and never claims acceptance by the solver.
		for _, constraint := range model.Constraints {
			if constraint.ID == constraintID && constraint.EvaluationStatus != modelcore.AssemblyConstraintVerified {
				retainedFailure = true
			}
		}
		expiresAt := time.Now().Add(interactionCandidateTTL)
		previewID := newID("preview")
		// solveAssembly deliberately returns without invoking the solver when
		// there are no assembly equations. Such definition previews still have
		// qualified candidates; an absent solver result is not nonconvergence.
		if !kinematicsPreview && len(model.Constraints) > 0 && !retainedFailure && assemblyResult.Status != "CONVERGED" {
			previewID = ""
		}

		result := CommandPreview{PreviewID: previewID, ExpiresAt: expiresAt.Format(time.RFC3339Nano), BaseVersionID: prepared.headRevision, BaseSequence: prepared.headSequence,
			ParameterCandidates: productParameterDefinitions(model), ModelHash: canonicalModelHash(nextJSON), AssemblyComponents: assemblyResult.Components, AssemblySolverBuild: assemblyResult.SolverBuild}
		if retainedFailure {
			result.EvaluationOutcome = "DEFINITION_ONLY"
			result.AssemblyComponents = nil
		}
		for _, constraint := range model.Constraints {
			if constraint.ID != constraintID {
				continue
			}
			preview := AssemblyConstraintPreviewEvaluation{ConstraintID: constraint.ID, Status: constraint.EvaluationStatus,
				Summary: constraint.EvaluationSummary, First: assemblySupportPreview(constraint.First), Failure: constraint.EvaluationFailure}
			if constraint.Second != nil {
				second := assemblySupportPreview(*constraint.Second)
				preview.Second = &second
			}
			result.ConstraintEvaluation = &preview
			if constraint.EvaluationFailure != nil {
				result.EvaluationFailure = constraint.EvaluationFailure
			}
			break
		}
		for _, instance := range model.Instances {
			result.InstancePoses = append(result.InstancePoses, struct {
				InstanceID  string     `json:"instanceId"`
				Translation [3]float64 `json:"translation"`
				Rotation    [4]float64 `json:"rotation"`
			}{instance.ID, instance.Translation, normalizedInstanceRotation(instance.Rotation)})
		}
		if prepared.command.TypeURI == typeReplaceInstance || assignmentMutation(request) {
			projectionContext := context.WithValue(ctx, propertyPreviewSnapshotKey{}, propertyPreviewSnapshot{Revision: prepared.headRevision, Model: nextJSON})
			summary := DocumentSummary{ID: documentID, Type: "PRODUCT", VersionID: prepared.headRevision}
			if err := service.database.QueryRow(ctx, `SELECT name FROM occccad.documents WHERE id=$1`, documentID).Scan(&summary.Name); err != nil {
				return CommandPreview{}, err
			}
			view, err := projectProductDocument(projectionContext, service, summary, nextJSON)
			if err != nil {
				return CommandPreview{}, err
			}
			result.ReplacementView = &view
		}
		visuals := map[string]bool{}
		if result.ReplacementView != nil {
			for _, artifact := range result.ReplacementView.Artifacts {
				if ref, ok := artifact.Representations["VISUAL"]; ok {
					visuals[ref.ObjectID] = true
				}
			}
		}
		if previewID != "" {
			service.interactionCandidates.put(interactionCandidate{contextKey: prepared.contextKey, id: previewID, documentID: documentID, actorID: prepared.actorID,
				definitionOnly: retainedFailure,
				headRevision:   prepared.headRevision, headSequence: prepared.headSequence, commandType: prepared.command.TypeURI,
				assemblyPreviewRequestID: solveRequestID,
				payloadDigest:            modelcore.ValueDigest(prepared.command.Payload), intentPayload: prepared.command.Payload, visualObjectIDs: visuals, nextJSON: nextJSON, changes: previewChanges,
				expiresAt: expiresAt})
		}
		return result, nil
	}()
	return result, diagnosticModel, failure
}
