package main

import (
	"encoding/json"
	"io/fs"
)

// Card 는 60초 게임의 문제 재료다. 이 게임은 누르는 즉시 화면에서 판정하므로 정답까지 한 번에 준다.
type Card struct {
	ID         int    `json:"id"`
	Name       string `json:"name"`
	Capital    string `json:"capital,omitempty"` // 수도 문제로 낼 수 있을 때만
	Flag       bool   `json:"flag"`              // 비슷한 국기가 없어 문제로 낼 수 있는지
	Population int64  `json:"population"`
	Difficulty int    `json:"difficulty"`
}

func loadDeck(data fs.FS) ([]byte, error) {
	b, err := fs.ReadFile(data, "data/countries.json")
	if err != nil {
		return nil, err
	}
	var countries []struct {
		ID, Difficulty int
		Name, Capital  string
		Population     int64
		Quiz           struct{ Capital, Flag bool }
	}
	if err := json.Unmarshal(b, &countries); err != nil {
		return nil, err
	}
	cards := make([]Card, len(countries))
	for i, c := range countries {
		cards[i] = Card{ID: c.ID, Name: c.Name, Flag: c.Quiz.Flag, Population: c.Population, Difficulty: c.Difficulty}
		if c.Quiz.Capital {
			cards[i].Capital = c.Capital
		}
	}
	return json.Marshal(cards)
}
