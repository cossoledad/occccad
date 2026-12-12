package workspace

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"github.com/occccad/occccad/internal/geometry"
)

type sketchComponent struct {
	model geometry.SketchModel
	ids   []string
}

// Partition the compiled equations, after resolving external references and
// removing suppressed and reference constraints. Axes and origin are constants.
// For a drag, collect all target components in a single model in input order.
func sketchComponents(input geometry.SketchModel) ([]*sketchComponent, error) {
	parent := map[string]string{}
	for _, v := range input.Points {
		parent[v.ID] = v.ID
	}
	for _, v := range input.Lines {
		parent[v.ID] = v.ID
	}
	for _, v := range input.Circles {
		parent[v.ID] = v.ID
	}
	for _, v := range input.Arcs {
		parent[v.ID] = v.ID
	}
	for _, v := range input.Splines {
		parent[v.ID] = v.ID
	}
	for _, v := range input.Ellipses {
		parent[v.ID] = v.ID
	}
	for _, v := range input.EllipticalArcs {
		parent[v.ID] = v.ID
	}
	find := func(id string) string {
		for id != parent[id] {
			parent[id] = parent[parent[id]]
			id = parent[id]
		}
		return id
	}
	owners := make([]string, len(input.Constraints))
	for i, c := range input.Constraints {
		for _, r := range c.References {
			if r.Target == "SKETCH_ORIGIN" || r.Target == "SKETCH_X_AXIS" || r.Target == "SKETCH_Y_AXIS" {
				continue
			}
			if _, ok := parent[r.EntityID]; !ok || r.EntityID == "" {
				return nil, fmt.Errorf("%w: unresolved sketch reference in %s", ErrValidation, c.ID)
			}
			if owners[i] == "" {
				owners[i] = r.EntityID
			} else {
				parent[find(r.EntityID)] = find(owners[i])
			}
		}
	}
	dragRoot := ""
	for _, t := range input.DragTargets {
		id := t.Reference.EntityID
		if _, ok := parent[id]; !ok || id == "" {
			return nil, fmt.Errorf("%w: unknown drag entity %s", ErrValidation, id)
		}
		if dragRoot == "" {
			dragRoot = find(id)
		} else {
			parent[find(id)] = dragRoot
		}
	}
	groups := map[string]*sketchComponent{}
	byID := map[string]*sketchComponent{}
	for id := range parent {
		root := find(id)
		if dragRoot != "" && root != dragRoot {
			continue
		}
		g := groups[root]
		if g == nil {
			g = &sketchComponent{}
			groups[root] = g
		}
		byID[id] = g
		g.ids = append(g.ids, id)
	}
	for _, v := range input.Points {
		if g := byID[v.ID]; g != nil {
			g.model.Points = append(g.model.Points, v)
		}
	}
	for _, v := range input.Lines {
		if g := byID[v.ID]; g != nil {
			g.model.Lines = append(g.model.Lines, v)
		}
	}
	for _, v := range input.Circles {
		if g := byID[v.ID]; g != nil {
			g.model.Circles = append(g.model.Circles, v)
		}
	}
	for _, v := range input.Arcs {
		if g := byID[v.ID]; g != nil {
			g.model.Arcs = append(g.model.Arcs, v)
		}
	}
	for _, v := range input.Splines {
		if g := byID[v.ID]; g != nil {
			g.model.Splines = append(g.model.Splines, v)
		}
	}
	for _, v := range input.Ellipses {
		if g := byID[v.ID]; g != nil {
			g.model.Ellipses = append(g.model.Ellipses, v)
		}
	}
	for _, v := range input.EllipticalArcs {
		if g := byID[v.ID]; g != nil {
			g.model.EllipticalArcs = append(g.model.EllipticalArcs, v)
		}
	}
	for i, c := range input.Constraints {
		if g := byID[owners[i]]; g != nil {
			g.model.Constraints = append(g.model.Constraints, c)
		} else if owners[i] == "" && dragRoot != "" {
			// A constant-only equation has no unique owner. Keep the full system.
			ids := make([]string, 0, len(parent))
			for id := range parent {
				ids = append(ids, id)
			}
			return []*sketchComponent{{model: input, ids: ids}}, nil
		}
	}
	if dragRoot != "" {
		groups[dragRoot].model.DragTargets = input.DragTargets
	}
	out := make([]*sketchComponent, 0, len(groups))
	for _, g := range groups {
		sort.Strings(g.ids)
		out = append(out, g)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ids[0] < out[j].ids[0] })
	return out, nil
}

func sketchComponentDiagnostic(result geometry.SketchSolve) SketchSolveComponent {
	return SketchSolveComponent{Status: string(result.Status), DefinitionStatus: sketchDefinitionStatus(result.Status, result.DegreesOfFreedom), DegreesOfFreedom: result.DegreesOfFreedom}
}

func (service *Service) solveSketchComponents(ctx context.Context, requestID string, input geometry.SketchModel, whole geometry.SketchSolve) ([]SketchSolveComponent, error) {
	groups, err := sketchComponents(input)
	if err != nil {
		return nil, err
	}
	components := make([]SketchSolveComponent, 0, len(groups))
	for _, g := range groups {
		component := sketchComponentDiagnostic(whole)
		if len(groups) != 1 || len(g.model.Constraints) != len(input.Constraints) {
			// Cache only the diagnostic, keyed by every compiled input (including
			// numeric values). Geometry always comes from the admission solve.
			component, err = preparedResult(ctx, &service.prepared, "@sketch-component", g.model, func() (SketchSolveComponent, error) {
				solved, err := service.worker.SolveSketch(ctx, requestID+"/component/"+g.ids[0], g.model)
				return sketchComponentDiagnostic(solved), err
			})
			if err != nil {
				return nil, err
			}
		}
		ids := []string{}
		for _, c := range g.model.Constraints {
			if !strings.HasPrefix(c.ID, "external-fixed-") {
				ids = append(ids, c.ID)
			}
		}
		sort.Strings(ids)
		component.EntityIDs, component.ConstraintIDs = g.ids, ids
		components = append(components, component)
	}
	return components, nil
}
