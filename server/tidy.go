package main

import (
	"context"
	"database/sql"
	"log/slog"
	"time"
)

// 문제만 받고 이틀 동안 한 번도 답하지 않은 참가자. 다시 오면 새 참가자로 시작하므로 잃는 것이 없다.
const idle = `created_at < ?1
	AND NOT EXISTS (SELECT 1 FROM lit WHERE lit.player = player.id)
	AND NOT EXISTS (SELECT 1 FROM play p WHERE p.player = player.id
		AND (p.created_at >= ?1 OR EXISTS (SELECT 1 FROM attempt a WHERE a.play = p.id)))`

// keepTidy 는 켤 때와 그 뒤 하루에 한 번, 다시 쓰이지 않을 기록을 지운다.
func (g *Game) keepTidy(ctx context.Context) {
	for {
		players, answers, err := g.tidy(ctx)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			slog.Error("정리 실패", "error", err)
		} else {
			slog.Info("정리", "참가자", players, "응답", answers)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(24 * time.Hour):
		}
	}
}

// tidy 는 지울 것을 먼저 읽어 찾고, 조금씩 나눠 지워서 답을 기다리게 하지 않는다.
func (g *Game) tidy(ctx context.Context) (players, answers int, err error) {
	before := g.now().Add(-48 * time.Hour).Unix()
	var gone, old []any
	err = read(ctx, g.db, func(tx *sql.Tx) error {
		collect := func(to *[]any) func(*sql.Rows) error {
			return func(r *sql.Rows) error {
				var id any
				err := r.Scan(&id)
				*to = append(*to, id)
				return err
			}
		}
		if err := each(tx, collect(&gone), `SELECT id FROM player WHERE `+idle, before); err != nil {
			return err
		}
		// 더 답할 수 없는 판은 같은 답이 다시 와도 응답을 쓰지 않는다. 판정과 결과는 남긴다
		return each(tx, collect(&old), `SELECT id FROM play WHERE date < ? AND EXISTS (SELECT 1 FROM attempt WHERE play = play.id AND response <> '')`, addDays(dateOf(g.now()), -1))
	})
	if err != nil {
		return 0, 0, err
	}
	err = g.inBatches(ctx, gone, func(tx *sql.Tx, id any) error {
		// 찾은 뒤에 돌아와 답했을 수 있으므로 지우기 직전에 다시 본다
		var still bool
		if err := tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM player WHERE id = ?2 AND `+idle+`)`, before, id).Scan(&still); err != nil || !still {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM play WHERE player = ?`, id); err != nil {
			return err
		}
		players++
		_, err := tx.Exec(`DELETE FROM player WHERE id = ?`, id)
		return err
	})
	if err != nil {
		return players, 0, err
	}
	err = g.inBatches(ctx, old, func(tx *sql.Tx, id any) error {
		r, err := tx.Exec(`UPDATE attempt SET response = '' WHERE play = ?`, id)
		if err != nil {
			return err
		}
		n, err := r.RowsAffected()
		answers += int(n)
		return err
	})
	return players, answers, err
}

func (g *Game) inBatches(ctx context.Context, ids []any, f func(*sql.Tx, any) error) error {
	for len(ids) > 0 {
		n := min(100, len(ids))
		if err := write(ctx, g.db, func(tx *sql.Tx) error {
			for _, id := range ids[:n] {
				if err := f(tx, id); err != nil {
					return err
				}
			}
			return nil
		}); err != nil {
			return err
		}
		ids = ids[n:]
	}
	return nil
}
