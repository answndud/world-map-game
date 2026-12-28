// 카메라. 북쪽이 항상 위이고, 지구 중심에서 D만큼 떨어져 원근으로 본다. 단위는 CSS 픽셀.
export type Vec3 = [number, number, number];
export type View = { lon: number; lat: number; R: number; cx: number; cy: number };

export const D = 4.5;
export const RAD = Math.PI / 180;
export const MAX_R = 5200;
const RIM = Math.sqrt(D * D - 1);

export const focal = (R: number) => R * RIM;

export function toVec(lon: number, lat: number): Vec3 {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD)];
}
export const toLonLat = (v: Vec3): [number, number] => [
  Math.atan2(v[1], v[0]) / RAD,
  Math.asin(Math.max(-1, Math.min(1, v[2]))) / RAD,
];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const angle = (a: Vec3, b: Vec3) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));

/** 화면의 오른쪽(동), 위(북), 앞을 가리키는 축 */
export function basis(v: View): [Vec3, Vec3, Vec3] {
  const sl = Math.sin(v.lon * RAD), cl = Math.cos(v.lon * RAD), sp = Math.sin(v.lat * RAD), cp = Math.cos(v.lat * RAD);
  return [[-sl, cl, 0], [-sp * cl, -sp * sl, cp], [cp * cl, cp * sl, sp]];
}

/** 보이는 점의 화면 좌표. 지구 뒤편이면 null */
export function project(v: View, p: Vec3): [number, number] | null {
  const [e, n, f] = basis(v), z = dot(p, f);
  if (z < 1 / D) return null;
  const s = focal(v.R) / (D - z);
  return [v.cx + dot(p, e) * s, v.cy - dot(p, n) * s];
}

/** 화면 좌표가 가리키는 지구 위의 점. 지구 밖이면 null */
export function unproject(v: View, x: number, y: number): Vec3 | null {
  const f = focal(v.R), qx = (x - v.cx) / f, qy = (v.cy - y) / f;
  const a = qx * qx + qy * qy + 1, disc = D * D - a * (D * D - 1);
  if (disc < 0) return null;
  const t = (D - Math.sqrt(disc)) / a, X = qx * t, Y = qy * t, Z = D - t;
  const [e, n, w] = basis(v);
  return [0, 1, 2].map((i) => X * e[i]! + Y * n[i]! + Z * w[i]!) as Vec3;
}

export const clampLat = (lat: number) => Math.max(-85, Math.min(85, lat));
export const wrapLon = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** 가로로 든 휴대폰. 문제는 왼쪽에, 지구는 오른쪽에 둔다 (style.css 의 max-height 규칙과 같은 값) */
export const isShort = (width: number, height: number) => width > height && height <= 480;

/** 화면 크기마다 정해지는 지구의 처음 크기와 자리 */
export function frame(width: number, height: number) {
  if (isShort(width, height)) return { home: height * 0.44, cx: width * 0.66, cy: height * 0.5 };
  const tall = height > width, home = tall ? Math.min(width * 0.62, height * 0.4) : Math.min(height * 0.5, width * 0.46);
  return { home, cx: width / 2, cy: tall ? height * 0.54 : home + 138 };
}

/** 이름표의 크기. 국기와 순위 숫자가 붙을 자리까지 넣는다 */
export const TAG = { char: 17, pad: 74, height: 38 };

/**
 * 인구 문제의 네 나라가 한 화면에 들어오는 카메라. 묶음을 만들 때와 화면이 같은 함수를 쓴다.
 * 네 나라 가운데를 보고, 위의 문제와 아래의 점을 피해 들어가는 가장 큰 크기를 고른다.
 */
export function groupView(width: number, height: number, centers: [number, number][]): View {
  const { home, cx, cy } = frame(width, height), sum = centers.map((c) => toVec(...c)).reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
  const [lon, lat] = toLonLat(sum.map((v) => v / Math.hypot(...sum)) as Vec3);
  const view = { lon, lat, R: home, cx, cy }, side = 58, short = isShort(width, height);
  const left = short ? width * 0.4 + side : side, top = height * (short ? 0.12 : 0.24);
  for (let k = 3; k >= 1; k -= 0.05) {
    view.R = home * k;
    if (centers.every((c) => { const p = project(view, toVec(...c)); return p && p[0] > left && p[0] < width - side && p[1] > top && p[1] < height * 0.88; })) return view;
  }
  return view;
}
