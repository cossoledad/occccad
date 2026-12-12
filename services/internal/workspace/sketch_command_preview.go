package workspace

import (
	"context"
	"encoding/json"

	"github.com/occccad/occccad/internal/modelcore"
)

// Only the successful production preview return calls this projection. It must
// never derive geometry from operation parameters, meshes, or an old snapshot.
func solvedSketchPreviewCandidates(command modelcore.DomainCommand, model PartModel) []SketchCandidatePreview {
	if command.TypeURI != typeEditSketch {
		return nil
	}
	var payload editSketchPayload
	if json.Unmarshal(command.Payload, &payload) != nil || payload.SketchID == "" {
		return nil
	}
	for _, feature := range model.Features {
		if feature.ID != payload.SketchID || feature.Sketch == nil {
			continue
		}
		// Copy the solved candidate so response consumers cannot mutate another
		// projection's slices or the interaction candidate snapshot.
		raw, err := json.Marshal(SketchCandidatePreview{FeatureID: feature.ID, Entities: feature.Sketch.Entities, Solve: feature.Sketch.Solve})
		if err != nil {
			return nil
		}
		var candidate SketchCandidatePreview
		if json.Unmarshal(raw, &candidate) != nil {
			return nil
		}
		// Offset editing needs the evaluated curves even when no Body
		// consumes this sketch. Keep pointer and drag candidates lightweight.
		for _, op := range payload.Operations {
			if op.Type == "EDIT_OFFSET" {
				projection := visualizationManifest(PartModel{DatumPlanes: model.DatumPlanes, Features: []Feature{feature}})
				candidate.Visualization = &projection
				break
			}
		}
		return []SketchCandidatePreview{candidate}
	}
	return nil
}

// Only an explicit repair preview needs the exact profile projection. Do not
// run profile classification on pointer updates or inspect unrelated sketches.
func (s *Service) sketchPreviewProjection(ctx context.Context, command modelcore.DomainCommand, model PartModel, analyze bool) []SketchCandidatePreview {
	candidates := solvedSketchPreviewCandidates(command, model)
	if !analyze || len(candidates) != 1 {
		return candidates
	}
	for _, f := range model.Features {
		if f.ID == candidates[0].FeatureID {
			profile := s.projectExactSketchAnalyses(ctx, PartModel{Features: []Feature{f}})[f.ID]
			candidates[0].Profile = &profile
			break
		}
	}
	return candidates
}
