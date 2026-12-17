package workspace

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"strings"

	"github.com/google/uuid"
	"github.com/occccad/occccad/internal/access"
	"github.com/occccad/occccad/internal/modelcore"
)

// Position is a paper-mm offset from sheet centre. The instance owns
// placement and source only. Editable objects always belong to the page.
type DrawingView struct {
	ID          string       `json:"id"`
	PartID      string       `json:"partId"`
	RevisionID  string       `json:"revisionId"`
	Direction   string       `json:"direction"`
	Position    SketchPoint2 `json:"position"`
	Origin      SketchPoint2 `json:"origin"`
	Rotation    float64      `json:"rotation,omitempty"`
	Scale       float64      `json:"scale"`
	ShowTangent bool         `json:"showTangent,omitempty"`
	ShowHidden  bool         `json:"showHidden"`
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

// A support is scoped by its page-local instance, even for repeated views
// sharing the exact same immutable projection. ':' is reserved in object IDs.
func supportKey(view, raw string) string { return "projected-" + view + ":" + raw }
func supportParts(key string) (string, string) {
	id, raw, _ := strings.Cut(strings.TrimPrefix(key, "projected-"), ":")
	return id, raw
}
func projected(id string) bool { return strings.HasPrefix(id, "projected-") }
func hasProjectionRef(c DrawingConstraint) bool {
	for _, r := range c.References {
		if projected(r.EntityID) {
			return true
		}
	}
	return false
}
func (m DrawingModel) hasView(id string) bool {
	for _, v := range m.Views {
		if v.ID == id {
			return true
		}
	}
	return false
}
func (m DrawingModel) validateViews() error {
	invalid := func() error { return fmt.Errorf("%w: drawing view identity, source or layout", ErrValidation) }
	if len(m.Views) > 12 {
		return invalid()
	}
	ids := map[string]bool{}
	for _, v := range m.Views {
		if !drawingID.MatchString(v.ID) || ids[v.ID] || uuid.Validate(v.PartID) != nil || uuid.Validate(v.RevisionID) != nil || v.PartID != m.Views[0].PartID || v.RevisionID != m.Views[0].RevisionID || !(math.Abs(v.Rotation) <= 2*math.Pi) || !(v.Scale >= .001 && v.Scale <= 1000) || !validDrawingPoint(v.Position) || !validDrawingPoint(v.Origin) {
			return invalid()
		}
		if !drawingDirection(v.Direction) {
			return invalid()
		}
		ids[v.ID] = true
	}
	return nil
}

func (m DrawingModel) supports(projections map[string]*PartProjection) map[string]DrawingEntity {
	shapes := map[string]DrawingEntity{}
	for _, v := range m.Views {
		proj := projections[v.Direction]
		if proj == nil {
			continue
		}
		t := sheetTransform{m.Sheet, v}
		for raw, e := range proj.shapes {
			e = t.entity(e)
			e.ID = supportKey(v.ID, raw)
			e.Basis, e.SourceScale = v.Rotation, v.Scale
			e.Isometric = v.Direction == "ISO"
			shapes[e.ID] = e
		}
	}
	return shapes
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
	if update == nil && reflect.DeepEqual(before, *next) {
		return nil, "", nil
	}
	changed := map[string]bool{}
	oldByID := map[string]DrawingView{}
	for _, v := range before.Views {
		oldByID[v.ID] = v
	}
	var hashes []string
	current, previous := map[string]*PartProjection{}, map[string]*PartProjection{}
	var snap ModelSnapshot
	if len(next.Views) > 0 {
		first := next.Views[0]
		var err error
		snap, err = s.ReadModelSnapshot(ctx, first.PartID, first.RevisionID)
		if err != nil {
			return nil, "", err
		}
		var prev ModelSnapshot
		if update != nil {
			prev, err = s.ReadModelSnapshot(ctx, first.PartID, before.Views[0].RevisionID)
			if err != nil {
				return nil, "", err
			}
		}
		for _, v := range next.Views {
			if old, ok := oldByID[v.ID]; ok {
				if old.Direction != v.Direction && update == nil {
					changed[v.ID] = true
					if previous[old.Direction] == nil {
						previous[old.Direction], err = s.drawingProjection(ctx, snap, old.Direction)
						if err != nil {
							return nil, "", err
						}
					}
				} else if old.Origin != v.Origin || old.Direction != v.Direction {
					return nil, "", fmt.Errorf("%w: drawing view frame changed", ErrValidation)
				}
			}
			if current[v.Direction] != nil {
				continue
			}
			p, err := s.drawingProjection(ctx, snap, v.Direction)
			if err != nil {
				return nil, "", err
			}
			current[v.Direction] = p
			hashes = append(hashes, p.digest)
			if update != nil {
				previous[v.Direction], err = s.drawingProjection(ctx, prev, v.Direction)
				if err != nil {
					return nil, "", err
				}
			}
		}
	}
	if update == nil {
		if err := validateSuggestionSources(before, *next, func(direction string) ([]DrawingSuggestion, error) {
			return s.suggestionsFor(ctx, snap, current[direction])
		}); err != nil {
			return nil, "", err
		}
	}
	shapes := next.supports(current)
	var issues []DrawingIssue
	var original map[string]DrawingEntity
	if len(changed) > 0 {
		// A different direction has a different 2D basis, even for surviving
		// topology. Never silently reinterpret a saved measurement or datum.
		for dir, projection := range current {
			previous[dir] = projection
		}
		original = before.supports(previous)
		affects := func(key string) bool {
			if !projected(key) {
				return false
			}
			id, _ := supportParts(key)
			return changed[id]
		}
		for _, e := range next.Entities {
			if c := e.Construction; c != nil {
				for _, r := range c.Inputs {
					if affects(r.EntityID) {
						c.Detached = true
					}
				}
			}
		}
		find := drawingInputs(before.Entities, original)
		for i, d := range next.Dimensions {
			if affects(d.EntityID) || affects(d.SecondID) {
				if find(d.EntityID).ID == "" || d.SecondID != "" && find(d.SecondID).ID == "" {
					return nil, "", fmt.Errorf("%w: invalid previous dimension", ErrValidation)
				}
				next.Dimensions[i] = freezeMeasurement(d, find)
			}
		}
		for i, l := range next.Links {
			if affects(l.SupportID) {
				next.Links[i].Detached = true
				next.Links[i].Gap = nil
				next.Links[i].SupportID = ""
			}
		}
		for i, c := range next.Constraints {
			for _, r := range c.References {
				if affects(r.EntityID) {
					next.Constraints[i].Detached = true
				}
			}
		}
	}
	if update != nil {
		var err error
		original = before.supports(previous)
		issues, err = s.retargetDrawing(ctx, before, next, previous, current, original, shapes)
		if err != nil {
			return nil, "", err
		}
	}
	if err := s.solvePage(ctx, prepared.requestID, before, next, shapes); err != nil {
		return nil, "", err
	}
	allowDetach := update != nil || len(changed) > 0
	extra, err := next.rebuildConstructions(before, shapes, allowDetach)
	if err != nil {
		return nil, "", err
	}
	issues = append(issues, extra...)
	if allowDetach {
		issues = append(issues, detachInvalidMeasurements(before, next, original, shapes)...)
	}
	if _, err := next.compile(shapes); err != nil {
		return nil, "", err
	}
	if err := checkDrawingLocks(before, *next); err != nil {
		return nil, "", err
	}
	if update == nil {
		return nil, "", nil
	}
	raw, err := json.Marshal([]any{prepared.headRevision, hashes, next})
	return issues, fmt.Sprintf("%x", sha256.Sum256(raw)), err
}

func (s *Service) retargetDrawing(ctx context.Context, before DrawingModel, page *DrawingModel, previous, current map[string]*PartProjection, original, shapes map[string]DrawingEntity) ([]DrawingIssue, error) {
	views := map[string]DrawingView{}
	for _, v := range page.Views {
		views[v.ID] = v
	}
	resolved := map[string]string{}
	wasDisplayed, displayed := before.displayedSupports(previous), page.displayedSupports(current)
	var issues []DrawingIssue
	bind := func(key string) (string, error) {
		if !projected(key) {
			return key, nil
		}
		if value, ok := resolved[key]; ok {
			return value, nil
		}
		id, raw := supportParts(key)
		v := views[id]
		old, p := previous[v.Direction], current[v.Direction]
		if old == nil || p == nil {
			return "", fmt.Errorf("%w: DRAWING_ORIGINAL_SUPPORT_UNAVAILABLE", ErrValidation)
		}
		orig, ok := old.sources[raw]
		if !ok {
			return "", fmt.Errorf("%w: DRAWING_ORIGINAL_SUPPORT_UNAVAILABLE", ErrValidation)
		}
		res, err := s.ResolvePersistentSelection(ctx, v.PartID, ResolvePersistentSelectionRequest{Selection: orig, SourceVersionID: old.RevisionID, TargetVersionID: p.RevisionID, PolicyDigest: modelcore.TopologyNamingPolicyDigest})
		if err != nil {
			return "", err
		}
		target := ""
		if res.Status == modelcore.SelectionResolved && len(res.Candidates) == 1 {
			found := projectionID(orig.SourceBodyID, res.Candidates[0].SemanticRef, old.branches[raw])
			if p.shapes[found].Kind == old.shapes[raw].Kind {
				target = supportKey(id, found)
			}
		}
		if target == "" {
			reason := string(res.Status)
			if res.Status == modelcore.SelectionResolved {
				reason = "SUPPORT_UNAVAILABLE"
			}
			issues = append(issues, DrawingIssue{ViewID: id, SupportID: key, Kind: old.shapes[raw].Kind, Reason: reason})
		}
		if target != "" && wasDisplayed[key] && !displayed[target] {
			issues = append(issues, DrawingIssue{ViewID: id, SupportID: key, Kind: old.shapes[raw].Kind, Reason: "SUPPORT_OCCLUDED"})
		}
		resolved[key] = target
		return target, nil
	}
	for _, e := range page.Entities {
		c := e.Construction
		if c == nil || c.Detached {
			continue
		}
		for i, r := range c.Inputs {
			if !projected(r.EntityID) {
				continue
			}
			key, err := bind(r.EntityID)
			if err != nil {
				return nil, err
			}
			if key == "" {
				c.Detached = true
				break
			}
			c.Inputs[i].EntityID = key
		}
	}
	find := drawingInputs(before.Entities, original)
	for i, d := range page.Dimensions {
		if len(d.Frozen) > 0 {
			continue
		}
		a, err := bind(d.EntityID)
		if err != nil {
			return nil, err
		}
		b, err := bind(d.SecondID)
		if err != nil {
			return nil, err
		}
		if a == "" || d.SecondID != "" && b == "" {
			page.Dimensions[i] = freezeMeasurement(d, find)
		} else {
			page.Dimensions[i].EntityID, page.Dimensions[i].SecondID = a, b
		}
	}
	valid := func(key, role string) bool {
		if key == "" {
			return false
		}
		if role == "" || role == "WHOLE" || anchorPoint(shapes[key], role) != nil {
			return true
		}
		id, _ := supportParts(key)
		issues = append(issues, DrawingIssue{ViewID: id, SupportID: key, Kind: shapes[key].Kind, Reason: "ANCHOR_INVALID"})
		return false
	}
	for i, l := range page.Links {
		if l.Detached {
			continue
		}
		key, err := bind(l.SupportID)
		if err != nil {
			return nil, err
		}
		if !valid(key, l.Anchor) {
			page.Links[i].Detached = true
			page.Links[i].Gap = nil
			key = ""
		}
		page.Links[i].SupportID = key
	}
	for i, c := range page.Constraints {
		if c.Detached {
			continue
		}
		for j, r := range c.References {
			if !projected(r.EntityID) {
				continue
			}
			key, err := bind(r.EntityID)
			if err != nil {
				return nil, err
			}
			if !valid(key, r.SubElement) {
				page.Constraints[i].Detached = true
				continue
			}
			page.Constraints[i].References[j].EntityID = key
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
func detachInvalidMeasurements(old DrawingModel, v *DrawingModel, before, after map[string]DrawingEntity) []DrawingIssue {
	if len(v.Dimensions) == 0 {
		return nil
	}
	input := drawingInputs(v.Entities, after)
	previous := drawingInputs(old.Entities, before)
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
			viewID, _ := supportParts(id)
			issues = append(issues, DrawingIssue{ViewID: viewID, SupportID: id, Kind: prior.Kind, Reason: "MEASUREMENT_INVALID"})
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
		delta = (x.X-y.X)*math.Cos(e.Basis) + (x.Y-y.Y)*math.Sin(e.Basis)
	case "Y_MIN", "Y_MAX":
		delta = (x.Y-y.Y)*math.Cos(e.Basis) - (x.X-y.X)*math.Sin(e.Basis)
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
func (s *Service) solvePage(ctx context.Context, request string, prev DrawingModel, v *DrawingModel, shapes map[string]DrawingEntity) error {
	m := *v
	// Preserve the requested coordinates separately from solver output. A
	// retained relation must not silently undo part of a move or rotation.
	m.Entities = append([]DrawingEntity{}, v.Entities...)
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
			target := anchorPoint(shapes[l.SupportID], l.Anchor)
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
		src := shapes[link.SupportID]
		if src.Kind != "CIRCLE" {
			return fmt.Errorf("%w: DRAWING_SUPPORT_INVALID", ErrValidation)
		}
		center := *src.Center
		e.Center = &center
		pin := SketchConstraint{ID: link.ID, Kind: "FIXED_POINT", FixedPoint: src.Center, References: []SketchGeometryRef{{Target: "ENTITY", EntityID: e.ID, SubElement: "CENTER"}}}
		if link.Gap != nil {
			e.Radius = src.Radius + *link.Gap*src.SourceScale/m.Sheet.Scale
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
		if err := m.solve(ctx, s, request, affected, shapes, fixed...); err != nil {
			return err
		}
	}
	if err := checkDrawingLocks(prev, m); err != nil {
		return err
	}
	for _, e := range m.Entities {
		for _, l := range points[e.ID] {
			target := anchorPoint(shapes[l.SupportID], l.Anchor)
			at := e.Start
			if l.End == "END" {
				at = e.End
			}
			if math.Hypot(at.X-target.X, at.Y-target.Y) > 1e-6 {
				return fmt.Errorf("%w: DRAWING_LINK_CONFLICT", ErrValidation)
			}
		}
		if link, ok := linked[e.ID]; ok {
			src := shapes[link.SupportID]
			if math.Hypot(e.Center.X-src.Center.X, e.Center.Y-src.Center.Y) > 1e-6 || link.Gap != nil && math.Abs(e.Radius-src.Radius-*link.Gap*src.SourceScale/m.Sheet.Scale) > 1e-6 {
				return fmt.Errorf("%w: DRAWING_LINK_CONFLICT", ErrValidation)
			}
		}
	}
	if reflect.DeepEqual(prev.Constraints, v.Constraints) && reflect.DeepEqual(prev.Links, v.Links) {
		before := drawingInputs(prev.Entities, nil)
		for i, want := range v.Entities {
			old := before(want.ID)
			if old.ID != "" && !sameDrawingGeometry(old, want) && !sameDrawingGeometry(m.Entities[i], want) {
				return fmt.Errorf("%w: DRAWING_TRANSFORM_CONFLICT", ErrValidation)
			}
		}
	}
	v.Entities = m.Entities
	return checkFiniteDrawingSupports(m, shapes)
}

func sameDrawingGeometry(a, b DrawingEntity) bool {
	const tol = 1e-6
	near := func(p, q *SketchPoint2) bool {
		if p == nil || q == nil {
			return p == q
		}
		return math.Hypot(p.X-q.X, p.Y-q.Y) <= tol
	}
	if a.Kind != b.Kind || !near(a.Point, b.Point) || !near(a.Center, b.Center) || !near(a.Start, b.Start) || !near(a.End, b.End) || math.Abs(a.Radius-b.Radius) > tol {
		return false
	}
	if a.Kind == "ARC" {
		for _, role := range []string{"ARC_START", "ARC_END"} {
			if !near(anchorPoint(a, role), anchorPoint(b, role)) {
				return false
			}
		}
	}
	return true
}

// PlaneGCS incidence uses the underlying line or circle. The drawing
// command promises the visible finite interval, including its endpoints.
func checkFiniteDrawingSupports(m DrawingModel, shapes map[string]DrawingEntity) error {
	find := drawingInputs(m.Entities, shapes)
	for _, c := range m.Constraints {
		if c.Detached || c.Kind != "POINT_ON_OBJECT" {
			continue
		}
		a, b := c.References[0], c.References[1]
		local, curve := find(a.EntityID), find(b.EntityID)
		var point *SketchPoint2
		switch a.SubElement {
		case "POINT":
			point = local.Point
		case "CENTER":
			point = local.Center
		case "START":
			point = local.Start
		case "END":
			point = local.End
		}
		if point == nil {
			return fmt.Errorf("%w: invalid point role", ErrValidation)
		}
		const eps = 1e-6
		valid := false
		if curve.Kind == "LINE" {
			x, y := curve.End.X-curve.Start.X, curve.End.Y-curve.Start.Y
			length := math.Hypot(x, y)
			d := ((point.X-curve.Start.X)*x + (point.Y-curve.Start.Y)*y) / length
			valid = d >= -eps && d <= length+eps
		} else if curve.Center != nil {
			angle := math.Atan2(point.Y-curve.Center.Y, point.X-curve.Center.X)
			delta := math.Mod(angle-curve.StartAngle, 2*math.Pi)
			if delta < 0 {
				delta += 2 * math.Pi
			}
			valid = curve.Kind == "CIRCLE" || delta <= curve.EndAngle-curve.StartAngle+eps/curve.Radius || 2*math.Pi-delta <= eps/curve.Radius
		}
		if !valid {
			return fmt.Errorf("%w: DRAWING_OUTSIDE_SUPPORT", ErrValidation)
		}
	}
	return nil
}

// Ordinary edits may reposition or remove a detached annotation, but cannot
// manufacture a snapshot or silently convert it back into a live reference.
func preservesDetached(old, next DrawingModel) bool {
	if !preserveConstructions(old, next) {
		return false
	}
	priorConstraints := map[string]DrawingConstraint{}
	for _, c := range old.Constraints {
		priorConstraints[c.ID] = c
	}
	for _, c := range next.Constraints {
		if (priorConstraints[c.ID].Detached || c.Detached) && !reflect.DeepEqual(priorConstraints[c.ID], c) {
			return false
		}
	}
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
