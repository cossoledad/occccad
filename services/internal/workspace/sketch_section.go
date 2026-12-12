package workspace

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"

	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
)

// Resolve the finite section from exact line parameters in the current
// manifest. Multiple disjoint segments cannot share a single face binding.
func planarSection(edges []modelcore.TopologySelectionEvidence, normal [3]float64, frame SketchSupport) (geometry.ProjectedExternalGeometry, bool, error) {
	var points [][3]float64
	for _, edge := range edges {
		d, ok := normalize3(edge.Direction)
		if !ok || edge.GeometryType != "LINE" || edge.ParameterStart == nil || edge.ParameterEnd == nil {
			return geometry.ProjectedExternalGeometry{}, false, fmt.Errorf("截面需要有界直线边")
		}
		den := dot3(d, frame.Normal)
		height := dot3(frame.Origin, frame.Normal) - dot3(edge.Origin, frame.Normal)
		if math.Abs(den) < 1e-10 {
			if math.Abs(height) < 1e-7 {
				return geometry.ProjectedExternalGeometry{}, false, fmt.Errorf("截面与实体边重合，请调整草图支撑")
			}
			continue
		}
		t := height / den
		lo, hi := *edge.ParameterStart, *edge.ParameterEnd
		if t < min(lo, hi)-1e-7 || t > max(lo, hi)+1e-7 {
			continue
		}
		if math.Abs(t-lo) < 1e-7 || math.Abs(t-hi) < 1e-7 {
			return geometry.ProjectedExternalGeometry{}, false, fmt.Errorf("截面穿过顶点，来源不唯一")
		}
		p := edge.Origin
		for k := range p {
			p[k] += d[k]*t - frame.Origin[k]
		}
		points = append(points, p)
	}
	if len(points) == 0 {
		return geometry.ProjectedExternalGeometry{}, false, nil
	}
	if len(points) != 2 {
		return geometry.ProjectedExternalGeometry{}, false, fmt.Errorf("一个面有多段截线，请先分割来源")
	}
	axis := cross3(normal, frame.Normal)
	if dot3(axis, points[0]) > dot3(axis, points[1]) {
		points[0], points[1] = points[1], points[0]
	}
	project := func(p [3]float64) [2]float64 {
		return [2]float64{dot3(p, frame.XDirection), dot3(p, cross3(frame.Normal, frame.XDirection))}
	}
	raw, err := json.Marshal([]any{edges, frame})
	if err != nil {
		return geometry.ProjectedExternalGeometry{}, false, err
	}
	return geometry.ProjectedExternalGeometry{Kind: "LINE", Status: "CONNECTED", Start: project(points[0]), End: project(points[1]), SourceDigest: modelcore.ValueDigest(raw)}, true, nil
}
func sectionEdges(m *topologyManifest, body string, anchor modelcore.SemanticTopologyRef) []modelcore.TopologySelectionEvidence {
	var ids []uint64
	evidence := map[uint64]modelcore.TopologySelectionEvidence{}
	for key, locator := range m.Locators {
		if locator.BodyID != body || topologyType(key.kind) != modelcore.PersistentTopologyEdge {
			continue
		}
		for _, adj := range locator.Output.GetEvidence().GetAdjacent() {
			if sameSemanticRef(semanticRef(adj), anchor) {
				ids = append(ids, key.id)
				evidence[key.id] = selectionEvidence(locator.Output.GetEvidence())
				break
			}
		}
	}
	slices.Sort(ids)
	var edges []modelcore.TopologySelectionEvidence
	for _, id := range ids {
		edges = append(edges, evidence[id])
	}
	return edges
}

// The selected face identifies the input body and immutable stage. Expand a
// manual outline/section into individually bound edges/faces of this stage.
func bodyProjectionSources(m *topologyManifest, body, mode string, frame SketchSupport) ([]uint64, error) {
	if len(m.Locators) > 8192 {
		return nil, fmt.Errorf("截面或轮廓来源过多")
	}
	front := map[string]bool{}
	var ids []uint64
	for key, locator := range m.Locators {
		if locator.BodyID != body || topologyType(key.kind) != modelcore.PersistentTopologyFace {
			continue
		}
		data := selectionEvidence(locator.Output.GetEvidence())
		if data.GeometryType != "PLANE" {
			return nil, fmt.Errorf("仅支持平面围成的多面体")
		}
		a := semanticRef(locator.Output.GetSemanticRef())
		front[semanticTupleKey(a.FeatureID, a.OutputSlot, a.SourceIDs)] = dot3(data.Direction, frame.Normal) > 1e-9
		if len(front) > 256 {
			return nil, fmt.Errorf("超过 256 个来源面")
		}
		if mode == "SECTION" {
			_, hit, err := planarSection(sectionEdges(m, body, a), data.Direction, frame)
			if err != nil {
				return nil, err
			}
			if hit {
				ids = append(ids, key.id)
			}
		}
	}
	if mode == "OUTLINE" {
		for key, locator := range m.Locators {
			if locator.BodyID != body || topologyType(key.kind) != modelcore.PersistentTopologyEdge {
				continue
			}
			adjacent := locator.Output.GetEvidence().GetAdjacent()
			// Naming adjacency also includes vertices and neighboring edges.
			faces, visible := 0, 0
			for _, neighbor := range adjacent {
				a := semanticRef(neighbor)
				positive, ok := front[semanticTupleKey(a.FeatureID, a.OutputSlot, a.SourceIDs)]
				if !ok {
					continue
				}
				faces++
				if positive {
					visible++
				}
			}
			if faces != 2 {
				return nil, fmt.Errorf("轮廓需要封闭多面体")
			}
			if visible == 1 {
				ids = append(ids, key.id)
			}
		}
	}
	return ids, nil
}
