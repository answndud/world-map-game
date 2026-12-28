// 60초 지구 서버. 문제를 내고 판정하며, 화면 파일도 함께 보낸다.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"worldmap"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8080", "듣는 주소")
	path := flag.String("db", "worldmap.db", "SQLite 파일")
	origin := flag.String("origin", "", "공개 주소. 예: https://example.com")
	test := flag.Bool("test", false, "검사용: 화면이 문제를 정할 수 있게 한다. 공개 서버에서는 쓰지 않는다")
	limit := flag.Int("newcomers", newcomers, "한 주소에서 한꺼번에 받는 새 참가자 수. 0이면 막지 않는다")
	visitor := flag.String("visitor", "", "앞에 있는 서버가 방문자의 주소를 적어 주는 머리말. 예: CF-Connecting-IP")
	health := flag.Bool("health", false, "켜져 있는 서버가 정상인지 묻고 끝낸다")
	inspect := flag.Bool("inspect", false, "SQLite 파일이 온전한지 보고 기록의 수를 적은 뒤 끝낸다")
	backup := flag.String("backup", "", "이 경로에 백업 파일을 만들고 끝낸다. 서버가 켜져 있어도 된다")
	flag.Parse()
	var err error
	switch {
	case *health:
		err = askHealth(*addr)
	case *inspect:
		err = inspectFile(*path)
	default:
		err = run(*addr, *path, *origin, *visitor, *backup, *limit, *test)
	}
	if err != nil {
		slog.Error("종료", "error", err)
		os.Exit(1)
	}
}

func askHealth(addr string) error {
	_, port, err := net.SplitHostPort(addr)
	if err != nil {
		return err
	}
	client := http.Client{Timeout: 3 * time.Second}
	res, err := client.Get("http://" + net.JoinHostPort("127.0.0.1", port) + "/healthz")
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return errors.New(res.Status)
	}
	return nil
}

func inspectFile(path string) error {
	if _, err := os.Stat(path); err != nil { // 없는 파일을 새로 만들지 않는다
		return err
	}
	db, err := openDB(path)
	if err != nil {
		return err
	}
	defer db.Close()
	var ok string
	if err := db.QueryRow(`PRAGMA integrity_check`).Scan(&ok); err != nil {
		return err
	}
	if ok != "ok" {
		return errors.New(ok)
	}
	var players, plays, attempts, lit int
	err = db.QueryRow(`SELECT (SELECT count(*) FROM player), (SELECT count(*) FROM play), (SELECT count(*) FROM attempt), (SELECT count(*) FROM lit)`).Scan(&players, &plays, &attempts, &lit)
	if err == nil {
		fmt.Printf("참가자 %d 판 %d 답 %d 켠나라 %d\n", players, plays, attempts, lit)
	}
	return err
}

func run(addr, path, origin, visitor, backup string, limit int, test bool) error {
	db, err := openDB(path)
	if err != nil {
		return err
	}
	defer db.Close()
	if backup != "" {
		_, err := db.Exec(`VACUUM INTO ?`, backup)
		return err
	}
	s, err := newServer(&Game{db: db, now: time.Now}, origin, test)
	if err != nil {
		return err
	}
	s.gate.burst, s.visitor = limit, visitor
	srv := &http.Server{
		Addr: addr, Handler: s.handler(),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 2 * time.Minute,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	done := make(chan error, 1)
	go func() { done <- srv.ListenAndServe() }()
	go s.game.keepTidy(ctx)
	slog.Info("시작", "addr", addr, "db", path)
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
	}
	// 받은 요청은 끝까지 처리하고 닫는다
	wait, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(wait); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func newServer(g *Game, origin string, test bool) (*Server, error) {
	var err error
	if g.atlas, err = loadAtlas(worldmap.Data); err != nil {
		return nil, err
	}
	s := &Server{game: g, data: worldmap.Data, origin: origin, test: test, gate: &limiter{now: g.now, burst: newcomers, full: map[string]time.Time{}}}
	// 개발할 때는 Vite가 화면을 보내므로 빌드 결과가 없어도 된다
	if s.files, err = loadFiles(worldmap.Web()); err != nil && !test {
		return nil, fmt.Errorf("화면 파일이 없다. 먼저 npm run build: %w", err)
	}
	s.card, err = newCardMaker(worldmap.Data)
	return s, err
}
