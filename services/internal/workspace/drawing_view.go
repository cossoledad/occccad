package workspace

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/occccad/occccad/internal/access"
	"github.com/occccad/occccad/internal/modelcore"
)

// Position is a paper-mm offset from sheet centre. Origin, dimensions and
// supplements are in the Part's projected coordinate system, at true size.
// A projected-* support is scoped by Part revision and direction and names a
// unique semantic edge or a cylinder face and silhouette branch. The transient projection reconstructs its
// PersistentSelection against that exact revision, never against Head.
type DrawingView struct {
	ID          string              `json:"id"`
	PartID      string              `json:"partId"`
	RevisionID  string              `json:"revisionId"`
	Direction   string              `json:"direction"`
	Position    SketchPoint2        `json:"position"`
	Origin      SketchPoint2        `json:"origin"`
	Rotation    float64             `json:"rotation,omitempty"`
	Scale       float64             `json:"scale"`
	ShowHidden  bool                `json:"showHidden"`
	Entities    []DrawingEntity     `json:"entities"`
	Dimensions  []DrawingDimension  `json:"dimensions"`
	Constraints []DrawingConstraint `json:"constraints"`
	Links       []DrawingLink       `json:"links"`
}
type DrawingLink struct {
	ID        string   `json:"id"`
	EntityID  string   `json:"entityId"`
	SupportID string   `json:"supportId"`
	Gap       *float64 `json:"gap,omitempty"`
}
type DrawingUpdate struct {
	RevisionID string            `json:"revisionId"`
	Repairs    map[string]string `json:"repairs,omitempty"`
	Digest     string            `json:"digest,omitempty"`
}
type DrawingIssue struct {
	ViewID    string `json:"viewId"`
	SupportID string `json:"supportId"`
	Kind      string `json:"kind"`
	Reason    string `json:"reason"`
}

func (v DrawingView) detail(m DrawingModel) DrawingModel {
	d := DrawingModel{SchemaVersion: 1, Sheet: m.Sheet, Layers: m.Layers, Entities: v.Entities, Dimensions: []DrawingDimension{}, Constraints: v.Constraints}
	d.Sheet.Scale = v.Scale
	for _, dim := range v.Dimensions {
		if !projected(dim.EntityID) && !projected(dim.SecondID) {
			d.Dimensions = append(d.Dimensions, dim)
		}
	}
	return d
}
func projected(id string) bool { return strings.HasPrefix(id, "projected-") }
func (m DrawingModel) validateViews() error {
	if len(m.Views) == 0 {
		return nil
	}
	invalid := func(msg string) error { return fmt.Errorf("%w: drawing view %s", ErrValidation, msg) }
	if len(m.Views) > 12 {
		return invalid("limit")
	}
	ids := map[string]bool{}
	layers := map[string]bool{}
	for _, l := range m.Layers {
		layers[l.ID] = true
	}
	n := len(m.Entities) + len(m.Dimensions)
	for _, v := range m.Views {
		if !drawingID.MatchString(v.ID) || ids[v.ID] || uuid.Validate(v.PartID) != nil || uuid.Validate(v.RevisionID) != nil || v.PartID != m.Views[0].PartID || v.RevisionID != m.Views[0].RevisionID {
			return invalid("source or identity")
		}
		ids[v.ID] = true
		switch v.Direction {
		case "FRONT", "BACK", "TOP", "BOTTOM", "LEFT", "RIGHT":
		default:
			return invalid("direction")
		}
		if !(math.Abs(v.Rotation) <= 2*math.Pi) || v.Links == nil || !(v.Scale >= .001 && v.Scale <= 1000) || !validDrawingPoint(v.Position) || !validDrawingPoint(v.Origin) || v.Dimensions == nil || len(v.Links) > 256 || len(v.Dimensions) > 5000 {
			return invalid("layout or size")
		}
		n += len(v.Entities) + len(v.Dimensions)
		if n > 15000 {
			return invalid("entity limit")
		}
		if _, err := v.detail(m).planarInput(); err != nil {
			return err
		}
		used, related := map[string]bool{}, map[string]bool{}
		for id := range layers {
			used[id] = true
		}
		circles := map[string]bool{}
		for _, e := range v.Entities {
			if projected(e.ID) {
				return invalid("reserved identity")
			}
			used[e.ID] = true
			circles[e.ID] = e.Kind == "CIRCLE"
		}
		for _, c := range v.Constraints {
			used[c.ID] = true
		}
		for _, dim := range v.Dimensions {
			if projected(dim.ID) || !drawingID.MatchString(dim.ID) || used[dim.ID] || !layers[dim.LayerID] || !validDrawingPoint(dim.Position) {
				return invalid("dimension")
			}
			used[dim.ID] = true
		}
		for _, link := range v.Links {
			if projected(link.ID) || !drawingID.MatchString(link.ID) || used[link.ID] || !circles[link.EntityID] || related[link.EntityID] || !projected(link.SupportID) || link.Gap != nil && !(math.Abs(*link.Gap) <= 1e7) {
				return invalid("circle link")
			}
			used[link.ID] = true
			related[link.EntityID] = true
		}
	}
	return nil
}
func (s *Service) requireDrawingSource(ctx context.Context, actor string, m DrawingModel) error {
	if len(m.Views) == 0 {
		return nil
	}
	if actor == "" {
		if p, ok := access.Principal(ctx); ok {
			actor = p.ID
		}
	}
	if actor == "" {
		return access.ErrForbidden
	}
	_, err := access.New(s.database).RequireDocument(ctx, m.Views[0].PartID, actor, access.RoleViewer)
	return err
}

func (s *Service) updateDrawingViews(ctx context.Context, prepared preparedDomainMutation, before DrawingModel, next *DrawingModel, update *DrawingUpdate) ([]DrawingIssue, string, error) {
	if err := checkViewLocks(before, *next); err != nil {
		return nil, "", err
	}
	if len(next.Views) == 0 {
		return nil, "", nil
	}
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	if err := s.requireDrawingSource(ctx, prepared.actorID, *next); err != nil {
		return nil, "", err
	}
	first := next.Views[0]
	if len(before.Views) > 0 && (first.PartID != before.Views[0].PartID || update == nil && first.RevisionID != before.Views[0].RevisionID) {
		return nil, "", fmt.Errorf("%w: DRAWING_UPDATE_REQUIRED", ErrValidation)
	}
	snap, err := s.ReadModelSnapshot(ctx, first.PartID, first.RevisionID)
	if err != nil {
		return nil, "", err
	}
	oldByID := map[string]DrawingView{}
	for _, v := range before.Views {
		oldByID[v.ID] = v
	}
	var previous ModelSnapshot
	if update != nil {
		previous, err = s.ReadModelSnapshot(ctx, first.PartID, before.Views[0].RevisionID)
		if err != nil {
			return nil, "", err
		}
	}
	var issues []DrawingIssue
	var hashes []string
	for i := range next.Views {
		v := &next.Views[i]
		old, exists := oldByID[v.ID]
		if exists && (!reflect.DeepEqual(old.Origin, v.Origin) || v.Direction != old.Direction) {
			return nil, "", fmt.Errorf("%w: drawing view frame changed", ErrValidation)
		}
		if exists && reflect.DeepEqual(old, *v) && update == nil {
			continue
		}
		proj, err := s.drawingProjection(ctx, snap, v.Direction)
		if err != nil {
			return nil, "", err
		}
		hashes = append(hashes, proj.digest)
		if update != nil {
			original, err := s.drawingProjection(ctx, previous, v.Direction)
			if err != nil {
				return nil, "", err
			}
			broken, err := s.retargetDrawing(ctx, v, original, proj, update.Repairs)
			if err != nil {
				return nil, "", err
			}
			issues = append(issues, broken...)
			if len(broken) > 0 {
				continue
			}
		}
		if err := s.solveDetail(ctx, prepared.requestID, old, v, before, *next, proj); err != nil {
			return nil, "", err
		}
	}
	if update != nil && len(issues) == 0 {
		if err := checkViewLocks(before, *next); err != nil {
			return nil, "", err
		}
	}
	if update == nil || len(issues) > 0 {
		return issues, "", nil
	}
	raw, err := json.Marshal([]any{prepared.headRevision, hashes, next})
	return nil, fmt.Sprintf("%x", sha256.Sum256(raw)), err
}

func (s *Service) retargetDrawing(ctx context.Context, v *DrawingView, old, current *PartProjection, repairs map[string]string) ([]DrawingIssue, error) {
	resolved := map[string]string{}
	var issues []DrawingIssue
	bind := func(id string) (string, error) {
		if value, ok := resolved[id]; ok {
			return value, nil
		}
		orig, ok := old.sources[id]
		if !ok {
			return "", fmt.Errorf("%w: DRAWING_ORIGINAL_SUPPORT_UNAVAILABLE", ErrValidation)
		}
		var target string
		reason := "SPLIT_OR_HIDDEN"

		res, err := s.ResolvePersistentSelection(ctx, v.PartID, ResolvePersistentSelectionRequest{Selection: orig, SourceVersionID: old.RevisionID, TargetVersionID: current.RevisionID, PolicyDigest: modelcore.TopologyNamingPolicyDigest})
		if err != nil {
			return "", err
		}
		if res.Status == modelcore.SelectionResolved && len(res.Candidates) == 1 {
			target = projectionID(orig.SourceBodyID, res.Candidates[0].SemanticRef, old.branches[id])
		} else {
			reason = string(res.Status)
		}
		if target == "" || current.shapes[target].Kind != old.shapes[id].Kind {
			target = repairs[v.ID+"/"+id]
		}
		if target == "" || current.shapes[target].Kind != old.shapes[id].Kind {
			issues = append(issues, DrawingIssue{ViewID: v.ID, SupportID: id, Kind: old.shapes[id].Kind, Reason: reason})
			target = id
		}
		resolved[id] = target
		return target, nil
	}
	for i, d := range v.Dimensions {
		if projected(d.EntityID) {
			target, err := bind(d.EntityID)
			if err != nil {
				return nil, err
			}
			v.Dimensions[i].EntityID = target
		}
		if projected(d.SecondID) {
			target, err := bind(d.SecondID)
			if err != nil {
				return nil, err
			}
			v.Dimensions[i].SecondID = target
		}
	}
	for i, l := range v.Links {
		target, err := bind(l.SupportID)
		if err != nil {
			return nil, err
		}
		v.Links[i].SupportID = target
	}
	return issues, nil
}

func (s *Service) solveDetail(ctx context.Context, request string, old DrawingView, v *DrawingView, before, next DrawingModel, proj *PartProjection) error {
	if err := checkDrawingDimensions(v.Dimensions, v.Entities, proj.shapes); err != nil {
		return err
	}
	prev, m := old.detail(before), v.detail(next)
	if reflect.DeepEqual(old.Entities, v.Entities) && reflect.DeepEqual(old.Constraints, v.Constraints) && reflect.DeepEqual(old.Links, v.Links) && old.RevisionID == v.RevisionID {
		return nil
	}
	// A projected circle is a one-way datum. Concentricity fixes only the
	// centre. A signed stock allowance also fixes the resulting radius.
	var fixed []SketchConstraint
	linked := map[string]DrawingLink{}
	for _, l := range v.Links {
		linked[l.EntityID] = l
	}
	for i := range m.Entities {
		e := &m.Entities[i]
		link, ok := linked[e.ID]
		if !ok {
			continue
		}
		src := proj.shapes[link.SupportID]
		if src.Kind != "CIRCLE" {
			return fmt.Errorf("%w: DRAWING_SUPPORT_INVALID", ErrValidation)
		}
		center := *src.Center
		e.Center = &center
		pin := SketchConstraint{ID: link.ID, Kind: "FIXED_POINT", FixedPoint: src.Center, References: []SketchGeometryRef{{Target: "ENTITY", EntityID: e.ID, SubElement: "CENTER"}}}
		if link.Gap != nil {
			e.Radius = src.Radius + *link.Gap
			if !(e.Radius > 0 && e.Radius <= 1e7) {
				return fmt.Errorf("%w: DRAWING_GAP_INVALID", ErrValidation)
			}
			pin.Kind = "FIXED"
			pin.FixedPoint = nil
			pin.References[0].SubElement = "WHOLE"
		}
		fixed = append(fixed, pin)
	}
	affected := affectedDrawingGeometry(prev, m)
	if len(affected) > 0 {
		if err := m.solve(ctx, s, request, affected, fixed...); err != nil {
			return err
		}
	}
	if err := checkDrawingLocks(prev, m); err != nil {
		return err
	}
	for _, e := range m.Entities {
		if link, ok := linked[e.ID]; ok {
			src := proj.shapes[link.SupportID]
			if math.Hypot(e.Center.X-src.Center.X, e.Center.Y-src.Center.Y) > 1e-6 || link.Gap != nil && math.Abs(e.Radius-src.Radius-*link.Gap) > 1e-6 {
				return fmt.Errorf("%w: DRAWING_LINK_CONFLICT", ErrValidation)
			}
		}
	}
	v.Entities = m.Entities
	return checkDrawingDimensions(v.Dimensions, v.Entities, proj.shapes)
}

// Check both sides of a view addition/removal. Link edits on locked layers
// are changes even if the resulting circle would have the same coordinates.
func checkViewLocks(before, next DrawingModel) error {
	locked := map[string]bool{}
	for _, l := range before.Layers {
		if l.Locked {
			locked[l.ID] = true
		}
	}
	type pair struct{ old, new DrawingView }
	pairs := map[string]*pair{}
	for _, v := range before.Views {
		pairs[v.ID] = &pair{old: v}
	}
	for _, v := range next.Views {
		if pairs[v.ID] == nil {
			pairs[v.ID] = &pair{}
		}
		pairs[v.ID].new = v
	}
	links := func(v DrawingView) map[string]DrawingLink {
		ids := map[string]bool{}
		for _, e := range v.Entities {
			ids[e.ID] = locked[e.LayerID]
		}
		out := map[string]DrawingLink{}
		for _, l := range v.Links {
			if ids[l.EntityID] {
				out[l.ID] = l
			}
		}
		return out
	}
	for _, p := range pairs {
		a, b := p.old.detail(before), p.new.detail(next)
		a.Dimensions, b.Dimensions = p.old.Dimensions, p.new.Dimensions
		if err := checkDrawingLocks(a, b); err != nil {
			return err
		}
		if len(locked) > 0 && !reflect.DeepEqual(links(p.old), links(p.new)) {
			return fmt.Errorf("%w: drawing layer locked", ErrValidation)
		}
	}
	return nil
}
