#!/usr/bin/env bash
# 배포, 새 버전, 고장 난 버전, 되돌리기를 진짜 컨테이너로 해 본다. CI에서 돈다.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
[ -z "$(docker ps -aq --filter label=com.docker.compose.project=worldmap)" ] || { echo "이미 worldmap 이 있는 기기에서는 하지 않는다" >&2; exit 1; }
home="$(mktemp -d)"
clean() { cd "$home" && WORLDMAP_VERSION=x WORLDMAP_ORIGIN=x WORLDMAP_USER=x docker compose --profile public down -t 5 >/dev/null 2>&1 || true; }
trap clean EXIT
trap 'echo "실패한 줄: $LINENO" >&2' ERR
cp deploy/{Dockerfile,compose.yml,worldmap.sh} "$home/"
echo https://example.com > "$home/origin"
put() { mkdir -p "$home/incoming"; cp "$1" "$home/incoming/worldmap"; chmod 755 "$home/incoming/worldmap"; }
wm() { "$home/worldmap.sh" "$@"; }
same() { [ "$2" = "$3" ] || { echo "$1: '$2' 여야 하는데 '$3'" >&2; exit 1; }; echo "  ok $1"; }
app() { docker inspect worldmap-app-1 --format '{{(index .NetworkSettings.Networks "worldmap_inside").IPAddress}}'; }
code() { curl -s -o /dev/null -w '%{http_code}' "http://$(app):8080$1"; }
version() { docker inspect worldmap-app-1 --format '{{.Config.Image}}'; }

echo "처음 배포"; put bin/worldmap; wm release v1
same "문제 재료" 200 "$(code /api/deck)"
same "화면" 200 "$(code /)"
same "밖으로 연 포트" "" "$(docker port worldmap-app-1)"

echo "새 버전"; wm release v2
same "버전" worldmap:v2 "$(version)"

echo "켜지지 않는 버전"; printf 'broken' > /tmp/broken; put /tmp/broken
if wm release v3; then echo "고장 난 버전이 성공했다" >&2; exit 1; fi
same "쓰던 버전으로 돌아왔다" worldmap:v2 "$(version)"
same "문제 재료" 200 "$(code /api/deck)"

echo "되돌리기"; wm rollback; same "버전" worldmap:v1 "$(version)"

wm start; same "start 뒤 버전" worldmap:v1 "$(version)"

docker restart worldmap-app-1 >/dev/null; sleep 2; same "다시 켜도 열린다" 200 "$(code /api/deck)"
echo "모두 통과"
