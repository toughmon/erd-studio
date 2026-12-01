import { graphlib, layout } from "@dagrejs/dagre";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Position } from "../bindings/Position";
import type { Table } from "../bindings/Table";

/** 엔티티 카드 크기 (EntityNode와 맞춘다) */
export const NODE_WIDTH = 260;
export const NODE_HEADER_HEIGHT = 36;
export const NODE_ROW_HEIGHT = 24;

export function nodeHeight(table: Table): number {
  return NODE_HEADER_HEIGHT + Math.max(table.columns.length, 1) * NODE_ROW_HEIGHT + 4;
}

/** 관계 방향 기준 계층 배치. 부모(참조되는 쪽)가 왼쪽, 자식이 오른쪽에 온다 */
export function autoLayout(doc: ErdDocument): Record<string, Position> {
  const g = new graphlib.Graph();
  g.setGraph({ rankdir: "LR", nodesep: 48, ranksep: 120, marginx: 40, marginy: 40 });
  g.setDefaultEdgeLabel(() => ({}));

  for (const table of doc.tables) {
    g.setNode(table.name, { width: NODE_WIDTH, height: nodeHeight(table) });
  }
  for (const rel of doc.relationships) {
    if (rel.from.table === rel.to.table) continue;
    if (g.hasNode(rel.to.table) && g.hasNode(rel.from.table)) {
      g.setEdge(rel.to.table, rel.from.table);
    }
  }
  layout(g);

  const positions: Record<string, Position> = {};
  for (const table of doc.tables) {
    const n = g.node(table.name);
    // dagre는 중심 좌표를 준다. React Flow는 왼쪽 위 기준이다
    positions[table.name] = { x: n.x - NODE_WIDTH / 2, y: n.y - nodeHeight(table) / 2 };
  }
  return positions;
}

/** 좌표가 없는 테이블이 하나라도 있으면 전체를 자동 배치한다 */
export function withLayout(doc: ErdDocument): ErdDocument {
  const layoutMap = doc.layout ?? {};
  const missing = doc.tables.some((t) => !layoutMap[t.name]);
  if (!missing) return doc;
  return { ...doc, layout: { ...autoLayout(doc), ...layoutMap } };
}
