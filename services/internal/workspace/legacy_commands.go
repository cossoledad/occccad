package workspace

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/google/uuid"
	"github.com/occccad/occccad/internal/database"
	"github.com/occccad/occccad/internal/modelcore"
)

func (service *Service) adaptLegacyCommand(ctx context.Context, documentID, documentType string, modelJSON json.RawMessage, request CommandRequest) (string, any, error) {
	if request.AfterFeatureID != "" {
		if request.Type != "CREATE_MODIFY_FEATURE" && request.Type != "CREATE_SKETCH" && request.Type != "CREATE_SOLID_FEATURE" && request.Type != "CREATE_PATTERN" {
			return "", nil, fmt.Errorf("%w: INSERT_FEATURE_TYPE_UNSUPPORTED", ErrValidation)
		}
		if documentType != "PART" {
			return "", nil, fmt.Errorf("%w: historical creation requires a Part", ErrValidation)
		}

	}
	switch request.Type {
	case "MOVE_TO_GEOMETRICAL_SET", "DISSOLVE_GEOMETRICAL_SET":
		if documentType != "PART" {
			break
		}
		targets := []deleteNodePayload{}
		for _, t := range request.Targets {
			targets = append(targets, deleteNodePayload{TargetKind: t.TargetKind, TargetID: t.TargetID})
		}
		if request.Type == "DISSOLVE_GEOMETRICAL_SET" {
			return typeGeometricalSet, geometricalSetPayload{Action: "DISSOLVE", Set: GeometricalSet{ID: request.TargetID, ParentID: request.GeometricalSetID}}, nil
		}
		return typeGeometricalSet, geometricalSetPayload{Action: "MOVE", Set: GeometricalSet{ID: request.GeometricalSetID}, Targets: targets}, nil
	case "DELETE_GEOMETRICAL_SET":
		if documentType != "PART" {
			break
		}
		return typeDeletePartNode, deleteNodePayload{TargetKind: "GEOMETRICAL_SET", TargetID: request.TargetID, Options: request.DeleteOptions}, nil
	case "CREATE_GEOMETRICAL_SET", "EDIT_GEOMETRICAL_SET":
		if documentType != "PART" {
			break
		}
		action := map[string]string{"CREATE_GEOMETRICAL_SET": "CREATE", "EDIT_GEOMETRICAL_SET": "EDIT"}[request.Type]

		id := request.TargetID
		if action == "CREATE" {
			id = commandEntityID("geometrical-set", request.RequestID)
		}
		return typeGeometricalSet, geometricalSetPayload{Action: action, Set: GeometricalSet{ID: id, Name: request.Name, ParentID: request.GeometricalSetID}}, nil
	case "CREATE_REFERENCE_POINT", "EDIT_REFERENCE_POINT":
		if documentType != "PART" {
			break
		}
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		normalizePartModel(&model)
		construction := request.ReferenceConstruction
		if construction == nil {
			construction = &ReferenceConstruction{Mode: "POINT_COORDINATES", Coordinates: request.Origin}
		}
		id, action := request.TargetID, "EDIT"
		if request.Type == "CREATE_REFERENCE_POINT" {
			id, action = commandEntityID("datum-point", request.RequestID), "CREATE"
		}
		sources, err := referenceParameterSources(model, construction, request.ParameterExpressions)
		if err != nil {
			return "", nil, err
		}
		return typeReferencePoint, referencePointPayload{Action: action, Point: DatumPoint{ID: id, Name: request.Name, GeometricalSetID: request.GeometricalSetID, Construction: construction}, ParameterSources: sources}, nil
	case "UPDATE_DERIVED":
		payload, err := service.prepareDerivedUpdate(ctx, documentID, documentType, modelJSON, request)
		return typeUpdateDerived, payload, err
	case "SAVE_MEASUREMENT", "UPDATE_MEASUREMENT", "DELETE_MEASUREMENT":
		values, err := service.prepareMeasurements(ctx, documentID, modelJSON, request)
		return typeSetMeasurements, values, err
	case "SAVE_SPATIAL_ANALYSIS", "UPDATE_SPATIAL_ANALYSES", "DELETE_SPATIAL_ANALYSIS":
		if documentType != "PRODUCT" {
			break
		}
		analyses, err := service.prepareSpatialAnalyses(ctx, documentID, modelJSON, request)
		return typeSetSpatialAnalyses, analyses, err

	case "SET_PROPERTIES":
		return service.adaptProperties(ctx, documentID, documentType, modelJSON, request)
	case "SET_BODY_COLOR":
		if documentType != "PART" {
			break
		}
		return typeSetBodyColor, bodyColorPayload{BodyID: request.BodyID, Color: request.Color}, nil
	case "ACTIVATE_MECHANISM", "EXIT_MECHANISM":
		if documentType != "PRODUCT" || request.MechanismApplication == nil {
			break
		}
		req := *request.MechanismApplication
		req.BaseRevisionID = request.VersionID
		if (request.Type == "ACTIVATE_MECHANISM") != (req.MechanismID != "") {
			return "", nil, fmt.Errorf("%w: invalid application target", ErrValidation)
		}
		result, err := service.PrepareMechanismApplication(ctx, documentID, req)
		if err != nil {
			return "", nil, err
		}
		if result.Mechanism != nil {
			return typeSetKinematics, result.Product.Kinematics, nil
		}
		return typeAdoptMechanismPose, motionApplyPayload{Model: result.Product}, nil
	case "APPLY_MOTION_FRAME":
		if documentType != "PRODUCT" || request.MotionApply == nil {
			break
		}
		plan, e := service.PlanMotionApply(ctx, documentID, request.ActorID, request.VersionID, *request.MotionApply)
		if e != nil {
			return "", nil, e
		}
		if !plan.Ready || request.MotionApply.PlanDigest == "" || plan.Digest != request.MotionApply.PlanDigest {
			return "", nil, fmt.Errorf("%w: conversion plan changed or conflicts unresolved", ErrValidation)
		}
		return typeApplyMotionFrame, motionApplyPayload{Model: plan.Candidate}, nil
	case "SAVE_KINEMATICS":
		if documentType != "PRODUCT" || request.Kinematics == nil {
			break
		}
		if request.SessionID != "" {
			// Only a matching final Session token may promote this already
			// verified pose. executeDomainMutation rejects missing/mismatched tokens.
			return typeSetKinematics, *request.Kinematics, nil
		}
		k, e := service.bindKinematics(ctx, documentID, request.VersionID, modelJSON, *request.Kinematics)
		return typeSetKinematics, k, e
	case "SET_DEFINITION_VISIBILITY":
		if request.TargetKind == "MEASUREMENT" || request.TargetKind == "MEASUREMENT_GROUP" {
			values, err := measurementValues(modelJSON)
			if err != nil {
				return "", nil, err
			}
			for i := range values {
				if values[i].ID == request.TargetID || request.TargetKind == "MEASUREMENT_GROUP" && request.TargetID == "measurements" {
					values[i].Visible = request.Visible
					values[i].Status = ""
					values[i].OutputCurrency = nil
					values[i].DisplayAnchors = nil
				}
			}
			if request.TargetKind == "MEASUREMENT_GROUP" && request.TargetID == "measurements" || slices.ContainsFunc(values, func(m Measurement) bool { return m.ID == request.TargetID }) {
				return typeSetMeasurements, values, nil
			}
			return "", nil, fmt.Errorf("%w: measurement does not exist", ErrValidation)
		}
		if documentType == "PRODUCT" {
			return typeConstraintVisibility, definitionVisibilityPayload{EntityKind: request.TargetKind, EntityID: request.TargetID, Visible: request.Visible}, nil
		}
		if documentType != "PART" {
			break
		}
		return typeDefinitionVisibility, definitionVisibilityPayload{EntityKind: request.TargetKind, EntityID: request.TargetID,
			OwnerEntityID: request.OwnerEntityID, Axis: request.Axis, Visible: request.Visible}, nil
	case "SET_BODY_VISIBILITY":
		if documentType != "PART" {
			break
		}
		return typeDefinitionVisibility, definitionVisibilityPayload{EntityKind: "BODY", EntityID: request.BodyID, Visible: request.Visible}, nil
	case "SET_OCCURRENCE_VISIBILITY":
		if documentType != "PRODUCT" {
			break
		}
		if request.InstancePath == nil {
			return "", nil, fmt.Errorf("%w: occurrence display requires InstancePath", ErrValidation)
		}
		if err := validateNonRootInstancePath(*request.InstancePath, documentID); err != nil {
			return "", nil, err
		}
		var model ProductModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		var head string
		if err := service.database.QueryRow(ctx, `SELECT head_version_id::text FROM occccad.documents WHERE id=$1`, documentID).Scan(&head); err != nil {
			return "", nil, err
		}
		occurrences, err := service.expandProductContext(ctx, documentID, head, model)
		if err != nil {
			return "", nil, err
		}
		resolved, ok := occurrenceByCanonical(occurrences, request.InstancePath.Canonical)
		if !ok {
			return "", nil, fmt.Errorf("%w: occurrence does not exist", ErrValidation)
		}
		if err := validateResolvedInstancePath(*request.InstancePath, resolved.Path); err != nil {
			return "", nil, err
		}
		if request.TargetKind == "INSTANCE" {
			if request.TargetID != resolved.Path.Segments[len(resolved.Path.Segments)-1].InstanceID {
				return "", nil, fmt.Errorf("%w: display target is not this occurrence", ErrValidation)
			}
		} else if resolved.DocumentType != "PART" {
			return "", nil, fmt.Errorf("%w: display target must be a Part occurrence", ErrValidation)
		} else {
			var raw []byte
			if err := service.database.QueryRow(ctx, `SELECT model_json FROM occccad.document_versions WHERE id=$1`, resolved.RevisionID).Scan(&raw); err != nil {
				return "", nil, err
			}
			var part PartModel
			if err := json.Unmarshal(raw, &part); err != nil {
				return "", nil, err
			}
			if !definitionVisibilityTargetExists(part, request.TargetKind, request.TargetID, request.OwnerEntityID) {
				return "", nil, fmt.Errorf("%w: display target does not exist in resolved Part revision", ErrValidation)
			}
		}
		return typeOccurrenceVisibility, occurrenceVisibilityPayload{InstancePath: *request.InstancePath,
			EntityKind: strings.ToUpper(request.TargetKind), EntityID: request.TargetID, Mode: strings.ToUpper(request.VisibilityMode)}, nil
	case "DELETE_BODY":
		if documentType != "PART" {
			break
		}
		return typeDeletePartNode, deleteNodePayload{TargetKind: "BODY", TargetID: request.BodyID, Options: request.DeleteOptions}, nil
	case "CREATE_BODY", "RENAME_BODY", "SET_ACTIVE_BODY":
		if documentType != "PART" {
			break
		}
		action := map[string]string{"CREATE_BODY": "CREATE", "RENAME_BODY": "RENAME", "SET_ACTIVE_BODY": "ACTIVATE"}[request.Type]

		id := request.BodyID
		if request.Type == "CREATE_BODY" {
			id = commandEntityID("body", request.RequestID)
		}
		return typeBodyCommand, bodyCommand{Action: action, BodyID: id, Name: request.Name, Visible: request.Visible}, nil
	case "RENAME_FEATURE":
		if documentType != "PART" {
			break
		}
		return typeRenameFeature, renameFeaturePayload{FeatureID: request.TargetID, Name: request.Name}, nil
	case "CREATE_PARAMETER":
		if documentType != "PART" && documentType != "PRODUCT" {
			break
		}
		quantity, err := modelcore.NewQuantity(request.Value, request.Unit)
		if err != nil {
			return "", nil, fmt.Errorf("%w: %v", ErrValidation, err)
		}
		model, err := readParameterDocument(modelJSON)
		if err != nil {
			return "", nil, err
		}
		alias := strings.TrimSpace(request.Name)
		if alias == "" {
			for n := 1; ; n++ {
				candidate := fmt.Sprintf("Parameter%d", n)
				found := false
				for _, current := range model.Parameters {
					if current.Key == candidate {
						found = true
						break
					}
				}
				if !found {
					alias = candidate
					break
				}
			}
		}
		if !validParameterKey(alias) {
			return "", nil, fmt.Errorf("%w: parameter alias must be an ASCII identifier", ErrValidation)
		}
		displayName := strings.TrimSpace(request.Name)
		if displayName == "" {
			existing := make([]string, 0, len(model.Parameters))
			for _, current := range model.Parameters {
				existing = append(existing, current.Label)
			}
			displayName = nextScopedName("Parameter.", existing)
		}
		parameter := modelcore.ParameterDefinition{ParameterID: commandEntityID("parameter", request.RequestID), Key: alias,
			Label: displayName, Lifecycle: "USER", ValueType: modelcore.ValueQuantity, Dimension: quantity.Dimension,
			DisplayUnit: request.Unit, Role: "DESIGN_INPUT", Source: modelcore.ValueSource{Literal: &quantity}}
		return typeCreateUserParameter, createUserParameterPayload{Parameter: parameter}, nil

	case "CREATE_SKETCH":
		if documentType != "PART" {
			break
		}
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		normalizePartModel(&model)
		if request.SweepPath != nil {
			if request.TargetKind != "" || request.Plane != "" || request.DatumPlaneID != "" {
				return "", nil, fmt.Errorf("%w: SWEEP_PATH_VARIANT_AMBIGUOUS", ErrValidation)
			}
			support, err := service.pathSupport(ctx, request.RequestID, model, *request.SweepPath, nil)
			if err != nil {
				return "", nil, err
			}
			sketch := &SketchFeature{SchemaVersion: SketchSchemaVersion, Support: support, Entities: []SketchEntity{}, Constraints: []SketchConstraint{}, Solve: SketchSolveState{Status: "EMPTY", DefinitionStatus: "EMPTY"}}
			feature := Feature{BodyID: request.BodyID, GeometricalSetID: request.GeometricalSetID, ID: commandEntityID("sketch", request.RequestID), Type: "SKETCH", Name: numberedFeatureName(model.Features, "SKETCH", "Sketch"), Plane: "CUSTOM", Sketch: sketch}
			return typeCreateSketch, createFeaturePayload{OwnerKind: request.SketchOwnerKind, Feature: feature, AfterFeatureID: request.AfterFeatureID, InsertionVersionID: request.VersionID, InsertionGeometryKey: request.GeometryKey}, nil
		}
		if strings.EqualFold(request.TargetKind, "FACE") {
			sourceVersionID := strings.TrimSpace(request.VersionID)
			if sourceVersionID == "" {
				if err := service.database.QueryRow(ctx, `SELECT head_version_id::text FROM occccad.documents WHERE id=$1`, documentID).Scan(&sourceVersionID); err != nil {
					return "", nil, err
				}
			}
			var selection modelcore.PersistentSelection
			var err error
			if request.AfterFeatureID != "" {
				input, inputErr := service.GetFeatureInput(ctx, documentID, FeatureInputRequest{ContextReadScope: commandReadScope(request), VersionID: sourceVersionID, AfterFeatureID: request.AfterFeatureID, BodyID: request.BodyID, GeometryKey: request.GeometryKey, Kind: "FACE", LocalID: request.TopologyID})
				err = inputErr
				if input.Selection != nil {
					selection = input.Selection.Selection
				}
			} else {
				selection, err = service.BindPersistentSelection(ctx, documentID, BindPersistentSelectionRequest{SourceVersionID: sourceVersionID, GeometryKey: request.GeometryKey, Kind: "FACE", LocalID: request.TopologyID})
			}
			if err != nil {
				return "", nil, err
			}
			if selection.CreationEvidence.GeometryType != "PLANE" {
				return "", nil, fmt.Errorf("%w: SUPPORT_TYPE_MISMATCH: selected face is not planar", ErrValidation)
			}
			if request.AfterFeatureID != "" {
				key, stage, e := service.insertionStage(ctx, model, sourceVersionID, request.AfterFeatureID, request.BodyID, request.BodyID)
				if e != nil {
					return "", nil, e
				}
				support, e := service.definitionSketchSupport(ctx, FeatureSelection{Selection: selection, SourceVersionID: sourceVersionID, SourceFeatureID: stage}, key)
				if e != nil {
					return "", nil, e
				}
				return typeCreateSketch, createFeaturePayload{OwnerKind: request.SketchOwnerKind, Feature: Feature{BodyID: request.BodyID, GeometricalSetID: request.GeometricalSetID, ID: commandEntityID("sketch", request.RequestID), Type: "SKETCH", Name: numberedFeatureName(model.Features, "SKETCH", "Sketch"), Plane: "CUSTOM", Sketch: &SketchFeature{SchemaVersion: SketchSchemaVersion, Support: support, Entities: []SketchEntity{}, Constraints: []SketchConstraint{}, Solve: SketchSolveState{Status: "EMPTY", DefinitionStatus: "EMPTY"}}}, AfterFeatureID: request.AfterFeatureID, InsertionVersionID: request.VersionID, InsertionGeometryKey: request.GeometryKey}, nil
			}
			// Persistent evidence identifies the face; its immutable source
			// manifest may predate orientation fixes. Read the exact B-Rep
			// frame for sketch placement, just as normal view does.
			properties, err := service.getTopologyElementPropertiesFromArtifact(ctx, request.GeometryKey, "FACE", request.TopologyID)
			if err != nil {
				return "", nil, err
			}
			normal, ok := properties.Properties["normal"].([3]float64)
			if !ok {
				return "", nil, fmt.Errorf("%w: SUPPORT_FRAME_INVALID", ErrValidation)
			}
			xDirection, ok := stableSupportX(normal, [3]float64{})
			if !ok {
				return "", nil, fmt.Errorf("%w: SUPPORT_FRAME_INVALID", ErrValidation)
			}
			manifest, _, err := service.topologyManifestForGeometryKey(ctx, request.GeometryKey)
			if err != nil {
				return "", nil, err
			}
			tip := manifest.selectionTip(selection)
			if tip == nil {
				return "", nil, fmt.Errorf("%w: source stage missing", ErrValidation)
			}
			support := SketchSupport{SourceFeatureID: tip.FeatureId, Type: "PLANAR_FACE", Plane: "CUSTOM", PersistentSelection: &selection,
				SourceVersionID: sourceVersionID, Origin: selection.CreationEvidence.Origin, XDirection: xDirection,
				Normal: normal, OrientationRule: sketchSupportOrientationRule, Status: "CONNECTED"}
			return typeCreateSketch, createFeaturePayload{OwnerKind: request.SketchOwnerKind, Feature: Feature{BodyID: request.BodyID, GeometricalSetID: request.GeometricalSetID, ID: commandEntityID("sketch", request.RequestID), Type: "SKETCH",
				Name: numberedFeatureName(model.Features, "SKETCH", "Sketch"), Plane: "CUSTOM",
				Sketch: &SketchFeature{SchemaVersion: SketchSchemaVersion, Support: support, Entities: []SketchEntity{},
					Constraints: []SketchConstraint{}, Solve: SketchSolveState{Status: "EMPTY", DefinitionStatus: "EMPTY", DegreesOfFreedom: 0}}}, AfterFeatureID: request.AfterFeatureID, InsertionVersionID: request.VersionID, InsertionGeometryKey: request.GeometryKey}, nil
		}
		plane := strings.ToUpper(request.Plane)
		datumID := strings.TrimSpace(request.DatumPlaneID)
		if datumID == "" {
			if plane != "XY" && plane != "XZ" && plane != "YZ" {
				return "", nil, fmt.Errorf("%w: select a datum plane", ErrValidation)
			}
			datumID = "datum-" + strings.ToLower(plane)
		} else {
			found := false
			for _, datum := range model.DatumPlanes {
				if datum.ID == datumID {
					plane, found = datum.Plane, true
					break
				}
			}
			if !found {
				return "", nil, fmt.Errorf("%w: selected datum plane does not exist", ErrValidation)
			}
		}
		return typeCreateSketch, createFeaturePayload{OwnerKind: request.SketchOwnerKind, Feature: Feature{BodyID: request.BodyID, GeometricalSetID: request.GeometricalSetID, ID: commandEntityID("sketch", request.RequestID), Type: "SKETCH", Name: numberedFeatureName(model.Features, "SKETCH", "Sketch"), Plane: plane, Sketch: &SketchFeature{SchemaVersion: SketchSchemaVersion, Support: SketchSupport{Type: "DATUM_PLANE", DatumPlaneID: datumID, Plane: plane, Status: "CONNECTED"}, Entities: []SketchEntity{}, Constraints: []SketchConstraint{}, Solve: SketchSolveState{Status: "EMPTY", DefinitionStatus: "EMPTY", DegreesOfFreedom: 0}}}, AfterFeatureID: request.AfterFeatureID, InsertionVersionID: request.VersionID, InsertionGeometryKey: request.GeometryKey}, nil
	case "REPLACE_PLANE_REFERENCES":
		if documentType != "PART" || request.PlaneReplacement == nil || request.VersionID == "" {
			return "", nil, fmt.Errorf("%w: 请选择同一零件内的基准面和使用者", ErrValidation)
		}
		return typeReplacePlaneReferences, request.PlaneReplacement, nil
	case "REASSIGN_SKETCH_SUPPORT":
		if documentType != "PART" {
			break
		}
		support, err := service.bindSketchReplacementSupport(ctx, documentID, request)
		if err != nil {
			return "", nil, err
		}
		return typeEditSketch, editSketchPayload{SketchID: request.SketchID, Operations: []SketchOperation{{Type: "REASSIGN_SUPPORT", Support: &support}}}, nil
	case "EDIT_SKETCH":
		if documentType != "PART" {
			break
		}
		operations := make([]SketchOperation, 0, len(request.Operations)+12)
		for index, operation := range request.Operations {
			if operation.Type == "REASSIGN_SUPPORT" {
				return "", nil, fmt.Errorf("%w: use REASSIGN_SKETCH_SUPPORT for authoritative binding", ErrValidation)
			}
			if operation.Pattern != nil && len(operation.PatternParameterExpressions) > 0 {
				var model PartModel
				if err := json.Unmarshal(modelJSON, &model); err != nil {
					return "", nil, err
				}
				expressions := map[string]string{}
				for key, value := range operation.PatternParameterExpressions {
					expressions["pattern:"+key] = value
				}
				sources, err := featureParameterExpressions(model, Feature{Pattern: &FeaturePattern{PatternDefinition: operation.Pattern.PatternDefinition}}, expressions)
				if err != nil {
					return "", nil, err
				}
				operation.PatternParameterSources = map[string]modelcore.ValueSource{}
				for key, value := range sources {
					operation.PatternParameterSources[strings.TrimPrefix(key, "pattern:")] = value
				}
			}

			if operation.Type == "ADD_EXTERNAL_GEOMETRY" || operation.Type == "RECONNECT_EXTERNAL_GEOMETRY" {
				if operation.DatumReference != nil {
					if operation.GeometryKey != "" || operation.TopologyID != 0 || operation.TopologyKind != "" {
						return "", nil, fmt.Errorf("%w: datum projection has conflicting topology source", ErrValidation)
					}
					var head string
					if err := service.database.QueryRow(ctx, `SELECT head_version_id::text FROM occccad.documents WHERE id=$1`, documentID).Scan(&head); err != nil {
						return "", nil, err
					}
					if operation.SourceVersionID != head {
						return "", nil, fmt.Errorf("%w: DATUM_PROJECTION_STALE_REVISION", ErrValidation)
					}
					var m PartModel
					if err := json.Unmarshal(modelJSON, &m); err != nil {
						return "", nil, err
					}
					normalizePartModel(&m)
					if _, err := datumProjectionSource(m, *operation.DatumReference); err != nil {
						return "", nil, err
					}
					id := operation.ExternalID
					if id == "" {
						id = commandEntityID("external", request.RequestID+fmt.Sprintf("/%d", index))
					}
					operation.ExternalID = id
					operation.ExternalGeometry = &SketchExternalGeometry{ID: id, ProjectionKind: "ORTHOGONAL", DatumReference: operation.DatumReference, SourceVersionID: operation.SourceVersionID, Status: "PENDING"}
					if operation.SourceVersionID == "" {
						return "", nil, fmt.Errorf("%w: datum projection requires source Revision", ErrValidation)
					}
					operations = append(operations, operation)
					continue
				}
				sourceVersionID := strings.TrimSpace(operation.SourceVersionID)
				if sourceVersionID == "" {
					if err := service.database.QueryRow(ctx, `SELECT head_version_id::text FROM occccad.documents WHERE id=$1`, documentID).Scan(&sourceVersionID); err != nil {
						return "", nil, err
					}
				}
				kind := strings.ToUpper(strings.TrimSpace(operation.TopologyKind))
				if kind == "FACE" && operation.Type == "ADD_EXTERNAL_GEOMETRY" {
					operation.SourceVersionID = sourceVersionID
					boundary, err := service.sketchFaceBoundary(ctx, documentID, request, operation, modelJSON)
					if err != nil {
						return "", nil, err
					}
					operations = append(operations, boundary...)
					continue
				}
				projection := "ORTHOGONAL"
				if kind == "FACE" && operation.Type == "RECONNECT_EXTERNAL_GEOMETRY" {
					projection = "SECTION"
				} else if kind != "EDGE" && kind != "VERTEX" {
					return "", nil, fmt.Errorf("%w: invalid external geometry source", ErrValidation)
				}
				var head string
				if err := service.database.QueryRow(ctx, `SELECT head_version_id::text FROM occccad.documents WHERE id=$1`, documentID).Scan(&head); err != nil {
					return "", nil, err
				}
				var input FeatureInput
				var err error
				if sourceVersionID == head {
					input, err = service.GetFeatureInput(ctx, documentID, FeatureInputRequest{ContextReadScope: commandReadScope(request), VersionID: sourceVersionID, FeatureID: request.SketchID, GeometryKey: operation.GeometryKey, Kind: kind, LocalID: operation.TopologyID})
				} else {
					// Existing projection clients can explicitly reference an immutable
					// earlier revision. Its exact Body-tip witness must still precede
					// the receiving sketch; never treat an old prefix as a current pick.
					var selection modelcore.PersistentSelection
					selection, err = service.BindPersistentSelection(ctx, documentID, BindPersistentSelectionRequest{SourceVersionID: sourceVersionID, GeometryKey: operation.GeometryKey, Kind: kind, LocalID: operation.TopologyID})
					if errors.Is(err, ErrNotFound) {
						return "", nil, fmt.Errorf("%w: projection geometryKey or source Revision is unavailable", ErrValidation)
					}
					if err == nil {
						manifest, _, e := service.topologyManifestForGeometryKey(ctx, operation.GeometryKey)
						err = e
						if err == nil {
							tip := manifest.Tips[selection.SourceBodyID]
							if tip == nil {
								return "", nil, fmt.Errorf("%w: projection source stage missing", ErrValidation)
							}
							input.SourceFeatureID = tip.FeatureId
							input.Selection = &FeatureSelection{Selection: selection, SourceVersionID: sourceVersionID, SourceFeatureID: tip.FeatureId}
						}
					}
				}
				if err != nil {
					return "", nil, err
				}
				if input.Selection == nil {
					return "", nil, fmt.Errorf("%w: external geometry is outside sketch upstream stages", ErrValidation)
				}
				externalID := strings.TrimSpace(operation.ExternalID)
				if externalID == "" {
					externalID = commandEntityID("external", request.RequestID+fmt.Sprintf("/%d", index))
				}
				operation.ExternalID = externalID
				operation.ExternalGeometry = &SketchExternalGeometry{ID: externalID, ProjectionKind: projection,
					PersistentSelection: input.Selection.Selection, SourceVersionID: sourceVersionID, SourceFeatureID: input.SourceFeatureID, Status: "PENDING"}
				operations = append(operations, operation)
				continue
			}
			if operation.Type != "ADD_RECTANGLE" {
				operations = append(operations, operation)
				continue
			}
			if operation.First == nil || operation.Second == nil {
				return "", nil, fmt.Errorf("%w: rectangle requires two points", ErrValidation)
			}
			expanded, err := rectangleMacro(request.RequestID+fmt.Sprintf("/%d", index), *operation.First, *operation.Second)
			if err != nil {
				return "", nil, err
			}
			operations = append(operations, expanded...)
			for _, snapped := range []struct {
				suffix    string
				point     SketchPoint2
				reference *SketchGeometryRef
				capture   *SketchPointCapture
			}{
				{"first", *operation.First, operation.FirstReference, operation.FirstCapture},
				{"second", *operation.Second, operation.SecondReference, operation.SecondCapture},
			} {
				if snapped.reference == nil && snapped.capture == nil {
					continue
				}
				found := false
				for _, candidate := range expanded {
					if candidate.Entity == nil || candidate.Entity.Kind != "LINE" {
						continue
					}
					for _, endpoint := range []struct {
						sub   string
						point *SketchPoint2
					}{{"START", candidate.Entity.Start}, {"END", candidate.Entity.End}} {
						if endpoint.point != nil && endpoint.point.X == snapped.point.X && endpoint.point.Y == snapped.point.Y {
							captured, err := pointCaptureOperations(macroID(request.RequestID+fmt.Sprintf("/%d", index), "snap-"+snapped.suffix), SketchGeometryRef{Target: "ENTITY", EntityID: candidate.Entity.ID, SubElement: endpoint.sub}, snapped.capture, snapped.reference)
							if err != nil {
								return "", nil, err
							}
							operations = append(operations, captured...)
							found = true
							break
						}
					}
					if found {
						break
					}
				}
			}
		}
		operations, dragErr := service.prepareSketchDragEdits(ctx, modelJSON, request.SketchID, request.RequestID, operations)
		if dragErr != nil {
			return "", nil, dragErr
		}
		exactOperations, err := service.prepareSketchCurveEdits(ctx, modelJSON, request.SketchID, request.RequestID, operations)
		if err != nil {
			return "", nil, err
		}
		return typeEditSketch, editSketchPayload{SketchID: request.SketchID, Operations: exactOperations}, nil
	case "PAD_SKETCH":
		if documentType != "PART" {
			break
		}
		if !positiveFinite(request.Length) {
			return "", nil, fmt.Errorf("%w: pad length must be a positive finite value", ErrValidation)
		}
		var model PartModel
		_ = json.Unmarshal(modelJSON, &model)
		found := false
		for _, feature := range model.Features {
			if feature.ID == request.SketchID && strings.Contains(strings.ToUpper(feature.Type), "SKETCH") {
				found = true
			}
		}
		if !found {
			return "", nil, fmt.Errorf("%w: selected sketch does not exist", ErrValidation)
		}
		return typeCreatePad, createFeaturePayload{Feature: Feature{BodyID: request.BodyID, ID: commandEntityID("extrude", request.RequestID), Type: "PAD", Name: numberedFeatureName(model.Features, "PAD", "Extrude"), Profile: request.SketchID, Length: request.Length, Operation: "ADD"}}, nil
	case "CREATE_MODIFY_FEATURE":
		if documentType != "PART" || request.Feature == nil || !isLocalModifier(request.Feature.Type) {
			break
		}
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		feature := *request.Feature
		feature.ID = commandEntityID(strings.ToLower(feature.Type), request.RequestID)
		feature.Name = numberedFeatureName(model.Features, feature.Type, automaticTypePrefix(feature.Type))
		if pick := feature.NeutralPlane; pick != nil && pick.Selection.SourceDocumentID != documentID {
			return "", nil, fmt.Errorf("%w: cross-document neutral plane", ErrValidation)
		}
		for _, pick := range feature.Selections {
			if pick.Selection.SourceDocumentID != documentID {
				return "", nil, fmt.Errorf("%w: cross-document modifier selection", ErrValidation)
			}
		}
		sources, err := featureParameterExpressions(model, feature, request.ParameterExpressions)
		if err != nil {
			return "", nil, err
		}
		return typeCreateModifierFeature, createFeaturePayload{Feature: feature, ParameterSources: sources, AfterFeatureID: request.AfterFeatureID, InsertionVersionID: request.VersionID, InsertionGeometryKey: request.GeometryKey}, nil
	case "CREATE_BOOLEAN_FEATURE":
		if documentType != "PART" {
			break
		}
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		feature := Feature{MaterialScope: request.MaterialScope, ID: commandEntityID("boolean", request.RequestID), BodyID: request.BodyID, Type: "BOOLEAN", Name: numberedFeatureName(model.Features, "BOOLEAN", "Boolean"), Operation: request.Operation, Tools: request.Tools, KeepTools: request.KeepTools, BooleanResult: request.BooleanResult}
		return typeCreateBooleanFeature, createFeaturePayload{Feature: feature}, nil
	case "CREATE_GEOMETRY_FEATURE":
		if documentType != "PART" || request.Feature == nil || request.Feature.Type != "GEOMETRY" || request.Feature.Geometry == nil || request.Feature.Geometry.Kind == "IMPORTED" {
			return "", nil, fmt.Errorf("%w: GEOMETRY_DEFINITION_REQUIRED", ErrValidation)
		}
		if request.AfterFeatureID != "" {
			return "", nil, fmt.Errorf("%w: geometric sets have no insertion cursor", ErrValidation)
		}
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		feature := *request.Feature
		feature.ID = commandEntityID("geometry", request.RequestID)
		if feature.Name == "" {
			label := geometryKindLabel(feature.Geometry.Kind)
			used := []string{}
			for _, f := range model.Features {
				used = append(used, f.Name)
			}
			feature.Name = nextScopedName(label+".", used)
		}
		if err := service.bindSurfaceSupports(ctx, documentID, model, &feature); err != nil {
			return "", nil, err
		}
		if err := qualifyGeometryInputs(documentID, feature); err != nil {
			return "", nil, err
		}
		sources, err := featureParameterExpressions(model, feature, request.ParameterExpressions)
		if err != nil {
			return "", nil, err
		}
		return typeCreateGeometryFeature, createFeaturePayload{Feature: feature, ParameterSources: sources}, nil
	case "CREATE_SOLID_FEATURE":
		if documentType == "PART" && request.Feature != nil && (request.Feature.Type == "LOFT" || request.Feature.Type == "HOLE" || request.Feature.Type == "SWEEP" || isGeometryBodyFeature(request.Feature.Type)) {
			var model PartModel
			if err := json.Unmarshal(modelJSON, &model); err != nil {
				return "", nil, err
			}
			feature := *request.Feature
			if err := qualifyGeometryInputs(documentID, feature); err != nil {
				return "", nil, err
			}
			feature.ID = commandEntityID(strings.ToLower(feature.Type), request.RequestID)
			feature.Name = numberedFeatureName(model.Features, feature.Type, map[string]string{"LOFT": "Loft", "HOLE": "Hole", "SWEEP": "Sweep", "CYLINDRICAL_WRAP": "Wrap", "SECTION_SOLID": "SectionSolid", "THICKEN": "Thicken", "CLOSE_SURFACE": "CloseSurface", "MOVE_PLANAR_FACE": "MoveFace", "RESIZE_BORE": "BoreDiameter", "RESIZE_SHAFT": "ShaftDiameter", "TRANSLATE_FACE": "TranslateFace", "ROTATE_FACE": "RotateFace"}[feature.Type])
			if err := service.qualifyLoftBoundaries(ctx, documentID, &feature); err != nil {
				return "", nil, err
			}
			if err := service.prepareLoftDefinition(ctx, request.RequestID, model, &feature); err != nil {
				return "", nil, err
			}
			sources, err := featureParameterExpressions(model, feature, request.ParameterExpressions)
			if err != nil {
				return "", nil, err
			}
			return typeCreateSolidFeature, createFeaturePayload{Feature: feature, ParameterSources: sources, AfterFeatureID: request.AfterFeatureID, InsertionVersionID: request.VersionID, InsertionGeometryKey: request.GeometryKey}, nil
		}
		if documentType != "PART" {
			break
		}
		generator := strings.ToUpper(strings.TrimSpace(request.Generator))
		if generator != "LINEAR_EXTRUDE" && generator != "REVOLVE" {
			return "", nil, fmt.Errorf("%w: generator must be LINEAR_EXTRUDE or REVOLVE", ErrValidation)
		}
		operation := strings.ToUpper(strings.TrimSpace(request.Operation))
		if operation != "NEW_BODY" && operation != "ADD" && operation != "REMOVE" && operation != "INTERSECT" {
			return "", nil, fmt.Errorf("%w: invalid BodyOperation %s", ErrValidation, operation)
		}
		if (associatedExtrudeExtent(request.Extent) || request.Extent == "THROUGH_ALL") && request.Length == 0 {
			request.Length = 1
		}
		if generator == "LINEAR_EXTRUDE" && strings.TrimSpace(request.LengthExpression) == "" && !positiveFinite(request.Length) {
			return "", nil, fmt.Errorf("%w: extrude length must be a positive finite value", ErrValidation)
		}
		if generator == "REVOLVE" && (!positiveFinite(request.Angle) || request.Angle > 360) {
			return "", nil, fmt.Errorf("%w: revolve angle must be in (0, 360] degrees", ErrValidation)
		}
		var model PartModel
		_ = json.Unmarshal(modelJSON, &model)
		normalizePartModel(&model)
		var sketch *Feature
		for index := range model.Features {
			if model.Features[index].ID == request.SketchID && model.Features[index].Sketch != nil {
				sketch = &model.Features[index]
				break
			}
		}
		if sketch == nil && (generator != "LINEAR_EXTRUDE" || request.ProfileFace == nil) {
			earlier := map[string]Feature{}
			for _, f := range model.Features {
				earlier[f.ID] = f
			}
			resolved, err := resolvePatternSketch(model, earlier, request.SketchID, request.ProfileMemberSlot)
			if err != nil {
				return "", nil, err
			}
			sketch = &resolved
		}
		if generator == "REVOLVE" && request.AxisReference == nil {
			if _, _, err := resolveRevolveAxis(model, *sketch, request.AxisEntityID); err != nil {
				return "", nil, err
			}
		}
		prefix, label := "extrude", "Extrude"
		if request.ThinWall != nil && request.ThinWall.Rib {
			prefix, label = "rib", "Rib"
		}
		if generator == "REVOLVE" {
			prefix, label = "revolve", "Revolve"
		}
		feature := Feature{MaterialScope: request.MaterialScope, BodyID: request.BodyID, ID: commandEntityID(prefix, request.RequestID), Type: generator,
			Name: numberedFeatureName(model.Features, generator, label), Profile: request.SketchID, ProfileMemberSlot: request.ProfileMemberSlot, ProfileSelection: request.ProfileSelection,
			ProfileFace: request.ProfileFace, AdditionalProfiles: request.AdditionalProfiles,
			OppositePlaneID: request.OppositePlaneID, OppositePlane: request.OppositePlane, OppositeSurface: request.OppositeSurface,
			ExtrusionDirection: request.ExtrusionDirection, ExtrusionVector: request.ExtrusionVector, ExtrusionDraft: request.ExtrusionDraft, OppositeExtent: request.OppositeExtent, OppositeOffset: request.OppositeOffset,
			TerminationPlaneID: request.TerminationPlaneID, TerminationPlane: request.TerminationPlane, TerminationSurface: request.TerminationSurface, ThinWall: request.ThinWall, StartOffset: request.StartOffset, EndOffset: request.EndOffset, Length: request.Length, Angle: request.Angle, Angle2: request.Angle2, Extent: request.Extent, Length2: request.Length2, Operation: operation,
			AxisEntityID: request.AxisEntityID, AxisReference: request.AxisReference, Reversed: request.Reversed}
		if err := qualifyGeometryInputs(documentID, feature); err != nil {
			return "", nil, err
		}
		if err := service.qualifyTerminationPlane(ctx, documentID, &feature); err != nil {
			return "", nil, err
		}
		parameterSources := map[string]modelcore.ValueSource{}
		if generator == "LINEAR_EXTRUDE" && strings.TrimSpace(request.LengthExpression) != "" {
			names := map[string]modelcore.ParameterBinding{}
			for _, parameter := range model.Parameters {
				names[parameter.Key] = modelcore.ParameterBinding{ParameterID: parameter.ParameterID, Dimension: parameter.Dimension}
			}
			source, resolveErr := resolveQualifiedParameterSource(model, request.LengthExpression)
			if resolveErr != nil {
				return "", nil, resolveErr
			}
			expression, compileErr := modelcore.CompileExpression(source, names, modelcore.LengthDimension, "mm")
			if compileErr != nil {
				return "", nil, fmt.Errorf("%w: %w", ErrValidation, compileErr)
			}
			parameterSources["length"] = modelcore.ValueSource{Expression: &expression}
			// The generated parameter is replaced by the expression in the typed handler;
			// keep the transient feature value structurally valid until parameter evaluation.
			feature.Length = 1
		}
		extraSources, err := featureParameterExpressions(model, feature, request.ParameterExpressions)
		if err != nil {
			return "", nil, err
		}
		for slot, source := range extraSources {
			parameterSources[slot] = source
		}
		return typeCreateSolidFeature, createFeaturePayload{Feature: feature, ParameterSources: parameterSources, AfterFeatureID: request.AfterFeatureID, InsertionVersionID: request.VersionID, InsertionGeometryKey: request.GeometryKey}, nil
	case "SET_FEATURE_SUPPRESSION":
		if documentType != "PART" || request.Suppressed == nil {
			break
		}
		return typeSetFeatureSuppression, featureSuppressionPayload{FeatureID: request.TargetID, ExpectedFeatureDigest: request.ExpectedFeatureDigest, Suppressed: *request.Suppressed}, nil
	case "CREATE_PATTERN":
		if documentType != "PART" || request.Feature == nil {
			break
		}
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		feature := *request.Feature
		if feature.Type != "SKETCH_PATTERN" && feature.Type != "SOLID_PATTERN" || feature.Pattern == nil {
			return "", nil, fmt.Errorf("%w: pattern definition required", ErrValidation)
		}
		feature.ID = commandEntityID("pattern", request.RequestID)
		pattern := *feature.Pattern
		if pick := pattern.MirrorPlane; pick != nil && pick.Selection.SourceDocumentID != documentID {
			return "", nil, fmt.Errorf("%w: cross-document mirror plane", ErrValidation)
		}
		pattern.ID = feature.ID
		feature.Pattern = &pattern
		if feature.Name == "" {
			prefix := "Pattern"
			if pattern.Kind == "MIRROR" {
				prefix = "Mirror"
			}
			feature.Name = numberedFeatureName(model.Features, feature.Type, prefix)
		}
		sources, err := featureParameterExpressions(model, feature, request.ParameterExpressions)
		if err != nil {
			return "", nil, err
		}
		return typeCreatePattern, createFeaturePayload{Feature: feature, ParameterSources: sources, AfterFeatureID: request.AfterFeatureID, InsertionVersionID: request.VersionID, InsertionGeometryKey: request.GeometryKey}, nil
	case "MOVE_FEATURE":
		if documentType != "PART" {
			break
		}
		ids, digests, order := request.FeatureIDs, request.ExpectedFeatureDigests, request.ExpectedFeatureOrderDigest
		if len(ids) == 0 && request.TargetID != "" {
			ids = []string{request.TargetID}
			digests = map[string]string{request.TargetID: request.ExpectedFeatureDigest}
			var model PartModel
			if err := json.Unmarshal(modelJSON, &model); err != nil {
				return "", nil, err
			}
			normalizePartModel(&model)
			order = featureOrderDigest(model)
		}
		return typeMoveFeature, moveFeaturePayload{TargetBodyID: request.BodyID, FeatureIDs: ids, ExpectedFeatureDigests: digests, ExpectedFeatureOrderDigest: order, AnchorFeatureID: request.AnchorFeatureID, Placement: request.Placement}, nil
	case "EDIT_FEATURE":
		if documentType != "PART" {
			break
		}
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		normalizePartModel(&model)
		var feature *Feature
		for index := range model.Features {
			if model.Features[index].ID == request.TargetID {
				feature = &model.Features[index]
				break
			}
		}
		if feature == nil {
			return "", nil, fmt.Errorf("%w: selected feature does not exist", ErrValidation)
		}
		if request.Feature != nil {
			definition := *request.Feature
			if err := service.bindSurfaceSupports(ctx, documentID, model, &definition); err != nil {
				return "", nil, err
			}
			if err := qualifyGeometryInputs(documentID, definition); err != nil {
				return "", nil, err
			}
			if err := service.qualifyTerminationPlane(ctx, documentID, &definition); err != nil {
				return "", nil, err
			}
			if err := service.qualifyLoftBoundaries(ctx, documentID, &definition); err != nil {
				return "", nil, err
			}
			if err := service.prepareLoftDefinition(ctx, request.RequestID, model, &definition); err != nil {
				return "", nil, err
			}
			if request.Feature.Pattern != nil && request.Feature.Pattern.MirrorPlane != nil && request.Feature.Pattern.MirrorPlane.Selection.SourceDocumentID != documentID {
				return "", nil, fmt.Errorf("%w: cross-document mirror plane", ErrValidation)
			}
			if pick := request.Feature.NeutralPlane; pick != nil && pick.Selection.SourceDocumentID != documentID {
				return "", nil, fmt.Errorf("%w: cross-document neutral plane", ErrValidation)
			}
			for _, pick := range request.Feature.Selections {
				if pick.Selection.SourceDocumentID != documentID {
					return "", nil, fmt.Errorf("%w: cross-document modifier selection", ErrValidation)
				}
			}
			sources, err := featureParameterExpressions(model, definition, request.ParameterExpressions)
			if err != nil {
				return "", nil, err
			}
			return typeEditFeature, editFeaturePayload{FeatureID: feature.ID, ExpectedFeatureDigest: request.ExpectedFeatureDigest, Definition: &definition, ParameterSources: sources}, nil
		}
		var source modelcore.ValueSource
		if strings.TrimSpace(request.LengthExpression) != "" {
			names := map[string]modelcore.ParameterBinding{}
			for _, parameter := range model.Parameters {
				names[parameter.Key] = modelcore.ParameterBinding{ParameterID: parameter.ParameterID, Dimension: parameter.Dimension}
			}
			expression, err := modelcore.CompileExpression(request.LengthExpression, names, modelcore.LengthDimension, "mm")
			if err != nil {
				return "", nil, fmt.Errorf("%w: %w", ErrValidation, err)
			}
			source = modelcore.ValueSource{Expression: &expression}
		} else {
			unit := request.Unit
			if unit == "" {
				unit = "mm"
			} // REST feature lengths use model millimeters.
			quantity, err := modelcore.NewQuantity(request.Length, unit)
			if err != nil {
				return "", nil, err
			}
			source = modelcore.ValueSource{Literal: &quantity}
		}
		return typeEditFeature, editFeaturePayload{FeatureID: feature.ID, ExpectedFeatureDigest: request.ExpectedFeatureDigest,
			LinearExtrude: linearExtrudeEdit{Source: source, Operation: feature.Operation, Reversed: feature.Reversed, Profile: feature.Profile}}, nil
	case "CREATE_DATUM_PLANE", "EDIT_DATUM_PLANE":
		if documentType != "PART" {
			break
		}
		if request.ReferenceConstruction != nil {
			request.Normal = [3]float64{0, 0, 1}
			request.UDirection = [3]float64{1, 0, 0}
		}
		finiteVector := func(value [3]float64) bool { return finite(value[0]) && finite(value[1]) && finite(value[2]) }
		length := func(value [3]float64) float64 {
			return math.Sqrt(value[0]*value[0] + value[1]*value[1] + value[2]*value[2])
		}
		if !finiteVector(request.Origin) || !finiteVector(request.Normal) || !finiteVector(request.UDirection) ||
			length(request.Normal) < 1e-9 || length(request.UDirection) < 1e-9 {
			return "", nil, fmt.Errorf("%w: datum plane requires finite origin, normal and U direction", ErrValidation)
		}
		dot := request.Normal[0]*request.UDirection[0] + request.Normal[1]*request.UDirection[1] + request.Normal[2]*request.UDirection[2]
		if math.Abs(dot/(length(request.Normal)*length(request.UDirection))) > 1e-8 {
			return "", nil, fmt.Errorf("%w: datum plane U direction must be perpendicular to its normal", ErrValidation)
		}
		name := strings.TrimSpace(request.Name)
		if name == "" {
			name = ""
		}
		plane := DatumPlane{ID: commandEntityID("plane", request.RequestID), Name: name, Plane: "CUSTOM",
			Origin: request.Origin, Normal: request.Normal, UDirection: request.UDirection, Size: 180}
		plane.Definition = request.DatumDefinition
		plane.GeometricalSetID = request.GeometricalSetID
		plane.Construction = request.ReferenceConstruction
		if plane.Definition == nil && plane.Construction == nil {
			plane.Construction = &ReferenceConstruction{Mode: "PLANE_COORDINATES", Coordinates: plane.Origin, Direction: plane.Normal}
		}
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		normalizePartModel(&model)
		sources, err := datumParameterSources(model, request.DatumDefinition, request.DatumAngleExpression, request.DatumDistanceExpression, request.TargetID)
		if err != nil {
			return "", nil, err
		}
		if plane.Construction != nil {
			sources, err = referenceParameterSources(model, plane.Construction, request.ParameterExpressions)
			if err != nil {
				return "", nil, err
			}
		}
		if strings.HasPrefix(request.Type, "EDIT_") {
			plane.ID = request.TargetID
			return typeEditDatum, editDatumPayload{Plane: &plane, ParameterSources: sources}, nil
		}
		return typeCreateDatumPlane, createDatumPlanePayload{Plane: plane, ParameterSources: sources}, nil
	case "CREATE_DATUM_AXIS", "EDIT_DATUM_AXIS":
		if documentType != "PART" {
			break
		}
		if request.ReferenceConstruction != nil {
			request.Direction = [3]float64{0, 0, 1}
		}
		magnitude := math.Sqrt(request.Direction[0]*request.Direction[0] + request.Direction[1]*request.Direction[1] + request.Direction[2]*request.Direction[2])
		if !finite(request.Origin[0]) || !finite(request.Origin[1]) || !finite(request.Origin[2]) || !finite(magnitude) || magnitude < 1e-9 {
			return "", nil, fmt.Errorf("%w: datum axis requires finite origin and non-zero direction", ErrValidation)
		}
		name := strings.TrimSpace(request.Name)
		if name == "" {
			name = ""
		}
		axis := DatumAxis{ID: commandEntityID("axis", request.RequestID), Name: name, Origin: request.Origin,
			Direction: [3]float64{request.Direction[0] / magnitude, request.Direction[1] / magnitude, request.Direction[2] / magnitude}}
		axis.Definition = request.DatumDefinition
		axis.GeometricalSetID = request.GeometricalSetID
		axis.Construction = request.ReferenceConstruction
		if axis.Definition == nil && axis.Construction == nil {
			axis.Construction = &ReferenceConstruction{Mode: "LINE_COORDINATES", Coordinates: axis.Origin, Direction: axis.Direction}
		}
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		normalizePartModel(&model)
		sources, err := datumParameterSources(model, request.DatumDefinition, request.DatumAngleExpression, request.DatumDistanceExpression, request.TargetID)
		if err != nil {
			return "", nil, err
		}
		if axis.Construction != nil {
			sources, err = referenceParameterSources(model, axis.Construction, request.ParameterExpressions)
			if err != nil {
				return "", nil, err
			}
		}
		if strings.HasPrefix(request.Type, "EDIT_") {
			axis.ID = request.TargetID
			return typeEditDatum, editDatumPayload{Axis: &axis, ParameterSources: sources}, nil
		}
		return typeCreateDatumAxis, createDatumAxisPayload{Axis: axis, ParameterSources: sources}, nil
	case "REPAIR_IMPORT_NAMING":
		var model PartModel
		if documentType != "PART" {
			break
		}
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		for _, feature := range model.Features {
			if feature.ID == request.TargetID && feature.Type == "IMPORT_BODY" {
				if feature.ImportDefinitionID != "" {
					return "", nil, fmt.Errorf("%w: import already has frozen naming", ErrValidation)
				}
				return typeRepairImportNaming, createFeaturePayload{Feature: feature}, nil
			}
		}
		return "", nil, fmt.Errorf("%w: imported feature not found", ErrValidation)
	case "IMPORT_EXCHANGE":
		if documentType != "PART" {
			break
		}
		var model PartModel
		_ = json.Unmarshal(modelJSON, &model)
		if strings.TrimSpace(request.GeometryKey) == "" || len(model.Features) != 0 {
			return "", nil, fmt.Errorf("%w: STEP import requires an empty Part and geometry key", ErrValidation)
		}
		name := strings.TrimSpace(request.FileName)
		if name == "" {
			name = "Imported STEP"
		}
		format := strings.ToUpper(strings.TrimSpace(request.SourceFormat))
		if format != "STEP" && format != "BREP" {
			return "", nil, fmt.Errorf("%w: exchange format must be STEP or BREP", ErrValidation)
		}
		return typeImportExchange, createFeaturePayload{Feature: Feature{BodyID: request.BodyID, ID: commandEntityID("import", documentID+"/"+request.RequestID), Type: "IMPORT_BODY", Name: "Import " + name, GeometryKey: request.GeometryKey, FileName: name, SourceFormat: format}}, nil
	case "SET_PARAMETER_VALUE":
		if documentType != "PART" && documentType != "PRODUCT" {
			break
		}
		quantity, err := modelcore.NewQuantity(request.Value, request.Unit)
		if err != nil {
			return "", nil, fmt.Errorf("%w: %w", ErrValidation, err)
		}
		return typeSetParameterLiteral, parameterSourcePayload{ParameterID: request.ParameterID, Source: modelcore.ValueSource{Literal: &quantity}}, nil
	case "EDIT_PARAMETER":
		if documentType != "PART" && documentType != "PRODUCT" {
			break
		}
		model, err := readParameterDocument(modelJSON)
		if err != nil {
			return "", nil, err
		}
		var expected *modelcore.ParameterDefinition
		names := map[string]modelcore.ParameterBinding{}
		for i := range model.Parameters {
			parameter := &model.Parameters[i]
			names[parameter.Key] = modelcore.ParameterBinding{ParameterID: parameter.ParameterID, Dimension: parameter.Dimension}
			if parameter.ParameterID == request.ParameterID {
				expected = parameter
			}
		}
		if expected == nil {
			return "", nil, fmt.Errorf("%w: parameter does not exist", ErrValidation)
		}
		payload := editParameterPayload{ParameterID: request.ParameterID, Key: request.Name}
		if strings.TrimSpace(request.Expression) != "" {
			source, err := resolveDocumentParameterSource(model, request.Expression)
			if err != nil {
				return "", nil, err
			}
			expression, err := modelcore.CompileExpression(source, names, expected.Dimension, expected.DisplayUnit)
			if err != nil {
				return "", nil, fmt.Errorf("%w: %w", ErrValidation, err)
			}
			payload.Source.Expression = &expression
		} else {
			quantity, err := modelcore.NewQuantity(request.Value, request.Unit)
			if err != nil {
				return "", nil, fmt.Errorf("%w: %w", ErrValidation, err)
			}
			payload.Source.Literal = &quantity
		}
		return typeEditParameter, payload, nil
	case "DELETE_PARAMETER":
		if documentType != "PART" && documentType != "PRODUCT" {
			break
		}
		return typeDeleteParameter, deleteParameterPayload{ParameterID: request.ParameterID}, nil
	case "SET_PARAMETER_EXPRESSION":
		if documentType != "PART" && documentType != "PRODUCT" {
			break
		}
		model, err := readParameterDocument(modelJSON)
		if err != nil {
			return "", nil, err
		}
		names := map[string]modelcore.ParameterBinding{}
		var expected *modelcore.ParameterDefinition
		for index := range model.Parameters {
			parameter := &model.Parameters[index]
			names[parameter.Key] = modelcore.ParameterBinding{ParameterID: parameter.ParameterID, Dimension: parameter.Dimension}
			if parameter.ParameterID == request.ParameterID {
				expected = parameter
			}
		}
		if expected == nil {
			return "", nil, fmt.Errorf("%w: parameter does not exist", ErrValidation)
		}
		source, err := resolveDocumentParameterSource(model, request.Expression)
		if err != nil {
			return "", nil, err
		}
		expression, err := modelcore.CompileExpression(source, names, expected.Dimension, expected.DisplayUnit)
		if err != nil {
			return "", nil, fmt.Errorf("%w: %w", ErrValidation, err)
		}
		return typeSetParameterExpression, parameterSourcePayload{ParameterID: request.ParameterID, Source: modelcore.ValueSource{Expression: &expression}}, nil
	case "RENAME_PARAMETER":
		if documentType != "PART" && documentType != "PRODUCT" {
			break
		}
		return typeRenameParameter, renameParameterPayload{ParameterID: request.ParameterID, Key: request.Name}, nil
	case "SET_PARAMETER_EXTERNAL":
		if documentType != "PART" && documentType != "PRODUCT" {
			break
		}
		model, err := readParameterDocument(modelJSON)
		if err != nil {
			return "", nil, err
		}
		var parameter *modelcore.ParameterDefinition
		for index := range model.Parameters {
			if model.Parameters[index].ParameterID == request.ParameterID {
				parameter = &model.Parameters[index]
				break
			}
		}
		if parameter == nil {
			return "", nil, fmt.Errorf("%w: parameter does not exist", ErrValidation)
		}
		mode := strings.ToUpper(strings.TrimSpace(request.ReferenceMode))
		if mode == "" {
			mode = "FOLLOW_HEAD"
		}
		reference, err := service.resolveExternalParameterRefWithMode(ctx, documentID, request.SourceDocumentID,
			request.SourceVersionID, request.PublicationID, mode, *parameter, parameterPartContext(model))
		if err != nil {
			return "", nil, err
		}
		return typeSetParameterExternal, parameterSourcePayload{ParameterID: request.ParameterID,
			Source: modelcore.ValueSource{External: &reference}}, nil
	case "CREATE_PUBLICATION", "REDIRECT_PUBLICATION":
		if documentType == "PRODUCT" && request.Type == "CREATE_PUBLICATION" && request.TargetKind == "PARAMETER" && (request.InstancePath == nil || len(request.InstancePath.Segments) == 0) {
			var model ProductModel
			if err := json.Unmarshal(modelJSON, &model); err != nil {
				return "", nil, err
			}
			publication, err := productParameterPublication(model, request)
			return typeCreateProductPublication, productPublicationPayload{Publication: publication}, err
		}
		if documentType == "PRODUCT" && request.Type == "CREATE_PUBLICATION" && request.InstancePath != nil && len(request.InstancePath.Segments) > 0 {
			var model ProductModel
			if err := json.Unmarshal(modelJSON, &model); err != nil {
				return "", nil, err
			}
			publication, err := service.productElementPublicationFromRequest(ctx, documentID, model, request, commandEntityID("product-publication", request.RequestID))
			return typeCreateProductPublication, productPublicationPayload{Publication: publication}, err
		}

		if documentType != "PART" {
			break
		}
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		normalizePartModel(&model)
		publicationID := strings.TrimSpace(request.PublicationID)
		if request.Type == "CREATE_PUBLICATION" {
			publicationID = commandEntityID("publication", request.RequestID)
		} else if publicationID == "" {
			return "", nil, fmt.Errorf("%w: publication id is required", ErrValidation)
		}
		publication, err := service.publicationFromRequest(ctx, documentID, model, request, publicationID)
		if err != nil {
			return "", nil, err
		}
		command := typeCreatePublication
		if request.Type == "REDIRECT_PUBLICATION" {
			command = typeRedirectPublication
		}
		return command, publicationPayload{Publication: publication}, nil
	case "EDIT_PUBLICATION":
		if documentType != "PART" {
			break
		}
		payload := publicationEditPayload{PublicationID: request.PublicationID, Name: request.Name, SemanticPurpose: request.SemanticPurpose, CompatibilityVersion: request.CompatibilityVersion}
		if request.TargetKind != "" {
			var model PartModel
			if err := json.Unmarshal(modelJSON, &model); err != nil {
				return "", nil, err
			}
			normalizePartModel(&model)
			publication, err := service.publicationFromRequest(ctx, documentID, model, request, request.PublicationID)
			if err != nil {
				return "", nil, err
			}
			payload.Target = &publication
		}
		return typeEditPublication, payload, nil
	case "DELETE_PUBLICATION":
		if documentType != "PART" {
			break
		}
		if err := service.ensurePublicationUnused(ctx, documentID, request.PublicationID); err != nil {
			return "", nil, err
		}
		return typeDeletePublication, publicationDeletePayload{PublicationID: request.PublicationID}, nil
	case "CREATE_CONTEXT_INPUT":
		if documentType != "PART" {
			break
		}
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		input, err := contextInputFromRequest(model, request)
		if err != nil {
			return "", nil, err
		}
		point := ""
		if request.ConnectInputPoint {
			if input.Type != "POINT" || request.OwnerEntityID == "" {
				return "", nil, fmt.Errorf("%w: select a local point for the input relation", ErrValidation)
			}
			point = request.OwnerEntityID
		}
		return typeCreateContextInput, contextInputPayload{Input: input, PointID: point}, nil
	case "EDIT_CONTEXT_INPUT":
		if documentType != "PART" {
			break
		}
		return typeEditContextInput, contextInputEditPayload{ContextInputID: request.ContextInputID, Name: request.Name, Required: request.Required}, nil
	case "DELETE_CONTEXT_INPUT":
		if documentType != "PART" {
			break
		}
		return typeDeleteContextInput, contextInputDeletePayload{ContextInputID: request.ContextInputID}, nil
	case "CREATE_CONTEXT_REFERENCE":
		if documentType != "PART" {
			break
		}
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		mode := strings.ToUpper(strings.TrimSpace(request.ReferenceMode))
		if mode == "" {
			mode = "FOLLOW_HEAD"
		}
		reference := ContextReference{ID: commandEntityID("context-reference", request.RequestID), Name: strings.TrimSpace(request.Name),
			OwningWorkspace: "main", SourceDocumentID: request.SourceDocumentID, ReferenceMode: mode,
			RootProductDocumentID: request.RootProductDocumentID, SourceInstancePath: request.InstancePath,
			OwningInstancePath: request.OwningInstancePath,
			ContextVariantID:   request.ContextVariantID, LocalTargetID: request.ParameterID,
			Publication: PublicationRef{PublicationID: request.PublicationID, ExpectedType: strings.ToUpper(request.PublicationType),
				CompatibilityVersion: request.CompatibilityVersion}}
		if reference.Name == "" {
			reference.Name = "Context Reference"
		}
		if reference.LocalTargetID == "" {
			reference.LocalTargetID = request.SketchID
		}
		resolved, err := service.resolveContextReference(ctx, documentID, reference, model, request.VersionID)
		if err != nil {
			return "", nil, err
		}
		if resolved.Publication.ExpectedType == "PARAMETER" {
			var parameter *modelcore.ParameterDefinition
			for index := range model.Parameters {
				if model.Parameters[index].ParameterID == request.ParameterID {
					parameter = &model.Parameters[index]
					break
				}
			}
			if parameter == nil {
				return "", nil, fmt.Errorf("%w: local parameter does not exist", ErrValidation)
			}
			external, err := service.resolveExternalParameterRefWithMode(ctx, documentID, resolved.SourceDocumentID,
				resolved.ResolvedRevisionID, request.PublicationID, mode, *parameter, model)
			if err != nil {
				return "", nil, err
			}
			parameter.Source = modelcore.ValueSource{External: &external}
		}
		if err := materializeContextReference(&model, &resolved, request.ParameterID); err != nil {
			return "", nil, err
		}
		return typeCreateContextReference, contextReferencePayload{Model: model, Reference: resolved}, nil
	case "DETACH_CONTEXT_REFERENCE", "ISOLATE_CONTEXT_REFERENCE":
		if documentType != "PART" {
			break
		}
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		for index := range model.ContextReferences {
			if model.ContextReferences[index].ID != request.ContextReferenceID {
				continue
			}
			before := model.ContextReferences[index]
			model.ContextReferences[index].ReferenceMode = "ISOLATED"
			if err := isolateContextCurve(&model, before); err != nil {
				return "", nil, err
			}
			if target := model.ContextReferences[index].LocalTargetID; target != "" {
				for parameterIndex := range model.Parameters {
					parameter := &model.Parameters[parameterIndex]
					if parameter.ParameterID == target && parameter.Source.External != nil {
						value := parameter.Source.External.ResolvedValue
						parameter.Source = modelcore.ValueSource{Literal: &value}
					}
				}
			}
			return typeDetachContextReference, contextReferencePayload{Model: model,
				Reference: model.ContextReferences[index], Before: &before}, nil
		}
		return "", nil, fmt.Errorf("%w: context reference does not exist", ErrValidation)
	case "IMPORT_PRODUCT_INSTANCES":
		if documentType != "PRODUCT" || len(request.importInstances) == 0 {
			return "", nil, fmt.Errorf("%w: internal import instances required", ErrValidation)
		}
		return typeInsertInstances, insertInstancesPayload{Instances: request.importInstances}, nil
	case "INSERT_INSTANCES":
		if documentType != "PRODUCT" {
			break
		}
		var product ProductModel
		if err := json.Unmarshal(modelJSON, &product); err != nil {
			return "", nil, err
		}
		selected := request.InstanceID != ""
		if selected == (len(request.ReferencedDocumentIDs) > 0) {
			return "", nil, fmt.Errorf("%w: select documents or one source instance", ErrValidation)
		}
		result := insertInstancesPayload{Instances: make([]ProductInstance, 0)}
		if selected {
			var source *ProductInstance
			for i := range product.Instances {
				if product.Instances[i].ID == request.InstanceID {
					source = &product.Instances[i]
					break
				}
			}
			if source == nil {
				return "", nil, fmt.Errorf("%w: source instance does not exist", ErrValidation)
			}
			axis := strings.ToUpper(request.PatternAxis)
			if request.PatternCount < 2 || request.PatternCount > 128 || !(axis == "X" || axis == "Y" || axis == "Z") || math.IsNaN(request.PatternSpacing) || math.IsInf(request.PatternSpacing, 0) || request.PatternSpacing <= 0 || request.PatternSpacing > 1e6 {
				return "", nil, fmt.Errorf("%w: pattern requires X/Y/Z, total count 2..128 and positive finite spacing", ErrValidation)
			}
			coordinate := map[string]int{"X": 0, "Y": 1, "Z": 2}[axis]
			baseName := source.Name
			if service.database != nil {
				if err := service.database.QueryRow(ctx, `SELECT name FROM occccad.documents WHERE id=$1`, source.ReferencedDocumentID).Scan(&baseName); err != nil {
					return "", nil, err
				}
			} else {
				baseName = instanceReferenceName(source.Name)
			}
			sign := 1.0
			if request.PatternReversed {
				sign = -1
			}
			for i := 1; i < request.PatternCount; i++ {
				clone := *source
				clone.ID = commandEntityID("instance", request.RequestID+"/copy/"+source.ID+fmt.Sprintf("/%d", i))
				clone.Name = nextInstanceName(product, baseName)
				clone.Translation[coordinate] += sign * float64(i) * request.PatternSpacing
				clone.ResolvedVersionID = ""
				clone.HeadChanged = false
				product.Instances = append(product.Instances, clone)
				result.Instances = append(result.Instances, clone)
			}
		} else {
			if len(request.ReferencedDocumentIDs) > 128 {
				return "", nil, fmt.Errorf("%w: at most 128 documents can be inserted", ErrValidation)
			}
			mode := request.ReferenceMode
			if mode == "" {
				mode = "FOLLOW_HEAD"
			}
			if mode != "FOLLOW_HEAD" && mode != "PINNED" {
				return "", nil, fmt.Errorf("%w: invalid reference mode", ErrValidation)
			}
			seen := map[string]bool{}
			for _, id := range request.ReferencedDocumentIDs {
				if seen[id] {
					return "", nil, fmt.Errorf("%w: duplicate selected document", ErrValidation)
				}
				seen[id] = true
				var referenceID, versionID, name string
				err := service.database.QueryRow(ctx, `SELECT id::text,head_version_id::text,name FROM occccad.documents WHERE id=$1 AND document_type IN ('PART','PRODUCT') AND deleted_at IS NULL`, id).Scan(&referenceID, &versionID, &name)
				if errors.Is(err, database.ErrNoRows) {
					return "", nil, fmt.Errorf("%w: referenced document does not exist", ErrValidation)
				}
				if err != nil {
					return "", nil, err
				}
				if referenceID == documentID {
					return "", nil, fmt.Errorf("%w: a Product cannot contain itself", ErrValidation)
				}
				var cycle bool
				err = service.database.QueryRow(ctx, `WITH RECURSIVE graph(document_id) AS (SELECT $1::uuid UNION SELECT pi.referenced_document_id FROM graph g JOIN occccad.documents d ON d.id=g.document_id JOIN occccad.product_instances pi ON pi.product_version_id=d.head_version_id) SELECT EXISTS(SELECT 1 FROM graph WHERE document_id=$2::uuid)`, referenceID, documentID).Scan(&cycle)
				if err != nil {
					return "", nil, err
				}
				if cycle {
					return "", nil, fmt.Errorf("%w: Product reference would create a cycle", ErrValidation)
				}
				instance := ProductInstance{ID: commandEntityID("instance", request.RequestID+"/reference/"+referenceID), Name: nextInstanceName(product, name), ReferencedDocumentID: referenceID, ReferencedVersionID: versionID, Rotation: [4]float64{0, 0, 0, 1}, ReferenceMode: mode}
				product.Instances = append(product.Instances, instance)
				result.Instances = append(result.Instances, instance)
			}
		}
		return typeInsertInstances, result, nil
	case "INSERT_INSTANCE":
		if documentType != "PRODUCT" {
			break
		}
		var referenceID, versionID, name string
		if err := service.database.QueryRow(ctx, `SELECT id::text,head_version_id::text,name FROM occccad.documents WHERE id=$1 AND document_type IN ('PART','PRODUCT') AND deleted_at IS NULL`, request.ReferencedDocumentID).Scan(&referenceID, &versionID, &name); errors.Is(err, database.ErrNoRows) {
			return "", nil, fmt.Errorf("%w: referenced document does not exist", ErrValidation)
		} else if err != nil {
			return "", nil, err
		}
		if referenceID == documentID {
			return "", nil, fmt.Errorf("%w: a Product cannot contain itself", ErrValidation)
		}
		var cycle bool
		if err := service.database.QueryRow(ctx, `WITH RECURSIVE graph(document_id) AS (SELECT $1::uuid UNION SELECT pi.referenced_document_id FROM graph g JOIN occccad.documents d ON d.id=g.document_id JOIN occccad.product_instances pi ON pi.product_version_id=d.head_version_id) SELECT EXISTS(SELECT 1 FROM graph WHERE document_id=$2::uuid)`, referenceID, documentID).Scan(&cycle); err != nil {
			return "", nil, err
		}
		if cycle {
			return "", nil, fmt.Errorf("%w: Product reference would create a cycle", ErrValidation)
		}
		var product ProductModel
		if err := json.Unmarshal(modelJSON, &product); err != nil {
			return "", nil, err
		}
		instanceName := nextInstanceName(product, name)
		return typeInsertInstance, insertInstancePayload{Instance: ProductInstance{ID: commandEntityID("instance", request.RequestID), Name: instanceName, ReferencedDocumentID: referenceID, ReferencedVersionID: versionID, Translation: request.Translation, Rotation: [4]float64{0, 0, 0, 1}, ReferenceMode: "FOLLOW_HEAD"}}, nil
	case "RENAME_INSTANCE":
		if documentType != "PRODUCT" {
			break
		}
		return typeRenameInstance, renameInstancePayload{InstanceID: request.InstanceID, Name: request.Name}, nil
	case "REPLACE_INSTANCE":
		if documentType != "PRODUCT" {
			break
		}
		return service.prepareInstanceReplacement(ctx, documentID, modelJSON, request)
	case "CREATE_PRODUCT_PUBLICATION":
		if documentType != "PRODUCT" {
			break
		}
		var product ProductModel
		if err := json.Unmarshal(modelJSON, &product); err != nil {
			return "", nil, err
		}
		path := InstancePath{RootDocumentID: documentID}
		if request.InstancePath != nil {
			path = *request.InstancePath
		} else {
			var rootRevisionID string
			if err := service.database.QueryRow(ctx, `SELECT head_version_id::text FROM occccad.documents WHERE id=$1`, documentID).Scan(&rootRevisionID); err != nil {
				return "", nil, err
			}
			for _, instance := range product.Instances {
				if instance.ID == request.InstanceID {
					path = appendInstancePath(path, InstancePathSegment{OwnerDocumentID: documentID,
						OwnerVersionID: rootRevisionID,
						InstanceID:     instance.ID, InstanceName: instance.Name, ReferencedDocumentID: instance.ReferencedDocumentID,
						ResolvedVersionID: instance.ReferencedVersionID})
					break
				}
			}
		}
		if path.RootDocumentID != documentID {
			return "", nil, fmt.Errorf("%w: Product Publication path belongs to another root Product", ErrValidation)
		}
		child, canonicalPath, err := service.publicationAtRelativePath(ctx, product, path, request.PublicationID)
		if err != nil {
			return "", nil, err
		}
		if child.Resolution.Status != "CONNECTED" {
			return "", nil, fmt.Errorf("%w: child Publication is broken", ErrValidation)
		}
		name := strings.TrimSpace(request.Name)
		if name == "" {
			name = forwardedPublicationName(product, child.Name)
		}
		publication := productPublicationFromPath(canonicalPath, child, commandEntityID("product-publication", request.RequestID), name, request.SemanticPurpose)
		return typeCreateProductPublication, productPublicationPayload{Publication: publication}, nil
	case "DELETE_PRODUCT_PUBLICATION":
		if documentType != "PRODUCT" {
			break
		}
		if err := service.ensurePublicationUnused(ctx, documentID, request.PublicationID); err != nil {
			return "", nil, err
		}
		return typeDeleteProductPublication, publicationDeletePayload{PublicationID: request.PublicationID}, nil
	case "REDIRECT_PRODUCT_PUBLICATION":
		if documentType != "PRODUCT" {
			break
		}
		if request.InstancePath == nil || request.TargetID == "" {
			return "", nil, fmt.Errorf("%w: source Publication path and identity required", ErrValidation)
		}
		var product ProductModel
		if err := json.Unmarshal(modelJSON, &product); err != nil {
			return "", nil, err
		}
		if request.InstancePath.RootDocumentID != documentID {
			return "", nil, fmt.Errorf("%w: source belongs to another Product", ErrValidation)
		}
		child, path, err := service.publicationAtRelativePath(ctx, product, *request.InstancePath, request.TargetID)
		if err != nil {
			return "", nil, err
		}
		if child.Resolution.Status != "CONNECTED" {
			return "", nil, fmt.Errorf("%w: source Publication is broken", ErrValidation)
		}
		for _, current := range product.Publications {
			if current.ID != request.PublicationID {
				continue
			}
			replacement := productPublicationFromPath(path, child, current.ID, current.Name, current.SemanticPurpose)
			return typeRedirectProductPublication, productPublicationPayload{Publication: replacement}, nil
		}
		return "", nil, fmt.Errorf("%w: Product Publication does not exist", ErrValidation)
	case "EDIT_PRODUCT_PUBLICATION":
		if documentType != "PRODUCT" {
			break
		}
		payload := productPublicationEditPayload{PublicationID: request.PublicationID, Name: request.Name, SemanticPurpose: request.SemanticPurpose}
		if request.TargetKind == "PARAMETER" || request.InstancePath != nil {
			var model ProductModel
			if err := json.Unmarshal(modelJSON, &model); err != nil {
				return "", nil, err
			}
			if request.InstancePath != nil && len(request.InstancePath.Segments) > 0 && request.TargetKind != "" {
				p, err := service.productElementPublicationFromRequest(ctx, documentID, model, request, request.PublicationID)
				if err != nil {
					return "", nil, err
				}
				payload.Target = &p
			} else if request.TargetKind == "PARAMETER" {
				p, err := productParameterPublication(model, request)
				if err != nil {
					return "", nil, err
				}
				p.ID = request.PublicationID
				payload.Target = &p
			} else {
				if request.InstancePath.RootDocumentID != documentID || request.TargetID == "" {
					return "", nil, fmt.Errorf("%w: source Publication path and identity required", ErrValidation)
				}
				child, path, err := service.publicationAtRelativePath(ctx, model, *request.InstancePath, request.TargetID)
				if err != nil {
					return "", nil, err
				}
				if child.Resolution.Status != "CONNECTED" {
					return "", nil, fmt.Errorf("%w: source Publication is broken", ErrValidation)
				}
				p := productPublicationFromPath(path, child, request.PublicationID, request.Name, request.SemanticPurpose)
				payload.Target = &p
			}
		}
		return typeEditProductPublication, payload, nil
	case "CREATE_CONTEXT_BINDING":
		if documentType != "PRODUCT" {
			break
		}
		var rootRevisionID string
		if err := service.database.QueryRow(ctx, `SELECT head_version_id::text FROM occccad.documents WHERE id=$1 AND document_type='PRODUCT' AND deleted_at IS NULL`, documentID).Scan(&rootRevisionID); err != nil {
			return "", nil, err
		}
		binding, err := service.contextBindingFromRequest(ctx, documentID, rootRevisionID, request)
		if err != nil {
			return "", nil, err
		}
		return typeCreateContextBinding, contextBindingPayload{Binding: binding}, nil
	case "LOCALIZE_CONTEXT_INPUT", "RESTORE_CONTEXT_INPUT_DEFAULT", "DELETE_CONTEXT_BINDING":
		if documentType != "PRODUCT" {
			break
		}
		return service.prepareContextInputMaintenance(ctx, documentID, modelJSON, request)
	case "EDIT_CONTEXT_BINDING":
		if documentType != "PRODUCT" {
			break
		}
		var model ProductModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		var existing *ContextBinding
		for i := range model.ContextBindings {
			if model.ContextBindings[i].ID == request.ContextBindingID {
				existing = &model.ContextBindings[i]
				break
			}
		}
		if existing == nil {
			return "", nil, fmt.Errorf("%w: context binding missing", ErrValidation)
		}
		binding := *existing
		if request.SourceInstancePath != nil {
			owning, err := service.refreshProductInstancePath(ctx, model, existing.OwningInstancePath)
			if err != nil {
				return "", nil, err
			}
			request.OwningInstancePath = &owning
			request.ContextInputID = existing.ContextInputID
			if request.ReferenceMode == "" {
				request.ReferenceMode = existing.ReferenceMode
			}
			if request.Name == "" {
				request.Name = existing.Name
			}
			var rootRevision string
			if err := service.database.QueryRow(ctx, `SELECT head_version_id::text FROM occccad.documents WHERE id=$1`, documentID).Scan(&rootRevision); err != nil {
				return "", nil, err
			}
			request.OwningInstancePath.Segments[0].OwnerVersionID = rootRevision
			binding, err = service.contextBindingFromRequest(ctx, documentID, rootRevision, request)
			if err != nil {
				return "", nil, err
			}
			binding.ID = existing.ID
		} else {
			if request.ReferenceMode != "" {
				if binding.Local != nil {
					return "", nil, fmt.Errorf("%w: CONTEXT_LOCAL_INPUT_HAS_NO_SOURCE", ErrValidation)
				}
				if request.ReferenceMode != "PINNED" && request.ReferenceMode != "FOLLOW_WORKSPACE_WITH_ACCEPT" && request.ReferenceMode != "FOLLOW_HEAD" {
					return "", nil, fmt.Errorf("%w: invalid binding mode", ErrValidation)
				}
				binding.ReferenceMode = request.ReferenceMode
			}
			if request.Name != "" {
				if err := validateScopedName(request.Name); err != nil {
					return "", nil, err
				}
				binding.Name = request.Name
			}
		}
		return typeEditContextBinding, contextBindingPayload{Binding: binding}, nil
	case "MOVE_INSTANCE":
		if documentType != "PRODUCT" {
			break
		}
		return typeMoveInstance, moveInstancePayload{InstanceID: request.InstanceID, Translation: request.Translation, Rotation: request.Rotation, SessionID: request.SessionID, InteractionTarget: request.InteractionTarget}, nil
	case "SET_ASSEMBLY_CONSTRAINT_STATE":
		if documentType != "PRODUCT" {
			break
		}
		return typeSetAssemblyConstraintState, assemblyConstraintStatePayload{ConstraintIDs: request.ConstraintIDs, Suppressed: request.Suppressed, Mode: request.ConstraintMode}, nil
	case "ADD_ASSEMBLY_CONSTRAINT":
		if documentType != "PRODUCT" {
			break
		}
		if request.ContactBranch != nil && *request.ContactBranch != -1 && *request.ContactBranch != 1 {
			return "", nil, fmt.Errorf("%w: explicit contact branch must be -1 or 1", ErrValidation)
		}
		kind := strings.ToUpper(strings.TrimSpace(request.ConstraintKind))
		rigidShortcut := kind == "RIGID"
		if kind == "RIGID" {
			// Legacy pair shortcut compiles into the sole public group model on
			// new commands. Frozen old RIGID revisions remain replayable as-is.
			if request.FirstAssemblyRef == nil || request.SecondAssemblyRef == nil || request.FirstAssemblyRef.Kind != "BODY" || request.SecondAssemblyRef.Kind != "BODY" {
				return "", nil, fmt.Errorf("%w: rigid shortcut requires two occurrence bodies", ErrValidation)
			}
			request.GroupMembers = []AssemblyGroupMember{
				{InstanceID: request.FirstAssemblyRef.InstanceID, InstancePath: request.FirstAssemblyRef.InstancePath},
				{InstanceID: request.SecondAssemblyRef.InstanceID, InstancePath: request.SecondAssemblyRef.InstancePath},
			}
			kind = "FIX_TOGETHER"
		}
		if kind == "FIX_TOGETHER" || request.ConstraintFamily == "FixTogether" {
			if (request.ConstraintFamily != "" && request.ConstraintFamily != "FixTogether") || request.Value != 0 || request.DirectionRelation != "" || request.DistanceRelation != "" || request.QuantityExpression != nil || request.OffsetExpression != nil || request.QuantityKey != "" || request.OffsetKey != "" || request.ContactKind != "" || request.ContactSide != "" || request.ContactBranch != nil || request.AngleAxis != nil || request.AngleRelation != "" || request.FixMode != "" || request.FixedPose != nil || (!rigidShortcut && (request.FirstAssemblyRef != nil || request.SecondAssemblyRef != nil)) {
				return "", nil, fmt.Errorf("%w: Fix Together accepts stable members, name and Driving activation only", ErrValidation)
			}
			c := AssemblyConstraint{ID: commandEntityID("assembly-constraint", request.RequestID), ConnectionID: commandEntityID("assembly-connection", request.RequestID), Kind: "FIX_TOGETHER", Family: "FixTogether", DefinitionVersion: 2, Name: request.Name, GroupMembers: request.GroupMembers, Mode: "DRIVING"}
			if request.ConstraintMode != nil {
				c.Mode = *request.ConstraintMode
			}
			return typeAddAssemblyConstraint, addAssemblyConstraintPayload{Constraint: c}, nil
		}
		if kind != "FIX" && kind != "RIGID" && kind != "COINCIDENT" && kind != "CONCENTRIC" && kind != "ANGLE" && kind != "DISTANCE" && kind != "CONTACT" && kind != "OFFSET" && kind != "PARALLEL" && kind != "PERPENDICULAR" {
			return "", nil, fmt.Errorf("%w: unsupported assembly constraint kind", ErrValidation)
		}
		if request.FirstAssemblyRef == nil {
			return "", nil, fmt.Errorf("%w: first assembly reference is required", ErrValidation)
		}
		if kind != "FIX" && request.SecondAssemblyRef == nil {
			return "", nil, fmt.Errorf("%w: second assembly reference is required", ErrValidation)
		}
		if (kind == "FIX" || kind == "RIGID") && request.FirstAssemblyRef.Kind != "BODY" {
			return "", nil, fmt.Errorf("%w: %s operates on an instance body, not transient geometry", ErrValidation, kind)
		}
		if kind == "RIGID" && request.SecondAssemblyRef.Kind != "BODY" {
			return "", nil, fmt.Errorf("%w: RIGID operates on two instance bodies", ErrValidation)
		}
		if kind != "FIX" && request.SecondAssemblyRef != nil && request.FirstAssemblyRef.InstanceID == request.SecondAssemblyRef.InstanceID {
			return "", nil, fmt.Errorf("%w: a binary assembly constraint requires two different instances", ErrValidation)
		}
		if kind == "ANGLE" && (request.Value < 0 || request.Value > 2*math.Pi) {
			return "", nil, fmt.Errorf("%w: assembly angle must be in [0, 2pi]", ErrValidation)
		}
		var product ProductModel
		if err := json.Unmarshal(modelJSON, &product); err != nil {
			return "", nil, err
		}
		if err := service.bindAssemblyPick(ctx, &product, request.FirstAssemblyRef, documentID); err != nil {
			return "", nil, err
		}
		if request.SecondAssemblyRef != nil {
			if err := service.bindAssemblyPick(ctx, &product, request.SecondAssemblyRef, documentID); err != nil {
				return "", nil, err
			}
		}
		if request.AngleAxis != nil {
			if err := service.bindAssemblyPick(ctx, &product, request.AngleAxis, documentID); err != nil {
				return "", nil, err
			}
		}
		if kind != "FIX" && request.SecondAssemblyRef != nil && request.FirstAssemblyRef.InstanceID == request.SecondAssemblyRef.InstanceID {
			return "", nil, fmt.Errorf("%w: ASSEMBLY_SAME_MOTION_INSTANCE", ErrValidation)
		}
		constraint := AssemblyConstraint{ID: commandEntityID("assembly-constraint", request.RequestID), ConnectionID: commandEntityID("assembly-connection", request.RequestID), Name: request.Name, Kind: kind, FixMode: request.FixMode, AngleRelation: request.AngleRelation, Mode: "DRIVING", First: *request.FirstAssemblyRef,
			Second: request.SecondAssemblyRef, Value: request.Value, DirectionRelation: strings.ToUpper(request.DirectionRelation), DistanceRelation: strings.ToUpper(request.DistanceRelation),
			AngleAxis: request.AngleAxis, ReverseAngleAxis: request.ReverseAngleAxis != nil && *request.ReverseAngleAxis, AngleReferenceDirection: request.AngleReferenceDirection, EvaluationStatus: modelcore.AssemblyConstraintNotUpdated}
		constraint.ContactKind, constraint.ContactSide = strings.ToUpper(request.ContactKind), strings.ToUpper(request.ContactSide)
		if request.ContactBranch != nil {
			constraint.ContactBranch = *request.ContactBranch
		}
		if err := canonicalAssemblyDefinition(&constraint, request.ConstraintFamily, request.ConstraintSubtype); err != nil {
			return "", nil, err
		}
		if err := service.validatePublicAssemblySupports(ctx, &product, &constraint); err != nil {
			return "", nil, err
		}
		if constraint.DirectionRelation == "" {
			constraint.DirectionRelation = "UNORIENTED"
		}
		if request.ConstraintMode != nil {
			constraint.Mode = *request.ConstraintMode
		}
		if constraint.DistanceRelation == "" {
			constraint.DistanceRelation = "UNSIGNED"
		}
		if kind == "FIX" || kind == "RIGID" {
			var product ProductModel
			if err := json.Unmarshal(modelJSON, &product); err != nil {
				return "", nil, err
			}
			var first, second *ProductInstance
			for index := range product.Instances {
				instance := &product.Instances[index]
				if instance.ID == constraint.First.InstanceID {
					first = instance
				}
				if constraint.Second != nil && instance.ID == constraint.Second.InstanceID {
					second = instance
				}
			}
			if first == nil || (kind == "RIGID" && second == nil) {
				return "", nil, fmt.Errorf("%w: selected instance does not exist", ErrValidation)
			}
			firstPose := InstancePose{Translation: first.Translation, Rotation: normalizedInstanceRotation(first.Rotation)}
			if kind == "FIX" {
				constraint.FixedPose = &firstPose
				if request.FixedPose != nil {
					constraint.FixedPose = request.FixedPose
				}
			} else {
				secondPose := InstancePose{Translation: second.Translation, Rotation: normalizedInstanceRotation(second.Rotation)}
				relative := inverseRelativePose(firstPose, secondPose)
				constraint.FixedPose = &relative
			}
		}
		return typeAddAssemblyConstraint, addAssemblyConstraintPayload{Constraint: constraint, QuantityExpression: request.QuantityExpression, QuantityKey: request.QuantityKey, OffsetExpression: request.OffsetExpression, OffsetKey: request.OffsetKey}, nil
	case "EDIT_ASSEMBLY_CONSTRAINT":
		if documentType != "PRODUCT" {
			break
		}
		id := strings.TrimSpace(request.TargetID)
		if id == "" {
			return "", nil, fmt.Errorf("%w: constraint identity is required", ErrValidation)
		}
		if request.FirstAssemblyRef != nil && request.SecondAssemblyRef != nil &&
			request.FirstAssemblyRef.InstanceID == request.SecondAssemblyRef.InstanceID {
			return "", nil, fmt.Errorf("%w: a binary assembly constraint requires two different instances", ErrValidation)
		}
		var bindingModel ProductModel
		if err := json.Unmarshal(modelJSON, &bindingModel); err != nil {
			return "", nil, err
		}
		if request.FirstAssemblyRef != nil {
			if err := service.bindAssemblyPick(ctx, &bindingModel, request.FirstAssemblyRef, documentID); err != nil {
				return "", nil, err
			}
		}
		if request.SecondAssemblyRef != nil {
			if err := service.bindAssemblyPick(ctx, &bindingModel, request.SecondAssemblyRef, documentID); err != nil {
				return "", nil, err
			}
		}
		if request.AngleAxis != nil {
			if err := service.bindAssemblyPick(ctx, &bindingModel, request.AngleAxis, documentID); err != nil {
				return "", nil, err
			}
		}
		var editedFixedPose *InstancePose
		var product ProductModel
		if json.Unmarshal(modelJSON, &product) == nil {
			for _, existing := range product.Constraints {
				if existing.Kind == "RIGID" && request.ConstraintFamily == "FixTogether" {
					continue
				}
				if existing.ID != id || (existing.Kind != "FIX" && existing.Kind != "RIGID") {
					continue
				}
				firstRef := existing.First
				if request.FirstAssemblyRef != nil {
					firstRef = *request.FirstAssemblyRef
				}
				secondRef := existing.Second
				if request.SecondAssemblyRef != nil {
					secondRef = request.SecondAssemblyRef
				}
				var first, second *ProductInstance
				for index := range product.Instances {
					instance := &product.Instances[index]
					if instance.ID == firstRef.InstanceID {
						first = instance
					}
					if secondRef != nil && instance.ID == secondRef.InstanceID {
						second = instance
					}
				}
				if first == nil || (existing.Kind == "RIGID" && second == nil) {
					return "", nil, fmt.Errorf("%w: selected instance does not exist", ErrValidation)
				}
				firstPose := InstancePose{Translation: first.Translation, Rotation: normalizedInstanceRotation(first.Rotation)}
				if existing.Kind == "FIX" {
					editedFixedPose = &firstPose
				} else {
					secondPose := InstancePose{Translation: second.Translation, Rotation: normalizedInstanceRotation(second.Rotation)}
					relative := inverseRelativePose(firstPose, secondPose)
					editedFixedPose = &relative
				}
				break
			}
		}
		if request.FixedPose != nil {
			editedFixedPose = request.FixedPose
		}
		var constraintName *string
		var groupMembers *[]AssemblyGroupMember
		if request.Name != "" {
			constraintName = &request.Name
		}
		if request.GroupMembers != nil {
			groupMembers = &request.GroupMembers
		}
		payload := editAssemblyConstraintPayload{Name: constraintName, GroupMembers: groupMembers, FixMode: request.FixMode, AngleRelation: request.AngleRelation, ConstraintID: id, Value: request.Value,
			Family: request.ConstraintFamily, Subtype: request.ConstraintSubtype, ContactKind: strings.ToUpper(request.ContactKind), ContactSide: strings.ToUpper(request.ContactSide), ContactBranch: request.ContactBranch,
			Mode:             request.ConstraintMode,
			OffsetExpression: request.OffsetExpression, OffsetKey: request.OffsetKey,
			QuantityExpression: request.QuantityExpression, QuantityKey: request.QuantityKey,
			DirectionRelation: strings.ToUpper(request.DirectionRelation), DistanceRelation: strings.ToUpper(request.DistanceRelation),
			First: request.FirstAssemblyRef, Second: request.SecondAssemblyRef, AngleAxis: request.AngleAxis, ReverseAngleAxis: request.ReverseAngleAxis, AngleReferenceDirection: request.AngleReferenceDirection,
			FixedPose: editedFixedPose}
		// Validate the exact edited definition before a command or Preview can
		// publish it. Model mutation remains atomic and is performed by the same
		// domain implementation; no alternate edit semantics are introduced.
		encoded, err := json.Marshal(payload)
		if err != nil {
			return "", nil, err
		}
		candidateJSON, _, err := applyEditAssemblyConstraint(modelJSON, encoded)
		if err != nil {
			return "", nil, err
		}
		var candidate ProductModel
		if err := json.Unmarshal(candidateJSON, &candidate); err != nil {
			return "", nil, err
		}
		for index := range candidate.Constraints {
			if candidate.Constraints[index].ID == id {
				if err := service.validatePublicAssemblySupports(ctx, &candidate, &candidate.Constraints[index]); err != nil {
					return "", nil, err
				}
				// Subtype inference is a public command decision, not a read-time
				// reinterpretation of immutable legacy definitions.
				payload.Subtype = candidate.Constraints[index].Subtype
				break
			}
		}
		return typeEditAssemblyConstraint, payload, nil
	case "SET_REFERENCE_MODE":
		if documentType != "PRODUCT" {
			break
		}
		mode := strings.ToUpper(request.ReferenceMode)
		if mode != "FOLLOW_HEAD" && mode != "FOLLOW_WORKSPACE_WITH_ACCEPT" && mode != "PINNED" {
			return "", nil, fmt.Errorf("%w: reference mode must be FOLLOW_HEAD or PINNED", ErrValidation)
		}
		var model ProductModel
		_ = json.Unmarshal(modelJSON, &model)
		var referenced, acceptedVersion string
		for _, instance := range model.Instances {
			if instance.ID == request.InstanceID {
				referenced = instance.ReferencedDocumentID
				acceptedVersion = instance.ReferencedVersionID
			}
		}
		if referenced == "" {
			return "", nil, fmt.Errorf("%w: selected instance does not exist", ErrValidation)
		}
		pinned := ""
		if mode == "PINNED" {
			// Pin the revision currently accepted by this Product snapshot. Using
			// the source Head here would make "pin" silently accept a pending
			// update before freezing it.
			pinned = acceptedVersion
			if pinned == "" {
				if err := service.database.QueryRow(ctx, `SELECT head_version_id::text FROM occccad.documents WHERE id=$1`, referenced).Scan(&pinned); err != nil {
					return "", nil, err
				}
			}
		}
		return typeSetReferenceMode, referenceModePayload{request.InstanceID, mode, pinned}, nil
	case "REFRESH_ASSEMBLY_CONSTRAINTS", "UPDATE_ASSEMBLY_CONSTRAINTS":
		if documentType != "PRODUCT" {
			break
		}
		var model ProductModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		ids := append([]string(nil), request.ConstraintIDs...)
		if request.TargetID != "" && request.TargetID != "assembly-constraints" {
			ids = append(ids, request.TargetID)
		}
		kind := typeRefreshAssemblyConstraints
		if request.Type == "UPDATE_ASSEMBLY_CONSTRAINTS" {
			kind = typeUpdateAssemblyConstraints
		}
		if len(ids) == 0 {
			for _, c := range model.Constraints {
				if kind == typeRefreshAssemblyConstraints || (!c.Suppressed && c.EvaluationStatus == modelcore.AssemblyConstraintNotUpdated) {
					ids = append(ids, c.ID)
				}
			}
		}
		if kind == typeUpdateAssemblyConstraints {
			for _, id := range ids {
				for _, c := range model.Constraints {
					if c.ID == id && (c.Suppressed || c.EvaluationStatus != modelcore.AssemblyConstraintNotUpdated) {
						return "", nil, fmt.Errorf("%w: only active not-updated constraints can be updated; refresh broken supports first", ErrValidation)
					}
				}
			}
		}
		return kind, assemblyConstraintUpdatePayload{ConstraintIDs: ids}, nil
	case "UPDATE_REFERENCES":
		if request.PinnedInstanceIDs != nil && documentType != "PRODUCT" {
			return "", nil, fmt.Errorf("%w: 仅装配实例可固定源版本", ErrValidation)
		}
		if documentType == "PART" {
			var model PartModel
			if err := json.Unmarshal(modelJSON, &model); err != nil {
				return "", nil, err
			}
			if err := service.updatePartReferences(ctx, documentID, &model, request.AcceptedSourceRevisions); err != nil {
				return "", nil, err
			}
			return typeUpdatePartReferences, updatePartReferencesPayload{Model: model}, nil
		}
		if documentType != "PRODUCT" {
			break
		}
		var model ProductModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return "", nil, err
		}
		if len(model.ContextBindings) > 0 && request.UpdatePlanDigest == "" {
			return "", nil, fmt.Errorf("%w: PRODUCT_UPDATE_PLAN_DIGEST_REQUIRED", ErrValidation)
		}
		if request.UpdatePlanDigest != "" {
			plan, err := service.GetProductUpdatePlan(ctx, documentID)
			if err != nil {
				return "", nil, err
			}
			expected := request.UpdatePlanDigest
			if request.ValidatedUpdatePlanDigest != "" {
				expected = request.ValidatedUpdatePlanDigest
			}
			if plan.Digest != expected {
				return "", nil, fmt.Errorf("%w: PRODUCT_UPDATE_PLAN_STALE", ErrValidation)
			}
			if !plan.CanAccept {
				return "", nil, fmt.Errorf("%w: PRODUCT_UPDATE_BLOCKED", ErrValidation)
			}
		}
		if request.PinnedInstanceIDs != nil {
			source, revision := request.ReferencedDocumentID, request.ReplacementVersionID
			if source == "" || revision == "" || len(request.PinnedInstanceIDs) == 0 || len(request.PinnedInstanceIDs) > len(model.Instances) {
				return "", nil, fmt.Errorf("%w: 请选择要采用新版的固定实例", ErrValidation)
			}
			selected := map[string]bool{}
			for _, id := range request.PinnedInstanceIDs {
				selected[id] = true
			}
			matches := 0
			for _, inst := range model.Instances {
				if selected[inst.ID] && inst.ReferenceMode == "PINNED" && inst.ReferencedDocumentID == source {
					matches++
				}
			}
			if matches != len(request.PinnedInstanceIDs) {
				return "", nil, fmt.Errorf("%w: 实例或来源已变化", ErrValidation)
			}
			var head string
			if err := service.database.QueryRow(ctx, `SELECT head_version_id::text FROM occccad.documents WHERE id=$1 AND deleted_at IS NULL`, source).Scan(&head); err != nil {
				return "", nil, err
			}
			if head != revision {
				return "", nil, fmt.Errorf("%w: 源版本已变化，请重新查看", ErrValidation)
			}
			if err := service.resolveProductReferences(ctx, &model, map[string]string{source: revision}, selected); err != nil {
				return "", nil, err
			}
			return typeUpdateReferences, updateReferencesPayload{Model: model}, nil
		}
		if err := service.updateProductReferences(ctx, &model, request.AcceptedSourceRevisions); err != nil {
			return "", nil, err
		}
		allParameters := productParameterDefinitions(model)
		parameters := parameterPartContext(&parameterDocument{product: &model, Parameters: allParameters})
		if err := service.updatePartReferences(ctx, documentID, &parameters, request.AcceptedSourceRevisions); err != nil {
			return "", nil, err
		}
		setProductParameterDefinitions(&model, parameters.Parameters[:len(allParameters)])
		return typeUpdateReferences, updateReferencesPayload{Model: model}, nil
	case "DELETE_NODE":
		kind := strings.ToUpper(strings.TrimSpace(request.TargetKind))
		id := strings.TrimSpace(request.TargetID)
		owner := strings.TrimSpace(request.OwnerEntityID)
		if id == "" {
			return "", nil, fmt.Errorf("%w: delete target identity is required", ErrValidation)
		}
		if documentType == "PART" {
			if kind != "BODY" && kind != "FEATURE" && kind != "SKETCH_PATTERN_DEFINITION" && kind != "SKETCH_ENTITY" && kind != "SKETCH_EXTERNAL_GEOMETRY" && kind != "SKETCH_CONSTRAINT" && kind != "DATUM_PLANE" && kind != "DATUM_AXIS" && kind != "REFERENCE_POINT" && kind != "GEOMETRICAL_SET" {
				break
			}
			if ((kind == "SKETCH_ENTITY" || kind == "SKETCH_EXTERNAL_GEOMETRY") || kind == "SKETCH_CONSTRAINT" || kind == "SKETCH_PATTERN_DEFINITION") && owner == "" {
				return "", nil, fmt.Errorf("%w: sketch child deletion requires its owning sketch", ErrValidation)
			}
			return typeDeletePartNode, deleteNodePayload{TargetKind: kind, TargetID: id, OwnerEntityID: owner, Options: request.DeleteOptions}, nil
		}
		if documentType == "PRODUCT" && (kind == "INSTANCE" || kind == "ASSEMBLY_CONSTRAINT") {
			return typeDeleteProductNode, deleteNodePayload{TargetKind: kind, TargetID: id}, nil
		}
	case "DELETE_NODES":
		if len(request.Targets) == 0 {
			return "", nil, fmt.Errorf("%w: delete targets are required", ErrValidation)
		}
		targets := make([]deleteNodePayload, 0, len(request.Targets))
		seen := map[string]bool{}
		valid := true
		for _, requested := range request.Targets {
			kind := strings.ToUpper(strings.TrimSpace(requested.TargetKind))
			id := strings.TrimSpace(requested.TargetID)
			owner := strings.TrimSpace(requested.OwnerEntityID)
			if id == "" {
				return "", nil, fmt.Errorf("%w: delete target identity is required", ErrValidation)
			}
			if documentType == "PART" {
				if kind != "BODY" && kind != "FEATURE" && kind != "SKETCH_PATTERN_DEFINITION" && kind != "SKETCH_ENTITY" && kind != "SKETCH_EXTERNAL_GEOMETRY" && kind != "SKETCH_CONSTRAINT" && kind != "DATUM_PLANE" && kind != "DATUM_AXIS" && kind != "REFERENCE_POINT" && kind != "GEOMETRICAL_SET" {
					valid = false
					break
				}
				if ((kind == "SKETCH_ENTITY" || kind == "SKETCH_EXTERNAL_GEOMETRY") || kind == "SKETCH_CONSTRAINT" || kind == "SKETCH_PATTERN_DEFINITION") && owner == "" {
					return "", nil, fmt.Errorf("%w: sketch child deletion requires its owning sketch", ErrValidation)
				}
			} else if documentType != "PRODUCT" || (kind != "INSTANCE" && kind != "ASSEMBLY_CONSTRAINT") {
				valid = false
				break
			}
			key := kind + "\x00" + owner + "\x00" + id
			if seen[key] {
				continue
			}
			seen[key] = true
			targets = append(targets, deleteNodePayload{TargetKind: kind, TargetID: id, OwnerEntityID: owner})
		}
		if !valid || len(targets) == 0 {
			break
		}
		if documentType == "PART" {
			return typeDeletePartNodes, deleteNodesPayload{Targets: targets, Options: request.DeleteOptions, PlanDigest: request.DeletePlanDigest}, nil
		}
		return typeDeleteProductNodes, deleteNodesPayload{Targets: targets, Options: request.DeleteOptions, PlanDigest: request.DeletePlanDigest}, nil
	}
	return "", nil, fmt.Errorf("%w: command %s is not valid for a %s", ErrValidation, request.Type, documentType)
}

func macroID(seed, slot string) string {
	return uuid.NewSHA1(uuid.NameSpaceURL, []byte("occccad/sketch/"+seed+"/"+slot)).String()
}

func commandEntityID(prefix, requestID string) string {
	return prefix + "-" + uuid.NewSHA1(uuid.NameSpaceURL, []byte("occccad/command/"+requestID+"/"+prefix)).String()
}

func rectangleMacro(seed string, first, second SketchPoint2) ([]SketchOperation, error) {
	if !finite(first.X) || !finite(first.Y) || !finite(second.X) || !finite(second.Y) || first.X == second.X || first.Y == second.Y {
		return nil, fmt.Errorf("%w: rectangle corners must define positive area", ErrValidation)
	}
	minX, maxX, minY, maxY := first.X, second.X, first.Y, second.Y
	if minX > maxX {
		minX, maxX = maxX, minX
	}
	if minY > maxY {
		minY, maxY = maxY, minY
	}
	lineIDs := []string{macroID(seed, "line-bottom"), macroID(seed, "line-right"), macroID(seed, "line-top"), macroID(seed, "line-left")}
	lines := []SketchEntity{
		{ID: lineIDs[0], Kind: "LINE", Role: "PROFILE", Start: &SketchPoint2{minX, minY}, End: &SketchPoint2{maxX, minY}},
		{ID: lineIDs[1], Kind: "LINE", Role: "PROFILE", Start: &SketchPoint2{maxX, minY}, End: &SketchPoint2{maxX, maxY}},
		{ID: lineIDs[2], Kind: "LINE", Role: "PROFILE", Start: &SketchPoint2{maxX, maxY}, End: &SketchPoint2{minX, maxY}},
		{ID: lineIDs[3], Kind: "LINE", Role: "PROFILE", Start: &SketchPoint2{minX, maxY}, End: &SketchPoint2{minX, minY}},
	}
	operations := make([]SketchOperation, 0, 12)
	for index := range lines {
		entity := lines[index]
		operations = append(operations, SketchOperation{Type: "ADD_ENTITY", Entity: &entity})
	}
	endpoint := func(id, sub string) SketchGeometryRef {
		return SketchGeometryRef{Target: "ENTITY", EntityID: id, SubElement: sub}
	}
	axis := func(target string) SketchGeometryRef {
		return SketchGeometryRef{Target: target, SubElement: "DIRECTION"}
	}
	constraints := []SketchConstraint{
		{ID: macroID(seed, "coincident-0"), Kind: "COINCIDENT", References: []SketchGeometryRef{endpoint(lineIDs[0], "END"), endpoint(lineIDs[1], "START")}},
		{ID: macroID(seed, "coincident-1"), Kind: "COINCIDENT", References: []SketchGeometryRef{endpoint(lineIDs[1], "END"), endpoint(lineIDs[2], "START")}},
		{ID: macroID(seed, "coincident-2"), Kind: "COINCIDENT", References: []SketchGeometryRef{endpoint(lineIDs[2], "END"), endpoint(lineIDs[3], "START")}},
		{ID: macroID(seed, "coincident-3"), Kind: "COINCIDENT", References: []SketchGeometryRef{endpoint(lineIDs[3], "END"), endpoint(lineIDs[0], "START")}},
		{ID: macroID(seed, "parallel-x-0"), Kind: "PARALLEL", References: []SketchGeometryRef{endpoint(lineIDs[0], "DIRECTION"), axis("SKETCH_X_AXIS")}},
		{ID: macroID(seed, "parallel-y-0"), Kind: "PARALLEL", References: []SketchGeometryRef{endpoint(lineIDs[1], "DIRECTION"), axis("SKETCH_Y_AXIS")}},
		{ID: macroID(seed, "parallel-x-1"), Kind: "PARALLEL", References: []SketchGeometryRef{endpoint(lineIDs[2], "DIRECTION"), axis("SKETCH_X_AXIS")}},
		{ID: macroID(seed, "parallel-y-1"), Kind: "PARALLEL", References: []SketchGeometryRef{endpoint(lineIDs[3], "DIRECTION"), axis("SKETCH_Y_AXIS")}},
	}
	for index := range constraints {
		constraint := constraints[index]
		operations = append(operations, SketchOperation{Type: "ADD_CONSTRAINT", Constraint: &constraint})
	}
	return operations, nil
}
