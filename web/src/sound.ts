import { createMusic, TRACKS, type Music } from './music.ts';

// 소리는 파일 없이 만든다. 화면을 처음 누른 뒤에만 나므로 처음부터 켜 둔다.
const LOUD = 0.17; // 배경 음악의 크기. 효과음보다 작아야 한다
let music: Music | null = null, playing = false;
/** 들어올 때마다 무작위로 한 곡. 바로 전에 나온 곡은 연달아 나오지 않는다 */
function choose() {
  const last = Number(localStorage.getItem('track') ?? -1), rest = TRACKS.map((_, k) => k).filter((k) => k !== last);
  const k = rest[Math.floor(Math.random() * rest.length)]!;
  localStorage.setItem('track', String(k));
  return TRACKS[k]!;
}
let on = localStorage.getItem('sound') !== 'off', ctx: AudioContext | null = null, out: AudioNode;
export const soundOn = () => on;
export function toggleSound() {
  on = !on;
  localStorage.setItem('sound', on ? 'on' : 'off');
  if (on) { wake(); play('pick'); }
  music?.volume(on ? LOUD : 0, on ? 2 : 0.4);
  if (!on) setTimeout(rest, 700);
  return on;
}

/** 끄거나 화면이 가려지면 소리를 만드는 일도 멈춘다 */
function rest() { if (ctx && (!on || document.hidden)) void ctx.suspend(); }
/** 브라우저는 화면을 누르기 전에는 소리를 막는다. 처음 누를 때 음악을 시작한다 */
function wake() {
  if (!on || document.hidden || !navigator.userActivation?.hasBeenActive && !ctx) return;
  const c = ready();
  if (music) return;
  music = createMusic(c, c.destination, choose());
  music.fill(c.currentTime + 1);
  music.volume(LOUD, 5);
  music.pulse(playing);
  setInterval(() => { if (c.state === 'running') music!.fill(c.currentTime + 3); }, 1000);
}
for (const what of ['pointerup', 'keydown', 'click']) addEventListener(what, wake);
document.addEventListener('visibilitychange', () => (document.hidden ? rest() : wake()));

/** 60초 게임을 하는 동안에는 음악에 박을 더한다 */
export function pulse(now: boolean) { playing = now; music?.pulse(now); }

function ready(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext();
    const master = ctx.createGain(), echo = ctx.createDelay(1), back = ctx.createGain(), soft = ctx.createBiquadFilter();
    master.gain.value = 0.22; echo.delayTime.value = 0.29; back.gain.value = 0.34;
    soft.type = 'lowpass'; soft.frequency.value = 2400;
    master.connect(ctx.destination);
    master.connect(echo).connect(soft).connect(back).connect(echo);
    back.connect(ctx.destination);
    out = master;
  }
  void ctx.resume();
  return ctx;
}

function note(hz: number, at: number, long: number, loud: number, bend = 1, type: OscillatorType = 'sine') {
  const c = ctx!, t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(hz, t);
  if (bend !== 1) o.frequency.exponentialRampToValueAtTime(hz * bend, t + long);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(loud, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0008, t + long);
  o.connect(g).connect(out);
  o.start(t); o.stop(t + long + 0.05);
}

/** level: 불빛은 밝기, hit 는 연속으로 맞힌 수. 연속일수록 음이 높아진다 */
export function play(what: 'pick' | 'light' | 'wrong' | 'dark' | 'hit' | 'miss' | 'tick' | 'go' | 'end' | 'record', level = 100) {
  // 아직 아무것도 누르지 않았으면 쌓아 두지 않는다. 나중에 한꺼번에 울린다
  if (!on || !ctx && !navigator.userActivation?.hasBeenActive) return;
  ready();
  if (what === 'hit') { const hz = 523.3 * 2 ** (Math.min(level, 15) / 12); note(hz, 0, 0.12, 0.3, 1, 'triangle'); note(hz * 1.5, 0.06, 0.2, 0.3, 1, 'triangle'); }
  if (what === 'miss') note(160, 0, 0.28, 0.22, 0.55, 'square');
  if (what === 'tick') note(880, 0, 0.07, 0.22, 1, 'triangle');
  if (what === 'go') note(1174.7, 0, 0.35, 0.35, 1, 'triangle');
  if (what === 'end') [523.3, 392, 329.6].forEach((hz, k) => note(hz, k * 0.13, 0.3, 0.35, 1, 'triangle'));
  if (what === 'record') [523.3, 659.3, 784, 1046.5, 784, 1046.5].forEach((hz, k) => note(hz, k * 0.1, 0.3, 0.35, 1, 'triangle'));
  if (what === 'pick') note(587, 0, 0.16, 0.22);
  if (what === 'wrong') note(196, 0, 0.5, 0.5, 0.84);
  if (what === 'dark') { note(174.6, 0, 1.6, 0.45, 0.94); note(130.8, 0.18, 2, 0.4, 0.94); }
  if (what === 'light') [293.7, 440, 587.3, 740, 880, 1174.7].slice(0, level === 100 ? 6 : level === 65 ? 4 : 3).forEach((hz, k) => note(hz, k * 0.13, 1.8, 0.42 - k * 0.04));
}
