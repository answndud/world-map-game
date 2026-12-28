// Package worldmap 은 서버 실행 파일에 함께 넣을 자료를 모은다.
package worldmap

import "embed"

// Data 는 정답이 될 수 있는 정보다. 서버만 읽고, 그대로 내보내는 주소는 없다.
//
//go:embed data/countries.json data/population-groups.json data/share.jpg data/og.jpg data/questions
var Data embed.FS
