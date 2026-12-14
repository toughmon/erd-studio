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
  \`member_id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '회원ID',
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
  coupon_id BIGINT UNSIGNED NULL COMMENT '쿠폰; 없으면 NULL',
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
      payment_id BIGINT UNSIGNED AUTO_INCREMENT, order_id BIGINT UNSIGNED NOT NULL,
      method VARCHAR(20) NOT NULL, amount DECIMAL(12,2) NOT NULL, paid_at DATETIME,
      PRIMARY KEY (payment_id),
      FOREIGN KEY (order_id) REFERENCES orders (order_id)
    );
    CREATE TABLE delivery (
      delivery_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, order_id BIGINT UNSIGNED NOT NULL,
      address VARCHAR(255) NOT NULL, shipped_at DATETIME,
      FOREIGN KEY (delivery_id) REFERENCES member (member_id)
    );`;
    expect(statusOf(planImport("sql", sql, doc))).toEqual({
      payment: "same",
      delivery: "changed",
    });
  });

  it("모두 이미 있으면 보낼 것이 없다", () => {
    // 대소문자·공백, CURRENT_TIMESTAMP()와 CURRENT_TIMESTAMP 차이는 같은 것으로 본다.
    // 원문에 코멘트가 없으면 다이어그램의 논리명과 비교하지 않는다
    const sql = `CREATE TABLE MEMBER (
      MEMBER_ID bigint  unsigned NOT NULL AUTO_INCREMENT, EMAIL varchar( 255 ) NOT NULL,
      NAME VARCHAR(50) NOT NULL, CREATED_AT DATETIME NOT NULL DEFAULT current_timestamp(),
      PRIMARY KEY (MEMBER_ID)
    );
    CREATE TABLE orders (
      order_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '주문ID',
      member_id BIGINT UNSIGNED NOT NULL,
      ordered_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      status ENUM('READY','PAID','SHIPPED','CANCELED') NOT NULL DEFAULT 'READY' COMMENT '주문상태',
      PRIMARY KEY (order_id),
      FOREIGN KEY (member_id) REFERENCES member (member_id)
    ) ENGINE=InnoDB COMMENT='주문';`;
    const plan = planImport("sql", sql, doc);
    expect(nothingToSend(plan)).toBe(true);
  });

  it("기존 테이블의 코멘트·타입·NULL·기본값이 바뀌면 그 테이블을 보낸다", () => {
    const sql = `CREATE TABLE member (
      member_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '회원 번호',
      email VARCHAR(320) NOT NULL COMMENT '이메일',
      name VARCHAR(50) NULL,
      created_at DATETIME NOT NULL,
      PRIMARY KEY (member_id)
    ) COMMENT '회원 마스터';
    CREATE TABLE category (
      category_id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      parent_id INT UNSIGNED,
      name VARCHAR(100) NOT NULL
    ) COMMENT='카테고리 - 상품 분류';`;
    const plan = planImport("sql", sql, doc);
    expect(statusOf(plan)).toEqual({ member: "changed", category: "changed" });
    const member = plan.tables.find((t) => t.name === "member")!;
    expect(member.changedColumns).toEqual(["member_id", "email", "name", "created_at"]);
    expect(member.commentChanged).toBe(true);
    const category = plan.tables.find((t) => t.name === "category")!;
    expect(category.changedColumns).toEqual([]);
    expect(category.commentChanged).toBe(true);
    expect(plan.text).toMatch(/CREATE TABLE member/);
    expect(plan.text).toMatch(/CREATE TABLE category/);
  });

  it("값 속의 키워드·따옴표에 속지 않는다", () => {
    const sql = `CREATE TABLE orders (
      order_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      member_id BIGINT UNSIGNED NOT NULL,
      ordered_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      status ENUM('READY','PAID','SHIPPED','CANCELED') NOT NULL DEFAULT 'READY' COMMENT 'it''s NOT NULL DEFAULT x',
      PRIMARY KEY (order_id)
    );`;
    const orders = planImport("sql", sql, doc).tables[0]!;
    expect(orders.changedColumns).toEqual(["status"]);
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
      member: {
        comment: "회원",
        columns: { member_id: { type: "bigint", label: "회원ID" }, email: { type: "varchar" } },
      },
      tag: { columns: { tag_id: { type: "int" } } },
    });
    const plan = planImport("json", keyed, doc);
    expect(statusOf(plan)).toEqual({ member: "same", tag: "new" });
    expect(Object.keys(JSON.parse(plan.text) as object)).toEqual(["tag"]);
  });

  it("코멘트 성격의 값이 다이어그램과 다르면 보낸다 (타입 표기 차이는 보지 않는다)", () => {
    const keyed = JSON.stringify({
      member: {
        columns: { member_id: { type: "bigint", description: "회원 고유 번호" } },
      },
    });
    expect(statusOf(planImport("json", keyed, doc))).toEqual({ member: "changed" });
  });

  it("JSON이 아니거나 테이블을 못 찾으면 원문 그대로 보낸다", () => {
    expect(planImport("json", "not json", doc).understood).toBe(false);
    expect(planImport("json", '{"a":1}', doc).understood).toBe(false);
  });
});
