import { describe, expect, it } from "vitest";
import { noticeDuration } from "./NoticeToast";

describe("알림 표시 시간", () => {
  it("안내는 3초, 오류는 7초에 문제 줄마다 1초 더하고 12초를 넘지 않는다", () => {
    expect(noticeDuration({ tone: "info", title: "저장했습니다" })).toBe(3000);
    expect(noticeDuration({ tone: "error", title: "실패" })).toBe(7000);
    expect(noticeDuration({ tone: "error", title: "실패", lines: ["a", "b"] })).toBe(9000);
    expect(noticeDuration({ tone: "error", title: "실패", lines: Array(20).fill("x") })).toBe(
      12_000,
    );
  });
});
