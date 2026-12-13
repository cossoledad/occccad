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
