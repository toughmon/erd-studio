import { describe, expect, it } from "vitest";
import sample from "../../fixtures/json/sample-shop.erd.json";
import type { ErdDocument } from "../bindings/ErdDocument";
import { resolveOptionality } from "./barker";
import {
  addColumn,
  addTable,
  connectTables,
  deleteColumn,
  deleteRelationship,
  deleteTable,
  type EditResult,
  renameTable,
  setRelationshipRoute,
  moveColumn,
  updateColumn,
  updateRelationship,
} from "./edit";

const sampleDoc = sample as ErdDocument;

function must<T>(result: EditResult<T>) {
  if (!result.ok) throw new Error(result.error);
  return result;
}

const table = (doc: ErdDocument, name: string) => doc.tables.find((t) => t.name === name)!;

function twoTables(): ErdDocument {
  let doc: ErdDocument = {
    format: "erd-schema",
    version: 1,
    dialect: "mysql",
    tables: [],
    relationships: [],
  };
  doc = must(addTable(doc, { x: 0, y: 0 })).doc; // table_1 (id PK)
  doc = must(addTable(doc, { x: 400, y: 0 })).doc; // table_2 (id PK)
  return doc;
}

describe("컬럼 편집", () => {
  it("컬럼을 추가하고 이름을 바꾸면 관계·인덱스도 따라 바뀐다", () => {
    const r = must(updateColumn(sampleDoc, "orders", 1, { name: "buyer_id" }));
    expect(table(r.doc, "orders").columns[1]!.name).toBe("buyer_id");
    const rel = r.doc.relationships.find((x) => x.from.table === "orders")!;
    expect(rel.from.columns).toEqual(["buyer_id"]);
    expect(table(r.doc, "orders").indexes![0]!.columns).toEqual(["buyer_id"]);

    const parentRenamed = must(updateColumn(sampleDoc, "member", 0, { name: "mid" }));
    const toMember = parentRenamed.doc.relationships.find((x) => x.to.table === "member")!;
    expect(toMember.to.columns).toEqual(["mid"]);
  });

  it("빈 이름·중복 이름·빈 타입은 거절한다", () => {
    expect(updateColumn(sampleDoc, "member", 1, { name: " " })).toMatchObject({ ok: false });
    expect(updateColumn(sampleDoc, "member", 1, { name: "MEMBER_ID" })).toMatchObject({
      ok: false,
    });
    expect(updateColumn(sampleDoc, "member", 1, { type: "" })).toMatchObject({ ok: false });
  });

  it("PK로 지정하면 NOT NULL이 되고, false 값은 저장하지 않는다", () => {
    const added = must(addColumn(sampleDoc, "member"));
    const col = () => table(r.doc, "member").columns[added.index]!;
    let r = must(updateColumn(added.doc, "member", added.index, { pk: true }));
    expect(col()).toMatchObject({ pk: true, nullable: false });
    r = must(updateColumn(r.doc, "member", added.index, { pk: false, unique: false }));
    expect("pk" in col()).toBe(false);
    expect("unique" in col()).toBe(false);
  });

  it("컬럼을 지우면 그 컬럼을 쓰는 관계와 인덱스 항목도 지운다", () => {
    const r = must(deleteColumn(sampleDoc, "orders", 1)); // member_id
    expect(r.removedRelationships).toBe(1);
    expect(
      r.doc.relationships.some((x) => x.from.table === "orders" && x.to.table === "member"),
    ).toBe(false);
    expect(table(r.doc, "orders").indexes).toBeUndefined();
  });

  it("컬럼 순서를 바꾼다", () => {
    const r = must(moveColumn(sampleDoc, "member", 0, 1));
    expect(
      table(r.doc, "member")
        .columns.map((c) => c.name)
        .slice(0, 2),
    ).toEqual(["email", "member_id"]);
    expect(moveColumn(sampleDoc, "member", 0, -1)).toMatchObject({ ok: false });
  });
});

describe("관계 만들기", () => {
  it("비식별 1:N: 자식 끝에 NOT NULL FK 컬럼을 만든다", () => {
    const r = must(
      connectTables(twoTables(), "table_1", "table_2", {
        identifying: false,
        cardinality: "many-to-one",
      }),
    );
    const child = table(r.doc, "table_2");
    expect(child.columns.map((c) => c.name)).toEqual(["id", "table_1_id"]);
    expect(child.columns[1]).toMatchObject({ type: "BIGINT UNSIGNED", nullable: false });
    expect(child.columns[1]!.pk).toBeUndefined();
    expect(r.doc.relationships[r.index]).toEqual({
      from: { table: "table_2", columns: ["table_1_id"] },
      to: { table: "table_1", columns: ["id"] },
      cardinality: "many-to-one",
    });
  });

  it("식별 관계: FK가 자식 PK 바로 뒤에 PK로 들어간다", () => {
    let doc = twoTables();
    doc = must(addColumn(doc, "table_2")).doc;
    const r = must(
      connectTables(doc, "table_1", "table_2", { identifying: true, cardinality: "many-to-one" }),
    );
    const cols = table(r.doc, "table_2").columns;
    expect(cols.map((c) => c.name)).toEqual(["id", "table_1_id", "column_2"]);
    expect(cols[1]).toMatchObject({ pk: true, nullable: false });
    expect(r.doc.relationships[r.index]!.identifying).toBe(true);
  });

  it("1:1 비식별이면 FK에 UNIQUE를 건다", () => {
    const r = must(
      connectTables(twoTables(), "table_1", "table_2", {
        identifying: false,
        cardinality: "one-to-one",
      }),
    );
    expect(table(r.doc, "table_2").columns[1]!.unique).toBe(true);
  });

  it("자식에 같은 이름·타입 컬럼이 있으면 그 컬럼을 FK로 쓴다", () => {
    const doc = {
      ...sampleDoc,
      relationships: sampleDoc.relationships.filter((x) => x.from.table !== "orders"),
    };
    const before = table(doc, "orders").columns.length;
    const r = must(
      connectTables(doc, "member", "orders", { identifying: false, cardinality: "many-to-one" }),
    );
    expect(table(r.doc, "orders").columns.length).toBe(before);
    expect(r.doc.relationships[r.index]!.from.columns).toEqual(["member_id"]);
  });

  it("자기 참조는 parent_ 접두어 컬럼으로 만들고, 식별 관계는 거절한다", () => {
    const doc = twoTables();
    const r = must(
      connectTables(doc, "table_1", "table_1", { identifying: false, cardinality: "many-to-one" }),
    );
    expect(table(r.doc, "table_1").columns.map((c) => c.name)).toEqual(["id", "parent_id"]);
    expect(
      connectTables(doc, "table_1", "table_1", { identifying: true, cardinality: "many-to-one" }),
    ).toMatchObject({ ok: false });
  });

  it("부모에 PK가 없으면 거절한다", () => {
    let doc = twoTables();
    doc = must(updateColumn(doc, "table_1", 0, { pk: false })).doc;
    const r = connectTables(doc, "table_1", "table_2", {
      identifying: false,
      cardinality: "many-to-one",
    });
    expect(r).toMatchObject({ ok: false });
  });
});

describe("관계 편집", () => {
  const base = () =>
    must(
      connectTables(twoTables(), "table_1", "table_2", {
        identifying: false,
        cardinality: "many-to-one",
      }),
    );

  it("식별 관계로 바꾸면 FK가 PK에 들어가고, 해제하면 빠진다", () => {
    const { doc, index } = base();
    let r = must(updateRelationship(doc, index, { identifying: true }));
    expect(table(r.doc, "table_2").columns[1]!.pk).toBe(true);
    r = must(updateRelationship(r.doc, index, { identifying: false }));
    expect(table(r.doc, "table_2").columns[1]!.pk).toBeUndefined();
  });

  it("자식 쪽을 선택으로 바꾸면 FK가 NULL 허용이 되고 점선으로 그린다", () => {
    const { doc, index } = base();
    const r = must(updateRelationship(doc, index, { childOptional: true }));
    expect(table(r.doc, "table_2").columns[1]!.nullable).toBe(true);
    expect(resolveOptionality(r.doc, r.doc.relationships[index]!).from).toBe("optional");
    const identifying = must(updateRelationship(doc, index, { identifying: true }));
    expect(updateRelationship(identifying.doc, index, { childOptional: true })).toMatchObject({
      ok: false,
    });
  });

  it("부모 쪽 선택성, 차수, ON DELETE를 바꾸고 지울 수 있다", () => {
    const { doc, index } = base();
    let r = must(
      updateRelationship(doc, index, {
        parentOptional: false,
        cardinality: "one-to-one",
        onDelete: "CASCADE",
      }),
    );
    const rel = r.doc.relationships[index]!;
    expect(rel.optionality).toEqual({ from: "mandatory", to: "mandatory" });
    expect(rel.cardinality).toBe("one-to-one");
    expect(rel.onDelete).toBe("CASCADE");
    expect(table(r.doc, "table_2").columns[1]!.unique).toBe(true);
    r = must(updateRelationship(r.doc, index, { onDelete: null }));
    expect(r.doc.relationships[index]!.onDelete).toBeUndefined();
    expect(deleteRelationship(r.doc, index).relationships).toHaveLength(0);
  });
});

describe("테이블 삭제", () => {
  it("테이블과 연결된 관계, 좌표를 함께 지운다", () => {
    const doc = { ...sampleDoc, layout: { member: { x: 0, y: 0 } } };
    const next = deleteTable(doc, "member");
    expect(next.tables.some((t) => t.name === "member")).toBe(false);
    expect(
      next.relationships.some((r) => r.to.table === "member" || r.from.table === "member"),
    ).toBe(false);
    expect(next.layout?.member).toBeUndefined();
  });
});

describe("대소문자가 다른 참조", () => {
  // 손으로 쓴 JSON은 관계가 테이블·컬럼 이름을 다른 대소문자로 가리킬 수 있다
  const shouted = (): ErdDocument => ({
    ...sampleDoc,
    relationships: sampleDoc.relationships.map((r) =>
      r.to.table === "member"
        ? { ...r, to: { table: "MEMBER", columns: r.to.columns.map((c) => c.toUpperCase()) } }
        : r,
    ),
  });

  it("테이블 이름을 바꾸면 대소문자가 다른 참조도 따라 바뀐다", () => {
    const r = must(renameTable(shouted(), "member", "users"));
    expect(r.doc.relationships.some((x) => x.to.table === "MEMBER")).toBe(false);
    expect(r.doc.relationships.filter((x) => x.to.table === "users").length).toBeGreaterThan(0);
  });

  it("테이블을 지우면 대소문자가 다른 참조 관계도 지운다", () => {
    const doc = deleteTable(shouted(), "member");
    expect(doc.relationships.some((x) => x.to.table.toLowerCase() === "member")).toBe(false);
  });

  it("부모 컬럼 이름을 바꾸거나 지우면 대소문자가 다른 참조도 반영한다", () => {
    const pk = table(sampleDoc, "member").columns[0]!.name;
    const renamed = must(updateColumn(shouted(), "member", 0, { name: "mid" }));
    const toMember = renamed.doc.relationships.filter((x) => x.to.table === "MEMBER");
    expect(toMember.length).toBeGreaterThan(0);
    expect(toMember.every((x) => x.to.columns[0] === "mid")).toBe(true);
    expect(toMember.some((x) => x.to.columns[0] === pk.toUpperCase())).toBe(false);

    const removed = must(deleteColumn(shouted(), "member", 0));
    expect(removed.doc.relationships.some((x) => x.to.table === "MEMBER")).toBe(false);
  });
});

describe("관계선 경로", () => {
  it("옮긴 위치를 축별로 저장하고, null이면 그 축만 자동으로 되돌린다", () => {
    let r = must(setRelationshipRoute(sampleDoc, 0, { x: 320 }));
    expect(r.doc.relationships[0]!.route).toEqual({ x: 320 });
    r = must(setRelationshipRoute(r.doc, 0, { y: 80 }));
    expect(r.doc.relationships[0]!.route).toEqual({ x: 320, y: 80 });
    r = must(setRelationshipRoute(r.doc, 0, { x: null }));
    expect(r.doc.relationships[0]!.route).toEqual({ y: 80 });
    r = must(setRelationshipRoute(r.doc, 0, null));
    expect("route" in r.doc.relationships[0]!).toBe(false);
    expect(setRelationshipRoute(sampleDoc, 99, { x: 1 })).toMatchObject({ ok: false });
  });

  it("선 시작·끝점 위치를 저장하고, 범위 밖 값은 맞추며, null이면 자동으로 돌린다", () => {
    let r = must(
      setRelationshipRoute(sampleDoc, 0, { from: { side: "top", offset: 0.25 }, x: 320 }),
    );
    expect(r.doc.relationships[0]!.route).toEqual({ x: 320, from: { side: "top", offset: 0.25 } });
    r = must(setRelationshipRoute(r.doc, 0, { to: { side: "bottom", offset: 3 }, x: null }));
    expect(r.doc.relationships[0]!.route).toEqual({
      from: { side: "top", offset: 0.25 },
      to: { side: "bottom", offset: 1 },
    });
    r = must(setRelationshipRoute(r.doc, 0, { from: null, to: null }));
    expect("route" in r.doc.relationships[0]!).toBe(false);
  });

  it("관계 속성을 바꿔도 옮긴 경로는 그대로 둔다", () => {
    const moved = must(setRelationshipRoute(sampleDoc, 0, { x: 320 })).doc;
    const r = must(updateRelationship(moved, 0, { onDelete: "CASCADE" }));
    expect(r.doc.relationships[0]!.route).toEqual({ x: 320 });
  });
});
