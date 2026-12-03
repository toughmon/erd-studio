import {
  ArrowDown,
  Bot,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  GitFork,
  Plus,
  Table2,
  Trash2,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import type { Column } from "../bindings/Column";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Note } from "../bindings/Note";
import type { ReferentialAction } from "../bindings/ReferentialAction";
import type { Relationship } from "../bindings/Relationship";
import type { Table } from "../bindings/Table";
import { Badge } from "../components/Badge";
import { particle } from "../lib/korean";
import { HEADER_COLOR_LABEL, HEADER_COLORS, tintVar } from "../lib/tints";
import {
  attributeMarker,
  findTable,
  foreignKeyTargets,
  isNotNull,
  resolveOptionality,
} from "../model/barker";
import { useChatStore } from "../agent/chatStore";
import type { RelationshipPatch } from "../model/edit";
import { nameModeOf, useDiagramStore } from "../model/store";

/** 오른쪽 패널: 선택한 테이블 또는 관계의 속성 */
export function Inspector() {
  const document = useDiagramStore((s) => s.document);
  const selection = useDiagramStore((s) => s.selection);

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
        <Tab active={!!table} icon={<Table2 size={14} />} label="테이블 속성" />
        <Tab active={!!relationship} icon={<GitFork size={14} />} label="관계 속성" />
        <button
          type="button"
          onClick={() => useChatStore.getState().setOpen(true)}
          title="에이전트에게 말로 모델 수정 요청 (⌘K / Ctrl+K)"
          className="ml-auto flex h-7 items-center gap-1 rounded-md px-2 text-[12px] text-ink-2 hover:bg-hover hover:text-ink"
        >
          <Bot size={14} className="text-accent" aria-hidden />
          에이전트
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
        ) : (
          <EmptyHelp />
        )}
      </div>
    </aside>
  );
}

function EmptyHelp() {
  return (
    <div className="space-y-3 px-1 py-4 text-[12px] text-ink-3">
      <p className="text-center">캔버스에서 테이블이나 관계선을 선택하세요.</p>
      <ul className="space-y-1.5 rounded-lg border border-line p-3 leading-5">
        <li>
          <b className="text-ink-2">테이블 추가</b> — 툴바 버튼
        </li>
        <li>
          <b className="text-ink-2">관계 만들기</b> — 카드 오른쪽 파란 점을 자식 테이블로 끌기, 또는
          툴바 &lsquo;관계 생성&rsquo; 후 부모 → 자식 클릭
        </li>
        <li>
          <b className="text-ink-2">관계선 옮기기</b> — 선 끝 동그라미를 끌어 카드 테두리 어디로든,
          선 구간은 옆으로 끌기 (더블클릭: 자동)
        </li>
        <li>
          <b className="text-ink-2">여러 개 선택</b> — 빈 곳을 오른쪽 버튼으로 끌기(또는
          Shift+끌기), ⌘/Ctrl/Shift+클릭. 고른 것을 함께 끌어 옮기기, ⌘A 전체 선택
        </li>
        <li>
          <b className="text-ink-2">화면 이동</b> — 빈 곳 끌기
        </li>
        <li>
          <b className="text-ink-2">메모</b> — 툴바 &lsquo;메모&rsquo;, 더블클릭해 고치기
        </li>
        <li>
          <b className="text-ink-2">삭제</b> — 선택 후 Delete 키
        </li>
        <li>
          <b className="text-ink-2">되돌리기</b> — ⌘Z / Ctrl+Z
        </li>
      </ul>
    </div>
  );
}

/** 메모: 글 고치기와 지우기 (카드에서 더블클릭해도 고칠 수 있다) */
function NoteProperties({ note }: { note: Note }) {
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
      <Section title="메모">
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
          placeholder="메모를 입력하세요"
          aria-label="메모 내용"
          className="w-full resize-y rounded-md border border-line bg-field px-2.5 py-2 text-[13px] leading-5 outline-none focus:border-accent"
        />
      </Section>
      <button
        type="button"
        onClick={deleteSelection}
        className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-danger/40 text-[13px] text-danger hover:bg-danger/10"
      >
        <Trash2 size={14} aria-hidden />
        메모 삭제 <span className="text-ink-3">(Delete · 되돌리기 가능)</span>
      </button>
    </div>
  );
}

/** 여러 개를 고른 경우: 무엇을 골랐는지와 한꺼번에 지우기 */
function GroupProperties({ tables, notes }: { tables: string[]; notes: string[] }) {
  const deleteSelection = useDiagramStore((s) => s.deleteSelection);
  return (
    <div className="space-y-3">
      <Section title="여러 개 선택">
        <p className="text-[13px] text-ink">
          {[
            tables.length > 0 ? `테이블 ${tables.length}개` : null,
            notes.length > 0 ? `메모 ${notes.length}개` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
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
        <p className="mt-3 text-[12px] leading-5 text-ink-3">
          고른 카드 하나를 끌면 함께 옮겨집니다. ⌘/Ctrl/Shift+클릭으로 더하거나 뺄 수 있습니다.
        </p>
      </Section>
      <button
        type="button"
        onClick={deleteSelection}
        className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-danger/40 text-[13px] text-danger hover:bg-danger/10"
      >
        <Trash2 size={14} aria-hidden />
        모두 삭제 <span className="text-ink-3">(Delete · 되돌리기 가능)</span>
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
  const updateTable = useDiagramStore((s) => s.updateTable);
  const renameTable = useDiagramStore((s) => s.renameTable);
  const addColumn = useDiagramStore((s) => s.addColumn);
  const deleteTable = useDiagramStore((s) => s.deleteTable);
  const fkTargets = foreignKeyTargets(document, table);
  const pkColumns = table.columns.filter((c) => c.pk).map((c) => c.name);
  const [open, setOpen] = useState<number | null>(null);
  const [focusNew, setFocusNew] = useState(false);

  const add = () => {
    const index = addColumn(table.name);
    if (index !== null) {
      setOpen(index);
      setFocusNew(true);
    }
  };

  return (
    <>
      <Section title="기본 정보">
        <FieldLabel>물리명 (PHYSICAL NAME)</FieldLabel>
        <CommitInput
          key={table.name}
          className={`${inputClass} mb-2.5 font-mono font-semibold`}
          value={table.name}
          onCommit={(next) => renameTable(table.name, next)}
          ariaLabel="테이블 물리명"
        />
        <FieldLabel>논리명 (LOGICAL NAME)</FieldLabel>
        <input
          className={`${inputClass} mb-2.5`}
          value={table.logicalName ?? ""}
          onChange={(e) => updateTable(table.name, { logicalName: e.target.value })}
          aria-label="테이블 논리명"
        />
        <FieldLabel>코멘트 / 설명</FieldLabel>
        <textarea
          className={`${fieldClass} mb-2.5 h-28 min-h-16 resize-y py-1.5 leading-5`}
          value={table.comment ?? ""}
          onChange={(e) => updateTable(table.name, { comment: e.target.value })}
          aria-label="테이블 코멘트"
        />
        <FieldLabel>헤더 색상</FieldLabel>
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
                title={HEADER_COLOR_LABEL[color]}
                aria-label={`헤더 색상 ${HEADER_COLOR_LABEL[color]}`}
                aria-pressed={active}
              >
                {active ? <Check size={13} className="text-white" /> : null}
              </button>
            );
          })}
        </div>
      </Section>

      <Section
        title={`컬럼 ${table.columns.length}`}
        aside={
          <button
            type="button"
            onClick={add}
            className="flex h-6 items-center gap-1 rounded-md border border-line px-1.5 text-[12px] hover:bg-hover"
          >
            <Plus size={13} />
            컬럼 추가
          </button>
        }
      >
        {table.columns.length === 0 ? (
          <p className="text-[12px] text-ink-3">컬럼이 없습니다.</p>
        ) : null}
        <ul className="-mx-1 space-y-0.5">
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
                setFocusNew(false);
                setOpen(open === i ? null : i);
              }}
              onMoved={(to) => setOpen(to)}
              onDeleted={() => setOpen(null)}
            />
          ))}
        </ul>
        <datalist id="mysql-types">
          {MYSQL_TYPES.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </Section>

      <Section title="인덱스 및 제약조건">
        <ul className="space-y-1">
          {pkColumns.length > 0 ? (
            <IndexRow label="PRIMARY" tone="text-pk" columns={pkColumns} kind="PK" />
          ) : null}
          {(table.indexes ?? []).map((idx) => (
            <IndexRow
              key={idx.name}
              label={idx.name}
              tone="text-fk"
              columns={idx.columns}
              kind={idx.unique ? "UNIQUE" : "INDEX"}
            />
          ))}
          {pkColumns.length === 0 && (table.indexes ?? []).length === 0 ? (
            <li className="text-[12px] text-ink-3">없음</li>
          ) : null}
        </ul>
      </Section>

      <DangerButton label="테이블 삭제" onClick={() => deleteTable(table.name)} />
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
}) {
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
    <li className={`rounded-md ${open ? "bg-field ring-1 ring-line" : "hover:bg-hover"}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-1.5 px-1.5 py-1.5 text-left"
      >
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
        <span className="min-w-0 truncate font-mono text-[12px] font-semibold">{col.name}</span>
        {col.logicalName ? (
          <span className="min-w-0 truncate text-[11px] text-ink-3">{col.logicalName}</span>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {fkTarget ? <Badge tone="fk">FK</Badge> : null}
          <span className="max-w-[88px] truncate font-mono text-[11px] text-ink-2" title={col.type}>
            {col.type}
          </span>
        </span>
      </button>

      {open ? (
        <div className="space-y-2 px-2 pt-0.5 pb-2.5">
          <div className="grid grid-cols-2 gap-2">
            <label>
              <FieldLabel>물리명</FieldLabel>
              <CommitInput
                key={col.name}
                className={`${inputClass} bg-surface font-mono`}
                value={col.name}
                onCommit={(next) => updateColumn(table.name, index, { name: next })}
                autoFocus={autoFocus}
                ariaLabel="컬럼 물리명"
              />
            </label>
            <label>
              <FieldLabel>논리명</FieldLabel>
              <input
                className={`${inputClass} bg-surface`}
                value={col.logicalName ?? ""}
                onChange={(e) => patch({ logicalName: e.target.value })}
                aria-label="컬럼 논리명"
              />
            </label>
          </div>
          <label className="block">
            <FieldLabel>데이터 타입</FieldLabel>
            <CommitInput
              key={col.type}
              className={`${inputClass} bg-surface font-mono`}
              value={col.type}
              onCommit={(next) => updateColumn(table.name, index, { type: next.toUpperCase() })}
              list="mysql-types"
              ariaLabel="데이터 타입"
            />
          </label>
          <div className="flex flex-wrap gap-1">
            <Toggle label="PK" active={!!col.pk} onClick={() => patch({ pk: !col.pk })} />
            <Toggle
              label="NOT NULL"
              active={isNotNull(col)}
              disabled={!!col.pk}
              title={col.pk ? "기본 키는 항상 NOT NULL입니다" : undefined}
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
          <div className="grid grid-cols-2 gap-2">
            <label>
              <FieldLabel>기본값</FieldLabel>
              <input
                className={`${inputClass} bg-surface font-mono`}
                value={col.default ?? ""}
                onChange={(e) => patch({ default: e.target.value })}
                placeholder="없음"
                spellCheck={false}
                aria-label="기본값"
              />
            </label>
            <label>
              <FieldLabel>코멘트</FieldLabel>
              <input
                className={`${inputClass} bg-surface`}
                value={col.comment ?? ""}
                onChange={(e) => patch({ comment: e.target.value })}
                aria-label="컬럼 코멘트"
              />
            </label>
          </div>
          {fkTarget ? <p className="font-mono text-[11px] text-ink-3">FK → {fkTarget}</p> : null}
          <div className="flex items-center gap-1 pt-0.5">
            <SmallButton
              label="위로"
              icon={<ArrowUp size={13} />}
              disabled={index === 0}
              onClick={() => {
                const to = moveColumn(table.name, index, -1);
                if (to !== null) onMoved(to);
              }}
            />
            <SmallButton
              label="아래로"
              icon={<ArrowDown size={13} />}
              disabled={index === table.columns.length - 1}
              onClick={() => {
                const to = moveColumn(table.name, index, 1);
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
              컬럼 삭제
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
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-danger/40 text-[12px] text-danger hover:bg-danger/10"
    >
      <Trash2 size={14} />
      {label}
      <span className="text-ink-3">(Delete · 되돌리기 가능)</span>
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
  const updateRelationship = useDiagramStore((s) => s.updateRelationship);
  const deleteRelationship = useDiagramStore((s) => s.deleteRelationship);
  const setRelationshipRoute = useDiagramStore((s) => s.setRelationshipRoute);
  const showNotice = useDiagramStore((s) => s.showNotice);
  const logical = nameModeOf(document) === "logical";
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
    opt.from === "mandatory"
      ? `각 ${particle(child, "은", "는")} 반드시 하나의 ${parent}에 속한다.`
      : `각 ${particle(child, "은", "는")} 하나의 ${parent}에 속할 수 있다.`;
  const parentSentence = many
    ? opt.to === "mandatory"
      ? `각 ${particle(parent, "은", "는")} 반드시 하나 이상의 ${particle(child, "을", "를")} 가진다.`
      : `각 ${particle(parent, "은", "는")} 여러 ${particle(child, "을", "를")} 가질 수 있다.`
    : opt.to === "mandatory"
      ? `각 ${particle(parent, "은", "는")} 반드시 하나의 ${particle(child, "을", "를")} 가진다.`
      : `각 ${particle(parent, "은", "는")} 하나의 ${particle(child, "을", "를")} 가질 수 있다.`;

  return (
    <>
      <Section title="바커 읽기">
        <p className="text-[13px] leading-5">{childSentence}</p>
        <p className="mt-1 text-[13px] leading-5">{parentSentence}</p>
      </Section>

      <Section title="관계 설정">
        <div className="space-y-2.5">
          <Choice
            label="차수"
            value={rel.cardinality}
            options={[
              ["many-to-one", "1 : N"],
              ["one-to-one", "1 : 1"],
            ]}
            onChange={(cardinality) => update({ cardinality })}
          />
          <Choice
            label="식별 관계"
            value={rel.identifying ? "yes" : "no"}
            options={[
              ["no", "비식별"],
              ["yes", "식별 (FK가 PK)"],
            ]}
            onChange={(v) => update({ identifying: v === "yes" })}
          />
          <Choice
            label={`자식 쪽 (${rel.from.table})`}
            value={opt.from}
            options={[
              ["mandatory", "필수 · 실선"],
              ["optional", "선택 · 점선"],
            ]}
            onChange={(v) => update({ childOptional: v === "optional" })}
          />
          <Choice
            label={`부모 쪽 (${rel.to.table})`}
            value={opt.to}
            options={[
              ["mandatory", "필수 · 실선"],
              ["optional", "선택 · 점선"],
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

      <Section title="연결 컬럼">
        <dl className="grid grid-cols-[72px_1fr] gap-x-2 gap-y-1.5 text-[12px]">
          <dt className="text-ink-2">자식 (FK)</dt>
          <dd className="min-w-0 truncate font-mono">
            {rel.from.table}.{rel.from.columns.join(", ")}
          </dd>
          <dt className="text-ink-2">부모 (참조)</dt>
          <dd className="min-w-0 truncate font-mono">
            {rel.to.table}.{rel.to.columns.join(", ")}
          </dd>
          <dt className="text-ink-2">선 경로</dt>
          <dd className="flex min-w-0 items-center gap-2">
            {rel.route ? "직접 옮김" : "자동"}
            {rel.route ? (
              <button
                type="button"
                onClick={() => setRelationshipRoute(index, null)}
                className="ml-auto h-5 rounded border border-line px-1.5 text-[11px] hover:bg-hover"
              >
                자동 경로로
              </button>
            ) : null}
          </dd>
        </dl>
        <p className="mt-2 text-[11px] leading-4 text-ink-3">
          선 양 끝의 동그라미를 끌면 카드 테두리(위·아래·왼쪽·오른쪽) 어디로든 옮겨집니다. 카드에
          붙은 구간을 옆으로 끌면 선 끝도 함께 움직이고, 가운데 꺾인 구간은 그 자리에서 옮겨집니다.
          선을 더블클릭하면 자동으로 돌아갑니다.
        </p>
      </Section>

      <DangerButton label="관계 삭제" onClick={() => deleteRelationship(index)} />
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
  return (
    <label>
      <FieldLabel>{label}</FieldLabel>
      <select
        className={`${inputClass} font-mono`}
        value={value ?? ""}
        onChange={(e) => onChange((e.target.value || null) as ReferentialAction | null)}
      >
        <option value="">지정 안 함</option>
        {ACTIONS.map((a) => (
          <option key={a} value={a}>
            {a}
          </option>
        ))}
      </select>
    </label>
  );
}
