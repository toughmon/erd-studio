import type { ErdDocument } from "../bindings/ErdDocument";
import type { SourceKind } from "../bindings/SourceKind";
import type { Column } from "../bindings/Column";
import type { Table } from "../bindings/Table";
import { findTable, sameName } from "./barker";
import { commentOf } from "./ddl";

/**
 * 기존 다이어그램에 "새 부분만" 가져올 때, 에이전트에 보내기 전에 원문을 거른다.
 * 이미 있는 테이블(컬럼·FK까지 모두 있는 것)은 빼서 토큰을 아낀다.
 * 정확한 파서는 아니다: 판단이 어려우면 보내는 쪽으로 기운다 (빼먹는 것보다 낫다).
 */

export type PlannedTable = {
  name: string;
  /** new: 다이어그램에 없음, changed: 새 컬럼·없는 관계·바뀐 값이 있음, same: 이미 다 있음 */
  status: "new" | "changed" | "same";
  newColumns: string[];
  /** 타입·NULL·기본값·코멘트 등 값이 다이어그램과 다른 기존 컬럼 */
  changedColumns: string[];
  /** 테이블 코멘트가 다이어그램과 다른지 */
  commentChanged: boolean;
  /** 원문에 적힌 컬럼 이름 전부. 하나라도 이름을 모르면 null (지울 컬럼을 정하지 않는다) */
  columns: string[] | null;
  /** 원문의 FK (SQL만). 모르면 null */
  fks: { columns: string[]; parent: string }[] | null;
};

export type ImportPlan = {
  /** 에이전트에 보낼 원문 (거른 결과) */
  text: string;
  /** 원문에서 찾은 테이블과 판단 */
  tables: PlannedTable[];
  /** 원문을 읽어 테이블을 찾았는지. 못 찾았으면 원문을 그대로 보낸다 */
  understood: boolean;
};

/** 보낼 테이블이 하나도 없으면 에이전트를 부를 필요가 없다 */
export function nothingToSend(plan: ImportPlan): boolean {
  return plan.understood && plan.tables.every((t) => t.status === "same");
}

export function planImport(kind: SourceKind, text: string, doc: ErdDocument): ImportPlan {
  return kind === "sql" ? planSql(text, doc) : planJson(text, doc);
}

// ───────────────────────── SQL ─────────────────────────

type ForeignKey = { child: string; columns: string[]; parent: string };

/** 원문 컬럼 정의에서 읽은 값. 원문에 없는 것은 undefined */
type SqlColumn = {
  name: string;
  type: string;
  notNull: boolean;
  default?: string;
  autoIncrement: boolean;
  comment?: string;
};

type CreateTable = {
  name: string;
  statement: string;
  columns: string[];
  defs: SqlColumn[];
  /** 테이블 정의 끝의 COMMENT= */
  comment?: string;
  fks: ForeignKey[];
};

/** 문장을 `;`로 나눈다. 따옴표·백틱 안과 주석은 건너뛰고, 주석은 결과에서 뺀다 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    if (ch === "'" || ch === '"' || ch === "`") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "\\" && ch !== "`") {
          j += 2;
          continue;
        }
        if (sql[j] === ch) {
          if (sql[j + 1] === ch) {
            j += 2; // '' 처럼 두 번 쓴 따옴표
            continue;
          }
          break;
        }
        j += 1;
      }
      current += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if ((ch === "-" && next === "-" && /\s|$/.test(sql[i + 2] ?? "")) || ch === "#") {
      const end = sql.indexOf("\n", i);
      i = end === -1 ? sql.length : end;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
      current += " ";
      continue;
    }
    if (ch === ";") {
      if (current.trim()) statements.push(current.trim());
      current = "";
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

const IDENT = String.raw`(?:\`[^\`]+\`|"[^"]+"|[\w$]+)(?:\s*\.\s*(?:\`[^\`]+\`|"[^"]+"|[\w$]+))?`;

/** 스키마 접두어와 따옴표를 뗀 이름 */
function bareName(raw: string): string {
  const last = raw.split(".").pop() ?? raw;
  return last.trim().replace(/^[`"]|[`"]$/g, "");
}

function nameList(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => bareName(s.trim().split(/\s+/)[0] ?? ""))
    .filter(Boolean);
}

/** `(`부터 짝이 맞는 `)`까지의 안쪽 (따옴표 안 괄호는 무시) */
function parenBody(text: string, open: number): string | null {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  return null;
}

/** 괄호·따옴표 밖의 쉼표로 나눈다 */
function splitTopLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(body.slice(start).trim());
  return parts.filter(Boolean);
}

const FK_CLAUSE = new RegExp(
  String.raw`FOREIGN\s+KEY\s*(?:${IDENT}\s*)?\(([^)]*)\)\s*REFERENCES\s+(${IDENT})\s*\(`,
  "gi",
);
const INLINE_REF = new RegExp(String.raw`\bREFERENCES\s+(${IDENT})\s*\(`, "i");
const CONSTRAINT_START = /^(PRIMARY|KEY|INDEX|UNIQUE|CONSTRAINT|FOREIGN|FULLTEXT|SPATIAL|CHECK)\b/i;
const CREATE_TABLE = new RegExp(
  String.raw`^CREATE\s+(?:TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(${IDENT})`,
  "i",
);
const ALTER_TABLE = new RegExp(
  String.raw`^ALTER\s+(?:ONLINE\s+|IGNORE\s+)*TABLE\s+(${IDENT})`,
  "i",
);
const CREATE_INDEX = new RegExp(
  String.raw`^CREATE\s+(?:UNIQUE\s+|FULLTEXT\s+|SPATIAL\s+)?INDEX\s+${IDENT}\s+ON\s+(${IDENT})`,
  "i",
);

function foreignKeys(child: string, text: string): ForeignKey[] {
  return [...text.matchAll(FK_CLAUSE)].map((m) => ({
    child,
    columns: nameList(m[1] ?? ""),
    parent: bareName(m[2] ?? ""),
  }));
}

/** 따옴표·괄호 안을 `_`로 덮는다 (길이는 그대로). 키워드를 찾을 때 값 속 글자에 속지 않게 */
function maskNested(text: string): string {
  let out = "";
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      out += "_";
      if (ch === "\\" && quote !== "`") {
        if (i + 1 < text.length) out += "_";
        i += 1;
      } else if (ch === quote) {
        if (text[i + 1] === quote) {
          out += "_";
          i += 1;
        } else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      out += "_";
    } else if (ch === "(") {
      depth += 1;
      out += depth === 1 ? "(" : "_";
    } else if (ch === ")") {
      out += depth === 1 ? ")" : "_";
      depth -= 1;
    } else out += depth > 0 ? "_" : ch;
  }
  return out;
}

/** `start`에서 시작하는 따옴표 문자열을 풀어 돌려준다 */
function readQuoted(text: string, start: number): { value: string; end: number } | null {
  const quote = text[start];
  if (quote !== "'" && quote !== '"') return null;
  let value = "";
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\\") {
      const next = text[i + 1] ?? "";
      value += next === "n" ? "\n" : next === "t" ? "\t" : next;
      i += 1;
    } else if (ch === quote) {
      if (text[i + 1] === quote) {
        value += quote;
        i += 1;
      } else return { value, end: i + 1 };
    } else value += ch;
  }
  return null;
}

/** 컬럼 정의에서 타입 뒤에 오는 말들 */
const COLUMN_ATTR =
  /\s(?:NOT|NULL|DEFAULT|AUTO_INCREMENT|COMMENT|PRIMARY|UNIQUE|KEY|REFERENCES|CHARACTER|CHARSET|COLLATE|GENERATED|AS|CHECK|CONSTRAINT|ON|INVISIBLE|VISIBLE|SRID|STORAGE|COLUMN_FORMAT)\b/i;

function parseColumnDef(name: string, rest: string): SqlColumn {
  const masked = maskNested(rest);
  const typeEnd = masked.search(COLUMN_ATTR);
  const type = (typeEnd === -1 ? rest : rest.slice(0, typeEnd)).trim();
  const column: SqlColumn = {
    name,
    type,
    notNull: /\bNOT\s+NULL\b/i.test(masked) || /\bPRIMARY\s+KEY\b/i.test(masked),
    autoIncrement: /\bAUTO_INCREMENT\b/i.test(masked),
  };
  const comment = /\bCOMMENT\s+/i.exec(masked);
  if (comment) {
    const text = readQuoted(rest, comment.index + comment[0].length)?.value.trim();
    if (text) column.comment = text;
  }
  const def = /\bDEFAULT\s+/i.exec(masked);
  if (def) {
    const from = def.index + def[0].length;
    const quoted = readQuoted(rest, from);
    if (quoted) column.default = rest.slice(from, quoted.end);
    else {
      const m = /^(?:\w+\s*\([^)]*\)|\([^)]*\)|[^\s,]+)/.exec(masked.slice(from));
      if (m) column.default = rest.slice(from, from + m[0].length);
    }
  }
  return column;
}

/** CREATE TABLE (...) 뒤 테이블 옵션의 COMMENT */
function tableComment(tail: string): string | undefined {
  const m = /\bCOMMENT\s*=?\s*/i.exec(maskNested(tail));
  if (!m) return undefined;
  return readQuoted(tail, m.index + m[0].length)?.value.trim() || undefined;
}

function parseCreateTable(statement: string, name: string): CreateTable | null {
  const open = statement.indexOf("(");
  if (open === -1) return null;
  const body = parenBody(statement, open);
  if (body === null) return null;
  const columns: string[] = [];
  const defs: SqlColumn[] = [];
  const fks: ForeignKey[] = [];
  const pk: string[] = [];
  for (const item of splitTopLevel(body)) {
    if (CONSTRAINT_START.test(item)) {
      fks.push(...foreignKeys(name, item));
      const key = /\bPRIMARY\s+KEY\s*\(([^)]*)\)/i.exec(item);
      if (key) pk.push(...nameList(key[1] ?? ""));
      continue;
    }
    const raw = item.match(new RegExp(`^${IDENT}`))?.[0] ?? "";
    const column = bareName(raw);
    if (!column) continue;
    columns.push(column);
    defs.push(parseColumnDef(column, item.slice(raw.length)));
    const ref = item.match(INLINE_REF);
    if (ref) fks.push({ child: name, columns: [column], parent: bareName(ref[1] ?? "") });
  }
  for (const def of defs) if (pk.some((p) => sameName(p, def.name))) def.notNull = true;
  const tail = statement.slice(open + body.length + 2);
  return { name, statement, columns, defs, comment: tableComment(tail), fks };
}

/** 타입 비교용: 대소문자·공백 차이는 무시한다 */
function normalType(type: string): string {
  return type
    .toUpperCase()
    .replace(/\s+/g, " ")
    .replace(/\s*([(),])\s*/g, "$1")
    .trim();
}

/** 기본값 비교용. 따옴표 안은 그대로, 밖은 대소문자와 `()`를 무시한다. NULL은 없는 것과 같다 */
export function normalDefault(value: string | undefined): string | undefined {
  const v = value?.trim();
  if (!v || /^NULL$/i.test(v)) return undefined;
  if (/^['"]/.test(v)) return v;
  return v.toUpperCase().replace(/\(\s*\)$/, "");
}

/** 원문 컬럼 값이 다이어그램 컬럼과 다른지. 원문에 코멘트가 없으면 코멘트는 비교하지 않는다 */
function columnDiffers(def: SqlColumn, col: Column): boolean {
  if (def.type && normalType(def.type) !== normalType(col.type)) return true;
  const notNull = !!col.pk || col.nullable === false;
  if (def.notNull !== notNull) return true;
  if (normalDefault(def.default) !== normalDefault(col.default)) return true;
  if (def.autoIncrement !== !!col.autoIncrement) return true;
  return def.comment !== undefined && def.comment !== commentOf(col);
}

function sameColumns(a: string[], b: string[]): boolean {
  const norm = (list: string[]) =>
    list
      .map((s) => s.toLowerCase())
      .sort()
      .join(",");
  return norm(a) === norm(b);
}

/** 다이어그램에 이 FK에 해당하는 관계가 이미 있는지 */
function hasRelationship(doc: ErdDocument, fk: ForeignKey): boolean {
  return doc.relationships.some(
    (r) =>
      sameName(r.from.table, fk.child) &&
      sameName(r.to.table, fk.parent) &&
      sameColumns(r.from.columns, fk.columns),
  );
}

const unchanged = { newColumns: [], changedColumns: [], commentChanged: false };

function planSql(sql: string, doc: ErdDocument): ImportPlan {
  const statements = splitSqlStatements(sql);
  const creates: CreateTable[] = [];
  /** ALTER TABLE · CREATE INDEX: 대상 테이블과 문장 */
  const extras: { target: string; statement: string; fks: ForeignKey[] }[] = [];

  for (const statement of statements) {
    const create = statement.match(CREATE_TABLE);
    if (create) {
      const parsed = parseCreateTable(statement, bareName(create[1] ?? ""));
      // 읽지 못한 CREATE TABLE이 있으면 거르지 않는다 (빠뜨리거나 잘못 지우지 않게)
      if (!parsed) return { text: sql, tables: [], understood: false };
      if (!creates.some((c) => sameName(c.name, parsed.name))) creates.push(parsed);
      continue;
    }
    const alter = statement.match(ALTER_TABLE) ?? statement.match(CREATE_INDEX);
    if (alter) {
      const target = bareName(alter[1] ?? "");
      extras.push({ target, statement, fks: foreignKeys(target, statement) });
    }
    // 그 밖의 문장(INSERT, SET, USE, DROP …)은 구조와 무관하므로 보내지 않는다
  }
  if (creates.length === 0) return { text: sql, tables: [], understood: false };

  const tables: PlannedTable[] = creates.map((create) => {
    const fks = [
      ...create.fks,
      ...extras.filter((e) => sameName(e.target, create.name)).flatMap((e) => e.fks),
    ];
    const known = {
      columns: create.columns,
      fks: fks.map((fk) => ({ columns: fk.columns, parent: fk.parent })),
    };
    const existing = findTable(doc, create.name);
    if (!existing) return { name: create.name, status: "new", ...unchanged, ...known };
    const newColumns = create.columns.filter(
      (c) => !existing.columns.some((col) => sameName(col.name, c)),
    );
    const changedColumns = create.defs
      .filter((def) => {
        const col = existing.columns.find((c) => sameName(c.name, def.name));
        return !!col && columnDiffers(def, col);
      })
      .map((def) => def.name);
    const commentChanged = create.comment !== undefined && create.comment !== commentOf(existing);
    const missingFk = fks.some((fk) => !hasRelationship(doc, fk));
    const changed =
      newColumns.length > 0 || changedColumns.length > 0 || commentChanged || missingFk;
    return {
      name: create.name,
      status: changed ? "changed" : "same",
      newColumns,
      changedColumns,
      commentChanged,
      ...known,
    };
  });

  const sent = (name: string) =>
    tables.some((t) => t.status !== "same" && sameName(t.name, name)) ||
    // CREATE 없이 ALTER만 있는 테이블은 판단하지 않고 그대로 보낸다
    !creates.some((c) => sameName(c.name, name));
  const kept = [
    ...creates.filter((c) => sent(c.name)).map((c) => c.statement),
    ...extras.filter((e) => sent(e.target)).map((e) => e.statement),
  ];
  return { text: kept.map((s) => `${s};`).join("\n\n"), tables, understood: true };
}

// ───────────────────────── JSON ─────────────────────────

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };

const COLUMN_KEYS = ["columns", "fields", "attributes"];
const NAME_KEYS = ["name", "table", "tableName", "table_name", "title", "id"];
const COLUMN_NAME_KEYS = [
  "name",
  "column",
  "columnName",
  "column_name",
  "field",
  "fieldName",
  "id",
];

function isObject(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 컬럼 목록(`columns`/`fields`/`attributes`, 객체를 담은 것)이 있으면 테이블로 본다 */
function columnsOf(obj: JsonObject): string[] | null {
  for (const key of COLUMN_KEYS) {
    const v = obj[key];
    if (Array.isArray(v) && v.some(isObject)) {
      return v.filter(isObject).map((c) => stringField(c, COLUMN_NAME_KEYS) ?? "");
    }
    if (isObject(v) && Object.values(v).some(isObject)) return Object.keys(v);
  }
  return null;
}

function stringField(obj: JsonObject, keys: string[]): string | null {
  for (const key of keys) {
    const v = obj[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

type JsonTable = { name: string | null; columns: string[]; obj: JsonObject };

/** 테이블로 보이는 객체를 찾는다. 이름은 name 류 필드, 없으면 객체를 담은 키 */
function findJsonTables(value: JsonValue, key: string | null, out: JsonTable[]) {
  if (Array.isArray(value)) {
    for (const item of value) findJsonTables(item, null, out);
    return;
  }
  if (!isObject(value)) return;
  const columns = columnsOf(value);
  if (columns) {
    out.push({ name: stringField(value, NAME_KEYS) ?? key, columns, obj: value });
    return; // 테이블 안의 컬럼 객체는 더 보지 않는다
  }
  for (const [k, v] of Object.entries(value)) findJsonTables(v, k, out);
}

/** 걸러 낸 테이블 객체를 원문 구조에서 뺀다 */
function withoutTables(value: JsonValue, drop: Set<JsonObject>): JsonValue | undefined {
  if (Array.isArray(value)) {
    return value
      .filter((v) => !(isObject(v) && drop.has(v)))
      .map((v) => withoutTables(v, drop))
      .filter((v): v is JsonValue => v !== undefined);
  }
  if (!isObject(value)) return value;
  if (drop.has(value)) return undefined;
  const out: JsonObject = {};
  for (const [k, v] of Object.entries(value)) {
    const kept = withoutTables(v, drop);
    if (kept !== undefined) out[k] = kept;
  }
  return out;
}

function normalText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, "");
}

/** 코멘트·설명·논리명으로 보이는 키 */
const COMMENT_KEY = /comment|desc|remark|logical|label|caption|display|korean|alias/i;

/** 객체 안에서 코멘트 성격의 키에 든 문자열 값 */
function commentsIn(value: JsonValue, key: string | null = null): string[] {
  if (typeof value === "string") return key && COMMENT_KEY.test(key) && value.trim() ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((v) => commentsIn(v, key));
  if (isObject(value)) return Object.entries(value).flatMap(([k, v]) => commentsIn(v, k));
  return [];
}

/** 테이블에 이미 있는 이름·논리명·코멘트 */
function knownTexts(table: Table): Set<string> {
  const texts: (string | null | undefined)[] = [
    table.name,
    table.logicalName,
    table.comment,
    commentOf(table),
  ];
  for (const col of table.columns) {
    texts.push(col.name, col.logicalName, col.comment, commentOf(col));
  }
  return new Set(texts.filter((s): s is string => !!s).map(normalText));
}

function mentions(obj: JsonObject, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\w])${escaped}([^\\w]|$)`, "i").test(JSON.stringify(obj));
}

function planJson(text: string, doc: ErdDocument): ImportPlan {
  let root: JsonValue;
  try {
    root = JSON.parse(text) as JsonValue;
  } catch {
    return { text, tables: [], understood: false };
  }
  const found: JsonTable[] = [];
  findJsonTables(root, null, found);
  if (found.length === 0 || found.some((t) => !t.name)) {
    return { text, tables: [], understood: false };
  }

  const tables: PlannedTable[] = found.map((t) => {
    const known = { columns: t.columns.every(Boolean) ? t.columns : null, fks: null };
    const existing = findTable(doc, t.name!);
    if (!existing) return { name: t.name!, status: "new", ...unchanged, ...known };
    const newColumns = t.columns.filter(
      (c) => c && !existing.columns.some((col) => sameName(col.name, c)),
    );
    // 참조 형식은 원문마다 달라 알 수 없으므로, 다른 테이블 이름이 나오는데
    // 그 테이블과의 관계가 다이어그램에 없으면 바뀐 것으로 본다
    const unlinked = found.some(
      (other) =>
        other !== t &&
        mentions(t.obj, other.name!) &&
        !doc.relationships.some(
          (r) =>
            (sameName(r.from.table, t.name!) && sameName(r.to.table, other.name!)) ||
            (sameName(r.to.table, t.name!) && sameName(r.from.table, other.name!)),
        ),
    );
    // 형식을 모르므로, 코멘트 성격의 값 중 다이어그램에 없는 글이 있으면 바뀐 것으로 본다
    const texts = knownTexts(existing);
    const edited = commentsIn(t.obj).some((s) => !texts.has(normalText(s)));
    return {
      name: t.name!,
      status: newColumns.length > 0 || unlinked || edited ? "changed" : "same",
      newColumns,
      changedColumns: [],
      commentChanged: false,
      ...known,
    };
  });

  const drop = new Set(found.filter((_, i) => tables[i]!.status === "same").map((t) => t.obj));
  const filtered = withoutTables(root, drop) ?? {};
  return { text: JSON.stringify(filtered), tables, understood: true };
}

/** 이번에 보내지 않는(이미 있는) 다이어그램 테이블: 에이전트에 이름만 알려 관계를 이을 수 있게 한다 */
export function existingTablesFor(plan: ImportPlan, doc: ErdDocument) {
  return doc.tables
    .filter((t) => !plan.tables.some((p) => p.status !== "same" && sameName(p.name, t.name)))
    .map((t) => ({ name: t.name, columns: t.columns.map((c) => c.name) }));
}
