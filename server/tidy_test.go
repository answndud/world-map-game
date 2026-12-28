package main

import "testing"

// 답하지 않고 떠난 사람만 지우고, 한 번이라도 답한 사람의 기록과 지금 푸는 판은 남긴다.
func TestTidy(t *testing.T) {
	w := newWorld(t, false)
	tidy := func(players, answers int) {
		t.Helper()
		p, a, err := w.game.tidy(t.Context())
		if err != nil || p != players || a != answers {
			t.Fatalf("참가자 %d명, 응답 %d개를 치웠다. 오류: %v", p, a, err)
		}
	}
	left, wrong, right, back := w.browser(), w.browser(), w.browser(), w.browser()
	left.start(Start{})
	s := wrong.start(Start{})
	guess := wrongs(w.answer(s), 1)[0]
	if code, body := wrong.send(s, guess, "lost-key-1"); code != 200 {
		t.Fatal(code, body)
	}
	s2 := right.start(Start{})
	right.must(s2, w.answer(s2))
	back.start(Start{})

	w.at("2027-01-05 23:00:00") // 다음 날까지는 이어서 풀 수 있다
	tidy(0, 0)
	if code, _ := wrong.send(s, guess, "lost-key-1"); code != 200 {
		t.Fatalf("아직 살아 있는 판의 재전송 %d", code)
	}
	w.at("2027-01-06 13:00:00")
	today := back.start(Start{}) // 답한 적은 없지만 오늘 다시 왔다
	tidy(1, 2)
	tidy(0, 0)
	if n := w.count(`SELECT count(*) FROM player`); n != 3 {
		t.Fatalf("참가자 %d명", n)
	}
	if n := w.count(`SELECT count(*) FROM question WHERE play NOT IN (SELECT id FROM play)`); n != 0 {
		t.Fatalf("주인 없는 문제 %d개", n)
	}
	if n := w.count(`SELECT count(*) FROM attempt WHERE verdict <> ''`); n != 2 {
		t.Fatalf("판정이 남은 답 %d개", n)
	}
	if n := w.count(`SELECT count(*) FROM lit`); n == 0 {
		t.Fatal("켠 나라까지 지웠다")
	}
	if code, _ := wrong.send(s, guess, "lost-key-1"); code != 410 {
		t.Fatalf("비운 응답을 다시 물었다: %d", code)
	}
	if again := back.start(Start{}); again.ID != today.ID {
		t.Fatal("지금 푸는 판을 지웠다")
	}
	if left.start(Start{}).Question.Attempt != 1 {
		t.Fatal("지워진 사람도 다시 시작할 수 있어야 한다")
	}
}
