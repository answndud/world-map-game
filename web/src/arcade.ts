// 60초 게임. 한 화면을 켜 놓고 돌아가며 할 수 있게, 끝나면 이 기기의 순위를 보여 주고 바로 다시 시작한다.
import { play as sound, pulse } from './sound.ts';
import { send } from './share.ts';
import { device } from './storage.ts';
import type { Tap } from './world.ts';
import type { Vec3 } from './view.ts';

export type Game = 'name' | 'flag' | 'capital' | 'people';
type Card = { id: number; name: string; capital?: string; flag: boolean; population: number; difficulty: number };
/** 지구를 다루는 일은 main.ts 가 한다 */
export type Stage = {
  resolve(x: number, y: number, radius: number): Tap;
  reset(start?: boolean): void; // 처음 크기로. 판을 시작할 때가 아니면 축소만 한다
  look(id: number, name?: string): void;
  light(id: number, at?: Vec3): void;
  clear(): void;
  outline(ids: number[]): void;
  around(ids: number[]): void;
  go(to: string): void;
};

// HOME: 대한민국은 처음부터 켜져 있다. 불빛이 무엇인지 말없이 보여 주는 예시다
export const HOME = 94, TOTAL = 194;
const LONG = 60_000, LOSS = 3_000;
export const GAMES: Record<Game, { title: string; how: string; note: string }> = {
  name: { title: '나라 찾기', how: '이름 보고 콕!', note: '지구를 돌려서 콕!' },
  flag: { title: '국기 찾기', how: '국기 보고 콕!', note: '이 국기, 어느 나라?' },
  capital: { title: '수도 찾기', how: '수도 보고 콕!', note: '이 도시가 수도인 나라는?' },
  people: { title: '인구 대결', how: '더 많은 쪽 콕!', note: '둘 중 더 많은 쪽을 콕!' },
};
// 점수가 이만큼이면 이 등급. 인구 대결은 아무거나 막 누르면 1,000점쯤 나온다
const RANKS: Record<'find' | 'people', [number, string][]> = {
  find: [[5000, '인간 GPS'], [2500, '걸어 다니는 지도'], [1200, '여행 좀 다닌 사람'], [400, '지도 거꾸로 든 사람'], [0, '길 잃은 관광객']],
  people: [[7000, '통계청에서 전화 옴'], [4000, '인구 감별사'], [2500, '감이 좋은 편'], [1500, '반반 찍기 장인'], [0, '동전 던지기가 나았을 듯']],
};

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const any = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)]!;
const points = (n: number) => n.toLocaleString('ko');

function make(tag: string, name: string, text = '') {
  const e = document.createElement(tag);
  e.className = name; e.textContent = text;
  if (tag === 'button') (e as HTMLButtonElement).type = 'button';
  return e;
}
function flag(id: number) {
  const e = make('i', 'flag');
  e.style.backgroundPosition = `${(((id - 1) % 14) / 13) * 100}% ${(Math.floor((id - 1) / 14) / 13) * 100}%`;
  return e;
}
function people(n: number) {
  const man = Math.round(n / 1e4), eok = Math.floor(man / 1e4), rest = man % 1e4;
  if (!man) return `${points(n)}명`;
  return `${eok ? `${eok}억 ` : ''}${rest ? `${points(rest)}만 ` : ''}명`.replace(' 명', '명');
}

type Entry = { s: number; n: string }; // 점수와 이름
/** 이 기기의 순위. 이름이 없던 때의 기록은 숫자만 있다 */
function best(g: Game): Entry[] {
  try { return (JSON.parse(device.get(`best:${g}`) ?? '[]') as (number | Entry)[]).map((r) => (typeof r === 'number' ? { s: r, n: '' } : r)); } catch { return []; }
}
const recentNames = (): string[] => { try { return JSON.parse(device.get('names') ?? '[]'); } catch { return []; } };

/** 이 기기에서 지금까지 찾은 나라. 대한민국은 처음부터 켜져 있다 */
export function collected(): Set<number> {
  try { return new Set([HOME, ...JSON.parse(device.get('found') ?? '[]') as number[]]); } catch { return new Set([HOME]); }
}

let deck: Promise<Card[]> | null = null;
/** 문제 재료와 국기 그림을 미리 받는다. 실패하면 다음에 다시 받는다 */
export function load() {
  deck ??= Promise.all([
    fetch('/api/deck').then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<Card[]>; }),
    new Promise<void>((done, fail) => { const i = new Image(); i.onload = () => done(); i.onerror = () => fail(new Error('flags')); i.src = '/api/flags.webp'; }),
  ]).then(([cards]) => cards, (error) => { deck = null; throw error; });
  return deck;
}

export function createArcade(stage: Stage) {
  const root = el('arcade'), ask = el('ask'), note = el('note');
  let run = 0; // 게임을 나가거나 다시 시작하면 바뀐다. 앞 판의 연출이 이어지지 않게 한다
  let game: Game = 'name', cards: Card[] = [], byId = new Map<number, Card>();
  let playing = false, locked = false, left = 0, score = 0, combo = 0, top = 0, hits = 0, asked = 0, misses = 0, bad = 0, away = false; // bad: 연속으로 틀린 수, away: 화면이 가려져 있다
  let recent: number[] = [], fresh = 0; // recent: 앞 판들에서 나온 나라, fresh: 이 판에서 처음 찾은 나라 수
  let used = new Set<number>(), found: number[] = [], missed: Card[] = [], now: Card | null = null, pair: [Card, Card] | null = null;
  let hud: { time: HTMLElement; bar: HTMLElement; score: HTMLElement; combo: HTMLElement } | null = null;

  function home() {
    close();
    document.title = '60초 지구';
    const title = make('h2', 'logo', '60초 지구'), menu = make('div', 'games'), foot = make('p', 'foot');
    for (const [g, { title: name, how }] of Object.entries(GAMES) as [Game, typeof GAMES[Game]][]) {
      const b = make('button', `game ${g}`), top = best(g)[0];
      b.append(make('b', '', name), make('span', '', how), make('small', '', top ? `최고 ${points(top.s)}점${top.n ? ` ${top.n}` : ''}` : '아직 기록 없음'));
      b.addEventListener('click', () => stage.go(g));
      menu.append(b);
    }
    const all = collected().size;
    if (all > 1) {
      const mine = make('button', 'quiet', `${TOTAL}개국 중 ${all}개국 찾음`);
      mine.addEventListener('click', () => stage.go('mine'));
      foot.append(mine);
    }
    root.className = 'home';
    root.replaceChildren(title, make('p', 'sub', '60초 안에 몇 개나 맞힐 수 있어?'), menu, foot);
    void load().catch(() => {}); // 첫 판이 바로 시작되게 미리 받는다
  }

  function close() {
    run++;
    pulse(false);
    playing = false; hud = null; now = pair = null;
    root.className = '';
    root.replaceChildren();
    ask.textContent = note.textContent = '';
  }

  async function start(g: Game) {
    close();
    const mine = run;
    game = g;
    stage.clear(); stage.outline([]); stage.reset(true);
    root.className = 'count';
    const big = make('strong', 'big', '준비');
    root.replaceChildren(make('p', 'sub', GAMES[g].title), big, make('p', 'sub', GAMES[g].note));
    for (;;) {
      try { cards = await load(); break; } catch {
        if (mine !== run) return;
        big.textContent = '연결 중';
        await wait(1500);
      }
      if (mine !== run) return;
    }
    if (mine !== run) return;
    byId = new Map(cards.map((c) => [c.id, c]));
    for (const n of ['3', '2', '1']) {
      big.textContent = n;
      big.style.animation = 'none'; void big.offsetWidth; big.style.animation = '';
      sound('tick');
      await wait(600);
      if (mine !== run) return;
    }
    sound('go');
    pulse(true);
    left = LONG; score = combo = top = hits = asked = bad = fresh = 0; away = document.hidden; used = new Set(); found = []; missed = [];
    const bar = make('div', 'bar'), fill = make('i', ''), time = make('span', 'time', '60'), points_ = make('b', 'score', '0'), streak = make('b', 'combo');
    const quit = make('button', 'quiet quit', '그만'), pass = make('button', 'quiet pass', '패스 −3초');
    bar.append(fill);
    hud = { time, bar: fill, score: points_, combo: streak };
    quit.addEventListener('click', () => stage.go('home'));
    pass.addEventListener('click', () => { if (!playing || locked) return; lose(LOSS); void reveal(''); });
    root.className = `play ${g}`;
    root.replaceChildren(bar, time, points_, streak, make('div', 'duel'), quit, ...(g === 'people' ? [] : [pass]));
    playing = true; locked = false;
    next();
    let before = performance.now(), shown = 60;
    const tick = (t: number) => {
      if (mine !== run || !playing) return;
      // 정답을 보여 주는 동안에도 시계는 간다. 화면이 가려진 동안만 멈춘다
      if (away) { away = document.hidden; before = t; }
      left -= Math.max(0, t - before);
      before = t;
      const s = Math.max(0, Math.ceil(left / 1000));
      fill.style.transform = `scaleX(${Math.max(0, left / LONG)})`;
      if (s !== shown) {
        shown = s; time.textContent = String(s);
        root.classList.toggle('hurry', s <= 10);
        if (s <= 5 && s > 0) sound('tick');
      }
      if (left <= 0) return finish();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** 맞힐수록 어려운 나라가 나온다 */
  function next() {
    misses = 0; locked = false;
    stage.outline([]);
    root.classList.remove('told');
    note.textContent = asked || game === 'people' ? '' : GAMES[game].note;
    asked++;
    if (game === 'people') {
      const ratio = Math.max(1.25, 4 - hits * 0.14), level = Math.min(5, 2 + Math.floor(hits / 8));
      const pool = cards.filter((c) => c.difficulty <= level && !used.has(c.id));
      let two: [Card, Card] | null = null;
      for (let k = 0; k < 200 && !two; k++) {
        const a = any(pool), b = any(pool), r = Math.max(a.population, b.population) / Math.min(a.population, b.population);
        if (a !== b && r >= ratio && r <= ratio * 6) two = [a, b];
      }
      pair = two ?? [any(pool), any(pool.slice(1))];
      // 방금 나온 나라가 바로 또 나오지 않게 한다
      for (const c of pair) used.add(c.id);
      if (used.size > 24) used = new Set([...used].slice(-12));
      ask.textContent = '인구가 더 많은 나라는?';
      root.querySelector('.duel')!.replaceChildren(...pair.map((c) => {
        const b = make('button', 'side');
        b.append(flag(c.id), make('b', '', c.name), make('span', 'count', ''));
        b.addEventListener('click', () => void choose(c));
        return b;
      }));
      return;
    }
    const level = Math.min(5, 1 + Math.floor(hits / 4));
    const pool = cards.filter((c) => !used.has(c.id) && c.difficulty <= level && (game !== 'flag' || c.flag) && (game !== 'capital' || c.capital));
    const hard = pool.filter((c) => c.difficulty === level), from = hard.length && Math.random() < 0.7 ? hard : pool;
    const unseen = from.filter((c) => !recent.includes(c.id)); // 앞 판에서 본 나라는 되도록 미룬다
    now = any(unseen.length ? unseen : from);
    used.add(now.id);
    recent = [...recent.filter((id) => id !== now!.id), now.id].slice(-24);
    if (game === 'flag') ask.replaceChildren(flag(now.id)); else ask.textContent = game === 'capital' ? now.capital! : now.name;
    ask.classList.remove('pop'); void ask.offsetWidth; ask.classList.add('pop');
    stage.reset();
  }

  function pop(text: string, kind: string, x = innerWidth / 2, y = innerHeight * (game === 'people' ? 0.24 : 0.45)) {
    const p = make('span', `points ${kind}`, text);
    p.style.left = `${Math.min(innerWidth - 90, Math.max(90, x))}px`; p.style.top = `${Math.max(120, y)}px`;
    p.addEventListener('animationend', () => p.remove());
    root.append(p);
  }
  function win(name: string, x?: number, y?: number) {
    hits++; combo++; bad = 0; top = Math.max(top, combo);
    const times = Math.min(5, 1 + Math.floor(combo / 3)), got = 100 * times;
    score += got;
    hud!.score.textContent = points(score);
    hud!.combo.textContent = combo > 1 ? `${combo}연속${times > 1 ? ` ×${times}` : ''}` : '';
    hud!.combo.classList.remove('pop'); void hud!.combo.offsetWidth; hud!.combo.classList.add('pop');
    pop(`+${got}${name ? ` ${name}` : ''}`, 'good', x, y);
    sound('hit', combo);
  }
  function lose(ms: number, x?: number, y?: number) {
    combo = 0; left -= ms;
    hud!.combo.textContent = '';
    pop(`−${ms / 1000}초`, 'bad', x, y);
    sound('miss');
    root.classList.remove('shake'); void root.offsetWidth; root.classList.add('shake');
  }

  /** 정답을 보여 주고 넘어간다 */
  async function reveal(why: string) {
    const mine = run, c = now!;
    locked = true;
    missed.push(c);
    note.textContent = `${why}정답은 여기, ${c.name}!`;
    stage.look(c.id, c.name); stage.outline([c.id]);
    await wait(1200);
    if (mine === run && playing) next();
  }

  function tap(x: number, y: number, radius: number) {
    if (!playing || locked || !now) return;
    const t = stage.resolve(x, y, radius);
    if (t.kind === 'none') return;
    // 멋대로 확대하지 않는다. 작은 나라가 모인 곳에서는 손가락 폭 안에 정답이 있으면 맞은 것으로 친다
    const hit = t.kind === 'zoom' ? t.hit : t;
    if (t.kind === 'zoom' ? t.near.includes(now.id) : t.kind === 'country' && t.i === now.id) {
      found.push(now.id);
      const all = collected();
      if (!all.has(now.id)) { fresh++; device.set('found', JSON.stringify([...all, now.id])); }
      stage.light(now.id, hit.kind === 'country' && hit.i === now.id ? hit.at : undefined);
      win(game === 'name' ? '' : now.name, x, y);
      return next();
    }
    if (hit.kind === 'other') { note.textContent = `${hit.name}? 거긴 문제에 안 나와!`; return; }
    if (hit.kind !== 'country') return;
    lose(LOSS, x, y);
    const wrong = `땡! 거긴 ${byId.get(hit.i)!.name}. `;
    if (++misses > 1) return void reveal(wrong);
    note.textContent = `${wrong}한 번 더!`;
  }

  async function choose(c: Card) {
    if (!playing || locked || !pair) return;
    const mine = run, [a, b] = pair, more = a.population >= b.population ? a : b, right = c === more;
    locked = true;
    root.classList.add('told');
    [...root.querySelectorAll<HTMLElement>('.side')].forEach((s, k) => {
      s.querySelector('.count')!.textContent = people(pair![k]!.population);
      s.classList.add(pair![k] === more ? 'more' : 'less');
    });
    if (right) { win(''); found.push(more.id); stage.light(more.id); } else { lose(LOSS * Math.min(3, ++bad)); missed.push(more); } // 막 누르는 것이 통하지 않게 연속으로 틀리면 더 깎는다
    stage.look(more.id);
    await wait(right ? 600 : 1200);
    if (mine === run && playing) next();
  }
  // 다른 앱에 다녀오면 새 문제를 낸다. 시간은 멈춰 주지만 공짜 패스가 되지 않게 연속은 끊는다
  document.addEventListener('visibilitychange', () => {
    if (!playing) return;
    if (document.hidden) { away = true; return; }
    const lost = combo > 1;
    combo = 0; hud!.combo.textContent = '';
    if (locked) return;
    next();
    if (lost) note.textContent = '어디 갔다 왔어? 연속은 끊겼어!';
  });

  /** 화살표로도 고른다. 썼으면 true */
  function key(k: string) {
    if (!playing || game !== 'people' || (k !== 'ArrowLeft' && k !== 'ArrowRight')) return false;
    if (pair) void choose(pair[k === 'ArrowLeft' ? 0 : 1]);
    return true;
  }

  /** 순위에 바로 이름을 적는다. 돌아가며 할 때 빠르도록 전에 쓴 이름은 눌러서 고른다 */
  function nameBox(me: Entry, save: () => void, side: HTMLElement) {
    const input = make('input', 'who') as HTMLInputElement, before = recentNames(), chips = make('p', 'chips');
    Object.assign(input, { type: 'text', maxLength: 8, placeholder: '이름 적기', autocomplete: 'off', enterKeyHint: 'done' });
    input.setAttribute('aria-label', '순위에 적을 이름');
    const keep = () => { me.n = input.value.trim(); save(); };
    input.addEventListener('input', keep);
    input.addEventListener('change', () => { if (me.n) device.set('names', JSON.stringify([me.n, ...recentNames().filter((n) => n !== me.n)].slice(0, 5))); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) input.blur(); });
    for (const n of before) {
      const b = make('button', 'quiet', n);
      b.addEventListener('click', () => { input.value = n; keep(); input.dispatchEvent(new Event('change')); });
      chips.append(b);
    }
    if (before.length) side.append(chips);
    return input;
  }

  /** 결과를 잠깐 치우고 놓친 나라가 어디인지 보여 준다 */
  function show(c: Card, from: HTMLElement) {
    const box = root.querySelector<HTMLElement>('.result')!, back = make('button', 'game back', '결과로 돌아가기');
    box.hidden = true;
    root.classList.add('peek');
    back.addEventListener('click', () => {
      back.remove(); box.hidden = false; root.classList.remove('peek');
      stage.outline([]);
      from.focus({ preventScroll: true });
    });
    root.append(back);
    back.focus({ preventScroll: true });
    stage.look(c.id, c.name); stage.outline([c.id]);
  }

  function finish() {
    playing = false; now = pair = null;
    pulse(false);
    const me: Entry = { s: score, n: '' }, old = best(game), list = [...old, me].filter((r) => r.s).sort((a, b) => b.s - a.s).slice(0, 5), record = score > (old[0]?.s ?? 0);
    const kept = game, save = () => device.set(`best:${kept}`, JSON.stringify(list));
    save();
    sound(record ? 'record' : 'end');
    ask.textContent = note.textContent = '';
    stage.outline([]);
    const rank = RANKS[game === 'people' ? 'people' : 'find'].find(([n]) => score >= n)![1];
    const box = make('div', 'result'), again = make('button', `game again ${game}`, '다시 하기'), other = make('button', 'game other', '다른 게임'), row = make('div', 'row');
    again.addEventListener('click', () => void start(game));
    other.addEventListener('click', () => stage.go('home'));
    const dare = make('button', 'game dare', '친구한테 덤비기');
    dare.addEventListener('click', () => void send(`60초 지구, ${GAMES[kept].title}\n${points(me.s)}점! ${rank}\n나 이겨 봐!`, location.origin).then((done) => {
      if (done === 'shared') return;
      dare.textContent = done === 'copied' ? '복사했어!' : '복사가 안 돼!';
      setTimeout(() => { dare.textContent = '친구한테 덤비기'; }, 1800);
    }));
    row.append(again, ...(score ? [dare] : []), other);
    const summary = make('div', 'summary'), side = make('div', 'board'), table = make('ol', 'ranks');
    summary.append(make('p', 'sub', record && old.length ? '신기록!' : `${GAMES[game].title} 끝!`), make('strong', 'big', `${points(score)}점`), make('p', 'rank', rank),
      make('p', 'sub', `${hits}개 정답, 최고 ${top}연속${fresh ? `, 새 나라 ${fresh}개` : ''}`));
    for (const r of list) {
      const li = make('li', r === me ? 'me' : '');
      li.append(r === me ? nameBox(me, save, side) : make('span', 'who', r.n || '이름 없음'), make('span', '', `${points(r.s)}점`));
      table.append(li);
    }
    if (list.length) side.prepend(table);
    if (game !== 'people' && missed.length) {
      const list = make('p', 'missed', '놓친 나라: ');
      for (const c of missed.slice(0, 6)) {
        const b = make('button', '', c.name);
        b.addEventListener('click', () => show(c, b));
        list.append(b);
      }
      side.append(list);
    }
    box.append(summary, ...(side.children.length ? [side] : []), row);
    root.className = 'over';
    root.replaceChildren(box);
    stage.around(found);
    // 마지막에 누르던 손이 실수로 다시 시작하지 않게 잠깐 뒤에 켠다
    const mine = run;
    row.inert = true;
    setTimeout(() => { if (mine === run) { row.inert = false; if (!root.contains(document.activeElement)) again.focus({ preventScroll: true }); } }, 700);
  }

  return {
    home, start, close, tap, key,
    on: () => root.className !== '' && root.className !== 'home',
    peek: () => ({ answer: now?.id ?? (pair && (pair[0].population >= pair[1].population ? 0 : 1)), locked, playing, score, left }),
    hurry: (ms: number) => { left = ms; },
  };
}
