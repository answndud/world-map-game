package main

import (
	"bytes"
	"fmt"
	"html/template"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"io/fs"
	"math"
	"net/http"
	"strings"
	"sync"
	"time"
)

// 공유 그림은 어두운 지구와 밝기가 다른 점 다섯 개뿐이다. 나라와 위치는 넣지 않는다.
type cardMaker struct {
	base  *image.RGBA
	mu    sync.Mutex
	cache map[string][]byte
}

func newCardMaker(data fs.FS) (*cardMaker, error) {
	b, err := fs.ReadFile(data, "data/share.jpg")
	if err != nil {
		return nil, err
	}
	src, err := jpeg.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	base := image.NewRGBA(src.Bounds())
	draw.Draw(base, base.Bounds(), src, src.Bounds().Min, draw.Src)
	return &cardMaker{base: base, cache: map[string][]byte{}}, nil
}

func (m *cardMaker) make(levels []int) []byte {
	key := fmt.Sprint(levels)
	m.mu.Lock()
	defer m.mu.Unlock()
	if b, ok := m.cache[key]; ok {
		return b
	}
	img := image.NewRGBA(m.base.Bounds())
	copy(img.Pix, m.base.Pix)
	w, h := img.Bounds().Dx(), img.Bounds().Dy()
	gap := 118.0
	for i, level := range levels {
		glow(img, float64(w)/2+(float64(i)-float64(len(levels)-1)/2)*gap, float64(h)*0.56, float64(level)/100)
	}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, img, &jpeg.Options{Quality: 88}); err != nil {
		panic(err)
	}
	if len(m.cache) >= 128 {
		clear(m.cache)
	}
	m.cache[key] = out.Bytes()
	return out.Bytes()
}

// glow 는 점 하나를 그린다. 못 맞힌 문제는 불빛 없이 차가운 고리만 남긴다.
func glow(img *image.RGBA, cx, cy, level float64) {
	const reach = 130
	for y := int(cy) - reach; y <= int(cy)+reach; y++ {
		for x := int(cx) - reach; x <= int(cx)+reach; x++ {
			if !(image.Point{X: x, Y: y}).In(img.Bounds()) {
				continue
			}
			r := math.Hypot(float64(x)-cx, float64(y)-cy)
			var add [3]float64
			if level == 0 {
				a := math.Max(0, 1-math.Abs(r-15)/1.8)
				add = [3]float64{74 * a, 94 * a, 130 * a}
			} else {
				core := math.Min(1, math.Max(0, 15.5-r)) * (0.3 + 0.7*level)
				halo := (math.Exp(-r*r/900)*0.6 + math.Exp(-r*r/4200)*0.32) * level * level
				add = [3]float64{255*core + 255*halo, 205*core + 140*halo, 140*core + 52*halo}
			}
			c := img.RGBAAt(x, y)
			mix := func(a uint8, b float64) uint8 { return uint8(math.Min(255, float64(a)+b*(1-float64(a)/255))) }
			img.SetRGBA(x, y, color.RGBA{mix(c.R, add[0]), mix(c.G, add[1]), mix(c.B, add[2]), 255})
		}
	}
}

func sendCard(w http.ResponseWriter, b []byte, cache string) {
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", cache)
	w.Write(b)
}

func (s *Server) homeCard(w http.ResponseWriter, r *http.Request) {
	b, err := fs.ReadFile(s.data, "data/og.jpg")
	if err != nil {
		fail(w, err)
		return
	}
	sendCard(w, b, "public, max-age=86400")
}

var counts = [...]string{"", "한", "두", "세", "네"}

// summary 는 미리보기와 공유 페이지에 쓰는 한 줄이다. web/src/share.ts 와 같은 말을 쓴다.
func (v Shared) Summary() string {
	n := 0
	for _, l := range v.Levels {
		if l > 0 {
			n++
		}
	}
	if n == len(v.Levels) {
		return fmt.Sprintf("%d문제 전부 정답!", n)
	}
	return fmt.Sprintf("%d문제 중 %d문제 정답!", len(v.Levels), n)
}

func (v Shared) Moons() string {
	var b strings.Builder
	for _, l := range v.Levels {
		b.WriteString(map[int]string{100: "🌕", 65: "🌓", 35: "🌒"}[l])
		if l == 0 {
			b.WriteString("🌑")
		}
	}
	return b.String()
}

func (v Shared) Day() string {
	t, _ := time.Parse(time.DateOnly, v.Date)
	return fmt.Sprintf("%d월 %d일", t.Month(), t.Day())
}

var sharePage = template.Must(template.New("share").Parse(`<!doctype html>
<html lang="ko" prefix="og: https://ogp.me/ns#">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{{.V.Day}}, 60초 지구</title>
<meta name="description" content="{{.V.Summary}}">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#04060a">
<meta property="og:type" content="website">
<meta property="og:site_name" content="60초 지구">
<meta property="og:title" content="{{.V.Day}}, 60초 지구">
<meta property="og:description" content="{{.V.Moons}} {{.V.Summary}}">
<meta property="og:url" content="{{.URL}}">
<meta property="og:image" content="{{.URL}}.jpg">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="어두운 지구 위에 밝기가 다른 불빛 다섯 개">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' fill='%2304060a'/%3E%3Ccircle cx='16' cy='16' r='11' fill='%23122037'/%3E%3Ccircle cx='20' cy='13' r='2.4' fill='%23ffb45c'/%3E%3C/svg%3E">
<style>
:root { color-scheme: dark; }
@font-face { font-family: Batang; src: url(/fonts/batang.woff2) format('woff2'); font-display: swap; }
* { box-sizing: border-box; margin: 0; }
body { min-height: 100dvh; display: grid; align-content: center; justify-items: center; gap: 18px; padding: 32px 24px; background: #000102; color: #dfe8f8; font-family: Batang, 'Apple SD Gothic Neo', serif; text-align: center; word-break: keep-all; }
img { width: min(100vw, 900px); height: auto; margin: 0 -24px -10px; mask: radial-gradient(closest-side, #000 62%, transparent); }
h1 { font-size: clamp(27px, 3.4vw, 42px); font-weight: 400; letter-spacing: -.02em; }
p { text-wrap: balance; font-size: 18px; line-height: 1.6; color: #aebddb; }
a { margin-top: 10px; padding: 14px 28px; border: 1px solid #4a5b7a; border-radius: 99px; color: #dfe8f8; font-size: 18px; text-decoration: none; }
a:hover { border-color: #cfe0ff; }
a:focus-visible { outline: 2px solid #cfe0ff; outline-offset: 3px; }
</style>
</head>
<body>
<img src="{{.Path}}.jpg" width="1200" height="630" alt="밝기가 다른 불빛 다섯 개">
<h1>{{.V.Day}}, 60초 지구</h1>
<p>{{.V.Summary}}</p>
<a href="/">나도 하기</a>
</body>
</html>
`))

func (s *Server) share(w http.ResponseWriter, r *http.Request) {
	id, isImage := strings.CutSuffix(r.PathValue("share"), ".jpg")
	v, err := s.game.shared(r.Context(), id)
	if err != nil {
		if err == errNoPlay {
			http.Redirect(w, r, "/", http.StatusFound) // 잘못 옮겨 적은 주소도 놀이로 이어 준다
			return
		}
		fail(w, err)
		return
	}
	if isImage {
		sendCard(w, s.card.make(v.Levels), "public, max-age=31536000, immutable")
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	if err := sharePage.Execute(w, map[string]any{"V": v, "Path": "/s/" + id, "URL": s.base(r) + "/s/" + id}); err != nil {
		fail(w, err)
	}
}
