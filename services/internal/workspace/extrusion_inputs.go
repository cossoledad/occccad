package workspace

import (
	"context"
	"fmt"
	"math"
	"slices"

	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
)

func sketchProfileInputs(f Feature) []SketchProfileInput {
	if f.Profile == "" {
		return nil
	}
	return append([]SketchProfileInput{{SketchID: f.Profile, ProfileSelection: f.ProfileSelection}}, f.AdditionalProfiles...)
}

func profileFeature(f Feature, p SketchProfileInput) Feature {
	if f.Profile != p.SketchID {
		f.ProfileMemberSlot = nil
	}
	f.Profile, f.ProfileSelection, f.AdditionalProfiles = p.SketchID, p.ProfileSelection, nil
	return f
}

// Project the reverse side onto the same validation contract without inheriting
// values, picks or offset expressions from the forward side.
func oppositeLimit(f Feature) Feature {
	return Feature{ID: f.ID, Type: f.Type, BodyID: f.BodyID, Operation: f.Operation, Extent: f.OppositeExtent,
		TerminationPlaneID: f.OppositePlaneID, TerminationPlane: f.OppositePlane, TerminationSurface: f.OppositeSurface, EndOffset: f.OppositeOffset}
}

func validateExtrusionInputs(f Feature, earlier map[string]Feature) error {
	if f.ProfileFace == nil && len(f.AdditionalProfiles) == 0 && f.ExtrusionDirection == nil && f.OppositePlaneID == "" && f.OppositePlane == nil && f.OppositeSurface == nil && f.OppositeExtent == "" {
		return nil
	}
	if !linearExtrudeFeature(f) || f.ThinWall != nil && f.ThinWall.Rib && (f.ProfileFace != nil || len(f.AdditionalProfiles) > 0 || f.OppositeExtent != "") {
		return fmt.Errorf("%w: LINEAR_EXTRUSION_REQUIRED", ErrValidation)
	}
	if f.ExtrusionDirection != nil && f.ExtrusionVector != nil {
		return fmt.Errorf("%w: EXTRUSION_DIRECTION_CONFLICT", ErrValidation)
	}
	if p := f.ProfileFace; p != nil {
		if f.Profile != "" || f.ProfileSelection != nil || f.ProfileMemberSlot != nil || len(f.AdditionalProfiles) > 0 || f.ThinWall != nil || p.SourceFeatureID == "" {
			return fmt.Errorf("%w: PROFILE_FACE_CONFLICT", ErrValidation)
		}
		if err := validateReferencedPlane("", p, earlier); err != nil {
			return fmt.Errorf("PROFILE_FACE_NOT_PLANAR: %w", err)
		}
	}
	if len(f.AdditionalProfiles) > 0 {
		if len(f.AdditionalProfiles) > 31 || f.ThinWall != nil || f.ProfileMemberSlot != nil || f.Profile == "" {
			return fmt.Errorf("%w: EXTRUSION_PROFILE_SET_INVALID", ErrValidation)
		}
		seen := map[string]bool{f.Profile: true}
		for _, p := range f.AdditionalProfiles {
			if seen[p.SketchID] || earlier[p.SketchID].Sketch == nil {
				return fmt.Errorf("%w: EXTRUSION_PROFILE_SET_INVALID", ErrValidation)
			}
			seen[p.SketchID] = true
			if err := validateProfileRegionSelection(profileFeature(f, p)); err != nil {
				return err
			}
		}
	}
	other := oppositeLimit(f)
	if err := validateTerminationPlane(other, earlier); err != nil {
		return fmt.Errorf("OPPOSITE_LIMIT_INVALID: %w", err)
	}
	if err := validateExtrudeTermination(other, earlier); err != nil {
		return fmt.Errorf("OPPOSITE_LIMIT_INVALID: %w", err)
	}
	return nil
}

// Preserve existing primary region/curve IDs. Additional region names are
// qualified by their stable sketch owner, independent of the input order.
func (s *Service) generatorProfileRegions(ctx context.Context, m PartModel, f Feature, request string) (Feature, []geometry.ProfileRegion, []geometry.ProfileOrigin, error) {
	if f.ThinWall != nil {
		return s.thinProfileRegions(ctx, m, f, request)
	}
	if f.ProfileFace != nil {
		return Feature{ID: f.ProfileFace.SourceFeatureID}, nil, nil, nil
	}
	first, regions, err := s.featureProfileRegions(ctx, m, f, request)
	if err != nil || len(f.AdditionalProfiles) == 0 {
		return first, regions, nil, err
	}
	var origins []geometry.ProfileOrigin
	if first.Sketch == nil || len(regions) == 0 {
		return first, nil, nil, fmt.Errorf("%w: EXTRUSION_PROFILE_SET_INVALID", ErrValidation)
	}
	o, _, n, ok := supportFrame(m, first.Sketch.Support)
	if !ok {
		return first, nil, nil, fmt.Errorf("%w: FAILED_SUPPORT", ErrValidation)
	}
	seen := map[string]bool{}
	bind := func(sketch, slot, id string) string {
		derived := id
		if sketch != first.ID {
			derived = "profile/" + sketch + "/" + id
		}
		if !seen[derived] {
			seen[derived] = true
			origins = append(origins, geometry.ProfileOrigin{DerivedID: derived, Sources: []modelcore.SemanticTopologyRef{{FeatureID: sketch, OutputSlot: slot + "/" + id, SourceIDs: []string{id}}}})
		}
		return derived
	}
	qualify := func(owner string, rs []geometry.ProfileRegion, frame *geometry.ProfileFrame) {
		for i := range rs {
			r := &rs[i]
			r.SourceFrame = frame
			r.ID = bind(owner, "PROFILE_REGION", r.ID)
			for _, loop := range append([]geometry.ProfileLoop{r.Outer}, r.Holes...) {
				for j := range loop.Curves {
					c := &loop.Curves[j]
					for _, end := range []string{"/START", "/END"} {
						bind(owner, "PROFILE_VERTEX", c.EntityID+end)
					}
					c.EntityID = bind(owner, "PROFILE_EDGE", c.EntityID)
				}
			}
		}
	}
	qualify(first.ID, regions, nil)
	for _, p := range f.AdditionalProfiles {
		sketch, extra, e := s.featureProfileRegions(ctx, m, profileFeature(f, p), request+"/"+p.SketchID)
		if e != nil {
			return first, nil, nil, fmt.Errorf("PROFILE_INPUT[%s]: %w", p.SketchID, e)
		}
		if sketch.Sketch == nil || len(extra) == 0 || len(regions)+len(extra) > 256 {
			return first, nil, nil, fmt.Errorf("%w: EXTRUSION_PROFILE_SET_INVALID", ErrValidation)
		}
		origin, u, normal, ok := supportFrame(m, sketch.Sketch.Support)
		delta := 0.0
		for j := range 3 {
			delta += (origin[j] - o[j]) * n[j]
		}
		cross := geometryCross(n, normal)
		if !ok || math.Abs(delta) > 1e-7 || math.Hypot(math.Hypot(cross[0], cross[1]), cross[2]) > 1e-9 {
			return first, nil, nil, fmt.Errorf("%w: EXTRUSION_PROFILES_NOT_COPLANAR[%s]", ErrValidation, p.SketchID)
		}
		qualify(sketch.ID, extra, &geometry.ProfileFrame{Origin: origin, Normal: normal, U: u})
		regions = append(regions, extra...)
	}
	return first, regions, origins, nil
}

func (s *Service) extrusionReferences(ctx context.Context, request string, m PartModel, f Feature, pad *geometry.ProfilePad) error {
	if f.ExtrusionVector != nil {
		pad.ExtrusionDirection = *f.ExtrusionVector
	}
	if d := f.ExtrusionDirection; d != nil {
		frame, _, err := s.geometryReferenceFrame(ctx, request+"/direction", m, *d)
		if err != nil {
			return fmt.Errorf("EXTRUSION_DIRECTION_UNRESOLVED: %w", err)
		}
		if frame.point || frame.direction == [3]float64{} {
			return fmt.Errorf("%w: EXTRUSION_DIRECTION_INVALID", ErrValidation)
		}
		pad.ExtrusionDirection = frame.direction
	}
	for _, end := range []struct {
		feature        Feature
		origin, normal *[3]float64
		role           string
	}{
		{f, &pad.TerminationOrigin, &pad.TerminationNormal, "TO_PLANE_TARGET_UNRESOLVED"},
		{oppositeLimit(f), &pad.OppositeOrigin, &pad.OppositeNormal, "OPPOSITE_TARGET_UNRESOLVED"},
	} {
		if end.feature.Extent != "TO_PLANE" {
			continue
		}
		origin, normal, err := s.resolveReferencedPlane(ctx, request+"/"+end.role, m, f.ID, end.feature.TerminationPlaneID, end.feature.TerminationPlane)
		if err != nil {
			return fmt.Errorf("%s: %w", end.role, err)
		}
		*end.origin, *end.normal = origin, normal
	}
	for _, input := range []struct {
		pick   *FeatureSelection
		result **modelcore.SemanticTopologyRef
		role   string
	}{
		{f.TerminationSurface, &pad.TerminationSurface, "TERMINATION_SURFACE_UNRESOLVED"},
		{f.OppositeSurface, &pad.OppositeSurface, "OPPOSITE_TARGET_UNRESOLVED"},
		{f.ProfileFace, &pad.ProfileFace, "PROFILE_FACE_UNRESOLVED"},
	} {
		if input.pick == nil {
			continue
		}
		temp := f
		temp.TerminationSurface = input.pick
		ref, sources, err := s.resolveTerminationSurface(ctx, request+"/"+input.role, m, temp)
		if err != nil {
			return fmt.Errorf("%s: %w", input.role, err)
		}
		*input.result = ref
		for _, source := range sources {
			if !slices.ContainsFunc(pad.Tools, func(a geometry.BodyToolInput) bool {
				return a.BodyID == source.BodyID && a.FeatureID == source.FeatureID
			}) {
				pad.Tools = append(pad.Tools, source)
			}
		}
	}
	return nil
}
