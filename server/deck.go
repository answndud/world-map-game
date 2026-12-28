package main

import (
	"io/fs"
	"net/http"
	"strconv"
)

// Card 는 60초 게임의 문제 재료다. 이 게임은 누르는 즉시 화면에서 판정하므로 정답까지 한 번에 준다.
// 기록을 남기지 않으므로 DB를 쓰지 않는다. 오늘의 문제에는 쓰지 않는다.
type Card struct {
	ID         int    `json:"id"`
	Name       string `json:"name"`
	Capital    string `json:"capital,omitempty"` // 수도 문제로 낼 수 있을 때만
	Flag       bool   `json:"flag"`              // 비슷한 국기가 없어 문제로 낼 수 있는지
	Population int64  `json:"population"`
	Difficulty int    `json:"difficulty"`
}

func (a *Atlas) deck() []Card {
	out := make([]Card, len(a.Countries))
	for i, c := range a.Countries {
		out[i] = Card{ID: c.ID, Name: c.Name, Flag: c.Quiz.Flag, Population: c.Population, Difficulty: c.Difficulty}
		if c.Quiz.Capital {
			out[i].Capital = c.Capital
		}
	}
	return out
}

func (s *Server) deck(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.Write([]byte(toJSON(s.game.atlas.deck())))
}

func (s *Server) flags(w http.ResponseWriter, r *http.Request) {
	b, err := fs.ReadFile(s.data, "data/questions/flag-sheet.webp")
	if err != nil {
		fail(w, err)
		return
	}
	w.Header().Set("Content-Type", "image/webp")
	w.Header().Set("Content-Length", strconv.Itoa(len(b)))
	w.Header().Set("Cache-Control", "public, max-age=86400")
	w.Write(b)
}
