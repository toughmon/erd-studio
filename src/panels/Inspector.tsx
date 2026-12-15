import {
  ArrowDown,
  Bot,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Copy,
  GitFork,
  GripVertical,
  Plus,
  Table2,
  Trash2,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Column } from "../bindings/Column";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Note } from "../bindings/Note";
import type { ReferentialAction } from "../bindings/ReferentialAction";
import type { Relationship } from "../bindings/Relationship";
import type { Table } from "../bindings/Table";
import { Badge } from "../components/Badge";
import { useT } from "../i18n";
import { HEADER_COLORS, tintVar } from "../lib/tints";
import { cardWidth } from "../model/cardSize";
import {
  attributeMarker,
  findTable,
  foreignKeyTargets,
  isNotNull,
  resolveOptionality,
} from "../model/barker";
import { useChatStore } from "../agent/chatStore";
import type { RelationshipPatch } from "../model/edit";
import { nameModeOf, type Selection, useDiagramStore } from "../model/store";

/** 속성 패널에 보일 것이 있는지 (없으면 패널을 접는다) */
export function inspectorHasContent(document: ErdDocument, selection: Selection): boolean {
  if (!selection) return false;
  switch (selection.kind) {
    case "table":
      return document.tables.some((t) => t.name === selection.name);
    case "relationship":
      return !!document.relationships[selection.index];
    case "note":
      return !!document.notes?.some((n) => n.id === selection.id);
    case "group":
      return true;
  }
}

/** 오른쪽 패널: 선택한 테이블 또는 관계의 속성. 접혀 있으면 아이콘 줄만 */
export function Inspector({ collapsed = false }: { collapsed?: boolean }) {
  const t = useT();
  const document = useDiagramStore((s) => s.document);
  const selection = useDiagramStore((s) => s.selection);
  if (collapsed) return <InspectorRail />;

  const table =
    selection?.kind === "table"
      ? document.tables.find((t) => t.name === selection.name)
      : undefined;
  const relationship =
    selection?.kind === "relationship" ? document.relationships[selection.index] : undefined;
  const note =
    selection?.kind === "note" ? document.notes?.find((n) => n.id === selection.id) : undefined;

  return (
    <aside className="flex min-h-0 min-w-0 flex-col border-l border-line bg-surface">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
        <Tab active={!!table} icon={<Table2 size={14} />} label={t.inspector.tableTab} />
        <Tab
          active={!!relationship}
          icon={<GitFork size={14} />}
          label={t.inspector.relationshipTab}
        />
        <button
          type="button"
          onClick={() => useChatStore.getState().setOpen(true)}
          title={t.inspector.agentTitle}
          className="ml-auto flex h-7 items-center gap-1 rounded-md px-2 text-[12px] text-ink-2 hover:bg-hover hover:text-ink"
        >
          <Bot size={14} className="text-accent" aria-hidden />
          {t.inspector.agent}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {table ? (
          <TableProperties key={table.name} table={table} document={document} />
        ) : relationship && selection?.kind === "relationship" ? (
          <RelationshipProperties
            key={selection.index}
            index={selection.index}
            relationship={relationship}
            document={document}
          />
        ) : note ? (
          <NoteProperties key={note.id} note={note} />
        ) : selection?.kind === "group" ? (
          <GroupProperties tables={selection.tables} notes={selection.notes} />
        ) : null}
      </div>
    </aside>
  );
}

/** 끌기로 볼 거리: 이만큼 움직여야 끌기로 본다 (그보다 적으면 클릭) */
const DRAG_THRESHOLD = 4;

/**
 * 목록 줄을 끌어 순서 바꾸기. HTML 기본 드래그는 데스크톱 창의 파일 끌어다 놓기와 부딪히므로
 * 포인터 이벤트로 직접 처리한다. 줄은 `data-drag-row`로 찾는다
 */
function useRowDrag(
  listRef: React.RefObject<HTMLElement | null>,
  onDrop: (from: number, to: number) => void,
) {
  const [state, setState] = useState<{ from: number; insert: number } | null>(null);
  const suppressClick = useRef(false);

  const insertAt = (y: number) => {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-drag-row]") ?? [])];
    const i = rows.findIndex((row) => {
      const r = row.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    return i === -1 ? rows.length : i;
  };

  const begin = (from: number) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const startY = e.clientY;
    let active = false;
    const cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key, true);
      document.body.style.cursor = "";
    };
    const move = (ev: PointerEvent) => {
      if (!active) {
        if (Math.abs(ev.clientY - startY) < DRAG_THRESHOLD) return;
        active = true;
        document.body.style.cursor = "grabbing";
      }
      setState({ from, insert: insertAt(ev.clientY) });
    };
    const up = (ev: PointerEvent) => {
      cleanup();
      if (!active) return;
      // 끌기를 마친 자리에서 바로 이어지는 클릭만 무시한다 (버튼 밖에서 놓으면 클릭이 없다)
      suppressClick.current = true;
      window.setTimeout(() => (suppressClick.current = false), 0);
      setState(null);
      const insert = insertAt(ev.clientY);
      const to = insert > from ? insert - 1 : insert;
      if (to !== from) onDrop(from, to);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopPropagation();
      cleanup();
      if (active) suppressClick.current = true;
      setState(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key, true);
  };

  /** 끌고 난 직후의 클릭(펼치기)은 무시한다 */
  const consumeClick = () => {
    if (!suppressClick.current) return false;
    suppressClick.current = false;
    return true;
  };

  return { state, begin, consumeClick };
}

/** 아무것도 고르지 않았을 때: 캔버스를 가리지 않도록 아이콘 줄만 둔다 */
function InspectorRail() {
  const t = useT().inspector;
  return (
    <aside
      className="flex min-h-0 min-w-0 flex-col items-center gap-1 border-l border-line bg-surface py-2"
      title={t.emptyTitle}
    >
      <button
        type="button"
        onClick={() => useChatStore.getState().setOpen(true)}
        title={t.agentTitle}
        aria-label={t.agent}
        className="flex size-8 items-center justify-center rounded-md text-accent hover:bg-hover"
      >
        <Bot size={16} aria-hidden />
      </button>
      <HelpButton />
    </aside>
  );
}

/** 사용법: 누르면 왼쪽으로 작은 창이 열린다 */
function HelpButton() {
  const t = useT().inspector;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={t.helpTitle}
        aria-label={t.helpTitle}
        aria-expanded={open}
        className={`flex size-8 items-center justify-center rounded-md hover:bg-hover hover:text-ink ${
          open ? "bg-accent-soft text-accent" : "text-ink-3"
        }`}
      >
        <CircleHelp size={16} aria-hidden />
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label={t.helpTitle}
          className="absolute top-0 right-full z-30 mr-2 w-[440px] rounded-xl border border-line bg-surface p-4 text-[13px] text-ink-3 shadow-modal"
        >
          <p className="mb-2 text-ink-2">{t.emptyTitle}</p>
          <ul className="space-y-1.5 leading-5">
            {t.help.map(([what, how]) => (
              <li key={what}>
                <b className="text-ink-2">{what}</b> — {how}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** 메모: 글 고치기와 지우기 (카드에서 더블클릭해도 고칠 수 있다) */
function NoteProperties({ note }: { note: Note }) {
  const t = useT();
  const updateNote = useDiagramStore((s) => s.updateNote);
  const deleteSelection = useDiagramStore((s) => s.deleteSelection);
  const setDraftPending = useDiagramStore((s) => s.setDraftPending);
  const [draft, setDraft] = useState(note.text);
  const [synced, setSynced] = useState(note.text);
  if (synced !== note.text) {
    setSynced(note.text);
    setDraft(note.text);
  }
  useEffect(() => () => setDraftPending(false), [setDraftPending]);
  return (
    <div className="space-y-3">
      <Section title={t.inspector.note}>
        <textarea
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setDraftPending(true);
          }}
          onBlur={() => {
            setDraftPending(false);
            if (draft !== note.text) updateNote(note.id, { text: draft });
          }}
          rows={10}
          maxLength={16384}
          placeholder={t.note.placeholder}
          aria-label={t.note.label}
          className="w-full resize-y rounded-md border border-line bg-field px-2.5 py-2 text-[13px] leading-5 outline-none focus:border-accent"
        />
      </Section>
      <button
        type="button"
        onClick={deleteSelection}
        className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-danger/40 text-[13px] text-danger hover:bg-danger/10"
      >
        <Trash2 size={14} aria-hidden />
        {t.inspector.deleteNote} <span className="text-ink-3">{t.common.deleteUndoable}</span>
      </button>
    </div>
  );
}

/** 여러 개를 고른 경우: 무엇을 골랐는지와 한꺼번에 지우기 */
function GroupProperties({ tables, notes }: { tables: string[]; notes: string[] }) {
  const t = useT();
  const deleteSelection = useDiagramStore((s) => s.deleteSelection);
  return (
    <div className="space-y-3">
      <Section title={t.inspector.multiSelect}>
        <p className="text-[13px] text-ink">{t.common.selection(tables.length, notes.length)}</p>
        {tables.length > 0 ? (
          <ul className="mt-2 flex flex-wrap gap-1">
            {tables.map((name) => (
              <li
                key={name}
                className="rounded bg-field px-1.5 py-0.5 font-mono text-[11px] text-ink-2"
              >
                {name}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="mt-3 text-[12px] leading-5 text-ink-3">{t.inspector.groupHint}</p>
      </Section>
      <button
        type="button"
        onClick={deleteSelection}
        className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-danger/40 text-[13px] text-danger hover:bg-danger/10"
      >
        <Trash2 size={14} aria-hidden />
        {t.inspector.deleteAll} <span className="text-ink-3">{t.common.deleteUndoable}</span>
      </button>
    </div>
  );
}

function Tab({ active, icon, label }: { active: boolean; icon: ReactNode; label: string }) {
  return (
    <div
      className={`flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[13px] ${
        active ? "bg-accent-soft font-semibold text-accent" : "text-ink-3"
      }`}
    >
      {icon}
      {label}
    </div>
  );
}

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mb-3 rounded-lg border border-line p-3">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-[13px] font-semibold">{title}</h3>
        <div className="ml-auto">{aside}</div>
      </div>
      {children}
    </section>
  );
}

function FieldLabel({ children }: { children: ReactNode }) {
  return <div className="mb-1 text-[11px] text-ink-2">{children}</div>;
}

/** 칸 공통 모양 (높이는 칸마다 정한다) */
const fieldClass =
  "w-full rounded-md border border-line bg-field px-2 text-[12px] outline-none focus:border-focus";
const inputClass = `h-[26px] ${fieldClass}`;

/**
 * 컬럼 코멘트 입력. 패널 폭 전체를 쓰고 글이 길면 줄을 바꿔 높이가 늘어난다(최대 8줄, 넘으면 스크롤).
 * DB COMMENT는 한 줄이라 Enter로 줄을 넣지 않는다.
 */
function CommentField({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      className={`${fieldClass} block max-h-[170px] min-h-[26px] resize-none overflow-y-auto bg-surface py-1 leading-5`}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\r?\n/g, " "))}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.preventDefault();
      }}
      aria-label={label}
    />
  );
}

/** 입력을 마칠 때(Enter·포커스 이동) 반영하는 칸. 실패하면 원래 값으로 돌린다 */
function CommitInput({
  value,
  onCommit,
  className,
  autoFocus,
  list,
  ariaLabel,
}: {
  value: string;
  onCommit: (next: string) => string | null;
  className?: string;
  autoFocus?: boolean;
  list?: string;
  ariaLabel?: string;
}) {
  const showNotice = useDiagramStore((s) => s.showNotice);
  const setDraftPending = useDiagramStore((s) => s.setDraftPending);
  const [draft, setDraft] = useState(value);
  // 반영 전 값이 있으면 창을 닫을 때 확인을 받도록 알린다
  useEffect(() => () => setDraftPending(false), [setDraftPending]);
  const commit = () => {
    setDraftPending(false);
    if (draft === value) return;
    const error = onCommit(draft);
    if (error) {
      showNotice({ tone: "error", title: error });
      setDraft(value);
    }
  };
  return (
    <input
      className={className}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        setDraftPending(e.target.value !== value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        // 한글 조합 중 Enter는 글자를 확정하는 키다
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setDraft(value);
          setDraftPending(false);
        }
      }}
      spellCheck={false}
      autoFocus={autoFocus}
      list={list}
      aria-label={ariaLabel}
    />
  );
}

// ───────────── 테이블 ─────────────

function TableProperties({ table, document }: { table: Table; document: ErdDocument }) {
  const t = useT();
  const ti = t.inspector;
  const updateTable = useDiagramStore((s) => s.updateTable);
  const renameTable = useDiagramStore((s) => s.renameTable);
  const addColumn = useDiagramStore((s) => s.addColumn);
  const deleteTable = useDiagramStore((s) => s.deleteTable);
  const fkTargets = foreignKeyTargets(document, table);
  const pkColumns = table.columns.filter((c) => c.pk).map((c) => c.name);
  const [open, setOpen] = useState<number | null>(null);
  const [focusNew, setFocusNew] = useState(false);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const addIndex = useDiagramStore((s) => s.addIndex);
  const moveColumn = useDiagramStore((s) => s.moveColumn);
  const listRef = useRef<HTMLUListElement>(null);

  /** 컬럼을 옮긴 뒤 펼쳐 둔 컬럼이 같은 컬럼을 가리키게 한다 */
  const followMove = (from: number, to: number) => {
    if (open === null) return;
    if (open === from) setOpen(to);
    else if (from < open && to >= open) setOpen(open - 1);
    else if (from > open && to <= open) setOpen(open + 1);
  };
  const drag = useRowDrag(listRef, (from, to) => {
    const moved = moveColumn(table.name, from, to);
    if (moved !== null) followMove(from, moved);
  });

  const add = () => {
    const index = addColumn(table.name);
    if (index !== null) {
      setOpen(index);
      setFocusNew(true);
    }
  };

  return (
    <>
      <Section title={ti.basics}>
        <FieldLabel>{ti.physicalName}</FieldLabel>
        <CommitInput
          key={table.name}
          className={`${inputClass} mb-2.5 font-mono font-semibold`}
          value={table.name}
          onCommit={(next) => renameTable(table.name, next)}
          ariaLabel={ti.tablePhysical}
        />
        <FieldLabel>{ti.logicalName}</FieldLabel>
        <input
          className={`${inputClass} mb-2.5`}
          value={table.logicalName ?? ""}
          onChange={(e) => updateTable(table.name, { logicalName: e.target.value })}
          aria-label={ti.tableLogical}
        />
        <FieldLabel>{ti.comment}</FieldLabel>
        <textarea
          className={`${fieldClass} mb-2.5 h-28 min-h-16 resize-y py-1.5 leading-5`}
          value={table.comment ?? ""}
          onChange={(e) => updateTable(table.name, { comment: e.target.value })}
          aria-label={ti.tableComment}
        />
        <FieldLabel>{ti.headerColor}</FieldLabel>
        <div className="flex flex-wrap gap-1.5">
          {HEADER_COLORS.map((color) => {
            const active = (table.color ?? "slate") === color;
            return (
              <button
                key={color}
                type="button"
                onClick={() => updateTable(table.name, { color })}
                className={`flex size-6 items-center justify-center rounded-full ${
                  active ? "ring-2 ring-focus ring-offset-2 ring-offset-surface" : ""
                }`}
                style={{ background: tintVar(color) }}
                title={t.tints[color]}
                aria-label={ti.headerColorOf(t.tints[color])}
                aria-pressed={active}
              >
                {active ? <Check size={13} className="text-white" /> : null}
              </button>
            );
          })}
        </div>
        <FieldLabel>
          <span className="mt-2.5 block">{ti.cardWidth}</span>
        </FieldLabel>
        <div className="flex items-center gap-2 text-[12px]">
          <span className="text-ink-2">
            {table.width !== undefined ? ti.widthCustom : ti.widthAuto}
            <span className="ml-1.5 font-mono text-ink-3">{cardWidth(document, table)}px</span>
          </span>
          {table.width !== undefined ? (
            <button
              type="button"
              onClick={() => updateTable(table.name, { width: undefined })}
              className="ml-auto h-6 rounded border border-line px-1.5 text-[11px] hover:bg-hover"
            >
              {ti.widthReset}
            </button>
          ) : (
            <span className="ml-auto text-[11px] text-ink-3">{ti.widthHint}</span>
          )}
        </div>
      </Section>

      <Section
        title={ti.columns(table.columns.length)}
        aside={
          <button
            type="button"
            onClick={add}
            className="flex h-6 items-center gap-1 rounded-md border border-line px-1.5 text-[12px] hover:bg-hover"
          >
            <Plus size={13} />
            {ti.addColumn}
          </button>
        }
      >
        {table.columns.length === 0 ? (
          <p className="text-[12px] text-ink-3">{ti.noColumns}</p>
        ) : null}
        <ul ref={listRef} className={`-mx-1 space-y-0.5 ${drag.state ? "select-none" : ""}`}>
          {table.columns.map((col, i) => (
            <ColumnRow
              key={`${i}:${table.columns.length}`}
              table={table}
              column={col}
              index={i}
              fkTarget={fkTargets.get(col.name.toLowerCase())}
              open={open === i}
              autoFocus={focusNew && open === i}
              onToggle={() => {
                if (drag.consumeClick()) return;
                setFocusNew(false);
                setOpen(open === i ? null : i);
              }}
              onMoved={(to) => followMove(i, to)}
              onDeleted={() => setOpen(null)}
              onDragStart={drag.begin(i)}
              dragging={drag.state?.from === i}
              dropBefore={
                drag.state?.insert === i && drag.state.from !== i && drag.state.from !== i - 1
              }
            />
          ))}
          {drag.state &&
          drag.state.insert === table.columns.length &&
          drag.state.from !== table.columns.length - 1 ? (
            <li aria-hidden className="mx-1 h-0.5 rounded bg-accent" />
          ) : null}
        </ul>
        <datalist id="mysql-types">
          {MYSQL_TYPES.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </Section>

      <Section
        title={ti.indexes}
        aside={
          <button
            type="button"
            onClick={() => {
              const index = addIndex(table.name);
              if (index !== null) setOpenIndex(index);
            }}
            disabled={table.columns.length === 0}
            className="flex h-6 items-center gap-1 rounded-md border border-line px-1.5 text-[12px] hover:bg-hover disabled:opacity-40"
          >
            <Plus size={13} />
            {ti.addIndex}
          </button>
        }
      >
        <ul className="space-y-1">
          {pkColumns.length > 0 ? (
            <IndexRow label="PRIMARY" tone="text-pk" columns={pkColumns} kind="PK" />
          ) : null}
          {(table.indexes ?? []).map((_, i) => (
            <IndexEditor
              key={`${i}:${(table.indexes ?? []).length}`}
              table={table}
              index={i}
              open={openIndex === i}
              onToggle={() => setOpenIndex(openIndex === i ? null : i)}
              onDeleted={() => setOpenIndex(null)}
            />
          ))}
          {pkColumns.length === 0 && (table.indexes ?? []).length === 0 ? (
            <li className="text-[12px] text-ink-3">{ti.none}</li>
          ) : null}
        </ul>
      </Section>

      <button
        type="button"
        onClick={() => useDiagramStore.getState().duplicateSelection()}
        title={ti.duplicateTitle}
        className="mb-2 flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-line text-[12px] text-ink-2 hover:bg-hover hover:text-ink"
      >
        <Copy size={14} aria-hidden />
        {ti.duplicateTable}
      </button>
      <DangerButton label={ti.deleteTable} onClick={() => deleteTable(table.name)} />
    </>
  );
}

const MYSQL_TYPES = [
  "BIGINT",
  "BIGINT UNSIGNED",
  "INT",
  "INT UNSIGNED",
  "SMALLINT",
  "TINYINT",
  "TINYINT(1)",
  "DECIMAL(12,2)",
  "DOUBLE",
  "VARCHAR(50)",
  "VARCHAR(100)",
  "VARCHAR(255)",
  "CHAR(1)",
  "TEXT",
  "MEDIUMTEXT",
  "LONGTEXT",
  "DATE",
  "DATETIME",
  "TIMESTAMP",
  "TIME",
  "BOOLEAN",
  "JSON",
  "BLOB",
  "ENUM('Y','N')",
];

function ColumnRow({
  table,
  column: col,
  index,
  fkTarget,
  open,
  autoFocus,
  onToggle,
  onMoved,
  onDeleted,
  onDragStart,
  dragging,
  dropBefore,
}: {
  table: Table;
  column: Column;
  index: number;
  fkTarget: string | undefined;
  open: boolean;
  autoFocus: boolean;
  onToggle: () => void;
  onMoved: (to: number) => void;
  onDeleted: () => void;
  onDragStart: (e: React.PointerEvent) => void;
  /** 끌고 있는 컬럼인지 */
  dragging: boolean;
  /** 이 컬럼 앞에 놓일 자리인지 (자리 표시 선) */
  dropBefore: boolean;
}) {
  const ti = useT().inspector;
  const updateColumn = useDiagramStore((s) => s.updateColumn);
  const moveColumn = useDiagramStore((s) => s.moveColumn);
  const deleteColumn = useDiagramStore((s) => s.deleteColumn);
  const showNotice = useDiagramStore((s) => s.showNotice);
  const marker = attributeMarker(col);

  const patch = (p: Partial<Column>) => {
    const error = updateColumn(table.name, index, p);
    if (error) showNotice({ tone: "error", title: error });
  };

  return (
    <li
      data-drag-row
      className={`group relative rounded-md ${open ? "bg-field ring-1 ring-line" : "hover:bg-hover"} ${
        dragging ? "opacity-40" : ""
      }`}
    >
      {dropBefore ? (
        <span aria-hidden className="absolute -top-[2px] right-1 left-1 h-0.5 rounded bg-accent" />
      ) : null}
      <button
        type="button"
        onClick={onToggle}
        onPointerDown={onDragStart}
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-1.5 px-1.5 py-1.5 text-left"
      >
        <span title={ti.dragToReorder} className="-mr-1 shrink-0 cursor-grab">
          <GripVertical
            size={12}
            aria-hidden
            className="text-ink-3 opacity-0 group-hover:opacity-100"
          />
        </span>
        {open ? (
          <ChevronDown size={12} className="shrink-0 text-ink-3" />
        ) : (
          <ChevronRight size={12} className="shrink-0 text-ink-3" />
        )}
        <span
          className={`w-3 shrink-0 text-center font-mono text-[12px] font-bold ${
            marker === "#" ? "text-pk" : "text-ink-3"
          }`}
        >
          {marker}
        </span>
        {/* 논리명을 앞에, 물리명을 뒤에. 논리명이 없으면 물리명만 진하게 */}
        {col.logicalName ? (
          <>
            <span className="min-w-0 truncate text-[13px] font-semibold text-ink">
              {col.logicalName}
            </span>
            <span className="min-w-0 truncate font-mono text-[12px] text-ink-2">{col.name}</span>
          </>
        ) : (
          <span className="min-w-0 truncate font-mono text-[12px] font-semibold">{col.name}</span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {fkTarget ? <Badge tone="fk">FK</Badge> : null}
          <span
            className="max-w-[240px] truncate font-mono text-[11px] text-ink-2"
            title={col.type}
          >
            {col.type}
          </span>
        </span>
      </button>

      {open ? (
        <div className="space-y-2 px-2 pt-0.5 pb-2.5">
          <div className="grid grid-cols-2 gap-2">
            <label>
              <FieldLabel>{ti.physical}</FieldLabel>
              <CommitInput
                key={col.name}
                className={`${inputClass} bg-surface font-mono`}
                value={col.name}
                onCommit={(next) => updateColumn(table.name, index, { name: next })}
                autoFocus={autoFocus}
                ariaLabel={ti.columnPhysical}
              />
            </label>
            <label>
              <FieldLabel>{ti.logical}</FieldLabel>
              <input
                className={`${inputClass} bg-surface`}
                value={col.logicalName ?? ""}
                onChange={(e) => patch({ logicalName: e.target.value })}
                aria-label={ti.columnLogical}
              />
            </label>
          </div>
          <label className="block">
            <FieldLabel>{ti.dataType}</FieldLabel>
            <CommitInput
              key={col.type}
              className={`${inputClass} bg-surface font-mono`}
              value={col.type}
              onCommit={(next) => updateColumn(table.name, index, { type: next.toUpperCase() })}
              list="mysql-types"
              ariaLabel={ti.dataType}
            />
          </label>
          <div className="flex flex-wrap gap-1">
            <Toggle label="PK" active={!!col.pk} onClick={() => patch({ pk: !col.pk })} />
            <Toggle
              label="NOT NULL"
              active={isNotNull(col)}
              disabled={!!col.pk}
              title={col.pk ? ti.pkNotNull : undefined}
              onClick={() => patch({ nullable: !col.nullable })}
            />
            <Toggle
              label="UNIQUE"
              active={!!col.unique}
              onClick={() => patch({ unique: !col.unique })}
            />
            <Toggle
              label="AUTO_INCREMENT"
              active={!!col.autoIncrement}
              onClick={() => patch({ autoIncrement: !col.autoIncrement })}
            />
          </div>
          <label className="block">
            <FieldLabel>{ti.defaultValue}</FieldLabel>
            <input
              className={`${inputClass} bg-surface font-mono`}
              value={col.default ?? ""}
              onChange={(e) => patch({ default: e.target.value })}
              placeholder={ti.none}
              spellCheck={false}
              aria-label={ti.defaultValue}
            />
          </label>
          <label className="block">
            <FieldLabel>{ti.columnCommentLabel}</FieldLabel>
            <CommentField
              value={col.comment ?? ""}
              onChange={(comment) => patch({ comment })}
              label={ti.columnComment}
            />
          </label>
          {fkTarget ? <p className="font-mono text-[11px] text-ink-3">FK → {fkTarget}</p> : null}
          <div className="flex items-center gap-1 pt-0.5">
            <SmallButton
              label={ti.moveUp}
              icon={<ArrowUp size={13} />}
              disabled={index === 0}
              onClick={() => {
                const to = moveColumn(table.name, index, index - 1);
                if (to !== null) onMoved(to);
              }}
            />
            <SmallButton
              label={ti.moveDown}
              icon={<ArrowDown size={13} />}
              disabled={index === table.columns.length - 1}
              onClick={() => {
                const to = moveColumn(table.name, index, index + 1);
                if (to !== null) onMoved(to);
              }}
            />
            <button
              type="button"
              onClick={() => {
                deleteColumn(table.name, index);
                onDeleted();
              }}
              className="ml-auto flex h-6 items-center gap-1 rounded-md px-1.5 text-[12px] text-danger hover:bg-danger/10"
            >
              <Trash2 size={13} />
              {ti.deleteColumn}
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function Toggle({
  label,
  active,
  disabled,
  title,
  onClick,
}: {
  label: string;
  active: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-pressed={active}
      className={`h-6 rounded-md border px-2 font-mono text-[11px] ${
        active
          ? "border-accent bg-accent-soft font-semibold text-accent"
          : "border-line bg-surface text-ink-2 hover:text-ink"
      } disabled:cursor-not-allowed disabled:opacity-60`}
    >
      {label}
    </button>
  );
}

function SmallButton({
  label,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="flex size-6 items-center justify-center rounded-md border border-line bg-surface text-ink-2 hover:text-ink disabled:opacity-40"
    >
      {icon}
    </button>
  );
}

function DangerButton({ label, onClick }: { label: string; onClick: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-danger/40 text-[12px] text-danger hover:bg-danger/10"
    >
      <Trash2 size={14} />
      {label}
      <span className="text-ink-3">{t.common.deleteUndoable}</span>
    </button>
  );
}

function IndexRow({
  label,
  tone,
  columns,
  kind,
}: {
  label: string;
  tone: string;
  columns: string[];
  kind: string;
}) {
  return (
    <li className="flex items-center gap-2 rounded-md border border-line bg-field px-2 py-1 font-mono text-[11px]">
      <span className={`font-semibold ${tone}`}>{label}</span>
      <span className="truncate text-ink-2">({columns.join(", ")})</span>
      <span className="ml-auto text-ink-3">{kind}</span>
    </li>
  );
}

/** 인덱스 한 줄: 누르면 이름·UNIQUE·컬럼을 고칠 수 있게 펼친다 */
function IndexEditor({
  table,
  index,
  open,
  onToggle,
  onDeleted,
}: {
  table: Table;
  index: number;
  open: boolean;
  onToggle: () => void;
  onDeleted: () => void;
}) {
  const ti = useT().inspector;
  const updateIndex = useDiagramStore((s) => s.updateIndex);
  const deleteIndex = useDiagramStore((s) => s.deleteIndex);
  const showNotice = useDiagramStore((s) => s.showNotice);
  const idx = table.indexes?.[index];
  if (!idx) return null;
  const patch = (p: Parameters<typeof updateIndex>[2]) => {
    const error = updateIndex(table.name, index, p);
    if (error) showNotice({ tone: "error", title: error });
  };
  const toggleColumn = (name: string) => {
    const has = idx.columns.some((c) => c.toLowerCase() === name.toLowerCase());
    patch({
      columns: has
        ? idx.columns.filter((c) => c.toLowerCase() !== name.toLowerCase())
        : [...idx.columns, name],
    });
  };
  return (
    <li className={`rounded-md border ${open ? "border-accent/60" : "border-line"} bg-field`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-2 py-1 text-left font-mono text-[11px]"
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <span className="truncate font-semibold text-fk">{idx.name}</span>
        <span className="truncate text-ink-2">({idx.columns.join(", ")})</span>
        <span className="ml-auto text-ink-3">{idx.unique ? "UNIQUE" : "INDEX"}</span>
      </button>
      {open ? (
        <div className="space-y-2 border-t border-line px-2 pt-2 pb-2.5">
          <label className="block">
            <FieldLabel>{ti.indexName}</FieldLabel>
            <CommitInput
              key={idx.name}
              className={`${inputClass} bg-surface font-mono`}
              value={idx.name}
              onCommit={(name) => updateIndex(table.name, index, { name })}
              ariaLabel={ti.indexName}
            />
          </label>
          <div className="flex flex-wrap gap-1">
            <Toggle
              label={ti.unique}
              active={!!idx.unique}
              onClick={() => patch({ unique: !idx.unique })}
            />
          </div>
          <div>
            <FieldLabel>{ti.indexColumns}</FieldLabel>
            <ul className="flex flex-wrap gap-1">
              {table.columns.map((c) => {
                const at = idx.columns.findIndex((n) => n.toLowerCase() === c.name.toLowerCase());
                return (
                  <li key={c.name}>
                    <button
                      type="button"
                      onClick={() => toggleColumn(c.name)}
                      aria-pressed={at >= 0}
                      className={`flex h-6 items-center gap-1 rounded border px-1.5 font-mono text-[11px] ${
                        at >= 0
                          ? "border-accent bg-accent-soft text-ink"
                          : "border-line text-ink-2 hover:text-ink"
                      }`}
                    >
                      {at >= 0 ? <span className="text-accent">{at + 1}</span> : null}
                      {c.name}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="flex pt-0.5">
            <button
              type="button"
              onClick={() => {
                deleteIndex(table.name, index);
                onDeleted();
              }}
              className="ml-auto flex h-6 items-center gap-1 rounded-md px-1.5 text-[12px] text-danger hover:bg-danger/10"
            >
              <Trash2 size={13} />
              {ti.deleteIndex}
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

// ───────────── 관계 ─────────────

const ACTIONS: ReferentialAction[] = [
  "RESTRICT",
  "CASCADE",
  "SET NULL",
  "NO ACTION",
  "SET DEFAULT",
];

function RelationshipProperties({
  index,
  relationship: rel,
  document,
}: {
  index: number;
  relationship: Relationship;
  document: ErdDocument;
}) {
  const ti = useT().inspector;
  const updateRelationship = useDiagramStore((s) => s.updateRelationship);
  const deleteRelationship = useDiagramStore((s) => s.deleteRelationship);
  const setRelationshipRoute = useDiagramStore((s) => s.setRelationshipRoute);
  const showNotice = useDiagramStore((s) => s.showNotice);
  const logical = nameModeOf(document) !== "physical";
  const label = (name: string) => {
    const t = findTable(document, name);
    return logical ? (t?.logicalName ?? name) : name;
  };
  const child = label(rel.from.table);
  const parent = label(rel.to.table);
  const opt = resolveOptionality(document, rel);
  const many = rel.cardinality === "many-to-one";

  const update = (patch: RelationshipPatch) => {
    const error = updateRelationship(index, patch);
    if (error) showNotice({ tone: "error", title: error });
  };

  const childSentence =
    opt.from === "mandatory" ? ti.childMandatory(child, parent) : ti.childOptional(child, parent);
  const parentSentence = many
    ? opt.to === "mandatory"
      ? ti.parentManyMandatory(parent, child)
      : ti.parentManyOptional(parent, child)
    : opt.to === "mandatory"
      ? ti.parentOneMandatory(parent, child)
      : ti.parentOneOptional(parent, child);

  return (
    <>
      <Section title={ti.barker}>
        <p className="text-[13px] leading-5">{childSentence}</p>
        <p className="mt-1 text-[13px] leading-5">{parentSentence}</p>
      </Section>

      <Section title={ti.settings}>
        <div className="space-y-2.5">
          <Choice
            label={ti.cardinality}
            value={rel.cardinality}
            options={[
              ["many-to-one", "1 : N"],
              ["one-to-one", "1 : 1"],
            ]}
            onChange={(cardinality) => update({ cardinality })}
          />
          <Choice
            label={ti.identifying}
            value={rel.identifying ? "yes" : "no"}
            options={[
              ["no", ti.nonIdentifyingOption],
              ["yes", ti.identifyingOption],
            ]}
            onChange={(v) => update({ identifying: v === "yes" })}
          />
          <Choice
            label={ti.childSide(rel.from.table)}
            value={opt.from}
            options={[
              ["mandatory", ti.mandatoryOption],
              ["optional", ti.optionalOption],
            ]}
            onChange={(v) => update({ childOptional: v === "optional" })}
          />
          <Choice
            label={ti.parentSide(rel.to.table)}
            value={opt.to}
            options={[
              ["mandatory", ti.mandatoryOption],
              ["optional", ti.optionalOption],
            ]}
            onChange={(v) => update({ parentOptional: v === "optional" })}
          />
          <div className="grid grid-cols-2 gap-2">
            <ActionSelect
              label="ON DELETE"
              value={rel.onDelete}
              onChange={(onDelete) => update({ onDelete })}
            />
            <ActionSelect
              label="ON UPDATE"
              value={rel.onUpdate}
              onChange={(onUpdate) => update({ onUpdate })}
            />
          </div>
        </div>
      </Section>

      <Section title={ti.columnsSection}>
        <dl className="grid grid-cols-[72px_1fr] gap-x-2 gap-y-1.5 text-[12px]">
          <dt className="text-ink-2">{ti.childFk}</dt>
          <dd className="min-w-0 truncate font-mono">
            {rel.from.table}.{rel.from.columns.join(", ")}
          </dd>
          <dt className="text-ink-2">{ti.parentRef}</dt>
          <dd className="min-w-0 truncate font-mono">
            {rel.to.table}.{rel.to.columns.join(", ")}
          </dd>
          <dt className="text-ink-2">{ti.route}</dt>
          <dd className="flex min-w-0 items-center gap-2">
            {rel.route ? ti.routeManual : ti.routeAuto}
            {rel.route ? (
              <button
                type="button"
                onClick={() => setRelationshipRoute(index, null)}
                className="ml-auto h-5 rounded border border-line px-1.5 text-[11px] hover:bg-hover"
              >
                {ti.routeReset}
              </button>
            ) : null}
          </dd>
        </dl>
        <p className="mt-2 text-[11px] leading-4 text-ink-3">{ti.routeHelp}</p>
      </Section>

      <DangerButton label={ti.deleteRelationship} onClick={() => deleteRelationship(index)} />
    </>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
}) {
  return (
    <div>
      <FieldLabel>{label}</FieldLabel>
      <div className="grid grid-cols-2 rounded-md border border-line bg-field p-0.5" role="group">
        {options.map(([v, text]) => (
          <button
            key={v}
            type="button"
            onClick={() => v !== value && onChange(v)}
            aria-pressed={v === value}
            className={`h-6 rounded text-[12px] ${
              v === value ? "bg-accent font-medium text-white" : "text-ink-2 hover:text-ink"
            }`}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function ActionSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: ReferentialAction | undefined;
  onChange: (value: ReferentialAction | null) => void;
}) {
  const ti = useT().inspector;
  return (
    <label>
      <FieldLabel>{label}</FieldLabel>
      <select
        className={`${inputClass} font-mono`}
        value={value ?? ""}
        onChange={(e) => onChange((e.target.value || null) as ReferentialAction | null)}
      >
        <option value="">{ti.actionUnset}</option>
        {ACTIONS.map((a) => (
          <option key={a} value={a}>
            {a}
          </option>
        ))}
      </select>
    </label>
  );
}
