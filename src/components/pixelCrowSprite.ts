/**
 * 픽셀 까마귀 스프라이트.
 * 몸통·날개·발·눈을 겹쳐서 프레임을 만든다 (오른쪽을 본다). 한 칸 = 1픽셀.
 * 글자 하나가 색 하나다 ('.'은 투명).
 */

export const CROW_COLS = 26;
export const CROW_ROWS = 23;

export const CROW_PALETTE: Record<string, string> = {
  K: "#141821", // 윤곽
  B: "#2e3649", // 몸
  L: "#414d69", // 배 (밝은 쪽)
  H: "#6f7fa8", // 머리 반짝임
  D: "#1f2534", // 날개
  E: "#58668f", // 날개 끝 반짝임
  W: "#ffffff", // 눈 흰자
  P: "#0b0d12", // 눈동자
  Y: "#fbbf24", // 윗부리
  y: "#d97706", // 아랫부리
  C: "#fb7185", // 볼
  F: "#f59e0b", // 발
};

type Layer = { rows: string[]; x: number; y: number };

/** 동그란 몸 (왼쪽 끝 세 칸은 꼬리, 오른쪽 끝은 부리) */
const BODY: string[] = [
  ".........K..K..........",
  "..........KKK..........",
  "........KKKKKKK........",
  "......KKBBBBBBBKK......",
  ".....KBBBBBBBBBBBK.....",
  "....KBBBBBBBBBBBBBK....",
  "....KBBBBBBBBBBBBBK....",
  "...KBBBBBBBBBBBBBBBKYY.",
  "...KBBBBBBBBBBBBBBBKYYY",
  "KK.KBBBBBBBBBBBBBBBKyy.",
  "KBKKBBBBBBBBBBBBBBBK...",
  ".KBBBBBBBBBBBLLLLBK....",
  "..KKBBBBBBBLLLLLLBK....",
  "....KKBBBBBBBBBBKK.....",
  "......KKKKKKKKKK.......",
];

const SHINE: Layer = { rows: ["HH", "H."], x: 7, y: 4 };
const EYE: Layer = { rows: [".WW.", "WWPP", "WWPP", ".WW."], x: 14, y: 6 };
/** 눈 감기: 웃는 눈(^) */
const BLINK: Layer = { rows: ["BBBB", "BKKB", "KBBK", "BBBB"], x: 14, y: 6 };
const CHEEK: Layer = { rows: ["CC"], x: 14, y: 10 };

const WING = {
  down: { rows: [".KKKKK.", "KDDDDDK", "KDDDDEK", ".KDDEK.", "..KKK.."], x: 5, y: 8 },
  mid: { rows: ["KKKKKK..", "KDDDDDKK", ".KKDDDEK", "...KKKK."], x: 3, y: 7 },
  // 등 위로 비스듬히 든 날개
  up: {
    rows: ["KK.......", "KDKK.....", ".KDDKK...", ".KDDDDKK.", "..KDDDDEK", "...KKKKKK"],
    x: 2,
    y: 3,
  },
} satisfies Record<string, Layer>;

const FEET = {
  stand: { rows: [".F..F.", "FF.FF."], x: 9, y: 15 },
  crouch: { rows: ["FF.FF."], x: 9, y: 16 },
  tucked: { rows: ["F..F"], x: 10, y: 15 },
} satisfies Record<string, Layer>;

/** 깡충 뛰는 한 주기: 몸 높이(위로 +), 날개, 발 */
const HOP: { lift: number; wing: keyof typeof WING; feet: keyof typeof FEET }[] = [
  { lift: 0, wing: "down", feet: "stand" },
  { lift: -1, wing: "down", feet: "crouch" },
  { lift: 2, wing: "up", feet: "tucked" },
  { lift: 4, wing: "mid", feet: "tucked" },
  { lift: 4, wing: "up", feet: "tucked" },
  { lift: 2, wing: "mid", feet: "tucked" },
  { lift: 1, wing: "down", feet: "stand" },
  { lift: -1, wing: "down", feet: "crouch" },
  { lift: 0, wing: "down", feet: "stand" },
  { lift: 0, wing: "down", feet: "stand" },
];

export const CROW_FRAME_COUNT = HOP.length;

export type CrowPixel = { x: number; y: number; color: string };
/** shadow: 발밑 그림자 (가운데 칸과 너비) */
export type CrowFrame = { pixels: CrowPixel[]; shadow: { x: number; width: number } };

/** 땅에 서 있을 때 몸통 맨 윗줄 */
const BODY_TOP = 5;
const BODY_LEFT = 1;
const SHADOW_CENTER = BODY_LEFT + 12;

function stamp(grid: (string | null)[][], layer: Layer, dx: number, dy: number) {
  layer.rows.forEach((row, r) => {
    [...row].forEach((ch, c) => {
      if (ch === ".") return;
      const y = layer.y + r + dy;
      const x = layer.x + c + dx;
      if (y >= 0 && y < CROW_ROWS && x >= 0 && x < CROW_COLS) grid[y]![x] = ch;
    });
  });
}

/** i번째 프레임 (blink면 눈을 감는다) */
export function crowFrame(index: number, blink = false): CrowFrame {
  const step = HOP[index % HOP.length]!;
  const grid: (string | null)[][] = Array.from({ length: CROW_ROWS }, () =>
    Array<string | null>(CROW_COLS).fill(null),
  );
  // 웅크릴 때(lift < 0)는 몸만 내려가고 발은 땅에 붙어 있다
  const bodyY = BODY_TOP - step.lift;
  const feetY = BODY_TOP - Math.max(step.lift, 0);
  stamp(grid, FEET[step.feet], BODY_LEFT, feetY);
  stamp(grid, { rows: BODY, x: 0, y: 0 }, BODY_LEFT, bodyY);
  stamp(grid, SHINE, BODY_LEFT, bodyY);
  stamp(grid, blink ? BLINK : EYE, BODY_LEFT, bodyY);
  stamp(grid, CHEEK, BODY_LEFT, bodyY);
  stamp(grid, WING[step.wing], BODY_LEFT, bodyY);

  const pixels: CrowPixel[] = [];
  grid.forEach((row, y) =>
    row.forEach((ch, x) => {
      if (ch) pixels.push({ x, y, color: CROW_PALETTE[ch]! });
    }),
  );
  // 높이 뛸수록 그림자가 작아진다
  const width = 12 - Math.max(step.lift, 0) * 1.5;
  return { pixels, shadow: { x: SHADOW_CENTER, width } };
}
