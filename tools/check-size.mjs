// 빌드 결과에서 첫 플레이까지 내려받는 양을 잰다. 글자 파일은 brotli로 압축한 크기다.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';

const dist = 'web/dist', KB = 1024;
const files = readdirSync(dist, { recursive: true }).map(String).filter((f) => statSync(`${dist}/${f}`).isFile() && !f.endsWith('.br'));
// 서버가 실제로 보내는 크기: 미리 만든 .br 이 있으면 그 크기다
const sent = (f) => statSync(existsSync(`${dist}/${f}.br`) ? `${dist}/${f}.br` : `${dist}/${f}`).size;
const later = files.filter((f) => /-hi\.|\.txt$/.test(f)), first = files.filter((f) => !later.includes(f));
// 오늘의 지구 한 판의 그림: 국기 하나, 불빛 하나, 인구 문제의 국기 네 개. 가장 큰 것들로 잰다
const top = (d, n) => readdirSync(`data/questions/${d}`).map((f) => statSync(`data/questions/${d}/${f}`).size).sort((a, b) => b - a).slice(0, n).reduce((s, v) => s + v, 0);
const biggest = top('flags', 1) + top('lights', 1) + top('flags', 4);
const sum = (a) => a.reduce((s, f) => s + sent(f), 0);
const js = sum(first.filter((f) => f.endsWith('.js'))), total = sum(first) + biggest;

for (const f of first) console.log(`${(sent(f) / KB).toFixed(1).padStart(8)}KB  ${f}`);
console.log(`${(biggest / KB).toFixed(1).padStart(8)}KB  가장 큰 문제 그림 여섯 장\n`);
console.log(`첫 플레이 ${(total / KB).toFixed(0)}KB / 1536KB, JavaScript ${(js / KB).toFixed(1)}KB / 100KB, 나중에 받는 그림 ${(sum(later) / KB).toFixed(0)}KB`);

const bad = [];
if (total > 1536 * KB) bad.push('첫 플레이 용량 초과');
if (js > 100 * KB) bad.push('JavaScript 용량 초과');
if (files.some((f) => /questions|flags/.test(f))) bad.push('문제 그림이 공개 파일에 섞여 있음');
if (first.some((f) => f.endsWith('.js') && readFileSync(`${dist}/${f}`, 'utf8').includes('wm:{'))) bad.push('검사용 코드가 배포본에 들어감');
if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
