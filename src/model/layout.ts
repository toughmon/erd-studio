import { graphlib, layout } from "@dagrejs/dagre";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Position } from "../bindings/Position";
import type { Table } from "../bindings/Table";

/** 엔티티 카드 크기 (EntityNode와 맞춘다) */
export const NODE_WIDTH = 260;
export const NODE_HEADER_HEIGHT = 36;
export const NODE_ROW_HEIGHT = 24;

/** 묶음 사이 간격 */
const GAP = 80;
/** 기본 화면 비율 (캔버스 크기를 모를 때) */
export const DEFAULT_ASPECT = 16 / 9;

export function nodeHeight(table: Table): number {
  return NODE_HEADER_HEIGHT + Math.max(table.columns.length, 1) * NODE_ROW_HEIGHT + 4;
}

/** 원점(0,0)부터 놓인 카드 묶음 */
type Block = { positions: Record<string, Position>; width: number; height: number };

/** 관계로 이어진 테이블끼리 묶는다 (관계 없는 테이블은 혼자 한 묶음) */
function components(doc: ErdDocument): Table[][] {
  const parent = new Map<string, string>();
  const key = (name: string) => name.toLowerCase();
  for (const t of doc.tables) parent.set(key(t.name), key(t.name));
  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(x, root);
    return root;
  };
  for (const rel of doc.relationships) {
    const a = key(rel.from.table);
    const b = key(rel.to.table);
    if (parent.has(a) && parent.has(b)) parent.set(find(a), find(b));
  }
  const groups = new Map<string, Table[]>();
  for (const t of doc.tables) {
    const root = find(key(t.name));
    groups.set(root, [...(groups.get(root) ?? []), t]);
  }
  return [...groups.values()];
}

/** 한 묶음을 계층 배치한다. LR: 부모가 왼쪽, TB: 부모가 위 */
function layoutComponent(doc: ErdDocument, tables: Table[], rankdir: "LR" | "TB"): Block {
  const g = new graphlib.Graph();
  g.setGraph({ rankdir, nodesep: 48, ranksep: 120, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));
  const names = new Set(tables.map((t) => t.name));
  for (const table of tables) {
    g.setNode(table.name, { width: NODE_WIDTH, height: nodeHeight(table) });
  }
  for (const rel of doc.relationships) {
    if (rel.from.table === rel.to.table) continue;
    if (names.has(rel.to.table) && names.has(rel.from.table)) {
      g.setEdge(rel.to.table, rel.from.table);
    }
  }
  layout(g);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const raw: Record<string, Position> = {};
  for (const table of tables) {
    const n = g.node(table.name);
    // dagre는 중심 좌표를 준다. React Flow는 왼쪽 위 기준이다
    const x = n.x - NODE_WIDTH / 2;
    const y = n.y - nodeHeight(table) / 2;
    raw[table.name] = { x, y };
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + NODE_WIDTH);
    maxY = Math.max(maxY, y + nodeHeight(table));
  }
  const positions: Record<string, Position> = {};
  for (const [name, p] of Object.entries(raw)) {
    positions[name] = { x: Math.round(p.x - minX), y: Math.round(p.y - minY) };
  }
  return { positions, width: maxX - minX, height: maxY - minY };
}

/** 화면 비율과 얼마나 다른지 (0이면 같다) */
function aspectGap(width: number, height: number, aspect: number): number {
  return Math.abs(Math.log(width / Math.max(height, 1)) - Math.log(aspect));
}

/**
 * 묶음들을 화면 비율에 맞춰 줄 단위로 채운다 (큰 묶음부터).
 * 한 줄의 너비는 전체 넓이와 화면 비율로 정해, 다 놓으면 대략 화면 모양이 되게 한다.
 * 줄의 높이는 그 줄의 첫(가장 높은) 묶음이 정하고, 낮은 묶음은 같은 칸에 아래로 쌓아
 * 큰 묶음 옆의 빈 공간을 채운다
 */
function pack(blocks: Block[], aspect: number): Record<string, Position> {
  const sorted = [...blocks].sort((a, b) => b.height - a.height || b.width - a.width);
  const area = sorted.reduce((sum, b) => sum + (b.width + GAP) * (b.height + GAP), 0);
  const widest = Math.max(...sorted.map((b) => b.width));
  const rowWidth = Math.max(widest, Math.sqrt(area * aspect));

  const positions: Record<string, Position> = {};
  const place = (block: Block, x: number, y: number) => {
    for (const [name, p] of Object.entries(block.positions)) {
      positions[name] = { x: p.x + x, y: p.y + y };
    }
  };
  let rowY = 0;
  let rowHeight = -1; // 아직 줄이 없다
  /** 지금 칸: 왼쪽 x, 너비, 다음에 쌓을 y */
  let column = { x: 0, width: 0, nextY: 0 };
  for (const block of sorted) {
    // 1) 지금 칸 아래에 들어가면 쌓는다
    if (
      rowHeight >= 0 &&
      block.width <= column.width &&
      column.nextY + block.height <= rowY + rowHeight
    ) {
      place(block, column.x, column.nextY);
      column.nextY += block.height + GAP;
      continue;
    }
    // 2) 같은 줄 오른쪽에 새 칸을 연다
    const nextX = column.x + column.width + (column.width > 0 ? GAP : 0);
    if (rowHeight >= 0 && nextX + block.width <= rowWidth) {
      column = { x: nextX, width: block.width, nextY: rowY + block.height + GAP };
      place(block, column.x, rowY);
      continue;
    }
    // 3) 새 줄을 연다
    if (rowHeight >= 0) rowY += rowHeight + GAP;
    rowHeight = block.height;
    column = { x: 0, width: block.width, nextY: rowY + block.height + GAP };
    place(block, 0, rowY);
  }
  return positions;
}

/**
 * 자동 배치. 관계로 이어진 묶음마다 계층 배치(부모 → 자식)를 하되 가로·세로 중 화면 비율에
 * 가까운 방향을 고르고, 묶음들을 화면 비율(`aspect` = 너비/높이)에 맞춰 채운다.
 * 관계 없는 테이블이 한 줄로 길게 늘어서지 않는다
 */
export function autoLayout(doc: ErdDocument, aspect = DEFAULT_ASPECT): Record<string, Position> {
  if (doc.tables.length === 0) return {};
  const blocks = components(doc).map((tables) => {
    if (tables.length === 1) {
      const t = tables[0]!;
      return { positions: { [t.name]: { x: 0, y: 0 } }, width: NODE_WIDTH, height: nodeHeight(t) };
    }
    const lr = layoutComponent(doc, tables, "LR");
    const tb = layoutComponent(doc, tables, "TB");
    return aspectGap(tb.width, tb.height, aspect) < aspectGap(lr.width, lr.height, aspect)
      ? tb
      : lr;
  });
  return pack(blocks, aspect);
}

/** 좌표가 없는 테이블이 하나라도 있으면 전체를 자동 배치한다 */
export function withLayout(doc: ErdDocument, aspect = DEFAULT_ASPECT): ErdDocument {
  const layoutMap = doc.layout ?? {};
  const missing = doc.tables.some((t) => !layoutMap[t.name]);
  if (!missing) return doc;
  return { ...doc, layout: { ...autoLayout(doc, aspect), ...layoutMap } };
}

/** 지금 캔버스의 화면 비율. 캔버스가 아직 없으면 창 크기에서 양쪽 패널을 뺀 값으로 짐작한다 */
export function canvasAspect(): number {
  if (typeof window === "undefined") return DEFAULT_ASPECT;
  const pane = window.document.querySelector(".react-flow")?.getBoundingClientRect();
  const width = pane?.width || window.innerWidth - 580;
  const height = pane?.height || window.innerHeight - 90;
  return width > 0 && height > 0 ? width / height : DEFAULT_ASPECT;
}
