package workspace

import (
	"context"
	"encoding/json"
	"sort"

	"github.com/occccad/occccad/internal/modelcore"
)

// Only a transition from an accepted hole to an incomplete component creates
// a guard. A new open curve, even inside the outer wire, is not hole evidence.
// The guard travels with sketch.model, so replay needs no mutable history lookup.
func (s *Service) protectInterruptedHoles(ctx context.Context, command modelcore.DomainCommand, before, after PartModel, request string) error {
	switch command.TypeURI {
	case typeEditSketch:
		// Pointer drags and dimension edits preserve the formal incidence graph.
		// Decode only operation names, not the full candidate geometry again.
		var edit struct {
			Operations []struct {
				Type string `json:"type"`
			} `json:"operations"`
		}
		if err := json.Unmarshal(command.Payload, &edit); err != nil {
			return err
		}
		inspect := false
		for _, op := range edit.Operations {
			switch op.Type {
			case "APPLY_DRAG_RESULT", "UPDATE_ENTITY_POINT", "EDIT_SPLINE_POINT", "UPDATE_CONSTRAINT_VALUE":
			default:
				inspect = true
			}
		}
		if !inspect {
			return nil
		}
	case typeDeletePartNode, typeDeletePartNodes:
	default:
		return nil // compensation already restores the recorded sketch.model
	}
	consumers := map[string]map[string]bool{}
	for _, f := range after.Features {
		if f.ProfileSelection == nil || f.ProfileSelection.Mode != "REGIONS" {
			continue
		}
		if consumers[f.Profile] == nil {
			consumers[f.Profile] = map[string]bool{}
		}
		for _, id := range f.ProfileSelection.RegionIDs {
			consumers[f.Profile][id] = true
		}
	}
	previous := map[string]Feature{}
	for _, f := range before.Features {
		if f.Sketch != nil {
			previous[f.ID] = f
		}
	}
	for _, f := range after.Features {
		old := previous[f.ID]
		selected := consumers[f.ID]
		if f.Sketch == nil || old.Sketch == nil || (len(selected) == 0 && len(old.Sketch.InterruptedHoles) == 0) || !needsPartNode(ctx, "feature:"+f.ID) {
			continue
		}
		if len(selected) == 0 {
			f.Sketch.InterruptedHoles = nil
			continue
		}
		entities, err := evaluatedSketchEntities(*f.Sketch)
		if err != nil {
			return err
		}
		remaining := map[string]bool{}
		for _, e := range entities {
			if e.Role == "PROFILE" && !e.Suppressed && e.Kind != "POINT" {
				remaining[e.ID] = true
			}
		}
		closed, err := buildAvailableProfileLoops(f, true)
		if err != nil {
			// Invalid input already fails the solid gate.
			continue
		}
		for _, loop := range closed {
			for _, curve := range loop.value.Curves {
				delete(remaining, curve.EntityID)
			}
		}
		f.Sketch.InterruptedHoles = nil
		if len(remaining) == 0 {
			continue
		}
		add := func(region, id string) {
			if !remaining[id] || !selected[region] {
				return
			}
			if f.Sketch.InterruptedHoles == nil {
				f.Sketch.InterruptedHoles = map[string][]string{}
			}
			f.Sketch.InterruptedHoles[region] = append(f.Sketch.InterruptedHoles[region], id)
		}
		for region, ids := range old.Sketch.InterruptedHoles {
			for _, id := range ids {
				add(region, id)
			}
		}
		// Avoid an exact classification for unrelated edits and for free sketches.
		prior, err := buildAvailableProfileLoops(old, true)
		if err != nil {
			continue
		}
		opened := false
		for _, loop := range prior {
			for _, c := range loop.value.Curves {
				if remaining[c.EntityID] {
					opened = true
					break
				}
			}
		}
		if !opened {
			continue
		}
		regions, err := s.buildAvailableProfileRegions(ctx, old, request+"/previous-holes/"+f.ID)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			// A previously unusable sketch has no accepted hole classification.
			healthy := false
			for _, consumer := range before.Features {
				if consumer.Profile == f.ID && consumer.ProfileSelection != nil && consumer.ProfileSelection.Mode == "REGIONS" && !consumer.Suppressed && consumer.EvaluationStatus == "" {
					healthy = true
					break
				}
			}
			if healthy {
				return err
			}
			continue
		}
		for _, r := range regions {
			for _, h := range r.Holes {
				for _, c := range h.Curves {
					add(r.ID, c.EntityID)
				}
			}
		}
		for _, ids := range f.Sketch.InterruptedHoles {
			sort.Strings(ids)
		}
	}
	return nil
}
