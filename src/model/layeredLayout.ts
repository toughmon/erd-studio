/**
 * 관계선이 엉키지 않는 계층 배치 (관계로 이어진 한 묶음).
 *
 * 관계선은 카드 왼쪽·오른쪽의 "컬럼 줄"에 붙어 직각으로 꺾이므로, 카드 가운데를 잇는 선을
 * 기준으로 하는 일반 그래프 배치(dagre)만으로는 선이 서로 엇갈리고 카드를 가로지른다.
 * 여기서는 dagre로 단(rank, 부모 → 자식 순서의 세로 줄)만 정하고 나머지를 직접 정한다.
 *
 * 1. 부모가 왼쪽, 자식이 오른쪽 단에 온다 (선이 늘 카드 옆면끼리 마주 보게)
 * 2. 두 단 이상 건너뛰는 선은 사이 단에 빈 자리(통로)를 둬 카드를 지나가지 않게 한다
 * 3. 각 단 안의 순서·높이는 이어진 컬럼 줄 높이를 맞추는 쪽으로 여러 번 다시 잡는다
 *    (선이 곧게 이어질수록 꺾임·교차가 준다)
 * 4. 단 사이의 세로 구간(lane)은 선마다 따로 두고, 교차가 가장 적은 순서로 늘어놓는다
 * 5. 같은 카드 옆면으로 들어오는 선은 한 점에 모이지 않게 끝점을 위아래로 벌린다
 *    (자식 카드 높이 순서대로 놓아 서로 엇갈리지 않게). 선끼리 맞닿거나 겹치지 않는다
 * 6. 위 과정을 여러 번 돌려 실제 선 모양으로 잰 교차·겹침이 가장 적은 배치를 고른다
 */
import { graphlib, layout } from "@dagrejs/dagre";
import type { AnchorSide } from "../bindings/AnchorSide";
import type { EdgeAnchor } from "../bindings/EdgeAnchor";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Position } from "../bindings/Position";
import type { Table } from "../bindings/Table";
import { sameName } from "./barker";
import { layoutQuality } from "./edgeGeometry";
import { cardWidth, NODE_HEADER_HEIGHT, NODE_ROW_HEIGHT, nodeHeight } from "./cardSize";

/** 같은 단의 카드 사이 간격 */
const NODE_GAP = 40;
/** 통로(지나가는 선)와 카드 사이 여백 */
const PASS_MARGIN = 18;
/** 단 사이 최소 간격 */
const MIN_RANK_GAP = 120;
/** 관계선이 카드에서 처음 꺾이기까지의 거리 (route.ts의 GAP) */
const EDGE_GAP = 24;
/** 세로 구간끼리의 간격 */
const LANE_SPACING = 14;
const ROWS_TOP = 2;
const SWEEPS = 16;
const ATTEMPTS = 8;
/** 순서 바꾸기 탐색에 쓰는 시간 상한 (묶음 하나) */
const SEARCH_MS = 60;
/** 이보다 관계가 많은 묶음은 탐색을 줄인다 */
const LARGE_EDGES = 250;
/** 이만큼 어긋난 선은 카드를 옮겨 곧게 편다 */
const JOG = 20;
/** 카드 테두리에 이만큼 붙어 지나는 선도 카드를 지나는 것으로 보고 피한다 */
const HUG = 6;
/** 같은 옆면으로 들어오는 선의 끝점 간격 */
const END_SPACING = 12;
/** 끝점을 카드 모서리에서 띄우는 거리 */
const END_CORNER = 10;

export type ComponentLayout = {
  positions: Record<string, Position>;
  /** 관계 번호 → 꺾이는 세로 구간의 x */
  lanes: Map<number, number>;
  /** 관계 번호 → 부모 카드에 붙는 끝점 (여러 선이 한 옆면으로 들어와 벌린 경우만) */
  ends: Map<number, EdgeAnchor>;
  width: number;
  height: number;
};

type LayerNode = {
  id: string;
  rank: number;
  height: number;
  /** 통로 자리 (지나가는 선) */
  pass: boolean;
  /** 통로가 따라가는 관계선. 선은 정확히 부모 쪽 끝점 높이로 지나간다 */
  bus?: { parent: string; edge: number };
  y: number;
};

/** 카드 위쪽에서 잰 선의 높이. `{ edge }`는 그 관계선의 부모 쪽 끝점 (배치하며 바뀐다) */
type Offset = number | { edge: number };

/** 이웃 단의 노드와의 연결. 내 쪽 offset에 상대 쪽 offset이 오도록 맞춘다 */
type Link = { other: string; mine: Offset; theirs: Offset };

type EdgeInfo = {
  index: number;
  child: string;
  parent: string;
  childOffset: number;
  parentOffset: number;
  childRank: number;
  parentRank: number;
  /** 세로 구간이 놓이는 단 사이 (gap g = g단과 g+1단 사이). 자기 참조는 카드 오른쪽 */
  gap: number;
  /** 부모 카드의 어느 옆면에 붙는지 */
  parentSide: AnchorSide;
  self: boolean;
};

function portOffset(table: Table, column: string | undefined): number {
  const index = Math.max(
    0,
    table.columns.findIndex((c) => sameName(c.name, column ?? "")),
  );
  return NODE_HEADER_HEIGHT + ROWS_TOP + index * NODE_ROW_HEIGHT + NODE_ROW_HEIGHT / 2;
}

/** dagre로 단만 정한다 (network simplex: 선 길이 합이 짧은 단 배정) */
type Ranker = "network-simplex" | "tight-tree" | "longest-path";

function dagreRanks(
  doc: ErdDocument,
  tables: Table[],
  ranker: Ranker,
): Ranks & { graph: graphlib.Graph } {
  const g = new graphlib.Graph();
  g.setGraph({ rankdir: "LR", nodesep: 48, ranksep: 120, marginx: 0, marginy: 0, ranker });
  g.setDefaultEdgeLabel(() => ({}));
  const names = new Set(tables.map((t) => t.name));
  for (const t of tables) g.setNode(t.name, { width: cardWidth(doc, t), height: nodeHeight(t) });
  for (const rel of doc.relationships) {
    if (rel.from.table === rel.to.table) continue;
    if (names.has(rel.to.table) && names.has(rel.from.table))
      g.setEdge(rel.to.table, rel.from.table);
  }
  layout(g);
  const xs = [...new Set(tables.map((t) => Math.round(g.node(t.name).x)))].sort((a, b) => a - b);
  const rank = new Map<string, number>();
  const order = new Map<string, number>();
  for (const t of tables) {
    const n = g.node(t.name);
    rank.set(t.name, xs.indexOf(Math.round(n.x)));
    order.set(t.name, n.y);
  }
  return { rank, order, graph: g };
}

/** 단 배정과 각 단 안의 첫 순서(dagre가 놓은 y) */
type Ranks = { rank: Map<string, number>; order: Map<string, number> };

/**
 * 끝(자식 없는) 테이블은 부모 바로 다음 단으로, 시작(부모 없는) 테이블은 자식 바로 앞 단으로 당긴다.
 * 단 배정 방법에 따라 끝 테이블이 모두 맨 오른쪽 단에 몰리면 선이 여러 단을 건너 길게 늘어진다
 */
function tightRanks(g: graphlib.Graph, start: Map<string, number>): Map<string, number> {
  const rank = new Map(start);
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const v of g.nodes()) {
      const parents = (g.predecessors(v) ?? []).map(String);
      const children = (g.successors(v) ?? []).map(String);
      let next = rank.get(v)!;
      if (children.length === 0 && parents.length > 0) {
        next = Math.max(...parents.map((p) => rank.get(p)!)) + 1;
      } else if (parents.length === 0 && children.length > 0) {
        next = Math.min(...children.map((c) => rank.get(c)!)) - 1;
      }
      if (next !== rank.get(v)) {
        rank.set(v, next);
        moved = true;
      }
    }
    if (!moved) break;
  }
  // 빈 단을 없애고 0부터 다시 센다
  const used = [...new Set(rank.values())].sort((a, b) => a - b);
  for (const [v, r] of rank) rank.set(v, used.indexOf(r));
  return rank;
}

/**
 * 순서를 지키며 원하는 위치에 가장 가깝게 놓는다 (간격 제약이 있는 1차원 정렬 회귀, PAV).
 * `want[i]`는 i번째 노드의 원하는 위쪽 y, `heights`·`gaps`는 다음 노드까지 띄울 거리
 */
function placeInOrder(want: number[], weight: number[], spacing: number[]): number[] {
  const n = want.length;
  // z_i = y_i - c_i 로 바꾸면 제약은 z_i ≥ z_{i-1} 이 된다
  const c: number[] = [];
  let acc = 0;
  for (let i = 0; i < n; i++) {
    c.push(acc);
    acc += spacing[i] ?? 0;
  }
  const blocks: { sum: number; w: number; count: number }[] = [];
  for (let i = 0; i < n; i++) {
    blocks.push({ sum: (want[i]! - c[i]!) * weight[i]!, w: weight[i]!, count: 1 });
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1]!;
      const prev = blocks[blocks.length - 2]!;
      if (prev.sum / prev.w <= last.sum / last.w) break;
      blocks.pop();
      prev.sum += last.sum;
      prev.w += last.w;
      prev.count += last.count;
    }
  }
  const out: number[] = [];
  let i = 0;
  for (const b of blocks) {
    const z = b.sum / b.w;
    for (let k = 0; k < b.count; k++, i++) out.push(z + c[i]!);
  }
  return out;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** 세로 구간 묶음: 같은 부모 컬럼에서 같은 단 사이로 나가는 선들 */
type LaneGroup = {
  edges: number[];
  /** 왼쪽 끝들의 y, 오른쪽 끝들의 y */
  left: number[];
  right: number[];
  lo: number;
  hi: number;
  self: boolean;
};

/** i를 j보다 왼쪽에 둘 때 생기는 교차 수 */
function pairCost(i: LaneGroup, j: LaneGroup): number {
  let cost = 0;
  for (const y of j.left) if (y > i.lo + 0.5 && y < i.hi - 0.5) cost++;
  for (const y of i.right) if (y > j.lo + 0.5 && y < j.hi - 0.5) cost++;
  return cost;
}

/** 교차가 적은 순서로 늘어놓는다 (삽입 후 이웃끼리 바꿔 보며 다듬기) */
function orderLanes(groups: LaneGroup[]): LaneGroup[] {
  const order: LaneGroup[] = [];
  // 짧은 구간부터 넣으면 보통 결과가 좋다
  for (const g of [...groups].sort((a, b) => a.hi - a.lo - (b.hi - b.lo))) {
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
  // 자기 참조 고리는 카드 바로 옆이어야 한다
  return [...order.filter((g) => g.self), ...order.filter((g) => !g.self)];
}

/** 단 배정 방법 세 가지(와 끝 테이블을 당긴 변형)로 배치해 보고 실제 선 모양이 가장 나은 것을 고른다 */
export function layeredComponent(doc: ErdDocument, tables: Table[]): ComponentLayout {
  let best: { layout: ComponentLayout; score: number } | null = null;
  // 아주 큰 묶음은 시간이 오래 걸리지 않게 한 가지 방법만 쓴다
  const large = edgeCount(doc, tables) > LARGE_EDGES;
  const rankers: Ranker[] = large
    ? ["network-simplex"]
    : ["network-simplex", "tight-tree", "longest-path"];
  // 이미 배치된 문서는 지금 위아래 순서에서도 출발해 본다 (사용자가 잡아 둔 흐름을 살린다)
  const current = doc.layout ?? {};
  const seeds: ("dagre" | "current")[] = tables.every((t) => current[t.name])
    ? ["dagre", "current"]
    : ["dagre"];
  // 끝 테이블을 부모 곁으로 당긴 단 배정도 함께 견준다. 이미 해 본 단 배정은 건너뛴다
  const tried = new Set<string>();
  for (const ranker of rankers) {
    const base = dagreRanks(doc, tables, ranker);
    for (const rank of [base.rank, tightRanks(base.graph, base.rank)]) {
      const key = tables.map((t) => rank.get(t.name)).join(",");
      if (tried.has(key)) continue;
      tried.add(key);
      for (const seed of seeds) {
        const result = layeredWith(doc, tables, { rank, order: base.order }, seed);
        if (!best || result.score < best.score) best = result;
      }
    }
  }
  return best!.layout;
}

function edgeCount(doc: ErdDocument, tables: Table[]): number {
  const names = new Set(tables.map((t) => t.name.toLowerCase()));
  return doc.relationships.filter((r) => names.has(r.from.table.toLowerCase())).length;
}

function layeredWith(
  doc: ErdDocument,
  tables: Table[],
  ranks: Ranks,
  seed: "dagre" | "current",
): { layout: ComponentLayout; score: number } {
  const byName = new Map<string, Table>();
  for (const t of tables) byName.set(t.name.toLowerCase(), t);
  const tableOf = (name: string) => byName.get(name.toLowerCase());
  const { rank, order: dagreOrder } = ranks;
  const rankCount = Math.max(...rank.values()) + 1;

  // ── 관계선과 통로 ──
  const edges: EdgeInfo[] = [];
  doc.relationships.forEach((rel, index) => {
    const child = tableOf(rel.from.table);
    const parent = tableOf(rel.to.table);
    if (!child || !parent) return;
    const childRank = rank.get(child.name)!;
    const parentRank = rank.get(parent.name)!;
    const self = child === parent;
    const toward = Math.sign(parentRank - childRank);
    // 세로 구간은 자식 바로 옆 단 사이에 둔다 (부모 쪽 통로는 부모 컬럼 높이로 지나간다)
    const gap = self || toward === 0 ? childRank : toward < 0 ? childRank - 1 : childRank;
    edges.push({
      index,
      child: child.name,
      parent: parent.name,
      childOffset: portOffset(child, rel.from.columns[0]),
      parentOffset: portOffset(parent, rel.to.columns[0]),
      childRank,
      parentRank,
      gap,
      parentSide: self || childRank > parentRank ? "right" : "left",
      self,
    });
  });

  const nodes = new Map<string, LayerNode>();
  const layers: string[][] = Array.from({ length: rankCount }, () => []);
  for (const t of tables) {
    const r = rank.get(t.name)!;
    nodes.set(t.name, { id: t.name, rank: r, height: nodeHeight(t), pass: false, y: 0 });
    layers[r]!.push(t.name);
  }
  // 관계선마다 부모 쪽 끝점 높이. 처음에는 참조 컬럼 줄이고, 배치하며 벌린다
  const endOffset = new Map<number, number>(edges.map((e) => [e.index, e.parentOffset]));
  const off = (o: Offset) => (typeof o === "number" ? o : endOffset.get(o.edge)!);
  const links = new Map<string, Link[]>();
  const link = (a: string, aOff: Offset, b: string, bOff: Offset) => {
    links.set(a, [...(links.get(a) ?? []), { other: b, mine: aOff, theirs: bOff }]);
    links.set(b, [...(links.get(b) ?? []), { other: a, mine: bOff, theirs: aOff }]);
  };
  for (const e of edges) {
    if (e.self || e.childRank === e.parentRank) continue;
    const step = Math.sign(e.childRank - e.parentRank);
    let prev = e.parent;
    let prevOff: Offset = { edge: e.index };
    // 부모 다음 단부터 자식 바로 앞 단까지 통로를 지난다 (선마다 따로)
    for (let r = e.parentRank + step; r !== e.childRank; r += step) {
      const id = `pass\u0000${e.index}\u0000${r}`;
      nodes.set(id, {
        id,
        rank: r,
        height: 0,
        pass: true,
        bus: { parent: e.parent, edge: e.index },
        y: 0,
      });
      layers[r]!.push(id);
      link(prev, prevOff, id, 0);
      prev = id;
      prevOff = 0;
    }
    link(prev, prevOff, e.child, e.childOffset);
  }

  // ── 첫 순서: dagre 순서. 통로는 부모 높이 근처 ──
  const startY = (name: string): number =>
    seed === "current" ? (doc.layout?.[name]?.y ?? 0) : (dagreOrder.get(name) ?? 0);
  const initialY = (id: string): number => {
    const n = nodes.get(id)!;
    if (!n.pass) return startY(id);
    return startY(n.bus!.parent) + off({ edge: n.bus!.edge });
  };
  for (const layer of layers) layer.sort((a, b) => initialY(a) - initialY(b));

  const spacingAfter = (a: LayerNode, b: LayerNode | undefined): number => {
    if (!b) return a.height;
    if (a.pass && b.pass) return 12;
    if (a.pass || b.pass) return a.height + PASS_MARGIN;
    return a.height + NODE_GAP;
  };

  const stack = () => {
    for (const layer of layers) {
      let y = 0;
      for (let i = 0; i < layer.length; i++) {
        const n = nodes.get(layer[i]!)!;
        n.y = y;
        y += spacingAfter(n, nodes.get(layer[i + 1] ?? ""));
      }
    }
  };

  /**
   * 같은 부모 카드의 같은 옆면으로 들어오는 선들의 끝점을 위아래로 벌린다.
   * 자식 쪽 끝 높이 순서대로 놓아야 서로 엇갈리지 않는다. 가운데는 참조 컬럼 줄 근처
   */
  const parentHeight = new Map(tables.map((t) => [t.name, nodeHeight(t)]));
  const sideGroups = new Map<string, EdgeInfo[]>();
  for (const e of edges) {
    if (e.childRank === e.parentRank && !e.self) continue;
    const key = `${e.parent}\u0000${e.parentSide}`;
    sideGroups.set(key, [...(sideGroups.get(key) ?? []), e]);
  }
  const spreadEnds = () => {
    for (const group of sideGroups.values()) {
      if (group.length < 2) continue;
      const childY = (e: EdgeInfo) => nodes.get(e.child)!.y + e.childOffset;
      const sorted = [...group].sort((a, b) => childY(a) - childY(b) || a.index - b.index);
      const h = parentHeight.get(group[0]!.parent)!;
      const k = sorted.length;
      const step = Math.min(END_SPACING, (h - 2 * END_CORNER) / (k - 1));
      const center = median(sorted.map((e) => e.parentOffset));
      const span = step * (k - 1);
      const start = Math.min(
        Math.max(center - span / 2, END_CORNER),
        Math.max(END_CORNER, h - END_CORNER - span),
      );
      sorted.forEach((e, i) => endOffset.set(e.index, start + i * step));
    }
  };

  /** 각 단의 높이를 이웃 단에 맞춰 다시 잡는다 */
  const sweep = (direction: "down" | "up" | "both") => {
    spreadEnds();
    const ranks = [...layers.keys()];
    if (direction === "up") ranks.reverse();
    for (const r of ranks) {
      const layer = layers[r]!;
      if (layer.length === 0) continue;
      const want: number[] = [];
      const weight: number[] = [];
      for (const id of layer) {
        const n = nodes.get(id)!;
        const ys: number[] = [];
        for (const l of links.get(id) ?? []) {
          const other = nodes.get(l.other)!;
          const ok =
            direction === "both" || (direction === "down" ? other.rank < r : other.rank > r);
          if (ok) ys.push(other.y + off(l.theirs) - off(l.mine));
        }
        if (n.bus) {
          // 통로는 부모 쪽 끝점 높이에 있어야 실제 선이 그 자리로 지나간다
          want.push(nodes.get(n.bus.parent)!.y + off({ edge: n.bus.edge }));
          weight.push(1000);
          continue;
        }
        want.push(ys.length > 0 ? median(ys) : n.y);
        weight.push(ys.length > 0 ? Math.min(ys.length, 4) : 0.05);
      }
      const spacing = layer.map((id, i) =>
        spacingAfter(nodes.get(id)!, nodes.get(layer[i + 1] ?? "")),
      );
      const placed = placeInOrder(want, weight, spacing);
      layer.forEach((id, i) => (nodes.get(id)!.y = placed[i]!));
    }
  };

  /** 이웃 단에서 원하는 높이 순으로 단 안의 순서를 다시 잡는다 */
  const reorder = () => {
    for (const layer of layers) {
      const key = new Map<string, number>();
      for (const id of layer) {
        const n = nodes.get(id)!;
        if (n.bus) {
          key.set(id, nodes.get(n.bus.parent)!.y + off({ edge: n.bus.edge }));
          continue;
        }
        const ys = (links.get(id) ?? []).map(
          (l) => nodes.get(l.other)!.y + off(l.theirs) - off(l.mine),
        );
        // 카드 가운데 기준으로 비교한다 (큰 카드가 엉뚱하게 앞서지 않게)
        key.set(id, (ys.length > 0 ? median(ys) : n.y) + n.height / 2);
      }
      layer.sort((a, b) => key.get(a)! - key.get(b)!);
    }
  };

  // ── 단 사이 간격과 세로 구간 ──
  const build = (): ComponentLayout => {
    // 끝점 높이는 마지막으로 맞춘 값을 그대로 쓴다 (통로가 그 높이에 맞춰져 있다)
    const minY = Math.min(...[...nodes.values()].map((n) => n.y));
    const yOf = (name: string) => nodes.get(name)!.y - minY;

    // 단 사이마다 세로 구간 묶음
    const groupsByGap = new Map<number, Map<string, LaneGroup>>();
    for (const e of edges) {
      const childY = yOf(e.child) + e.childOffset;
      const parentY = yOf(e.parent) + endOffset.get(e.index)!;
      if (!e.self && Math.abs(childY - parentY) < 0.5) continue; // 곧은 선은 꺾이지 않는다
      const key = String(e.index);
      const gaps = groupsByGap.get(e.gap) ?? new Map<string, LaneGroup>();
      groupsByGap.set(e.gap, gaps);
      const g = gaps.get(key) ?? {
        edges: [],
        left: [],
        right: [],
        lo: Infinity,
        hi: -Infinity,
        self: e.self,
      };
      gaps.set(key, g);
      g.edges.push(e.index);
      const parentLeft = e.parentRank <= e.gap;
      if (e.self) {
        g.left.push(childY, parentY);
      } else {
        (parentLeft ? g.left : g.right).push(parentY);
        (parentLeft ? g.right : g.left).push(childY);
      }
      g.lo = Math.min(g.lo, childY, parentY);
      g.hi = Math.max(g.hi, childY, parentY);
    }

    const ordered = new Map<number, LaneGroup[]>();
    for (const [gap, groups] of groupsByGap) ordered.set(gap, orderLanes([...groups.values()]));

    // 단마다 가장 넓은 카드 폭 (카드는 단의 왼쪽에 맞춘다)
    const rankWidth: number[] = Array.from({ length: rankCount }, () => 0);
    for (const t of tables) {
      const r = nodes.get(t.name)!.rank;
      rankWidth[r] = Math.max(rankWidth[r]!, cardWidth(doc, t));
    }
    const rankX: number[] = [];
    let x = 0;
    for (let r = 0; r < rankCount; r++) {
      rankX.push(x);
      const lanes = ordered.get(r)?.length ?? 0;
      x += rankWidth[r]! + Math.max(MIN_RANK_GAP, 2 * EDGE_GAP + (lanes + 1) * LANE_SPACING);
    }

    const lanes = new Map<number, number>();
    for (const [gap, groups] of ordered) {
      const a = rankX[gap]! + rankWidth[gap]! + EDGE_GAP;
      const b = (rankX[gap + 1] ?? a + MIN_RANK_GAP) - EDGE_GAP;
      const width = (groups.length - 1) * LANE_SPACING;
      const start = groups.some((g) => g.self) ? a : (a + b) / 2 - width / 2;
      groups.forEach((g, i) => {
        for (const index of g.edges) lanes.set(index, Math.round(start + i * LANE_SPACING));
      });
    }

    const ends = new Map<number, EdgeAnchor>();
    for (const e of edges) {
      const offset = endOffset.get(e.index)!;
      if (Math.abs(offset - e.parentOffset) < 0.5) continue;
      ends.set(e.index, { side: e.parentSide, offset: offset / parentHeight.get(e.parent)! });
    }

    const positions: Record<string, Position> = {};
    let height = 0;
    for (const t of tables) {
      const n = nodes.get(t.name)!;
      positions[t.name] = { x: rankX[n.rank]!, y: Math.round(n.y - minY) };
      height = Math.max(height, n.y - minY + n.height);
    }
    return {
      positions,
      lanes,
      ends,
      width: rankX[rankCount - 1]! + rankWidth[rankCount - 1]!,
      height,
    };
  };

  const score = (result: ComponentLayout): number => {
    const q = layoutQuality(
      {
        ...doc,
        tables,
        layout: result.positions,
        relationships: doc.relationships.map((r, i) => ({ ...r, route: routeOf(result, i) })),
      },
      HUG,
    );
    return (
      q.crossings * 10 +
      q.throughCards * 20 +
      q.touches * 8 +
      q.overlaps * 4 +
      q.bends +
      q.length / 2000
    );
  };

  type Snapshot = { layers: string[][]; ys: Map<string, number> };
  const save = (): Snapshot => ({
    layers: layers.map((l) => [...l]),
    ys: new Map([...nodes.values()].map((n) => [n.id, n.y])),
  });
  const restore = (snap: Snapshot) => {
    snap.layers.forEach((l, r) => (layers[r] = [...l]));
    for (const [id, y] of snap.ys) nodes.get(id)!.y = y;
  };
  /** 몇 px 차이로 어긋난 선(작은 턱)은 카드를 살짝 옮겨 곧게 편다 */
  const straighten = () => {
    const aligned = (id: string, y: number) =>
      (links.get(id) ?? []).filter(
        (l) => Math.abs(nodes.get(l.other)!.y + off(l.theirs) - off(l.mine) - y) < 0.5,
      ).length;
    for (let pass = 0; pass < 3; pass++) {
      for (const layer of layers) {
        layer.forEach((id, i) => {
          const n = nodes.get(id)!;
          const prev = nodes.get(layer[i - 1] ?? "");
          const next = nodes.get(layer[i + 1] ?? "");
          const lo = prev ? prev.y + spacingAfter(prev, n) : -Infinity;
          const hi = next ? next.y - spacingAfter(n, next) : Infinity;
          let bestY = n.y;
          let bestCount = aligned(id, n.y);
          for (const l of links.get(id) ?? []) {
            const y = nodes.get(l.other)!.y + off(l.theirs) - off(l.mine);
            if (Math.abs(y - n.y) > JOG || y < lo - 0.01 || y > hi + 0.01) continue;
            const count = aligned(id, y);
            if (count > bestCount) {
              bestCount = count;
              bestY = y;
            }
          }
          n.y = bestY;
        });
      }
    }
  };
  /**
   * 통로를 실제 선 높이에 정확히 맞추고, 그 자리에 있던 카드는 겹치지 않을 만큼만 비켜 놓는다.
   * 카드가 비켜나면 그 카드에서 나가는 선의 통로도 바뀌므로 단 순서대로 앞뒤로 두 번 맞춘다
   */
  const clearPasses = () => {
    const order = [...layers.keys()];
    for (const ranks of [order, [...order].reverse(), order]) {
      spreadEnds();
      for (const r of ranks) {
        const layer = layers[r]!;
        if (!layer.some((id) => nodes.get(id)!.pass)) continue;
        const target = (id: string) => {
          const n = nodes.get(id)!;
          return n.bus ? nodes.get(n.bus.parent)!.y + off({ edge: n.bus.edge }) : n.y;
        };
        // 통로는 선 높이, 카드는 가운데 높이로 순서를 다시 잡는다 (통로가 카드 위아래 중 가까운 쪽으로)
        const key = (id: string) => {
          const n = nodes.get(id)!;
          return n.pass ? target(id) : n.y + n.height / 2;
        };
        layer.sort((a, b) => key(a) - key(b));
        const want = layer.map(target);
        const weight = layer.map((id) => (nodes.get(id)!.pass ? 1000 : 1));
        const spacing = layer.map((id, i) =>
          spacingAfter(nodes.get(id)!, nodes.get(layer[i + 1] ?? "")),
        );
        const placed = placeInOrder(want, weight, spacing);
        layer.forEach((id, i) => (nodes.get(id)!.y = placed[i]!));
      }
    }
  };
  const settle = (sweeps: number) => {
    for (let s = 0; s < sweeps; s++) sweep(s % 3 === 2 ? "both" : s % 2 ? "up" : "down");
    straighten();
    clearPasses();
  };

  stack();
  let best: ComponentLayout | null = null;
  let bestScore = Infinity;
  let bestState = save();
  const attempts = edgeCount(doc, tables) > LARGE_EDGES ? 3 : ATTEMPTS;
  for (let attempt = 0; attempt < attempts; attempt++) {
    settle(SWEEPS);
    const result = build();
    const value = score(result);
    if (value < bestScore) {
      bestScore = value;
      best = result;
      bestState = save();
    }
    reorder();
  }

  // 이웃한 두 노드의 순서를 바꿔 보고, 실제 선 모양으로 잰 결과가 나아질 때만 남긴다
  restore(bestState);
  const deadline = Date.now() + SEARCH_MS;
  let improved = true;
  while (improved && Date.now() < deadline) {
    improved = false;
    for (const layer of layers) {
      for (let i = 0; i + 1 < layer.length && Date.now() < deadline; i++) {
        const before = save();
        [layer[i], layer[i + 1]] = [layer[i + 1]!, layer[i]!];
        settle(6);
        const result = build();
        const value = score(result);
        if (value < bestScore - 1e-6) {
          bestScore = value;
          best = result;
          improved = true;
        } else {
          restore(before);
        }
      }
    }
  }
  return { layout: best!, score: bestScore };
}

/** 배치 결과로 관계선 경로를 만든다 (꺾이는 세로 구간과 벌린 끝점) */
export function routeOf(
  result: { lanes: Map<number, number>; ends: Map<number, EdgeAnchor> },
  index: number,
): { x?: number; to?: EdgeAnchor } | undefined {
  const x = result.lanes.get(index);
  const to = result.ends.get(index);
  if (x === undefined && !to) return undefined;
  return { ...(x !== undefined ? { x } : {}), ...(to ? { to } : {}) };
}
