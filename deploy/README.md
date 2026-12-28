# 배포

방문자 → `worldmapgame.pages.dev` (Cloudflare Pages) → `worldmapgame-gate` (공개 주소가 없는 Worker) → Cloudflare 터널 → VPS의 게임 서버

- 바뀌지 않는 파일은 Pages가 바로 보낸다. `/api/*`, `/s/*`, `/og.jpg` 만 VPS로 간다.
- VPS에서는 `~/worldmap` 폴더의 컨테이너 두 개(`app`, `tunnel`)로 돈다. 포트를 열지 않고, 같은 VPS의 다른 서비스와 네트워크도 나눈다. sudo는 필요 없고 docker 그룹이면 된다.
- 무료 한도는 Cloudflare 계정 전체에서 하루 10만 요청이다. 다섯 문제 한 판에 VPS로 가는 요청은 25번쯤이다.
- 공개 주소는 `deploy/origin` 한 곳에서 정한다.

| VPS `~/worldmap` 안의 파일 | 내용 |
|---|---|
| `tunnel.token` | Cloudflare 터널의 토큰. 비어 있으면 공개하지 않고 켠다 |
| `data/worldmap.sqlite` | 모든 기록 |
| `data/backups/` | 백업. 새것부터 14개 |

## 처음 한 번

1. `deploy/server` 파일에 `사용자@서버 -i 키파일` 처럼 ssh에 줄 값을 한 줄로 적는다. git에는 올라가지 않는다.
1. VPS에 `mkdir -m 700 ~/worldmap` 하고, 아래처럼 VPS에 올린다. 아직 공개되지 않는다.
2. Cloudflare 대시보드의 Workers VPC에서 터널을 만든다. 토큰은 `deploy/token.sh` 로 넣고 저장소나 대화에 적지 않는다.
3. 터널에 VPC Service를 만들고, 나온 ID를 `edge/gate/wrangler.jsonc` 의 `service_id` 에 적는다.
   `npx wrangler@4.177.0 vpc service create worldmapgame --type http --tunnel-id 터널ID --hostname game.internal --http-port 8080`
4. `cd edge/gate && npx wrangler@4.177.0 deploy`
5. `cd edge/site && npx wrangler@4.177.0 pages project create worldmapgame --production-branch main` 하고 (저장소 맨 위에서 하면 Pages가 아닌 Workers로 만들려다 실패한다) 아래처럼 화면을 올린다.
6. 매일 새벽 4시 20분(한국 시간)의 백업을 crontab에 더한다. VPS의 시간대가 베를린일 때:
   `20 20 * * * $HOME/worldmap/worldmap.sh backup >> $HOME/worldmap/backup.log 2>&1`

## 새 버전 올리기

커밋한 뒤 이 Mac에서 서버, 화면 순으로 올린다. 서버는 올리기 전에 백업하고, 켜지지 않으면 쓰던 버전으로 돌아간다.

```bash
deploy/push.sh
```

```bash
npm run site && (cd edge/site && npx wrangler@4.177.0 pages deploy --branch main)
```

화면은 Cloudflare 대시보드의 Pages 배포 목록에서 이전 것으로 되돌린다.

## VPS에서 쓰는 명령

`~/worldmap/worldmap.sh` 뒤에 붙인다.

| 명령 | 하는 일 |
|---|---|
| `status` | 상태와 기록의 수 |
| `start` | 지금 버전을 켠다. `tunnel.token` 을 넣은 뒤에도 쓴다 |
| `rollback` | 바로 전 버전으로 되돌린다. 기록은 그대로 둔다 |
| `backup` | 지금 백업한다. 켜 둔 채로 해도 안전하다 |
| `check 파일` | 백업의 복사본을 열어 온전한지 본다. 운영 기록은 건드리지 않는다 |
| `restore 파일` | 지금 기록을 백업한 뒤 그 파일로 복구한다 |

백업은 같은 VPS에 있으므로 VPS를 잃으면 함께 사라진다. 가끔 Mac으로 복사해 둔다.

한 주소에서 새 참가자는 한꺼번에 60명, 그 뒤로는 10초에 한 명씩 받는다. 많은 사람이 주소 하나를 함께 쓰는 곳에서 막히면 `compose.yml` 의 `command` 에 `"-newcomers", "300"` 처럼 더한다.

`bash tests/deploy.sh` 가 배포, 되돌리기, 복구를 진짜 컨테이너로 해 본다. CI에서 매번 돈다.
