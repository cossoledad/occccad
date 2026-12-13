package workspace

import (
	"context"
	"slices"
	"sort"

	"github.com/occccad/occccad/internal/modelcore"
)

// Only a transition from an accepted hole to an incomplete component creates
// a guard. A new open curve, even inside the outer wire, is not hole evidence.
// The guard travels with sketch.model, so replay needs no mutable history lookup.
func (s *Service) protectInterruptedHoles(ctx context.Context, command modelcore.DomainCommand, before, after PartModel, request string) error {
	switch command.TypeURI {
	case typeEditSketch, typeDeletePartNode, typeDeletePartNodes:
	// Geometry edits can open a virtual hole even if incidence is unchanged.
	default:
		return nil // compensation already restores the recorded sketch.model
	}
	consumers := map[string]map[string]bool{}
	for _, feature := range after.Features {
		for _, p := range sketchProfileInputs(feature) {
			f := profileFeature(feature, p)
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
		// A virtual hole needs source-edge evidence too. Remove the sources
		// still forming a hole on this same region from the interrupted set.
		intact := map[string]map[string]bool{}
		sourceID := func(m map[string]string, id string) string {
			if source := m[id]; source != "" {
				return source
			}
			return id
		}
		parents := map[string]string{}
		current, e := s.availableProfileRegions(ctx, f, request+"/current-holes/"+f.ID, parents)
		if e == nil {
			for _, r := range current {
				intact[r.ID] = map[string]bool{}
				for _, h := range r.Holes {
					for _, c := range h.Curves {
						intact[r.ID][sourceID(parents, c.EntityID)] = true
					}
				}
			}
		}
		add := func(region, id string) {
			if !remaining[id] || !selected[region] || intact[region][id] || slices.Contains(f.Sketch.InterruptedHoles[region], id) {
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
		priorSources := map[string]string{}
		regions, err := s.availableProfileRegions(ctx, old, request+"/previous-holes/"+f.ID, priorSources)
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
					add(r.ID, sourceID(priorSources, c.EntityID))
				}
			}
		}
		for _, ids := range f.Sketch.InterruptedHoles {
			sort.Strings(ids)
		}
	}
	return nil
}
