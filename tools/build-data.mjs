// data/raw 의 원본으로 게임 데이터를 만든다. 원본은 tools/fetch-raw.sh 로 받는다.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import sharp from 'sharp';
import { corrections, disputed, mapCodeToIso, noCapitalQuiz, noFlagQuiz, notDisputed } from './corrections.mjs';
import { difficulty } from './difficulty.mjs';
import { lightAmount, MIN_LIGHT } from './light-spread.mjs';

const RAW = 'data/raw', TMP = `${RAW}/tmp`, OUT = 'web/public/map';
sharp.cache(false);
const big = { limitInputPixels: false };
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const shaper = (...a) => execFileSync('node_modules/.bin/mapshaper', a, { stdio: ['ignore', 'ignore', 'inherit'] });
mkdirSync(TMP, { recursive: true });
mkdirSync(OUT, { recursive: true });

// ── 나라 목록 ─────────────────────────────────────────────
const wb = new Map(readJson(`${RAW}/population.json`)[1].map((r) => [r.countryiso3code, r.value]));
const countries = readJson('data/source-countries.json').map((c, i) => ({
  id: i + 1, ...c, population: wb.get(c.iso3) ?? c.population, ...corrections[c.iso3],
}));
const byIso = new Map(countries.map((c) => [c.iso3, c]));
if (countries.some((c) => !difficulty[c.iso3]) || Object.keys(difficulty).length !== countries.length) throw new Error('난이도 표와 나라 목록이 다르다');

// ── 국경 ─────────────────────────────────────────────────
shaper(`${RAW}/c50/ne_50m_admin_0_countries.shp`, '-each', 'c=ADM0_A3, n=NAME_KO', '-filter-fields', 'c,n', '-o', `${TMP}/countries.json`, 'format=geojson');
shaper(`${RAW}/d50/ne_50m_admin_0_breakaway_disputed_areas.shp`, '-each', 'c=BRK_A3', '-filter-fields', 'c', '-o', `${TMP}/disputed.json`, 'format=geojson');
shaper(`${RAW}/d10/ne_10m_admin_0_disputed_areas.shp`, '-filter', 'BRK_A3=="B39"', '-each', 'c="KOR",n=""', '-filter-fields', 'c,n', '-o', `${TMP}/dokdo.json`, 'format=geojson');

const dis = readJson(`${TMP}/disputed.json`);
for (const f of dis.features) if (!disputed[f.properties.c] && !notDisputed[f.properties.c]) throw new Error(`분류하지 않은 분쟁 지역 ${f.properties.c}`);
dis.features = dis.features.map((f) => {
  const code = f.properties.c;
  return { ...f, properties: notDisputed[code] ? { c: notDisputed[code], n: '' } : { c: `X:${disputed[code]}`, n: disputed[code] } };
});
writeFileSync(`${TMP}/disputed.json`, JSON.stringify(dis));

const label = (n) => ({ 중화민국: '대만' })[n] ?? n;
const base = readJson(`${TMP}/countries.json`);
for (const f of base.features) {
  const iso = mapCodeToIso[f.properties.c] ?? f.properties.c;
  // 194개국이 아니면 이름으로 구분한다. 서사하라처럼 두 자료에 다 있는 곳은 여기서 합쳐진다.
  f.properties = byIso.has(iso) ? { c: iso, n: '' } : { c: `X:${label(f.properties.n)}`, n: label(f.properties.n) };
}
writeFileSync(`${TMP}/countries.json`, JSON.stringify(base));
shaper(`${TMP}/countries.json`, '-erase', `${TMP}/disputed.json`, '-o', `${TMP}/erased.json`, 'format=geojson');
shaper('-i', `${TMP}/erased.json`, `${TMP}/disputed.json`, `${TMP}/dokdo.json`, 'combine-files', '-merge-layers', 'force', '-snap',
  '-dissolve2', 'c', 'copy-fields=n', '-each', 'x=+this.innerX.toFixed(3), y=+this.innerY.toFixed(3)',
  '-o', `${TMP}/world.json`, 'format=geojson');
// 섬 하나하나를 따로 단순화해야 독도 같은 작은 섬이 지워지지 않는다
shaper(`${TMP}/world.json`, '-explode', '-simplify', 'weighted', '75%', 'keep-shapes', '-dissolve', 'c', 'copy-fields=n,x,y', '-o', `${TMP}/world-topo.json`, 'format=topojson', 'quantization=100000');

const world = readJson(`${TMP}/world.json`).features.filter((f) => f.geometry);
const polysOf = (g) => (g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]);
const rad = Math.PI / 180;
const ringArea = (r) => { // km²
  let s = 0;
  for (let i = 1; i < r.length; i++) s += (r[i][0] - r[i - 1][0]) * rad * (Math.sin(r[i][1] * rad) + Math.sin(r[i - 1][1] * rad)) / 2;
  return Math.abs(s) * 6371 ** 2;
};
let nextOther = 195;
const meta = new Map();
for (const f of world) {
  const { c, n, x, y } = f.properties;
  const country = byIso.get(c);
  const area = Math.max(...polysOf(f.geometry).map((p) => ringArea(p[0])));
  meta.set(c, { i: country ? country.id : nextOther++, p: [x, y], a: Math.round(area), ...(country ? {} : { n }) });
}
const missing = countries.filter((c) => !meta.has(c.iso3));
if (missing.length) throw new Error(`지도에 없는 나라: ${missing.map((c) => c.name)}`);

const topo = readJson(`${TMP}/world-topo.json`);
const object = Object.values(topo.objects)[0];
writeFileSync(`${OUT}/borders.json`, JSON.stringify({
  t: topo.transform, arcs: topo.arcs,
  g: object.geometries.filter((g) => g.arcs).map((g) => ({
    ...meta.get(g.properties.c), arcs: g.type === 'MultiPolygon' ? g.arcs : [g.arcs],
  })).sort((a, b) => a.i - b.i),
}));

// ── 래스터: 픽셀 중심을 기준으로 나라 번호를 칠한다 ──────────────
function rasterize(features, W, H, value) {
  const out = new Uint8Array(W * H);
  for (const f of features) {
    const v = value(f);
    for (const poly of polysOf(f.geometry)) {
      const rows = new Map();
      for (const ring of poly) for (let i = 1; i < ring.length; i++) {
        let [x0, y0] = ring[i - 1], [x1, y1] = ring[i];
        x0 = (x0 + 180) / 360 * W; x1 = (x1 + 180) / 360 * W; y0 = (90 - y0) / 180 * H; y1 = (90 - y1) / 180 * H;
        if (y0 === y1) continue;
        if (y0 > y1) [x0, y0, x1, y1] = [x1, y1, x0, y0];
        for (let r = Math.max(0, Math.ceil(y0 - 0.5)); r + 0.5 < y1 && r < H; r++) {
          const xs = rows.get(r) ?? rows.set(r, []).get(r);
          xs.push(x0 + (r + 0.5 - y0) / (y1 - y0) * (x1 - x0));
        }
      }
      for (const [r, xs] of rows) {
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2)
          for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x + 0.5 < xs[k + 1] && x < W; x++) out[r * W + x] = v;
      }
    }
  }
  return out;
}
const OTHER = 255;
const idOf = (f) => (byIso.has(f.properties.c) ? byIso.get(f.properties.c).id : OTHER);
const gray = (data, w, h) => sharp(data, { raw: { width: w, height: h, channels: 1 }, ...big });
const rawGray = (s) => s.extractChannel(0).raw().toBuffer();

const W = 4096, H = 2048;
let ids = rasterize(world, W, H, idOf);
// 해안 불빛이 잘리지 않게 바다 쪽으로 조금 넓힌다. 아주 작은 나라의 빛은 화면에서 따로 그린다.
for (let step = 0; step < 3; step++) {
  const next = ids.slice();
  for (let y = 1; y < H - 1; y++) for (let x = 0; x < W; x++) {
    const k = y * W + x;
    if (ids[k]) continue;
    next[k] = ids[k - W] || ids[k + W] || ids[y * W + (x + 1) % W] || ids[y * W + (x + W - 1) % W];
  }
  ids = next;
}
await gray(ids, W, H).toColourspace('b-w').png({ compressionLevel: 9, effort: 10 }).toFile(`${OUT}/ids.png`);

// ── 땅: 음영 기복을 아주 약하게 남긴다 ───────────────────────────
const landHi = rasterize(world, 8192, 4096, () => 255);
const relief = sharp(`${RAW}/sr/SR_50M.tif`, big);
for (const [name, w, quality] of [['land', 3072, 60], ['land-hi', 4096, 55]]) {
  const h = w / 2;
  const mask = await rawGray(gray(landHi, 8192, 4096).resize(w, h));
  const sr = await rawGray(relief.clone().resize(w, h));
  const px8 = new Uint8Array(w * h);
  for (let i = 0; i < px8.length; i++) px8[i] = mask[i] / 255 * Math.min(255, Math.max(92, 150 + (sr[i] - 190) * 1.6));
  await gray(px8, w, h).webp({ quality, effort: 6 }).toFile(`${OUT}/${name}.webp`);
}

// ── 도시 불빛 ───────────────────────────────────────────────
const lightSrc = sharp(`${RAW}/lights.jpg`, big);
const { width: LW, height: LH } = await lightSrc.metadata();
for (const [name, w, quality] of [['lights', 4096, 78], ['lights-hi', 8192, 72]]) {
  const h = w / 2;
  const v = await rawGray(lightSrc.clone().resize(w, h, { kernel: 'cubic' }));
  for (let i = 0; i < v.length; i++) v[i] = v[i] < 5 ? 0 : 255 * (v[i] / 255) ** 0.62;
  await gray(v, w, h).webp({ quality, effort: 6 }).toFile(`${OUT}/${name}.webp`);
}

// ── 문제 그림: 서버만 가진다 ────────────────────────────────────
for (const d of ['flags', 'lights']) { rmSync(`data/questions/${d}`, { recursive: true, force: true }); mkdirSync(`data/questions/${d}`, { recursive: true }); }
const clear = { r: 0, g: 0, b: 0, alpha: 0 };
await Promise.all(countries.map((c) => sharp(`${RAW}/flags/${c.iso2.toLowerCase()}.svg`, { density: 200 })
  .resize(480, 320, { fit: 'contain', background: clear }).webp({ quality: 85 }).toFile(`data/questions/flags/${c.iso3}.webp`)));

const lightRaw = await rawGray(lightSrc.clone());
// 본토에서 멀리 떨어진 땅은 뺀다. 프랑스 그림에 남미의 기아나까지 넣으면 본토가 점처럼 작아진다.
const FAR_KM = 700;
const near = (a, b) => {
  const [ab, bb] = [a.box, b.box], gap = Math.max(0, ab[1] - bb[3], bb[1] - ab[3]);
  if (gap * 111 > FAR_KM) return false;
  return a.points.some(([x, y]) => b.points.some(([u, v]) => { let d = Math.abs(x - u); d = Math.min(d, 360 - d); return Math.hypot(d * Math.cos((y + v) / 2 * rad), y - v) * 111 < FAR_KM; }));
};
const mainland = world.filter((f) => byIso.has(f.properties.c)).map((f) => {
  const parts = polysOf(f.geometry).map((poly) => {
    const ring = poly[0], step = Math.max(1, Math.floor(ring.length / 60)), ys = ring.map((q) => q[1]);
    return { poly, size: ringArea(ring), points: ring.filter((_, k) => k % step === 0), box: [0, ys.reduce((m, y) => Math.min(m, y), 90), 0, ys.reduce((m, y) => Math.max(m, y), -90)] };
  }).sort((a, b) => b.size - a.size);
  const kept = [parts.shift()];
  for (let k = 0; k < kept.length; k++) for (let j = parts.length - 1; j >= 0; j--) if (near(kept[k], parts[j])) kept.push(...parts.splice(j, 1));
  return { ...f, geometry: { type: 'MultiPolygon', coordinates: kept.map((q) => q.poly) } };
});
const idHi = rasterize(mainland, LW, LH, idOf);
const lit = new Set(); // 불빛 문제로 낼 수 있는 나라
// 나라마다 밝은 픽셀이 어느 열과 행에 몇 개 있는지 한 번에 센다
const colsOf = Array.from({ length: 195 }, () => new Uint32Array(LW)), rowsOf = Array.from({ length: 195 }, () => new Uint32Array(LH));
for (let y = 0, k = 0; y < LH; y++) for (let x = 0; x < LW; x++, k++)
  if (lightRaw[k] > 60 && idHi[k] && idHi[k] < 195) { colsOf[idHi[k]][x]++; rowsOf[idHi[k]][y]++; }
for (const f of mainland) {
  const c = byIso.get(f.properties.c);
  // 불이 켜진 범위에 맞춰 자른다. 날짜변경선을 넘는 나라는 이어 붙인다.
  const lons = polysOf(f.geometry).flatMap((p) => p[0].map((q) => q[0]));
  const wrap = lons.reduce((m, q) => Math.max(m, q), -999) - lons.reduce((m, q) => Math.min(m, q), 999) > 300;
  const shift = wrap ? LW / 2 : 0; // 이 열을 0으로 본다
  const rows = rowsOf[c.id], cols = colsOf[c.id].map((_, x, a) => a[(x - shift + LW) % LW]);
  const bright = rows.reduce((s, n) => s + n, 0);
  if (bright < 60) continue;
  const span = (h) => { // 멀리 떨어진 작은 불빛 0.5%는 범위를 정할 때 무시한다
    let a = 0, b = h.length - 1;
    for (let s = 0; (s += h[a]) <= bright * 0.005; a++);
    for (let s = 0; (s += h[b]) <= bright * 0.005; b--);
    return [a - 6, b + 7];
  };
  const [x0, x1] = span(cols), [y0, y1] = span(rows), w = x1 - x0, h = y1 - y0, buf = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = (y0 + y) * LW + (x0 + x - shift + 2 * LW) % LW;
    if (idHi[k] === c.id && lightRaw[k] > 8) buf[y * w + x] = lightRaw[k];
  }
  const stretch = Math.cos((90 - (y0 + y1) / 2 / LH * 180) * rad); // 위도에 따른 가로 늘어남을 되돌린다
  const scale = 440 / Math.max(w * stretch, h), tw = Math.max(1, Math.round(w * stretch * scale)), th = Math.max(1, Math.round(h * scale));
  const small = await rawGray(gray(buf, w, h).resize(tw, th, { fit: 'fill', kernel: 'cubic' }));
  const top = Math.max(40, small.toSorted()[Math.floor(small.length * 0.995)]); // 넓은 나라도 불빛이 보이게 밝기를 맞춘다
  const shown = small.map((v) => 255 * Math.min(1, v / top) ** 0.7);
  const img = await gray(shown, tw, th).toColourspace('b-w').png().toBuffer();
  await sharp({ create: { width: 480, height: 480, channels: 3, background: '#000' } }).composite([{ input: img }]).webp({ quality: 75 }).toFile(`data/questions/lights/${c.iso3}.webp`);
  if (await lightAmount(`data/questions/lights/${c.iso3}.webp`) >= MIN_LIGHT) lit.add(c.iso3);
  else rmSync(`data/questions/lights/${c.iso3}.webp`);
}

// ── 서버가 쓸 나라 데이터 ─────────────────────────────────────
const final = countries.map((c) => ({
  ...c, center: meta.get(c.iso3).p, area: meta.get(c.iso3).a, difficulty: difficulty[c.iso3],
  quiz: { capital: !noCapitalQuiz[c.iso3], flag: !noFlagQuiz.includes(c.iso3), light: lit.has(c.iso3) },
}));
writeFileSync('data/countries.json', '[\n' + final.map((o) => '  ' + JSON.stringify(o)).join(',\n') + '\n]\n');
console.log('나라', final.length, '그 밖', nextOther - 195, '불빛 문제 제외', final.filter((c) => !c.quiz.light).map((c) => c.name).join(', '));
