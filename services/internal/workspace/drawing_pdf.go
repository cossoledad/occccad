package workspace

import (
	"bytes"
	"math"
	"strings"

	"github.com/go-pdf/fpdf"
)

type sheetPDF struct {
	pdf           *fpdf.Fpdf
	sheet         DrawingSheet
	width, height float64
}

func newSheetPDF(s DrawingSheet) *sheetPDF {
	sizes := map[string][2]float64{"A4": {297, 210}, "A3": {420, 297}, "A2": {594, 420}, "A1": {841, 594}, "A0": {1189, 841}}
	size := sizes[s.Format]
	w, h := size[0], size[1]
	if s.Portrait {
		w, h = h, w
	}
	pdf := fpdf.NewCustom(&fpdf.InitType{UnitStr: "mm", OrientationStr: "P", Size: fpdf.SizeType{Wd: w, Ht: h}})
	pdf.SetMargins(0, 0, 0)
	pdf.SetAutoPageBreak(false, 0)
	pdf.AddPage()
	pdf.SetFont("Helvetica", "", 3.5*72/25.4)
	return &sheetPDF{pdf, s, w, h}
}
func (w *sheetPDF) paper(p SketchPoint2) (float64, float64) {
	s := w.sheet
	return w.width/2 + (p.X-s.Center.X)*s.Scale, w.height/2 - (p.Y-s.Center.Y)*s.Scale
}
func (w *sheetPDF) layer(l DrawingLayer) error {
	p := w.pdf
	p.SetDrawColor(layerRGB(l))
	p.SetTextColor(layerRGB(l))
	p.SetLineWidth(l.Width)
	var dash []float64
	if l.Dashed {
		dash = []float64{4, 2}
	}
	p.SetDashPattern(dash, 0)
	return p.Error()
}
func (w *sheetPDF) line(a, b SketchPoint2) {
	x, y := w.paper(a)
	u, v := w.paper(b)
	w.pdf.Line(x, y, u, v)
}
func (w *sheetPDF) entity(e DrawingEntity) error {
	switch e.Kind {
	case "LINE":
		w.line(*e.Start, *e.End)
	case "POINT":
		x, y := w.paper(*e.Point)
		w.pdf.Circle(x, y, .4, "D")
	case "ARC", "CIRCLE":
		x, y := w.paper(*e.Center)
		r := e.Radius * w.sheet.Scale
		// Use the same cubic construction as the SVG sheet. The library's
		// default Arc uses a coarser tangent approximation at large radii.
		start, sweep := 0., 2*math.Pi
		if e.Kind == "ARC" {
			start, sweep = e.StartAngle, e.EndAngle-e.StartAngle
		}
		count := int(math.Ceil(sweep / (math.Pi / 4)))
		step := sweep / float64(count)
		k := 4. / 3 * math.Tan(step/4) * r
		sa, ca := math.Sincos(start)
		w.pdf.MoveTo(x+r*ca, y-r*sa)
		for i := 1; i <= count; i++ {
			sb, cb := math.Sincos(start + float64(i)*step)
			w.pdf.CurveBezierCubicTo(x+r*ca-k*sa, y-r*sa-k*ca, x+r*cb+k*sb, y-r*sb+k*cb, x+r*cb, y-r*sb)
			sa, ca = sb, cb
		}
		w.pdf.DrawPath("D")
	}
	return w.pdf.Error()
}
func (w *sheetPDF) dimension(d DrawingDimension, _ DrawingEntity, g dimensionGraphic) error {
	for _, s := range g.lines {
		w.line(s[0], s[1])
	}
	x, y := w.paper(d.Position)
	// Helvetica core font uses WinAnsi.
	text := strings.ReplaceAll(g.text, "Ø", "\xd8")
	text = strings.ReplaceAll(text, "°", "\xb0")
	w.pdf.Text(x-w.pdf.GetStringWidth(text)/2, y+1.2, text)
	return w.pdf.Error()
}
func (w *sheetPDF) finish() ([]byte, error) {
	var b bytes.Buffer
	err := w.pdf.Output(&b)
	return b.Bytes(), err
}
