/**
 * ERD 문서 → MySQL DDL.
 *
 * 테이블을 모두 만든 뒤 FK 제약을 ALTER TABLE로 붙인다. 이렇게 하면 테이블 순서나
 * 순환 참조(자기 참조 포함)와 상관없이 스크립트가 그대로 실행된다.
 */
import type { Column } from "../bindings/Column";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Relationship } from "../bindings/Relationship";
import type { Table } from "../bindings/Table";
import { tr } from "../i18n";
import { findTable } from "./barker";

/** MySQL 식별자 길이 상한 */
const MAX_IDENTIFIER = 64;

/** 백틱으로 감싼 식별자. 안의 백틱은 두 번 쓴다 */
export function quoteIdent(name: string): string {
  return "`" + name.replaceAll("`", "``") + "`";
}

/** 작은따옴표 문자열 리터럴 */
export function quoteString(text: string): string {
  return "'" + text.replaceAll("\\", "\\\\").replaceAll("'", "''") + "'";
}

/**
 * COMMENT에 넣을 글. 가져오기는 짧은 이름을 논리명, 긴 설명을 comment로 나누므로
 * 내보낼 때는 둘을 합친다 (설명이 논리명으로 시작하면 설명만 쓴다)
 */
export function commentOf(item: { logicalName?: string; comment?: string }): string | null {
  const logical = item.logicalName?.trim();
  const comment = item.comment?.trim();
  if (logical && comment) return comment.startsWith(logical) ? comment : `${logical} - ${comment}`;
  return comment || logical || null;
}

/**
 * 생성 컬럼인지: 타입 칸에 `AS (식)` (또는 `GENERATED ALWAYS AS (식)`)이 들어 있다.
 * 예: "VARCHAR(64) AS (CONCAT(a, b)) PERSISTENT"
 */
export function isGeneratedType(type: string): boolean {
  return /\bAS\s*\(/i.test(type);
}

function columnDefinition(column: Column): string {
  const parts = [quoteIdent(column.name), column.type.trim()];
  // 생성 컬럼에는 NULL·NOT NULL·DEFAULT·AUTO_INCREMENT를 붙이지 않는다.
  // MariaDB는 PERSISTENT·VIRTUAL 뒤에 NULL이 오면 문법 오류이고, 값은 식이 정한다
  const generated = isGeneratedType(column.type);
  if (!generated) {
    parts.push(column.pk || !column.nullable ? "NOT NULL" : "NULL");
    if (column.default !== undefined && column.default.trim() !== "") {
      parts.push(`DEFAULT ${column.default.trim()}`);
    }
    if (column.autoIncrement) parts.push("AUTO_INCREMENT");
  }
  if (column.unique && !column.pk) parts.push("UNIQUE");
  const comment = commentOf(column);
  if (comment) parts.push(`COMMENT ${quoteString(comment)}`);
  return parts.join(" ");
}

function columnList(columns: string[]): string {
  return `(${columns.map(quoteIdent).join(", ")})`;
}

function createTable(table: Table): string {
  const lines = table.columns.map(columnDefinition);
  const pk = table.columns.filter((c) => c.pk).map((c) => c.name);
  if (pk.length > 0) lines.push(`PRIMARY KEY ${columnList(pk)}`);
  for (const index of table.indexes ?? []) {
    if (index.columns.length === 0) continue;
    const kind = index.unique ? "UNIQUE KEY" : "KEY";
    lines.push(`${kind} ${quoteIdent(index.name)} ${columnList(index.columns)}`);
  }

  const options: string[] = [];
  const o = table.options;
  // 옵션 값은 따옴표 없이 들어가므로 이름 형태(영문·숫자·_)만 내보낸다
  const word = (v?: string) => (v && /^\w+$/.test(v.trim()) ? v.trim() : null);
  const engine = word(o?.engine);
  const charset = word(o?.charset);
  const collate = word(o?.collate);
  if (engine) options.push(`ENGINE=${engine}`);
  if (charset) options.push(`DEFAULT CHARSET=${charset}`);
  if (collate) options.push(`COLLATE=${collate}`);
  const comment = commentOf(table);
  if (comment) options.push(`COMMENT=${quoteString(comment)}`);

  const body = lines.map((l) => `  ${l}`).join(",\n");
  const tail = options.length > 0 ? ` ${options.join(" ")}` : "";
  return `CREATE TABLE ${quoteIdent(table.name)} (\n${body}\n)${tail};`;
}

/** fk_<자식>_<부모>. 64자를 넘으면 자르고, 겹치면 번호를 붙인다 */
function constraintName(rel: Relationship, taken: Set<string>): string {
  const base = `fk_${rel.from.table}_${rel.to.table}`.slice(0, MAX_IDENTIFIER);
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    const suffix = `_${n}`;
    name = base.slice(0, MAX_IDENTIFIER - suffix.length) + suffix;
  }
  taken.add(name.toLowerCase());
  return name;
}

function foreignKey(rel: Relationship, name: string): string {
  let clause =
    `ALTER TABLE ${quoteIdent(rel.from.table)}\n` +
    `  ADD CONSTRAINT ${quoteIdent(name)} FOREIGN KEY ${columnList(rel.from.columns)}\n` +
    `  REFERENCES ${quoteIdent(rel.to.table)} ${columnList(rel.to.columns)}`;
  if (rel.onDelete) clause += ` ON DELETE ${rel.onDelete}`;
  if (rel.onUpdate) clause += ` ON UPDATE ${rel.onUpdate}`;
  return `${clause};`;
}

/** 문서 전체를 MySQL DDL 스크립트로 만든다 */
export function toMySqlDdl(doc: ErdDocument): string {
  const out: string[] = [];
  out.push(tr().ddl.header(doc.name?.trim() || "ERD"));
  out.push("SET NAMES utf8mb4;");
  out.push("");

  for (const table of doc.tables) {
    out.push(createTable(table));
    out.push("");
  }

  // 양 끝 테이블이 실제로 있는 관계만 내보낸다
  const relationships = doc.relationships.filter(
    (r) =>
      findTable(doc, r.from.table) &&
      findTable(doc, r.to.table) &&
      r.from.columns.length > 0 &&
      r.from.columns.length === r.to.columns.length,
  );
  if (relationships.length > 0) {
    out.push(tr().ddl.foreignKeys);
    const taken = new Set<string>(
      doc.tables.flatMap((t) => (t.indexes ?? []).map((i) => i.name.toLowerCase())),
    );
    for (const rel of relationships) {
      out.push(foreignKey(rel, constraintName(rel, taken)));
      out.push("");
    }
  }
  return out.join("\n").trimEnd() + "\n";
}

/** 내보낼 파일 이름 후보: 문서 이름 → 열어 둔 파일 이름 → schema */
export function ddlFileName(doc: ErdDocument, fileName: string | null): string {
  const base =
    doc.name?.trim() || fileName?.replace(/\.erd\.json$|\.json$/i, "").trim() || "schema";
  return `${base.replace(/[\\/:*?"<>|]/g, "_")}.sql`;
}
