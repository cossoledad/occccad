package workspace

import (
	"bytes"
	"context"
	"errors"
	"math"
	"testing"

	"github.com/yofu/dxf"
	"github.com/yofu/dxf/entity"
	"github.com/yofu/dxf/insunit"
)

func TestDrawingExport(t *testing.T) {
	m := drawingFixture()
	m.Sheet = DrawingSheet{Format: "A4", Scale: .5, Portrait: true, Center: SketchPoint2{X: 20}}
	m.Layers[2].Hidden = true
	m.Entities = append(m.Entities,
		DrawingEntity{ID: "hole", LayerID: "outline", Kind: "CIRCLE", Center: &SketchPoint2{X: 13}, Radius: 5},
		DrawingEntity{ID: "curve", LayerID: "detail", Kind: "ARC", Center: &SketchPoint2{Y: 2}, Radius: 6, StartAngle: -math.Pi / 2, EndAngle: math.Pi / 2},
		DrawingEntity{ID: "off", LayerID: "hidden", Kind: "POINT", Point: &SketchPoint2{X: 29}})
	m.Dimensions = append(m.Dimensions, DrawingDimension{ID: "diam", LayerID: "annotation", EntityID: "hole", Kind: "DIAMETER", Position: SketchPoint2{X: 36, Y: 24}})
	pdf, media, err := renderDrawing(t.Context(), m, "PDF", nil)
	if err != nil || media != "application/pdf" || !bytes.HasPrefix(pdf, []byte("%PDF")) || !bytes.Contains(pdf, []byte("595.28 841.89")) {
		t.Fatal(err, media, len(pdf))
	}
	data, media, err := renderDrawing(t.Context(), m, "DXF", nil)
	if err != nil || media != "image/vnd.dxf" {
		t.Fatal(err)
	}
	file, err := dxf.FromReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	if file.Header().InsUnit != insunit.Millimeters || len(file.Entities()) != 5 || file.Layers["虚线"] != nil {
		t.Fatal("units, visibility or entity count", file.Header().InsUnit, len(file.Entities()))
	}
	var dims int
	for _, item := range file.Entities() {
		switch e := item.(type) {
		case *entity.Circle:
			if e.Center[0] != 13 || e.Radius != 5 || e.Layer() != file.Layers["轮廓线"] {
				t.Fatal(e)
			}
		case *entity.Arc:
			if e.Angle[0] != 270 || e.Angle[1] != 90 {
				t.Fatal(e)
			}
		case *entity.Dimension:
			dims++
			if e.Type == entity.DIM_DIAMETER && (math.Abs(e.Measurement-10) > 1e-6 || e.TextMid[0] != 36 || e.TextMid[1] != 24) {
				t.Fatal(e)
			}
		case *entity.Line:
			if e.End[0] != 12 {
				t.Fatal(e)
			}
		default:
			t.Fatalf("unexpected entity %T", e)
		}
	}
	if dims != 2 {
		t.Fatal("dimensions lost")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, _, err = renderDrawing(ctx, m, "PDF", nil); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if _, _, err = renderDrawing(t.Context(), m, "STEP", nil); !errors.Is(err, ErrValidation) {
		t.Fatal(err)
	}
}

func TestDrawingProjectedExport(t *testing.T) {
	m := newDrawing()
	v := DrawingView{ID: "front", PartID: "00000000-0000-7000-8000-000000000001", RevisionID: "00000000-0000-7000-8000-000000000002", Direction: "FRONT", Scale: .5, Origin: SketchPoint2{X: 10}, Position: SketchPoint2{X: 30}, Entities: []DrawingEntity{}, Constraints: []DrawingConstraint{}, Links: []DrawingLink{}, Dimensions: []DrawingDimension{{ID: "diam", LayerID: "annotation", Kind: "DIAMETER", EntityID: "projected-bore", Position: SketchPoint2{X: 40}}}}
	m.Views = []DrawingView{v}
	bore := ProjectionCurve{SupportID: "projected-bore", Kind: "CIRCLE", Center: &SketchPoint2{X: 12}, Radius: 10}
	hidden := ProjectionCurve{Kind: "POLYLINE", Hidden: true, Points: []SketchPoint2{{}, {X: 2}, {X: 3, Y: 1}}}
	projections := map[string]*PartProjection{"FRONT": {Curves: []ProjectionCurve{bore, hidden}, shapes: map[string]DrawingEntity{bore.SupportID: bore.entity()}}}
	for _, show := range []bool{false, true} {
		m.Views[0].ShowHidden = show
		data, _, err := renderDrawing(t.Context(), m, "DXF", projections)
		if err != nil {
			t.Fatal(err)
		}
		file, err := dxf.FromReader(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		count := 0
		for _, item := range file.Entities() {
			switch e := item.(type) {
			case *entity.Circle:
				if e.Center[0] != 31 || e.Radius != 5 {
					t.Fatal(e)
				}
			case *entity.Dimension:
				if e.Text != "Ø20" || e.TextMid[0] != 45 {
					t.Fatalf("scaled text %q at %v", e.Text, e.TextMid)
				}
			case *entity.Line:
				count++
			}
		}
		if show && count != 2 || !show && count != 0 || len(file.Entities()) != count+2 {
			t.Fatal("hidden lines", count)
		}
	}
	m.Layers[3].Locked = true
	next := m
	next.Views = nil
	if checkViewLocks(m, next) == nil {
		t.Fatal("removed locked annotation with its view")
	}
	next.Views = []DrawingView{v, v}
	if _, err := next.planarInput(); err == nil {
		t.Fatal("accepted repeated view id")
	}
}
