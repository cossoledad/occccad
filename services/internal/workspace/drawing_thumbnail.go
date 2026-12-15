package workspace

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/occccad/occccad/internal/modelcore"
	"golang.org/x/image/draw"
	"golang.org/x/image/font"
	"golang.org/x/image/font/gofont/goregular"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/f64"
	"golang.org/x/image/math/fixed"
)

// A drawing cover uses the first sheet in persisted order, never the active tab.
func (s *Service) DrawingThumbnail(ctx context.Context, id, revision, actor string) ([]byte, error) {
	book, err := s.DrawingForExport(ctx, id, revision, actor)
	if err != nil {
		return nil, err
	}
	projections, err := s.drawingProjections(ctx, drawingBook(book.Sheets[0]))
	if err != nil {
		return nil, err
	}
	return renderDrawingThumbnail(ctx, book, projections)
}

const coverWidth, coverHeight = 640, 400
const coverSamples = 2

type coverWriter struct {
	ctx    context.Context
	sheet  DrawingSheet
	paper  *image.RGBA
	scale  float64
	ink    color.RGBA
	dashed bool
	width  float64
}

func renderDrawingThumbnail(ctx context.Context, book DrawingBook, projections map[string]*PartProjection) ([]byte, error) {
	page := book.Sheets[0]
	page.Sheet.number, page.Sheet.total = 1, len(book.Sheets)
	width, height := paperSize(page.Sheet)
	scale := coverSamples * math.Min((coverWidth-20)/width, (coverHeight-20)/height)
	w := coverWriter{ctx: ctx, sheet: page.Sheet, scale: scale, paper: image.NewRGBA(image.Rect(0, 0, int(width*scale), int(height*scale)))}
	draw.Draw(w.paper, w.paper.Bounds(), image.White, image.Point{}, draw.Src)
	if err := emitSheet(ctx, page, &w, projections); err != nil {
		return nil, err
	}
	return w.finish()
}
func (w *coverWriter) finish() ([]byte, error) {
	if err := w.ctx.Err(); err != nil {
		return nil, err
	}
	img := image.NewRGBA(image.Rect(0, 0, coverWidth, coverHeight))
	draw.Draw(img, img.Bounds(), image.NewUniform(color.RGBA{227, 234, 241, 255}), image.Point{}, draw.Src)
	x, y := w.paper.Rect.Dx()/coverSamples, w.paper.Rect.Dy()/coverSamples
	rect := image.Rect(0, 0, x, y).Add(image.Pt((coverWidth-x)/2, (coverHeight-y)/2))
	draw.BiLinear.Scale(img, rect, w.paper, w.paper.Bounds(), draw.Src, nil)
	var buf bytes.Buffer
	err := png.Encode(&buf, img)
	return buf.Bytes(), err
}
func (w *coverWriter) layer(l DrawingLayer) error {
	r, g, b := layerRGB(l)
	w.ink = color.RGBA{uint8(r), uint8(g), uint8(b), 255}
	w.dashed = l.Dashed || l.CenterLine
	w.width = math.Max(1.5, l.Width*w.scale)
	return w.ctx.Err()
}
func (w *coverWriter) pixel(p SketchPoint2) (float64, float64) {
	k := w.scale * w.sheet.Scale
	return float64(w.paper.Rect.Dx())/2 + (p.X-w.sheet.Center.X)*k, float64(w.paper.Rect.Dy())/2 - (p.Y-w.sheet.Center.Y)*k
}

// Clip in screen space before sampling. Work is bounded even for very large off-page geometry.
func (w *coverWriter) line(a, b SketchPoint2) {
	x, y := w.pixel(a)
	u, v := w.pixel(b)
	dx, dy := u-x, v-y
	lo, hi := 0., 1.
	clip := func(origin, delta, limit float64) bool {
		if delta == 0 {
			return origin >= -w.width && origin <= limit+w.width
		}
		l, h := (-w.width-origin)/delta, (limit+w.width-origin)/delta
		lo = math.Max(lo, math.Min(l, h))
		hi = math.Min(hi, math.Max(l, h))
		return lo <= hi
	}
	if !clip(x, dx, float64(w.paper.Rect.Dx())) || !clip(y, dy, float64(w.paper.Rect.Dy())) {
		return
	}
	length := math.Hypot(dx, dy)
	steps := max(1, int(math.Ceil((hi-lo)*length)))
	radius := w.width * .5
	for i := 0; i <= steps; i++ {
		t := lo + (hi-lo)*float64(i)/float64(steps)
		if w.dashed && math.Mod(t*length, 6*w.scale) > 4*w.scale {
			continue
		}
		px, py := x+t*dx, y+t*dy
		for j := int(math.Ceil(py - radius)); j <= int(py+radius); j++ {
			for k := int(math.Ceil(px - radius)); k <= int(px+radius); k++ {
				w.paper.SetRGBA(k, j, w.ink)
			}
		}
	}
}
func (w *coverWriter) entity(e DrawingEntity) error {
	switch e.Kind {
	case "LINE":
		w.line(*e.Start, *e.End)
	case "POINT":
		w.line(*e.Point, *e.Point)
	case "CIRCLE", "ARC":
		start, sweep := 0., 2*math.Pi
		if e.Kind == "ARC" {
			start, sweep = e.StartAngle, e.EndAngle-e.StartAngle
		}
		count := min(4096, max(8, int(math.Ceil(sweep*math.Sqrt(e.Radius*w.sheet.Scale*w.scale)))))
		at := func(t float64) SketchPoint2 {
			return SketchPoint2{e.Center.X + e.Radius*math.Cos(t), e.Center.Y + e.Radius*math.Sin(t)}
		}
		last := at(start)
		for i := 1; i <= count; i++ {
			next := at(start + sweep*float64(i)/float64(count))
			w.line(last, next)
			last = next
		}
	}
	return w.ctx.Err()
}
func (w *coverWriter) dimension(d DrawingDimension, _ DrawingEntity, g dimensionGraphic) error {
	for _, l := range g.lines {
		w.line(l[0], l[1])
	}
	p := d.Position
	p.Y -= 1.2 / w.sheet.Scale
	return w.text(p, g.text, 3.5, "center", 0)
}

var coverLatin = sync.OnceValues(func() (*opentype.Font, error) { return opentype.Parse(goregular.TTF) })

// API and Jobs independently identify the same renderer. A transient font
// read failure must not pin either process to a different digest for life.
type drawingCoverAssets struct {
	mu      sync.Mutex
	version string
	font    func() (*opentype.Font, error)
	retry   time.Time
}

func (a *drawingCoverAssets) load(now time.Time, path func() string) (string, func() (*opentype.Font, error)) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.version != "" && (a.retry.IsZero() || now.Before(a.retry)) {
		return a.version, a.font
	}
	data, err := os.ReadFile(path())
	if err != nil || len(data) == 0 {
		data = nil
		a.retry = now.Add(2 * time.Second)
		a.font = coverLatin
	} else {
		a.retry = time.Time{}
		a.font = sync.OnceValues(func() (*opentype.Font, error) { return opentype.Parse(data) })
	}
	policy := evaluatorVersion + "/" + drawingProjectionPolicy + "/" + modelcore.TopologyNamingPolicyDigest
	a.version = fmt.Sprintf("png-drawing-v3-first-sheet-%x", sha256.Sum256([]byte(fmt.Sprintf("%s/%x/%x", policy, sha256.Sum256(data), sha256.Sum256(goregular.TTF)))))
	return a.version, a.font
}

var drawingAssets drawingCoverAssets

func DrawingCoverVersion() string {
	version, _ := drawingAssets.load(time.Now(), drawingFontPath)
	return version
}

func (w *coverWriter) text(p SketchPoint2, value string, height float64, align string, rotation float64) error {
	if err := w.ctx.Err(); err != nil {
		return err
	}
	f, err := coverLatin()
	if err != nil {
		return err
	}
	if strings.IndexFunc(value, func(r rune) bool { return r > 255 }) >= 0 {
		_, loadFont := drawingAssets.load(time.Now(), drawingFontPath)
		if unicodeFont, err := loadFont(); err == nil {
			f = unicodeFont
		}
	}
	face, err := opentype.NewFace(f, &opentype.FaceOptions{Size: height * w.scale, DPI: 72})
	if err != nil {
		return err
	}
	defer face.Close()
	x, y := w.pixel(p)
	dx := 0.
	switch align {
	case "center":
		dx = -float64(font.MeasureString(face, value)) / 128
	case "right":
		dx = -float64(font.MeasureString(face, value)) / 64
	}
	sine, cosine := math.Sincos(rotation)
	// Transform one glyph at a time to bound temporary storage for long notes.
	src := image.NewUniform(w.ink)
	for _, r := range value {
		bounds, mask, offset, advance, ok := face.Glyph(fixed.Point26_6{}, r)
		if ok && !bounds.Empty() {
			tx, ty := dx+float64(bounds.Min.X), float64(bounds.Min.Y)
			matrix := f64.Aff3{cosine, sine, x + tx*cosine + ty*sine, -sine, cosine, y - tx*sine + ty*cosine}
			rect := image.Rectangle{Max: bounds.Size()}
			draw.BiLinear.Transform(w.paper, matrix, src, rect, draw.Over, &draw.Options{SrcMask: mask, SrcMaskP: offset})
		}
		dx += float64(advance) / 64
	}
	return w.ctx.Err()
}
