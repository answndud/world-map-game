# 배포

VPS의 `~/worldmap` 폴더에서 컨테이너 두 개로 돈다. 게임(`app`)과 Cloudflare 터널(`tunnel`)이다.
VPS의 포트를 열지 않고, 같은 VPS의 다른 서비스와 네트워크도 나눈다. sudo는 필요 없고 docker 그룹이면 된다.

| `~/worldmap` 안의 파일 | 내용 |
|---|---|
| `origin` | 공개 주소. 예: `https://example.com` |
| `tunnel.token` | Cloudflare 터널의 토큰. 비어 있으면 공개하지 않고 켠다 |
| `data/worldmap.sqlite` | 모든 기록 |
| `data/backups/` | 백업. 새것부터 14개 |

## 처음 한 번

1. Cloudflare 대시보드에서 터널을 만들고 공개 주소를 `http://app:8080` 으로 보낸다.
2. VPS에서 `mkdir -m 700 ~/worldmap` 하고 `origin` 과 `tunnel.token` 을 만든다. 토큰은 서버에서 직접 넣고 저장소나 대화에 적지 않는다.
3. 아래처럼 올린다.
4. 매일 새벽 4시 20분(한국 시간)의 백업을 crontab에 더한다. VPS의 시간대가 베를린일 때:
   `20 20 * * * $HOME/worldmap/worldmap.sh backup >> $HOME/worldmap/backup.log 2>&1`

## 새 버전 올리기

커밋한 뒤 이 Mac에서 실행한다. 올리기 전에 백업하고, 켜지지 않으면 쓰던 버전으로 돌아간다.

```bash
deploy/push.sh 사용자@서버 -i 키파일
```

## VPS에서 쓰는 명령

`~/worldmap/worldmap.sh` 뒤에 붙인다.

| 명령 | 하는 일 |
|---|---|
| `status` | 상태와 기록의 수 |
| `rollback` | 바로 전 버전으로 되돌린다. 기록은 그대로 둔다 |
| `backup` | 지금 백업한다. 켜 둔 채로 해도 안전하다 |
| `check 파일` | 백업의 복사본을 열어 온전한지 본다. 운영 기록은 건드리지 않는다 |
| `restore 파일` | 지금 기록을 백업한 뒤 그 파일로 복구한다 |

백업은 같은 VPS에 있으므로 VPS를 잃으면 함께 사라진다. 가끔 Mac으로 복사해 둔다.

한 주소에서 새 참가자는 한꺼번에 60명, 그 뒤로는 10초에 한 명씩 받는다. 많은 사람이 주소 하나를 함께 쓰는 곳에서 막히면 `compose.yml` 의 `command` 에 `"-newcomers", "300"` 처럼 더한다.

`bash tests/deploy.sh` 가 배포, 되돌리기, 복구를 진짜 컨테이너로 해 본다. CI에서 매번 돈다.
