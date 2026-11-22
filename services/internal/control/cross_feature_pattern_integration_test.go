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

// A grid of separate locator blocks becomes material on two fixture bodies.
// Check actual output solids, identities, suppression, history and cold replay.
func TestCrossFeatureFixturePatternOutputs(t *testing.T) {
	s, artifacts, db, client, _ := featureAssociationRuntimeService(t)
	v, err := s.CreateDocument(t.Context(), workspace.CreateDocumentRequest{ActorID: p6Actor, Type: "PART", Name: "Locator block fixture"})
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	request := func(r workspace.CommandRequest) workspace.CommandRequest {
		n++
		r.ActorID = p6Actor
		r.RequestID = fmt.Sprintf("%s-fixture-%d", v.Document.ID, n)
		return r
	}
	apply := func(r workspace.CommandRequest) {
		t.Helper()
		v, err = s.ApplyCommand(t.Context(), v.Document.ID, request(r))
		if err != nil {
			t.Fatal(r.Type, err)
		}
	}
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	sk := v.Part.Features[0].ID
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: sk, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{}, Second: &workspace.SketchPoint2{X: 4, Y: 2}}}})
	apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", SketchID: sk, Generator: "LINEAR_EXTRUDE", Operation: "ADD", Length: 3})
	seed := v.Part.Features[1]
	apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", SketchID: sk, Generator: "LINEAR_EXTRUDE", Operation: "NEW_BODY", Length: 5})
	target := v.Part.Features[len(v.Part.Features)-1].BodyID
	f := workspace.Feature{Type: "SOLID_PATTERN", BodyID: seed.BodyID, Operation: "ADD", Pattern: &workspace.FeaturePattern{Source: workspace.FeatureStageRef{BodyID: seed.BodyID, FeatureID: seed.ID}, SourceKind: "GENERATOR_TOOL", ResultMode: "INDEPENDENT", SecondAxis: &workspace.GeometricInput{Kind: "DATUM", Datum: &workspace.DatumReference{Kind: "AXIS_SYSTEM", EntityID: v.Part.AxisSystems[0].ID, Axis: "Y"}}, PatternDefinition: workspace.PatternDefinition{Kind: "GRID", Distribution: "FIXED_STEP", Count: 2, SecondCount: 2, Spacing: 6, SecondSpacing: 5, AxisEntityID: "AXIS_SYSTEM:" + v.Part.AxisSystems[0].ID + ":X", Direction: [3]float64{1, 0, 0}}}}
	r := request(workspace.CommandRequest{Type: "CREATE_PATTERN", Feature: &f})
	p, e := s.PreviewCommand(t.Context(), v.Document.ID, r)
	if e != nil {
		t.Fatal("grid preview", e)
	}
	if len(p.OutputArtifacts) != 3 {
		t.Fatalf("grid preview outputs %d", len(p.OutputArtifacts))
	}
	for _, a := range p.OutputArtifacts {
		if got := measuredArtifactVolume(t, a); math.Abs(got-24) > 1e-6 {
			t.Fatal("member volume", got)
		}
	}
	r.PreviewID = p.PreviewID
	v, err = s.ApplyCommand(t.Context(), v.Document.ID, r)
	if err != nil {
		t.Fatal(err)
	}
	saved := func(id string) workspace.Feature {
		t.Helper()
		for _, f := range v.Part.Features {
			if f.ID == id {
				return f
			}
		}
		t.Fatal("missing", id)
		return workspace.Feature{}
	}
	volume := func(id string, want float64) {
		t.Helper()
		for _, b := range v.Part.Bodies {
			if b.ID == id {
				a, ok := v.Artifacts[b.GeometryKey]
				if !ok {
					t.Fatal("missing Body geometry", b)
				}
				if got := measuredArtifactVolume(t, a); math.Abs(got-want) > 1e-6 {
					t.Fatal("Body volume", id, got, want)
				}
				return
			}
		}
		t.Fatal("missing Body", id)
	}
	var parent, member string
	for _, stage := range v.Part.Features {
		if stage.Type == "SOLID_PATTERN" {
			parent = stage.ID
		}
		if stage.PatternMemberSlot == 256 {
			member = stage.ID
		}
	}
	if parent == "" || member == "" {
		t.Fatal("missing grid identities")
	}
	memberBody := saved(member).BodyID
	volume(seed.BodyID, 24)
	volume(memberBody, 24)
	volume(target, 40)
	edit := func(change func(*workspace.FeaturePattern)) {
		t.Helper()
		candidate := saved(parent)
		p := *candidate.Pattern
		candidate.Pattern = &p
		change(&p)
		apply(workspace.CommandRequest{Type: "EDIT_FEATURE", Feature: &candidate, TargetID: parent, ExpectedFeatureDigest: findP6FeatureDigest(t, v.StructureTree, parent)})
	}
	apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: "parameter:" + parent + ":pattern:count", Value: 3, Unit: "1"})
	var added string
	for _, stage := range v.Part.Features {
		if stage.PatternParentID == parent && stage.PatternMemberSlot == 258 {
			added = stage.BodyID
		}
	}
	if added == "" || saved(member).BodyID != memberBody {
		t.Fatal("grid resize renumbered members")
	}
	volume(added, 24)
	apply(workspace.CommandRequest{Type: "UNDO"})
	for _, b := range v.Part.Bodies {
		if b.ID == added {
			t.Fatal("undo retained newly created Body")
		}
	}
	apply(workspace.CommandRequest{Type: "REDO"})
	volume(added, 24)
	apply(workspace.CommandRequest{Type: "UNDO"})
	edit(func(p *workspace.FeaturePattern) { p.SkippedSlots = []int{256} })
	if !saved(member).Suppressed {
		t.Fatal("skipped station remains active")
	}
	apply(workspace.CommandRequest{Type: "UNDO"})
	if saved(member).Suppressed || saved(member).BodyID != memberBody {
		t.Fatal("undo identity")
	}
	volume(memberBody, 24)
	apply(workspace.CommandRequest{Type: "REDO"})
	if !saved(member).Suppressed {
		t.Fatal("redo skip")
	}
	edit(func(p *workspace.FeaturePattern) {
		p.SkippedSlots = nil
		p.ResultMode = "COMBINE"
		p.TargetBodyIDs = []string{seed.BodyID, target}
	})
	volume(seed.BodyID, 96)
	volume(target, 112)
	if !saved(member).Suppressed {
		t.Fatal("independent Body stayed active")
	}
	fresh := workspace.NewWithArtifacts(db, client, artifacts)
	v, e = fresh.GetDocument(t.Context(), v.Document.ID, p6Actor)
	if e != nil {
		t.Fatal(e)
	}
	candidate := saved(parent)
	cold, e := fresh.PreviewCommand(workspace.WithColdEvaluation(t.Context()), v.Document.ID, request(workspace.CommandRequest{Type: "EDIT_FEATURE", Feature: &candidate, TargetID: parent, ExpectedFeatureDigest: findP6FeatureDigest(t, v.StructureTree, parent)}))
	if e != nil || len(cold.OutputArtifacts) != 1 || cold.OutputArtifacts[0].BodyID != target {
		t.Fatal("cold multi-target", e)
	}
	if got := measuredArtifactVolume(t, cold.OutputArtifacts[0]); math.Abs(got-112) > 1e-6 {
		t.Fatal("cold target volume", got)
	}
	edit(func(p *workspace.FeaturePattern) { p.ResultMode = "INDEPENDENT"; p.TargetBodyIDs = nil })
	apply(workspace.CommandRequest{Type: "SET_ACTIVE_BODY", BodyID: memberBody})
	edge := findP7TopologyPick(t, s, v, "EDGE", func(props workspace.TopologyElementProperties, r modelcore.PersistentSelection) bool {
		return props.GeometryType == "LINE" && r.Anchor.FeatureID == member
	})
	apply(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &workspace.Feature{Type: "CHAMFER", BodyID: memberBody, Length: .2, Selections: []workspace.FeatureSelection{{Selection: edge.Selection, SourceFeatureID: member, SourceVersionID: edge.SourceVersionID}}}})
	finish := v.Part.Features[len(v.Part.Features)-1]
	if finish.EvaluationStatus == "FAILED" {
		t.Fatal(finish.Diagnostic)
	}
	finished := measuredArtifactVolume(t, activeBodyArtifact(t, v))
	if !(finished < 24 && finished > 23) {
		t.Fatal("unmachined member", finished)
	}
	edit(func(p *workspace.FeaturePattern) { p.SkippedSlots = []int{256} })
	if saved(finish.ID).EvaluationStatus != "FAILED" && saved(finish.ID).EvaluationStatus != "BLOCKED" {
		t.Fatal("downstream stage lost missing-member diagnostic")
	}
	apply(workspace.CommandRequest{Type: "UNDO"})
	volume(memberBody, finished)

}

func TestCrossFeaturePathPointTableAndHistory(t *testing.T) {
	s, _, _, _, _ := featureAssociationRuntimeService(t)
	v, err := s.CreateDocument(t.Context(), workspace.CreateDocumentRequest{ActorID: p6Actor, Type: "PART", Name: "Indexing fixture"})
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	apply := func(r workspace.CommandRequest) {
		t.Helper()
		n++
		r.RequestID = fmt.Sprintf("%s-index-%d", v.Document.ID, n)
		r.ActorID = p6Actor
		v, err = s.ApplyCommand(t.Context(), v.Document.ID, r)
		if err != nil {
			t.Fatal(r.Type, err)
		}
	}
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	geometry := v.Part.Features[0].ID
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: geometry, Operations: []workspace.SketchOperation{{Type: "ADD_ENTITY", Entity: &workspace.SketchEntity{ID: "track", Kind: "CIRCLE", Role: "PROFILE", Center: &workspace.SketchPoint2{}, Radius: 10}}, {Type: "ADD_ENTITY", Entity: &workspace.SketchEntity{ID: "station", Kind: "POINT", Role: "CONSTRUCTION", Point: &workspace.SketchPoint2{X: 30, Y: 5}}}}})
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	profile := v.Part.Features[1].ID
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: profile, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{}, Second: &workspace.SketchPoint2{X: 2, Y: 2}}}})
	apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", SketchID: profile, Generator: "LINEAR_EXTRUDE", Operation: "ADD", Length: 3})
	seed := v.Part.Features[2]
	p := workspace.FeaturePattern{PatternDefinition: workspace.PatternDefinition{Kind: "PATH", Count: 4, Distribution: "FIXED_STEP", SkippedSlots: []int{2}}, Path: &workspace.GeometricInput{Kind: "SKETCH", FeatureID: geometry, EntityIDs: []string{"track"}}, SourceKind: "GENERATOR_TOOL", Source: workspace.FeatureStageRef{FeatureID: seed.ID, BodyID: seed.BodyID}}
	f := workspace.Feature{Type: "SOLID_PATTERN", BodyID: seed.BodyID, Operation: "ADD", Pattern: &p}
	apply(workspace.CommandRequest{Type: "CREATE_PATTERN", Feature: &f})
	path := v.Part.Features[3]
	if path.EvaluationStatus == "FAILED" {
		t.Fatal(path.Diagnostic)
	}
	if got := measuredArtifactVolume(t, activeBodyArtifact(t, v)); math.Abs(got-36) > 1e-6 {
		t.Fatal("path volume", got)
	}
	memberAt := func(owner string, slot int, position [3]float64) {
		t.Helper()
		findP7TopologyPick(t, s, v, "VERTEX", func(props workspace.TopologyElementProperties, r modelcore.PersistentSelection) bool {
			return r.Anchor.FeatureID == owner && strings.HasPrefix(r.Anchor.OutputSlot, fmt.Sprintf("MEMBER/%d/", slot)) && props.Point != nil && topologyCentersNear(*props.Point, position)
		})
	}
	memberAt(path.ID, 1, [3]float64{-10, 10, 0})
	memberAt(path.ID, 3, [3]float64{-10, -10, 0})
	origin := workspace.GeometricInput{Kind: "DATUM", Datum: &workspace.DatumReference{Kind: "POINT", EntityID: v.Part.AxisSystems[0].ID}}
	point := workspace.GeometricInput{Kind: "POINT", Point: &workspace.PatternPointReference{SketchID: geometry, Reference: workspace.SketchGeometryRef{Target: "ENTITY", EntityID: "station", SubElement: "POINT"}}}
	p.Kind = "REFERENCE"
	p.Path = nil
	p.Count = 2
	p.SkippedSlots = nil
	p.NextReferenceSlot = 8
	p.ReferencePoints = []workspace.PatternPointSlot{{Slot: 7, Point: point}, {Slot: 0, Point: origin}}
	input, e := s.GetFeatureInput(t.Context(), v.Document.ID, workspace.FeatureInputRequest{VersionID: v.Document.VersionID, AfterFeatureID: seed.ID, BodyID: seed.BodyID})
	if e != nil {
		t.Fatal(e)
	}
	apply(workspace.CommandRequest{Type: "CREATE_PATTERN", Feature: &f, AfterFeatureID: seed.ID, VersionID: v.Document.VersionID, GeometryKey: input.Artifact.GeometryKey})
	ref := v.Part.Features[3]
	if ref.Pattern.Kind != "REFERENCE" || v.Part.Features[4].ID != path.ID {
		t.Fatal("wrong insertion order")
	}
	memberAt(ref.ID, 7, [3]float64{30, 5, 0})
	if got := measuredArtifactVolume(t, activeBodyArtifact(t, v)); math.Abs(got-48) > 1e-6 {
		t.Fatal("inserted reference station", got)
	}
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	tab := v.Part.Features[len(v.Part.Features)-1]
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: tab.ID, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: 0, Y: 40}, Second: &workspace.SketchPoint2{X: 2, Y: 42}}}})
	apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", SketchID: tab.ID, Generator: "LINEAR_EXTRUDE", Operation: "ADD", Length: 3})
	tabSolid := v.Part.Features[len(v.Part.Features)-1]
	follower := workspace.Feature{Type: "SOLID_PATTERN", BodyID: seed.BodyID, Operation: "ADD", Pattern: &workspace.FeaturePattern{PatternDefinition: workspace.PatternDefinition{Kind: "FOLLOW", Count: 1, Distribution: "FIXED_STEP"}, Source: workspace.FeatureStageRef{BodyID: seed.BodyID, FeatureID: tabSolid.ID}, SourceKind: "GENERATOR_TOOL", LayoutFeatureID: ref.ID}}
	apply(workspace.CommandRequest{Type: "CREATE_PATTERN", Feature: &follower})
	follower = v.Part.Features[len(v.Part.Features)-1]
	memberAt(follower.ID, 7, [3]float64{30, 45, 0})
	// Switch the referenced distribution to the earlier circular track. Its
	// skipped slot is inherited; another local skip leaves just station one.
	follower.Pattern.LayoutFeatureID = path.ID
	follower.Pattern.SkippedSlots = []int{3}
	apply(workspace.CommandRequest{Type: "EDIT_FEATURE", TargetID: follower.ID, Feature: &follower, ExpectedFeatureDigest: findP6FeatureDigest(t, v.StructureTree, follower.ID)})
	memberAt(follower.ID, 1, [3]float64{-10, 50, 0})
	candidate := v.Part.Features[4]
	changed := *candidate.Pattern
	changed.Reversed = true
	candidate.Pattern = &changed
	apply(workspace.CommandRequest{Type: "EDIT_FEATURE", TargetID: path.ID, Feature: &candidate, ExpectedFeatureDigest: findP6FeatureDigest(t, v.StructureTree, path.ID)})
	memberAt(follower.ID, 1, [3]float64{-10, 30, 0})

}

// The second plate is thicker than the source plate. Copying the seed cutter
// or resolving TO_NEXT once would leave a blind bore in the second plate.
func TestCrossFeatureReexecutionUsesEachSelectedStock(t *testing.T) {
	s, _, _, _, _ := featureAssociationRuntimeService(t)
	v, e := s.CreateDocument(t.Context(), workspace.CreateDocumentRequest{ActorID: p6Actor, Type: "PART", Name: "Matched drilling plates"})
	if e != nil {
		t.Fatal(e)
	}
	n := 0
	apply := func(r workspace.CommandRequest) {
		t.Helper()
		n++
		r.RequestID = fmt.Sprintf("%s-plates-%d", v.Document.ID, n)
		r.ActorID = p6Actor
		v, e = s.ApplyCommand(t.Context(), v.Document.ID, r)
		if e != nil {
			t.Fatal(r.Type, e)
		}
	}
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	sk := v.Part.Features[0]
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: sk.ID, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{}, Second: &workspace.SketchPoint2{X: 30, Y: 10}}}})
	apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", SketchID: sk.ID, Generator: "LINEAR_EXTRUDE", Operation: "ADD", Length: 7})
	owner := v.Part.Features[1]
	apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", SketchID: sk.ID, Generator: "LINEAR_EXTRUDE", Operation: "NEW_BODY", Length: 20})
	target := v.Part.Features[2]
	apply(workspace.CommandRequest{Type: "SET_ACTIVE_BODY", BodyID: owner.BodyID})
	apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
	hole := v.Part.Features[3]
	apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: hole.ID, Operations: []workspace.SketchOperation{{Type: "ADD_ENTITY", Entity: &workspace.SketchEntity{ID: "bore", Kind: "CIRCLE", Role: "PROFILE", Center: &workspace.SketchPoint2{X: 5, Y: 5}, Radius: 1}}}})
	apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", SketchID: hole.ID, Generator: "LINEAR_EXTRUDE", Operation: "REMOVE", Extent: "TO_NEXT"})
	cut := v.Part.Features[4]
	rim := findP7TopologyPick(t, s, v, "EDGE", func(props workspace.TopologyElementProperties, ref modelcore.PersistentSelection) bool {
		return ref.Anchor.FeatureID == cut.ID && props.GeometryType == "CIRCLE" && math.Abs(queriedTopologyCenter(t, props)[2]) < 1e-7
	})
	apply(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &workspace.Feature{Type: "CHAMFER", BodyID: owner.BodyID, Length: .25, Selections: []workspace.FeatureSelection{{Selection: rim.Selection, SourceFeatureID: cut.ID, SourceVersionID: rim.SourceVersionID}}}})
	bevel := v.Part.Features[5]
	p := workspace.FeaturePattern{PatternDefinition: workspace.PatternDefinition{Kind: "LINEAR", Count: 2, Spacing: 15, Direction: [3]float64{1, 0, 0}, Distribution: "FIXED_STEP"}, Source: workspace.FeatureStageRef{BodyID: owner.BodyID, FeatureID: bevel.ID}, SourceKind: "AUTO", TargetBodyIDs: []string{owner.BodyID, target.BodyID}}
	apply(workspace.CommandRequest{Type: "CREATE_PATTERN", Feature: &workspace.Feature{Type: "SOLID_PATTERN", BodyID: owner.BodyID, Operation: "REMOVE", Pattern: &p}})
	check := func(height float64) {
		t.Helper()
		for _, b := range v.Part.Bodies {
			bevelVolume := math.Pi * (.25*.25 + .25*.25*.25/3)
			want := (300-math.Pi)*height - bevelVolume
			if b.ID == owner.BodyID {
				want = (300-2*math.Pi)*7 - 2*bevelVolume
			}
			a := v.Artifacts[b.GeometryKey]
			if got := measuredArtifactVolume(t, a); math.Abs(got-want) > 1e-6 {
				t.Fatalf("stock %s: volume %f, want %f", b.ID, got, want)
			}
		}
	}
	parent := v.Part.Features[6]
	if parent.Pattern.SourceKind != "FEATURE_REEXECUTION" || parent.Pattern.StartFeatureID != cut.ID {
		t.Fatal("range", parent.Pattern)
	}
	check(20)
	apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: "parameter:" + target.ID + ":length", Value: 24, Unit: "mm"})
	check(24)
}
