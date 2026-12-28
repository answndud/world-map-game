package main

import (
	"bytes"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// 모든 검사는 실제 SQLite 파일과 실제 HTTP 연결을 쓴다.
type world struct {
	t      *testing.T
	path   string
	db     *sql.DB
	game   *Game
	server *Server
	url    string
	clock  atomic.Int64
}

func newWorld(t *testing.T, test bool) *world {
	w := &world{t: t, path: filepath.Join(t.TempDir(), "game.sqlite")}
	w.at("2027-01-04 12:00:00")
	w.open(test)
	return w
}

func (w *world) open(test bool) {
	db, err := openDB(w.path)
	if err != nil {
		w.t.Fatal(err)
	}
	w.db, w.game = db, &Game{db: db, now: func() time.Time { return time.Unix(w.clock.Load(), 0) }}
	s, err := newServer(w.game, "", true)
	if err != nil {
		w.t.Fatal(err)
	}
	s.test, w.server = test, s
	srv := httptest.NewServer(s.handler())
	w.url = srv.URL
	w.t.Cleanup(func() { srv.Close(); db.Close() })
}

// at 은 한국 시간으로 시계를 맞춘다.
func (w *world) at(s string) {
	t, err := time.ParseInLocation(time.DateTime, s, kst)
	if err != nil {
		w.t.Fatal(err)
	}
	w.clock.Store(t.Unix())
}

func (w *world) count(query string, args ...any) (n int) {
	w.t.Helper()
	if err := w.db.QueryRow(query, args...).Scan(&n); err != nil {
		w.t.Fatal(err)
	}
	return n
}

func (w *world) answer(s *State) []int {
	w.t.Helper()
	var a string
	if err := w.db.QueryRow(`SELECT answer FROM question WHERE play = ? AND no = ?`, s.ID, s.Question.No).Scan(&a); err != nil {
		w.t.Fatal(err)
	}
	return ints(a)
}

type browser struct {
	w *world
	c *http.Client
}

func (w *world) browser() *browser {
	jar, _ := cookiejar.New(nil)
	return &browser{w, &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

func (b *browser) post(path string, body any) (int, string) {
	r, err := b.c.Post(b.w.url+path, "application/json", strings.NewReader(toJSON(body)))
	if err != nil {
		b.w.t.Error(err)
		return 0, ""
	}
	defer r.Body.Close()
	out, _ := io.ReadAll(r.Body)
	return r.StatusCode, string(out)
}

func (b *browser) get(path string) (int, string, http.Header) {
	r, err := b.c.Get(b.w.url + path)
	if err != nil {
		b.w.t.Error(err)
		return 0, "", nil
	}
	defer r.Body.Close()
	out, _ := io.ReadAll(r.Body)
	return r.StatusCode, string(out), r.Header
}

func parse[T any](t *testing.T, s string) *T {
	t.Helper()
	v := new(T)
	if err := json.Unmarshal([]byte(s), v); err != nil {
		t.Fatalf("%v: %s", err, s)
	}
	return v
}

func (b *browser) start(req Start) *State {
	b.w.t.Helper()
	if req.Kind == "" {
		req.Kind = daily
	}
	code, body := b.post("/api/plays", req)
	if code != 200 {
		b.w.t.Fatalf("시작 %d %s", code, body)
	}
	return parse[State](b.w.t, body)
}

var keys atomic.Int64

func (b *browser) send(s *State, answer []int, key string) (int, string) {
	if key == "" {
		key = fmt.Sprintf("key-%06d", keys.Add(1))
	}
	return b.post("/api/plays/"+s.ID+"/attempts", Attempt{s.Question.No, s.Question.Attempt, key, answer})
}

func (b *browser) must(s *State, answer []int) *Answered {
	b.w.t.Helper()
	code, body := b.send(s, answer, "")
	if code != 200 {
		b.w.t.Fatalf("답 %d %s", code, body)
	}
	return parse[Answered](b.w.t, body)
}

// wrongs 는 정답이 아닌 답을 만든다.
func wrongs(answer []int, n int) (out [][]int) {
	if len(answer) == 4 {
		for i := range 3 {
			a := slices.Clone(answer)
			a[i], a[i+1] = a[i+1], a[i]
			out = append(out, a)
		}
		return out[:n]
	}
	for id := 1; len(out) < n; id++ {
		if id != answer[0] {
			out = append(out, []int{id})
		}
	}
	return out
}

func together(n int, f func(i int)) {
	var ready, done sync.WaitGroup
	gate := make(chan struct{})
	for i := range n {
		ready.Add(1)
		done.Go(func() { ready.Done(); <-gate; f(i) })
	}
	ready.Wait()
	close(gate)
	done.Wait()
}

func TestConcurrentAnswersUseOneAttempt(t *testing.T) {
	for _, question := range []string{"BRA", "population:IND-JPN-KOR-MNG"} {
		w := newWorld(t, true)
		b := w.browser()
		s := b.start(Start{Test: question + ",EGY"})
		n := 40
		options := wrongs(w.answer(s), 3)
		codes, bodies := make([]int, n), make([]string, n)
		together(n, func(i int) { codes[i], bodies[i] = b.send(s, options[i%len(options)], fmt.Sprintf("tab-%04d", i)) })
		accepted := 0
		for i, code := range codes {
			switch code {
			case 200:
				accepted++
			case 409:
				st := parse[refusal](t, bodies[i]).State
				if st.Question.No != 1 || st.Question.Attempt != 2 || len(st.Question.Wrong) != 1 {
					t.Fatalf("409와 함께 온 상태가 다르다: %s", bodies[i])
				}
			default:
				t.Fatalf("%d %s", code, bodies[i])
			}
		}
		if rows := w.count(`SELECT count(*) FROM attempt`); accepted != 1 || rows != 1 {
			t.Fatalf("%s: 받은 답 %d개, 저장된 시도 %d개. 하나여야 한다", question, accepted, rows)
		}
	}
}

func TestSameKeyAtTheSameTimeGetsTheSameResult(t *testing.T) {
	w := newWorld(t, true)
	b := w.browser()
	s := b.start(Start{Test: "BRA,EGY"})
	bodies := make([]string, 30)
	together(len(bodies), func(i int) {
		code, body := b.send(s, []int{1}, "same-key-1")
		if code != 200 {
			t.Errorf("%d %s", code, body)
		}
		bodies[i] = body
	})
	for _, body := range bodies {
		if body != bodies[0] {
			t.Fatalf("같은 키에 다른 결과:\n%s\n%s", bodies[0], body)
		}
	}
	if n := w.count(`SELECT count(*) FROM attempt`); n != 1 {
		t.Fatalf("시도 %d개", n)
	}
}

func TestResendAfterLostResponse(t *testing.T) {
	w := newWorld(t, true)
	b := w.browser()
	s := b.start(Start{Test: "BRA,EGY"})
	right := w.answer(s)

	// 요청은 닿았지만 응답을 읽기 전에 연결이 끊긴 상황
	req := toJSON(Attempt{1, 1, "lost-key-1", right})
	r, err := b.c.Post(w.url+"/api/plays/"+s.ID+"/attempts", "application/json", strings.NewReader(req))
	if err != nil {
		t.Fatal(err)
	}
	r.Body.Close()

	_, first := b.send(s, right, "lost-key-1")
	got := parse[Answered](t, first)
	if got.Verdict.Result != "correct" || got.Verdict.Level != 100 || got.State.Question.No != 2 {
		t.Fatal(first)
	}
	// 다음 문제를 풀고, 기한이 지나고, 서버가 다시 켜진 뒤에도 그때의 결과다
	b.must(got.State, []int{1})
	w.at("2027-01-09 12:00:00")
	w.db.Close()
	jar := b.c.Jar
	old := b.w.url
	w.open(true)
	copyCookies(t, jar, old, w.url)
	if code, again := b.send(s, right, "lost-key-1"); code != 200 || again != first {
		t.Fatalf("%d\n%s\n%s", code, first, again)
	}
	if n := w.count(`SELECT count(*) FROM attempt`); n != 2 {
		t.Fatalf("시도 %d개", n)
	}
	if n := w.count(`SELECT count(*) FROM lit`); n != 1 {
		t.Fatalf("켜진 나라 %d개", n)
	}
}

func copyCookies(t *testing.T, jar http.CookieJar, from, to string) {
	a, err := http.NewRequest("GET", from, nil)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := http.NewRequest("GET", to, nil)
	jar.SetCookies(b.URL, jar.Cookies(a.URL))
}

func TestTwoTabs(t *testing.T) {
	w := newWorld(t, true)
	b := w.browser()
	one := b.start(Start{Test: "BRA,EGY"})
	two := b.start(Start{})
	if one.ID != two.ID {
		t.Fatal("두 탭이 다른 판을 받았다")
	}
	b.must(one, []int{1})
	code, body := b.send(two, []int{2}, "")
	st := parse[refusal](t, body).State
	if code != 409 || st.Question.Attempt != 2 || st.Question.Wrong[0].Guess[0] != 1 {
		t.Fatalf("%d %s", code, body)
	}
	// 받은 상태로 이어서 풀 수 있고, 이미 틀린 답은 시도를 쓰지 않는다
	code, body = b.send(st, []int{1}, "")
	if code != 422 || parse[refusal](t, body).State.Question.Attempt != 2 {
		t.Fatalf("%d %s", code, body)
	}
	if v := b.must(st, w.answer(st)); v.Verdict.Level != 65 {
		t.Fatalf("두 번째 시도의 밝기 %d", v.Verdict.Level)
	}
	// 먼저 탭이 다음 문제로 넘어간 뒤에 온 답도 받지 않는다
	if code, _ = b.send(st, []int{3}, ""); code != 409 {
		t.Fatal(code)
	}
}

func TestTabsOpenedAtTheSameTimeShareOnePlay(t *testing.T) {
	w := newWorld(t, false)
	b := w.browser()
	b.get("/api/globe")
	b.start(Start{Kind: endless}) // 쿠키를 먼저 받는다
	ids := make([]string, 16)
	together(len(ids), func(i int) {
		_, body := b.post("/api/plays", Start{Kind: daily})
		ids[i] = parse[State](t, body).ID
	})
	if len(slices.Compact(ids)) != 1 || w.count(`SELECT count(*) FROM play WHERE kind = 'daily'`) != 1 {
		t.Fatal(ids)
	}
}

func TestFirstRequestsOfTheDayGetTheSameQuestions(t *testing.T) {
	w := newWorld(t, false)
	n := 24
	together(n, func(int) { w.browser().start(Start{}) })
	if got := w.count(`SELECT count(*) FROM daily_question`); got != 5 {
		t.Fatalf("하루에 문제 %d개", got)
	}
	if got := w.count(`SELECT count(DISTINCT answer) FROM question`); got != 5 || w.count(`SELECT count(*) FROM question`) != 5*n {
		t.Fatalf("참가자마다 문제가 다르다: %d", got)
	}
}

func TestMidnight(t *testing.T) {
	w := newWorld(t, false)
	b := w.browser()
	w.at("2027-01-04 23:59:59")
	old := b.start(Start{})
	if old.Date != "2027-01-04" || !old.Today {
		t.Fatal(old)
	}
	w.at("2027-01-05 00:00:00")
	next := b.must(old, wrongs(w.answer(old), 1)[0]).State
	if next.Date != "2027-01-04" || next.Today {
		t.Fatal("자정이 지나도 판의 날짜는 그대로여야 한다")
	}
	if again := b.start(Start{Resume: old.ID}); again.ID != old.ID || again.Question.Attempt != 2 {
		t.Fatal("풀던 탭을 새로 열면 이어져야 한다")
	}
	today := b.start(Start{})
	if today.ID == old.ID || today.Date != "2027-01-05" {
		t.Fatal("새로 온 탭은 오늘 문제를 받아야 한다")
	}
	w.at("2027-01-05 23:59:59")
	next = b.must(next, wrongs(w.answer(old), 2)[1]).State
	w.at("2027-01-06 00:00:00")
	if code, body := b.send(next, w.answer(old), ""); code != 410 {
		t.Fatalf("%d %s", code, body)
	}
	if s := b.start(Start{Resume: old.ID}); s.Date != "2027-01-06" {
		t.Fatal("기한이 지난 판은 이어 주지 않는다")
	}
}

func TestPlayToTheEnd(t *testing.T) {
	w := newWorld(t, false)
	b := w.browser()
	s := b.start(Start{})
	want := []int{100, 65, 35, 0, 100}
	wrongCount := []int{0, 1, 2, 3, 0}
	var names []string
	for i := range 5 {
		if s.Question.No != i+1 || s.Question.Kind != dailyKinds[i] {
			t.Fatalf("%+v", s.Question)
		}
		right := w.answer(s)
		for _, id := range right {
			names = append(names, w.game.atlas.get(id).Name)
		}
		for _, a := range wrongs(right, wrongCount[i]) {
			v := b.must(s, a)
			if s = v.State; v.Verdict.Left > 0 && v.Verdict.Countries != nil {
				t.Fatal("기회가 남았는데 정답을 알려 준다")
			}
		}
		if wrongCount[i] < 3 {
			s = b.must(s, right).State
		}
	}
	if !s.Done || s.Question != nil || s.Share == "" {
		t.Fatalf("%+v", s)
	}
	for i, r := range s.Results {
		if r.Level != want[i] {
			t.Fatalf("밝기 %+v", s.Results)
		}
	}
	if n := w.count(`SELECT count(*) FROM lit`); n != 3+4 {
		t.Fatalf("켜진 나라 %d", n)
	}
	if again := b.start(Start{}); again.ID != s.ID || !again.Done {
		t.Fatal("다 푼 오늘 판을 다시 준다")
	}

	// 공유 결과에는 나라가 없다
	code, page, _ := w.browser().get("/s/" + s.Share)
	if code != 200 || !strings.Contains(page, "네 문제를 맞혀") || !strings.Contains(page, "🌕🌓🌒🌑🌕") || !strings.Contains(page, w.url+"/s/"+s.Share+".jpg") {
		t.Fatalf("%d %s", code, page)
	}
	for _, name := range names {
		if strings.Contains(page, name) {
			t.Fatalf("공유 페이지에 정답 %s", name)
		}
	}
	if strings.Contains(page, s.ID) {
		t.Fatal("공유 페이지에 판 번호가 있다")
	}
	code, img, h := w.browser().get("/s/" + s.Share + ".jpg")
	if code != 200 || h.Get("Content-Type") != "image/jpeg" || len(img) > 300_000 {
		t.Fatal(code, h, len(img))
	}
	// 밝기가 같은 다른 결과와 그림이 같다: 그림에는 밝기 말고 다른 정보가 없다
	card, _ := newCardMaker(os.DirFS(".."))
	if !bytes.Equal([]byte(img), card.make(want)) {
		t.Fatal("그림이 밝기만으로 정해지지 않는다")
	}
}

func TestOthersCannotReadMyPlay(t *testing.T) {
	w := newWorld(t, true)
	me, other := w.browser(), w.browser()
	s := me.start(Start{Test: "flag:EGY,light:BRA,KEN"})
	other.start(Start{})
	image := s.Question.Image
	if code, _, h := me.get(image); code != 200 || h.Get("Content-Type") != "image/webp" || h.Get("Cache-Control") != "no-store" || h.Get("ETag")+h.Get("Last-Modified")+h.Get("Content-Disposition") != "" {
		t.Fatal(code, h)
	}
	for _, b := range []*browser{other, w.browser()} {
		if code, _, _ := b.get(image); code != 404 {
			t.Fatal("남의 문제 그림이 보인다", code)
		}
		if code, _ := b.send(s, []int{1}, ""); code != 404 {
			t.Fatal("남의 판에 답할 수 있다", code)
		}
	}
	// 아직 나오지 않은 그림 문제와 그림이 없는 문제를 구별할 수 없다
	_, soon, a := me.get(strings.Replace(image, "/1/", "/2/", 1))
	_, never, b := me.get(strings.Replace(image, "/1/", "/3/", 1))
	a.Del("Date")
	b.Del("Date")
	if soon != never || toJSON(a) != toJSON(b) {
		t.Fatal(soon, never, a, b)
	}
}

func TestOnlyNamedFlagsAreShown(t *testing.T) {
	w := newWorld(t, true)
	b := w.browser()
	s := b.start(Start{Test: "population:IND-JPN-KOR-MNG,flag:EGY"})
	flag := func(no, id int) int {
		code, _, _ := b.get(fmt.Sprintf("/api/plays/%s/questions/%d/flags/%d", s.ID, no, id))
		return code
	}
	named := map[int]bool{}
	for _, c := range s.Question.Choices {
		named[c.ID] = true
	}
	for id := range 196 {
		if want := map[bool]int{true: 200, false: 404}[named[id]]; flag(1, id) != want {
			t.Fatalf("%d번 나라의 국기: %d", id, flag(1, id))
		}
	}
	if code, _, _ := b.get("/api/plays/" + s.ID + "/questions/1/image"); code != 404 {
		t.Fatal(code)
	}
	b.must(s, w.answer(s))
	egypt := w.game.atlas.byISO["EGY"]
	if flag(2, egypt) != 404 || flag(1, s.Question.Choices[0].ID) != 404 {
		t.Fatal("국기 문제에서 번호로 정답을 확인할 수 있다")
	}
}

func TestBadRequests(t *testing.T) {
	w := newWorld(t, false)
	b := w.browser()
	if s := b.start(Start{Test: "BRA"}); s.Total != 5 {
		t.Fatal("공개 서버에서 문제를 정할 수 있다")
	}
	s := b.start(Start{})
	for _, a := range [][]int{nil, {0}, {195}, {-1}, {1, 2}, {1, 2, 3, 4}} {
		if code, _ := b.send(s, a, ""); code != 400 {
			t.Errorf("%v %d", a, code)
		}
	}
	if code, _ := b.send(s, []int{1}, "short"); code != 400 {
		t.Error("짧은 키", code)
	}
	req, _ := http.NewRequest("POST", w.url+"/api/plays", strings.NewReader(`{"kind":"daily"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://evil.example")
	if r, err := b.c.Do(req); err != nil || r.StatusCode != 403 {
		t.Error("다른 사이트의 요청을 받았다", r.StatusCode, err)
	}
	if n := w.count(`SELECT count(*) FROM attempt`); n != 0 {
		t.Fatal("잘못된 요청이 시도를 썼다")
	}
}

func TestEndless(t *testing.T) {
	w := newWorld(t, false)
	b := w.browser()
	s := b.start(Start{Kind: endless})
	last, seen := "", map[string]int{}
	for i := 1; i <= 220; i++ {
		q := s.Question
		if q.No != i || q.Kind == last || len(s.Results) != (i-1)%5 {
			t.Fatalf("%d번째: %+v, 지난 결과 %d", i, q, len(s.Results))
		}
		last = q.Kind
		right := w.answer(s)
		key := q.Kind + toJSON(right)
		if at := seen[toJSON(right)]; at > 0 && i-at <= 40 {
			t.Fatalf("%s 가 %d문제 만에 다시 나왔다", key, i-at)
		}
		seen[toJSON(right)] = i
		s = b.must(s, right).State
	}
	if n := w.count(`SELECT count(*) FROM question`); n > recent+batch+2 {
		t.Fatalf("220문제를 푼 뒤 기록이 %d개 남았다. 계속 커지면 안 된다", n)
	}
	if again := b.start(Start{Kind: endless}); again.ID != s.ID || again.Question.No != 221 {
		t.Fatal("이어지지 않는다")
	}
	_, body, _ := b.get("/api/globe")
	if n := strings.Count(body, `"level"`); n < 150 {
		t.Fatalf("220문제를 맞혔는데 켜진 나라가 %d곳", n)
	}
}

// 종류를 고르면 그 종류만 나온다. 종류를 바꾸면 새 다섯 문제가 시작되고, 버린 문제에 늦게 답해도 시도를 쓰지 않는다.
func TestTopics(t *testing.T) {
	w := newWorld(t, false)
	b := w.browser()
	stale := b.start(Start{Kind: endless})
	for _, topic := range dailyKinds {
		s := b.start(Start{Kind: endless, Topic: topic})
		if len(s.Results) != 0 || s.Question.No%batch != 1 {
			t.Fatalf("%s 가 새 다섯 문제로 시작하지 않는다: %+v", topic, s)
		}
		var late struct{ Error string }
		status, body := b.send(stale, w.answer(s), rand.Text())
		if json.Unmarshal([]byte(body), &late); status != 409 || late.Error != "conflict" {
			t.Fatalf("버린 문제의 답을 받았다: %d %s", status, body)
		}
		for i := range 58 {
			if s.Question.Kind != topic || len(s.Results) != i%batch {
				t.Fatalf("%s 의 %d번째: %+v", topic, i+1, s.Question)
			}
			s = b.must(s, w.answer(s)).State
		}
		if again := b.start(Start{Kind: endless, Topic: topic}); again.Question.No != s.Question.No || len(again.Results) != len(s.Results) {
			t.Fatalf("%s 가 이어지지 않는다", topic)
		}
		stale = s
	}
	for _, bad := range []Start{{Kind: daily, Topic: kindFlag}, {Kind: endless, Topic: "answer"}} {
		if _, _, err := w.game.start(t.Context(), "", bad, func() bool { return true }); !errors.Is(err, errInvalid) {
			t.Fatalf("%+v 를 받았다: %v", bad, err)
		}
	}
}

// 종류를 고르는 게임이 생기기 전에 만든 DB도 기록을 잃지 않고 이어 쓴다.
func TestOldDatabase(t *testing.T) {
	file := filepath.Join(t.TempDir(), "old.sqlite")
	old, err := sql.Open("sqlite", file)
	if err != nil {
		t.Fatal(err)
	}
	before := regexp.MustCompile(`(?m)^  topic .*\n`).ReplaceAllString(schema, "")
	if _, err := old.Exec(before + `INSERT INTO player VALUES (1, x'00', 0); INSERT INTO play VALUES ('a', 1, 'endless', '2026-12-28', 0, NULL, 0)`); err != nil {
		t.Fatal(err)
	}
	old.Close()
	for range 2 { // 다시 켜도 같다
		db, err := openDB(file)
		if err != nil {
			t.Fatal(err)
		}
		topic := "?"
		if err := db.QueryRow(`SELECT topic FROM play WHERE id = 'a'`).Scan(&topic); err != nil || topic != "" {
			t.Fatal(topic, err)
		}
		db.Close()
	}
}

// 1년 치를 만들어 규칙을 확인한다. YEAR_OUT 이 있으면 화면 계산으로도 확인할 수 있게 인구 문제를 적어 준다.
func TestYearOfDailyQuestions(t *testing.T) {
	w := newWorld(t, false)
	date, population := "2027-01-04", [][]int{}
	lastSeen := map[string]int{}
	var difficulty [4][6]int
	for day := range 365 {
		var list []Question
		tx, err := w.db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		if list, err = w.game.today(tx, date); err != nil {
			t.Fatal(err)
		}
		if err := tx.Commit(); err != nil {
			t.Fatal(err)
		}
		today := map[int]bool{}
		for i, q := range list {
			if q.Kind != dailyKinds[i] {
				t.Fatal(date, q)
			}
			key := toJSON(q.Answer)
			if at, ok := lastSeen[key]; ok && day-at <= quietDays {
				t.Fatalf("%s: 정답 %s 가 %d일 만에 다시 나왔다", date, key, day-at)
			}
			lastSeen[key] = day
			for _, id := range q.Answer {
				if today[id] {
					t.Fatalf("%s: 같은 날 두 번 나온 나라 %d", date, id)
				}
				today[id] = true
			}
			if q.Kind != kindPopulation {
				c := w.game.atlas.get(q.Answer[0])
				if !w.game.atlas.fits(c, q.Kind) || c.ISO3 == homeISO {
					t.Fatalf("%s: 낼 수 없는 문제 %s %s", date, q.Kind, c.Name)
				}
				difficulty[i][c.Difficulty]++
				continue
			}
			population = append(population, q.Answer)
			for k := 1; k < 4; k++ {
				if a, b := w.game.atlas.get(q.Answer[k-1]), w.game.atlas.get(q.Answer[k]); float64(a.Population) < 1.3*float64(b.Population) {
					t.Fatalf("%s: %s와 %s의 인구 차이가 작다", date, a.Name, b.Name)
				}
			}
		}
		date = addDays(date, 1)
	}
	t.Logf("종류마다 난이도 1~5로 나온 횟수: %v", difficulty)
	if out := os.Getenv("YEAR_OUT"); out != "" {
		if err := os.WriteFile(out, []byte(toJSON(population)), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// 쿠키를 버리며 참가자를 끝없이 만들 수 없고, 그동안 이미 참가한 사람과 다른 주소의 사람은 그대로 놀 수 있다.
func TestNewcomersAreLimited(t *testing.T) {
	w := newWorld(t, false)
	w.server.visitor = "CF-Connecting-IP"
	arrive := func(from string) int {
		r, _ := http.NewRequest("POST", w.url+"/api/plays", strings.NewReader(`{"kind":"daily"}`))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("CF-Connecting-IP", from)
		r.Header.Set("X-Forwarded-For", rand.Text()) // 방문자가 지어낼 수 있는 값이다
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	me := w.browser()
	s := me.start(Start{})
	codes := map[int]int{}
	var mu sync.Mutex
	together(newcomers+20, func(i int) {
		code := arrive("203.0.113.9")
		mu.Lock()
		codes[code]++
		mu.Unlock()
	})
	if codes[200] != newcomers || codes[429] != 20 {
		t.Fatalf("%v", codes)
	}
	if n := w.count(`SELECT count(*) FROM player`); n != newcomers+1 {
		t.Fatalf("참가자 %d명", n)
	}
	if me.start(Start{}).ID != s.ID || arrive("198.51.100.7") != 200 {
		t.Fatal("다른 사람까지 막았다")
	}
	w.at("2027-01-04 12:00:10")
	if arrive("203.0.113.9") != 200 || arrive("203.0.113.9") != 429 {
		t.Fatal("10초에 한 명씩 다시 받아야 한다")
	}
	for from, want := range map[string]string{"2001:db8:1:2:3::4": "2001:db8:1:2::/64", "::ffff:192.0.2.1": "192.0.2.1", "엉터리": "127.0.0.1"} {
		r := &http.Request{RemoteAddr: "127.0.0.1:5000", Header: http.Header{"Cf-Connecting-Ip": {from}}}
		if got := source(r, "CF-Connecting-IP"); got != want {
			t.Fatalf("%s: %s", from, got)
		}
	}
	if got := source(&http.Request{RemoteAddr: "192.0.2.8:5000", Header: http.Header{"Cf-Connecting-Ip": {"1.1.1.1"}}}, ""); got != "192.0.2.8" {
		t.Fatalf("설정하지 않은 머리말을 믿었다: %s", got)
	}
}

// Pages를 거치면 Host가 공개 주소와 다르다. Sec-Fetch-Site를 보내지 않는 옛 브라우저도 놀 수 있고, 다른 사이트는 여전히 막는다.
func TestOriginBehindPages(t *testing.T) {
	w := newWorld(t, false)
	w.server.origin = "https://worldmapgame.pages.dev"
	h := w.server.handler()
	for origin, want := range map[string]int{"https://worldmapgame.pages.dev": 200, "https://evil.example": 403} {
		r, out := httptest.NewRequest("POST", "http://game.internal:8080/api/plays", strings.NewReader(`{"kind":"daily"}`)), httptest.NewRecorder()
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", origin)
		if h.ServeHTTP(out, r); out.Code != want {
			t.Fatalf("%s: %d", origin, out.Code)
		}
	}
}

// 이름이 그대로인 지도 파일은 매번 확인받고, 바뀌지 않았으면 다시 받지 않는다.
func TestMapIsCheckedEveryTime(t *testing.T) {
	w := newWorld(t, false)
	s, err := newServer(w.game, "", true)
	if err != nil {
		t.Fatal(err)
	}
	s.files = map[string]file{"/map/ids.png": {body: []byte("지도"), kind: "image/png", etag: `"a"`}, "/assets/index-x.js": {body: []byte("코드"), kind: "text/javascript", etag: `"b"`}}
	get := func(path, etag string) *httptest.ResponseRecorder {
		r, out := httptest.NewRequest("GET", path, nil), httptest.NewRecorder()
		r.Header.Set("If-None-Match", etag)
		s.handler().ServeHTTP(out, r)
		return out
	}
	if r := get("/map/ids.png", ""); r.Code != 200 || r.Header().Get("Cache-Control") != "no-cache" {
		t.Fatal(r.Code, r.Header())
	}
	if r := get("/map/ids.png", `"a"`); r.Code != 304 || r.Body.Len() != 0 {
		t.Fatal(r.Code)
	}
	if r := get("/assets/index-x.js", ""); !strings.Contains(r.Header().Get("Cache-Control"), "immutable") {
		t.Fatal(r.Header())
	}
}

func TestHints(t *testing.T) {
	a := &Atlas{}
	*a = *must(loadAtlas(os.DirFS("..")))
	at := func(iso string) [2]float64 { return a.get(a.byISO[iso]).Center }
	for _, c := range []struct {
		from, to, direction string
		km                  int
	}{{"FRA", "EGY", "남동", 3500}, {"KOR", "JPN", "동", 900}, {"FJI", "WSM", "북동", 1000}} {
		h := hintFrom(at(c.from), at(c.to))
		if h.Direction != c.direction || h.Km != c.km {
			t.Errorf("%s → %s: %+v", c.from, c.to, h)
		}
	}
	for _, from := range a.Countries {
		for _, to := range a.Countries {
			if from.ID == to.ID {
				continue
			}
			if h := hintFrom(from.Center, to.Center); h.Km < 100 || h.Km < 1000 && h.Km%100 != 0 || h.Km > 1000 && h.Km%500 != 0 || h.Bearing%45 != 0 {
				t.Fatalf("%s → %s: %+v", from.Name, to.Name, h)
			}
		}
	}
}

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}
