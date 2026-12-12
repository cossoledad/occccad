package workspace

import (
	"context"
	"fmt"
	"slices"

	"github.com/occccad/occccad/internal/geometry"
)

func validateProfileRegionSelection(feature Feature) error {
	selection := feature.ProfileSelection
	if selection == nil {
		return nil
	}
	if !isSolidGenerator(feature.Type) {
		return fmt.Errorf("%w: profile region selection requires extrude or revolve", ErrValidation)
	}
	switch selection.Mode {
	case "WHOLE_SKETCH":
		if len(selection.RegionIDs) != 0 {
			return fmt.Errorf("%w: whole sketch cannot also specify regions", ErrValidation)
		}
	case "REGIONS":
		if len(selection.RegionIDs) == 0 || len(selection.RegionIDs) > 256 {
			return fmt.Errorf("%w: explicit profile requires 1..256 regions", ErrValidation)
		}
		seen := map[string]bool{}
		for _, id := range selection.RegionIDs {
			if id == "" || seen[id] {
				return fmt.Errorf("%w: invalid or duplicate profile region", ErrValidation)
			}
			seen[id] = true
		}
	default:
		return fmt.Errorf("%w: unknown profile selection mode", ErrValidation)
	}
	return nil
}

// Region identity is the exact Builder's stable outer loop identity. No ordinal,
// point, sampled polygon or geometric similarity participates in resolution.
func selectFeatureProfileRegions(feature Feature, regions []geometry.ProfileRegion) ([]geometry.ProfileRegion, error) {
	if err := validateProfileRegionSelection(feature); err != nil {
		return nil, err
	}
	if feature.ProfileSelection == nil || feature.ProfileSelection.Mode == "WHOLE_SKETCH" {
		return regions, nil
	}
	ids := slices.Clone(feature.ProfileSelection.RegionIDs)
	slices.Sort(ids)
	selected := make([]geometry.ProfileRegion, 0, len(ids))
	for _, id := range ids {
		found := false
		for _, region := range regions {
			if region.ID == id {
				if found {
					return nil, fmt.Errorf("%w: PROFILE_REGION_AMBIGUOUS: %s", ErrValidation, id)
				}
				selected = append(selected, region)
				found = true
			}
		}
		if !found {
			return nil, fmt.Errorf("%w: PROFILE_REGION_MISSING: %s; explicitly reselect the profile region", ErrValidation, id)
		}
	}
	return selected, nil
}

func (s *Service) featureProfileRegions(ctx context.Context, model PartModel, feature Feature, requestID string) (Feature, []geometry.ProfileRegion, error) {
	if feature.ThinWall != nil {
		sketch, regions, _, err := s.thinProfileRegions(ctx, model, feature, requestID)
		return sketch, regions, err
	}
	earlier := map[string]Feature{}
	for _, f := range model.Features {
		if f.ID == feature.ID {
			break
		}
		earlier[f.ID] = f
	}
	sketch, err := resolvePatternSketch(model, earlier, feature.Profile, feature.ProfileMemberSlot)
	if err != nil {
		return Feature{}, nil, err
	}
	var regions []geometry.ProfileRegion
	if feature.ProfileSelection != nil && feature.ProfileSelection.Mode == "REGIONS" {
		for _, id := range feature.ProfileSelection.RegionIDs {
			if sketch.Sketch != nil && len(sketch.Sketch.InterruptedHoles[id]) > 0 {
				return sketch, nil, fmt.Errorf("%w: PROFILE_HOLE_OPEN: 内孔边界未闭合，请修复孔边后更新", ErrValidation)
			}
		}
		regions, err = s.buildAvailableProfileRegions(ctx, sketch, requestID)
	} else {
		regions, err = s.buildExactProfileRegions(ctx, sketch, requestID)
	}
	if err != nil {
		return sketch, nil, err
	}
	selected, err := selectFeatureProfileRegions(feature, regions)
	if err == nil && feature.ProfileSelection != nil && feature.ProfileSelection.Mode == "REGIONS" {
		selected, err = s.combineProfileCells(ctx, selected, requestID)
	}
	return sketch, selected, err
}

// A shared exact interval occurs twice with opposite orientation. Cross its
// twin to continue on the adjacent cell. No vertex proximity or sampled
// geometry participates in boundary reconstruction.
func (s *Service) combineProfileCells(ctx context.Context, selected []geometry.ProfileRegion, request string) ([]geometry.ProfileRegion, error) {
	if len(selected) < 2 {
		return selected, nil
	}
	type half struct {
		curve      geometry.ProfileCurve
		next, twin int
		seen       bool
	}
	var edges []half
	first := map[string]int{}
	pairs := 0
	for _, r := range selected {
		for _, l := range append([]geometry.ProfileLoop{r.Outer}, r.Holes...) {
			start := len(edges)
			for j, c := range l.Curves {
				i := len(edges)
				e := half{curve: c, next: start + (j+1)%len(l.Curves), twin: -1}
				if other, ok := first[c.EntityID]; ok {
					if edges[other].twin != -1 || edges[other].curve.Reversed == c.Reversed {
						return nil, fmt.Errorf("%w: 选区共享边的方向或归属不明确", ErrValidation)
					}
					e.twin = other
					edges[other].twin = i
					pairs++
				} else {
					first[c.EntityID] = i
				}
				edges = append(edges, e)
			}
		}
	}
	if pairs == 0 {
		return selected, nil
	}
	var loops []geometry.ProfileLoop
	for start := range edges {
		if edges[start].seen || edges[start].twin >= 0 {
			continue
		}
		var curves []geometry.ProfileCurve
		i := start
		for !edges[i].seen {
			edges[i].seen = true
			curves = append(curves, edges[i].curve)
			i = edges[i].next
			for edges[i].twin >= 0 {
				if edges[i].seen {
					return nil, fmt.Errorf("%w: 选区无法合并为简单边界", ErrValidation)
				}
				edges[i].seen = true
				i = edges[edges[i].twin].next
			}
		}
		if i != start || len(curves) > 512 {
			return nil, fmt.Errorf("%w: 选区边界未闭合或过于复杂", ErrValidation)
		}
		loops = append(loops, geometry.ProfileLoop{ID: loopID(curves), Curves: curves})
	}
	if len(loops) == 0 {
		return nil, fmt.Errorf("%w: 合并后没有有效边界", ErrValidation)
	}
	merged, err := s.worker.ClassifySketchProfile(ctx, request+"/union", loops)
	if err != nil {
		return nil, fmt.Errorf("%w: 不能合并选区: %v", ErrValidation, err)
	}
	return identifyProfileRegions(merged)
}
