import { describe, expect, it } from "vitest";
import sample from "../../fixtures/json/sample-shop.erd.json";
import type { ErdDocument } from "../bindings/ErdDocument";
import { existingTablesFor, nothingToSend, planImport, splitSqlStatements } from "./importPlan";

const doc = sample as ErdDocument;
const statusOf = (plan: ReturnType<typeof planImport>) =>
  Object.fromEntries(plan.tables.map((t) => [t.name, t.status]));

const SQL = `
-- 덤프 머리말
SET NAMES utf8mb4;
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;

CREATE TABLE \`member\` (
  \`member_id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '회원ID; 세미콜론',
  \`email\` VARCHAR(255) NOT NULL,
  \`name\` VARCHAR(50) NOT NULL,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`member_id\`),
  UNIQUE KEY \`uk_member_email\` (\`email\`)
) ENGINE=InnoDB;

CREATE TABLE shop.orders (
  order_id BIGINT UNSIGNED NOT NULL,
  member_id BIGINT UNSIGNED NOT NULL,
  ordered_at DATETIME NOT NULL,
  status ENUM('READY','PAID') NOT NULL,
  coupon_id BIGINT UNSIGNED NULL,
  PRIMARY KEY (order_id),
  CONSTRAINT fk_orders_member FOREIGN KEY (member_id) REFERENCES member (member_id)
);

CREATE TABLE IF NOT EXISTS coupon (
  coupon_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  member_id BIGINT UNSIGNED NOT NULL REFERENCES member(member_id),
  code VARCHAR(30) NOT NULL
);

INSERT INTO member VALUES (1, 'a@b.c', '가', NOW());
ALTER TABLE orders ADD CONSTRAINT fk_orders_coupon FOREIGN KEY (coupon_id) REFERENCES coupon (coupon_id);
CREATE INDEX idx_coupon_code ON coupon (code);
`;

describe("가져오기 전 원문 거르기 (SQL)", () => {
  it("문장을 나눌 때 문자열 안의 세미콜론과 주석은 건드리지 않는다", () => {
    const statements = splitSqlStatements("SELECT 'a;b'; -- x;\n/* y; */ SELECT `c;d`;");
    expect(statements).toEqual(["SELECT 'a;b'", "SELECT `c;d`"]);
  });

  it("이미 있는 테이블은 빼고, 새 테이블과 컬럼·FK가 늘어난 테이블만 보낸다", () => {
    const plan = planImport("sql", SQL, doc);
    expect(plan.understood).toBe(true);
    expect(statusOf(plan)).toEqual({ member: "same", orders: "changed", coupon: "new" });
    expect(plan.tables.find((t) => t.name === "orders")?.newColumns).toEqual(["coupon_id"]);

    expect(plan.text).not.toMatch(/CREATE TABLE `member`/);
    expect(plan.text).toMatch(/CREATE TABLE shop\.orders/);
    expect(plan.text).toMatch(/CREATE TABLE IF NOT EXISTS coupon/);
    // 보낸 테이블의 ALTER·CREATE INDEX는 함께, 구조와 무관한 문장과 주석은 뺀다
    expect(plan.text).toMatch(/ALTER TABLE orders ADD CONSTRAINT fk_orders_coupon/);
    expect(plan.text).toMatch(/CREATE INDEX idx_coupon_code/);
    expect(plan.text).not.toMatch(/INSERT|SET NAMES|덤프 머리말|OLD_CHARACTER/);
  });

  it("컬럼이 같아도 다이어그램에 없는 FK가 있으면 보낸다", () => {
    const sql = `CREATE TABLE payment (
      payment_id BIGINT, order_id BIGINT, method VARCHAR(20), amount DECIMAL(12,2), paid_at DATETIME,
      FOREIGN KEY (order_id) REFERENCES orders (order_id)
    );
    CREATE TABLE delivery (
      delivery_id BIGINT, order_id BIGINT, address VARCHAR(200), shipped_at DATETIME,
      FOREIGN KEY (delivery_id) REFERENCES member (member_id)
    );`;
    expect(statusOf(planImport("sql", sql, doc))).toEqual({
      payment: "same",
      delivery: "changed",
    });
  });

  it("모두 이미 있으면 보낼 것이 없다", () => {
    const sql =
      "CREATE TABLE MEMBER (MEMBER_ID BIGINT, EMAIL VARCHAR(255), NAME VARCHAR(50), CREATED_AT DATETIME);";
    const plan = planImport("sql", sql, doc);
    expect(nothingToSend(plan)).toBe(true);
  });

  it("CREATE TABLE이 없으면 거르지 않고 원문 그대로 보낸다", () => {
    const plan = planImport("sql", "ALTER TABLE orders ADD COLUMN memo TEXT;", doc);
    expect(plan.understood).toBe(false);
    expect(plan.text).toBe("ALTER TABLE orders ADD COLUMN memo TEXT;");
    expect(nothingToSend(plan)).toBe(false);
  });

  it("에이전트에는 이번에 보내지 않는 기존 테이블만 알린다", () => {
    const plan = planImport("sql", SQL, doc);
    const names = existingTablesFor(plan, doc).map((t) => t.name);
    expect(names).toContain("member");
    expect(names).not.toContain("orders");
    expect(existingTablesFor(plan, doc).find((t) => t.name === "member")?.columns).toEqual([
      "member_id",
      "email",
      "name",
      "created_at",
    ]);
  });
});

describe("가져오기 전 원문 거르기 (JSON)", () => {
  const json = JSON.stringify({
    database: "shop",
    tables: [
      { name: "member", columns: [{ name: "member_id" }, { name: "email" }] },
      { name: "product", columns: [{ name: "product_id" }, { name: "sku" }] },
      {
        name: "coupon",
        columns: [{ name: "coupon_id" }, { name: "member_id", references: "member.member_id" }],
      },
      // 컬럼은 다 있지만 아직 관계가 없는 coupon을 가리킨다
      {
        name: "payment",
        columns: [{ name: "payment_id" }, { name: "order_id", note: "see coupon" }],
      },
    ],
  });

  it("컬럼·참조가 다 있는 테이블은 빼고 나머지 구조는 그대로 둔다", () => {
    const plan = planImport("json", json, doc);
    expect(statusOf(plan)).toEqual({
      member: "same",
      product: "changed",
      coupon: "new",
      payment: "changed",
    });
    const sent = JSON.parse(plan.text) as { database: string; tables: { name: string }[] };
    expect(sent.database).toBe("shop");
    expect(sent.tables.map((t) => t.name)).toEqual(["product", "coupon", "payment"]);
  });

  it("이름을 키로 쓴 객체 형식도 읽는다", () => {
    const keyed = JSON.stringify({
      member: { columns: { member_id: { type: "bigint" }, email: { type: "varchar" } } },
      tag: { columns: { tag_id: { type: "int" } } },
    });
    const plan = planImport("json", keyed, doc);
    expect(statusOf(plan)).toEqual({ member: "same", tag: "new" });
    expect(Object.keys(JSON.parse(plan.text) as object)).toEqual(["tag"]);
  });

  it("JSON이 아니거나 테이블을 못 찾으면 원문 그대로 보낸다", () => {
    expect(planImport("json", "not json", doc).understood).toBe(false);
    expect(planImport("json", '{"a":1}', doc).understood).toBe(false);
  });
});
