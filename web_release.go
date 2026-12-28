//go:build release

package worldmap

import (
	"embed"
	"io/fs"
)

//go:embed all:web/dist
var dist embed.FS

// Web 은 화면 파일이다. 배포본은 실행 파일 안에 담는다.
func Web() fs.FS { f, _ := fs.Sub(dist, "web/dist"); return f }
