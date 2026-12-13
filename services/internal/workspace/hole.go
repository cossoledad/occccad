package workspace

import (
	"context"
	"encoding/json"
	"fmt"
	"math"

	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
)

func validateHole(f Feature, earlier map[string]Feature) error {
	if f.StartOffset != 0 || f.EndOffset != 0 {
		return fmt.Errorf("%w: HOLE_EXTRUDE_FIELDS_UNSUPPORTED", ErrValidation)
	}
	if k := holeKind(f); k != "SIMPLE" && k != "COUNTERBORE" && k != "COUNTERSINK" {
		return fmt.Errorf("%w: HOLE_KIND_INVALID", ErrValidation)
	}
	if err := validateExtrudeTermination(f, earlier); err != nil {
		return err
	}
	if err := validateTerminationPlane(f, earlier); err != nil {
		return err
	}
	if f.HoleStandard != "" && metricClearanceDiameters[f.HoleStandard] == 0 {
		return fmt.Errorf("%w: HOLE_STANDARD_UNKNOWN", ErrValidation)
	}
	if group := f.HoleGroup; group != nil {
		if len(holePositions(f)) != 0 || (group.Kind != "POINT" && group.Kind != "CIRCLE") || earlier[group.SketchID].Sketch == nil {
			return fmt.Errorf("%w: HOLE_GROUP_INVALID", ErrValidation)
		}
	} else if err := validateHolePositionSet(f); err != nil {
		return err
	}
	if err := validateHoleEngineering(f); err != nil {
		return err
	}
	if f.Sketch != nil || f.ProfileMemberSlot != nil || f.KeepTools || f.Operation != "REMOVE" || f.Profile != "" || f.ProfileSelection != nil || f.NeutralPlane != nil || f.NeutralPlaneID != "" || f.AxisEntityID != "" || len(f.Tools) > 0 || len(f.Selections) > 0 || len(f.Sections) > 0 || f.Pattern != nil || (f.Extent != "BLIND" && f.Extent != "THROUGH_ALL" && !associatedExtrudeExtent(f.Extent)) {
		return fmt.Errorf("%w: HOLE_DEFINITION_INVALID", ErrValidation)
	}
	for _, position := range holePositions(f) {
		p := &position
		if p.Geometry != nil {
			if !validSolidPoint(*p) || f.HoleDirection == nil {
				return fmt.Errorf("%w: HOLE_POINT_AND_DIRECTION_REQUIRED", ErrValidation)
			}
			continue
		}
		if !validHoleReference(*p) {
			return fmt.Errorf("%w: HOLE_SKETCH_LOCATION_REQUIRED", ErrValidation)
		}
		source, ok := earlier[p.SketchID]
		if !ok || source.Type != "SKETCH" || source.Sketch == nil {
			return fmt.Errorf("%w: HOLE_POINT_MUST_BE_UPSTREAM_SKETCH", ErrValidation)
		}
	}
	target := false
	for _, prior := range earlier {
		if prior.BodyID == f.BodyID && isBodyFeature(prior.Type) {
			target = true
		}
	}
	if !target {
		return fmt.Errorf("%w: HOLE_REQUIRES_TARGET_BODY", ErrValidation)
	}
	return nil
}

func validHoleReference(p PatternPointReference) bool {
	r := p.Reference
	if p.AxisEntityID != "" || r.Target != "ENTITY" || r.EntityID == "" || r.ControlPointIndex != nil || r.ControlPointID != "" {
		return false
	}
	switch r.SubElement {
	case "POINT", "CENTER":
		return r.PointID == ""
	case "START", "END":
		return r.PointID != ""
	default:
		return false
	}
}

// Structural identity remains valid after point deletion. Resolution is separate
// so a legal sketch edit can leave an inspectable, explicitly repairable Hole.
func (s *Service) holePointState(ctx context.Context, requestID string, model PartModel, f Feature) FeatureInputResolution {
	f, err := resolveHoleGroup(model, f)
	if err != nil {
		return FeatureInputResolution{Status: modelcore.SelectionMissing, DiagnosticCode: "HOLE_GROUP_UNRESOLVED", Diagnostic: err.Error()}
	}
	if len(holePositions(f)) == 0 {
		return singleHolePointState(model, f)
	}
	for _, p := range holePositions(f) {
		if p.Geometry != nil {
			if _, _, err := s.geometryPointPosition(ctx, requestID, model, *p.Geometry); err != nil {
				return FeatureInputResolution{Status: modelcore.SelectionSourceUnavailable, DiagnosticCode: "HOLE_POINT_UNAVAILABLE", Diagnostic: err.Error()}
			}
			continue
		}
		single := f
		single.HolePoint = &p
		state := singleHolePointState(model, single)
		if state.Status != modelcore.SelectionResolved {
			return state
		}
	}
	return FeatureInputResolution{Status: modelcore.SelectionResolved}
}
func singleHolePointState(model PartModel, f Feature) FeatureInputResolution {
	missing := FeatureInputResolution{Status: modelcore.SelectionMissing, DiagnosticCode: "HOLE_POINT_MISSING", Diagnostic: "定位草图点已失效，请明确重新选择"}
	if f.HolePoint == nil {
		return missing
	}
	for _, sketch := range model.Features {
		if sketch.ID != f.HolePoint.SketchID || sketch.Sketch == nil || sketch.Suppressed {
			continue
		}
		if sketch.Sketch.Support.Status == "FAILED_SUPPORT" || sketch.Sketch.Support.Status == "BLOCKED" {
			return FeatureInputResolution{Status: modelcore.SelectionSourceUnavailable, DiagnosticCode: "HOLE_SUPPORT_UNAVAILABLE", Diagnostic: "请先修复定位草图支撑"}
		}
		for _, e := range sketch.Sketch.Entities {
			if e.ID == f.HolePoint.Reference.EntityID {
				if e.Suppressed {
					return missing
				}
				r := f.HolePoint.Reference
				if r.SubElement == "START" && r.PointID != e.StartPointID || r.SubElement == "END" && r.PointID != e.EndPointID {
					return missing
				}
				_, ok := constraintReferencePoint(r, map[string]SketchEntity{e.ID: e})
				if !ok || !validHoleReference(*f.HolePoint) || e.SourceEntityID != "" {
					return FeatureInputResolution{Status: modelcore.SelectionTypeMismatch, DiagnosticCode: "HOLE_POINT_TYPE_MISMATCH", Diagnostic: "该草图元素不再提供所选孔位"}
				}
				return FeatureInputResolution{Status: modelcore.SelectionResolved}
			}
		}
	}
	return missing
}

func (s *Service) singleHoleInput(ctx context.Context, requestID string, model PartModel, f Feature, direction *datumFrame) (geometry.ProfilePad, error) {
	var origin, u, n [3]float64
	p := *f.HolePoint
	sourceID, id := p.SketchID, p.Reference.EntityID
	var err error
	if p.Geometry != nil {
		if direction == nil || !validSolidPoint(p) {
			return geometry.ProfilePad{}, fmt.Errorf("%w: HOLE_POINT_AND_DIRECTION_REQUIRED", ErrValidation)
		}
		origin, _, err = s.geometryPointPosition(ctx, requestID, model, *p.Geometry)
		id = solidPointIdentity(p)
		sourceID = geometryInputFeatureID(*p.Geometry)
		if p.Geometry.Datum != nil {
			sourceID = p.Geometry.Datum.EntityID
		}
	} else {
		state := singleHolePointState(model, f)
		if state.Status != modelcore.SelectionResolved {
			return geometry.ProfilePad{}, fmt.Errorf("%w: %s: %s", ErrValidation, state.DiagnosticCode, state.Diagnostic)
		}
		origin, err = patternReferencePoint(model, p)
		for _, source := range model.Features {
			if source.ID == p.SketchID && source.Sketch != nil {
				var ok bool
				_, u, n, ok = supportFrame(model, source.Sketch.Support)
				if !ok {
					return geometry.ProfilePad{}, fmt.Errorf("%w: HOLE_SUPPORT_UNAVAILABLE", ErrValidation)
				}
				break
			}
		}
		if p.Reference.SubElement != "POINT" {
			raw, _ := json.Marshal(p.Reference)
			id = "location/" + modelcore.ValueDigest(raw)
		}
	}
	if err != nil {
		return geometry.ProfilePad{}, err
	}
	if direction != nil {
		var ok bool
		n, ok = normalize3(direction.direction)
		if !ok {
			return geometry.ProfilePad{}, fmt.Errorf("%w: HOLE_DIRECTION_INVALID", ErrValidation)
		}
		u, _ = stableSupportX(n, u)
	}
	return geometry.ProfilePad{FeatureID: f.ID, BodyID: f.BodyID, Generator: "HOLE", HoleKind: holeKind(f), RecessDiameter: f.RecessDiameter, RecessDepth: f.RecessDepth, CountersinkAngle: f.CountersinkAngle * math.Pi / 180, BodyOperation: "REMOVE", ProfileFeatureID: sourceID, Extent: f.Extent, Length: f.Depth, Reversed: f.Reversed, PlaneOrigin: origin, PlaneNormal: n, PlaneUDirection: u, Regions: []geometry.ProfileRegion{{ID: "hole/" + sourceID + "/" + id, Outer: geometry.ProfileLoop{ID: "hole-loop/" + id, Curves: []geometry.ProfileCurve{{EntityID: id, Kind: "CIRCLE", Radius: f.Diameter / 2}}}}}}, nil
}

func holeKind(f Feature) string {
	if f.HoleKind == "" {
		return "SIMPLE"
	}
	return f.HoleKind
}

type holeParameter struct {
	slot, label, unit string
	value             float64
	dimension         modelcore.Dimension
}

func holeParameters(f Feature) []holeParameter {
	var result []holeParameter
	if f.HoleStandard == "" {
		result = append(result, holeParameter{"diameter", "Diameter", "mm", f.Diameter, modelcore.LengthDimension})
	}
	if f.Extent == "BLIND" {
		result = append(result, holeParameter{"depth", "Depth", "mm", f.Depth, modelcore.LengthDimension})
	}
	if f.DrillTipAngle != 0 {
		result = append(result, holeParameter{"drillTipAngle", "Drill tip included angle", "deg", f.DrillTipAngle, modelcore.AngleDimension})
	}
	if f.Thread != nil {
		result = append(result, holeParameter{"thread:majorDiameter", "Thread nominal diameter", "mm", f.Thread.MajorDiameter, modelcore.LengthDimension}, holeParameter{"thread:pitch", "Thread pitch", "mm", f.Thread.Pitch, modelcore.LengthDimension}, holeParameter{"thread:depth", "Thread annotation depth", "mm", f.Thread.Depth, modelcore.LengthDimension})
	}
	if holeKind(f) != "SIMPLE" {
		result = append(result, holeParameter{"recessDiameter", "Recess diameter", "mm", f.RecessDiameter, modelcore.LengthDimension})
	}
	if holeKind(f) == "COUNTERBORE" {
		result = append(result, holeParameter{"recessDepth", "Recess depth", "mm", f.RecessDepth, modelcore.LengthDimension})
	}
	if holeKind(f) == "COUNTERSINK" {
		result = append(result, holeParameter{"countersinkAngle", "Countersink angle", "deg", f.CountersinkAngle, modelcore.AngleDimension})
	}
	return result
}
func validateHoleDimensions(f Feature) error {
	if !positiveFinite(f.Diameter) {
		return fmt.Errorf("%w: HOLE_DIAMETER_INVALID", ErrValidation)
	}
	if f.Extent == "BLIND" && !positiveFinite(f.Depth) {
		return fmt.Errorf("%w: HOLE_DEPTH_INVALID", ErrValidation)
	}
	if err := validateHoleEngineering(f); err != nil {
		return err
	}
	if t := f.Thread; t != nil && (!positiveFinite(t.Pitch) || !positiveFinite(t.MajorDiameter) || t.MajorDiameter < f.Diameter || !positiveFinite(t.Depth)) {
		return fmt.Errorf("%w: HOLE_THREAD_ANNOTATION_INVALID", ErrValidation)
	}
	cylinder := holeCylinderDepth(f)
	if f.Extent == "BLIND" && !positiveFinite(cylinder) {
		return fmt.Errorf("%w: HOLE_TIP_EXCEEDS_DEPTH", ErrValidation)
	}
	if f.Thread != nil && f.Extent == "BLIND" && f.Thread.Depth > cylinder {
		return fmt.Errorf("%w: HOLE_THREAD_EXCEEDS_CYLINDER", ErrValidation)
	}
	if holeKind(f) == "SIMPLE" {
		return nil
	}
	if !positiveFinite(f.RecessDiameter) || f.RecessDiameter <= f.Diameter {
		return fmt.Errorf("%w: HOLE_RECESS_DIAMETER_INVALID", ErrValidation)
	}
	depth := f.RecessDepth
	if holeKind(f) == "COUNTERBORE" {
		if !positiveFinite(depth) {
			return fmt.Errorf("%w: HOLE_RECESS_DEPTH_INVALID", ErrValidation)
		}
	} else {
		if !positiveFinite(f.CountersinkAngle) || f.CountersinkAngle >= 180 {
			return fmt.Errorf("%w: HOLE_COUNTERSINK_ANGLE_INVALID", ErrValidation)
		}
		depth = (f.RecessDiameter - f.Diameter) / (2 * math.Tan(f.CountersinkAngle*math.Pi/360))
	}
	if !positiveFinite(depth) || f.Extent == "BLIND" && depth >= cylinder {
		return fmt.Errorf("%w: HOLE_RECESS_EXCEEDS_DEPTH", ErrValidation)
	}
	return nil
}
