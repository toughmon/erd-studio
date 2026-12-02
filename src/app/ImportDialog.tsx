import {
  Braces,
  Check,
  CircleAlert,
  Database,
  FileUp,
  FolderOpen,
  LoaderCircle,
  ShieldAlert,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { AcpProgress } from "../bindings/AcpProgress";
import { CROW_FOOT_CENTER, PixelCrow } from "../components/PixelCrow";
import { CROW_COLS, CROW_ROWS } from "../components/pixelCrowSprite";
import type { AcpStatus } from "../bindings/AcpStatus";
import type { AgentProfile } from "../bindings/AgentProfile";
import type { SourceKind } from "../bindings/SourceKind";
import {
  type AppError,
  cancelImport,
  getAcpStatus,
  importWithAgent,
  listAgentProfiles,
  openDocument,
  pickImportFile,
  toAppError,
} from "../lib/ipc";
import { useFocusTrap } from "../components/useFocusTrap";
import { existingTablesFor, type ImportPlan, nothingToSend, planImport } from "../model/importPlan";
import { canvasAspect } from "../model/layout";
import {
  applyRemovals,
  isEmptyRemovals,
  mergeImported,
  type Removals,
  removalsFor,
} from "../model/merge";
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
  const applyMerged = useDiagramStore((s) => s.applyMerged);
  const askConfirm = useDiagramStore((s) => s.askConfirm);
  const document = useDiagramStore((s) => s.document);
  const dirty = useDiagramStore((s) => s.dirty);
  const baseName = useDiagramStore((s) => s.fileName);
  const hasTables = useDiagramStore((s) => s.screen === "editor" && s.document.tables.length > 0);
  /** 기존 다이어그램이 있을 때: 새 부분만 더할지(기본), 통째로 바꿀지 */
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const merging = hasTables && mode === "merge";
  /** 합칠 때 원문에 없는 테이블·컬럼·관계는 지운다 (원문에 맞추기) */
  const [prune, setPrune] = useState(true);
  const pruning = merging && prune;

  const [kind, setKind] = useState<SourceKind>(initialKind);
  const [source, setSource] = useState<Source>({ text: "", fileName: null, encoding: null });
  const [status, setStatus] = useState<AcpStatus | null | "loading">("loading");
  const [phase, setPhase] = useState<Phase>({ kind: "edit" });
  /** 이 Mac의 Claude Code 계정들. 토큰을 다 쓰면 다른 계정으로 바꿔 가져온다 */
  const [profiles, setProfiles] = useState<AgentProfile[]>([]);
  const [profileId, setProfileId] = useState<string | null>(() => loadProfileChoice());
  const profile = profiles.find((p) => p.id === profileId) ?? profiles[0] ?? null;
  const textRef = useRef<HTMLTextAreaElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useFocusTrap(boxRef);

  useEffect(() => {
    let alive = true;
    getAcpStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => alive && setStatus(null));
    listAgentProfiles()
      .then((list) => alive && setProfiles(list))
      .catch(() => alive && setProfiles([]));
    textRef.current?.focus();
    return () => {
      alive = false;
    };
  }, []);

  const running = phase.kind === "running";
  const maxBytes = status && status !== "loading" ? status.maxSourceBytes : FALLBACK_MAX_BYTES;
  // 새 부분만 가져올 때는 이미 있는 테이블을 빼고 보낸다 (토큰 절약)
  const plan = useMemo<ImportPlan | null>(
    () => (merging && source.text.trim() ? planImport(kind, source.text, document) : null),
    [merging, kind, source.text, document],
  );
  const sendText = plan?.text ?? source.text;
  const bytes = useMemo(() => new TextEncoder().encode(sendText).length, [sendText]);
  const tooLarge = bytes > maxBytes;
  const agentReady = status !== "loading" && !!status?.available;
  const nothingNew = !!plan && nothingToSend(plan);
  const canSubmit = agentReady && !running && source.text.trim() !== "" && !tooLarge && !nothingNew;
  // 보내기 전에 미리 보여 줄 지울 것 (JSON에서 보낸 테이블의 관계는 결과를 받아야 알 수 있다)
  const removals = useMemo(
    () => (plan && pruning ? removalsFor(document, plan) : null),
    [plan, pruning, document],
  );
  /** 더할 것은 없고 지울 것만 있으면 에이전트 없이 바로 맞춘다 */
  const localOnly = nothingNew && !!removals && !isEmptyRemovals(removals);

  const applyLocal = () => {
    if (!plan || running) return;
    const current = useDiagramStore.getState().document;
    const removed = removalsFor(current, plan);
    applyMerged(applyRemovals(current, removed));
    closeImport();
    showNotice({
      tone: "info",
      title: `원문에 맞췄습니다: ${describeRemovals(removed)}를 지웠습니다`,
      lines: [...removalLines(removed), "에이전트는 부르지 않았습니다. 되돌리려면 ⌘Z / Ctrl+Z"],
    });
  };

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

  const submit = () => {
    if (!canSubmit) return;
    if (hasTables && !merging && dirty) {
      askConfirm({
        title: "저장하지 않은 변경 사항이 있습니다",
        message: "가져온 결과로 바꾸면 지금 문서의 변경 내용은 사라집니다. 계속할까요?",
        confirmLabel: "바꾸고 계속",
        onConfirm: () => void run(),
      });
      return;
    }
    void run();
  };

  const run = async () => {
    const startedAt = Date.now();
    const sentPlan = plan;
    const sentPruning = pruning;
    setPhase({
      kind: "running",
      last: null,
      tracker: startProgress(sendText.length, startedAt),
      startedAt,
    });
    try {
      const {
        document: result,
        missingTables,
        expectedTables,
      } = await importWithAgent(
        {
          kind,
          text: sendText,
          sourceName: source.fileName ?? undefined,
          existingTables: sentPlan ? existingTablesFor(sentPlan, document) : undefined,
          profile: profile?.id,
        },
        (progress) => {
          const now = Date.now();
          setPhase((p) =>
            p.kind === "running"
              ? { ...p, last: progress, tracker: applyProgress(p.tracker, progress, now) }
              : p,
          );
        },
      );

      let summary: string;
      const notes: string[] = [];
      if (sentPlan) {
        // 가져오는 동안 고친 내용도 살리도록 지금 문서에 합친다
        const current = useDiagramStore.getState().document;
        const merged = mergeImported(current, result, canvasAspect());
        const removed = sentPruning
          ? removalsFor(merged.document, sentPlan, result)
          : { tables: [], columns: [], relationships: [] };
        applyMerged(applyRemovals(merged.document, removed));
        const { addedTables, addedColumns, extendedTables, addedRelationships } = merged.summary;
        summary =
          addedTables.length + addedColumns + addedRelationships === 0
            ? "새로 추가할 내용이 없었습니다"
            : `새 테이블 ${addedTables.length}개, 컬럼 ${addedColumns}개, 관계 ${addedRelationships}개를 추가했습니다`;
        if (!isEmptyRemovals(removed)) {
          summary += ` · ${describeRemovals(removed)}를 지웠습니다`;
          notes.push(...removalLines(removed));
        }
        if (extendedTables.length > 0) {
          notes.push(`컬럼을 더한 테이블: ${listNames(extendedTables)}`);
        }
        const skipped = sentPlan.tables.filter((t) => t.status === "same").length;
        if (skipped > 0) notes.push(`이미 있는 테이블 ${skipped}개는 보내지 않았습니다`);
        notes.push("남은 테이블의 위치·선·내용은 그대로입니다. 되돌리려면 ⌘Z / Ctrl+Z");
      } else {
        loadDocument(result, null);
        summary = `테이블 ${result.tables.length}개, 관계 ${result.relationships.length}개를 가져왔습니다`;
        notes.push("Claude Code가 만든 결과입니다. 내용을 확인한 뒤 사용하세요.");
      }
      closeImport();
      const short =
        missingTables.length === 0 &&
        expectedTables !== null &&
        kind === "json" &&
        result.tables.length < expectedTables;
      if (missingTables.length > 0) {
        showNotice({
          tone: "error",
          title: `${summary} — 원문의 테이블 ${missingTables.length}개가 빠졌습니다`,
          lines: [
            `빠진 테이블: ${listNames(missingTables)}`,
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
        showNotice({ tone: "info", title: summary, lines: notes });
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

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <AgentStatusLine status={status} />
            {profiles.length > 0 ? (
              <ProfilePicker
                profiles={profiles}
                value={profile}
                disabled={running}
                onChange={(id) => {
                  setProfileId(id);
                  saveProfileChoice(id);
                }}
              />
            ) : null}
          </div>

          {!hasTables && !running ? (
            <BasePicker
              onOpen={async () => {
                try {
                  const opened = await openDocument();
                  if (opened) loadDocument(opened.document, opened.fileName, opened.handle);
                } catch (e) {
                  setPhase({ kind: "error", error: toAppError(e) });
                }
              }}
            />
          ) : null}

          {hasTables && !running ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="text-[12px] text-ink-2">
                기준{" "}
                <span className="font-medium text-ink">{baseName ?? "저장 안 된 다이어그램"}</span>
                <span className="text-ink-3"> · 테이블 {document.tables.length}개</span>
              </span>
              <ModePicker mode={mode} onChange={setMode} />
              {merging ? (
                <label className="flex items-center gap-1.5 text-[12px] text-ink-2">
                  <input
                    type="checkbox"
                    checked={prune}
                    onChange={(e) => setPrune(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  원문에 없는 테이블·컬럼·관계는 지우기
                </label>
              ) : null}
            </div>
          ) : null}

          {phase.kind === "running" ? (
            <ProgressView
              kind={kind}
              last={phase.last}
              tracker={phase.tracker}
              startedAt={phase.startedAt}
            />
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
              {plan ? <PlanLine plan={plan} removals={removals} /> : null}
              {tooLarge ? (
                <p className="text-[12px] text-danger">
                  한 번에 보낼 수 있는 크기를 넘었습니다. 스크립트를 나눠서 가져오세요.
                </p>
              ) : null}
            </div>
          )}

          {phase.kind === "error" ? (
            <ErrorBox error={phase.error} canSwitchAccount={profiles.length > 1} />
          ) : null}
        </div>

        <footer className="flex items-center gap-2 border-t border-line px-4 py-3">
          <p className="text-[12px] text-ink-3">
            {pruning
              ? "원문에 맞춰 새 것은 더하고 없는 것은 지웁니다. 남는 테이블의 배치와 선은 그대로입니다."
              : merging
                ? "새 테이블·컬럼·관계만 지금 다이어그램에 더합니다. 기존 배치와 선은 그대로입니다."
                : hasTables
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
            {localOnly ? (
              <button
                type="button"
                onClick={applyLocal}
                title="더할 것이 없어 에이전트를 부르지 않고 바로 지웁니다"
                className="flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[13px] font-medium text-white hover:bg-accent-hover"
              >
                원문에 맞추기
              </button>
            ) : (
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
                {running ? "변환 중…" : "Claude Code로 변환"}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

function listNames(names: string[]): string {
  return `${names.slice(0, 20).join(", ")}${names.length > 20 ? " 외" : ""}`;
}

/** 열린 다이어그램이 없을 때: 기존 ERD 파일을 열어 그 위에 합칠 수 있게 한다 */
function BasePicker({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-line bg-field px-3 py-2 text-[12px]">
      <span className="text-ink-2">
        열린 다이어그램이 없어 <span className="font-medium text-ink">전체를 새로 만듭니다.</span>{" "}
        기존 ERD에 바뀐 부분만 반영하려면 먼저 여세요.
      </span>
      <button
        type="button"
        onClick={onOpen}
        className="ml-auto flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface px-2 whitespace-nowrap text-ink hover:bg-hover"
      >
        <FolderOpen size={14} aria-hidden />
        기존 ERD 열기…
      </button>
    </div>
  );
}

/** 기존 다이어그램에 새 부분만 더할지, 통째로 바꿀지 */
function ModePicker({
  mode,
  onChange,
}: {
  mode: "merge" | "replace";
  onChange: (mode: "merge" | "replace") => void;
}) {
  const options: ["merge" | "replace", string, string][] = [
    [
      "merge",
      "기존에 합치기",
      "이미 있는 테이블은 보내지 않고 바뀐 부분만 반영합니다. 기존 배치와 선은 그대로",
    ],
    ["replace", "통째로 바꾸기", "원문 전체를 보내고 결과로 다이어그램을 바꿉니다"],
  ];
  return (
    <div className="flex items-center gap-2 text-[12px]">
      <span className="text-ink-3">가져오는 방식</span>
      <div className="flex items-center rounded-md border border-line bg-field p-0.5" role="group">
        {options.map(([value, label, title]) => (
          <button
            key={value}
            type="button"
            title={title}
            aria-pressed={mode === value}
            onClick={() => onChange(value)}
            className={`h-6 rounded px-2.5 whitespace-nowrap ${
              mode === value
                ? "bg-raised font-medium text-ink shadow-sm"
                : "text-ink-2 hover:text-ink"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 보내기 전에: 원문 중 무엇을 보내고 무엇을 건너뛰는지 */
function describeRemovals(r: Removals): string {
  return [
    r.tables.length > 0 ? `테이블 ${r.tables.length}개` : null,
    r.columns.length > 0 ? `컬럼 ${r.columns.length}개` : null,
    r.relationships.length > 0 ? `관계 ${r.relationships.length}개` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

function removalLines(r: Removals): string[] {
  return [
    r.tables.length > 0 ? `지운 테이블: ${listNames(r.tables)}` : null,
    r.columns.length > 0
      ? `지운 컬럼: ${listNames(r.columns.map((c) => `${c.table}.${c.column}`))}`
      : null,
  ].filter((l): l is string => l !== null);
}

/** 보내기 전에: 원문 중 무엇을 보내고 무엇을 건너뛰는지, 무엇을 지우는지 */
function PlanLine({ plan, removals }: { plan: ImportPlan; removals: Removals | null }) {
  const removeLine =
    removals && !isEmptyRemovals(removals) ? (
      <p
        className="text-[12px] text-danger"
        title={[
          ...removalLines(removals),
          ...(removals.relationships.length > 0
            ? [
                `지울 관계: ${listNames(
                  removals.relationships.map((r) => `${r.from.table} → ${r.to.table}`),
                )}`,
              ]
            : []),
        ].join("\n")}
      >
        원문에 없어 지울 것: <span className="font-medium">{describeRemovals(removals)}</span>
        {removals.tables.length > 0 ? ` (${listNames(removals.tables)})` : ""}
      </p>
    ) : null;
  return (
    <div className="flex flex-col gap-0.5">
      <SendLine plan={plan} />
      {removeLine}
      {!plan.understood && removals ? (
        <p className="text-[12px] text-ink-3">원문을 읽지 못해 지울 것은 정하지 않습니다.</p>
      ) : null}
    </div>
  );
}

function SendLine({ plan }: { plan: ImportPlan }) {
  if (!plan.understood) {
    return (
      <p className="text-[12px] text-ink-3">
        원문에서 테이블을 찾지 못해 전체를 보냅니다. 결과에서 새 부분만 더합니다.
      </p>
    );
  }
  const fresh = plan.tables.filter((t) => t.status === "new");
  const changed = plan.tables.filter((t) => t.status === "changed");
  const same = plan.tables.filter((t) => t.status === "same");
  if (fresh.length + changed.length === 0) {
    return (
      <p className="text-[12px] text-ink-2">
        원문의 테이블 {same.length}개가 모두 다이어그램에 있습니다. 새로 더할 내용은 없습니다.
      </p>
    );
  }
  const detail = [
    fresh.length > 0 ? `새 테이블: ${listNames(fresh.map((t) => t.name))}` : null,
    changed.length > 0
      ? `바뀐 테이블: ${changed
          .map((t) => (t.newColumns.length > 0 ? `${t.name}(+${t.newColumns.join(", ")})` : t.name))
          .join(", ")}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <p className="text-[12px] text-ink-2" title={detail}>
      <span className="font-medium text-ink">
        {fresh.length > 0 ? `새 테이블 ${fresh.length}개` : ""}
        {fresh.length > 0 && changed.length > 0 ? " · " : ""}
        {changed.length > 0 ? `바뀐 테이블 ${changed.length}개` : ""}
      </span>
      만 보냅니다
      {same.length > 0 ? ` (이미 있는 ${same.length}개는 건너뜀 — 토큰 절약)` : ""}
    </p>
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

/** 진행 화면 까마귀 크기 (한 칸 = 4px) */
const CROW_SCALE = 4;
/** 까마귀 그림 위쪽의 빈 칸 수 (뛰어오를 자리). 말풍선은 이만큼 내려 머리 바로 위에 둔다 */
const CROW_HEADROOM = 4;
/** 말풍선이 차지하는 높이 (머리 위 빈 칸과 겹치는 부분을 뺀 만큼) */
const BUBBLE_SPACE = 12;

/** 까마귀가 말풍선으로 알려 주는 지금 하는 일 */
function crowSays(stage: ImportProgress["stage"], kind: SourceKind): string {
  switch (stage) {
    case "pending":
    case "starting":
      return "에이전트를 깨우는 중";
    case "connected":
      return "Claude Code와 연결했어요";
    case "requesting":
    case "thinking":
      return `${KIND_LABEL[kind]}을 읽는 중`;
    case "receiving":
      return "ERD를 그리는 중";
    case "validating":
      return "꼼꼼히 확인하는 중";
    case "retrying":
      return "틀린 곳을 다시 고치는 중";
  }
}

export function ProgressView({
  kind,
  last,
  tracker,
  startedAt,
}: {
  kind: SourceKind;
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
  // 말풍선이 오른쪽 끝에서 잘리지 않게, 절반을 넘으면 까마귀 오른쪽 끝에 맞춘다
  const bubbleAlign = percent > 50 ? "right-0" : "left-0";
  const dots = ".".repeat((Math.floor(now / 500) % 3) + 1);

  return (
    <div className="flex min-h-[336px] flex-col justify-center gap-4 rounded-lg border border-line bg-field px-6 py-4">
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
        <div>
          {/* 진행 막대 위를 깡충거리며 따라가는 까마귀. 말풍선으로 지금 하는 일을 알려 준다 */}
          <div className="relative" style={{ height: (CROW_ROWS - 1) * CROW_SCALE + BUBBLE_SPACE }}>
            <div
              className="absolute bottom-0 transition-[left] duration-500 ease-out"
              style={{
                left: `clamp(0px, calc(${percent}% - ${CROW_FOOT_CENTER * CROW_SCALE}px), calc(100% - ${CROW_COLS * CROW_SCALE}px))`,
                marginBottom: -CROW_SCALE,
              }}
            >
              <div
                style={{ bottom: `calc(100% - ${CROW_HEADROOM * CROW_SCALE}px)` }}
                className={`absolute ${bubbleAlign} rounded-md border border-line-strong bg-surface px-2 py-0.5 text-[12px] font-medium whitespace-nowrap text-ink shadow-sm`}
                aria-live="polite"
              >
                {crowSays(tracker.stage, kind)}
                <span className="inline-block w-4 text-left" aria-hidden>
                  {dots}
                </span>
              </div>
              <PixelCrow
                scale={CROW_SCALE}
                shadow={false}
                label={`${KIND_LABEL[kind]} 가져오는 중`}
              />
            </div>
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
      </div>

      <ol className="flex flex-col gap-1.5">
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

const PROFILE_KEY = "erd-studio.agentProfile";

function loadProfileChoice(): string | null {
  try {
    return localStorage.getItem(PROFILE_KEY);
  } catch {
    return null;
  }
}

function saveProfileChoice(id: string) {
  try {
    localStorage.setItem(PROFILE_KEY, id);
  } catch {
    // 저장하지 못해도 이번 창에서는 고른 계정을 쓴다
  }
}

function profileLabel(p: AgentProfile): string {
  return `${p.email ?? "계정 정보 없음"} (${p.source})`;
}

/** 가져오기에 쓸 Claude Code 계정. 토큰을 다 쓰면 다른 계정으로 바꾼다 */
function ProfilePicker({
  profiles,
  value,
  disabled,
  onChange,
}: {
  profiles: AgentProfile[];
  value: AgentProfile | null;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  return (
    <label className="ml-auto flex min-w-0 items-center gap-1.5 text-[12px] text-ink-3">
      <UserRound size={13} aria-hidden />
      계정
      <select
        value={value?.id ?? ""}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        title={value?.organization ?? undefined}
        className="h-7 max-w-[300px] min-w-0 truncate rounded-md border border-line bg-field px-1.5 text-ink outline-none focus:border-accent disabled:opacity-50"
      >
        {profiles.map((p) => (
          <option key={p.id} value={p.id}>
            {profileLabel(p)}
          </option>
        ))}
      </select>
    </label>
  );
}

function ErrorBox({ error, canSwitchAccount }: { error: AppError; canSwitchAccount: boolean }) {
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
      {canSwitchAccount && (error.code === "agent" || error.code === "agent_auth") ? (
        <p className="mt-1.5 text-ink-2">
          사용량 한도에 걸렸다면 위의 <span className="font-medium text-ink">계정</span>을 다른
          계정으로 바꿔 다시 변환해 보세요.
        </p>
      ) : null}
    </div>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
}
