package workspace

import (
	"math"
	"sort"
)

// HLR emits BOTH hidden and visible analytic intervals. Reconstruct a finite
// domain only inside one named edge (or one named cylinder/side). Never fit a
// support to sampled ink or bridge gaps between disconnected trims.
func projectionDomain(parts []ProjectionCurve) (ProjectionCurve, bool) {
	const tol = 1e-7 // kernel projected millimetres
	c := parts[0]
	if len(parts) == 1 {
		return c, true
	}
	type span struct{ lo, hi float64 }
	var ranges []span
	var at func(float64) SketchPoint2
	const tau = 2 * math.Pi
	eps := tol
	switch c.Kind {
	case "LINE":
		a, b := c.Points[0], c.Points[1]
		length := math.Hypot(b.X-a.X, b.Y-a.Y)
		if length < tol {
			return c, false
		}
		u, v := (b.X-a.X)/length, (b.Y-a.Y)/length
		at = func(t float64) SketchPoint2 { return SketchPoint2{X: a.X + t*u, Y: a.Y + t*v} }
		for _, p := range parts {
			if p.Kind != "LINE" || len(p.Points) != 2 {
				return c, false
			}
			var t [2]float64
			for i, x := range p.Points {
				dx, dy := x.X-a.X, x.Y-a.Y
				if math.Abs(dx*v-dy*u) > tol {
					return c, false
				}
				t[i] = dx*u + dy*v
			}
			ranges = append(ranges, span{min(t[0], t[1]), max(t[0], t[1])})
		}
	case "ARC", "CIRCLE":
		if c.Center == nil || c.Radius < tol {
			return c, false
		}
		eps = min(1e-11, tol/c.Radius)
		for _, p := range parts {
			if p.Center == nil || math.Hypot(p.Center.X-c.Center.X, p.Center.Y-c.Center.Y) > tol || math.Abs(p.Radius-c.Radius) > tol {
				return c, false
			}
			if p.Kind == "CIRCLE" {
				ranges = append(ranges, span{0, tau})
				continue
			}
			if p.Kind != "ARC" || p.EndAngle <= p.StartAngle || p.EndAngle-p.StartAngle > tau {
				return c, false
			}
			a := math.Mod(p.StartAngle+tau, tau)
			b := a + (p.EndAngle - p.StartAngle)
			ranges = append(ranges, span{a, min(b, tau)})
			if b > tau {
				ranges = append(ranges, span{0, b - tau})
			}
		}
	default:
		return c, false
	}
	sort.Slice(ranges, func(i, j int) bool { return ranges[i].lo < ranges[j].lo })
	merged := ranges[:0]
	for _, r := range ranges {
		if n := len(merged); n > 0 && r.lo <= merged[n-1].hi+eps {
			merged[n-1].hi = max(merged[n-1].hi, r.hi)
		} else {
			merged = append(merged, r)
		}
	}
	r := merged[0]
	if at != nil {
		if len(merged) != 1 {
			return c, false
		}
		c.Points = []SketchPoint2{at(r.lo), at(r.hi)}
	} else {
		if len(merged) == 2 && r.lo <= eps && merged[1].hi >= tau-eps {
			r = span{merged[1].lo, r.hi + tau}
		} else if len(merged) != 1 {
			return c, false
		}
		c.Kind, c.StartAngle, c.EndAngle = "ARC", r.lo, r.hi
		if r.hi-r.lo >= tau-eps {
			c.Kind, c.StartAngle, c.EndAngle = "CIRCLE", 0, 0
		}
	}
	return c, true
}

func (p *PartProjection) resolveDomains() {
	groups := map[string][]ProjectionCurve{}
	var order []string
	for _, c := range p.Curves {
		if id := c.SupportID; id != "" {
			if len(groups[id]) == 0 {
				order = append(order, id)
			}
			groups[id] = append(groups[id], c)
		}
	}
	for _, id := range order {
		if c, ok := projectionDomain(groups[id]); ok {
			p.shapes[id] = c.entity()
			p.Supports = append(p.Supports, c)
		}
	}
	for i, c := range p.Curves {
		if _, ok := p.shapes[c.SupportID]; !ok {
			p.Curves[i].SupportID = ""
		}
	}
}

// Automated extraction needs a single unambiguous display witness per source.
func (p *PartProjection) measurementCurves() []ProjectionCurve {
	positions := map[string]int{}
	var out []ProjectionCurve
	for _, c := range p.Curves {
		id := c.SupportID
		if id == "" || c.Tangent {
			continue
		}
		if index, ok := positions[id]; ok {
			out[index].Hidden = out[index].Hidden && c.Hidden
			continue
		}
		positions[id] = len(out)
		if e, ok := p.shapes[id]; ok {
			c.Kind = e.Kind
			c.Radius = e.Radius
			c.Center = e.Center
			c.StartAngle = e.StartAngle
			c.EndAngle = e.EndAngle
			if e.Start != nil && e.End != nil {
				c.Points = []SketchPoint2{*e.Start, *e.End}
			}
		}
		out = append(out, c)
	}
	return out
}

// Visibility governs fresh picks and review, not whether the persisted edge
// still resolves. Include explicitly selectable coincident sources.
func (page DrawingModel) displayedSupports(projections map[string]*PartProjection) map[string]bool {
	visible := map[string]bool{}
	enabled := map[bool]bool{}
	for _, l := range page.projectionLayers() {
		enabled[l.Dashed] = !l.Hidden
	}
	for _, v := range page.Views {
		p := projections[v.Direction]
		if p == nil {
			continue
		}
		for _, c := range p.Curves {
			if c.Hidden && !v.ShowHidden || c.Tangent && !v.ShowTangent || !enabled[c.Hidden] {
				continue
			}
			if c.SupportID != "" {
				visible[supportKey(v.ID, c.SupportID)] = true
			}
			for _, id := range c.Candidates {
				visible[supportKey(v.ID, id)] = true
			}
		}
	}
	return visible
}

func sameProjectionDomain(c ProjectionCurve, e DrawingEntity) bool {
	if e.Kind != c.Kind {
		return false
	}
	if e.Kind == "LINE" {
		return *e.Start == c.Points[0] && *e.End == c.Points[1]
	}
	return *e.Center == *c.Center && e.Radius == c.Radius && e.StartAngle == c.StartAngle && e.EndAngle == c.EndAngle
}
