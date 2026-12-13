package workspace

import (
	"context"
	"fmt"
	"github.com/occccad/occccad/internal/geometry"
)

type CurveChainReference struct {
	Follow    string               `json:"follow,omitempty"`
	Geometry  *GeometricInput      `json:"geometry,omitempty"`
	SketchID  string               `json:"sketchId"`
	EntityIDs []string             `json:"entityIds"`
	Direction *CurveChainDirection `json:"direction,omitempty"`
	Reversed  bool                 `json:"reversed,omitempty"`
}
type SweepDefinition struct {
	AlignProfile bool                `json:"alignProfile,omitempty"`
	Path         CurveChainReference `json:"path"`
	FrameMode    string              `json:"frameMode"`
	CornerMode   string              `json:"cornerMode"`
}

func sweepChain(model PartModel, f Feature) (Feature, sketchCurveChain, error) {
	if f.Sweep == nil {
		return Feature{}, sketchCurveChain{}, fmt.Errorf("%w: SWEEP_PATH_REQUIRED", ErrValidation)
	}
	var source Feature
	for _, s := range model.Features {
		if s.ID == f.Sweep.Path.SketchID {
			source = s
			break
		}
	}
	path := f.Sweep.Path
	ids, err := chainMembers(source, path.EntityIDs, path.Follow)
	if err != nil {
		return source, sketchCurveChain{}, err
	}
	chains, err := sketchCurveChains(source, ids)
	if err != nil {
		return source, sketchCurveChain{}, err
	}
	if len(chains) != 1 {
		return source, sketchCurveChain{}, fmt.Errorf("%w: SWEEP_REQUIRES_SINGLE_CHAIN", ErrValidation)
	}
	if f.Sweep.Path.Direction != nil {
		chains, err = orientCurveChains(chains, []CurveChainDirection{*f.Sweep.Path.Direction})
		if err != nil {
			return source, sketchCurveChain{}, err
		}
	}
	c := chains[0]
	if f.Sweep.Path.Reversed {
		c = reverseCurveChain(c)
	}
	if path.Follow != "" {
		if c.Closed {
			return source, sketchCurveChain{}, fmt.Errorf("%w: SWEEP_DYNAMIC_PATH_CLOSED", ErrValidation)
		}
		if c.Curves[0].EntityID != path.EntityIDs[0] {
			return source, sketchCurveChain{}, fmt.Errorf("%w: SWEEP_START_CHANGED", ErrValidation)
		}
	}
	return source, c, nil
}
func resolveSweepDirection(model PartModel, f *Feature) error {
	if f.Type != "SWEEP" {
		return nil
	}
	if f.Sweep != nil && f.Sweep.Path.Follow != "" && f.Sweep.Path.Direction == nil && len(f.Sweep.Path.EntityIDs) == 1 {
		copy := *f.Sweep
		copy.Path.Direction = &CurveChainDirection{EntityID: copy.Path.EntityIDs[0]}
		f.Sweep = &copy
	}
	if f.Sweep != nil && f.Sweep.Path.Geometry != nil {
		return nil
	}
	_, chain, err := sweepChain(model, *f)
	if err != nil {
		return err
	}
	if f.Sweep.Path.Direction == nil {
		copy := *f.Sweep
		copy.Path.EntityIDs = append([]string(nil), copy.Path.EntityIDs...)
		c := chain.Curves[0]
		copy.Path.Direction = &CurveChainDirection{EntityID: c.EntityID, Reversed: c.Reversed != copy.Path.Reversed}
		f.Sweep = &copy
	}
	return nil
}
func validateSweep(f Feature, earlier map[string]Feature) error {
	if f.Type != "SWEEP" {
		if f.Sweep != nil {
			return fmt.Errorf("%w: sweep definition requires SWEEP", ErrValidation)
		}
		return nil
	}
	if f.Sweep == nil || (f.Sweep.FrameMode != "CORRECTED_FRENET" && f.Sweep.FrameMode != "FRENET" && f.Sweep.FrameMode != "FIXED") || (f.Sweep.CornerMode != "MITER" && f.Sweep.CornerMode != "G1_ONLY") {
		return fmt.Errorf("%w: SWEEP_DEFINITION_INVALID", ErrValidation)
	}
	if p := f.Sweep.Path; !validChainFollow(p.Follow, p.EntityIDs) || p.Follow != "" && (p.Direction == nil || p.Direction.EntityID != p.EntityIDs[0]) {
		return fmt.Errorf("%w: CHAIN_FOLLOW_INVALID", ErrValidation)
	}
	if input := f.Sweep.Path.Geometry; input != nil {
		if f.Sweep.Path.SketchID != "" || len(f.Sweep.Path.EntityIDs) != 0 || f.Sweep.Path.Direction != nil || (input.Kind != "RESULT" && input.Kind != "TOPOLOGY") {
			return fmt.Errorf("%w: SWEEP_PATH_VARIANT_AMBIGUOUS", ErrValidation)
		}
		check := f
		check.Type = "GEOMETRY"
		check.Geometry = &GeometricFeatureDefinition{Kind: "EXTRACT", Inputs: []GeometricInput{*input}}
		if err := validateGeometricFeature(check, earlier, PartModel{}); err != nil {
			return err
		}
	} else if source, ok := earlier[f.Sweep.Path.SketchID]; !ok || source.Sketch == nil {
		return fmt.Errorf("%w: SWEEP_PATH_REQUIRES_EARLIER_SKETCH", ErrValidation)
	}
	if f.Extent != "" || f.Length != 0 || f.Length2 != 0 || f.Angle != 0 || f.Reversed || f.AxisEntityID != "" {
		return fmt.Errorf("%w: SWEEP_HAS_NO_LINEAR_EXTENT", ErrValidation)
	}
	return nil
}
func (service *Service) sweepPath(ctx context.Context, model PartModel, f Feature) (*geometry.SweepPath, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if f.Sweep != nil && f.Sweep.Path.Geometry != nil {
		input := *f.Sweep.Path.Geometry
		input.Reversed = input.Reversed != f.Sweep.Path.Reversed
		source, err := service.geometrySource(ctx, "sweep-path/"+f.ID, model, input)
		if err != nil {
			return nil, err
		}
		return &geometry.SweepPath{ExactPath: source, FrameMode: f.Sweep.FrameMode, CornerMode: f.Sweep.CornerMode, AlignProfile: f.Sweep.AlignProfile}, nil
	}
	source, chain, err := sweepChain(model, f)
	if err != nil {
		return nil, err
	}
	origin, u, normal, ok := supportFrame(model, source.Sketch.Support)
	if !ok {
		return nil, fmt.Errorf("%w: SWEEP_PATH_SUPPORT_UNAVAILABLE", ErrValidation)
	}
	return &geometry.SweepPath{SketchID: source.ID, ChainID: chain.ID, Curves: chain.Curves, PlaneOrigin: origin, PlaneUDirection: u, PlaneNormal: normal, Closed: chain.Closed, FrameMode: f.Sweep.FrameMode, CornerMode: f.Sweep.CornerMode, AlignProfile: f.Sweep.AlignProfile}, nil
}

func supportSweep(path CurveChainReference) Feature {
	return Feature{Type: "SWEEP", Sweep: &SweepDefinition{Path: path, FrameMode: "CORRECTED_FRENET", CornerMode: "MITER"}}
}

func (s *Service) pathSupport(ctx context.Context, id string, model PartModel, path CurveChainReference, reference *[3]float64) (SketchSupport, error) {
	f := supportSweep(path)
	if err := resolveSweepDirection(model, &f); err != nil {
		return SketchSupport{}, err
	}
	earlier := map[string]Feature{}
	for _, src := range model.Features {
		earlier[src.ID] = src
	}
	if err := validateSweep(f, earlier); err != nil {
		return SketchSupport{}, err
	}
	input, err := s.sweepPath(ctx, model, f)
	if err != nil {
		return SketchSupport{}, err
	}
	origin, normal, err := s.worker.ResolveSweepFrame(ctx, id+"/sweep-frame", input)
	if err != nil {
		return SketchSupport{}, fmt.Errorf("%w: SWEEP_PATH_FRAME_FAILED: %v", ErrValidation, err)
	}
	if reference == nil {
		axis, ok := stableSupportX(normal, [3]float64{})
		if !ok {
			return SketchSupport{}, fmt.Errorf("%w: SWEEP_PATH_SINGULAR", ErrValidation)
		}
		reference = &axis
	} else if _, ok := normalize3(cross3(normal, *reference)); !ok {
		// A new fallback axis would silently rotate an existing section.
		return SketchSupport{}, fmt.Errorf("%w: SWEEP_PATH_SINGULAR", ErrValidation)
	}
	origin, x, normal, err := validatedSupportFrame(origin, *reference, normal)
	if err != nil {
		return SketchSupport{}, err
	}
	source := path.SketchID
	if path.Geometry != nil {
		source = geometryInputFeatureID(*path.Geometry)
	}
	return SketchSupport{Type: "PATH_NORMAL", Plane: "CUSTOM", SweepPath: &f.Sweep.Path, PathReferenceX: reference,
		SourceFeatureID: source, Origin: origin, Normal: normal, XDirection: x, Status: "CONNECTED", OrientationRule: pathSupportOrientationRule}, nil
}

const pathSupportOrientationRule = "PATH_TANGENT_PROJECT_REFERENCE_X"

func currentSupportOrientation(s SketchSupport) bool {
	if s.Type == "PATH_NORMAL" {
		return s.OrientationRule == pathSupportOrientationRule
	}
	return s.OrientationRule == sketchSupportOrientationRule
}
