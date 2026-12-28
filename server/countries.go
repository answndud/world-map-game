package main

import (
	"encoding/json"
	"io/fs"
	"math"
)

type Country struct {
	ID         int        `json:"id"`
	ISO3       string     `json:"iso3"`
	Name       string     `json:"name"`
	Capital    string     `json:"capital"`
	Population int64      `json:"population"`
	Center     [2]float64 `json:"center"`
	Difficulty int        `json:"difficulty"`
	Quiz       struct{ Capital, Flag, Light bool }
}

// Atlas 는 문제를 낼 때 쓰는 모든 자료다.
type Atlas struct {
	Countries []Country // Countries[id-1]
	Groups    [][]int   // 인구가 많은 순서로 놓인 네 나라
	byISO     map[string]int
}

func loadAtlas(data fs.FS) (*Atlas, error) {
	a := &Atlas{byISO: map[string]int{}}
	for file, to := range map[string]any{"data/countries.json": &a.Countries, "data/population-groups.json": &a.Groups} {
		b, err := fs.ReadFile(data, file)
		if err != nil {
			return nil, err
		}
		if err := json.Unmarshal(b, to); err != nil {
			return nil, err
		}
	}
	for _, c := range a.Countries {
		a.byISO[c.ISO3] = c.ID
	}
	return a, nil
}

func (a *Atlas) get(id int) *Country { return &a.Countries[id-1] }

// Hint 는 정답을 바로 집어낼 수 없게 뭉갠 거리와 방향이다.
type Hint struct {
	Bearing   int    `json:"bearing"`
	Direction string `json:"direction"`
	Km        int    `json:"km"`
}

var directions = [8]string{"북", "북동", "동", "남동", "남", "남서", "서", "북서"}

func hintFrom(from, to [2]float64) Hint {
	const rad = math.Pi / 180
	a, b, d := from[1]*rad, to[1]*rad, (to[0]-from[0])*rad
	cos := math.Sin(a)*math.Sin(b) + math.Cos(a)*math.Cos(b)*math.Cos(d)
	km := math.Acos(math.Max(-1, math.Min(1, cos))) * 6371
	deg := math.Atan2(math.Sin(d)*math.Cos(b), math.Cos(a)*math.Sin(b)-math.Sin(a)*math.Cos(b)*math.Cos(d)) / rad
	k := int(math.Round(math.Mod(deg+360, 360)/45)) % 8
	step := 500.0
	if km < 1000 {
		step = 100
	}
	return Hint{Bearing: k * 45, Direction: directions[k], Km: max(100, int(math.Round(km/step)*step))}
}
