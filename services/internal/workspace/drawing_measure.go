package workspace

import (
	"fmt"
	"math"
)

// Both references are resolved in the sheet plane. For angles the
// order identifies the CCW sector modulo pi, independent of edge reversal.
func drawingMeasure(d DrawingDimension, a, b DrawingEntity) (DrawingEntity, error) {
	invalid := func() (DrawingEntity, error) {
		return DrawingEntity{}, fmt.Errorf("%w: DRAWING_DIMENSION_INVALID", ErrValidation)
	}
	if a.Kind == "" || d.SecondID == "" && (d.Anchor != "" || d.SecondAnchor != "") ||
		d.SecondID != "" && (b.Kind == "" || d.SecondID == d.EntityID && (d.Anchor == "" || d.SecondAnchor == "" || d.Anchor == d.SecondAnchor)) {
		return invalid()
	}
	for _, e := range []DrawingEntity{a, b} {
		if e.Kind == "LINE" && (e.Start == nil || e.End == nil || !(math.Hypot(e.Start.X-e.End.X, e.Start.Y-e.End.Y) > 1e-7)) {
			return invalid()
		}
	}
	var ok bool
	if a, ok = measurementInput(a, d.Anchor); !ok {
		return invalid()
	}
	if b, ok = measurementInput(b, d.SecondAnchor); !ok {
		return invalid()
	}
	center := func(e DrawingEntity) SketchPoint2 {
		if e.Point != nil {
			return *e.Point
		}
		return *e.Center
	}
	if d.SecondID == "" && (a.Kind == "CIRCLE" || a.Kind == "ARC") && (d.Kind == "DIAMETER" || d.Kind == "RADIUS") {
		return a, nil
	}
	dir := func(e DrawingEntity) SketchPoint2 {
		x, y := e.End.X-e.Start.X, e.End.Y-e.Start.Y
		l := math.Hypot(x, y)
		return SketchPoint2{x / l, y / l}
	}
	// Measure on the support, but start each extension at the closest
	// point on the finite segment. Do not overdraw the model edge.
	closest := func(e DrawingEntity) SketchPoint2 {
		u := dir(e)
		t := (d.Position.X-e.Start.X)*u.X + (d.Position.Y-e.Start.Y)*u.Y
		t = max(0, min(t, math.Hypot(e.End.X-e.Start.X, e.End.Y-e.Start.Y)))
		return SketchPoint2{e.Start.X + t*u.X, e.Start.Y + t*u.Y}
	}
	var extension *SketchPoint2
	var x, y SketchPoint2
	if d.SecondID == "" {
		if a.Kind != "LINE" || d.Kind != "LENGTH" && d.Kind != "X" && d.Kind != "Y" {
			return invalid()
		}
		x, y = *a.Start, *a.End
	} else if a.Kind != "LINE" && b.Kind != "LINE" {
		if d.Kind != "DISTANCE" && d.Kind != "X" && d.Kind != "Y" {
			return invalid()
		}
		x, y = center(a), center(b)
	} else {
		if a.Kind != "LINE" {
			a, b = b, a
		}
		u := dir(a)
		if b.Kind == "LINE" {
			v := dir(b)
			det := u.X*v.Y - u.Y*v.X
			if math.Abs(det) > 1e-8 {
				if d.Kind != "ANGLE" {
					return invalid()
				}
				t := ((b.Start.X-a.Start.X)*v.Y - (b.Start.Y-a.Start.Y)*v.X) / det
				vertex := SketchPoint2{a.Start.X + t*u.X, a.Start.Y + t*u.Y}
				if !validDrawingPoint(vertex) {
					return invalid()
				}
				start := math.Atan2(u.Y, u.X)
				sweep := math.Mod(math.Atan2(v.Y, v.X)-start+2*math.Pi, math.Pi)
				if math.Cos(math.Atan2(d.Position.Y-vertex.Y, d.Position.X-vertex.X)-start-sweep/2) < 0 {
					start += math.Pi
				}
				first, second := closest(a), closest(b)
				return DrawingEntity{Kind: "ANGLE", Center: &vertex, StartAngle: start, EndAngle: start + sweep, Start: &first, End: &second}, nil
			}
			x = closest(b)
		} else {
			x = center(b)
		}
		if d.Kind != "DISTANCE" {
			return invalid()
		}
		base := closest(a)
		extension = &base
		t := (x.X-a.Start.X)*u.X + (x.Y-a.Start.Y)*u.Y
		y = SketchPoint2{a.Start.X + u.X*t, a.Start.Y + u.Y*t}
	}
	original := y
	if extension != nil {
		original = *extension
	}
	switch d.Kind {
	case "X":
		y.Y = x.Y
	case "Y":
		y.X = x.X
	}
	if !(math.Hypot(x.X-y.X, x.Y-y.Y) > 1e-7) {
		return invalid()
	}
	return DrawingEntity{Kind: "LINE", Start: &x, End: &y, Point: &original}, nil
}

// A point operand resolves on sheet geometry with the source instance basis.
// A local sketch line has ordered ends. HLR may reverse an edge, so projected
// ends must use an explicit min/max branch instead.
func measurementInput(e DrawingEntity, role string) (DrawingEntity, bool) {
	if role == "" {
		return e, true
	}
	var p *SketchPoint2
	switch role {
	case "START", "END":
		if projected(e.ID) || e.Kind != "LINE" {
			return DrawingEntity{}, false
		}
		p = e.Start
		if role == "END" {
			p = e.End
		}
	case "QUAD_E", "QUAD_N", "QUAD_W", "QUAD_S":
		if (e.Kind != "CIRCLE" && e.Kind != "ARC") || e.Center == nil {
			return DrawingEntity{}, false
		}
		angle := map[string]float64{"QUAD_E": 0, "QUAD_N": math.Pi / 2, "QUAD_W": math.Pi, "QUAD_S": -math.Pi / 2}[role]
		angle += e.Basis
		if e.Kind == "ARC" {
			sweep := e.EndAngle - e.StartAngle
			delta := math.Mod(math.Copysign(1, sweep)*(angle-e.StartAngle), 2*math.Pi)
			if delta < 0 {
				delta += 2 * math.Pi
			}
			if delta > math.Abs(sweep)+1e-9 && 2*math.Pi-delta > 1e-9 {
				return DrawingEntity{}, false
			}
		}
		p = &SketchPoint2{e.Center.X + e.Radius*math.Cos(angle), e.Center.Y + e.Radius*math.Sin(angle)}
	default:
		p = anchorPoint(e, role)
	}
	if p == nil || !validDrawingPoint(*p) {
		return DrawingEntity{}, false
	}
	return DrawingEntity{ID: e.ID, Kind: "POINT", Point: p}, true
}

func drawingInputs(entities []DrawingEntity, supports map[string]DrawingEntity) func(string) DrawingEntity {
	local := map[string]DrawingEntity{}
	for _, e := range entities {
		local[e.ID] = e
	}
	return func(id string) DrawingEntity {
		if e, ok := local[id]; ok {
			return e
		}
		return supports[id]
	}
}

func checkDrawingDimensions(dims []DrawingDimension, entities []DrawingEntity, supports map[string]DrawingEntity) error {
	if len(dims) == 0 {
		return nil
	}
	find := drawingInputs(entities, supports)
	for _, d := range dims {
		if len(d.Frozen) > 0 {
			continue
		}
		if supports == nil && (projected(d.EntityID) || projected(d.SecondID)) {
			continue
		}
		if _, err := drawingMeasure(d, find(d.EntityID), find(d.SecondID)); err != nil {
			return err
		}
	}
	return nil
}
