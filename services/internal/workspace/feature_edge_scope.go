package workspace

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/occccad/occccad/internal/modelcore"
)

func validEdgeScope(kind, scope string) bool {
	switch scope {
	case "OUTER", "INNER":
		return kind == "FACE"
	case "TANGENT", "CONTINUOUS", "LOOP", "SIMILAR":
		return kind == "EDGE"
	}
	return false
}

// The worker only returns locators. Bind the complete set against this exact
// authorized stage, refusing the entire operation if even one reference fails.
func (s *Service) expandFeatureEdges(ctx context.Context, documentID string, r FeatureInputRequest, input FeatureInput) (FeatureInput, error) {
	a := input.Artifact
	if a.GeometryKey != r.GeometryKey || a.BodyID == "" || r.BodyID != "" && a.BodyID != r.BodyID {
		return FeatureInput{}, fmt.Errorf("%w: EDGE_SCOPE_STALE_BODY", ErrValidation)
	}
	manifest, _, err := s.topologyManifestForGeometryKey(ctx, a.GeometryKey)
	if err != nil {
		return FeatureInput{}, err
	}
	seed, body := manifestOutput(manifest, modelcore.PersistentTopologyType(r.Kind), r.LocalID)
	if seed == nil || body != a.BodyID || !topologyHistoryComplete(manifest) {
		return FeatureInput{}, fmt.Errorf("%w: EDGE_SCOPE_INVALID_SEED", ErrValidation)
	}
	ids, err := s.edgeIDs(ctx, a, r.Kind, r.LocalID, r.EdgeScope)
	if err != nil {
		return FeatureInput{}, err
	}
	seen := map[uint64]bool{}
	for _, id := range ids {
		output, owner := manifestOutput(manifest, modelcore.PersistentTopologyEdge, id)
		if id == 0 || seen[id] || output == nil || owner != a.BodyID {
			return FeatureInput{}, fmt.Errorf("%w: EDGE_SCOPE_UNBOUND_MEMBER", ErrValidation)
		}
		seen[id] = true
		pick := FeatureSelection{SourceVersionID: r.VersionID, SourceFeatureID: input.SourceFeatureID, Selection: modelcore.PersistentSelection{
			SchemaVersion: modelcore.TopologyNamingSchemaVersion, SourceDocumentID: documentID, SourceBodyID: a.BodyID,
			Anchor: semanticRef(output.GetSemanticRef()), ExpectedType: modelcore.PersistentTopologyEdge,
			Selector: modelcore.SelectionRecipe{Kind: modelcore.SelectionLineageDescendant}, CreationEvidence: selectionEvidence(output.GetEvidence()),
		}}
		if err := pick.Selection.Validate(); err != nil {
			return FeatureInput{}, fmt.Errorf("%w: %v", ErrValidation, err)
		}
		if err := s.contextDefinitionPick(ctx, r.ContextReadScope, &pick, a.GeometryKey, id); err != nil {
			return FeatureInput{}, err
		}
		input.Edges = append(input.Edges, FeatureEdgeMember{LocalID: id, Definition: pick})
	}
	return input, nil
}

func (s *Service) edgeIDs(ctx context.Context, a Artifact, kind string, localID uint64, scope string) ([]uint64, error) {
	ref, err := s.brepArtifactReference(ctx, a.GeometryKey)
	if err != nil {
		return nil, err
	}
	ids, err := preparedResult(ctx, &s.prepared, "@edge-scope/v1", []any{a.GeometryKey, a.GeometryID, ref, kind, localID, scope}, func() ([]uint64, error) {
		return s.worker.ExpandEdges(ctx, a.GeometryID, ref, kind, localID, scope)
	})
	if err != nil {
		for _, code := range []string{"EDGE_SCOPE_BRANCH", "EDGE_SCOPE_OPEN", "EDGE_SCOPE_NO_BOUNDARY", "EDGE_SCOPE_SIMILAR_UNSUPPORTED", "EDGE_SCOPE_INVALID_SEED", "EDGE_SCOPE_UNDEFINED_TANGENT", "MODIFIER_FACE_EDGE_LIMIT"} {
			if strings.Contains(err.Error(), code) {
				return nil, fmt.Errorf("%w: %s", ErrValidation, code)
			}
		}
		return nil, err
	}
	if len(ids) == 0 || len(ids) > 128 {
		return nil, fmt.Errorf("%w: EDGE_SCOPE_COUNT", ErrValidation)
	}

	return ids, nil
}

func validateEdgeIntent(f Feature) error {
	seeds := 0
	for _, p := range f.Selections {
		if p.EdgeExcluded {
			if f.EdgeScope == "" || p.Selection.ExpectedType != modelcore.PersistentTopologyEdge {
				return fmt.Errorf("%w: EDGE_SCOPE_INVALID_EXCLUSION", ErrValidation)
			}
		} else {
			seeds++
			if f.EdgeScope != "" && !validEdgeScope(string(p.Selection.ExpectedType), f.EdgeScope) {
				return fmt.Errorf("%w: EDGE_SCOPE_INVALID_SEED", ErrValidation)
			}
		}
	}
	if f.EdgeScope != "" && (seeds != 1 || (f.Type != "FILLET" && f.Type != "CHAMFER") || f.FilletMode != "" || f.ChamferMode != "") {
		return fmt.Errorf("%w: EDGE_SCOPE_INVALID", ErrValidation)
	}
	return nil
}

// Resolve seed and explicit exclusions independently against the actual input
// stage. The expanded locator set is transient and never part of the definition.
func (s *Service) edgeIntentMembers(ctx context.Context, key string, f Feature) ([]modelcore.SemanticTopologyRef, error) {
	if err := validateEdgeIntent(f); err != nil {
		return nil, err
	}
	var seed uint64
	var kind string
	excluded := map[uint64]bool{}
	for _, pick := range f.Selections {
		resolution, err := s.resolveFeaturePick(ctx, pick, key)
		if err != nil {
			return nil, err
		}
		if resolution.Status != modelcore.SelectionResolved || len(resolution.Candidates) != 1 {
			code := "EDGE_SCOPE_SEED_LOST"
			if pick.EdgeExcluded {
				code = "EDGE_SCOPE_EXCLUSION_LOST"
			}
			return nil, fmt.Errorf("%w: %s: %s: %s", ErrValidation, code, resolution.Status, resolution.DiagnosticCode)
		}
		id := resolution.Candidates[0].LocalID
		if pick.EdgeExcluded {
			if excluded[id] {
				return nil, fmt.Errorf("%w: EDGE_SCOPE_EXCLUSIONS_MERGED", ErrValidation)
			}
			excluded[id] = true
		} else {
			seed = id
			kind = string(pick.Selection.ExpectedType)
		}
	}
	a, err := s.loadArtifact(ctx, key)
	if err != nil {
		return nil, err
	}
	ids, err := s.edgeIDs(ctx, a, kind, seed, f.EdgeScope)
	if err != nil {
		return nil, err
	}
	manifest, _, err := s.topologyManifestForGeometryKey(ctx, key)
	if err != nil {
		return nil, err
	}
	var refs []modelcore.SemanticTopologyRef
	seen := map[uint64]bool{}
	for _, id := range ids {
		output, body := manifestOutput(manifest, modelcore.PersistentTopologyEdge, id)
		if seen[id] || output == nil || body != f.BodyID {
			return nil, fmt.Errorf("%w: EDGE_SCOPE_UNBOUND_MEMBER", ErrValidation)
		}
		seen[id] = true
		if !excluded[id] {
			refs = append(refs, semanticRef(output.GetSemanticRef()))
		}
	}
	if len(refs) == 0 {
		return nil, fmt.Errorf("%w: EDGE_SCOPE_EMPTY", ErrValidation)
	}
	return refs, nil
}

// Compare semantic inputs of two exact evaluations. A failed reference is
// reported by the evaluator, never interpreted as an empty selection.
func (s *Service) edgeMemberChanges(ctx context.Context, requestID string, before, after PartModel, body string, others []string) []SolidMemberChange {
	var changes []SolidMemberChange
	for _, f := range after.Features {
		if f.EdgeScope == "" || f.Suppressed || f.BodyID != body && !slices.Contains(others, f.BodyID) {
			continue
		}
		old := slices.IndexFunc(before.Features, func(prev Feature) bool { return prev.ID == f.ID })
		if old < 0 || before.Features[old].EdgeScope == "" || before.Features[old].Suppressed {
			continue
		}
		if plan := executionPlan(ctx); plan != nil && !plan.dirty[modelcore.DependencyKey("feature:"+f.ID)] {
			continue
		}
		prev, err := s.modifierInput(ctx, requestID+"/prior-edges", before, before.Features[old])
		if err != nil {
			continue
		}
		next, err := s.modifierInput(ctx, requestID+"/current-edges", after, f)
		if err != nil {
			continue
		}
		key := func(r modelcore.SemanticTopologyRef) string {
			return modelcore.ValueDigest([]byte(semanticTupleKey(r.FeatureID, r.OutputSlot, r.SourceIDs)))
		}
		diff := func(left, right []modelcore.SemanticTopologyRef) []string {
			other := make(map[string]bool, len(right))
			for _, r := range right {
				other[key(r)] = true
			}
			var out []string
			for _, r := range left {
				if id := key(r); !other[id] {
					out = append(out, id)
				}
			}
			return out
		}
		change := SolidMemberChange{FeatureID: f.ID, Name: f.Name, Role: "实体边", Added: diff(next.Selections, prev.Selections), Removed: diff(prev.Selections, next.Selections)}
		if len(change.Added)+len(change.Removed) > 0 {
			changes = append(changes, change)
		}
	}
	return changes
}
