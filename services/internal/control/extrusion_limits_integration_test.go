//go:build integration

package control

import (
	"fmt"
	"github.com/occccad/occccad/internal/modelcore"
	"github.com/occccad/occccad/internal/workspace"
	"math"
	"strings"
	"testing"
)

func TestExtrusionLimitsThroughRouter(t *testing.T) {
	service, _, _, _, _ := featureAssociationRuntimeService(t)
	view, err := service.CreateDocument(t.Context(), workspace.CreateDocumentRequest{ActorID: p6Actor, Type: "PART", Name: "Directed extrusion"})
	if err != nil {
		t.Fatal(err)
	}
	seq := 0
	request := func(r workspace.CommandRequest) workspace.CommandRequest {
		seq++
		r.ActorID = p6Actor
		r.RequestID = fmt.Sprintf("%s-extrusion-%d", view.Document.ID, seq)
		return r
	}
	apply := func(r workspace.CommandRequest) {
		t.Helper()
		if r.RequestID == "" {
			r = request(r)
		}
		view, err = service.ApplyCommand(t.Context(), view.Document.ID, r)
		if err != nil {
			t.Fatal(r.Type, err)
		}
	}
	plane := func(z float64) string {
		apply(workspace.CommandRequest{Type: "CREATE_DATUM_PLANE", Name: fmt.Sprintf("Level %g", z), Origin: [3]float64{0, 0, z}, Normal: [3]float64{0, 0, 1}, UDirection: [3]float64{1, 0, 0}})
		return view.Part.DatumPlanes[len(view.Part.DatumPlanes)-1].ID
	}
	top := plane(12)
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	profile := view.Part.Features[0].ID
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: profile, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: -10, Y: -10}, Second: &workspace.SketchPoint2{X: 10, Y: 10}}}})
	base := workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Generator: "LINEAR_EXTRUDE", Operation: "NEW_BODY", Extent: "FINITE", SketchID: profile, Length: 10}
	check := func(r workspace.CommandRequest, want float64) workspace.CommandRequest {
		t.Helper()
		r = request(r)
		preview, e := service.PreviewCommand(t.Context(), view.Document.ID, r)
		if e != nil || preview.Artifact == nil || preview.PreviewID == "" || preview.BaseVersionID != view.Document.VersionID {
			t.Fatal("preview", e)
		}
		v := measuredArtifactVolume(t, preview.Artifact)
		if math.Abs(v-want) > 1e-5 {
			t.Fatalf("volume %.9g, expected %.9g", v, want)
		}
		r.PreviewID = preview.PreviewID
		return r
	}
	invalid := func(r workspace.CommandRequest) {
		t.Helper()
		if _, e := service.PreviewCommand(t.Context(), view.Document.ID, request(r)); e == nil {
			t.Fatal("invalid preview accepted")
		}
	}
	oblique := base
	oblique.ExtrusionVector = &[3]float64{3, 0, 4}
	check(oblique, 3200)
	oblique.ExtrusionVector = &[3]float64{1, 0, 0}
	invalid(oblique)
	oblique.ExtrusionVector = &[3]float64{}
	invalid(oblique)
	dual := base
	dual.Extent, dual.TerminationPlaneID, dual.EndOffset = "TO_PLANE", top, 1
	dual.OppositeExtent, dual.Length2 = "FINITE", 4
	check(dual, 6800)
	dual.Length2 = 0
	dual.OppositeExtent, dual.OppositePlaneID, dual.OppositeOffset = "TO_PLANE", plane(-4), -1
	dual.ExtrusionDirection = &workspace.GeometricInput{Kind: "PLANE", PlaneID: top}
	check(dual, 6400)
	dual.ExtrusionVector = &[3]float64{0, 0, 1}
	invalid(dual)
	dual.ExtrusionVector = nil
	dual.OppositePlaneID = top
	invalid(dual)
	angle := 5.
	draft := base
	draft.ExtrusionDraft = &angle
	width := 20 - 20*math.Tan(angle*math.Pi/180)
	expected := (400 + 20*width + width*width) * 10 / 3
	candidate := check(draft, expected)
	apply(candidate)
	if math.Abs(measuredArtifactVolume(t, activeBodyArtifact(t, view))-expected) > 1e-5 {
		t.Fatal("draft commit diverged")
	}
	apply(workspace.CommandRequest{Type: "UNDO"})
	apply(workspace.CommandRequest{Type: "REDO"})
	if math.Abs(measuredArtifactVolume(t, activeBodyArtifact(t, view))-expected) > 1e-5 {
		t.Fatal("draft replay diverged")
	}
	saved := view.Part.Features[len(view.Part.Features)-1]
	if saved.ExtrusionDraft == nil || *saved.ExtrusionDraft != angle {
		t.Fatal("draft angle missing")
	}
	apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: "parameter:" + saved.ID + ":extrusionDraft", Unit: "deg", Value: -angle})
	width = 20 + 20*math.Tan(angle*math.Pi/180)
	expected = (400 + 20*width + width*width) * 10 / 3
	if math.Abs(measuredArtifactVolume(t, activeBodyArtifact(t, view))-expected) > 1e-5 {
		t.Fatal("reverse draft parameter diverged")
	}
	// A cut separates two levels in one Body. The end from inside the
	// lower slab must distinguish the nearest and furthest limits.
	stock := base
	stock.Extent = "SYMMETRIC"
	stock.Length = 20
	apply(stock)
	body := view.Part.ActiveBodyID
	rectangle := func(datum string, w float64) string {
		apply(workspace.CommandRequest{Type: "CREATE_SKETCH", DatumPlaneID: datum})
		id := view.Part.Features[len(view.Part.Features)-1].ID
		apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: id, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: -w, Y: -w}, Second: &workspace.SketchPoint2{X: w, Y: w}}}})
		return id
	}
	cut := workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Generator: "LINEAR_EXTRUDE", Operation: "REMOVE", BodyID: body, Extent: "SYMMETRIC", Length: 6, SketchID: rectangle("datum-xy", 12)}
	apply(cut)
	holePlane := plane(-8)
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", DatumPlaneID: holePlane})
	centers := view.Part.Features[len(view.Part.Features)-1].ID
	circle := workspace.SketchEntity{ID: "pilot", Kind: "CIRCLE", Role: "CONSTRUCTION", Center: &workspace.SketchPoint2{}, Radius: 1}
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: centers, Operations: []workspace.SketchOperation{{Type: "ADD_ENTITY", Entity: &circle}}})
	hole := workspace.Feature{Type: "HOLE", BodyID: body, Operation: "REMOVE", Diameter: 2, Extent: "TO_NEXT", HolePoint: &workspace.PatternPointReference{SketchID: centers, Reference: workspace.SketchGeometryRef{Target: "ENTITY", EntityID: "pilot", SubElement: "CENTER"}}}
	check(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Feature: &hole}, 5600-5*math.Pi)
	hole.HoleKind = "COUNTERBORE"
	hole.RecessDiameter = 4
	hole.RecessDepth = 5
	invalid(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Feature: &hole})
	hole.RecessDepth = 2
	check(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Feature: &hole}, 5600-11*math.Pi)
	hole.RecessDiameter, hole.RecessDepth, hole.HoleKind = 0, 0, "SIMPLE"
	hole.Extent = "TO_LAST"
	check(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Feature: &hole}, 5600-12*math.Pi)
	cut.SketchID = rectangle(holePlane, 1)
	cut.Extent = "TO_NEXT"
	cut.OppositeExtent = "FINITE"
	cut.Length2 = 1
	check(cut, 5600-4*6)
	cut.Extent = "THROUGH_ALL"
	check(cut, 5600-4*13)
	cut.Extent = "TO_LAST"
	cut.EndOffset = -1
	check(cut, 5600-4*12)
	cut.OppositeExtent = "TO_NEXT"
	cut.OppositeOffset = -0.5
	cut.Length2 = 0
	accepted := check(cut, 5600-4*12.5)
	apply(accepted)
	last := view.Part.Features[len(view.Part.Features)-1]
	cold, e := service.PreviewCommand(workspace.WithColdEvaluation(t.Context()), view.Document.ID, request(workspace.CommandRequest{Type: "EDIT_FEATURE", TargetID: last.ID, Feature: &last, ExpectedFeatureDigest: findP6FeatureDigest(t, view.StructureTree, last.ID)}))
	if e != nil || cold.Artifact == nil {
		t.Fatal("cold preview", e)
	}
	for _, role := range []string{"BREP", "NAMING"} {
		if cold.Artifact.Representations[role].Digest != activeBodyArtifact(t, view).Representations[role].Digest {
			t.Fatal("cold differs", role)
		}
	}

	// A second profile uses an independently oriented, translated local frame.
	apply(workspace.CommandRequest{Type: "CREATE_DATUM_PLANE", Name: "Local frame", Origin: [3]float64{14, 0, 0}, Normal: [3]float64{0, 0, -1}, UDirection: [3]float64{0, 1, 0}})
	second := rectangle(view.Part.DatumPlanes[len(view.Part.DatumPlanes)-1].ID, 2)
	multiple := base
	multiple.AdditionalProfiles = []workspace.SketchProfileInput{{SketchID: second, ProfileSelection: &workspace.ProfileRegionSelection{Mode: "REGIONS", RegionIDs: view.SketchAnalyses[second].RegionIDs}}}
	apply(check(multiple, 4160))
	multiple.AdditionalProfiles = []workspace.SketchProfileInput{{SketchID: profile}}
	invalid(multiple)
	multiple.AdditionalProfiles = []workspace.SketchProfileInput{{SketchID: cut.SketchID}}
	invalid(multiple)
	// Directly use the annular top face. Check the bore survives in a fresh Body.
	ring := rectangle("datum-xy", 6)
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: ring, Operations: []workspace.SketchOperation{{Type: "ADD_ENTITY", Entity: &workspace.SketchEntity{ID: "ring-bore", Kind: "CIRCLE", Role: "PROFILE", Center: &workspace.SketchPoint2{}, Radius: 2}}}})
	source := base
	source.SketchID = ring
	apply(source)
	sourceID := view.Part.Features[len(view.Part.Features)-1].ID
	pick := func(prefix string) *workspace.FeatureSelection {
		face := findP7TopologyPick(t, service, view, "FACE", func(_ workspace.TopologyElementProperties, s modelcore.PersistentSelection) bool {
			return strings.HasPrefix(s.Anchor.OutputSlot, prefix)
		})
		return &workspace.FeatureSelection{SourceVersionID: face.SourceVersionID, SourceFeatureID: sourceID, Selection: face.Selection}
	}
	end, start := pick("END_CAP/"), pick("START_CAP/")
	direct := base
	direct.ProfileFace = end
	invalid(direct)
	direct.SketchID = ""
	direct.Length = 3
	axis := findP7TopologyPick(t, service, view, "EDGE", func(_ workspace.TopologyElementProperties, s modelcore.PersistentSelection) bool {
		return s.CreationEvidence.GeometryType == "LINE" && math.Abs(s.CreationEvidence.Direction[2]) > .99
	})
	withAxis := direct
	withAxis.ExtrusionDirection = &workspace.GeometricInput{Kind: "TOPOLOGY", Selection: &workspace.FeatureSelection{Selection: axis.Selection, SourceVersionID: axis.SourceVersionID, SourceFeatureID: sourceID}}
	check(withAxis, 3*(144-4*math.Pi))
	area := 144 - 4*math.Pi
	apply(check(direct, 3*area))
	derived := view.Part.Features[len(view.Part.Features)-1]
	if derived.Profile != "" || derived.ProfileFace == nil {
		t.Fatal("face replaced by sketch")
	}
	input, err := service.GetFeatureInput(t.Context(), view.Document.ID, workspace.FeatureInputRequest{VersionID: view.Document.VersionID, FeatureID: derived.ID})
	if err != nil || input.ProfileFacePick == nil || input.ProfileFacePick.Status != modelcore.SelectionResolved {
		t.Fatal("face cannot be edited", err, input.ProfileFacePick)
	}
	// Change the selected face, undo, then suppress the source. The saved
	// identity must survive the failure instead of being replaced.
	change := derived
	change.ProfileFace = start
	apply(check(workspace.CommandRequest{Type: "EDIT_FEATURE", TargetID: derived.ID, Feature: &change, ExpectedFeatureDigest: findP6FeatureDigest(t, view.StructureTree, derived.ID)}, 3*area))
	apply(workspace.CommandRequest{Type: "UNDO"})
	restored := view.Part.Features[len(view.Part.Features)-1]
	if restored.ProfileFace == nil || restored.ProfileFace.Selection.Anchor.OutputSlot != end.Selection.Anchor.OutputSlot {
		t.Fatal("undo lost profile face")
	}
	suppress := true
	apply(workspace.CommandRequest{Type: "SET_FEATURE_SUPPRESSION", TargetID: sourceID, Suppressed: &suppress, ExpectedFeatureDigest: findP6FeatureDigest(t, view.StructureTree, sourceID)})
	lost := view.Part.Features[len(view.Part.Features)-1]
	if lost.EvaluationStatus == "" || lost.ProfileFace == nil || lost.ProfileFace.SourceFeatureID != sourceID {
		t.Fatal("missing source silently rebound", lost.EvaluationStatus)
	}
	apply(workspace.CommandRequest{Type: "UNDO"})
	if math.Abs(measuredArtifactVolume(t, activeBodyArtifact(t, view))-3*area) > 1e-5 {
		t.Fatal("profile did not recover")
	}
	// Both surface limits share a source snapshot but keep distinct roles.
	split := base
	split.SketchID = rectangle(plane(5), 1)
	split.Extent, split.OppositeExtent = "TO_SURFACE", "TO_SURFACE"
	split.TerminationSurface, split.OppositeSurface = end, start
	split.ExtrusionDirection = &workspace.GeometricInput{Kind: "TOPOLOGY", Selection: end}
	apply(check(split, 40))
	both := view.Part.Features[len(view.Part.Features)-1]
	input, err = service.GetFeatureInput(t.Context(), view.Document.ID, workspace.FeatureInputRequest{VersionID: view.Document.VersionID, FeatureID: both.ID})
	if err != nil || input.TerminationPick == nil || input.OppositePick == nil || input.TerminationPick.LocalID == input.OppositePick.LocalID {
		t.Fatal("limit roles", err, input.TerminationPick, input.OppositePick)
	}
	apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: "parameter:" + sourceID + ":length", Unit: "mm", Value: 12})
	if math.Abs(measuredArtifactVolume(t, activeBodyArtifact(t, view))-48) > 1e-5 {
		t.Fatal("limits failed to follow upstream")
	}
}
