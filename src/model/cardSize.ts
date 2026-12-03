import type { Table } from "../bindings/Table";

/** 엔티티 카드 크기 (EntityNode와 맞춘다) */
export const NODE_WIDTH = 260;
export const NODE_HEADER_HEIGHT = 36;
export const NODE_ROW_HEIGHT = 24;

export function nodeHeight(table: Table): number {
  return NODE_HEADER_HEIGHT + Math.max(table.columns.length, 1) * NODE_ROW_HEIGHT + 4;
}
