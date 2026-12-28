import assert from 'node:assert/strict';
import { test } from 'node:test';

const gate = (await import(new URL('../edge/gate/index.js', import.meta.url).href)).default;

test('중간 Worker는 Cloudflare가 적은 방문자의 주소만 전하고, 지어낸 주소와 모르는 머리말은 버린다', async () => {
  let url = '', sent = new Headers();
  const VPS = { fetch: async (u: string, init: RequestInit) => { url = u; sent = init.headers as Headers; return new Response('답', { headers: { 'Set-Cookie': 'wm=1' } }); } };
  const r = await gate.fetch(new Request('https://worldmapgame.pages.dev/api/globe?a=1', { headers: { cookie: 'wm=1', 'CF-Connecting-IP': '203.0.113.9', 'X-Visitor': '1.1.1.1', 'X-Forwarded-For': '1.1.1.1' } }), { VPS });
  assert.equal(url, 'http://game.internal:8080/api/globe?a=1');
  assert.deepEqual([...sent], [['cookie', 'wm=1'], ['x-visitor', '203.0.113.9']]);
  assert.equal(r.headers.get('set-cookie'), 'wm=1');
});

test('VPS에 닿지 못하면 화면이 다시 시도할 수 있게 503으로 답한다', async (t) => {
  t.mock.method(console, 'error', () => {});
  const r = await gate.fetch(new Request('https://worldmapgame.pages.dev/api/globe'), { VPS: { fetch: async () => { throw new Error('끊김'); } } });
  assert.deepEqual([r.status, await r.json()], [503, { error: 'server' }]);
});
