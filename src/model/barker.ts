/**
 * 바커(Barker) 표기 규칙. 기획서의 "표기법: 바커" 표와 같은 규칙이다.
 */
import type { Column } from "../bindings/Column";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Participation } from "../bindings/Participation";
import type { Relationship } from "../bindings/Relationship";
import type { Table } from "../bindings/Table";

export type AttributeMarker = "#" | "*" | "o";

/**
 * NOT NULL 여부. PK는 항상 NOT NULL. `nullable`이 빠진 원본 JSON은 Rust 기본값(true)과
 * 같게 NULL 허용으로 본다
 */
export function isNotNull(column: Column): boolean {
  return !!column.pk || (column.nullable as boolean | undefined) === false;
}

/** `#` 식별자(PK), `*` 필수(NOT NULL), `o` 선택(NULL 허용) */
export function attributeMarker(column: Column): AttributeMarker {
  if (column.pk) return "#";
  return isNotNull(column) ? "*" : "o";
}

/**
 * 관계 양 끝의 선택성. 자식 쪽(from)은 바커 규칙대로 항상 FK 컬럼의 NOT NULL 여부를 따른다
 * (저장된 값이 컬럼과 어긋나도 컬럼이 기준). 부모 쪽(to)은 저장된 값, 없으면 optional
 */
export function resolveOptionality(
  doc: ErdDocument,
  rel: Relationship,
): { from: Participation; to: Participation } {
  const child = findTable(doc, rel.from.table);
  const columns = rel.from.columns.map((name) =>
    child?.columns.find((c) => sameName(c.name, name)),
  );
  const from: Participation =
    child && columns.every((c) => c)
      ? columns.every((c) => isNotNull(c!))
        ? "mandatory"
        : "optional"
      : (rel.optionality?.from ?? "optional");
  return { from, to: rel.optionality?.to ?? "optional" };
}

/** 이 테이블에서 FK로 쓰이는 컬럼 → 참조 대상 ("orders.order_id") */
export function foreignKeyTargets(doc: ErdDocument, table: Table): Map<string, string> {
  const targets = new Map<string, string>();
  for (const rel of doc.relationships) {
    if (!sameName(rel.from.table, table.name)) continue;
    rel.from.columns.forEach((col, i) => {
      targets.set(col.toLowerCase(), `${rel.to.table}.${rel.to.columns[i] ?? "?"}`);
    });
  }
  return targets;
}

export function findTable(doc: ErdDocument, name: string): Table | undefined {
  return doc.tables.find((t) => sameName(t.name, name));
}

export function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
