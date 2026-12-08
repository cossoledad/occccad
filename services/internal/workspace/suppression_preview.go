package workspace

import (
	"context"
	"encoding/json"
	"time"

	"github.com/occccad/occccad/internal/modelcore"
)

type SuppressionInput struct {
	FeatureID  string `json:"featureId"`
	Name       string `json:"name"`
	Role       string `json:"role"`
	OutputSlot string `json:"outputSlot,omitempty"`
}

type SuppressionIssue struct {
	FeatureID  string             `json:"featureId"`
	Name       string             `json:"name"`
	Status     string             `json:"status"`
	Diagnostic string             `json:"diagnostic"`
	Inputs     []SuppressionInput `json:"inputs,omitempty"`
}

// Evaluate the same complete Part as a commit. A failed downstream stage is
// an inspectable outcome of this command, including when the Body has no tip.
func previewSuppression(ctx context.Context, s *Service, in documentPreviewInput) (CommandPreview, *PartModel, error) {
	p := in.prepared
	p.requestID = "preview/" + p.requestID
	evaluation, err := evaluatePartDocument(ctx, s, documentEvaluationInput{documentID: in.documentID, revisionID: p.headRevision, prepared: p, request: in.request, nextJSON: in.nextJSON, changes: in.previewChanges, diagnostic: in.diagnostic})
	m := evaluation.diagnosticModel
	if err != nil {
		return CommandPreview{}, m, err
	}
	var payload featureSuppressionPayload
	if err = json.Unmarshal(p.command.Payload, &payload); err != nil {
		return CommandPreview{}, m, err
	}
	// Suppressing a producer removes its active dependency edges. The input
	// graph before the command still records downstream consumers of that stage.
	prior, _, err := buildPartEvaluation(*p.basePart, "", "", nil, nil)
	if err != nil {
		return CommandPreview{}, m, err
	}
	affected := map[modelcore.DependencyKey]bool{}
	for _, graph := range []*modelcore.DependencyGraph{prior, evaluation.graph} {
		for _, key := range graph.DirtyClosure([]modelcore.DependencyKey{modelcore.DependencyKey("feature:" + payload.FeatureID)}) {
			affected[key] = true
		}
	}
	byID := map[string]Feature{}
	for _, f := range m.Features {
		byID[f.ID] = f
	}
	var issues []SuppressionIssue
	for index, f := range m.Features {
		if !affected[modelcore.DependencyKey("feature:"+f.ID)] || (f.EvaluationStatus != "FAILED" && f.EvaluationStatus != "BLOCKED") {
			continue
		}
		issue := SuppressionIssue{FeatureID: f.ID, Name: f.Name, Status: f.EvaluationStatus, Diagnostic: f.Diagnostic}
		for _, input := range featureInputs(f) {
			up, ok := byID[input.FeatureID]
			if !ok || !(up.Suppressed || up.EvaluationStatus == "FAILED" || up.EvaluationStatus == "BLOCKED") {
				continue
			}
			if input.Role == "TOPOLOGY" {
				continue
			}
			issue.Inputs = append(issue.Inputs, SuppressionInput{FeatureID: up.ID, Name: up.Name, Role: input.Role})
		}
		// A topology anchor can still be enabled while the boundary it produced
		// has disappeared. Resolve such picks on the edited pre-feature stock.
		var targetKey string
		var prefixErr error
		for _, pick := range f.Selections {
			up := byID[pick.Selection.Anchor.FeatureID]
			lost := up.Suppressed || up.EvaluationStatus == "FAILED" || up.EvaluationStatus == "BLOCKED"
			if !lost && f.EvaluationStatus == "FAILED" {
				if targetKey == "" && prefixErr == nil {
					prefix := *m
					prefix.Features = m.Features[:index:index]
					targetKey, prefixErr = s.evaluateBodyPrefix(ctx, p.requestID+"/impact/"+f.ID, prefix, f.BodyID)
				}
				// The evaluator already diagnosed the failure. If its prefix is
				// unavailable, report that diagnosis without guessing which pick failed.
				if prefixErr == nil {
					resolution, resolveErr := s.resolveFeaturePick(ctx, pick, targetKey)
					lost = resolveErr == nil && resolution.Status != modelcore.SelectionResolved
				}
			}
			if lost {
				issue.Inputs = append(issue.Inputs, SuppressionInput{up.ID, up.Name, string(pick.Selection.ExpectedType), pick.Selection.Anchor.OutputSlot})
			}
		}
		issues = append(issues, issue)
	}
	if err := ctx.Err(); err != nil {
		return CommandPreview{}, m, err
	}
	id := newID("preview")
	s.interactionCandidates.put(interactionCandidate{contextKey: p.contextKey, id: id, documentID: in.documentID, actorID: p.actorID, headRevision: p.headRevision, headSequence: p.headSequence, commandType: p.command.TypeURI, payloadDigest: modelcore.ValueDigest(p.command.Payload), intentPayload: p.command.Payload, nextJSON: in.nextJSON, changes: in.previewChanges, expiresAt: time.Now().Add(interactionCandidateTTL)})
	return CommandPreview{PreviewID: id, BaseVersionID: p.headRevision, BaseSequence: p.headSequence, ModelHash: evaluation.modelHash, SuppressionIssues: issues}, m, nil
}
