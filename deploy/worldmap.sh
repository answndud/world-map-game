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
switch() { # 버전. 켜지지 않으면 쓰던 버전으로 돌아간다
  local old="$WORLDMAP_VERSION"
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
  status) docker compose --profile public ps ;;
  *) die "release 버전 | start | rollback | status" ;;
esac
