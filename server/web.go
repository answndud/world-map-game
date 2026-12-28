package main

import (
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"log/slog"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
)

type Server struct {
	data   fs.FS
	files  map[string]file // 화면 파일
	origin string          // 공개 주소. 비어 있으면 요청에서 알아낸다
	cards  []byte
}

func (s *Server) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/deck", s.deck)
	mux.HandleFunc("GET /api/flags.webp", s.picture("data/questions/flag-sheet.webp", "image/webp"))
	mux.HandleFunc("GET /og.jpg", s.picture("data/og.jpg", "image/jpeg"))
	mux.HandleFunc("GET /healthz", func(http.ResponseWriter, *http.Request) {})
	mux.HandleFunc("GET /", s.static)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
		mux.ServeHTTP(w, r)
	})
}

func (s *Server) deck(w http.ResponseWriter, r *http.Request) {
	send(w, s.cards, "application/json; charset=utf-8", "public, max-age=3600")
}

func (s *Server) picture(name, kind string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		b, err := fs.ReadFile(s.data, name)
		if err != nil {
			slog.Error("그림을 읽지 못했다", "error", err)
			http.Error(w, "server", 500)
			return
		}
		send(w, b, kind, "public, max-age=86400")
	}
}

func send(w http.ResponseWriter, b []byte, kind, cache string) {
	h := w.Header()
	h.Set("Content-Type", kind)
	h.Set("Content-Length", strconv.Itoa(len(b)))
	h.Set("Cache-Control", cache)
	w.Write(b)
}

// ── 화면 파일 ──────────────────────────────────────────

type file struct {
	body, br   []byte
	kind, etag string
}

// loadFiles 는 화면 파일을 모두 메모리에 올린다. 빌드할 때 만든 .br 이 있으면 그것을 먼저 보낸다.
func loadFiles(web fs.FS) (map[string]file, error) {
	out := map[string]file{}
	err := fs.WalkDir(web, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasSuffix(p, ".br") {
			return err
		}
		b, err := fs.ReadFile(web, p)
		if err != nil {
			return err
		}
		br, _ := fs.ReadFile(web, p+".br")
		kind := mime.TypeByExtension(path.Ext(p))
		switch path.Ext(p) { // 운영체제마다 다를 수 있는 것
		case ".woff2":
			kind = "font/woff2"
		case ".webp":
			kind = "image/webp"
		}
		h := sha256.Sum256(b)
		out["/"+p] = file{b, br, kind, `"` + hex.EncodeToString(h[:8]) + `"`}
		return nil
	})
	return out, err
}

func (s *Server) static(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Path
	if name == "/" {
		name = "/index.html"
	}
	f, ok := s.files[name]
	if !ok {
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	if name == "/index.html" { // 링크 미리보기에는 전체 주소가 있어야 한다
		h.Set("Cache-Control", "no-cache")
		h.Set("Content-Type", f.kind)
		w.Write([]byte(strings.ReplaceAll(string(f.body), "%ORIGIN%", s.base(r))))
		return
	}
	h.Set("Content-Type", f.kind)
	h.Set("ETag", f.etag)
	h.Set("Vary", "Accept-Encoding")
	// 지도와 글꼴은 이름이 그대로라 쓸 때마다 바뀌었는지 묻는다. 새 버전을 올린 뒤 옛 지도와 새 코드가 섞이지 않게 한다.
	h.Set("Cache-Control", "no-cache")
	if strings.HasPrefix(name, "/assets/") {
		h.Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	if r.Header.Get("If-None-Match") == f.etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	if f.br != nil && strings.Contains(r.Header.Get("Accept-Encoding"), "br") {
		h.Set("Content-Encoding", "br")
		h.Set("Content-Length", strconv.Itoa(len(f.br)))
		w.Write(f.br)
		return
	}
	h.Set("Content-Length", strconv.Itoa(len(f.body)))
	w.Write(f.body)
}

func (s *Server) base(r *http.Request) string {
	if s.origin != "" {
		return s.origin
	}
	return "http://" + strings.Map(func(c rune) rune { // Host 는 누구나 바꿔 보낼 수 있다
		if c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || strings.ContainsRune(".:-[]", c) {
			return c
		}
		return -1
	}, r.Host)
}
