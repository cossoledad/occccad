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
		frame := drawingFrame(s, max(1, s.number), max(1, s.total))
		for _, layer := range []DrawingLayer{{ID: "border", Name: "图框", Color: "#233851", Width: .7}, {ID: "grid", Name: "分区", Color: "#435667", Width: .35}, {ID: "trim", Name: "裁切", Color: "#233851", Width: 5}} {
			if err := w.layer(layer); err != nil {
				return err
			}
			for _, line := range frame.Lines {
				if line.LayerID != layer.ID {
					continue
				}
				a, z := point(line.Start.X, line.Start.Y), point(line.End.X, line.End.Y)
				line.Start, line.End = &a, &z
				if err := w.entity(line); err != nil {
					return err
				}
			}
		}
		if err := w.layer(DrawingLayer{Name: "图签", Color: "#233851", Width: .25}); err != nil {
			return err
		}
		for _, n := range frame.Text {
			if err := w.text(point(n.Position.X, n.Position.Y), n.Text, n.Height, n.Align, n.Rotation); err != nil {
				return err
			}
		}
	}
	if len(s.Notes) > 0 {
		if err := w.layer(DrawingLayer{Name: "文字", Color: "#233851", Width: .25}); err != nil {
			return err
		}
		for _, n := range s.Notes {
			if err := w.text(point(n.Position.X, n.Position.Y), n.Text, n.Height, n.Align, n.Rotation); err != nil {
				return err
			}
		}
	}
	return nil
}

// The same paper-space primitives drive display, hit testing, PDF and DXF.
// Keys describe template roles, never a CAD topology index.
type DrawingFrame struct {
	Lines []DrawingEntity `json:"lines"`
	Text  []DrawingNote   `json:"text"`
}

var titleFieldLimits = map[string]int{"owner": 20, "number": 16, "revision": 4, "creator": 14, "approver": 14, "date": 10, "drawnDate": 10, "type": 14, "status": 10}

func drawingFrame(s DrawingSheet, page, total int) DrawingFrame {
	f := DrawingFrame{Lines: []DrawingEntity{}, Text: []DrawingNote{}}
	if s.NoFrame {
		return f
	}
	skip := map[string]bool{}
	for _, key := range s.Omit {
		skip[key] = true
	}
	line := func(key, layer string, x, y, u, v float64) {
		if !skip[key] {
			f.Lines = append(f.Lines, DrawingEntity{ID: key, LayerID: layer, Kind: "LINE", Start: &SketchPoint2{x, y}, End: &SketchPoint2{u, v}})
		}
	}
	text := func(key, value string, x, y, h float64, align string) {
		if value != "" && !skip[key] {
			f.Text = append(f.Text, DrawingNote{ID: key, Text: value, Height: h, Position: SketchPoint2{x, y}, Align: align})
		}
	}
	w, h := paperSize(s)
	l, r, b, t := 20-w/2, w/2-10, 10-h/2, h/2-10
	line("bottom", "border", l, b, r, b)
	line("top", "border", l, t, r, t)
	line("left", "border", l, b, l, t)
	line("right", "border", r, b, r, t)
	counts := map[string][2]int{"A0": {24, 16}, "A1": {16, 12}, "A2": {12, 8}, "A3": {8, 6}, "A4": {6, 4}}[s.Format]
	nx, ny := counts[0], counts[1]
	if s.Portrait {
		nx, ny = ny, nx
	}
	titleLeft := r - 180
	for _, side := range []float64{-1, 1} {
		sy := side * t
		sx := r
		if side < 0 {
			sx = l
		}
		tag := "pos"
		if side < 0 {
			tag = "neg"
		}
		end := sy - side*10
		// Keep the centering mark out of the title block on narrower sheets.
		if side < 0 && titleLeft <= 0 {
			end = sy
		}
		line("axisY"+tag, "border", 0, sy+side*5, 0, end)
		line("axisX"+tag, "border", sx+side*5, 0, sx-side*10, 0)
		if s.Format == "A4" && side < 0 {
			continue
		}
		line("zonesY"+tag, "grid", l-5, sy+side*5, r+5, sy+side*5)
		line("zonesX"+tag, "grid", sx+side*5, b-5, sx+side*5, t+5)
		for i := 0; i < nx; i++ {
			x := float64(i-nx/2) * 50
			u := x + 50
			if i == 0 {
				x = l - 5
			} else if x != 0 {
				line(fmt.Sprintf("col%s%d", tag, i), "grid", x, sy, x, sy+side*5)
			}
			if i == nx-1 {
				u = r + 5
			}
			text(fmt.Sprintf("num%s%d", tag, i), fmt.Sprint(i+1), (x+u)/2, sy+side*2.5-1.2, 3.5, "center")
		}
		for i := 0; i < ny; i++ {
			y := float64(ny/2-i) * 50
			u := y - 50
			if i == 0 {
				y = t + 5
			} else if y != 0 {
				line(fmt.Sprintf("row%s%d", tag, i), "grid", sx, y, sx+side*5, y)
			}
			if i == ny-1 {
				u = b - 5
			}
			text(fmt.Sprintf("alpha%s%d", tag, i), string("ABCDEFGHJKLMNPQRSTUVWXYZ"[i]), sx+side*2.5, (y+u)/2-1.2, 3.5, "center")
		}
	}
	for _, x := range []float64{-1, 1} {
		for _, y := range []float64{-1, 1} {
			key := fmt.Sprintf("trim%.0f-%.0f", x, y)
			line(key+"h", "trim", x*w/2, y*(h/2-2.5), x*(w/2-10), y*(h/2-2.5))
			line(key+"v", "trim", x*(w/2-2.5), y*h/2, x*(w/2-2.5), y*(h/2-10))
		}
	}
	// 180 mm title block. Field layout is a project convention.
	x := titleLeft
	line("titleLeft", "border", x, b, x, b+32)
	line("titleTop", "border", x, b+32, r, b+32)
	for _, offset := range []float64{10, 20} {
		line(fmt.Sprintf("level%.0f", offset), "grid", x, b+offset, r, b+offset)
	}
	field := func(key, label, value string, dx, dy, width float64) {
		if dx > 0 {
			height := 10.
			if dy == 20 {
				height = 12
			}
			line("divider"+key, "grid", x+dx, b+dy, x+dx, b+dy+height)
		}
		text("label"+key, label, x+dx+1.5, b+dy+6.8, 2.1, "")
		size := 3.5
		if n := utf8.RuneCountInString(value); n > 0 {
			size = min(size, (width-3)/float64(n))
		}
		text(key, value, x+dx+1.5, b+dy+1.4, size, "")
	}
	ratio := fmt.Sprintf("%.5g:1", s.Scale)
	if s.Scale < 1 {
		ratio = fmt.Sprintf("1:%.5g", 1/s.Scale)
	}
	field("title", "TITLE", s.Title, 0, 20, 110)
	field("owner", "OWNER", s.Fields["owner"], 110, 20, 70)
	field("number", "DOCUMENT NO.", s.Fields["number"], 0, 10, 60)
	field("type", "TYPE", s.Fields["type"], 60, 10, 42)
	field("revision", "REV.", s.Fields["revision"], 102, 10, 18)
	field("status", "STATUS", s.Fields["status"], 120, 10, 33)
	field("page", "SHEET", fmt.Sprintf("%d / %d", page, total), 153, 10, 27)
	field("creator", "DRAWN BY", s.Fields["creator"], 0, 0, 34)
	field("drawnDate", "DRAWN DATE", s.Fields["drawnDate"], 34, 0, 30)
	field("approver", "APPROVED BY", s.Fields["approver"], 64, 0, 32)
	field("date", "ISSUE DATE", s.Fields["date"], 96, 0, 30)
	field("scale", "SCALE", ratio, 126, 0, 27)
	field("size", "SIZE", s.Format, 153, 0, 27)
	return f
}
