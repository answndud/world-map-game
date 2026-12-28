// 우주를 떠다니는 느낌의 배경 음악. 파일 없이 그 자리에서 만든다.
// 낮게 깔리는 화음이 천천히 바뀌고, 그 위에 별 같은 높은 음이 드문드문 울린다. 60초 게임 중에는 잔잔한 박이 더해진다.
const BAR = 8; // 화음 하나의 길이(초)
const CHORDS = [ // 낮은 음부터, 미디 번호
  [38, 50, 57, 64, 65], [34, 53, 57, 62, 64], [41, 48, 57, 60, 67], [36, 52, 55, 62, 67],
  [38, 53, 57, 60, 64], [31, 50, 58, 62, 69], [34, 50, 57, 60, 65], [33, 52, 55, 62, 64],
];
const STARS = [74, 76, 79, 81, 86, 88, 93]; // 어느 화음에나 어울리는 음
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export type Music = { fill(until: number): void; pulse(on: boolean): void; volume(to: number, seconds: number): void };

export function createMusic(ctx: BaseAudioContext, to: AudioNode): Music {
  const master = ctx.createGain(), pad = ctx.createBiquadFilter(), beat = ctx.createGain(), send = ctx.createGain(), hall = ctx.createConvolver(), even = ctx.createDynamicsCompressor();
  // 넓은 공간의 울림: 서서히 사라지는 잡음
  const size = Math.floor(ctx.sampleRate * 3.5), space = ctx.createBuffer(2, size, ctx.sampleRate);
  for (let side = 0; side < 2; side++) {
    const d = space.getChannelData(side);
    let smooth = 0;
    for (let i = 0; i < size; i++) d[i] = smooth += ((Math.random() * 2 - 1) * (1 - i / size) ** 3 - smooth) * 0.35;
  }
  hall.buffer = space;
  master.gain.value = 0; beat.gain.value = 0; send.gain.value = 0.9;
  pad.type = 'lowpass'; pad.frequency.value = 900; pad.Q.value = 0.8;
  const drift = ctx.createOscillator(), depth = ctx.createGain(); // 음색이 숨 쉬듯 밝아졌다 어두워진다
  drift.frequency.value = 0.045; depth.gain.value = 380;
  drift.connect(depth).connect(pad.frequency); drift.start();
  pad.connect(even); pad.connect(send); beat.connect(even); beat.connect(send);
  send.connect(hall).connect(even);
  even.threshold.value = -34; even.knee.value = 12; even.ratio.value = 5; even.attack.value = 0.05; even.release.value = 0.6; // 크기를 고르게 한다
  even.connect(master).connect(to);

  function tone(type: OscillatorType, freq: number, at: number, rise: number, long: number, loud: number, into: AudioNode, side = 0) {
    const o = ctx.createOscillator(), g = ctx.createGain(), p = ctx.createStereoPanner();
    o.type = type; o.frequency.value = freq; p.pan.value = side;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(loud, at + rise);
    g.gain.setTargetAtTime(0, at + rise, (long - rise) / 4);
    o.connect(g).connect(p).connect(into);
    o.start(at); o.stop(at + long);
    o.onended = () => p.disconnect();
  }

  let bar = 0, next = ctx.currentTime + 0.1;
  function write(at: number) {
    const chord = CHORDS[bar++ % CHORDS.length]!;
    tone('sine', hz(chord[0]!), at, 2.5, BAR + 5, 0.08, pad);
    chord.slice(1).forEach((m, k) => {
      const side = (k - 1.5) / 2.2;
      tone('sawtooth', hz(m) * 1.0012, at + k * 0.12, 3.2, BAR + 5, 0.1, pad, side);
      tone('sawtooth', hz(m) * 0.9988, at + k * 0.12, 3.2, BAR + 5, 0.1, pad, -side);
    });
    for (let t = Math.random() * 2; t < BAR; t += 1.2 + Math.random() * 2.6) {
      const m = STARS[Math.floor(Math.random() * STARS.length)]!, side = Math.random() * 1.6 - 0.8;
      tone('sine', hz(m), at + t, 0.02, 2.6, 0.1, send, side);
      tone('sine', hz(m), at + t + 0.5, 0.02, 2, 0.045, send, -side);
    }
    for (let k = 0; k < 16; k++) tone('triangle', hz(chord[1 + ((k * 3) % 4)]! + (k % 4 === 2 ? 12 : 0)), at + k * (BAR / 16), 0.012, 0.6, k % 4 ? 0.1 : 0.16, beat, k % 2 ? 0.35 : -0.35);
  }
  const glide = (g: AudioParam, value: number, seconds: number) => { const t = ctx.currentTime; g.cancelScheduledValues(t); g.setTargetAtTime(value, t, seconds / 4); };
  return {
    fill(until) { if (next < ctx.currentTime) next = ctx.currentTime + 0.1; while (next < until) { write(next); next += BAR; } },
    pulse: (on) => glide(beat.gain, on ? 1 : 0, 1.6),
    volume: (value, seconds) => glide(master.gain, value, seconds),
  };
}
