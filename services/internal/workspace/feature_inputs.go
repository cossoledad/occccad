package workspace

import "strings"

// Feature inputs are ordered definition references, never ownership edges.
type featureInput struct {
	EntityKind   string
	Role         string
	FeatureID    string
	EntityID     string
	MemberSlot   *int
	SectionOrder int
}

func featureInputs(f Feature) []featureInput {
	var out []featureInput
	add := func(role, id, entity string, slot *int) {
		if id != "" {
			out = append(out, featureInput{Role: role, EntityKind: "FEATURE", FeatureID: id, EntityID: entity, MemberSlot: slot})
		}
	}
	add("SCOPE_PARENT", f.ScopeOwnerID, "", nil)
	add("PATTERN_PARENT", f.PatternParentID, "", nil)
	add("SPLIT_PARENT", f.SplitParentID, "", nil)
	axis := func(id string) {
		parts := strings.Split(id, ":")
		if len(parts) == 3 && parts[0] == "SKETCH_LINE" {
			add("AXIS", parts[1], parts[2], nil)
		} else if len(parts) > 1 {
			out = append(out, featureInput{Role: "AXIS", EntityKind: parts[0], FeatureID: parts[1], EntityID: strings.Join(parts[2:], ":")})
		}
	}
	if f.Geometry != nil {
		for _, input := range geometryReferences(f.Geometry) {
			appendGeometryReferenceInput(&out, "GEOMETRY_REFERENCE", input)
		}
		for _, input := range f.Geometry.Inputs {
			if input.Kind == "PLANE" {
				out = append(out, featureInput{Role: "GEOMETRY_SUPPORT", EntityKind: "PLANE", FeatureID: input.PlaneID})
			} else {
				add("GEOMETRY_INPUT", geometryInputFeatureID(input), "", nil)
			}
		}
		if c := f.Geometry.Curve; c != nil {
			if c.FramePlaneID != "" {
				out = append(out, featureInput{Role: "CURVE_FRAME", EntityKind: "PLANE", FeatureID: c.FramePlaneID})
			}
			for _, p := range c.Points {
				if p.Reference != nil {
					appendGeometryReferenceInput(&out, "CURVE_POINT", *p.Reference)
				}
				if p.PointID != "" {
					out = append(out, featureInput{Role: "CURVE_POINT", EntityKind: "POINT", FeatureID: p.PointID})
				}
			}
		}
	}
	add("PROFILE", f.Profile, "", f.ProfileMemberSlot)
	for _, p := range f.AdditionalProfiles {
		add("PROFILE", p.SketchID, "", nil)
	}
	if f.OppositePlaneID != "" {
		out = append(out, featureInput{Role: "OPPOSITE_PLANE", EntityKind: "PLANE", FeatureID: f.OppositePlaneID})
	}
	for _, item := range []struct {
		role string
		pick *FeatureSelection
	}{{"OPPOSITE_PLANE", f.OppositePlane}, {"OPPOSITE_SURFACE", f.OppositeSurface}, {"PROFILE_FACE", f.ProfileFace}} {
		if p := item.pick; p != nil {
			add(item.role, p.Selection.Anchor.FeatureID, "", nil)
			add("STAGE", p.SourceFeatureID, "", nil)
		}
	}
	if f.Sketch != nil && f.Sketch.Support.SweepPath != nil {
		p := f.Sketch.Support.SweepPath
		if p.Geometry != nil {
			add("PATH_NORMAL", geometryInputFeatureID(*p.Geometry), "", nil)
		}
		for _, id := range p.EntityIDs {
			add("PATH_NORMAL", p.SketchID, id, nil)
		}
	}
	if f.Sweep != nil {
		if f.Sweep.Path.Geometry != nil {
			add("SWEEP_PATH", geometryInputFeatureID(*f.Sweep.Path.Geometry), "", nil)
		}
		for _, id := range f.Sweep.Path.EntityIDs {
			add("SWEEP_PATH", f.Sweep.Path.SketchID, id, nil)
		}
	}
	if f.ThinWall != nil {
		for _, id := range f.ThinWall.EntityIDs {
			add("THIN_CHAIN", f.Profile, id, f.ProfileMemberSlot)
		}
	}
	if f.HoleGroup != nil {
		add("POSITION", f.HoleGroup.SketchID, "", nil)
	}
	for _, p := range holePositions(f) {
		if p.Geometry != nil {
			appendGeometryReferenceInput(&out, "POSITION", *p.Geometry)
			continue
		}
		add("POSITION", p.SketchID, p.Reference.EntityID, nil)
	}
	if f.HoleDirection != nil {
		appendGeometryReferenceInput(&out, "HOLE_DIRECTION", *f.HoleDirection)
	}
	if f.TerminationPlaneID != "" {
		out = append(out, featureInput{Role: "TERMINATION_PLANE", EntityKind: "PLANE", FeatureID: f.TerminationPlaneID})
	}
	if p := f.TerminationPlane; p != nil {
		add("TERMINATION_PLANE", p.Selection.Anchor.FeatureID, "", nil)
		add("STAGE", p.SourceFeatureID, "", nil)
	}
	if p := f.TerminationSurface; p != nil {
		add("TERMINATION_SURFACE", p.Selection.Anchor.FeatureID, "", nil)
		add("STAGE", p.SourceFeatureID, "", nil)
	}
	for i, b := range []*LoftBoundaryDefinition{f.LoftStart, f.LoftEnd} {
		if b == nil {
			continue
		}
		role := "LOFT_START_SUPPORT"
		if i == 1 {
			role = "LOFT_END_SUPPORT"
		}
		for _, p := range b.Supports {
			add(role, p.Selection.Anchor.FeatureID, "", nil)
			add("STAGE", p.SourceFeatureID, "", nil)
		}
		axis(b.DirectionEntityID)
	}
	for order, s := range f.Sections {
		start := len(out)
		if s.Point != nil && s.Point.Geometry != nil {
			appendGeometryReferenceInput(&out, "SECTION_POINT", *s.Point.Geometry)
		} else if s.Point != nil {
			add("SECTION_POINT", s.Point.SketchID, s.Point.Reference.EntityID, nil)
			axis(s.Point.AxisEntityID)
		} else {
			add("SECTION", s.SketchID, "", s.MemberSlot)
		}
		for i := start; i < len(out); i++ {
			out[i].SectionOrder = order
		}
	}
	forSolidSpatialReference(f, func(role string, input GeometricInput) { appendGeometryReferenceInput(&out, role, input) })
	axis(f.AxisEntityID)
	if f.NeutralPlaneID != "" {
		out = append(out, featureInput{Role: "NEUTRAL_PLANE", EntityKind: "PLANE", FeatureID: f.NeutralPlaneID})
	}
	for _, t := range f.Tools {
		add("TOOL", t.FeatureID, "", nil)
	}
	if f.Pattern != nil {
		add("PATTERN_LAYOUT", f.Pattern.LayoutFeatureID, "", nil)
		if f.Pattern.MirrorPlaneID != "" {
			out = append(out, featureInput{Role: "MIRROR_PLANE", EntityKind: "PLANE", FeatureID: f.Pattern.MirrorPlaneID})
		}
		if f.Pattern.MirrorPlane != nil {
			add("MIRROR_PLANE", f.Pattern.MirrorPlane.Selection.Anchor.FeatureID, "", nil)
		}
		for _, seed := range patternSeeds(f.Pattern) {
			add("SEED", seed.Source.FeatureID, "", nil)
			add("RANGE_START", seed.StartFeatureID, "", nil)
		}
		axis(f.Pattern.AxisEntityID)
		for _, id := range patternReferenceFeatures(f.Pattern.PatternDefinition) {
			add("PATTERN_REFERENCE", id, "", nil)
		}
	}
	if f.Sketch != nil && f.Sketch.Support.DatumPlaneID != "" {
		out = append(out, featureInput{Role: "SUPPORT", EntityKind: "PLANE", FeatureID: f.Sketch.Support.DatumPlaneID})
	}
	if f.Sketch != nil && f.Sketch.Support.PersistentSelection != nil {
		add("SUPPORT", f.Sketch.Support.PersistentSelection.Anchor.FeatureID, "", nil)
		add("STAGE", f.Sketch.Support.SourceFeatureID, "", nil)
	}
	if f.Sketch != nil {
		for _, external := range f.Sketch.ExternalGeometry {
			add("STAGE", external.SourceFeatureID, "", nil)
		}
	}
	if p := f.NeutralPlane; p != nil {
		add("NEUTRAL_PLANE", p.Selection.Anchor.FeatureID, "", nil)
		add("STAGE", p.SourceFeatureID, "", nil)
	}
	for _, p := range f.Selections {
		add("TOPOLOGY", p.Selection.Anchor.FeatureID, "", nil)
		add("STAGE", p.SourceFeatureID, "", nil)
	}
	return out
}
