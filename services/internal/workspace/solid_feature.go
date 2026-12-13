package workspace

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strings"

	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
)

var profileGenerators = []string{"PAD", "LINEAR_EXTRUDE", "REVOLVE", "SWEEP"}
var localModifiers = []string{"FILLET", "CHAMFER", "DRAFT", "SHELL", "DELETE_FACE", "MERGE_FACES", "REPLACE_FACE", "SPLIT_FACE", "SPLIT_BODY"}
var geometryBodyKinds = []string{"CYLINDRICAL_WRAP", "THICKEN", "SECTION_SOLID", "CLOSE_SURFACE", "MOVE_PLANAR_FACE", "RESIZE_BORE", "RESIZE_SHAFT", "TRANSLATE_FACE", "ROTATE_FACE"}

// EditableFeatureKinds supplies the discriminator vocabulary to command clients.
// Imported stages and generated Body-result stages are created by their owners.
func EditableFeatureKinds() []string {
	result := []string{"SKETCH", "LOFT", "HOLE", "BOOLEAN", "SOLID_PATTERN", "SKETCH_PATTERN", "GEOMETRY"}
	result = append(result, profileGenerators...)
	result = append(result, localModifiers...)
	result = append(result, geometryBodyKinds...)
	slices.Sort(result)
	return result
}
func isLocalModifier(kind string) bool { return slices.Contains(localModifiers, kind) }
func isSolidGenerator(kind string) bool {
	return slices.Contains(profileGenerators, strings.ToUpper(kind))
}
func isBodyFeature(kind string) bool {
	return kind == "SCOPE_RESULT" || kind == "PATTERN_RESULT" || kind == "SPLIT_RESULT" || isGeometryBodyFeature(kind) || kind == "HOLE" || kind == "SOLID_PATTERN" || kind == "LOFT" || isLocalModifier(kind) || isSolidGenerator(kind) || kind == "IMPORT_BODY" || kind == "BOOLEAN"
}

func validateModifierValues(f Feature) error {
	if len(f.FilletStations) > 0 {
		if f.Type != "FILLET" || f.FilletMode != "VARIABLE_MIDPOINT" || len(f.FilletStations) > 30 {
			return fmt.Errorf("%w: FILLET_STATIONS_INVALID", ErrValidation)
		}
		previous := 0.
		for _, s := range f.FilletStations {
			if !positiveFinite(s.Radius) || !finite(s.Position) || s.Position <= previous || s.Position >= 1 || s.Position == 0.5 {
				return fmt.Errorf("%w: FILLET_STATIONS_INVALID", ErrValidation)
			}
			previous = s.Position
		}
	}
	local := 0
	for _, pick := range f.Selections {
		if pick.LocalValue == nil {
			continue
		}
		local++
		v := *pick.LocalValue
		valid := positiveFinite(v)
		switch f.Type {
		case "FILLET", "CHAMFER":
			valid = valid && f.EdgeScope == "" && f.FilletMode == "" && f.ChamferMode == "" && pick.Selection.ExpectedType == modelcore.PersistentTopologyEdge
		case "SHELL":
			valid = valid && !f.Reversed && pick.Selection.ExpectedType == modelcore.PersistentTopologyFace
		case "DRAFT":
			valid = finite(v) && v != 0 && math.Abs(v) < 90 && pick.Selection.ExpectedType == modelcore.PersistentTopologyFace
		default:
			valid = false
		}
		if !valid {
			return fmt.Errorf("%w: MODIFIER_LOCAL_INVALID", ErrValidation)
		}
	}
	if f.Type == "SHELL" && local > 0 && local == len(f.Selections) {
		return fmt.Errorf("%w: SHELL_OPENING_REQUIRED", ErrValidation)
	}
	if f.SplitOffset != 0 && (!finite(f.SplitOffset) || f.Type != "SPLIT_BODY" && f.Type != "SPLIT_FACE") {
		return fmt.Errorf("%w: SPLIT_OFFSET_INVALID", ErrValidation)
	}
	return nil
}

func validateSolidStage(f Feature, earlier map[string]Feature) error {
	if f.SplitSurface != nil {
		if (f.Type != "SPLIT_BODY" && f.Type != "SPLIT_FACE") || f.SplitOffset != 0 || f.NeutralPlane != nil || f.NeutralPlaneID != "" || (f.SplitSurface.Kind != "RESULT" && f.SplitSurface.Kind != "TOPOLOGY") {
			return fmt.Errorf("%w: SPLIT_SURFACE_INVALID", ErrValidation)
		}
		if err := validateGeometryReference(*f.SplitSurface, earlier, PartModel{}); err != nil {
			return err
		}
	}
	if len(f.LoftGuides) > 0 {
		if f.Type != "LOFT" || len(f.LoftGuides) > 16 || f.Ruled || f.LoftStart != nil || f.LoftEnd != nil {
			return fmt.Errorf("%w: LOFT_GUIDE_END_CONFLICT", ErrValidation)
		}
		for _, guide := range f.LoftGuides {
			if guide.Curve.Kind != "RESULT" && guide.Curve.Kind != "TOPOLOGY" && guide.Curve.Kind != "SKETCH" {
				return fmt.Errorf("%w: LOFT_GUIDE_OPEN_REQUIRED", ErrValidation)
			}
			if len(guide.Anchors) > 0 && len(guide.Anchors) != len(f.Sections) {
				return fmt.Errorf("%w: LOFT_GUIDE_ANCHOR_LOST", ErrValidation)
			}
			if err := validateGeometryReference(guide.Curve, earlier, PartModel{}); err != nil {
				return err
			}
		}
	}
	if err := validateModifierValues(f); err != nil {
		return err
	}
	if f.Type == "SCOPE_RESULT" {
		parent, ok := earlier[f.ScopeOwnerID]
		if !ok || f.BodyID == parent.BodyID || f.ID != scopeResultID(parent.ID, f.BodyID) {
			return fmt.Errorf("%w: INVALID_SCOPE_RESULT", ErrValidation)
		}
	} else if f.ScopeOwnerID != "" {
		return fmt.Errorf("%w: INVALID_SCOPE_OWNER", ErrValidation)
	}
	if err := validateEdgeIntent(f); err != nil {
		return err
	}
	if err := validateExtrusionInputs(f, earlier); err != nil {
		return err
	}
	if (f.ExtrusionDraft != nil || f.ExtrusionVector != nil || f.OppositeExtent != "" || f.OppositeOffset != 0) && (!linearExtrudeFeature(f) || f.ThinWall != nil && f.ThinWall.Rib && (f.ExtrusionDraft != nil || f.OppositeExtent != "" || f.OppositeOffset != 0)) {
		return fmt.Errorf("%w: LINEAR_EXTRUSION_REQUIRED", ErrValidation)
	}

	if (f.Type != "REVOLVE" || f.Extent != "TWO_SIDED") && f.Angle2 != 0 || f.Type == "REVOLVE" && f.Length2 != 0 {
		return fmt.Errorf("%w: INACTIVE_SECOND_LIMIT", ErrValidation)
	}
	if err := validateLoftBoundaries(f, earlier); err != nil {
		return err
	}
	if err := validateSweep(f, earlier); err != nil {
		return err
	}
	if err := validateThinWall(f); err != nil {
		return err
	}
	if f.Type != "BOOLEAN" && f.BooleanResult != nil {
		return fmt.Errorf("%w: Boolean regions require Boolean feature", ErrValidation)
	}
	if f.Type == "HOLE" {
		return validateHole(f, earlier)
	}
	if f.HoleGroup != nil || f.HoleStandard != "" || len(f.HolePoints) > 0 || f.Thread != nil || f.DrillTipAngle != 0 || f.DepthConvention != "" || f.HolePoint != nil || f.HoleKind != "" || f.RecessDiameter != 0 || f.RecessDepth != 0 || f.CountersinkAngle != 0 || f.Diameter != 0 || f.Depth != 0 {
		return fmt.Errorf("%w: hole parameters require HOLE", ErrValidation)
	}
	if associatedExtrudeExtent(f.Extent) {
		if (f.Type != "PAD" && f.Type != "LINEAR_EXTRUDE") || (f.Operation != "ADD" && f.Operation != "REMOVE" && f.Operation != "NEW_BODY") {
			return fmt.Errorf("%w: TO_PLANE requires a single-direction linear extrude or cut", ErrValidation)
		}
	}
	if err := validateExtrudeTermination(f, earlier); err != nil {
		return err
	}
	if err := validateTerminationPlane(f, earlier); err != nil {
		return err
	}

	if err := validateProfileRegionSelection(f); err != nil {
		return err
	}
	if f.Type == "LOFT" {
		if len(f.Sections) < 2 || len(f.Sections) > 32 {
			return fmt.Errorf("%w: loft requires 2..32 sections", ErrValidation)
		}
		seen := map[string]bool{}
		profiles := 0
		for i, section := range f.Sections {
			if section.Point != nil {
				if i != 0 && i != len(f.Sections)-1 {
					return fmt.Errorf("%w: LOFT_POINT_MUST_BE_ENDPOINT", ErrValidation)
				}
				if section.MemberSlot != nil || section.Point.SketchID != section.SketchID || (section.Point.AxisEntityID != "" && section.SketchID != "") {
					return fmt.Errorf("%w: invalid loft point reference", ErrValidation)
				}
				if section.Point.Geometry != nil {
					if !validSolidPoint(*section.Point) || seen[loftSectionIdentity(section)] {
						return fmt.Errorf("%w: invalid loft point", ErrValidation)
					}
					seen[loftSectionIdentity(section)] = true
					continue
				}
				if section.Point.AxisEntityID != "" {
					parts := strings.Split(section.Point.AxisEntityID, ":")
					if len(parts) < 2 || (parts[0] != "AXIS_SYSTEM" && parts[0] != "DATUM_AXIS") {
						return fmt.Errorf("%w: invalid loft datum point", ErrValidation)
					}
					continue
				}
			} else {
				profiles++
			}
			sketch, ok := earlier[section.SketchID]
			if !ok || (sketch.Sketch == nil && sketch.Type != "SKETCH_PATTERN") || seen[loftSectionIdentity(section)] || math.IsNaN(section.SeamAngle) || math.IsInf(section.SeamAngle, 0) {
				return fmt.Errorf("%w: invalid loft section", ErrValidation)
			}
			seen[loftSectionIdentity(section)] = true
		}
		if profiles == 0 {
			return fmt.Errorf("%w: LOFT_REQUIRES_PROFILE_SECTION", ErrValidation)
		}
		if f.Operation != "ADD" && f.Operation != "REMOVE" && f.Operation != "INTERSECT" && f.Operation != "NEW_BODY" {
			return fmt.Errorf("%w: invalid loft operation", ErrValidation)
		}
	}
	if isSolidGenerator(f.Type) {
		if f.Extent != "" && f.Extent != "FINITE" && f.Extent != "SYMMETRIC" && f.Extent != "TWO_SIDED" && f.Extent != "THROUGH_ALL" && f.Extent != "TO_PLANE" && f.Extent != "TO_NEXT" && f.Extent != "TO_LAST" && f.Extent != "TO_SURFACE" {
			return fmt.Errorf("%w: invalid extrude extent", ErrValidation)
		}
		if f.Extent == "THROUGH_ALL" && (f.Type == "REVOLVE" || f.Operation != "REMOVE") {
			return fmt.Errorf("%w: through all requires linear cut", ErrValidation)
		}
	}
	if f.SplitSurface == nil && (f.Type == "DRAFT" || f.Type == "REPLACE_FACE" || f.Type == "SPLIT_FACE" || f.Type == "SPLIT_BODY") {
		if (f.NeutralPlaneID == "") == (f.NeutralPlane == nil) {
			return fmt.Errorf("%w: modifier requires one reference plane", ErrValidation)
		}
		if err := validateReferencedPlane(f.NeutralPlaneID, f.NeutralPlane, earlier); err != nil {
			return err
		}
	}
	if (f.Type == "FILLET" || f.Type == "CHAMFER") && f.EdgeScope == "" && f.ChamferMode == "" && len(f.Selections) > 1 {
		for _, p := range f.Selections {
			if p.Selection.ExpectedType == modelcore.PersistentTopologyFace {
				return fmt.Errorf("%w: %s_SELECTION_INVALID", ErrValidation, f.Type)
			}
		}
	}
	if f.Type == "REPLACE_FACE" && len(f.Selections) != 1 {
		return fmt.Errorf("%w: REPLACE_SINGLE_FACE_REQUIRED", ErrValidation)
	}
	secondary := 0
	for _, pick := range f.Selections {
		if pick.SecondaryFillet {
			secondary++
		}
		if f.FilletMode == "TWO_RADII" && pick.Selection.ExpectedType != modelcore.PersistentTopologyEdge {
			return fmt.Errorf("%w: FILLET_GROUP_INVALID", ErrValidation)
		}
	}
	if f.FilletMode == "TWO_RADII" {
		if f.Type != "FILLET" || f.Length2 != 0 || !positiveFinite(f.FilletRadius2) || secondary == 0 || secondary >= len(f.Selections) {
			return fmt.Errorf("%w: FILLET_GROUP_INVALID", ErrValidation)
		}
	} else if secondary != 0 || f.FilletRadius2 != 0 {
		return fmt.Errorf("%w: FILLET_GROUP_INACTIVE", ErrValidation)
	} else if f.FilletMode != "" && (f.Type != "FILLET" || f.FilletMode != "VARIABLE_MIDPOINT" || len(f.Selections) != 1 || f.Selections[0].Selection.ExpectedType != modelcore.PersistentTopologyEdge || !positiveFinite(f.Length2)) {
		return fmt.Errorf("%w: FILLET_VARIABLE_SINGLE_OPEN_EDGE_REQUIRED", ErrValidation)
	}
	if f.Type == "FILLET" && f.FilletMode == "" && f.Length2 != 0 {
		return fmt.Errorf("%w: FILLET_MODE_REQUIRED", ErrValidation)
	}
	if f.ChamferMode != "" {
		if f.Type != "CHAMFER" || (f.ChamferMode != "TWO_DISTANCES" && f.ChamferMode != "DISTANCE_ANGLE") {
			return fmt.Errorf("%w: CHAMFER_MODE_INVALID", ErrValidation)
		}
		faces := 0
		for _, pick := range f.Selections {
			if pick.Selection.ExpectedType == modelcore.PersistentTopologyFace {
				faces++
			}
		}
		if faces != 1 {
			return fmt.Errorf("%w: CHAMFER_REFERENCE_FACE_REQUIRED", ErrValidation)
		}
	}
	if f.Type == "SPLIT_BODY" {
		if (f.SplitKeepSide != "POSITIVE" && f.SplitKeepSide != "NEGATIVE") || f.SplitBodyID != splitResultBodyID(f.ID) || len(f.Selections) > 1 {
			return fmt.Errorf("%w: SPLIT_DEFINITION_INVALID", ErrValidation)
		}
		found := false
		for _, stage := range earlier {
			if stage.BodyID == f.BodyID && isBodyFeature(stage.Type) && !stage.Suppressed {
				found = true
				break
			}
		}
		if !found {
			return fmt.Errorf("%w: SPLIT_STOCK_REQUIRED", ErrValidation)
		}
	} else if f.SplitKeepSide != "" || f.SplitBodyID != "" {
		return fmt.Errorf("%w: split fields require a body split", ErrValidation)
	}
	if f.Type == "PATTERN_RESULT" {
		parent, ok := earlier[f.PatternParentID]
		if !ok || parent.Type != "SOLID_PATTERN" || f.ID != patternResultStageID(parent.ID, f.BodyID, f.PatternMemberSlot) || f.BodyID == parent.BodyID || f.PatternMemberSlot > 0 && f.BodyID != "body-"+f.ID {
			return fmt.Errorf("%w: PATTERN_RESULT_PARENT_INVALID", ErrValidation)
		}
	} else if f.PatternParentID != "" || f.PatternMemberSlot != 0 {
		return fmt.Errorf("%w: PATTERN_RESULT_FIELDS_UNEXPECTED", ErrValidation)
	}
	if f.Type == "SPLIT_RESULT" {
		parent, ok := earlier[f.SplitParentID]
		if !ok || parent.Type != "SPLIT_BODY" || parent.SplitBodyID != f.BodyID || f.ID != splitResultID(parent.ID) {
			return fmt.Errorf("%w: SPLIT_PARENT_INVALID", ErrValidation)
		}
	} else if f.SplitParentID != "" {
		return fmt.Errorf("%w: invalid split parent", ErrValidation)
	}
	if f.Type == "MERGE_FACES" {
		if !((f.MergeScope == "BODY" && len(f.Selections) == 0) || (f.MergeScope == "SELECTED" && len(f.Selections) >= 2)) {
			return fmt.Errorf("%w: MERGE_FACES_SCOPE_INVALID", ErrValidation)
		}
		found := false
		for _, prior := range earlier {
			if prior.BodyID == f.BodyID && isBodyFeature(prior.Type) && !prior.Suppressed {
				found = true
				break
			}
		}
		if !found {
			return fmt.Errorf("%w: MERGE_FACES_NO_BODY", ErrValidation)
		}
	} else if f.MergeScope != "" {
		return fmt.Errorf("%w: MERGE_FACES_SCOPE_INVALID", ErrValidation)
	}
	if isLocalModifier(f.Type) {
		if (len(f.Selections) == 0 && f.Type != "SPLIT_BODY" && f.Type != "MERGE_FACES") || len(f.Selections) > 128 {
			return fmt.Errorf("%w: modifier requires 1..128 selections", ErrValidation)
		}
		for _, pick := range f.Selections {
			expected := modelcore.PersistentTopologyFace
			if (f.Type == "FILLET" || f.Type == "CHAMFER") && pick.Selection.ExpectedType != modelcore.PersistentTopologyFace {
				expected = modelcore.PersistentTopologyEdge
			}
			if err := pick.Selection.Validate(); err != nil {
				return fmt.Errorf("%w: %v", ErrValidation, err)
			}
			if pick.SourceFeatureID != "" {
				stage, ok := earlier[pick.SourceFeatureID]
				if !ok || stage.BodyID != f.BodyID || !isBodyFeature(stage.Type) {
					return fmt.Errorf("%w: invalid selection source stage", ErrValidation)
				}
			}
			anchor, exists := earlier[pick.Selection.Anchor.FeatureID]
			if pick.SourceVersionID == "" || pick.Selection.SourceBodyID != f.BodyID || pick.Selection.ExpectedType != expected || !exists || anchor.BodyID != f.BodyID {
				return fmt.Errorf("%w: modifier selection must belong to its upstream Body", ErrValidation)
			}
		}
	}
	if f.Type != "BOOLEAN" {
		return nil
	}
	if f.Operation != "ADD" && f.Operation != "REMOVE" && f.Operation != "INTERSECT" {
		return fmt.Errorf("%w: invalid Boolean operation", ErrValidation)
	}
	if len(f.Tools) == 0 || len(f.Tools) > 32 || (f.Operation == "INTERSECT" && len(f.Tools) != 1) {
		return fmt.Errorf("%w: Boolean needs 1..32 tools; intersection needs exactly one", ErrValidation)
	}
	if selection := f.BooleanResult; selection != nil {
		if selection.Mode != "ALL" && selection.Mode != "EXPLICIT" {
			return fmt.Errorf("%w: invalid Boolean result mode", ErrValidation)
		}
		if selection.Mode == "ALL" && len(selection.Regions) != 0 {
			return fmt.Errorf("%w: all results cannot carry explicit regions", ErrValidation)
		}
		if selection.Mode == "EXPLICIT" {
			if len(f.Tools) != 1 || len(selection.Regions) > 128 {
				return fmt.Errorf("%w: explicit Boolean regions require one tool", ErrValidation)
			}
			for _, ref := range selection.Regions {
				if len(ref.Boundary) == 0 || len(ref.Boundary) > 4096 || len(ref.InputDigest) != 71 || len(ref.CellDigest) != 71 {
					return fmt.Errorf("%w: invalid Boolean region reference", ErrValidation)
				}
				for _, token := range ref.Boundary {
					if len(token) != 71 || !strings.HasPrefix(token, "sha256:") {
						return fmt.Errorf("%w: invalid Boolean boundary proof", ErrValidation)
					}
				}
				if !sort.StringsAreSorted(ref.Boundary) {
					return fmt.Errorf("%w: unordered Boolean boundary proof", ErrValidation)
				}
			}
		}
	}
	target := false
	for _, previous := range earlier {
		if previous.BodyID == f.BodyID && isBodyFeature(previous.Type) {
			target = true
		}
	}
	if !target {
		return fmt.Errorf("%w: Boolean target has no upstream solid", ErrValidation)
	}
	seen := map[string]bool{}
	for _, ref := range f.Tools {
		tool, ok := earlier[ref.FeatureID]
		if !ok || tool.BodyID != ref.BodyID || !isBodyFeature(tool.Type) || ref.BodyID == f.BodyID || seen[ref.BodyID] {
			return fmt.Errorf("%w: Boolean tool must be a distinct upstream Body stage", ErrValidation)
		}
		seen[ref.BodyID] = true
	}
	return nil
}

func editSolidDefinition(model PartModel, current *Feature, replacement Feature, sources map[string]modelcore.ValueSource) (json.RawMessage, modelcore.ChangeSet, error) {
	if current == nil || (!isBodyFeature(current.Type) && current.Type != "SKETCH_PATTERN" && current.Type != "GEOMETRY") || current.Type == "IMPORT_BODY" || current.Type == "SPLIT_RESULT" || current.Type == "SCOPE_RESULT" || current.Type == "PATTERN_RESULT" || current.Geometry != nil && current.Geometry.Kind == "IMPORTED" || replacement.Type != current.Type {
		return nil, modelcore.ChangeSet{}, fmt.Errorf("%w: unsupported Feature definition edit", ErrValidation)
	}
	if old, next := current.Pattern, replacement.Pattern; old != nil && next != nil && old.Kind == "REFERENCE" && next.Kind == "REFERENCE" {
		if next.NextReferenceSlot < old.NextReferenceSlot {
			return nil, modelcore.ChangeSet{}, fmt.Errorf("%w: PATTERN_REFERENCE_SLOT_REUSED", ErrValidation)
		}
		previous := map[int]bool{}
		for _, station := range old.ReferencePoints {
			previous[station.Slot] = true
		}
		for _, station := range next.ReferencePoints {
			if station.Slot < old.NextReferenceSlot && !previous[station.Slot] {
				return nil, modelcore.ChangeSet{}, fmt.Errorf("%w: PATTERN_REFERENCE_SLOT_REUSED", ErrValidation)
			}
		}
	}
	setGeometryTolerancePolicy(replacement.Geometry)
	replacement.ID = current.ID
	replacement.ScopeSkipped = false
	if replacement.ScopeOwnerID != "" {
		return nil, modelcore.ChangeSet{}, fmt.Errorf("%w: INVALID_SCOPE_OWNER", ErrValidation)
	}
	if current.Type == "SPLIT_BODY" {
		if replacement.SplitBodyID != "" && replacement.SplitBodyID != current.SplitBodyID {
			return nil, modelcore.ChangeSet{}, fmt.Errorf("%w: split output identity is immutable", ErrValidation)
		}
		replacement.SplitBodyID = current.SplitBodyID
	}
	if err := resolveAutomaticPatternSource(model, &replacement); err != nil {
		return nil, modelcore.ChangeSet{}, err
	}
	if err := resolveSweepDirection(model, &replacement); err != nil {
		return nil, modelcore.ChangeSet{}, err
	}
	if err := resolveThinDirections(model, &replacement); err != nil {
		return nil, modelcore.ChangeSet{}, err
	}
	// Identity and history position belong to the existing feature. Target is an explicit input.
	before := *current
	if current.Type != "BOOLEAN" && (replacement.BodyID != current.BodyID || replacement.GeometricalSetID != current.GeometricalSetID) {
		return nil, modelcore.ChangeSet{}, fmt.Errorf("%w: editing a generator cannot change Body identity", ErrValidation)
	}
	if replacement.HoleStandard != "" && replacement.HoleStandard != before.HoleStandard {
		for _, p := range model.Parameters {
			if p.OwnerFeatureID == before.ID && p.PropertySlot == "diameter" && p.Source.External != nil {
				return nil, modelcore.ChangeSet{}, fmt.Errorf("%w: detach external diameter before selecting a hole standard", ErrValidation)
			}
		}
	}
	beforeParameters := append([]modelcore.ParameterDefinition(nil), model.Parameters...)
	replacement.ID, replacement.Order, replacement.Name = current.ID, current.Order, current.Name
	replacement.Visible = current.Visible
	replacement.Appearance, replacement.ImportedAppearance = current.Appearance, current.ImportedAppearance
	*current = replacement
	normalizePartModel(&model)
	for i := range model.Parameters {
		parameter := &model.Parameters[i]
		if parameter.OwnerFeatureID != current.ID {
			continue
		}
		slot := parameter.PropertySlot
		if source, ok := sources[slot]; ok {
			parameter.Source = source
			continue
		}
		var oldValue, newValue float64
		switch slot {
		case "recessDiameter":
			oldValue, newValue = before.RecessDiameter, replacement.RecessDiameter
		case "recessDepth":
			oldValue, newValue = before.RecessDepth, replacement.RecessDepth
		case "loft:startMagnitude", "loft:endMagnitude":
			old, new := before.LoftStart, replacement.LoftStart
			if slot == "loft:endMagnitude" {
				old, new = before.LoftEnd, replacement.LoftEnd
			}
			if old != nil {
				oldValue = old.Magnitude
			}
			if new != nil {
				newValue = new.Magnitude
			}
		case "drillTipAngle":
			oldValue, newValue = before.DrillTipAngle, replacement.DrillTipAngle
		case "thread:majorDiameter", "thread:pitch", "thread:depth":
			if before.Thread != nil {
				if slot == "thread:majorDiameter" {
					oldValue = before.Thread.MajorDiameter
				} else if slot == "thread:pitch" {
					oldValue = before.Thread.Pitch
				} else {
					oldValue = before.Thread.Depth
				}
			}
			if replacement.Thread != nil {
				if slot == "thread:majorDiameter" {
					newValue = replacement.Thread.MajorDiameter
				} else if slot == "thread:pitch" {
					newValue = replacement.Thread.Pitch
				} else {
					newValue = replacement.Thread.Depth
				}
			}
		case "countersinkAngle":
			oldValue, newValue = before.CountersinkAngle, replacement.CountersinkAngle
		case "diameter":
			oldValue, newValue = before.Diameter, replacement.Diameter
		case "depth":
			oldValue, newValue = before.Depth, replacement.Depth
		case "length":
			oldValue, newValue = before.Length, replacement.Length
		case "filletRadius2":
			oldValue, newValue = before.FilletRadius2, replacement.FilletRadius2
		case "length2":
			oldValue, newValue = before.Length2, replacement.Length2
		case "thin:thickness", "thin:thickness2":
			if before.ThinWall != nil {
				oldValue = before.ThinWall.Thickness
				if slot == "thin:thickness2" {
					oldValue = before.ThinWall.Thickness2
				}
			}
			if replacement.ThinWall != nil {
				newValue = replacement.ThinWall.Thickness
				if slot == "thin:thickness2" {
					newValue = replacement.ThinWall.Thickness2
				}
			}
		case "extrusionDraft":
			oldValue, newValue = extrusionDraftDegrees(before), extrusionDraftDegrees(replacement)
		case "oppositeOffset":
			oldValue, newValue = before.OppositeOffset, replacement.OppositeOffset
		case "splitOffset":
			oldValue, newValue = before.SplitOffset, replacement.SplitOffset
		case "startOffset":
			oldValue, newValue = before.StartOffset, replacement.StartOffset
		case "endOffset":
			oldValue, newValue = before.EndOffset, replacement.EndOffset
		case "angle2":
			oldValue, newValue = before.Angle2, replacement.Angle2
		case "angle":
			oldValue, newValue = before.Angle, replacement.Angle
		default:
			oldGeometry, oldExists := geometryParameterValue(before.Geometry, slot)
			newGeometry, newExists := geometryParameterValue(replacement.Geometry, slot)
			found := oldExists && newExists
			if found {
				oldValue, newValue = oldGeometry, newGeometry
			}
			if replacement.Pattern != nil && before.Pattern != nil {
				for _, p := range patternParameters(&replacement.Pattern.PatternDefinition) {
					if slot == "pattern:"+p.slot {
						newValue = p.value
						found = true
					}
				}
				for _, p := range patternParameters(&before.Pattern.PatternDefinition) {
					if slot == "pattern:"+p.slot {
						oldValue = p.value
					}
				}
			}
			if !found {
				continue
			}
		}
		if oldValue != newValue {
			quantity, err := modelcore.NewQuantity(newValue, parameter.DisplayUnit)
			if err != nil {
				return nil, modelcore.ChangeSet{}, err
			}
			parameter.Source = modelcore.ValueSource{Literal: &quantity}
		}
	}
	if err := validateAndResolvePartParameters(&model); err != nil {
		return nil, modelcore.ChangeSet{}, err
	}
	change, err := modelcore.NewChange(modelcore.ChangeUpdate, modelcore.PropertyAddress{EntityID: current.ID, SlotID: "entity"}, featureHistoryDefinition(before), featureHistoryDefinition(*current))
	if err != nil {
		return nil, modelcore.ChangeSet{}, err
	}
	next, err := json.Marshal(model)
	changes, seeds := appendParameterLifecycleChanges([]modelcore.ModelChange{change}, []modelcore.DependencyKey{modelcore.DependencyKey("feature:" + current.ID)}, beforeParameters, model.Parameters)
	currentSources := make(map[string]modelcore.ValueSource, len(model.Parameters))
	for _, parameter := range model.Parameters {
		currentSources[parameter.ParameterID] = parameter.Source
	}
	for _, old := range beforeParameters {
		if source, ok := currentSources[old.ParameterID]; ok && !reflect.DeepEqual(old.Source, source) {
			c, _ := modelcore.NewChange(modelcore.ChangeUpdate, modelcore.PropertyAddress{EntityID: old.ParameterID, SlotID: "parameter.source"}, old.Source, source)
			changes = append(changes, c)
		}
	}
	return next, modelcore.ChangeSet{Changes: changes, ImpactSeeds: seeds}, err
}

func (s *Service) booleanToolInputs(ctx context.Context, requestID string, model PartModel, feature Feature) ([]geometry.BodyToolInput, error) {
	tools := make([]geometry.BodyToolInput, 0, len(feature.Tools))
	for _, ref := range feature.Tools {
		index := -1
		for i, f := range model.Features {
			if f.ID == ref.FeatureID {
				index = i
				break
			}
		}
		if index < 0 {
			return nil, fmt.Errorf("%w: Boolean input stage missing", ErrValidation)
		}
		prefix := model
		prefix.Features = append([]Feature(nil), model.Features[:index+1]...)
		key, err := s.evaluateBodyPrefix(ctx, requestID+"/tool/"+ref.FeatureID, prefix, ref.BodyID)
		if err != nil {
			return nil, err
		}
		manifest, _, err := s.topologyManifestForGeometryKey(ctx, key)
		if err != nil {
			return nil, err
		}
		if manifest == nil || !topologyHistoryComplete(manifest) || manifest.Tips[ref.BodyID] == nil || manifest.Tips[ref.BodyID].FeatureId != ref.FeatureID {
			return nil, fmt.Errorf("%w: Boolean tool requires complete current topology history", ErrValidation)
		}
		brep, err := s.brepArtifactReference(ctx, key)
		if err != nil {
			return nil, err
		}
		naming, err := s.representationObject(ctx, key, "NAMING")
		if err != nil {
			return nil, err
		}
		tools = append(tools, geometry.BodyToolInput{BodyID: ref.BodyID, FeatureID: ref.FeatureID, BRep: brep, Naming: geometry.ArtifactReference{Backend: naming.Backend, ObjectKey: naming.Key, SHA256: naming.SHA256, Size: naming.Size, ContentType: naming.ContentType}})
	}
	return tools, nil
}

// Consumption is model semantics, independent of definition visibility. Tools
// retain their definitions, history, and artifacts for editing and downstream reads.
func bodyConsumed(model PartModel, bodyID string) bool {
	for _, f := range model.Features {
		if strings.EqualFold(f.Type, "BOOLEAN") && !f.Suppressed && !f.KeepTools {
			for _, tool := range f.Tools {
				if tool.BodyID == bodyID {
					return true
				}
			}
		}
	}
	return false
}

func featureParameterExpressions(model PartModel, feature Feature, expressions map[string]string) (map[string]modelcore.ValueSource, error) {
	sources := map[string]modelcore.ValueSource{}
	names := map[string]modelcore.ParameterBinding{}
	for _, p := range model.Parameters {
		names[p.Key] = modelcore.ParameterBinding{ParameterID: p.ParameterID, Dimension: p.Dimension}
	}
	for slot, text := range expressions {
		if feature.Geometry != nil {
			found := false
			for _, p := range geometryParameters(feature.Geometry) {
				if p.slot != slot {
					continue
				}
				found = true
				qualified, err := resolveQualifiedParameterSource(model, text)
				if err != nil {
					return nil, err
				}
				expression, err := modelcore.CompileExpression(qualified, names, p.dimension, p.unit)
				if err != nil {
					return nil, fmt.Errorf("%w: %w", ErrValidation, err)
				}
				sources[slot] = modelcore.ValueSource{Expression: &expression}
				break
			}
			if !found {
				return nil, fmt.Errorf("%w: unknown geometry parameter %s", ErrValidation, slot)
			}
			continue
		}

		if slot == "oppositeOffset" || slot == "startOffset" || slot == "endOffset" || slot == "thin:thickness" || slot == "thin:thickness2" {
			active := false
			for _, p := range append(extrudeParameters(feature), thinWallParameters(feature)...) {
				if p.slot == slot {
					active = true
				}
			}
			if !active {
				return nil, fmt.Errorf("%w: inactive feature parameter %s", ErrValidation, slot)
			}
		}
		if feature.Type == "HOLE" {
			found := false
			for _, p := range holeParameters(feature) {
				if p.slot == slot {
					found = true
				}
			}
			if !found {
				return nil, fmt.Errorf("%w: HOLE_PARAMETER_UNSUPPORTED: %s", ErrValidation, slot)
			}
		}
		dimension := modelcore.LengthDimension
		if feature.Type == "HOLE" {
			for _, p := range holeParameters(feature) {
				if p.slot == slot {
					dimension = p.dimension
				}
			}
		} else if slot == "loft:startMagnitude" || slot == "loft:endMagnitude" {
			active := false
			for _, p := range loftBoundaryParameters(feature) {
				if p.slot == slot {
					active = true
				}
			}
			if !active {
				return nil, fmt.Errorf("%w: inactive loft boundary magnitude", ErrValidation)
			}
			dimension = modelcore.Dimensionless
		} else if slot == "splitOffset" {
			if feature.Type != "SPLIT_BODY" && feature.Type != "SPLIT_FACE" {
				return nil, fmt.Errorf("%w: SPLIT_OFFSET_INVALID", ErrValidation)
			}
		} else if slot == "filletRadius2" {
			if feature.FilletMode != "TWO_RADII" {
				return nil, fmt.Errorf("%w: FILLET_GROUP_INACTIVE", ErrValidation)
			}
		} else if slot == "extrusionDraft" {
			if feature.ExtrusionDraft == nil {
				return nil, fmt.Errorf("%w: inactive extrusion draft", ErrValidation)
			}
			dimension = modelcore.AngleDimension
		} else if slot == "angle" || slot == "angle2" {
			dimension = modelcore.AngleDimension
		} else if slot != "length" && slot != "length2" && slot != "startOffset" && slot != "endOffset" && slot != "oppositeOffset" && slot != "thin:thickness" && slot != "thin:thickness2" {
			found := false
			if feature.Pattern != nil {
				for _, p := range patternParameters(&feature.Pattern.PatternDefinition) {
					if slot == "pattern:"+p.slot {
						dimension = p.dimension
						found = true
					}
				}
			}
			if !found {
				return nil, fmt.Errorf("%w: unknown feature parameter", ErrValidation)
			}
		}
		qualified, err := resolveQualifiedParameterSource(model, text)
		if err != nil {
			return nil, err
		}
		expression, err := modelcore.CompileExpression(qualified, names, dimension, defaultParameterUnit(dimension))
		if err != nil {
			return nil, fmt.Errorf("%w: %w", ErrValidation, err)
		}
		sources[slot] = modelcore.ValueSource{Expression: &expression}
	}
	return sources, nil
}

func (s *Service) modifierInput(ctx context.Context, requestID string, model PartModel, feature Feature) (geometry.ProfilePad, error) {
	spec := geometry.ProfilePad{FeatureID: feature.ID, BodyID: feature.BodyID, Generator: feature.Type, Length: feature.Length, Length2: feature.Length2, ChamferMode: feature.ChamferMode, RevolveAngle: feature.Angle * math.Pi / 180, Reversed: feature.Reversed}
	index := -1
	for i, f := range model.Features {
		if f.ID == feature.ID {
			index = i
			break
		}
	}
	if index < 0 {
		return spec, fmt.Errorf("%w: modifier stage missing", ErrValidation)
	}
	if feature.Type == "MERGE_FACES" && feature.MergeScope == "BODY" {
		// Scope is explicit. Losing a selection must never widen to the entire Body.
		spec.Generator = "MERGE_FACES_BODY"
		return spec, nil
	}
	prefix := model
	prefix.Features = append([]Feature(nil), model.Features[:index]...)
	key, err := s.evaluateBodyPrefix(ctx, requestID+"/input/"+feature.ID, prefix, feature.BodyID)
	if err != nil {
		return spec, err
	}
	if feature.EdgeScope != "" {
		spec.BoundedEdgeSet = true
		spec.Selections, err = s.edgeIntentMembers(ctx, key, feature)
		return spec, err
	}
	for _, pick := range feature.Selections {
		resolution, err := s.resolveFeaturePick(ctx, pick, key)
		if err != nil {
			return spec, err
		}
		if resolution.Status != modelcore.SelectionResolved || len(resolution.Candidates) != 1 {
			return spec, fmt.Errorf("%w: %s: %s", ErrValidation, resolution.Status, resolution.DiagnosticCode)
		}
		spec.Selections = append(spec.Selections, resolution.Candidates[0].SemanticRef)
		if pick.LocalValue != nil {
			v := *pick.LocalValue
			if feature.Type == "DRAFT" {
				v *= math.Pi / 180
			}
			spec.LocalValues = append(spec.LocalValues, geometry.LocalValue{Selection: resolution.Candidates[0].SemanticRef, Value: v})
		}
		if pick.SecondaryFillet {
			spec.SecondaryFilletEdges = append(spec.SecondaryFilletEdges, resolution.Candidates[0].SemanticRef)
			spec.Length2 = feature.FilletRadius2
		}
	}
	spec.FilletStations = feature.FilletStations
	if feature.Type == "DRAFT" && feature.AxisReference != nil {
		axis, err := s.solidAxisFrame(ctx, requestID+"/pull", prefix, *feature.AxisReference)
		if err != nil {
			return spec, err
		}
		spec.DraftPullDirection = axis.direction
	}
	if feature.Type == "SPLIT_FACE" && feature.SplitSurface != nil {
		spec.SplitSurface, err = s.geometrySource(ctx, requestID+"/split-surface", prefix, *feature.SplitSurface)
		if err != nil {
			return spec, err
		}
	} else if feature.Type == "DRAFT" || feature.Type == "REPLACE_FACE" || feature.Type == "SPLIT_FACE" {
		spec.NeutralOrigin, spec.NeutralNormal, err = s.resolveReferencedPlane(ctx, requestID, model, feature.ID, feature.NeutralPlaneID, feature.NeutralPlane)
		if err != nil {
			return spec, err
		}
		if feature.Type == "SPLIT_FACE" {
			offsetSplitPlane(&spec, feature.SplitOffset)
		}
	}

	return spec, nil
}

var featureFailurePattern = regexp.MustCompile(`FEATURE_FAILED\[([^\]]+)\]`)

type solidEvaluationFailure struct{ cause error }

func (f *solidEvaluationFailure) Error() string { return f.cause.Error() }
func (f *solidEvaluationFailure) Unwrap() error { return f.cause }
func markSolidFailure(model *PartModel, featureID, diagnostic string) {
	graph, _, err := buildPartEvaluation(*model, "", "", nil, nil)
	if err != nil {
		return
	}
	affected := map[string]bool{}
	for _, key := range graph.DirtyClosure([]modelcore.DependencyKey{modelcore.DependencyKey("feature:" + featureID)}) {
		affected[strings.TrimPrefix(string(key), "feature:")] = true
	}
	for i := range model.Features {
		feature := &model.Features[i]
		if !affected[feature.ID] {
			continue
		}
		feature.EvaluationStatus = "BLOCKED"
		feature.Diagnostic = "Upstream feature " + featureID + " failed"
		if feature.ID == featureID {
			feature.EvaluationStatus = "FAILED"
			feature.Diagnostic = diagnostic
		}
		if index := bodyIndex(*model, feature.BodyID); index >= 0 {
			model.Bodies[index].GeometryKey = ""
		}
	}
}

func featureHistoryDefinition(feature Feature) Feature {
	feature.ScopeSkipped = false
	feature.Result = nil
	feature.EvaluationStatus = ""
	feature.Diagnostic = ""
	return feature
}

func featureInputIDs(feature Feature) []string {
	var ids []string
	for _, input := range featureInputs(feature) {
		if input.EntityKind == "FEATURE" {
			ids = append(ids, input.FeatureID)
		}
	}
	if feature.Sketch != nil {
		for _, p := range feature.Sketch.Patterns {
			for _, id := range patternReferenceFeatures(p.PatternDefinition) {
				if id != feature.ID {
					ids = append(ids, id)
				}
			}
		}
	}
	return uniqueAssociationIDs(ids)
}

func partHasFailedFeature(model PartModel) bool {
	for _, v := range model.DatumPoints {
		if v.EvaluationStatus != "" {
			return true
		}
	}
	for _, v := range model.DatumPlanes {
		if v.EvaluationStatus != "" {
			return true
		}
	}
	for _, v := range model.DatumAxes {
		if v.EvaluationStatus != "" {
			return true
		}
	}
	for _, feature := range model.Features {
		if feature.EvaluationStatus == "FAILED" || feature.EvaluationStatus == "BLOCKED" {
			return true
		}
	}
	return false
}

// loftGeometrySections is shared by definition preparation and every evaluation path.
func (s *Service) loftGeometrySections(ctx context.Context, requestID string, model PartModel, feature Feature, earlier map[string]Feature) ([]geometry.LoftSection, error) {
	result := make([]geometry.LoftSection, 0, len(feature.Sections))
	for _, section := range feature.Sections {
		value := geometry.LoftSection{SketchID: section.SketchID, Reversed: section.Reversed, SeamEntityID: section.SeamEntityID, SeamAngle: section.SeamAngle * math.Pi / 180, CorrespondenceResolved: section.CorrespondenceResolved}
		if section.Bore != nil {
			bore := *section.Bore
			bore.SeamAngle *= math.Pi / 180
			value.Bore = &bore
		}
		if section.Point != nil {
			if section.Point.Geometry != nil {
				point, _, err := s.geometryPointPosition(ctx, requestID, model, *section.Point.Geometry)
				if err != nil {
					return nil, err
				}
				value.Point = point
				value.PointID = solidPointIdentity(*section.Point)
				value.SketchID = value.PointID
				result = append(result, value)
				continue
			}
			point, err := patternReferencePoint(model, *section.Point)
			if err != nil {
				return nil, fmt.Errorf("%w: LOFT_POINT_UNAVAILABLE: %v", ErrValidation, err)
			}
			ref := section.Point.Reference
			value.PointID = ref.Target + "/" + ref.EntityID + "/" + ref.SubElement + "/" + ref.PointID
			if section.Point.AxisEntityID != "" {
				value.PointID = section.Point.AxisEntityID
				value.SketchID = section.Point.AxisEntityID
			}
			value.Point = point
		} else {
			sketch, err := resolvePatternSketch(model, earlier, section.SketchID, section.MemberSlot)
			if err != nil {
				return nil, err
			}
			regions, err := s.buildExactProfileRegions(ctx, sketch, requestID+"/section/"+sketch.ID)
			if err != nil {
				return nil, err
			}
			if len(regions) != 1 || len(regions[0].Holes) > 1 {
				return nil, fmt.Errorf("%w: loft requires one closed region with at most one inner loop", ErrValidation)
			}
			origin, u, normal, ok := supportFrame(model, sketch.Sketch.Support)
			if !ok {
				return nil, fmt.Errorf("%w: loft section support unavailable", ErrValidation)
			}
			value.SketchID = sketch.ID
			value.Region = regions[0]
			value.Origin = origin
			value.Normal = normal
			value.UDirection = u
			if section.MemberSlot != nil {
				for _, curve := range regions[0].Outer.Curves {
					if patternMemberID(section.SketchID, *section.MemberSlot, curve.EntityID) == section.SeamEntityID {
						value.SeamEntityID = curve.EntityID
						break
					}
				}
			}
		}
		result = append(result, value)
	}
	return result, nil
}

// A whole point-only sketch is an unambiguous endpoint selection. Bind once to
// its stable entity, before profile validation; never reinterpret an accepted
// profile or replace an existing point reference after upstream edits.
func bindLoftPointSketches(sections []LoftSection, earlier map[string]Feature) ([]LoftSection, error) {
	result := append([]LoftSection(nil), sections...)
	for i := range result {
		section := &result[i]
		if section.Point != nil || section.CorrespondenceResolved || section.SeamEntityID != "" || section.MemberSlot != nil {
			continue
		}
		sketch, ok := earlier[section.SketchID]
		if !ok || sketch.Suppressed || sketch.Sketch == nil || len(sketch.Sketch.ExternalGeometry) > 0 {
			continue
		}
		entities, err := evaluatedSketchEntities(*sketch.Sketch)
		if err != nil {
			return nil, err
		}
		if len(entities) == 0 {
			continue
		}
		onlyPoints := true
		for _, entity := range entities {
			if entity.Kind != "POINT" {
				onlyPoints = false
				break
			}
		}
		if !onlyPoints {
			continue
		}
		if len(entities) != 1 {
			return nil, fmt.Errorf("%w: LOFT_POINT_SELECTION_AMBIGUOUS: select one point", ErrValidation)
		}
		section.Point = &PatternPointReference{SketchID: section.SketchID, Reference: SketchGeometryRef{Target: "ENTITY", EntityID: entities[0].ID, SubElement: "POINT"}}
		section.Reversed = false
		section.SeamAngle = 0
	}
	return result, nil
}

func (s *Service) prepareLoftDefinition(ctx context.Context, requestID string, model PartModel, feature *Feature) error {
	if feature.Type != "LOFT" {
		return nil
	}
	earlier := map[string]Feature{}
	for _, f := range model.Features {
		if f.ID == feature.ID {
			break
		}
		earlier[f.ID] = f
	}
	bound, err := bindLoftPointSketches(feature.Sections, earlier)
	if err != nil {
		return err
	}
	feature.Sections = bound
	if err := validateSolidStage(*feature, earlier); err != nil {
		return err
	}
	sections, err := s.loftGeometrySections(ctx, requestID, model, *feature, earlier)
	if err != nil {
		return err
	}
	guides, err := s.loftGuideInputs(ctx, requestID, model, feature.LoftGuides)
	if err != nil {
		return err
	}
	resolved, err := preparedResult(ctx, &s.prepared, "loft-correspondence:"+feature.ID, []any{sections, guides}, func() ([]geometry.LoftSection, error) {
		return s.worker.ResolveLoftCorrespondence(ctx, requestID+"/loft-correspondence", sections, guides...)
	})
	if err != nil {
		return fmt.Errorf("%w: %v", ErrValidation, err)
	}
	feature.Sections = append([]LoftSection(nil), feature.Sections...)
	feature.LoftGuides = slices.Clone(feature.LoftGuides)
	for j := range feature.LoftGuides {
		anchors := make([]string, len(resolved))
		for i, choice := range resolved {
			if len(choice.GuideAnchors) != len(guides) {
				return fmt.Errorf("%w: LOFT_GUIDE_ANCHOR_LOST", ErrValidation)
			}
			anchors[i] = choice.GuideAnchors[j]
		}
		feature.LoftGuides[j].Anchors = anchors
	}
	for i, choice := range resolved {
		if choice.Bore != nil {
			bore := *choice.Bore
			bore.SeamAngle *= 180 / math.Pi
			feature.Sections[i].Bore = &bore
		}
		feature.Sections[i].SeamEntityID = choice.SeamEntityID
		feature.Sections[i].SeamAngle = choice.SeamAngle * 180 / math.Pi
		feature.Sections[i].Reversed = choice.Reversed
		feature.Sections[i].CorrespondenceResolved = true
	}
	return nil
}

func loftSectionIdentity(section LoftSection) string {
	if section.Point != nil {
		if section.Point.Geometry != nil {
			return solidPointIdentity(*section.Point)
		}
		raw, _ := json.Marshal(section.Point)
		return "point/" + string(raw)
	}
	if section.MemberSlot == nil {
		return section.SketchID
	}
	return fmt.Sprintf("%s/member/%d", section.SketchID, *section.MemberSlot)
}

func validateTerminationPlane(f Feature, earlier map[string]Feature) error {
	if f.Extent == "TO_PLANE" {
		if err := validateReferencedPlane(f.TerminationPlaneID, f.TerminationPlane, earlier); err != nil {
			return err
		}
		if f.TerminationPlane != nil && f.TerminationPlane.SourceFeatureID == "" {
			return fmt.Errorf("%w: termination plane requires a source stage", ErrValidation)
		}
	} else if f.TerminationPlaneID != "" || f.TerminationPlane != nil {
		return fmt.Errorf("%w: termination target requires TO_PLANE extent", ErrValidation)
	}
	return nil
}
