import {
  Braces,
  Check,
  CircleAlert,
  Database,
  FileUp,
  LoaderCircle,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { AcpProgress } from "../bindings/AcpProgress";
import type { AcpStatus } from "../bindings/AcpStatus";
import type { SourceKind } from "../bindings/SourceKind";
import {
  type AppError,
  cancelImport,
  getAcpStatus,
  importWithAgent,
  pickImportFile,
  toAppError,
} from "../lib/ipc";
import { useFocusTrap } from "../components/useFocusTrap";
import { useDiagramStore } from "../model/store";
import {
  applyProgress,
  displayPercent,
  type ImportProgress,
  startProgress,
} from "./importProgress";

/** Rust `MAX_AGENT_SOURCE_BYTES`와 같은 값. 실제 검사는 Rust가 한다 */
const FALLBACK_MAX_BYTES = 256 * 1024;

const KIND_LABEL: Record<SourceKind, string> = { sql: "SQL", json: "JSON" };

const PLACEHOLDER: Record<SourceKind, string> = {
  sql: "CREATE TABLE member (\n  member_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '회원ID',\n  email VARCHAR(255) NOT NULL,\n  PRIMARY KEY (member_id)\n);",
  json: '{\n  "tables": [\n    { "name": "member", "columns": [{ "name": "member_id", "type": "bigint", "primaryKey": true }] }\n  ]\n}',
};

type Source = { text: string; fileName: string | null; encoding: string | null };
type Phase =
  | { kind: "edit" }
  | {
      kind: "running";
      /** 마지막으로 받은 진행 이벤트 (단계 설명용) */
      last: AcpProgress | null;
      tracker: ImportProgress;
      startedAt: number;
    }
  | { kind: "error"; error: AppError };

/** SQL·JSON 원문을 받아 Claude Code(ACP)로 ERD를 만드는 창 */
export function ImportDialog({ kind: initialKind }: { kind: SourceKind }) {
  const closeImport = useDiagramStore((s) => s.closeImport);
  const loadDocument = useDiagramStore((s) => s.loadDocument);
  const showNotice = useDiagramStore((s) => s.showNotice);
  const hasTables = useDiagramStore((s) => s.screen === "editor" && s.document.tables.length > 0);

  const [kind, setKind] = useState<SourceKind>(initialKind);
  const [source, setSource] = useState<Source>({ text: "", fileName: null, encoding: null });
  const [status, setStatus] = useState<AcpStatus | null | "loading">("loading");
  const [phase, setPhase] = useState<Phase>({ kind: "edit" });
  const textRef = useRef<HTMLTextAreaElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useFocusTrap(boxRef);

  useEffect(() => {
    let alive = true;
    getAcpStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => alive && setStatus(null));
    textRef.current?.focus();
    return () => {
      alive = false;
    };
  }, []);

  const running = phase.kind === "running";
  const maxBytes = status && status !== "loading" ? status.maxSourceBytes : FALLBACK_MAX_BYTES;
  const bytes = useMemo(() => new TextEncoder().encode(source.text).length, [source.text]);
  const tooLarge = bytes > maxBytes;
  const agentReady = status !== "loading" && !!status?.available;
  const canSubmit = agentReady && !running && source.text.trim() !== "" && !tooLarge;

  const close = () => {
    if (running) void cancelImport();
    closeImport();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && phase.kind !== "running") closeImport();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase.kind, closeImport]);

  const pickFile = async () => {
    try {
      const picked = await pickImportFile(kind);
      if (!picked) return;
      setSource({ text: picked.text, fileName: picked.fileName, encoding: picked.encoding });
      setPhase({ kind: "edit" });
      if (picked.hadErrors) {
        showNotice({
          tone: "info",
          title: "일부 글자를 읽지 못해 대체 문자(�)로 바꿨습니다",
          lines: [`${picked.fileName} · ${picked.encoding}`],
        });
      }
    } catch (e) {
      setPhase({ kind: "error", error: toAppError(e) });
    }
  };

  const submit = async () => {
    if (!canSubmit) return;
    const startedAt = Date.now();
    setPhase({
      kind: "running",
      last: null,
      tracker: startProgress(source.text.length, startedAt),
      startedAt,
    });
    try {
      const { document, missingTables, expectedTables } = await importWithAgent(
        { kind, text: source.text, sourceName: source.fileName ?? undefined },
        (progress) => {
          const now = Date.now();
          setPhase((p) =>
            p.kind === "running"
              ? { ...p, last: progress, tracker: applyProgress(p.tracker, progress, now) }
              : p,
          );
        },
      );
      loadDocument(document, null);
      closeImport();
      const summary = `테이블 ${document.tables.length}개, 관계 ${document.relationships.length}개를 가져왔습니다`;
      const short =
        missingTables.length === 0 &&
        expectedTables !== null &&
        kind === "json" &&
        document.tables.length < expectedTables;
      if (missingTables.length > 0) {
        showNotice({
          tone: "error",
          title: `${summary} — 원문의 테이블 ${missingTables.length}개가 빠졌습니다`,
          lines: [
            `빠진 테이블: ${missingTables.slice(0, 20).join(", ")}${missingTables.length > 20 ? " 외" : ""}`,
            "다시 가져오거나, 빠진 테이블만 따로 가져와 확인하세요.",
          ],
        });
      } else if (short) {
        showNotice({
          tone: "error",
          title: `${summary} — 원문에서 테이블로 보이는 것은 ${expectedTables}개입니다`,
          lines: ["빠진 테이블이 없는지 확인하세요."],
        });
      } else {
        showNotice({
          tone: "info",
          title: summary,
          lines: ["Claude Code가 만든 결과입니다. 내용을 확인한 뒤 사용하세요."],
        });
      }
    } catch (e) {
      const error = toAppError(e);
      setPhase(error.code === "cancelled" ? { kind: "edit" } : { kind: "error", error });
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-6">
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-title"
        className="flex max-h-full w-full max-w-[760px] flex-col rounded-xl border border-line bg-surface text-ink shadow-modal"
      >
        <header className="flex items-center gap-3 border-b border-line px-4 py-3">
          <Sparkles size={16} className="text-accent" aria-hidden />
          <h2 id="import-title" className="text-[14px] font-semibold">
            {KIND_LABEL[kind]} 가져오기
          </h2>
          <span className="text-[12px] text-ink-3">Claude Code로 ERD 만들기</span>
          <div className="ml-auto flex items-center rounded-md border border-line bg-field p-0.5">
            {(["sql", "json"] as const).map((k) => (
              <button
                key={k}
                type="button"
                disabled={running}
                onClick={() => setKind(k)}
                aria-pressed={kind === k}
                className={`flex h-6 items-center gap-1 rounded px-2 text-[12px] ${
                  kind === k ? "bg-accent font-medium text-white" : "text-ink-2 hover:text-ink"
                } disabled:opacity-50`}
              >
                {k === "sql" ? <Database size={12} /> : <Braces size={12} />}
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={close}
            className="rounded p-1 text-ink-3 hover:bg-hover hover:text-ink"
            aria-label="닫기"
          >
            <X size={16} />
          </button>
        </header>

        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4">
          <div className="flex gap-2 rounded-lg border border-pk/40 bg-pk/10 px-3 py-2 text-[12px]">
            <ShieldAlert size={15} className="mt-px shrink-0 text-pk" aria-hidden />
            <p>
              <span className="font-semibold">외부 전송 안내</span> — 아래 내용은 Claude Code를 거쳐
              Anthropic 서버로 전송됩니다. 사내 보안 정책상 외부로 보내도 되는 스키마만 가져오세요.
              앱의 다른 기능은 계속 오프라인으로 동작합니다.
            </p>
          </div>

          <AgentStatusLine status={status} />

          {phase.kind === "running" ? (
            <ProgressView last={phase.last} tracker={phase.tracker} startedAt={phase.startedAt} />
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 text-[12px]">
                <button
                  type="button"
                  onClick={pickFile}
                  className="flex h-7 items-center gap-1.5 rounded-md border border-line px-2 hover:bg-hover"
                >
                  <FileUp size={14} />
                  파일 선택…
                </button>
                {source.fileName ? (
                  <span className="truncate text-ink-2">
                    <span className="font-mono text-ink">{source.fileName}</span>
                    {source.encoding ? ` · ${source.encoding}` : ""}
                  </span>
                ) : (
                  <span className="text-ink-3">또는 아래에 붙여 넣으세요</span>
                )}
                <span
                  className={`ml-auto shrink-0 font-mono text-[11px] ${tooLarge ? "text-danger" : "text-ink-3"}`}
                >
                  {formatBytes(bytes)} / {formatBytes(maxBytes)}
                </span>
              </div>
              <textarea
                ref={textRef}
                value={source.text}
                onChange={(e) =>
                  setSource({ text: e.target.value, fileName: null, encoding: null })
                }
                placeholder={PLACEHOLDER[kind]}
                spellCheck={false}
                aria-label={`${KIND_LABEL[kind]} 원문`}
                className="h-[300px] w-full resize-none rounded-lg border border-line bg-field p-3 font-mono text-[12px] leading-5 text-ink outline-none placeholder:text-ink-3 focus:border-accent"
              />
              {tooLarge ? (
                <p className="text-[12px] text-danger">
                  한 번에 보낼 수 있는 크기를 넘었습니다. 스크립트를 나눠서 가져오세요.
                </p>
              ) : null}
            </div>
          )}

          {phase.kind === "error" ? <ErrorBox error={phase.error} /> : null}
        </div>

        <footer className="flex items-center gap-2 border-t border-line px-4 py-3">
          <p className="text-[12px] text-ink-3">
            {hasTables
              ? "지금 열린 다이어그램은 가져온 결과로 바뀝니다."
              : "가져온 결과는 새 다이어그램으로 열립니다."}
          </p>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              onClick={running ? () => void cancelImport() : close}
              className="h-8 rounded-md border border-line px-3 text-[13px] hover:bg-hover"
            >
              {running ? "변환 취소" : "닫기"}
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={!canSubmit}
              className="flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[13px] font-medium text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {running ? (
                <LoaderCircle size={14} className="animate-spin" />
              ) : (
                <Sparkles size={14} />
              )}
              Claude Code로 변환
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

function AgentStatusLine({ status }: { status: AcpStatus | null | "loading" }) {
  if (status === "loading") {
    return <p className="text-[12px] text-ink-3">Claude Code 연동 확인 중…</p>;
  }
  if (status === null) {
    return (
      <p className="text-[12px] text-danger">
        데스크톱 앱에서만 쓸 수 있습니다 (브라우저 미리보기에서는 동작하지 않습니다).
      </p>
    );
  }
  if (!status.available) {
    return <p className="text-[12px] text-danger">{status.message}</p>;
  }
  return (
    <p className="truncate text-[12px] text-ink-3">
      실행 방법: <span className="font-mono text-ink-2">{status.launcher}</span>
    </p>
  );
}

const STEPS = ["에이전트 실행", "Claude Code 연결", "변환 요청", "결과 받기", "검증"] as const;

function stepOf(stage: ImportProgress["stage"]): number {
  switch (stage) {
    case "pending":
    case "starting":
      return 0;
    case "connected":
      return 1;
    case "requesting":
    case "thinking":
      return 2;
    case "receiving":
      return 3;
    case "validating":
    case "retrying":
      return 4;
  }
}

function ProgressView({
  last,
  tracker,
  startedAt,
}: {
  last: AcpProgress | null;
  tracker: ImportProgress;
  startedAt: number;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);
  const current = stepOf(tracker.stage);
  const percent = displayPercent(tracker, now);
  const seconds = Math.max(0, Math.round((now - startedAt) / 1000));

  return (
    <div className="flex h-[336px] flex-col justify-center gap-5 rounded-lg border border-line bg-field px-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-end gap-3">
          <span className="font-mono text-[32px] leading-none font-semibold text-ink tabular-nums">
            {percent}%
          </span>
          <span className="pb-0.5 text-[13px] text-ink-2">{countsOf(tracker, last)}</span>
          <span className="ml-auto pb-0.5 font-mono text-[12px] text-ink-3 tabular-nums">
            {formatElapsed(seconds)}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="가져오기 진행률"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-2 overflow-hidden rounded-full bg-line"
        >
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-500 ease-out"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>

      <ol className="flex flex-col gap-2">
        {STEPS.map((label, i) => {
          const done = i < current;
          const active = i === current;
          return (
            <li key={label} className="flex items-center gap-2.5 text-[13px]">
              <StepIcon done={done} active={active} />
              <span className={done || active ? "text-ink" : "text-ink-3"}>{label}</span>
              {active ? (
                <span className="truncate text-[12px] text-ink-3">{detailOf(last)}</span>
              ) : null}
            </li>
          );
        })}
      </ol>
      <p className="text-[12px] text-ink-3">
        테이블이 많으면 몇 분 걸릴 수 있습니다. 처음 실행할 때는 어댑터를 내려받느라 더 걸립니다.
      </p>
    </div>
  );
}

/** 진행률 옆에 보일 숫자: 받은 테이블 수 / 원문 테이블 수 */
function countsOf(tracker: ImportProgress, last: AcpProgress | null): string {
  const expected = tracker.expectedTables;
  if (tracker.stage === "receiving" || tracker.stage === "validating") {
    const shown = expected ? Math.min(tracker.tables, expected) : tracker.tables;
    const tables = expected ? `테이블 ${shown} / ${expected}` : `테이블 ${tracker.tables}개`;
    const chars = last?.stage === "receiving" ? ` · ${last.chars.toLocaleString()}자` : "";
    return tracker.retried ? `재요청 결과 · ${tables}${chars}` : `${tables}${chars}`;
  }
  if (tracker.stage === "retrying" && last?.stage === "retrying") {
    return `문제 ${last.problems}건 수정 요청`;
  }
  return "";
}

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}분 ${s}초` : `${s}초`;
}

function StepIcon({ done, active }: { done: boolean; active: boolean }): ReactNode {
  if (done) {
    return (
      <span className="flex size-5 items-center justify-center rounded-full bg-success text-white">
        <Check size={12} />
      </span>
    );
  }
  if (active) {
    return <LoaderCircle size={20} className="animate-spin text-accent" />;
  }
  return <span className="size-5 rounded-full border border-line-strong" />;
}

function detailOf(progress: AcpProgress | null): string {
  switch (progress?.stage) {
    case "starting":
      return progress.launcher;
    case "connected":
      return progress.agent;
    case "thinking":
      return "Claude가 스키마를 분석하고 있습니다";
    case "receiving":
      return "Claude가 ERD 문서를 작성하고 있습니다";
    case "retrying":
      return `문제 ${progress.problems}건을 고쳐 달라고 다시 요청하는 중`;
    default:
      return "";
  }
}

function ErrorBox({ error }: { error: AppError }) {
  return (
    <div className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[12px]">
      <p className="flex items-center gap-1.5 font-medium text-danger">
        <CircleAlert size={14} aria-hidden />
        {error.message}
      </p>
      {error.issues.length > 0 ? (
        <ul className="mt-1.5 max-h-28 space-y-0.5 overflow-y-auto pl-5 font-mono text-[11px] text-ink-2">
          {error.issues.map((issue) => (
            <li key={`${issue.path}:${issue.message}`}>
              {issue.path}: {issue.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
}
