# WorldMap

밤의 지구에서 나라를 찾아 맞히면 도시의 불빛이 켜지는 지리 게임.

- 한국어로, 결론부터 쉬운 말로 답한다.
- main에 바로 커밋한다. SPEC.md, TRACK.md, PROMPT-*.md 는 커밋하지 않는다.

## 명령

- `npm run dev`: 화면과 서버 (http://localhost:5190). `?q=BRA,flag:EGY,capital:NPL,light:IND,population:IND-JPN-KOR-MNG` 처럼 문제를 정할 수 있다. 공개 서버에서는 되지 않는다.
- `npm run check`: 타입, 서버, 단위, 용량, 정답 유출, 브라우저 검사. CI도 같은 명령을 쓴다. 배포 전에 통과해야 한다.
- `npm run release`: 배포할 실행 파일(bin/worldmap)을 만든다. 순서는 deploy/README.md 에 있다.
- `npm run shot`: 두 화면 크기의 장면을 captures/ 에 찍는다. 화면을 바꾸면 찍어서 눈으로 본다.
- `npm run fps`: 실제 Chrome 창에서 프레임을 잰다. Mac에서만 의미가 있다.
- `npm run font`: 화면 문구를 바꾸면 실행한다. 글꼴에 쓰는 글자만 들어 있다.
- `npm run data`: 원본을 받아 데이터를 다시 만든다. 결과가 커밋되어 있어 평소에는 필요 없다.

## 지킬 것

- 정답이 될 수 있는 정보(194개국의 이름, 국기, 불빛 그림)를 web/public 이나 화면 코드에 넣지 않는다. data/questions 는 서버만 읽는다.
- 따뜻한 색은 켜진 불빛에만 쓴다.
- 누른 곳을 해석하는 규칙은 web/src/world.ts 의 resolveTap 한 곳에 둔다. 이 함수는 정답을 받지 않는다.
- 나라 값을 고칠 때는 tools/corrections.mjs 를 고치고 데이터를 다시 만든다. data/countries.json 을 직접 고치지 않는다.
- 시도를 쓰는 모든 길은 server/store.go 의 write(BEGIN IMMEDIATE) 안에서 상태 확인부터 저장까지 한다.
- 문제가 끝나기 전의 응답에 정답을 알 수 있는 값을 넣지 않는다. 응답을 바꾸면 tests/built/leak.test.ts 도 본다.
- 인구 문제는 네 나라의 자리, 이름, 국기를 처음부터 보여 주고 순서만 고르게 한다.
- 개발하는 동안에는 만지는 부분만 빠르게 확인한다. 전체 check와 CI는 배포 전에 본다.
- 라이브러리를 추가하면 필요한 이유와 늘어난 용량을 커밋 메시지에 적는다.
