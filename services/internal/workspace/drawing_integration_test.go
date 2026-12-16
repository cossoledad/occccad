//go:build integration

package workspace

import (
	"archive/zip"
	"bytes"
	"context"
	"io"
	"math"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
	"github.com/occccad/occccad/internal/testsupport"
	"google.golang.org/grpc"
)

func TestDrawingIndependentLifecycle(t *testing.T) {
	ctx := t.Context()
	db := testsupport.OpenDevelopmentDatabase(t)
	var solves atomic.Int32
	worker, closeWorker, err := geometry.OpenDevelopmentWorker(ctx, grpc.WithChainUnaryInterceptor(func(ctx context.Context, method string, req, reply any, cc *grpc.ClientConn, invoke grpc.UnaryInvoker, opts ...grpc.CallOption) error {
		start := time.Now()
		err := invoke(ctx, method, req, reply, cc, opts...)
		if strings.HasSuffix(method, "/SolveSketch") {
			solves.Add(1)
			t.Logf("SolveSketch worker RPC round trip %s", time.Since(start))
		}
		return err
	}))
	if err != nil {
		t.Fatal(err)
	}
	defer closeWorker()
	s := New(db, worker)
	actor := "00000000-0000-7000-8000-000000000001"
	create := CreateDocumentRequest{Type: "DRAWING", ActorID: actor, RequestID: uuid.NewString(), Name: "Drawing-" + uuid.NewString()[:8]}
	view, err := s.CreateDocument(ctx, create)
	if err != nil {
		t.Fatal(err)
	}
	id := view.Document.ID
	initial := view.Document.VersionID
	paper := view.Drawing.Sheets[0].Sheet
	var displayName string
	if err := db.QueryRow(ctx, `SELECT display_name FROM occccad.users WHERE id=$1`, actor).Scan(&displayName); err != nil {
		t.Fatal(err)
	}
	if paper.Title != create.Name || paper.Fields["owner"] != displayName || paper.Fields["date"] != "" || paper.Fields["drawnDate"] == "" || view.Document.CanUndo {
		t.Fatalf("initial title block %+v", paper)
	}
	if retried, err := s.CreateDocument(ctx, create); err != nil || retried.Document.VersionID != initial || !reflect.DeepEqual(retried.Drawing, view.Drawing) {
		t.Fatal("create retry", err)
	}
	input := drawingFixture()
	input.Sheet.Fields = map[string]string{"number": "N-021", "date": "2025-12-03", "approver": "QA", "revision": "B", "owner": "Original"}
	input.Entities[0].End.Y = 3
	req := CommandRequest{RequestID: uuid.NewString(), ActorID: actor, Type: "EDIT_DRAWING", VersionID: initial, Drawing: &DrawingBook{Sheets: []DrawingModel{input}}}
	preview, err := s.PreviewCommand(ctx, id, req)
	if err != nil || preview.Drawing == nil || preview.BaseVersionID != initial {
		t.Fatalf("preview %v", err)
	}
	if solves.Load() == 0 {
		t.Fatal("preview did not reach the worker")
	}
	check, err := s.GetDocument(ctx, id, actor)
	if err != nil || check.Document.VersionID != initial || len(check.Drawing.Sheets[0].Entities) != 0 {
		t.Fatal("preview wrote a revision", err)
	}
	apply := func(req CommandRequest) DocumentView {
		req.ActorID = actor
		if req.RequestID == "" {
			req.RequestID = uuid.NewString()
		}
		v, err := s.ApplyCommand(ctx, id, req)
		if err != nil {
			t.Fatal(req.Type, err)
		}
		return v
	}
	solved := apply(req)
	line := solved.Drawing.Sheets[0].Entities[0]
	if math.Abs(line.Start.Y-line.End.Y) > 1e-7 || !reflect.DeepEqual(solved.Drawing, preview.Drawing) {
		t.Fatal("solution differs from preview", line)
	}
	fixed := solved.Drawing.Sheets[0]
	fixed.Constraints = append(fixed.Constraints, DrawingConstraint{ID: "fix", Kind: "FIXED", References: []DrawingReference{{"a", "WHOLE"}}})
	previewFixed, err := s.PreviewCommand(ctx, id, CommandRequest{RequestID: uuid.NewString(), ActorID: actor, Type: "EDIT_DRAWING", VersionID: solved.Document.VersionID, Drawing: &DrawingBook{Sheets: []DrawingModel{fixed}}})
	if err != nil || len(previewFixed.Drawing.Sheets[0].Constraints) != 2 {
		t.Fatal("fixing a horizontal line must preserve alignment", err)
	}
	if apply(req).Document.VersionID != solved.Document.VersionID {
		t.Fatal("replayed command created another revision")
	}
	req.RequestID = uuid.NewString()
	if err = s.ExecuteCommand(ctx, id, req); err == nil || !strings.Contains(err.Error(), "DRAWING_BASE_REVISION_CHANGED") {
		t.Fatalf("stale update %v", err)
	}
	if len(apply(CommandRequest{Type: "UNDO"}).Drawing.Sheets[0].Entities) != 0 {
		t.Fatal("undo did not restore empty drawing")
	}
	redo := apply(CommandRequest{Type: "REDO"})
	if !reflect.DeepEqual(redo.Drawing, solved.Drawing) {
		t.Fatal("redo changed accepted solution")
	}
	layout := *redo.Drawing
	layout.Sheets[0].Sheet.Scale = .5
	previousCalls := solves.Load()
	page := apply(CommandRequest{Type: "EDIT_DRAWING", VersionID: redo.Document.VersionID, Drawing: &layout})
	if solves.Load() != previousCalls || !reflect.DeepEqual(page.Drawing.Sheets[0].Entities, redo.Drawing.Sheets[0].Entities) {
		t.Fatal("paper edit invalidated geometry")
	}
	for _, format := range []string{"PDF", "DXF"} {
		empty, _, err := s.DrawingExport(ctx, id, initial, format, actor)
		if err != nil {
			t.Fatal(err)
		}
		content, _, err := s.DrawingExport(ctx, id, solved.Document.VersionID, format, actor)
		if err != nil || len(content) == 0 || bytes.Equal(content, empty) || format == "DXF" && (!bytes.Contains(empty, []byte(create.Name)) || bytes.Contains(content, []byte(create.Name))) {
			t.Fatalf("%s export did not use pinned revision: %v", format, err)
		}
	}
	redo = apply(CommandRequest{Type: "UNDO"})
	title := "Draft-" + uuid.NewString()
	renamed, err := s.UpdateDocument(ctx, id, UpdateDocumentRequest{RequestID: uuid.NewString(), ActorID: actor, Name: title, VersionID: redo.Document.VersionID})
	if err != nil || renamed.Document.Name != title || !reflect.DeepEqual(renamed.Drawing, solved.Drawing) {
		t.Fatal("rename", err)
	}
	copyName := "Copy-" + uuid.NewString()[:8]
	copy, err := s.CopyDocument(ctx, id, CopyDocumentRequest{RequestID: uuid.NewString(), ActorID: actor, Name: copyName})
	if err != nil || copy.Document.ID == id {
		t.Fatal("copy", err)
	}
	copied := copy.Drawing.Sheets[0].Sheet
	if copied.Title != copyName || copied.Fields["owner"] != displayName || copied.Fields["creator"] != displayName || copied.Fields["drawnDate"] == "" || len(copied.Fields) != 5 {
		t.Fatalf("copy should have a fresh draft title block: %+v", copied)
	}
	expected := renamed.Drawing.Sheets[0]
	expected.Sheet.Title, expected.Sheet.Fields = copied.Title, copied.Fields
	if !reflect.DeepEqual(expected, copy.Drawing.Sheets[0]) {
		t.Fatal("copy changed geometry or sheet settings")
	}
	restored := apply(CommandRequest{Type: "RESTORE", VersionID: initial})
	if len(restored.Drawing.Sheets[0].Entities) != 0 || restored.Document.Name != title {
		t.Fatal("restore changed title or failed to restore definition")
	}
	if !reflect.DeepEqual(apply(CommandRequest{Type: "UNDO"}).Drawing, solved.Drawing) {
		t.Fatal("undo restore lost solved state")
	}
}

func TestDrawingProjectionFromPart(t *testing.T) {
	f := newSketchWorkflowFixture(t)
	hole, driver := uuid.NewString(), uuid.NewString()
	r := 10.
	var selection modelcore.PersistentSelection
	f.edit(SketchOperation{Type: "ADD_RECTANGLE", First: &SketchPoint2{X: -40, Y: -25}, Second: &SketchPoint2{X: 40, Y: 25}},
		workflowEntity(SketchEntity{ID: hole, Kind: "CIRCLE", Role: "PROFILE", Center: &SketchPoint2{X: 12}, Radius: 10}),
		workflowEntity(SketchEntity{ID: uuid.NewString(), Kind: "CIRCLE", Role: "PROFILE", Center: &SketchPoint2{X: -18}, Radius: 10}),
		SketchOperation{Type: "ADD_CONSTRAINT", Constraint: &SketchConstraint{ID: driver, Kind: "RADIUS", Unit: "mm", Value: &r, References: []SketchGeometryRef{{Target: "ENTITY", EntityID: hole, SubElement: "WHOLE"}}}})
	part := f.command(CommandRequest{Type: "CREATE_SOLID_FEATURE", Generator: "LINEAR_EXTRUDE", Operation: "ADD", Length: 15})
	snap, err := f.service.ReadModelSnapshot(f.ctx, f.documentID, part.Document.VersionID)
	if err != nil {
		t.Fatal(err)
	}
	inputs, err := f.service.drawingBodies(f.ctx, snap)
	if err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{"FRONT", "RIGHT", "TOP"} {
		out, err := f.service.projectPart(f.ctx, uuid.NewString(), dir, inputs)
		if err != nil {
			t.Fatal(err)
		}
		var circles, hidden int
		for _, c := range out.Curves {
			if c.Hidden {
				if dir == "RIGHT" && c.Kind == "LINE" && math.Abs(c.Points[0].Y) < 1e-6 && math.Abs(c.Points[1].Y) < 1e-6 {
					t.Fatalf("surface seam emitted as a hidden bore edge %v", c)
				}
				hidden++
				continue
			}
			if c.Kind == "CIRCLE" && c.Center.X > 0 {
				circles++
				if math.Abs(c.RadiusMm-10) > 1e-7 || math.Abs(c.Center.X-12) > 1e-7 || c.EdgeLocalId == 0 {
					t.Fatalf("invalid circle %v", c)
				}
				selection, err = f.service.BindPersistentSelection(f.ctx, f.documentID, BindPersistentSelectionRequest{SourceVersionID: snap.RevisionID, BodyID: c.BodyId, GeometryKey: part.Part.Bodies[0].GeometryKey, Kind: "EDGE", LocalID: c.EdgeLocalId})
				if err != nil {
					t.Fatal(err)
				}
			}
		}
		if dir == "FRONT" && circles != 1 || dir != "FRONT" && hidden < 2 {
			t.Fatalf("%s: %d circles, %d hidden, %v", dir, circles, hidden, out.Curves)
		}
	}

	s, ctx := f.service, f.ctx
	sheet, err := s.CreateDocument(ctx, CreateDocumentRequest{Type: "DRAWING", ActorID: f.actor, RequestID: uuid.NewString(), Name: "Plate-" + uuid.NewString(), MountPartID: f.documentID})
	if err != nil {
		t.Fatal(err)
	}
	id := sheet.Document.ID
	if sheet.Drawing.Sheets[0].Sheet.Title != part.Document.Name && len([]rune(part.Document.Name)) <= 40 {
		t.Fatal("mounted drawing title", sheet.Drawing.Sheets[0].Sheet.Title, part.Document.Name)
	}
	mounts, err := s.DrawingMounts(ctx, id, f.actor)
	if err != nil || len(mounts) != 1 || mounts[0].ID != f.documentID {
		t.Fatal("mount", mounts, err)
	}
	command := func(req CommandRequest) DocumentView {
		t.Helper()
		req.ActorID = f.actor
		req.RequestID = uuid.NewString()
		req.VersionID = sheet.Document.VersionID
		v, e := s.ApplyCommand(ctx, id, req)
		if e != nil {
			t.Fatal(req.Type, e)
		}
		return v
	}
	support := func(p PartProjection, right bool) string {
		for _, c := range p.Curves {
			if c.Kind == "CIRCLE" && (c.Center.X > 0) == right && c.SupportID != "" {
				return c.SupportID
			}
		}
		t.Fatalf("no named support in %v", p.Curves)
		return ""
	}
	t.Run("Isometric", func(t *testing.T) {
		p, err := s.PreviewPartProjection(ctx, f.documentID, snap.RevisionID, "ISO")
		if err != nil {
			t.Fatal(err)
		}
		rims, hidden := 0, 0
		for _, c := range p.Curves {
			if c.Hidden {
				hidden++
			}
			if e := c.Ellipse; e != nil {
				if c.SupportID != "" || c.Kind != "POLYLINE" {
					t.Fatal("rim exposed as circle")
				}
				if math.Abs(math.Hypot(e.Major.X, e.Major.Y)-10) < 1e-6 && math.Abs(math.Hypot(e.Minor.X, e.Minor.Y)-10/math.Sqrt(3)) < 1e-6 {
					rims++
				}
			}
		}
		if rims == 0 || hidden == 0 {
			t.Fatalf("isometric rims %d hidden %d", rims, hidden)
		}
		doc, err := s.CreateDocument(ctx, CreateDocumentRequest{Type: "DRAWING", ActorID: f.actor, RequestID: uuid.NewString(), Name: "ISO"})
		if err != nil {
			t.Fatal(err)
		}
		doc.Drawing.Sheets[0].Views = []DrawingView{{ID: "iso", Direction: "ISO", PartID: f.documentID, RevisionID: snap.RevisionID, Scale: 1}}
		doc, err = s.ApplyCommand(ctx, doc.Document.ID, CommandRequest{Type: "EDIT_DRAWING", ActorID: f.actor, RequestID: uuid.NewString(), VersionID: doc.Document.VersionID, Drawing: doc.Drawing})
		if err != nil {
			t.Fatal(err)
		}
		for _, format := range []string{"PDF", "DXF"} {
			if data, _, err := s.DrawingExport(ctx, doc.Document.ID, doc.Document.VersionID, format, f.actor); err != nil || len(data) < 512 {
				t.Fatal(format, err)
			}
		}
		if image, err := s.DrawingThumbnail(ctx, doc.Document.ID, doc.Document.VersionID, f.actor); err != nil || len(image) < 1024 {
			t.Fatal("cover", err)
		}
	})
	projection, err := s.PreviewPartProjection(ctx, f.documentID, snap.RevisionID, "FRONT")
	if err != nil {
		t.Fatal(err)
	}
	if len(projection.Curves) != 6 {
		t.Fatalf("expected four outline edges and two bores, got %d curves", len(projection.Curves))
	}
	side, err := s.PreviewPartProjection(ctx, f.documentID, snap.RevisionID, "TOP")
	if err != nil {
		t.Fatal(err)
	}
	visibleLines, hiddenLines := 0, 0
	for _, c := range side.Curves {
		if c.Kind != "LINE" {
			t.Fatalf("covered bore arcs leaked into side view: %v", c)
		}
		if c.Hidden {
			hiddenLines++
		} else {
			visibleLines++
		}
	}
	if visibleLines != 4 || hiddenLines != 4 {
		t.Fatal("side projection", visibleLines, hiddenLines)
	}
	t.Run("CrossInstanceConstraints", func(t *testing.T) {
		doc, err := s.CreateDocument(ctx, CreateDocumentRequest{Type: "DRAWING", ActorID: f.actor, RequestID: uuid.NewString(), Name: "Sheet-" + uuid.NewString(), MountPartID: f.documentID})
		if err != nil {
			t.Fatal(err)
		}
		var edge string
		for _, c := range side.Curves {
			if c.SupportID != "" && c.Kind == "LINE" && !c.Hidden {
				edge = c.SupportID
				break
			}
		}
		if edge == "" {
			t.Fatal("missing stable top edge")
		}
		a, b := supportKey("front", support(projection, true)), supportKey("top", edge)
		page := &doc.Drawing.Sheets[0]
		page.Views = []DrawingView{
			{ID: "front", PartID: f.documentID, RevisionID: snap.RevisionID, Direction: "FRONT", Scale: 1},
			{ID: "top", PartID: f.documentID, RevisionID: snap.RevisionID, Direction: "TOP", Scale: .5, Rotation: math.Pi / 2, Position: SketchPoint2{X: 60, Y: 50}},
		}
		page.Entities = []DrawingEntity{{ID: "bridge", Kind: "LINE", LayerID: "detail", Start: &SketchPoint2{X: 10}, End: &SketchPoint2{X: 58, Y: 42}}}
		page.Constraints = []DrawingConstraint{
			{ID: "center", Kind: "COINCIDENT", References: []DrawingReference{{"bridge", "START"}, {a, "CENTER"}}},
			{ID: "middle", Kind: "MIDPOINT", References: []DrawingReference{{"bridge", "END"}, {b, "WHOLE"}}},
		}
		page.Dimensions = []DrawingDimension{{ID: "gap", EntityID: a, Anchor: "CENTER", SecondID: b, SecondAnchor: "MID", Kind: "DISTANCE", LayerID: "annotation", Position: SketchPoint2{X: 70}}}
		apply := func() {
			t.Helper()
			doc, err = s.ApplyCommand(ctx, doc.Document.ID, CommandRequest{Type: "EDIT_DRAWING", VersionID: doc.Document.VersionID, ActorID: f.actor, RequestID: uuid.NewString(), Drawing: doc.Drawing})
			if err != nil {
				t.Fatal(err)
			}
			page = &doc.Drawing.Sheets[0]
			shapes := page.supports(map[string]*PartProjection{"FRONT": &projection, "TOP": &side})
			line := page.Entities[0]
			want := anchorPoint(shapes[b], "MID")
			if math.Hypot(line.End.X-want.X, line.End.Y-want.Y) > 1e-6 || math.Hypot(line.Start.X-12, line.Start.Y) > 1e-6 {
				t.Fatalf("line %+v -> %+v expected midpoint %+v", line.Start, line.End, want)
			}
			if len(page.Entities) != 1 || len(page.Constraints) != 2 || len(page.Dimensions) != 1 {
				t.Fatal("temporary geometry persisted")
			}
		}
		apply()
		page.Views[1].Position.X += 20
		apply()
		data, err := s.DrawingThumbnail(ctx, doc.Document.ID, doc.Document.VersionID, f.actor)
		if err != nil || len(data) < 1024 {
			t.Fatalf("cover %d %v", len(data), err)
		}
		// Moving a constrained local object alone must not partially change it.
		wrong := *page
		wrong.Entities = append([]DrawingEntity(nil), page.Entities...)
		wrong.Entities[0].Start = &SketchPoint2{X: 9}
		bad := drawingBook(wrong)
		if _, err := s.ApplyCommand(ctx, doc.Document.ID, CommandRequest{Type: "EDIT_DRAWING", VersionID: doc.Document.VersionID, ActorID: f.actor, RequestID: uuid.NewString(), Drawing: &bad}); err == nil || !strings.Contains(err.Error(), "DRAWING_TRANSFORM_CONFLICT") {
			t.Fatal("partial transform", err)
		}
		page.Constraints[1].Kind = "POINT_ON_OBJECT"
		apply()
		shapes := page.supports(map[string]*PartProjection{"FRONT": &projection, "TOP": &side})
		boundary := shapes[b]
		page.Entities = append(page.Entities, DrawingEntity{ID: "parallel", Kind: "LINE", LayerID: "detail", Start: &SketchPoint2{}, End: &SketchPoint2{X: 12, Y: 14}})
		page.Constraints = append(page.Constraints, DrawingConstraint{ID: "parallel-to-top", Kind: "PARALLEL", References: []DrawingReference{{b, "WHOLE"}, {"parallel", "WHOLE"}}})
		doc, err = s.ApplyCommand(ctx, doc.Document.ID, CommandRequest{Type: "EDIT_DRAWING", VersionID: doc.Document.VersionID, ActorID: f.actor, RequestID: uuid.NewString(), Drawing: doc.Drawing})
		if err != nil {
			t.Fatal(err)
		}
		solved := doc.Drawing.Sheets[0].Entities[1]
		if math.Abs((solved.End.X-solved.Start.X)*(boundary.End.Y-boundary.Start.Y)-(solved.End.Y-solved.Start.Y)*(boundary.End.X-boundary.Start.X)) > 1e-5 {
			t.Fatal("not parallel to projection")
		}
		if len(doc.Drawing.Sheets[0].Entities) != 2 {
			t.Fatal("solver construction edge leaked")
		}
	})
	ref := support(projection, true)
	gap, dia := 2., 30.
	front := &sheet.Drawing.Sheets[0]
	front.Views = []DrawingView{{ID: "front", PartID: f.documentID, RevisionID: snap.RevisionID, Direction: "FRONT", Scale: 1}}
	front.Entities = []DrawingEntity{{ID: "stock", Kind: "CIRCLE", LayerID: "detail", Center: &SketchPoint2{}, Radius: 12}, {ID: "rim", Kind: "CIRCLE", LayerID: "detail", Center: &SketchPoint2{}, Radius: 15}}
	ref = supportKey("front", ref)
	front.Dimensions = []DrawingDimension{{ID: "bore", EntityID: ref, Kind: "DIAMETER", LayerID: "annotation", Position: SketchPoint2{40, 30}}}
	front.Constraints = []DrawingConstraint{{ID: "size", Kind: "DIAMETER", Value: &dia, References: []DrawingReference{{EntityID: "rim", SubElement: "WHOLE"}}}}
	front.Links = []DrawingLink{{ID: "a", EntityID: "stock", SupportID: ref, Gap: &gap}, {ID: "b", EntityID: "rim", SupportID: ref}}
	left := supportKey("front", support(projection, false))
	front.Dimensions = append(front.Dimensions,
		DrawingDimension{ID: "pitch", EntityID: ref, Anchor: "CENTER", SecondID: left, SecondAnchor: "CENTER", Kind: "DISTANCE", LayerID: "annotation", Position: SketchPoint2{0, -35}},
		DrawingDimension{ID: "outer", EntityID: ref, Anchor: "QUAD_E", SecondID: left, SecondAnchor: "CENTER", Kind: "X", LayerID: "annotation", Position: SketchPoint2{0, -45}},
	)
	checkPitch := func(v DrawingModel, p PartProjection, outer string) {
		t.Helper()
		if len(v.Dimensions) != 3 {
			t.Fatal("missing dimensions", v.Dimensions)
		}
		for _, dim := range v.Dimensions[1:] {
			want := "30"
			if dim.ID == "outer" {
				want = outer
			}
			shapes := v.supports(map[string]*PartProjection{"FRONT": &p})
			result, err := drawingMeasure(dim, shapes[dim.EntityID], shapes[dim.SecondID])
			if err != nil || dimensionLayout(dim, result, v.Sheet.Scale).text != want {
				t.Fatalf("expected %s: %+v (%v)", want, dim, err)
			}
		}
	}
	checkPitch(*front, projection, "40")
	// The second page deliberately uses the same view ID. Its local link is
	// independent, but both pages must update against one source snapshot.
	second := newDrawing()
	second.ID, second.Name = "detail-page", "Detail"
	second.Views = []DrawingView{{ID: "front", PartID: f.documentID, RevisionID: snap.RevisionID, Direction: "FRONT", Scale: 1}}
	second.Entities = []DrawingEntity{{ID: "leader", Kind: "LINE", LayerID: "detail", Start: &SketchPoint2{}, End: &SketchPoint2{X: 26, Y: 2}}}
	second.Constraints = []DrawingConstraint{{ID: "h", Kind: "HORIZONTAL", References: []DrawingReference{{"leader", "WHOLE"}}}}
	second.Links = []DrawingLink{{ID: "pin", EntityID: "leader", SupportID: ref, Anchor: "CENTER", End: "START"}}
	// Import a real sketch dimension and attach a centre mark on the other
	// page. Both must update from the same pinned edge, including after undo.
	suggestions, err := s.PreviewDrawingSuggestions(ctx, f.documentID, snap.RevisionID, "FRONT", 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, candidate := range suggestions.Items {
		if candidate.Source.ConstraintID != driver {
			continue
		}
		if candidate.Reason != "" || candidate.Kind != "RADIUS" || supportKey("front", candidate.EntityID) != ref {
			t.Fatalf("wrong driver mapping: %+v", candidate)
		}
		second.Dimensions = []DrawingDimension{{ID: "radius", LayerID: "annotation", EntityID: ref, Kind: candidate.Kind, Position: SketchPoint2{30, 15}, Source: &candidate.Source}}
	}
	if len(second.Dimensions) != 1 {
		t.Fatal("missing sketch radius")
	}
	second.Entities = append(second.Entities, DrawingEntity{ID: "mark", LayerID: "annotation", Kind: "POINT", Point: &SketchPoint2{}, Construction: &DrawingConstruction{Kind: "mark", Inputs: []DrawingInput{{EntityID: ref}}, Arms: [4]float64{2, 2, 2, 2}}})
	sheet.Drawing.Sheets = append(sheet.Drawing.Sheets, second)
	sheet = command(CommandRequest{Type: "EDIT_DRAWING", Drawing: sheet.Drawing})
	leader := sheet.Drawing.Sheets[1].Entities[0]
	if math.Abs(leader.Start.X-12) > 1e-6 || math.Abs(leader.End.Y-leader.Start.Y) > 1e-6 {
		t.Fatal("line pin and relation", *leader.Start, *leader.End)
	}
	baseline := sheet.Document.VersionID
	outsider := uuid.NewString()
	if _, e := s.GetDocument(ctx, id, outsider); e == nil {
		t.Fatal("loaded projected definition without source access")
	}
	if _, _, e := s.DrawingExport(ctx, id, baseline, "DXF", outsider); e == nil {
		t.Fatal("exported projected definition without source access")
	}
	if _, e := s.DrawingThumbnail(ctx, id, baseline, outsider); e == nil {
		t.Fatal("rendered thumbnail without source access")
	}
	// A neighbouring hole must never substitute for the removed profile.
	resolve := func(v DocumentView) modelcore.SelectionResolution {
		result, err := f.service.ResolvePersistentSelection(f.ctx, f.documentID, ResolvePersistentSelectionRequest{
			Selection: selection, SourceVersionID: snap.RevisionID, TargetVersionID: v.Document.VersionID, PolicyDigest: modelcore.TopologyNamingPolicyDigest})
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	r = 12
	changed := f.edit(SketchOperation{Type: "UPDATE_CONSTRAINT_VALUE", ConstraintID: driver, Value: &r})
	res := resolve(changed)
	if res.Status != modelcore.SelectionResolved || len(res.Candidates) != 1 {
		t.Fatalf("changed radius: %v", res.Status)
	}
	current, err := f.service.PreviewPartProjection(f.ctx, f.documentID, changed.Document.VersionID, "FRONT")
	if err != nil {
		t.Fatal(err)
	}
	check := func(p PartProjection, radius float64) {
		t.Helper()
		visible := 0
		for _, c := range p.Curves {
			if !c.Hidden && c.Kind == "CIRCLE" && c.Center.X > 0 {
				visible++
				if math.Abs(c.Radius-radius) > 1e-6 {
					t.Fatalf("radius %v, expected %v", c.Radius, radius)
				}
			}
		}
		if visible != 1 {
			t.Fatalf("expected one visible right hole, got %d", visible)
		}
	}
	check(current, 12)
	preview := func(update *DrawingUpdate) CommandPreview {
		t.Helper()
		req := CommandRequest{ActorID: f.actor, RequestID: uuid.NewString(), VersionID: sheet.Document.VersionID, Type: "EDIT_DRAWING", DrawingUpdate: update}
		out, e := s.PreviewCommand(ctx, id, req)
		if e != nil {
			t.Fatal(e)
		}
		if out.BaseVersionID != sheet.Document.VersionID {
			t.Fatal("wrong preview base")
		}
		if out.DrawingDigest != "" {
			invalid := *update
			invalid.Digest = "stale"
			req.DrawingUpdate = &invalid
		}
		if e = s.ExecuteCommand(ctx, id, req); e == nil {
			t.Fatal("accepted unconfirmed update")
		}
		stored, e := s.GetDocument(ctx, id, f.actor)
		if e != nil || stored.Document.VersionID != sheet.Document.VersionID {
			t.Fatal("preview changed revision", e)
		}
		return out
	}
	bypass := drawingBook(sheet.Drawing.Sheets[0], sheet.Drawing.Sheets[1])
	bypass.Sheets[0].Views = append([]DrawingView{}, sheet.Drawing.Sheets[0].Views...)
	bypass.Sheets[0].Views[0].RevisionID = changed.Document.VersionID
	if e := s.ExecuteCommand(ctx, id, CommandRequest{ActorID: f.actor, RequestID: uuid.NewString(), VersionID: baseline, Type: "EDIT_DRAWING", Drawing: &bypass}); e == nil {
		t.Fatal("changed source without confirmation")
	}
	update := &DrawingUpdate{RevisionID: changed.Document.VersionID}
	out := preview(update)
	if out.DrawingDigest == "" || len(out.DrawingIssues) > 0 {
		t.Fatal(out.DrawingIssues)
	}
	detail := out.Drawing.Sheets[0]
	checkPitch(detail, current, "42")
	page := out.Drawing.Sheets[1]
	if len(page.Dimensions) != 1 || page.Dimensions[0].Source == nil || page.Dimensions[0].Source.ConstraintID != driver || len(page.Dimensions[0].Frozen) > 0 || math.Abs(page.Entities[1].Construction.Radius-12) > 1e-6 {
		t.Fatal("lost sketch provenance or stale mark", page)
	}

	if math.Abs(detail.Entities[0].Radius-14) > 1e-6 || math.Abs(detail.Entities[1].Radius-15) > 1e-6 {
		t.Fatal("wrong allowance or diameter", detail)
	}
	update.Digest = out.DrawingDigest
	sheet = command(CommandRequest{Type: "EDIT_DRAWING", DrawingUpdate: update})
	if !reflect.DeepEqual(sheet.Drawing, out.Drawing) {
		t.Fatal("accepted view differs")
	}
	sheet = command(CommandRequest{Type: "UNDO"})
	if sheet.Drawing.Sheets[0].Views[0].RevisionID != snap.RevisionID || sheet.Drawing.Sheets[0].Entities[0].Radius != 12 {
		t.Fatal("undo")
	}
	sheet = command(CommandRequest{Type: "REDO"})
	if !reflect.DeepEqual(sheet.Drawing, out.Drawing) {
		t.Fatal("redo")
	}
	for _, format := range []string{"PDF", "DXF"} {
		data, _, e := s.DrawingExport(ctx, id, baseline, format, f.actor)
		if e != nil || len(data) == 0 {
			t.Fatal(format, e)
		}
	}
	removed := f.edit(SketchOperation{Type: "UPDATE_ENTITY_ROLE", EntityID: hole, Role: "CONSTRUCTION"})
	if found := resolve(removed); found.Status == modelcore.SelectionResolved {
		t.Fatal("lost bore rebound to neighbour")
	}
	remaining, err := f.service.PreviewPartProjection(f.ctx, f.documentID, removed.Document.VersionID, "FRONT")
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	for _, c := range remaining.Curves {
		if c.Kind == "CIRCLE" && !c.Hidden {
			count++
			if math.Abs(c.Center.X+18) > 1e-6 {
				t.Fatalf("unexpected remaining circle %v", c)
			}
		}
	}
	if count != 1 {
		t.Fatalf("expected one surviving bore, got %d", count)
	}
	original, err := f.service.PreviewPartProjection(f.ctx, f.documentID, snap.RevisionID, "FRONT")
	if err != nil {
		t.Fatal(err)
	}
	check(original, 10)
	update = &DrawingUpdate{RevisionID: removed.Document.VersionID}
	broken := preview(update)
	if len(broken.DrawingIssues) != 3 || broken.DrawingIssues[0].SheetID == broken.DrawingIssues[1].SheetID || broken.DrawingDigest == "" {
		t.Fatal(broken.DrawingIssues)
	}
	update.Digest = broken.DrawingDigest
	sheet = command(CommandRequest{Type: "EDIT_DRAWING", DrawingUpdate: update})
	detached := sheet.Drawing.Sheets[0]
	if len(detached.Dimensions) != 3 {
		t.Fatal("lost measurement snapshot", detached.Dimensions)
	}
	for _, d := range detached.Dimensions[1:] {
		if len(d.Frozen) != 2 || d.EntityID != "" || d.SecondID != "" || d.SecondAnchor != "CENTER" || math.Abs(d.Frozen[0].Radius-12) > 1e-6 {
			t.Fatal("bore measurement not detached", d)
		}
	}
	if v := sheet.Drawing.Sheets[1]; !v.Entities[1].Construction.Detached || len(v.Dimensions[0].Frozen) == 0 {
		t.Fatal("removed bore left a live mark or sketch dimension")
	}
	if v := sheet.Drawing.Sheets[1]; !v.Links[0].Detached || v.Views[0].RevisionID != removed.Document.VersionID || math.Abs(v.Entities[0].Start.X-12) > 1e-6 {
		t.Fatal("second sheet lost line", v)
	}
	if !detached.Links[0].Detached || detached.Entities[0].Center.X < 0 || len(detached.Dimensions[0].Frozen) == 0 {
		t.Fatal(detached)
	}
	for _, format := range []string{"DXF", "PDF"} {
		data, _, e := s.DrawingExport(ctx, id, sheet.Document.VersionID, format, f.actor)
		if format == "DXF" && e == nil {
			archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
			if err != nil || len(archive.File) != 2 {
				t.Fatal("expected two DXFs", err)
			}
			for _, item := range archive.File {
				reader, err := item.Open()
				if err != nil {
					t.Fatal(err)
				}
				payload, err := io.ReadAll(reader)
				reader.Close()
				if err != nil || bytes.Contains(payload, []byte("\nDIMENSION\n")) {
					t.Fatal("stale dimension in DXF", item.Name, err)
				}
			}
		}
		if e != nil || len(data) == 0 {
			t.Fatal(format, e)
		}
	}
	sheet = command(CommandRequest{Type: "UNDO"})
	if sheet.Drawing.Sheets[0].Links[0].Detached || sheet.Drawing.Sheets[1].Links[0].Detached {
		t.Fatal("undo lost association")
	}
	sheet = command(CommandRequest{Type: "REDO"})
	if !reflect.DeepEqual(sheet.Drawing.Sheets[0], detached) {
		t.Fatal("redo rebound reference")
	}
	unmount := DrawingMountCommand{RequestID: uuid.NewString(), DrawingID: id}
	for i := 0; i < 2; i++ {
		if e := s.EditDrawingMount(ctx, f.documentID, f.actor, unmount); e != nil {
			t.Fatal(e)
		}
	}
	mounts, err = s.DrawingMounts(ctx, id, f.actor)
	if err != nil || len(mounts) != 0 {
		t.Fatal("unlink", err)
	}
	head, err := s.GetDocument(ctx, f.documentID, f.actor)
	if err != nil || head.Document.VersionID != removed.Document.VersionID {
		t.Fatal("part changed", err)
	}
}

func TestDrawingCylinderSilhouetteDistance(t *testing.T) {
	f := newSketchWorkflowFixture(t)
	id, driver := uuid.NewString(), uuid.NewString()
	r := 10.
	f.edit(workflowEntity(SketchEntity{ID: id, Kind: "CIRCLE", Role: "PROFILE", Center: &SketchPoint2{}, Radius: r}), SketchOperation{Type: "ADD_CONSTRAINT", Constraint: &SketchConstraint{ID: driver, Kind: "RADIUS", Unit: "mm", Value: &r, References: []SketchGeometryRef{{Target: "ENTITY", EntityID: id, SubElement: "WHOLE"}}}})
	part := f.command(CommandRequest{Type: "CREATE_SOLID_FEATURE", Generator: "LINEAR_EXTRUDE", Operation: "ADD", Length: 15})
	project := func(doc DocumentView, dir string) PartProjection {
		p, err := f.service.PreviewPartProjection(f.ctx, f.documentID, doc.Document.VersionID, dir)
		if err != nil {
			t.Fatal(err)
		}
		if len(p.Curves) != 4 {
			t.Fatalf("%s expected four outline lines: %+v", dir, p.Curves)
		}
		for _, c := range p.Curves {
			if c.Kind != "LINE" || c.Hidden {
				t.Fatalf("bad rim: %+v", c)
			}
		}
		return p
	}
	for _, dir := range []string{"TOP", "LEFT", "RIGHT", "BOTTOM"} {
		project(part, dir)
	}
	old := project(part, "TOP")
	refs := []string{}
	for key, sel := range old.sources {
		if sel.ExpectedType == modelcore.PersistentTopologyFace {
			refs = append(refs, key)
		}
	}
	if len(refs) != 2 || old.branches[refs[0]] == old.branches[refs[1]] {
		t.Fatalf("missing branches %v %+v", old.branches, old.Curves)
	}
	v := newDrawing()
	v.Views = []DrawingView{{ID: "side", PartID: f.documentID, Direction: "TOP", Scale: 1, RevisionID: part.Document.VersionID}}
	v.Dimensions = []DrawingDimension{{ID: "width", Kind: "DISTANCE", LayerID: "annotation", EntityID: supportKey("side", refs[0]), SecondID: supportKey("side", refs[1]), Position: SketchPoint2{0, 22}}}
	r = 13
	changed := f.edit(SketchOperation{Type: "UPDATE_CONSTRAINT_VALUE", ConstraintID: driver, Value: &r})
	next := project(changed, "TOP")
	previous, current := map[string]*PartProjection{"TOP": &old}, map[string]*PartProjection{"TOP": &next}
	issues, err := f.service.retargetDrawing(f.ctx, v, &v, previous, current, v.supports(previous), v.supports(current))
	if err != nil || len(issues) != 0 {
		t.Fatal(issues, err)
	}
	dim := v.Dimensions[0]
	shapes := v.supports(map[string]*PartProjection{"TOP": &next})
	e, err := drawingMeasure(dim, shapes[dim.EntityID], shapes[dim.SecondID])
	if err != nil || math.Abs(math.Hypot(e.End.X-e.Start.X, e.End.Y-e.Start.Y)-26) > 1e-6 {
		t.Fatal("wrong diameter", e, err)
	}
}
