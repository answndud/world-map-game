package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/url"

	_ "modernc.org/sqlite" // C 컴파일러 없이 빌드되는 SQLite
)

const schema = `
CREATE TABLE IF NOT EXISTS player (
  id INTEGER PRIMARY KEY,
  token_hash BLOB NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS daily_question (
  date TEXT NOT NULL, no INTEGER NOT NULL,
  kind TEXT NOT NULL, answer TEXT NOT NULL, choices TEXT NOT NULL,
  PRIMARY KEY (date, no)
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS play (
  id TEXT PRIMARY KEY,
  player INTEGER NOT NULL REFERENCES player,
  kind TEXT NOT NULL CHECK (kind IN ('daily', 'endless')),
  date TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  topic TEXT NOT NULL DEFAULT '', -- 밤새 켜기에서 한 종류만 풀고 있으면 그 종류
  share TEXT UNIQUE,
  created_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE UNIQUE INDEX IF NOT EXISTS one_daily ON play (player, date) WHERE kind = 'daily';
CREATE UNIQUE INDEX IF NOT EXISTS one_endless ON play (player) WHERE kind = 'endless';
CREATE TABLE IF NOT EXISTS question (
  play TEXT NOT NULL REFERENCES play ON DELETE CASCADE, no INTEGER NOT NULL,
  kind TEXT NOT NULL, answer TEXT NOT NULL, choices TEXT NOT NULL,
  level INTEGER, -- 푸는 중이면 NULL, 못 맞히면 0
  PRIMARY KEY (play, no)
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS attempt (
  play TEXT NOT NULL, no INTEGER NOT NULL, attempt INTEGER NOT NULL CHECK (attempt BETWEEN 1 AND 3),
  key TEXT NOT NULL, answer TEXT NOT NULL,
  verdict TEXT NOT NULL,  -- 판정. 풀던 문제를 다시 열 때 쓴다
  response TEXT NOT NULL, -- 그때 보낸 응답 전체. 같은 키가 다시 오면 그대로 준다
  created_at INTEGER NOT NULL,
  PRIMARY KEY (play, no, attempt),
  UNIQUE (play, key),
  FOREIGN KEY (play, no) REFERENCES question ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS lit (
  player INTEGER NOT NULL REFERENCES player, country INTEGER NOT NULL, level INTEGER NOT NULL,
  PRIMARY KEY (player, country)
) STRICT, WITHOUT ROWID;
`

func openDB(path string) (*sql.DB, error) {
	q := url.Values{"_txlock": {"immediate"}, "_pragma": {
		"busy_timeout(5000)", "journal_mode(WAL)", "synchronous(FULL)", "foreign_keys(1)",
	}}
	db, err := sql.Open("sqlite", "file:"+(&url.URL{Path: path}).EscapedPath()+"?"+q.Encode())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(8)
	db.SetMaxIdleConns(8)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, err
	}
	if err := write(context.Background(), db, addTopic); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

// addTopic 은 종류를 고르는 게임이 생기기 전에 만든 DB에 열을 더한다. 기록은 그대로다.
func addTopic(tx *sql.Tx) error {
	var has bool
	err := tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM pragma_table_info('play') WHERE name = 'topic')`).Scan(&has)
	if err == nil && !has {
		_, err = tx.Exec(`ALTER TABLE play ADD COLUMN topic TEXT NOT NULL DEFAULT ''`)
	}
	return err
}

// write 는 상태 확인부터 저장까지를 BEGIN IMMEDIATE 하나로 묶는다. 다른 쓰기는 끝날 때까지 기다린다.
func write(ctx context.Context, db *sql.DB, f func(*sql.Tx) error) error {
	return inTx(ctx, db, nil, f)
}

// read 는 여러 번 나눠 읽어도 한 시점의 모습을 보게 한다. 쓰기를 막지 않는다.
func read(ctx context.Context, db *sql.DB, f func(*sql.Tx) error) error {
	return inTx(ctx, db, &sql.TxOptions{ReadOnly: true}, f)
}

func inTx(ctx context.Context, db *sql.DB, opts *sql.TxOptions, f func(*sql.Tx) error) error {
	tx, err := db.BeginTx(ctx, opts)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := f(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// each 는 모든 줄을 읽는다.
func each(tx *sql.Tx, f func(*sql.Rows) error, query string, args ...any) error {
	rows, err := tx.Query(query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		if err := f(rows); err != nil {
			return err
		}
	}
	return rows.Err()
}

func toJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(b)
}

func ints(s string) (out []int) {
	if err := json.Unmarshal([]byte(s), &out); err != nil {
		panic(err)
	}
	return out
}
