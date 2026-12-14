import type { ErdDocument } from "../bindings/ErdDocument";
import type { Position } from "../bindings/Position";
import type { Table } from "../bindings/Table";
import { sameName } from "./barker";
import { cardWidth } from "./cardSize";
import { autoLayout, nodeHeight } from "./layout";

/** 새 묶음과 기존 카드 사이 간격 */
const GAP = 120;
/** 겹침을 피할 때 띄우는 여백 */
const MARGIN = 40;

type Rect = { x: number; y: number; w: number; h: number };

function overlaps(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.w + MARGIN &&
    b.x < a.x + a.w + MARGIN &&
    a.y < b.y + b.h + MARGIN &&
    b.y < a.y + a.h + MARGIN
  );
}

/** 새 테이블끼리 관계로 이어진 묶음 */
function newGroups(doc: ErdDocument, fresh: Table[]): Table[][] {
  const isFresh = (name: string) => fresh.some((t) => sameName(t.name, name));
  const groups: Table[][] = [];
  const seen = new Set<string>();
  for (const start of fresh) {
    if (seen.has(start.name)) continue;
    const group: Table[] = [];
    const queue = [start];
    seen.add(start.name);
    while (queue.length > 0) {
      const t = queue.shift()!;
      group.push(t);
      for (const r of doc.relationships) {
        const other = sameName(r.from.table, t.name)
          ? r.to.table
          : sameName(r.to.table, t.name)
            ? r.from.table
            : null;
        if (!other || !isFresh(other)) continue;
        const next = fresh.find((f) => sameName(f.name, other))!;
        if (seen.has(next.name)) continue;
        seen.add(next.name);
        queue.push(next);
      }
    }
    groups.push(group);
  }
  return groups;
}

/**
 * 에이전트가 만든(좌표가 없는) 테이블에 자리를 준다. 기존 테이블의 좌표는 건드리지 않는다.
 * - 새 테이블끼리 관계로 이어진 묶음을 자동 배치한다
 * - 묶음이 기존 테이블과 관계로 이어져 있으면 그 테이블 오른쪽에, 아니면 그림 전체의 오른쪽에 둔다
 * - 다른 카드와 겹치면 아래로 내린다
 *
 * 명령이 올 때마다 다시 계산하므로, 새 테이블은 관계가 생기면 관련 테이블 옆으로 옮겨 간다
 */
export function placeAgentTables(doc: ErdDocument): ErdDocument {
  const layout = doc.layout ?? {};
  const fresh = doc.tables.filter((t) => !layout[t.name]);
  if (fresh.length === 0) return doc;

  const occupied: Rect[] = doc.tables
    .filter((t) => layout[t.name])
    .map((t) => ({ ...layout[t.name]!, w: cardWidth(doc, t), h: nodeHeight(t) }));
  const right = occupied.length > 0 ? Math.max(...occupied.map((r) => r.x + r.w)) + GAP : 0;
  const top = occupied.length > 0 ? Math.min(...occupied.map((r) => r.y)) : 0;

  const placed: Record<string, Position> = {};
  for (const group of newGroups(doc, fresh)) {
    const names = group.map((t) => t.name);
    const inGroup = (name: string) => names.some((n) => sameName(n, name));
    const local =
      group.length === 1
        ? { [group[0]!.name]: { x: 0, y: 0 } }
        : autoLayout({
            ...doc,
            tables: group,
            relationships: doc.relationships.filter(
              (r) => inGroup(r.from.table) && inGroup(r.to.table),
            ),
            layout: {},
          });
    const rects = group.map((t) => ({
      name: t.name,
      ...local[t.name]!,
      w: cardWidth(doc, t),
      h: nodeHeight(t),
    }));
    const width = Math.max(...rects.map((r) => r.x + r.w));
    const height = Math.max(...rects.map((r) => r.y + r.h));

    // 기존 테이블과 이어진 관계가 있으면 그 테이블 옆에 둔다
    let anchor: Position | null = null;
    for (const r of doc.relationships) {
      const other = inGroup(r.from.table) ? r.to.table : inGroup(r.to.table) ? r.from.table : null;
      const existing = other ? doc.tables.find((t) => sameName(t.name, other)) : undefined;
      const p = existing ? layout[existing.name] : undefined;
      if (p) {
        anchor = { x: p.x + cardWidth(doc, existing!) + GAP, y: p.y };
        break;
      }
    }
    const origin = anchor ?? { x: right, y: top };
    const box = { x: origin.x, y: origin.y, w: width, h: height };
    for (let i = 0; i < 400 && occupied.some((o) => overlaps(box, o)); i++) {
      box.y += 40;
    }
    for (const r of rects) {
      placed[r.name] = { x: Math.round(box.x + r.x), y: Math.round(box.y + r.y) };
    }
    occupied.push(box);
  }
  return { ...doc, layout: { ...layout, ...placed } };
}
