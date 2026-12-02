import { describe, expect, it } from "vitest";
import sample from "../../fixtures/json/sample-shop.erd.json";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Position } from "../bindings/Position";
import type { Table } from "../bindings/Table";
import { autoLayout, NODE_WIDTH, nodeHeight } from "./layout";

const sampleDoc = sample as ErdDocument;
type Layout = Record<string, Position>;

function ratioOf(doc: ErdDocument, layout: Layout): number {
  let w = 0;
  let h = 0;
  for (const t of doc.tables) {
    const p = layout[t.name]!;
    w = Math.max(w, p.x + NODE_WIDTH);
    h = Math.max(h, p.y + nodeHeight(t));
  }
  return w / h;
}

function overlaps(doc: ErdDocument, layout: Layout): boolean {
  const rects = doc.tables.map((t) => ({ ...layout[t.name]!, w: NODE_WIDTH, h: nodeHeight(t) }));
  return rects.some((a, i) =>
    rects.some(
      (b, j) => i < j && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h,
    ),
  );
}

/** 관계 없는 테이블 loose개 + 부모 하나에 자식이 children개 달린 묶음 */
function manyTables(loose: number, children: number): ErdDocument {
  const table = (name: string, cols = 4): Table => ({
    name,
    columns: Array.from({ length: cols }, (_, i) => ({
      name: i === 0 ? "id" : `c${i}`,
      type: "INT",
      pk: i === 0,
      nullable: i !== 0,
    })),
  });
  return {
    format: "erd-schema",
    version: 1,
    dialect: "mysql",
    tables: [
      ...Array.from({ length: loose }, (_, i) => table(`loose_${i}`, 3 + (i % 5))),
      table("hub"),
      ...Array.from({ length: children }, (_, i) => table(`child_${i}`)),
    ],
    relationships: Array.from({ length: children }, (_, i) => ({
      from: { table: `child_${i}`, columns: ["id"] },
      to: { table: "hub", columns: ["id"] },
      cardinality: "many-to-one" as const,
    })),
  };
}

describe("자동 배치", () => {
  it("모든 테이블에 겹치지 않는 좌표를 준다", () => {
    const layout = autoLayout(sampleDoc);
    expect(Object.keys(layout)).toHaveLength(sampleDoc.tables.length);
    expect(overlaps(sampleDoc, layout)).toBe(false);
  });

  it("관계 없는 테이블이 많아도 세로로 길게 늘어서지 않고 화면 비율에 가깝게 채운다", () => {
    const doc = manyTables(24, 10);
    for (const aspect of [16 / 9, 4 / 3, 1]) {
      const ratio = ratioOf(doc, autoLayout(doc, aspect));
      expect(ratio).toBeGreaterThan(aspect / 2);
      expect(ratio).toBeLessThan(aspect * 2);
    }
    expect(overlaps(doc, autoLayout(doc))).toBe(false);
  });

  it("묶음 안에서는 부모가 자식보다 먼저(왼쪽 또는 위) 온다", () => {
    const doc = manyTables(0, 3);
    const layout = autoLayout(doc);
    const hub = layout.hub!;
    for (let i = 0; i < 3; i++) {
      const child = layout[`child_${i}`]!;
      expect(child.x > hub.x || child.y > hub.y).toBe(true);
    }
  });
});
