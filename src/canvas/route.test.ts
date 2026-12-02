import { describe, expect, it } from "vitest";
import {
  anchorPoint,
  GAP,
  laneValueAfterDrag,
  nearestAnchor,
  orthogonalRoute,
  segmentsOf,
  slideAnchor,
  splitHalves,
} from "./route";

const card = { x: 100, y: 100, width: 200, height: 120 };

describe("관계선 경로", () => {
  const child = { p: { x: 100, y: 50 }, side: "right" as const };
  const parent = { p: { x: 500, y: 250 }, side: "left" as const };

  it("마주 보면 가운데 세로 구간에서 꺾이고 그 구간을 옮길 수 있다", () => {
    const r = orthogonalRoute(child, parent);
    expect(r.lane).toMatchObject({ axis: "x", value: 300, min: 100 + GAP, max: 500 - GAP });
    expect(r.points).toEqual([
      { x: 100, y: 50 },
      { x: 300, y: 50 },
      { x: 300, y: 250 },
      { x: 500, y: 250 },
    ]);
  });

  it("저장된 구간 위치는 두 카드 사이 범위로 맞춘다", () => {
    expect(orthogonalRoute(child, parent, { x: 900 }).lane?.value).toBe(500 - GAP);
  });

  it("일직선이면 옮길 구간이 없다", () => {
    const r = orthogonalRoute(child, { p: { x: 500, y: 50 }, side: "left" });
    expect(r.lane).toBeNull();
  });

  it("같은 쪽으로 나가면 바깥으로 돌아 들어온다", () => {
    const r = orthogonalRoute(
      { p: { x: 300, y: 50 }, side: "right" },
      { p: { x: 320, y: 200 }, side: "right" },
    );
    expect(r.lane).toMatchObject({ axis: "x", value: 320 + GAP });
  });

  it("서로 등지면 가로 구간을 위아래로 옮긴다", () => {
    const r = orthogonalRoute(
      { p: { x: 500, y: 50 }, side: "right" },
      { p: { x: 100, y: 250 }, side: "left" },
      { y: 400 },
    );
    expect(r.lane).toMatchObject({ axis: "y", value: 400 });
    expect(r.points[2]).toEqual({ x: 500 + GAP, y: 400 });
  });

  it("위·아래 변끼리는 가로 구간에서 꺾는다", () => {
    const r = orthogonalRoute(
      { p: { x: 100, y: 100 }, side: "bottom" },
      { p: { x: 300, y: 400 }, side: "top" },
    );
    expect(r.lane).toMatchObject({ axis: "y", value: 250 });
    expect(r.points).toEqual([
      { x: 100, y: 100 },
      { x: 100, y: 250 },
      { x: 300, y: 250 },
      { x: 300, y: 400 },
    ]);
  });

  it("옆 변과 위 변은 앞이 트여 있으면 ㄱ자로 바로 잇는다", () => {
    const r = orthogonalRoute(
      { p: { x: 100, y: 100 }, side: "right" },
      { p: { x: 300, y: 300 }, side: "top" },
    );
    expect(r.lane).toBeNull();
    expect(r.points).toEqual([
      { x: 100, y: 100 },
      { x: 300, y: 100 },
      { x: 300, y: 300 },
    ]);
  });

  it("ㄱ자로 못 이으면 끝점 앞으로 돌아 들어온다 (시작점이 위/아래여도)", () => {
    const r = orthogonalRoute(
      { p: { x: 300, y: 100 }, side: "top" },
      { p: { x: 100, y: 300 }, side: "right" },
    );
    expect(r.points[0]).toEqual({ x: 300, y: 100 });
    expect(r.points[1]).toEqual({ x: 300, y: 100 - GAP });
    expect(r.points[r.points.length - 1]).toEqual({ x: 100, y: 300 });
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1]!;
      const b = r.points[i]!;
      expect(a.x === b.x || a.y === b.y).toBe(true); // 모두 직각 구간
    }
  });
});

describe("선 끝 위치", () => {
  it("카드 테두리에서 포인터와 가장 가까운 변·위치를 고른다", () => {
    expect(nearestAnchor(card, { x: 203, y: 90 })).toEqual({ side: "top", offset: 104 / 200 });
    expect(nearestAnchor(card, { x: 320, y: 160 })).toEqual({ side: "right", offset: 64 / 120 });
    expect(nearestAnchor(card, { x: 150, y: 215 })).toEqual({ side: "bottom", offset: 48 / 200 });
    expect(nearestAnchor(card, { x: 105, y: 170 }).side).toBe("left");
  });

  it("모서리에는 딱 붙지 않는다", () => {
    expect(nearestAnchor(card, { x: 80, y: 80 })).toEqual({ side: "top", offset: 8 / 200 });
  });

  it("변 위치를 캔버스 좌표로 바꾼다", () => {
    expect(anchorPoint(card, { side: "bottom", offset: 0.25 })).toEqual({ x: 150, y: 220 });
    expect(anchorPoint(card, { side: "left", offset: 0.5 })).toEqual({ x: 100, y: 160 });
  });
});

describe("선 나누기와 끌기", () => {
  it("경로를 길이 기준 절반으로 나눈다", () => {
    const halves = splitHalves([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]);
    expect(halves.childHalf).toBe("M 0 0 L 100 0");
    expect(halves.parentHalf).toBe("M 100 0 L 100 100");
  });

  it("잡은 지점에서 움직인 만큼 옮기고, 이동량은 8px 단위, 결과는 범위 안으로 맞춘다", () => {
    const lane = orthogonalRoute(
      { p: { x: 100, y: 50 }, side: "right" },
      { p: { x: 500, y: 250 }, side: "left" },
    ).lane!;
    const grab = { x: 120, y: 50 };
    expect(laneValueAfterDrag(lane, lane.value, grab, { x: 120, y: 90 })).toBe(300);
    expect(laneValueAfterDrag(lane, lane.value, grab, { x: 163, y: 50 })).toBe(340);
    expect(laneValueAfterDrag(lane, lane.value, grab, { x: -500, y: 50 })).toBe(100 + GAP);
  });
});

describe("끝 구간 밀기", () => {
  it("끝점을 붙은 변을 따라 민다 (이동량 8px 단위, 모서리는 띄움)", () => {
    const bottom = { p: { x: 150, y: 220 }, side: "bottom" as const };
    expect(slideAnchor(card, bottom, 43)).toEqual({ side: "bottom", offset: 90 / 200 });
    expect(slideAnchor(card, bottom, -500)).toEqual({ side: "bottom", offset: 8 / 200 });
    const right = { p: { x: 300, y: 130 }, side: "right" as const };
    expect(slideAnchor(card, right, 16)).toEqual({ side: "right", offset: 46 / 120 });
  });

  it("첫 구간은 시작점에서 붙은 변의 바깥 방향으로 나간다", () => {
    const r = orthogonalRoute(
      { p: { x: 100, y: 100 }, side: "bottom" },
      { p: { x: 300, y: 300 }, side: "left" },
    );
    const [first] = segmentsOf(r.points);
    expect(first!.a).toEqual({ x: 100, y: 100 });
    expect(first!.b.x).toBe(100); // 세로 구간
  });
});

describe("카드를 피하는 기본 경로", () => {
  it("아래 변 → 옆 변으로 돌아갈 때 세로 구간이 시작 카드를 가로지르지 않는다", () => {
    // 시작: 오른쪽 카드(420~680)의 아래 변, 끝: 왼쪽 카드의 오른쪽 변(x=300)
    const startCard = { x: 420, y: 246, width: 260, height: 137 };
    const r = orthogonalRoute(
      { p: { x: 572, y: 383 }, side: "bottom" },
      { p: { x: 300, y: 272 }, side: "right" },
      undefined,
      { s: startCard },
    );
    expect(r.lane?.axis).toBe("x");
    expect(r.lane!.value).toBe((300 + 420) / 2);
  });
});
