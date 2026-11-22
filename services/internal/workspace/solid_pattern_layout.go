package workspace

import (
	"context"
	"fmt"
	"math"
	"slices"
)

// Slot zero is the reference origin. Other slots survive point replacement and
// list reordering. Deleting a station does not release its slot for a new point.
type PatternPointSlot struct {
	Slot  int            `json:"slot"`
	Point GeometricInput `json:"point"`
}

func solidLayout(kind string) bool {
	return kind == "FOLLOW" || kind == "GRID" || kind == "REFERENCE" || kind == "PATH"
}

func validateLayoutDimensions(p PatternDefinition) error {
	validCount := func(n float64) bool { return n >= 1 && n <= maxPatternMembers && math.Trunc(n) == n }
	if !validCount(p.Count) {
		return fmt.Errorf("%w: PATTERN_COUNT_INVALID", ErrValidation)
	}
	if p.Kind == "GRID" && (!validCount(p.SecondCount) || p.Count*p.SecondCount > maxPatternMembers || !positiveFinite(math.Abs(p.Spacing)) || !positiveFinite(math.Abs(p.SecondSpacing))) {
		return fmt.Errorf("%w: PATTERN_GRID_DIMENSIONS", ErrValidation)
	}
	return nil
}

func activePatternSlots(p *FeaturePattern) []int {
	if p == nil || validateLayoutDimensions(p.PatternDefinition) != nil {
		return nil
	}
	skipped := map[int]bool{}
	for _, id := range p.SkippedSlots {
		skipped[id] = true
	}
	var slots []int
	add := func(id int) {
		if !skipped[id] {
			slots = append(slots, id)
		}
	}
	switch p.Kind {
	case "REFERENCE":
		for _, s := range p.ReferencePoints {
			add(s.Slot)
		}
		slices.Sort(slots)
	case "GRID":
		for row := 0; row < int(p.SecondCount); row++ {
			for col := 0; col < int(p.Count); col++ {
				add(row*maxPatternMembers + col)
			}
		}
	default:
		for i := 0; i < int(p.Count); i++ {
			add(i)
		}
	}
	return slots
}

// A reference pattern inherits placement only. Keep every intervening skip
// separate from the seed recipe, material operation and result ownership.
func referencedLayout(p *FeaturePattern, stages map[string]Feature) (Feature, map[int]bool, error) {
	omit := map[int]bool{}
	seen := map[string]bool{}
	var source Feature
	for p != nil && p.Kind == "FOLLOW" {
		for _, slot := range p.SkippedSlots {
			omit[slot] = true
		}
		source = stages[p.LayoutFeatureID]
		if source.Type != "SOLID_PATTERN" || source.Suppressed || source.Pattern == nil || seen[source.ID] {
			return Feature{}, nil, fmt.Errorf("%w: PATTERN_LAYOUT_SOURCE_UNAVAILABLE", ErrValidation)
		}
		seen[source.ID] = true
		p = source.Pattern
	}
	return source, omit, nil
}

func formalPatternSlots(p *FeaturePattern, stages map[string]Feature) ([]int, error) {
	if p.Kind != "FOLLOW" {
		return activePatternSlots(p), nil
	}
	source, omit, err := referencedLayout(p, stages)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(activePatternSlots(source.Pattern), func(slot int) bool { return omit[slot] }), nil
}

func validateSolidLayout(f Feature) error {
	p := f.Pattern
	if (p.Kind == "FOLLOW") != (p.LayoutFeatureID != "") || p.Kind == "FOLLOW" && (p.Count != 1 || p.Reversed) {
		return fmt.Errorf("%w: PATTERN_LAYOUT_SOURCE_INVALID", ErrValidation)
	}
	if !solidLayout(p.Kind) {
		if p.Path != nil || p.SecondAxis != nil || len(p.ReferencePoints) != 0 || p.SecondCount != 0 || p.SecondSpacing != 0 || p.NextReferenceSlot != 0 {
			return fmt.Errorf("%w: PATTERN_LAYOUT_UNEXPECTED", ErrValidation)
		}
		return nil
	}
	hasSecondAxis := p.SecondAxis != nil
	hasGridInputs := p.SecondCount != 0 || p.SecondSpacing != 0 || p.AxisReference != nil || p.AxisEntityID != ""
	hasPointTable := len(p.ReferencePoints) > 0 || p.NextReferenceSlot != 0
	if f.Type != "SOLID_PATTERN" || p.Distribution != "FIXED_STEP" || p.Phase != 0 || p.CenterReference != nil || p.CenterGeometry != nil || p.DirectionReference != nil {
		return fmt.Errorf("%w: PATTERN_LAYOUT_INVALID", ErrValidation)
	}
	if (p.Kind == "PATH") != (p.Path != nil) || (p.Kind == "GRID") != hasSecondAxis || p.Kind != "GRID" && hasGridInputs || p.Kind != "REFERENCE" && hasPointTable {
		return fmt.Errorf("%w: PATTERN_LAYOUT_INVALID", ErrValidation)
	}
	if path := p.Path; path != nil {
		if path.Kind != "SKETCH" && path.Kind != "RESULT" && !(path.Kind == "TOPOLOGY" && path.Selection != nil && path.Selection.Selection.ExpectedType == "EDGE") {
			return fmt.Errorf("%w: PATTERN_PATH_REQUIRES_WIRE", ErrValidation)
		}
	}
	if err := validateLayoutDimensions(p.PatternDefinition); err != nil {
		return err
	}
	seen := map[int]bool{}
	limit := maxPatternMembers
	if p.Kind != "PATH" {
		limit = maxPatternMembers * maxPatternMembers
	}
	for _, id := range p.SkippedSlots {
		if id <= 0 || id >= limit || seen[id] {
			return fmt.Errorf("%w: PATTERN_SKIPPED_SLOT_INVALID", ErrValidation)
		}
		seen[id] = true
	}
	if p.Kind == "GRID" && p.AxisReference == nil && p.AxisEntityID == "" {
		return fmt.Errorf("%w: PATTERN_FIRST_AXIS_REQUIRED", ErrValidation)
	}
	if p.Kind == "REFERENCE" {
		if p.Count != float64(len(p.ReferencePoints)) || p.Count < 2 || p.NextReferenceSlot < 2 || p.NextReferenceSlot > limit || p.Reversed {
			return fmt.Errorf("%w: PATTERN_REFERENCE_STATIONS_INVALID", ErrValidation)
		}
		clear(seen)
		pointIDs := map[string]bool{}
		for _, station := range p.ReferencePoints {
			id := solidPointIdentity(PatternPointReference{Geometry: &station.Point})
			if pointIDs[id] {
				return fmt.Errorf("%w: PATTERN_REFERENCE_POINT_DUPLICATE", ErrValidation)
			}
			pointIDs[id] = true
			if station.Slot < 0 || station.Slot >= p.NextReferenceSlot || seen[station.Slot] {
				return fmt.Errorf("%w: PATTERN_REFERENCE_SLOT_INVALID", ErrValidation)
			}
			seen[station.Slot] = true
		}
		if !seen[0] {
			return fmt.Errorf("%w: PATTERN_REFERENCE_ORIGIN_REQUIRED", ErrValidation)
		}
	}
	return nil
}

func (s *Service) solidPatternPlacements(ctx context.Context, requestID string, model PartModel, f Feature) ([]PatternPlacement, error) {
	p := f.Pattern
	def, err := s.resolvedSolidPatternDefinition(ctx, requestID, model, f)
	if err != nil {
		return nil, err
	}
	if !solidLayout(p.Kind) {
		return patternPlacements(def)
	}
	if err = validateSolidLayout(f); err != nil {
		return nil, err
	}
	var first, second [3]float64
	points := map[int][3]float64{}
	switch p.Kind {
	case "GRID":
		frame, err := s.solidAxisFrame(ctx, requestID, model, *p.SecondAxis)
		if err != nil {
			return nil, err
		}
		unit := func(v [3]float64) ([3]float64, error) {
			length := math.Sqrt(patternDot(v, v))
			if !positiveFinite(length) {
				return v, fmt.Errorf("%w: PATTERN_DIRECTION_REQUIRED", ErrValidation)
			}
			for i := range v {
				v[i] /= length
			}
			return v, nil
		}
		first, err = unit(def.Direction)
		if err != nil {
			return nil, err
		}
		second, err = unit(frame.direction)
		if err != nil {
			return nil, err
		}
		if math.Abs(patternDot(first, second)) > 1-1e-12 {
			return nil, fmt.Errorf("%w: PATTERN_GRID_AXES_PARALLEL", ErrValidation)
		}
	case "REFERENCE":
		for _, station := range p.ReferencePoints {
			if slices.Contains(p.SkippedSlots, station.Slot) {
				continue
			}
			position, _, err := s.geometryPointPosition(ctx, requestID, model, station.Point)
			if err != nil {
				return nil, err
			}
			for _, other := range points {
				if math.Hypot(math.Hypot(position[0]-other[0], position[1]-other[1]), position[2]-other[2]) <= 1e-7 {
					return nil, fmt.Errorf("%w: PATTERN_REFERENCE_POINTS_COINCIDENT", ErrValidation)
				}
			}
			points[station.Slot] = position
		}
	}
	var out []PatternPlacement
	for _, slot := range activePatternSlots(p) {
		m := [12]float64{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0}
		for i := range 3 {
			switch p.Kind {
			case "GRID":
				a := p.Spacing
				if p.Reversed {
					a = -a
				}
				m[4*i+3] = float64(slot%maxPatternMembers)*a*first[i] + float64(slot/maxPatternMembers)*p.SecondSpacing*second[i]
			case "REFERENCE":
				m[4*i+3] = points[slot][i] - points[0][i]
			}
		}
		out = append(out, PatternPlacement{slot, m})
	}
	return out, nil
}
