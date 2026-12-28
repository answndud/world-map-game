import { Globe, type Wave } from './globe.ts';
import { answer, begin, myGlobe, Refused, TEST, type Hint, type Lit, type Named, type Question, type State, type Verdict } from './api.ts';
import { share, summary } from './share.ts';
import { play as sound, soundOn, toggleSound } from './sound.ts';
import { clampLat, frame as frameOf, groupView, MAX_R, project, RAD, toLonLat, toVec, unproject, wrapLon, type Vec3, type View } from './view.ts';
import { decode, extent, MOUSE_RADIUS, outline, resolveTap, TOUCH_RADIUS, type BordersFile, type Tag, type World } from './world.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('globe'), ask = $('ask'), note = $('note'), nameTag = $('name'), progress = $('progress'), reticle = $('reticle');
const picture = $<HTMLImageElement>('picture'), tagBox = $('tags'), actions = $('actions'), shade = $('shade');
const still = matchMedia('(prefers-reduced-motion: reduce)');

const HOME = 94; // 대한민국은 처음부터 켜져 있다: 불빛이 무엇인지 말없이 보여 주는 예시
const view: View = { lon: 118, lat: 22, R: 300, cx: 0, cy: 0 };
const lit = new Map<number, number>();
let globe: Globe, world: World;
let width = 0, height = 0, baseR = 300;

// ── 그리기: 바뀐 것이 있을 때만 ─────────────────────────────
let dirty = true, frame = 0, last = 0;
const invalidate = () => { dirty = true; if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); } };
type Animation = (now: number) => boolean; // 끝나면 false
const animations = new Set<Animation>();
const animate = (a: Animation) => { animations.add(a); invalidate(); return a; };

let waves: Wave[] = [];
const fx = { picked: 0, hint: 0 };
const spin = { x: 0, y: 0 };

// 그래픽카드가 없는 CI에서는 그림만 거칠게 그린다. 누르는 위치 계산은 그대로다.
const COARSE = import.meta.env.MODE === 'test' ? Number(new URLSearchParams(location.search).get('coarse') ?? 1) : 1;

// 이 안에서 invalidate를 불러도 다음 프레임은 끝에서 한 번만 예약한다. 그래서 frame은 끝에서 비운다.
function tick(now: number) {
  const dt = Math.min(50, Math.max(0, now - last)); // invalidate가 적은 시각이 now보다 조금 늦을 수 있다
  last = now;
  if (spin.x || spin.y) {
    rotate(spin.x * dt, spin.y * dt);
    const k = Math.exp(-dt / 320);
    spin.x *= k; spin.y *= k;
    if (Math.hypot(spin.x, spin.y) < 0.012) spin.x = spin.y = 0;
  }
  for (const a of animations) { if (!a(now)) animations.delete(a); dirty = true; }
  if (dirty) {
    dirty = false;
    globe.draw(view, waves, fx);
    shade.style.opacity = String(Math.min(1, Math.max(picture.hidden ? 0 : 0.7, (view.R / baseR - 1.05) * 3))); // 확대하거나 그림이 있으면 땅과 글자가 겹친다
    placeName();
    placeTags();
    drawn++;
  }
  frame = spin.x || spin.y || animations.size || dirty ? requestAnimationFrame(tick) : 0;
}
let drawn = 0;

const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
let flight: Animation | null = null, turning: Animation | null = null;
let guide: Animation | null = null; // 새 문제의 자리로 가는 이동. 도중에 멈추면 확대된 채 남거나 이름표가 화면 밖에 남으므로 끝까지 간다
const guiding = () => guide !== null && guide === flight;
function stopFlight() {
  for (const a of [flight, turning]) if (a) animations.delete(a);
  flight = turning = null; spin.x = spin.y = 0;
}

function flyTo(to: { lon?: number; lat?: number; R?: number }, ms = 900) {
  stopFlight();
  const from = { ...view }, dlon = wrapLon((to.lon ?? view.lon) - view.lon), lat = clampLat(to.lat ?? view.lat), R = to.R ?? view.R;
  const start = performance.now(), dur = still.matches ? 0 : ms;
  flight = animate((now) => {
    const t = dur ? Math.min(1, (now - start) / dur) : 1, k = ease(Math.max(0, t));
    view.lon = wrapLon(from.lon + dlon * k);
    view.lat = from.lat + (lat - from.lat) * k;
    view.R = from.R * (R / from.R) ** k;
    if (t >= 1) flight = null;
    return t < 1;
  });
}

function rotate(dx: number, dy: number) {
  const k = 1 / (view.R * RAD);
  view.lon = wrapLon(view.lon - (dx * k) / Math.max(0.3, Math.cos(view.lat * RAD)));
  view.lat = clampLat(view.lat + dy * k);
  invalidate();
}

/** 가리킨 곳이 그 자리에 머물도록 확대한다 */
function zoomAt(x: number, y: number, factor: number) {
  const before = unproject(view, x, y);
  view.R = Math.min(MAX_R, Math.max(baseR * 0.75, view.R * factor));
  const after = before && unproject(view, x, y);
  if (before && after) {
    const [a, b] = toLonLat(before), [c, d] = toLonLat(after);
    view.lon = wrapLon(view.lon + wrapLon(a - c));
    view.lat = clampLat(view.lat + b - d);
  }
  invalidate();
}

// ── 놀이 ────────────────────────────────────────────────
type Mode = 'home' | 'daily' | 'endless' | 'mine' | Question['kind']; // 문제 종류면 그 종류만 끝없이 푼다
let mode: Mode = 'home', play: State | null = null, visit = 0; // visit: 화면을 옮기면 앞 화면의 연출이 이어지지 않게 한다
let selected: number | undefined, order: number[] = [], busy = true, everPicked = false;
let tag: Vec3 | null = null, tagTop: Vec3 | null = null;
let names = new Map<number, string>(); // 이미 켠 나라의 이름
const tags = new Map<number, HTMLElement>();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const closed = (w: string) => (w.charCodeAt(w.length - 1) - 0xac00) % 28 > 0;
const object = (w: string) => (closed(w) ? '을' : '를'), topic = (w: string) => (closed(w) ? '은' : '는');

const fades: Partial<Record<'picked' | 'hint', Animation>> = {};
function fadeTo(key: 'picked' | 'hint', to: number, ms: number) {
  // 앞서 시작한 효과가 나중에 끝나며 값을 되돌리지 않게 멈춘다
  if (fades[key]) animations.delete(fades[key]);
  const from = fx[key], start = performance.now();
  fades[key] = animate((now) => {
    const t = Math.min(1, Math.max(0, (now - start) / ms));
    fx[key] = from + (to - from) * t;
    return t < 1;
  });
}

function select(i: number | undefined) {
  selected = i;
  canvas.dataset.selected = i === undefined ? '' : String(i);
  outlineAll(i === undefined ? [] : [i]);
}
function outlineAll(ids: number[]) {
  if (!ids.length) return fadeTo('picked', 0, 180);
  globe.setPicked(ids.map((i) => world.byId.get(i)!));
  fx.picked = 0;
  fadeTo('picked', 1, 160);
}

const alreadyWrong = (guess: number[]) => play!.question!.wrong.some((w) => String(w.guess) === String(guess));

function onTap(x: number, y: number, radius: number) {
  const q = play?.question, browsing = mode === 'mine' || mode === 'home' || play?.done;
  if (busy) return;
  if (!browsing && q?.kind === 'population') return onOrderTap(x, y, radius);
  const tap = resolveTap(world, view, x, y, radius, selected);
  canvas.dataset.tap = tap.kind;
  if (tap.kind === 'none') return select(undefined);
  if (tap.kind === 'other') { select(undefined); note.textContent = `${tap.name}. 문제에 나오지 않는 곳이에요.`; return; }
  if (tap.kind === 'zoom') {
    const [lon, lat] = toLonLat(tap.at);
    select(undefined);
    return flyTo({ lon, lat, R: tap.R }, 650);
  }
  if (tap.i !== selected || browsing) {
    select(tap.i);
    sound('pick');
    if (browsing) {
      const name = names.get(tap.i);
      if (name) showName(name, tap.i);
      note.textContent = name ? '' : '아직 켜지 않은 나라예요.';
      return;
    }
    if (fx.hint) fadeTo('hint', 0, 250);
    if (alreadyWrong([tap.i])) note.textContent = '이미 골랐던 나라예요.';
    else note.textContent = everPicked ? '' : '한 번 더 누르면 확정돼요.';
    everPicked = true;
    return;
  }
  if (!alreadyWrong([tap.i])) void confirm([tap.i], tap.at);
}

/** 인구 문제: 누를 때마다 번호가 붙고, 붙은 나라를 다시 누르면 그 번호부터 지운다 */
function onOrderTap(x: number, y: number, radius: number) {
  placeTags(); // 느린 기기에서는 이름표가 아직 앞 장면의 자리에 있을 수 있다
  const choices = [...tags].map(([i, el]): Tag => { const r = el.getBoundingClientRect(); return { i, box: [r.left, r.top, r.right, r.bottom] }; });
  const tap = resolveTap(world, view, x, y, radius, order[3], choices);
  canvas.dataset.tap = tap.kind;
  if (tap.kind === 'zoom') { const [lon, lat] = toLonLat(tap.at); return flyTo({ lon, lat, R: tap.R }, 650); }
  if (tap.kind !== 'country') { note.textContent = '이름표가 있는 네 나라를 눌러 주세요.'; return; }
  putNext(tap.i, tap.at);
}
function putNext(i: number, at: Vec3) {
  if (busy) return;
  const k = order.indexOf(i);
  if (k === 3) { if (!alreadyWrong(order)) void confirm(order, at); return; }
  setOrder(k < 0 ? [...order, i] : order.slice(0, k));
  sound('pick');
  note.textContent = order.length < 4 ? orderNote() : alreadyWrong(order) ? '이미 답했던 순서예요. 바꿀 나라를 누르면 그 번호부터 지워져요.' : '마지막 나라를 한 번 더 누르면 확정돼요.';
}
const orderNote = () => ['가장 많은 나라부터 눌러 보세요.', '두 번째로 많은 나라는요?', '세 번째로 많은 나라는요?', '남은 나라를 눌러 주세요.'][order.length]!;
function setOrder(ids: number[]) {
  order = ids;
  canvas.dataset.order = String(ids);
  for (const [id, el] of tags) {
    const n = ids.indexOf(id) + 1;
    el.classList.toggle('on', n > 0);
    el.querySelector('b')!.textContent = n ? String(n) : '';
  }
  outlineAll(ids);
}
/** 순서만 고르면 되도록 네 나라의 자리, 이름, 국기를 처음부터 보여 준다 */
function showTags(countries: Named[]) {
  tags.clear();
  tagBox.replaceChildren(...countries.map((c) => {
    const el = document.createElement('button'), row = document.createElement('span'), n = document.createElement('b'), name = document.createElement('span'), flag = new Image();
    name.textContent = c.name;
    flag.alt = '';
    flag.src = `/api/plays/${play!.id}/questions/${play!.question!.no}/flags/${c.id}`;
    row.append(n, flag, name);
    el.append(row);
    // 마우스와 손가락은 지구가 받아 resolveTap으로 해석한다. 이 단추는 키보드와 화면 낭독기가 쓴다.
    el.type = 'button';
    el.addEventListener('click', () => putNext(c.id, toVec(...world.byId.get(c.id)!.center)));
    tags.set(c.id, el);
    return el;
  }));
  if (countries.length) {
    globe.setHint(countries.flatMap((c) => outline(world.byId.get(c.id)!)).map((points) => ({ points })));
    fadeTo('hint', 0.5, 700);
  }
  invalidate();
}
/** 끝난 인구 문제에서 순위와 실제 인구를 보여 준다 */
function revealTags(countries: Named[]) {
  countries.forEach((c, k) => {
    const el = tags.get(c.id)!, small = document.createElement('small');
    small.textContent = people(c.population!);
    el.classList.add('on', 'told');
    el.querySelector('b')!.textContent = String(k + 1);
    el.append(small);
  });
  placeTags();
}
function people(n: number) {
  const man = Math.round(n / 1e4), eok = Math.floor(man / 1e4), rest = man % 1e4;
  return `${eok ? `${eok}억 ` : ''}${rest ? `${rest.toLocaleString('ko')}만 ` : ''}명`.replace(' 명', '명');
}

async function confirm(guess: number[], at: Vec3) {
  const here = visit, many = guess.length > 1;
  busy = true;
  let result;
  try { result = await answer(play!, guess); } catch (error) {
    if (here !== visit) return;
    return refused(error);
  }
  if (here !== visit) return;
  const { verdict: v, state } = result;
  const { no } = play!.question!;
  play = state;
  if (v.result === 'wrong') {
    if (many) setOrder([]); else select(undefined);
    sound('wrong');
    showWrong(v);
    busy = false;
    return;
  }
  mark(no, v.level);
  if (v.result === 'correct') {
    note.textContent = '';
    sound('light', v.level);
    if (many) { outlineAll([]); fadeTo('hint', 0, 600); revealTags(v.countries!); }
    else { select(undefined); showName(v.countries![0]!.name, guess[0]!); }
    for (const [k, c] of v.countries!.entries()) {
      names.set(c.id, c.name);
      light(c.id, many ? toVec(...world.byId.get(c.id)!.center) : at, v.level / 100, many ? k * 320 : 0);
    }
    await wait(many ? 4600 : 2700);
  } else {
    sound('dark');
    const shown = v.countries!.map((c) => world.byId.get(c.id)!);
    if (many) { setOrder([]); revealTags(v.countries!); note.textContent = '이 순서였어요.'; await wait(4600); }
    else {
      const area = shown[0]!;
      select(undefined);
      note.textContent = '정답은 여기예요.';
      flyTo({ lon: area.center[0], lat: area.center[1], R: frameR(area.i) }, 1500);
      await wait(still.matches ? 200 : 1300);
      if (here !== visit) return;
      outlineAll([area.i]);
      showName(v.countries![0]!.name, area.i);
      await wait(2900);
    }
    if (here === visit) outlineAll([]);
  }
  if (here === visit) next();
}

/** 서버가 답을 받지 않았거나 연결이 끊긴 경우. 시도는 줄지 않는다 */
function refused(error: unknown) {
  busy = false;
  if (!(error instanceof Refused)) { note.textContent = '연결이 끊겼어요. 잠시 뒤 다시 눌러 주세요.'; return; }
  if (error.state) {
    play = error.state;
    relight();
    next();
    note.textContent = error.reason === 'late' ? '앞서 보낸 답이 먼저 도착했어요. 여기서 이어서 풀어요.' : error.reason === 'conflict' ? '다른 창에서 먼저 답했어요. 여기서 이어서 풀어요.' : '이미 답한 적이 있어요.';
    return;
  }
  void open(mode).then(() => { note.textContent = error.reason === 'expired' ? '시간이 지나 새 문제로 바뀌었어요.' : '판을 다시 불러왔어요.'; });
}

function showWrong(v: Verdict) {
  const left = v.left === 2 ? '두' : '한';
  if (v.hint) {
    showHint(v.guess[0]!, v.hint);
    note.textContent = `${v.name}${object(v.name!)} 골랐어요. 정답은 ${v.hint.direction}쪽으로 약 ${v.hint.km.toLocaleString('ko')}km. ${left} 번 남았어요.`;
  } else note.textContent = `${v.placed ? `${v.placed === 1 ? '한' : '두'} 나라의 자리가 맞아요.` : '제자리에 놓인 나라가 없어요.'} ${left} 번 남았어요.`;
}

/** 그 나라가 화면에 알맞게 들어오는 크기 */
function frameR(i: number) {
  const a = world.byId.get(i)!;
  // 너무 크게 확대하면 어디인지 알 수 없으므로 이웃 나라가 함께 보이는 데까지만 간다
  return Math.min(baseR * 3.2, Math.max(baseR, (Math.min(width, height) * 0.22) / Math.max(a.size, 0.004)));
}

function light(i: number, at: Vec3, level: number, delay = 0) {
  const here = visit, area = world.byId.get(i)!, far = Math.max(0.02, extent(area, at)), start = performance.now() + delay;
  // 나라가 화면보다 크면 조금 물러나 불이 번지는 모습을 다 보여 준다
  const seen = Math.min(far, area.size) * view.R;
  if (!tags.size && seen > Math.min(width, height) * 0.42) flyTo({ R: Math.max(baseR, (view.R * Math.min(width, height) * 0.42) / seen) }, 1300);
  const w = Math.max(0.006, Math.min(0.07, far * 0.16)), end = far + w * 6;
  const wave: Wave = { id: i, from: at, radius: 0, level, ring: 1, width: w };
  waves.push(wave);
  const dur = still.matches ? 700 : 1900;
  animate((now) => {
    const t = Math.min(1, Math.max(0, (now - start) / dur));
    if (still.matches) Object.assign(wave, { radius: 9, ring: 0, level: level * t });
    else { wave.radius = end * (1 - (1 - t) ** 2.4); wave.ring = (1 - t) ** 1.5 + 0.0011; }
    if (here !== visit) return false;
    if (t < 1) return true;
    waves = waves.filter((q) => q !== wave);
    lit.set(i, Math.max(level, lit.get(i) ?? 0));
    globe.setLit(lit);
    return false;
  });
}

function showHint(i: number, hint: Hint) {
  const [lon, lat] = world.byId.get(i)!.center;
  if (hint.km >= 1000 && view.R > baseR * 1.6) flyTo({ R: baseR * 1.25 }, 900);
  const len = Math.min(0.55, 170 / Math.min(view.R, baseR * 1.25)), b = hint.bearing * RAD, p: number[] = [];
  const start = lat * RAD;
  for (let k = 0; k <= 40; k++) {
    const d = (len * k) / 40, y = Math.asin(Math.sin(start) * Math.cos(d) + Math.cos(start) * Math.sin(d) * Math.cos(b));
    const x = lon * RAD + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(start), Math.cos(d) - Math.sin(start) * Math.sin(y));
    p.push(wrapLon(x / RAD), y / RAD);
  }
  globe.setHint([{ points: p, fade: true }]);
  fx.hint = 0;
  fadeTo('hint', 1, 500);
}

function showName(text: string, i: number) {
  const { center, polys } = world.byId.get(i)!;
  // 가장 큰 땅의 북쪽 끝 위에 이름을 둔다
  const main = polys.find((p) => center[0] >= p.box[0] && center[0] <= p.box[2] && center[1] >= p.box[1] && center[1] <= p.box[3]);
  tag = toVec(...center);
  tagTop = toVec(center[0], main?.box[3] ?? center[1]);
  nameTag.textContent = text;
  // 위의 문제와 안내문을 가리지 않는다
  const above = [...document.querySelectorAll('header > *')].filter((el) => el !== note || note.textContent).map((el) => el.getBoundingClientRect());
  nameFloor = Math.max(...above.filter((r) => r.height && r.right > view.cx).map((r) => r.bottom), 40) + 26;
  nameTag.classList.remove('show');
  void nameTag.offsetWidth;
  nameTag.classList.add('show');
  invalidate();
}
let nameFloor = 150;
function placeName() {
  const p = tag && project(view, tag), top = tagTop && project(view, tagTop);
  if (!p) { nameTag.style.visibility = 'hidden'; return; }
  const half = nameTag.offsetWidth / 2 + 14;
  nameTag.style.visibility = '';
  nameTag.style.transform = `translate(${Math.min(width - half, Math.max(half, p[0]))}px, ${Math.max(nameFloor, Math.max(p[1] - height * 0.3, (top ?? p)[1] - 30))}px) translate(-50%, -50%)`;
}

function placeTags() {
  for (const [id, el] of tags) {
    const p = project(view, toVec(...world.byId.get(id)!.center));
    el.style.visibility = p ? '' : 'hidden';
    const half = el.offsetWidth / 2 + 6;
    if (p) el.style.transform = `translate(${p[0] > 0 && p[0] < width ? Math.min(width - half, Math.max(half, p[0])) : p[0]}px, ${p[1]}px) translate(-50%, -50%)`;
  }
}

const batchNo = (no: number) => (play?.kind === 'endless' ? (no - 1) % 5 : no - 1);
function mark(no: number, level: number) {
  const li = progress.children[batchNo(no)] as HTMLElement;
  li.className = level ? 'lit' : 'dark';
  li.style.setProperty('--level', String(level / 100));
}
function drawProgress(state: State | null) {
  progress.replaceChildren(...Array.from({ length: state?.total ?? 0 }, (_, k) => {
    const li = document.createElement('li'), r = state!.results[k];
    if (r) { li.className = r.level ? 'lit' : 'dark'; li.style.setProperty('--level', String(r.level / 100)); }
    else if (state!.question && batchNo(state!.question.no) === k) li.className = 'now';
    return li;
  }));
  progress.setAttribute('aria-label', state ? `${state.total}문제 가운데 ${state.results.length}문제를 풀었어요` : '');
}

/** 오늘의 지구에는 오늘 켠 나라만, 나머지 화면에는 지금까지 켠 나라를 모두 켠다 */
function relight(mine?: Lit[]) {
  waves = [];
  if (mine || mode === 'daily') { lit.clear(); names = new Map(); }
  lit.set(HOME, 1); names.set(HOME, '대한민국');
  for (const c of mine ?? []) { lit.set(c.id, c.level / 100); names.set(c.id, c.name); }
  if (mode === 'daily') for (const r of play?.results ?? []) for (const c of r.countries) if (r.level) { lit.set(c.id, r.level / 100); names.set(c.id, c.name); }
  globe.setLit(lit);
}

/** play에 담긴 지금 상태를 화면에 옮긴다 */
function next() {
  busy = false;
  select(undefined);
  order = [];
  showTags([]);
  nameTag.classList.remove('show');
  if (fx.hint) fadeTo('hint', 0, 200);
  drawProgress(play);
  const q = play!.question;
  document.body.dataset.kind = q?.kind ?? '';
  picture.hidden = !q?.image;
  if (!q) return finish();
  if (q.image) { picture.alt = q.kind === 'flag' ? '문제로 나온 국기' : '문제로 나온 나라의 밤 불빛'; loadPicture(q.image); }
  else picture.removeAttribute('src');
  ask.textContent = {
    name: `${q.text}${topic(q.text ?? '')} 어디에 있을까요?`, flag: '이 국기를 쓰는 나라는 어디일까요?',
    capital: `수도가 ${q.text}인 나라는 어디일까요?`, light: '이 불빛은 어느 나라일까요?', population: '인구가 많은 순서대로 눌러 보세요',
  }[q.kind];
  note.textContent = q.kind === 'population' ? orderNote() : everPicked ? '' : '지구를 돌려 찾아서 눌러 보세요.';
  if (q.choices) {
    showTags(q.choices);
    const { lon, lat, R } = groupView(width, height, q.choices.map((c) => world.byId.get(c.id)!.center));
    flyTo({ lon, lat, R }, 1500);
    guide = flight;
  } else if (view.R > baseR * 1.15) { flyTo({ R: baseR }, 1000); guide = flight; }
  const last = q.wrong.at(-1);
  if (last) showWrong(last);
}

let pictureTries = 0;
function loadPicture(url: string) { pictureTries = 0; picture.src = url; }
picture.addEventListener('error', () => {
  const url = play?.question?.image;
  if (url && pictureTries++ < 5) setTimeout(() => { if (play?.question?.image === url) picture.src = `${url}?again=${pictureTries}`; }, 700 * pictureTries);
});

function finish() {
  const levels = play!.results.map((r) => r.level);
  ask.textContent = summary(levels).slice(0, -1);
  note.textContent = play!.today ? '새 문제는 자정에 나와요.' : '';
  buttons([
    ['공유하기', () => void share(play!).then((said) => { note.textContent = said || note.textContent; })],
    ['내 지구', () => go('mine')],
    ['다른 게임', () => go('home')],
    ...(play!.today ? [] : [['오늘의 지구', () => { sessionStorage.clear(); void open('daily'); }] as Button]),
  ]);
  showAround(play!.results.filter((r) => r.level).flatMap((r) => r.countries.map((c) => c.id)));
}

/** 물러나서 지구를 한 바퀴 천천히 돌려 켜진 불빛을 보여 준다. 만지면 멈춘다 */
function showAround(ids: number[]) {
  const sum = ids.map((i) => toVec(...world.byId.get(i)!.center)).reduce<Vec3>((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], [0, 0, 0]);
  const [lon, lat] = Math.hypot(...sum) > 0.05 ? toLonLat(sum.map((v) => v / Math.hypot(...sum)) as Vec3) : [view.lon, view.lat];
  flyTo({ lon, lat: Math.max(-25, Math.min(35, lat)), R: baseR * 0.9 }, 2200);
  if (still.matches) return;
  const arriving = flight, started = performance.now() + 3400;
  let last = started;
  turning = animate((now) => {
    if (now < started) return flight === arriving || flight === null;
    const t = (now - started) / 40000, speed = Math.min(1, t * 20, (1 - t) * 20) * (360 / 38000);
    view.lon = wrapLon(view.lon + speed * (now - last));
    last = now;
    return t < 1;
  });
}

type Button = [string, () => void, string?]; // 글자, 할 일, 작은 설명
function buttons(list: Button[]) {
  actions.className = '';
  actions.replaceChildren(...list.map(([text, act, about]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = text;
    if (about) { const small = document.createElement('small'); small.textContent = about; b.append(small); }
    b.addEventListener('click', act);
    return b;
  }));
}
const soundButton = (): Button => [soundOn() ? '소리 끄기' : '소리 켜기', () => { toggleSound(); const b = actions.lastElementChild!; b.textContent = soundOn() ? '소리 끄기' : '소리 켜기'; }];

const go = (to: Mode) => { location.hash = to; };
addEventListener('hashchange', () => void open(where()));
const modes: Mode[] = ['home', 'daily', 'endless', 'mine', 'name', 'flag', 'capital', 'light', 'population'];
const where = (): Mode => modes.find((m) => location.hash === `#${m}`) ?? (TEST ? 'daily' : 'home');

/** 화면을 옮긴다. 서버에 닿지 않으면 닿을 때까지 다시 묻는다 */
async function open(to: Mode) {
  const here = ++visit;
  mode = to;
  busy = true;
  document.body.dataset.mode = to;
  stopFlight();
  buttons([]);
  select(undefined);
  showTags([]);
  nameTag.classList.remove('show');
  if (to === 'home') return showHome(here);
  let mine: Lit[] | undefined, total = 0, state: State | null = null;
  for (;;) {
    try {
      const [a, b] = await Promise.all([to === 'mine' ? null : to === 'daily' || to === 'endless' ? begin(to) : begin('endless', to), to === 'daily' ? null : myGlobe()]);
      state = a; mine = b?.lit; total = b?.total ?? 0;
      break;
    } catch (error) {
      console.error(error);
      if (here !== visit) return;
      note.textContent = '서버에 연결하고 있어요.';
      await wait(3000);
    }
  }
  if (here !== visit) return;
  play = state;
  relight(mine);
  if (to === 'mine') {
    showMine(mine!, total);
    return;
  }
  next();
  if (play!.done) return;
  buttons([['그만하기', () => go('home')]]);
  actions.className = 'corner';
}

/** 처음 화면. 무엇을 풀지 고른다 */
function showHome(here: number) {
  play = null;
  busy = false;
  document.body.dataset.kind = '';
  if (fx.hint) fadeTo('hint', 0, 200);
  picture.hidden = true;
  drawProgress(null);
  relight();
  ask.textContent = '어떤 게임을 할까요?';
  note.textContent = '맞히면 그 나라에 불이 켜져요.';
  buttons([
    ['오늘의 지구', () => go('daily'), '매일 새로운 다섯 문제'], ['나라 찾기', () => go('name'), '이름을 보고 찾기'],
    ['국기 맞히기', () => go('flag'), '국기를 보고 찾기'], ['수도 맞히기', () => go('capital'), '수도를 보고 찾기'],
    ['불빛 맞히기', () => go('light'), '밤 불빛을 보고 찾기'], ['인구 순서', () => go('population'), '네 나라를 많은 순서로'],
    ['모두 섞기', () => go('endless'), '다섯 가지를 끝없이'], ['내 지구', () => go('mine'), '지금까지 켠 나라'],
  ]);
  actions.className = 'menu';
  showAround([HOME]);
  // 전에 켠 나라가 있으면 켠다. 서버가 늦거나 닿지 않아도 게임은 고를 수 있다
  void myGlobe().then(({ lit: mine }) => { if (here === visit) relight(mine); }, console.error);
}

function showMine(mine: Lit[], total: number) {
  busy = false;
  document.body.dataset.kind = '';
  if (fx.hint) fadeTo('hint', 0, 200);
  picture.hidden = true;
  drawProgress(null);
  ask.textContent = mine.length === total ? '온 지구에 불이 켜졌어요' : `${total}개국 가운데 ${mine.length}곳이 켜져 있어요`;
  note.textContent = mine.length > 1 ? '켜진 나라를 누르면 이름이 보여요.' : '문제를 맞히면 이 지구에 불빛이 쌓여요.';
  buttons([['게임 고르기', () => go('home')], soundButton()]);
  showAround(mine.map((c) => c.id));
}

// 다 풀고 열어 둔 채로 날이 바뀌면 새 문제를 연다
document.addEventListener('visibilitychange', () => {
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  if (!document.hidden && mode === 'daily' && play?.done && play.date < today) void open('daily');
});

// ── 조작 ────────────────────────────────────────────────
const pointers = new Map<number, { x: number; y: number }>();
let press: { x: number; y: number; ok: boolean } | null = null, moves: { t: number; x: number; y: number }[] = [];

const isMoving = () => Math.hypot(spin.x, spin.y) > 0.05 || flight !== null;

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  // 돌고 있거나 움직이는 지구를 누르면 멈추기만 한다
  const moving = isMoving();
  if (!busy && !guiding()) stopFlight();
  press = { x: e.clientX, y: e.clientY, ok: pointers.size === 1 && !moving && e.button === 0 };
  if (pointers.size > 1) press.ok = false;
  moves = [];
  reticle.hidden = true;
});
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const old = { ...p };
  if (guiding()) { p.x = e.clientX; p.y = e.clientY; return; }
  if (pointers.size === 1) {
    if (press?.ok && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 8) return;
    if (press) press.ok = false;
    canvas.classList.add('dragging');
    p.x = e.clientX; p.y = e.clientY;
    rotate(p.x - old.x, p.y - old.y);
    moves.push({ t: e.timeStamp, x: p.x, y: p.y });
    if (moves.length > 8) moves.shift();
  } else {
    const other = [...pointers].find(([id]) => id !== e.pointerId)![1];
    p.x = e.clientX; p.y = e.clientY;
    const mx = (p.x + other.x) / 2, my = (p.y + other.y) / 2;
    rotate((p.x - old.x) / 2, (p.y - old.y) / 2);
    zoomAt(mx, my, Math.hypot(p.x - other.x, p.y - other.y) / Math.max(1, Math.hypot(old.x - other.x, old.y - other.y)));
  }
});
const release = (e: PointerEvent) => {
  if (!pointers.delete(e.pointerId)) return;
  if (pointers.size) return;
  canvas.classList.remove('dragging');
  if (press?.ok && e.type === 'pointerup') onTap(press.x, press.y, e.pointerType === 'touch' ? TOUCH_RADIUS : MOUSE_RADIUS);
  else if (!still.matches) {
    const recent = moves.filter((m) => e.timeStamp - m.t < 90), a = recent[0], b = recent.at(-1);
    if (a && b && b.t > a.t) {
      const cap = (v: number) => Math.max(-3.2, Math.min(3.2, v));
      spin.x = cap((b.x - a.x) / (b.t - a.t)); spin.y = cap((b.y - a.y) / (b.t - a.t));
      invalidate();
    }
  }
  press = null;
};
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (guiding()) return;
  stopFlight();
  zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0022) * (e.deltaMode ? 18 : 1)));
}, { passive: false });

addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || (guiding() && e.key !== 'Tab')) return;
  if ((e.target as Element).closest?.('button') && (e.key === 'Enter' || e.key === ' ')) return;
  const step = e.shiftKey ? 14 : 52, arrows: Record<string, [number, number]> = {
    ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step],
  };
  const arrow = arrows[e.key];
  if (arrow) { stopFlight(); rotate(...arrow); }
  else if (e.key === '+' || e.key === '=') zoomAt(view.cx, view.cy, 1.35);
  else if (e.key === '-') zoomAt(view.cx, view.cy, 1 / 1.35);
  else if (e.key === 'Enter' || e.key === ' ') { if (!e.repeat && !flight) onTap(view.cx, view.cy, MOUSE_RADIUS); }
  else if (e.key === 'Escape') select(undefined);
  else return;
  e.preventDefault();
  reticle.hidden = false;
});

function layout() {
  const old = baseR;
  width = innerWidth; height = innerHeight;
  const { home, cx, cy } = frameOf(width, height);
  baseR = home;
  view.R *= baseR / old;
  view.cx = cx; view.cy = cy;
  reticle.style.left = `${view.cx}px`; reticle.style.top = `${view.cy}px`;
  globe.resize(width, height, Math.min(2, devicePixelRatio || 1) * COARSE);
  invalidate();
}

// ── 시작 ────────────────────────────────────────────────
const image = async (name: string) => createImageBitmap(await (await fetch(`/map/${name}`)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });

async function start() {
  const files = [image('ids.png'), image('land.webp'), image('lights.webp')] as const;
  world = decode((await (await fetch('/map/borders.json')).json()) as BordersFile);
  globe = new Globe(canvas, world);
  view.R = baseR;
  layout();
  const first = open(where());
  const [ids, land, lights] = await Promise.all(files);
  globe.setImage('ids', ids); globe.setImage('land', land); globe.setImage('lights', lights);
  addEventListener('resize', layout);
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  await Promise.race([first, wait(4000)]); // 서버가 늦어도 지구는 보여 준다
  invalidate();
  canvas.classList.add('ready');
  canvas.focus({ preventScroll: true });
  if (Math.min(width, height) >= 600 && globe.gl.getParameter(globe.gl.MAX_TEXTURE_SIZE) >= 8192) void sharpen();
}

/** 첫 화면이 나온 뒤 더 선명한 그림으로 바꾼다. 돌리는 중에는 기다린다 */
async function sharpen() {
  await wait(2500);
  for (const [name, file] of [['lights', 'lights-hi.webp'], ['land', 'land-hi.webp']] as const) {
    const img = await image(file);
    while (frame || pointers.size) await wait(200);
    globe.setImage(name, img);
    invalidate();
    await wait(300);
  }
  canvas.dataset.sharp = 'true';
}

start().catch((error: unknown) => {
  console.error(error);
  ask.textContent = '지구를 그릴 수 없어요';
  note.textContent = '이 브라우저에서 WebGL2가 꺼져 있는지 확인해 주세요.';
});

if (import.meta.env.MODE === 'test') Object.assign(window, {
  wm: {
    view, waves: () => waves.length, drawn: () => drawn, home: () => baseR,
    look(lon: number, lat: number, R: number) { stopFlight(); Object.assign(view, { lon, lat, R }); select(undefined); },
    moving: isMoving, flying: () => flight !== null,
    busy: () => flight !== null || frame !== 0,
    at: (i: number) => project(view, toVec(...world.byId.get(i)!.center)),
    dark() { lit.clear(); globe.setLit(lit); invalidate(); },
    lit(ids: number[], level = 1) { for (const i of ids) lit.set(i, level); globe.setLit(lit); invalidate(); },
  },
});
