/**
 * 픽셀 큰까마귀(Raven) 스프라이트 (44×31, 오른쪽 비행 8프레임).
 * 뒷날개·몸통·앞날개를 순서대로 겹쳐 입체적인 날갯짓 주기를 만든다. 한 칸 = 1픽셀.
 * 글자 하나가 색 하나다 ('.'은 투명).
 */

export const CROW_COLS = 44;
export const CROW_ROWS = 31;

export const CROW_PALETTE: Record<string, string> = {
  O: "#090c14", // 칠흑 윤곽선·심연 음영
  D: "#12192b", // 어두운 속깃·뒷날개
  B: "#1d2944", // 기본 청흑색 깃털
  M: "#2e426c", // 중간 청남색 볼륨
  H: "#506da6", // 이리데선스(청회색) 광택
  S: "#8aaae2", // 날개 칼날 끝 반사광
  K: "#2a3446", // 부리·발톱 어두운 흑철색
  G: "#556680", // 부리 중간 강철색
  L: "#94a8c4", // 윗부리 능선 반사광
  E: "#f59e0b", // 호박금빛 눈
  R: "#fef9c3", // 예리한 안광 코어
};

type Layer = { rows: string[]; x: number; y: number };

/** 수평 순항 자세 (쐐기형 꼬리깃 + 유선형 가슴 + 접어 쥔 발톱 + 흑철 매부리) */
const BODY_STD: string[] = [
  "...........................OOOOOO...........",
  ".........................OOBMMMMHOOO........",
  "........................OOBBMMMMMMHHO.......",
  ".......................OOOBBMMOERLLGOOO.....",
  ".....................OOOBBMMMMBBOOGGLLGOO...",
  "..................OOOBBBMMMMMMMBBBOOKKKKGLO.",
  ".......OOOOO....OOBBBBMMMMMMMMMMBBOOOOOOOKO.",
  "..OOOOOBMMMBBOOOBBBBBBBMMMMMMMMMMBBO.....O..",
  ".OOBBBBBMMMMMBBBBBBBBBBBBMMMMMMMMBBO........",
  "..OOOOBBBBDDDDBBBBBBBBBBBBBMMMMMBBO.........",
  ".....OOOOODDDDDDBBBBBBBBBBBBBBBOOO..........",
  "..........OOOOOOBBBBBBBBBBBBBOO.............",
  "................OOOBBBBBBBBOO...............",
  "..................OOOKGGKOOO................",
  "...................OOOO.OOO.................",
];

/** 날개를 높이 치켜들며 앞으로 길게 뻗는 자세 */
const BODY_STRETCH: string[] = [
  "............................OOOOOO..........",
  "..........................OOBMMMMHOOO.......",
  ".........................OOBBMMMMMMHHO......",
  "........................OOOBBMMOERLLGOOO....",
  "......................OOOBBMMMMBBOOGGLLGOO..",
  "..................OOOOBBBMMMMMMMBBBOOKKKKGLO",
  "......OOOOOO....OOBBBBBMMMMMMMMMMBBOOOOOOOKO",
  ".OOOOOBMMMMBBOOOBBBBBBBBMMMMMMMMMMBBO.....O.",
  "OOBBBBBMMMMMMBBBBBBBBBBBBBMMMMMMMBBO........",
  ".OOOOOBBBBBDDDDBBBBBBBBBBBBBMMMMBBO.........",
  "......OOOOODDDDDDBBBBBBBBBBBBBBOOO..........",
  "...........OOOOOOBBBBBBBBBBBBOO.............",
  ".................OOOBBBBBBBOO...............",
  "...................OOOKGGKOO................",
  "....................OOOO.OO.................",
];

/** 날개를 강하게 내리쳐 양력으로 가슴이 솟고 꼬리로 균형을 잡는 자세 */
const BODY_ARCH: string[] = [
  "...........................OOOOOO...........",
  ".........................OOBMMMMHOOO........",
  "........................OOBBMMMMMMHHO.......",
  ".......................OOOBBMMOERLLGOOO.....",
  ".....................OOOBBMMMMBBOOGGLLGOO...",
  "..................OOOBBBMMMMMMMBBBOOKKKKGLO.",
  "...........OOOOOOOBBBBMMMMMMMMMMBBOOOOOOOKO.",
  "......OOOOOBMMMMBBBBBBBMMMMMMMMMMBBO.....O..",
  "..OOOOBBBBBBMMMMBBBBBBBBMMMMMMMMMBBO........",
  ".OOBBBBBBBBBBDDDDBBBBBBBBBBMMMMMBBO.........",
  "..OOOOOOOODDDDDDDDBBBBBBBBBBBBBOOO..........",
  "......OOOOOOO.OOOOBBBBBBBBBBBOO.............",
  ".................OOOBBBBBBBOO...............",
  "...................OOOKGGKOO................",
  "....................OOOO.OO.................",
];

/** 몸통 너머로 겹쳐 보이는 반대편(안쪽) 날개 */
const FAR_WING = {
  up0: {
    x: 22,
    y: 8,
    rows: ["...OOOOO....", "..ODDDDDO...", ".ODDDDDDBO..", ".ODDDDDDBO.."],
  },
  up1: {
    x: 21,
    y: 2,
    rows: [
      ".....OOOOOO.....",
      "...OODDDDDDO....",
      "..OODDDDDDDBO...",
      ".OODDDDDDBBDBO..",
      ".ODDDDDDBBBDBO..",
      ".ODDDDDDBBBDBO..",
      ".ODDDDDDDDDDBO..",
      "..ODDDDDDDDDO...",
      "..ODDDDDDDDO....",
      "...ODDDDDDO.....",
    ],
  },
  up2: {
    x: 23,
    y: 1,
    rows: [
      "....OOOOOO......",
      "..OODDDDDDOO....",
      ".OODDDDDDBDBO...",
      ".ODDDDDDBBBDBO..",
      ".ODDDDDDBBBDBO..",
      ".ODDDDDDDDDDBO..",
      "..ODDDDDDDDDBO..",
      "..ODDDDDDDDDO...",
      "...ODDDDDDDO....",
      "...ODDDDDDO.....",
    ],
  },
} satisfies Record<string, Layer>;

/** 앞쪽 주 날개 (8프레임 각각 고유 조형) */
const NEAR_WING = {
  /** 높이 치켜든 상승 흑익 (정지 화면에서도 기본 자세로 쓰인다) */
  up1: {
    x: 7,
    y: 2,
    rows: [
      "...........OOOOOOO......",
      "........OOOHHHHHHSO.....",
      ".....OOOBBBMMMMMMHSO....",
      "..OOOBBBBBBMMMMBMMHO....",
      ".OOBBBBBDBBBMMBBBMMHO...",
      "..OOOOOOOOOBBBMMBMMHO...",
      "......OOOBBBBBMMBBMMHO..",
      ".......OOOOOBBBMMBMMHO..",
      ".........OOOBBBBMMMMMHO.",
      "..........OOOOBBBMMMMHO.",
      "............OOBBBBMMMHO.",
      "............OOBBBBBBMHO.",
      ".............OOBBBBBBBO.",
      ".............OOBBBBBBBO.",
      "..............OOBBBBBO..",
      "...............OOOOOO...",
    ],
  },
  /** 최고점 아펙스: 손목 관절이 앞으로 휘며 내리치기 직전의 장력 */
  up2: {
    x: 6,
    y: 1,
    rows: [
      "..............OOOOOOO.....",
      "..........OOOOHHHHHHSO....",
      "......OOOOBBBBMMMMMMHSO...",
      "...OOOBBBBBBBBMMMMBMMMHO..",
      ".OOBBBBBBDBBBBBMMBBBMMHO..",
      "..OOOOOOOOOOBBBBBMMBBMMHO.",
      ".......OOOBBBBBBMMBBBMMHO.",
      "........OOOOOBBBBMMBBMMHO.",
      "..........OOOBBBBBMMMMMHO.",
      "...........OOOOBBBBMMMMHO.",
      ".............OOBBBBBMMMHO.",
      "..............OOBBBBBMMHO.",
      "..............OOBBBBBBBO..",
      "..............OOBBBBBBBO..",
      "..............OOBBBBBBO...",
      "...............OOOOOOO....",
    ],
  },
  /** 파워 다운스트로크: 초승달 모양으로 앞·아래를 크게 가르는 주 비행깃 */
  down3: {
    x: 8,
    y: 14,
    rows: [
      "..........OOOOOOOOOO......",
      "........OOBBMMMMMMHSOO....",
      "......OOBBBBBBMMMMMMHSOO..",
      "....OOBBBBBBBBBMMMMMMMHSO.",
      "..OOBBBBBDBBBBBBMMMMMMMHSO",
      ".OOBBBBOOOOBBBBBDBBMMMMHSO",
      "..OOOO..OOBBBBBBBBBBMMMHSO",
      ".......OOBBBBOOBBBBBMMMHO.",
      "........OOOO..OOBBBBMMHO..",
      "...........OOBBBBOOBMMHO..",
      "............OOOOOOBBMMHO..",
      "..............OOBBBBMHO...",
      "...............OOOOBSHO...",
      ".................OOBSO....",
      "..................OOO.....",
    ],
  },
  /** 깊은 내리치기 팔로스루: 몸 아래 뒤쪽으로 감아 친 낫 모양 칼날 끝 */
  down4: {
    x: 9,
    y: 14,
    rows: [
      ".........OOOOOOOOO.....",
      ".......OOBBMMMMMMHOO...",
      "......OOBBBBBMMMMMHSO..",
      ".....OOBBBBBBBMMMMMHSO.",
      "....OOBBBBDBBBBMMMMMHSO",
      "...OOBBBOOBBBBBBMMMMHSO",
      "....OOO..OOBBBBDBBMMHO.",
      "........OOBBBOOBBBMMHO.",
      ".........OOO..OBBBMHO..",
      "............OOBBBBMHO..",
      ".............OOOBMHO...",
      "..............OOBSHO...",
      ".............OOBSHO....",
      "............OOBSOO.....",
      ".............OOO.......",
    ],
  },
  /** 리커버리 폴드: 공기 저항을 줄이며 옆구리로 접어 올림 */
  fold5: {
    x: 8,
    y: 13,
    rows: [
      "..........OOOOOOOOO....",
      ".......OOOHHHHHHHHSO...",
      "....OOOBBBMMMMMMMMHHO..",
      "..OOBBBBBBBBMMMMMMMHO..",
      ".OOBBBBBDBBBBBDBBBMMBO.",
      "..OOOOOOOBBBBBBBBBBBBO.",
      "........OOOOOBBBBBBBBO.",
      "............OOOOOBBBO..",
      "................OOOO...",
    ],
  },
  /** 활공 전개: 뒤쪽으로 길고 예리하게 날개를 폄 */
  glide6: {
    x: 5,
    y: 11,
    rows: [
      "............OOOOOOOOOO..",
      "........OOOOHHHHHHHHHSO.",
      "....OOOOBBBBMMMMMMMMMHHO",
      ".OOOBBBBBBBBMMMMBBBBMMHO",
      "..OOOOOOBBBBBDBBBBBBBBO.",
      ".......OOOOOOOBBBBBBBBO.",
      "..............OOOOOOOO..",
    ],
  },
  /** 고속 순항 활공 */
  cruise7: {
    x: 4,
    y: 10,
    rows: [
      ".............OOOOOOOOOOO.",
      ".........OOOOHHHHHHHHHHSO",
      ".....OOOOBBBBMMMMMMMMMMHO",
      ".OOOOBBBBBBBBMMMMBBBBMMHO",
      "..OOOOOOOBBBBBDBBBBBBBBO.",
      ".........OOOOOOBBBBBBBBO.",
      "...............OOOOOOOO..",
    ],
  },
  /** 다음 상승 스트로크 진입 */
  up0: {
    x: 5,
    y: 8,
    rows: [
      ".............OOOOOOOOOO..",
      ".........OOOOHHHHHHHHHSO.",
      ".....OOOOBBBBMMMMMMMMMHHO",
      "..OOOBBBBBBBBMMMMBBBBMMHO",
      ".OOBBBBBDBBBBBBBBBBMMBMHO",
      "..OOOOOOOOOBBBBBDBBBBBBO.",
      ".........OOOOOOOBBBBBBBO.",
      "...............OOBBBBBO..",
      "................OOOOOO...",
    ],
  },
} satisfies Record<string, Layer>;

/** 날갯짓 한 주기 (8프레임). 0번 프레임은 정지 상태에서도 돋보이는 상승 흑익 자세다 */
const FLIGHT: {
  body: string[];
  bodyY: number;
  farWing?: keyof typeof FAR_WING;
  nearWing: keyof typeof NEAR_WING;
  shadowWidth: number;
}[] = [
  { body: BODY_STRETCH, bodyY: 12, farWing: "up1", nearWing: "up1", shadowWidth: 18 },
  { body: BODY_STRETCH, bodyY: 12, farWing: "up2", nearWing: "up2", shadowWidth: 18 },
  { body: BODY_ARCH, bodyY: 10, nearWing: "down3", shadowWidth: 15 },
  { body: BODY_ARCH, bodyY: 9, nearWing: "down4", shadowWidth: 13 },
  { body: BODY_ARCH, bodyY: 9, nearWing: "fold5", shadowWidth: 14 },
  { body: BODY_STD, bodyY: 10, nearWing: "glide6", shadowWidth: 16 },
  { body: BODY_STD, bodyY: 11, nearWing: "cruise7", shadowWidth: 18 },
  { body: BODY_STD, bodyY: 11, farWing: "up0", nearWing: "up0", shadowWidth: 18 },
];

export const CROW_FRAME_COUNT = FLIGHT.length;

export type CrowPixel = { x: number; y: number; color: string };
/** shadow: 바닥 그림자 (가운데 칸과 너비) */
export type CrowFrame = { pixels: CrowPixel[]; shadow: { x: number; width: number } };

const SHADOW_CENTER = 23;

function stamp(grid: (string | null)[][], layer: Layer) {
  layer.rows.forEach((row, r) => {
    [...row].forEach((ch, c) => {
      if (ch === ".") return;
      const y = layer.y + r;
      const x = layer.x + c;
      if (y >= 0 && y < CROW_ROWS && x >= 0 && x < CROW_COLS) grid[y]![x] = ch;
    });
  });
}

/**
 * i번째 비행 프레임.
 * `blink`가 켜지면 활공 구간의 첫 프레임에서는 매섭게 눈을 감고, 다음 프레임에서는 안광이 번뜩인다.
 */
export function crowFrame(index: number, blink = false): CrowFrame {
  const normalized = index % FLIGHT.length;
  const step = FLIGHT[normalized]!;
  const grid: (string | null)[][] = Array.from({ length: CROW_ROWS }, () =>
    Array<string | null>(CROW_COLS).fill(null),
  );

  if (step.farWing) stamp(grid, FAR_WING[step.farWing]);
  stamp(grid, { rows: step.body, x: 0, y: step.bodyY });
  stamp(grid, NEAR_WING[step.nearWing]);

  if (blink) {
    for (let y = 0; y < CROW_ROWS; y++) {
      for (let x = 0; x < CROW_COLS; x++) {
        if (grid[y]![x] !== "E") continue;
        if (normalized === FLIGHT.length - 2) {
          // 찰나의 실눈 깜빡임
          grid[y]![x] = "D";
          if (x + 1 < CROW_COLS && grid[y]![x + 1] === "R") grid[y]![x + 1] = "K";
        } else {
          // 눈을 뜨며 스치는 예리한 금백색 안광
          grid[y]![x] = "R";
          if (x - 1 >= 0 && grid[y]![x - 1] === "O") grid[y]![x - 1] = "E";
        }
      }
    }
  }

  const pixels: CrowPixel[] = [];
  grid.forEach((row, y) =>
    row.forEach((ch, x) => {
      if (ch) pixels.push({ x, y, color: CROW_PALETTE[ch]! });
    }),
  );
  return { pixels, shadow: { x: SHADOW_CENTER, width: step.shadowWidth } };
}
