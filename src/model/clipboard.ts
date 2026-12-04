/**
 * 테이블·메모 복사와 붙여넣기 (앱 안에서만 쓰는 클립보드).
 * 다른 문서를 열어도 남아 있어서 문서 사이에도 옮길 수 있다. OS 클립보드는 쓰지 않는다.
 */
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Note } from "../bindings/Note";
import type { Position } from "../bindings/Position";
import type { Relationship } from "../bindings/Relationship";
import type { Table } from "../bindings/Table";
import { findTable, sameName } from "./barker";

/** 붙여 넣을 때 원래 자리에서 비켜 놓는 거리 */
const PASTE_OFFSET = 40;

export type Clip = {
  tables: Table[];
  notes: Note[];
  /** 복사한 테이블이 자식인 관계 (부모는 복사한 테이블이거나 문서에 있는 테이블) */
  relationships: Relationship[];
  layout: Record<string, Position>;
};

/** 고른 테이블·메모를 복사한다. 고른 것이 없으면 null */
export function copyItems(doc: ErdDocument, tableNames: string[], noteIds: string[]): Clip | null {
  const tables = tableNames
    .map((name) => findTable(doc, name))
    .filter((t): t is Table => !!t)
    .map((t) => structuredClone(t));
  const notes = (doc.notes ?? []).filter((n) => noteIds.includes(n.id)).map((n) => ({ ...n }));
  if (tables.length + notes.length === 0) return null;
  const copied = (name: string) => tables.some((t) => sameName(t.name, name));
  const relationships = doc.relationships
    .filter((r) => copied(r.from.table))
    .map((r) => {
      const next = structuredClone(r);
      // 경로는 카드 위치에 맞춘 것이라 붙여 넣은 곳에서는 맞지 않는다
      delete next.route;
      return next;
    });
  const layout: Record<string, Position> = {};
  for (const t of tables) {
    const p = doc.layout?.[t.name];
    if (p) layout[t.name] = { ...p };
  }
  return { tables, notes, relationships, layout };
}

function uniqueName(base: string, taken: (name: string) => boolean): string {
  let name = `${base}_copy`;
  let n = 2;
  while (taken(name)) name = `${base}_copy${n++}`;
  return name;
}

/**
 * 복사한 것을 문서에 넣는다. 이름이 겹치면 `_copy`를 붙이고, 관계도 새 이름으로 잇는다.
 * 부모가 복사본에도 문서에도 없는 관계는 뺀다
 */
export function pasteItems(
  doc: ErdDocument,
  clip: Clip,
  times = 1,
): { doc: ErdDocument; tables: string[]; notes: string[] } {
  const offset = PASTE_OFFSET * times;
  const names = new Map<string, string>();
  const taken = (name: string) =>
    doc.tables.some((t) => sameName(t.name, name)) ||
    [...names.values()].some((n) => sameName(n, name));
  for (const t of clip.tables) {
    names.set(t.name.toLowerCase(), taken(t.name) ? uniqueName(t.name, taken) : t.name);
  }
  const rename = (name: string) => names.get(name.toLowerCase());

  const tables = clip.tables.map((t) => ({ ...structuredClone(t), name: rename(t.name)! }));
  const layout = { ...(doc.layout ?? {}) };
  clip.tables.forEach((t, i) => {
    const p = clip.layout[t.name];
    if (p) layout[tables[i]!.name] = { x: p.x + offset, y: p.y + offset };
  });

  const relationships: Relationship[] = [];
  for (const r of clip.relationships) {
    const child = rename(r.from.table)!;
    const parent = rename(r.to.table) ?? findTable(doc, r.to.table)?.name;
    if (!parent) continue;
    relationships.push({
      ...structuredClone(r),
      from: { ...r.from, table: child },
      to: { ...r.to, table: parent },
    });
  }

  const usedIds = new Set((doc.notes ?? []).map((n) => n.id));
  const notes = clip.notes.map((n) => {
    let k = usedIds.size + 1;
    while (usedIds.has(`note-${k}`)) k += 1;
    const id = `note-${k}`;
    usedIds.add(id);
    return { ...n, id, position: { x: n.position.x + offset, y: n.position.y + offset } };
  });

  const next: ErdDocument = {
    ...doc,
    tables: [...doc.tables, ...tables],
    relationships: [...doc.relationships, ...relationships],
    layout,
  };
  if (notes.length > 0) next.notes = [...(doc.notes ?? []), ...notes];
  return { doc: next, tables: tables.map((t) => t.name), notes: notes.map((n) => n.id) };
}
