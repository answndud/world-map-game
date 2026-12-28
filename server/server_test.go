package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func get(t *testing.T, s *Server, path, etag string) *httptest.ResponseRecorder {
	t.Helper()
	r, out := httptest.NewRequest("GET", path, nil), httptest.NewRecorder()
	r.Header.Set("If-None-Match", etag)
	s.handler().ServeHTTP(out, r)
	return out
}

func open(t *testing.T) *Server {
	t.Helper()
	s, err := newServer("https://example.com", true)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// 60초 게임의 재료: 194개국이 모두 있고, 알아볼 수 없는 문제는 표시되어 있다
func TestDeck(t *testing.T) {
	s := open(t)
	r := get(t, s, "/api/deck", "")
	var cards []Card
	if err := json.Unmarshal(r.Body.Bytes(), &cards); err != nil || r.Code != 200 || len(cards) != 194 {
		t.Fatal(err, r.Code, len(cards))
	}
	flags, capitals := 0, 0
	for i, c := range cards {
		if c.ID != i+1 || c.Name == "" || c.Population <= 0 || c.Difficulty < 1 || c.Difficulty > 5 {
			t.Fatal(c)
		}
		if c.Flag {
			flags++
		}
		if c.Capital != "" {
			capitals++
		}
	}
	if flags < 150 || capitals < 150 {
		t.Fatal("문제로 낼 수 있는 나라가 너무 적다", flags, capitals)
	}
	for path, kind := range map[string]string{"/api/flags.webp": "image/webp", "/og.jpg": "image/jpeg"} {
		if r := get(t, s, path, ""); r.Code != 200 || r.Body.Len() < 10_000 || r.Header().Get("Content-Type") != kind {
			t.Fatal(path, r.Code, r.Body.Len(), r.Header())
		}
	}
}

// 아무 기록도 남기지 않는다: 쿠키를 주지 않고, 답을 받는 주소도 없다
func TestNothingIsKept(t *testing.T) {
	s := open(t)
	for _, path := range []string{"/api/deck", "/healthz"} {
		if r := get(t, s, path, ""); r.Code != 200 || r.Header().Get("Set-Cookie") != "" {
			t.Fatal(path, r.Code, r.Header())
		}
	}
	out := httptest.NewRecorder()
	s.handler().ServeHTTP(out, httptest.NewRequest("POST", "/api/plays", strings.NewReader("{}")))
	if out.Code < 400 {
		t.Fatal(out.Code)
	}
}

// 이름이 그대로인 지도 파일은 매번 확인받고, 바뀌지 않았으면 다시 받지 않는다.
func TestMapIsCheckedEveryTime(t *testing.T) {
	s := open(t)
	s.files = map[string]file{
		"/map/ids.png": {body: []byte("지도"), kind: "image/png", etag: `"a"`}, "/assets/index-x.js": {body: []byte("코드"), kind: "text/javascript", etag: `"b"`},
		"/index.html": {body: []byte("%ORIGIN%/og.jpg"), kind: "text/html"},
	}
	if r := get(t, s, "/map/ids.png", ""); r.Code != 200 || r.Header().Get("Cache-Control") != "no-cache" {
		t.Fatal(r.Code, r.Header())
	}
	if r := get(t, s, "/map/ids.png", `"a"`); r.Code != http.StatusNotModified || r.Body.Len() != 0 {
		t.Fatal(r.Code)
	}
	if r := get(t, s, "/assets/index-x.js", ""); !strings.Contains(r.Header().Get("Cache-Control"), "immutable") {
		t.Fatal(r.Header())
	}
	if r := get(t, s, "/", ""); r.Body.String() != "https://example.com/og.jpg" {
		t.Fatal(r.Body.String())
	}
}
