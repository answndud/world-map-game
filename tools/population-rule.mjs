import { groupView, project, TAG, toVec } from '../web/src/view.ts';

export const SCREENS = [[1440, 900], [390, 844]];
export const RATIO = 1.3;
const MIN_PX = 18; // 이보다 작게 보이는 나라는 확대해야 누를 수 있어서 쓰지 않는다

/** 인구가 많은 순서로 놓인 네 나라의 문제점을 모두 찾는다. 없으면 빈 배열 */
export function check(four) {
  const bad = [];
  for (let k = 1; k < 4; k++) if (four[k - 1].population < four[k].population * RATIO) bad.push(`${four[k - 1].name}와 ${four[k].name}의 인구가 비슷하다`);
  for (const [w, h] of SCREENS) {
    const view = groupView(w, h, four.map((c) => c.center));
    const at = four.map((c) => project(view, toVec(...c.center)));
    four.forEach((c, k) => {
      const p = at[k], half = (c.name.length * TAG.char + TAG.pad) / 2;
      if (!p || p[0] < half + 4 || p[0] > w - half - 4 || p[1] < h * 0.24 || p[1] > h * 0.88) return bad.push(`${w}: ${c.name}가 화면을 벗어난다`);
      if (2 * Math.sqrt(c.area / Math.PI) / 6371 * view.R < MIN_PX) bad.push(`${w}: ${c.name}가 너무 작다`);
      for (let j = 0; j < k; j++) {
        const q = at[j], other = (four[j].name.length * TAG.char + TAG.pad) / 2;
        if (q && Math.abs(p[0] - q[0]) < half + other && Math.abs(p[1] - q[1]) < TAG.height) bad.push(`${w}: ${c.name}와 ${four[j].name}의 이름표가 겹친다`);
      }
    });
  }
  return bad;
}
