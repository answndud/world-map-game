// 60초 지구 서버. 화면 파일과 60초 게임의 문제 재료를 보낸다. 기록은 남기지 않는다.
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
	origin := flag.String("origin", "", "공개 주소. 예: https://example.com")
	dev := flag.Bool("dev", false, "개발용: 화면 파일이 없어도 켠다")
	health := flag.Bool("health", false, "켜져 있는 서버가 정상인지 묻고 끝낸다")
	// compose.yml 은 기록을 남기던 옛 버전으로도 되돌릴 수 있게 이 둘을 아직 준다
	flag.String("db", "", "쓰지 않는다")
	flag.String("visitor", "", "쓰지 않는다")
	flag.Parse()
	var err error
	if *health {
		err = askHealth(*addr)
	} else {
		err = run(*addr, *origin, *dev)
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

func run(addr, origin string, dev bool) error {
	s, err := newServer(origin, dev)
	if err != nil {
		return err
	}
	srv := &http.Server{
		Addr: addr, Handler: s.handler(),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 2 * time.Minute,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	done := make(chan error, 1)
	go func() { done <- srv.ListenAndServe() }()
	slog.Info("시작", "addr", addr)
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

func newServer(origin string, dev bool) (*Server, error) {
	s := &Server{data: worldmap.Data, origin: origin}
	var err error
	if s.cards, err = loadDeck(worldmap.Data); err != nil {
		return nil, err
	}
	// 개발할 때는 Vite가 화면을 보내므로 빌드 결과가 없어도 된다
	if s.files, err = loadFiles(worldmap.Web()); err != nil && !dev {
		return nil, fmt.Errorf("화면 파일이 없다. 먼저 npm run build: %w", err)
	}
	return s, nil
}
