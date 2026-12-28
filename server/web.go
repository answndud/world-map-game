package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
)

const cookieName = "wm"

type Server struct {
	game    *Game
	data    fs.FS
	files   map[string]file // 화면 파일
	origin  string          // 공개 주소. 비어 있으면 요청에서 알아낸다
	test    bool            // 문제를 정해 주는 검사용 기능을 켠다
	card    *cardMaker
	gate    *limiter
	visitor string // 방문자의 주소가 적힌 머리말
}

func (s *Server) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/plays", s.start)
	mux.HandleFunc("POST /api/plays/{id}/attempts", s.attempt)
	mux.HandleFunc("GET /api/plays/{id}/questions/{no}/image", s.image)
	mux.HandleFunc("GET /api/plays/{id}/questions/{no}/flags/{country}", s.image)
	mux.HandleFunc("GET /api/globe", s.globe)
	mux.HandleFunc("GET /api/deck", s.deck)
	mux.HandleFunc("GET /api/flags.webp", s.flags)
	mux.HandleFunc("GET /s/{share}", s.share)
	mux.HandleFunc("GET /og.jpg", s.homeCard)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if err := s.game.db.PingContext(r.Context()); err != nil {
			fail(w, err)
		}
	})
	mux.HandleFunc("GET /", s.static)
	// 다른 사이트가 이 쿠키로 답을 보내지 못하게 한다
	guard := http.NewCrossOriginProtection()
	if s.origin != "" { // 앞에 Pages가 있으면 Host가 공개 주소와 다르다
		if err := guard.AddTrustedOrigin(s.origin); err != nil {
			slog.Error("공개 주소가 이상하다", "error", err)
		}
	}
	guarded := guard.Handler(mux)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
		guarded.ServeHTTP(w, r)
	})
}

func (s *Server) secure(r *http.Request) bool {
	return strings.HasPrefix(s.origin, "https:") || r.TLS != nil
}

func token(r *http.Request) string {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return ""
	}
	return c.Value
}

func reply(w http.ResponseWriter, status int, body string) {
	h := w.Header()
	h.Set("Content-Type", "application/json; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	w.Write([]byte(body))
}

type refusal struct {
	Error string `json:"error"`
	State *State `json:"state,omitempty"`
}

func refuse(w http.ResponseWriter, err error, state *State) {
	for _, known := range []struct {
		err    error
		status int
	}{{errNoPlay, 404}, {errExpired, 410}, {errConflict, 409}, {errInvalid, 400}, {errCrowded, 429}} {
		if errors.Is(err, known.err) {
			reply(w, known.status, toJSON(refusal{known.err.Error(), state}))
			return
		}
	}
	fail(w, err)
}

func fail(w http.ResponseWriter, err error) {
	slog.Error("요청 실패", "error", err)
	reply(w, 500, `{"error":"server"}`)
}

func body(w http.ResponseWriter, r *http.Request, to any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") || d.Decode(to) != nil {
		refuse(w, errInvalid, nil)
		return false
	}
	return true
}

func (s *Server) start(w http.ResponseWriter, r *http.Request) {
	var req Start
	if !body(w, r, &req) {
		return
	}
	if !s.test {
		req.Test = ""
	}
	tok := token(r)
	state, fresh, err := s.game.start(r.Context(), tok, req, func() bool { return s.test || s.gate.allow(source(r, s.visitor)) })
	if err != nil {
		refuse(w, err, nil)
		return
	}
	if fresh != "" {
		tok = fresh
	}
	// 올 때마다 기한을 늘린다. 브라우저가 허용하는 가장 긴 기간이 400일이다.
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: tok, Path: "/", MaxAge: 400 * 24 * 3600, HttpOnly: true, Secure: s.secure(r), SameSite: http.SameSiteLaxMode})
	reply(w, 200, toJSON(state))
}

func (s *Server) attempt(w http.ResponseWriter, r *http.Request) {
	var req Attempt
	if !body(w, r, &req) {
		return
	}
	response, state, err := s.game.submit(r.Context(), token(r), r.PathValue("id"), req)
	if err != nil {
		refuse(w, err, state)
		return
	}
	reply(w, 200, response)
}

func (s *Server) image(w http.ResponseWriter, r *http.Request) {
	no, err := strconv.Atoi(r.PathValue("no"))
	choice := 0
	if c := r.PathValue("country"); c != "" && err == nil {
		if choice, err = strconv.Atoi(c); choice < 1 {
			no = 0
		}
	}
	if err != nil || no < 1 {
		refuse(w, errNoPlay, nil)
		return
	}
	name, err := s.game.imageFile(r.Context(), token(r), r.PathValue("id"), no, choice)
	if err != nil {
		refuse(w, err, nil)
		return
	}
	b, err := fs.ReadFile(s.data, name)
	if err != nil {
		fail(w, err)
		return
	}
	w.Header().Set("Content-Type", "image/webp")
	w.Header().Set("Content-Length", strconv.Itoa(len(b)))
	w.Header().Set("Cache-Control", "no-store")
	w.Write(b)
}

func (s *Server) globe(w http.ResponseWriter, r *http.Request) {
	lit, err := s.game.globe(r.Context(), token(r))
	if err != nil {
		fail(w, err)
		return
	}
	reply(w, 200, toJSON(map[string]any{"lit": lit, "total": len(s.game.atlas.Countries)}))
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
