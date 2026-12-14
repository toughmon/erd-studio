import { describe, expect, it } from "vitest";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Table } from "../bindings/Table";
import { placeAgentTables } from "./agentPlacement";
import { cardWidth } from "./cardSize";
import { nodeHeight } from "./layout";

const table = (name: string, columns = ["id"]): Table => ({
  name,
  columns: columns.map((c) => ({ name: c, type: "BIGINT", nullable: false })),
});

const base: ErdDocument = {
  format: "erd-schema",
  version: 1,
  dialect: "mysql",
  tables: [table("member", ["member_id"]), table("product")],
  relationships: [],
  layout: { member: { x: 0, y: 0 }, product: { x: 400, y: 0 } },
};

function overlapping(doc: ErdDocument): boolean {
  const boxes = doc.tables.map((t) => ({
    ...doc.layout![t.name]!,
    w: cardWidth(doc, t),
    h: nodeHeight(t),
  }));
  return boxes.some((a, i) =>
    boxes.some(
      (b, j) => i !== j && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h,
    ),
  );
}

describe("placeAgentTables", () => {
  it("leaves documents without new tables untouched", () => {
    expect(placeAgentTables(base)).toBe(base);
  });

  it("puts an unrelated new table to the right of the diagram", () => {
    const doc = placeAgentTables({ ...base, tables: [...base.tables, table("coupon")] });
    expect(doc.layout!.coupon!.x).toBeGreaterThanOrEqual(400 + cardWidth(doc, doc.tables[1]!));
    expect(doc.layout!.member).toEqual({ x: 0, y: 0 });
    expect(overlapping(doc)).toBe(false);
  });

  it("puts a new table next to the existing table it relates to, without overlapping", () => {
    const doc = placeAgentTables({
      ...base,
      tables: [...base.tables, table("coupon", ["coupon_id", "member_id"])],
      relationships: [
        {
          from: { table: "coupon", columns: ["member_id"] },
          to: { table: "MEMBER", columns: ["member_id"] },
          cardinality: "many-to-one",
        },
      ],
    });
    const p = doc.layout!.coupon!;
    expect(p.x).toBe(cardWidth(doc, doc.tables[0]!) + 120);
    expect(overlapping(doc)).toBe(false);
  });

  it("lays out several related new tables as one group", () => {
    const doc = placeAgentTables({
      ...base,
      tables: [
        ...base.tables,
        table("orders", ["id", "member_id"]),
        table("order_item", ["id", "order_id"]),
      ],
      relationships: [
        {
          from: { table: "order_item", columns: ["order_id"] },
          to: { table: "orders", columns: ["id"] },
          cardinality: "many-to-one",
        },
      ],
    });
    expect(doc.layout!.orders).toBeDefined();
    expect(doc.layout!.order_item).toBeDefined();
    expect(overlapping(doc)).toBe(false);
  });
});
