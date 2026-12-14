/**
 * 선만 정리: 카드 위치는 그대로 두고 관계선의 세로 구간과 끝점만 다시 잡는다.
 * 사람이 정돈한 배치를 살리면서, 선끼리 겹치거나 맞닿고 카드를 지나가는 것을 줄인다.
 *
 * - 같은 부모 카드의 같은 변으로 들어오는 선은 끝점을 벌린다 (자식 높이 순서대로)
 * - 세로 구간이 같은 높이 범위를 지나는 선끼리는 서로 다른 x를 주고, 교차가 적은 순서로 늘어놓는다
 * - 세로 구간이 다른 카드를 지나가면 가까운 빈 x로 비킨다
 */
import type { EdgeAnchor } from "../bindings/EdgeAnchor";
import type { EdgeRoute } from "../bindings/EdgeRoute";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Position } from "../bindings/Position";
import type { Table } from "../bindings/Table";
import { orthogonalRoute, type Point } from "../canvas/route";
import { findTable, sameName } from "./barker";
import { cardWidth, nodeHeight } from "./cardSize";
import { pickSides, portPoint } from "./edgeGeometry";

/** 카드와 세로 구간 사이 최소 여백 */
const EDGE_GAP = 20;
/** 나란한 세로 구간 사이 간격 */
const LANE_SPACING = 14;
/** 같은 변으로 들어오는 끝점 사이 간격과 모서리 여백 */
const END_SPACING = 12;
const END_CORNER = 10;
/** 카드 오른쪽으로 돌아 나가는 선(위아래로 겹친 카드, 자기 참조)이 쓸 수 있는 폭 */
const LOOP_WIDTH = 160;

type Edge = {
  index: number;
  child: string;
  parent: string;
  childY: number;
  /** 끝점(부모 쪽) y. 벌린 뒤의 값 */
  parentY: number;
  parentTop: number;
  parentHeight: number;
  parentSide: "left" | "right";
  /** 부모 카드 위 기본 끝점 위치 (카드 위쪽에서 잰 거리) */
  parentOffset: number;
  /** 세로 구간이 들어갈 수 있는 x 범위 */
  xlo: number;
  xhi: number;
  /** 카드 오른쪽으로 돌아 나가는 선 */
  loop: boolean;
  /** 세로 구간의 왼쪽·오른쪽에 붙는 끝들의 y */
  left: number[];
  right: number[];
  /** 실제 경로를 그릴 때 쓰는 끝점·변·카드 */
  start: Point;
  startSide: "left" | "right";
  endX: number;
  childRect: { x: number; y: number; width: number; height: number };
  parentRect: { x: number; y: number; width: number; height: number };
};

type Rect = { name: string; x: number; y: number; w: number; h: number };

/** 문서의 관계선마다 새 경로. 좌표가 없는 테이블의 관계는 undefined(자동) */
export function tidyLines(doc: ErdDocument): (EdgeRoute | undefined)[] {
  const layout = doc.layout ?? {};
  const cards: Rect[] = doc.tables
    .filter((t) => layout[t.name])
    .map((t) => ({
      name: t.name,
      ...xy(layout[t.name]!),
      w: cardWidth(doc, t),
      h: nodeHeight(t),
    }));

  const edges: Edge[] = [];
  doc.relationships.forEach((rel, index) => {
    const child = findTable(doc, rel.from.table);
    const parent = findTable(doc, rel.to.table);
    const cp = child ? layout[child.name] : undefined;
    const pp = parent ? layout[parent.name] : undefined;
    if (!child || !parent || !cp || !pp) return;
    edges.push(
      edgeOf(
        index,
        { table: child, at: cp, width: cardWidth(doc, child) },
        { table: parent, at: pp, width: cardWidth(doc, parent) },
        rel.from.columns[0],
        rel.to.columns[0],
      ),
    );
  });

  const ends = spreadEnds(edges);
  const lanes = assignLanes(edges, cards);
  refine(edges, lanes, cards);

  const routes: (EdgeRoute | undefined)[] = doc.relationships.map(() => undefined);
  for (const e of edges) {
    const x = lanes.get(e.index);
    const to = ends.get(e.index);
    if (x === undefined && !to) continue;
    routes[e.index] = { ...(x !== undefined ? { x } : {}), ...(to ? { to } : {}) };
  }
  return routes;
}

/** 선만 정리한 문서 */
export function withTidyLines(doc: ErdDocument): ErdDocument {
  const routes = tidyLines(doc);
  return {
    ...doc,
    relationships: doc.relationships.map((r, i) => {
      const route = routes[i];
      const next = { ...r };
      if (route) next.route = route;
      else delete next.route;
      return next;
    }),
  };
}

function xy(p: Position): { x: number; y: number } {
  return { x: p.x, y: p.y };
}

type Card = { table: Table; at: Position; width: number };

function edgeOf(
  index: number,
  { table: child, at: cp, width: cw }: Card,
  { table: parent, at: pp, width: pw }: Card,
  childColumn: string | undefined,
  parentColumn: string | undefined,
): Edge {
  const self = child === parent;
  const [cs, ps] = pickSides(cp, pp, self, cw, pw);
  const s = portPoint(child, cp, childColumn ?? "", cs, cw);
  const t = portPoint(parent, pp, parentColumn ?? "", ps, pw);
  const loop = cs === ps;
  let xlo: number;
  let xhi: number;
  if (loop) {
    // 둘 다 오른쪽: 더 오른쪽으로 나온 카드 바깥으로 돌아 나간다
    xlo = Math.max(cp.x + cw, pp.x + pw) + EDGE_GAP;
    xhi = xlo + LOOP_WIDTH;
  } else {
    const [left, right] = cp.x < pp.x ? [cp.x + cw, pp.x] : [pp.x + pw, cp.x];
    xlo = left + EDGE_GAP;
    xhi = right - EDGE_GAP;
  }
  return {
    index,
    child: child.name,
    parent: parent.name,
    childY: s.y,
    parentY: t.y,
    parentTop: pp.y,
    parentHeight: nodeHeight(parent),
    parentSide: ps === "L" ? "left" : "right",
    parentOffset: t.y - pp.y,
    xlo,
    xhi,
    loop,
    left: [],
    right: [],
    start: s,
    startSide: cs === "L" ? "left" : "right",
    endX: t.x,
    childRect: { x: cp.x, y: cp.y, width: cw, height: nodeHeight(child) },
    parentRect: { x: pp.x, y: pp.y, width: pw, height: nodeHeight(parent) },
  };
}

/** 같은 부모·같은 변으로 들어오는 선의 끝점을 자식 높이 순서로 벌린다 */
function spreadEnds(edges: Edge[]): Map<number, EdgeAnchor> {
  const groups = new Map<string, Edge[]>();
  for (const e of edges) {
    if (sameName(e.child, e.parent)) continue;
    const key = `${e.parent.toLowerCase()}\u0000${e.parentSide}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const ends = new Map<number, EdgeAnchor>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => a.childY - b.childY || a.index - b.index);
    const h = group[0]!.parentHeight;
    const k = sorted.length;
    const step = Math.min(END_SPACING, (h - 2 * END_CORNER) / (k - 1));
    const center = median(sorted.map((e) => e.parentOffset));
    const span = step * (k - 1);
    const start = Math.min(
      Math.max(center - span / 2, END_CORNER),
      Math.max(END_CORNER, h - END_CORNER - span),
    );
    sorted.forEach((e, i) => {
      const offset = start + i * step;
      e.parentY = e.parentTop + offset;
      if (Math.abs(offset - e.parentOffset) >= 0.5) {
        ends.set(e.index, { side: e.parentSide, offset: offset / h });
      }
    });
  }
  return ends;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const lo = (e: Edge) => Math.min(e.childY, e.parentY);
const hi = (e: Edge) => Math.max(e.childY, e.parentY);

/** 세로 구간의 x를 정한다 */
function assignLanes(edges: Edge[], cards: Rect[]): Map<number, number> {
  // 곧은 선과 세로 구간을 둘 자리가 없는 선은 자동 경로에 맡긴다
  const bending = edges.filter(
    (e) => e.xhi - e.xlo >= 0 && (e.loop || Math.abs(e.childY - e.parentY) >= 0.5),
  );
  for (const e of bending) {
    if (e.loop) {
      e.left = [e.childY, e.parentY];
    } else {
      // 왼쪽 카드에 붙은 끝이 left
      const childIsLeft = isChildLeft(e, cards);
      (childIsLeft ? e.left : e.right).push(e.childY);
      (childIsLeft ? e.right : e.left).push(e.parentY);
    }
  }

  // x 범위와 높이 범위가 함께 겹치는 선끼리 묶는다
  const parent = bending.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < bending.length; i++) {
    for (let j = i + 1; j < bending.length; j++) {
      const a = bending[i]!;
      const b = bending[j]!;
      const xOverlap = a.xlo <= b.xhi && b.xlo <= a.xhi;
      const yOverlap = lo(a) <= hi(b) + LANE_SPACING && lo(b) <= hi(a) + LANE_SPACING;
      if (xOverlap && yOverlap) parent[find(i)] = find(j);
    }
  }
  const clusters = new Map<number, Edge[]>();
  bending.forEach((e, i) => clusters.set(find(i), [...(clusters.get(find(i)) ?? []), e]));

  const lanes = new Map<number, number>();
  const placed: { x: number; lo: number; hi: number }[] = [];
  for (const cluster of clusters.values()) {
    const order = orderLanes(cluster);
    const a = Math.max(...order.map((e) => e.xlo));
    const b = Math.min(...order.map((e) => e.xhi));
    const width = (order.length - 1) * LANE_SPACING;
    const loops = order.every((e) => e.loop);
    // 공통 범위가 있으면 그 가운데에(돌아 나가는 선은 카드 쪽부터), 없으면 각자의 가운데에
    const shared = b - a >= width;
    const start = loops ? a : shared ? (a + b) / 2 - width / 2 : NaN;
    order.forEach((e, i) => {
      const want = shared || loops ? start + i * LANE_SPACING : (e.xlo + e.xhi) / 2;
      const x = freeX(e, clamp(want, e.xlo, e.xhi), cards, placed);
      lanes.set(e.index, Math.round(x));
      placed.push({ x: Math.round(x), lo: lo(e), hi: hi(e) });
    });
  }
  return lanes;
}

/** 자식 카드가 세로 구간의 왼쪽에 있는지 */
function isChildLeft(e: Edge, cards: Rect[]): boolean {
  const child = cards.find((c) => sameName(c.name, e.child));
  const parent = cards.find((c) => sameName(c.name, e.parent));
  return !!child && !!parent && child.x < parent.x;
}

function clamp(v: number, a: number, b: number): number {
  return Math.min(Math.max(v, a), b);
}

/**
 * 원하는 x에서 가장 가까운, 다른 카드를 지나지 않고 이미 놓은 세로 구간과 맞닿지 않는 x.
 * 범위 안에 그런 자리가 없으면 원하는 x를 그대로 쓴다
 */
function freeX(
  e: Edge,
  want: number,
  cards: Rect[],
  placed: { x: number; lo: number; hi: number }[],
): number {
  const y0 = lo(e);
  const y1 = hi(e);
  const ok = (x: number) =>
    !cards.some(
      (c) =>
        !sameName(c.name, e.child) &&
        !sameName(c.name, e.parent) &&
        x > c.x - 4 &&
        x < c.x + c.w + 4 &&
        y1 > c.y &&
        y0 < c.y + c.h,
    ) && !placed.some((p) => Math.abs(p.x - x) < LANE_SPACING - 1 && y1 >= p.lo && y0 <= p.hi);
  if (ok(want)) return want;
  for (let d = 2; d <= e.xhi - e.xlo; d += 2) {
    if (want + d <= e.xhi && ok(want + d)) return want + d;
    if (want - d >= e.xlo && ok(want - d)) return want - d;
  }
  return want;
}

/** i를 j보다 왼쪽에 둘 때 생기는 교차 수 */
function pairCost(i: Edge, j: Edge): number {
  let cost = 0;
  for (const y of j.left) if (y > lo(i) + 0.5 && y < hi(i) - 0.5) cost++;
  for (const y of i.right) if (y > lo(j) + 0.5 && y < hi(j) - 0.5) cost++;
  return cost;
}

/** 교차가 적은 순서 (짧은 구간부터 넣고, 이웃끼리 바꿔 보며 다듬는다) */
function orderLanes(group: Edge[]): Edge[] {
  const order: Edge[] = [];
  for (const g of [...group].sort((a, b) => hi(a) - lo(a) - (hi(b) - lo(b)))) {
    let best = 0;
    let bestCost = Infinity;
    for (let at = 0; at <= order.length; at++) {
      let cost = 0;
      for (let k = 0; k < order.length; k++) {
        cost += k < at ? pairCost(order[k]!, g) : pairCost(g, order[k]!);
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = at;
      }
    }
    order.splice(best, 0, g);
  }
  for (let pass = 0; pass < order.length; pass++) {
    let improved = false;
    for (let k = 0; k + 1 < order.length; k++) {
      const a = order[k]!;
      const b = order[k + 1]!;
      if (pairCost(b, a) < pairCost(a, b)) {
        order[k] = b;
        order[k + 1] = a;
        improved = true;
      }
    }
    if (!improved) break;
  }
  return order;
}

// ── 다듬기: 선마다 후보 x를 실제 선 모양으로 재 보고 가장 나은 자리로 옮긴다 ──

type Seg = { a: Point; b: Point; v: boolean };

/** 다듬기 반복 횟수와 후보 간격 */
const REFINE_PASSES = 3;
const CANDIDATE_STEP = 7;
/** 비용 가중치: 카드 통과 > 맞닿음 > 교차 */
const COST_THROUGH = 40;
const COST_TOUCH = 20;
const COST_CROSS = 3;
const NEAR = 6;
/** 큰 문서에서도 오래 걸리지 않게 다듬기에 쓰는 시간 */
const REFINE_MS = 400;

function pathOf(e: Edge, x: number | undefined): Seg[] {
  const { points } = orthogonalRoute(
    { p: e.start, side: e.startSide },
    { p: { x: e.endX, y: e.parentY }, side: e.parentSide },
    x === undefined ? undefined : { x },
    { s: e.childRect, t: e.parentRect },
  );
  const out: Seg[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (a.x !== b.x || a.y !== b.y) out.push({ a, b, v: a.x === b.x });
  }
  return out;
}

const mn = (a: number, b: number) => Math.min(a, b);
const mx = (a: number, b: number) => Math.max(a, b);

function segCost(s: Seg, t: Seg): number {
  if (s.v !== t.v) {
    const [h, v] = s.v ? [t, s] : [s, t];
    const x = v.a.x;
    const y = h.a.y;
    const crosses =
      x > mn(h.a.x, h.b.x) + 0.5 &&
      x < mx(h.a.x, h.b.x) - 0.5 &&
      y > mn(v.a.y, v.b.y) + 0.5 &&
      y < mx(v.a.y, v.b.y) - 0.5;
    return crosses ? COST_CROSS : 0;
  }
  const [c1, c2, lo1, hi1, lo2, hi2] = s.v
    ? [s.a.x, t.a.x, mn(s.a.y, s.b.y), mx(s.a.y, s.b.y), mn(t.a.y, t.b.y), mx(t.a.y, t.b.y)]
    : [s.a.y, t.a.y, mn(s.a.x, s.b.x), mx(s.a.x, s.b.x), mn(t.a.x, t.b.x), mx(t.a.x, t.b.x)];
  if (Math.abs(c1 - c2) >= NEAR) return 0;
  return mn(hi1, hi2) - mx(lo1, lo2) > 1 ? COST_TOUCH : 0;
}

function throughCost(e: Edge, segs: Seg[], cards: Rect[]): number {
  let cost = 0;
  for (const c of cards) {
    if (sameName(c.name, e.child) || sameName(c.name, e.parent)) continue;
    const hit = segs.some((s) =>
      s.v
        ? s.a.x > c.x + 1 &&
          s.a.x < c.x + c.w - 1 &&
          mx(s.a.y, s.b.y) > c.y + 1 &&
          mn(s.a.y, s.b.y) < c.y + c.h - 1
        : s.a.y > c.y + 1 &&
          s.a.y < c.y + c.h - 1 &&
          mx(s.a.x, s.b.x) > c.x + 1 &&
          mn(s.a.x, s.b.x) < c.x + c.w - 1,
    );
    if (hit) cost += COST_THROUGH;
  }
  return cost;
}

function refine(edges: Edge[], lanes: Map<number, number>, cards: Rect[]): void {
  const paths = new Map<number, Seg[]>(edges.map((e) => [e.index, pathOf(e, lanes.get(e.index))]));
  const movable = edges.filter((e) => lanes.has(e.index));
  const costOf = (e: Edge, segs: Seg[]) => {
    let cost = throughCost(e, segs, cards);
    for (const other of edges) {
      if (other.index === e.index) continue;
      const theirs = paths.get(other.index)!;
      // 같은 부모 컬럼으로 모이는 끝 구간은 맞닿아도 괜찮다
      const sameEnd = sameName(other.parent, e.parent) && Math.abs(other.parentY - e.parentY) < 0.5;
      for (const s of segs) {
        for (const t of theirs) {
          const c = segCost(s, t);
          cost += sameEnd && c === COST_TOUCH ? 0 : c;
        }
      }
    }
    return cost;
  };
  const deadline = Date.now() + REFINE_MS;
  for (let pass = 0; pass < REFINE_PASSES && Date.now() < deadline; pass++) {
    let changed = false;
    for (const e of movable) {
      if (Date.now() >= deadline) break;
      const current = lanes.get(e.index)!;
      const center = (e.xlo + e.xhi) / 2;
      let best = current;
      let bestCost = costOf(e, paths.get(e.index)!) + Math.abs(current - center) * 0.001;
      for (let x = e.xlo; x <= e.xhi + 0.01; x += CANDIDATE_STEP) {
        const cx = Math.round(x);
        if (cx === current) continue;
        const segs = pathOf(e, cx);
        const cost = costOf(e, segs) + Math.abs(cx - center) * 0.001;
        if (cost < bestCost - 1e-9) {
          bestCost = cost;
          best = cx;
        }
      }
      if (best !== current) {
        lanes.set(e.index, best);
        paths.set(e.index, pathOf(e, best));
        changed = true;
      }
    }
    if (!changed) break;
  }
}
