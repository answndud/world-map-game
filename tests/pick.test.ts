import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MAX_R, project, toLonLat, toVec, unproject, wrapLon, type View } from '../web/src/view.ts';
import { decode, MOUSE_RADIUS, resolveTap, TOUCH_RADIUS, type BordersFile } from '../web/src/world.ts';

const world = decode(JSON.parse(readFileSync('web/public/map/borders.json', 'utf8')) as BordersFile);
const countries: { id: number; iso3: string; name: string; center: [number, number] }[] = JSON.parse(readFileSync('data/countries.json', 'utf8'));
const id = (iso: string) => countries.find((c) => c.iso3 === iso)!.id;
const screens = [
  { name: '데스크톱 1440×900', w: 1440, h: 900, R: 450, radius: MOUSE_RADIUS },
  { name: '휴대폰 390×844', w: 390, h: 844, R: 242, radius: TOUCH_RADIUS },
];
const viewAt = (s: (typeof screens)[0], lon: number, lat: number, R = s.R): View => ({ lon, lat, R, cx: s.w / 2, cy: s.h / 2 });

/** 사람처럼 누른다: 확대되면 그 화면에서 같은 곳을 다시 누른다 */
function tapUntilPicked(s: (typeof screens)[0], lon: number, lat: number, wobble = 0) {
  let view = viewAt(s, wrapLon(lon + 7), Math.max(-80, Math.min(80, lat - 5)));
  for (let taps = 1; taps <= 5; taps++) {
    const p = project(view, toVec(lon, lat));
    assert.ok(p, '화면에 보여야 한다');
    const r = resolveTap(world, view, p[0] + wobble, p[1] - wobble, s.radius);
    if (r.kind !== 'zoom') return { r, taps, view, p };
    assert.ok(r.R > view.R && r.R <= MAX_R);
    const [x, y] = toLonLat(r.at);
    view = viewAt(s, x, y, r.R);
  }
  throw new Error('확대가 끝나지 않는다');
}

for (const s of screens) test(`${s.name}: 194개국을 모두 고를 수 있다`, () => {
  assert.equal(countries.length, 194);
  const failed: string[] = [];
  for (const c of countries) for (const wobble of [0, 3]) {
    const { r, view, p } = tapUntilPicked(s, ...c.center, wobble);
    if (r.kind !== 'country' || r.i !== c.id) { failed.push(`${c.name} → ${JSON.stringify(r)}`); continue; }
    const again = resolveTap(world, view, p[0], p[1], s.radius, c.id);
    if (again.kind !== 'country' || again.i !== c.id) failed.push(`${c.name} 확정 → ${again.kind}`);
  }
  assert.deepEqual(failed, []);
});

// 60초 게임은 저절로 확대하지 않으므로, 처음 크기에서 한 번만 눌러도 맞힐 수 있어야 한다
for (const s of screens) test(`${s.name}: 확대하지 않고 한 번에 194개국을 모두 맞힐 수 있다`, () => {
  const failed = countries.filter((c) => [0, 3].some((wobble) => {
    const view = viewAt(s, wrapLon(c.center[0] + 7), Math.max(-80, Math.min(80, c.center[1] - 5))), p = project(view, toVec(...c.center))!;
    const r = resolveTap(world, view, p[0] + wobble, p[1] - wobble, s.radius);
    return !(r.kind === 'zoom' ? r.near.includes(c.id) : r.kind === 'country' && r.i === c.id);
  }));
  assert.deepEqual(failed.map((c) => c.name), []);
});

test('작은 나라를 품은 큰 나라도 고를 수 있다', () => {
  for (const s of screens) for (const [iso, lon, lat] of [['ITA', 14.5, 41.4], ['ZAF', 23, -31], ['FRA', 2.5, 47], ['ESP', -4, 40]] as const) {
    const { r } = tapUntilPicked(s, lon, lat);
    assert.deepEqual(r.kind === 'country' && r.i, id(iso), iso);
  }
});

test('194개국이 아닌 곳은 이름만 알려 준다', () => {
  for (const [name, lon, lat] of [['대만', 121, 23.8], ['코소보', 20.9, 42.6], ['서사하라', -13, 24.5], ['그린란드', -40, 72], ['크림반도', 34.3, 45.3], ['카슈미르', 75.5, 34], ['팔레스타인', 35.25, 32.2], ['북키프로스', 33.6, 35.3]] as const) {
    const view = viewAt(screens[0]!, lon, lat, 4000);
    const r = resolveTap(world, view, view.cx, view.cy, MOUSE_RADIUS);
    assert.deepEqual(r, { kind: 'other', name }, name);
  }
});

test('독도는 대한민국이고, 나고르노카라바흐는 아제르바이잔이다', () => {
  for (const [iso, lon, lat] of [['KOR', 131.867, 37.241], ['AZE', 46.75, 39.82]] as const) {
    const view = viewAt(screens[0]!, lon, lat, 4000);
    const r = resolveTap(world, view, view.cx, view.cy, MOUSE_RADIUS);
    assert.equal(r.kind === 'country' && r.i, id(iso), iso);
  }
});

test('이름표가 있으면 그 나라들만 고르고, 겹치면 가까운 이름표를 고른다', () => {
  const view = viewAt(screens[1]!, 127.8, 36.3), tag = (iso: string, dx: number) => ({ i: id(iso), box: [195 + dx - 60, 402, 195 + dx + 60, 442] as [number, number, number, number] });
  const tap = (tags: ReturnType<typeof tag>[], x: number, y = 422) => { const r = resolveTap(world, view, x, y, TOUCH_RADIUS, undefined, tags); return r.kind === 'country' ? r.i : r.kind; };
  assert.equal(tap([tag('JPN', 48), tag('KOR', 0)], 195), id('KOR'));
  assert.equal(tap([tag('JPN', 48), tag('KOR', 0)], 240), id('JPN'));
  assert.equal(tap([tag('JPN', 48)], 100, 300), 'none', '이름표가 없는 중국은 고르지 않는다');
});

test('바다와 지구 밖은 아무것도 고르지 않는다', () => {
  const view = viewAt(screens[0]!, -140, 30);
  assert.equal(resolveTap(world, view, view.cx, view.cy, TOUCH_RADIUS).kind, 'none');
  assert.equal(resolveTap(world, view, 5, 5, TOUCH_RADIUS).kind, 'none');
});

test('화면 좌표와 지구 좌표가 서로 맞는다', () => {
  const view = viewAt(screens[1]!, 170, -40, 900);
  for (const [lon, lat] of [[170, -40], [-175, -20], [150, -60]] as const) {
    const [x, y] = project(view, toVec(lon, lat))!, [a, b] = toLonLat(unproject(view, x, y)!);
    assert.ok(Math.abs(wrapLon(a - lon)) < 1e-6 && Math.abs(b - lat) < 1e-6);
  }
});
