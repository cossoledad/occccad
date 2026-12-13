package workspace

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"

	"github.com/occccad/occccad/internal/modelcore"
)

// The primary result is a presentation choice. Every distinct consumer is
// evaluated against the same candidate and returned with its own identity.
type partPreviewScope struct {
	bodyID, geometryID         string
	otherBodies, otherGeometry []string
	definitionOnly             bool
	issues                     []FeaturePreviewIssue
}

func partImpactGraph(ctx context.Context, model PartModel) (*modelcore.DependencyGraph, error) {
	if plan := executionPlan(ctx); plan != nil {
		return plan.graph, nil
	}
	return buildPartGraph(model)
}

func partImpactSet(graph *modelcore.DependencyGraph, seeds []modelcore.DependencyKey) map[modelcore.DependencyKey]bool {
	keys := graph.DirtyClosure(seeds)
	result := make(map[modelcore.DependencyKey]bool, len(keys))
	for _, key := range keys {
		result[key] = true
	}
	return result
}

// Use resolved inputs, not the previous evaluation status: an edit can
// repair a previously missing input or invalidate a new one.
func sketchInputFailure(f Feature) string {
	if f.Sketch == nil || f.Suppressed {
		return ""
	}
	support := f.Sketch.Support
	if support.Status == "FAILED_SUPPORT" || support.Status == "BLOCKED" {
		return support.DiagnosticCode + ": " + support.Diagnostic
	}
	for _, e := range f.Sketch.ExternalGeometry {
		if e.Status != "CONNECTED" || e.Snapshot == nil {
			return "UNRESOLVED_EXTERNAL: " + e.DiagnosticCode + ": " + e.Diagnostic
		}
	}
	return ""
}

func resolvePreviewScope(ctx context.Context, before, m PartModel, cmd modelcore.DomainCommand, seeds []modelcore.DependencyKey, definition Feature, bodyID string, issues []FeaturePreviewIssue) (partPreviewScope, error) {
	scope := partPreviewScope{bodyID: bodyID, issues: issues}
	if definition.Type == "GEOMETRY" {
		scope.geometryID = definition.ID
		scope.bodyID = ""
	}
	if cmd.TypeURI == typeMoveFeature {
		var move moveFeaturePayload
		if err := json.Unmarshal(cmd.Payload, &move); err != nil {
			return scope, err
		}
		if len(move.FeatureIDs) > 0 {
			for _, f := range before.Features {
				if f.ID == move.FeatureIDs[0] && f.BodyID != bodyID {
					scope.otherBodies = []string{f.BodyID}
				}
			}
		}
	}
	if requiresOrderedEvaluation(cmd) {
		return scope, nil
	}
	var broken []modelcore.DependencyKey
	for _, issue := range issues {
		broken = append(broken, modelcore.DependencyKey("feature:"+issue.FeatureID))
	}
	for _, f := range m.Features {
		if sketchInputFailure(f) != "" {
			broken = append(broken, modelcore.DependencyKey("feature:"+f.ID))
		}
	}
	inputs := false
	switch cmd.TypeURI {
	case typeEditSketch, typeReplacePlaneReferences:
		inputs = true
	case typeCreateSketch, typeCreateDatumPlane, typeCreateDatumAxis, typeEditDatum, typeReferencePoint, typeEditParameter, typeSetParameterLiteral, typeSetParameterExpression:
		inputs = partHasFailedFeature(before) || len(broken) > 0
	}
	if !inputs && len(broken) == 0 {
		return scope, nil
	}
	graph, err := partImpactGraph(ctx, m)
	if err != nil {
		return scope, err
	}
	affected := partImpactSet(graph, seeds)
	var blocked map[modelcore.DependencyKey]bool
	blockedBodies := map[string]bool{}
	if len(broken) > 0 {
		blocked = partImpactSet(graph, broken)
		if definition.ID != "" && blocked[modelcore.DependencyKey("feature:"+definition.ID)] {
			return scope, fmt.Errorf("%w: FEATURE_INPUT_UNAVAILABLE[%s]: 请先修复该特征依赖的草图支撑或外部投影", ErrValidation, definition.ID)
		}
		for _, f := range m.Features {
			key := modelcore.DependencyKey("feature:" + f.ID)
			// A Body preview represents its complete tip. A valid earlier
			// feature cannot stand in for a blocked downstream result.
			if blocked[key] && isBodyFeature(f.Type) && !f.Suppressed {
				blockedBodies[f.BodyID] = true
			}
			if affected[key] && blocked[key] {
				if diagnostic := sketchInputFailure(f); diagnostic != "" {
					if cmd.TypeURI == typeReplacePlaneReferences {
						return scope, fmt.Errorf("%w: %s · %s", ErrValidation, f.Name, diagnostic)
					}
					scope.issues = append(scope.issues, FeaturePreviewIssue{FeatureID: f.ID, Name: f.Name, Diagnostic: diagnostic})
				}
			}
		}
	}
	if !inputs {
		return scope, nil
	}
	var bodies, results []string
	seen := map[string]bool{}
	for _, f := range m.Features {
		key := modelcore.DependencyKey("feature:" + f.ID)
		if f.Suppressed || !affected[key] || blocked[key] {
			continue
		}
		if f.Type == "GEOMETRY" {
			results = append(results, f.ID)
		}
		if isBodyFeature(f.Type) && !seen[f.BodyID] && !blockedBodies[f.BodyID] {
			bodies = append(bodies, f.BodyID)
			seen[f.BodyID] = true
		}
	}
	// Prefer the owner only when it really consumes this edit. Otherwise use
	// the first consumer in feature history, never an unrelated active Body.
	switch {
	case len(bodies) > 0:
		i := max(0, slices.Index(bodies, bodyID))
		scope.bodyID = bodies[i]
		scope.otherBodies = slices.Delete(bodies, i, i+1)
		scope.otherGeometry = results
	case len(results) > 0:
		scope.bodyID = ""
		scope.geometryID = results[0]
		scope.otherGeometry = results[1:]
	default:
		scope.definitionOnly = true
	}
	return scope, nil
}
