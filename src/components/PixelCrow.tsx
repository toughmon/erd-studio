import { memo, useEffect, useState } from "react";
import { useT } from "../i18n";
import {
  CROW_COLS,
  CROW_FRAME_COUNT,
  CROW_ROWS,
  type CrowFrame,
  crowFrame,
} from "./pixelCrowSprite";

/** 한 프레임 길이 */
const FRAME_MS = 95;
/** 몇 번 날갯짓할 때마다 한 번 안광을 번뜩일지 */
const BLINK_EVERY = 3;

/** 프레임마다 색별로 한 경로로 묶어 둔다 (픽셀마다 rect를 만들지 않게) */
type Painted = {
  paths: { color: string; d: string }[];
  /** 바깥 테두리 한 칸 (어두운 배경에서 윤곽이 묻히지 않게, 색은 테마가 정한다) */
  rim: string;
  shadow: CrowFrame["shadow"];
};

const cell = (x: number, y: number) => `M${x} ${y}h1v1h-1z`;

function paint(frame: CrowFrame): Painted {
  const byColor = new Map<string, string[]>();
  const filled = new Set<string>();
  for (const { x, y, color } of frame.pixels) {
    const list = byColor.get(color) ?? [];
    list.push(cell(x, y));
    byColor.set(color, list);
    filled.add(`${x},${y}`);
  }
  const rim = new Set<string>();
  for (const { x, y } of frame.pixels) {
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const key = `${x + dx},${y + dy}`;
      if (!filled.has(key)) rim.add(key);
    }
  }
  return {
    paths: [...byColor].map(([color, parts]) => ({ color, d: parts.join("") })),
    rim: [...rim]
      .map((key) => {
        const [x, y] = key.split(",").map(Number);
        return cell(x!, y!);
      })
      .join(""),
    shadow: frame.shadow,
  };
}

const FRAMES = Array.from({ length: CROW_FRAME_COUNT }, (_, i) => paint(crowFrame(i)));
const BLINK_FRAMES = Array.from({ length: CROW_FRAME_COUNT }, (_, i) => paint(crowFrame(i, true)));

/** 까마귀 몸체의 기준 중심 (칸 단위, 진행 막대 위에 맞출 때 쓴다) */
export const CROW_FOOT_CENTER = 24;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * 바람을 가르며 나는 도트 까마귀 (가져오기 같은 기다리는 화면에 쓴다).
 * `scale`은 한 칸의 화면 픽셀 수. 동작 줄이기 설정이면 날개를 펼친 채 멈춰 보인다.
 */
export const PixelCrow = memo(function PixelCrow({
  scale = 3,
  shadow = true,
  className,
  label,
}: {
  scale?: number;
  /** 바닥 그림자 (막대 위에 띄울 때는 끈다) */
  shadow?: boolean;
  className?: string;
  label?: string;
}) {
  const working = useT().common.working;
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    const timer = window.setInterval(() => setTick((t) => t + 1), FRAME_MS);
    return () => window.clearInterval(timer);
  }, []);

  const index = tick % CROW_FRAME_COUNT;
  const cycle = Math.floor(tick / CROW_FRAME_COUNT);
  // 순항 활공 구간인 마지막 두 프레임에서만 눈을 깜빡이고 안광을 번뜩인다
  const blink = cycle % BLINK_EVERY === BLINK_EVERY - 1 && index >= CROW_FRAME_COUNT - 2;
  const frame = (blink ? BLINK_FRAMES : FRAMES)[index]!;

  return (
    <svg
      role="img"
      aria-label={label ?? working}
      width={CROW_COLS * scale}
      height={CROW_ROWS * scale}
      viewBox={`0 0 ${CROW_COLS} ${CROW_ROWS}`}
      overflow="visible"
      shapeRendering="crispEdges"
      className={className}
    >
      {shadow ? (
        <rect
          x={frame.shadow.x - frame.shadow.width / 2}
          y={CROW_ROWS - 1}
          width={frame.shadow.width}
          height={1}
          fill="currentColor"
          opacity={0.18}
        />
      ) : null}
      <path d={frame.rim} fill="var(--crow-rim)" />
      {frame.paths.map((p) => (
        <path key={p.color} d={p.d} fill={p.color} />
      ))}
    </svg>
  );
});
