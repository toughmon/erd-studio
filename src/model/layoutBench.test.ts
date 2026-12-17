import { describe, expect, it } from "vitest";
import sample from "../../fixtures/json/sample-shop.erd.json";
import type { ErdDocument } from "../bindings/ErdDocument";
import { cardWidth } from "./cardSize";
import { layoutQuality, type LayoutQuality } from "./edgeGeometry";
import { autoArrange, routeOf } from "./layout";
import { benchmarkSchemas } from "./testSchemas";

/** 자동 정렬을 적용한 문서 (정렬 버튼과 같이 세로 구간 위치까지 넣는다) */
function arranged(doc: ErdDocument): ErdDocument {
  const arrangement = autoArrange(doc, 16 / 9);
  return {
    ...doc,
    layout: arrangement.positions,
    relationships: doc.relationships.map((r, i) => ({ ...r, route: routeOf(arrangement, i) })),
  };
}

function total(docs: ErdDocument[]): LayoutQuality {
  const sum: LayoutQuality = {
    crossings: 0,
    overlaps: 0,
    throughCards: 0,
    touches: 0,
    bends: 0,
    length: 0,
  };
  for (const doc of docs) {
    const q = layoutQuality(arranged(doc));
    for (const k of Object.keys(sum) as (keyof LayoutQuality)[]) sum[k] += q[k];
  }
  return sum;
}

describe("자동 정렬 품질", () => {
  it("예제 문서는 선끼리 맞닿거나 카드를 지나가지 않는다", () => {
    const q = layoutQuality(arranged(sample as ErdDocument));
    expect(q).toMatchObject({ touches: 0, overlaps: 0, throughCards: 0 });
    // order_item의 컬럼 순서(order_id → product_id) 때문에 생기는 교차 하나는 피할 수 없다
    expect(q.crossings).toBeLessThanOrEqual(1);
  });

  // 기준 (2026-12, 카드 가운데 기준 dagre 배치): 교차 896, 맞닿음 1178, 카드 통과 508, 길이 697855.
  // 지금 배치(선마다 따로 지나가고 끝점을 벌림): 교차 약 520, 맞닿음 약 2, 카드 통과 약 7, 길이 약 457000.
  // 교차 수는 예전보다 높아 보이지만, 예전에는 여러 선이 한 줄기로 합쳐져 한 번으로 셌던 것이다.
  // 배치를 고치다 품질이 크게 떨어지면 여기서 잡는다
  it("여러 업무형 스키마에서 선끼리 맞닿지 않고 카드를 지나가지 않는다", () => {
    const q = total(benchmarkSchemas().map((s) => s.doc));
    expect(q.touches).toBeLessThan(10);
    expect(q.overlaps).toBeLessThan(5);
    expect(q.throughCards).toBeLessThan(15);
    expect(q.crossings).toBeLessThan(580);
    expect(q.length).toBeLessThan(500_000);
    // 문서 24개를 배치한다. CI 머신은 느려 기본 5초를 넘길 수 있다
  }, 30_000);

  it("관계 없는 테이블과 자기 참조도 배치한다", () => {
    const doc: ErdDocument = {
      format: "erd-schema",
      version: 1,
      dialect: "mysql",
      tables: [
        { name: "a", columns: [{ name: "id", type: "INT", pk: true, nullable: false }] },
        {
          name: "b",
          columns: [
            { name: "id", type: "INT", pk: true, nullable: false },
            { name: "parent_id", type: "INT", nullable: true },
          ],
        },
      ],
      relationships: [
        {
          from: { table: "b", columns: ["parent_id"] },
          to: { table: "b", columns: ["id"] },
          cardinality: "many-to-one",
        },
      ],
    };
    const { positions, lanes } = autoArrange(doc);
    expect(Object.keys(positions).sort()).toEqual(["a", "b"]);
    expect(lanes.get(0)).toBeGreaterThan(positions.b!.x + cardWidth(doc, doc.tables[1]!));
  });
});
