/**
 * 문서 편집 동작. 모두 순수 함수이며 새 문서를 돌려준다 (되돌리기 기록은 스토어가 맡는다).
 * 실패하면 { error }로 이유를 돌려준다.
 */
import type { Cardinality } from "../bindings/Cardinality";
import type { Column } from "../bindings/Column";
import type { AnchorSide } from "../bindings/AnchorSide";
import type { EdgeAnchor } from "../bindings/EdgeAnchor";
import type { EdgeRoute } from "../bindings/EdgeRoute";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Index } from "../bindings/Index";
import type { Note } from "../bindings/Note";
import type { Optionality } from "../bindings/Optionality";
import type { Position } from "../bindings/Position";
import type { ReferentialAction } from "../bindings/ReferentialAction";
import type { Relationship } from "../bindings/Relationship";
import type { Table } from "../bindings/Table";
import { tr } from "../i18n";
import { findTable, isNotNull, sameName } from "./barker";

export type EditResult<T = object> =
  ({ ok: true; doc: ErdDocument } & T) | { ok: false; error: string };

const ok = <T extends object>(doc: ErdDocument, extra?: T) =>
  ({ ok: true, doc, ...extra }) as { ok: true; doc: ErdDocument } & T;
const fail = (error: string) => ({ ok: false, error }) as const;

function mapTable(doc: ErdDocument, name: string, fn: (t: Table) => Table): ErdDocument {
  return { ...doc, tables: doc.tables.map((t) => (t.name === name ? fn(t) : t)) };
}

/** 선택 속성은 빈 값이면 지운다 */
function compact<T extends object>(obj: T): T {
  const out = { ...obj } as Record<string, unknown>;
  for (const [k, v] of Object.entries(out)) {
    if (v === undefined || v === "" || v === false) {
      // nullable은 false가 의미 있는 값이다
      if (k !== "nullable") delete out[k];
    }
  }
  return out as T;
}

function uniqueName(base: string, taken: string[]): string {
  let name = base;
  let n = 2;
  while (taken.some((t) => sameName(t, name))) name = `${base}_${n++}`;
  return name;
}

// ───────────── 테이블 ─────────────

export function addTable(doc: ErdDocument, position: Position): EditResult<{ name: string }> {
  const name = uniqueName(
    `table_${doc.tables.length + 1}`,
    doc.tables.map((t) => t.name),
  );
  // 같은 자리에 연달아 추가하면 카드가 완전히 겹치므로 빈 자리가 나올 때까지 비켜 놓는다
  const taken = Object.values(doc.layout ?? {});
  const at = { ...position };
  while (taken.some((p) => Math.abs(p.x - at.x) < 8 && Math.abs(p.y - at.y) < 8)) {
    at.x += 32;
    at.y += 32;
  }
  const table: Table = {
    name,
    logicalName: tr().edit.newTable,
    columns: [
      { name: "id", type: "BIGINT UNSIGNED", pk: true, nullable: false, autoIncrement: true },
    ],
  };
  return ok(
    { ...doc, tables: [...doc.tables, table], layout: { ...doc.layout, [name]: at } },
    { name },
  );
}

/** `width: undefined`는 끌어 정한 폭을 지우고 내용에 맞춘다 */
export type TablePatch = Partial<Pick<Table, "logicalName" | "comment" | "color" | "width">>;

export function updateTable(doc: ErdDocument, name: string, patch: TablePatch): ErdDocument {
  return mapTable(doc, name, (t) => compact({ ...t, ...patch }));
}

export function renameTable(doc: ErdDocument, from: string, to: string): EditResult {
  const next = to.trim();
  if (!next) return fail(tr().edit.physicalEmpty);
  if (next === from) return ok(doc);
  if (doc.tables.some((t) => t.name !== from && sameName(t.name, next))) {
    return fail(tr().edit.tableExists(next));
  }
  const renameEnd = <T extends { table: string }>(end: T): T =>
    sameName(end.table, from) ? { ...end, table: next } : end;
  const layout = { ...doc.layout };
  if (layout[from]) {
    layout[next] = layout[from];
    delete layout[from];
  }
  return ok({
    ...doc,
    tables: doc.tables.map((t) => (t.name === from ? { ...t, name: next } : t)),
    relationships: doc.relationships.map((r) => ({
      ...r,
      from: renameEnd(r.from),
      to: renameEnd(r.to),
    })),
    layout,
  });
}

/** 테이블과 그 테이블에 걸린 관계를 지운다 (다른 테이블의 FK 컬럼은 남긴다) */
export function deleteTable(doc: ErdDocument, name: string): ErdDocument {
  const layout = { ...doc.layout };
  delete layout[name];
  return {
    ...doc,
    tables: doc.tables.filter((t) => t.name !== name),
    relationships: doc.relationships.filter(
      (r) => !sameName(r.from.table, name) && !sameName(r.to.table, name),
    ),
    layout,
  };
}

export function moveTable(doc: ErdDocument, name: string, position: Position): ErdDocument {
  return { ...doc, layout: { ...doc.layout, [name]: position } };
}

// ───────────── 컬럼 ─────────────

export function addColumn(doc: ErdDocument, tableName: string): EditResult<{ index: number }> {
  const table = doc.tables.find((t) => t.name === tableName);
  if (!table) return fail(tr().edit.tableNotFound(tableName));
  const name = uniqueName(
    `column_${table.columns.length + 1}`,
    table.columns.map((c) => c.name),
  );
  const column: Column = { name, type: "VARCHAR(255)", nullable: true };
  return ok(
    mapTable(doc, tableName, (t) => ({ ...t, columns: [...t.columns, column] })),
    { index: table.columns.length },
  );
}

export type ColumnPatch = Partial<Column>;

/**
 * 컬럼 속성 변경. 이름을 바꾸면 관계·인덱스도 함께 바꾼다.
 * PK로 지정하면 NOT NULL이 되고, AUTO_INCREMENT는 PK·UNIQUE 정수 컬럼에서만 의미가 있다.
 */
export function updateColumn(
  doc: ErdDocument,
  tableName: string,
  index: number,
  patch: ColumnPatch,
): EditResult {
  const table = doc.tables.find((t) => t.name === tableName);
  const column = table?.columns[index];
  if (!table || !column) return fail(tr().edit.columnNotFound);

  const next: Column = { ...column, ...patch };
  if (patch.name !== undefined) {
    next.name = patch.name.trim();
    if (!next.name) return fail(tr().edit.columnEmpty);
    if (table.columns.some((c, i) => i !== index && sameName(c.name, next.name))) {
      return fail(tr().edit.columnExists(next.name));
    }
  }
  if (patch.type !== undefined) {
    next.type = patch.type.trim();
    if (!next.type) return fail(tr().edit.typeEmpty);
  }
  if (next.pk) next.nullable = false;

  let result = mapTable(doc, tableName, (t) => ({
    ...t,
    columns: t.columns.map((c, i) => (i === index ? compact(next) : c)),
  }));

  const oldName = column.name;
  if (next.name !== oldName) {
    const rename = (cols: string[]) => cols.map((c) => (sameName(c, oldName) ? next.name : c));
    result = {
      ...result,
      tables: result.tables.map((t) =>
        t.name === tableName && t.indexes
          ? { ...t, indexes: t.indexes.map((ix) => ({ ...ix, columns: rename(ix.columns) })) }
          : t,
      ),
      relationships: result.relationships.map((r) => ({
        ...r,
        from: sameName(r.from.table, tableName)
          ? { ...r.from, columns: rename(r.from.columns) }
          : r.from,
        to: sameName(r.to.table, tableName) ? { ...r.to, columns: rename(r.to.columns) } : r.to,
      })),
    };
  }

  // 부모 쪽: PK에서 빼면 자식에게 옮겨 준 FK 컬럼도 뺀다 (UNIQUE로 남기면 참조는 그대로 둔다)
  if (column.pk && !next.pk && !next.unique) {
    const removed = unmigratePk(result, tableName, next.name);
    if (!removed.ok) return removed;
    result = removed.doc;
  }
  // 부모 쪽: 키 타입을 바꾸면 참조하는 FK 컬럼도 같은 타입으로 (식별 관계로 이어진 손자까지)
  if (next.type !== column.type) {
    result = propagateType(result, tableName, next.name, next.type);
  }
  // 부모 쪽: PK에 컬럼을 더하면 자식들에게 FK 컬럼을 옮겨 준다
  if (!column.pk && next.pk) {
    const oldPk = table.columns.filter((c) => c.pk).map((c) => c.name);
    result = migrateNewPk(result, tableName, compact(next), oldPk);
  }
  // 자식 쪽: FK 컬럼의 NULL·PK가 바뀌면 관계의 선택성·식별 여부를 맞춘다
  if (column.pk !== next.pk || column.nullable !== next.nullable || next.name !== oldName) {
    const synced = syncChildRelationships(result, tableName);
    if (!synced.ok) return synced;
    result = synced.doc;
  }
  return ok(result);
}

/** 이 테이블의 컬럼을 참조하는(이 테이블이 부모인) 관계 */
function referencingRelationships(
  doc: ErdDocument,
  tableName: string,
  columnName: string,
): Relationship[] {
  return doc.relationships.filter(
    (r) => sameName(r.to.table, tableName) && r.to.columns.some((c) => sameName(c, columnName)),
  );
}

function setColumn(doc: ErdDocument, tableName: string, column: Column, next: Column) {
  return mapTable(doc, tableName, (t) => ({
    ...t,
    columns: t.columns.map((c) => (c === column ? next : c)),
  }));
}

/** 부모 키 컬럼의 타입을 그 키를 참조하는 FK 컬럼에 옮긴다 */
function propagateType(
  doc: ErdDocument,
  tableName: string,
  columnName: string,
  type: string,
  seen = new Set<string>(),
): ErdDocument {
  const key = `${tableName}.${columnName}`.toLowerCase();
  if (seen.has(key)) return doc;
  seen.add(key);
  let out = doc;
  for (const rel of referencingRelationships(doc, tableName, columnName)) {
    const pos = rel.to.columns.findIndex((c) => sameName(c, columnName));
    const fkName = rel.from.columns[pos];
    const child = findTable(out, rel.from.table);
    const fk = fkName ? child?.columns.find((c) => sameName(c.name, fkName)) : undefined;
    if (!child || !fk) continue;
    if (fk.type !== type) out = setColumn(out, child.name, fk, { ...fk, type });
    out = propagateType(out, child.name, fk.name, type, seen);
  }
  return out;
}

/**
 * 부모 PK에 컬럼이 더해졌을 때, 기존 PK 전체를 참조하던 관계마다 자식에 FK 컬럼을 더한다.
 * 식별 관계면 자식 PK도 늘어나므로 그 자식의 자식에게도 이어서 옮긴다
 */
function migrateNewPk(
  doc: ErdDocument,
  tableName: string,
  newPk: Column,
  oldPk: string[],
  depth = 0,
): ErdDocument {
  if (oldPk.length === 0 || depth > 32) return doc;
  const samePk = (cols: string[]) =>
    cols.length === oldPk.length && cols.every((c) => oldPk.some((p) => sameName(p, c)));
  let out = doc;
  for (let i = 0; i < out.relationships.length; i++) {
    const rel = out.relationships[i]!;
    if (!sameName(rel.to.table, tableName) || !samePk(rel.to.columns)) continue;
    const child = findTable(out, rel.from.table);
    if (!child) continue;
    const self = sameName(child.name, tableName);
    const fkNow = rel.from.columns.map((n) => child.columns.find((c) => sameName(c.name, n)));
    const mandatory = fkNow.every((c) => c && isNotNull(c));
    const identifying = !!rel.identifying && !self;
    const fk = compact<Column>({
      name: uniqueName(
        self ? `parent_${newPk.name}` : newPk.name,
        child.columns.map((c) => c.name),
      ),
      logicalName: newPk.logicalName,
      type: newPk.type,
      pk: identifying,
      nullable: !identifying && !mandatory,
    });
    const childOldPk = child.columns.filter((c) => c.pk).map((c) => c.name);
    const columns = [...child.columns];
    if (identifying) {
      const lastPk = columns.reduce((last, c, idx) => (c.pk ? idx : last), -1);
      columns.splice(lastPk + 1, 0, fk);
    } else {
      columns.push(fk);
    }
    out = mapTable(out, child.name, (t) => ({ ...t, columns }));
    out = {
      ...out,
      relationships: out.relationships.map((r, idx) =>
        idx === i
          ? {
              ...r,
              from: { ...r.from, columns: [...r.from.columns, fk.name] },
              to: { ...r.to, columns: [...r.to.columns, newPk.name] },
            }
          : r,
      ),
    };
    if (identifying) out = migrateNewPk(out, child.name, fk, childOldPk, depth + 1);
  }
  return out;
}

/**
 * 부모 PK에서 컬럼이 빠졌을 때, 그 컬럼을 참조하던 관계에서 짝을 빼고 자식의 FK 컬럼을 지운다.
 * 식별 관계로 자식 PK에도 들어가 있었다면 그 자식의 자식에게도 이어서 적용한다.
 * 관계에 남는 컬럼이 없어지면 거절한다
 */
function unmigratePk(
  doc: ErdDocument,
  tableName: string,
  columnName: string,
  depth = 0,
): EditResult {
  if (depth > 32) return ok(doc);
  const refs = referencingRelationships(doc, tableName, columnName);
  const single = refs.filter((r) => r.to.columns.length === 1);
  if (single.length > 0) {
    const children = single.map((r) => r.from.table).join(", ");
    return fail(tr().edit.pkReferenced(children));
  }
  let out = doc;
  for (const rel of refs) {
    const pos = rel.to.columns.findIndex((c) => sameName(c, columnName));
    const fkName = rel.from.columns[pos];
    out = {
      ...out,
      relationships: out.relationships.map((r) =>
        r === rel
          ? {
              ...r,
              from: { ...r.from, columns: r.from.columns.filter((_, i) => i !== pos) },
              to: { ...r.to, columns: r.to.columns.filter((_, i) => i !== pos) },
            }
          : r,
      ),
    };
    const child = findTable(out, rel.from.table);
    const fk = fkName ? child?.columns.find((c) => sameName(c.name, fkName)) : undefined;
    if (!child || !fk || sameName(child.name, tableName)) continue;
    // 다른 관계가 FK로 쓰고 있으면 컬럼은 남긴다
    const stillUsed = out.relationships.some(
      (r) => sameName(r.from.table, child.name) && r.from.columns.some((c) => sameName(c, fk.name)),
    );
    if (stillUsed) continue;
    if (fk.pk) {
      const deeper = unmigratePk(out, child.name, fk.name, depth + 1);
      if (!deeper.ok) return deeper;
      out = deeper.doc;
    }
    const index = findTable(out, child.name)!.columns.findIndex((c) => sameName(c.name, fk.name));
    const removed = deleteColumn(out, child.name, index);
    if (removed.ok) out = removed.doc;
  }
  return ok(out);
}

/**
 * 이 테이블이 자식인 관계를 FK 컬럼 상태에 맞춘다.
 * - FK 컬럼이 모두 PK면 식별 관계 (바커의 UID 바)
 * - FK 컬럼이 모두 NOT NULL이면 자식 쪽 필수
 * NOT NULL인데 SET NULL 동작이 걸려 있으면 거절한다
 */
function syncChildRelationships(doc: ErdDocument, tableName: string): EditResult {
  const child = findTable(doc, tableName);
  if (!child) return ok(doc);
  let changed = false;
  const relationships: Relationship[] = [];
  for (const rel of doc.relationships) {
    if (!sameName(rel.from.table, tableName)) {
      relationships.push(rel);
      continue;
    }
    const fks = rel.from.columns.map((n) => child.columns.find((c) => sameName(c.name, n)));
    if (fks.some((c) => !c)) {
      relationships.push(rel);
      continue;
    }
    const notNull = fks.every((c) => isNotNull(c!));
    if (notNull && (rel.onDelete === "SET NULL" || rel.onUpdate === "SET NULL")) {
      return fail(tr().edit.setNullNotNull(rel.to.table));
    }
    const identifying = !sameName(rel.from.table, rel.to.table) && fks.every((c) => c!.pk);
    const from = notNull ? "mandatory" : "optional";
    if (identifying === !!rel.identifying && (!rel.optionality || rel.optionality.from === from)) {
      relationships.push(rel);
      continue;
    }
    changed = true;
    relationships.push(
      compact({
        ...rel,
        identifying,
        optionality: rel.optionality ? { ...rel.optionality, from } : undefined,
      }),
    );
  }
  return ok(changed ? { ...doc, relationships } : doc);
}

/** 컬럼을 `to`번째 자리로 옮긴다 (사이의 컬럼은 한 칸씩 밀린다) */
export function moveColumn(
  doc: ErdDocument,
  tableName: string,
  index: number,
  to: number,
): EditResult<{ index: number }> {
  const table = doc.tables.find((t) => t.name === tableName);
  const count = table?.columns.length ?? 0;
  if (!table || index < 0 || index >= count || to < 0 || to >= count || to === index) {
    return fail(tr().edit.cannotMove);
  }
  const columns = [...table.columns];
  const [moved] = columns.splice(index, 1);
  columns.splice(to, 0, moved!);
  return ok(
    mapTable(doc, tableName, (t) => ({ ...t, columns })),
    { index: to },
  );
}

/** 컬럼을 지운다. 이 컬럼을 쓰는 관계는 함께 지우고, 인덱스에서도 뺀다 */
export function deleteColumn(
  doc: ErdDocument,
  tableName: string,
  index: number,
): EditResult<{ removedRelationships: number }> {
  const table = doc.tables.find((t) => t.name === tableName);
  const column = table?.columns[index];
  if (!table || !column) return fail(tr().edit.columnNotFound);
  const uses = (end: { table: string; columns: string[] }) =>
    sameName(end.table, tableName) && end.columns.some((c) => sameName(c, column.name));
  const relationships = doc.relationships.filter((r) => !uses(r.from) && !uses(r.to));
  const next = mapTable(doc, tableName, (t) => {
    const indexes = (t.indexes ?? [])
      .map((ix) => ({ ...ix, columns: ix.columns.filter((c) => !sameName(c, column.name)) }))
      .filter((ix) => ix.columns.length > 0);
    return compact({
      ...t,
      columns: t.columns.filter((_, i) => i !== index),
      indexes: indexes.length > 0 ? indexes : undefined,
    });
  });
  return ok(
    { ...next, relationships },
    { removedRelationships: doc.relationships.length - relationships.length },
  );
}

// ───────────── 인덱스 ─────────────

export type IndexPatch = { name?: string; columns?: string[]; unique?: boolean };

function setIndexes(t: Table, indexes: Index[]): Table {
  return compact({ ...t, indexes: indexes.length > 0 ? indexes : undefined });
}

/** 인덱스를 더한다. 처음 컬럼은 PK가 아닌 첫 컬럼(없으면 첫 컬럼) */
export function addIndex(doc: ErdDocument, tableName: string): EditResult<{ index: number }> {
  const table = doc.tables.find((t) => t.name === tableName);
  if (!table) return fail(tr().edit.tableNotFound(tableName));
  const first = table.columns.find((c) => !c.pk) ?? table.columns[0];
  if (!first) return fail(tr().edit.indexNeedsColumn);
  const indexes = table.indexes ?? [];
  const name = uniqueName(
    `idx_${table.name}_${first.name}`,
    doc.tables.flatMap((t) => (t.indexes ?? []).map((ix) => ix.name)),
  );
  const next = mapTable(doc, tableName, (t) =>
    setIndexes(t, [...indexes, { name, columns: [first.name] }]),
  );
  return ok(next, { index: indexes.length });
}

export function updateIndex(
  doc: ErdDocument,
  tableName: string,
  index: number,
  patch: IndexPatch,
): EditResult {
  const table = doc.tables.find((t) => t.name === tableName);
  const current = table?.indexes?.[index];
  if (!table || !current) return fail(tr().edit.indexNotFound);
  const next: Index = { ...current };
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) return fail(tr().edit.indexNameEmpty);
    const taken = (table.indexes ?? []).some((ix, i) => i !== index && sameName(ix.name, name));
    if (taken) return fail(tr().edit.indexExists(name));
    next.name = name;
  }
  if (patch.columns !== undefined) {
    if (patch.columns.length === 0) return fail(tr().edit.indexNeedsColumn);
    next.columns = patch.columns;
  }
  if (patch.unique !== undefined) next.unique = patch.unique;
  const indexes = (table.indexes ?? []).map((ix, i) => (i === index ? compact(next) : ix));
  return ok(mapTable(doc, tableName, (t) => setIndexes(t, indexes)));
}

export function deleteIndex(doc: ErdDocument, tableName: string, index: number): EditResult {
  const table = doc.tables.find((t) => t.name === tableName);
  if (!table?.indexes?.[index]) return fail(tr().edit.indexNotFound);
  const indexes = table.indexes.filter((_, i) => i !== index);
  return ok(mapTable(doc, tableName, (t) => setIndexes(t, indexes)));
}

// ───────────── 관계 ─────────────

export type RelationKind = { identifying: boolean; cardinality: Cardinality };

/**
 * 부모 → 자식 관계를 만든다. 부모의 PK 컬럼마다 자식에 FK 컬럼을 만든다.
 * 자식에 같은 이름·타입의 컬럼이 이미 있고 다른 FK로 쓰이지 않으면 그 컬럼을 쓴다.
 * 식별 관계면 FK 컬럼이 자식의 PK에 들어간다.
 */
export function connectTables(
  doc: ErdDocument,
  parentName: string,
  childName: string,
  kind: RelationKind,
): EditResult<{ index: number; sameParent: boolean; fkColumns: string[] }> {
  const parent = findTable(doc, parentName);
  const child = findTable(doc, childName);
  if (!parent || !child) return fail(tr().edit.tablesNotFound);
  const self = parent.name === child.name;
  if (self && kind.identifying) return fail(tr().edit.selfIdentifying);
  const pkColumns = parent.columns.filter((c) => c.pk);
  if (pkColumns.length === 0) {
    return fail(tr().edit.noPk(parent.name));
  }

  const usedAsFk = new Set(
    doc.relationships
      .filter((r) => sameName(r.from.table, child.name))
      .flatMap((r) => r.from.columns.map((c) => c.toLowerCase())),
  );
  const columns = [...child.columns];
  const added: Column[] = [];
  const fkNames: string[] = [];
  const oneToOne = kind.cardinality === "one-to-one" && !kind.identifying && pkColumns.length === 1;

  for (const pk of pkColumns) {
    const base = self
      ? `parent_${pk.name}`
      : sameName(pk.name, "id")
        ? `${parent.name}_id`
        : pk.name;
    const existingIndex = columns.findIndex((c) => sameName(c.name, base));
    const existing = columns[existingIndex];
    if (
      existing &&
      !self &&
      !usedAsFk.has(existing.name.toLowerCase()) &&
      existing.type.toUpperCase() === pk.type.toUpperCase()
    ) {
      if (kind.identifying) columns[existingIndex] = { ...existing, pk: true, nullable: false };
      fkNames.push(existing.name);
      continue;
    }
    const name = uniqueName(
      base,
      [...columns, ...added].map((c) => c.name),
    );
    added.push(
      compact<Column>({
        name,
        logicalName: pk.logicalName,
        type: pk.type,
        pk: kind.identifying,
        nullable: false,
        unique: oneToOne,
      }),
    );
    fkNames.push(name);
  }

  const parentColumns = pkColumns.map((c) => c.name);
  // 같은 부모 키를 가리키는 관계가 이미 있으면 알린다 (작성자·수정자처럼 일부러 만들 수도 있다)
  const sameParent = doc.relationships.some(
    (r) =>
      sameName(r.from.table, child.name) &&
      sameName(r.to.table, parent.name) &&
      r.to.columns.join().toLowerCase() === parentColumns.join().toLowerCase(),
  );
  const duplicate = doc.relationships.some(
    (r) =>
      sameName(r.from.table, child.name) &&
      sameName(r.to.table, parent.name) &&
      r.from.columns.join() === fkNames.join() &&
      r.to.columns.join() === parentColumns.join(),
  );
  if (duplicate) return fail(tr().edit.duplicateRelationship);

  // 식별 관계의 FK는 PK 컬럼들 바로 뒤에, 아니면 맨 뒤에 넣는다
  if (kind.identifying) {
    const lastPk = columns.reduce((last, c, i) => (c.pk ? i : last), -1);
    columns.splice(lastPk + 1, 0, ...added);
  } else {
    columns.push(...added);
  }

  const relationship: Relationship = compact({
    from: { table: child.name, columns: fkNames },
    to: { table: parent.name, columns: parentColumns },
    cardinality: kind.cardinality,
    identifying: kind.identifying,
  });
  const next = mapTable(doc, child.name, (t) => ({ ...t, columns }));
  return ok(
    { ...next, relationships: [...next.relationships, relationship] },
    { index: next.relationships.length, sameParent, fkColumns: fkNames },
  );
}

export type RelationshipPatch = {
  cardinality?: Cardinality;
  identifying?: boolean;
  /** 자식 쪽 선택성. FK 컬럼의 NULL 허용과 같이 바뀐다 */
  childOptional?: boolean;
  /** 부모 쪽 선택성 */
  parentOptional?: boolean;
  onDelete?: ReferentialAction | null;
  onUpdate?: ReferentialAction | null;
};

/**
 * 관계 속성 변경. 바커 표기에 맞게 FK 컬럼도 함께 바꾼다.
 * - 식별 관계: FK 컬럼이 자식 PK에 들어간다 (해제하면 PK에서 빠진다)
 * - 자식 쪽 선택: FK 컬럼이 NULL 허용이 된다 (식별 관계는 선택일 수 없다)
 * - 1:1: FK가 한 컬럼이면 UNIQUE를 건다
 */
export function updateRelationship(
  doc: ErdDocument,
  index: number,
  patch: RelationshipPatch,
): EditResult {
  const rel = doc.relationships[index];
  if (!rel) return fail(tr().edit.relationshipNotFound);
  const child = findTable(doc, rel.from.table);
  if (!child) return fail(tr().edit.tableNotFound(rel.from.table));

  const identifying = patch.identifying ?? !!rel.identifying;
  const cardinality = patch.cardinality ?? rel.cardinality;
  if (identifying && sameName(rel.from.table, rel.to.table)) {
    return fail(tr().edit.selfIdentifying);
  }
  const fkColumns = new Set(rel.from.columns);
  const fkNotNull = child.columns
    .filter((c) => fkColumns.has(c.name))
    .every((c) => c.pk || c.nullable === false);
  const childOptional = patch.childOptional ?? !fkNotNull;
  if (identifying && childOptional) {
    return fail(tr().edit.identifyingChildMandatory);
  }
  const parentOptional = patch.parentOptional ?? (rel.optionality?.to ?? "optional") === "optional";
  const singleFk = rel.from.columns.length === 1;

  const columns = child.columns.map((c) => {
    if (!fkColumns.has(c.name)) return c;
    const next: Column = { ...c };
    if (patch.identifying !== undefined) next.pk = identifying;
    next.nullable = identifying ? false : childOptional;
    if (patch.cardinality !== undefined && singleFk && !next.pk) {
      next.unique = cardinality === "one-to-one";
    }
    return compact(next);
  });

  const optionality: Optionality = {
    from: childOptional ? "optional" : "mandatory",
    to: parentOptional ? "optional" : "mandatory",
  };
  const action = (value: ReferentialAction | null | undefined, current?: ReferentialAction) =>
    value === undefined ? current : (value ?? undefined);
  const onDelete = action(patch.onDelete, rel.onDelete);
  const onUpdate = action(patch.onUpdate, rel.onUpdate);
  if (!childOptional && (onDelete === "SET NULL" || onUpdate === "SET NULL")) {
    return fail(tr().edit.setNullMandatory);
  }
  const nextRel: Relationship = compact({
    ...rel,
    cardinality,
    identifying,
    optionality,
    onDelete,
    onUpdate,
  });

  const next = mapTable(doc, child.name, (t) => ({ ...t, columns }));
  return ok({
    ...next,
    relationships: next.relationships.map((r, i) => (i === index ? nextRel : r)),
  });
}

/** 관계선 경로 변경. 값이 null인 항목은 자동으로 돌린다 */
export type RoutePatch = {
  x?: number | null;
  y?: number | null;
  from?: EdgeAnchor | null;
  to?: EdgeAnchor | null;
};

const ANCHOR_SIDES: readonly AnchorSide[] = ["top", "right", "bottom", "left"];

function validAnchor(a: EdgeAnchor): EdgeAnchor | undefined {
  if (!ANCHOR_SIDES.includes(a.side) || !Number.isFinite(a.offset)) return undefined;
  return { side: a.side, offset: Math.min(1, Math.max(0, a.offset)) };
}

/**
 * 관계선 경로(시작·끝점 위치, 꺾인 구간 위치)를 바꾼다. 모든 항목이 비면 경로를 지운다.
 * patch가 null이면 경로 전체를 자동으로 돌린다.
 */
export function setRelationshipRoute(
  doc: ErdDocument,
  index: number,
  patch: RoutePatch | null,
): EditResult {
  const rel = doc.relationships[index];
  if (!rel) return fail(tr().edit.relationshipNotFound);
  let next: EdgeRoute | undefined;
  if (patch) {
    const merged: EdgeRoute = { ...rel.route };
    for (const axis of ["x", "y"] as const) {
      const value = patch[axis];
      if (value === null) delete merged[axis];
      else if (value !== undefined && Number.isFinite(value)) merged[axis] = value;
    }
    for (const end of ["from", "to"] as const) {
      const value = patch[end];
      if (value === null) delete merged[end];
      else if (value !== undefined) {
        const anchor = validAnchor(value);
        if (anchor) merged[end] = anchor;
      }
    }
    next = Object.keys(merged).length === 0 ? undefined : merged;
  }
  const nextRel: Relationship = { ...rel, route: next };
  if (!next) delete nextRel.route;
  return ok({
    ...doc,
    relationships: doc.relationships.map((r, i) => (i === index ? nextRel : r)),
  });
}

export function deleteRelationship(doc: ErdDocument, index: number): ErdDocument {
  return { ...doc, relationships: doc.relationships.filter((_, i) => i !== index) };
}

// ───────────── 메모 ─────────────

export const NOTE_WIDTH = 220;
export const NOTE_HEIGHT = 120;

export function addNote(doc: ErdDocument, position: Position): { doc: ErdDocument; id: string } {
  const taken = new Set((doc.notes ?? []).map((n) => n.id));
  let n = (doc.notes?.length ?? 0) + 1;
  while (taken.has(`note-${n}`)) n += 1;
  const id = `note-${n}`;
  return { doc: { ...doc, notes: [...(doc.notes ?? []), { id, text: "", position }] }, id };
}

export type NotePatch = Partial<Pick<Note, "text" | "position" | "width" | "height">>;

export function updateNote(doc: ErdDocument, id: string, patch: NotePatch): ErdDocument {
  if (!doc.notes?.some((n) => n.id === id)) return doc;
  return { ...doc, notes: doc.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) };
}

export function deleteNotes(doc: ErdDocument, ids: string[]): ErdDocument {
  if (!doc.notes?.some((n) => ids.includes(n.id))) return doc;
  const notes = doc.notes.filter((n) => !ids.includes(n.id));
  const next: ErdDocument = { ...doc, notes };
  if (notes.length === 0) delete next.notes;
  return next;
}

/** 테이블·메모 여러 개를 한 번에 옮긴다 (함께 끌어 옮긴 경우) */
export function moveItems(
  doc: ErdDocument,
  moves: { kind: "table" | "note"; id: string; position: Position }[],
): ErdDocument {
  const tableMoves = moves.filter((m) => m.kind === "table");
  const noteMoves = new Map(moves.filter((m) => m.kind === "note").map((m) => [m.id, m.position]));
  let next = doc;
  if (tableMoves.length > 0) {
    const layout = { ...doc.layout };
    for (const m of tableMoves) layout[m.id] = m.position;
    next = { ...next, layout };
  }
  if (noteMoves.size > 0 && next.notes) {
    next = {
      ...next,
      notes: next.notes.map((n) => {
        const position = noteMoves.get(n.id);
        return position ? { ...n, position } : n;
      }),
    };
  }
  return next;
}
