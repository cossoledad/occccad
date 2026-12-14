package workspace

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"regexp"
	"strings"

	"github.com/occccad/occccad/internal/modelcore"
)

// Drawing is an independent planar definition. All lengths are mm; angles
// are radians. Sheet.Center is the model point placed at the page center.
type DrawingBook struct {
	Sheets []DrawingModel `json:"sheets"`
}
type DrawingModel struct {
	ID               string              `json:"id"`
	Name             string              `json:"name"`
	ProjectionLayers []DrawingLayer      `json:"projectionLayers,omitempty"`
	Views            []DrawingView       `json:"views,omitempty"`
	SchemaVersion    int                 `json:"schemaVersion"`
	Sheet            DrawingSheet        `json:"sheet"`
	Layers           []DrawingLayer      `json:"layers"`
	Entities         []DrawingEntity     `json:"entities"`
	Dimensions       []DrawingDimension  `json:"dimensions"`
	Constraints      []DrawingConstraint `json:"constraints"`
}
type DrawingNote struct {
	ScaleFor string       `json:"scaleFor,omitempty"`
	Align    string       `json:"align,omitempty"`
	ID       string       `json:"id"`
	Position SketchPoint2 `json:"position"`
	Text     string       `json:"text"`
	Height   float64      `json:"height"`
}
type DrawingSheet struct {
	Fields        map[string]string `json:"fields,omitempty"`
	Omit          []string          `json:"omit,omitempty"`
	number, total int
	NoFrame       bool          `json:"noFrame,omitempty"`
	Title         string        `json:"title,omitempty"`
	Notes         []DrawingNote `json:"notes,omitempty"`
	Format        string        `json:"format"`
	Portrait      bool          `json:"portrait"`
	Scale         float64       `json:"scale"`
	Center        SketchPoint2  `json:"center"`
}
type DrawingLayer struct {
	ID     string  `json:"id"`
	Name   string  `json:"name"`
	Color  string  `json:"color"`
	Width  float64 `json:"width"`
	Dashed bool    `json:"dashed"`
	Hidden bool    `json:"hidden"`
	Locked bool    `json:"locked"`
	NoSnap bool    `json:"noSnap"`
}
type DrawingEntity struct {
	ID         string        `json:"id"`
	LayerID    string        `json:"layerId"`
	Kind       string        `json:"kind"`
	Start      *SketchPoint2 `json:"start,omitempty"`
	End        *SketchPoint2 `json:"end,omitempty"`
	Center     *SketchPoint2 `json:"center,omitempty"`
	Point      *SketchPoint2 `json:"point,omitempty"`
	Radius     float64       `json:"radius,omitempty"`
	StartAngle float64       `json:"startAngle"`
	EndAngle   float64       `json:"endAngle"`
}
type DrawingDimension struct {
	// Detached inputs are editor-only snapshots, never live geometry or printable dimensions.
	Frozen       []DrawingEntity `json:"frozen,omitempty"`
	SecondID     string          `json:"secondId,omitempty"`
	Anchor       string          `json:"anchor,omitempty"`
	SecondAnchor string          `json:"secondAnchor,omitempty"`
	ID           string          `json:"id"`
	LayerID      string          `json:"layerId"`
	EntityID     string          `json:"entityId"`
	Kind         string          `json:"kind"`
	Position     SketchPoint2    `json:"position"`
}
type DrawingConstraint struct {
	ID         string             `json:"id"`
	Kind       string             `json:"kind"`
	References []DrawingReference `json:"references"`
	Value      *float64           `json:"value,omitempty"`
}
type DrawingReference struct {
	EntityID   string `json:"entityId"`
	SubElement string `json:"subElement"`
}

// Projection ink is a locked underlay. It can never own editable entities.
func (m DrawingModel) projectionLayers() []DrawingLayer {
	if len(m.ProjectionLayers) > 0 {
		return m.ProjectionLayers
	}
	return []DrawingLayer{
		{ID: "projection-hidden", Name: "投影虚线", Color: "#63788e", Width: .25, Dashed: true, Locked: true},
		{ID: "projection-visible", Name: "投影轮廓", Color: "#20364c", Width: .5, Locked: true},
	}
}

func newDrawing() DrawingModel {
	return DrawingModel{ID: "sheet-main", Name: "图页 1", SchemaVersion: 1, Sheet: DrawingSheet{Format: "A4", Scale: 1},
		Layers:   []DrawingLayer{{ID: "outline", Name: "轮廓线", Color: "#20364c", Width: .5}, {ID: "detail", Name: "细实线", Color: "#18699b", Width: .25}, {ID: "hidden", Name: "虚线", Color: "#63788e", Width: .25, Dashed: true}, {ID: "annotation", Name: "标注", Color: "#076f63", Width: .25}},
		Entities: []DrawingEntity{}, Dimensions: []DrawingDimension{}, Constraints: []DrawingConstraint{}}
}

var drawingID = regexp.MustCompile("^[A-Za-z0-9_-]{1,100}$")
var drawingColor = regexp.MustCompile("^#[0-9a-fA-F]{6}$")

func validDrawingPoint(p SketchPoint2) bool { return math.Abs(p.X) <= 1e7 && math.Abs(p.Y) <= 1e7 }
func (m DrawingModel) planarInput() (SketchFeature, error) {
	var empty SketchFeature
	invalid := func(reason string) (SketchFeature, error) {
		return empty, fmt.Errorf("%w: drawing %s", ErrValidation, reason)
	}
	if err := m.validateViews(); err != nil {
		return empty, err
	}
	if m.SchemaVersion != 1 || len(m.Layers) < 1 || len(m.Layers) > 128 || len(m.Entities) > 10000 || len(m.Dimensions) > 5000 || len(m.Constraints) > 512 || m.Entities == nil || m.Constraints == nil || m.Dimensions == nil {
		return invalid("definition or size")
	}
	switch m.Sheet.Format {
	case "A0", "A1", "A2", "A3", "A4":
	default:
		return invalid("paper format")
	}
	if !(m.Sheet.Scale >= .001 && m.Sheet.Scale <= 1000) || !validDrawingPoint(m.Sheet.Center) {
		return invalid("sheet scale or center")
	}
	ids := map[string]bool{}
	claim := func(id string) bool {
		if !drawingID.MatchString(id) || ids[id] {
			return false
		}
		ids[id] = true
		return true
	}
	if len(m.Sheet.Omit) > 256 || len(m.Sheet.Fields) > 16 {
		return invalid("frame")
	}
	for _, key := range m.Sheet.Omit {
		if !drawingID.MatchString(key) {
			return invalid("frame key")
		}
	}
	for key, value := range m.Sheet.Fields {
		limit, ok := titleFieldLimits[key]
		if !ok || !validPaperText(value, limit) {
			return invalid("title field")
		}
	}
	if len(m.Sheet.Notes) > 500 || !validPaperText(m.Sheet.Title, 40) {
		return invalid("title or note count")
	}
	for _, n := range m.Sheet.Notes {
		if n.ScaleFor != "" && !drawingID.MatchString(n.ScaleFor) {
			return invalid("scale note")
		}
		if (n.Align != "" && n.Align != "left" && n.Align != "center" && n.Align != "right") || !claim(n.ID) || !validDrawingPoint(n.Position) || !(n.Height >= 1 && n.Height <= 50) || strings.TrimSpace(n.Text) == "" || !validPaperText(n.Text, 200) {
			return invalid("paper note")
		}
	}
	layers := map[string]bool{}
	names := map[string]bool{}
	defaults := DrawingModel{}.projectionLayers()
	if len(m.ProjectionLayers) != 0 && len(m.ProjectionLayers) != len(defaults) {
		return invalid("projection layers")
	}
	byID := map[string]DrawingLayer{}
	for _, l := range defaults {
		byID[l.ID] = l
	}
	for _, l := range m.projectionLayers() {
		base := byID[l.ID]
		if !claim(l.ID) || l.ID != base.ID || l.Name != base.Name || l.Dashed != base.Dashed || !l.Locked || !drawingColor.MatchString(l.Color) || !(l.Width >= .05 && l.Width <= 3) {
			return invalid("projection layer")
		}
		names[l.Name] = true
	}
	for _, l := range m.Layers {
		name := strings.ToLower(strings.TrimSpace(l.Name))
		if !claim(l.ID) || name == "" || len(name) > 128 || names[name] || !drawingColor.MatchString(l.Color) || !(l.Width >= .05 && l.Width <= 3) {
			return invalid("layer")
		}
		names[name] = true
		layers[l.ID] = true
	}
	sketch := SketchFeature{SchemaVersion: SketchSchemaVersion}
	kinds := map[string]string{}

	for _, e := range m.Entities {
		if !claim(e.ID) || !layers[e.LayerID] {
			return invalid("entity identity or layer")
		}

		if (e.Point != nil) != (e.Kind == "POINT") || (e.Start != nil) != (e.Kind == "LINE") || (e.End != nil) != (e.Kind == "LINE") || (e.Center != nil) != (e.Kind == "ARC" || e.Kind == "CIRCLE") {
			return invalid("entity geometry")
		}
		for _, p := range []*SketchPoint2{e.Start, e.End, e.Center, e.Point} {
			if p != nil && !validDrawingPoint(*p) {
				return invalid("coordinate outside drawing range")
			}
		}
		switch e.Kind {
		case "POINT", "LINE", "CIRCLE", "ARC":
		default:
			return invalid("entity kind")
		}
		if e.Radius > 1e7 || e.Center == nil && e.Radius != 0 || e.Kind != "ARC" && (e.StartAngle != 0 || e.EndAngle != 0) || math.Abs(e.StartAngle) > 1e4 {
			return invalid("curve parameters")
		}
		kinds[e.ID] = e.Kind
		sketch.Entities = append(sketch.Entities, SketchEntity{ID: e.ID, Kind: e.Kind, Role: "PROFILE", Point: e.Point, Start: e.Start, End: e.End, Center: e.Center, Radius: e.Radius, StartAngle: e.StartAngle, EndAngle: e.EndAngle})
	}
	for _, d := range m.Dimensions {
		if len(d.Frozen) > 0 || !claim(d.ID) || !layers[d.LayerID] || !validDrawingPoint(d.Position) {
			return invalid("dimension identity or placement")
		}
	}
	if err := checkDrawingDimensions(m.Dimensions, m.Entities, nil); err != nil {
		return empty, err
	}
	for _, c := range m.Constraints {
		if !claim(c.ID) || len(c.References) > 2 {
			return invalid("constraint identity or references")
		}
		sc := SketchConstraint{ID: c.ID, Kind: c.Kind}
		switch c.Kind {
		case "HORIZONTAL", "VERTICAL", "COINCIDENT", "PARALLEL", "PERPENDICULAR", "EQUAL", "CONCENTRIC", "TANGENT", "FIXED":
			if c.Value != nil {
				return invalid("unexpected constraint value")
			}
		case "LENGTH", "RADIUS", "DIAMETER":
			if c.Value == nil || !(*c.Value > 0 && *c.Value <= 1e7) {
				return invalid("driving dimension")
			}
			sc.ParameterID = c.ID
			sc.Unit = "mm"
			sc.Value = c.Value
		default:
			return invalid("constraint kind")
		}
		for _, r := range c.References {
			if kinds[r.EntityID] == "" {
				return invalid("missing constraint geometry")
			}
			sc.References = append(sc.References, SketchGeometryRef{Target: "ENTITY", EntityID: r.EntityID, SubElement: r.SubElement})
		}
		sketch.Constraints = append(sketch.Constraints, sc)
	}
	if err := validateSketch(sketch); err != nil {
		return empty, err
	}
	return sketch, nil
}

// Only send constrained entities to PlaneGCS. Paper, dimensions and other
// unconstrained geometry must never be changed by numerical round trips.
func (m *DrawingModel) solve(ctx context.Context, s *Service, requestID string, involved map[string]bool, pins ...SketchConstraint) error {
	input, err := m.planarInput()
	if err != nil || len(input.Constraints) == 0 {
		return err
	}
	// FIXED already holds the orientation of a line. Keep its original
	// alignment in the definition so unfixing restores the design intent,
	// but don't submit a second equation for an already satisfied axis.
	fixedLines := map[string]SketchEntity{}
	for _, c := range input.Constraints {
		if c.Kind == "FIXED" {
			fixedLines[c.References[0].EntityID] = SketchEntity{}
		}
	}
	for _, e := range input.Entities {
		if _, fixed := fixedLines[e.ID]; fixed && e.Kind == "LINE" {
			fixedLines[e.ID] = e
		}
	}
	input.Constraints = append(input.Constraints, pins...)
	relations := input.Constraints[:0]
	for _, c := range input.Constraints {
		id := c.References[0].EntityID
		if e := fixedLines[id]; e.Kind == "LINE" && len(c.References) == 1 {
			const axisToleranceMM = 1e-9
			if c.Kind == "HORIZONTAL" && math.Abs(e.Start.Y-e.End.Y) <= axisToleranceMM || c.Kind == "VERTICAL" && math.Abs(e.Start.X-e.End.X) <= axisToleranceMM {
				continue
			}
		}
		if involved[id] {
			relations = append(relations, c)
		}
	}
	input.Constraints = relations
	active := input.Entities[:0]
	for _, e := range input.Entities {
		if involved[e.ID] {
			active = append(active, e)
		}
	}
	input.Entities = active
	if err = s.solvePlanarGeometry(ctx, requestID, "drawing", &input, nil); err != nil {
		return err
	}
	if input.Solve.DefinitionStatus == "UNRESOLVED" || input.Solve.Status == "REDUNDANT" {
		return fmt.Errorf("%w: drawing constraints %s", ErrValidation, input.Solve.Status)
	}
	solved := map[string]SketchEntity{}
	for _, e := range input.Entities {
		solved[e.ID] = e
	}
	for i := range m.Entities {
		e := &m.Entities[i]
		if result, ok := solved[e.ID]; ok {
			e.Point, e.Start, e.End, e.Center = result.Point, result.Start, result.End, result.Center
			e.Radius, e.StartAngle, e.EndAngle = result.Radius, result.StartAngle, result.EndAngle
		}
	}
	_, err = m.planarInput()
	return err
}

func checkDrawingLocks(old, next DrawingModel) error {
	locked := map[string]bool{}
	for _, l := range old.Layers {
		if l.Locked {
			locked[l.ID] = true
		}
	}
	// A retained FIXED relation holds the accepted geometry, even when a
	// candidate attempts to move it before the solver reads the new coordinates.
	fixed := map[string]bool{}
	for _, c := range old.Constraints {
		if c.Kind == "FIXED" {
			fixed[c.References[0].EntityID] = true
		}
	}
	if len(fixed) > 0 {
		original := map[string]DrawingEntity{}
		for _, e := range old.Entities {
			if fixed[e.ID] {
				original[e.ID] = e
			}
		}
		retained := map[string]bool{}
		for _, c := range next.Constraints {
			if c.Kind == "FIXED" {
				retained[c.References[0].EntityID] = true
			}
		}
		for _, e := range next.Entities {
			if fixed[e.ID] && retained[e.ID] {
				prev := original[e.ID]
				prev.LayerID = e.LayerID
				if !reflect.DeepEqual(prev, e) {
					return fmt.Errorf("%w: drawing geometry fixed", ErrValidation)
				}
			}
		}
	}
	if len(locked) == 0 {
		return nil
	}
	content := func(m DrawingModel) map[string]any {
		entries := map[string]any{}
		for _, l := range m.Layers {
			if locked[l.ID] {
				entries[l.ID] = true
			}
		}
		for _, e := range m.Entities {
			if locked[e.LayerID] {
				entries[e.ID] = e
			}
		}
		for _, d := range m.Dimensions {
			if locked[d.LayerID] {
				entries[d.ID] = d
			}
		}
		for _, c := range m.Constraints {
			for _, r := range c.References {
				if entries[r.EntityID] != nil {
					entries[c.ID] = c
				}
			}
		}
		return entries
	}
	if !reflect.DeepEqual(content(old), content(next)) {
		return fmt.Errorf("%w: drawing layer locked", ErrValidation)
	}
	return nil
}

const typeEditDrawing = "occccad://drawing/edit"

var drawingAddress = modelcore.PropertyAddress{EntityID: "drawing", SlotID: "drawing.definition"}

type drawingDocument struct {
	Metadata DocumentMetadata `json:"metadata"`
	Drawing  DrawingBook      `json:"drawing"`
}

func applyDrawing(raw, payload json.RawMessage) (json.RawMessage, modelcore.ChangeSet, error) {
	var doc drawingDocument
	var next DrawingBook
	var changes modelcore.ChangeSet
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, changes, err
	}
	if err := json.Unmarshal(payload, &next); err != nil {
		return nil, changes, err
	}
	if err := next.validate(); err != nil {
		return nil, changes, err
	}
	for _, old := range doc.Drawing.Sheets {
		page := next.page(old.ID)
		if err := checkDrawingLocks(old, page); err != nil {
			return nil, changes, err
		}
		if err := checkViewLocks(old, page); err != nil {
			return nil, changes, err
		}
	}
	change, err := modelcore.NewChange(modelcore.ChangeUpdate, drawingAddress, doc.Drawing, next)
	if err != nil {
		return nil, changes, err
	}
	changes = modelcore.ChangeSet{Changes: []modelcore.ModelChange{change}, ImpactSeeds: []modelcore.DependencyKey{"drawing"}}
	doc.Drawing = next
	out, err := json.Marshal(doc)
	return out, changes, err
}

// Follow relation edges from changed geometry and new/edited constraints.
// Removing a relation relaxes an accepted solution. Unchanged components,
// layout and free entities need no solve or coordinate round trip.
func affectedDrawingGeometry(before, after DrawingModel) map[string]bool {
	if len(after.Constraints) == 0 {
		return nil
	}
	prev := map[string]DrawingConstraint{}
	for _, c := range before.Constraints {
		prev[c.ID] = c
	}
	links := map[string][]string{}
	var queue []string
	for _, c := range after.Constraints {
		a := c.References[0].EntityID
		for _, r := range c.References {
			links[a] = append(links[a], r.EntityID)
			links[r.EntityID] = append(links[r.EntityID], a)
		}
		if !reflect.DeepEqual(c, prev[c.ID]) {
			queue = append(queue, a)
		}
	}
	original := map[string]DrawingEntity{}
	for _, e := range before.Entities {
		if links[e.ID] != nil {
			original[e.ID] = e
		}
	}
	for _, e := range after.Entities {
		if links[e.ID] == nil {
			continue
		}
		old := original[e.ID]
		old.LayerID = e.LayerID
		if !reflect.DeepEqual(e, old) {
			queue = append(queue, e.ID)
		}
	}
	affected := map[string]bool{}
	for len(queue) > 0 {
		id := queue[0]
		queue = queue[1:]
		if !affected[id] {
			affected[id] = true
			queue = append(queue, links[id]...)
		}
	}
	return affected
}

const typeSetDrawingProperties = "occccad://drawing/properties/set"

func applyDrawingProperties(raw, payload json.RawMessage) (json.RawMessage, modelcore.ChangeSet, error) {
	var doc drawingDocument
	var req PropertyUpdateRequest
	var set modelcore.ChangeSet
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, set, err
	}
	if err := json.Unmarshal(payload, &req); err != nil {
		return nil, set, err
	}
	if len(req.Targets) != 1 || req.Targets[0].Kind != "DOCUMENT" || len(req.Appearance) > 0 || req.ClearFaceOverrides {
		return nil, set, fmt.Errorf("%w: unsupported drawing properties", ErrValidation)
	}
	next, err := patchDocumentMetadata(&doc.Metadata, req)
	if err != nil {
		return nil, set, err
	}
	if *next == doc.Metadata {
		return nil, set, fmt.Errorf("%w: properties have not changed", ErrValidation)
	}
	change, err := modelcore.NewChange(modelcore.ChangeUpdate, modelcore.PropertyAddress{EntityID: req.Targets[0].ID, SlotID: "document.metadata"}, doc.Metadata, *next)
	if err != nil {
		return nil, set, err
	}
	doc.Metadata = *next
	out, err := json.Marshal(doc)
	return out, modelcore.ChangeSet{Changes: []modelcore.ModelChange{change}, ImpactSeeds: []modelcore.DependencyKey{"drawing"}}, err
}
