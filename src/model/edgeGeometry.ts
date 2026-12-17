/**
 * 관계선 모양을 화면과 같은 규칙으로 계산한다 (캔버스 없이).
 * 자동 정렬이 선이 엉키지 않는 배치를 고를 때, 그리고 그 품질을 재는 테스트에서 쓴다.
 */
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Position } from "../bindings/Position";
import type { Table } from "../bindings/Table";
import { anchorPoint, type End, orthogonalRoute, type Point, type Rect } from "../canvas/route";
import { findTable, sameName } from "./barker";
import { cardWidth, NODE_HEADER_HEIGHT, NODE_ROW_HEIGHT, NODE_WIDTH, nodeHeight } from "./cardSize";

/** 컬럼 목록 위쪽 여백 (EntityNode의 py-0.5) */
const ROWS_TOP = 2;

/**
 * 자식·부모 카드의 위치로 관계선이 붙을 쪽(L/R)을 고른다.
 * 좌우로 48px 넘게 떨어져 있지 않으면(위아래로 겹치면) 둘 다 오른쪽, 아니면 서로 마주 보는 쪽
 */
export function pickSides(
  child: Position | undefined,
  parent: Position | undefined,
  selfReference = false,
  childWidth = NODE_WIDTH,
  parentWidth = NODE_WIDTH,
): ["L" | "R", "L" | "R"] {
  if (!child || !parent || selfReference) return ["R", "R"];
  const gap = Math.max(parent.x - (child.x + childWidth), child.x - (parent.x + parentWidth));
  if (gap < 48) return ["R", "R"];
  return child.x < parent.x ? ["R", "L"] : ["L", "R"];
}

/** 컬럼 줄의 왼쪽·오른쪽 끝 (관계선이 붙는 곳) */
export function portPoint(
  table: Table,
  at: Position,
  column: string,
  side: "L" | "R",
  width = NODE_WIDTH,
): Point {
  const index = Math.max(
    0,
    table.columns.findIndex((c) => sameName(c.name, column)),
  );
  return {
    x: side === "L" ? at.x : at.x + width,
    y: at.y + NODE_HEADER_HEIGHT + ROWS_TOP + index * NODE_ROW_HEIGHT + NODE_ROW_HEIGHT / 2,
  };
}

export function cardRect(table: Table, at: Position, width = NODE_WIDTH): Rect {
  return { x: at.x, y: at.y, width, height: nodeHeight(table) };
}

export type RoutedEdge = { index: number; from: string; to: string; points: Point[] };

/** 문서의 모든 관계선 경로 (좌표가 없는 테이블의 관계는 뺀다) */
export function routeEdges(doc: ErdDocument): RoutedEdge[] {
  const layout = doc.layout ?? {};
  const out: RoutedEdge[] = [];
  doc.relationships.forEach((rel, index) => {
    const child = findTable(doc, rel.from.table);
    const parent = findTable(doc, rel.to.table);
    const cp = child ? layout[child.name] : undefined;
    const pp = parent ? layout[parent.name] : undefined;
    if (!child || !parent || !cp || !pp) return;
    const cw = cardWidth(doc, child);
    const pw = cardWidth(doc, parent);
    const [cs, ps] = pickSides(cp, pp, child === parent, cw, pw);
    const cRect = cardRect(child, cp, cw);
    const pRect = cardRect(parent, pp, pw);
    const route = rel.route;
    const auto = (
      t: Table,
      at: Position,
      col: string | undefined,
      side: "L" | "R",
      width: number,
    ): End => ({
      p: portPoint(t, at, col ?? "", side, width),
      side: side === "L" ? "left" : "right",
    });
    const s: End = route?.from
      ? { p: anchorPoint(cRect, route.from), side: route.from.side }
      : auto(child, cp, rel.from.columns[0], cs, cw);
    const t: End = route?.to
      ? { p: anchorPoint(pRect, route.to), side: route.to.side }
      : auto(parent, pp, rel.to.columns[0], ps, pw);
    const { points } = orthogonalRoute(s, t, route, { s: cRect, t: pRect });
    out.push({ index, from: child.name, to: parent.name, points });
  });
  return out;
}

type Segment = { a: Point; b: Point };

function segments(points: Point[]): Segment[] {
  const out: Segment[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (a.x !== b.x || a.y !== b.y) out.push({ a, b });
  }
  return out;
}

const vertical = (s: Segment) => s.a.x === s.b.x;
const lo = (a: number, b: number) => Math.min(a, b);
const hi = (a: number, b: number) => Math.max(a, b);

/** 가로·세로 구간이 서로 가로지르는지 (끝끼리 닿는 것은 빼고) */
function crosses(h: Segment, v: Segment): boolean {
  const y = h.a.y;
  const x = v.a.x;
  const EPS = 0.5;
  return (
    x > lo(h.a.x, h.b.x) + EPS &&
    x < hi(h.a.x, h.b.x) - EPS &&
    y > lo(v.a.y, v.b.y) + EPS &&
    y < hi(v.a.y, v.b.y) - EPS
  );
}

/** 같은 방향 구간이 같은 줄에서 겹치는 길이 */
function overlap(p: Segment, q: Segment): number {
  if (vertical(p) !== vertical(q)) return 0;
  if (vertical(p)) {
    if (Math.abs(p.a.x - q.a.x) > 2) return 0;
    return Math.max(
      0,
      Math.min(hi(p.a.y, p.b.y), hi(q.a.y, q.b.y)) - Math.max(lo(p.a.y, p.b.y), lo(q.a.y, q.b.y)),
    );
  }
  if (Math.abs(p.a.y - q.a.y) > 2) return 0;
  return Math.max(
    0,
    Math.min(hi(p.a.x, p.b.x), hi(q.a.x, q.b.x)) - Math.max(lo(p.a.x, p.b.x), lo(q.a.x, q.b.x)),
  );
}

/**
 * 구간이 카드 안을 지나는지 (테두리에 닿는 것은 빼고).
 * `hug`만큼 테두리 바깥으로 붙어 지나는 것도 지나는 것으로 본다
 */
function throughRect(s: Segment, r: Rect, hug = 0): boolean {
  const M = hug > 0 ? -hug : 1;
  if (vertical(s)) {
    const x = s.a.x;
    return (
      x > r.x + M &&
      x < r.x + r.width - M &&
      hi(s.a.y, s.b.y) > r.y + M &&
      lo(s.a.y, s.b.y) < r.y + r.height - M
    );
  }
  const y = s.a.y;
  return (
    y > r.y + M &&
    y < r.y + r.height - M &&
    hi(s.a.x, s.b.x) > r.x + M &&
    lo(s.a.x, s.b.x) < r.x + r.width - M
  );
}

export type LayoutQuality = {
  /** 서로 다른 관계선이 가로지르는 횟수 */
  crossings: number;
  /** 서로 다른 관계선이 같은 줄에 겹쳐 구별되지 않는 구간 수 (같은 부모로 모이는 끝 구간은 뺀다) */
  overlaps: number;
  /** 관계선이 양 끝이 아닌 다른 카드를 지나가는 횟수 (`hug`를 주면 테두리에 바짝 붙어 지나는 것도) */
  throughCards: number;
  /** 서로 맞닿는 관계선 쌍: 같은 줄에 겹치는 구간이 있거나 끝점이 같은 곳 (가로지르는 교차는 crossings) */
  touches: number;
  /** 꺾임 수 합계 */
  bends: number;
  /** 선 길이 합계 */
  length: number;
};

/**
 * `hug`(px)를 주면 카드 테두리 바깥 그 거리 안으로 지나는 선도 카드를 지나는 것으로 센다.
 * 테두리를 따라 달리는 선은 테두리와 구별되지 않아 카드를 지나는 것만큼 읽기 어렵다
 */
export function layoutQuality(doc: ErdDocument, hug = 0): LayoutQuality {
  const edges = routeEdges(doc).map((e) => ({ ...e, segs: segments(e.points) }));
  const layout = doc.layout ?? {};
  const cards = doc.tables
    .filter((t) => layout[t.name])
    .map((t) => ({ name: t.name, rect: cardRect(t, layout[t.name]!, cardWidth(doc, t)) }));
  const q: LayoutQuality = {
    crossings: 0,
    overlaps: 0,
    throughCards: 0,
    touches: 0,
    bends: 0,
    length: 0,
  };

  for (const e of edges) {
    q.bends += Math.max(0, e.segs.length - 1);
    for (const s of e.segs) q.length += Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y);
    for (const card of cards) {
      if (sameName(card.name, e.from) || sameName(card.name, e.to)) continue;
      if (e.segs.some((s) => throughRect(s, card.rect, hug))) q.throughCards += 1;
    }
  }
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const a = edges[i]!;
      const b = edges[j]!;
      // 같은 부모 컬럼으로 모이는 선은 끝에서 합쳐지는 것이 자연스럽다
      const sameTarget = sameName(a.to, b.to) && a.points.at(-1)?.y === b.points.at(-1)?.y;
      let touching = [a.points[0], a.points.at(-1)].some((p) =>
        [b.points[0], b.points.at(-1)].some((q) => p && q && p.x === q.x && p.y === q.y),
      );
      for (const s of a.segs) {
        for (const t of b.segs) {
          if (vertical(s) !== vertical(t)) {
            if (vertical(s) ? crosses(t, s) : crosses(s, t)) q.crossings += 1;
          } else {
            const shared = overlap(s, t);
            if (shared > 0.5) touching = true;
            if (!sameTarget && shared > 4) q.overlaps += 1;
          }
        }
      }
      if (touching) q.touches += 1;
    }
  }
  return q;
}
