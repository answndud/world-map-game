package main

import (
	crand "crypto/rand"
	"encoding/binary"
	"fmt"
	"math/rand/v2"
	"strings"
)

// 문제 종류. 오늘의 지구는 이 순서로 다섯 문제를 낸다.
const (
	kindName       = "name"
	kindFlag       = "flag"
	kindCapital    = "capital"
	kindLight      = "light"
	kindPopulation = "population"
)

var dailyKinds = []string{kindName, kindFlag, kindCapital, kindLight, kindPopulation}

// 처음부터 켜져 있어서 답으로 내지 않는 나라
const homeISO = "KOR"

// Question 은 낼 문제 하나다. Answer 는 정답이고, 인구 문제에서는 인구가 많은 순서다.
type Question struct {
	Kind    string
	Answer  []int
	Choices []int // 인구 문제에서 보여 줄 순서. 정답과 무관하게 섞는다
}

// 내일 문제를 미리 계산할 수 없도록 운영체제의 난수를 쓴다.
type systemRandom struct{}

func (systemRandom) Uint64() uint64 {
	var b [8]byte
	crand.Read(b[:])
	return binary.LittleEndian.Uint64(b[:])
}

type picker struct {
	atlas *Atlas
	r     *rand.Rand
}

func newPicker(a *Atlas) *picker { return &picker{a, rand.New(systemRandom{})} }

func (a *Atlas) fits(c *Country, kind string) bool {
	switch kind {
	case kindFlag:
		return c.Quiz.Flag
	case kindCapital:
		return c.Quiz.Capital
	case kindLight:
		return c.Quiz.Light
	}
	return kind == kindName
}

// country 는 원하는 난이도에 가까울수록 잘 뽑히게 한 나라를 고른다. prefer 가 참인 나라는 더 자주 나온다.
func (p *picker) country(kind string, target int, skip map[int]bool, prefer func(int) bool) int {
	weight := func(c *Country) int {
		if skip[c.ID] || c.ISO3 == homeISO || !p.atlas.fits(c, kind) {
			return 0
		}
		w := []int{100, 45, 12, 3, 1}[max(c.Difficulty-target, target-c.Difficulty)]
		if prefer != nil && prefer(c.ID) {
			w *= 6
		}
		return w
	}
	sum := 0
	for i := range p.atlas.Countries {
		sum += weight(&p.atlas.Countries[i])
	}
	if sum == 0 {
		panic("뽑을 나라가 없다: " + kind)
	}
	n := p.r.IntN(sum)
	for i := range p.atlas.Countries {
		if n -= weight(&p.atlas.Countries[i]); n < 0 {
			return p.atlas.Countries[i].ID
		}
	}
	panic("unreachable")
}

// group 은 네 나라 묶음을 고른다. avoid 의 나라가 없는 묶음 가운데 recent 와 세 나라 이상 겹치지 않는 것을 쓴다.
func (p *picker) group(avoid map[int]bool, recent [][]int) Question {
	ok := func(g []int, strict bool) bool {
		for _, id := range g {
			if avoid[id] {
				return false
			}
		}
		for _, old := range recent {
			same := 0
			for _, id := range g {
				for _, o := range old {
					if id == o {
						same++
					}
				}
			}
			if same == 4 || strict && same == 3 {
				return false
			}
		}
		return true
	}
	for _, strict := range []bool{true, false} {
		var list [][]int
		for _, g := range p.atlas.Groups {
			if ok(g, strict) {
				list = append(list, g)
			}
		}
		if len(list) > 0 {
			return p.population(list[p.r.IntN(len(list))])
		}
	}
	return p.population(p.atlas.Groups[p.r.IntN(len(p.atlas.Groups))])
}

func (p *picker) population(answer []int) Question {
	choices := append([]int(nil), answer...)
	p.r.Shuffle(len(choices), func(i, j int) { choices[i], choices[j] = choices[j], choices[i] })
	return Question{kindPopulation, answer, choices}
}

// daily 는 하루치 다섯 문제를 뽑는다. used 는 최근 30일의 정답, recent 는 최근 30일의 인구 묶음이다.
func (p *picker) daily(used map[int]bool, recent [][]int) []Question {
	skip, today := map[int]bool{}, map[int]bool{}
	for id := range used {
		skip[id] = true
	}
	var out []Question
	for i, kind := range dailyKinds[:4] {
		id := p.country(kind, []int{1, 2, 3, 2}[i], skip, nil)
		skip[id], today[id] = true, true
		out = append(out, Question{Kind: kind, Answer: []int{id}})
	}
	return append(out, p.group(today, recent))
}

// endless 는 밤새 켜기의 다음 문제를 뽑는다. topic 이 있으면 그 종류만 낸다. 아직 켜지 않은 나라를 먼저 내고, 많이 켤수록 어려워진다.
func (p *picker) endless(topic, last string, skip map[int]bool, recent [][]int, lit map[int]bool) Question {
	kind := topic
	for kind == "" || topic == "" && kind == last {
		kind = []string{kindName, kindName, kindFlag, kindFlag, kindCapital, kindCapital, kindLight, kindPopulation}[p.r.IntN(8)]
	}
	if kind == kindPopulation {
		return p.group(nil, recent)
	}
	return Question{Kind: kind, Answer: []int{p.country(kind, min(5, 1+len(lit)/30), skip, func(id int) bool { return !lit[id] })}}
}

// fixed 는 검사할 때 쓰는 문제를 읽는다: "BRA,flag:EGY,population:IND-CHN-JPN-KOR"
func (p *picker) fixed(spec string) ([]Question, error) {
	var out []Question
	for _, part := range strings.Split(spec, ",") {
		kind, codes, found := strings.Cut(part, ":")
		if !found {
			kind, codes = kindName, part
		}
		var ids []int
		for _, code := range strings.Split(codes, "-") {
			id, ok := p.atlas.byISO[code]
			if !ok {
				return nil, fmt.Errorf("모르는 나라: %s", code)
			}
			ids = append(ids, id)
		}
		if kind == kindPopulation && len(ids) == 4 {
			out = append(out, p.population(ids))
		} else if len(ids) == 1 && p.atlas.fits(p.atlas.get(ids[0]), kind) {
			out = append(out, Question{Kind: kind, Answer: ids})
		} else {
			return nil, fmt.Errorf("낼 수 없는 문제: %s", part)
		}
	}
	return out, nil
}
