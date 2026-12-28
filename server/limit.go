package main

import (
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
)

const (
	newcomers     = 60               // 한 주소에서 한꺼번에 받는 새 참가자. 통신사나 학교는 여러 사람이 주소 하나를 함께 쓴다
	newcomerEvery = 10 * time.Second // 그 뒤로는 이 간격에 한 명씩
	maxSources    = 100_000          // 기억하는 주소의 수
)

// limiter 는 쿠키를 버리며 참가자를 끝없이 만드는 것을 막는다. 이미 참가한 사람은 세지 않는다.
type limiter struct {
	now   func() time.Time
	burst int // 0이면 막지 않는다
	mu    sync.Mutex
	full  map[string]time.Time // 주소마다 자리가 모두 다시 비는 때
}

func (l *limiter) allow(source string) bool {
	if l.burst == 0 {
		return true
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	at := l.full[source]
	if at.Before(now) {
		at = now
	}
	if at = at.Add(newcomerEvery); at.Sub(now) > time.Duration(l.burst)*newcomerEvery {
		return false
	}
	if len(l.full) >= maxSources {
		for s, t := range l.full {
			if !t.After(now) {
				delete(l.full, s)
			}
		}
		if len(l.full) >= maxSources {
			return false
		}
	}
	l.full[source] = at
	return true
}

// source 는 요청을 보낸 주소다. 앞에 있는 Caddy가 적어 준 값은 같은 기기에서 온 요청일 때만 믿는다.
func source(r *http.Request) string {
	remote, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil {
		return ""
	}
	ip := remote.Addr().Unmap()
	if list := r.Header.Values("X-Forwarded-For"); ip.IsLoopback() && len(list) > 0 {
		last := list[len(list)-1]
		if sent, err := netip.ParseAddr(strings.TrimSpace(last[strings.LastIndex(last, ",")+1:])); err == nil {
			ip = sent.Unmap()
		}
	}
	if ip.Is6() { // IPv6는 한 집이 /64를 통째로 받는다
		if p, err := ip.WithZone("").Prefix(64); err == nil {
			return p.String()
		}
	}
	return ip.String()
}
