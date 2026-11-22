package workspace

import (
	"encoding/json"
	"fmt"

	"github.com/occccad/occccad/internal/modelcore"
)

// A portable profile is expressed in the source sketch's local mm coordinates.
// Body, support, solved state and document-scoped parameter IDs are bound anew.
type ProfileFeatureTemplate struct {
	Version     int                `json:"version"`
	Name        string             `json:"name"`
	Entities    []SketchEntity     `json:"entities"`
	Constraints []SketchConstraint `json:"constraints,omitempty"`
	Length      float64            `json:"length"`
	Length2     float64            `json:"length2,omitempty"`
	Extent      string             `json:"extent"`
	Reversed    bool               `json:"reversed,omitempty"`
}

type placeTemplatePayload struct {
	Template  *ProfileFeatureTemplate `json:"featureTemplate"`
	SketchID  string                  `json:"profileId"`
	FeatureID string                  `json:"featureId"`
	BodyID    string                  `json:"bodyId"`
	PlaneID   string                  `json:"datumPlaneId"`
	Operation string                  `json:"operation"`
	Origin    SketchPoint2            `json:"templateOrigin"`
}

func placeTemplateSketch(p placeTemplatePayload, plane DatumPlane) (*SketchFeature, error) {
	t := p.Template
	if t == nil || t.Version != 1 || len(t.Name) > 256 || len(t.Entities) == 0 || len(t.Entities) > 256 || len(t.Constraints) > 1024 ||
		!positiveFinite(t.Length) || (t.Extent != "FINITE" && t.Extent != "SYMMETRIC" && t.Extent != "TWO_SIDED") ||
		t.Extent == "TWO_SIDED" && !positiveFinite(t.Length2) || t.Extent != "TWO_SIDED" && t.Length2 != 0 ||
		!finite(p.Origin.X) || !finite(p.Origin.Y) {
		return nil, fmt.Errorf("%w: PROFILE_TEMPLATE_INVALID", ErrValidation)
	}
	sketch := &SketchFeature{SchemaVersion: SketchSchemaVersion, Support: SketchSupport{Type: "DATUM_PLANE", DatumPlaneID: plane.ID, Plane: plane.Plane, Status: "CONNECTED"},
		Entities: t.Entities, Constraints: t.Constraints}
	local := func(id string) string {
		if id == "" {
			return ""
		}
		return commandEntityID("local", p.SketchID+"/"+id)
	}
	translate := func(q *SketchPoint2) {
		if q != nil {
			q.X += p.Origin.X
			q.Y += p.Origin.Y
		}
	}
	for i := range sketch.Entities {
		e := &sketch.Entities[i]
		if e.CreatedByOperationID != "" || e.SourceEntityID != "" || len(e.ControlPoints) > 512 || len(e.Poles) > 512 {
			return nil, fmt.Errorf("%w: PROFILE_TEMPLATE_REQUIRES_LOCAL_SKETCH", ErrValidation)
		}
		e.ID = local(e.ID)
		e.StartPointID = local(e.StartPointID)
		e.EndPointID = local(e.EndPointID)
		for j := range e.ControlPointIDs {
			e.ControlPointIDs[j] = local(e.ControlPointIDs[j])
		}
		for j := range e.PoleIDs {
			e.PoleIDs[j] = local(e.PoleIDs[j])
		}
		for _, q := range []*SketchPoint2{e.Start, e.End, e.Center, e.Point} {
			translate(q)
		}
		for j := range e.ControlPoints {
			translate(&e.ControlPoints[j])
		}
		for j := range e.Poles {
			translate(&e.Poles[j])
		}
	}
	for i := range sketch.Constraints {
		c := &sketch.Constraints[i]
		c.ID = local(c.ID)
		c.ParameterID = ""
		if isDimensionalConstraint(c.Kind) {
			c.ParameterID = sketchConstraintParameterID(p.SketchID, c.ID)
		}
		translate(c.FixedPoint)
		translate(c.LabelPosition)
		for j := range c.References {
			r := &c.References[j]
			// Translating a sketch preserves directions of its local U/V axes.
			if (r.Target == "SKETCH_X_AXIS" || r.Target == "SKETCH_Y_AXIS") && (c.Kind == "PARALLEL" || c.Kind == "PERPENDICULAR") {
				continue
			}
			if r.Target != "ENTITY" {
				return nil, fmt.Errorf("%w: PROFILE_TEMPLATE_REQUIRES_LOCAL_SKETCH", ErrValidation)
			}
			r.EntityID = local(r.EntityID)
			r.PointID = local(r.PointID)
			r.ControlPointID = local(r.ControlPointID)
		}
	}
	if err := validateSketch(*sketch); err != nil {
		return nil, err
	}
	return sketch, nil
}

func applyPlaceFeatureTemplate(raw, payload json.RawMessage) (json.RawMessage, modelcore.ChangeSet, error) {
	var m PartModel
	var p placeTemplatePayload
	var set modelcore.ChangeSet
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, set, err
	}
	if err := json.Unmarshal(payload, &p); err != nil {
		return nil, set, err
	}
	if p.SketchID == "" || p.FeatureID == "" || p.FeatureID == p.SketchID || (p.Operation != "ADD" && p.Operation != "REMOVE" && p.Operation != "NEW_BODY") || bodyIndex(m, p.BodyID) < 0 {
		return nil, set, fmt.Errorf("%w: PROFILE_TEMPLATE_TARGET_INVALID", ErrValidation)
	}
	var plane DatumPlane
	for _, d := range m.DatumPlanes {
		if d.ID == p.PlaneID {
			plane = d
			break
		}
	}
	if plane.ID == "" {
		return nil, set, fmt.Errorf("%w: PROFILE_TEMPLATE_PLANE_REQUIRED", ErrValidation)
	}
	sketch, err := placeTemplateSketch(p, plane)
	if err != nil {
		return nil, set, err
	}
	stages := []Feature{
		{ID: p.SketchID, Type: "SKETCH", BodyID: p.BodyID, Plane: plane.Plane, Sketch: sketch},
		{ID: p.FeatureID, Type: "LINEAR_EXTRUDE", BodyID: p.BodyID, Profile: p.SketchID, Name: p.Template.Name, Operation: p.Operation, Length: p.Template.Length, Length2: p.Template.Length2, Extent: p.Template.Extent, Reversed: p.Template.Reversed},
	}
	for _, f := range stages {
		encoded, err := json.Marshal(createFeaturePayload{Feature: f})
		if err != nil {
			return nil, set, err
		}
		next, changes, err := applyCreateFeature(raw, encoded)
		if err != nil {
			return nil, modelcore.ChangeSet{}, err
		}
		raw = next
		set.Changes = append(set.Changes, changes.Changes...)
		set.ImpactSeeds = append(set.ImpactSeeds, changes.ImpactSeeds...)
	}
	return raw, set, nil
}
