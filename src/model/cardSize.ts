import type { ErdDocument } from "../bindings/ErdDocument";
import type { Table } from "../bindings/Table";

/**
 * 엔티티 카드 크기 (EntityNode와 맞춘다).
 * 높이는 컬럼 수로 정해지고, 폭은 테이블마다 다르다: 사용자가 끌어 정한 폭(`table.width`)이 있으면
 * 그 값을, 없으면 이름·타입이 잘리지 않을 만큼 내용에 맞춘 폭을 쓴다.
 */
export const NODE_WIDTH = 260;
export const NODE_HEADER_HEIGHT = 36;
export const NODE_ROW_HEIGHT = 24;

/** 끌어서 바꿀 수 있는 폭의 범위 (Rust validate의 범위와 맞춘다) */
export const MIN_CARD_WIDTH = 160;
export const MAX_CARD_WIDTH = 1200;
/** 내용에 맞춘 폭의 범위: 너무 좁거나 넓으면 보기 나쁘다 */
const AUTO_MIN = 200;
const AUTO_MAX = 480;
/** 논리명·물리명을 함께 보일 때는 한 줄이 길어 상한을 넓힌다 */
const AUTO_MAX_BOTH = 560;

export function nodeHeight(table: Table): number {
  return NODE_HEADER_HEIGHT + Math.max(table.columns.length, 1) * NODE_ROW_HEIGHT + 4;
}

/** 글자 폭 어림값 (Pretendard·JetBrains Mono 기준). 한글 등 넓은 글자는 거의 정사각형이다 */
export function textWidth(text: string, size: number, mono = false, bold = false): number {
  let w = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    const wide =
      (c >= 0x1100 && c <= 0x11ff) ||
      (c >= 0x2e80 && c <= 0xa4cf) ||
      (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xff00 && c <= 0xff60);
    w += wide ? size * 0.95 : mono ? size * 0.6 : size * 0.56;
  }
  return bold ? w * 1.05 : w;
}

/** FK 컬럼 이름 (소문자) */
function fkColumnsOf(doc: ErdDocument, table: Table): Set<string> {
  const out = new Set<string>();
  for (const r of doc.relationships) {
    if (r.from.table.toLowerCase() !== table.name.toLowerCase()) continue;
    for (const c of r.from.columns) out.add(c.toLowerCase());
  }
  return out;
}

/** 이름·타입이 잘리지 않을 만큼의 폭 (지금 이름 보기 방식 기준) */
export function autoWidth(doc: ErdDocument, table: Table): number {
  const mode = doc.view?.nameMode ?? "logical";
  const logical = mode !== "physical";
  const both = mode === "both";
  // 머리: 여백 20 + 아이콘 14 + 간격들 + 큰 이름 + 작은 이름 + 정보 버튼 20
  const main = logical
    ? textWidth(table.logicalName ?? table.name, 13, false, true)
    : textWidth(table.name, 12, true, true);
  const sub = logical
    ? table.logicalName
      ? textWidth(table.name, 11, true)
      : 0
    : table.logicalName
      ? textWidth(table.logicalName, 11)
      : 0;
  let width = 20 + 14 + 8 + main + (sub ? 8 + sub : 0) + 8 + 20;
  const fks = fkColumnsOf(doc, table);
  for (const col of table.columns) {
    const label = logical ? (col.logicalName ?? col.name) : col.name;
    const name = textWidth(label, 12, !logical, !!col.pk);
    // 함께 보기: 논리명 옆에 물리명
    const physical = both && col.logicalName ? 6 + textWidth(col.name, 11, true) : 0;
    // 타입은 길면(ENUM 등) 잘려도 되도록 상한을 둔다
    const type = Math.min(textWidth(col.type, 11, true), 200);
    const badges = (fks.has(col.name.toLowerCase()) ? 28 : 0) + (col.unique && !col.pk ? 28 : 0);
    // 여백 16 + 표기 14 + 간격들 + 이름 + 타입 + 배지
    width = Math.max(width, 16 + 14 + 6 + name + physical + 6 + type + badges + 4);
  }
  return Math.round(Math.min(both ? AUTO_MAX_BOTH : AUTO_MAX, Math.max(AUTO_MIN, width)));
}

const cache = new WeakMap<ErdDocument, Map<string, number>>();

/** 카드 폭: 사용자가 정한 폭, 없으면 내용에 맞춘 폭 */
export function cardWidth(doc: ErdDocument, table: Table): number {
  if (table.width !== undefined) return clampWidth(table.width);
  let widths = cache.get(doc);
  if (!widths) {
    widths = new Map();
    cache.set(doc, widths);
  }
  const key = table.name.toLowerCase();
  let w = widths.get(key);
  if (w === undefined) {
    w = autoWidth(doc, table);
    widths.set(key, w);
  }
  return w;
}

export function clampWidth(width: number): number {
  return Math.round(Math.min(MAX_CARD_WIDTH, Math.max(MIN_CARD_WIDTH, width)));
}
