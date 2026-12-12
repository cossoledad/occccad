package workspace

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"math"
	"sort"

	"github.com/occccad/occccad/internal/geometry"
)

// Intersection parameters order edges in a frozen evaluation only. Stable
// identities use the two supports, transverse branch and directed endpoints.
type partitionCut struct {
	t     float64
	node  string
	point [2]float64
}
type partitionEdge struct {
	curve               geometry.ProfileCurve
	from, to            string
	direction, integral float64
	twin, next          int
	visited             bool
}

func partitionKey(kind string, parts ...string) string {
	b, _ := json.Marshal(parts)
	h := sha256.Sum256(b)
	return fmt.Sprintf("%s:%x", kind, h[:16])
}

func partitionDirection(c geometry.ProfileCurve, t float64) float64 {
	if c.Kind == "LINE" {
		return math.Atan2(c.End[1]-c.Start[1], c.End[0]-c.Start[0])
	}
	direction := t + math.Pi/2
	if c.Kind == "ELLIPSE" || c.Kind == "ELLIPTICAL_ARC" {
		direction = c.Rotation + math.Atan2(c.MinorRadius*math.Cos(t), -c.MajorRadius*math.Sin(t))
	}
	if (c.Kind == "ARC" || c.Kind == "ELLIPTICAL_ARC") && c.StartAngle > c.EndAngle {
		direction -= math.Pi
	}
	return math.Remainder(direction, 2*math.Pi)
}

func partitionBoundary(c geometry.ProfileCurve, atEnd bool) (string, partitionCut) {
	a, b := c.Start, c.End
	t, u := 0., math.Hypot(b[0]-a[0], b[1]-a[1])
	if c.Kind == "ARC" || c.Kind == "ELLIPTICAL_ARC" {
		t, u = c.StartAngle, c.EndAngle
		point := func(r float64) [2]float64 {
			if c.Kind == "ELLIPTICAL_ARC" {
				p := ellipsePoint(entityFromProfileCurve(c, SketchEntity{}), r)
				return [2]float64{p.X, p.Y}
			}
			return [2]float64{c.Center[0] + c.Radius*math.Cos(r), c.Center[1] + c.Radius*math.Sin(r)}
		}
		a, b = point(t), point(u)
	}
	if atEnd {
		return partitionKey("end", c.EntityID, "END"), partitionCut{t: u, point: b}
	}
	return partitionKey("end", c.EntityID, "START"), partitionCut{t: t, point: a}
}

// Integrate (x dy - y dx) analytically. The exterior has negative winding.
// No sampled display polylines participate in classification.
func partitionInterval(edges []partitionEdge, c geometry.ProfileCurve, a, b partitionCut) []partitionEdge {
	c.Reversed = false
	c.EntityID = partitionKey("profile-interval", c.EntityID, a.node, b.node)
	c.Start, c.End = a.point, b.point
	integral := a.point[0]*b.point[1] - a.point[1]*b.point[0]
	if c.Kind != "LINE" {
		scale := c.Radius * c.Radius
		if c.Kind == "ELLIPSE" || c.Kind == "ELLIPTICAL_ARC" {
			scale = c.MajorRadius * c.MinorRadius
			c.Kind = "ELLIPTICAL_ARC"
		} else {
			c.Kind = "ARC"
		}
		c.StartAngle, c.EndAngle = a.t, b.t
		integral = scale*(b.t-a.t) + c.Center[0]*(b.point[1]-a.point[1]) - c.Center[1]*(b.point[0]-a.point[0])
	}
	forward := partitionEdge{curve: c, from: a.node, to: b.node, direction: partitionDirection(c, a.t), integral: integral, twin: len(edges) + 1}
	c.Reversed = true
	reverse := partitionEdge{curve: c, from: b.node, to: a.node, direction: partitionDirection(c, b.t) + math.Pi, integral: -integral, twin: len(edges)}
	return append(edges, forward, reverse)
}

func partitionFaces(edges []partitionEdge) (cells, envelopes []geometry.ProfileLoop, err error) {
	outgoing := map[string][]int{}
	for i, e := range edges {
		outgoing[e.from] = append(outgoing[e.from], i)
	}
	for _, order := range outgoing {
		if len(order) != 2 && len(order) != 4 {
			return nil, nil, fmt.Errorf("ambiguous junction")
		}
		heading := func(i int) float64 { return math.Mod(edges[i].direction+8*math.Pi, 2*math.Pi) }
		sort.Slice(order, func(i, j int) bool { return heading(order[i]) < heading(order[j]) })
		// Walk the face to the left by taking the clockwise neighbor of the twin.
		for i, index := range order {
			edges[edges[index].twin].next = order[(i+len(order)-1)%len(order)]
		}
	}
	for start := range edges {
		if edges[start].visited {
			continue
		}
		area := 0.
		curves := []geometry.ProfileCurve{}
		i := start
		for !edges[i].visited {
			edges[i].visited = true
			area += edges[i].integral
			curves = append(curves, edges[i].curve)
			i = edges[i].next
		}
		if i != start || math.Abs(area) < profileTolerance*profileTolerance || len(curves) > 512 {
			return nil, nil, fmt.Errorf("invalid or excessive partition cycle")
		}
		loop := geometry.ProfileLoop{ID: loopID(curves), Curves: curves}
		if area > 0 {
			cells = append(cells, loop)
		} else {
			envelopes = append(envelopes, loop)
		}
	}
	return
}

// Conservative support bounds skip disjoint pairs without consulting display samples.
func partitionBounds(c geometry.ProfileCurve) profileBounds {
	switch c.Kind {
	case "LINE":
		return profileBounds{min(c.Start[0], c.End[0]), min(c.Start[1], c.End[1]), max(c.Start[0], c.End[0]), max(c.Start[1], c.End[1])}
	case "CIRCLE", "ARC", "ELLIPSE", "ELLIPTICAL_ARC":
		r := max(c.Radius, c.MajorRadius)
		return profileBounds{c.Center[0] - r, c.Center[1] - r, c.Center[0] + r, c.Center[1] + r}
	}
	return profileBounds{math.Inf(-1), math.Inf(-1), math.Inf(1), math.Inf(1)}
}

func (s *Service) partitionProfiles(ctx context.Context, loops []profileLoop, request string, sources map[string]string) ([]geometry.ProfileRegion, error) {
	var curves []geometry.ProfileCurve
	owner := map[string]string{}
	for _, l := range loops {
		for _, c := range l.value.Curves {
			owner[c.EntityID] = l.value.ID
			c.Reversed = false
			curves = append(curves, c)
		}
	}
	if len(curves) > 128 {
		return nil, fmt.Errorf("profile partition exceeds 128 curves")
	}
	sort.Slice(curves, func(i, j int) bool { return curves[i].EntityID < curves[j].EntityID })
	cuts := map[string][]partitionCut{}
	active := map[string]bool{}
	requests := 0
	for i, a := range curves {
		for _, b := range curves[i+1:] {
			if owner[a.EntityID] == owner[b.EntityID] || !partitionBounds(a).intersects(partitionBounds(b)) {
				continue
			}
			requests++
			if requests > 512 {
				return nil, fmt.Errorf("profile intersection pair budget exceeded")
			}
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			result, err := s.worker.ComputeSketchCurves(ctx, fmt.Sprintf("%s/intersect/%d", request, requests), "INTERSECT", []geometry.ProfileCurve{a, b}, nil, nil)
			if err != nil {
				return nil, err
			}
			if len(result.Overlaps) > 0 {
				return nil, fmt.Errorf("overlapping profile supports")
			}
			branches := map[string]bool{}
			for _, hit := range result.Intersections {
				pair := [2]geometry.ProfileCurve{a, b}
				ts := [2]float64{hit.FirstParameter, hit.SecondParameter}
				for k, c := range pair {
					switch c.Kind {
					case "CIRCLE", "ELLIPSE":
						ts[k] = math.Mod(ts[k]+2*math.Pi, 2*math.Pi)
					case "LINE", "ARC", "ELLIPTICAL_ARC":
						ts[k] = unwrapSketchCurveParameter(entityFromProfileCurve(c, SketchEntity{}), ts[k])
						_, lo := partitionBoundary(c, false)
						_, hi := partitionBoundary(c, true)
						fraction := (ts[k] - lo.t) / (hi.t - lo.t)
						if !(fraction > 1e-9 && fraction < 1-1e-9) {
							return nil, fmt.Errorf("ambiguous endpoint contact")
						}
					default:
						return nil, fmt.Errorf("unsupported crossing curve %s", c.Kind)
					}
				}
				cross := math.Sin(partitionDirection(b, ts[1]) - partitionDirection(a, ts[0]))
				if math.Abs(cross) < 1e-8 {
					return nil, fmt.Errorf("tangent profile contact")
				}
				branch := "left"
				if cross < 0 {
					branch = "right"
				}
				if branches[branch] {
					return nil, fmt.Errorf("non-unique intersection branch")
				}
				branches[branch] = true
				node := partitionKey("crossing", a.EntityID, b.EntityID, branch)
				for k, c := range pair {
					active[owner[c.EntityID]] = true
					cuts[c.EntityID] = append(cuts[c.EntityID], partitionCut{ts[k], node, hit.Point})
				}
			}
		}
	}
	var edges []partitionEdge
	var separate []geometry.ProfileLoop
	for _, loop := range loops {
		if !active[loop.value.ID] {
			separate = append(separate, loop.value)
			continue
		}
		ring := loop.value.Curves
		for i, c := range ring {
			list := cuts[c.EntityID]
			switch c.Kind {
			case "CIRCLE", "ELLIPSE":
				if len(list) < 2 {
					return nil, fmt.Errorf("incomplete periodic partition")
				}
				sort.Slice(list, func(i, j int) bool { return list[i].t < list[j].t })
				seam := list[0]
				seam.t += 2 * math.Pi
				list = append(list, seam)
			case "LINE", "ARC", "ELLIPTICAL_ARC":
				prev, next := ring[(i+len(ring)-1)%len(ring)], ring[(i+1)%len(ring)]
				joint := func(a, b string) string { return partitionKey("joint", min(a, b), max(a, b)) }
				ak, a := partitionBoundary(c, false)
				bk, b := partitionBoundary(c, true)
				pk, _ := partitionBoundary(prev, !prev.Reversed)
				nk, _ := partitionBoundary(next, next.Reversed)
				if c.Reversed {
					pk, nk = nk, pk
				}
				a.node, b.node = joint(ak, pk), joint(bk, nk)
				list = append(list, a, b)
				sort.Slice(list, func(i, j int) bool { return (list[i].t-list[j].t)*(b.t-a.t) < 0 })
			default:
				return nil, fmt.Errorf("unsupported partition boundary %s", c.Kind)
			}
			for k := 1; k < len(list); k++ {
				a, b := list[k-1], list[k]
				if math.Hypot(a.point[0]-b.point[0], a.point[1]-b.point[1]) <= profileTolerance {
					return nil, fmt.Errorf("coincident or unresolved intersection branches")
				}
				edges = partitionInterval(edges, c, a, b)
				sources[edges[len(edges)-1].curve.EntityID] = c.EntityID
			}
		}
	}
	cells, envelopes, err := partitionFaces(edges)
	if err != nil {
		return nil, err
	}
	if len(cells) == 0 || len(cells) > 256 {
		return nil, fmt.Errorf("empty or excessive partition")
	}
	// Classify disconnected envelopes together. A neighboring cell shares
	// edges, so it must never be passed as a hole to the exact face builder.
	boundaries, err := s.worker.ClassifySketchProfile(ctx, request+"/envelopes", append(separate, envelopes...))
	if err != nil {
		return nil, err
	}
	groups := map[string]bool{}
	for _, e := range envelopes {
		groups[e.ID] = true
	}
	var regions []geometry.ProfileRegion
	var holes []geometry.ProfileLoop
	for _, r := range boundaries {
		if !groups[r.Outer.ID] {
			regions = append(regions, r)
			continue
		}
		delete(groups, r.Outer.ID)
		holes = append(holes, r.Holes...)
	}
	if len(groups) != 0 {
		return nil, fmt.Errorf("nested crossing hole needs explicit trimming")
	}
	for i, cell := range cells {
		classified, err := s.worker.ClassifySketchProfile(ctx, fmt.Sprintf("%s/cell/%d", request, i), append([]geometry.ProfileLoop{cell}, holes...))
		if err != nil {
			return nil, err
		}
		found := false
		for _, r := range classified {
			if r.Outer.ID == cell.ID {
				regions = append(regions, r)
				found = true
			}
		}
		if !found {
			return nil, fmt.Errorf("ambiguous nested cell")
		}
	}
	return regions, nil
}
