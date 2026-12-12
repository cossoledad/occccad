package workspace

import (
	"context"
	"fmt"
	"math"
	"slices"
	"sort"

	"github.com/occccad/occccad/internal/geometry"
)

// A bridge has no bounded face on either side. Use edge indices, not the
// parent vertex, so the two arcs of a lens remain a cycle.
func cycleEdges(edges []partitionEdge) []partitionEdge {
	out := map[string][]int{}
	for i, e := range edges {
		out[e.from] = append(out[e.from], i)
	}
	seen, low := map[string]int{}, map[string]int{}
	bridge := map[int]bool{}
	var visit func(string, int)
	visit = func(v string, parent int) {
		seen[v] = len(seen) + 1
		low[v] = seen[v]
		for _, i := range out[v] {
			if i == parent {
				continue
			}
			w := edges[i].to
			if seen[w] != 0 {
				low[v] = min(low[v], seen[w])
				continue
			}
			visit(w, edges[i].twin)
			low[v] = min(low[v], low[w])
			if low[w] > seen[v] {
				bridge[i] = true
				bridge[edges[i].twin] = true
			}
		}
	}
	for _, e := range edges {
		if seen[e.from] == 0 {
			visit(e.from, -1)
		}
	}
	var kept []partitionEdge
	for i := 0; i < len(edges); i += 2 {
		if bridge[i] {
			continue
		}
		a, b := edges[i], edges[i+1]
		a.twin = len(kept) + 1
		b.twin = len(kept)
		kept = append(kept, a, b)
	}
	return kept
}

func openProfileCurves(feature Feature, loops []profileLoop) ([]geometry.ProfileCurve, error) {
	closed := map[string]bool{}
	for _, l := range loops {
		for _, c := range l.value.Curves {
			closed[c.EntityID] = true
		}
	}
	entities, err := evaluatedSketchEntities(*feature.Sketch)
	if err != nil {
		return nil, err
	}
	var curves []geometry.ProfileCurve
	for _, e := range entities {
		if !e.Suppressed && e.Role == "PROFILE" && !closed[e.ID] && e.Kind != "POINT" && e.Kind != "SPLINE" {
			curves = append(curves, profileCurve(e, false))
		}
	}
	return curves, nil
}

// Build a virtual graph on finite accepted curves. Only exact pair events
// can join two separate supports. The parameter is local to this evaluation.
func (s *Service) planarCells(ctx context.Context, loops []profileLoop, open []geometry.ProfileCurve, request string, sources map[string]string) ([]geometry.ProfileRegion, error) {
	curves := slices.Clone(open)
	owner := map[string]string{}
	cuts := map[string][]partitionCut{}
	joins := newDisjointSet()
	for _, l := range loops {
		ring := l.value.Curves
		for i, c := range ring {
			owner[c.EntityID] = l.value.ID
			if len(ring) > 1 {
				next := ring[(i+1)%len(ring)]
				a, _ := partitionBoundary(c, !c.Reversed)
				b, _ := partitionBoundary(next, next.Reversed)
				joins.union(a, b)
			}
			c.Reversed = false
			curves = append(curves, c)
		}
	}
	if len(curves) > 128 {
		return nil, fmt.Errorf("分区最多支持 128 条曲线")
	}
	sort.Slice(curves, func(i, j int) bool { return curves[i].EntityID < curves[j].EntityID })
	contacts := map[string]bool{}
	requests := 0
	for i, a := range curves {
		for _, b := range curves[i+1:] {
			if owner[a.EntityID] != "" && owner[a.EntityID] == owner[b.EntityID] || !partitionBounds(a).intersects(partitionBounds(b)) {
				continue
			}
			requests++
			if requests > 512 {
				return nil, fmt.Errorf("分区交点检查超过 512 对")
			}
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			hits, err := s.worker.ComputeSketchCurves(ctx, fmt.Sprintf("%s/cut/%d", request, requests), "INTERSECT", []geometry.ProfileCurve{a, b}, nil, nil)
			if err != nil {
				return nil, err
			}
			if len(hits.Overlaps) > 0 {
				return nil, fmt.Errorf("轮廓边重叠，请修剪重复区间")
			}
			branches := map[string]bool{}
			for _, hit := range hits.Intersections {
				pair := [2]geometry.ProfileCurve{a, b}
				params := [2]float64{hit.FirstParameter, hit.SecondParameter}
				var ends [2]string
				for k, c := range pair {
					switch c.Kind {
					case "CIRCLE", "ELLIPSE":
						params[k] = math.Mod(params[k]+2*math.Pi, 2*math.Pi)
					case "LINE", "ARC", "ELLIPTICAL_ARC":
						e := entityFromProfileCurve(c, SketchEntity{})
						params[k] = unwrapSketchCurveParameter(e, params[k])
						if side := sketchBoundaryIntersectionEndpoint(e, params[k], hit.Point); side != "" {
							key, bound := partitionBoundary(c, side == "END")
							if math.Hypot(bound.point[0]-hit.Point[0], bound.point[1]-hit.Point[1]) > 1e-8 {
								return nil, fmt.Errorf("端点存在微小间隙，请检查连接")
							}
							ends[k] = key
						}
					default:
						return nil, fmt.Errorf("暂不支持样条交点分区")
					}
				}
				cross := math.Sin(partitionDirection(b, params[1]) - partitionDirection(a, params[0]))
				if math.Abs(cross) < 1e-8 && ends[0] == "" && ends[1] == "" {
					continue
				}
				branch := "left"
				if cross < 0 {
					branch = "right"
				}
				if ends[0] != "" || ends[1] != "" {
					branch = partitionKey("endpoint", ends[0], ends[1])
				}
				if branches[branch] {
					return nil, fmt.Errorf("交点分支不唯一，请先分割曲线")
				}
				branches[branch] = true
				for _, c := range pair {
					if owner[c.EntityID] != "" {
						contacts[owner[c.EntityID]] = true
					}
				}
				node := partitionKey("crossing", a.EntityID, b.EntityID, branch)
				for k, c := range pair {
					if ends[k] != "" {
						joins.union(ends[k], node)
						continue
					}
					cuts[c.EntityID] = append(cuts[c.EntityID], partitionCut{params[k], node, hit.Point})
				}
			}
		}
	}
	// Collapse repeated reports at a shared vertex on the same curve.
	for id, list := range cuts {
		sort.Slice(list, func(i, j int) bool { return list[i].t < list[j].t })
		unique := list[:0]
		for _, p := range list {
			if len(unique) > 0 {
				last := unique[len(unique)-1]
				if math.Abs(p.t-last.t) < 1e-10 && math.Hypot(p.point[0]-last.point[0], p.point[1]-last.point[1]) < 1e-9 {
					joins.union(last.node, p.node)
					continue
				}
			}
			unique = append(unique, p)
		}
		cuts[id] = unique
	}
	members := map[string][]string{}
	for key := range joins.parent {
		root := joins.find(key)
		members[root] = append(members[root], key)
	}
	canonical := map[string]string{}
	for root, ids := range members {
		slices.Sort(ids)
		if len(ids) > 1 {
			canonical[root] = partitionKey("joint", ids...)
		}
	}
	node := func(id string) string {
		r := joins.find(id)
		if v := canonical[r]; v != "" {
			return v
		}
		return r
	}
	var edges []partitionEdge
	var separate []geometry.ProfileLoop
	active := contacts
	for id, list := range cuts {
		if len(list) > 0 {
			active[owner[id]] = true
		}
	}
	for _, l := range loops {
		if !active[l.value.ID] {
			separate = append(separate, l.value)
		}
	}
	for _, c := range curves {
		id := c.EntityID
		if owner[id] != "" && !active[owner[id]] {
			continue
		}
		list := cuts[id]
		switch c.Kind {
		case "CIRCLE", "ELLIPSE":
			if len(list) < 2 {
				separate = append(separate, geometry.ProfileLoop{ID: owner[id], Curves: []geometry.ProfileCurve{c}})
				continue
			}
			end := list[0]
			end.t += 2 * math.Pi
			list = append(list, end)
		case "LINE", "ARC", "ELLIPTICAL_ARC":
			ak, a := partitionBoundary(c, false)
			bk, b := partitionBoundary(c, true)
			a.node = ak
			b.node = bk
			list = append(list, a, b)
			sort.Slice(list, func(i, j int) bool { return (list[i].t-list[j].t)*(b.t-a.t) < 0 })
		default:
			return nil, fmt.Errorf("不支持的分区曲线 %s", c.Kind)
		}
		for j := 1; j < len(list); j++ {
			a, b := list[j-1], list[j]
			a.node = node(a.node)
			b.node = node(b.node)
			if math.Hypot(a.point[0]-b.point[0], a.point[1]-b.point[1]) <= profileTolerance {
				return nil, fmt.Errorf("交点过近，产生退化区间")
			}
			edges = partitionInterval(edges, c, a, b)
			sources[edges[len(edges)-1].curve.EntityID] = id
		}
	}
	edges = cycleEdges(edges)
	if len(edges) == 0 {
		if len(separate) == 0 {
			return nil, nil
		}
		// Point contacts between disjoint disks do not create holes. Do not
		// pass a pinched compound to a classifier that requires disjoint wires.
		if externallyTangentDisks(separate) {
			var disks []geometry.ProfileRegion
			for _, l := range separate {
				disk, e := s.worker.ClassifySketchProfile(ctx, request+"/disk/"+l.ID, []geometry.ProfileLoop{l})
				if e != nil {
					return nil, e
				}
				disks = append(disks, disk...)
			}
			return disks, nil
		}
		return s.disjointCells(ctx, request, separate)
	}
	// Restore uncut formal loops if a dangling edge touched their boundary.
	joined := map[string]map[string]bool{}
	for _, e := range edges {
		id := owner[sources[e.curve.EntityID]]
		if joined[e.from] == nil {
			joined[e.from] = map[string]bool{}
		}
		joined[e.from][id] = true
	}
	for _, l := range loops {
		id := l.value.ID
		if !active[id] {
			continue
		}
		connected := false
		for _, set := range joined {
			if set[id] && len(set) > 1 {
				connected = true
				break
			}
		}
		if connected {
			continue
		}
		before := len(edges)
		edges = slices.DeleteFunc(edges, func(e partitionEdge) bool { return owner[sources[e.curve.EntityID]] == id })
		if len(edges) != before {
			separate = append(separate, l.value)
		}
	}
	for i := range edges {
		edges[i].twin = i ^ 1
	}
	if len(edges) == 0 {
		return s.disjointCells(ctx, request, separate)
	}
	return s.classifyPartitionFaces(ctx, request, edges, separate)
}

// In addition to the even-depth material faces, explicit selection can
// address each void. An inner cell is qualified by its enclosing loop.
func (s *Service) withInteriorCells(ctx context.Context, regions []geometry.ProfileRegion, request string) ([]geometry.ProfileRegion, error) {
	all := slices.Clone(regions)
	checks := 0
	for _, r := range regions {
		for _, hole := range r.Holes {
			if len(all) >= 256 {
				return nil, fmt.Errorf("子区域过多")
			}
			candidates := []geometry.ProfileLoop{hole}
			for _, other := range regions {
				if other.Outer.ID == r.Outer.ID {
					continue
				}
				checks++
				if checks > 512 {
					return nil, fmt.Errorf("嵌套区域检查过多")
				}
				pair, e := s.worker.ClassifySketchProfile(ctx, fmt.Sprintf("%s/inside/%d", request, checks), []geometry.ProfileLoop{hole, other.Outer})
				if e != nil {
					return nil, e
				}
				if len(pair) == 1 && pair[0].Outer.ID == hole.ID {
					candidates = append(candidates, other.Outer)
				}
			}
			inner, e := s.worker.ClassifySketchProfile(ctx, request+"/inside/"+hole.ID, candidates)
			if e != nil {
				return nil, e
			}
			for _, disk := range inner {
				if disk.Outer.ID == hole.ID {
					disk.ID = partitionKey("profile-inner", r.Outer.ID, hole.ID)
					all = append(all, disk)
				}
			}
		}
	}
	return all, nil
}

func (s *Service) disjointCells(ctx context.Context, request string, loops []geometry.ProfileLoop) ([]geometry.ProfileRegion, error) {
	regions, err := s.worker.ClassifySketchProfile(ctx, request+"/separate", loops)
	if err != nil {
		return nil, err
	}
	return s.withInteriorCells(ctx, regions, request)
}

func externallyTangentDisks(loops []geometry.ProfileLoop) bool {
	touch := false
	for i, l := range loops {
		if len(l.Curves) != 1 || l.Curves[0].Kind != "CIRCLE" {
			return false
		}
		for _, prior := range loops[:i] {
			a, b := l.Curves[0], prior.Curves[0]
			gap := math.Hypot(a.Center[0]-b.Center[0], a.Center[1]-b.Center[1]) - a.Radius - b.Radius
			if gap < -1e-9 {
				return false
			}
			touch = touch || math.Abs(gap) < 1e-9
		}
	}
	return touch
}
