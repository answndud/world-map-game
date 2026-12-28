// 1단계에서만 쓰는 임시 판정. 2단계에서 서버 판정으로 바꾸며 지운다.
import countries from '../../data/countries.json' with { type: 'json' };
import { angle, RAD, toVec } from './view.ts';

export type Question = { ask: string };
export type Verdict =
  | { result: 'correct'; name: string; level: number }
  | { result: 'wrong'; name: string; hint: Hint; left: number }
  | { result: 'failed'; name: string; answer: { id: number; name: string } };
/** 정답을 그대로 드러내지 않도록 뭉갠 거리와 방향 */
export type Hint = { bearing: number; direction: string; km: number };

const LEVELS = [1, 0.65, 0.35];
const DIRECTIONS = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
const order = new URLSearchParams(location.search).get('q')?.split(',') ?? ['BRA', 'EGY', 'KAZ', 'MDG', 'VAT'];
const quiz = order.map((iso) => countries.find((c) => c.iso3 === iso)!).filter(Boolean);
let index = 0, tries = 0;

const topic = (word: string) => ((word.charCodeAt(word.length - 1) - 0xac00) % 28 ? '은' : '는');
export const total = quiz.length;
export const question = (): Question | null => {
  const c = quiz[index];
  return c ? { ask: `${c.name}${topic(c.name)} 어디에 있을까요?` } : null;
};

export async function submit(id: number): Promise<Verdict> {
  const answer = quiz[index]!, guess = countries.find((c) => c.id === id)!;
  if (id === answer.id) {
    const level = LEVELS[tries]!;
    index++; tries = 0;
    return { result: 'correct', name: answer.name, level };
  }
  tries++;
  if (tries === 3) {
    index++; tries = 0;
    return { result: 'failed', name: guess.name, answer: { id: answer.id, name: answer.name } };
  }
  return { result: 'wrong', name: guess.name, hint: hintFrom(guess.center as [number, number], answer.center as [number, number]), left: 3 - tries };
}

function hintFrom(from: [number, number], to: [number, number]): Hint {
  const km = angle(toVec(...from), toVec(...to)) * 6371;
  const [a, b, d] = [from[1] * RAD, to[1] * RAD, (to[0] - from[0]) * RAD];
  const deg = Math.atan2(Math.sin(d) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d)) / RAD;
  const k = Math.round(((deg + 360) % 360) / 45) % 8, step = km < 1000 ? 100 : 500;
  return { bearing: k * 45, direction: DIRECTIONS[k]!, km: Math.max(100, Math.round(km / step) * step) };
}
