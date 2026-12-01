import { describe, expect, it } from "vitest";
import type { AcpProgress } from "../bindings/AcpProgress";
import { applyProgress, displayPercent, startProgress } from "./importProgress";

const receiving = (
  tables: number,
  expectedTables: number | null,
  chars = 0,
  attempt = 0,
): AcpProgress => ({ stage: "receiving", chars, tables, expectedTables, attempt });

describe("import progress", () => {
  it("결과를 받는 동안 받은 테이블 수 비율로 20~90%를 채운다", () => {
    let s = startProgress(1000, 0);
    s = applyProgress(s, { stage: "connected", agent: "Claude" }, 0);
    s = applyProgress(s, { stage: "requesting" }, 0);
    s = applyProgress(s, receiving(0, 40), 0);
    expect(displayPercent(s, 0)).toBe(20);
    s = applyProgress(s, receiving(20, 40), 0);
    expect(displayPercent(s, 0)).toBe(55);
    s = applyProgress(s, receiving(40, 40), 0);
    expect(displayPercent(s, 0)).toBe(90);
    s = applyProgress(s, { stage: "validating" }, 0);
    expect(displayPercent(s, 0)).toBe(90);
  });

  it("테이블 수를 모르면 받은 글자 수로 추정하고 90%를 넘기지 않는다", () => {
    let s = startProgress(1000, 0);
    s = applyProgress(s, receiving(0, null, 700), 0);
    expect(displayPercent(s, 0)).toBe(55); // 700 / (1000 × 1.4) = 0.5
    s = applyProgress(s, receiving(0, null, 99_999), 0);
    expect(displayPercent(s, 0)).toBe(90);
  });

  it("기다리는 단계는 시간이 지나면 구간 안에서만 오른다", () => {
    let s = startProgress(1000, 0);
    s = applyProgress(s, { stage: "requesting" }, 0);
    expect(displayPercent(s, 0)).toBe(10);
    expect(displayPercent(s, 30_000)).toBe(16);
    expect(displayPercent(s, 10 * 60_000)).toBeLessThanOrEqual(20);
  });

  it("다시 요청해도 뒤로 가지 않고, 완료 전에는 99%를 넘지 않는다", () => {
    let s = startProgress(1000, 0);
    s = applyProgress(s, receiving(10, 10), 0);
    s = applyProgress(s, { stage: "validating" }, 0);
    s = applyProgress(s, { stage: "retrying", problems: 2 }, 0);
    s = applyProgress(s, { stage: "requesting" }, 0);
    expect(displayPercent(s, 0)).toBe(91);
    s = applyProgress(s, receiving(0, 10, 0, 1), 0);
    expect(displayPercent(s, 0)).toBe(94);
    s = applyProgress(s, receiving(10, 10, 0, 1), 0);
    s = applyProgress(s, { stage: "validating" }, 0);
    expect(displayPercent(s, 0)).toBe(99);
    expect(displayPercent(s, 60_000)).toBe(99);
  });

  it("받은 테이블이 예상보다 많아도 범위를 넘지 않는다", () => {
    let s = startProgress(1000, 0);
    s = applyProgress(s, receiving(50, 40), 0);
    expect(displayPercent(s, 0)).toBe(90);
  });
});
