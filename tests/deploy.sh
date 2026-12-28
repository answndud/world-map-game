#!/usr/bin/env bash
# 배포, 새 버전, 고장 난 버전, 되돌리기, 백업, 복구를 진짜 컨테이너로 해 본다. CI에서 돈다.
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
join() { curl -s -o /tmp/body -D /tmp/head -w '%{http_code}' -H 'content-type: application/json' -H "X-Visitor: $1" ${2:+-H "cookie: $2"} -d '{"kind":"daily"}' "http://$(app):8080/api/plays"; }
id() { node -p 'JSON.parse(require("fs").readFileSync("/tmp/body")).id'; }
players() { wm status | sed -n 's/^참가자 \([0-9]*\).*/\1/p'; }
version() { docker inspect worldmap-app-1 --format '{{.Config.Image}}'; }

echo "처음 배포"; put bin/worldmap; wm release v1
same "참가" 200 "$(join 203.0.113.1)"
play="$(id)"; cookie="$(sed -n 's/^set-cookie: \([^;]*\).*/\1/Ip' /tmp/head)"
same "쿠키에 Secure" 1 "$(grep -ic '^set-cookie:.*secure' /tmp/head)"
same "밖으로 연 포트" "" "$(docker port worldmap-app-1)"

echo "방문자마다 따로 센다"
codes="$(for _ in $(seq 65); do join 203.0.113.9; echo; done | sort | uniq -c | awk '{print $2"x"$1}' | xargs)"
same "한 주소" "200x60 429x5" "$codes"
same "다른 주소" 200 "$(join 203.0.113.10)"
same "참가자" 62 "$(players)"

echo "새 버전"; wm release v2
same "버전" worldmap:v2 "$(version)"
join 203.0.113.1 "$cookie" >/dev/null; same "기록이 이어진다" "$play" "$(id)"

echo "켜지지 않는 버전"; printf 'broken' > /tmp/broken; put /tmp/broken
if wm release v3; then echo "고장 난 버전이 성공했다" >&2; exit 1; fi
same "쓰던 버전으로 돌아왔다" worldmap:v2 "$(version)"
join 203.0.113.1 "$cookie" >/dev/null; same "기록이 이어진다" "$play" "$(id)"

echo "되돌리기"; wm rollback; same "버전" worldmap:v1 "$(version)"

wm start; same "start 뒤 버전" worldmap:v1 "$(version)"

echo "백업과 복구"; wm backup
file="$(find "$home/data/backups" -name '*.sqlite' | sort | tail -1)"
same "뒤에 온 사람" 200 "$(join 198.51.100.7)"; same "참가자" 63 "$(players)"
sleep 1; wm restore "$file"; same "백업한 때로 돌아왔다" 62 "$(players)"
join 203.0.113.1 "$cookie" >/dev/null; same "기록이 이어진다" "$play" "$(id)"
docker restart worldmap-app-1 >/dev/null; sleep 2
join 203.0.113.1 "$cookie" >/dev/null; same "다시 켜도 이어진다" "$play" "$(id)"
head -c 5000 /dev/urandom > /tmp/bad.sqlite
if wm restore /tmp/bad.sqlite; then echo "깨진 파일로 복구했다" >&2; exit 1; fi
same "깨진 백업은 거절한다" 62 "$(players)"

echo "백업은 14개만"; for i in $(seq 10 30); do cp "$file" "$home/data/backups/202001$i-000000.sqlite"; done; sleep 1; wm backup
same "남은 백업" 14 "$(find "$home/data/backups" -name '*.sqlite' | wc -l | tr -d ' ')"
echo "모두 통과"
