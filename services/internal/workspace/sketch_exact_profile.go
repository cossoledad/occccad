package workspace

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"sort"
	"strings"

	"github.com/occccad/occccad/internal/geometry"
)

func (service *Service) buildExactProfileRegions(ctx context.Context, feature Feature, requestID string) ([]geometry.ProfileRegion, error) {
	loops, err := buildProfileLoops(feature, true)
	if err != nil {
		return nil, err
	}
	return service.classifyExactProfileLoops(ctx, feature.ID, loops, requestID)
}

func (service *Service) buildAvailableProfileRegions(ctx context.Context, feature Feature, requestID string) ([]geometry.ProfileRegion, error) {
	return service.availableProfileRegions(ctx, feature, requestID, nil)
}

// Sources are for linked highlighting only. The evaluator consumes the exact
// interval IDs and never substitutes the parent curve in a saved selection.
type partitionProjection struct {
	Regions []geometry.ProfileRegion
	Sources map[string]string
}

func (service *Service) availableProfileRegions(ctx context.Context, feature Feature, requestID string, sources map[string]string) ([]geometry.ProfileRegion, error) {
	loops, err := buildAvailableProfileLoops(feature, true)
	if err != nil {
		return nil, err
	}
	regions, err := service.classifyAvailableProfileLoops(ctx, feature, loops, requestID, sources)
	if err != nil || len(feature.Sketch.InterruptedHoles) == 0 {
		return regions, err
	}
	available := regions[:0]
	for _, region := range regions {
		if len(feature.Sketch.InterruptedHoles[region.ID]) == 0 {
			available = append(available, region)
		}
	}
	return available, nil
}

func (service *Service) classifyAvailableProfileLoops(ctx context.Context, feature Feature, loops []profileLoop, requestID string, sources map[string]string) ([]geometry.ProfileRegion, error) {
	open, err := openProfileCurves(feature, loops)
	if err != nil {
		return nil, err
	}
	if service.worker == nil {
		return service.classifyExactProfileLoops(ctx, feature.ID, loops, requestID)
	}
	input := make([]geometry.ProfileLoop, len(loops))
	for i, l := range loops {
		input[i] = l.value
	}
	partition, err := preparedResult(ctx, &service.prepared, "partition:"+feature.ID, []any{input, open}, func() (partitionProjection, error) {
		parents := map[string]string{}
		regions, err := service.classifyExactProfileLoops(ctx, feature.ID, loops, requestID)
		if err != nil && !strings.Contains(err.Error(), "profile loops intersect or touch") {
			return partitionProjection{}, err
		}
		if err != nil || len(open) > 0 {
			regions, err = service.planarCells(ctx, loops, open, requestID, parents)
			if err != nil {
				return partitionProjection{}, err
			}
			regions, err = identifyProfileRegions(regions)
			if err != nil {
				return partitionProjection{}, err
			}
		} else {
			regions, err = service.withInteriorCells(ctx, regions, requestID)
		}
		return partitionProjection{Regions: regions, Sources: parents}, err
	})
	if err != nil {
		return nil, fmt.Errorf("%w: profile partition: %v", ErrValidation, err)
	}
	if sources != nil {
		for id, parent := range partition.Sources {
			sources[id] = parent
		}
	}
	return partition.Regions, nil
}

func (service *Service) classifyExactProfileLoops(ctx context.Context, featureID string, loops []profileLoop, requestID string) ([]geometry.ProfileRegion, error) {
	if len(loops) == 0 {
		return []geometry.ProfileRegion{}, nil
	}
	input := []geometry.ProfileLoop{}
	for _, loop := range loops {
		for _, curve := range loop.value.Curves {
			if curve.Kind == "SPLINE" && len(curve.Poles) == 0 {
				return nil, fmt.Errorf("%w: spline has no accepted exact canonical curve", ErrValidation)
			}
		}
		input = append(input, loop.value)
	}
	if service.worker == nil {
		return nil, fmt.Errorf("%w: exact profile worker unavailable", ErrValidation)
	}
	regions, err := preparedResult(ctx, &service.prepared, "profile:"+featureID, input, func() ([]geometry.ProfileRegion, error) {
		return service.worker.ClassifySketchProfile(ctx, requestID, input)
	})
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrValidation, err)
	}
	return identifyProfileRegions(regions)
}

func identifyProfileRegions(regions []geometry.ProfileRegion) ([]geometry.ProfileRegion, error) {
	for i := range regions {
		if !strings.HasPrefix(regions[i].ID, "profile-inner:") {
			digest := sha256.Sum256([]byte(regions[i].Outer.ID))
			regions[i].ID = "profile-region:" + hex.EncodeToString(digest[:12])
		}
		sort.Slice(regions[i].Holes, func(a, b int) bool { return regions[i].Holes[a].ID < regions[i].Holes[b].ID })
	}
	sort.Slice(regions, func(a, b int) bool {
		if strings.HasPrefix(regions[a].ID, "profile-inner:") != strings.HasPrefix(regions[b].ID, "profile-inner:") {
			return strings.HasPrefix(regions[b].ID, "profile-inner:")
		}
		return regions[a].ID < regions[b].ID
	})
	return regions, nil
}

func (service *Service) projectExactSketchAnalyses(ctx context.Context, model PartModel) map[string]SketchProfileAnalysis {
	output := projectSketchAnalyses(model)
	for _, feature := range model.Features {
		if feature.Sketch == nil || feature.Suppressed || feature.Sketch.Support.Status == "FAILED_SUPPORT" || feature.Sketch.Support.Status == "BLOCKED" {
			continue
		}
		analysis := output[feature.ID]
		// Connectivity diagnostics are model facts. Curved region validation is
		// performed on the same accepted curves and same kernel as the solid gate.
		if analysis.Status == "EMPTY" {
			continue
		}
		issues := []SketchProfileIssue{}
		var interrupted []string
		for region := range feature.Sketch.InterruptedHoles {
			interrupted = append(interrupted, region)
		}
		sort.Strings(interrupted)
		for _, region := range interrupted {
			issues = append(issues, SketchProfileIssue{Code: "PROFILE_HOLE_OPEN", Message: "内孔边界已断开。请补齐孔边，或删除所有剩余孔边以取消该孔。", EntityIDs: feature.Sketch.InterruptedHoles[region], RegionID: region})
		}
		for _, issue := range analysis.Issues {
			if issue.Code != "INVALID_REGION" {
				issues = append(issues, issue)
			}
		}
		sources := map[string]string{}
		regions, err := service.availableProfileRegions(ctx, feature, "profile-analysis/"+feature.ID, sources)
		analysis.GeometryVerified = service.worker != nil && len(regions) > 0
		analysis.RegionCount = 0
		analysis.LoopCount = 0
		analysis.RegionViews = nil
		analysis.RegionIDs = nil
		analysis.Regions = nil
		if err != nil {
			analysis.Status = "INVALID"
			analysis.Issues = append(issues, SketchProfileIssue{Code: "INVALID_REGION", Message: err.Error(), EntityIDs: []string{}})
		} else {
			if len(issues) == 0 {
				analysis.Status = "CLOSED"
			}
			analysis.Issues = issues
			analysis.Regions = regions
			analysis.RegionCount = len(regions)
			counted := map[string]bool{}
			for _, r := range regions {
				display := profileDisplay(r, sources)
				analysis.RegionViews = append(analysis.RegionViews, display)
				analysis.RegionIDs = append(analysis.RegionIDs, r.ID)
				for _, l := range append([]geometry.ProfileLoop{r.Outer}, r.Holes...) {
					counted[l.ID] = true
				}
				analysis.LoopCount = len(counted)
			}
		}
		output[feature.ID] = analysis
	}
	return output
}

func profileDisplay(r geometry.ProfileRegion, sources map[string]string) SketchProfileRegionView {
	display := SketchProfileRegionView{ID: r.ID, Interior: strings.HasPrefix(r.ID, "profile-inner:"), Outer: sampleProfileLoop(r.Outer)}
	seen := map[string]bool{}
	for _, loop := range append([]geometry.ProfileLoop{r.Outer}, r.Holes...) {
		for _, curve := range loop.Curves {
			id := curve.EntityID
			if source := sources[id]; source != "" {
				id = source
			}
			if !seen[id] {
				display.EntityIDs = append(display.EntityIDs, id)
				seen[id] = true
			}
		}
	}
	sort.Strings(display.EntityIDs)
	for _, hole := range r.Holes {
		display.Holes = append(display.Holes, sampleProfileLoop(hole))
	}
	return display
}
