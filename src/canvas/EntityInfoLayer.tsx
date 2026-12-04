import { Pencil, Table2, X } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Column } from "../bindings/Column";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Table } from "../bindings/Table";
import { Badge } from "../components/Badge";
import { tintVar } from "../lib/tints";
import { attributeMarker, findTable, foreignKeyTargets, sameName } from "../model/barker";
import { useT } from "../i18n";
import { useDiagramStore } from "../model/store";

const WIDTH = 680;
const GAP = 8;
const MARGIN = 12;
const MARKER_CLASS = { "#": "text-pk", "*": "text-ink-2", o: "text-ink-3" } as const;

/**
 * 엔터티 정보 레이어: 카드의 ⓘ 버튼으로 연다.
 * 테이블·컬럼 코멘트, 타입, 키, NULL 여부, 기본값, 관계, 인덱스를 한 장에 보여 준다 (읽기 전용).
 */
export function EntityInfoLayer() {
  const t = useT().entityInfo;
  const info = useDiagramStore((s) => s.entityInfo);
  const document = useDiagramStore((s) => s.document);
  const close = useDiagramStore((s) => s.closeEntityInfo);
  const select = useDiagramStore((s) => s.select);
  const table = info ? findTable(document, info.table) : undefined;
  const boxRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  // 버튼 오른쪽에 띄우되, 자리가 없으면 왼쪽으로, 화면 아래로 넘치면 위로 올린다
  useLayoutEffect(() => {
    if (!info || !boxRef.current) return;
    const height = boxRef.current.offsetHeight;
    const { anchor } = info;
    let left = anchor.right + GAP;
    if (left + WIDTH > window.innerWidth - MARGIN) left = anchor.left - GAP - WIDTH;
    left = Math.max(MARGIN, Math.min(left, window.innerWidth - WIDTH - MARGIN));
    const top = Math.max(MARGIN, Math.min(anchor.top, window.innerHeight - height - MARGIN));
    setPosition({ left, top });
  }, [info, table]);

  // 바깥을 누르거나 Esc를 누르면 닫는다 (ⓘ 버튼 자체는 버튼이 열고 닫는다)
  useEffect(() => {
    if (!info) return;
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (boxRef.current?.contains(target) || target?.closest?.(".erd-info-button")) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [info, close]);

  if (!info || !table) return null;

  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label={t.dialog(table.logicalName ?? table.name)}
      className="fixed z-30 flex max-h-[min(78vh,760px)] flex-col overflow-hidden rounded-xl border border-line bg-surface text-ink shadow-modal"
      style={{
        width: WIDTH,
        left: position?.left ?? -9999,
        top: position?.top ?? 0,
        borderTopWidth: 3,
        borderTopColor: tintVar(table.color),
      }}
    >
      <Header
        table={table}
        onEdit={() => {
          select({ kind: "table", name: table.name });
          close();
        }}
        onClose={close}
      />
      <div className="min-h-0 overflow-y-auto">
        <Comment text={table.comment} />
        <Columns document={document} table={table} />
        <Relations document={document} table={table} />
        <Indexes table={table} />
      </div>
    </div>
  );
}

function Header({
  table,
  onEdit,
  onClose,
}: {
  table: Table;
  onEdit: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const options = [table.options?.engine, table.options?.charset, table.options?.collate].filter(
    Boolean,
  );
  return (
    <header className="flex items-start gap-2.5 border-b border-line px-4 py-3">
      <Table2 size={16} className="mt-1 shrink-0 text-ink-2" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <h2 className="truncate text-[15px] font-semibold">{table.logicalName ?? table.name}</h2>
          <span className="truncate font-mono text-[12px] text-ink-3 select-text">
            {table.name}
          </span>
        </div>
        <p className="mt-0.5 text-[11px] text-ink-3">
          {t.entityInfo.summary(table.columns.length)}
          {options.length > 0 ? ` · ${options.join(" · ")}` : ""}
        </p>
      </div>
      <button
        type="button"
        onClick={onEdit}
        className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-line px-2 text-[12px] text-ink-2 hover:bg-hover hover:text-ink"
        title={t.entityInfo.editTitle}
      >
        <Pencil size={12} aria-hidden />
        {t.entityInfo.edit}
      </button>
      <button
        type="button"
        onClick={onClose}
        className="rounded p-1 text-ink-3 hover:bg-hover hover:text-ink"
        aria-label={t.common.closeEsc}
        title={t.common.closeEsc}
      >
        <X size={16} />
      </button>
    </header>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-3 last:border-b-0">
      <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-ink-3">{title}</h3>
      {children}
    </section>
  );
}

function Comment({ text }: { text?: string }) {
  const t = useT().entityInfo;
  return (
    <Section title={t.comment}>
      {text?.trim() ? (
        <p className="text-[13px] leading-5 whitespace-pre-wrap select-text">{text}</p>
      ) : (
        <p className="text-[12px] text-ink-3">{t.noComment}</p>
      )}
    </Section>
  );
}

function Columns({ document, table }: { document: ErdDocument; table: Table }) {
  const t = useT().entityInfo;
  const fks = foreignKeyTargets(document, table);
  return (
    <Section title={t.columns(table.columns.length)}>
      {table.columns.length === 0 ? (
        <p className="text-[12px] text-ink-3">{t.noColumns}</p>
      ) : (
        <table className="w-full table-fixed border-collapse text-[12px]">
          <colgroup>
            <col className="w-5" />
            <col className="w-[30%]" />
            <col className="w-[22%]" />
            <col className="w-[16%]" />
            <col />
          </colgroup>
          <thead>
            <tr className="text-left text-[11px] text-ink-3">
              <th className="pb-1.5 font-medium" aria-label={t.marker} />
              <th className="pb-1.5 font-medium">{t.name}</th>
              <th className="pb-1.5 font-medium">{t.typeDefault}</th>
              <th className="pb-1.5 font-medium">{t.key}</th>
              <th className="pb-1.5 font-medium">{t.comment}</th>
            </tr>
          </thead>
          <tbody>
            {table.columns.map((col) => (
              <ColumnRow key={col.name} column={col} fkTarget={fks.get(col.name.toLowerCase())} />
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

function ColumnRow({ column, fkTarget }: { column: Column; fkTarget?: string }) {
  const marker = attributeMarker(column);
  return (
    <tr className="border-t border-line align-top">
      <td className={`py-1.5 font-mono font-bold ${MARKER_CLASS[marker]}`}>{marker}</td>
      <td className="py-1.5 pr-2">
        <div className={`truncate ${column.pk ? "font-semibold" : ""}`}>
          {column.logicalName ?? column.name}
        </div>
        {column.logicalName ? (
          <div className="truncate font-mono text-[11px] text-ink-3 select-text">{column.name}</div>
        ) : null}
      </td>
      <td className="py-1.5 pr-2 font-mono text-[11px]">
        <div className="break-all text-ink-2 select-text">{column.type}</div>
        {column.default ? (
          <div className="break-all text-ink-3 select-text">= {column.default}</div>
        ) : null}
      </td>
      <td className="py-1.5 pr-2">
        <div className="flex flex-wrap gap-1">
          {column.pk ? <Badge tone="pk">PK</Badge> : null}
          {fkTarget ? <Badge tone="fk">FK</Badge> : null}
          {column.unique && !column.pk ? <Badge tone="uq">UQ</Badge> : null}
          {column.autoIncrement ? <Badge tone="neutral">AI</Badge> : null}
          <Badge tone="neutral">{column.pk || column.nullable === false ? "NN" : "NULL"}</Badge>
        </div>
        {fkTarget ? (
          <div className="mt-0.5 truncate font-mono text-[10px] text-ink-3" title={fkTarget}>
            → {fkTarget}
          </div>
        ) : null}
      </td>
      <td className="py-1.5 leading-[18px] whitespace-pre-wrap text-ink-2 select-text">
        {column.comment?.trim() ? column.comment : <span className="text-ink-3">—</span>}
      </td>
    </tr>
  );
}

function Relations({ document, table }: { document: ErdDocument; table: Table }) {
  const t = useT().entityInfo;
  const parents = document.relationships.filter((r) => sameName(r.from.table, table.name));
  const children = document.relationships.filter(
    (r) => sameName(r.to.table, table.name) && !sameName(r.from.table, table.name),
  );
  if (parents.length === 0 && children.length === 0) return null;
  const label = (name: string) => {
    const t = findTable(document, name);
    return t?.logicalName ? `${t.logicalName} (${t.name})` : name;
  };
  return (
    <Section title={t.relationships}>
      <ul className="space-y-1 text-[12px]">
        {parents.map((r, i) => (
          <li key={`p${i}`} className="flex gap-2">
            <span className="w-16 shrink-0 text-ink-3">{t.references}</span>
            <span className="min-w-0">
              {label(r.to.table)}
              <span className="ml-1.5 font-mono text-[11px] text-ink-3">
                {r.from.columns.join(", ")} → {r.to.columns.join(", ")}
                {r.identifying ? t.identifying : ""}
              </span>
            </span>
          </li>
        ))}
        {children.map((r, i) => (
          <li key={`c${i}`} className="flex gap-2">
            <span className="w-16 shrink-0 text-ink-3">{t.referencedBy}</span>
            <span className="min-w-0">
              {label(r.from.table)}
              <span className="ml-1.5 font-mono text-[11px] text-ink-3">
                {r.from.columns.join(", ")}
                {r.identifying ? t.identifying : ""}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Indexes({ table }: { table: Table }) {
  const t = useT().entityInfo;
  if (!table.indexes?.length) return null;
  return (
    <Section title={t.indexes}>
      <ul className="space-y-1 font-mono text-[11px] text-ink-2">
        {table.indexes.map((ix) => (
          <li key={ix.name}>
            {ix.unique ? "UNIQUE " : ""}
            {ix.name} ({ix.columns.join(", ")})
          </li>
        ))}
      </ul>
    </Section>
  );
}
