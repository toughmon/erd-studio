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
import type { Optionality } from "../bindings/Optionality";
import type { Position } from "../bindings/Position";
import type { ReferentialAction } from "../bindings/ReferentialAction";
import type { Relationship } from "../bindings/Relationship";
import type { Table } from "../bindings/Table";
import { findTable, sameName } from "./barker";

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
    logicalName: "새 테이블",
    columns: [
      { name: "id", type: "BIGINT UNSIGNED", pk: true, nullable: false, autoIncrement: true },
    ],
  };
  return ok(
    { ...doc, tables: [...doc.tables, table], layout: { ...doc.layout, [name]: at } },
    { name },
  );
}

export type TablePatch = Partial<Pick<Table, "logicalName" | "comment" | "color">>;

export function updateTable(doc: ErdDocument, name: string, patch: TablePatch): ErdDocument {
  return mapTable(doc, name, (t) => compact({ ...t, ...patch }));
}

export function renameTable(doc: ErdDocument, from: string, to: string): EditResult {
  const next = to.trim();
  if (!next) return fail("물리명은 비워 둘 수 없습니다");
  if (next === from) return ok(doc);
  if (doc.tables.some((t) => t.name !== from && sameName(t.name, next))) {
    return fail(`이미 있는 테이블 이름입니다: ${next}`);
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
  if (!table) return fail(`테이블을 찾을 수 없습니다: ${tableName}`);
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
  if (!table || !column) return fail("컬럼을 찾을 수 없습니다");

  const next: Column = { ...column, ...patch };
  if (patch.name !== undefined) {
    next.name = patch.name.trim();
    if (!next.name) return fail("컬럼 이름은 비워 둘 수 없습니다");
    if (table.columns.some((c, i) => i !== index && sameName(c.name, next.name))) {
      return fail(`이미 있는 컬럼 이름입니다: ${next.name}`);
    }
  }
  if (patch.type !== undefined) {
    next.type = patch.type.trim();
    if (!next.type) return fail("데이터 타입은 비워 둘 수 없습니다");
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
  return ok(result);
}

export function moveColumn(
  doc: ErdDocument,
  tableName: string,
  index: number,
  delta: -1 | 1,
): EditResult<{ index: number }> {
  const table = doc.tables.find((t) => t.name === tableName);
  const target = index + delta;
  if (!table || target < 0 || target >= table.columns.length) return fail("옮길 수 없습니다");
  const columns = [...table.columns];
  [columns[index], columns[target]] = [columns[target]!, columns[index]!];
  return ok(
    mapTable(doc, tableName, (t) => ({ ...t, columns })),
    { index: target },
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
  if (!table || !column) return fail("컬럼을 찾을 수 없습니다");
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
): EditResult<{ index: number }> {
  const parent = findTable(doc, parentName);
  const child = findTable(doc, childName);
  if (!parent || !child) return fail("테이블을 찾을 수 없습니다");
  const self = parent.name === child.name;
  if (self && kind.identifying) return fail("자기 자신과의 관계는 식별 관계로 만들 수 없습니다");
  const pkColumns = parent.columns.filter((c) => c.pk);
  if (pkColumns.length === 0) {
    return fail(`${parent.name}에 기본 키(PK)가 없어 관계를 만들 수 없습니다`);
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
  const duplicate = doc.relationships.some(
    (r) =>
      sameName(r.from.table, child.name) &&
      sameName(r.to.table, parent.name) &&
      r.from.columns.join() === fkNames.join() &&
      r.to.columns.join() === parentColumns.join(),
  );
  if (duplicate) return fail("이미 같은 관계가 있습니다");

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
    { index: next.relationships.length },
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
  if (!rel) return fail("관계를 찾을 수 없습니다");
  const child = findTable(doc, rel.from.table);
  if (!child) return fail(`테이블을 찾을 수 없습니다: ${rel.from.table}`);

  const identifying = patch.identifying ?? !!rel.identifying;
  const cardinality = patch.cardinality ?? rel.cardinality;
  if (identifying && sameName(rel.from.table, rel.to.table)) {
    return fail("자기 자신과의 관계는 식별 관계로 만들 수 없습니다");
  }
  const fkColumns = new Set(rel.from.columns);
  const fkNotNull = child.columns
    .filter((c) => fkColumns.has(c.name))
    .every((c) => c.pk || c.nullable === false);
  const childOptional = patch.childOptional ?? !fkNotNull;
  if (identifying && childOptional) {
    return fail("식별 관계의 자식 쪽은 필수여야 합니다 (FK가 PK에 들어가므로 NULL일 수 없습니다)");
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
  const nextRel: Relationship = compact({
    ...rel,
    cardinality,
    identifying,
    optionality,
    onDelete: action(patch.onDelete, rel.onDelete),
    onUpdate: action(patch.onUpdate, rel.onUpdate),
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
  if (!rel) return fail("관계를 찾을 수 없습니다");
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
