package workspace

import (
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

func validPaperText(s string, limit int) bool {
	return utf8.ValidString(s) && utf8.RuneCountInString(s) <= limit && strings.IndexFunc(s, func(r rune) bool {
		return unicode.IsControl(r) || r > 0xffff || r == 0xfffd || r == 0x2028 || r == 0x2029
	}) < 0
}
func paperSize(s DrawingSheet) (float64, float64) {
	size := map[string][2]float64{"A4": {297, 210}, "A3": {420, 297}, "A2": {594, 420}, "A1": {841, 594}, "A0": {1189, 841}}[s.Format]
	if s.Portrait {
		return size[1], size[0]
	}
	return size[0], size[1]
}

// Paper coordinates are millimetres from the sheet centre, independent of model zoom.
func emitPaper(w drawingWriter, s DrawingSheet) error {
	point := func(x, y float64) SketchPoint2 { return SketchPoint2{s.Center.X + x/s.Scale, s.Center.Y + y/s.Scale} }
	if !s.NoFrame {
		width, height := paperSize(s)
		l, r, b, t := 20-width/2, width/2-10, 10-height/2, height/2-10
		if err := w.layer(DrawingLayer{Name: "图框", Color: "#233851", Width: .7}); err != nil {
			return err
		}
		for _, line := range [][4]float64{{l, b, r, b}, {r, b, r, t}, {r, t, l, t}, {l, t, l, b}, {r - 180, b, r - 180, b + 18}, {r - 180, b + 18, r, b + 18}, {r - 60, b, r - 60, b + 18}, {r - 25, b, r - 25, b + 18}} {
			a, z := point(line[0], line[1]), point(line[2], line[3])
			if err := w.entity(DrawingEntity{Kind: "LINE", Start: &a, End: &z}); err != nil {
				return err
			}
		}
		ratio := fmt.Sprintf("%.5g:1", s.Scale)
		if s.Scale < 1 {
			ratio = fmt.Sprintf("1:%.5g", 1/s.Scale)
		}
		for _, label := range []struct {
			x    float64
			text string
		}{{-176, "TITLE"}, {-56, "SCALE"}, {-21, "SIZE"}} {
			if err := w.text(point(r+label.x, b+12), label.text, 2.5, ""); err != nil {
				return err
			}
		}
		for _, label := range []struct {
			x    float64
			text string
		}{{-176, s.Title}, {-56, ratio}, {-21, s.Format}} {
			if label.text != "" {
				if err := w.text(point(r+label.x, b+4), label.text, 3.5, ""); err != nil {
					return err
				}
			}
		}
	}
	if len(s.Notes) > 0 {
		if err := w.layer(DrawingLayer{Name: "文字", Color: "#233851", Width: .25}); err != nil {
			return err
		}
		for _, n := range s.Notes {
			if err := w.text(point(n.Position.X, n.Position.Y), n.Text, n.Height, n.Align); err != nil {
				return err
			}
		}
	}
	return nil
}
