# 배포

실행 파일 하나에 화면과 문제 자료가 모두 들어 있다. 서버에는 이 파일, systemd, Caddy만 있으면 된다.
`example.com` 은 실제 주소로 바꾼다. `-origin` 이 https 로 시작해야 쿠키에 Secure가 붙고 링크 미리보기 주소가 맞는다.

한 주소에서 새 참가자는 한꺼번에 60명, 그 뒤로는 10초에 한 명씩 받는다. 많은 사람이 주소 하나를 함께 쓰는 곳에서 막히면 `worldmap.service` 의 `ExecStart` 끝에 `-newcomers 300` 처럼 늘린다.

## 처음 한 번

1. DNS의 A 레코드를 VPS로 돌린다.
2. `deploy/Caddyfile` 을 `/etc/caddy/Caddyfile` 에, `deploy/*.service` 와 `deploy/*.timer` 를 `/etc/systemd/system/` 에 둔다.
3. `systemctl enable --now worldmap worldmap-backup.timer`

## 새 버전 올리기

```bash
npm run release && scp bin/worldmap root@SERVER:/opt/worldmap/worldmap.new
```

```bash
ssh root@SERVER 'cd /opt/worldmap && chmod +x worldmap.new && mv worldmap.new worldmap && systemctl restart worldmap && sleep 1 && curl -fsS http://127.0.0.1:8080/healthz && echo 정상'
```

ARM 서버라면 `package.json` 의 `release` 에서 `GOARCH=arm64` 로 바꾼다.

## 백업과 복구

- 매일 새벽 4시 20분에 `/var/lib/worldmap/backups/` 에 만들고 14개를 남긴다. 켜 둔 채로 해도 안전하다. 바로 만들려면 `systemctl start worldmap-backup`.
- 같은 VPS에 있으므로 VPS를 잃으면 함께 사라진다. 가끔 Mac으로 복사해 둔다.
- 복구할 때는 서버를 끄고, `worldmap.sqlite` 를 백업 파일로 바꾸고, `worldmap.sqlite-wal` 과 `worldmap.sqlite-shm` 을 지운 뒤 다시 켠다.
