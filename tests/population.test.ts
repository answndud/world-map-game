import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { check, RATIO } from '../tools/population-rule.mjs';

const countries: { id: number; name: string; population: number; area: number; center: [number, number] }[] = JSON.parse(readFileSync('data/countries.json', 'utf8'));

test('서버가 낸 1년 치 인구 문제: 네 나라가 두 화면 크기에서 한눈에 보이고, 이웃 순위끼리 1.3배 이상 차이 난다', () => {
  const out = join(mkdtempSync(join(tmpdir(), 'wm-')), 'year.json');
  execFileSync('go', ['test', './server', '-count=1', '-run', 'TestYearOfDailyQuestions'], { env: { ...process.env, YEAR_OUT: out } });
  const year: number[][] = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(year.length, 365);
  for (const ids of year) {
    const four = ids.map((i) => countries[i - 1]!);
    for (let k = 1; k < 4; k++) assert.ok(four[k - 1]!.population >= four[k]!.population * RATIO);
    assert.deepEqual(check(four), [], four.map((c) => c.name).join(', '));
  }
});

test('검사가 나쁜 묶음을 잡아낸다', () => {
  const by = (name: string) => countries.find((c) => c.name === name)!;
  assert.match(check(['영국', '프랑스', '이탈리아', '스위스'].map(by)).join(), /비슷/);
  assert.match(check(['미국', '브라질', '일본', '오스트레일리아'].map((n) => by(n) ?? by('호주'))).join(), /벗어난다/);
  assert.match(check(['프랑스', '벨기에', '룩셈부르크', '안도라'].map(by)).join(), /작다/);
});
