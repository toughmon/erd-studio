import { describe, expect, it } from "vitest";
import sample from "../../fixtures/json/sample-shop.erd.json";
import type { ErdDocument } from "../bindings/ErdDocument";
import { layoutQuality, type LayoutQuality } from "./edgeGeometry";
import { autoArrange } from "./layout";
import { benchmarkSchemas } from "./testSchemas";
import { withTidyLines } from "./tidyLines";

/** 선 경로를 모두 자동으로 돌린 문서 */
function plain(doc: ErdDocument): ErdDocument {
  return {
    ...doc,
    relationships: doc.relationships.map((r) => {
      const next = { ...r };
      delete next.route;
      return next;
    }),
  };
}

/** 사람이 대충 옮긴 것처럼 카드를 조금씩 흔든다 (시드 고정) */
function jiggle(doc: ErdDocument, seed: number): ErdDocument {
  let s = seed;
  const rand = () => ((s = (s * 48271) % 2147483647) / 2147483647) * 2 - 1;
  const layout = Object.fromEntries(
    Object.entries(doc.layout ?? {}).map(([k, p]) => [
      k,
      { x: Math.round(p.x + rand() * 40), y: Math.round(p.y + rand() * 60) },
    ]),
  );
  return { ...doc, layout };
}

function sum(docs: ErdDocument[]): LayoutQuality {
  const out: LayoutQuality = {
    crossings: 0,
    overlaps: 0,
    throughCards: 0,
    touches: 0,
    bends: 0,
    length: 0,
  };
  for (const d of docs) {
    const q = layoutQuality(d);
    for (const k of Object.keys(out) as (keyof LayoutQuality)[]) out[k] += q[k];
  }
  return out;
}

describe("선만 정리", () => {
  const docs = benchmarkSchemas().map(({ doc }, i) =>
    plain(jiggle({ ...doc, layout: autoArrange(doc).positions }, i + 11)),
  );

  it("카드 위치는 그대로 둔다", () => {
    const doc = docs[3]!;
    expect(withTidyLines(doc).layout).toEqual(doc.layout);
  });

  it("직접 옮긴 배치에서 선끼리 맞닿거나 겹치는 것을 크게 줄인다", () => {
    const before = sum(docs);
    const after = sum(docs.map(withTidyLines));
    // 측정 (2026-12): 맞닿음 1190 → 7, 겹침 18 → 0, 카드 통과 184 → 58, 교차 581 → 442
    expect(after.touches).toBeLessThan(20);
    expect(after.overlaps).toBeLessThanOrEqual(2);
    expect(after.throughCards).toBeLessThan(before.throughCards / 2);
    expect(after.crossings).toBeLessThan(before.crossings * 0.85);
  });

  it("예제 문서", () => {
    const doc = plain(sample as ErdDocument);
    const q = layoutQuality(withTidyLines(doc));
    expect(q.overlaps).toBe(0);
    expect(q.throughCards).toBeLessThanOrEqual(layoutQuality(doc).throughCards);
  });
});

describe("선만 정리 (큰 문서)", () => {
  it("300개 테이블도 1초 안에 끝난다", async () => {
    const { randomSchema } = await import("./testSchemas");
    const doc = randomSchema(99, 300);
    const placed = { ...doc, layout: autoArrange(doc).positions };
    const started = performance.now();
    withTidyLines(placed);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
