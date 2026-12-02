/**
 * 관계선 경로 계산 (직각 경로).
 *
 * 선은 자식 카드(시작점)에서 나와 부모 카드(끝점)로 들어간다. 두 끝은 카드 테두리의
 * 네 변(위·아래·왼쪽·오른쪽) 어디에나 붙을 수 있고, 붙은 변의 바깥 방향으로 나간다.
 * 바커 표기는 선의 절반마다 가까운 엔티티의 선택성을 그리므로 경로를 길이 기준으로
 * child·parent 두 절반으로 나눠 돌려준다.
 * 꺾인 구간이 있으면 그중 하나(lane)를 끌어서 옮길 수 있다.
 */
import type { AnchorSide } from "../bindings/AnchorSide";
import type { EdgeAnchor } from "../bindings/EdgeAnchor";

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };
type Dir = number; // 1 | -1

/** 선 끝: 위치와 붙은 변 */
export type End = { p: Point; side: AnchorSide };

/** 카드에서 처음 꺾이기까지의 거리 */
export const GAP = 24;
/** 끝점을 옮길 때 맞추는 간격 */
const SNAP = 8;
/** 끝점이 카드 모서리에 너무 붙지 않게 띄우는 거리 */
const CORNER = 8;

export type Lane = {
  axis: "x" | "y";
  /** 구간 위치 (axis가 x면 세로 구간의 x, y면 가로 구간의 y) */
  value: number;
  /** 구간이 걸치는 범위 (세로 구간이면 y 범위, 가로 구간이면 x 범위) */
  from: number;
  to: number;
  /** 옮길 수 있는 범위 */
  min: number;
  max: number;
};

export type OrthogonalRoute = {
  points: Point[];
  /** 옮길 수 있는 꺾인 구간. 선이 일직선이거나 ㄱ자로 바로 이어지면 없다 */
  lane: Lane | null;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 변의 바깥 방향 */
export function normal(side: AnchorSide): Point {
  switch (side) {
    case "top":
      return { x: 0, y: -1 };
    case "bottom":
      return { x: 0, y: 1 };
    case "left":
      return { x: -1, y: 0 };
    case "right":
      return { x: 1, y: 0 };
  }
}

const isHorizontalSide = (side: AnchorSide) => side === "top" || side === "bottom";

/** 카드 테두리 위의 끝점 위치 */
export function anchorPoint(rect: Rect, anchor: EdgeAnchor): Point {
  const o = clamp(anchor.offset, 0, 1);
  switch (anchor.side) {
    case "top":
      return { x: rect.x + rect.width * o, y: rect.y };
    case "bottom":
      return { x: rect.x + rect.width * o, y: rect.y + rect.height };
    case "left":
      return { x: rect.x, y: rect.y + rect.height * o };
    case "right":
      return { x: rect.x + rect.width, y: rect.y + rect.height * o };
  }
}

/** 포인터에서 가장 가까운 카드 테두리 위치. 8px 간격에 맞추고 모서리에서는 조금 띄운다 */
export function nearestAnchor(rect: Rect, pointer: Point): EdgeAnchor {
  const px = clamp(pointer.x, rect.x, rect.x + rect.width);
  const py = clamp(pointer.y, rect.y, rect.y + rect.height);
  const candidates: [AnchorSide, number][] = [
    ["top", Math.hypot(pointer.x - px, pointer.y - rect.y)],
    ["bottom", Math.hypot(pointer.x - px, pointer.y - (rect.y + rect.height))],
    ["left", Math.hypot(pointer.x - rect.x, pointer.y - py)],
    ["right", Math.hypot(pointer.x - (rect.x + rect.width), pointer.y - py)],
  ];
  let side: AnchorSide = "top";
  let best = Infinity;
  for (const [candidate, d] of candidates) {
    if (d < best) {
      best = d;
      side = candidate;
    }
  }
  const horizontal = isHorizontalSide(side);
  const len = horizontal ? rect.width : rect.height;
  if (len <= 0) return { side, offset: 0.5 };
  const along = horizontal ? px - rect.x : py - rect.y;
  const lo = Math.min(CORNER, len / 2);
  const hi = Math.max(len - CORNER, len / 2);
  const snapped = clamp(Math.round(along / SNAP) * SNAP, lo, hi);
  return { side, offset: snapped / len };
}

/** 두 끝이 모두 왼쪽/오른쪽 변에 붙은 경우 */
function sideToSide(
  s: Point,
  sDir: Dir,
  t: Point,
  tDir: Dir,
  route: { x?: number; y?: number },
): OrthogonalRoute {
  if (sDir === tDir) {
    // 같은 쪽으로 나가는 경우(자기 참조, 위아래로 겹친 카드): 바깥으로 돌아 들어온다
    const edge = sDir > 0 ? Math.max(s.x, t.x) + GAP : Math.min(s.x, t.x) - GAP;
    const [min, max] = sDir > 0 ? [edge, Infinity] : [-Infinity, edge];
    const x = clamp(route.x ?? edge, min, max);
    return {
      points: [s, { x, y: s.y }, { x, y: t.y }, t],
      lane: { axis: "x", value: x, from: s.y, to: t.y, min, max },
    };
  }

  const facing = (t.x - s.x) * sDir >= GAP * 2;
  if (facing) {
    // 마주 보는 경우: 가운데 세로 구간을 두 카드 사이에서 옮길 수 있다
    const a = s.x + GAP * sDir;
    const b = t.x + GAP * tDir;
    const min = Math.min(a, b);
    const max = Math.max(a, b);
    const x = clamp(route.x ?? (s.x + t.x) / 2, min, max);
    return {
      points: [s, { x, y: s.y }, { x, y: t.y }, t],
      lane: { axis: "x", value: x, from: s.y, to: t.y, min, max },
    };
  }

  // 서로 등지고 있는 경우: 양쪽에서 한 번씩 나갔다가 가로 구간에서 만난다
  const p1 = s.x + GAP * sDir;
  const p2 = t.x + GAP * tDir;
  const y = route.y ?? (s.y + t.y) / 2;
  return {
    points: [s, { x: p1, y: s.y }, { x: p1, y }, { x: p2, y }, { x: p2, y: t.y }, t],
    lane: { axis: "y", value: y, from: p1, to: p2, min: -Infinity, max: Infinity },
  };
}

/** 시작점은 왼쪽/오른쪽 변, 끝점은 위/아래 변에 붙은 경우 */
function sideToTopBottom(
  s: Point,
  sDir: Dir,
  t: Point,
  tDir: Dir,
  route: { x?: number },
  tRect?: Rect,
): OrthogonalRoute {
  // ㄱ자로 바로 이어지는 경우
  if ((t.x - s.x) * sDir >= GAP && (s.y - t.y) * tDir >= GAP) {
    return { points: [s, { x: t.x, y: s.y }, t], lane: null };
  }
  // 아니면 옆으로 나갔다가 끝점 앞(위/아래)으로 돌아 들어온다
  const py = t.y + GAP * tDir;
  const [min, max] = sDir > 0 ? [s.x + GAP, Infinity] : [-Infinity, s.x - GAP];
  // 세로 구간은 끝점 카드를 가로지르지 않게, 시작점과 그 카드 가까운 변 사이에 둔다
  const near = tRect ? (sDir > 0 ? tRect.x : tRect.x + tRect.width) : t.x;
  const ahead = (near - s.x) * sDir >= GAP * 2;
  const x = clamp(route.x ?? (ahead ? (s.x + near) / 2 : s.x + GAP * sDir), min, max);
  return {
    points: [s, { x, y: s.y }, { x, y: py }, { x: t.x, y: py }, t],
    lane: { axis: "x", value: x, from: s.y, to: py, min, max },
  };
}

const flip = (p: Point): Point => ({ x: p.y, y: p.x });

/** x·y를 바꿔 계산한 경로를 원래 좌표로 돌린다 */
function flipRoute(r: OrthogonalRoute): OrthogonalRoute {
  return {
    points: r.points.map(flip),
    lane: r.lane ? { ...r.lane, axis: r.lane.axis === "x" ? "y" : "x" } : null,
  };
}

export function orthogonalRoute(
  s: End,
  t: End,
  route?: { x?: number; y?: number },
  /** 두 끝이 붙은 카드 (있으면 경로가 카드를 덜 가로지르게 잡는다) */
  rects?: { s?: Rect | null; t?: Rect | null },
): OrthogonalRoute {
  const ns = normal(s.side);
  const nt = normal(t.side);
  const r = { x: route?.x, y: route?.y };
  let result: OrthogonalRoute;
  if (ns.x !== 0 && nt.x !== 0) {
    result = sideToSide(s.p, ns.x, t.p, nt.x, r);
  } else if (ns.y !== 0 && nt.y !== 0) {
    // 위/아래끼리는 x·y를 바꿔서 같은 규칙으로 그린다
    result = flipRoute(sideToSide(flip(s.p), ns.y, flip(t.p), nt.y, { x: r.y, y: r.x }));
  } else if (ns.x !== 0) {
    result = sideToTopBottom(s.p, ns.x, t.p, nt.y, r, rects?.t ?? undefined);
  } else {
    // 시작점이 위/아래면 끝점에서 거꾸로 그린 뒤 뒤집는다
    const back = sideToTopBottom(t.p, nt.x, s.p, ns.y, r, rects?.s ?? undefined);
    result = { points: [...back.points].reverse(), lane: back.lane };
  }
  // 길이가 없는 구간(일직선)은 옮길 수 없다
  if (result.lane && Math.abs(result.lane.to - result.lane.from) < 1) {
    result = { ...result, lane: null };
  }
  return result;
}

/** 바로 앞 점과 겹친 점을 뺀다 */
function dedupe(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) out.push(p);
  }
  return out;
}

export function toPath(points: Point[]): string {
  return dedupe(points)
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`)
    .join(" ");
}

/** 경로의 직선 구간들 (겹친 점은 뺀다) */
export function segmentsOf(points: Point[]): { a: Point; b: Point }[] {
  const pts = dedupe(points);
  const out: { a: Point; b: Point }[] = [];
  for (let i = 1; i < pts.length; i++) out.push({ a: pts[i - 1]!, b: pts[i]! });
  return out;
}

/**
 * 선 끝을 붙은 변을 따라 delta만큼 민 위치 (끝 구간을 옆으로 끌 때).
 * 이동량은 8px 단위로 맞추고, 모서리에서는 조금 띄운다.
 */
export function slideAnchor(rect: Rect, end: End, delta: number): EdgeAnchor {
  const horizontal = isHorizontalSide(end.side);
  const len = horizontal ? rect.width : rect.height;
  if (len <= 0) return { side: end.side, offset: 0.5 };
  const along =
    (horizontal ? end.p.x - rect.x : end.p.y - rect.y) + Math.round(delta / SNAP) * SNAP;
  const lo = Math.min(CORNER, len / 2);
  const hi = Math.max(len - CORNER, len / 2);
  return { side: end.side, offset: clamp(along, lo, hi) / len };
}

/** 경로를 길이 기준으로 자식 쪽·부모 쪽 절반으로 나눈다 */
export function splitHalves(points: Point[]): { childHalf: string; parentHalf: string } {
  const pts = dedupe(points);
  const segments: { a: Point; b: Point; len: number }[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    segments.push({ a, b, len: Math.hypot(b.x - a.x, b.y - a.y) });
  }
  const total = segments.reduce((sum, seg) => sum + seg.len, 0);
  const first = pts[0] ?? { x: 0, y: 0 };
  if (total === 0) return { childHalf: toPath([first]), parentHalf: toPath([first]) };

  let rest = total / 2;
  const child: Point[] = [first];
  for (const [i, { a, b, len }] of segments.entries()) {
    if (rest <= len) {
      const k = rest / len;
      const mid = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      return {
        childHalf: toPath([...child, mid]),
        parentHalf: toPath([mid, ...pts.slice(i + 1)]),
      };
    }
    child.push(b);
    rest -= len;
  }
  return { childHalf: toPath(pts), parentHalf: toPath([pts[pts.length - 1] ?? first]) };
}

/**
 * 구간을 잡은 뒤 포인터가 움직인 만큼 옮긴 위치. 선의 어느 부분을 잡아도 구간이 포인터로
 * 튀지 않도록 잡은 순간의 구간 위치(startValue)에 이동량을 더한다.
 * 이동량은 8px 단위로 맞추고(잡자마자 튀지 않게 위치가 아닌 이동량을 맞춘다),
 * 결과는 옮길 수 있는 범위 안으로 제한한다.
 */
export function laneValueAfterDrag(
  lane: Lane,
  startValue: number,
  startPointer: Point,
  pointer: Point,
): number {
  const delta = lane.axis === "x" ? pointer.x - startPointer.x : pointer.y - startPointer.y;
  return clamp(startValue + Math.round(delta / 8) * 8, lane.min, lane.max);
}
