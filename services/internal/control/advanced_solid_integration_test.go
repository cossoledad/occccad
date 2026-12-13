//go:build integration

package control

import (
	"fmt"
	"math"
	"strings"
	"testing"

	"github.com/occccad/occccad/internal/modelcore"
	"github.com/occccad/occccad/internal/workspace"
)

func (x *insertionScene) station(origin, normal [3]float64, operation workspace.SketchOperation) string {
	x.t.Helper()
	x.apply(workspace.CommandRequest{Type: "CREATE_DATUM_PLANE", Origin: origin, Normal: normal, UDirection: [3]float64{1, 0, 0}})
	x.apply(workspace.CommandRequest{Type: "CREATE_SKETCH", DatumPlaneID: x.v.Part.DatumPlanes[len(x.v.Part.DatumPlanes)-1].ID})
	id := x.v.Part.Features[len(x.v.Part.Features)-1].ID
	x.apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: id, Operations: []workspace.SketchOperation{operation}})
	return id
}
func railInput(id string) workspace.GeometricInput {
	return workspace.GeometricInput{Kind: "SKETCH", FeatureID: id, EntityIDs: []string{"rail"}}
}
func TestSweepStartSupportThroughRouter(t *testing.T) {
	x := newInsertionScene(t)
	path := x.station([3]float64{0, 0, 30}, [3]float64{0, 0, 1}, workspace.SketchOperation{Type: "ADD_ENTITY", Entity: &workspace.SketchEntity{ID: "rail", Kind: "LINE", Role: "PROFILE", Start: &workspace.SketchPoint2{X: 5, Y: 7}, End: &workspace.SketchPoint2{X: 25, Y: 7}}})
	p := workspace.CurveChainReference{SketchID: path, EntityIDs: []string{"rail"}, Reversed: true}
	x.apply(workspace.CommandRequest{Type: "CREATE_SKETCH", SweepPath: &p})
	profile := x.v.Part.Features[len(x.v.Part.Features)-1]
	s := profile.Sketch.Support
	if s.Type != "PATH_NORMAL" || s.Origin != [3]float64{25, 7, 30} || s.Normal != [3]float64{-1, 0, 0} {
		t.Fatalf("support %+v", s)
	}
	x.apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: profile.ID, Operations: []workspace.SketchOperation{{Type: "ADD_ENTITY", Entity: &workspace.SketchEntity{ID: "disc", Kind: "CIRCLE", Role: "PROFILE", Center: &workspace.SketchPoint2{}, Radius: 2}}}})
	f := workspace.Feature{Type: "SWEEP", Profile: profile.ID, Operation: "NEW_BODY", Sweep: &workspace.SweepDefinition{Path: p, FrameMode: "CORRECTED_FRENET", CornerMode: "MITER"}}
	x.apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Feature: &f})
	if got := measuredArtifactVolume(t, activeBodyArtifact(t, x.v)); math.Abs(got-80*math.Pi) > 1e-5 {
		t.Fatal(got)
	}
	x.apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: path, Operations: []workspace.SketchOperation{{Type: "UPDATE_ENTITY_POINT", EntityID: "rail", SubElement: "END", Point: &workspace.SketchPoint2{X: 27, Y: 7}}}})
	if got := x.v.Part.Features[len(x.v.Part.Features)-2].Sketch.Support.Origin; got != [3]float64{27, 7, 30} {
		t.Fatal("start no longer follows rail", got)
	}
	if got := measuredArtifactVolume(t, activeBodyArtifact(t, x.v)); math.Abs(got-88*math.Pi) > 1e-5 {
		t.Fatal(got)
	}
	x.apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: path, Operations: []workspace.SketchOperation{{Type: "UPDATE_ENTITY_POINT", EntityID: "rail", SubElement: "END", Point: &workspace.SketchPoint2{X: 5, Y: 27}}}})
	if x.v.Part.Features[len(x.v.Part.Features)-2].Sketch.Support.Status != "FAILED_SUPPORT" {
		t.Fatal("singular reference silently changed orientation")
	}
	x.apply(workspace.CommandRequest{Type: "UNDO"})
	x.apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: path, Operations: []workspace.SketchOperation{{Type: "DELETE_ENTITIES", EntityIDs: []string{"rail"}}}})
	if x.v.Part.Features[len(x.v.Part.Features)-2].Sketch.Support.Status != "FAILED_SUPPORT" {
		t.Fatal("orphan sketch stayed connected")
	}
	x.apply(workspace.CommandRequest{Type: "UNDO"})
	if x.v.Part.Features[len(x.v.Part.Features)-2].Sketch.Support.Status != "CONNECTED" {
		t.Fatal("support not restored")
	}
}
func TestSpatialSweepSupportThroughRouter(t *testing.T) {
	x := newInsertionScene(t)
	path := workspace.Feature{Type: "GEOMETRY", Geometry: &workspace.GeometricFeatureDefinition{Kind: "LINE", Curve: &workspace.GeometryCurveDefinition{Points: []workspace.GeometryControlPoint{{ID: "a", Position: [3]float64{1, 2, 3}}, {ID: "b", Position: [3]float64{4, 6, 15}}}}}}
	x.apply(workspace.CommandRequest{Type: "CREATE_GEOMETRY_FEATURE", Feature: &path})
	source := x.v.Part.Features[len(x.v.Part.Features)-1]
	p := workspace.CurveChainReference{Geometry: &workspace.GeometricInput{Kind: "RESULT", FeatureID: source.ID, ResultID: source.Result.ID}, Reversed: true}
	x.apply(workspace.CommandRequest{Type: "CREATE_SKETCH", SweepPath: &p})
	s := x.v.Part.Features[len(x.v.Part.Features)-1].Sketch.Support
	if s.SourceFeatureID != source.ID || !topologyCentersNear(s.Origin, [3]float64{4, 6, 15}) || !topologyCentersNear(s.Normal, [3]float64{-3. / 13, -4. / 13, -12. / 13}) {
		t.Fatalf("incorrect reversed frame %+v", s)
	}
}

func TestLoftMultiGuideThroughRouter(t *testing.T) {
	x := newInsertionScene(t)
	var f = workspace.Feature{Type: "LOFT", Operation: "NEW_BODY"}
	for _, z := range []float64{30, 50} {
		id := x.station([3]float64{0, 0, z}, [3]float64{0, 0, 1}, workspace.SketchOperation{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: -5, Y: -5}, Second: &workspace.SketchPoint2{X: 5, Y: 5}})
		f.Sections = append(f.Sections, workspace.LoftSection{SketchID: id})
	}
	for _, y := range []float64{-5, 5} {
		id := x.station([3]float64{0, y, 0}, [3]float64{0, -1, 0}, workspace.SketchOperation{Type: "ADD_ENTITY", Entity: &workspace.SketchEntity{ID: "rail", Kind: "ARC", Role: "PROFILE", Center: &workspace.SketchPoint2{X: -5, Y: 40}, Radius: math.Sqrt(200), StartAngle: -math.Pi / 4, EndAngle: math.Pi / 4}})
		f.LoftGuides = append(f.LoftGuides, workspace.LoftGuide{Curve: railInput(id)})
	}
	req := x.request(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Feature: &f})
	preview, err := x.s.PreviewCommand(t.Context(), x.v.Document.ID, req)
	if err != nil || preview.Artifact == nil {
		t.Fatalf("guide preview: %v", err)
	}
	req.PreviewID = preview.PreviewID
	x.apply(req)
	saved := x.v.Part.Features[len(x.v.Part.Features)-1]
	if len(saved.LoftGuides) != 2 || len(saved.LoftGuides[0].Anchors) != 2 {
		t.Fatal("anchors missing")
	}
	want := 2000 + 10*(50*math.Pi-100)
	if got := measuredArtifactVolume(t, activeBodyArtifact(t, x.v)); math.Abs(got-want) > .001 {
		t.Fatalf("guided volume %g want %g", got, want)
	}
	saved.LoftGuides[0].Anchors[0] = "removed"
	_, err = x.s.PreviewCommand(t.Context(), x.v.Document.ID, x.request(workspace.CommandRequest{Type: "EDIT_FEATURE", Feature: &saved, TargetID: saved.ID, ExpectedFeatureDigest: findP6FeatureDigest(t, x.v.StructureTree, saved.ID)}))
	if err == nil || !strings.Contains(err.Error(), "LOFT_GUIDE_ANCHOR_LOST") {
		t.Fatalf("stale guide accepted: %v", err)
	}
}

func TestSolidCurvedCutterThroughRouter(t *testing.T) {
	for _, kind := range []string{"SPLIT_BODY", "SPLIT_FACE"} {
		t.Run(kind, func(t *testing.T) {
			x := newInsertionScene(t)
			x.apply(workspace.CommandRequest{Type: "UNDO"})
			stock := x.base
			var picks []workspace.FeatureSelection
			if kind == "SPLIT_FACE" {
				pick := findP7TopologyPick(t, x.s, x.v, "FACE", func(q workspace.TopologyElementProperties, p modelcore.PersistentSelection) bool {
					return topologyCentersNear(queriedTopologyCenter(t, q), [3]float64{0, 0, 20})
				})
				picks = []workspace.FeatureSelection{{Selection: pick.Selection, SourceVersionID: pick.SourceVersionID}}
			}
			id := x.station([3]float64{0, 0, -5}, [3]float64{0, 0, 1}, workspace.SketchOperation{Type: "ADD_ENTITY", Entity: &workspace.SketchEntity{ID: "rail", Kind: "ARC", Role: "PROFILE", Center: &workspace.SketchPoint2{Y: -18}, Radius: 20, StartAngle: math.Pi / 4, EndAngle: 3 * math.Pi / 4}})
			d := workspace.GeometricFeatureDefinition{Kind: "SURFACE_EXTRUDE", Inputs: []workspace.GeometricInput{railInput(id)}, Parameters: workspace.GeometryOperationParameters{Distance: 30, Direction: [3]float64{0, 0, 1}}}
			x.apply(workspace.CommandRequest{Type: "CREATE_GEOMETRY_FEATURE", Feature: &workspace.Feature{Type: "GEOMETRY", Geometry: &d}})
			src := x.v.Part.Features[len(x.v.Part.Features)-1]
			f := workspace.Feature{Type: kind, BodyID: stock.BodyID, Selections: picks, SplitSurface: &workspace.GeometricInput{Kind: "RESULT", FeatureID: src.ID, ResultID: src.Result.ID}}
			if kind == "SPLIT_BODY" {
				f.SplitKeepSide = "POSITIVE"
			}
			req := x.request(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &f})
			preview, err := x.s.PreviewCommand(t.Context(), x.v.Document.ID, req)
			if err != nil || preview.Artifact == nil {
				t.Fatalf("surface split preview: %v", err)
			}
			req.PreviewID = preview.PreviewID
			x.apply(req)
			check := func() {
				if kind == "SPLIT_BODY" && len(x.v.Part.Bodies) != 2 {
					t.Fatal("missing split body")
				}
				total := 0.
				for _, b := range x.v.Part.Bodies {
					a := x.v.Artifacts[b.GeometryKey]
					v := measuredArtifactVolume(t, &a)
					if kind == "SPLIT_BODY" && (v < 3000 || v > 5000) {
						t.Fatal("incorrect volume", v)
					}
					if kind == "SPLIT_FACE" && fmt.Sprint(a.Topology["faces"]) != "7" {
						t.Fatal("expected seven faces", a.Topology)
					}
					total += v
				}
				if math.Abs(total-8000) > 1e-4 {
					t.Fatal("partition lost material", total)
				}
			}
			check()
			x.apply(workspace.CommandRequest{Type: "UNDO"})
			x.apply(workspace.CommandRequest{Type: "REDO"})
			check()
		})
	}
}

func TestDirectPlanarThroughRouter(t *testing.T) {
	for _, kind := range []string{"ROTATE_FACE", "TRANSLATE_FACE"} {
		t.Run(kind, func(t *testing.T) {
			x := newInsertionScene(t)
			x.apply(workspace.CommandRequest{Type: "UNDO"})
			line := workspace.SketchEntity{ID: "rail", Kind: "LINE", Role: "PROFILE", Start: &workspace.SketchPoint2{X: -10, Y: -10}, End: &workspace.SketchPoint2{X: 10, Y: -10}}
			normal := [3]float64{0, 0, 1}
			if kind == "TRANSLATE_FACE" {
				normal = [3]float64{0, -1, 0}
				line.Start = &workspace.SketchPoint2{}
				line.End = &workspace.SketchPoint2{X: 3, Y: 4}
			}
			id := x.station([3]float64{0, 0, 20}, normal, workspace.SketchOperation{Type: "ADD_ENTITY", Entity: &line})
			pick := findP7TopologyPick(t, x.s, x.v, "FACE", func(q workspace.TopologyElementProperties, p modelcore.PersistentSelection) bool {
				return topologyCentersNear(queriedTopologyCenter(t, q), [3]float64{0, 0, 20})
			})
			ref := &workspace.GeometricInput{Kind: "DATUM", Datum: &workspace.DatumReference{Kind: "SKETCH_LINE", FeatureID: id, EntityID: "rail"}}
			face := workspace.GeometricInput{Kind: "TOPOLOGY", Selection: &workspace.FeatureSelection{Selection: pick.Selection, SourceVersionID: pick.SourceVersionID, SourceFeatureID: x.base.ID}}
			d := workspace.GeometricFeatureDefinition{Kind: kind, Inputs: []workspace.GeometricInput{face}}
			want := 8000. + 4000*math.Pi/6
			if kind == "TRANSLATE_FACE" {
				d.Direction = ref
				d.Parameters.Distance = 5
				want = 9600
			} else {
				d.Axis = ref
				d.Parameters.Angle = 30
			}
			f := workspace.Feature{Type: kind, Geometry: &d, Operation: "ADD", BodyID: x.base.BodyID}
			req := x.request(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Feature: &f})
			preview, err := x.s.PreviewCommand(t.Context(), x.v.Document.ID, req)
			if err != nil || preview.Artifact == nil {
				t.Fatalf("preview: %v", err)
			}
			req.PreviewID = preview.PreviewID
			x.apply(req)
			if got := measuredArtifactVolume(t, activeBodyArtifact(t, x.v)); math.Abs(got-want) > 1e-4 {
				t.Fatalf("volume %g want %g", got, want)
			}
		})
	}
}
