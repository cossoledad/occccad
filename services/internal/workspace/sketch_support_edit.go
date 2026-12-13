package workspace

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"slices"

	"github.com/occccad/occccad/internal/modelcore"
)

// Persist the independent stage's complete frame. A projected face's local
// index, origin or normal is never a definition-level support witness.
func (s *Service) definitionSketchSupport(ctx context.Context, pick FeatureSelection, key string) (SketchSupport, error) {
	manifest, _, err := s.topologyManifestForGeometryKey(ctx, key)
	if err != nil {
		return SketchSupport{}, err
	}
	output := manifestSemanticOutput(manifest, pick.Selection)
	if !topologyHistoryComplete(manifest) || output == nil || !reflect.DeepEqual(selectionEvidence(output.GetEvidence()), pick.Selection.CreationEvidence) {
		return SketchSupport{}, fmt.Errorf("%w: sketch support must retain independent definition evidence", ErrValidation)
	}
	resolution, err := s.resolveFeaturePick(ctx, pick, key)
	if err != nil {
		return SketchSupport{}, err
	}
	if resolution.Status != modelcore.SelectionResolved || len(resolution.Candidates) != 1 || resolution.Candidates[0].Evidence.GeometryType != "PLANE" {
		return SketchSupport{}, fmt.Errorf("%w: SUPPORT_TYPE_MISMATCH: independent planar support required", ErrValidation)
	}
	properties, err := s.getTopologyElementPropertiesFromArtifact(ctx, key, "FACE", resolution.Candidates[0].LocalID)
	if err != nil {
		return SketchSupport{}, err
	}
	normal, ok := properties.Properties["normal"].([3]float64)
	if !ok {
		return SketchSupport{}, fmt.Errorf("%w: SUPPORT_FRAME_INVALID", ErrValidation)
	}
	x, ok := stableSupportX(normal, [3]float64{})
	if !ok {
		return SketchSupport{}, fmt.Errorf("%w: SUPPORT_FRAME_INVALID", ErrValidation)
	}
	return SketchSupport{Type: "PLANAR_FACE", Plane: "CUSTOM", PersistentSelection: &pick.Selection, SourceVersionID: pick.SourceVersionID, SourceFeatureID: pick.SourceFeatureID, Origin: pick.Selection.CreationEvidence.Origin, XDirection: x, Normal: normal, OrientationRule: sketchSupportOrientationRule, Status: "CONNECTED"}, nil
}

// This is the existing Feature input-stage contract, also usable when the old
// sketch support cannot resolve. No failed Body or previous display is read.
func (s *Service) sketchSupportInput(ctx context.Context, view DocumentView, r FeatureInputRequest, index int) (FeatureInput, error) {
	if r.BodyID != "" && bodyIndex(*view.Part, r.BodyID) < 0 {
		return FeatureInput{}, fmt.Errorf("%w: input Body missing", ErrValidation)
	}
	prefix := *view.Part
	prefix.Features = append([]Feature(nil), prefix.Features[:index]...)
	result := FeatureInput{VersionID: r.VersionID, Picks: []FeatureInputPick{}}
	refs, err := referenceGeometryBefore(*view.Part, index)
	if err != nil {
		return result, err
	}
	result.ReferenceGeometry = &refs
	for _, body := range prefix.Bodies {
		if r.BodyID != "" && body.ID != r.BodyID {
			continue
		}
		stage := ""
		for _, f := range prefix.Features {
			if f.BodyID == body.ID && isBodyFeature(f.Type) && !f.Suppressed {
				stage = f.ID
			}
		}
		if stage == "" {
			continue
		}
		key, err := s.evaluateBodyPrefix(ctx, "support-input/"+r.FeatureID+"/"+body.ID, prefix, body.ID, true)
		if err != nil {
			return result, featureInputStageError(prefix, stage, err)
		}
		a, err := s.loadArtifact(ctx, key)
		if err != nil {
			return result, err
		}
		a.BodyID = body.ID
		a.DisplayStageFeatureID = stage
		result.Artifacts = append(result.Artifacts, a)
		if r.GeometryKey != "" && r.GeometryKey != key {
			continue
		}
		if result.Artifact.GeometryKey == "" || r.GeometryKey == key {
			result.Artifact = a
			result.SourceFeatureID = stage
		}
		if r.Kind != "" || r.LocalID != 0 {
			if (r.Kind != "FACE" && r.Kind != "EDGE" && r.Kind != "VERTEX") || r.LocalID == 0 || r.GeometryKey != key {
				return result, fmt.Errorf("%w: exact upstream topology required", ErrValidation)
			}
			manifest, _, err := s.topologyManifestForGeometryKey(ctx, key)
			if err != nil {
				return result, err
			}
			if !topologyHistoryComplete(manifest) || manifest.Tips[body.ID] == nil || manifest.Tips[body.ID].FeatureId != stage {
				return result, fmt.Errorf("%w: upstream support stage lacks complete Naming", ErrValidation)
			}
			result.Selection, err = s.bindSketchInput(ctx, view.Document.ID, body.ID, stage, key, manifest, r)
			if err != nil {
				return result, err
			}
		}
	}
	if r.GeometryKey != "" && (result.Artifact.GeometryKey != r.GeometryKey || r.Kind != "" && result.Selection == nil) {
		return result, fmt.Errorf("%w: geometry is outside sketch upstream stages", ErrValidation)
	}
	return result, nil
}

func (s *Service) bindSketchInput(ctx context.Context, document, body, stage, key string, manifest *topologyManifest, r FeatureInputRequest) (*FeatureSelection, error) {
	kind := modelcore.PersistentTopologyType(r.Kind)
	output, sourceBody := manifestOutput(manifest, kind, r.LocalID)
	if output == nil || sourceBody != body {
		return nil, fmt.Errorf("%w: face missing from upstream stage", ErrValidation)
	}
	evidence := selectionEvidence(output.GetEvidence())
	if r.Kind == "FACE" && evidence.GeometryType != "PLANE" {
		return nil, fmt.Errorf("%w: SUPPORT_TYPE_MISMATCH: selected face is not planar", ErrValidation)
	}
	selection := modelcore.PersistentSelection{SchemaVersion: modelcore.TopologyNamingSchemaVersion, SourceDocumentID: document, SourceBodyID: body, Anchor: semanticRef(output.GetSemanticRef()), ExpectedType: kind, Selector: modelcore.SelectionRecipe{Kind: modelcore.SelectionLineageDescendant}, CreationEvidence: evidence}
	if err := selection.Validate(); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrValidation, err)
	}
	pick := FeatureSelection{Selection: selection, SourceVersionID: r.VersionID, SourceFeatureID: stage}
	if err := s.contextDefinitionPick(ctx, r.ContextReadScope, &pick, key, r.LocalID); err != nil {
		return nil, err
	}
	return &pick, nil
}

func (s *Service) bindSketchReplacementSupport(ctx context.Context, documentID string, r CommandRequest) (SketchSupport, error) {
	view, err := s.GetDocument(ctx, documentID)
	if err != nil {
		return SketchSupport{}, err
	}
	if view.Part == nil || r.VersionID == "" || r.VersionID != view.Document.VersionID {
		return SketchSupport{}, fmt.Errorf("%w: sketch support editing revision changed", ErrValidation)
	}
	index := -1
	for i, f := range view.Part.Features {
		if f.ID == r.SketchID && f.Sketch != nil {
			index = i
		}
	}
	if index < 0 {
		return SketchSupport{}, fmt.Errorf("%w: sketch missing", ErrValidation)
	}
	if r.SweepPath != nil {
		if r.TargetKind != "" || r.DatumPlaneID != "" || r.Plane != "" {
			return SketchSupport{}, fmt.Errorf("%w: SWEEP_PATH_VARIANT_AMBIGUOUS", ErrValidation)
		}
		prefix := *view.Part
		prefix.Features = prefix.Features[:index]
		return s.pathSupport(ctx, r.RequestID, prefix, *r.SweepPath, nil)
	}
	if r.TargetKind != "" && r.TargetKind != "PLANE" && r.TargetKind != "FACE" {
		return SketchSupport{}, fmt.Errorf("%w: unsupported sketch support kind", ErrValidation)
	}
	if r.TargetKind != "FACE" {
		id := r.DatumPlaneID
		if id == "" {
			switch r.Plane {
			case "XY":
				id = "datum-xy"
			case "XZ":
				id = "datum-xz"
			case "YZ":
				id = "datum-yz"
			}
		}
		for _, d := range view.Part.DatumPlanes {
			if d.ID == id {
				return placeSketchSupport(view.Part.Features[index].Sketch.Support, SketchSupport{Type: "DATUM_PLANE", DatumPlaneID: id, Plane: d.Plane, Origin: d.Origin, XDirection: d.UDirection, Normal: d.Normal, OrientationRule: sketchSupportOrientationRule, Status: "CONNECTED"}, r.SketchPlacement)
			}
		}
		return SketchSupport{}, fmt.Errorf("%w: datum plane missing", ErrValidation)
	}
	input, err := s.sketchSupportInput(ctx, view, FeatureInputRequest{VersionID: r.VersionID, FeatureID: r.SketchID, BodyID: r.BodyID, GeometryKey: r.GeometryKey, Kind: "FACE", LocalID: r.TopologyID}, index)
	if err != nil {
		return SketchSupport{}, err
	}
	if input.Selection == nil {
		return SketchSupport{}, fmt.Errorf("%w: upstream plane missing", ErrValidation)
	}
	pick := input.Selection
	properties, err := s.getTopologyElementPropertiesFromArtifact(ctx, input.Artifact.GeometryKey, "FACE", r.TopologyID)
	if err != nil {
		return SketchSupport{}, err
	}
	normal, ok := properties.Properties["normal"].([3]float64)
	if !ok {
		return SketchSupport{}, fmt.Errorf("%w: SUPPORT_FRAME_INVALID", ErrValidation)
	}
	x, ok := stableSupportX(normal, view.Part.Features[index].Sketch.Support.XDirection)
	if !ok {
		return SketchSupport{}, fmt.Errorf("%w: SUPPORT_FRAME_INVALID", ErrValidation)
	}
	return placeSketchSupport(view.Part.Features[index].Sketch.Support, SketchSupport{Type: "PLANAR_FACE", Plane: "CUSTOM", PersistentSelection: &pick.Selection, SourceVersionID: pick.SourceVersionID, SourceFeatureID: pick.SourceFeatureID, Origin: pick.Selection.CreationEvidence.Origin, XDirection: x, Normal: normal, OrientationRule: sketchSupportOrientationRule, Status: "CONNECTED"}, r.SketchPlacement)
}

func rejectExplicitBrokenSupport(c modelcore.DomainCommand, m PartModel) error {
	ids := map[string]bool{}
	if c.TypeURI == typeCreateSketch {
		var p createFeaturePayload
		if err := json.Unmarshal(c.Payload, &p); err != nil {
			return err
		}
		ids[p.Feature.ID] = true
	}
	if c.TypeURI == typeEditSketch {
		var p editSketchPayload
		if err := json.Unmarshal(c.Payload, &p); err != nil {
			return err
		}
		for _, op := range p.Operations {
			if op.Type == "REASSIGN_SUPPORT" {
				ids[p.SketchID] = true
			}
		}
	}
	for _, f := range m.Features {
		if !ids[f.ID] || f.Sketch == nil {
			continue
		}
		support := f.Sketch.Support
		if support.Status != "CONNECTED" {
			return &sketchSupportFailure{diagnosticCode: support.DiagnosticCode, diagnostic: support.Diagnostic}
		}
		for _, e := range f.Sketch.ExternalGeometry {
			if e.Status != "CONNECTED" || e.Snapshot == nil {
				return &externalGeometryProjectionFailure{diagnosticCode: e.DiagnosticCode, diagnostic: e.Diagnostic}
			}
		}
	}
	return nil
}

// Datum offsets live in the parent plane coordinates. A planar face already
// transports the stored origin and X axis, so bake its placement exactly once.
func localSketchFrame(origin, x, n [3]float64, p SketchPlacement) ([3]float64, [3]float64) {
	y := cross3(n, x)
	sin, cos := math.Sincos(p.Rotation * math.Pi / 180)
	for i := range x {
		origin[i] += p.X*x[i] + p.Y*y[i]
		x[i] = cos*x[i] + sin*y[i]
	}
	return origin, x
}
func placeSketchSupport(old, next SketchSupport, requested *SketchPlacement) (SketchSupport, error) {
	if requested == nil || requested.Mode == "FOLLOW" {
		return next, nil
	}
	p := *requested
	if p.Mode == "PRESERVE" {
		if old.Status != "CONNECTED" || math.Abs(dot3(old.Normal, next.Normal)-1) > 1e-9 || math.Abs(dot3(old.Origin, next.Normal)-dot3(next.Origin, next.Normal)) > 1e-7 {
			return SketchSupport{}, fmt.Errorf("%w: 保持空间位置要求新旧支撑共面且法向一致", ErrValidation)
		}
		y := cross3(next.Normal, next.XDirection)
		p = SketchPlacement{Mode: "LOCAL", X: dot3(old.Origin, next.XDirection) - dot3(next.Origin, next.XDirection), Y: dot3(old.Origin, y) - dot3(next.Origin, y), Rotation: math.Atan2(dot3(old.XDirection, y), dot3(old.XDirection, next.XDirection)) * 180 / math.Pi}
	}
	if p.Mode != "LOCAL" || !finite(p.X) || !finite(p.Y) || !finite(p.Rotation) || math.Abs(p.X) > 1e9 || math.Abs(p.Y) > 1e9 || math.Abs(p.Rotation) > 360000 {
		return SketchSupport{}, fmt.Errorf("%w: invalid sketch placement", ErrValidation)
	}
	next.Origin, next.XDirection = localSketchFrame(next.Origin, next.XDirection, next.Normal, p)
	next.Plane = "CUSTOM"
	if next.Type == "DATUM_PLANE" {
		next.Placement = &p
	}
	return next, nil
}

// Enumerate contour edges from the exact frozen adjacency. Re-bind each edge
// through the same input stage as a single manual projection.
func (s *Service) sketchFaceBoundary(ctx context.Context, document string, r CommandRequest, op SketchOperation, modelJSON json.RawMessage) ([]SketchOperation, error) {
	req := FeatureInputRequest{ContextReadScope: commandReadScope(r), VersionID: op.SourceVersionID, FeatureID: r.SketchID, GeometryKey: op.GeometryKey, Kind: "FACE", LocalID: op.TopologyID}
	face, err := s.GetFeatureInput(ctx, document, req)
	if err != nil {
		return nil, err
	}
	if face.Selection == nil || op.ExternalID == "" {
		return nil, fmt.Errorf("%w: face projection requires a bound face and operation ID", ErrValidation)
	}
	manifest, _, err := s.topologyManifestForGeometryKey(ctx, op.GeometryKey)
	if err != nil {
		return nil, err
	}
	a := face.Selection.Selection.Anchor
	var ids []uint64
	projection := "ORTHOGONAL"
	switch op.Mode {
	case "SECTION", "OUTLINE":
		var model PartModel
		if err := json.Unmarshal(modelJSON, &model); err != nil {
			return nil, err
		}
		normalizePartModel(&model)
		var frame SketchSupport
		for _, f := range model.Features {
			if f.ID == r.SketchID && f.Sketch != nil {
				frame = f.Sketch.Support
			}
		}
		if frame.Status != "CONNECTED" {
			return nil, fmt.Errorf("%w: 草图支撑不可用", ErrValidation)
		}
		ids, err = bodyProjectionSources(manifest, face.Selection.Selection.SourceBodyID, op.Mode, frame)
		if err != nil {
			return nil, fmt.Errorf("%w: %v", ErrValidation, err)
		}
		if op.Mode == "SECTION" {
			projection = "SECTION"
		}
	case "", "BOUNDARY":
		for k, locator := range manifest.Locators {
			if topologyType(k.kind) != modelcore.PersistentTopologyEdge || locator.BodyID != face.Selection.Selection.SourceBodyID {
				continue
			}
			for _, neighbor := range locator.Output.GetEvidence().GetAdjacent() {
				n := semanticRef(neighbor)
				if a.FeatureID == n.FeatureID && a.OutputSlot == n.OutputSlot && slices.Equal(a.SourceIDs, n.SourceIDs) {
					ids = append(ids, k.id)
					break
				}
			}
		}

	default:
		return nil, fmt.Errorf("%w: invalid projection mode", ErrValidation)
	}
	if len(ids) == 0 || len(ids) > 64 {
		return nil, fmt.Errorf("%w: 投影或截面需要 1 至 64 个有效来源", ErrValidation)
	}
	slices.Sort(ids)
	var result []SketchOperation
	for _, id := range ids {
		req.LocalID = id
		req.Kind = "EDGE"
		if projection == "SECTION" {
			req.Kind = "FACE"
		}
		pick, err := s.bindSketchInput(ctx, document, face.Selection.Selection.SourceBodyID, face.SourceFeatureID, op.GeometryKey, manifest, req)
		if err != nil {
			return nil, err
		}
		bound := pick.Selection
		key := commandEntityID("external", op.ExternalID+"/"+semanticTupleKey(bound.Anchor.FeatureID, bound.Anchor.OutputSlot, bound.Anchor.SourceIDs))
		result = append(result, SketchOperation{Type: "ADD_EXTERNAL_GEOMETRY", ExternalID: key, ExternalGeometry: &SketchExternalGeometry{ID: key, ProjectionKind: projection, PersistentSelection: bound, SourceVersionID: op.SourceVersionID, SourceFeatureID: face.SourceFeatureID, Status: "PENDING"}})
	}
	return result, nil
}
