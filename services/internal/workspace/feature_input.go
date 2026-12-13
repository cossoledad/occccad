package workspace

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
)

// FeatureInput is a read-only reconstruction of the stage before an edited
// feature. It never moves Head or writes a compensable model change.
type FeatureInputRequest struct {
	EdgeScope         string `json:"edgeScope,omitempty"`
	IncludeProperties bool   `json:"includeProperties,omitempty"`
	ContextReadScope
	AfterFeatureID  string `json:"afterFeatureId,omitempty"`
	ResultStage     bool   `json:"resultStage,omitempty"`
	BodyID          string `json:"bodyId,omitempty"`
	ReferenceBodyID string `json:"referenceBodyId,omitempty"` // insertion plane source; BodyID remains the insertion target
	VersionID       string `json:"versionId"`
	FeatureID       string `json:"featureId,omitempty"`
	GeometryKey     string `json:"geometryKey,omitempty"`
	Kind            string `json:"kind,omitempty"`
	LocalID         uint64 `json:"localId,omitempty"`
}
type FeatureInputPick struct {
	FeatureInputResolution
	Index   int    `json:"index"`
	Kind    string `json:"kind"`
	LocalID uint64 `json:"localId,omitempty"`
}

// Unresolved inputs remain in the response at their original slot. Only a
// uniquely resolved input has a local pick; candidates are never auto-selected.
type FeatureInputResolution struct {
	Status         modelcore.SelectionResolutionStatus `json:"status"`
	DiagnosticCode string                              `json:"diagnosticCode,omitempty"`
	Diagnostic     string                              `json:"diagnostic,omitempty"`
}
type FeatureNeutralPick struct {
	FeatureInputResolution
	DisplayStageFeatureID string `json:"displayStageFeatureId,omitempty"`
	Kind                  string `json:"kind"`
	LocalID               uint64 `json:"localId,omitempty"`
	BodyID                string `json:"bodyId"`
	GeometryKey           string `json:"geometryKey"`
}

func featureInputResolution(resolution modelcore.SelectionResolution, geometryType string) (FeatureInputResolution, error) {
	if resolution.Status == modelcore.SelectionResolved {
		if len(resolution.Candidates) != 1 {
			return FeatureInputResolution{}, fmt.Errorf("feature input resolver returned an invalid unique result")
		}
		if geometryType != "" && resolution.Candidates[0].Evidence.GeometryType != geometryType {
			return FeatureInputResolution{Status: modelcore.SelectionTypeMismatch, DiagnosticCode: "FEATURE_INPUT_GEOMETRY_TYPE_MISMATCH", Diagnostic: "resolved input must be " + geometryType}, nil
		}
	}
	return FeatureInputResolution{Status: resolution.Status, DiagnosticCode: resolution.DiagnosticCode, Diagnostic: resolution.Diagnostic}, nil
}

func featureInputStageError(model PartModel, stage string, err error) error {
	// Prefer the actual failing evaluator node over the requested prefix tip.
	if matches := featureFailurePattern.FindAllStringSubmatch(err.Error(), -1); len(matches) > 0 {
		stage = matches[len(matches)-1][1]
	}
	for _, f := range model.Features {
		if f.ID == stage {
			return fmt.Errorf("FEATURE_INPUT_UPSTREAM[%s] %s: %w", f.ID, f.Name, err)
		}
	}
	return fmt.Errorf("FEATURE_INPUT_UPSTREAM[%s]: %w", stage, err)
}

type FeatureEdgeMember struct {
	LocalID    uint64           `json:"localId"`
	Definition FeatureSelection `json:"definition"`
}
type FeatureInput struct {
	EdgeProblem       string                     `json:"edgeProblem,omitempty"`
	Edges             []FeatureEdgeMember        `json:"edges,omitempty"`
	Properties        *TopologyElementProperties `json:"properties,omitempty"`
	ReferenceGeometry *ReferenceGeometry         `json:"referenceGeometry,omitempty"`
	LoftStartPicks    []FeatureNeutralPick       `json:"loftStartPicks,omitempty"`
	LoftEndPicks      []FeatureNeutralPick       `json:"loftEndPicks,omitempty"`
	PointPick         *FeatureInputResolution    `json:"pointPick,omitempty"`
	OppositePick      *FeatureNeutralPick        `json:"oppositePick,omitempty"`
	ProfileFacePick   *FeatureNeutralPick        `json:"profileFacePick,omitempty"`
	TerminationPick   *FeatureNeutralPick        `json:"terminationPick,omitempty"`
	NeutralPick       *FeatureNeutralPick        `json:"neutralPick,omitempty"`
	VersionID         string                     `json:"versionId"`
	SourceFeatureID   string                     `json:"sourceFeatureId"`
	Artifact          Artifact                   `json:"artifact"`
	Artifacts         []Artifact                 `json:"artifacts,omitempty"`
	Picks             []FeatureInputPick         `json:"picks"`
	Selection         *FeatureSelection          `json:"selection,omitempty"`
}

func (s *Service) featureStageAtVersion(ctx context.Context, documentID, versionID, stageID, bodyID string, display ...bool) (string, error) {
	var raw []byte
	if err := s.database.QueryRow(ctx, `SELECT model_json FROM occccad.document_versions WHERE document_id=$1 AND id=$2`, documentID, versionID).Scan(&raw); err != nil {
		return "", err
	}
	var model PartModel
	if err := json.Unmarshal(raw, &model); err != nil {
		return "", err
	}
	normalizePartModel(&model)
	if stageID != "" {
		for _, f := range model.Features {
			if f.ID == stageID && f.Type == "GEOMETRY" {
				return s.featureStageInModel(ctx, model, versionID, stageID, "", display...)
			}
		}
	}
	index := -1
	for i, f := range model.Features {
		if (stageID == "" || f.ID == stageID) && f.BodyID == bodyID && isBodyFeature(f.Type) && !f.Suppressed {
			index = i
			if stageID != "" {
				break
			}
		}
	}
	if index < 0 {
		return "", fmt.Errorf("%w: source feature stage missing", ErrValidation)
	}
	// The accepted immutable Body already certifies its tip. Historical stage
	// readers still evaluate a prefix when the requested stage is earlier.
	if !geometry.PartRuntime(ctx).ForceCold {
		tip := index
		for i, f := range model.Features {
			if f.BodyID == bodyID && isBodyFeature(f.Type) && !f.Suppressed {
				tip = i
			}
		}
		if tip == index {
			if b := bodyIndex(model, bodyID); b >= 0 && model.Bodies[b].GeometryKey != "" {
				return model.Bodies[b].GeometryKey, nil
			}
		}
	}
	model.Features = append([]Feature(nil), model.Features[:index+1]...)
	return s.evaluateBodyPrefix(ctx, "selection-source/"+versionID+"/"+stageID, model, bodyID, display...)
}

func (s *Service) resolveFeaturePick(ctx context.Context, pick FeatureSelection, targetKey string) (modelcore.SelectionResolution, error) {
	return s.resolveFeaturePickForUse(ctx, pick, targetKey, finiteElement)
}

func (s *Service) resolveFeaturePickForUse(ctx context.Context, pick FeatureSelection, targetKey string, use namingUse) (modelcore.SelectionResolution, error) {
	if r := pick.Selection.SourceResult; r != nil {
		if pick.SourceFeatureID != "" && pick.SourceFeatureID != r.FeatureID {
			return unavailableSelectionResolution("RESULT_STAGE_MISMATCH", "selected result and source stage disagree"), nil
		}
		pick.SourceFeatureID = r.FeatureID
	}
	// Creation evidence belongs to the immutable representation on which the
	// selection was bound. Reconstructing a curve from serialized upstream BREP
	// can change the last floating-point bits of its evidence, even when its
	// semantic identity and exact construction are unchanged. Validate against
	// the Revision-qualified original result, then follow lineage in the target.
	var source *topologyManifest
	var err error
	if result := pick.Selection.SourceResult; result != nil {
		source, _, _, err = s.resultManifestForVersion(namingCreationContext(ctx, pick.Selection), pick.Selection.SourceDocumentID, pick.SourceVersionID, result)
	} else {
		var key string
		key, err = s.featureStageAtVersion(ctx, pick.Selection.SourceDocumentID, pick.SourceVersionID, pick.SourceFeatureID, pick.Selection.SourceBodyID)
		if err == nil {
			source, _, err = s.topologyManifestForGeometryKey(namingCreationContext(ctx, pick.Selection), key)
		}
	}
	if err != nil {
		return modelcore.SelectionResolution{}, err
	}
	output := manifestSemanticOutput(source, pick.Selection)
	if !topologyHistoryComplete(source) || output == nil || pick.Selection.CreationEvidence.EvidenceDigest != output.GetEvidence().GetEvidenceDigest() {
		return unavailableSelectionResolution("CREATION_EVIDENCE_MISMATCH", "source stage does not contain the selected topology"), nil
	}
	pick.Selection.CreationEvidence.GeometryType = output.GetEvidence().GetGeometryType()
	pick.Selection.CreationEvidence.MeasureDimension = output.GetEvidence().GetMeasureDimension()
	target, _, err := s.topologyManifestForGeometryKey(namingTargetContext(ctx, pick.Selection, source), targetKey)
	if err != nil {
		return modelcore.SelectionResolution{}, err
	}
	if !topologyHistoryComplete(target) {
		return unavailableSelectionResolution("TOPOLOGY_HISTORY_INCOMPLETE", "feature input history is incomplete"), nil
	}
	return resolveBetweenNamingViews(pick.Selection, source, target, targetKey, use), nil
}

func (s *Service) GetFeatureInput(ctx context.Context, documentID string, request FeatureInputRequest) (FeatureInput, error) {
	result, err := s.getFeatureInput(ctx, documentID, request, true)
	if err == nil && request.EdgeScope != "" {
		return s.expandFeatureEdges(ctx, documentID, request, result)
	}
	if err != nil || !request.IncludeProperties {
		return result, err
	}
	var properties TopologyElementProperties
	if request.Kind == "" {
		properties, err = s.bodyProperties(ctx, result.Artifact.GeometryKey)
	} else {
		properties, err = s.getTopologyElementPropertiesFromArtifact(ctx, result.Artifact.GeometryKey, request.Kind, request.LocalID)
	}
	if err != nil {
		return FeatureInput{}, err
	}
	result.Properties = &properties
	return result, nil
}

// Representation authorization reconstructs only legal upstream geometry. It
// must not depend on the resolution of the definition being repaired.
func (s *Service) GetFeatureInputGeometry(ctx context.Context, documentID string, request FeatureInputRequest) (FeatureInput, error) {
	if request.EdgeScope != "" || request.LocalID != 0 || request.Kind != "" || request.GeometryKey != "" {
		return FeatureInput{}, fmt.Errorf("%w: geometry access cannot bind a selection", ErrValidation)
	}
	return s.getFeatureInput(ctx, documentID, request, false)
}

func (s *Service) getFeatureInput(ctx context.Context, documentID string, request FeatureInputRequest, resolve bool) (FeatureInput, error) {
	view, err := s.GetDocument(ctx, documentID)
	if err != nil {
		return FeatureInput{}, err
	}
	if view.Part == nil || request.VersionID != view.Document.VersionID {
		return FeatureInput{}, fmt.Errorf("%w: feature editing revision changed", ErrValidation)
	}
	if err := s.acceptedContextPart(ctx, documentID, &view, request.ContextReadScope); err != nil {
		return FeatureInput{}, err
	}
	if request.EdgeScope != "" {
		if request.LocalID == 0 || request.GeometryKey == "" || request.ReferenceBodyID != "" || request.ResultStage || request.IncludeProperties ||
			!validEdgeScope(request.Kind, request.EdgeScope) {
			return FeatureInput{}, fmt.Errorf("%w: EDGE_SCOPE_INVALID", ErrValidation)
		}
		if request.FeatureID == "" && request.AfterFeatureID == "" {
			for _, body := range view.Part.Bodies {
				if body.ID != request.BodyID || body.GeometryKey != request.GeometryKey || body.Consumed {
					continue
				}
				artifact, err := s.loadArtifact(ctx, body.GeometryKey)
				if err != nil {
					return FeatureInput{}, err
				}
				artifact.BodyID = body.ID
				return FeatureInput{Artifact: artifact, VersionID: request.VersionID, Picks: []FeatureInputPick{}}, nil
			}
			return FeatureInput{}, fmt.Errorf("%w: EDGE_SCOPE_STALE_BODY", ErrValidation)
		}
	}
	if request.AfterFeatureID != "" {
		return s.insertionInput(ctx, documentID, request, view)
	}
	if request.ReferenceBodyID != "" {
		return FeatureInput{}, fmt.Errorf("%w: reference Body requires an insertion context", ErrValidation)
	}
	index := -1
	for i, f := range view.Part.Features {
		if f.ID == request.FeatureID {
			index = i
			break
		}
	}
	if index < 0 {
		return FeatureInput{}, fmt.Errorf("%w: feature missing", ErrValidation)
	}
	feature := view.Part.Features[index]
	if feature.Type == "GEOMETRY" {
		return s.geometricFeatureInput(ctx, documentID, request, *view.Part, feature)
	}
	if feature.Sketch != nil && !request.ResultStage {
		return s.sketchSupportInput(ctx, view, request, index)
	}
	// Non-plane inputs authorize their complete declared context (including
	// Boolean tools). The download gate separately checks the requested Body.
	planeConsumer := linearExtrudeFeature(feature) || feature.Type == "LOFT" || feature.Type == "DRAFT" || feature.Type == "REPLACE_FACE" || feature.Type == "SPLIT_FACE" || feature.Type == "SPLIT_BODY" || feature.Extent == "TO_PLANE" || feature.Extent == "TO_SURFACE" || (feature.Type == "SOLID_PATTERN" && feature.Pattern != nil && feature.Pattern.Kind == "MIRROR")
	if !resolve && !planeConsumer {
		request.BodyID = ""
	}
	if request.ResultStage {
		if request.GeometryKey != "" || request.Kind != "" || request.LocalID != 0 || request.BodyID != "" {
			return FeatureInput{}, fmt.Errorf("%w: historical result is display only", ErrValidation)
		}
		key, err := s.featureStageInModel(ctx, *view.Part, request.VersionID, feature.ID, feature.BodyID, true)
		if err != nil {
			return FeatureInput{}, err
		}
		a, err := s.loadArtifact(ctx, key)
		if err != nil {
			return FeatureInput{}, err
		}
		a.BodyID = feature.BodyID
		a.DisplayStageFeatureID = feature.ID
		return FeatureInput{VersionID: request.VersionID, SourceFeatureID: feature.ID, Artifact: a, Picks: []FeatureInputPick{}}, nil
	}
	bodyID := feature.BodyID
	if request.BodyID != "" && request.BodyID != feature.BodyID {
		if !planeConsumer {
			return FeatureInput{}, fmt.Errorf("%w: alternate input Body requires a referenced plane", ErrValidation)
		}
		bodyID = request.BodyID
	}
	stage := ""
	for _, f := range view.Part.Features[:index] {
		if f.BodyID == bodyID && isBodyFeature(f.Type) && !f.Suppressed {
			stage = f.ID
		}
	}
	if stage == "" && !isSolidGenerator(feature.Type) && feature.Type != "LOFT" {
		return FeatureInput{}, fmt.Errorf("%w: feature has no solid input", ErrValidation)
	}
	var key string
	if stage == "" || feature.Type == "HOLE" {
		prefix := *view.Part
		prefix.Features = append([]Feature(nil), prefix.Features[:index]...)
		key, err = s.evaluateBodyPrefix(ctx, "empty-feature-input/"+request.VersionID+"/"+feature.ID, prefix, bodyID, true)
	} else {
		key, err = s.featureStageInModel(ctx, *view.Part, request.VersionID, stage, bodyID, true)
	}
	if err != nil {
		return FeatureInput{}, featureInputStageError(*view.Part, stage, err)
	}
	a, err := s.loadArtifact(ctx, key)
	if err != nil {
		return FeatureInput{}, err
	}
	a.BodyID = bodyID
	a.DisplayStageFeatureID = stage
	result := FeatureInput{VersionID: request.VersionID, SourceFeatureID: stage, Artifact: a, Picks: []FeatureInputPick{}}
	if request.BodyID != "" && request.LocalID == 0 {
		return result, nil
	}
	if request.LocalID != 0 {
		if request.GeometryKey != key {
			return FeatureInput{}, fmt.Errorf("%w: pick does not belong to feature input", ErrValidation)
		}
		manifest, _, err := s.topologyManifestForGeometryKey(ctx, key)
		if err != nil {
			return FeatureInput{}, err
		}
		kind := modelcore.PersistentTopologyType(request.Kind)
		output, pickedBodyID := manifestOutput(manifest, kind, request.LocalID)
		if !topologyHistoryComplete(manifest) || output == nil || pickedBodyID != bodyID {
			return FeatureInput{}, fmt.Errorf("%w: input topology unavailable", ErrValidation)
		}
		pick := FeatureSelection{SourceVersionID: request.VersionID, SourceFeatureID: stage, Selection: modelcore.PersistentSelection{SchemaVersion: modelcore.TopologyNamingSchemaVersion, SourceDocumentID: documentID, SourceBodyID: bodyID, Anchor: semanticRef(output.GetSemanticRef()), ExpectedType: kind, Selector: modelcore.SelectionRecipe{Kind: modelcore.SelectionLineageDescendant}, CreationEvidence: selectionEvidence(output.GetEvidence())}}
		if err := pick.Selection.Validate(); err != nil {
			return FeatureInput{}, fmt.Errorf("%w: %v", ErrValidation, err)
		}
		if err := s.contextDefinitionPick(ctx, request.ContextReadScope, &pick, key, request.LocalID); err != nil {
			return FeatureInput{}, err
		}
		result.Selection = &pick
		return result, nil
	}
	result.Artifacts = []Artifact{a}
	if feature.Type == "HOLE" {
		state := s.holePointState(ctx, request.VersionID, *view.Part, feature)
		result.PointPick = &state
	}
	for _, tool := range feature.Tools {
		toolKey, err := s.featureStageInModel(ctx, *view.Part, request.VersionID, tool.FeatureID, tool.BodyID, true)
		if err != nil {
			return FeatureInput{}, err
		}
		toolArtifact, err := s.loadArtifact(ctx, toolKey)
		if err != nil {
			return FeatureInput{}, err
		}
		toolArtifact.BodyID = tool.BodyID
		toolArtifact.DisplayStageFeatureID = tool.FeatureID
		result.Artifacts = append(result.Artifacts, toolArtifact)
	}
	planePick := feature.NeutralPlane
	planeID := feature.NeutralPlaneID
	if feature.Pattern != nil && feature.Pattern.Kind == "MIRROR" {
		planePick = feature.Pattern.MirrorPlane
		planeID = feature.Pattern.MirrorPlaneID
	}
	if planePick != nil || planeID != "" {
		state, artifacts, err := s.featurePlaneInput(ctx, request, *view.Part, index, key, stage, feature.BodyID, planeID, planePick, resolve)
		if err != nil {
			return FeatureInput{}, err
		}
		result.NeutralPick = state
		result.Artifacts = append(result.Artifacts, artifacts...)
	}
	if feature.Extent == "TO_PLANE" || feature.Extent == "TO_SURFACE" {
		pick := feature.TerminationPlane
		if feature.Extent == "TO_SURFACE" {
			pick = feature.TerminationSurface
		}
		state, artifacts, err := s.featurePlaneInput(ctx, request, *view.Part, index, key, stage, feature.BodyID, feature.TerminationPlaneID, pick, resolve)
		if err != nil {
			return FeatureInput{}, err
		}
		result.TerminationPick = state
		result.Artifacts = append(result.Artifacts, artifacts...)
	}
	for _, ref := range []struct {
		id     string
		pick   *FeatureSelection
		result **FeatureNeutralPick
	}{
		{feature.OppositePlaneID, feature.OppositePlane, &result.OppositePick},
		{"", feature.OppositeSurface, &result.OppositePick},
		{"", feature.ProfileFace, &result.ProfileFacePick},
	} {
		if ref.id == "" && ref.pick == nil {
			continue
		}
		state, artifacts, err := s.featurePlaneInput(ctx, request, *view.Part, index, key, stage, feature.BodyID, ref.id, ref.pick, resolve)
		if err != nil {
			return FeatureInput{}, err
		}
		*ref.result = state
		result.Artifacts = append(result.Artifacts, artifacts...)
	}
	for end, b := range []*LoftBoundaryDefinition{feature.LoftStart, feature.LoftEnd} {
		if b == nil {
			continue
		}
		for _, p := range b.Supports {
			pick := p
			state, artifacts, err := s.featurePlaneInput(ctx, request, *view.Part, index, key, stage, feature.BodyID, "", &pick, resolve)
			if err != nil {
				return FeatureInput{}, err
			}
			if end == 0 {
				result.LoftStartPicks = append(result.LoftStartPicks, *state)
			} else {
				result.LoftEndPicks = append(result.LoftEndPicks, *state)
			}
			result.Artifacts = append(result.Artifacts, artifacts...)
		}
	}
	if !resolve {
		return result, nil
	}
	for i, pick := range feature.Selections {
		resolution, err := s.resolveFeaturePick(ctx, pick, key)
		if err != nil {
			return FeatureInput{}, err
		}
		state, err := featureInputResolution(resolution, "")
		if err != nil {
			return FeatureInput{}, err
		}
		input := FeatureInputPick{FeatureInputResolution: state, Index: i, Kind: string(pick.Selection.ExpectedType)}
		if state.Status == modelcore.SelectionResolved {
			input.LocalID = resolution.Candidates[0].LocalID
		}
		result.Picks = append(result.Picks, input)
	}
	if feature.EdgeScope != "" {
		for _, p := range result.Picks {
			if feature.Selections[p.Index].EdgeExcluded {
				continue
			}
			if p.LocalID == 0 {
				result.EdgeProblem = "EDGE_SCOPE_SEED_LOST"
				break
			}
			r := request
			r.Kind, r.LocalID, r.GeometryKey, r.EdgeScope = p.Kind, p.LocalID, key, feature.EdgeScope
			expanded, err := s.expandFeatureEdges(ctx, documentID, r, result)
			if err != nil {
				if !errors.Is(err, ErrValidation) {
					return FeatureInput{}, err
				}
				result.EdgeProblem = err.Error()
			} else {
				result.Edges = expanded.Edges
			}
			break
		}
	}
	return result, nil
}

func (s *Service) featureStageInModel(ctx context.Context, model PartModel, revision, stage, body string, display ...bool) (string, error) {
	if plan := executionPlan(ctx); plan != nil && !geometry.PartRuntime(ctx).ForceCold && stage != "" && !plan.dirty[modelcore.DependencyKey("feature:"+stage)] {
		if key := plan.acceptedStages[stage]; key != "" {
			for _, f := range model.Features {
				if f.ID == stage && !f.Suppressed && (f.BodyID == body || f.Type == "GEOMETRY" && body == "") {
					return key, nil
				}
			}
		}
	}
	for _, f := range model.Features {
		if f.ID == stage && f.Type == "GEOMETRY" {
			options := geometry.PartRuntime(ctx)
			options.ExactOnly = len(display) == 0 || !display[0]
			return s.evaluateGeometricFeature(geometry.WithPartRuntime(ctx, options), "feature-result/"+revision+"/"+stage, &model, stage)
		}
	}
	index := -1
	for i, f := range model.Features {
		if (stage == "" || f.ID == stage) && f.BodyID == body && isBodyFeature(f.Type) && !f.Suppressed {
			index = i
		}
	}
	if index < 0 {
		return "", fmt.Errorf("%w: source feature stage missing", ErrValidation)
	}
	model.Features = append([]Feature(nil), model.Features[:index+1]...)
	return s.evaluateBodyPrefix(ctx, "accepted-input/"+revision+"/"+stage, model, body, display...)
}

// A shared definition keeps its references in the definition's immutable source
// stage. Context picking may only use the same formal Naming output, uniquely
// resolving to the explicitly clicked element in the accepted projection.
func (s *Service) contextDefinitionPick(ctx context.Context, scope ContextReadScope, pick *FeatureSelection, target string, local uint64) error {
	if scope.RootProductDocumentID == "" {
		return nil
	}
	key, err := s.featureStageAtVersion(ctx, pick.Selection.SourceDocumentID, pick.SourceVersionID, pick.SourceFeatureID, pick.Selection.SourceBodyID)
	if err != nil {
		return err
	}
	manifest, _, err := s.topologyManifestForGeometryKey(ctx, key)
	if err != nil {
		return err
	}
	output := manifestSemanticOutput(manifest, pick.Selection)
	if !topologyHistoryComplete(manifest) || output == nil {
		return fmt.Errorf("%w: context topology has no corresponding definition output", ErrValidation)
	}
	pick.Selection.CreationEvidence = selectionEvidence(output.GetEvidence())
	resolution, err := s.resolveFeaturePick(ctx, *pick, target)
	if err != nil {
		return err
	}
	if resolution.Status != modelcore.SelectionResolved || len(resolution.Candidates) != 1 || resolution.Candidates[0].LocalID != local {
		return fmt.Errorf("%w: context topology does not uniquely correspond to the selected definition output", ErrValidation)
	}
	return nil
}
