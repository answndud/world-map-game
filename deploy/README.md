# 배포

방문자 → `worldmapgame.pages.dev` (Cloudflare Pages) → `worldmapgame-gate` (공개 주소가 없는 Worker) → Cloudflare 터널 → VPS의 게임 서버

- 바뀌지 않는 파일은 Pages가 바로 보낸다. `/api/*`, `/og.jpg` 만 VPS로 간다.
- VPS에서는 `~/worldmap` 폴더의 컨테이너 두 개(`app`, `tunnel`)로 돈다. 포트를 열지 않고, 같은 VPS의 다른 서비스와 네트워크도 나눈다. sudo는 필요 없고 docker 그룹이면 된다.
- 무료 한도는 Cloudflare 계정 전체에서 하루 10만 요청이다. 한 사람이 와서 VPS로 가는 요청은 두 번(나라 목록, 국기 모음)이고, 그 뒤로는 몇 판을 해도 늘지 않는다.
- 공개 주소는 `deploy/origin` 한 곳에서 정한다.

| VPS `~/worldmap` 안의 파일 | 내용 |
|---|---|
| `tunnel.token` | Cloudflare 터널의 토큰. 비어 있으면 공개하지 않고 켠다 |
| `data/` | 기록을 남기던 옛 버전의 파일. 지금 버전은 쓰지 않는다 |

## 처음 한 번

1. `deploy/server` 파일에 `사용자@서버 -i 키파일` 처럼 ssh에 줄 값을 한 줄로 적는다. git에는 올라가지 않는다.
1. VPS에 `mkdir -m 700 ~/worldmap` 하고, 아래처럼 VPS에 올린다. 아직 공개되지 않는다.
2. Cloudflare 대시보드의 Workers VPC에서 터널을 만든다. 토큰은 `deploy/token.sh` 로 넣고 저장소나 대화에 적지 않는다.
3. 터널에 VPC Service를 만들고, 나온 ID를 `edge/gate/wrangler.jsonc` 의 `service_id` 에 적는다.
   `npx wrangler@4.177.0 vpc service create worldmapgame --type http --tunnel-id 터널ID --hostname game.internal --http-port 8080`
4. `cd edge/gate && npx wrangler@4.177.0 deploy`
5. `cd edge/site && npx wrangler@4.177.0 pages project create worldmapgame --production-branch main` 하고 (저장소 맨 위에서 하면 Pages가 아닌 Workers로 만들려다 실패한다) 아래처럼 화면을 올린다.

## 새 버전 올리기

커밋한 뒤 이 Mac에서 서버, 화면 순으로 올린다. 서버는 켜지지 않으면 쓰던 버전으로 돌아간다.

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
| `status` | 상태 |
| `start` | 지금 버전을 켠다. `tunnel.token` 을 넣은 뒤에도 쓴다 |
| `rollback` | 바로 전 버전으로 되돌린다 |

`bash tests/deploy.sh` 가 배포와 되돌리기를 진짜 컨테이너로 해 본다. CI에서 매번 돈다.
