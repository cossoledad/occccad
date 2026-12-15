package workspace

import (
	"bytes"
	"fmt"
	"math"
	"os"
	"strings"

	"github.com/go-pdf/fpdf"
)

type sheetPDF struct {
	unicodeReady  bool
	pdf           *fpdf.Fpdf
	sheet         DrawingSheet
	width, height float64
}

func newSheetPDF(s DrawingSheet) *sheetPDF {
	w, h := paperSize(s)
	pdf := fpdf.NewCustom(&fpdf.InitType{UnitStr: "mm", OrientationStr: "P", Size: fpdf.SizeType{Wd: w, Ht: h}})
	pdf.SetMargins(0, 0, 0)
	pdf.SetAutoPageBreak(false, 0)
	pdf.AddPage()
	pdf.SetFont("Helvetica", "", 3.5*72/25.4)
	return &sheetPDF{pdf: pdf, sheet: s, width: w, height: h}
}
func (w *sheetPDF) addSheet(s DrawingSheet) {
	w.sheet = s
	w.width, w.height = paperSize(s)
	w.pdf.AddPageFormat("P", fpdf.SizeType{Wd: w.width, Ht: w.height})
	w.pdf.SetFont("Helvetica", "", 3.5*72/25.4)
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
	if l.CenterLine {
		dash = []float64{8, 1.5, 1, 1.5}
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

func (w *sheetPDF) text(p SketchPoint2, value string, h float64, align string, rotation float64) error {
	font := "Helvetica"
	if strings.IndexFunc(value, func(r rune) bool { return r > 126 }) >= 0 {
		font = "SheetUnicode"
		if !w.unicodeReady {
			path := drawingFontPath()
			data, err := os.ReadFile(path)
			if err != nil {
				return fmt.Errorf("PDF: configure OCCCCAD_DRAWING_FONT with a Unicode TrueType font")
			}
			w.pdf.AddUTF8FontFromBytes(font, "", data)
			if err := w.pdf.Error(); err != nil {
				return err
			}
			w.unicodeReady = true
		}
	}
	w.pdf.SetFont(font, "", h*72/25.4)
	if w.pdf.GetStringWidth(value) <= 0 {
		return fmt.Errorf("PDF: unsupported text")
	}
	x, y := w.paper(p)
	if rotation != 0 {
		w.pdf.TransformBegin()
		w.pdf.TransformRotate(rotation*180/math.Pi, x, y)
		defer w.pdf.TransformEnd()
	}
	switch align {
	case "center":
		x -= w.pdf.GetStringWidth(value) / 2
	case "right":
		x -= w.pdf.GetStringWidth(value)
	}
	w.pdf.Text(x, y, value)
	return w.pdf.Error()
}

func drawingFontPath() string {
	path := os.Getenv("OCCCCAD_DRAWING_FONT")
	if path == "" {
		for _, candidate := range []string{"/usr/share/fonts/truetype/noto/NotoSansSC-Regular.ttf", "/mnt/c/Windows/Fonts/NotoSansSC-VF.ttf"} {
			if _, err := os.Stat(candidate); err == nil {
				path = candidate
				break
			}
		}
	}
	return path
}
