package geometry

import (
	"context"
	"fmt"
	"math"

	workerv1 "github.com/occccad/occccad/gen/worker/v1"
)

// ProjectDrawing evaluates a single orthographic view. Edge local IDs are valid
// only against the naming manifest for the exact B-Rep submitted here.
func (c *Client) ProjectDrawing(ctx context.Context, id, direction string, inputs []AnalysisGeometry) (*workerv1.ProjectDrawingResponse, error) {
	req := &workerv1.ProjectDrawingRequest{RequestId: id, Direction: direction}
	bodies := map[string]bool{}
	for _, g := range inputs {
		bodies[g.ID] = true
		req.Bodies = append(req.Bodies, &workerv1.DrawingBody{BodyId: g.ID, GeometryId: g.GeometryID, Brep: artifactProto(g.BRep)})
	}
	out, err := c.worker.ProjectDrawing(ctx, req)
	if err != nil {
		return nil, fmt.Errorf("project drawing: %w", err)
	}
	if err = validateProjection(out, bodies); err != nil {
		return nil, err
	}
	return out, nil
}

func validateProjection(out *workerv1.ProjectDrawingResponse, bodies map[string]bool) error {
	invalid := fmt.Errorf("invalid drawing projection response")
	if out == nil || out.KernelBuild == "" || len(out.Curves) == 0 || len(out.Curves) > 30000 {
		return invalid
	}
	valid := func(p *workerv1.Vec2) bool { return p != nil && math.Abs(p.X) <= 1e7 && math.Abs(p.Y) <= 1e7 }
	total := 0
	for _, c := range out.Curves {
		if c == nil || (c.BodyId != "" && !bodies[c.BodyId]) || (c.EdgeLocalId != 0 && c.BodyId == "") {
			return invalid
		}
		total += len(c.Points)
		if total > 120000 {
			return invalid
		}
		for _, p := range c.Points {
			if !valid(p) {
				return invalid
			}
		}
		switch c.Kind {
		case "LINE", "POLYLINE":
			if len(c.Points) < 2 || c.Kind == "LINE" && len(c.Points) != 2 {
				return invalid
			}
		case "ARC", "CIRCLE":
			if !valid(c.Center) || !(c.RadiusMm > 0 && c.RadiusMm <= 1e7) {
				return invalid
			}
			if c.Kind == "ARC" && !(math.Abs(c.StartRad) <= 2*math.Pi && c.EndRad > c.StartRad && c.EndRad-c.StartRad <= 2*math.Pi) {
				return invalid
			}
		default:
			return invalid
		}
	}
	return nil
}
