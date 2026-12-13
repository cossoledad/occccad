package workspace

import (
	"math"
	"sort"
)

// Visibility is presentation only. Resolve supports against the unfiltered
// HLR intervals first: hiding one interval cannot make a split edge unique.
func visibleDrawingCurves(curves []ProjectionCurve) []ProjectionCurve {
	const tol = 1e-7 // projected mm
	type lineKey struct {
		vertical         bool
		slope, intercept float64
	}
	type span struct {
		lo, hi float64
		a, b   SketchPoint2
	}
	// Group by supporting line. Quantisation is only a lookup accelerator:
	// test every sample against the actual visible segment before discarding it.
	key := func(a, b SketchPoint2) (lineKey, float64, float64) {
		vertical := math.Abs(b.Y-a.Y) > math.Abs(b.X-a.X)
		if vertical {
			a.X, a.Y, b.X, b.Y = a.Y, a.X, b.Y, b.X
		}
		slope := (b.Y - a.Y) / (b.X - a.X)
		return lineKey{vertical, math.Round(slope * 1e10), math.Round((a.Y - a.X*slope) / tol)}, min(a.X, b.X), max(a.X, b.X)
	}
	type round struct {
		center             SketchPoint2
		radius, start, end float64
	}
	seen := map[round]bool{}
	lines := map[lineKey][]span{}
	for _, c := range curves {
		if c.Hidden {
			continue
		}
		if c.Kind == "LINE" {
			a, b := c.Points[0], c.Points[1]
			if a == b {
				continue
			}
			k, lo, hi := key(a, b)
			lines[k] = append(lines[k], span{lo, hi, a, b})
		} else if c.Center != nil {
			seen[round{*c.Center, c.Radius, c.StartAngle, c.EndAngle}] = true
		}
	}
	// Prefix maximum gives one containing interval in logarithmic time, even
	// when a single centreline contains thousands of disjoint visible edges.
	for _, spans := range lines {
		sort.Slice(spans, func(i, j int) bool { return spans[i].lo < spans[j].lo })
		for i := 1; i < len(spans); i++ {
			if prev := spans[i-1]; prev.hi > spans[i].hi {
				spans[i].hi, spans[i].a, spans[i].b = prev.hi, prev.a, prev.b
			}
		}
	}
	covered := func(points []SketchPoint2) bool {
		a, b := points[0], points[0]
		var far float64
		for _, p := range points {
			if d := math.Hypot(p.X-a.X, p.Y-a.Y); d > far {
				b, far = p, d
			}
		}
		if far < tol {
			return false
		}
		k, lo, hi := key(a, b)
		spans := lines[k]
		i := sort.Search(len(spans), func(i int) bool { return spans[i].lo > lo+tol })
		if i == 0 || spans[i-1].hi < hi-tol {
			return false
		}
		s := spans[i-1]
		dx, dy := s.b.X-s.a.X, s.b.Y-s.a.Y
		length := math.Hypot(dx, dy)
		for _, p := range points {
			x, y := p.X-s.a.X, p.Y-s.a.Y
			t := (x*dx + y*dy) / length
			if t < -tol || t > length+tol || math.Abs(x*dy-y*dx) > tol*length {
				return false
			}
		}
		return true
	}
	hidden := map[[2]SketchPoint2]bool{}
	result := curves[:0]
	for _, c := range curves {
		if c.Hidden {
			if c.Center != nil {
				r := round{*c.Center, c.Radius, c.StartAngle, c.EndAngle}
				if seen[r] {
					continue
				}
				seen[r] = true
			} else {
				if covered(c.Points) {
					continue
				}
				if c.Kind == "LINE" {
					a, b := c.Points[0], c.Points[1]
					if hidden[[2]SketchPoint2{a, b}] || hidden[[2]SketchPoint2{b, a}] {
						continue
					}
					hidden[[2]SketchPoint2{a, b}] = true
				}
			}
		}
		result = append(result, c)
	}
	clear(curves[len(result):])
	return result
}

// HLR splits an edge-on rim at its seam. Join touching visible spans of
// the same source before removing the covered rear half. The caller counts
// original intervals, so merging ink cannot authorize a new support.
func joinProjectedRims(curves []ProjectionCurve) []ProjectionCurve {
	groups := map[string][]int{}
	for i, c := range curves {
		if c.Kind == "LINE" && !c.Hidden && c.SupportID != "" {
			groups[c.SupportID] = append(groups[c.SupportID], i)
		}
	}
	const tol = 1e-7
	for _, indices := range groups {
		if len(indices) < 2 {
			continue
		}
		p := curves[indices[0]].Points
		a, b := p[0], p[1]
		length := math.Hypot(b.X-a.X, b.Y-a.Y)
		if length <= tol {
			continue
		}
		u, v := (b.X-a.X)/length, (b.Y-a.Y)/length
		along := func(x SketchPoint2) float64 { return (x.X-a.X)*u + (x.Y-a.Y)*v }
		for _, i := range indices {
			pts := curves[i].Points
			if along(pts[0]) > along(pts[1]) {
				pts[0], pts[1] = pts[1], pts[0]
			}
		}
		sort.Slice(indices, func(i, j int) bool { return along(curves[indices[i]].Points[0]) < along(curves[indices[j]].Points[0]) })
		current := curves[indices[0]].Points
		for _, i := range indices[1:] {
			pts := curves[i].Points
			if math.Hypot(current[1].X-pts[0].X, current[1].Y-pts[0].Y) <= tol && math.Abs((pts[1].X-a.X)*v-(pts[1].Y-a.Y)*u) <= tol {
				current[1] = pts[1]
				curves[i].Kind = ""
			} else {
				current = pts
			}
		}
	}
	result := curves[:0]
	for _, c := range curves {
		if c.Kind != "" {
			result = append(result, c)
		}
	}
	clear(curves[len(result):])
	return result
}
