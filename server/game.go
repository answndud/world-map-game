package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

const (
	daily     = "daily"
	endless   = "endless"
	batch     = 5  // 화면의 점 다섯 개. 밤새 켜기도 다섯 문제씩 센다
	quietDays = 30 // 이 기간에 나온 정답은 다시 내지 않는다
	recent    = 40 // 밤새 켜기에서 이만큼은 같은 정답을 다시 내지 않는다
)

var levels = [3]int{100, 65, 35} // 1, 2, 3번째 시도에 맞혔을 때의 밝기
var kst = time.FixedZone("KST", 9*60*60)

// 화면에 이유를 알려 줄 수 있는 거절
var (
	errNoPlay   = errors.New("no-play")  // 없는 판이거나 남의 판
	errExpired  = errors.New("expired")  // 다음 날 자정이 지난 판
	errConflict = errors.New("conflict") // 다른 탭이 먼저 답했다
	errRepeated = errors.New("repeated") // 이미 틀린 답
	errInvalid  = errors.New("invalid")
	errCrowded  = errors.New("crowded") // 한 주소에서 새 참가자가 너무 많이 왔다
)

type Named struct {
	ID         int    `json:"id"`
	Name       string `json:"name"`
	Population int64  `json:"population,omitempty"`
}

type Verdict struct {
	Result    string  `json:"result"` // correct, wrong, failed
	Level     int     `json:"level"`
	Guess     []int   `json:"guess"`
	Name      string  `json:"name,omitempty"`      // 고른 나라의 이름
	Hint      *Hint   `json:"hint,omitempty"`      // 틀렸을 때
	Placed    *int    `json:"placed,omitempty"`    // 인구 문제에서 제자리에 놓인 나라 수
	Countries []Named `json:"countries,omitempty"` // 문제가 끝났을 때만 정답을 알려 준다
	Left      int     `json:"left"`
}

type Result struct {
	No        int     `json:"no"`
	Level     int     `json:"level"`
	Countries []Named `json:"countries"`
}

// Open 은 지금 푸는 문제다. 정답을 알아낼 수 있는 값은 넣지 않는다.
type Open struct {
	No      int       `json:"no"`
	Kind    string    `json:"kind"`
	Text    string    `json:"text,omitempty"`  // 나라 이름이나 수도
	Image   string    `json:"image,omitempty"` // 국기나 불빛
	Choices []Named   `json:"choices,omitempty"`
	Attempt int       `json:"attempt"` // 다음 시도 번호
	Wrong   []Verdict `json:"wrong"`
}

type State struct {
	ID       string   `json:"id"`
	Kind     string   `json:"kind"`
	Date     string   `json:"date"`
	Today    bool     `json:"today"`
	Total    int      `json:"total"`
	Done     bool     `json:"done"`
	Share    string   `json:"share,omitempty"`
	Results  []Result `json:"results"`
	Question *Open    `json:"question,omitempty"`
}

type Answered struct {
	Verdict Verdict `json:"verdict"`
	State   *State  `json:"state"`
}

type Game struct {
	db    *sql.DB
	atlas *Atlas
	now   func() time.Time
}

func dateOf(t time.Time) string { return t.In(kst).Format(time.DateOnly) }
func addDays(date string, n int) string {
	t, err := time.Parse(time.DateOnly, date)
	if err != nil {
		panic(err)
	}
	return t.AddDate(0, 0, n).Format(time.DateOnly)
}

func newID() string { return strings.ToLower(rand.Text()) }
func hashToken(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

func (g *Game) player(tx *sql.Tx, token string) (id int64, err error) {
	if token == "" {
		return 0, errNoPlay
	}
	err = tx.QueryRow(`SELECT id FROM player WHERE token_hash = ?`, hashToken(token)).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		err = errNoPlay
	}
	return id, err
}

type play struct {
	id, kind, topic, date, share string
	player                       int64
	done                         bool
}

// open 은 이 참가자의 판만 찾는다.
func (g *Game) open(tx *sql.Tx, token, id string) (*play, error) {
	player, err := g.player(tx, token)
	if err != nil {
		return nil, err
	}
	p := &play{id: id, player: player}
	err = tx.QueryRow(`SELECT kind, topic, date, done, coalesce(share, '') FROM play WHERE id = ? AND player = ?`, id, player).Scan(&p.kind, &p.topic, &p.date, &p.done, &p.share)
	if errors.Is(err, sql.ErrNoRows) {
		err = errNoPlay
	}
	return p, err
}

// alive 는 판을 아직 풀 수 있는지 본다. 오늘의 지구는 시작한 다음 날이 끝날 때까지다.
func (g *Game) alive(p *play) bool { return p.kind == endless || dateOf(g.now()) <= addDays(p.date, 1) }

type Start struct {
	Kind   string `json:"kind"`
	Topic  string `json:"topic"`  // 밤새 켜기에서 한 종류만 풀 때. 비우면 모두 섞는다
	Resume string `json:"resume"` // 이 탭에서 풀던 판. 자정이 지나도 이어서 준다
	Test   string `json:"test"`   // 검사할 때만 쓰는 문제 목록
}

// start 는 오늘 판을 만들거나 이어서 준다. 처음 온 사람이면 welcome 에 묻고 새 쿠키 값을 돌려준다.
func (g *Game) start(ctx context.Context, token string, req Start, welcome func() bool) (state *State, fresh string, err error) {
	if req.Kind != daily && req.Kind != endless || req.Topic != "" && (req.Kind == daily || !slices.Contains(dailyKinds, req.Topic)) {
		return nil, "", errInvalid
	}
	err = write(ctx, g.db, func(tx *sql.Tx) error {
		player, err := g.player(tx, token)
		if errors.Is(err, errNoPlay) {
			if !welcome() {
				return errCrowded
			}
			fresh = rand.Text()
			token = fresh
			err = tx.QueryRow(`INSERT INTO player (token_hash, created_at) VALUES (?, ?) RETURNING id`, hashToken(token), g.now().Unix()).Scan(&player)
		}
		if err != nil {
			return err
		}
		if req.Kind == daily && req.Resume != "" { // 밤새 켜기는 한 사람에 한 판뿐이라 찾을 것이 없다
			p, err := g.open(tx, token, req.Resume)
			if err != nil && !errors.Is(err, errNoPlay) {
				return err
			}
			if err == nil && p.kind == req.Kind && g.alive(p) && (!p.done || p.date == dateOf(g.now())) {
				state, err = g.state(tx, p)
				return err
			}
		}
		p := &play{kind: req.Kind, topic: req.Topic, player: player, date: dateOf(g.now())}
		if req.Test != "" {
			if _, err := tx.Exec(`DELETE FROM play WHERE player = ? AND kind = ?`, player, p.kind); err != nil {
				return err
			}
		}
		find := `SELECT id, topic, date, done, coalesce(share, '') FROM play WHERE player = ? AND kind = 'daily' AND date = ?`
		if p.kind == endless {
			find = `SELECT id, topic, date, done, coalesce(share, '') FROM play WHERE player = ? AND kind = 'endless' AND ? <> ''`
		}
		err = tx.QueryRow(find, player, p.date).Scan(&p.id, &p.topic, &p.date, &p.done, &p.share)
		if errors.Is(err, sql.ErrNoRows) {
			err = g.create(tx, p, req.Test)
		} else if err == nil && p.topic != req.Topic {
			err = g.change(tx, p, req.Topic)
		}
		if err != nil {
			return err
		}
		state, err = g.state(tx, p)
		return err
	})
	return state, fresh, err
}

func (g *Game) create(tx *sql.Tx, p *play, test string) error {
	p.id = newID()
	if _, err := tx.Exec(`INSERT INTO play (id, player, kind, topic, date, created_at) VALUES (?, ?, ?, ?, ?, ?)`, p.id, p.player, p.kind, p.topic, p.date, g.now().Unix()); err != nil {
		return err
	}
	if p.kind == endless {
		return g.nextEndless(tx, p, 1)
	}
	var list []Question
	var err error
	if test != "" {
		if list, err = newPicker(g.atlas).fixed(test); err != nil {
			err = fmt.Errorf("%w: %w", errInvalid, err)
		}
	} else {
		list, err = g.today(tx, p.date)
	}
	if err != nil {
		return err
	}
	for i, q := range list {
		if err := addQuestion(tx, p.id, i+1, q); err != nil {
			return err
		}
	}
	return nil
}

// change 는 밤새 켜기에서 푸는 종류를 바꾼다. 풀던 문제를 버리고 새 다섯 문제를 시작한다.
// 문제 번호를 건너뛰므로, 다른 탭이 버린 문제에 늦게 답해도 새 문제의 시도를 쓰지 않는다.
func (g *Game) change(tx *sql.Tx, p *play, topic string) error {
	_, no, _, err := current(tx, p.id)
	if err != nil {
		return err
	}
	p.topic = topic
	if _, err := tx.Exec(`UPDATE play SET topic = ? WHERE id = ?`, topic, p.id); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM question WHERE play = ? AND no = ?`, p.id, no); err != nil {
		return err
	}
	return g.nextEndless(tx, p, (no-1)/batch*batch+batch+1)
}

func addQuestion(tx *sql.Tx, play string, no int, q Question) error {
	_, err := tx.Exec(`INSERT INTO question (play, no, kind, answer, choices) VALUES (?, ?, ?, ?, ?)`, play, no, q.Kind, toJSON(q.Answer), toJSON(q.Choices))
	return err
}

// today 는 그날의 다섯 문제를 준다. 그날 첫 요청이면 뽑아서 저장한다.
func (g *Game) today(tx *sql.Tx, date string) (list []Question, err error) {
	err = each(tx, func(r *sql.Rows) error {
		var q Question
		var answer, choices string
		if err := r.Scan(&q.Kind, &answer, &choices); err != nil {
			return err
		}
		q.Answer, q.Choices = ints(answer), ints(choices)
		list = append(list, q)
		return nil
	}, `SELECT kind, answer, choices FROM daily_question WHERE date = ? ORDER BY no`, date)
	if err != nil || len(list) > 0 {
		return list, err
	}
	used, groups := map[int]bool{}, [][]int{}
	err = each(tx, func(r *sql.Rows) error {
		var kind, answer string
		if err := r.Scan(&kind, &answer); err != nil {
			return err
		}
		if kind == kindPopulation {
			groups = append(groups, ints(answer))
		} else {
			used[ints(answer)[0]] = true
		}
		return nil
	}, `SELECT kind, answer FROM daily_question WHERE date >= ? AND date < ?`, addDays(date, -quietDays), date)
	if err != nil {
		return nil, err
	}
	list = newPicker(g.atlas).daily(used, groups)
	for i, q := range list {
		if _, err := tx.Exec(`INSERT INTO daily_question (date, no, kind, answer, choices) VALUES (?, ?, ?, ?, ?)`, date, i+1, q.Kind, toJSON(q.Answer), toJSON(q.Choices)); err != nil {
			return nil, err
		}
	}
	return list, nil
}

func (g *Game) nextEndless(tx *sql.Tx, p *play, no int) error {
	last, skip, groups, lit := "", map[int]bool{}, [][]int{}, map[int]bool{}
	err := each(tx, func(r *sql.Rows) error {
		var kind, answer string
		if err := r.Scan(&kind, &answer); err != nil {
			return err
		}
		last = kind
		if kind == kindPopulation {
			groups = append(groups, ints(answer))
		} else {
			skip[ints(answer)[0]] = true
		}
		return nil
	}, `SELECT kind, answer FROM question WHERE play = ? AND no >= ? ORDER BY no`, p.id, no-recent)
	if err != nil {
		return err
	}
	err = each(tx, func(r *sql.Rows) error {
		var id int
		err := r.Scan(&id)
		lit[id] = true
		return err
	}, `SELECT country FROM lit WHERE player = ?`, p.player)
	if err != nil {
		return err
	}
	// 더 볼 일이 없는 문제는 지운다. 끝없이 풀어도 한 사람의 기록이 끝없이 커지지 않는다. 켠 나라는 lit 에 남는다.
	if _, err := tx.Exec(`DELETE FROM question WHERE play = ? AND no < ?`, p.id, no-recent-batch); err != nil {
		return err
	}
	return addQuestion(tx, p.id, no, newPicker(g.atlas).endless(p.topic, last, skip, groups, lit))
}

// current 는 지금 푸는 문제와 지금까지 쓴 시도 수를 찾는다. 다 풀었으면 no 가 0이다.
func current(tx *sql.Tx, playID string) (q Question, no, tries int, err error) {
	var answer, choices string
	err = tx.QueryRow(`SELECT no, kind, answer, choices, (SELECT count(*) FROM attempt a WHERE a.play = q.play AND a.no = q.no)
		FROM question q WHERE play = ? AND level IS NULL ORDER BY no LIMIT 1`, playID).Scan(&no, &q.Kind, &answer, &choices, &tries)
	if errors.Is(err, sql.ErrNoRows) {
		return Question{}, 0, 0, nil
	}
	if err == nil {
		q.Answer, q.Choices = ints(answer), ints(choices)
	}
	return q, no, tries, err
}

func (g *Game) named(kind string, ids []int) []Named {
	out := make([]Named, len(ids))
	for i, id := range ids {
		c := g.atlas.get(id)
		out[i] = Named{ID: id, Name: c.Name}
		if kind == kindPopulation {
			out[i].Population = c.Population
		}
	}
	return out
}

func (g *Game) state(tx *sql.Tx, p *play) (*State, error) {
	s := &State{ID: p.id, Kind: p.kind, Date: p.date, Today: p.date == dateOf(g.now()), Total: batch, Done: p.done, Share: p.share, Results: []Result{}}
	q, no, tries, err := current(tx, p.id)
	if err != nil {
		return nil, err
	}
	from := 1
	if p.kind == endless {
		from = (no-1)/batch*batch + 1
	} else if err := tx.QueryRow(`SELECT count(*) FROM question WHERE play = ?`, p.id).Scan(&s.Total); err != nil {
		return nil, err
	}
	err = each(tx, func(r *sql.Rows) error {
		var kind, answer string
		var res Result
		if err := r.Scan(&res.No, &kind, &answer, &res.Level); err != nil {
			return err
		}
		res.Countries = g.named(kind, ints(answer))
		s.Results = append(s.Results, res)
		return nil
	}, `SELECT no, kind, answer, level FROM question WHERE play = ? AND no >= ? AND level IS NOT NULL ORDER BY no`, p.id, from)
	if err != nil || no == 0 {
		return s, err
	}

	o := &Open{No: no, Kind: q.Kind, Attempt: tries + 1, Wrong: []Verdict{}}
	switch q.Kind {
	case kindName:
		o.Text = g.atlas.get(q.Answer[0]).Name
	case kindCapital:
		o.Text = g.atlas.get(q.Answer[0]).Capital
	case kindPopulation:
		o.Choices = g.named("", q.Choices)
	default:
		o.Image = fmt.Sprintf("/api/plays/%s/questions/%d/image", p.id, no)
	}
	s.Question = o
	return s, each(tx, func(r *sql.Rows) error {
		var text string
		var v Verdict
		if err := r.Scan(&text); err != nil {
			return err
		}
		err := json.Unmarshal([]byte(text), &v)
		o.Wrong = append(o.Wrong, v)
		return err
	}, `SELECT verdict FROM attempt WHERE play = ? AND no = ? ORDER BY attempt`, p.id, no)
}

type Attempt struct {
	No      int    `json:"no"`
	Attempt int    `json:"attempt"`
	Key     string `json:"key"`
	Answer  []int  `json:"answer"`
}

// submit 은 답을 판정하고 보낼 응답을 돌려준다. 시도 하나는 어떤 순서로 겹쳐 와도 한 번만 쓰인다.
func (g *Game) submit(ctx context.Context, token, id string, req Attempt) (response string, now *State, err error) {
	if len(req.Key) < 8 || len(req.Key) > 64 {
		return "", nil, errInvalid
	}
	var refused error // 저장할 것이 없는 거절. 지금 상태를 함께 알려 준다
	err = write(ctx, g.db, func(tx *sql.Tx) error {
		p, err := g.open(tx, token, id)
		if err != nil {
			return err
		}
		// 응답을 못 받고 다시 보낸 요청이면 그때의 결과를 그대로 준다
		err = tx.QueryRow(`SELECT response FROM attempt WHERE play = ? AND key = ?`, p.id, req.Key).Scan(&response)
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if !g.alive(p) {
			return errExpired
		}
		q, no, tries, err := current(tx, p.id)
		if err != nil {
			return err
		}
		if no == 0 || req.No != no || req.Attempt != tries+1 {
			refused = errConflict
			now, err = g.state(tx, p)
			return err
		}
		if !validAnswer(q, req.Answer) {
			return errInvalid
		}
		var again bool
		if err := tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM attempt WHERE play = ? AND no = ? AND answer = ?)`, p.id, no, toJSON(req.Answer)).Scan(&again); err != nil {
			return err
		}
		if again {
			refused = errRepeated
			now, err = g.state(tx, p)
			return err
		}

		v := g.judge(q, req.Answer, req.Attempt)
		if _, err := tx.Exec(`INSERT INTO attempt (play, no, attempt, key, answer, verdict, response, created_at) VALUES (?, ?, ?, ?, ?, ?, '', ?)`,
			p.id, no, req.Attempt, req.Key, toJSON(req.Answer), toJSON(v), g.now().Unix()); err != nil {
			return err
		}
		if v.Result != "wrong" {
			if err := g.finishQuestion(tx, p, no, v); err != nil {
				return err
			}
		}
		state, err := g.state(tx, p)
		if err != nil {
			return err
		}
		response = toJSON(Answered{v, state})
		_, err = tx.Exec(`UPDATE attempt SET response = ? WHERE play = ? AND no = ? AND attempt = ?`, response, p.id, no, req.Attempt)
		return err
	})
	if err == nil {
		err = refused
	}
	return response, now, err
}

func validAnswer(q Question, answer []int) bool {
	if q.Kind != kindPopulation {
		return len(answer) == 1 && answer[0] >= 1 && answer[0] <= 194
	}
	a, b := slices.Sorted(slices.Values(answer)), slices.Sorted(slices.Values(q.Choices))
	return slices.Equal(a, b)
}

func (g *Game) judge(q Question, answer []int, attempt int) Verdict {
	v := Verdict{Guess: answer, Left: 3 - attempt}
	if q.Kind != kindPopulation {
		v.Name = g.atlas.get(answer[0]).Name
	}
	switch {
	case slices.Equal(answer, q.Answer):
		v.Result, v.Level, v.Countries = "correct", levels[attempt-1], g.named(q.Kind, q.Answer)
	case attempt == 3:
		v.Result, v.Countries = "failed", g.named(q.Kind, q.Answer)
	default:
		v.Result = "wrong"
		if q.Kind == kindPopulation {
			n := 0
			for i := range answer {
				if answer[i] == q.Answer[i] {
					n++
				}
			}
			v.Placed = &n
		} else {
			h := hintFrom(g.atlas.get(answer[0]).Center, g.atlas.get(q.Answer[0]).Center)
			v.Hint = &h
		}
	}
	return v
}

func (g *Game) finishQuestion(tx *sql.Tx, p *play, no int, v Verdict) error {
	if _, err := tx.Exec(`UPDATE question SET level = ? WHERE play = ? AND no = ?`, v.Level, p.id, no); err != nil {
		return err
	}
	if v.Level > 0 {
		for _, c := range v.Countries {
			if _, err := tx.Exec(`INSERT INTO lit (player, country, level) VALUES (?, ?, ?)
				ON CONFLICT DO UPDATE SET level = max(level, excluded.level)`, p.player, c.ID, v.Level); err != nil {
				return err
			}
		}
	}
	if p.kind == endless {
		return g.nextEndless(tx, p, no+1)
	}
	_, next, _, err := current(tx, p.id)
	if err != nil || next > 0 {
		return err
	}
	p.done, p.share = true, newID()[:12]
	_, err = tx.Exec(`UPDATE play SET done = 1, share = ? WHERE id = ?`, p.share, p.id)
	return err
}

// imageFile 은 지금 푸는 문제의 그림만 준다. 아직 나오지 않은 문제는 없는 것과 똑같이 대답한다.
// choice 가 있으면 인구 문제에서 이름을 보여 준 나라의 국기다. 다른 나라의 국기는 주지 않는다.
func (g *Game) imageFile(ctx context.Context, token, id string, no, choice int) (file string, err error) {
	err = read(ctx, g.db, func(tx *sql.Tx) error {
		p, err := g.open(tx, token, id)
		if err != nil {
			return err
		}
		q, cur, _, err := current(tx, p.id)
		if err != nil {
			return err
		}
		kind, country := q.Kind, choice
		switch {
		case no != cur:
			return errNoPlay
		case choice == 0 && (kind == kindFlag || kind == kindLight):
			country = q.Answer[0]
		case kind == kindPopulation && slices.Contains(q.Choices, choice):
			kind = kindFlag
		default:
			return errNoPlay
		}
		file = fmt.Sprintf("data/questions/%ss/%s.webp", kind, g.atlas.get(country).ISO3)
		return nil
	})
	return file, err
}

type LitCountry struct {
	ID    int    `json:"id"`
	Name  string `json:"name"`
	Level int    `json:"level"`
}

// globe 는 이 참가자가 지금까지 켠 나라다.
func (g *Game) globe(ctx context.Context, token string) ([]LitCountry, error) {
	home := g.atlas.byISO[homeISO]
	out := []LitCountry{{home, g.atlas.get(home).Name, 100}}
	err := read(ctx, g.db, func(tx *sql.Tx) error {
		player, err := g.player(tx, token)
		if err != nil {
			if errors.Is(err, errNoPlay) {
				return nil
			}
			return err
		}
		return each(tx, func(r *sql.Rows) error {
			var c LitCountry
			if err := r.Scan(&c.ID, &c.Level); err != nil {
				return err
			}
			if c.ID != home {
				c.Name = g.atlas.get(c.ID).Name
				out = append(out, c)
			}
			return nil
		}, `SELECT country, level FROM lit WHERE player = ? ORDER BY country`, player)
	})
	return out, err
}

type Shared struct {
	Date   string
	Levels []int
}

// shared 는 공유 페이지에 쓸 값이다. 나라는 읽지도 않는다.
func (g *Game) shared(ctx context.Context, share string) (s Shared, err error) {
	err = read(ctx, g.db, func(tx *sql.Tx) error {
		if err := tx.QueryRow(`SELECT date FROM play WHERE share = ? AND done = 1`, share).Scan(&s.Date); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return errNoPlay
			}
			return err
		}
		return each(tx, func(r *sql.Rows) error {
			var level int
			err := r.Scan(&level)
			s.Levels = append(s.Levels, level)
			return err
		}, `SELECT q.level FROM question q JOIN play p ON p.id = q.play WHERE p.share = ? ORDER BY q.no`, share)
	})
	return s, err
}
