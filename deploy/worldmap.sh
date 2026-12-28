#!/usr/bin/env bash
# VPS에서 실행한다. 이 파일이 있는 폴더 안의 것과 worldmap 컨테이너만 바꾼다.
set -Eeuo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
umask 077
export WORLDMAP_ORIGIN WORLDMAP_USER WORLDMAP_VERSION
WORLDMAP_ORIGIN="$(cat origin)" WORLDMAP_USER="$(id -u):$(id -g)" WORLDMAP_VERSION="$(cat current 2>/dev/null || true)"
say() { echo "$(date '+%F %T') $*"; }
die() { say "실패: $*" >&2; exit 1; }

up() { # 버전
  local public=()
  if [ -s tunnel.token ]; then public=(--profile public); else say "tunnel.token 이 비어 있어 공개하지 않고 켠다"; fi
  WORLDMAP_VERSION="$1" docker compose "${public[@]}" up -d --wait --wait-timeout 60
}
tool() { # 이미지 버전, 폴더, 나머지는 실행 파일에 주는 값
  local version="$1" dir="$2"; shift 2
  docker run --rm --network none --user "$WORLDMAP_USER" -v "$dir:/data" "worldmap:$version" "$@"
}
backup() {
  [ -n "$WORLDMAP_VERSION" ] || die "켜진 버전이 없다"
  mkdir -p data/backups
  local name; name="$(date -u +%Y%m%d-%H%M%S).sqlite"
  tool "$WORLDMAP_VERSION" "$PWD/data" -db /data/worldmap.sqlite -backup "/data/backups/$name"
  check "data/backups/$name"
  # 이름이 시각이므로 이름순이 시간순이다. 새것부터 14개를 남긴다
  find data/backups -maxdepth 1 -name '*.sqlite' | sort -r | tail -n +15 | xargs -r rm --
}
check() { # 백업 파일. 복사본을 열어 보므로 운영 기록과 백업은 그대로다
  [ -f "$1" ] || die "$1 이 없다"
  local tmp; tmp="$(mktemp -d)"
  cp "$1" "$tmp/copy.sqlite"
  local found=0
  tool "$WORLDMAP_VERSION" "$tmp" -db /data/copy.sqlite -inspect || found=$?
  rm -r "$tmp"
  [ "$found" = 0 ] || die "$1 을 읽을 수 없다"
  say "온전함: $1"
}
switch() { # 버전. 켜지지 않으면 쓰던 버전으로 돌아간다
  local old="$WORLDMAP_VERSION"
  [ -z "$old" ] || backup
  if ! up "$1"; then
    WORLDMAP_VERSION="$1" docker compose logs --tail 30 app >&2 || true
    [ -z "$old" ] || { say "$old 로 돌아간다"; up "$old"; }
    die "$1 이 켜지지 않았다"
  fi
  [ -z "$old" ] || [ "$old" = "$1" ] || echo "$old" > previous
  echo "$1" > current
  WORLDMAP_VERSION="$1"
  say "켜짐: $1"
}

exec 9> .lock; flock -w 120 9 || die "다른 작업이 끝나지 않았다"
case "${1:-}" in
  release) # 버전. incoming/worldmap 을 이미지로 만들어 켠다
    [ -n "${2:-}" ] || die "버전을 적는다"
    mkdir -p data
    docker build -q -t "worldmap:$2" -f Dockerfile incoming >/dev/null
    switch "$2"
    docker image ls worldmap --format '{{.Tag}}' | awk -v now="$2" -v old="$(cat previous 2>/dev/null || true)" '$0 != now && $0 != old { print "worldmap:" $0 }' | xargs -r docker image rm >/dev/null ;;
  start) up "${WORLDMAP_VERSION:?켤 버전이 없다}"; say "켜짐: $WORLDMAP_VERSION" ;;
  rollback) [ -s previous ] || die "이전 버전이 없다"; switch "$(cat previous)" ;;
  backup) backup ;;
  check) check "${2:-}" ;;
  restore) # 백업 파일
    check "${2:-}"
    backup # 되돌리기 직전의 기록도 남긴다
    [ -f "$2" ] || die "$2 이 정리되었다"
    docker compose stop app
    rm -f data/worldmap.sqlite-wal data/worldmap.sqlite-shm
    cp "$2" data/worldmap.sqlite
    up "$WORLDMAP_VERSION"; say "복구함: $2" ;;
  status) docker compose --profile public ps; tool "$WORLDMAP_VERSION" "$PWD/data" -db /data/worldmap.sqlite -inspect ;;
  *) die "release 버전 | start | rollback | backup | check 파일 | restore 파일 | status" ;;
esac
