import { describe, expect, it } from "vitest";
import sample from "../../fixtures/json/sample-shop.erd.json";
import type { ErdDocument } from "../bindings/ErdDocument";
import { ddlFileName, quoteIdent, quoteString, toMySqlDdl } from "./ddl";

const sampleDoc = sample as ErdDocument;

function doc(partial: Partial<ErdDocument>): ErdDocument {
  return {
    format: "erd-schema",
    version: 1,
    dialect: "mysql",
    tables: [],
    relationships: [],
    ...partial,
  };
}

describe("MySQL DDL 내보내기", () => {
  it("테이블을 모두 만든 뒤 외래 키를 붙인다", () => {
    const ddl = toMySqlDdl(sampleDoc);
    const lastCreate = ddl.lastIndexOf("CREATE TABLE");
    const firstFk = ddl.indexOf("ALTER TABLE");
    expect(lastCreate).toBeGreaterThan(-1);
    expect(firstFk).toBeGreaterThan(lastCreate);
    expect(ddl.match(/CREATE TABLE/g)).toHaveLength(sampleDoc.tables.length);
    expect(ddl.match(/FOREIGN KEY/g)).toHaveLength(sampleDoc.relationships.length);
  });

  it("컬럼 정의: PK는 NOT NULL, 기본값·자동 증가·UNIQUE·논리명 코멘트", () => {
    const ddl = toMySqlDdl(sampleDoc);
    expect(ddl).toContain(
      "CREATE TABLE `member` (\n  `member_id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '회원ID',",
    );
    expect(ddl).toContain("`email` VARCHAR(255) NOT NULL UNIQUE COMMENT '이메일'");
    expect(ddl).toContain(
      "`created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '가입일시'",
    );
    expect(ddl).toContain("PRIMARY KEY (`member_id`)");
    expect(ddl).toContain(") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='회원';");
  });

  it("생성 컬럼(AS (식))에는 NULL·NOT NULL·DEFAULT를 붙이지 않는다 (MariaDB 문법 오류 방지)", () => {
    const ddl = toMySqlDdl(
      doc({
        tables: [
          {
            name: "delivery",
            columns: [
              { name: "id", type: "BIGINT", pk: true, nullable: false },
              {
                name: "open_return_key",
                type: "BIGINT AS (IF(status = 'OPEN', id, NULL)) PERSISTENT",
                nullable: true,
                default: "0",
              },
              {
                name: "full_key",
                type: "VARCHAR(64) GENERATED ALWAYS AS (CONCAT(id)) STORED",
                nullable: false,
              },
            ],
          },
        ],
      }),
    );
    expect(ddl).toContain(
      "`open_return_key` BIGINT AS (IF(status = 'OPEN', id, NULL)) PERSISTENT,",
    );
    expect(ddl).toContain("`full_key` VARCHAR(64) GENERATED ALWAYS AS (CONCAT(id)) STORED,");
    expect(ddl).not.toMatch(/PERSISTENT NULL|STORED NOT NULL|DEFAULT 0/);
    expect(ddl).toContain("`id` BIGINT NOT NULL,");
  });

  it("외래 키: 참조 동작을 쓰고, 이름이 겹치면 번호를 붙인다", () => {
    const d = doc({
      tables: [
        { name: "member", columns: [{ name: "id", type: "INT", pk: true, nullable: false }] },
        {
          name: "post",
          columns: [
            { name: "id", type: "INT", pk: true, nullable: false },
            { name: "writer_id", type: "INT", nullable: false },
            { name: "editor_id", type: "INT", nullable: true },
          ],
        },
      ],
      relationships: [
        {
          from: { table: "post", columns: ["writer_id"] },
          to: { table: "member", columns: ["id"] },
          cardinality: "many-to-one",
          onDelete: "CASCADE",
        },
        {
          from: { table: "post", columns: ["editor_id"] },
          to: { table: "member", columns: ["id"] },
          cardinality: "many-to-one",
          onDelete: "SET NULL",
          onUpdate: "CASCADE",
        },
      ],
    });
    const ddl = toMySqlDdl(d);
    expect(ddl).toContain(
      "ALTER TABLE `post`\n  ADD CONSTRAINT `fk_post_member` FOREIGN KEY (`writer_id`)\n  REFERENCES `member` (`id`) ON DELETE CASCADE;",
    );
    expect(ddl).toContain("`fk_post_member_2` FOREIGN KEY (`editor_id`)");
    expect(ddl).toContain("ON DELETE SET NULL ON UPDATE CASCADE;");
    expect(ddl).toContain("`editor_id` INT NULL");
  });

  it("식별자와 문자열을 이스케이프하고, 옵션 값은 이름 형태만 내보낸다", () => {
    expect(quoteIdent("a`b")).toBe("`a``b`");
    expect(quoteString("it's \\ ok")).toBe("'it''s \\\\ ok'");
    const ddl = toMySqlDdl(
      doc({
        tables: [
          {
            name: "t",
            comment: "주문's 목록",
            columns: [{ name: "id", type: "INT", pk: true, nullable: false }],
            options: { engine: "InnoDB; DROP TABLE x", charset: "utf8mb4" },
          },
        ],
      }),
    );
    expect(ddl).not.toContain("DROP TABLE");
    expect(ddl).toContain(") DEFAULT CHARSET=utf8mb4 COMMENT='주문''s 목록';");
  });

  it("논리명과 설명이 둘 다 있으면 합쳐서 코멘트로 쓴다", () => {
    const ddl = toMySqlDdl(
      doc({
        tables: [
          {
            name: "t",
            columns: [
              {
                name: "a",
                type: "INT",
                nullable: true,
                logicalName: "상태",
                comment: "처리 상태 코드",
              },
              { name: "b", type: "INT", nullable: true, logicalName: "금액", comment: "금액(원)" },
            ],
          },
        ],
      }),
    );
    expect(ddl).toContain("COMMENT '상태 - 처리 상태 코드'");
    expect(ddl).toContain("COMMENT '금액(원)'");
  });

  it("파일 이름은 문서 이름 → 파일 이름 순으로 정한다", () => {
    expect(ddlFileName(doc({ name: "쇼핑몰/예제" }), null)).toBe("쇼핑몰_예제.sql");
    expect(ddlFileName(doc({}), "shop.erd.json")).toBe("shop.sql");
    expect(ddlFileName(doc({}), null)).toBe("schema.sql");
  });
});
