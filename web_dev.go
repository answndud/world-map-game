//go:build !release

package worldmap

import (
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
)

// Web 은 화면 파일이다. 개발할 때는 저장소의 빌드 결과를 그대로 읽는다.
func Web() fs.FS {
	_, here, _, _ := runtime.Caller(0)
	return os.DirFS(filepath.Join(filepath.Dir(here), "web", "dist"))
}
