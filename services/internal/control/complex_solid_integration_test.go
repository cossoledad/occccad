//go:build integration

package control

import (
	"github.com/occccad/occccad/internal/modelcore"
	"math"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/occccad/occccad/internal/workspace"
)

func TestGuidedHollowDuctThroughRouter(t *testing.T) {
	s, _, _, _, _ := featureAssociationRuntimeService(t)
	ctx := t.Context()
	v, err := s.CreateDocument(ctx, workspace.CreateDocumentRequest{Type: "PART", Name: "Guided reducer", ActorID: p6Actor})
	if err != nil {
		t.Fatal(err)
	}
	apply := func(r workspace.CommandRequest) {
		t.Helper()
		r.ActorID = p6Actor
		r.RequestID = uuid.NewString()
		v, err = s.ApplyCommand(ctx, v.Document.ID, r)
		if err != nil {
			t.Fatal(r.Type, err)
		}
	}
	last := func() workspace.Feature { return v.Part.Features[len(v.Part.Features)-1] }
	geom := func(d workspace.GeometricFeatureDefinition) workspace.GeometricInput {
		t.Helper()
		apply(workspace.CommandRequest{Type: "CREATE_GEOMETRY_FEATURE", Feature: &workspace.Feature{Type: "GEOMETRY", Geometry: &d}})
		f := last()
		if f.Result == nil || f.EvaluationStatus != "" {
			t.Fatalf("%s: %s", d.Kind, f.Diagnostic)
		}
		return workspace.GeometricInput{Kind: "RESULT", FeatureID: f.ID, ResultID: "result"}
	}
	section := func(z, r float64) workspace.GeometricInput {
		return geom(workspace.GeometricFeatureDefinition{Kind: "CIRCLE", Curve: &workspace.GeometryCurveDefinition{Points: []workspace.GeometryControlPoint{{ID: "center", Position: [3]float64{0, 0, z}}}, Normal: [3]float64{0, 0, 1}, XDirection: [3]float64{1, 0, 0}, Radius: r}})
	}
	line := func(x1, x2 float64) workspace.GeometricInput {
		return geom(workspace.GeometricFeatureDefinition{Kind: "LINE", Curve: &workspace.GeometryCurveDefinition{Points: []workspace.GeometryControlPoint{{ID: "start", Position: [3]float64{x1, 0, 0}}, {ID: "end", Position: [3]float64{x2, 0, 30}}}}})
	}
	station := func(z float64) workspace.GeometricInput {
		apply(workspace.CommandRequest{Type: "CREATE_REFERENCE_POINT", ReferenceConstruction: &workspace.ReferenceConstruction{Mode: "POINT_COORDINATES", Coordinates: [3]float64{0, 0, z}}})
		return workspace.GeometricInput{Kind: "DATUM", Datum: &workspace.DatumReference{Kind: "POINT", EntityID: v.Part.DatumPoints[len(v.Part.DatumPoints)-1].ID}}
	}
	path, guide := line(0, 0), line(5, 10)
	a, b := station(0), station(30)
	outerA, outerB, innerA, innerB := section(0, 5), section(30, 10), section(0, 3), section(30, 6)
	makeSolid := func(first, end workspace.GeometricInput, op, body string) workspace.Feature {
		t.Helper()
		d := &workspace.GeometricFeatureDefinition{Kind: "SECTION_SOLID", Inputs: []workspace.GeometricInput{first, end}, Surface: &workspace.GeometrySurfaceDefinition{Tolerance: 1e-5, FrameMode: "GUIDE_FRAME", Spine: &path, Guide: &guide, Sections: []workspace.GeometrySectionControl{{ID: uuid.NewString(), Section: first, StationPoint: &a}, {ID: uuid.NewString(), Section: end, StationPoint: &b}}}}
		if op == "REMOVE" {
			d.Surface.Guide = nil
			d.Surface.FrameMode = "CORRECTED_FRENET"
		}
		apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Feature: &workspace.Feature{Type: "SECTION_SOLID", BodyID: body, Operation: op, Geometry: d}})
		f := last()
		if f.EvaluationStatus != "" {
			t.Fatal(f.Diagnostic)
		}
		return f
	}
	outer := makeSolid(outerA, outerB, "NEW_BODY", "")
	makeSolid(innerA, innerB, "REMOVE", outer.BodyID)
	verify := func(r1, r2 float64) {
		t.Helper()
		for _, body := range v.Part.Bodies {
			if body.ID != outer.BodyID {
				continue
			}
			got := measuredArtifactVolume(t, v.Artifacts[body.GeometryKey])
			want := math.Pi * 10 * (175 - r1*r1 - r1*r2 - r2*r2)
			if math.Abs(got-want) > .001 {
				t.Fatalf("material volume %.8f want %.8f", got, want)
			}
			return
		}
		t.Fatal("missing duct Body")
	}
	verify(3, 6)
	apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: "parameter:" + innerB.FeatureID + ":geometry:radius", Value: 5, Unit: "mm"})
	verify(3, 5)
	apply(workspace.CommandRequest{Type: "UNDO"})
	verify(3, 6)
	apply(workspace.CommandRequest{Type: "REDO"})
	verify(3, 5)
	v, err = s.GetDocument(ctx, v.Document.ID)
	if err != nil {
		t.Fatal(err)
	}
	verify(3, 5)
	// Build the same passage with its explicit inner sections in one feature.
	d := &workspace.GeometricFeatureDefinition{Kind: "SECTION_SOLID",
		Inputs: []workspace.GeometricInput{outerA, outerB},
		Surface: &workspace.GeometrySurfaceDefinition{Tolerance: 1e-5, FrameMode: "GUIDE_FRAME", Spine: &path, Guide: &guide,
			Sections: []workspace.GeometrySectionControl{
				{ID: uuid.NewString(), Section: outerA, StationPoint: &a, Bore: &innerA},
				{ID: uuid.NewString(), Section: outerB, StationPoint: &b, Bore: &innerB},
			}},
	}
	apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Feature: &workspace.Feature{Type: d.Kind, Operation: "NEW_BODY", Geometry: d}})
	outer = last()
	verify(3, 5)
	apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: "parameter:" + innerB.FeatureID + ":geometry:radius", Value: 6, Unit: "mm"})
	verify(3, 6)
	apply(workspace.CommandRequest{Type: "UNDO"})
	verify(3, 5)
	d.Surface.Sections[1].Bore = nil
	head := v.Document.VersionID
	if _, err = s.PreviewCommand(ctx, v.Document.ID, workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", ActorID: p6Actor, RequestID: uuid.NewString(), Feature: &workspace.Feature{Type: d.Kind, Operation: "NEW_BODY", Geometry: d}}); err == nil {
		t.Fatal("incomplete inner route was accepted")
	}
	if v, err = s.GetDocument(ctx, v.Document.ID); err != nil || v.Document.VersionID != head {
		t.Fatal("failed preview changed Head", err)
	}

}

func TestPortableProfileTemplateThroughRouter(t *testing.T) {
	s, _, _, _, _ := featureAssociationRuntimeService(t)
	ctx := t.Context()
	v, err := s.CreateDocument(ctx, workspace.CreateDocumentRequest{Type: "PART", Name: "Spacer fixture", ActorID: p6Actor})
	if err != nil {
		t.Fatal(err)
	}
	radius := 4.0
	profile := workspace.ProfileFeatureTemplate{Version: 1, Name: "Spacer", Extent: "FINITE", Length: 6,
		Entities: []workspace.SketchEntity{
			{ID: "outside", Kind: "CIRCLE", Role: "PROFILE", Center: &workspace.SketchPoint2{}, Radius: 4},
			{ID: "inside", Kind: "CIRCLE", Role: "PROFILE", Center: &workspace.SketchPoint2{}, Radius: 2},
		},
		Constraints: []workspace.SketchConstraint{{ID: "outer-radius", Kind: "RADIUS", Value: &radius, Unit: "mm",
			References: []workspace.SketchGeometryRef{{Target: "ENTITY", EntityID: "outside", SubElement: "WHOLE"}}}},
	}
	r := workspace.CommandRequest{Type: "PLACE_FEATURE_TEMPLATE", ActorID: p6Actor, RequestID: uuid.NewString(), BodyID: v.Part.ActiveBodyID, Operation: "NEW_BODY", DatumPlaneID: v.Part.DatumPlanes[0].ID,
		FeatureTemplate: &profile, TemplateOrigin: workspace.SketchPoint2{X: 11, Y: 8}}
	head := v.Document.VersionID
	candidate, err := s.PreviewCommand(ctx, v.Document.ID, r)
	if err != nil || candidate.PreviewID == "" {
		t.Fatalf("place preview: %v", err)
	}
	v, err = s.GetDocument(ctx, v.Document.ID)
	if err != nil || v.Document.VersionID != head {
		t.Fatal("preview changed Head", err)
	}
	r.PreviewID = candidate.PreviewID
	v, err = s.ApplyCommand(ctx, v.Document.ID, r)
	if err != nil {
		t.Fatal("place", err)
	}
	f, sk := v.Part.Features[len(v.Part.Features)-1], v.Part.Features[len(v.Part.Features)-2]
	if sk.Sketch == nil || sk.Sketch.Entities[0].ID == "outside" || sk.Sketch.Constraints[0].References[0].EntityID != sk.Sketch.Entities[0].ID || sk.Sketch.Entities[0].Center.X != 11 || f.Profile != sk.ID {
		t.Fatal("local bindings", sk, f)
	}
	verify := func(radius float64) {
		t.Helper()
		for _, b := range v.Part.Bodies {
			if b.ID == f.BodyID {
				got := measuredArtifactVolume(t, v.Artifacts[b.GeometryKey])
				want := 6 * math.Pi * (radius*radius - 4)
				if math.Abs(got-want) > .001 {
					t.Fatalf("volume %g want %g", got, want)
				}
				return
			}
		}
		t.Fatal("placed Body missing")
	}
	apply := func(r workspace.CommandRequest) {
		t.Helper()
		r.ActorID = p6Actor
		r.RequestID = uuid.NewString()
		v, err = s.ApplyCommand(ctx, v.Document.ID, r)
		if err != nil {
			t.Fatal(r.Type, err)
		}
	}
	verify(4)
	apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: sk.Sketch.Constraints[0].ParameterID, Value: 5, Unit: "mm"})
	verify(5)
	apply(workspace.CommandRequest{Type: "UNDO"})
	verify(4)
	apply(workspace.CommandRequest{Type: "UNDO"})
	for _, item := range v.Part.Features {
		if item.ID == f.ID || item.ID == sk.ID {
			t.Fatal("partial undo of placement")
		}
	}
	apply(workspace.CommandRequest{Type: "REDO"})
	verify(4)
}

func TestHollowLoftLoopBindingThroughRouter(t *testing.T) {
	s, _, _, _, _ := featureAssociationRuntimeService(t)
	ctx := t.Context()
	v, err := s.CreateDocument(ctx, workspace.CreateDocumentRequest{Type: "PART", Name: "Bored nozzle", ActorID: p6Actor})
	if err != nil {
		t.Fatal(err)
	}
	apply := func(r workspace.CommandRequest) {
		t.Helper()
		r.ActorID = p6Actor
		r.RequestID = uuid.NewString()
		v, err = s.ApplyCommand(ctx, v.Document.ID, r)
		if err != nil {
			t.Fatal(r.Type, err)
		}
	}
	var sections []workspace.LoftSection
	for i, radius := range []float64{5, 10} {
		r := workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"}
		if i == 1 {
			apply(workspace.CommandRequest{Type: "CREATE_DATUM_PLANE", Origin: [3]float64{0, 0, 30}, Normal: [3]float64{0, 0, 1}, UDirection: [3]float64{1, 0, 0}})
			r.Plane = ""
			r.DatumPlaneID = v.Part.DatumPlanes[len(v.Part.DatumPlanes)-1].ID
		}
		apply(r)
		id := v.Part.Features[len(v.Part.Features)-1].ID
		ops := []workspace.SketchOperation{}
		for _, size := range []float64{radius, radius * .4} {
			entity := workspace.SketchEntity{ID: uuid.NewString(), Kind: "CIRCLE", Role: "PROFILE", Center: &workspace.SketchPoint2{}, Radius: size}
			ops = append(ops, workspace.SketchOperation{Type: "ADD_ENTITY", Entity: &entity})
		}
		apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: id, Operations: ops})
		sections = append(sections, workspace.LoftSection{SketchID: id})
	}
	apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Feature: &workspace.Feature{Type: "LOFT", Operation: "NEW_BODY", Sections: sections}})
	v, err = s.GetDocument(ctx, v.Document.ID)
	if err != nil {
		t.Fatal(err)
	}
	loft := v.Part.Features[len(v.Part.Features)-1]
	for _, section := range loft.Sections {
		if section.Bore == nil || section.Bore.LoopID == "" || section.Bore.SeamEntityID == "" {
			t.Fatal("lost bore correspondence", section)
		}
	}
	for _, b := range v.Part.Bodies {
		if b.ID == loft.BodyID {
			got := measuredArtifactVolume(t, v.Artifacts[b.GeometryKey])
			if math.Abs(got-1470*math.Pi) > .001 {
				t.Fatal("hollow material volume", got)
			}
			return
		}
	}
	t.Fatal("missing nozzle")
}

func TestCylindricalEngravingThroughRouter(t *testing.T) {
	s, _, _, _, _ := featureAssociationRuntimeService(t)
	ctx := t.Context()
	v, err := s.CreateDocument(ctx, workspace.CreateDocumentRequest{Type: "PART", Name: "Engraved shaft", ActorID: p6Actor})
	if err != nil {
		t.Fatal(err)
	}
	apply := func(r workspace.CommandRequest) {
		t.Helper()
		r.ActorID = p6Actor
		r.RequestID = uuid.NewString()
		v, err = s.ApplyCommand(ctx, v.Document.ID, r)
		if err != nil {
			t.Fatal(r.Type, err)
		}
	}
	last := func() workspace.Feature { return v.Part.Features[len(v.Part.Features)-1] }
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	base := last().ID
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: base, Operations: []workspace.SketchOperation{{Type: "ADD_ENTITY", Entity: &workspace.SketchEntity{ID: "rim", Kind: "CIRCLE", Role: "PROFILE", Center: &workspace.SketchPoint2{}, Radius: 10}}}})
	apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Generator: "LINEAR_EXTRUDE", Operation: "ADD", SketchID: base, Length: 20})
	shaft := last()
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	mark := last().ID
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: mark, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: 1, Y: 3}, Second: &workspace.SketchPoint2{X: 7, Y: 7}}}})
	var edges []string
	for _, e := range last().Sketch.Entities {
		edges = append(edges, e.ID)
	}
	d := &workspace.GeometricFeatureDefinition{Kind: "CYLINDRICAL_WRAP", Inputs: []workspace.GeometricInput{{Kind: "SKETCH", FeatureID: mark, EntityIDs: edges}, {Kind: "SKETCH", FeatureID: base, EntityIDs: []string{"rim"}}}}
	d.Parameters.Distance = 1
	apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Feature: &workspace.Feature{Type: d.Kind, BodyID: shaft.BodyID, Operation: "REMOVE", Geometry: d}})
	wrap := last()
	check := func(depth float64) {
		t.Helper()
		got := measuredArtifactVolume(t, activeBodyArtifact(t, v))
		want := 2000*math.Pi - 24*depth*(1-depth/20)
		if math.Abs(got-want) > .001 {
			t.Fatalf("engraved shaft volume %g want %g", got, want)
		}
	}
	check(1)
	apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: "parameter:" + wrap.ID + ":geometry:distance", Value: 2, Unit: "mm"})
	check(2)
	apply(workspace.CommandRequest{Type: "UNDO"})
	check(1)
}

func TestFinishMountingSeatThroughRouter(t *testing.T) {
	s, _, _, _, _ := featureAssociationRuntimeService(t)
	ctx := t.Context()
	v, err := s.CreateDocument(ctx, workspace.CreateDocumentRequest{Type: "PART", Name: "Machined seat", ActorID: p6Actor})
	if err != nil {
		t.Fatal(err)
	}
	apply := func(r workspace.CommandRequest) {
		t.Helper()
		r.ActorID = p6Actor
		r.RequestID = uuid.NewString()
		v, err = s.ApplyCommand(ctx, v.Document.ID, r)
		if err != nil {
			t.Fatal(r.Type, err)
		}
	}
	last := func() workspace.Feature { return v.Part.Features[len(v.Part.Features)-1] }
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	base := last().ID
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: base, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{}, Second: &workspace.SketchPoint2{X: 30, Y: 20}}}})
	apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Generator: "LINEAR_EXTRUDE", Operation: "ADD", SketchID: base, Length: 10})
	stock := last()
	apply(workspace.CommandRequest{Type: "CREATE_DATUM_PLANE", Origin: [3]float64{0, 0, 8}, Normal: [3]float64{-.02, 0, 1}, UDirection: [3]float64{0, 1, 0}})
	target := v.Part.DatumPlanes[len(v.Part.DatumPlanes)-1].ID
	pick := findP7TopologyPick(t, s, v, "FACE", func(_ workspace.TopologyElementProperties, p modelcore.PersistentSelection) bool {
		return p.Anchor.FeatureID == stock.ID && strings.HasPrefix(p.Anchor.OutputSlot, "END_CAP/")
	})
	apply(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &workspace.Feature{Type: "REPLACE_FACE", BodyID: stock.BodyID, NeutralPlaneID: target, Selections: []workspace.FeatureSelection{{SourceVersionID: pick.SourceVersionID, Selection: pick.Selection}}}})
	got := measuredArtifactVolume(t, activeBodyArtifact(t, v))
	if math.Abs(got-4980) > .001 {
		t.Fatalf("sloped seat %g", got)
	}
	apply(workspace.CommandRequest{Type: "UNDO"})
	got = measuredArtifactVolume(t, activeBodyArtifact(t, v))
	if math.Abs(got-6000) > .001 {
		t.Fatalf("undo %g", got)
	}
	edge := findP7TopologyPick(t, s, v, "EDGE", func(_ workspace.TopologyElementProperties, p modelcore.PersistentSelection) bool {
		return p.Anchor.FeatureID == stock.ID
	})
	apply(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &workspace.Feature{Type: "FILLET", BodyID: stock.BodyID, FilletMode: "VARIABLE_MIDPOINT", Length: 1, Length2: 2, Selections: []workspace.FeatureSelection{{SourceVersionID: edge.SourceVersionID, Selection: edge.Selection}}}})
	first := measuredArtifactVolume(t, activeBodyArtifact(t, v))
	if first >= 6000 {
		t.Fatalf("variable radius %g", first)
	}
	apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: "parameter:" + last().ID + ":length2", Value: 3, Unit: "mm"})
	if got = measuredArtifactVolume(t, activeBodyArtifact(t, v)); got >= first {
		t.Fatalf("midpoint edit %g -> %g", first, got)
	}
}
