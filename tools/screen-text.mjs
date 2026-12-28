import { readFileSync, readdirSync } from 'node:fs';

const withoutComments = (s) => s.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '').replace(/(^|\s)\/\/.*$/gm, '');

/** 화면에 나올 수 있는 모든 글자: 소스의 한글, 나라와 수도 이름, 숫자와 기호 */
export function screenText() {
  const source = ['web/index.html', ...readdirSync('web/src').map((f) => `web/src/${f}`), 'server/share.go'].map((f) => withoutComments(readFileSync(f, 'utf8'))).join('');
  const names = readFileSync('data/countries.json', 'utf8') + JSON.parse(readFileSync('web/public/map/borders.json', 'utf8')).g.map((g) => g.n ?? '').join('');
  const hangul = (source + names).match(/[가-힣]/g) ?? [];
  const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
  return [...new Set([...ascii, ...'·…“”‘’−×', ...hangul])].sort().join('');
}
