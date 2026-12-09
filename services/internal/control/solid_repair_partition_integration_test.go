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

func TestSuppressionImpactAndComponentPartition(t *testing.T) {
	for _, scenario := range []string{"suppression", "surviving-stock", "partition", "fork"} {
		t.Run(scenario, func(t *testing.T) {
			component := scenario == "partition" || scenario == "fork"
			s, _, _, _, _ := featureAssociationRuntimeService(t)
			ctx := t.Context()
			v, err := s.CreateDocument(ctx, workspace.CreateDocumentRequest{Type: "PART", Name: t.Name(), ActorID: p6Actor})
			if err != nil {
				t.Fatal(err)
			}
			id := v.Document.ID
			seq := 0
			request := func(r workspace.CommandRequest) workspace.CommandRequest {
				seq++
				r.ActorID = p6Actor
				r.RequestID = fmt.Sprintf("%s-flow-%d", id, seq)
				return r
			}
			commit := func(r workspace.CommandRequest) {
				t.Helper()
				v, err = s.ApplyCommand(ctx, id, r)
				if err != nil {
					t.Fatal(r.Type, err)
				}
			}
			apply := func(r workspace.CommandRequest) { t.Helper(); commit(request(r)) }
			apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
			sketch := v.Part.Features[0].ID
			rect := func(x, w float64) {
				apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: sketch, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: x, Y: -5}, Second: &workspace.SketchPoint2{X: x + w, Y: 5}}}})
			}
			if scenario == "fork" {
				vertices := []workspace.SketchPoint2{{X: -20, Y: -5}, {X: -10, Y: -5}, {X: -10, Y: 5}, {X: -12, Y: 5}, {X: -12, Y: -3}, {X: -18, Y: -3}, {X: -18, Y: 5}, {X: -20, Y: 5}}
				var ops []workspace.SketchOperation
				for i := range vertices {
					ops = append(ops, workspace.SketchOperation{Type: "ADD_ENTITY", Entity: &workspace.SketchEntity{ID: fmt.Sprintf("wall-%d", i), Kind: "LINE", Role: "PROFILE", StartPointID: fmt.Sprintf("point-%d", i), EndPointID: fmt.Sprintf("point-%d", (i+1)%len(vertices)), Start: &vertices[i], End: &vertices[(i+1)%len(vertices)]}})
				}
				for i := range vertices {
					ops = append(ops, workspace.SketchOperation{Type: "ADD_CONSTRAINT", Constraint: &workspace.SketchConstraint{ID: fmt.Sprintf("joint-%d", i), Kind: "COINCIDENT", References: []workspace.SketchGeometryRef{{Target: "ENTITY", EntityID: fmt.Sprintf("wall-%d", i), SubElement: "END"}, {Target: "ENTITY", EntityID: fmt.Sprintf("wall-%d", (i+1)%len(vertices)), SubElement: "START"}}}})
				}
				apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: sketch, Operations: ops})
			} else {
				rect(-20, 10)
			}
			if component {
				rect(10, 20)
			}
			apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Generator: "LINEAR_EXTRUDE", Operation: "ADD", SketchID: sketch, Length: 40})
			pad := v.Part.Features[1]
			original := pad.BodyID
			if scenario == "surviving-stock" {
				unchanged := findP7TopologyPick(t, s, v, "FACE", func(workspace.TopologyElementProperties, modelcore.PersistentSelection) bool { return true })
				apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
				secondSketch := v.Part.Features[len(v.Part.Features)-1].ID
				apply(workspace.CommandRequest{Type: "EDIT_SKETCH", SketchID: secondSketch, Operations: []workspace.SketchOperation{{Type: "ADD_RECTANGLE", First: &workspace.SketchPoint2{X: 10, Y: 1}, Second: &workspace.SketchPoint2{X: 20, Y: 11}}}})
				apply(workspace.CommandRequest{Type: "CREATE_SOLID_FEATURE", Generator: "LINEAR_EXTRUDE", Operation: "ADD", BodyID: original, SketchID: secondSketch, Length: 12})
				addition := v.Part.Features[len(v.Part.Features)-1]
				edge := findP7TopologyPick(t, s, v, "EDGE", func(p workspace.TopologyElementProperties, _ modelcore.PersistentSelection) bool {
					return queriedTopologyCenter(t, p)[0] > 5
				})
				apply(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &workspace.Feature{Type: "FILLET", BodyID: original, Length: 1, Selections: []workspace.FeatureSelection{{Selection: edge.Selection, SourceVersionID: edge.SourceVersionID}}}})
				on := true
				apply(workspace.CommandRequest{Type: "SET_FEATURE_SUPPRESSION", TargetID: addition.ID, ExpectedFeatureDigest: findP6FeatureDigest(t, v.StructureTree, addition.ID), Suppressed: &on})
				if v.Part.Features[len(v.Part.Features)-1].EvaluationStatus != "FAILED" || v.Part.Bodies[0].DisplayFallback != nil {
					t.Fatal("expected localized fillet failure")
				}
				if volume := measuredArtifactVolume(t, activeBodyArtifact(t, v)); math.Abs(volume-4000) > 1e-5 {
					t.Fatal("wrong surviving stock", volume)
				}
				r, e := s.ResolvePersistentSelection(ctx, id, workspace.ResolvePersistentSelectionRequest{Selection: unchanged.Selection, SourceVersionID: unchanged.SourceVersionID, TargetVersionID: v.Document.VersionID, PolicyDigest: modelcore.TopologyNamingPolicyDigest})
				if e != nil || r.Status != modelcore.SelectionResolved {
					t.Fatal("surviving face unavailable", r, e)
				}
				return
			}
			if component {
				apply(workspace.CommandRequest{Type: "CREATE_DATUM_PLANE", Normal: [3]float64{0, 1, 0}, UDirection: [3]float64{1, 0, 0}})
				def := workspace.Feature{Type: "SPLIT_BODY", BodyID: original, SplitKeepSide: "POSITIVE", NeutralPlaneID: v.Part.DatumPlanes[len(v.Part.DatumPlanes)-1].ID}
				r := request(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &def})
				if _, e := s.PreviewCommand(ctx, id, r); e == nil || !strings.Contains(e.Error(), "SPLIT_COMPONENT_FACE_REQUIRED") {
					t.Fatal("unselected component", e)
				}
				face := findP7TopologyPick(t, s, v, "FACE", func(p workspace.TopologyElementProperties, _ modelcore.PersistentSelection) bool {
					return queriedTopologyCenter(t, p)[0] < 0
				})
				untouched := findP7TopologyPick(t, s, v, "FACE", func(p workspace.TopologyElementProperties, _ modelcore.PersistentSelection) bool {
					return queriedTopologyCenter(t, p)[0] > 0
				})
				def.Selections = []workspace.FeatureSelection{{SourceVersionID: face.SourceVersionID, Selection: face.Selection}}
				r = request(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &def})
				preview, e := s.PreviewCommand(ctx, id, r)
				if e != nil || preview.Artifact == nil || preview.SplitResultArtifact == nil {
					t.Fatal("split", e)
				}
				sibling := preview.SplitResultArtifact.BodyID
				check := func(a *workspace.Artifact, want float64) {
					t.Helper()
					if got := measuredArtifactVolume(t, a); math.Abs(got-want) > 1e-6 {
						t.Fatalf("volume %g want %g", got, want)
					}
				}
				primaryVolume, otherVolume := 10000., 2000.
				if scenario == "fork" {
					primaryVolume, otherVolume = 8800, 1280
				}
				check(preview.Artifact, primaryVolume)
				check(preview.SplitResultArtifact, otherVolume)
				r.PreviewID = preview.PreviewID
				commit(r)
				verify := func() {
					t.Helper()
					unchanged, e := s.ResolvePersistentSelection(ctx, id, workspace.ResolvePersistentSelectionRequest{Selection: untouched.Selection, SourceVersionID: untouched.SourceVersionID, TargetVersionID: v.Document.VersionID, PolicyDigest: modelcore.TopologyNamingPolicyDigest})
					if e != nil || unchanged.Status != modelcore.SelectionResolved || len(unchanged.Candidates) != 1 || unchanged.Candidates[0].Evidence.EvidenceDigest != untouched.Selection.CreationEvidence.EvidenceDigest {
						t.Fatalf("unselected stock face changed: %v, %+v", e, unchanged)
					}
					if len(v.Part.Bodies) != 2 {
						t.Fatal("expected two split Bodies")
					}
					for _, b := range v.Part.Bodies {
						a := v.Artifacts[b.GeometryKey]
						switch b.ID {
						case original:
							check(&a, primaryVolume)
						case sibling:
							check(&a, otherVolume)
						default:
							t.Fatal("changed Body identity")
						}
					}
				}
				verify()
				apply(workspace.CommandRequest{Type: "UNDO"})
				if len(v.Part.Bodies) != 1 {
					t.Fatal("undo")
				}
				apply(workspace.CommandRequest{Type: "REDO"})
				verify()
				if scenario == "fork" {
					originalSection := findP7TopologyPick(t, s, v, "FACE", func(_ workspace.TopologyElementProperties, p modelcore.PersistentSelection) bool {
						return strings.HasPrefix(p.Anchor.OutputSlot, "SPLIT_SECTION/")
					})
					changePlane := func(y float64) {
						apply(workspace.CommandRequest{Type: "EDIT_DATUM_PLANE", TargetID: def.NeutralPlaneID, Origin: [3]float64{0, y, 0}, Normal: [3]float64{0, 1, 0}, UDirection: [3]float64{1, 0, 0}})
					}
					resolve := func() modelcore.SelectionResolution {
						r, e := s.ResolvePersistentSelection(ctx, id, workspace.ResolvePersistentSelectionRequest{Selection: originalSection.Selection, SourceVersionID: originalSection.SourceVersionID, TargetVersionID: v.Document.VersionID, PolicyDigest: modelcore.TopologyNamingPolicyDigest})
						if e != nil {
							t.Fatal(e)
						}
						return r
					}
					changePlane(1)
					primaryVolume, otherVolume = 8640, 1440
					verify()
					if r := resolve(); r.Status != modelcore.SelectionResolved || len(r.Candidates) != 1 {
						t.Fatal("moving the cut lost a uniquely supported section", r.Status, r.DiagnosticCode)
					}
					changePlane(-4)
					primaryVolume, otherVolume = 9680, 400
					verify()
					if r := resolve(); r.Status == modelcore.SelectionResolved {
						t.Fatal("merged sections silently rebound an old arm")
					}
					apply(workspace.CommandRequest{Type: "UNDO"})
					primaryVolume, otherVolume = 8640, 1440
					verify()
					if resolve().Status != modelcore.SelectionResolved {
						t.Fatal("undo lost section")
					}
				}
				return
			}
			edge := findP7TopologyPick(t, s, v, "EDGE", func(workspace.TopologyElementProperties, modelcore.PersistentSelection) bool { return true })
			apply(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &workspace.Feature{Type: "FILLET", BodyID: original, Length: 1, Selections: []workspace.FeatureSelection{{Selection: edge.Selection, SourceVersionID: edge.SourceVersionID}}}})
			apply(workspace.CommandRequest{Type: "SET_PARAMETER_VALUE", ParameterID: "parameter:" + pad.ID + ":length", Value: 50, Unit: "mm"})
			fillet := v.Part.Features[2]
			nextEdge := findP7TopologyPick(t, s, v, "EDGE", func(p workspace.TopologyElementProperties, _ modelcore.PersistentSelection) bool {
				return p.GeometryType == "LINE"
			})
			apply(workspace.CommandRequest{Type: "CREATE_MODIFY_FEATURE", Feature: &workspace.Feature{Type: "CHAMFER", BodyID: original, Length: .2, Selections: []workspace.FeatureSelection{{Selection: nextEdge.Selection, SourceVersionID: nextEdge.SourceVersionID}}}})
			head := v.Document.VersionID
			on := true
			r := request(workspace.CommandRequest{Type: "SET_FEATURE_SUPPRESSION", TargetID: pad.ID, ExpectedFeatureDigest: findP6FeatureDigest(t, v.StructureTree, pad.ID), Suppressed: &on})
			prev, e := s.PreviewCommand(ctx, id, r)
			if e != nil || prev.PreviewID == "" || prev.Artifact != nil || len(prev.SuppressionIssues) != 2 || prev.SuppressionIssues[1].Status != "BLOCKED" {
				t.Fatalf("impact %+v %v", prev.SuppressionIssues, e)
			}
			issue := prev.SuppressionIssues[0]
			if !strings.Contains(issue.Diagnostic, "MODIFIER_STOCK_MISSING") || issue.FeatureID != fillet.ID || issue.Status != "FAILED" || len(issue.Inputs) == 0 || issue.Inputs[0].FeatureID != pad.ID {
				t.Fatalf("wrong failure %+v", issue)
			}
			fresh, e := s.GetDocument(ctx, id)
			if e != nil || fresh.Document.VersionID != head {
				t.Fatal("preview moved Head", e)
			}
			r.PreviewID = prev.PreviewID
			commit(r)
			failed := func() {
				t.Helper()
				if v.Document.Health == nil || v.Document.Health.Severity != workspace.HealthNormal {
					t.Fatalf("unexpected Part health %+v", v.Document.Health)
				}
				if !v.Part.Features[1].Suppressed || v.Part.Features[2].EvaluationStatus != "FAILED" || v.Part.Bodies[0].DisplayFallback != nil || v.Part.Bodies[0].GeometryKey != "" {
					t.Fatal("suppression state")
				}

			}
			failed()
			apply(workspace.CommandRequest{Type: "UNDO"})
			if v.Part.Features[2].EvaluationStatus != "" || v.Part.Features[1].Suppressed {
				t.Fatal("undo")
			}
			apply(workspace.CommandRequest{Type: "REDO"})
			failed()
			apply(workspace.CommandRequest{Type: "CREATE_SKETCH", Plane: "XY"})
			if v.Part.Features[len(v.Part.Features)-1].Sketch == nil {
				t.Fatal("independent sketch creation failed")
			}
			failed()
		})
	}
}
