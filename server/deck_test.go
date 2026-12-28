package main

import "testing"

// 60초 게임의 재료: 194개국이 모두 있고, 알아볼 수 없는 문제는 표시되어 있고, 기록을 남기지 않는다
func TestDeck(t *testing.T) {
	w := newWorld(t, false)
	b := w.browser()
	code, body, head := b.get("/api/deck")
	cards := *parse[[]Card](t, body)
	if code != 200 || len(cards) != 194 || head.Get("Set-Cookie") != "" {
		t.Fatal(code, len(cards), head)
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
	if code, image, head := b.get("/api/flags.webp"); code != 200 || len(image) < 100_000 || head.Get("Content-Type") != "image/webp" {
		t.Fatal(code, len(image), head)
	}
	if n := w.count("SELECT count(*) FROM player"); n != 0 {
		t.Fatal("참가자가 생겼다", n)
	}
}
