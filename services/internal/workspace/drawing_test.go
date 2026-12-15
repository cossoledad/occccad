package workspace

import (
	"encoding/json"
	"errors"
	"math"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/occccad/occccad/internal/modelcore"
)

func drawingFixture() DrawingModel {
	m := newDrawing()
	m.Entities = append(m.Entities, DrawingEntity{ID: "a", LayerID: "outline", Kind: "LINE", Start: &SketchPoint2{}, End: &SketchPoint2{X: 12}})
	m.Dimensions = append(m.Dimensions, DrawingDimension{ID: "b", LayerID: "annotation", EntityID: "a", Kind: "LENGTH", Position: SketchPoint2{X: 6, Y: 5}})
	m.Constraints = append(m.Constraints, DrawingConstraint{ID: "c", Kind: "HORIZONTAL", References: []DrawingReference{{EntityID: "a", SubElement: "WHOLE"}}})
	return m
}
func TestDrawingValidation(t *testing.T) {
	if _, err := drawingFixture().planarInput(); err != nil {
		t.Fatal(err)
	}
	for name, edit := range map[string]func(*DrawingModel){
		"scale":           func(m *DrawingModel) { m.Sheet.Scale = 0 },
		"format":          func(m *DrawingModel) { m.Sheet.Format = "A7" },
		"identity":        func(m *DrawingModel) { m.Constraints[0].ID = m.Layers[0].ID },
		"layer":           func(m *DrawingModel) { m.Entities[0].LayerID = "missing" },
		"hidden-input":    func(m *DrawingModel) { m.Entities[0].Point = &SketchPoint2{} },
		"zero-length":     func(m *DrawingModel) { m.Entities[0].End.X = 0 },
		"color":           func(m *DrawingModel) { m.Layers[0].Color = "black" },
		"placement":       func(m *DrawingModel) { m.Dimensions[0].Position.Y = math.NaN() },
		"missing-support": func(m *DrawingModel) { m.Dimensions[0].EntityID = "deleted" },
		"dimension-type":  func(m *DrawingModel) { m.Dimensions[0].Kind = "RADIUS" },
		"geometry-type":   func(m *DrawingModel) { m.Constraints[0].Kind = "CONCENTRIC" },
		"reference":       func(m *DrawingModel) { m.Constraints[0].References[0].EntityID = "removed" },
	} {
		t.Run(name, func(t *testing.T) {
			m := drawingFixture()
			edit(&m)
			if _, err := m.planarInput(); !errors.Is(err, ErrValidation) {
				t.Fatalf("accepted malformed drawing %v", err)
			}
		})
	}
}
func TestDrawingLockAndSolverInputs(t *testing.T) {
	before := drawingFixture()
	before.Layers[0].Locked = true
	next := drawingFixture()
	next.Sheet.Scale = .5
	next.Dimensions[0].Position.Y = 10
	if err := checkDrawingLocks(before, next); err != nil {
		t.Fatal(err)
	}
	if len(affectedDrawingGeometry(before, next)) != 0 {
		t.Fatal("layout changes must preserve solved coordinates")
	}
	next.Entities[0].End.X = 22
	if checkDrawingLocks(before, next) == nil || len(affectedDrawingGeometry(before, next)) == 0 {
		t.Fatal("editing locked geometry while unlocking must fail")
	}
	next = drawingFixture()
	next.Constraints = nil
	if checkDrawingLocks(before, next) == nil {
		t.Fatal("deleted locked relation")
	}
}
func TestDrawingHistoryAndMetadata(t *testing.T) {
	doc := drawingDocument{Metadata: DocumentMetadata{Name: "Sheet"}, Drawing: drawingBook(newDrawing())}
	raw, _ := json.Marshal(doc)
	payload, _ := json.Marshal(drawingBook(drawingFixture()))
	command := modelcore.DomainCommand{CommandID: "draw", TypeURI: typeEditDrawing, SchemaVersion: 1, Payload: payload}
	if _, _, err := workspaceCommandRegistry.Apply("PART", raw, command); err == nil {
		t.Fatal("drawing mutation of Part")
	}
	next, set, err := workspaceCommandRegistry.Apply("DRAWING", raw, command)
	if err != nil {
		t.Fatal(err)
	}
	before, err := modelValues("DRAWING", raw, set)
	if err != nil {
		t.Fatal(err)
	}
	name := "Renamed"
	patch, _ := json.Marshal(PropertyUpdateRequest{Name: &name, Targets: []PropertyTarget{{Kind: "DOCUMENT", ID: "doc"}}})
	renamed, meta, err := applyDrawingProperties(next, patch)
	if err != nil {
		t.Fatal(err)
	}
	if meta.Changes[0].Target.SlotID != "document.metadata" {
		t.Fatal(meta)
	}
	undone, err := applyModelValues("DRAWING", renamed, before)
	if err != nil {
		t.Fatal(err)
	}
	var got drawingDocument
	if err = json.Unmarshal(undone, &got); err != nil || got.Metadata.Name != name || !reflect.DeepEqual(got.Drawing, doc.Drawing) {
		t.Fatalf("drawing undo changed metadata %v %v", got, err)
	}
	restored, err := applyDrawingHistory(renamed, map[modelcore.PropertyAddress]json.RawMessage{{EntityID: "doc", SlotID: "document.model"}: raw})
	if err != nil || modelcore.ValueDigest(restored) != modelcore.ValueDigest(undone) {
		t.Fatalf("whole-document restore %s %v", restored, err)
	}
	out, err := drawingEvaluation(next, set, "rev-2")
	if err != nil || out.revisionState != "READY" || out.modelHash == "" {
		t.Fatalf("history evaluation %v", err)
	}
}

func TestDrawingSolveClosureAndFixedGeometry(t *testing.T) {
	before := drawingFixture()
	for _, id := range []string{"b-line", "separate"} {
		before.Entities = append(before.Entities, DrawingEntity{ID: id, LayerID: "outline", Kind: "LINE", Start: &SketchPoint2{Y: 5}, End: &SketchPoint2{X: 2, Y: 5}})
	}
	before.Constraints = append(before.Constraints, DrawingConstraint{ID: "parallel", Kind: "PARALLEL", References: []DrawingReference{{"a", "WHOLE"}, {"b-line", "WHOLE"}}}, DrawingConstraint{ID: "fixed", Kind: "FIXED", References: []DrawingReference{{"separate", "WHOLE"}}})
	next := before
	next.Entities = append([]DrawingEntity(nil), before.Entities...)
	next.Entities[0].End = &SketchPoint2{X: 10}
	affected := affectedDrawingGeometry(before, next)
	if !affected["a"] || !affected["b-line"] || affected["separate"] {
		t.Fatal(affected)
	}
	next.Entities[2].End = &SketchPoint2{X: 10}
	if checkDrawingLocks(before, next) == nil {
		t.Fatal("fixed entity moved")
	}
}

func TestDrawingHistoryClearsOmittedFields(t *testing.T) {
	first := newDrawing()
	current := newDrawing()
	current.Views = []DrawingView{{ID: "v", Rotation: 1.5}}
	current.ProjectionLayers = current.projectionLayers()
	current.Dimensions = []DrawingDimension{{ID: "d", SecondID: "b"}}
	raw, _ := json.Marshal(drawingDocument{Drawing: drawingBook(current)})
	for _, withView := range []bool{false, true} {
		if withView {
			first.Views = []DrawingView{{ID: "v"}}
			first.Dimensions = []DrawingDimension{{ID: "d"}}
		}
		saved, _ := json.Marshal(drawingBook(first))
		restored, err := applyDrawingHistory(raw, map[modelcore.PropertyAddress]json.RawMessage{drawingAddress: saved})
		var got drawingDocument
		if err != nil || json.Unmarshal(restored, &got) != nil || !reflect.DeepEqual(got.Drawing, drawingBook(first)) {
			t.Fatal(string(restored), err)
		}
	}
}

func TestDrawingTitleSnapshot(t *testing.T) {
	s := newDrawing().Sheet
	s.Fields = map[string]string{"number": "123", "approver": "A", "date": "2020-01-01", "revision": "A"}
	at := time.Date(2026, 12, 31, 23, 30, 0, 0, time.FixedZone("west", -8*3600))
	setDrawingTitle(&s, "端盖", "张工", at)
	if s.Title != "端盖" || s.Fields["owner"] != "张工" || s.Fields["creator"] != "张工" || s.Fields["drawnDate"] != "2027-01-01" || len(s.Fields) != 5 {
		t.Fatalf("snapshot %+v", s)
	}
	frame := drawingFrame(s, 1, 1)
	var date, mark bool
	for _, n := range frame.Text {
		if n.ID == "drawnDate" && n.Text == "2027-01-01" {
			date = true
		}
		if n.ID == "date" {
			t.Error("draft has an issue date")
		}
	}
	for _, l := range frame.Lines {
		if l.ID == "axisYneg" && l.End.Y == -95 && l.Start.Y < l.End.Y {
			mark = true
		}
	}
	if !date || !mark {
		t.Fatal("A4 date or centering mark outside its cell")
	}
	setDrawingTitle(&s, strings.Repeat("板", 50), strings.Repeat("姓", 21), at)
	if len([]rune(s.Title)) != 40 || s.Fields["creator"] != "" || s.Fields["owner"] != "" {
		t.Fatal("clipped name", s)
	}
	setDrawingTitle(&s, "part", "A\nB", at)
	if s.Fields["owner"] != "" {
		t.Fatal("control character in name")
	}
}
