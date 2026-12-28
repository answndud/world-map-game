import type { State } from './api.ts';

const COUNTS = ['', '한', '두', '세', '네'];
const moon = (level: number) => (level === 100 ? '🌕' : level === 65 ? '🌓' : level ? '🌒' : '🌑');
export const day = (date: string) => { const [, m, d] = date.split('-').map(Number); return `${m}월 ${d}일`; };

/** 결과 한 줄. server/share.go 와 같은 말을 쓴다 */
export function summary(levels: number[]) {
  const n = levels.filter(Boolean).length;
  if (n === levels.length) return '다섯 문제를 모두 맞혀 불을 켰어요.';
  return n ? `다섯 문제 가운데 ${COUNTS[n]} 문제를 맞혀 불을 켰어요.` : '오늘은 지구가 캄캄했어요.';
}

/** 나라 이름과 위치 없이 밝기만 담는다 */
export function shareText(play: State) {
  const levels = play.results.map((r) => r.level);
  return `${day(play.date)}, 밤의 지구\n${levels.map(moon).join('')}\n${summary(levels)}`;
}

/** 공유 창을 열거나 글을 복사한다. 화면에 보여 줄 말을 돌려준다 */
export async function share(play: State): Promise<string> {
  const text = shareText(play), url = `${location.origin}/s/${play.share}`;
  // 컴퓨터의 공유 창은 쓰는 사람이 적고 메신저로 이어지지 않아 복사가 낫다
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ text, url }); return ''; } catch (e) { if ((e as Error).name === 'AbortError') return ''; }
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    return '결과를 복사했어요. 대화창에 붙여 넣어 보세요.';
  } catch { return url; }
}
