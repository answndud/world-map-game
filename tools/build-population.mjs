// 인구 문제에 쓸 네 나라 묶음을 만든다. 이웃 순위의 차이, 한 화면에 보이는지, 이름표가 겹치지 않는지를 두 화면 크기에서 확인한다.
import { readFileSync, writeFileSync } from 'node:fs';
import { check } from './population-rule.mjs';

const WANT = 600, countries = JSON.parse(readFileSync('data/countries.json', 'utf8'));
let seed = 20270104;
const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const far = (a, b) => { const r = Math.PI / 180; return Math.acos(Math.min(1, Math.sin(a.center[1] * r) * Math.sin(b.center[1] * r) + Math.cos(a.center[1] * r) * Math.cos(b.center[1] * r) * Math.cos((a.center[0] - b.center[0]) * r))) / r; };

const used = new Map(), seen = new Set(), groups = [];
for (let tries = 0; groups.length < WANT && tries < 3e6; tries++) {
  const first = countries[Math.floor(random() * countries.length)];
  const near = countries.filter((c) => c !== first && far(c, first) < 75 && c.difficulty <= 4);
  const four = [first, ...Array.from({ length: 3 }, () => near[Math.floor(random() * near.length)])];
  if (new Set(four).size < 4 || four.some((c) => (used.get(c.id) ?? 0) >= 40)) continue;
  four.sort((a, b) => b.population - a.population);
  const key = four.map((c) => c.id).join();
  if (seen.has(key) || check(four).length) continue;
  seen.add(key);
  for (const c of four) used.set(c.id, (used.get(c.id) ?? 0) + 1);
  groups.push(four.map((c) => c.id));
}
if (groups.length < WANT) throw new Error(`묶음이 모자란다: ${groups.length}`);
writeFileSync('data/population-groups.json', '[\n' + groups.map((g) => '  ' + JSON.stringify(g)).join(',\n') + '\n]\n');
console.log(`인구 묶음 ${groups.length}개, 나라 ${used.size}개`);
