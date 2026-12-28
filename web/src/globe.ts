import { BLUR, DOT_F, DOT_V, FULL, GLOW, LINE_F, LINE_V, MAIN } from './shaders.ts';
import { basis, D, focal, toVec, type Vec3, type View } from './view.ts';
import { COUNTRY_COUNT, DOT_PX, outline, type Area, type World } from './world.ts';

type Program = { p: WebGLProgram; u: (name: string) => WebGLUniformLocation | null };
type Lines = { vao: WebGLVertexArrayObject; buf: WebGLBuffer; count: number };
export type Wave = { id: number; from: Vec3; radius: number; level: number; ring: number; width: number };
export type Overlay = { points: ArrayLike<number>; fade?: boolean };

const BLUE: [number, number, number] = [0.55, 0.74, 1];

export class Globe {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;
  private readonly main: Program;
  private readonly glow: Program;
  private readonly blur: Program;
  private readonly line: Program;
  private readonly dot: Program;
  private readonly far: Lines;
  private readonly near: Lines;
  private readonly picked: Lines;
  private readonly hint: Lines;
  private readonly dots: Lines;
  private readonly mark: Lines;
  private readonly empty: WebGLVertexArrayObject;
  private readonly state = new Uint8Array(256);
  private readonly tex: Record<'ids' | 'land' | 'lights' | 'state', WebGLTexture>;
  private targets: { t: WebGLTexture; f: WebGLFramebuffer; w: number; h: number }[] = [];
  private w = 0;
  private h = 0;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement, world: World) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('webgl2');
    this.gl = gl;
    this.main = this.program(FULL, MAIN);
    this.glow = this.program(FULL, GLOW);
    this.blur = this.program(FULL, BLUR);
    this.line = this.program(LINE_V, LINE_F);
    this.dot = this.program(DOT_V, DOT_F);
    this.empty = gl.createVertexArray();
    this.far = this.lines(this.borderData(world, 0.22));
    this.near = this.lines(this.borderData(world, 0));
    this.picked = this.lines(new Float32Array(0));
    this.hint = this.lines(new Float32Array(0));
    this.dots = this.dotBuffer(world.areas.filter((a) => a.i <= COUNTRY_COUNT && a.size < 0.05));
    this.mark = this.dotBuffer([]);
    this.tex = { ids: this.texture(), land: this.texture(), lights: this.texture(), state: this.texture() };
    this.setLit(new Map());
  }

  resize(w: number, h: number, dpr: number) {
    const { gl } = this;
    this.dpr = dpr;
    this.w = this.canvas.width = Math.round(w * dpr);
    this.h = this.canvas.height = Math.round(h * dpr);
    for (const t of this.targets) { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.f); }
    // 번짐: 1/3 크기의 좁은 번짐과 1/9 크기의 넓은 번짐
    this.targets = [3, 3, 9, 9].map((k) => {
      const t = this.texture(), f = gl.createFramebuffer(), tw = Math.ceil(this.w / k), th = Math.ceil(this.h / k);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.filter(gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return { t, f, w: tw, h: th };
    });
  }

  setImage(name: 'ids' | 'land' | 'lights', image: ImageBitmap) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.tex[name]);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image);
    if (name === 'ids') this.filter(gl.NEAREST, gl.NEAREST, gl.CLAMP_TO_EDGE);
    else {
      gl.generateMipmap(gl.TEXTURE_2D);
      this.filter(gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, gl.REPEAT);
    }
    image.close();
  }

  setLit(lit: ReadonlyMap<number, number>) {
    const { gl } = this;
    this.state.fill(0);
    for (const [id, level] of lit) this.state[id] = Math.round(level * 255);
    gl.bindTexture(gl.TEXTURE_2D, this.tex.state);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 1, 0, gl.RED, gl.UNSIGNED_BYTE, this.state);
    this.filter(gl.NEAREST, gl.NEAREST, gl.CLAMP_TO_EDGE);
  }

  private pickedIds = new Float32Array(4);
  setPicked(areas: Area[]) {
    this.pickedIds.fill(0);
    areas.slice(0, 4).forEach((a, k) => { this.pickedIds[k] = a.i; });
    this.fill(this.picked, segments(areas.flatMap(outline).map((points) => ({ points }))));
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.mark.buf);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, dotData(areas), this.gl.STATIC_DRAW);
    this.mark.count = areas.length;
  }
  setHint(lines: Overlay[]) { this.fill(this.hint, segments(lines)); }

  draw(view: View, waves: Wave[], fx: { picked: number; hint: number }) {
    const { gl, targets } = this;
    if (!targets.length) return;
    const [T0, T1, T2, T3] = targets as [typeof targets[0], typeof targets[0], typeof targets[0], typeof targets[0]];
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.empty);

    this.pass(this.glow, T0.f, T0.w, T0.h);
    this.camera(this.glow, view, T0.w / this.w, T0.h);
    this.surface(this.glow, waves);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const blur = (from: typeof T0, to: typeof T0, x: number, y: number) => {
      this.pass(this.blur, to.f, to.w, to.h);
      this.bind(this.blur, 'uT', 0, from.t);
      gl.uniform2f(this.blur.u('uStep'), x / from.w, y / from.h);
      gl.uniform2f(this.blur.u('uSize'), to.w, to.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    blur(T0, T1, 1, 0); blur(T1, T0, 0, 1);
    blur(T0, T2, 3, 0); blur(T2, T3, 0, 1); blur(T3, T2, 1, 0);

    this.pass(this.main, null, this.w, this.h);
    this.camera(this.main, view, 1, this.h);
    this.surface(this.main, waves);
    this.bind(this.main, 'uLand', 3, this.tex.land);
    this.bind(this.main, 'uGlow1', 4, T0.t);
    this.bind(this.main, 'uGlow2', 5, T2.t);
    gl.uniform2f(this.main.u('uRes'), this.w, this.h);
    gl.uniform4fv(this.main.u('uPick'), this.pickedIds);
    gl.uniform1f(this.main.u('uPicked'), fx.picked);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    const zoom = Math.min(1, Math.max(0, Math.log2(view.R / 300) / 3));
    this.drawLines(view.R > 900 ? this.near : this.far, view, 1, [0.42, 0.6, 0.95, 0.24 + zoom * 0.18]);
    if (fx.picked > 0) {
      this.drawLines(this.picked, view, 7, [0.2, 0.42, 0.95, 0.16 * fx.picked]);
      this.drawLines(this.picked, view, 1.5, [0.62, 0.8, 1, 0.9 * fx.picked]);
    }
    if (fx.hint > 0) {
      this.drawLines(this.hint, view, 9, [0.2, 0.42, 0.95, 0.2 * fx.hint]);
      this.drawLines(this.hint, view, 1.75, [0.66, 0.82, 1, 0.9 * fx.hint]);
    }
    this.drawDots(this.dots, 0, view, waves, 0.34);
    this.drawDots(this.dots, 1, view, waves, 1);
    this.drawDots(this.mark, 2, view, waves, 0.9 * fx.picked);
  }

  // ── 안쪽 ──────────────────────────────────────────────
  private drawLines(l: Lines, view: View, width: number, color: [number, number, number, number]) {
    if (!l.count) return;
    const { gl, line } = this;
    gl.useProgram(line.p);
    this.camera(line, view, 1, this.h);
    gl.uniform2f(line.u('uRes'), this.w, this.h);
    gl.uniform1f(line.u('uW'), width * Math.max(1, this.dpr * 0.75));
    gl.uniform4f(line.u('uColor'), ...color);
    gl.bindVertexArray(l.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, l.count);
  }

  /** mode 0: 꺼진 작은 나라, 1: 켜진 작은 나라, 2: 고른 작은 나라 */
  private drawDots(points: Lines, mode: number, view: View, waves: Wave[], alpha: number) {
    if (!points.count || alpha <= 0) return;
    const { gl, dot } = this;
    gl.useProgram(dot.p);
    this.camera(dot, view, 1, this.h);
    this.setWaves(dot, waves);
    this.bind(dot, 'uState', 1, this.tex.state);
    gl.uniform2f(dot.u('uRes'), this.w, this.h);
    gl.uniform1i(dot.u('uMode'), mode);
    gl.uniform1f(dot.u('uDpr'), this.dpr);
    gl.uniform1f(dot.u('uPx'), DOT_PX * this.dpr);
    gl.uniform4f(dot.u('uColor'), ...BLUE, alpha);
    gl.bindVertexArray(points.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, points.count);
  }

  private camera(p: Program, view: View, scale: number, height: number) {
    const { gl } = this, k = this.dpr * scale, [e, n, f] = basis(view);
    gl.uniform2f(p.u('uC'), view.cx * k, height - view.cy * k);
    gl.uniform1f(p.u('uF'), focal(view.R) * k);
    gl.uniform1f(p.u('uD'), D);
    gl.uniformMatrix3fv(p.u('uB'), false, [...e, ...n, ...f]);
  }

  private setWaves(p: Program, waves: Wave[]) {
    const { gl } = this, a = new Float32Array(16), b = new Float32Array(16);
    waves.slice(0, 4).forEach((w, k) => {
      a.set([...w.from, w.radius], k * 4);
      b.set([w.id, w.level, w.ring, w.width], k * 4);
    });
    for (let k = waves.length; k < 4; k++) b[k * 4 + 3] = 1;
    gl.uniform4fv(p.u('uWave[0]'), a);
    gl.uniform4fv(p.u('uWaveP[0]'), b);
  }

  private surface(p: Program, waves: Wave[]) {
    this.setWaves(p, waves);
    this.bind(p, 'uIds', 0, this.tex.ids);
    this.bind(p, 'uState', 1, this.tex.state);
    this.bind(p, 'uLights', 2, this.tex.lights);
  }

  private pass(p: Program, f: WebGLFramebuffer | null, w: number, h: number) {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, f);
    this.gl.viewport(0, 0, w, h);
    this.gl.useProgram(p.p);
  }
  private bind(p: Program, name: string, unit: number, t: WebGLTexture) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(p.u(name), unit);
    gl.activeTexture(gl.TEXTURE0);
  }
  private texture() {
    const { gl } = this, t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(1));
    return t;
  }
  private filter(min: number, mag: number, wrap: number) {
    const { gl } = this;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private program(vs: string, fs: string): Program {
    const { gl } = this, p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    const cache = new Map<string, WebGLUniformLocation | null>();
    return { p, u: (n) => { if (!cache.has(n)) cache.set(n, gl.getUniformLocation(p, n)); return cache.get(n)!; } };
  }

  /** 선분마다 시작점, 끝점, 양 끝의 진하기 */
  private lines(data: Float32Array): Lines {
    const { gl } = this, vao = gl.createVertexArray(), buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    [[3, 0], [3, 12], [2, 24]].forEach(([n, off], k) => {
      gl.enableVertexAttribArray(k);
      gl.vertexAttribPointer(k, n!, gl.FLOAT, false, 32, off!);
      gl.vertexAttribDivisor(k, 1);
    });
    const l = { vao, buf, count: 0 };
    this.fill(l, data);
    return l;
  }
  private fill(l: Lines, data: Float32Array) {
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, l.buf);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, data, this.gl.STATIC_DRAW);
    l.count = data.length / 8;
  }

  /** step보다 촘촘한 점은 건너뛴다. 멀리서 볼 때 해안선이 뭉치지 않게 한다. */
  private borderData(world: World, step: number) {
    const out: number[] = [];
    for (const { points: p, coast } of world.arcs) {
      const alpha = coast ? 1 : 0.8;
      let x = p[0]!, y = p[1]!;
      for (let k = 2; k < p.length; k += 2) {
        const nx = p[k]!, ny = p[k + 1]!, last = k === p.length - 2;
        if (!last && Math.hypot((nx - x) * Math.cos(y * 0.01745), ny - y) < step) continue;
        // 날짜변경선과 남극점의 잘린 자리는 그리지 않는다
        const cut = (Math.abs(x) > 179.99 && Math.abs(nx) > 179.99) || (y < -89.9 && ny < -89.9);
        if (!cut) out.push(...toVec(x, y), ...toVec(nx, ny), alpha, alpha);
        x = nx; y = ny;
      }
    }
    return Float32Array.from(out);
  }

  private dotBuffer(small: Area[]): Lines {
    const { gl } = this, vao = gl.createVertexArray(), buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, dotData(small), gl.STATIC_DRAW);
    [[3, 0], [2, 12]].forEach(([n, off], k) => {
      gl.enableVertexAttribArray(k);
      gl.vertexAttribPointer(k, n!, gl.FLOAT, false, 20, off!);
      gl.vertexAttribDivisor(k, 1);
    });
    return { vao, buf, count: small.length };
  }
}

const dotData = (areas: Area[]) => Float32Array.from(areas.flatMap((a) => [...toVec(...a.center), a.size, a.i]));

function segments(lines: Overlay[]) {
  const out: number[] = [];
  for (const { points: p, fade } of lines) for (let k = 2; k < p.length; k += 2) {
    if (Math.abs(p[k - 2]!) > 179.99 && Math.abs(p[k]!) > 179.99) continue;
    const t = (q: number) => (fade ? Math.pow(1 - q / (p.length - 2), 1.4) : 1);
    out.push(...toVec(p[k - 2]!, p[k - 1]!), ...toVec(p[k]!, p[k + 1]!), t(k - 2), t(k));
  }
  return Float32Array.from(out);
}
