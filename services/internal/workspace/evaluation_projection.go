package workspace

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"slices"
	"sort"
	"strings"

	"github.com/occccad/occccad/internal/modelcore"
)

// Plane/all-through termination is geometric, not driven by the stored finite length.
func featureHasDrivingLength(feature Feature) bool {
	if isLocalModifier(feature.Type) {
		return feature.Type != "DRAFT" && feature.Type != "REPLACE_FACE" && feature.Type != "MERGE_FACES" && feature.Type != "DELETE_FACE" && feature.Type != "SPLIT_FACE" && feature.Type != "SPLIT_BODY"
	}
	return (feature.Type == "PAD" || feature.Type == "LINEAR_EXTRUDE") && !associatedExtrudeExtent(feature.Extent) && feature.Extent != "THROUGH_ALL"
}

func ensureFeatureParameters(model *PartModel) {
	existing := map[string]int{}
	for index, parameter := range model.Parameters {
		existing[parameter.ParameterID] = index
	}
	managedPrefixes := map[string]struct{}{}
	desired := map[string]struct{}{}
	add := func(featureID, slot, label, unit string, value float64, dimension modelcore.Dimension, reference bool) {
		id := "parameter:" + featureID + ":" + slot
		lifecycle := "FEATURE_REQUIRED"
		if strings.HasPrefix(slot, "constraint:") {
			lifecycle = "SKETCH_DIMENSION"
		}
		base := strings.ToLower(label)
		if strings.HasPrefix(slot, "datum:") {
			base = strings.TrimPrefix(slot, "datum:")
		}
		desired[id] = struct{}{}
		if index, exists := existing[id]; exists {
			parameter := &model.Parameters[index]
			parameter.OwnerFeatureID, parameter.PropertySlot, parameter.Lifecycle = featureID, slot, lifecycle
			if parameter.Key == "" {
				parameter.Key = nextParameterAlias(model.Parameters, base)
			}
			parameter.Dimension = dimension
			parameter.ValueType = modelcore.ValueQuantity
			parameter.DisplayUnit = unit
			if reference {
				parameter.Role = "MEASURED"
			} else {
				parameter.Role = "INPUT"
			}
			if parameter.Label == "" {
				parameter.Label = label
			}
			return
		}
		key := nextParameterAlias(model.Parameters, base)

		quantity, _ := modelcore.NewQuantity(value, unit)
		model.Parameters = append(model.Parameters, modelcore.ParameterDefinition{ParameterID: id, OwnerFeatureID: featureID, PropertySlot: slot, Lifecycle: lifecycle, Key: key, Label: label,
			ValueType: modelcore.ValueQuantity, Dimension: dimension, DisplayUnit: unit, Role: "INPUT",
			Source: modelcore.ValueSource{Literal: &quantity}, EvaluatedValue: &quantity})
		if reference {
			model.Parameters[len(model.Parameters)-1].Role = "MEASURED"
			model.Parameters[len(model.Parameters)-1].Source = modelcore.ValueSource{}
			model.Parameters[len(model.Parameters)-1].EvaluatedValue = nil
		}
		existing[id] = len(model.Parameters) - 1
	}
	for _, feature := range model.Features {
		managedPrefixes["parameter:"+feature.ID+":"] = struct{}{}
		for _, p := range geometryParameters(feature.Geometry) {
			add(feature.ID, p.slot, p.label, p.unit, *p.value, p.dimension, false)
		}
		if feature.Type == "HOLE" {
			for _, p := range holeParameters(feature) {
				add(feature.ID, p.slot, p.label, p.unit, p.value, p.dimension, false)
			}
			if d, ok := metricClearanceDiameters[feature.HoleStandard]; ok {
				add(feature.ID, "diameter", "Diameter", "mm", d, modelcore.LengthDimension, false)
				p := &model.Parameters[existing["parameter:"+feature.ID+":diameter"]]
				q, _ := modelcore.NewQuantity(d, "mm")
				p.Role = "OUTPUT"
				p.Source = modelcore.ValueSource{Literal: &q}
			}
		}
		if feature.Pattern != nil {
			for _, parameter := range patternParameters(&feature.Pattern.PatternDefinition) {
				add(feature.ID, "pattern:"+parameter.slot, parameter.slot, parameter.unit, parameter.value, parameter.dimension, false)
			}
		}
		for _, p := range loftBoundaryParameters(feature) {
			add(feature.ID, p.slot, p.label, p.unit, p.value, p.dimension, false)
		}
		for _, p := range append(extrudeParameters(feature), thinWallParameters(feature)...) {
			add(feature.ID, p.slot, p.label, "mm", p.value, modelcore.LengthDimension, false)
		}
		if feature.SplitSurface == nil && (feature.Type == "SPLIT_BODY" || feature.Type == "SPLIT_FACE") {
			add(feature.ID, "splitOffset", "Split offset", "mm", feature.SplitOffset, modelcore.LengthDimension, false)
		}
		if feature.ExtrusionDraft != nil {
			add(feature.ID, "extrusionDraft", "Extrusion draft", "deg", *feature.ExtrusionDraft, modelcore.AngleDimension, false)
		}
		if featureHasDrivingLength(feature) {
			add(feature.ID, "length", "Length", "mm", feature.Length, modelcore.LengthDimension, false)
		}
		if strings.ToUpper(feature.Type) == "REVOLVE" || feature.Type == "DRAFT" || feature.ChamferMode == "DISTANCE_ANGLE" {
			add(feature.ID, "angle", "Angle", "deg", feature.Angle, modelcore.AngleDimension, false)
		}
		if feature.FilletMode == "TWO_RADII" {
			add(feature.ID, "filletRadius2", "Second radius", "mm", feature.FilletRadius2, modelcore.LengthDimension, false)
		}
		if feature.Type == "REVOLVE" && feature.Extent == "TWO_SIDED" {
			add(feature.ID, "angle2", "Second angle", "deg", feature.Angle2, modelcore.AngleDimension, false)
		} else if hasSecondLength(feature) || feature.ChamferMode == "TWO_DISTANCES" || feature.FilletMode == "VARIABLE_MIDPOINT" {
			add(feature.ID, "length2", "Second length", "mm", feature.Length2, modelcore.LengthDimension, false)
		}
		if feature.Sketch != nil {
			for _, offset := range feature.Sketch.Offsets {
				add(feature.ID, "offset:"+offset.ID+":distance", "偏移距离", "mm", offset.Distance, modelcore.LengthDimension, false)
			}
			for _, pattern := range feature.Sketch.Patterns {
				for _, parameter := range patternParameters(&pattern.PatternDefinition) {
					slot := "pattern:" + pattern.ID + ":" + parameter.slot
					add(feature.ID, slot, parameter.slot, parameter.unit, parameter.value, parameter.dimension, false)
				}
			}
			for _, constraint := range feature.Sketch.Constraints {
				if !isDimensionalConstraint(constraint.Kind) || (constraint.Value == nil && !constraint.Reference) {
					continue
				}
				unit, dimension := sketchConstraintUnitAndDimension(constraint.Kind)
				slot := "constraint:" + constraint.ID + ":value"
				value := 0.0
				if constraint.Value != nil {
					value = *constraint.Value
				}
				add(feature.ID, slot, constraint.Kind, unit, value, dimension, constraint.Reference)
			}
		}
	}
	for _, p := range model.DatumPlanes {
		managedPrefixes["parameter:"+p.ID+":"] = struct{}{}
	}
	for _, p := range model.DatumAxes {
		managedPrefixes["parameter:"+p.ID+":"] = struct{}{}
	}
	for _, datum := range appendDatumParameterOwners(model) {
		id, d := datum.id, datum.definition
		add(id, "datum:angle", "旋转角度", "deg", d.Angle, modelcore.AngleDimension, false)
		add(id, "datum:distance", "平移距离", "mm", d.Distance, modelcore.LengthDimension, false)
		for i := range model.Parameters {
			if model.Parameters[i].OwnerFeatureID == id {
				model.Parameters[i].Lifecycle = "DATUM_REQUIRED"
			}
		}
	}

	constructions := referenceConstructions(model)
	ids := []string{}
	for id := range constructions {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		managedPrefixes["parameter:"+id+":"] = struct{}{}
		for _, slot := range referenceParameterSlots(constructions[id]) {
			q, err := modelcore.NewQuantity(slot.value, slot.unit)
			if err != nil {
				continue
			}
			add(id, slot.slot, slot.label, slot.unit, slot.value, q.Dimension, false)
		}
		for i := range model.Parameters {
			if model.Parameters[i].OwnerFeatureID == id {
				model.Parameters[i].Lifecycle = "DATUM_REQUIRED"
			}
		}
	}
	filtered := model.Parameters[:0]
	for _, parameter := range model.Parameters {
		managed := false
		for i, c := range parameter.ParameterID {
			if c == ':' {
				if _, ok := managedPrefixes[parameter.ParameterID[:i+1]]; ok {
					managed = true
					break
				}
			}
		}
		if managed {
			if _, keep := desired[parameter.ParameterID]; !keep {
				continue
			}
		}
		filtered = append(filtered, parameter)
	}
	model.Parameters = filtered
	for featureIndex := range model.Features {
		feature := &model.Features[featureIndex]
		if feature.Sketch == nil {
			continue
		}
		for constraintIndex := range feature.Sketch.Constraints {
			constraint := &feature.Sketch.Constraints[constraintIndex]
			if isDimensionalConstraint(constraint.Kind) {
				constraint.ParameterID = sketchConstraintParameterID(feature.ID, constraint.ID)
			}
		}
	}
	sort.Slice(model.Parameters, func(i, j int) bool { return model.Parameters[i].ParameterID < model.Parameters[j].ParameterID })
}

func geometryFeatureDefinition(feature Feature) Feature {
	feature.ScopeSkipped = false
	feature.Appearance = nil
	feature.GeometricalSetID = ""
	feature.ImportedAppearance = nil
	feature.Visible = nil
	feature.EvaluationStatus = ""
	feature.Diagnostic = ""
	feature.Result = nil
	feature.Name = ""
	if feature.Sketch != nil {
		feature.BodyID = ""
		copySketch := *feature.Sketch
		copySketch.Entities = append([]SketchEntity(nil), copySketch.Entities...)
		for i := range copySketch.Entities {
			copySketch.Entities[i].Visible = nil
			copySketch.Entities[i].Name = ""
		}
		copySketch.Constraints = append([]SketchConstraint(nil), copySketch.Constraints...)
		for i := range copySketch.Constraints {
			copySketch.Constraints[i].Name = ""
		}
		copySketch.ExternalGeometry = append([]SketchExternalGeometry(nil), copySketch.ExternalGeometry...)
		for i := range copySketch.ExternalGeometry {
			copySketch.ExternalGeometry[i].Name = ""
		}
		copySketch.Patterns = append([]SketchPattern(nil), copySketch.Patterns...)
		for i := range copySketch.Patterns {
			copySketch.Patterns[i].Name = ""
		}
		feature.Sketch = &copySketch
	}
	return feature
}

func parameterKeyFragment(value string) string {
	return strings.NewReplacer("-", "_", ":", "_").Replace(value)
}

func sketchConstraintParameterID(sketchID, constraintID string) string {
	return "parameter:" + sketchID + ":constraint:" + constraintID + ":value"
}

func sketchConstraintUnitAndDimension(kind string) (string, modelcore.Dimension) {
	if strings.EqualFold(kind, "ANGLE") {
		return "deg", modelcore.AngleDimension
	}
	return "mm", modelcore.LengthDimension
}

func quantityInDisplayUnit(value modelcore.Quantity, unit string) (float64, error) {
	one, err := modelcore.NewQuantity(1, unit)
	if err != nil {
		return 0, err
	}
	if !one.Dimension.Equal(value.Dimension) {
		return 0, fmt.Errorf("%w: display unit %s has the wrong dimension", modelcore.ErrUnitMismatch, unit)
	}
	return value.SIValue / one.SIValue, nil
}

func resolveParameterDefinitions(parameters []modelcore.ParameterDefinition) (map[string]modelcore.Quantity, error) {
	nodes := make([]modelcore.DependencyNode, 0, len(parameters)*2)
	edges := []modelcore.DependencyEdge{}
	definitions := make(map[string]*modelcore.ParameterDefinition, len(parameters))
	order := make([]modelcore.DependencyKey, 0, len(parameters))
	keys := map[string]string{}
	for i := range parameters {
		parameter := &parameters[i]
		if parameter.ParameterID == "" {
			return nil, fmt.Errorf("%w: parameter id is required", ErrValidation)
		}
		if _, exists := definitions[parameter.ParameterID]; exists {
			return nil, fmt.Errorf("%w: duplicate parameter id", ErrValidation)
		}
		if parameter.Key == "" || keys[parameter.Key] != "" {
			return nil, fmt.Errorf("%w: parameter key must be non-empty and unique", ErrValidation)
		}
		sourceCount := 0
		if parameter.Source.Produced != nil {
			sourceCount++
		}
		if parameter.Source.Literal != nil {
			sourceCount++
		}
		if parameter.Source.Expression != nil {
			sourceCount++
		}
		if parameter.Source.External != nil {
			sourceCount++
		}
		if sourceCount != 1 && !(parameter.Role == "MEASURED" && sourceCount == 0) {
			return nil, fmt.Errorf("%w: parameter %s must have exactly one source", ErrValidation, parameter.ParameterID)
		}
		if parameter.ValueType != modelcore.ValueQuantity {
			return nil, fmt.Errorf("%w: %w: parameter %s is not a quantity", ErrValidation, modelcore.ErrParameterType, parameter.ParameterID)
		}
		if parameter.Source.Expression != nil && (!parameter.Source.Expression.ResultDimension.Equal(parameter.Dimension) ||
			parameter.Source.Expression.ResultType != parameter.ValueType) {
			return nil, fmt.Errorf("%w: %w: parameter %s expression result type changed", ErrValidation, modelcore.ErrUnitMismatch, parameter.ParameterID)
		}
		if external := parameter.Source.External; external != nil {
			validMode := external.Revision.Mode == "PINNED" || external.Revision.Mode == "FOLLOW_HEAD" || external.Revision.Mode == "FOLLOW_WORKSPACE_WITH_ACCEPT"
			if external.SourceDocumentID == "" || external.PublicationID == "" || external.ContractVersion == "" || !validMode ||
				external.Revision.RevisionID == "" || external.ResolvedRevisionID == "" ||
				external.Revision.RevisionID != external.ResolvedRevisionID {
				return nil, fmt.Errorf("%w: EXTERNAL_PARAMETER_REFERENCE_INCOMPLETE", ErrValidation)
			}
			if external.ExpectedType != parameter.ValueType || !external.ExpectedDimension.Equal(parameter.Dimension) ||
				!external.ResolvedValue.Dimension.Equal(parameter.Dimension) {
				return nil, fmt.Errorf("%w: EXTERNAL_PARAMETER_CONTRACT_INCOMPATIBLE", ErrValidation)
			}
			if external.ResolvedValueDigest == "" || external.ResolvedValueDigest != resolvedDigest(external.ResolvedValue) {
				return nil, fmt.Errorf("%w: EXTERNAL_PARAMETER_VALUE_DIGEST_MISMATCH", ErrValidation)
			}
			snapshot := external.ResolutionSnapshot
			if snapshot.Status != "CONNECTED" || snapshot.SourceRevisionID != external.ResolvedRevisionID ||
				snapshot.PublicationID != external.PublicationID || snapshot.ContractDigest == "" ||
				snapshot.ValueDigest != external.ResolvedValueDigest {
				return nil, fmt.Errorf("%w: EXTERNAL_PARAMETER_RESOLUTION_SNAPSHOT_INCOMPLETE", ErrValidation)
			}
		}
		keys[parameter.Key] = parameter.ParameterID
		definitions[parameter.ParameterID] = parameter
		key := modelcore.DependencyKey("parameter:" + parameter.ParameterID)
		order = append(order, key)
		nodes = append(nodes, modelcore.DependencyNode{Key: key, Phase: 1})
		if parameter.Source.External != nil {
			external := modelcore.DependencyKey("external-parameter:" + parameter.ParameterID)
			nodes = append(nodes, modelcore.DependencyNode{Key: external})
			edges = append(edges, modelcore.DependencyEdge{Source: external, Target: key, Kind: modelcore.ReadValue})
		}
	}
	for _, parameter := range parameters {
		if parameter.Source.Expression == nil {
			continue
		}
		for _, read := range parameter.Source.Expression.Reads {
			readID := strings.TrimPrefix(string(read), "parameter:")
			if _, exists := definitions[readID]; !exists {
				return nil, fmt.Errorf("%w: %w: %s", ErrValidation, modelcore.ErrParameterMissing, readID)
			}
			edges = append(edges, modelcore.DependencyEdge{Source: read, Target: modelcore.DependencyKey("parameter:" + parameter.ParameterID), Kind: modelcore.ReadValue})
		}
	}
	// Independent definitions have no scheduling edges. Keep the same lexical
	// order and diagnostics as the ready queue in the dependency graph.
	var err error
	if len(edges) == 0 {
		slices.Sort(order)
	} else {
		graph, graphErr := modelcore.NewDependencyGraph(nodes, edges)
		if graphErr != nil {
			return nil, fmt.Errorf("%w: %w", ErrValidation, graphErr)
		}
		order = graph.TopologicalOrder()
	}
	values := make(map[string]modelcore.Quantity, len(parameters))
	for _, key := range order {
		if strings.HasPrefix(string(key), "external-parameter:") {
			continue
		}
		id := strings.TrimPrefix(string(key), "parameter:")
		parameter := definitions[id]
		if parameter.Role == "MEASURED" {
			parameter.EvaluatedValue = nil
			continue
		}
		var value modelcore.Quantity
		if producer := parameter.Source.Produced; producer != nil {
			if producer.Kind != "MEASUREMENT" || producer.EntityID == "" || producer.OutputSlot == "" || parameter.Role != "OUTPUT" {
				return nil, fmt.Errorf("%w: invalid parameter producer", ErrValidation)
			}
			if parameter.CurrencyStatus != "CURRENT" || parameter.EvaluatedValue == nil {
				continue
			}
			value = *parameter.EvaluatedValue
		} else if parameter.Source.Literal != nil {
			value = *parameter.Source.Literal
		} else if parameter.Source.Expression != nil {
			value, err = modelcore.EvaluateExpression(*parameter.Source.Expression, values)
			if err != nil {
				unavailable := false
				for _, read := range parameter.Source.Expression.Reads {
					if _, ok := values[strings.TrimPrefix(string(read), "parameter:")]; !ok {
						unavailable = true
					}
				}
				if unavailable {
					parameter.EvaluatedValue = nil
					parameter.CurrencyStatus = "BLOCKED"
					continue
				}
				return nil, fmt.Errorf("%w: %w", ErrValidation, err)
			}
		} else if parameter.Source.External != nil {
			value = parameter.Source.External.ResolvedValue
		} else {
			return nil, fmt.Errorf("%w: parameter %s has no source", ErrValidation, id)
		}
		if !value.Dimension.Equal(parameter.Dimension) {
			return nil, fmt.Errorf("%w: %w: parameter %s dimension mismatch", ErrValidation, modelcore.ErrUnitMismatch, id)
		}
		values[id] = value
		parameter.EvaluatedValue = &value
		if parameter.Source.Produced == nil {
			parameter.CurrencyStatus = ""
		}
	}
	return values, nil
}

func validateAndResolvePartParameters(model *PartModel) error {
	refreshPartMeasurementCurrency(model)
	if err := syncMeasurementParameters(&model.Parameters, model.Measurements); err != nil {
		return err
	}
	if err := validatePartStructure(*model); err != nil {
		return err
	}
	if err := validateSketchReferenceParameterDependencies(*model); err != nil {
		return err
	}
	values, err := resolvePartParameterDefinitions(model)
	if err != nil {
		return err
	}
	if err := applyReferenceParameterValues(model, values); err != nil {
		return err
	}
	for id, d := range datumDefinitions(model) {
		var e error
		d.Angle, e = quantityInDisplayUnit(values["parameter:"+id+":datum:angle"], "deg")
		if e != nil {
			return e
		}
		d.Distance = values["parameter:"+id+":datum:distance"].SIValue * 1000
	}

	blockedOwners := blockedParameterOwners(*model)
	for index := range model.Features {
		feature := &model.Features[index]
		if blockedOwners[feature.ID] {
			continue
		}
		if err := resolveGeometryParameters(feature, values); err != nil {
			return err
		}
		if feature.Type == "HOLE" {
			if feature.HoleStandard != "" {
				d, ok := metricClearanceDiameters[feature.HoleStandard]
				if !ok {
					return fmt.Errorf("%w: HOLE_STANDARD_UNKNOWN", ErrValidation)
				}
				feature.Diameter = d
			}
			for _, p := range holeParameters(*feature) {
				q := values["parameter:"+feature.ID+":"+p.slot]
				value, err := quantityInDisplayUnit(q, p.unit)
				if err != nil {
					return err
				}
				switch p.slot {
				case "diameter":
					feature.Diameter = value
				case "depth":
					feature.Depth = value
				case "recessDiameter":
					feature.RecessDiameter = value
				case "recessDepth":
					feature.RecessDepth = value
				case "drillTipAngle":
					feature.DrillTipAngle = value
				case "thread:majorDiameter":
					feature.Thread.MajorDiameter = value
				case "thread:pitch":
					feature.Thread.Pitch = value
				case "thread:depth":
					feature.Thread.Depth = value
				case "countersinkAngle":
					feature.CountersinkAngle = value
				}
			}
			if err := validateHoleDimensions(*feature); err != nil {
				return err
			}
		}
		for _, p := range loftBoundaryParameters(*feature) {
			value, err := quantityInDisplayUnit(values["parameter:"+feature.ID+":"+p.slot], "1")
			if err != nil {
				return err
			}
			if p.slot == "loft:startMagnitude" {
				feature.LoftStart.Magnitude = value
			} else {
				feature.LoftEnd.Magnitude = value
			}
		}
		if feature.Pattern != nil {
			if err := resolvePatternParameters(feature.ID, "pattern:", &feature.Pattern.PatternDefinition, values); err != nil {
				return err
			}
		}
		if feature.ThinWall != nil {
			feature.ThinWall.Thickness = values["parameter:"+feature.ID+":thin:thickness"].SIValue * 1000
			if feature.ThinWall.Mode == "TWO_SIDED" {
				feature.ThinWall.Thickness2 = values["parameter:"+feature.ID+":thin:thickness2"].SIValue * 1000
			}
			if err := validateThinWall(*feature); err != nil {
				return err
			}
		}
		if feature.SplitSurface == nil && (feature.Type == "SPLIT_BODY" || feature.Type == "SPLIT_FACE") {
			feature.SplitOffset = values["parameter:"+feature.ID+":splitOffset"].SIValue * 1000
		}
		for _, p := range extrudeParameters(*feature) {
			v := values["parameter:"+feature.ID+":"+p.slot].SIValue * 1000
			if p.slot == "oppositeOffset" {
				feature.OppositeOffset = v
			} else if p.slot == "startOffset" {
				feature.StartOffset = v
			} else {
				feature.EndOffset = v
			}
		}
		if feature.ExtrusionDraft != nil {
			v, e := quantityInDisplayUnit(values["parameter:"+feature.ID+":extrusionDraft"], "deg")
			if e != nil || !(v > -90 && v < 90) {
				return fmt.Errorf("%w: EXTRUSION_DRAFT_INVALID", ErrValidation)
			}
			feature.ExtrusionDraft = &v
		}
		if featureHasDrivingLength(*feature) {
			feature.Length = values["parameter:"+feature.ID+":length"].SIValue * 1000
			if !positiveFinite(feature.Length) {
				return fmt.Errorf("%w: extrude length must evaluate to a positive finite value", ErrValidation)
			}
		}
		if feature.FilletMode == "TWO_RADII" {
			feature.FilletRadius2, err = quantityInDisplayUnit(values["parameter:"+feature.ID+":filletRadius2"], "mm")
			if err != nil || !positiveFinite(feature.FilletRadius2) {
				return fmt.Errorf("%w: FILLET_GROUP_INVALID", ErrValidation)
			}
		}
		if feature.Type == "REVOLVE" || feature.Type == "DRAFT" || feature.ChamferMode == "DISTANCE_ANGLE" {
			feature.Angle, err = quantityInDisplayUnit(values["parameter:"+feature.ID+":angle"], "deg")
			if err != nil || !positiveFinite(feature.Angle) || feature.Angle > 360 || feature.ChamferMode == "DISTANCE_ANGLE" && feature.Angle >= 90 {
				return fmt.Errorf("%w: invalid revolve angle", ErrValidation)
			}
		}
		if feature.Type == "REVOLVE" && feature.Extent == "TWO_SIDED" {
			feature.Angle2, err = quantityInDisplayUnit(values["parameter:"+feature.ID+":angle2"], "deg")
			if err != nil || !positiveFinite(feature.Angle2) || feature.Angle+feature.Angle2 > 360+1e-10 {
				return fmt.Errorf("%w: REVOLVE_SECOND_ANGLE_INVALID", ErrValidation)
			}
		} else if hasSecondLength(*feature) || feature.ChamferMode == "TWO_DISTANCES" || feature.FilletMode == "VARIABLE_MIDPOINT" {
			feature.Length2 = values["parameter:"+feature.ID+":length2"].SIValue * 1000
			if !positiveFinite(feature.Length2) {
				return fmt.Errorf("%w: invalid second length", ErrValidation)
			}
		}
		if feature.Sketch != nil {
			for i := range feature.Sketch.Offsets {
				offset := &feature.Sketch.Offsets[i]
				offset.Distance = values["parameter:"+feature.ID+":offset:"+offset.ID+":distance"].SIValue * 1000
			}
			if err := validateSketchOffsets(*feature.Sketch); err != nil {
				return err
			}
			for i := range feature.Sketch.Patterns {
				pattern := &feature.Sketch.Patterns[i]
				if err := resolvePatternParameters(feature.ID, "pattern:"+pattern.ID+":", &pattern.PatternDefinition, values); err != nil {
					return err
				}
			}
			if err := validateSketchPatterns(*feature.Sketch); err != nil {
				return err
			}
			for constraintIndex := range feature.Sketch.Constraints {
				constraint := &feature.Sketch.Constraints[constraintIndex]
				if !isDimensionalConstraint(constraint.Kind) || constraint.Reference {
					continue
				}
				value, exists := values[constraint.ParameterID]
				if !exists {
					return fmt.Errorf("%w: %w: %s", ErrValidation, modelcore.ErrParameterMissing, constraint.ParameterID)
				}
				display, displayErr := quantityInDisplayUnit(value, constraint.Unit)
				if displayErr != nil {
					return fmt.Errorf("%w: %w", ErrValidation, displayErr)
				}
				constraint.Value = &display
			}
		}
	}
	return resolveSketchPatternReferences(model)
}

func validatePartStructure(model PartModel) error {
	if err := validatePartObjectStyles(model); err != nil {
		return err
	}
	if err := validateGeometricalSets(model); err != nil {
		return err
	}
	bodies := map[string]bool{}
	for _, b := range model.Bodies {
		if b.ID == "" || bodies[b.ID] || strings.TrimSpace(b.Name) == "" {
			return fmt.Errorf("%w: invalid Body definition", ErrValidation)
		}
		if b.CreatedByFeatureID != "" {
			found := false
			for _, f := range model.Features {
				if f.ID == b.CreatedByFeatureID && f.BodyID == b.ID && (isSolidGenerator(f.Type) || f.Type == "LOFT" || f.Type == "SPLIT_RESULT" || f.Type == "PATTERN_RESULT" || isGeometryBodyFeature(f.Type)) {
					found = true
					break
				}
			}
			if !found {
				return fmt.Errorf("%w: Body %s has no creating solid feature", ErrValidation, b.ID)
			}
		}
		bodies[b.ID] = true
	}
	if len(bodies) > 0 && !bodies[model.ActiveBodyID] {
		return fmt.Errorf("%w: active Body is missing", ErrValidation)
	}
	for _, f := range model.Features {
		if f.GeometricalSetID != "" {
			if f.BodyID != "" || (f.Type != "GEOMETRY" && f.Sketch == nil) || !slices.ContainsFunc(model.GeometricalSets, func(g GeometricalSet) bool { return g.ID == f.GeometricalSetID }) {
				return fmt.Errorf("%w: GEOMETRY_FEATURE_OWNER_INVALID", ErrValidation)
			}
			continue
		}
		if f.Type == "GEOMETRY" {
			return fmt.Errorf("%w: GEOMETRY_FEATURE_OWNER_REQUIRED", ErrValidation)
		}
		if !bodies[f.BodyID] {
			return fmt.Errorf("%w: feature %s has no owning Body", ErrValidation, f.ID)
		}
	}

	validationModel := retiredValidationContext(model)
	datums := map[string]struct{}{}
	for _, datum := range validationModel.DatumPlanes {
		if datum.ID == "" {
			return fmt.Errorf("%w: datum plane identity is required", ErrValidation)
		}
		if _, exists := datums[datum.ID]; exists {
			return fmt.Errorf("%w: duplicate datum plane identity %s", ErrValidation, datum.ID)
		}
		datums[datum.ID] = struct{}{}
	}
	features := map[string]Feature{}
	for _, o := range model.RetiredReferences {
		if o.Feature != nil {
			features[o.ID] = *o.Feature
		}
	}
	for _, feature := range model.Features {
		if feature.ID == "" {
			return fmt.Errorf("%w: feature identity is required", ErrValidation)
		}
		if _, exists := features[feature.ID]; exists {
			return fmt.Errorf("%w: duplicate feature identity %s", ErrValidation, feature.ID)
		}
		if feature.Sketch != nil {
			if err := validateSketch(*feature.Sketch); err != nil {
				return err
			}
			support := feature.Sketch.Support
			if (support.SweepPath != nil) != (support.Type == "PATH_NORMAL") {
				return fmt.Errorf("%w: SWEEP_PATH_VARIANT_AMBIGUOUS", ErrValidation)
			}
			switch support.Type {
			case "PATH_NORMAL":
				if support.PathReferenceX == nil || support.PersistentSelection != nil || support.DatumPlaneID != "" || support.Placement != nil {
					return fmt.Errorf("%w: SWEEP_PATH_FRAME_REQUIRED", ErrValidation)
				}
				if err := validateSweep(supportSweep(*support.SweepPath), features); err != nil {
					return err
				}
			case "DATUM_PLANE":
				if _, exists := datums[support.DatumPlaneID]; !exists {
					return fmt.Errorf("%w: sketch %s references unknown datum plane %s", ErrValidation, feature.ID, support.DatumPlaneID)
				}
			case "PLANAR_FACE":
				if support.PersistentSelection == nil || support.SourceVersionID == "" {
					return fmt.Errorf("%w: sketch %s has an incomplete PLANAR_FACE support", ErrValidation, feature.ID)
				}
				if err := support.PersistentSelection.Validate(); err != nil {
					return fmt.Errorf("%w: sketch %s support: %v", ErrValidation, feature.ID, err)
				}
				if support.PersistentSelection.ExpectedType != modelcore.PersistentTopologyFace ||
					support.PersistentSelection.CreationEvidence.GeometryType != "PLANE" {
					return fmt.Errorf("%w: SUPPORT_TYPE_MISMATCH", ErrValidation)
				}
				if support.SourceFeatureID != "" {
					stage, exists := features[support.SourceFeatureID]
					if !exists || stage.BodyID != support.PersistentSelection.SourceBodyID || (!isBodyFeature(stage.Type) && (stage.Type != "GEOMETRY" || support.PersistentSelection.SourceResult == nil)) {
						return fmt.Errorf("%w: support stage must precede sketch %s", ErrValidation, feature.ID)
					}
				}
				if _, exists := features[support.PersistentSelection.Anchor.FeatureID]; !exists {
					return fmt.Errorf("%w: FAILED_SUPPORT: support feature must precede sketch %s", ErrValidation, feature.ID)
				}
				if _, _, _, err := validatedSupportFrame(support.Origin, support.XDirection, support.Normal); err != nil {
					return fmt.Errorf("%w: SUPPORT_FRAME_INVALID: %v", ErrValidation, err)
				}
			default:
				return fmt.Errorf("%w: sketch %s has unsupported support type %s", ErrValidation, feature.ID, support.Type)
			}
		}
		if isSolidGenerator(feature.Type) {
			profile, exists := features[feature.Profile]
			if feature.ProfileFace == nil && (!exists || !strings.Contains(strings.ToUpper(profile.Type), "SKETCH")) {
				return fmt.Errorf("%w: solid feature %s requires an earlier sketch profile %s", ErrValidation, feature.ID, feature.Profile)
			}
			operation := strings.ToUpper(feature.Operation)
			if operation != "NEW_BODY" && operation != "ADD" && operation != "REMOVE" && operation != "INTERSECT" {
				return fmt.Errorf("%w: solid feature %s has invalid BodyOperation", ErrValidation, feature.ID)
			}
		}
		if feature.Pattern != nil && feature.Pattern.Kind == "MIRROR" && feature.Pattern.MirrorPlaneID != "" {
			if _, exists := datums[feature.Pattern.MirrorPlaneID]; !exists {
				return fmt.Errorf("%w: mirror datum plane missing", ErrValidation)
			}
		}
		if feature.OppositePlaneID != "" {
			if _, ok := datums[feature.OppositePlaneID]; !ok {
				return fmt.Errorf("%w: opposite datum plane missing", ErrValidation)
			}
		}
		if feature.Extent == "TO_PLANE" && feature.TerminationPlaneID != "" {
			if _, ok := datums[feature.TerminationPlaneID]; !ok {
				return fmt.Errorf("%w: termination datum plane missing", ErrValidation)
			}
		}
		if (feature.Type == "DRAFT" || feature.Type == "REPLACE_FACE" || feature.Type == "SPLIT_FACE" || feature.Type == "SPLIT_BODY") && feature.NeutralPlaneID != "" {
			if _, exists := datums[feature.NeutralPlaneID]; !exists {
				return fmt.Errorf("%w: neutral datum plane missing", ErrValidation)
			}
		}
		if feature.Sketch != nil {
			for _, p := range feature.Sketch.Patterns {
				for _, id := range patternReferenceFeatures(p.PatternDefinition) {
					if id != feature.ID {
						if _, ok := features[id]; !ok {
							return fmt.Errorf("%w: pattern reference must be upstream", ErrValidation)
						}
					}
				}
			}
		}
		if err := validateFeaturePattern(feature, features); err != nil {
			return err
		}
		if err := validateGeometricFeature(feature, features, validationModel); err != nil {
			return err
		}
		if feature.AxisReference != nil && ((feature.Type != "REVOLVE" && feature.Type != "DRAFT") || feature.AxisEntityID != "") {
			return fmt.Errorf("%w: SOLID_AXIS_INVALID", ErrValidation)
		}
		if feature.HoleDirection != nil && feature.Type != "HOLE" {
			return fmt.Errorf("%w: HOLE_DIRECTION_UNEXPECTED", ErrValidation)
		}
		for _, input := range solidGeometryReferences(feature) {
			if err := validateGeometryReference(input, features, validationModel); err != nil {
				return err
			}
		}
		if err := validateSolidStage(feature, features); err != nil {
			return err
		}
		features[feature.ID] = feature
	}
	contextIDs := map[string]bool{}
	contextInputIDs, contextInputNames := map[string]bool{}, map[string]bool{}
	for _, input := range model.ContextInputs {
		if input.Target.Kind == "SKETCH_EXTERNAL_GEOMETRY" {
			found := false
			for _, f := range model.Features {
				if f.ID == input.Target.TargetID && f.Sketch != nil {
					for _, e := range f.Sketch.ExternalGeometry {
						found = found || e.ContextInputID == input.ID && e.ID == contextExternalID(input.ID)
					}
				}
			}
			if !found {
				for _, retired := range model.RetiredReferences {
					if contextInputTargetsObject(input, retired) && retired.Feature != nil && retired.Feature.Sketch != nil {
						found = true
						break
					}
				}
			}
			if !found {
				return fmt.Errorf("%w: local input slot is missing", ErrValidation)
			}
		}

		name := scopedNameKey(input.Name)
		if input.ID == "" || contextInputIDs[input.ID] || name == "" || contextInputNames[name] || input.Type == "" || input.Target.Kind == "" || input.Target.TargetID == "" {
			return fmt.Errorf("%w: ContextInput identity, name, target and contract must be complete and unique", ErrValidation)
		}
		contextInputIDs[input.ID], contextInputNames[name] = true, true
	}
	for _, reference := range model.ContextReferences {
		if strings.TrimSpace(reference.ID) == "" || contextIDs[reference.ID] {
			return fmt.Errorf("%w: context reference identity must be unique", ErrValidation)
		}
		contextIDs[reference.ID] = true
		if reference.OwningWorkspace == "" || reference.SourceDocumentID == "" || reference.Publication.PublicationID == "" || reference.ResolvedRevisionID == "" {
			return fmt.Errorf("%w: context reference %s is incomplete", ErrValidation, reference.ID)
		}
		if reference.ReferenceMode != "PINNED" && reference.ReferenceMode != "FOLLOW_HEAD" &&
			reference.ReferenceMode != "FOLLOW_WORKSPACE_WITH_ACCEPT" && reference.ReferenceMode != "ISOLATED" {
			return fmt.Errorf("%w: context reference %s has invalid mode", ErrValidation, reference.ID)
		}
	}
	return validatePublicationDefinitions(model)
}

func buildPartGraph(model PartModel) (*modelcore.DependencyGraph, error) {
	if err := validatePartStructure(model); err != nil {
		return nil, err
	}
	nodes := []modelcore.DependencyNode{}
	for _, o := range model.RetiredReferences {
		for _, key := range o.dependencyKeys() {
			data, _ := json.Marshal(struct{ Kind, ID string }{o.Kind, o.ID})
			nodes = append(nodes, modelcore.DependencyNode{Key: key, Phase: 0, Type: "MISSING_REFERENCE", CanonicalInput: data})
		}
	}
	defaultAppearance, _ := json.Marshal(model.DefaultAppearance)
	metadata, _ := json.Marshal(model.Metadata)
	nodes = append(nodes, modelcore.DependencyNode{Key: "appearance:document", Phase: 0, Type: "APPEARANCE", CanonicalInput: defaultAppearance}, modelcore.DependencyNode{Key: "metadata:document", Phase: 0, Type: "METADATA", CanonicalInput: metadata})
	edges := []modelcore.DependencyEdge{}
	for _, datum := range model.DatumPlanes {
		datum.Appearance = nil
		datum.EvaluationStatus = ""
		datum.Diagnostic = ""
		datum.Visible = nil
		datum.Name = ""
		datum.GeometricalSetID = ""
		data, _ := json.Marshal(datum)
		nodes = append(nodes, modelcore.DependencyNode{Key: modelcore.DependencyKey("datum:" + datum.ID), Phase: 2, Type: "DATUM_PLANE", CanonicalInput: data})
	}
	for _, datum := range model.AxisSystems {
		datum.Visible = nil
		datum.Name = ""
		datum.PointVisible = nil
		datum.AxisVisibility = nil
		data, _ := json.Marshal(datum)
		nodes = append(nodes, modelcore.DependencyNode{Key: modelcore.DependencyKey("datum:" + datum.ID), Phase: 1, Type: "AXIS_SYSTEM", CanonicalInput: data})
	}
	for _, datum := range model.DatumAxes {
		datum.Appearance = nil
		datum.EvaluationStatus = ""
		datum.Diagnostic = ""
		datum.Visible = nil
		datum.Name = ""
		datum.GeometricalSetID = ""
		data, _ := json.Marshal(datum)
		nodes = append(nodes, modelcore.DependencyNode{Key: modelcore.DependencyKey("datum:" + datum.ID), Phase: 2, Type: "DATUM_AXIS", CanonicalInput: data})
	}
	for _, point := range model.DatumPoints {
		point.Appearance = nil
		point.EvaluationStatus = ""
		point.Diagnostic = ""
		point.Name = ""
		point.Visible = nil
		point.GeometricalSetID = ""
		data, _ := json.Marshal(point)
		nodes = append(nodes, modelcore.DependencyNode{Key: modelcore.DependencyKey("datum:" + point.ID), Phase: 2, Type: "REFERENCE_POINT", CanonicalInput: data})
	}
	for _, parameter := range model.Parameters {
		source, _ := json.Marshal(parameter.Source)
		key := modelcore.DependencyKey("parameter:" + parameter.ParameterID)
		nodes = append(nodes, modelcore.DependencyNode{Key: key, Phase: 1, Type: "PARAMETER", CanonicalInput: source, Derived: parameter.Source.Produced != nil})
		if parameter.Source.External != nil {
			externalKey := modelcore.DependencyKey("external-parameter:" + parameter.ParameterID)
			nodes = append(nodes, modelcore.DependencyNode{Key: externalKey, Phase: 0,
				Type: "EXTERNAL_PARAMETER_SNAPSHOT", CanonicalInput: source})
			edges = append(edges, modelcore.DependencyEdge{Source: externalKey, Target: key, Kind: modelcore.ReadValue})
		}
		if parameter.Source.Expression != nil {
			for _, read := range parameter.Source.Expression.Reads {
				edges = append(edges, modelcore.DependencyEdge{Source: read, Target: key, Kind: modelcore.ReadValue})
			}
		}
	}
	for id, d := range datumDefinitions(&model) {
		key := modelcore.DependencyKey("datum:" + id)
		for _, ref := range datumReferences(d) {
			edges = append(edges, modelcore.DependencyEdge{Source: datumReferenceDependency(ref), Target: key, Kind: modelcore.ReadGeometry})
		}
		for _, slot := range []string{"datum:angle", "datum:distance"} {
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("parameter:parameter:" + id + ":" + slot), Target: key, Kind: modelcore.ReadValue})
		}
	}

	for _, reference := range model.ContextReferences {
		data, _ := json.Marshal(reference)
		key := modelcore.DependencyKey("context-reference:" + reference.ID)
		nodes = append(nodes, modelcore.DependencyNode{Key: key, Phase: 0, Type: "CONTEXT_REFERENCE_SNAPSHOT", CanonicalInput: data})
		if reference.LocalTargetID == "" {
			continue
		}
		switch reference.Publication.ExpectedType {
		case "PARAMETER":
			edges = append(edges, modelcore.DependencyEdge{Source: key,
				Target: modelcore.DependencyKey("parameter:" + reference.LocalTargetID), Kind: modelcore.ReadValue})
		case "PLANE", "AXIS":
			edges = append(edges, modelcore.DependencyEdge{Source: key,
				Target: modelcore.DependencyKey("datum:" + reference.LocalTargetID), Kind: modelcore.ReadGeometry})
		case "CURVE":
			edges = append(edges, modelcore.DependencyEdge{Source: key,
				Target: modelcore.DependencyKey("feature:" + reference.LocalTargetID), Kind: modelcore.ReadTopology})
		}
	}
	for _, input := range model.ContextInputs {
		data, _ := json.Marshal(input)
		key := modelcore.DependencyKey("context-input:" + input.ID)
		nodes = append(nodes, modelcore.DependencyNode{Key: key, Phase: 0, Type: "CONTEXT_INPUT", CanonicalInput: data})
		switch input.Target.Kind {
		case "PARAMETER":
			edges = append(edges, modelcore.DependencyEdge{Source: key, Target: modelcore.DependencyKey("parameter:" + input.Target.TargetID), Kind: modelcore.ReadValue})
		case "DATUM":
			edges = append(edges, modelcore.DependencyEdge{Source: key, Target: modelcore.DependencyKey("datum:" + input.Target.TargetID), Kind: modelcore.ReadGeometry})
		case "SKETCH_EXTERNAL_GEOMETRY", "FEATURE_INPUT":
			edges = append(edges, modelcore.DependencyEdge{Source: key, Target: modelcore.DependencyKey("feature:" + input.Target.TargetID), Kind: modelcore.ReadGeometry})
		}
	}
	bodyTips := map[string]string{}
	for _, body := range model.Bodies {
		definition := bodyDefinition(body)
		definition.Visible = true // display metadata never changes geometry evaluation identity
		definition.Name = ""
		definition.Appearance = nil
		data, _ := json.Marshal(definition)
		nodes = append(nodes, modelcore.DependencyNode{Key: modelcore.DependencyKey("body:" + body.ID), Phase: 0, Type: "BODY", CanonicalInput: data})
		appearance, _ := json.Marshal(body.Appearance)
		nodes = append(nodes, modelcore.DependencyNode{Key: modelcore.DependencyKey("appearance:" + body.ID), Phase: 0, Type: "APPEARANCE", CanonicalInput: appearance})
	}
	featureIDs := map[string]bool{}
	for _, feature := range model.Features {
		featureIDs[feature.ID] = true
	}
	parameterReaders := map[string][]string{}
	for _, parameter := range model.Parameters {
		if !strings.HasPrefix(parameter.ParameterID, "parameter:") {
			continue
		}
		id := strings.TrimPrefix(parameter.ParameterID, "parameter:")
		for i, c := range id {
			if c == ':' && featureIDs[id[:i]] {
				parameterReaders[id[:i]] = append(parameterReaders[id[:i]], parameter.ParameterID)
			}
		}
	}
	for _, feature := range model.Features {
		if feature.Sketch != nil || feature.Type == "SKETCH_PATTERN" {
			nodes = append(nodes, modelcore.DependencyNode{Key: modelcore.DependencyKey("profile:" + feature.ID), Phase: 2, Type: "PROFILE", CanonicalInput: []byte(`{}`)})
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + feature.ID), Target: modelcore.DependencyKey("profile:" + feature.ID), Kind: modelcore.ReadGeometry})
		}
		featureIDs[feature.ID] = true
		bodyTipFeatureID := bodyTips[feature.BodyID]
		key := modelcore.DependencyKey("feature:" + feature.ID)
		data, _ := json.Marshal(geometryFeatureDefinition(feature))
		nodes = append(nodes, modelcore.DependencyNode{Key: key, Phase: 2, Type: feature.Type, CanonicalInput: data})
		for _, parameterID := range parameterReaders[feature.ID] {
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("parameter:" + parameterID), Target: key, Kind: modelcore.ReadValue})
		}
		if feature.Suppressed {
			continue
		}
		if isSolidGenerator(feature.Type) {
			for _, input := range sketchProfileInputs(feature) {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("profile:" + input.SketchID), Target: key, Kind: modelcore.ReadGeometry})
			}
			if bodyTipFeatureID != "" {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + bodyTipFeatureID), Target: key, Kind: modelcore.ReadGeometry})
			}
		}
		if feature.ScopeOwnerID != "" {
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + feature.ScopeOwnerID), Target: key, Kind: modelcore.ReadGeometry})
		}
		if feature.MaterialScope != nil {
			for _, body := range model.Bodies {
				if body.ID == feature.BodyID || bodyTips[body.ID] == "" || !scopeCandidate(feature, body.ID) {
					continue
				}
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + bodyTips[body.ID]), Target: key, Kind: modelcore.ReadGeometry})
			}
		}
		if feature.PatternParentID != "" {
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + feature.PatternParentID), Target: key, Kind: modelcore.ReadGeometry})
		}
		if feature.Type == "SPLIT_RESULT" {
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + feature.SplitParentID), Target: key, Kind: modelcore.ReadGeometry})
		}
		if feature.Type == "HOLE" || feature.Type == "BOOLEAN" || feature.Type == "SOLID_PATTERN" || feature.Type == "SCOPE_RESULT" || feature.Type == "PATTERN_RESULT" || isLocalModifier(feature.Type) || feature.Type == "LOFT" {
			if bodyTipFeatureID != "" {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + bodyTipFeatureID), Target: key, Kind: modelcore.ReadGeometry})
			}
			for _, tool := range feature.Tools {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + tool.FeatureID), Target: key, Kind: modelcore.ReadGeometry})
			}
		}
		for _, b := range []*LoftBoundaryDefinition{feature.LoftStart, feature.LoftEnd} {
			if b == nil {
				continue
			}
			for _, p := range b.Supports {
				source := p.SourceFeatureID
				if tip := bodyTips[p.Selection.SourceBodyID]; tip != "" {
					source = tip
				}
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + source), Target: key, Kind: modelcore.ReadTopology})
			}
			if parts := strings.Split(b.DirectionEntityID, ":"); len(parts) > 1 {
				prefix := "datum:"
				if parts[0] == "SKETCH_LINE" {
					prefix = "feature:"
				}
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey(prefix + parts[1]), Target: key, Kind: modelcore.ReadGeometry})
			}
		}
		if feature.Geometry != nil {
			for _, input := range featureInputs(feature) {
				prefix := "feature:"
				source := input.FeatureID
				if input.EntityKind != "FEATURE" {
					prefix = "datum:"
				}
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey(prefix + source), Target: key, Kind: modelcore.ReadGeometry})
			}
			if isGeometryBodyFeature(feature.Type) && bodyTipFeatureID != "" {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + bodyTipFeatureID), Target: key, Kind: modelcore.ReadGeometry})
			}
		}
		if feature.Sketch != nil && feature.Sketch.Support.SweepPath != nil {
			path := feature.Sketch.Support.SweepPath
			source := "profile:" + path.SketchID
			if path.Geometry != nil {
				source = "feature:" + geometryInputFeatureID(*path.Geometry)
			}
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey(source), Target: key, Kind: modelcore.ReadGeometry})
		}
		if feature.Sweep != nil {
			source := "profile:" + feature.Sweep.Path.SketchID
			if feature.Sweep.Path.Geometry != nil {
				source = "feature:" + geometryInputFeatureID(*feature.Sweep.Path.Geometry)
			}
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey(source), Target: key, Kind: modelcore.ReadGeometry})
		}
		forSolidSpatialReference(feature, func(_ string, g GeometricInput) {
			edges = append(edges, modelcore.DependencyEdge{Source: solidReferenceDependency(g), Target: key, Kind: modelcore.ReadGeometry})
		})
		if feature.Type == "HOLE" {
			if feature.HoleDirection != nil {
				edges = append(edges, modelcore.DependencyEdge{Source: solidReferenceDependency(*feature.HoleDirection), Target: key, Kind: modelcore.ReadGeometry})
			}
			if feature.HoleGroup != nil {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + feature.HoleGroup.SketchID), Target: key, Kind: modelcore.ReadGeometry})
			}
			for _, p := range holePositions(feature) {
				if p.Geometry != nil {
					edges = append(edges, modelcore.DependencyEdge{Source: solidReferenceDependency(*p.Geometry), Target: key, Kind: modelcore.ReadGeometry})
					continue
				}
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + p.SketchID), Target: key, Kind: modelcore.ReadGeometry})
			}
		}
		if feature.Pattern != nil {
			if id := feature.Pattern.LayoutFeatureID; id != "" {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + id), Target: key, Kind: modelcore.ReadGeometry})
			}
			for _, seed := range patternSeeds(feature.Pattern) {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + seed.Source.FeatureID), Target: key, Kind: modelcore.ReadGeometry})
				if seed.StartFeatureID != "" {
					edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + seed.StartFeatureID), Target: key, Kind: modelcore.ReadGeometry})
				}
			}

			if axis := strings.Split(feature.Pattern.AxisEntityID, ":"); len(axis) >= 2 {
				prefix := "datum:"
				if axis[0] == "SKETCH_LINE" {
					prefix = "feature:"
				}
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey(prefix + axis[1]), Target: key, Kind: modelcore.ReadGeometry})
			}
		}
		definitions := []PatternDefinition{}
		if feature.Pattern != nil {
			definitions = append(definitions, feature.Pattern.PatternDefinition)
		}
		if feature.Sketch != nil {
			for _, p := range feature.Sketch.Patterns {
				definitions = append(definitions, p.PatternDefinition)
			}
		}
		for _, p := range definitions {
			for _, id := range patternReferenceFeatures(p) {
				if id != feature.ID {
					edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + id), Target: key, Kind: modelcore.ReadGeometry})
				}
			}
			axes := []string{p.AxisEntityID}
			if p.CenterReference != nil {
				axes = append(axes, p.CenterReference.AxisEntityID)
			}
			for _, axis := range axes {
				parts := strings.Split(axis, ":")
				if len(parts) >= 2 && (parts[0] == "AXIS_SYSTEM" || parts[0] == "DATUM_AXIS") {
					edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("datum:" + parts[1]), Target: key, Kind: modelcore.ReadGeometry})
				}
			}
		}
		if feature.Type == "LOFT" {
			data, _ := json.Marshal(feature.Sections)
			nodes = append(nodes, modelcore.DependencyNode{Key: modelcore.DependencyKey("loft-correspondence:" + feature.ID), Phase: 2, Type: "LOFT_CORRESPONDENCE", CanonicalInput: data})
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("loft-correspondence:" + feature.ID), Target: key, Kind: modelcore.ReadGeometry})
		}
		for _, section := range feature.Sections {
			source := "feature:" + section.SketchID
			if section.Point != nil && section.Point.Geometry != nil {
				source = string(solidReferenceDependency(*section.Point.Geometry))
			} else if section.Point != nil && section.Point.AxisEntityID != "" {
				parts := strings.Split(section.Point.AxisEntityID, ":")
				if len(parts) >= 2 {
					source = "datum:" + parts[1]
				}
			}
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey(source), Target: key, Kind: modelcore.ReadGeometry})
			if feature.Type == "LOFT" {
				corrSource := source
				if section.Point == nil {
					corrSource = "profile:" + section.SketchID
				}
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey(corrSource), Target: modelcore.DependencyKey("loft-correspondence:" + feature.ID), Kind: modelcore.ReadGeometry})
			}
		}
		if feature.Pattern != nil && feature.Pattern.Kind == "MIRROR" {
			p := feature.Pattern
			if p.MirrorPlane != nil {
				source := p.MirrorPlane.Selection.Anchor.FeatureID
				if tip := bodyTips[p.MirrorPlane.Selection.SourceBodyID]; tip != "" {
					source = tip
				}
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + source), Target: key, Kind: modelcore.ReadTopology})
			} else {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("datum:" + p.MirrorPlaneID), Target: key, Kind: modelcore.ReadGeometry})
			}
		}
		if feature.OppositePlaneID != "" {
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("datum:" + feature.OppositePlaneID), Target: key, Kind: modelcore.ReadGeometry})
		}
		for _, p := range []*FeatureSelection{feature.TerminationSurface, feature.OppositeSurface, feature.OppositePlane, feature.ProfileFace} {
			if p == nil {
				continue
			}
			source := p.SourceFeatureID
			if tip := bodyTips[p.Selection.SourceBodyID]; tip != "" {
				source = tip
			}
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + source), Target: key, Kind: modelcore.ReadTopology})
		}
		if feature.Extent == "TO_PLANE" {
			if p := feature.TerminationPlane; p != nil {
				source := p.SourceFeatureID
				if tip := bodyTips[p.Selection.SourceBodyID]; tip != "" {
					source = tip
				}
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + source), Target: key, Kind: modelcore.ReadTopology})
			} else {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("datum:" + feature.TerminationPlaneID), Target: key, Kind: modelcore.ReadGeometry})
			}
		}
		if (feature.Type == "DRAFT" || feature.Type == "REPLACE_FACE" || feature.Type == "SPLIT_FACE" || feature.Type == "SPLIT_BODY") && feature.NeutralPlane != nil {
			pick := feature.NeutralPlane
			source := pick.Selection.Anchor.FeatureID
			if tip := bodyTips[pick.Selection.SourceBodyID]; tip != "" {
				source = tip
			}
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + source), Target: key, Kind: modelcore.ReadTopology})
		} else if feature.SplitSurface == nil && (feature.Type == "DRAFT" || feature.Type == "REPLACE_FACE" || feature.Type == "SPLIT_FACE" || feature.Type == "SPLIT_BODY") {
			edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("datum:" + feature.NeutralPlaneID), Target: key, Kind: modelcore.ReadGeometry})
		}
		if feature.Sketch != nil {
			sources := map[string]bool{}
			if support := feature.Sketch.Support; support.Type == "PLANAR_FACE" && support.PersistentSelection != nil {
				sources[support.PersistentSelection.SourceBodyID] = true
			}
			for _, external := range feature.Sketch.ExternalGeometry {
				projectionKey := modelcore.DependencyKey("projection:" + feature.ID + "/" + external.ID)
				data, _ := json.Marshal(external)
				nodes = append(nodes, modelcore.DependencyNode{Key: projectionKey, Phase: 2, Type: "EXTERNAL_PROJECTION", CanonicalInput: data})
				edges = append(edges, modelcore.DependencyEdge{Source: projectionKey, Target: key, Kind: modelcore.ReadGeometry})
				if external.ContextInputID != "" {
					edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("context-input:" + external.ContextInputID), Target: projectionKey, Kind: modelcore.ReadGeometry})
				} else if external.DatumReference != nil {
					edges = append(edges, modelcore.DependencyEdge{Source: datumReferenceDependency(*external.DatumReference), Target: projectionKey, Kind: modelcore.ReadGeometry})
				} else if external.ContextReferenceID != "" {
					edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("context-reference:" + external.ContextReferenceID), Target: projectionKey, Kind: modelcore.ReadGeometry})
				} else if external.PersistentSelection.SourceBodyID != "" {
					if tip := bodyTips[external.PersistentSelection.SourceBodyID]; tip != "" {
						edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + tip), Target: projectionKey, Kind: modelcore.ReadTopology})
					}
				}
				if support := feature.Sketch.Support; support.Type == "PLANAR_FACE" && support.PersistentSelection != nil {
					if tip := bodyTips[support.PersistentSelection.SourceBodyID]; tip != "" {
						edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + tip), Target: projectionKey, Kind: modelcore.ReadTopology})
					}
				}
				if feature.Sketch.Support.Type == "DATUM_PLANE" {
					edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("datum:" + feature.Sketch.Support.DatumPlaneID), Target: projectionKey, Kind: modelcore.ReadGeometry})
				}

				if external.DatumReference != nil {
					edges = append(edges, modelcore.DependencyEdge{Source: datumReferenceDependency(*external.DatumReference), Target: key, Kind: modelcore.ReadGeometry})
				} else if external.ContextReferenceID == "" && external.ContextInputID == "" {
					sources[external.PersistentSelection.SourceBodyID] = true
				}
			}
			for bodyID := range sources {
				if tip := bodyTips[bodyID]; tip != "" {
					edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + tip), Target: key, Kind: modelcore.ReadTopology})
				}
			}
			if feature.Sketch.Support.Type == "DATUM_PLANE" {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("datum:" + feature.Sketch.Support.DatumPlaneID), Target: key, Kind: modelcore.ReadGeometry})
			}
		}
		if isBodyFeature(feature.Type) {
			bodyTips[feature.BodyID] = feature.ID
		}
	}
	datumIDs := map[string]bool{}
	for _, datum := range model.DatumPlanes {
		datumIDs[datum.ID] = true
	}
	for _, datum := range model.AxisSystems {
		datumIDs[datum.ID] = true
	}
	for _, datum := range model.DatumAxes {
		datumIDs[datum.ID] = true
	}
	parameterIDs := map[string]bool{}
	for _, parameter := range model.Parameters {
		parameterIDs[parameter.ParameterID] = true
	}
	for _, publication := range model.Publications {
		key := modelcore.DependencyKey("publication:" + publication.ID)
		data, _ := json.Marshal(publication)
		nodes = append(nodes, modelcore.DependencyNode{Key: key, Phase: 3, Type: "PUBLICATION", CanonicalInput: data})
		switch publication.Target.Kind {
		case "SKETCH_ENTITY":
			if featureIDs[publication.Target.SketchID] {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + publication.Target.SketchID), Target: key, Kind: modelcore.ReadGeometry})
			}
		case "DATUM":
			if datumIDs[publication.Target.DatumID] {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("datum:" + publication.Target.DatumID), Target: key, Kind: modelcore.ReadGeometry})
			}
		case "PARAMETER":
			if parameterIDs[publication.Target.ParameterID] {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("parameter:" + publication.Target.ParameterID), Target: key, Kind: modelcore.ReadValue})
			}
		case "FEATURE_OUTPUT":
			if featureIDs[publication.Target.FeatureID] {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + publication.Target.FeatureID), Target: key, Kind: modelcore.ReadGeometry})
			}
		case "TOPOLOGY":
			source := ""
			if selection := publication.Target.PersistentSelection; selection != nil {
				if selection.SourceResult != nil {
					source = selection.SourceResult.FeatureID
				} else {
					source = bodyTips[selection.SourceBodyID]
				}
			}
			if source != "" && featureIDs[source] {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("feature:" + source), Target: key, Kind: modelcore.ReadTopology})
			}
		}
	}
	// Several logical inputs can read the same stage (pattern seed/body tip,
	// or multiple spatial members of one sketch). Persist one typed edge.
	uniqueEdges := edges[:0]
	seenEdges := map[modelcore.DependencyEdge]bool{}
	for _, edge := range edges {
		if !seenEdges[edge] {
			seenEdges[edge] = true
			uniqueEdges = append(uniqueEdges, edge)
		}
	}
	edges = uniqueEdges
	for id, construction := range referenceConstructions(&model) {
		target := modelcore.DependencyKey("datum:" + id)
		for _, ref := range construction.Inputs {
			edges = append(edges, modelcore.DependencyEdge{Source: datumReferenceDependency(ref), Target: target, Kind: modelcore.ReadGeometry})
		}
		for _, parameter := range model.Parameters {
			if parameter.OwnerFeatureID == id {
				edges = append(edges, modelcore.DependencyEdge{Source: modelcore.DependencyKey("parameter:" + parameter.ParameterID), Target: target, Kind: modelcore.ReadValue})
			}
		}
	}
	measurementNodes, measurementEdges := partMeasurementGraph(model)
	nodes = append(nodes, measurementNodes...)
	edges = append(edges, measurementEdges...)
	graph, err := modelcore.ScheduleEvaluationGraph(nodes, edges)
	if err != nil {
		return nil, err
	}
	return graph, nil
}

func partNodeOutput(node modelcore.DependencyNode, deps map[modelcore.DependencyKey]modelcore.NodeResult) (string, error) {
	data, _ := json.Marshal(struct {
		Node json.RawMessage
		Deps map[modelcore.DependencyKey]modelcore.NodeResult
	}{node.CanonicalInput, deps})
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:]), nil
}

func buildPartEvaluation(model PartModel, revisionID, modelHash string, seeds []modelcore.DependencyKey, prior *modelcore.EvaluationManifest) (*modelcore.DependencyGraph, modelcore.EvaluationManifest, error) {
	graph, err := buildPartGraph(model)
	if err != nil {
		return nil, modelcore.EvaluationManifest{}, err
	}
	manifest, err := graph.Evaluate(revisionID, modelHash, evaluatorVersion, "units-mm-v1", seeds, prior, partNodeOutput)
	for _, feature := range model.Features {
		if feature.EvaluationStatus != "" {
			key := modelcore.DependencyKey("feature:" + feature.ID)
			result := manifest.NodeResults[key]
			result.Status = feature.EvaluationStatus
			if result.Status == "FAILED" || result.Status == "BLOCKED" || result.Status == "SUPPRESSED" {
				result.OutputDigest = ""
			}
			manifest.NodeResults[key] = result
		}
	}
	if err == nil && revisionID != "" {
		manifest.PartCheckpoints = acceptedPartCheckpoints(model, manifest)
	}
	return graph, manifest, err
}

func canonicalModelHash(modelJSON []byte) string {
	var value any
	if json.Unmarshal(modelJSON, &value) != nil {
		sum := sha256.Sum256(modelJSON)
		return hex.EncodeToString(sum[:])
	}
	canonical, _ := json.Marshal(value)
	sum := sha256.Sum256(canonical)
	return hex.EncodeToString(sum[:])
}

func prepareInitialEvaluation(documentType, revisionID string, modelJSON []byte) ([]byte, string, *modelcore.DependencyGraph, modelcore.EvaluationManifest, string, error) {
	adapter, err := documentAdapters.Lookup(documentType)
	if err != nil {
		return nil, "", nil, modelcore.EvaluationManifest{}, "", err
	}
	raw, hash, graph, manifest, err := adapter.Prepare(revisionID, modelJSON)
	if err != nil {
		return nil, "", nil, manifest, "", err
	}
	digest, err := graph.Digest()
	return raw, hash, graph, manifest, digest, err
}

func nextParameterAlias(parameters []modelcore.ParameterDefinition, base string) string {
	base = strings.ToLower(strings.TrimSpace(base))
	var b strings.Builder
	for _, c := range base {
		if c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '_' {
			b.WriteRune(c)
		} else {
			b.WriteByte('_')
		}
	}
	base = strings.Trim(b.String(), "_")
	if base == "" || base[0] >= '0' && base[0] <= '9' {
		base = "parameter"
	}
	used := map[string]bool{}
	for _, p := range parameters {
		used[p.Key] = true
	}
	for n := 1; ; n++ {
		key := fmt.Sprintf("%s_%d", base, n)
		if !used[key] {
			return key
		}
	}
}

type datumParameterOwner struct {
	id         string
	definition *DatumTransform
}

func appendDatumParameterOwners(model *PartModel) []datumParameterOwner {
	owners := []datumParameterOwner{}
	for _, p := range model.DatumPlanes {
		if p.Definition != nil {
			owners = append(owners, datumParameterOwner{p.ID, p.Definition})
		}
	}
	for _, a := range model.DatumAxes {
		if a.Definition != nil {
			owners = append(owners, datumParameterOwner{a.ID, a.Definition})
		}
	}
	return owners
}
func defaultParameterUnit(dimension modelcore.Dimension) string {
	if dimension.Equal(modelcore.LengthDimension) {
		return "mm"
	}
	if dimension.Equal(modelcore.AngleDimension) {
		return "deg"
	}
	return ""
}
