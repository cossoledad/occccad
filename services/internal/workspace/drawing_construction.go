package workspace

import (
	"fmt"
	"math"
	"reflect"
)

type DrawingInput struct {
	EntityID string        `json:"entityId,omitempty"`
	Role     string        `json:"role,omitempty"`
	Point    *SketchPoint2 `json:"point,omitempty"`
}

type DrawingConstruction struct {
	Kind      string         `json:"kind"`
	Inputs    []DrawingInput `json:"inputs"`
	Alternate bool           `json:"alternate,omitempty"`
	Rotation  float64        `json:"rotation,omitempty"`
	// Paper millimetres of additional reach. Never change a measured span.
	Arms     [4]float64 `json:"arms"`
	Radius   float64    `json:"radius,omitempty"`
	Detached bool       `json:"detached,omitempty"`
	ViewID   string     `json:"viewId,omitempty"`
	Scale    float64    `json:"scale,omitempty"`
	ISO      bool       `json:"iso,omitempty"`
}

func (c DrawingConstruction) valid() bool {
	n := map[string]int{"axis": 2, "bisector": 2, "pitch3": 3, "pitch2": 2, "mark": 1, "sharp": 2}[c.Kind]
	if n == 0 || len(c.Inputs) != n || math.Abs(c.Rotation) > 2*math.Pi {
		return false
	}
	for _, a := range c.Arms {
		if a < 0 || a > 1000 {
			return false
		}
	}
	for _, r := range c.Inputs {
		if (r.Point != nil) == (r.EntityID != "") || r.Point != nil && (!validDrawingPoint(*r.Point) || r.Role != "") {
			return false
		}
	}
	return true
}

func constructionAdd(p, q SketchPoint2, t float64) SketchPoint2 {
	return SketchPoint2{p.X + t*q.X, p.Y + t*q.Y}
}
func drawingVector(a, b SketchPoint2) SketchPoint2 { return SketchPoint2{b.X - a.X, b.Y - a.Y} }
func drawDot(a, b SketchPoint2) float64            { return a.X*b.X + a.Y*b.Y }
func drawCross(a, b SketchPoint2) float64          { return a.X*b.Y - a.Y*b.X }
func drawLength(a SketchPoint2) float64            { return math.Hypot(a.X, a.Y) }
func drawDir(a SketchPoint2) SketchPoint2          { n := drawLength(a); return SketchPoint2{a.X / n, a.Y / n} }

func makeConstruction(e DrawingEntity, inputs []DrawingEntity) (DrawingEntity, bool) {
	c := e.Construction
	out := DrawingEntity{ID: e.ID, LayerID: e.LayerID, Construction: c}
	fail := func() (DrawingEntity, bool) { return e, false }
	var ps []SketchPoint2
	var owner string
	c.Scale, c.ISO, c.Radius = 0, false, 0
	for i, r := range c.Inputs {
		a := inputs[i]
		v := ""
		if projected(a.ID) {
			v, _ = supportParts(a.ID)
			c.Scale, c.ISO = a.SourceScale, a.Isometric
		} else if a.Construction != nil {
			v = a.Construction.ViewID
			if a.Construction.Scale != 0 {
				c.Scale, c.ISO = a.Construction.Scale, a.Construction.ISO
			}
		}
		if i == 0 {
			owner = v
		} else if owner != v {
			owner = ""
		}
		if r.Point != nil {
			ps = append(ps, *r.Point)
			continue
		}
		if c.Kind == "sharp" || c.Kind == "bisector" || c.Kind == "mark" {
			if r.Role != "" {
				return fail()
			}
			continue
		}
		p, ok := measurementInput(a, r.Role)
		if !ok || p.Point == nil {
			return fail()
		}
		ps = append(ps, *p.Point)
	}
	c.ViewID = owner
	if owner == "" && c.Scale != 0 {
		c.Scale = -1
		c.ISO = false
	}
	line := func(a, b SketchPoint2) (DrawingEntity, bool) {
		out.Kind, out.Start, out.End = "LINE", &a, &b
		return out, validDrawingPoint(a) && validDrawingPoint(b) && drawLength(drawingVector(a, b)) > 1e-7
	}
	point := func(a SketchPoint2) (DrawingEntity, bool) {
		out.Kind, out.Point = "POINT", &a
		return out, validDrawingPoint(a)
	}
	a := inputs[0]
	switch c.Kind {
	case "axis":
		return line(ps[0], ps[1])
	case "mark":
		if a.Center == nil {
			return fail()
		}
		c.Radius = a.Radius
		return point(*a.Center)
	case "pitch2", "pitch3":
		center := ps[0]
		if len(ps) == 3 {
			u, v := drawingVector(ps[0], ps[1]), drawingVector(ps[0], ps[2])
			det := drawCross(u, v)
			if math.Abs(det) <= 1e-8*drawLength(u)*drawLength(v) {
				return fail()
			}
			s, t := drawDot(u, u)/(2*det), drawDot(v, v)/(2*det)
			center.X += s*v.Y - t*u.Y
			center.Y += t*u.X - s*v.X
		}
		out.Kind, out.Center, out.Radius = "CIRCLE", &center, drawLength(drawingVector(center, ps[1]))
		return out, validDrawingPoint(center) && out.Radius > 1e-7 && out.Radius <= 1e7
	case "bisector", "sharp":
		b := inputs[1]
		if a.ID == b.ID {
			return fail()
		}
		if a.Center != nil && b.Center != nil && c.Kind == "bisector" {
			if drawLength(drawingVector(*a.Center, *b.Center)) > 1e-7 || math.Abs(a.Radius-b.Radius) < 1e-7 {
				return fail()
			}
			out.Kind, out.Center, out.Radius = a.Kind, a.Center, (a.Radius+b.Radius)/2
			out.StartAngle, out.EndAngle = a.StartAngle, a.EndAngle
			return out, true
		}
		if a.Kind != "LINE" || b.Kind != "LINE" {
			return fail()
		}
		u, v := drawDir(drawingVector(*a.Start, *a.End)), drawDir(drawingVector(*b.Start, *b.End))
		det := drawCross(u, v)
		delta := drawingVector(*a.Start, *b.Start)
		if c.Kind == "sharp" {
			if math.Abs(det) < 1e-7 {
				return fail()
			}
			return point(constructionAdd(*a.Start, u, drawCross(delta, v)/det))
		}
		// The bisector passes through the midpoint of the two normal projections
		// onto parallel edges. Intersecting edges use the selected signed branch.
		base := *a.Start
		if math.Abs(det) < 1e-8 {
			if math.Abs(drawCross(delta, u)) < 1e-7 {
				return fail()
			}
			base = constructionAdd(base, delta, .5)
		} else {
			base = constructionAdd(base, u, drawCross(delta, v)/det)
			sign := 1.
			if c.Alternate {
				sign = -1
			}
			u = drawDir(constructionAdd(u, v, sign))
		}
		lo, hi := math.Inf(1), math.Inf(-1)
		for _, p := range []*SketchPoint2{a.Start, a.End, b.Start, b.End} {
			t := drawDot(drawingVector(base, *p), u)
			lo = min(lo, t)
			hi = max(hi, t)
		}
		return line(constructionAdd(base, u, lo), constructionAdd(base, u, hi))
	}
	return fail()
}

// Resolve only after the solver. A construction can feed another construction
// or dimension, never a driving equation on one of its own ancestors.
func (m *DrawingModel) rebuildConstructions(before DrawingModel, shapes map[string]DrawingEntity, allowDetach bool) ([]DrawingIssue, error) {
	local := map[string]*DrawingEntity{}
	prior := drawingInputs(before.Entities, nil)
	for i := range m.Entities {
		e := &m.Entities[i]
		local[e.ID] = e
	}
	var issues []DrawingIssue
	state := map[string]int{}
	var visit func(*DrawingEntity, int) error
	invalid := fmt.Errorf("%w: DRAWING_CONSTRUCTION_INVALID", ErrValidation)
	visit = func(e *DrawingEntity, depth int) error {
		if e.Construction == nil || state[e.ID] == 2 {
			return nil
		}
		if depth > 64 || state[e.ID] == 1 || !e.Construction.valid() {
			return invalid
		}
		state[e.ID] = 1
		definition := *e.Construction
		e.Construction = &definition
		c := e.Construction
		values := make([]DrawingEntity, len(c.Inputs))
		ok := !c.Detached
		for i, r := range c.Inputs {
			if r.Point != nil {
				continue
			}
			a := shapes[r.EntityID]
			if other := local[r.EntityID]; other != nil {
				if err := visit(other, depth+1); err != nil {
					return err
				}
				a = *other
			}
			if a.ID == "" || a.Construction != nil && a.Construction.Detached {
				ok = false
			}
			values[i] = a
		}
		old := prior(e.ID)
		if ok {
			var next DrawingEntity
			next, ok = makeConstruction(*e, values)
			if ok {
				*e = next
			}
		}
		if !ok {
			if old.Construction == nil || (!allowDetach && !old.Construction.Detached) {
				return invalid
			}
			if !old.Construction.Detached {
				issues = append(issues, DrawingIssue{Kind: c.Kind, SupportID: e.ID, Reason: "CONSTRUCTION_INVALID"})
			}
			frozen := *old.Construction
			frozen.Detached = true
			*e = old
			e.Construction = &frozen
		}
		state[e.ID] = 2
		return nil
	}
	for i := range m.Entities {
		if err := visit(&m.Entities[i], 0); err != nil {
			return nil, err
		}
	}
	return issues, nil
}

func preserveConstructions(old, next DrawingModel) bool {
	prior := drawingInputs(old.Entities, nil)
	for _, e := range next.Entities {
		a := prior(e.ID)
		if (a.Construction != nil && a.Construction.Detached || e.Construction != nil && e.Construction.Detached) && !reflect.DeepEqual(a, e) {
			return false
		}
	}
	return true
}
func constructionInk(e DrawingEntity, scale float64) []DrawingEntity {
	c := e.Construction
	segment := func(a, b SketchPoint2) DrawingEntity { return DrawingEntity{Kind: "LINE", Start: &a, End: &b} }
	switch e.Kind {
	case "POINT":
		var result []DrawingEntity
		for i := 0; i < 2; i++ {
			angle := c.Rotation + float64(i)*math.Pi/2
			dir := SketchPoint2{math.Cos(angle), math.Sin(angle)}
			result = append(result, segment(constructionAdd(*e.Point, dir, -c.Radius-c.Arms[2*i]/scale), constructionAdd(*e.Point, dir, c.Radius+c.Arms[2*i+1]/scale)))
		}
		return result
	case "LINE":
		dir := drawDir(drawingVector(*e.Start, *e.End))
		return []DrawingEntity{segment(constructionAdd(*e.Start, dir, -c.Arms[0]/scale), constructionAdd(*e.End, dir, c.Arms[1]/scale))}
	}
	return []DrawingEntity{e}
}
