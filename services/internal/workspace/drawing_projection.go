package workspace

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"

	workerv1 "github.com/occccad/occccad/gen/worker/v1"
	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
)

// Build the HLR input from the requested immutable Part revision. The caller
// owns document access. Never fall back to the last displayable mesh.
func (s *Service) drawingBodies(ctx context.Context, snap ModelSnapshot) ([]geometry.AnalysisGeometry, error) {
	if snap.DocumentType != "PART" || snap.RevisionID == "" {
		return nil, fmt.Errorf("%w: drawing requires a Part revision", ErrValidation)
	}
	var part PartModel
	if err := json.Unmarshal(snap.Model, &part); err != nil {
		return nil, err
	}
	var inputs []geometry.AnalysisGeometry
	for _, b := range part.Bodies {
		if !b.Visible || b.Consumed {
			continue
		}
		for _, f := range part.Features {
			if f.BodyID == b.ID && !f.Suppressed && (f.EvaluationStatus == "FAILED" || f.EvaluationStatus == "BLOCKED") {
				return nil, fmt.Errorf("%w: DRAWING_BODY_NOT_UPDATED", ErrValidation)
			}
		}
		if b.GeometryKey == "" {
			continue
		}
		a, err := s.loadArtifact(ctx, b.GeometryKey)
		if err != nil {
			return nil, err
		}
		if a.GeometryDomain != "SOLID_SET" || a.ValidationPolicy != geometryValidationPolicy {
			return nil, fmt.Errorf("%w: DRAWING_BODY_UNAVAILABLE", ErrValidation)
		}
		ref, err := s.brepArtifactReference(ctx, b.GeometryKey)
		if err != nil {
			return nil, err
		}
		inputs = append(inputs, geometry.AnalysisGeometry{ID: b.ID, GeometryID: a.GeometryID, BRep: ref})
	}
	if len(inputs) == 0 || len(inputs) > 64 {
		return nil, fmt.Errorf("%w: DRAWING_BODY_SCOPE", ErrValidation)
	}
	return inputs, nil
}

func drawingDirection(direction string) bool {
	switch direction {
	case "FRONT", "TOP", "RIGHT", "BACK", "BOTTOM", "LEFT", "ISO":
		return true
	}
	return false
}

func (s *Service) projectPart(ctx context.Context, requestID, direction string, inputs []geometry.AnalysisGeometry) (*workerv1.ProjectDrawingResponse, error) {
	if !drawingDirection(direction) {
		return nil, fmt.Errorf("%w: drawing view direction", ErrValidation)
	}
	return s.worker.ProjectDrawing(ctx, requestID, direction, inputs)
}

// PartProjection is transient display data. Never publish the HLR map index
// or treat an interval's array position as an association.
type PartProjection struct {
	sources    map[string]modelcore.PersistentSelection
	branches   map[string]string
	shapes     map[string]DrawingEntity
	digest     string
	RevisionID string            `json:"revisionId"`
	Direction  string            `json:"direction"`
	Supports   []ProjectionCurve `json:"supports,omitempty"`
	Curves     []ProjectionCurve `json:"curves"`
}

// A trimmed ellipse accompanies its sampled display path. It supplies
// snap coordinates, never a circle constraint or a persistent edge ID.
type ProjectionEllipse struct {
	Center SketchPoint2 `json:"center"`
	Major  SketchPoint2 `json:"major"`
	Minor  SketchPoint2 `json:"minor"`
	Start  float64      `json:"start"`
	End    float64      `json:"end"`
}
type ProjectionCurve struct {
	Related     string             `json:"related,omitempty"`
	SourceLabel string             `json:"sourceLabel,omitempty"`
	Candidates  []string           `json:"candidates,omitempty"`
	Tangent     bool               `json:"tangent,omitempty"`
	Ellipse     *ProjectionEllipse `json:"ellipse,omitempty"`
	SupportID   string             `json:"supportId,omitempty"`
	Kind        string             `json:"kind"`
	Hidden      bool               `json:"hidden"`
	Points      []SketchPoint2     `json:"points,omitempty"`
	Center      *SketchPoint2      `json:"center,omitempty"`
	Radius      float64            `json:"radius,omitempty"`
	StartAngle  float64            `json:"startAngle"`
	EndAngle    float64            `json:"endAngle"`
}

func projectionCurve(c *workerv1.DrawingCurve) ProjectionCurve {
	line := ProjectionCurve{Tangent: c.Tangent, Kind: c.Kind, Hidden: c.Hidden, Radius: c.RadiusMm, StartAngle: c.StartRad, EndAngle: c.EndRad}
	if e := c.Ellipse; e != nil {
		pt := func(v *workerv1.Vec2) SketchPoint2 { return SketchPoint2{X: v.X, Y: v.Y} }
		line.Ellipse = &ProjectionEllipse{pt(e.Center), pt(e.Major), pt(e.Minor), e.StartRad, e.EndRad}
	}
	if c.Center != nil {
		line.Center = &SketchPoint2{X: c.Center.X, Y: c.Center.Y}
	}
	for _, p := range c.Points {
		line.Points = append(line.Points, SketchPoint2{X: p.X, Y: p.Y})
	}
	return line
}
func (s *Service) PreviewPartProjection(ctx context.Context, id, revision, direction string) (PartProjection, error) {
	var out PartProjection
	if uuid.Validate(revision) != nil {
		return out, fmt.Errorf("%w: Part revision required", ErrValidation)
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	snap, err := s.ReadModelSnapshot(ctx, id, revision)
	if err != nil {
		return out, err
	}
	projection, err := s.drawingProjection(ctx, snap, direction)
	if err != nil {
		return out, err
	}
	return *projection, nil
}

const drawingProjectionPolicy = "drawing-hlr-v8"

// The cache belongs to the running evaluator. It only holds immutable
// revision-scoped geometry. Callers check source access on every request.
func (s *Service) drawingProjection(ctx context.Context, snap ModelSnapshot, direction string) (*PartProjection, error) {
	key := snap.DocumentID + "/" + snap.RevisionID + "/" + snap.ModelHash + "/" + direction + "/" + modelcore.TopologyNamingPolicyDigest + "/" + evaluatorVersion + "/" + drawingProjectionPolicy
	return s.drawingViews.read(ctx, key, 64<<20, func() (*PartProjection, int64, error) {
		inputs, err := s.drawingBodies(ctx, snap)
		if err != nil {
			return nil, 0, err
		}
		result, err := s.projectPart(ctx, uuid.NewString(), direction, inputs)
		if err != nil {
			return nil, 0, err
		}
		manifests := map[string]*topologyManifest{}
		for _, b := range inputs {
			m, _, _, err := s.topologyManifestForVersion(context.WithValue(ctx, namingTipOnlyKey{}, true), snap.DocumentID, snap.RevisionID, b.ID)
			if err != nil {
				return nil, 0, err
			}
			if m == nil || m.GeometryID != b.GeometryID {
				return nil, 0, fmt.Errorf("%w: drawing naming geometry mismatch", ErrValidation)
			}
			manifests[b.ID] = m
		}
		out := &PartProjection{RevisionID: snap.RevisionID, Direction: direction, branches: map[string]string{}, sources: map[string]modelcore.PersistentSelection{}, shapes: map[string]DrawingEntity{}}
		for _, c := range result.Curves {
			pc := projectionCurve(c)
			kind, local, branch := modelcore.PersistentTopologyEdge, c.EdgeLocalId, ""
			if c.CylinderFaceLocalId != 0 && local == 0 && c.Kind == "LINE" && (c.SilhouetteSide == "LEFT" || c.SilhouetteSide == "RIGHT") {
				kind, local, branch = modelcore.PersistentTopologyFace, c.CylinderFaceLocalId, direction+"/"+c.SilhouetteSide
			}
			if m := manifests[c.BodyId]; m != nil && local != 0 && c.Kind != "POLYLINE" {
				entry := m.Locators[namingLocatorKey{workerv1.PersistentTopologyType(namingTopologyType(kind)), local}]
				if e := entry.Output; e != nil && entry.BodyID == c.BodyId && entry.Result == nil {
					sel := modelcore.PersistentSelection{SchemaVersion: modelcore.TopologyNamingSchemaVersion, SourceDocumentID: snap.DocumentID, SourceBodyID: c.BodyId, Anchor: semanticRef(e.GetSemanticRef()), ExpectedType: kind, Selector: modelcore.SelectionRecipe{Kind: modelcore.SelectionLineageDescendant}, CreationEvidence: selectionEvidence(e.GetEvidence())}
					if sel.Validate() == nil {
						pc.SupportID = projectionID(c.BodyId, sel.Anchor, branch)
						out.branches[pc.SupportID] = branch
						// Related profile contributors are a hover cue only. They never
						// participate in the persistent selection or in reassociation.
						if len(sel.Anchor.SourceIDs) == 2 {
							group, _ := json.Marshal([]any{c.BodyId, sel.Anchor.FeatureID, sel.Anchor.SourceIDs})
							pc.Related = fmt.Sprintf("%x", sha256.Sum256(group))[:24]
						}

						out.sources[pc.SupportID] = sel
					}
				}
			}
			out.Curves = append(out.Curves, pc)
		}
		out.resolveDomains()
		// Optional smooth joins must not occlude real edges when switched off.
		var edges, joins []ProjectionCurve
		for _, c := range out.Curves {
			if c.Tangent {
				joins = append(joins, c)
			} else {
				edges = append(edges, c)
			}
		}
		out.Curves = append(visibleDrawingCurves(joinProjectedRims(edges)), visibleDrawingCurves(joins)...)
		// Emit a separate domain only when the display path cannot carry it.
		inline := map[string]bool{}
		counts := map[string]int{}
		for _, c := range out.Curves {
			counts[c.SupportID]++
		}
		ambiguous := map[string]bool{}
		for _, c := range out.Curves {
			if c.SupportID != "" && counts[c.SupportID] == 1 && sameProjectionDomain(c, out.shapes[c.SupportID]) {
				inline[c.SupportID] = true
			}
			for _, id := range c.Candidates {
				ambiguous[id] = true
			}
		}
		names := map[string]string{}
		if len(ambiguous) > 0 {
			var model PartModel
			if err := json.Unmarshal(snap.Model, &model); err != nil {
				return nil, 0, err
			}
			for _, f := range model.Features {
				names[f.ID] = f.Name
			}
		}
		distinct := out.Supports[:0]
		for _, c := range out.Supports {
			if ambiguous[c.SupportID] {
				src := out.sources[c.SupportID]
				c.SourceLabel = names[src.Anchor.FeatureID]
			}
			if !inline[c.SupportID] || ambiguous[c.SupportID] {
				distinct = append(distinct, c)
			}
		}
		clear(out.Supports[len(distinct):])
		out.Supports = distinct
		for id := range out.sources {
			if _, ok := out.shapes[id]; !ok {
				delete(out.sources, id)
				delete(out.branches, id)
			}
		}
		data, err := json.Marshal(out)
		if err != nil {
			return nil, 0, err
		}
		out.digest = fmt.Sprintf("%x", sha256.Sum256(append(data, result.KernelBuild...)))
		return out, int64(len(data)*4 + len(out.sources)*2600), nil
	})
}
func projectionID(body string, ref modelcore.SemanticTopologyRef, branch string) string {
	parts := []any{body, ref}
	if branch != "" {
		parts = append(parts, branch)
	}
	data, _ := json.Marshal(parts)
	return fmt.Sprintf("projected-%x", sha256.Sum256(data))
}
func (c ProjectionCurve) entity() DrawingEntity {
	e := DrawingEntity{ID: c.SupportID, Kind: c.Kind, Center: c.Center, Radius: c.Radius, StartAngle: c.StartAngle, EndAngle: c.EndAngle}
	if c.Kind == "LINE" {
		e.Start = &c.Points[0]
		e.End = &c.Points[1]
	}
	return e
}
