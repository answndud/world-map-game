// Package worldmap 은 서버 실행 파일에 함께 넣을 자료를 모은다.
package worldmap

import "embed"

// Data 는 나라 자료와 그림이다.
//
//go:embed data/countries.json data/og.jpg data/questions/flag-sheet.webp
var Data embed.FS
