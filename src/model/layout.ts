import type { ErdDocument } from "../bindings/ErdDocument";
import type { EdgeAnchor } from "../bindings/EdgeAnchor";
import type { Position } from "../bindings/Position";
import type { Table } from "../bindings/Table";

import { cardWidth, nodeHeight } from "./cardSize";
import { layeredComponent } from "./layeredLayout";

export { routeOf } from "./layeredLayout";

export { NODE_HEADER_HEIGHT, NODE_ROW_HEIGHT, NODE_WIDTH, nodeHeight } from "./cardSize";

/** 묶음 사이 간격 */
const GAP = 80;
/** 기본 화면 비율 (캔버스 크기를 모를 때) */
export const DEFAULT_ASPECT = 16 / 9;

/**
 * 자동 배치 결과. `lanes`·`ends`는 관계 번호별 경로 정보로, [`routeOf`]로 관계의 `route`를 만든다
 */
export type Arrangement = {
  positions: Record<string, Position>;
  lanes: Map<number, number>;
  ends: Map<number, EdgeAnchor>;
};

/** 원점(0,0)부터 놓인 카드 묶음. `lanes`는 관계 번호 → 꺾이는 세로 구간의 x */
type Block = {
  positions: Record<string, Position>;
  lanes?: Map<number, number>;
  ends?: Map<number, EdgeAnchor>;
  width: number;
  height: number;
};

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

/**
 * 묶음들을 화면 비율에 맞춰 줄 단위로 채운다 (큰 묶음부터).
 * 한 줄의 너비는 전체 넓이와 화면 비율로 정해, 다 놓으면 대략 화면 모양이 되게 한다.
 * 줄의 높이는 그 줄의 첫(가장 높은) 묶음이 정하고, 낮은 묶음은 같은 칸에 아래로 쌓아
 * 큰 묶음 옆의 빈 공간을 채운다
 */
function pack(blocks: Block[], aspect: number): Arrangement {
  const sorted = [...blocks].sort((a, b) => b.height - a.height || b.width - a.width);
  const area = sorted.reduce((sum, b) => sum + (b.width + GAP) * (b.height + GAP), 0);
  const widest = Math.max(...sorted.map((b) => b.width));
  const rowWidth = Math.max(widest, Math.sqrt(area * aspect));

  const positions: Record<string, Position> = {};
  const lanes = new Map<number, number>();
  const ends = new Map<number, EdgeAnchor>();
  const place = (block: Block, x: number, y: number) => {
    for (const [name, p] of Object.entries(block.positions)) {
      positions[name] = { x: p.x + x, y: p.y + y };
    }
    for (const [index, laneX] of block.lanes ?? []) lanes.set(index, laneX + x);
    for (const [index, anchor] of block.ends ?? []) ends.set(index, anchor);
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
  return { positions, lanes, ends };
}

/**
 * 자동 배치. 관계로 이어진 묶음마다 관계선이 엉키지 않는 계층 배치(부모 → 자식, 왼쪽 → 오른쪽)를
 * 하고([`layeredComponent`]), 묶음들을 화면 비율(`aspect` = 너비/높이)에 맞춰 채운다.
 * 관계 없는 테이블이 한 줄로 길게 늘어서지 않는다.
 * `lanes`는 관계선이 꺾이는 세로 구간 위치(관계 번호 → x)로, 관계의 `route.x`에 넣으면
 * 선끼리 겹치지 않고 교차가 적은 자리로 지나간다
 */
export function autoArrange(doc: ErdDocument, aspect = DEFAULT_ASPECT): Arrangement {
  if (doc.tables.length === 0) return { positions: {}, lanes: new Map(), ends: new Map() };
  const blocks = components(doc).map((tables): Block => {
    if (tables.length === 1) {
      const t = tables[0]!;
      const self = doc.relationships.some((r) => r.from.table === t.name && r.to.table === t.name);
      if (!self) {
        return {
          positions: { [t.name]: { x: 0, y: 0 } },
          width: cardWidth(doc, t),
          height: nodeHeight(t),
        };
      }
    }
    return layeredComponent(doc, tables);
  });
  return pack(blocks, aspect);
}

export function autoLayout(doc: ErdDocument, aspect = DEFAULT_ASPECT): Record<string, Position> {
  return autoArrange(doc, aspect).positions;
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
