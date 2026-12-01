/**
 * 가져오기 진행률(%) 계산.
 *
 * 에이전트는 전체 작업량을 알려 주지 않으므로 단계별 구간을 정해 둔다.
 * - 실행·연결·요청 대기: 구간 안에서 시간이 지날수록 천천히 오른다 (멈춘 것처럼 보이지 않게)
 * - 결과 받기: 원문 테이블 수 대비 받은 테이블 수. 셀 수 없으면 받은 글자 수로 추정한다
 * 표시는 뒤로 가지 않는다. 실제 완료 전에는 99%를 넘지 않는다.
 */
import type { AcpProgress } from "../bindings/AcpProgress";

export type ImportProgress = {
  stage: AcpProgress["stage"] | "pending";
  /** 지금까지 확정된 진행률 (0~99) */
  percent: number;
  /** 현재 단계에 들어온 시각 (ms) */
  stageAt: number;
  /** 고쳐 달라고 다시 요청했는지 */
  retried: boolean;
  tables: number;
  expectedTables: number | null;
  /** 원문 글자 수 (테이블 수를 모를 때 추정용) */
  sourceChars: number;
};

/** 결과 JSON 길이 ≈ 원문 길이 × 이 값 (테이블 수를 모를 때만 쓴다) */
const OUTPUT_PER_SOURCE_CHAR = 1.4;

type Range = { from: number; to: number; tauMs: number };

/** 기다리는 단계의 구간. tau가 지나면 구간의 약 63%까지 오른다 */
function waitingRange(state: ImportProgress): Range | null {
  if (state.retried) {
    return state.stage === "retrying" || state.stage === "requesting" || state.stage === "thinking"
      ? { from: 91, to: 94, tauMs: 30_000 }
      : null;
  }
  switch (state.stage) {
    case "pending":
    case "starting":
      return { from: 0, to: 6, tauMs: 20_000 };
    case "connected":
      return { from: 8, to: 10, tauMs: 10_000 };
    case "requesting":
    case "thinking":
      return { from: 10, to: 20, tauMs: 30_000 };
    default:
      return null;
  }
}

export function startProgress(sourceChars: number, now: number): ImportProgress {
  return {
    stage: "pending",
    percent: 0,
    stageAt: now,
    retried: false,
    tables: 0,
    expectedTables: null,
    sourceChars,
  };
}

export function applyProgress(
  state: ImportProgress,
  progress: AcpProgress,
  now: number,
): ImportProgress {
  const next: ImportProgress = {
    ...state,
    stage: progress.stage,
    stageAt: progress.stage === state.stage ? state.stageAt : now,
  };
  let target = 0;
  switch (progress.stage) {
    case "starting":
      target = 0;
      break;
    case "connected":
      target = 8;
      break;
    case "requesting":
    case "thinking":
      target = next.retried ? 91 : 10;
      break;
    case "receiving": {
      next.tables = progress.tables;
      next.expectedTables = progress.expectedTables;
      const fraction =
        progress.expectedTables && progress.expectedTables > 0
          ? progress.tables / progress.expectedTables
          : progress.chars / Math.max(1, state.sourceChars * OUTPUT_PER_SOURCE_CHAR);
      const [from, to] = progress.attempt > 0 ? [94, 98] : [20, 90];
      target = from + (to - from) * Math.min(1, Math.max(0, fraction));
      break;
    }
    case "validating":
      target = next.retried ? 99 : 90;
      break;
    case "retrying":
      next.retried = true;
      target = 91;
      break;
  }
  next.percent = Math.min(99, Math.max(state.percent, target));
  return next;
}

/** 화면에 보여 줄 진행률 (정수). 기다리는 단계에서는 시간에 따라 조금씩 오른다 */
export function displayPercent(state: ImportProgress, now: number): number {
  const range = waitingRange(state);
  let value = state.percent;
  if (range) {
    const elapsed = Math.max(0, now - state.stageAt);
    const eased = range.from + (range.to - range.from) * (1 - Math.exp(-elapsed / range.tauMs));
    value = Math.max(value, eased);
  }
  return Math.min(99, Math.floor(value));
}
