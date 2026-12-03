/** 테스트용 ERD 생성기: 시드로 항상 같은 문서를 만든다 (자동 정렬 품질 비교용) */
import type { Column } from "../bindings/Column";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Relationship } from "../bindings/Relationship";
import type { Table } from "../bindings/Table";

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    // xorshift32
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/**
 * 실제 업무 스키마와 비슷한 문서. 앞쪽 테이블이 많이 참조되는 허브(회원·상품 등)가 되고,
 * 일부는 두 부모를 잇는 교차 테이블이며, FK 컬럼은 여러 줄 위치에 놓인다
 */
export function randomSchema(seed: number, tableCount: number): ErdDocument {
  const rand = rng(seed);
  const pick = <T>(list: T[]) => list[Math.floor(rand() * list.length)]!;
  const tables: Table[] = [];
  const relationships: Relationship[] = [];
  for (let i = 0; i < tableCount; i++) {
    const name = `t${i}`;
    const columns: Column[] = [{ name: `${name}_id`, type: "BIGINT", pk: true, nullable: false }];
    const extra = 2 + Math.floor(rand() * 9);
    for (let c = 0; c < extra; c++)
      columns.push({ name: `c${c}`, type: "VARCHAR(50)", nullable: true });
    const table: Table = { name, columns };
    tables.push(table);
    if (i === 0) continue;
    // 부모 수: 대부분 1, 가끔 2~3 (교차 테이블)
    const r = rand();
    const parentCount = Math.min(i, r < 0.12 ? 0 : r < 0.75 ? 1 : r < 0.93 ? 2 : 3);
    const parents = new Set<number>();
    while (parents.size < parentCount) {
      // 앞쪽(허브) 테이블을 더 자주 고른다
      parents.add(Math.floor(Math.pow(rand(), 1.8) * i));
    }
    const identifying = parentCount === 2 && rand() < 0.5;
    for (const p of parents) {
      const parent = tables[p]!;
      const fk = `${parent.name}_id`;
      const col: Column = {
        name: fk,
        type: "BIGINT",
        nullable: false,
        ...(identifying ? { pk: true } : {}),
      };
      const at = identifying ? 1 : 1 + Math.floor(rand() * (columns.length - 1));
      columns.splice(at, 0, col);
      relationships.push({
        from: { table: name, columns: [fk] },
        to: { table: parent.name, columns: [parent.columns[0]!.name] },
        cardinality: "many-to-one",
        ...(identifying ? { identifying: true } : {}),
      });
    }
    // 가끔 자기 참조 (상위 분류 등)
    if (rand() < 0.04) {
      columns.push({ name: "parent_id", type: "BIGINT", nullable: true });
      relationships.push({
        from: { table: name, columns: ["parent_id"] },
        to: { table: name, columns: [`${name}_id`] },
        cardinality: "many-to-one",
      });
    }
  }
  void pick;
  return { format: "erd-schema", version: 1, dialect: "mysql", tables, relationships };
}

/** 품질 비교에 쓰는 문서 묶음 */
export function benchmarkSchemas(): { label: string; doc: ErdDocument }[] {
  const out: { label: string; doc: ErdDocument }[] = [];
  const sizes = [10, 15, 20, 25, 30, 40];
  let seed = 7;
  for (const size of sizes) {
    for (let k = 0; k < 4; k++) {
      seed = (seed * 48271) % 2147483647;
      out.push({ label: `${size}t#${k}`, doc: randomSchema(seed, size) });
    }
  }
  return out;
}
