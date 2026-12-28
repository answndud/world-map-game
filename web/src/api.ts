// 서버와 주고받는 값과 요청. 정답은 문제가 끝난 뒤에야 온다.
export type Kind = 'daily' | 'endless';
export type Named = { id: number; name: string; population?: number };
/** 정답을 그대로 드러내지 않도록 서버가 뭉갠 거리와 방향 */
export type Hint = { bearing: number; direction: string; km: number };
export type Verdict = {
  result: 'correct' | 'wrong' | 'failed'; level: number; guess: number[]; left: number;
  name?: string; hint?: Hint; placed?: number; countries?: Named[];
};
export type Question = {
  no: number; kind: 'name' | 'flag' | 'capital' | 'light' | 'population';
  text?: string; image?: string; choices?: Named[]; attempt: number; wrong: Verdict[];
};
export type State = {
  id: string; kind: Kind; date: string; today: boolean; total: number; done: boolean; share?: string;
  results: { no: number; level: number; countries: Named[] }[]; question?: Question;
};
export type Lit = { id: number; name: string; level: number };

/** 서버가 이유를 밝히고 받지 않은 요청 */
export class Refused extends Error {
  readonly reason: string;
  readonly state: State | undefined;
  constructor(reason: string, state?: State) { super(reason); this.reason = reason; this.state = state; }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 연결이 끊기면 같은 내용을 다시 보낸다. 답에는 키가 있어서 여러 번 닿아도 한 번만 쓰인다. */
async function request<T>(url: string, body?: unknown): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(8000), ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
      const data = await r.json() as T & { error?: string; state?: State };
      if (r.ok) return data;
      if (r.status < 500) throw new Refused(data.error ?? '', data.state);
      throw new Error(`${r.status}`);
    } catch (error) {
      if (error instanceof Refused || tries === 3) throw error;
      await wait(400 * 2.5 ** tries);
    }
  }
}

export const TEST = import.meta.env.MODE === 'test' ? new URLSearchParams(location.search).get('q') ?? '' : '';
const memory = (kind: Kind) => `play:${kind}:${TEST}`; // 자정이 지난 뒤 새로 고쳐도 풀던 판을 잇는다

export async function begin(kind: Kind, topic: Question['kind'] | '' = ''): Promise<State> {
  const resume = sessionStorage.getItem(memory(kind)) ?? '';
  const ask = () => request<State>('/api/plays', { kind, topic, resume, test: kind === 'daily' ? TEST : '' });
  // 처음 온 사람이 탭 두 개를 함께 열면 쿠키를 받기 전이라 서로 다른 참가자가 된다. 탭끼리 차례를 지킨다.
  const state = await (navigator.locks ? navigator.locks.request('begin', ask) : ask());
  sessionStorage.setItem(memory(kind), state.id);
  return state;
}

let pending = { about: '', key: '' }, lost = ''; // lost: 답을 보냈지만 결과를 듣지 못한 차례
export async function answer(play: State, guess: number[]): Promise<{ verdict: Verdict; state: State }> {
  const { no, attempt } = play.question!, turn = `${play.id}/${no}/${attempt}`, about = `${turn}/${guess}`;
  // 응답을 끝내 못 받고 다시 누른 답이면 앞의 키를 그대로 쓴다
  if (pending.about !== about) pending = { about, key: crypto.getRandomValues(new Uint32Array(4)).join('-') };
  try { return await request(`/api/plays/${play.id}/attempts`, { no, attempt, key: pending.key, answer: guess }); } catch (error) {
    if (!(error instanceof Refused)) lost = turn;
    // 그 답이 사실은 닿아 있었다. 다른 창이 답한 것이 아니다
    else if (error.reason === 'conflict' && lost === turn) throw new Refused('late', error.state);
    throw error;
  }
}

export const myGlobe = () => request<{ lit: Lit[]; total: number }>('/api/globe');
