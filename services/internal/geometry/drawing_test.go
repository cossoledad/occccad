package geometry

import (
	"math"
	"testing"

	workerv1 "github.com/occccad/occccad/gen/worker/v1"
)

func TestDrawingProjectionResponse(t *testing.T) {
	bodies := map[string]bool{"body": true}
	curve := &workerv1.DrawingCurve{BodyId: "body", EdgeLocalId: 5, Kind: "CIRCLE", Center: &workerv1.Vec2{}, RadiusMm: 12}
	result := &workerv1.ProjectDrawingResponse{KernelBuild: "test", Curves: []*workerv1.DrawingCurve{curve}}
	if err := validateProjection(result, bodies); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []*workerv1.DrawingCurve{
		nil,
		{Kind: "POLYLINE", Points: []*workerv1.Vec2{{}, {X: 1}}, Ellipse: &workerv1.DrawingEllipse{}},
		{Kind: "POLYLINE", Points: []*workerv1.Vec2{{}, {X: 1}}, Ellipse: &workerv1.DrawingEllipse{Center: &workerv1.Vec2{}, Major: &workerv1.Vec2{X: 1}, Minor: &workerv1.Vec2{X: 1}, EndRad: math.Pi}},
		{BodyId: "missing", Kind: "LINE", Points: []*workerv1.Vec2{{}, {X: 1}}},
		{EdgeLocalId: 5, Kind: "CIRCLE", Center: &workerv1.Vec2{}, RadiusMm: 2},
		{Kind: "CIRCLE", RadiusMm: 12},
		{Kind: "CIRCLE", Center: &workerv1.Vec2{}, RadiusMm: math.Inf(1)},
		{Kind: "ARC", Center: &workerv1.Vec2{}, RadiusMm: 1, StartRad: 1, EndRad: 0},
		{Kind: "LINE", Points: []*workerv1.Vec2{{}, {X: math.NaN()}}},
		{Kind: "POLYLINE", Points: []*workerv1.Vec2{{}}},
	} {
		result.Curves[0] = bad
		if err := validateProjection(result, bodies); err == nil {
			t.Fatalf("accepted %v", bad)
		}
	}
}
