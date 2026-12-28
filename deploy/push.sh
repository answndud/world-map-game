#!/usr/bin/env bash
# 이 Mac에서 실행한다: deploy/push.sh 사용자@서버 [ssh 옵션...]. 서버의 ~/worldmap 에 올리고 켠다.
set -Eeuo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[ $# -ge 1 ] || { echo "사용법: deploy/push.sh 사용자@서버 [ssh 옵션...]" >&2; exit 1; }
to="$1"; shift
[ -z "$(git status --porcelain)" ] || { echo "커밋하지 않은 변경이 있다" >&2; exit 1; }
version="$(git rev-parse --short=12 HEAD)"
npm run release
tar -cz --no-xattrs -C deploy Dockerfile compose.yml worldmap.sh origin -C ../bin worldmap |
  ssh "$@" "$to" "set -e; umask 077; cd ~/worldmap; mkdir -p incoming; tar -xz; mv worldmap incoming/worldmap; chmod 755 incoming/worldmap worldmap.sh; ./worldmap.sh release $version; rm -r incoming"
