import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { lightAmount, lightSpread, MIN_LIGHT } from '../tools/light-spread.mjs';
import { screenText } from '../tools/screen-text.mjs';

type Country = { id: number; iso3: string; name: string; capital: string; population: number; quiz: Record<'capital' | 'flag' | 'light', boolean> };
const countries: Country[] = JSON.parse(readFileSync('data/countries.json', 'utf8'));
const borders: { g: { i: number; n?: string }[] } = JSON.parse(readFileSync('web/public/map/borders.json', 'utf8'));

test('194개국의 번호, 이름, 수도, 인구가 채워져 있고 겹치지 않는다', () => {
  assert.equal(countries.length, 194);
  assert.deepEqual(countries.map((c) => c.id), Array.from({ length: 194 }, (_, i) => i + 1));
  for (const key of ['iso3', 'name', 'capital'] as const) assert.equal(new Set(countries.map((c) => c[key])).size, 194, key);
  assert.ok(countries.every((c) => c.population > 0));
});

test('모든 나라가 지도에 한 번씩 있다', () => {
  const ids = borders.g.map((g) => g.i);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(countries.filter((c) => !ids.includes(c.id)), []);
  assert.ok(borders.g.every((g) => (g.i > 194) === Boolean(g.n)), '194개국의 이름은 지도 파일에 넣지 않는다');
});

test('문제로 내는 나라에는 그림이 있다', () => {
  for (const c of countries) {
    assert.ok(existsSync(`data/questions/flags/${c.iso3}.webp`), c.name);
    assert.equal(existsSync(`data/questions/lights/${c.iso3}.webp`), c.quiz.light, c.name);
  }
});

test('불빛 그림에서 본토가 알아볼 만한 크기다', async () => {
  const small: string[] = [];
  for (const c of countries.filter((q) => q.quiz.light)) if (await lightSpread(`data/questions/lights/${c.iso3}.webp`) < 0.33) small.push(c.name);
  assert.deepEqual(small, []); // 프랑스에 남미의 기아나까지 넣었을 때는 0.07이었다
});

test('불빛 그림에 알아볼 만큼 불빛이 있다', async () => {
  const dark: string[] = [];
  for (const c of countries.filter((q) => q.quiz.light)) if (await lightAmount(`data/questions/lights/${c.iso3}.webp`) < MIN_LIGHT) dark.push(c.name);
  assert.deepEqual(dark, []);
});

test('글꼴에 화면의 모든 글자가 있다 (없으면 npm run font)', () => {
  const have = new Set(readFileSync('tools/glyphs.txt', 'utf8'));
  assert.deepEqual([...screenText()].filter((ch) => !have.has(ch)), []);
});
