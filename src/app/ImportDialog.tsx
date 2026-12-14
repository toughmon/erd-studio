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
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { AcpProgress } from "../bindings/AcpProgress";
import { CROW_FOOT_CENTER, PixelCrow } from "../components/PixelCrow";
import { CROW_COLS, CROW_ROWS } from "../components/pixelCrowSprite";
import type { AcpStatus } from "../bindings/AcpStatus";
import type { AgentProfile } from "../bindings/AgentProfile";
import { loadProfileChoice, ProfilePicker, saveProfileChoice } from "../agent/profile";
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
import { type Messages, tr, useT } from "../i18n";
import {
  applyProgress,
  displayPercent,
  type ImportProgress,
  startProgress,
} from "./importProgress";

/** Rust `MAX_AGENT_SOURCE_BYTES`와 같은 값. 실제 검사는 Rust가 한다 */
const FALLBACK_MAX_BYTES = 256 * 1024;

const KIND_LABEL: Record<SourceKind, string> = { sql: "SQL", json: "JSON" };

function placeholder(kind: SourceKind, t: Messages): string {
  return kind === "sql"
    ? `CREATE TABLE member (\n  member_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '${t.importDialog.placeholderComment}',\n  email VARCHAR(255) NOT NULL,\n  PRIMARY KEY (member_id)\n);`
    : '{\n  "tables": [\n    { "name": "member", "columns": [{ "name": "member_id", "type": "bigint", "primaryKey": true }] }\n  ]\n}';
}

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
  const t = useT();
  const ti = t.importDialog;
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
      title: ti.localTitle(describeRemovals(removed)),
      lines: [...removalLines(removed), ti.localNoAgent],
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
          title: ti.replacedChars,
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
        title: t.common.unsavedTitle,
        message: ti.replaceMessage,
        confirmLabel: ti.replaceConfirm,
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
        const merged = mergeImported(
          current,
          result,
          canvasAspect(),
          kind === "sql" ? "all" : "comments",
        );
        const removed = sentPruning
          ? removalsFor(merged.document, sentPlan, result)
          : { tables: [], columns: [], relationships: [] };
        applyMerged(applyRemovals(merged.document, removed));
        const {
          addedTables,
          addedColumns,
          extendedTables,
          addedRelationships,
          updatedColumns,
          updatedTables,
        } = merged.summary;
        const added = addedTables.length + addedColumns + addedRelationships > 0;
        const updated = updatedTables.length > 0;
        summary = [
          added ? ti.added(addedTables.length, addedColumns, addedRelationships) : null,
          updated ? ti.updated(updatedTables.length, updatedColumns) : null,
        ]
          .filter(Boolean)
          .join(" · ");
        if (!summary) summary = ti.nothingNew;
        if (!isEmptyRemovals(removed)) {
          summary += ti.removedSuffix(describeRemovals(removed));
          notes.push(...removalLines(removed));
        }
        if (extendedTables.length > 0) {
          notes.push(ti.extended(listNames(extendedTables)));
        }
        if (updated) notes.push(ti.updatedList(listNames(updatedTables)));
        const skipped = sentPlan.tables.filter((t) => t.status === "same").length;
        if (skipped > 0) notes.push(ti.skipped(skipped));
        notes.push(ti.keptLayout);
      } else {
        loadDocument(result, null);
        summary = ti.imported(result.tables.length, result.relationships.length);
        notes.push(ti.checkResult);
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
          title: ti.missing(summary, missingTables.length),
          lines: [ti.missingList(listNames(missingTables)), ti.missingHint],
        });
      } else if (short) {
        showNotice({
          tone: "error",
          title: ti.short(summary, expectedTables ?? 0),
          lines: [ti.shortHint],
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
            {ti.title(KIND_LABEL[kind])}
          </h2>
          <span className="text-[12px] text-ink-3">{ti.subtitle}</span>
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
            aria-label={t.common.close}
          >
            <X size={16} />
          </button>
        </header>

        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4">
          <div className="flex gap-2 rounded-lg border border-pk/40 bg-pk/10 px-3 py-2 text-[12px]">
            <ShieldAlert size={15} className="mt-px shrink-0 text-pk" aria-hidden />
            <p>
              <span className="font-semibold">{ti.externalTitle}</span>
              {ti.externalBody}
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
                {ti.base}{" "}
                <span className="font-medium text-ink">{baseName ?? ti.unsavedDiagram}</span>
                <span className="text-ink-3">{ti.baseTables(document.tables.length)}</span>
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
                  {ti.prune}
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
                  {ti.pickFile}
                </button>
                {source.fileName ? (
                  <span className="truncate text-ink-2">
                    <span className="font-mono text-ink">{source.fileName}</span>
                    {source.encoding ? ` · ${source.encoding}` : ""}
                  </span>
                ) : (
                  <span className="text-ink-3">{ti.orPaste}</span>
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
                placeholder={placeholder(kind, t)}
                spellCheck={false}
                aria-label={ti.sourceLabel(KIND_LABEL[kind])}
                className="h-[300px] w-full resize-none rounded-lg border border-line bg-field p-3 font-mono text-[12px] leading-5 text-ink outline-none placeholder:text-ink-3 focus:border-accent"
              />
              {plan ? <PlanLine plan={plan} removals={removals} /> : null}
              {tooLarge ? <p className="text-[12px] text-danger">{ti.tooLarge}</p> : null}
            </div>
          )}

          {phase.kind === "error" ? (
            <ErrorBox error={phase.error} canSwitchAccount={profiles.length > 1} />
          ) : null}
        </div>

        <footer className="flex items-center gap-2 border-t border-line px-4 py-3">
          <p className="text-[12px] text-ink-3">
            {pruning
              ? ti.footerPrune
              : merging
                ? ti.footerMerge
                : hasTables
                  ? ti.footerReplace
                  : ti.footerNew}
          </p>
          <div className="ml-auto flex shrink-0 gap-2">
            <button
              type="button"
              onClick={running ? () => void cancelImport() : close}
              className="h-8 rounded-md border border-line px-3 text-[13px] hover:bg-hover"
            >
              {running ? ti.cancelConvert : t.common.close}
            </button>
            {localOnly ? (
              <button
                type="button"
                onClick={applyLocal}
                title={ti.localOnlyTitle}
                className="flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[13px] font-medium text-white hover:bg-accent-hover"
              >
                {ti.localOnly}
              </button>
            ) : (
              <button
                type="button"
                onClick={submit}
                disabled={!canSubmit}
                className="flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-accent px-3 text-[13px] font-medium whitespace-nowrap text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                {running ? (
                  <LoaderCircle size={14} className="animate-spin" />
                ) : (
                  <Sparkles size={14} />
                )}
                {running ? ti.converting : ti.convert}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

function listNames(names: string[]): string {
  return `${names.slice(0, 20).join(", ")}${names.length > 20 ? tr().common.andMore : ""}`;
}

/** 열린 다이어그램이 없을 때: 기존 ERD 파일을 열어 그 위에 합칠 수 있게 한다 */
function BasePicker({ onOpen }: { onOpen: () => void }) {
  const ti = useT().importDialog;
  return (
    <div className="flex items-center gap-2 rounded-lg border border-line bg-field px-3 py-2 text-[12px]">
      <span className="text-ink-2">
        {ti.noBaseBefore}
        <span className="font-medium text-ink">{ti.noBaseStrong}</span>
        {ti.noBaseAfter}
      </span>
      <button
        type="button"
        onClick={onOpen}
        className="ml-auto flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface px-2 whitespace-nowrap text-ink hover:bg-hover"
      >
        <FolderOpen size={14} aria-hidden />
        {ti.openExisting}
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
  const ti = useT().importDialog;
  const options: ["merge" | "replace", string, string][] = [
    ["merge", ti.merge, ti.mergeTitle],
    ["replace", ti.replace, ti.replaceTitle],
  ];
  return (
    <div className="flex items-center gap-2 text-[12px]">
      <span className="text-ink-3">{ti.mode}</span>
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
  return tr().importDialog.removalCounts(r.tables.length, r.columns.length, r.relationships.length);
}

function removalLines(r: Removals): string[] {
  return [
    r.tables.length > 0 ? tr().importDialog.removedTables(listNames(r.tables)) : null,
    r.columns.length > 0
      ? tr().importDialog.removedColumns(listNames(r.columns.map((c) => `${c.table}.${c.column}`)))
      : null,
  ].filter((l): l is string => l !== null);
}

/** 보내기 전에: 원문 중 무엇을 보내고 무엇을 건너뛰는지, 무엇을 지우는지 */
function PlanLine({ plan, removals }: { plan: ImportPlan; removals: Removals | null }) {
  const ti = useT().importDialog;
  const removeLine =
    removals && !isEmptyRemovals(removals) ? (
      <p
        className="text-[12px] text-danger"
        title={[
          ...removalLines(removals),
          ...(removals.relationships.length > 0
            ? [
                ti.toRemoveRelationships(
                  listNames(removals.relationships.map((r) => `${r.from.table} → ${r.to.table}`)),
                ),
              ]
            : []),
        ].join("\n")}
      >
        {ti.toRemove}
        <span className="font-medium">{describeRemovals(removals)}</span>
        {removals.tables.length > 0 ? ` (${listNames(removals.tables)})` : ""}
      </p>
    ) : null;
  return (
    <div className="flex flex-col gap-0.5">
      <SendLine plan={plan} />
      {removeLine}
      {!plan.understood && removals ? (
        <p className="text-[12px] text-ink-3">{ti.unreadable}</p>
      ) : null}
    </div>
  );
}

function SendLine({ plan }: { plan: ImportPlan }) {
  const ti = useT().importDialog;
  if (!plan.understood) {
    return <p className="text-[12px] text-ink-3">{ti.notUnderstood}</p>;
  }
  const fresh = plan.tables.filter((t) => t.status === "new");
  const changed = plan.tables.filter((t) => t.status === "changed");
  const same = plan.tables.filter((t) => t.status === "same");
  if (fresh.length + changed.length === 0) {
    return <p className="text-[12px] text-ink-2">{ti.allPresent(same.length)}</p>;
  }
  const detail = [
    fresh.length > 0 ? ti.newTables(listNames(fresh.map((t) => t.name))) : null,
    changed.length > 0
      ? ti.changedTables(
          changed
            .map((t) =>
              t.newColumns.length + t.changedColumns.length > 0
                ? `${t.name}(${[
                    ...t.newColumns.map((c) => `+${c}`),
                    ...t.changedColumns.map((c) => `~${c}`),
                  ].join(", ")})`
                : t.name,
            )
            .join(", "),
        )
      : null,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <p className="text-[12px] text-ink-2" title={detail}>
      <span className="font-medium text-ink">
        {fresh.length > 0 ? ti.newCount(fresh.length) : ""}
        {fresh.length > 0 && changed.length > 0 ? " · " : ""}
        {changed.length > 0 ? ti.changedCount(changed.length) : ""}
      </span>
      {ti.sendOnly}
      {same.length > 0 ? ti.skipSame(same.length) : ""}
    </p>
  );
}

function AgentStatusLine({ status }: { status: AcpStatus | null | "loading" }) {
  const ti = useT().importDialog;
  if (status === "loading") {
    return <p className="text-[12px] text-ink-3">{ti.checking}</p>;
  }
  if (status === null) {
    return <p className="text-[12px] text-danger">{ti.desktopOnly}</p>;
  }
  if (!status.available) {
    return <p className="text-[12px] text-danger">{status.message}</p>;
  }
  return (
    <p className="truncate text-[12px] text-ink-3">
      {ti.launcher}
      <span className="font-mono text-ink-2">{status.launcher}</span>
    </p>
  );
}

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

/** 진행 화면 까마귀 크기 (한 칸 = 3px) */
const CROW_SCALE = 3;
/** 말풍선과 스프라이트 맨 위 사이의 간격 (칸 수) */
const CROW_HEADROOM = 1;
/** 말풍선이 차지하는 높이 */
const BUBBLE_SPACE = 24;

/** 까마귀가 말풍선으로 알려 주는 지금 하는 일 */
function crowSays(stage: ImportProgress["stage"], kind: SourceKind, t: Messages): string {
  const ti = t.importDialog;
  switch (stage) {
    case "pending":
    case "starting":
      return ti.crowWaking;
    case "connected":
      return ti.crowConnected;
    case "requesting":
    case "thinking":
      return ti.crowReading(KIND_LABEL[kind]);
    case "receiving":
      return ti.crowDrawing;
    case "validating":
      return ti.crowChecking;
    case "retrying":
      return ti.crowFixing;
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
  const t = useT();
  const ti = t.importDialog;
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
          <span className="pb-0.5 text-[13px] text-ink-2">{countsOf(tracker, last, t)}</span>
          <span className="ml-auto pb-0.5 font-mono text-[12px] text-ink-3 tabular-nums">
            {t.common.elapsed(Math.floor(seconds / 60), seconds % 60)}
          </span>
        </div>
        <div>
          {/* 진행 막대 위를 낮게 가르며 나는 까마귀. 말풍선으로 지금 하는 일을 알려 준다 */}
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
                {crowSays(tracker.stage, kind, t)}
                <span className="inline-block w-4 text-left" aria-hidden>
                  {dots}
                </span>
              </div>
              <PixelCrow scale={CROW_SCALE} shadow={false} label={ti.crowLabel(KIND_LABEL[kind])} />
            </div>
          </div>
          <div
            role="progressbar"
            aria-label={ti.progress}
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
        {ti.steps.map((label, i) => {
          const done = i < current;
          const active = i === current;
          return (
            <li key={label} className="flex items-center gap-2.5 text-[13px]">
              <StepIcon done={done} active={active} />
              <span className={done || active ? "text-ink" : "text-ink-3"}>{label}</span>
              {active ? (
                <span className="truncate text-[12px] text-ink-3">{detailOf(last, t)}</span>
              ) : null}
            </li>
          );
        })}
      </ol>
      <p className="text-[12px] text-ink-3">{ti.slowNote}</p>
    </div>
  );
}

/** 진행률 옆에 보일 숫자: 받은 테이블 수 / 원문 테이블 수 */
function countsOf(tracker: ImportProgress, last: AcpProgress | null, t: Messages): string {
  const ti = t.importDialog;
  const expected = tracker.expectedTables;
  if (tracker.stage === "receiving" || tracker.stage === "validating") {
    const shown = expected ? Math.min(tracker.tables, expected) : tracker.tables;
    const tables = expected ? ti.tablesOf(shown, expected) : ti.tablesCount(tracker.tables);
    const chars = last?.stage === "receiving" ? ti.chars(last.chars.toLocaleString()) : "";
    return tracker.retried ? ti.retried(`${tables}${chars}`) : `${tables}${chars}`;
  }
  if (tracker.stage === "retrying" && last?.stage === "retrying") {
    return ti.fixRequest(last.problems);
  }
  return "";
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

function detailOf(progress: AcpProgress | null, t: Messages): string {
  const ti = t.importDialog;
  switch (progress?.stage) {
    case "starting":
      return progress.launcher;
    case "connected":
      return progress.agent;
    case "thinking":
      return ti.thinking;
    case "receiving":
      return ti.receiving;
    case "retrying":
      return ti.retrying(progress.problems);
    default:
      return "";
  }
}

function ErrorBox({ error, canSwitchAccount }: { error: AppError; canSwitchAccount: boolean }) {
  const ti = useT().importDialog;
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
          {ti.switchBefore}
          <span className="font-medium text-ink">{ti.switchAccount}</span>
          {ti.switchAfter}
        </p>
      ) : null}
    </div>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
}
