import { Globe, type Wave } from './globe.ts';
import { question, submit, total, type Hint } from './temp-judge.ts';
import { clampLat, MAX_R, project, RAD, toLonLat, toVec, unproject, wrapLon, type Vec3, type View } from './view.ts';
import { decode, extent, MOUSE_RADIUS, resolveTap, TOUCH_RADIUS, type BordersFile, type World } from './world.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('globe'), ask = $('ask'), note = $('note'), nameTag = $('name'), progress = $('progress'), reticle = $('reticle');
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

function tick(now: number) {
  frame = 0;
  const dt = Math.min(50, now - last);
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
    placeName();
    drawn++;
  }
  if (spin.x || spin.y || animations.size) frame = requestAnimationFrame(tick);
}
let drawn = 0;

const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
let flight: Animation | null = null;
function stopFlight() { if (flight) animations.delete(flight); flight = null; spin.x = spin.y = 0; }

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
let selected: number | undefined, busy = false, everPicked = false, index = 0;
let tag: Vec3 | null = null, tagTop: Vec3 | null = null;
const wrong = new Set<number>();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const object = (w: string) => ((w.charCodeAt(w.length - 1) - 0xac00) % 28 ? '을' : '를');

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
  if (i === undefined) return fadeTo('picked', 0, 180);
  globe.setPicked(world.byId.get(i)!);
  fx.picked = 0;
  fadeTo('picked', 1, 160);
}

function onTap(x: number, y: number, radius: number) {
  if (busy) return;
  const tap = resolveTap(world, view, x, y, radius, selected);
  canvas.dataset.tap = tap.kind;
  if (tap.kind === 'none') return select(undefined);
  if (tap.kind === 'other') { select(undefined); note.textContent = `${tap.name}. 문제에 나오지 않는 곳이에요.`; return; }
  if (tap.kind === 'zoom') {
    const [lon, lat] = toLonLat(tap.at);
    select(undefined);
    return flyTo({ lon, lat, R: tap.R }, 650);
  }
  if (tap.i !== selected) {
    select(tap.i);
    if (fx.hint) fadeTo('hint', 0, 250);
    if (wrong.has(tap.i)) note.textContent = '이미 골랐던 나라예요.';
    else if (!everPicked) note.textContent = '한 번 더 누르면 확정돼요.';
    else note.textContent = '';
    everPicked = true;
    return;
  }
  if (!wrong.has(tap.i)) void confirm(tap.i, tap.at);
}

async function confirm(i: number, at: Vec3) {
  busy = true;
  const v = await submit(i);
  select(undefined);
  if (v.result === 'correct') {
    note.textContent = '';
    showName(v.name, i);
    mark(v.level);
    light(i, at, v.level);
    await wait(2700);
    next();
  } else if (v.result === 'wrong') {
    wrong.add(i);
    showHint(i, v.hint);
    note.textContent = `${v.name}${object(v.name)} 골랐어요. 정답은 ${v.hint.direction}쪽으로 약 ${v.hint.km.toLocaleString('ko')}km. ${v.left === 2 ? '두' : '한'} 번 남았어요.`;
    busy = false;
  } else {
    const area = world.byId.get(v.answer.id)!;
    mark(0);
    note.textContent = '정답은 여기예요.';
    flyTo({ lon: area.center[0], lat: area.center[1], R: frameR(area.i) }, 1500);
    await wait(still.matches ? 200 : 1300);
    globe.setPicked(area);
    fadeTo('picked', 0.8, 400);
    showName(v.answer.name, area.i);
    await wait(2900);
    fadeTo('picked', 0, 400);
    next();
  }
}

/** 그 나라가 화면에 알맞게 들어오는 크기 */
function frameR(i: number) {
  const a = world.byId.get(i)!;
  return Math.min(MAX_R * 0.5, Math.max(baseR, (Math.min(width, height) * 0.22) / Math.max(a.size, 0.004)));
}

function light(i: number, at: Vec3, level: number) {
  const area = world.byId.get(i)!, far = Math.max(0.02, extent(area, at)), start = performance.now();
  // 나라가 화면보다 크면 조금 물러나 불이 번지는 모습을 다 보여 준다
  const seen = Math.min(far, area.size) * view.R;
  if (seen > Math.min(width, height) * 0.42) flyTo({ R: Math.max(baseR, (view.R * Math.min(width, height) * 0.42) / seen) }, 1300);
  const w = Math.max(0.006, Math.min(0.07, far * 0.16)), end = far + w * 6;
  const wave: Wave = { id: i, from: at, radius: 0, level, ring: 1, width: w };
  waves.push(wave);
  const dur = still.matches ? 700 : 1900;
  animate((now) => {
    const t = Math.min(1, Math.max(0, (now - start) / dur));
    if (still.matches) Object.assign(wave, { radius: 9, ring: 0, level: level * t });
    else { wave.radius = end * (1 - (1 - t) ** 2.4); wave.ring = (1 - t) ** 1.5 + 0.0011; }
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
  nameTag.classList.remove('show');
  void nameTag.offsetWidth;
  nameTag.classList.add('show');
  invalidate();
}
function placeName() {
  const p = tag && project(view, tag), top = tagTop && project(view, tagTop);
  if (!p) { nameTag.style.visibility = 'hidden'; return; }
  const half = nameTag.offsetWidth / 2 + 14;
  nameTag.style.visibility = '';
  nameTag.style.transform = `translate(${Math.min(width - half, Math.max(half, p[0]))}px, ${Math.max(150, Math.max(p[1] - height * 0.3, (top ?? p)[1] - 30))}px) translate(-50%, -50%)`;
}

function mark(level: number) {
  const li = progress.children[index] as HTMLElement;
  li.className = level ? 'lit' : 'dark';
  li.style.setProperty('--level', String(level));
}
function next() {
  wrong.clear();
  busy = false;
  if (fx.hint) fadeTo('hint', 0, 200);
  const q = question();
  if (!q) {
    index = total;
    ask.textContent = '다섯 나라를 모두 풀었어요';
    note.textContent = '';
    busy = true;
    return flyTo({ R: baseR }, 1600);
  }
  index = [...progress.children].filter((li) => li.matches('.lit, .dark')).length;
  progress.children[index]?.classList.add('now');
  ask.textContent = q.ask;
  note.textContent = everPicked ? '' : '지구를 돌려 찾아서 눌러 보세요.';
  if (view.R > baseR * 1.15) flyTo({ R: baseR }, 1200);
}

// ── 조작 ────────────────────────────────────────────────
const pointers = new Map<number, { x: number; y: number }>();
let press: { x: number; y: number; ok: boolean } | null = null, moves: { t: number; x: number; y: number }[] = [];

const isMoving = () => Math.hypot(spin.x, spin.y) > 0.05 || flight !== null;

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  // 돌고 있거나 움직이는 지구를 누르면 멈추기만 한다
  const moving = isMoving();
  if (!busy) stopFlight();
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
  if (e.metaKey || e.ctrlKey || e.altKey) return;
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
  const tall = height > width;
  baseR = tall ? Math.min(width * 0.62, height * 0.4) : Math.min(height * 0.5, width * 0.46);
  view.R *= baseR / old;
  view.cx = width / 2;
  view.cy = tall ? height * 0.54 : baseR + 138;
  reticle.style.left = `${view.cx}px`; reticle.style.top = `${view.cy}px`;
  globe.resize(width, height, Math.min(2, devicePixelRatio || 1) * COARSE);
  invalidate();
}

// ── 시작 ────────────────────────────────────────────────
const image = async (name: string) => createImageBitmap(await (await fetch(`/map/${name}`)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });

async function start() {
  progress.append(...Array.from({ length: total }, () => document.createElement('li')));
  const files = [image('ids.png'), image('land.webp'), image('lights.webp')] as const;
  world = decode((await (await fetch('/map/borders.json')).json()) as BordersFile);
  globe = new Globe(canvas, world);
  view.R = baseR;
  layout();
  const [ids, land, lights] = await Promise.all(files);
  globe.setImage('ids', ids); globe.setImage('land', land); globe.setImage('lights', lights);
  lit.set(HOME, 1);
  globe.setLit(lit);
  addEventListener('resize', layout);
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  next();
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
    moving: isMoving,
    busy: () => flight !== null || frame !== 0,
    at: (i: number) => project(view, toVec(...world.byId.get(i)!.center)),
    lit(ids: number[], level = 1) { for (const i of ids) lit.set(i, level); globe.setLit(lit); invalidate(); },
  },
});
