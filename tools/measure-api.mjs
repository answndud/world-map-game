// 배포용 실행 파일을 켜고 여러 사람이 동시에 푸는 동안의 응답 시간을 잰다. 먼저 `npm run release` 를 한다.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const people = Number(process.argv[2] ?? 20), url = 'http://127.0.0.1:5198', times = { 시작: [], 답: [], 그림: [] };
const server = spawn('bin/worldmap', ['-addr', '127.0.0.1:5198', '-db', join(mkdtempSync(join(tmpdir(), 'wm-')), 'load.sqlite'), '-newcomers', '0'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const end = Date.now() + 10_000;
let n = 0;
async function call(kind, path, cookie, body) {
  const at = performance.now(), r = await fetch(url + path, { headers: { cookie, 'content-type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
  const b = await r.arrayBuffer();
  times[kind].push(performance.now() - at);
  if (!r.ok) throw new Error(`${r.status} ${path}`);
  return { cookie: r.headers.get('set-cookie')?.split(';')[0], json: () => JSON.parse(Buffer.from(b)) };
}
await Promise.all(Array.from({ length: people }, async () => {
  while (Date.now() < end) {
    const first = await call('시작', '/api/plays', '', { kind: 'daily' }), cookie = first.cookie;
    let s = first.json();
    while (s.question && Date.now() < end) {
      const q = s.question;
      if (q.image && q.attempt === 1) await call('그림', q.image, cookie);
      const answer = q.choices ? [[0, 1, 2, 3], [1, 0, 2, 3], [2, 1, 0, 3]][q.attempt - 1].map((i) => q.choices[i].id) : [q.attempt];
      s = (await call('답', `/api/plays/${s.id}/attempts`, cookie, { no: q.no, attempt: q.attempt, key: `load-${n++}-key`, answer })).json().state;
    }
  }
}));
server.kill();
const all = Object.values(times).flat();
console.log(`동시에 ${people}명, 초당 ${Math.round(all.length / 10)}번`);
for (const [k, t] of Object.entries(times)) { t.sort((a, b) => a - b); console.log(`${k}: ${t.length}번, 중간값 ${t[t.length >> 1].toFixed(1)}ms, p95 ${t[Math.floor(t.length * 0.95)].toFixed(1)}ms, p99 ${t[Math.floor(t.length * 0.99)].toFixed(1)}ms`); }
