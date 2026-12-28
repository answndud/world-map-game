import { readFileSync, readdirSync } from 'node:fs';

const withoutComments = (s) => s.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '').replace(/(^|\s)\/\/.*$/gm, '');

/** 화면에 나올 수 있는 모든 글자: 소스의 한글, 나라와 수도 이름, 숫자와 기호 */
export function screenText() {
  const source = ['web/index.html', ...readdirSync('web/src').map((f) => `web/src/${f}`), 'server/share.go'].map((f) => withoutComments(readFileSync(f, 'utf8'))).join('');
  const names = readFileSync('data/countries.json', 'utf8') + JSON.parse(readFileSync('web/public/map/borders.json', 'utf8')).g.map((g) => g.n ?? '').join('');
  const hangul = (source + names).match(/[가-힣]/g) ?? [];
  // 순위에 적는 이름에 자주 쓰는 글자. 없는 글자는 기기의 글꼴로 나온다
  const people = '가강건겸경계고곽관광교구국권규근금기길김나남노누다단달담대덕도동두라란람래려련령로록루류륜률리린림마만명모무문미민바박반방배백범벼별병보복봄봉부비빈빛사산삼상새샘서석선설섭성세소손솔송수숙순숭슬승시식신실심아안애양언엄여연열영예오옥온완왕용우욱운웅원월위유육윤율은을음의이익인일임자장재전정제조종주준중지진차찬창채천철청초총최춘충치태택토통판평표푸필하학한함해향허헌혁현형혜호홍화환황회효후훈휘휴흥희힘엄마아빠형누나언니오빠동생친구팀';
  const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
  return [...new Set([...ascii, ...'·…“”‘’−×', ...hangul, ...people])].sort().join('');
}
