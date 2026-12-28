// 국경 데이터와 "누른 곳이 어느 나라인가"를 정하는 규칙. 화면과 무관해서 그대로 테스트한다.
import { MAX_R, RAD, toLonLat, toVec, unproject, type Vec3, type View } from './view.ts';

type Ring = Float64Array; // lon, lat, lon, lat ...
type Poly = { rings: Ring[]; box: [number, number, number, number] };
export type Area = {
  i: number;
  /** 194개국이 아닌 곳만 이름이 있다 */
  name?: string;
  center: [number, number];
  /** 가장 큰 땅덩어리와 넓이가 같은 원의 지름 (라디안) */
  size: number;
  polys: Poly[];
};
export type BordersFile = {
  t: { scale: [number, number]; translate: [number, number] };
  arcs: [number, number][][];
  g: { i: number; p: [number, number]; a: number; n?: string; arcs: number[][][] }[];
};
export type World = { areas: Area[]; byId: Map<number, Area>; arcs: { points: Ring; coast: boolean }[] };

export const COUNTRY_COUNT = 194;
/** 화면에서 이보다 작은 나라는 손가락으로 정확히 누르기 어렵다고 본다 */
export const SMALL_PX = 44;
/** 화면에서 이보다 작은 나라는 문제와 관계없이 점으로 표시한다 */
export const DOT_PX = 7;
export const TOUCH_RADIUS = 14;
export const MOUSE_RADIUS = 6;

export function decode(file: BordersFile): World {
  const { scale: [sx, sy], translate: [tx, ty] } = file.t;
  const arcs = file.arcs.map((arc) => {
    const out = new Float64Array(arc.length * 2);
    let x = 0, y = 0;
    arc.forEach(([dx, dy], k) => {
      x += dx; y += dy;
      out[k * 2] = x * sx + tx; out[k * 2 + 1] = y * sy + ty;
    });
    return out;
  });
  const used = new Uint8Array(arcs.length);
  const areas = file.g.map((g): Area => ({
    i: g.i, center: g.p, size: (2 * Math.sqrt(g.a / Math.PI)) / 6371,
    ...(g.n ? { name: g.n } : {}),
    polys: g.arcs.map((poly) => {
      const rings = poly.map((refs) => {
        const pts: number[] = [];
        for (const ref of refs) {
          const k = ref < 0 ? ~ref : ref, a = arcs[k]!;
          used[k]!++;
          for (let j = pts.length ? 1 : 0; j < a.length / 2; j++) {
            const q = ref < 0 ? a.length / 2 - 1 - j : j;
            pts.push(a[q * 2]!, a[q * 2 + 1]!);
          }
        }
        return Float64Array.from(pts);
      });
      const box: Poly['box'] = [Infinity, Infinity, -Infinity, -Infinity], r = rings[0]!;
      for (let k = 0; k < r.length; k += 2) {
        box[0] = Math.min(box[0], r[k]!); box[1] = Math.min(box[1], r[k + 1]!);
        box[2] = Math.max(box[2], r[k]!); box[3] = Math.max(box[3], r[k + 1]!);
      }
      return { rings, box };
    }),
  }));
  return { areas, byId: new Map(areas.map((a) => [a.i, a])), arcs: arcs.map((points, k) => ({ points, coast: used[k]! < 2 })) };
}

/** 점이 안에 있으면 0, 아니면 가장 가까운 국경까지의 거리(라디안). limit보다 멀면 Infinity */
function distanceTo(area: Area, lon: number, lat: number, limit: number): number {
  const c = Math.max(0.02, Math.cos(lat * RAD)), my = limit / RAD, mx = my / c;
  let best = Infinity;
  for (const { rings, box } of area.polys) {
    if (lat < box[1] - my || lat > box[3] + my) continue;
    // 날짜변경선 너머도 이어서 잰다
    const x = [lon, lon - 360, lon + 360].find((q) => q >= box[0] - mx && q <= box[2] + mx);
    if (x === undefined) continue;
    let inside = false;
    for (const r of rings) {
      for (let k = 2; k < r.length; k += 2) {
        const x0 = r[k - 2]!, y0 = r[k - 1]!, x1 = r[k]!, y1 = r[k + 1]!;
        if (y0 > lat !== y1 > lat && x < ((x1 - x0) * (lat - y0)) / (y1 - y0) + x0) inside = !inside;
        const ax = (x0 - x) * c, ay = y0 - lat, bx = (x1 - x0) * c, by = y1 - y0;
        const t = Math.max(0, Math.min(1, -(ax * bx + ay * by) / (bx * bx + by * by || 1)));
        best = Math.min(best, Math.hypot(ax + t * bx, ay + t * by) * RAD);
      }
    }
    if (inside) return 0;
  }
  return best <= limit ? best : Infinity;
}

export type Tap =
  | { kind: 'country'; i: number; at: Vec3 }
  | { kind: 'other'; name: string }
  | { kind: 'zoom'; at: Vec3; R: number; near: number[]; hit: Tap } // near: 손가락 폭 안의 나라들, hit: 확대하지 않는다면 고를 곳
  | { kind: 'none' };

/** 이름표와 그 네 변의 화면 좌표 */
export type Tag = { i: number; box: [number, number, number, number] };

/**
 * 누른 곳을 해석한다. 정답이 무엇인지는 전혀 보지 않는다.
 * 손가락 폭 안에 작은 나라가 다른 나라와 겹치면 고르지 않고 구분될 만큼 확대하라고 한다. 60초 게임은 확대하지 않고 near 를 쓴다.
 * among은 화면에 이름표를 보여 준 나라들이다. 있으면 그 가운데서만 찾고, 이름표를 눌러도 그 나라로 본다.
 */
export function resolveTap(world: World, view: View, x: number, y: number, radius: number, selected?: number, among?: readonly Tag[]): Tap {
  const at = unproject(view, x, y);
  const gap = ({ box }: Tag) => Math.hypot(x - (box[0] + box[2]) / 2, y - (box[1] + box[3]) / 2);
  // 축소해서 이름표가 겹쳤으면 가운데가 가까운 쪽이다
  const tag = among?.filter(({ box }) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]).sort((a, b) => gap(a) - gap(b))[0];
  if (tag) return { kind: 'country', i: tag.i, at: toVec(...world.byId.get(tag.i)!.center) };
  if (!at) return { kind: 'none' };
  const [lon, lat] = toLonLat(at), reach = radius / view.R;
  const near: { area: Area; d: number }[] = [];
  for (const area of among ? among.map(({ i }) => world.byId.get(i)!) : world.areas) {
    let d = distanceTo(area, lon, lat, reach);
    if (d > 0 && area.size * view.R < DOT_PX) {
      const [clon, clat] = area.center, dx = Math.abs(clon - lon);
      d = Math.min(d, Math.hypot(Math.min(dx, 360 - dx) * Math.cos(lat * RAD), clat - lat) * RAD);
    }
    if (d <= reach) near.push({ area, d });
  }
  near.sort((a, b) => a.d - b.d || a.area.size - b.area.size);
  const isCountry = (a: Area) => a.i <= COUNTRY_COUNT;
  const hit = near.find((n) => n.d === 0) ?? near.find((n) => isCountry(n.area)) ?? near[0];
  if (!hit) return { kind: 'none' };
  const pick = (a: Area): Tap => (isCountry(a) ? { kind: 'country', i: a.i, at } : { kind: 'other', name: a.name! });

  // 이미 고른 나라를 다시 누르면 언제나 확정으로 본다
  if (selected !== undefined && (hit.area.i === selected || near.some((n) => n.area.i === selected && n.area.size * view.R < SMALL_PX)))
    return { kind: 'country', i: selected, at };

  const rivals = near.filter((n) => n !== hit && isCountry(n.area));
  const small = (a: Area) => a.size * view.R < SMALL_PX;
  if (rivals.length && (small(hit.area) || rivals.some((n) => small(n.area)))) {
    if (view.R < MAX_R * 0.98) {
      const next = Math.min(...rivals.map((n) => Math.max(n.d, 1e-9)));
      return { kind: 'zoom', at, R: Math.min(MAX_R, Math.max(view.R * 1.6, (radius * 1.3) / next)), near: near.filter((n) => isCountry(n.area)).map((n) => n.area.i), hit: pick(hit.area) };
    }
    // 더 확대할 수 없으면 점으로 보이는 가장 작은 나라가 먼저다
    const dots = [hit, ...rivals].filter((n) => isCountry(n.area) && n.area.size * view.R < DOT_PX).sort((a, b) => a.d - b.d);
    if (dots[0]) return pick(dots[0].area);
  }
  return pick(hit.area);
}

/** 한 나라의 테두리. 고른 나라를 표시할 때 쓴다 */
export const outline = (area: Area) => area.polys.flatMap((p) => p.rings);

/** 시작점에서 그 나라의 가장 먼 곳까지의 각도 */
export function extent(area: Area, from: Vec3): number {
  let min = 1;
  for (const { rings } of area.polys) for (let k = 0; k < rings[0]!.length; k += 2) {
    const p = toVec(rings[0]![k]!, rings[0]![k + 1]!);
    min = Math.min(min, p[0] * from[0] + p[1] * from[1] + p[2] * from[2]);
  }
  return Math.acos(Math.max(-1, min));
}
