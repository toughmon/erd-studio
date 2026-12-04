import { describe, expect, it } from "vitest";
import sample from "../../fixtures/json/sample-shop.erd.json";
import type { ErdDocument } from "../bindings/ErdDocument";
import { copyItems, pasteItems } from "./clipboard";
import { withLayout } from "./layout";

const doc = withLayout(sample as ErdDocument);

describe("복사·붙여넣기", () => {
  it("이름이 겹치면 _copy를 붙이고 부모 관계를 잇는다", () => {
    const clip = copyItems(doc, ["orders"], [])!;
    const r = pasteItems(doc, clip);
    expect(r.tables).toEqual(["orders_copy"]);
    const added = r.doc.relationships.slice(doc.relationships.length);
    // orders → member 관계가 orders_copy → member로 이어진다
    expect(added.map((x) => `${x.from.table}->${x.to.table}`)).toEqual(["orders_copy->member"]);
    expect(r.doc.layout!.orders_copy).toEqual({
      x: doc.layout!.orders!.x + 40,
      y: doc.layout!.orders!.y + 40,
    });
  });

  it("함께 복사한 부모는 복사본끼리 잇고, 여러 번 붙여 넣으면 이름과 자리가 계속 바뀐다", () => {
    const clip = copyItems(doc, ["orders", "order_item"], [])!;
    const once = pasteItems(doc, clip, 1);
    const twice = pasteItems(once.doc, clip, 2);
    expect(twice.tables).toEqual(["orders_copy2", "order_item_copy2"]);
    const added = twice.doc.relationships.slice(once.doc.relationships.length);
    expect(added.map((x) => `${x.from.table}->${x.to.table}`)).toContain(
      "order_item_copy2->orders_copy2",
    );
    expect(twice.doc.layout!.orders_copy2!.x).toBe(doc.layout!.orders!.x + 80);
  });

  it("부모가 없는 문서에 붙여 넣으면 그 관계는 뺀다", () => {
    const clip = copyItems(doc, ["orders"], [])!;
    const empty: ErdDocument = { ...doc, tables: [], relationships: [], layout: {} };
    const r = pasteItems(empty, clip);
    expect(r.tables).toEqual(["orders"]);
    expect(r.doc.relationships).toEqual([]);
  });

  it("고른 것이 없으면 복사하지 않는다", () => {
    expect(copyItems(doc, [], [])).toBeNull();
  });
});
