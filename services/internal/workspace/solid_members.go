package workspace

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"sort"
)

var errHoleGroupEmpty = fmt.Errorf("%w: HOLE_GROUP_EMPTY", ErrValidation)

type HoleGroup struct {
	SketchID string `json:"sketchId"`
	Kind     string `json:"kind"`
}

// Only author-defined profile points/circles participate. In particular,
// construction points injected by drawing tools are not drilling locations.
func groupPositions(source Feature, group HoleGroup) ([]PatternPointReference, error) {
	if source.ID != group.SketchID || source.Sketch == nil || source.Suppressed || source.Sketch.Solve.Status == "CONFLICTING" || source.Sketch.Support.Status == "BLOCKED" || source.Sketch.Support.Status == "FAILED_SUPPORT" {
		return nil, fmt.Errorf("%w: HOLE_GROUP_SOURCE_UNAVAILABLE", ErrValidation)
	}
	var out []PatternPointReference
	var points []SketchPoint2
	for _, e := range source.Sketch.Entities {
		if e.Suppressed || e.Role != "PROFILE" || e.SourceEntityID != "" || e.Kind != group.Kind {
			continue
		}
		p, sub := e.Point, "POINT"
		if e.Kind == "CIRCLE" {
			p, sub = e.Center, "CENTER"
		}
		if p == nil {
			return nil, fmt.Errorf("%w: HOLE_GROUP_INVALID_MEMBER", ErrValidation)
		}
		if len(out) >= 128 {
			return nil, fmt.Errorf("%w: HOLE_GROUP_LIMIT", ErrValidation)
		}
		for _, other := range points {
			if math.Hypot(p.X-other.X, p.Y-other.Y) <= profileTolerance {
				return nil, fmt.Errorf("%w: HOLE_GROUP_COINCIDENT", ErrValidation)
			}
		}
		points = append(points, *p)
		out = append(out, PatternPointReference{SketchID: source.ID, Reference: SketchGeometryRef{Target: "ENTITY", EntityID: e.ID, SubElement: sub}})
	}
	if len(out) == 0 {
		return nil, errHoleGroupEmpty
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Reference.EntityID < out[j].Reference.EntityID })
	return out, nil
}

func resolveHoleGroup(model PartModel, f Feature) (Feature, error) {
	if f.HoleGroup == nil {
		return f, nil
	}
	for _, source := range model.Features {
		if source.ID == f.HoleGroup.SketchID {
			positions, err := groupPositions(source, *f.HoleGroup)
			f.HolePoints = positions
			f.HoleGroup = nil
			return f, err
		}
	}
	return f, fmt.Errorf("%w: HOLE_GROUP_SOURCE_UNAVAILABLE", ErrValidation)
}

type chainEnd struct {
	e   SketchEntity
	end bool
}

func outgoingTangent(a chainEnd) (SketchPoint2, error) {
	if a.e.Kind != "LINE" && a.e.Kind != "ARC" && a.e.Kind != "ELLIPTICAL_ARC" {
		return SketchPoint2{}, fmt.Errorf("%w: CHAIN_TANGENT_UNSUPPORTED", ErrValidation)
	}
	v := offsetTangent(a.e, a.end)
	if a.e.Kind == "ELLIPTICAL_ARC" {
		x, y := v.X*a.e.MajorRadius, v.Y*a.e.MinorRadius
		s, c := math.Sincos(a.e.Rotation)
		v = scale2(SketchPoint2{x*c - y*s, x*s + y*c}, 1/math.Hypot(x, y))
	}
	if a.end {
		v = scale2(v, -1)
	}
	return v, nil
}

func validChainFollow(mode string, ids []string) bool {
	return mode == "" || (mode == "CONTINUOUS" || mode == "TANGENT") && len(ids) == 1 && ids[0] != ""
}

// A dynamic selection stores just its oriented seed. Membership is always a
// projection of the solved formal graph, never of picking or display samples.
func chainMembers(source Feature, ids []string, mode string) ([]string, error) {
	if mode == "" {
		return ids, nil
	}
	if !validChainFollow(mode, ids) || source.Sketch == nil || source.Suppressed {
		return nil, fmt.Errorf("%w: CHAIN_FOLLOW_INVALID", ErrValidation)
	}
	sk := *source.Sketch
	entities, err := evaluatedSketchEntities(sk)
	if err != nil {
		return nil, err
	}
	sk.Constraints = append(append([]SketchConstraint(nil), sk.Constraints...), sketchDerivedConnectivity(sk)...)
	graph := profileConnectivity(Feature{Sketch: &sk})
	ends := map[string][]chainEnd{}
	index := map[string]SketchEntity{}
	for _, e := range entities {
		if e.Role != "PROFILE" || e.Suppressed || e.Kind == "POINT" {
			continue
		}
		index[e.ID] = e
		if _, _, ok := entityProfileEndpoints(e); !ok || e.Closed {
			continue
		}
		for _, side := range []string{"START", "END"} {
			node := graph.find(e.ID + "/" + side)
			ends[node] = append(ends[node], chainEnd{e, side == "END"})
		}
	}
	if _, ok := index[ids[0]]; !ok {
		return nil, fmt.Errorf("%w: CHAIN_SEED_MISSING", ErrValidation)
	}
	result := []string{ids[0]}
	seen := map[string]bool{ids[0]: true}
	for i := 0; i < len(result); i++ {
		e := index[result[i]]
		for _, side := range []string{"START", "END"} {
			next := ""
			for _, b := range ends[graph.find(e.ID+"/"+side)] {
				if b.e.ID == e.ID {
					continue
				}
				if mode == "TANGENT" {
					u, err := outgoingTangent(chainEnd{e, side == "END"})
					if err != nil {
						return nil, err
					}
					v, err := outgoingTangent(b)
					if err != nil {
						return nil, err
					}
					if math.Hypot(u.X+v.X, u.Y+v.Y) > 1e-6 {
						continue
					}
				}
				if next != "" {
					return nil, fmt.Errorf("%w: CURVE_CHAIN_BRANCH", ErrValidation)
				}
				next = b.e.ID
			}
			if next != "" && !seen[next] {
				if len(result) >= 256 {
					return nil, fmt.Errorf("%w: CURVE_CHAIN_SELECTION_BUDGET", ErrValidation)
				}
				seen[next] = true
				result = append(result, next)
			}
		}
	}
	sort.Strings(result)
	return result, nil
}

type SolidMemberChange struct {
	FeatureID string   `json:"featureId"`
	Name      string   `json:"name"`
	Role      string   `json:"role"`
	Added     []string `json:"added,omitempty"`
	Removed   []string `json:"removed,omitempty"`
}

type SolidMembership struct {
	FeatureID  string   `json:"featureId"`
	Name       string   `json:"name"`
	Role       string   `json:"role"`
	IDs        []string `json:"ids,omitempty"`
	Diagnostic string   `json:"diagnostic,omitempty"`
}

func memberResolver(f Feature) (string, string, func(Feature) ([]string, error)) {
	sourceID := ""
	role := ""
	var resolve func(Feature) ([]string, error)
	switch {
	case f.HoleGroup != nil:
		sourceID, role = f.HoleGroup.SketchID, "孔位"
		resolve = func(s Feature) ([]string, error) {
			ps, err := groupPositions(s, *f.HoleGroup)
			var ids []string
			for _, p := range ps {
				ids = append(ids, p.Reference.EntityID)
			}
			return ids, err
		}
	case f.Sweep != nil && f.Sweep.Path.Follow != "":
		sourceID, role = f.Sweep.Path.SketchID, "扫掠路径"
		resolve = func(s Feature) ([]string, error) {
			_, c, err := sweepChain(PartModel{Features: []Feature{s}}, f)
			var ids []string
			for _, p := range c.Curves {
				ids = append(ids, p.EntityID)
			}
			return ids, err
		}
	case f.ThinWall != nil && f.ThinWall.Follow != "":
		sourceID, role = f.Profile, "薄壁线链"
		resolve = func(s Feature) ([]string, error) { return chainMembers(s, f.ThinWall.EntityIDs, f.ThinWall.Follow) }
	}
	return sourceID, role, resolve
}

func projectMemberships(model PartModel, analyses map[string]SketchProfileAnalysis) {
	sources := map[string]Feature{}
	for _, s := range model.Features {
		if s.Sketch != nil {
			sources[s.ID] = s
		}
	}
	for _, f := range model.Features {
		id, role, resolve := memberResolver(f)
		if resolve == nil || f.Suppressed || sources[id].Sketch == nil {
			continue
		}
		ids, err := resolve(sources[id])
		member := SolidMembership{FeatureID: f.ID, Name: f.Name, Role: role, IDs: ids}
		if err != nil {
			member.Diagnostic = err.Error()
		}
		a := analyses[id]
		a.Memberships = append(a.Memberships, member)
		analyses[id] = a
	}
}

func memberChanges(before, after PartModel, sketchID string) ([]SolidMemberChange, []FeaturePreviewIssue) {
	find := func(m PartModel) Feature {
		for _, s := range m.Features {
			if s.ID == sketchID {
				return s
			}
		}
		return Feature{}
	}
	old, current := find(before), find(after)
	var changes []SolidMemberChange
	var issues []FeaturePreviewIssue
	for _, f := range after.Features {
		if f.Suppressed {
			continue
		}
		id, role, resolve := memberResolver(f)
		if id != sketchID || resolve == nil {
			continue
		}
		prior, _ := resolve(old)
		next, err := resolve(current)
		if err != nil {
			issues = append(issues, FeaturePreviewIssue{FeatureID: f.ID, Name: f.Name, Diagnostic: err.Error()})
			if !errors.Is(err, errHoleGroupEmpty) {
				continue
			}
		}
		diff := SolidMemberChange{FeatureID: f.ID, Name: f.Name, Role: role}
		for _, id := range prior {
			if !slices.Contains(next, id) {
				diff.Removed = append(diff.Removed, id)
			}
		}
		for _, id := range next {
			if !slices.Contains(prior, id) {
				diff.Added = append(diff.Added, id)
			}
		}
		if len(diff.Removed)+len(diff.Added) > 0 {
			changes = append(changes, diff)
		}
	}
	return changes, issues
}
