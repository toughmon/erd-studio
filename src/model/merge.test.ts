import { describe, expect, it } from "vitest";
import sample from "../../fixtures/json/sample-shop.erd.json";
import type { ErdDocument } from "../bindings/ErdDocument";
import { NODE_WIDTH, withLayout } from "./layout";
import { planImport } from "./importPlan";
import { applyRemovals, isEmptyRemovals, mergeImported, removalsFor } from "./merge";

const base = (() => {
  const doc = withLayout(sample as ErdDocument);
  // 사용자가 손본 흔적: 색, 직접 고친 타입, 옮긴 선 경로
  return {
    ...doc,
    tables: doc.tables.map((t) =>
      t.name === "member"
        ? {
            ...t,
            color: "teal" as const,
            columns: t.columns.map((c) =>
              c.name === "email" ? { ...c, type: "VARCHAR(320)" } : c,
            ),
          }
        : t,
    ),
    relationships: doc.relationships.map((r, i) => (i === 0 ? { ...r, route: { x: 123 } } : r)),
  } satisfies ErdDocument;
})();

/** 에이전트가 돌려준 (일부) 결과 */
const imported: ErdDocument = {
  format: "erd-schema",
  version: 1,
  dialect: "mysql",
  tables: [
    {
      name: "MEMBER",
      columns: [
        { name: "member_id", type: "BIGINT", pk: true, nullable: false },
        { name: "email", type: "VARCHAR(255)", nullable: false },
        { name: "grade", type: "VARCHAR(10)", nullable: true },
      ],
      indexes: [{ name: "idx_member_grade", columns: ["grade"] }],
    },
    {
      name: "coupon",
      columns: [
        { name: "coupon_id", type: "BIGINT", pk: true, nullable: false },
        { name: "member_id", type: "BIGINT", nullable: false },
      ],
    },
  ],
  relationships: [
    {
      from: { table: "coupon", columns: ["member_id"] },
      to: { table: "member", columns: ["MEMBER_ID"] },
      cardinality: "many-to-one",
      optionality: { from: "mandatory", to: "optional" },
    },
    // 이미 있는 관계 (대소문자만 다름)
    {
      from: { table: "ORDERS", columns: ["member_id"] },
      to: { table: "member", columns: ["member_id"] },
      cardinality: "many-to-one",
      optionality: { from: "mandatory", to: "optional" },
    },
  ],
};

describe("가져온 결과 합치기", () => {
  const { document, summary } = mergeImported(base, imported);

  it("새 테이블·컬럼·인덱스·관계를 더하고, 있던 컬럼의 값은 원문에 맞춘다", () => {
    expect(summary).toEqual({
      addedTables: ["coupon"],
      addedColumns: 1,
      extendedTables: ["member"],
      addedRelationships: 1,
      // member_id: BIGINT UNSIGNED·자동 증가 → BIGINT, email: VARCHAR(320) → VARCHAR(255)
      updatedColumns: 2,
      updatedTables: ["member"],
    });
    expect(document.tables.map((t) => t.name)).toEqual([
      ...base.tables.map((t) => t.name),
      "coupon",
    ]);
    const member = document.tables.find((t) => t.name === "member")!;
    expect(member.columns.map((c) => c.name)).toEqual([
      "member_id",
      "email",
      "name",
      "created_at",
      "grade",
    ]);
    expect(member.indexes?.map((i) => i.name)).toContain("idx_member_grade");
    expect(document.relationships).toHaveLength(base.relationships.length + 1);
    // 이름은 다이어그램에 있는 대소문자로 맞춘다
    expect(document.relationships.at(-1)?.to).toEqual({ table: "member", columns: ["member_id"] });
  });

  it("기존 테이블의 색·위치와 선 경로는 그대로, 원문에 코멘트가 없으면 논리명도 그대로 둔다", () => {
    const member = document.tables.find((t) => t.name === "member")!;
    expect(member.color).toBe("teal");
    expect(member.logicalName).toBe("회원");
    const email = member.columns.find((c) => c.name === "email")!;
    expect(email.type).toBe("VARCHAR(255)");
    expect(email.logicalName).toBe("이메일");
    expect(email.nullable).toBe(false);
    expect(document.relationships[0]?.route).toEqual({ x: 123 });
    for (const t of base.tables) expect(document.layout?.[t.name]).toEqual(base.layout?.[t.name]);
  });

  it("새 테이블은 기존 그림 오른쪽에 둔다", () => {
    const right = Math.max(...base.tables.map((t) => base.layout![t.name]!.x + NODE_WIDTH));
    expect(document.layout?.coupon?.x).toBeGreaterThan(right);
  });

  it("더하거나 고칠 것이 없으면 문서가 그대로다", () => {
    const again = mergeImported(document, imported);
    expect(again.summary.addedTables).toEqual([]);
    expect(again.summary.addedColumns).toBe(0);
    expect(again.summary.addedRelationships).toBe(0);
    expect(again.summary.updatedTables).toEqual([]);
    expect(again.document.tables).toEqual(document.tables);
  });

  it("바뀐 코멘트는 논리명·코멘트에 반영하고, 같은 글을 다르게 나눈 것은 그대로 둔다", () => {
    const withComments: ErdDocument = {
      ...imported,
      tables: [
        {
          name: "member",
          logicalName: "회원",
          comment: "가입한 사용자",
          columns: [
            {
              name: "member_id",
              type: "BIGINT",
              pk: true,
              nullable: false,
              logicalName: "회원번호",
            },
            // 다이어그램의 논리명과 같은 글: 고치지 않는다
            { name: "email", type: "VARCHAR(255)", nullable: false, comment: "이메일" },
          ],
        },
      ],
      relationships: [],
    };
    const { document: next, summary: s } = mergeImported(document, withComments);
    const member = next.tables.find((t) => t.name === "member")!;
    expect(member.logicalName).toBe("회원");
    expect(member.comment).toBe("가입한 사용자");
    expect(member.columns[0]?.logicalName).toBe("회원번호");
    expect(member.columns[1]?.logicalName).toBe("이메일");
    expect(member.columns[1]?.comment).toBeUndefined();
    expect(s.updatedColumns).toBe(1);
    expect(s.updatedTables).toEqual(["member"]);
  });

  it("JSON(코멘트만 맞춤)은 타입·NULL·기본값을 건드리지 않는다", () => {
    const { document: next, summary: s } = mergeImported(base, imported, undefined, "comments");
    const member = next.tables.find((t) => t.name === "member")!;
    expect(member.columns.find((c) => c.name === "email")?.type).toBe("VARCHAR(320)");
    expect(member.columns.find((c) => c.name === "member_id")?.autoIncrement).toBe(true);
    expect(s.updatedColumns).toBe(0);
  });
});

describe("원문에 없는 것 지우기", () => {
  const doc = withLayout(sample as ErdDocument);

  // 원문: delivery 테이블이 없고, orders에서 status 컬럼이 빠지고,
  // payment는 컬럼은 같지만 orders를 가리키는 FK가 없다
  const sql = `
    CREATE TABLE member (member_id BIGINT PRIMARY KEY, email VARCHAR(255), name VARCHAR(50), created_at DATETIME);
    CREATE TABLE category (category_id INT PRIMARY KEY, parent_id INT, name VARCHAR(50),
      FOREIGN KEY (parent_id) REFERENCES category (category_id));
    CREATE TABLE product (product_id BIGINT PRIMARY KEY, category_id INT, name VARCHAR(100), price DECIMAL(12,2),
      FOREIGN KEY (category_id) REFERENCES category (category_id));
    CREATE TABLE orders (order_id BIGINT PRIMARY KEY, member_id BIGINT, ordered_at DATETIME,
      FOREIGN KEY (member_id) REFERENCES member (member_id));
    CREATE TABLE order_item (order_id BIGINT, product_id BIGINT, quantity INT, unit_price DECIMAL(12,2),
      FOREIGN KEY (order_id) REFERENCES orders (order_id),
      FOREIGN KEY (product_id) REFERENCES product (product_id));
    CREATE TABLE payment (payment_id BIGINT PRIMARY KEY, order_id BIGINT, method VARCHAR(20), amount DECIMAL(12,2), paid_at DATETIME);
  `;

  it("원문에 없는 테이블·컬럼·관계를 고른다", () => {
    const removals = removalsFor(doc, planImport("sql", sql, doc));
    expect(removals.tables).toEqual(["delivery"]);
    expect(removals.columns).toEqual([{ table: "orders", column: "status" }]);
    expect(removals.relationships.map((r) => `${r.from.table}->${r.to.table}`).sort()).toEqual([
      "delivery->orders",
      "payment->orders",
    ]);
  });

  it("지우고 나면 남은 테이블의 위치는 그대로다", () => {
    const removals = removalsFor(doc, planImport("sql", sql, doc));
    const next = applyRemovals(doc, removals);
    expect(next.tables.map((t) => t.name)).not.toContain("delivery");
    expect(next.layout?.delivery).toBeUndefined();
    expect(next.tables.find((t) => t.name === "orders")?.columns.map((c) => c.name)).toEqual([
      "order_id",
      "member_id",
      "ordered_at",
    ]);
    expect(next.relationships).toHaveLength(doc.relationships.length - 2);
    expect(next.layout?.member).toEqual(doc.layout?.member);
    expect(isEmptyRemovals(removalsFor(next, planImport("sql", sql, next)))).toBe(true);
  });

  it("원문을 읽지 못하면 아무것도 지우지 않는다", () => {
    const removals = removalsFor(doc, planImport("sql", "ALTER TABLE orders ADD x INT;", doc));
    expect(isEmptyRemovals(removals)).toBe(true);
  });

  it("JSON은 보낸 테이블의 관계를 에이전트 결과와 맞추고, 보내지 않은 테이블의 관계는 둔다", () => {
    const json = JSON.stringify({
      tables: doc.tables
        .filter((t) => t.name !== "delivery")
        .map((t) => ({
          name: t.name,
          columns: [
            ...t.columns.map((c) => ({ name: c.name })),
            ...(t.name === "payment" ? [{ name: "refund_id" }] : []),
          ],
        })),
    });
    const plan = planImport("json", json, doc);
    expect(plan.tables.find((t) => t.name === "payment")?.status).toBe("changed");
    // 에이전트가 payment를 돌려줬는데 orders와의 관계는 없었다
    const result: ErdDocument = {
      ...imported,
      tables: [
        {
          name: "payment",
          columns: [
            ...doc.tables.find((t) => t.name === "payment")!.columns,
            { name: "refund_id", type: "BIGINT", nullable: true },
          ],
        },
      ],
      relationships: [],
    };
    const removals = removalsFor(doc, plan, result);
    expect(removals.tables).toEqual(["delivery"]);
    expect(removals.relationships.map((r) => `${r.from.table}->${r.to.table}`).sort()).toEqual([
      "delivery->orders",
      "payment->orders",
    ]);
  });
});
