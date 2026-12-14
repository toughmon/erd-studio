import type { ErdDocument } from "../bindings/ErdDocument";
import type { Column } from "../bindings/Column";
import type { Relationship } from "../bindings/Relationship";
import type { Table } from "../bindings/Table";
import { findTable, sameName } from "./barker";
import { deleteColumn, deleteTable } from "./edit";
import type { ImportPlan } from "./importPlan";
import { cardWidth } from "./cardSize";
import { commentOf } from "./ddl";
import { normalDefault } from "./importPlan";
import { autoLayout, DEFAULT_ASPECT } from "./layout";

export type MergeSummary = {
  addedTables: string[];
  /** 기존 테이블에 덧붙인 컬럼 수 */
  addedColumns: number;
  /** 컬럼이 늘어난 기존 테이블 */
  extendedTables: string[];
  addedRelationships: number;
  /** 원문에 맞춰 값(타입·NULL·기본값·코멘트 등)을 고친 기존 컬럼 수 */
  updatedColumns: number;
  /** 값을 고친 기존 테이블 (테이블 코멘트나 컬럼) */
  updatedTables: string[];
};

/** 가져온 결과 중 기존 값을 고칠 항목. JSON은 형식을 몰라 NULL·기본값이 빠질 수 있어 코멘트만 맞춘다 */
export type SyncScope = "all" | "comments";

/** 논리명·코멘트를 가져온 쪽 값으로 (원문에 코멘트가 없으면 기존 값을 지우지 않는다) */
function syncComment<T extends { logicalName?: string; comment?: string }>(
  existing: T,
  incoming: { logicalName?: string; comment?: string },
): T | null {
  const text = commentOf(incoming);
  if (text === null || text === commentOf(existing)) return null;
  const next = { ...existing };
  delete next.logicalName;
  delete next.comment;
  if (incoming.logicalName?.trim()) next.logicalName = incoming.logicalName;
  if (incoming.comment?.trim()) next.comment = incoming.comment;
  return next;
}

const sameType = (a: string, b: string) =>
  a.toUpperCase().replace(/\s+/g, "") === b.toUpperCase().replace(/\s+/g, "");

/** 기존 컬럼을 원문 값에 맞춘다. 바뀐 것이 없으면 null */
function syncColumn(existing: Column, incoming: Column, scope: SyncScope): Column | null {
  let next: Column = syncComment(existing, incoming) ?? existing;
  if (scope === "all") {
    const patch: Partial<Column> = {};
    if (incoming.type.trim() && !sameType(incoming.type, existing.type)) patch.type = incoming.type;
    const notNull = (c: Column) => !!c.pk || c.nullable === false;
    if (notNull(incoming) !== notNull(existing)) patch.nullable = !notNull(incoming);
    if (!!incoming.autoIncrement !== !!existing.autoIncrement) {
      patch.autoIncrement = !!incoming.autoIncrement;
    }
    if (Object.keys(patch).length > 0) next = { ...next, ...patch };
    if (normalDefault(incoming.default) !== normalDefault(existing.default)) {
      next = { ...next };
      if (normalDefault(incoming.default) === undefined) delete next.default;
      else next.default = incoming.default;
    }
  }
  return next === existing ? null : next;
}

/** 새 테이블을 기존 그림 오른쪽에 둘 때의 간격 */
const MERGE_GAP = 160;

function sameColumns(a: string[], b: string[]): boolean {
  const norm = (list: string[]) =>
    list
      .map((s) => s.toLowerCase())
      .sort()
      .join(",");
  return norm(a) === norm(b);
}

function sameRelationship(a: Relationship, b: Relationship): boolean {
  return (
    sameName(a.from.table, b.from.table) &&
    sameName(a.to.table, b.to.table) &&
    sameColumns(a.from.columns, b.from.columns)
  );
}

/** 관계 끝의 테이블·컬럼 이름을 다이어그램에 있는 이름(대소문자)으로 맞춘다 */
function canonicalEnd(doc: ErdDocument, end: Relationship["from"]): Relationship["from"] | null {
  const table = findTable(doc, end.table);
  if (!table) return null;
  const columns = end.columns.map((c) => table.columns.find((col) => sameName(col.name, c))?.name);
  if (columns.some((c) => c === undefined)) return null;
  return { table: table.name, columns: columns as string[] };
}

/**
 * 가져온 결과를 기존 다이어그램에 합친다.
 * - 없던 테이블은 통째로 더하고, 기존 그림 오른쪽에 자동 배치한다
 * - 있던 테이블에는 없던 컬럼·인덱스를 덧붙이고, 있던 컬럼의 값(타입·NULL·기본값·자동 증가·
 *   논리명·코멘트)과 테이블 논리명·코멘트는 원문에 맞춘다. 원문에 코멘트가 없으면 기존 것을 둔다
 * - 없던 관계만 더한다. 기존 관계의 선 경로와 테이블 위치·색·카드 폭은 그대로
 */
export function mergeImported(
  current: ErdDocument,
  imported: ErdDocument,
  aspect = DEFAULT_ASPECT,
  scope: SyncScope = "all",
): { document: ErdDocument; summary: MergeSummary } {
  const summary: MergeSummary = {
    addedTables: [],
    addedColumns: 0,
    extendedTables: [],
    addedRelationships: 0,
    updatedColumns: 0,
    updatedTables: [],
  };
  const tables: Table[] = current.tables.map((t) => ({ ...t }));
  const newTables: Table[] = [];

  for (const incoming of imported.tables) {
    const index = tables.findIndex((t) => sameName(t.name, incoming.name));
    if (index === -1) {
      // 에이전트 결과에는 색·선 경로가 없다 (Rust가 지운다)
      tables.push(incoming);
      newTables.push(incoming);
      summary.addedTables.push(incoming.name);
      continue;
    }
    let existing = tables[index]!;
    // 있던 컬럼·테이블의 값은 원문에 맞춘다
    let updated = false;
    const synced = existing.columns.map((col) => {
      const match = incoming.columns.find((c) => sameName(c.name, col.name));
      const next = match ? syncColumn(col, match, scope) : null;
      if (!next) return col;
      summary.updatedColumns += 1;
      updated = true;
      return next;
    });
    const tableComment = syncComment(existing, incoming);
    if (updated || tableComment) {
      existing = { ...(tableComment ?? existing), columns: synced };
      tables[index] = existing;
      summary.updatedTables.push(existing.name);
    }
    const columns = incoming.columns.filter(
      (c) => !existing.columns.some((col) => sameName(col.name, c.name)),
    );
    const allColumns = [...existing.columns, ...columns];
    const indexes = (incoming.indexes ?? []).filter(
      (ix) =>
        !(existing.indexes ?? []).some((old) => sameName(old.name, ix.name)) &&
        ix.columns.every((c) => allColumns.some((col) => sameName(col.name, c))),
    );
    if (columns.length === 0 && indexes.length === 0) continue;
    tables[index] = {
      ...existing,
      columns: allColumns,
      ...(indexes.length > 0 ? { indexes: [...(existing.indexes ?? []), ...indexes] } : {}),
    };
    if (columns.length > 0) {
      summary.addedColumns += columns.length;
      summary.extendedTables.push(existing.name);
    }
  }

  const merged: ErdDocument = { ...current, tables };
  const relationships = [...current.relationships];
  for (const rel of imported.relationships) {
    const from = canonicalEnd(merged, rel.from);
    const to = canonicalEnd(merged, rel.to);
    if (!from || !to) continue;
    const candidate: Relationship = { ...rel, from, to };
    if (relationships.some((r) => sameRelationship(r, candidate))) continue;
    relationships.push(candidate);
    summary.addedRelationships += 1;
  }

  return {
    document: {
      ...merged,
      relationships,
      layout: { ...current.layout, ...placeNewTables(current, newTables, relationships, aspect) },
    },
    summary,
  };
}

/** 새 테이블끼리 자동 배치한 뒤, 기존 그림의 오른쪽(위쪽 맞춤)에 붙인다 */
function placeNewTables(
  current: ErdDocument,
  newTables: Table[],
  relationships: Relationship[],
  aspect: number,
) {
  if (newTables.length === 0) return {};
  const isNew = (name: string) => newTables.some((t) => sameName(t.name, name));
  const local = autoLayout(
    {
      ...current,
      tables: newTables,
      relationships: relationships.filter((r) => isNew(r.from.table) && isNew(r.to.table)),
      layout: {},
    },
    aspect,
  );
  const placed = current.tables
    .map((t) => ({ table: t, p: current.layout?.[t.name] }))
    .filter((e): e is { table: Table; p: { x: number; y: number } } => !!e.p);
  if (placed.length === 0) return local;
  const right = Math.max(...placed.map((e) => e.p.x + cardWidth(current, e.table)));
  const top = Math.min(...placed.map((e) => e.p.y));
  const shifted: Record<string, { x: number; y: number }> = {};
  for (const [name, p] of Object.entries(local)) {
    shifted[name] = { x: Math.round(right + MERGE_GAP + p.x), y: Math.round(top + p.y) };
  }
  return shifted;
}

// ───────────── 원문에 없는 것 지우기 ─────────────

export type Removals = {
  /** 원문에 없는 테이블 */
  tables: string[];
  /** 원문의 테이블 정의에 없는 컬럼 (테이블은 남는다) */
  columns: { table: string; column: string }[];
  /** 지울 관계: 원문에 FK가 없거나, 지우는 테이블·컬럼에 걸린 것 */
  relationships: Relationship[];
};

export function isEmptyRemovals(r: Removals): boolean {
  return r.tables.length === 0 && r.columns.length === 0 && r.relationships.length === 0;
}

/**
 * 원문을 기준으로 다이어그램에서 지울 것을 고른다.
 * `imported`(에이전트 결과)가 있으면, FK를 직접 읽지 못한 원문(JSON)에서 보낸 테이블의 관계도 결과와 맞춘다.
 * 원문을 읽지 못했으면(`plan.understood`가 아니면) 아무것도 지우지 않는다.
 */
export function removalsFor(doc: ErdDocument, plan: ImportPlan, imported?: ErdDocument): Removals {
  const none: Removals = { tables: [], columns: [], relationships: [] };
  if (!plan.understood) return none;
  const planned = (name: string) => plan.tables.find((t) => sameName(t.name, name));

  const tables = doc.tables.filter((t) => !planned(t.name)).map((t) => t.name);
  const columns: Removals["columns"] = [];
  for (const table of doc.tables) {
    const p = planned(table.name);
    if (!p?.columns) continue;
    for (const col of table.columns) {
      if (!p.columns.some((c) => sameName(c, col.name))) {
        columns.push({ table: table.name, column: col.name });
      }
    }
  }

  const removedTable = (name: string) => tables.some((t) => sameName(t, name));
  const removedColumn = (end: Relationship["from"]) =>
    end.columns.some((c) =>
      columns.some((rc) => sameName(rc.table, end.table) && sameName(rc.column, c)),
    );
  const inImported = (rel: Relationship) =>
    !!imported?.relationships.some((r) => sameRelationship(r, rel));
  const relationships = doc.relationships.filter((rel) => {
    if (removedTable(rel.from.table) || removedTable(rel.to.table)) return true;
    if (removedColumn(rel.from) || removedColumn(rel.to)) return true;
    if (inImported(rel)) return false;
    const child = planned(rel.from.table);
    if (!child) return false;
    if (child.fks) {
      // SQL: 원문에 같은 FK가 없으면 지운다
      return !child.fks.some(
        (fk) => sameName(fk.parent, rel.to.table) && sameColumns(fk.columns, rel.from.columns),
      );
    }
    // JSON: 보낸 테이블은 결과에 있는 관계만 남긴다. 보내지 않은 테이블은 알 수 없어 둔다
    return !!imported && child.status !== "same";
  });

  return { tables, columns, relationships };
}

/** 고른 것을 지운다. 지운 테이블의 좌표, 지운 컬럼이 든 인덱스도 함께 정리한다 */
export function applyRemovals(doc: ErdDocument, removals: Removals): ErdDocument {
  let next: ErdDocument = {
    ...doc,
    relationships: doc.relationships.filter(
      (rel) => !removals.relationships.some((r) => sameRelationship(r, rel)),
    ),
  };
  for (const { table, column } of removals.columns) {
    const t = findTable(next, table);
    const index = t?.columns.findIndex((c) => sameName(c.name, column)) ?? -1;
    if (!t || index < 0) continue;
    const result = deleteColumn(next, t.name, index);
    if (result.ok) next = result.doc;
  }
  for (const name of removals.tables) {
    const t = findTable(next, name);
    if (t) next = deleteTable(next, t.name);
  }
  return next;
}
