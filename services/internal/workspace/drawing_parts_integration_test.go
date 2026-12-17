//go:build integration

package workspace

import (
	"math"
	"testing"

	"github.com/google/uuid"
)

// Use the ordinary Part command, naming and HLR pipeline. Coordinates below are
// independent design dimensions, never the means of rebinding a saved reference.
func TestDrawingMechanicalParts(t *testing.T) {
	circle := func(x, y, r float64) SketchOperation {
		return workflowEntity(SketchEntity{ID: uuid.NewString(), Kind: "CIRCLE", Role: "PROFILE", Center: &SketchPoint2{x, y}, Radius: r})
	}
	rect := func(x, y float64) SketchOperation {
		return SketchOperation{Type: "ADD_RECTANGLE", First: &SketchPoint2{-x / 2, -y / 2}, Second: &SketchPoint2{x / 2, y / 2}}
	}
	line := func(a, b SketchPoint2) SketchOperation {
		return workflowEntity(SketchEntity{ID: uuid.NewString(), Kind: "LINE", Role: "PROFILE", Start: &a, End: &b})
	}
	arc := func(x, angle float64) SketchOperation {
		return workflowEntity(SketchEntity{ID: uuid.NewString(), Kind: "ARC", Role: "PROFILE", Center: &SketchPoint2{x, 0}, Radius: 5, StartAngle: angle, EndAngle: angle + math.Pi})
	}
	join := func(edges []SketchOperation) []SketchOperation {
		ops := append([]SketchOperation{}, edges...)
		for i, e := range edges {
			next := edges[(i+1)%len(edges)]
			ops = append(ops, workflowConstraint(SketchConstraint{ID: uuid.NewString(), Kind: "COINCIDENT", References: []SketchGeometryRef{workflowRef(e.Entity.ID, "END"), workflowRef(next.Entity.ID, "START")}}))
		}
		return ops
	}
	polygon := func(p ...SketchPoint2) (ops []SketchOperation) {
		for i, a := range p {
			ops = append(ops, line(a, p[(i+1)%len(p)]))
		}
		return join(ops)
	}
	t.Run("blindCavity", func(t *testing.T) {
		f := newSketchWorkflowFixture(t)
		axis := line(SketchPoint2{-5, 0}, SketchPoint2{30, 0})
		axis.Entity.Role = "CONSTRUCTION"
		profile := polygon(SketchPoint2{0, 0}, SketchPoint2{6, 0}, SketchPoint2{6, 10}, SketchPoint2{20, 10}, SketchPoint2{20, 15}, SketchPoint2{0, 15})
		f.edit(append(profile, axis)...)
		part := f.command(CommandRequest{Type: "CREATE_SOLID_FEATURE", Generator: "REVOLVE", Operation: "ADD", Angle: 360, AxisEntityID: axis.Entity.ID})
		p, err := f.service.PreviewPartProjection(f.ctx, f.documentID, part.Document.VersionID, "FRONT")
		if err != nil {
			t.Fatal(err)
		}
		var floor DrawingEntity
		walls := map[int]DrawingEntity{}
		for _, c := range p.Curves {
			if c.Kind != "LINE" || c.SupportID == "" {
				continue
			}
			e := p.shapes[c.SupportID]
			if math.Abs(e.Start.X-e.End.X) > 1e-6 {
				continue
			}
			if c.Hidden && math.Abs(e.Start.X-6) < 1e-6 {
				floor = e
			}
			if !c.Hidden {
				walls[int(math.Round(e.Start.X))] = e
			}
		}
		if floor.ID == "" {
			t.Fatalf("missing cavity floor: %+v", p.Curves)
		}
		for x, want := range map[int]float64{0: 6, 20: 14} {
			e := walls[x]
			d := DrawingDimension{Kind: "DISTANCE", EntityID: floor.ID, SecondID: e.ID}
			m, err := drawingMeasure(d, floor, e)
			if err != nil || math.Abs(math.Hypot(m.End.X-m.Start.X, m.End.Y-m.Start.Y)-want) > 1e-6 {
				t.Fatal(want, m, err)
			}
		}
	})
	t.Run("turnedHub", func(t *testing.T) {
		f := newSketchWorkflowFixture(t)
		axis := line(SketchPoint2{-5, 0}, SketchPoint2{65, 0})
		axis.Entity.Role = "CONSTRUCTION"
		profile := polygon(SketchPoint2{0, 5}, SketchPoint2{60, 5}, SketchPoint2{60, 10}, SketchPoint2{12, 10}, SketchPoint2{12, 18}, SketchPoint2{0, 18})
		f.edit(append(profile, axis)...)
		part := f.command(CommandRequest{Type: "CREATE_SOLID_FEATURE", Generator: "REVOLVE", Operation: "ADD", Angle: 360, AxisEntityID: axis.Entity.ID})
		for _, dir := range []string{"FRONT", "BACK", "TOP", "BOTTOM", "LEFT", "RIGHT"} {
			p, err := f.service.PreviewPartProjection(f.ctx, f.documentID, part.Document.VersionID, dir)
			if err != nil {
				t.Fatal(dir, err)
			}
			sizes := map[string]bool{}
			for _, a := range p.shapes {
				record := func(kind string, b DrawingEntity) {
					dim := DrawingDimension{Kind: kind, EntityID: a.ID, SecondID: b.ID, Position: SketchPoint2{70, 28}}
					if m, err := drawingMeasure(dim, a, b); err == nil {
						sizes[dimensionLayout(dim, m, 1).text] = true
					}
				}
				if a.Kind == "CIRCLE" {
					record("DIAMETER", DrawingEntity{})
				}
				if a.Kind == "LINE" {
					record("LENGTH", DrawingEntity{})
					for _, b := range p.shapes {
						if b.Kind == "LINE" {
							record("DISTANCE", b)
						}
					}
				}
			}
			want := []string{"12", "48", "60", "20", "36", "10"}
			if dir == "LEFT" || dir == "RIGHT" {
				want = []string{"Ø36", "Ø10"}
				if dir == "RIGHT" {
					want = append(want, "Ø20")
				} else {
					// Both rims of the smaller step coincide behind the shoulder.
					ink := 0
					for _, c := range p.Curves {
						if c.Kind == "CIRCLE" && math.Abs(c.Radius-10) < 1e-7 {
							ink++
							if !c.Hidden || c.SupportID != "" {
								t.Errorf("ambiguous shoulder rim: %+v", c)
							}
						}
					}
					if ink != 1 {
						t.Errorf("expected one hidden shoulder circle, got %d", ink)
					}
				}
			}
			for _, v := range want {
				if !sizes[v] {
					t.Errorf("%s missing %s, available %v", dir, v, sizes)
				}
			}
		}
	})
	slot := []SketchOperation{rect(80, 40), line(SketchPoint2{-15, -5}, SketchPoint2{15, -5}), arc(15, -math.Pi/2), line(SketchPoint2{15, 5}, SketchPoint2{-15, 5}), arc(-15, math.Pi/2)}
	for _, tc := range []struct {
		name                 string
		ops                  []SketchOperation
		width, height, depth float64
		front                []string
	}{
		{"block", []SketchOperation{rect(80, 34)}, 80, 34, 12, []string{"80", "34", "90°"}},
		{"shaft", []SketchOperation{circle(0, 0, 12)}, 24, 24, 60, []string{"Ø24"}},
		{"bushing", []SketchOperation{circle(0, 0, 18), circle(0, 0, 8)}, 36, 36, 27, []string{"Ø36", "Ø16"}},
		{"twoHolePlate", []SketchOperation{rect(90, 50), circle(-20, -6, 4), circle(20, 6, 4)}, 90, 50, 8, []string{"Ø8", "40", "12", "41.761", "19"}},
		{"flange", []SketchOperation{circle(0, 0, 40), circle(0, 0, 14), circle(28, 0, 3), circle(-28, 0, 3), circle(0, 28, 3), circle(0, -28, 3)}, 80, 80, 11, []string{"Ø80", "Ø28", "Ø6", "56"}},
		{"angleBracket", polygon(SketchPoint2{0, 0}, SketchPoint2{50, 0}, SketchPoint2{50, 6}, SketchPoint2{6, 6}, SketchPoint2{6, 38}, SketchPoint2{0, 38}), 50, 38, 30, []string{"6", "50", "38", "90°"}},
		{"wedge", polygon(SketchPoint2{0, 0}, SketchPoint2{40, 0}, SketchPoint2{10, 30}, SketchPoint2{0, 30}), 40, 30, 16, []string{"45°", "10", "30", "40"}},
		{"slottedPlate", append(slot[:1:1], join(slot[1:])...), 80, 40, 9, []string{"R5", "30", "10"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newSketchWorkflowFixture(t)
			f.edit(tc.ops...)
			part := f.command(CommandRequest{Type: "CREATE_SOLID_FEATURE", Generator: "LINEAR_EXTRUDE", Operation: "ADD", Length: tc.depth})
			for _, dir := range []string{"FRONT", "BACK", "LEFT", "RIGHT", "TOP", "BOTTOM"} {
				p, err := f.service.PreviewPartProjection(f.ctx, f.documentID, part.Document.VersionID, dir)
				if err != nil {
					t.Fatal(dir, err)
				}
				w, h := tc.width, tc.height
				switch dir {
				case "LEFT", "RIGHT":
					w = tc.depth
				case "TOP", "BOTTOM":
					h = tc.depth
				}
				left, right, low, high := math.Inf(1), math.Inf(-1), math.Inf(1), math.Inf(-1)
				include := func(x, y float64) { left = min(left, x); right = max(right, x); low = min(low, y); high = max(high, y) }
				var usable, hidden []DrawingEntity
				for _, c := range p.Curves {
					if c.Hidden {
						if c.SupportID != "" {
							hidden = append(hidden, p.shapes[c.SupportID])
						}
						continue
					}
					switch c.Kind {
					case "LINE":
						for _, v := range c.Points {
							include(v.X, v.Y)
						}
					case "CIRCLE":
						include(c.Center.X-c.Radius, c.Center.Y-c.Radius)
						include(c.Center.X+c.Radius, c.Center.Y+c.Radius)
					case "ARC": // Internal slot ends do not define overall stock size.
					default:
						t.Errorf("%s: unexpected nonanalytic outline %s", dir, c.Kind)
					}
					if c.SupportID != "" {
						usable = append(usable, p.shapes[c.SupportID])
					}
				}
				if !(math.Abs(right-left-w) < 1e-6 && math.Abs(high-low-h) < 1e-6) {
					t.Errorf("%s: %.4g × %.4g, want %g × %g", dir, right-left, high-low, w, h)
				}
				if len(usable) == 0 {
					t.Errorf("%s: no associative input", dir)
				}
				if dir == "TOP" {
					want := map[string][]string{"bushing": {"16"}, "twoHolePlate": {"8", "40"}, "flange": {"28"}, "slottedPlate": {"40"}}[tc.name]
					sizes := map[string]bool{}
					for _, a := range hidden {
						for _, b := range hidden {
							d := DrawingDimension{EntityID: a.ID, SecondID: b.ID, Kind: "DISTANCE", Position: SketchPoint2{46, 21}}
							if e, err := drawingMeasure(d, a, b); err == nil {
								sizes[dimensionLayout(d, e, 0.5).text] = true
							}
						}
					}
					for _, v := range want {
						if !sizes[v] {
							t.Errorf("TOP hidden line dimension %s unavailable, got %v", v, sizes)
						}
					}
					if tc.name == "flange" && len(hidden) != 6 || tc.name == "slottedPlate" && len(hidden) != 2 {
						t.Errorf("ambiguous hidden lines offered: %d", len(hidden))
					}
				}
				if dir != "FRONT" && dir != "BACK" {
					found := false
					for _, a := range usable {
						if a.Kind == "LINE" && math.Abs(math.Hypot(a.Start.X-a.End.X, a.Start.Y-a.End.Y)-tc.depth) < 1e-6 {
							dim := DrawingDimension{Kind: "LENGTH", EntityID: a.ID}
							_, err := drawingMeasure(dim, a, DrawingEntity{})
							if err == nil {
								found = true
								break
							}
						}
					}
					if !found {
						t.Errorf("%s: cannot dimension stock depth %g", dir, tc.depth)
					}
					continue
				}
				// Only count values reachable via the corresponding measurement operation.
				labels := map[string]bool{}
				record := func(a, b DrawingEntity, kind string) {
					d := DrawingDimension{Kind: kind, EntityID: a.ID, SecondID: b.ID, Position: SketchPoint2{70, 17}}
					if b.Kind == "CIRCLE" && a.Kind == "CIRCLE" {
						d.Anchor, d.SecondAnchor = "CENTER", "CENTER"
					}
					if e, err := drawingMeasure(d, a, b); err == nil {
						labels[dimensionLayout(d, e, .5).text] = true
					}
				}
				for _, a := range usable {
					switch a.Kind {
					case "LINE":
						record(a, DrawingEntity{}, "LENGTH")
					case "CIRCLE":
						record(a, DrawingEntity{}, "DIAMETER")
					case "ARC":
						record(a, DrawingEntity{}, "RADIUS")
					}
					for _, b := range usable {
						if a.ID == b.ID {
							continue
						}
						record(a, b, "DISTANCE")
						if a.Kind == "LINE" && b.Kind == "LINE" {
							record(a, b, "ANGLE")
						}
						if a.Kind != "LINE" && b.Kind != "LINE" {
							record(a, b, "X")
							record(a, b, "Y")
						}
					}
				}
				for _, want := range tc.front {
					if !labels[want] {
						t.Errorf("missing %s, got %v", want, labels)
					}
				}
			}
		})
	}
}
