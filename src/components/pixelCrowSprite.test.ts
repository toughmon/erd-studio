import { describe, expect, it } from "vitest";
import { CROW_FOOT_CENTER } from "./PixelCrow";
import { CROW_COLS, CROW_FRAME_COUNT, CROW_ROWS, crowFrame } from "./pixelCrowSprite";

describe("pixelCrowSprite", () => {
  it("모든 프레임의 픽셀이 유효한 색과 테두리 여백 안에 들어간다", () => {
    expect(CROW_FRAME_COUNT).toBeGreaterThanOrEqual(8);
    expect(CROW_FOOT_CENTER).toBeGreaterThan(0);
    expect(CROW_FOOT_CENTER).toBeLessThan(CROW_COLS);

    for (const blink of [false, true]) {
      for (let i = 0; i < CROW_FRAME_COUNT; i++) {
        const frame = crowFrame(i, blink);
        expect(frame.pixels.length).toBeGreaterThan(150);
        expect(frame.shadow.width).toBeGreaterThan(0);
        for (const p of frame.pixels) {
          expect(p.color).toMatch(/^#[0-9a-f]{6}$/i);
          expect(p.x).toBeGreaterThanOrEqual(0);
          expect(p.x).toBeLessThan(CROW_COLS);
          // 위아래 1칸은 다크 모드 바깥 윤곽선(rim)과 그림자 자리로 남겨 둔다
          expect(p.y).toBeGreaterThanOrEqual(1);
          expect(p.y).toBeLessThan(CROW_ROWS - 2);
        }
      }
    }
  });

  it("활공 프레임에서 깜빡임·안광 변형이 기본 프레임과 다르게 그려진다", () => {
    for (const i of [CROW_FRAME_COUNT - 2, CROW_FRAME_COUNT - 1]) {
      const normal = crowFrame(i, false).pixels;
      const accented = crowFrame(i, true).pixels;
      expect(accented).not.toEqual(normal);
    }
  });
});
