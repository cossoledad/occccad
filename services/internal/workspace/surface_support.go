package workspace

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"

	"github.com/occccad/occccad/internal/modelcore"
)

// Only Input is part of a feature definition. The locator is for highlighting in
// the immutable version that produced the selection and must never be persisted.
type SurfaceSupportOption struct {
	Input       GeometricInput `json:"input"`
	GeometryKey string         `json:"geometryKey,omitempty"`
	LocalID     uint64         `json:"localId,omitempty"`
}

func (s *Service) SurfaceSupportOptions(ctx context.Context, doc, revision string, edges []GeometricInput) ([][]SurfaceSupportOption, error) {
	if revision == "" || len(edges) > 128 {
		return nil, fmt.Errorf("%w: SURFACE_BOUNDARY_CONTROL_INVALID", ErrValidation)
	}
	snapshot, err := s.ReadModelSnapshot(ctx, doc, revision)
	if err != nil {
		return nil, err
	}
	var model PartModel
	if err = json.Unmarshal(snapshot.Model, &model); err != nil {
		return nil, err
	}
	return s.surfaceSupportOptions(ctx, doc, model, edges)
}

func (s *Service) surfaceSupportOptions(ctx context.Context, doc string, model PartModel, edges []GeometricInput) ([][]SurfaceSupportOption, error) {
	features := map[string]*Feature{}
	for i := range model.Features {
		features[model.Features[i].ID] = &model.Features[i]
	}
	memo := map[string][]SurfaceSupportOption{}
	budget := 512
	var visit func(GeometricInput, int) ([]SurfaceSupportOption, error)
	visit = func(input GeometricInput, depth int) ([]SurfaceSupportOption, error) {
		k := surfaceInputKey(input)
		if known, ok := memo[k]; ok {
			return known, nil
		}
		budget--
		if depth > 32 || budget < 0 {
			return nil, fmt.Errorf("%w: SURFACE_CONTROL_BUDGET", ErrValidation)
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		options := []SurfaceSupportOption{}
		if input.Kind == "PLANE" && slices.ContainsFunc(model.DatumPlanes, func(p DatumPlane) bool { return p.ID == input.PlaneID }) {
			return []SurfaceSupportOption{{Input: input}}, nil
		}
		f := features[geometryInputFeatureID(input)]
		if f == nil || f.Suppressed {
			return options, nil
		}
		if pick := input.Selection; pick != nil {
			if pick.Selection.SourceDocumentID != doc {
				return nil, fmt.Errorf("%w: cross-document support", ErrValidation)
			}
			if pick.Selection.ExpectedType == modelcore.PersistentTopologyFace {
				return []SurfaceSupportOption{{Input: input}}, nil
			}
			candidates, err := s.AdjacentSupportFaces(ctx, doc, *pick)
			if err != nil {
				return nil, err
			}
			for _, candidate := range candidates {
				face := *pick
				face.Selection = candidate.Selection
				options = append(options, SurfaceSupportOption{GeometricInput{Kind: "TOPOLOGY", Selection: &face}, candidate.GeometryKey, candidate.LocalID})
			}
			// A wire-only derived result can have no face owners. Follow only
			// operations that preserve every point's carrier, never spatial proximity.
			if len(options) > 0 || pick.Selection.SourceResult == nil {
				memo[k] = options
				return options, nil
			}
		}
		if f.Sketch != nil && input.Kind == "SKETCH" {
			support := f.Sketch.Support
			if support.PersistentSelection != nil && support.Type == "PLANAR_FACE" {
				options = append(options, SurfaceSupportOption{Input: GeometricInput{Kind: "TOPOLOGY", Selection: &FeatureSelection{Selection: *support.PersistentSelection, SourceVersionID: support.SourceVersionID, SourceFeatureID: support.SourceFeatureID}}})
			} else if support.DatumPlaneID != "" && support.Type == "DATUM_PLANE" {
				options = append(options, SurfaceSupportOption{Input: GeometricInput{Kind: "PLANE", PlaneID: support.DatumPlaneID}})
			}
		}
		if input.Kind == "RESULT" && f.Result != nil && f.Result.Domain == "SHEET_SET" && input.ResultID == f.Result.ID {
			manifest, _, err := s.topologyManifestForGeometryKey(ctx, f.Result.GeometryKey)
			if err != nil {
				return nil, err
			}
			if manifest != nil {
				result := manifest.Results[modelcore.GeometryResultReference{FeatureID: f.ID, ResultID: f.Result.ID}]
				faces := 0
				for _, out := range result.GetSemanticOutputs() {
					if topologyType(out.TopologyType) == modelcore.PersistentTopologyFace {
						faces++
					}
				}
				if faces == 1 {
					options = append(options, SurfaceSupportOption{Input: input})
				}
			}
			memo[k] = options
			return options, nil
		}
		if d := f.Geometry; d != nil && len(d.Inputs) > 0 {
			switch d.Kind {
			case "PROJECT", "INTERSECTION":
				carriers := d.Inputs
				if d.Kind == "PROJECT" {
					carriers = carriers[1:]
				}
				for _, carrier := range carriers {
					next, err := visit(carrier, depth+1)
					if err != nil {
						return nil, err
					}
					for _, o := range next {
						if !slices.ContainsFunc(options, func(a SurfaceSupportOption) bool { return sameSurfaceSupport(a.Input, o.Input) }) {
							options = append(options, o)
						}
					}
				}
			case "EXTRACT", "TRIM", "BOUNDARY", "COMPOSITE":
				var err error
				options, err = visit(d.Inputs[0], depth+1)
				if err != nil {
					return nil, err
				}
				if d.Kind == "COMPOSITE" {
					// All spans must share the same owner and face anchor. Creation
					// revisions can differ for selections of that same persistent face.
					for _, next := range d.Inputs[1:] {
						if len(options) == 0 {
							break
						}
						more, err := visit(next, depth+1)
						if err != nil {
							return nil, err
						}
						options = slices.DeleteFunc(slices.Clone(options), func(a SurfaceSupportOption) bool {
							return !slices.ContainsFunc(more, func(b SurfaceSupportOption) bool { return sameSurfaceSupport(a.Input, b.Input) })
						})
					}
				}
			}
		}
		memo[k] = options
		return options, nil
	}
	result := make([][]SurfaceSupportOption, len(edges))
	for i, edge := range edges {
		var err error
		result[i], err = visit(edge, 0)
		if err != nil {
			return nil, err
		}
	}
	return result, nil
}

func sameSurfaceSupport(a, b GeometricInput) bool {
	if a.Selection == nil || b.Selection == nil {
		return surfaceInputKey(a) == surfaceInputKey(b)
	}
	x, y := a.Selection.Selection, b.Selection.Selection
	return a.Selection.SourceFeatureID == b.Selection.SourceFeatureID && x.SourceBodyID == y.SourceBodyID &&
		x.Anchor.FeatureID == y.Anchor.FeatureID && x.Anchor.OutputSlot == y.Anchor.OutputSlot && slices.Equal(x.Anchor.SourceIDs, y.Anchor.SourceIDs) &&
		((x.SourceResult == nil && y.SourceResult == nil) || (x.SourceResult != nil && y.SourceResult != nil && *x.SourceResult == *y.SourceResult))
}

func (s *Service) bindSurfaceSupports(ctx context.Context, doc string, model PartModel, feature *Feature) error {
	d := feature.Geometry
	if d == nil || !slices.Contains([]string{"SURFACE_FILL", "SURFACE_BOUNDARY", "SURFACE_BLEND"}, d.Kind) || d.Surface == nil {
		return nil
	}
	var edges []GeometricInput
	var indices []int
	for i, c := range d.Surface.Boundaries {
		if c.Support == nil && (c.Continuity == "G1" || c.Continuity == "G2") {
			edges = append(edges, c.Boundary)
			indices = append(indices, i)
		}
	}
	if len(edges) == 0 {
		return nil
	}
	if len(edges) > 128 {
		return fmt.Errorf("%w: SURFACE_CONTROL_BUDGET", ErrValidation)
	}
	candidates, err := s.surfaceSupportOptions(ctx, doc, model, edges)
	if err != nil {
		return err
	}
	geometry := *d
	surface := *d.Surface
	surface.Boundaries = slices.Clone(surface.Boundaries)
	for i, options := range candidates {
		if len(options) == 0 {
			return fmt.Errorf("%w: SURFACE_SUPPORT_REQUIRED", ErrValidation)
		}
		if len(options) > 1 {
			return fmt.Errorf("%w: SURFACE_SUPPORT_AMBIGUOUS", ErrValidation)
		}
		surface.Boundaries[indices[i]].Support = &options[0].Input
	}
	geometry.Surface = &surface
	feature.Geometry = &geometry
	return nil
}
