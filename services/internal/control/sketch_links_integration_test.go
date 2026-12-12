//go:build integration

package control

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"

	"github.com/occccad/occccad/internal/modelcore"
	"github.com/occccad/occccad/internal/workspace"
)

func TestSketchPlacementAndFaceProjectionThroughRouter(t *testing.T) {
	service, artifacts, db, client, _ := featureAssociationRuntimeService(t)
	view, err := service.CreateDocument(t.Context(), workspace.CreateDocumentRequest{ActorID: p6Actor, Type: "PART", Name: "Frame and face projection"})
	if err != nil {
		t.Fatal(err)
	}
	seq := 0
	apply := func(r workspace.CommandRequest) {
		t.Helper()
		seq++
		r.ActorID = p6Actor
		r.VersionID = view.Document.VersionID
		r.RequestID = fmt.Sprintf("%s-frame-%d", view.Document.ID, seq)
		view, err = service.ApplyCommand(t.Context(), view.Document.ID, r)
		if err != nil {
			t.Fatal(r.Type, err)
		}
	}
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	sketch := view.Part.Features[0].ID
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: sketch, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{}, Second: &workspace.SketchPoint2{X: 20, Y: 10}}}})
	apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", SketchID: sketch, Generator: "LINEAR_EXTRUDE", Length: 4, Operation: "ADD"})
	face := findP7TopologyPick(t, service, view, "FACE", func(_ workspace.TopologyElementProperties, s modelcore.PersistentSelection) bool {
		return s.CreationEvidence.GeometryType == "PLANE" && math.Abs(s.CreationEvidence.Direction[2]) > .99
	})
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	id := view.Part.Features[2].ID
	edit := func(mode string) {
		apply(workspace.CommandRequest{Type: "REASSIGN_SKETCH_SUPPORT", SketchID: id, Plane: "XY", SketchPlacement: &workspace.SketchPlacement{Mode: mode, X: 3, Y: 2, Rotation: 90}})
	}
	check := func() {
		t.Helper()
		frame := view.Part.Features[2].Sketch.Support
		if frame.Origin != [3]float64{3, 2, 0} || math.Abs(frame.XDirection[1]-1) > 1e-8 {
			t.Fatal(frame)
		}
	}
	edit("LOCAL")
	check()
	edit("PRESERVE")
	check()
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: id, Operations: []workspace.SketchOperation{{Type: "ADD_EXTERNAL_GEOMETRY", TopologyKind: "FACE", GeometryKey: face.GeometryKey, TopologyID: face.LocalID, ExternalID: "boundary", SourceVersionID: view.Document.VersionID}}})
	if len(view.Part.Features[2].Sketch.ExternalGeometry) != 4 {
		t.Fatal("four edges required")
	}
	apply(workspace.CommandRequest{Type: "UNDO"})
	if len(view.Part.Features[2].Sketch.ExternalGeometry) != 0 {
		t.Fatal("boundary undo was not atomic")
	}
	apply(workspace.CommandRequest{Type: "REDO"})
	view, err = workspace.NewWithArtifacts(db, client, artifacts).GetDocument(t.Context(), view.Document.ID, p6Actor)
	if err != nil {
		t.Fatal(err)
	}
	check()
	for _, e := range view.Part.Features[2].Sketch.ExternalGeometry {
		if e.Status != "CONNECTED" || e.PersistentSelection.Validate() != nil {
			t.Fatal("invalid edge", e)
		}
	}
	apply(workspace.CommandRequest{Type: "CREATE_DATUM_PLANE", Origin: [3]float64{0, 0, 2}, Normal: [3]float64{0, 0, 1}, UDirection: [3]float64{1, 0, 0}})
	plane := view.Part.DatumPlanes[len(view.Part.DatumPlanes)-1]
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", DatumPlaneID: plane.ID})
	section := view.Part.Features[len(view.Part.Features)-1].ID
	input, e := service.GetFeatureInput(t.Context(), view.Document.ID, workspace.FeatureInputRequest{VersionID: view.Document.VersionID, FeatureID: section})
	if e != nil {
		t.Fatal(e)
	}
	var capID uint64
	for local := uint64(1); local <= p6TopologyCount(t, input.Artifact.Topology, "faces"); local++ {
		r, err := service.GetFeatureInput(t.Context(), view.Document.ID, workspace.FeatureInputRequest{VersionID: view.Document.VersionID, FeatureID: section, GeometryKey: input.Artifact.GeometryKey, Kind: "FACE", LocalID: local})
		if err == nil && strings.HasPrefix(r.Selection.Selection.Anchor.OutputSlot, "END_CAP/") {
			capID = local
			break
		}
	}
	if capID == 0 {
		t.Fatal("missing upstream cap")
	}
	for _, mode := range []string{"SECTION", "OUTLINE"} {
		apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: section, Operations: []workspace.SketchOperation{{Type: "ADD_EXTERNAL_GEOMETRY", TopologyKind: "FACE", Mode: mode, GeometryKey: input.Artifact.GeometryKey, TopologyID: capID, ExternalID: mode, SourceVersionID: view.Document.VersionID}}})
		edges := view.Part.Features[len(view.Part.Features)-1].Sketch.ExternalGeometry
		if len(edges) != 4 {
			t.Fatal(mode, len(edges))
		}
		perimeter := 0.
		for _, edge := range edges {
			if edge.Status != "CONNECTED" || edge.Snapshot == nil || edge.Snapshot.Kind != "LINE" {
				t.Fatal(mode, edge)
			}
			a, b := edge.Snapshot.Start, edge.Snapshot.End
			perimeter += math.Hypot(a.X-b.X, a.Y-b.Y)
		}
		if math.Abs(perimeter-60) > 1e-6 {
			t.Fatal(mode, perimeter)
		}
		apply(workspace.CommandRequest{Type: "UNDO"})
	}

}

func TestPlanarCellInspectionThroughRouter(t *testing.T) {
	service, artifacts, db, client, _ := featureAssociationRuntimeService(t)
	point := func(x, y float64) *workspace.SketchPoint2 { return &workspace.SketchPoint2{X: x, Y: y} }
	line := func(id string, a, b, c, d float64) workspace.SketchOperation {
		return workspace.SketchOperation{Type: "ADD_ENTITY", Entity: &workspace.SketchEntity{ID: id, Kind: "LINE", Role: "PROFILE", Start: point(a, b), End: point(c, d)}}
	}
	circle := func(id string, x, r float64) workspace.SketchOperation {
		return workspace.SketchOperation{Type: "ADD_ENTITY", Entity: &workspace.SketchEntity{ID: id, Kind: "CIRCLE", Role: "PROFILE", Center: point(x, 0), Radius: r}}
	}
	rect := workspace.SketchOperation{Type: "ADD_RECTANGLE", First: point(0, 0), Second: point(100, 60)}
	for _, tc := range []struct {
		name  string
		ops   []workspace.SketchOperation
		cells int
	}{
		{"oblique", []workspace.SketchOperation{rect, line("cut", -10, 8, 110, 32)}, 2},
		{"junction", []workspace.SketchOperation{rect, line("cut", 0, 10, 100, 30)}, 2},
		{"network", []workspace.SketchOperation{rect, line("cut", -10, 8, 110, 32), line("vertical", 30, -2, 30, 65)}, 4},
		{"dangling", []workspace.SketchOperation{rect, line("dangling", 20, -5, 20, 15)}, 1},
		{"nested", []workspace.SketchOperation{circle("a", 0, 10), circle("b", 0, 3)}, 2},
		{"nested-crossing", []workspace.SketchOperation{circle("outer", 0, 40), circle("a", 0, 10), circle("b", 12, 10)}, 4},
		{"corner", []workspace.SketchOperation{rect, line("cut", 0, 0, 100, 60)}, 2},
		{"tangent-chain", []workspace.SketchOperation{circle("a", 0, 10), circle("b", 15, 5), circle("c", 25, 5)}, 3},
		{"tangent-line", []workspace.SketchOperation{circle("a", 0, 10), line("tan", -20, 10, 20, 10)}, 1},
		{"external-contact", []workspace.SketchOperation{circle("a", 0, 10), circle("b", 15, 5)}, 2},
		{"free", []workspace.SketchOperation{line("a", -1, 0, 11, 0), line("b", 0, -1, 0, 11), line("c", -1, 11, 11, -1)}, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			v, err := service.CreateDocument(t.Context(), workspace.CreateDocumentRequest{ActorID: p6Actor, Type: "PART", Name: "Cell " + tc.name})
			if err != nil {
				t.Fatal(err)
			}
			v, err = service.ApplyCommand(t.Context(), v.Document.ID, workspace.CommandRequest{ActorID: p6Actor, RequestID: v.Document.ID + "-sketch", Type: "CREATE_SKETCH", Plane: "XY"})
			if err != nil {
				t.Fatal(err)
			}
			id := v.Part.Features[0].ID
			v, err = service.ApplyCommand(t.Context(), v.Document.ID, workspace.CommandRequest{ActorID: p6Actor, RequestID: v.Document.ID + "-edit", Type: "EDIT_SKETCH", SketchID: id, Operations: tc.ops})
			if err != nil {
				t.Fatal(err)
			}
			a := v.SketchAnalyses[id]
			if len(a.RegionViews) != tc.cells {
				t.Fatalf("got %d cells, issues %v", len(a.RegionViews), a.Issues)
			}
			extrude := func(ids []string) float64 {
				t.Helper()
				v, err = service.ApplyCommand(t.Context(), v.Document.ID, workspace.CommandRequest{ActorID: p6Actor, RequestID: v.Document.VersionID + "-body", Type: "CREATE_SOLID_FEATURE", SketchID: id, Generator: "LINEAR_EXTRUDE", Operation: "NEW_BODY", Length: 5, ProfileSelection: &workspace.ProfileRegionSelection{Mode: "REGIONS", RegionIDs: ids}})
				if err != nil {
					t.Fatal(err)
				}
				body := v.Part.Features[len(v.Part.Features)-1].BodyID
				for _, b := range v.Part.Bodies {
					if b.ID == body {
						return measuredArtifactVolume(t, v.Artifacts[b.GeometryKey])
					}
				}
				t.Fatal("missing body")
				return 0
			}
			if tc.name == "nested-crossing" {
				count := 0
				for _, r := range a.RegionViews {
					if r.Interior {
						count++
					}
				}
				if count != 3 {
					t.Fatal("inner cells", count)
				}
				if volume := extrude(a.RegionIDs); math.Abs(volume-8000*math.Pi) > 1e-4 {
					t.Fatal("nested composite", volume)
				}
			}
			if tc.name == "nested" {
				if math.Abs(extrude(a.RegionIDs[1:])-45*math.Pi) > 1e-5 || math.Abs(extrude(a.RegionIDs)-500*math.Pi) > 1e-5 {
					t.Fatal("incorrect nested selection")
				}
			}
			if tc.name != "oblique" {
				return
			}
			if len(v.Part.Features[0].Sketch.Entities) != 5 {
				t.Fatal("virtual cut altered sketch")
			}
			sum := 0.
			for _, region := range a.RegionViews {
				area := 0.
				for i, p := range region.Outer {
					q := region.Outer[(i+1)%len(region.Outer)]
					area += p.X*q.Y - q.X*p.Y
				}
				area = math.Abs(area) / 2
				sum += area
				if volume := extrude([]string{region.ID}); math.Abs(volume-area*5) > 1e-5 {
					t.Fatal("incorrect oblique volume", volume)
				}
				if math.Abs(area-2000) > 1e-5 && math.Abs(area-4000) > 1e-5 {
					t.Fatal(area)
				}
			}
			if volume := extrude(a.RegionIDs); math.Abs(volume-30000) > 1e-5 {
				t.Fatal("incorrect union", volume)
			}
			if math.Abs(sum-6000) > 1e-5 {
				t.Fatal(sum)
			}
			edit := func(operation workspace.SketchOperation) {
				t.Helper()
				v, err = service.ApplyCommand(t.Context(), v.Document.ID, workspace.CommandRequest{ActorID: p6Actor, RequestID: v.Document.VersionID + "-cut", Type: "EDIT_SKETCH", SketchID: id, Operations: []workspace.SketchOperation{operation}})
				if err != nil {
					t.Fatal(err)
				}
			}
			edit(workspace.SketchOperation{Type: "UPDATE_ENTITY_POINT", EntityID: "cut", SubElement: "END", Point: point(110, 38)})
			if !slices.Equal(v.SketchAnalyses[id].RegionIDs, a.RegionIDs) {
				t.Fatal("partition identity changed on parameter edit")
			}
			edit(workspace.SketchOperation{Type: "UPDATE_ENTITY_ROLE", EntityID: "cut", Role: "CONSTRUCTION"})
			if !strings.Contains(v.Part.Features[1].Diagnostic, "PROFILE_REGION_MISSING") {
				t.Fatal("merged cell silently rebound", v.Part.Features[1].Diagnostic)
			}
			v, err = service.ApplyCommand(t.Context(), v.Document.ID, workspace.CommandRequest{ActorID: p6Actor, RequestID: v.Document.VersionID + "-undo", Type: "UNDO"})
			if err != nil {
				t.Fatal(err)
			}
			reopened, e := workspace.NewWithArtifacts(db, client, artifacts).GetDocument(t.Context(), v.Document.ID, p6Actor)
			if e != nil || !slices.Equal(reopened.SketchAnalyses[id].RegionIDs, a.RegionIDs) {
				t.Fatal("cold read", e)
			}
		})
	}
}

func TestSmartReferenceDimensionsThroughRouter(t *testing.T) {
	service, _, _, _, _ := featureAssociationRuntimeService(t)
	v, err := service.CreateDocument(t.Context(), workspace.CreateDocumentRequest{ActorID: p6Actor, Type: "PART", Name: "Round measurements"})
	if err != nil {
		t.Fatal(err)
	}
	v, err = service.ApplyCommand(t.Context(), v.Document.ID, workspace.CommandRequest{Type: "CREATE_SKETCH", ActorID: p6Actor, RequestID: v.Document.ID + "-new", Plane: "XY"})
	if err != nil {
		t.Fatal(err)
	}
	id := v.Part.Features[0].ID
	add := func(e workspace.SketchEntity) workspace.SketchOperation {
		e.Role = "PROFILE"
		return workspace.SketchOperation{Type: "ADD_ENTITY", Entity: &e}
	}
	r := func(id, side string) workspace.SketchGeometryRef {
		return workspace.SketchGeometryRef{Target: "ENTITY", EntityID: id, SubElement: side}
	}
	measure := func(kind string, refs ...workspace.SketchGeometryRef) workspace.SketchOperation {
		return workspace.SketchOperation{Type: "ADD_CONSTRAINT", Constraint: &workspace.SketchConstraint{ID: "m-" + kind, Kind: kind, Reference: true, Unit: "mm", References: refs}}
	}
	radius := 3.
	v, err = service.ApplyCommand(t.Context(), v.Document.ID, workspace.CommandRequest{Type: "EDIT_SKETCH", ActorID: p6Actor, RequestID: v.Document.ID + "-measure", SketchID: id, Operations: []workspace.SketchOperation{
		add(workspace.SketchEntity{ID: "a", Kind: "CIRCLE", Center: &workspace.SketchPoint2{}, Radius: 3}),
		add(workspace.SketchEntity{ID: "b", Kind: "CIRCLE", Center: &workspace.SketchPoint2{X: 15}, Radius: 4}),
		add(workspace.SketchEntity{ID: "arc", Kind: "ARC", Center: &workspace.SketchPoint2{X: 32}, Radius: 6, EndAngle: -math.Pi / 2}),
		{Type: "ADD_CONSTRAINT", Constraint: &workspace.SketchConstraint{ID: "rad", Kind: "RADIUS", Unit: "mm", Value: &radius, References: []workspace.SketchGeometryRef{r("a", "WHOLE")}}},
		measure("MIN_CLEARANCE", r("a", "CENTER"), r("b", "CENTER")), measure("MAX_SPAN", r("a", "CENTER"), r("b", "CENTER")), measure("ARC_LENGTH", r("arc", "WHOLE")),
	}})
	if err != nil {
		t.Fatal(err)
	}
	check := func(radius float64) {
		t.Helper()
		for _, c := range v.Part.Features[0].Sketch.Constraints {
			if !c.Reference {
				continue
			}
			want := map[string]float64{"MIN_CLEARANCE": 11 - radius, "MAX_SPAN": 19 + radius, "ARC_LENGTH": 3 * math.Pi}[c.Kind]
			if c.ParameterID == "" || c.Value == nil || math.Abs(*c.Value-want) > 1e-6 {
				t.Fatal("measurement", c.Kind, c.Value, want)
			}
		}
	}
	check(3)
	radius = 5
	v, err = service.ApplyCommand(t.Context(), v.Document.ID, workspace.CommandRequest{Type: "EDIT_SKETCH", ActorID: p6Actor, RequestID: v.Document.ID + "-resize", SketchID: id, Operations: []workspace.SketchOperation{{Type: "UPDATE_CONSTRAINT_VALUE", ConstraintID: "rad", Value: &radius}}})
	if err != nil {
		t.Fatal(err)
	}
	check(5)
}
