import { Globe, type Wave } from './globe.ts';
import { collected, createArcade, HOME, load, TOTAL, type Game } from './arcade.ts';
import { play as sound, soundOn, toggleSound } from './sound.ts';
import { clampLat, frame as frameOf, MAX_R, project, RAD, toLonLat, toVec, unproject, wrapLon, type Vec3, type View } from './view.ts';
import { decode, extent, MOUSE_RADIUS, resolveTap, TOUCH_RADIUS, type BordersFile, type World } from './world.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('globe'), ask = $('ask'), note = $('note'), nameTag = $('name'), reticle = $('reticle');
const actions = $('actions'), shade = $('shade');
const still = matchMedia('(prefers-reduced-motion: reduce)');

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
const fx = { picked: 0 };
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
    if (shown) { globe.draw(view, waves, fx); drawn++; }
    shade.style.opacity = String(Math.min(1, Math.max(0, (view.R / baseR - 1.05) * 3))); // 확대하면 땅과 글자가 겹친다
    placeName();
  }
  frame = spin.x || spin.y || animations.size || dirty ? requestAnimationFrame(tick) : 0;
}
let drawn = 0;
// 지도를 다 받기 전에는 그리지 않는다. 보이지 않는 캔버스는 브라우저가 속도를 맞춰 주지 않아, 느린 그래픽카드에 일이 끝없이 밀린다
let shown = false;

const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
let flight: Animation | null = null, turning: Animation | null = null;
function stopFlight() {
  for (const a of [flight, turning]) if (a) animations.delete(a);
  flight = turning = null; spin.x = spin.y = 0;
}

function flyTo(to: { lon?: number; lat?: number; R?: number }, ms = 900) {
  stopFlight();
  const unit = baseR; // 움직이는 동안 화면 크기가 바뀌면 그만큼 함께 바꾼다
  const from = { ...view }, dlon = wrapLon((to.lon ?? view.lon) - view.lon), lat = clampLat(to.lat ?? view.lat), R = to.R ?? view.R;
  const start = performance.now(), dur = still.matches ? 0 : ms;
  flight = animate((now) => {
    const t = dur ? Math.min(1, (now - start) / dur) : 1, k = ease(Math.max(0, t));
    view.lon = wrapLon(from.lon + dlon * k);
    view.lat = from.lat + (lat - from.lat) * k;
    view.R = from.R * (R / from.R) ** k * (baseR / unit);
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
type Mode = 'home' | 'mine' | Game; // mine: 지금까지 찾은 나라, Game: 60초 게임
let mode: Mode = 'home', visit = 0; // visit: 화면을 옮기면 앞 화면의 연출이 이어지지 않게 한다
let tag: Vec3 | null = null, tagTop: Vec3 | null = null;
let names = new Map<number, string>(); // 이미 켠 나라의 이름
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let fading: Animation | null = null;
function fadePicked(to: number, ms: number) {
  // 앞서 시작한 효과가 나중에 끝나며 값을 되돌리지 않게 멈춘다
  if (fading) animations.delete(fading);
  const from = fx.picked, start = performance.now();
  fading = animate((now) => {
    const t = Math.min(1, Math.max(0, (now - start) / ms));
    fx.picked = from + (to - from) * t;
    return t < 1;
  });
}

function select(i: number | undefined) {
  canvas.dataset.selected = i === undefined ? '' : String(i);
  outlineAll(i === undefined ? [] : [i]);
}
function outlineAll(ids: number[]) {
  if (!ids.length) return fadePicked(0, 180);
  globe.setPicked(ids.map((i) => world.byId.get(i)!));
  fx.picked = 0;
  fadePicked(1, 160);
}

function onTap(x: number, y: number, radius: number) {
  if (arcade.on()) return arcade.tap(x, y, radius);
  if (mode !== 'mine') return; // 첫 화면의 지구는 돌려 보기만 한다
  const tap = resolveTap(world, view, x, y, radius);
  canvas.dataset.tap = tap.kind;
  if (tap.kind === 'none') return select(undefined);
  if (tap.kind === 'other') { select(undefined); note.textContent = `${tap.name}? 거긴 문제에 안 나와!`; return; }
  if (tap.kind === 'zoom') {
    const [lon, lat] = toLonLat(tap.at);
    select(undefined);
    note.textContent = '작은 나라가 많아서 확대!';
    return flyTo({ lon, lat, R: tap.R }, 650);
  }
  select(tap.i);
  sound('pick');
  const name = names.get(tap.i);
  if (name) showName(name, tap.i); else nameTag.classList.remove('show');
  note.textContent = name ? '' : '아직 못 찾은 나라!';
}

function light(i: number, at: Vec3) {
  const here = visit, area = world.byId.get(i)!, far = Math.max(0.02, extent(area, at)), start = performance.now();
  const w = Math.max(0.006, Math.min(0.07, far * 0.16)), end = far + w * 6;
  const wave: Wave = { id: i, from: at, radius: 0, level: 1, ring: 1, width: w };
  waves.push(wave);
  animate((now) => {
    const t = Math.min(1, Math.max(0, (now - start) / 700));
    if (still.matches) Object.assign(wave, { radius: 9, ring: 0, level: t });
    else { wave.radius = end * (1 - (1 - t) ** 2.4); wave.ring = (1 - t) ** 1.5 + 0.0011; }
    if (here !== visit) return false;
    if (t < 1) return true;
    waves = waves.filter((q) => q !== wave);
    lit.set(i, 1);
    globe.setLit(lit);
    return false;
  });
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

/** 60초 게임에서 지금까지 찾은 나라를 모두 켠다 */
function relight() {
  waves = []; lit.clear(); names = new Map([[HOME, '대한민국']]);
  for (const id of collected()) lit.set(id, 1);
  globe.setLit(lit);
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

const speaker = document.querySelector<HTMLButtonElement>('#sound')!;
const drawSpeaker = () => { speaker.textContent = soundOn() ? '소리 끄기' : '소리 켜기'; };
speaker.addEventListener('click', () => { toggleSound(); drawSpeaker(); });
drawSpeaker();

const go = (to: Mode) => { location.hash = to; };
addEventListener('hashchange', () => open(where()));
const modes: Mode[] = ['home', 'mine', 'name', 'flag', 'capital', 'people'];
const where = (): Mode => modes.find((m) => location.hash === `#${m}`) ?? 'home';

/** 화면을 옮긴다 */
function open(to: Mode) {
  visit++;
  mode = to;
  document.body.dataset.mode = to;
  stopFlight();
  actions.replaceChildren();
  select(undefined);
  nameTag.classList.remove('show');
  if (to === 'mine') return showMine();
  if (to !== 'home') return void arcade.start(to);
  relight();
  arcade.home();
  showAround([HOME]);
}
function button(text: string, act: () => void) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = text;
  b.addEventListener('click', act);
  actions.replaceChildren(b);
}
const arcade = createArcade({
  resolve(x, y, radius) { const tap = resolveTap(world, view, x, y, radius); canvas.dataset.tap = tap.kind; return tap; },
  reset(start) { if (view.R > baseR * 1.15 || start && view.R < baseR * 0.95) flyTo({ R: baseR }, 300); },
  look(id, name) { const [lon, lat] = world.byId.get(id)!.center; flyTo({ lon, lat }, 500); if (name) showName(name, id); }, // 돌리기만 하고 크기는 그대로 둔다
  light: (id, at) => light(id, at ?? toVec(...world.byId.get(id)!.center)),
  clear() { waves = []; lit.clear(); names = new Map(); globe.setLit(lit); invalidate(); },
  outline(ids) { if (!ids.length) nameTag.classList.remove('show'); outlineAll(ids); },
  around: (ids) => showAround(ids.length ? ids : [HOME]),
  go: (to) => { location.hash = to; },
});

/** 60초 게임에서 찾은 나라를 모두 켜서 보여 준다 */
function showMine() {
  const here = visit;
  arcade.close();
  relight();
  const mine = collected();
  ask.textContent = mine.size >= TOTAL ? `${TOTAL}개국 전부 정복!` : `${TOTAL}개국 중 ${mine.size}개국 찾음`;
  note.textContent = '나라를 콕 누르면 이름이 나와!';
  button('게임 고르기', () => go('home'));
  showAround([...mine]);
  void load().then((cards) => { if (here === visit) for (const c of cards) if (mine.has(c.id)) names.set(c.id, c.name); }).catch(() => {});
}

// ── 조작 ────────────────────────────────────────────────
const pointers = new Map<number, { x: number; y: number }>();
let press: { x: number; y: number; ok: boolean } | null = null, moves: { t: number; x: number; y: number }[] = [];

const isMoving = () => Math.hypot(spin.x, spin.y) > 0.05 || flight !== null;

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  // 돌고 있거나 움직이는 지구를 누르면 멈추기만 한다
  // 60초 게임에서는 거의 멈춘 지구를 누르면 답으로 받는다. 빠르게 도는 동안에는 답을 겨눌 수 없으므로 멈추기만 한다
  const moving = arcade.on() ? Math.hypot(spin.x, spin.y) > 0.2 : isMoving();
  stopFlight();
  press = { x: e.clientX, y: e.clientY, ok: pointers.size === 1 && !moving && e.button === 0 };
  if (pointers.size > 1) press.ok = false;
  moves = [];
  reticle.hidden = true;
});
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const old = { ...p };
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
  stopFlight();
  zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0022) * (e.deltaMode ? 18 : 1)));
}, { passive: false });

addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if ((e.target as Element).closest?.('button') && (e.key === 'Enter' || e.key === ' ')) return;
  if (arcade.key(e.key)) return e.preventDefault();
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
class Unreachable extends Error {}
async function mapFile(name: string): Promise<Blob> {
  for (let tries = 0; ; tries++) {
    try {
      const r = await fetch(`/map/${name}`, { signal: AbortSignal.timeout(30_000) });
      if (r.ok) return await r.blob();
    } catch (error) { console.error(error); }
    if (tries === 4) throw new Unreachable(name);
    await wait(500 * 2 ** tries);
  }
}
const image = async (name: string) => createImageBitmap(await mapFile(name), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });

async function start() {
  const files = Promise.all([image('ids.png'), image('land.webp'), image('lights.webp')]);
  files.catch(() => {}); // 국경을 기다리는 동안 먼저 실패해도 아래에서 한 번만 알린다
  world = decode(JSON.parse(await (await mapFile('borders.json')).text()) as BordersFile);
  globe = new Globe(canvas, world);
  view.R = baseR;
  layout();
  addEventListener('resize', layout);
  open(where());
  const [ids, land, lights] = await files;
  globe.setImage('ids', ids); globe.setImage('land', land); globe.setImage('lights', lights);
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  shown = true;
  invalidate();
  canvas.classList.add('ready');
  canvas.focus({ preventScroll: true });
  if (Math.min(width, height) >= 600 && globe.gl.getParameter(globe.gl.MAX_TEXTURE_SIZE) >= 8192) sharpen().catch(() => {}); // 못 받으면 처음 그림으로 둔다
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
  if (error instanceof Unreachable) {
    visit++; // 뒤에서 준비하던 첫 화면은 그만둔다
    arcade.close();
    stopFlight(); // 보이지 않는 지구를 뒤에서 계속 그리지 않는다
    document.body.dataset.mode = 'error';
    ask.textContent = '지도를 받지 못했어요';
    note.textContent = '연결을 확인하고 다시 받아 주세요.';
    button('다시 받기', () => location.reload());
    return;
  }
  ask.textContent = '지구를 그릴 수 없어요';
  note.textContent = '이 브라우저에서 WebGL2가 꺼져 있는지 확인해 주세요.';
});

if (import.meta.env.MODE === 'test') Object.assign(window, {
  wm: {
    view, waves: () => waves.length, drawn: () => drawn, home: () => baseR,
    look(lon: number, lat: number, R: number) { stopFlight(); Object.assign(view, { lon, lat, R }); select(undefined); },
    arcade, moving: isMoving, flying: () => flight !== null,
    busy: () => flight !== null || frame !== 0,
    at: (i: number) => project(view, toVec(...world.byId.get(i)!.center)),
    dark() { lit.clear(); globe.setLit(lit); invalidate(); },
    lit(ids: number[], level = 1) { for (const i of ids) lit.set(i, level); globe.setLit(lit); invalidate(); },
  },
});
