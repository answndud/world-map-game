#!/usr/bin/env bash
# Cloudflare 터널의 토큰을 서버에 넣고 터널을 켠다. 입력한 값은 화면, 명령 기록, 이 Mac의 파일에 남지 않는다.
set -Eeuo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
. deploy/server.sh
read -rsp "터널 토큰을 붙여 넣고 엔터 (화면에 보이지 않습니다): " token; echo
token="${token##* }" # 설치 명령을 통째로 붙여 넣어도 된다
[[ "$token" =~ ^eyJ[A-Za-z0-9+/=_-]{50,}$ ]] || { echo "토큰이 아닌 것 같습니다. eyJ 로 시작하는 긴 값입니다." >&2; exit 1; }
printf %s "$token" | server 'umask 077; cat > ~/worldmap/tunnel.token && ~/worldmap/worldmap.sh start'
