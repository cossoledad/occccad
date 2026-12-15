package workspace

import (
	"bytes"
	"fmt"
	"math"
	"strings"
	"unicode"

	"github.com/yofu/dxf"
	"github.com/yofu/dxf/color"
	"github.com/yofu/dxf/drawing"
	"github.com/yofu/dxf/entity"
	"github.com/yofu/dxf/insunit"
	"github.com/yofu/dxf/table"
)

type sheetDXF struct {
	drawing    *drawing.Drawing
	dashed     *table.LineType
	center     *table.LineType
	scale      float64
	names      map[string]bool
	wideStroke float64
}

func newSheetDXF(s DrawingSheet) (*sheetDXF, error) {
	d := dxf.NewDrawing()
	if err := d.SetVersion("AC1027"); err != nil {
		return nil, err
	}
	d.Header().InsUnit = insunit.Millimeters
	dashed, err := d.AddLineType("DASHED", "Dashed", 4/s.Scale, -2/s.Scale)
	if err != nil {
		return nil, err
	}
	return &sheetDXF{drawing: d, dashed: dashed, scale: s.Scale, names: map[string]bool{"0": true, "defpoints": true}}, nil
}

func (w *sheetDXF) layer(l DrawingLayer) error {
	// DXF symbol names cannot contain separators or control characters.
	base := strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || strings.ContainsRune("<>/\\\":;?*|,=`", r) {
			return '_'
		}
		return r
	}, strings.TrimSpace(l.Name))
	name := base
	for i := 2; w.names[strings.ToLower(name)]; i++ {
		name = fmt.Sprintf("%s_%d", base, i)
	}
	w.names[strings.ToLower(name)] = true
	lineType := dxf.DefaultLineType
	if l.CenterLine {
		if w.center == nil {
			var err error
			w.center, err = w.drawing.AddLineType("CENTER", "Center", 8/w.scale, -1.5/w.scale, 1/w.scale, -1.5/w.scale)
			if err != nil {
				return err
			}
		}
		lineType = w.center
	}
	if l.Dashed {
		lineType = w.dashed
	}
	layer, err := w.drawing.AddLayer(name, color.White, lineType, true)
	if err != nil {
		return err
	}
	r, g, b := layerRGB(l)
	layer.SetTrueColor(uint8(r), uint8(g), uint8(b))
	// DXF lineweights stop at 2.11 mm. Wide marks (including trimming
	// marks) use an actual model-space width, scaled like the paper geometry.
	w.wideStroke = 0
	if l.Width > 2.11 {
		w.wideStroke = l.Width / w.scale
	}
	layer.SetLineWeight(int(math.Round(min(l.Width, 2.11) * 100)))
	return nil
}
func (w *sheetDXF) entity(e DrawingEntity) error {
	var err error
	d := w.drawing
	switch e.Kind {
	case "POINT":
		_, err = d.Point(e.Point.X, e.Point.Y, 0)
	case "LINE":
		if w.wideStroke > 0 {
			line, err := d.LwPolyline(false, []float64{e.Start.X, e.Start.Y}, []float64{e.End.X, e.End.Y})
			if err != nil {
				return err
			}
			line.ConstantWidth = w.wideStroke
			return nil
		}
		_, err = d.Line(e.Start.X, e.Start.Y, 0, e.End.X, e.End.Y, 0)
	case "CIRCLE":
		_, err = d.Circle(e.Center.X, e.Center.Y, 0, e.Radius)
	case "ARC":
		degrees := func(v float64) float64 { return math.Mod(math.Mod(v*180/math.Pi, 360)+360, 360) }
		_, err = d.Arc(e.Center.X, e.Center.Y, 0, e.Radius, degrees(e.StartAngle), degrees(e.EndAngle))
	}
	return err
}

func (w *sheetDXF) dimension(d DrawingDimension, e DrawingEntity, g dimensionGraphic) error {
	xyz := func(p SketchPoint2) []float64 { return []float64{p.X, p.Y, 0} }
	var dim *entity.Dimension
	var err error
	switch d.Kind {
	case "ANGLE":
		at := func(t float64) []float64 {
			return xyz(SketchPoint2{e.Center.X + math.Cos(t), e.Center.Y + math.Sin(t)})
		}
		dim, err = w.drawing.AngularDimension(xyz(*e.Center), at(e.StartAngle), at(e.EndAngle), xyz(d.Position))
	case "X", "Y":
		if d.Kind == "Y" {
			dim, err = w.drawing.LinearDimension(xyz(*e.Start), xyz(*e.Point), xyz(d.Position), 90)
		} else {
			dim, err = w.drawing.LinearDimension(xyz(*e.Start), xyz(*e.Point), xyz(d.Position), 0)
		}
	case "LENGTH", "DISTANCE":
		dim, err = w.drawing.AlignedDimension(xyz(*e.Start), xyz(*e.End), xyz(d.Position))
	case "DIAMETER":
		dim, err = w.drawing.DiameterDimension(xyz(*e.Center), xyz(g.rim))
	case "RADIUS":
		dim, err = w.drawing.RadiusDimension(xyz(*e.Center), xyz(g.rim))
	}
	if err != nil {
		return err
	}
	// Retain a native DIMENSION and use the same user-positioned graphics
	// block as the sheet for readers that do not regenerate dimensions.
	if g.scaled || d.Kind == "ANGLE" {
		dim.Text = g.text
	}
	dim.TextMid = xyz(d.Position)
	dim.Flags |= entity.DIM_USER_TEXT
	block, err := w.drawing.Block(dim.BlockName)
	if err != nil {
		return err
	}
	block.Entities = nil
	for _, s := range g.lines {
		line := entity.NewLine()
		line.Start = xyz(s[0])
		line.End = xyz(s[1])
		block.Entities = append(block.Entities, line)
	}
	t := entity.NewText()
	t.Coord1 = xyz(d.Position)
	t.Coord2 = xyz(d.Position)
	t.Anchor(entity.CENTER_CENTER)
	t.Height = 3.5 / w.scale
	t.Value = g.text
	block.Entities = append(block.Entities, t)
	return nil
}
func (w *sheetDXF) finish() ([]byte, error) {
	var b bytes.Buffer
	if len(w.drawing.Entities()) > 0 {
		w.drawing.SetExt()
	}
	_, err := w.drawing.WriteTo(&b)
	return b.Bytes(), err
}

func (w *sheetDXF) text(p SketchPoint2, value string, h float64, align string, rotation float64) error {
	t, err := w.drawing.Text(value, p.X, p.Y, 0, h/w.scale)
	if err == nil {
		t.Rotation = rotation * 180 / math.Pi
		switch align {
		case "center":
			t.Anchor(entity.CENTER_BASE)
		case "right":
			t.Anchor(entity.RIGHT_BASE)
		}
	}
	return err
}
