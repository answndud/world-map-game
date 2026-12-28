// 정답을 찾으려는 자동 플레이어. 공개 서버와 똑같이 켠 서버에서, 브라우저가 받는 응답과 파일 이름과 그림 주소만 본다.
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { State, Verdict } from '../../web/src/api.ts';

type Country = { id: number; iso3: string; iso2: string; name: string; nameEn: string; capital: string; capitalEn: string; quiz: Record<'flag' | 'capital' | 'light', boolean> };
const countries: Country[] = JSON.parse(readFileSync('data/countries.json', 'utf8')); // 공격자도 나라 목록쯤은 안다고 본다
const ROUND = 140, ROUNDS = 5, QUESTIONS = ROUND * ROUNDS, PORT = 5199;
let URL_ = `http://127.0.0.1:${PORT}`, cookie = '';
const servers: ChildProcess[] = [];

before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wm-'));
  execFileSync('go', ['build', '-o', join(dir, 'server'), './server']);
  // 공개 서버와 똑같이 켠 서버와, 문제를 정할 수 있는 서버. 하루에 다섯 문제뿐이라 많은 문제는 정해서 풀어 본다. 응답을 만드는 길은 같다
  for (const [port, ...more] of [[PORT], [PORT - 1, '-test']] as const) {
    servers.push(spawn(join(dir, 'server'), ['-addr', `127.0.0.1:${port}`, '-db', join(dir, `${port}.sqlite`), ...more], { stdio: 'inherit' }));
    let up = false;
    for (let k = 0; k < 50 && !up; k++) { up = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok, () => false); if (!up) await new Promise((r) => setTimeout(r, 100)); }
    assert.ok(up, '서버가 켜지지 않는다');
  }
});
after(() => { for (const s of servers) s.kill(); });

async function call(path: string, body?: unknown) {
  const r = await fetch(URL_ + path, { headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
  cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
  const bytes = Buffer.from(await r.arrayBuffer());
  const headers = [...r.headers].filter(([k]) => !['date', 'content-length', 'set-cookie'].includes(k)).map((h) => h.join(': ')).join('\n');
  return { status: r.status, url: path, headers, bytes, text: bytes.toString('latin1'), json: () => JSON.parse(bytes.toString('utf8')) };
}

/** 글 속에서 나라를 가리키는 말을 모두 찾는다 */
function named(text: string) {
  const whole = (w: string) => { // 다른 낱말의 일부는 빼되, 한글 뒤의 조사는 허용한다
    const korean = /[가-힣]/.test(w), letter = korean ? /[가-힣]/ : /\w/;
    for (let at = text.indexOf(w); at >= 0; at = text.indexOf(w, at + 1)) if (!letter.test(text[at - 1] ?? ' ') && (korean || !letter.test(text[at + w.length] ?? ' '))) return true;
    return false;
  };
  return countries.filter((c) => [c.name, c.nameEn, c.iso3, c.capital, c.capitalEn].some(whole));
}
/** 틀렸다는 응답에서 고른 나라 말고 다른 나라를 가리키는 말. 고른 이름은 먼저 지운다: "말레이시아"에는 몰디브의 수도 "말레"가 들어 있다 */
const leaked = (v: Pick<Verdict, 'name'>) => named(JSON.stringify(v).replaceAll(v.name!, ''));
const numbers = (text: string) => [...text.matchAll(/(?<!\d)\d{1,3}(?!\d)/g)].map((m) => Number(m[0])).filter((n) => n >= 1 && n <= 194);

test('화면 파일 어디에도 나라 이름 목록이나 문제 그림이 없다', async () => {
  const seen = new Set<string>(), queue = ['/'];
  while (queue.length) {
    const path = queue.pop()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const r = await call(path);
    if (r.status !== 200 || !/html|javascript|css|json/.test(r.headers)) continue;
    let text = r.bytes.toString('utf8');
    if (path.endsWith('borders.json')) text = JSON.parse(text).g.filter((g: { n?: string }) => countries.some((c) => c.name === g.n)).map((g: { n: string }) => g.n).join();
    assert.deepEqual(named(text).map((c) => c.name).filter((n) => n !== '대한민국'), [], path);
    for (const [, next] of text.matchAll(/["'`(](\/[\w./-]+\.\w+)["'`)]/g)) queue.push(next!);
    for (const [, next] of text.matchAll(/["'`]([\w-]+\.(?:webp|png|json))["'`]/g)) queue.push(`/map/${next}`);
  }
  assert.ok([...seen].filter((p) => p.startsWith('/map/')).length >= 5, [...seen].join());
  for (const guess of ['/data/countries.json', '/questions/flags/BRA.webp', '/data/questions/lights/IND.webp', '/../data/countries.json', '/assets/', '/map/'])
    assert.equal((await call(guess)).status, 404, guess);
});

test('공개 서버에서는 문제를 정할 수 없고, 오늘의 다섯 문제에 정답이 없다', async () => {
  const state: State = (await call('/api/plays', { kind: 'daily', test: 'BRA' })).json();
  assert.equal(state.total, 5);
  assert.deepEqual(named(JSON.stringify(state).replace(state.question!.text!, '')), []);
});

/** 낼 수 있는 문제를 무작위로 골라 서버가 알아듣는 말로 적는다 */
function quiz(n: number) {
  const groups: number[][] = JSON.parse(readFileSync('data/population-groups.json', 'utf8')), any = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)]!;
  return Array.from({ length: n }, () => {
    const kind = any(['name', 'flag', 'capital', 'light', 'population'] as const);
    if (kind === 'population') return `population:${any(groups).map((id) => countries[id - 1]!.iso3).join('-')}`;
    return `${kind}:${any(countries.filter((c) => c.iso3 !== 'KOR' && (kind === 'name' || c.quiz[kind]))).iso3}`;
  }).join();
}

test(`자동 플레이어가 ${QUESTIONS}문제를 풀어도 찍은 것보다 잘 맞히지 못한다`, async () => {
  URL_ = `http://127.0.0.1:${PORT - 1}`; cookie = '';
  let state!: State;
  const score = new Map<string, { hit: number; n: number }>(), kinds: Record<string, number> = {}, shapes = new Set<string>();
  const tally = (name: string, hit: boolean) => { const s = score.get(name) ?? score.set(name, { hit: 0, n: 0 }).get(name)!; s.n++; if (hit) s.hit++; };
  let previous = 1, attempts = 0;

  for (let k = 0; k < QUESTIONS; k++) {
    if (k % ROUND === 0) state = (await call('/api/plays', { kind: 'daily', test: quiz(ROUND) })).json();
    const q = state.question!, about = JSON.stringify({ ...state, results: [] }); // 지난 문제의 정답은 단서로 치지 않는다
    kinds[q.kind] = (kinds[q.kind] ?? 0) + 1;
    const clean = q.kind === 'name' || q.kind === 'capital' ? about.replace(q.text!, '') : about;
    const guesses = new Map<string, number[]>();
    if (q.kind === 'population') {
      const ids = q.choices!.map((c) => c.id);
      assert.deepEqual(Object.keys(q.choices![0]!), ['id', 'name']);
      guesses.set('인구: 보여 준 순서', ids).set('인구: 거꾸로', ids.toReversed()).set('인구: 번호 순서', ids.toSorted((a, b) => a - b)).set('인구: 이름 순서', q.choices!.toSorted((a, b) => a.name.localeCompare(b.name)).map((c) => c.id));
    } else {
      assert.deepEqual(named(clean), [], clean);
      let received = clean;
      if (q.image) {
        assert.match(q.image, new RegExp(`^/api/plays/${state.id}/questions/${q.no}/image$`));
        const r = await call(q.image);
        const chunks: string[] = [];
        for (let at = 12; at < r.bytes.length; at += 8 + r.bytes.readUInt32LE(at + 4) + (r.bytes.readUInt32LE(at + 4) % 2)) chunks.push(r.bytes.toString('latin1', at, at + 4));
        assert.ok(chunks.every((c) => ['VP8 ', 'VP8L', 'VP8X', 'ALPH'].includes(c)), `그림에 다른 정보가 들어 있다: ${chunks}`);
        assert.deepEqual(named(r.headers), []);
        shapes.add(`${q.kind} ${r.headers}`);
        received += r.headers;
      }
      const found = numbers(received);
      guesses.set('응답에 나온 숫자', [found[k % Math.max(1, found.length)] ?? 1]).set('응답의 마지막 숫자', [found.at(-1) ?? 1])
        .set('앞 문제 다음 번호', [(previous % 194) + 1]).set('문제 번호', [(q.no % 194) + 1])
        .set('판 번호의 글자 합', [([...state.id].reduce((s, c) => s + c.charCodeAt(0), q.no) % 194) + 1]);
    }
    // 실제로 답을 보내 정답을 알아낸 뒤 모든 방법을 채점한다
    let truth: number[] | undefined;
    const tries = [...guesses.values(), ...(q.choices ? [[0, 1, 3, 2], [1, 0, 2, 3], [0, 2, 1, 3]].map((o) => o.map((i) => q.choices![i]!.id)) : [[1], [2], [3], [4]])];
    for (const g of tries) {
      if (truth || state.question?.no !== q.no || state.question.wrong.some((w) => String(w.guess) === String(g))) continue;
      const r = await call(`/api/plays/${state.id}/attempts`, { no: q.no, attempt: state.question.attempt, key: `leak-${attempts++}-key`, answer: g });
      assert.equal(r.status, 200, r.text);
      const { verdict, state: after } = r.json() as { verdict: Verdict; state: State };
      state = after;
      if (verdict.result === 'wrong') {
        assert.equal(verdict.countries, undefined);
        if (q.kind !== 'population') assert.deepEqual(leaked(verdict), []);
      } else truth = verdict.countries!.map((c) => c.id);
    }
    assert.ok(truth, `세 번 안에 끝나야 한다: ${q.kind}`);
    for (const [name, g] of guesses) tally(name, String(g) === String(truth));
    if (truth.length === 1) previous = truth[0]!;
  }
  for (const [name, { hit, n }] of score) console.log(`  ${name}: ${n}문제 가운데 ${hit}개 (${((hit / n) * 100).toFixed(1)}%)`);
  assert.equal(Object.keys(kinds).length, 5);
  assert.equal(shapes.size, 2, `그림마다 응답 머리말이 다르다: ${[...shapes].join('\n---\n')}`);
  for (const [name, { hit, n }] of score) {
    const p = name.startsWith('인구') ? 1 / 24 : 1 / 60, limit = p * n + 4 * Math.sqrt(p * n); // 우연으로 넘기 어려운 선
    assert.ok(hit <= limit, `${name}: ${n}문제 가운데 ${hit}개를 맞혔다`);
  }
});

test('이 플레이어는 정답이 새면 알아챈다', () => {
  assert.deepEqual(named('{"image":"/flags/BRA.webp"}').map((c) => c.iso3), ['BRA']);
  assert.deepEqual(named('x-name: Egypt').map((c) => c.iso3), ['EGY']);
  assert.deepEqual(numbers('{"answer":94}'), [94]);
  for (const name of ['말레이시아', '인도네시아', '기니비사우', '적도 기니']) assert.deepEqual(leaked({ name }), [], name);
  const bad = { name: '인도네시아', answer: '인도' };
  assert.deepEqual(leaked(bad).map((c) => c.iso3), ['IND']);
});
