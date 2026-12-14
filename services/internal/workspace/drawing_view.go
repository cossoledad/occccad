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
	End       string   `json:"end,omitempty"`
	Anchor    string   `json:"anchor,omitempty"`
	Detached  bool     `json:"detached,omitempty"`
	ID        string   `json:"id"`
	EntityID  string   `json:"entityId"`
	SupportID string   `json:"supportId"`
	Gap       *float64 `json:"gap,omitempty"`
}
type DrawingUpdate struct {
	RevisionID string `json:"revisionId"`
	Digest     string `json:"digest,omitempty"`
}
type DrawingIssue struct {
	SheetID   string `json:"sheetId"`
	ViewID    string `json:"viewId"`
	SupportID string `json:"supportId"`
	Kind      string `json:"kind"`
	Reason    string `json:"reason"`
}

func (v DrawingView) detail(m DrawingModel) DrawingModel {
	d := DrawingModel{SchemaVersion: 1, Sheet: m.Sheet, Layers: m.Layers, Entities: v.Entities, Dimensions: []DrawingDimension{}, Constraints: v.Constraints}
	d.Sheet.Scale = v.Scale
	for _, dim := range v.Dimensions {
		if len(dim.Frozen) == 0 && !projected(dim.EntityID) && !projected(dim.SecondID) {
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
		lines := map[string]bool{}
		circles := map[string]bool{}
		for _, e := range v.Entities {
			if projected(e.ID) {
				return invalid("reserved identity")
			}
			used[e.ID] = true
			circles[e.ID] = e.Kind == "CIRCLE"
			lines[e.ID] = e.Kind == "LINE"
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
			key := link.EntityID + ":" + link.End
			valid := circles[link.EntityID] && link.End == "" && link.Anchor == ""
			if link.End != "" {
				valid = lines[link.EntityID] && (link.End == "START" || link.End == "END") && link.Gap == nil && validAnchor(link.Anchor)
			}
			if projected(link.ID) || !drawingID.MatchString(link.ID) || used[link.ID] || !valid || related[key] || (!link.Detached && !projected(link.SupportID) || link.Detached && (link.SupportID != "" || link.Gap != nil)) || link.Gap != nil && !(math.Abs(*link.Gap) <= 1e7) {
				return invalid("projection link")
			}
			used[link.ID] = true
			related[key] = true
		}
	}
	return nil
}
func (s *Service) requireDrawingSource(ctx context.Context, actor string, m DrawingBook) error {
	if m.source() == nil {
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
	_, err := access.New(s.database).RequireDocument(ctx, m.source().PartID, actor, access.RoleViewer)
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
		if update == nil && !preservesDetached(old, *v) {
			return nil, "", fmt.Errorf("%w: drawing detached input", ErrValidation)
		}
		if exists && reflect.DeepEqual(old, *v) && update == nil {
			continue
		}
		proj, err := s.drawingProjection(ctx, snap, v.Direction)
		if err != nil {
			return nil, "", err
		}
		hashes = append(hashes, proj.digest)
		var original *PartProjection
		if update != nil {
			original, err = s.drawingProjection(ctx, previous, v.Direction)
			if err != nil {
				return nil, "", err
			}
			broken, err := s.retargetDrawing(ctx, v, original, proj)
			if err != nil {
				return nil, "", err
			}
			issues = append(issues, broken...)
		}
		if err := s.solveDetail(ctx, prepared.requestID, old, v, before, *next, proj); err != nil {
			return nil, "", err
		}
		if original != nil {
			issues = append(issues, detachInvalidMeasurements(old, v, original, proj)...)
		}
		if err := checkDrawingDimensions(v.Dimensions, v.Entities, proj.shapes); err != nil {
			return nil, "", err
		}
	}
	if update != nil {
		if err := checkViewLocks(before, *next); err != nil {
			return nil, "", err
		}
	}
	if update == nil {
		return issues, "", nil
	}
	raw, err := json.Marshal([]any{prepared.headRevision, hashes, next})
	return issues, fmt.Sprintf("%x", sha256.Sum256(raw)), err
}

func (s *Service) retargetDrawing(ctx context.Context, v *DrawingView, old, current *PartProjection) ([]DrawingIssue, error) {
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
		reason := "SUPPORT_UNAVAILABLE"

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
			issues = append(issues, DrawingIssue{ViewID: v.ID, SupportID: id, Kind: old.shapes[id].Kind, Reason: reason})
			target = ""
		}
		resolved[id] = target
		return target, nil
	}
	previous := drawingInputs(v.Entities, old.shapes)
	for i, d := range v.Dimensions {
		if len(d.Frozen) > 0 || (!projected(d.EntityID) && !projected(d.SecondID)) {
			continue
		}
		next := d
		lost := false
		for _, id := range []*string{&next.EntityID, &next.SecondID} {
			if !projected(*id) {
				continue
			}
			target, err := bind(*id)
			if err != nil {
				return nil, err
			}
			if target == "" {
				lost = true
			}
			*id = target
		}
		// Keep the old reference pair intact until the whole measurement can
		// be frozen. Never let a missing second input become a single input.
		if lost {
			next = freezeMeasurement(d, previous)
		}
		v.Dimensions[i] = next
	}
	for i, l := range v.Links {
		if l.Detached {
			continue
		}
		target, err := bind(l.SupportID)
		if err != nil {
			return nil, err
		}
		if target != "" && l.End != "" && anchorPoint(current.shapes[target], l.Anchor) == nil {
			issues = append(issues, DrawingIssue{ViewID: v.ID, SupportID: l.SupportID, Kind: "LINE", Reason: "ANCHOR_INVALID"})
			target = ""
		}
		v.Links[i].SupportID = target
		if target == "" {
			v.Links[i].Detached = true
			v.Links[i].Gap = nil
		}
	}
	return issues, nil
}

func freezeMeasurement(d DrawingDimension, source func(string) DrawingEntity) DrawingDimension {
	d.Frozen = []DrawingEntity{source(d.EntityID)}
	if d.SecondID != "" {
		d.Frozen = append(d.Frozen, source(d.SecondID))
	}
	d.EntityID, d.SecondID = "", ""
	return d
}

// Two supports may still resolve independently while no longer admitting
// their original measurement (e.g. parallel lines become nonparallel).
// Evaluate only after linked geometry has reached its new solved position.
func detachInvalidMeasurements(old DrawingView, v *DrawingView, before, after *PartProjection) []DrawingIssue {
	if len(v.Dimensions) == 0 {
		return nil
	}
	input := drawingInputs(v.Entities, after.shapes)
	previous := drawingInputs(old.Entities, before.shapes)
	dims := map[string]DrawingDimension{}
	for _, d := range old.Dimensions {
		dims[d.ID] = d
	}
	var issues []DrawingIssue
	for i, d := range v.Dimensions {
		if !projected(d.EntityID) && !projected(d.SecondID) {
			continue
		}
		if _, err := drawingMeasure(d, input(d.EntityID), input(d.SecondID)); err != nil {
			prior, exists := dims[d.ID]
			if !exists {
				continue
			}
			id := prior.EntityID
			if !projected(id) {
				id = prior.SecondID
			}
			v.Dimensions[i] = freezeMeasurement(prior, previous)
			issues = append(issues, DrawingIssue{ViewID: v.ID, SupportID: id, Kind: prior.Kind, Reason: "MEASUREMENT_INVALID"})
		}
	}
	return issues
}

func validAnchor(a string) bool {
	switch a {
	case "CENTER", "MID", "X_MIN", "X_MAX", "Y_MIN", "Y_MAX", "ARC_START", "ARC_END":
		return true
	}
	return false
}

// The branch is a geometric role on one uniquely resolved support. Never
// persist the HLR segment order. A collapsed branch is no longer usable.
func anchorPoint(e DrawingEntity, a string) *SketchPoint2 {
	if a == "CENTER" && (e.Kind == "CIRCLE" || e.Kind == "ARC") {
		return e.Center
	}
	if e.Kind == "ARC" && (a == "ARC_START" || a == "ARC_END") {
		t := e.StartAngle
		if a == "ARC_END" {
			t = e.EndAngle
		}
		return &SketchPoint2{e.Center.X + e.Radius*math.Cos(t), e.Center.Y + e.Radius*math.Sin(t)}
	}
	if e.Kind != "LINE" || e.Start == nil || e.End == nil {
		return nil
	}
	x, y := e.Start, e.End
	if a == "MID" {
		return &SketchPoint2{(x.X + y.X) / 2, (x.Y + y.Y) / 2}
	}
	var delta float64
	switch a {
	case "X_MIN", "X_MAX":
		delta = x.X - y.X
	case "Y_MIN", "Y_MAX":
		delta = x.Y - y.Y
	default:
		return nil
	}
	if math.Abs(delta) < 1e-7 {
		return nil
	}
	if (delta < 0) == strings.HasSuffix(a, "MIN") {
		return x
	}
	return y
}
func (s *Service) solveDetail(ctx context.Context, request string, old DrawingView, v *DrawingView, before, next DrawingModel, proj *PartProjection) error {
	prev, m := old.detail(before), v.detail(next)
	if reflect.DeepEqual(old.Entities, v.Entities) && reflect.DeepEqual(old.Constraints, v.Constraints) && reflect.DeepEqual(old.Links, v.Links) && old.RevisionID == v.RevisionID {
		return nil
	}
	// A projected circle is a one-way datum. Concentricity fixes only the
	// centre. A signed stock allowance also fixes the resulting radius.
	var fixed []SketchConstraint
	points := map[string][]DrawingLink{}
	linked := map[string]DrawingLink{}
	for _, l := range v.Links {
		if !l.Detached {
			if l.End != "" {
				points[l.EntityID] = append(points[l.EntityID], l)
			} else {
				linked[l.EntityID] = l
			}
		}
	}
	for i := range m.Entities {
		e := &m.Entities[i]
		for _, l := range points[e.ID] {
			target := anchorPoint(proj.shapes[l.SupportID], l.Anchor)
			if target == nil {
				return fmt.Errorf("%w: DRAWING_SUPPORT_INVALID", ErrValidation)
			}
			at := *target
			if l.End == "START" {
				e.Start = &at
			} else {
				e.End = &at
			}
			fixed = append(fixed, SketchConstraint{ID: l.ID, Kind: "FIXED_POINT", FixedPoint: target, References: []SketchGeometryRef{{Target: "ENTITY", EntityID: e.ID, SubElement: l.End}}})
		}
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
		for _, l := range points[e.ID] {
			target := anchorPoint(proj.shapes[l.SupportID], l.Anchor)
			at := e.Start
			if l.End == "END" {
				at = e.End
			}
			if math.Hypot(at.X-target.X, at.Y-target.Y) > 1e-6 {
				return fmt.Errorf("%w: DRAWING_LINK_CONFLICT", ErrValidation)
			}
		}
		if link, ok := linked[e.ID]; ok {
			src := proj.shapes[link.SupportID]
			if math.Hypot(e.Center.X-src.Center.X, e.Center.Y-src.Center.Y) > 1e-6 || link.Gap != nil && math.Abs(e.Radius-src.Radius-*link.Gap) > 1e-6 {
				return fmt.Errorf("%w: DRAWING_LINK_CONFLICT", ErrValidation)
			}
		}
	}
	v.Entities = m.Entities
	return nil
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

// Ordinary edits may reposition or remove a detached annotation, but cannot
// manufacture a snapshot or silently convert it back into a live reference.
func preservesDetached(old, next DrawingView) bool {
	dims := map[string]DrawingDimension{}
	for _, d := range old.Dimensions {
		dims[d.ID] = d
	}
	for _, d := range next.Dimensions {
		prior := dims[d.ID]
		if len(prior.Frozen)+len(d.Frozen) > 0 && (d.EntityID != "" || d.SecondID != "" || d.Kind != prior.Kind || d.Anchor != prior.Anchor || d.SecondAnchor != prior.SecondAnchor || !reflect.DeepEqual(prior.Frozen, d.Frozen)) {
			return false
		}
	}
	links := map[string]DrawingLink{}
	for _, l := range old.Links {
		links[l.ID] = l
	}
	for _, l := range next.Links {
		prior := links[l.ID]
		if (prior.Detached || l.Detached) && !reflect.DeepEqual(prior, l) {
			return false
		}
	}
	return true
}
