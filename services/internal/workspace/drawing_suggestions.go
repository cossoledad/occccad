package workspace

import (
	"fmt"
	"math"
	"strings"
)

type DrawingDimensionSource struct {
	FeatureID         string `json:"featureId,omitempty"`
	SecondParameterID string `json:"secondParameterId,omitempty"`
	SketchID          string `json:"sketchId,omitempty"`
	ConstraintID      string `json:"constraintId,omitempty"`
	ParameterID       string `json:"parameterId,omitempty"`
}
type DrawingSuggestion struct {
	FeatureName  string                 `json:"featureName,omitempty"`
	Unit         string                 `json:"unit,omitempty"`
	Expression   string                 `json:"expression,omitempty"`
	Unavailable  bool                   `json:"unavailable,omitempty"`
	Hidden       bool                   `json:"hidden,omitempty"`
	SketchName   string                 `json:"sketchName,omitempty"`
	Source       DrawingDimensionSource `json:"source"`
	Name         string                 `json:"name"`
	Value        float64                `json:"value"`
	Kind         string                 `json:"kind"`
	EntityID     string                 `json:"entityId,omitempty"`
	SecondID     string                 `json:"secondId,omitempty"`
	Anchor       string                 `json:"anchor,omitempty"`
	SecondAnchor string                 `json:"secondAnchor,omitempty"`
	Equivalent   []string               `json:"equivalent,omitempty"`
	Datum        bool                   `json:"datum,omitempty"`
	Reason       string                 `json:"reason,omitempty"`
}

// Only use history-backed profile boundaries in a true-size orthographic view.
// Never reverse-lookup an entity by radius, length or proximity.
func sketchSuggestions(part PartModel, p *PartProjection) []DrawingSuggestion {
	var normal [3]float64
	project := func(v [3]float64) SketchPoint2 {
		switch p.Direction {
		case "FRONT":
			return SketchPoint2{v[0], v[1]}
		case "BACK":
			return SketchPoint2{-v[0], v[1]}
		case "TOP":
			return SketchPoint2{v[0], -v[2]}
		case "BOTTOM":
			return SketchPoint2{v[0], v[2]}
		case "RIGHT":
			return SketchPoint2{-v[2], v[1]}
		default:
			return SketchPoint2{v[2], v[1]}
		}
	}
	switch p.Direction {
	case "FRONT", "BACK":
		normal[2] = 1
	case "TOP", "BOTTOM":
		normal[1] = 1
	case "RIGHT", "LEFT":
		normal[0] = 1
	default:
		return nil
	}
	type key struct{ sketch, entity string }
	profiles := map[string]string{}
	for _, f := range part.Features {
		if f.Type == "LINEAR_EXTRUDE" && !f.Suppressed {
			profiles[f.ID] = f.Profile
		}
	}
	edges := map[key]string{}
	var lines []DrawingEntity
	for _, curve := range p.measurementCurves() {
		id := curve.SupportID
		if id == "" || curve.Hidden || curve.Tangent {
			continue
		}
		if curve.Kind == "LINE" {
			lines = append(lines, p.shapes[id])
		}
		ref := p.sources[id].Anchor
		sketch := profiles[ref.FeatureID]
		if sketch == "" || len(ref.SourceIDs) != 2 {
			continue
		}
		original := ref.SourceIDs[1]
		if ref.OutputSlot != "START_BOUNDARY_FROM_PROFILE_EDGE/"+original && ref.OutputSlot != "END_BOUNDARY_FROM_PROFILE_EDGE/"+original {
			continue
		}
		k := key{sketch, original}
		if _, ok := edges[k]; ok {
			edges[k] = ""
		} else {
			edges[k] = id
		}
	}
	var result []DrawingSuggestion
	budget := 100000
	for _, f := range part.Features {
		sk := f.Sketch
		if sk == nil || f.Suppressed || math.Abs(math.Abs(dot3(sk.Support.Normal, normal))-1) > 1e-8 {
			continue
		}
		edge := func(id string) string { return edges[key{f.ID, id}] }
		centers := map[key]string{}
		equal := map[string][]string{}
		// Opposite sides are equivalent only when their two ends are
		// constrained to the same perpendicular datums.
		direction := map[string]string{}
		joins := map[key][]string{}
		type span struct{ axis, a, b string }
		spanOf := map[string]span{}
		opposite := map[span][]string{}
		for _, c := range sk.Constraints {
			if !c.Suppressed && !c.Reference && len(c.References) == 1 && (c.Kind == "HORIZONTAL" || c.Kind == "VERTICAL") {
				direction[c.References[0].EntityID] = c.Kind
			}
			if c.Suppressed || c.Reference || len(c.References) != 2 {
				continue
			}
			a, b := c.References[0], c.References[1]
			if a.Target != "ENTITY" || b.Target != "ENTITY" {
				continue
			}
			if c.Kind == "COINCIDENT" {
				if (a.SubElement == "START" || a.SubElement == "END") && (b.SubElement == "START" || b.SubElement == "END") {
					k, l := key{a.EntityID, a.SubElement}, key{b.EntityID, b.SubElement}
					joins[k] = append(joins[k], b.EntityID)
					joins[l] = append(joins[l], a.EntityID)
				}
				if a.SubElement == "CENTER" {
					a, b = b, a
				}
				if b.SubElement == "CENTER" && edge(b.EntityID) != "" {
					k := key{a.EntityID, a.SubElement}
					if _, seen := centers[k]; seen {
						centers[k] = ""
					} else {
						centers[k] = edge(b.EntityID)
					}
				}
			}
			if c.Kind == "EQUAL" {
				equal[a.EntityID] = append(equal[a.EntityID], edge(b.EntityID))
				equal[b.EntityID] = append(equal[b.EntityID], edge(a.EntityID))
			}
		}
		for _, entity := range sk.Entities {
			id := entity.ID
			axis := direction[id]
			if axis == "" {
				continue
			}
			end := func(role string) string {
				var out string
				for _, other := range joins[key{id, role}] {
					if dir := direction[other]; dir != "" && dir != axis {
						if out != "" {
							return ""
						}
						out = other
					}
				}
				return out
			}
			a, b := end("START"), end("END")
			if a == "" || b == "" || a == b {
				continue
			}
			if a > b {
				a, b = b, a
			}
			sig := span{axis, a, b}
			spanOf[id] = sig
			if ref := edge(id); ref != "" {
				opposite[sig] = append(opposite[sig], ref)
			}
		}
		for _, c := range sk.Constraints {
			if c.Internal || c.Suppressed || c.Reference || c.Value == nil || c.Unit != "mm" || *c.Value <= 0 || len(c.References) == 0 {
				continue
			}
			s := DrawingSuggestion{SketchName: f.Name, Source: DrawingDimensionSource{SketchID: f.ID, ConstraintID: c.ID, ParameterID: c.ParameterID}, Kind: c.Kind, Value: *c.Value, Name: strings.TrimSpace(f.Name + " · " + c.Name)}
			a := c.References[0]
			s.EntityID = edge(a.EntityID)
			switch c.Kind {
			case "LENGTH":
				if ids := opposite[spanOf[a.EntityID]]; len(ids) == 2 {
					s.Equivalent = ids
				}
				if s.EntityID == "" && centers[key{a.EntityID, "START"}] != "" {
					s.Kind = "DISTANCE"
					s.EntityID = centers[key{a.EntityID, "START"}]
					s.SecondID = centers[key{a.EntityID, "END"}]
					s.Anchor, s.SecondAnchor = "CENTER", "CENTER"
				}
			case "RADIUS", "DIAMETER":
				for _, q := range equal[a.EntityID] {
					if q != "" && len(s.Equivalent) < 64 {
						s.Equivalent = append(s.Equivalent, q)
					}
				}
			case "DISTANCE":
				if len(c.References) != 2 {
					continue
				}
				b := c.References[1]
				if b.SubElement == "CENTER" && a.SubElement != "CENTER" {
					a, b = b, a
				}
				s.EntityID, s.SecondID = edge(a.EntityID), edge(b.EntityID)
				role := func(r SketchGeometryRef) string {
					if r.SubElement == "WHOLE" {
						return ""
					}
					return r.SubElement
				}
				s.Anchor, s.SecondAnchor = role(a), role(b)
				if b.Target == "SKETCH_X_AXIS" || b.Target == "SKETCH_Y_AXIS" {
					// An axis is not an edge identity. Offer exactly one coincident
					// datum for explicit user confirmation, never a nearest match.
					s.Datum = true
					s.SecondAnchor = ""
					origin := project(sk.Support.Origin)
					axis := sk.Support.XDirection
					if b.Target == "SKETCH_Y_AXIS" {
						axis = cross3(sk.Support.Normal, axis)
					}
					u := project(axis)
					if drawLength(u) > 1e-7 {
						for _, line := range lines {
							budget--
							if budget < 0 {
								s.SecondID = ""
								break
							}
							if math.Abs(drawCross(u, drawingVector(origin, *line.Start))) > 1e-7 || math.Abs(drawCross(u, drawingVector(origin, *line.End))) > 1e-7 {
								continue
							}
							if s.SecondID != "" {
								s.SecondID = ""
								break
							}
							s.SecondID = line.ID
						}
					}
				}
			default:
				continue
			}
			if s.EntityID == "" || s.Kind == "DISTANCE" && s.SecondID == "" {
				s.Reason = "没有唯一的可见支撑"
			} else {
				d := DrawingDimension{Kind: s.Kind, EntityID: s.EntityID, SecondID: s.SecondID, Anchor: s.Anchor, SecondAnchor: s.SecondAnchor}
				g, err := drawingMeasure(d, p.shapes[d.EntityID], p.shapes[d.SecondID])
				measured := g.Radius
				if g.Kind == "LINE" {
					measured = drawLength(drawingVector(*g.Start, *g.End))
				} else if d.Kind == "DIAMETER" {
					measured *= 2
				}
				if err != nil || math.Abs(measured-s.Value) > 1e-6*math.Max(1, s.Value) {
					s.Reason = "投影与来源尺寸不一致"
				}
			}
			result = append(result, s)
		}
	}
	return result
}

// Source annotations record import provenance. Measurements always come from
// the live operands. A client cannot attach arbitrary source keys to a new one.
func validateSuggestionSources(before, next DrawingModel, load func(string) ([]DrawingSuggestion, error)) error {
	old := map[string]DrawingDimension{}
	for _, d := range before.Dimensions {
		old[d.ID] = d
	}
	dirs := map[string]string{}
	hidden := map[string]bool{}
	for _, v := range next.Views {
		dirs[v.ID] = v.Direction
		hidden[v.ID] = v.ShowHidden
	}
	indices := map[string]map[DrawingDimensionSource][]DrawingSuggestion{}
	for _, d := range next.Dimensions {
		if d.Source == nil {
			continue
		}
		prior := old[d.ID]
		if prior.Source != nil && *prior.Source == *d.Source && d.EntityID == prior.EntityID && d.SecondID == prior.SecondID && d.Anchor == prior.Anchor && d.SecondAnchor == prior.SecondAnchor && d.Kind == prior.Kind {
			continue
		}
		ok := false
		if projected(d.EntityID) {
			id, raw := supportParts(d.EntityID)
			if dir := dirs[id]; dir != "" {
				if indices[dir] == nil {
					rows, err := load(dir)
					if err != nil {
						return err
					}
					indices[dir] = map[DrawingDimensionSource][]DrawingSuggestion{}
					for _, s := range rows {
						if s.Reason == "" && s.EntityID != "" {
							indices[dir][s.Source] = append(indices[dir][s.Source], s)
						}
					}
				}
				for _, s := range indices[dir][*d.Source] {
					if s.Hidden && !hidden[id] {
						continue
					}
					if s.Kind == d.Kind && s.EntityID == raw && s.Anchor == d.Anchor && s.SecondAnchor == d.SecondAnchor &&
						((s.SecondID == "" && d.SecondID == "") || (s.SecondID != "" && d.SecondID == supportKey(id, s.SecondID))) {
						ok = true
						break
					}
				}
			}
		}
		if !ok {
			return fmt.Errorf("%w: DRAWING_DIMENSION_SOURCE_INVALID", ErrValidation)
		}
	}
	return nil
}
