// 소리는 파일 없이 만든다. 처음에는 꺼져 있다.
let on = localStorage.getItem('sound') === 'on', ctx: AudioContext | null = null, out: AudioNode;
export const soundOn = () => on;
export function toggleSound() {
  on = !on;
  localStorage.setItem('sound', on ? 'on' : 'off');
  if (on) play('pick');
  return on;
}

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

function note(hz: number, at: number, long: number, loud: number, bend = 1) {
  const c = ctx!, t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(hz, t);
  if (bend !== 1) o.frequency.exponentialRampToValueAtTime(hz * bend, t + long);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(loud, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0008, t + long);
  o.connect(g).connect(out);
  o.start(t); o.stop(t + long + 0.05);
}

/** 불빛은 늦게 맞힐수록 음이 적게 울린다 */
export function play(what: 'pick' | 'light' | 'wrong' | 'dark', level = 100) {
  if (!on) return;
  ready();
  if (what === 'pick') note(587, 0, 0.16, 0.22);
  if (what === 'wrong') note(196, 0, 0.5, 0.5, 0.84);
  if (what === 'dark') { note(174.6, 0, 1.6, 0.45, 0.94); note(130.8, 0.18, 2, 0.4, 0.94); }
  if (what === 'light') [293.7, 440, 587.3, 740, 880, 1174.7].slice(0, level === 100 ? 6 : level === 65 ? 4 : 3).forEach((hz, k) => note(hz, k * 0.13, 1.8, 0.42 - k * 0.04));
}
