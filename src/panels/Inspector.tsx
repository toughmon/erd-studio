import { Check, GitFork, Table2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Relationship } from "../bindings/Relationship";
import type { Table } from "../bindings/Table";
import { Badge } from "../components/Badge";
import { particle } from "../lib/korean";
import { HEADER_COLOR_LABEL, HEADER_COLORS, tintVar } from "../lib/tints";
import { findTable, foreignKeyTargets, isNotNull, resolveOptionality } from "../model/barker";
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

  return (
    <aside className="flex min-h-0 flex-col border-l border-line bg-surface">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
        <Tab active={!!table} icon={<Table2 size={14} />} label="테이블 속성" />
        <Tab active={!!relationship} icon={<GitFork size={14} />} label="관계 속성" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {table ? (
          <TableProperties key={table.name} table={table} document={document} />
        ) : relationship ? (
          <RelationshipProperties relationship={relationship} document={document} />
        ) : (
          <p className="px-1 py-6 text-center text-[12px] text-ink-3">
            캔버스에서 테이블이나 관계선을 선택하세요.
          </p>
        )}
      </div>
    </aside>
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

const inputClass =
  "h-[26px] w-full rounded-md border border-line bg-field px-2 text-[12px] outline-none focus:border-focus";

function TableProperties({ table, document }: { table: Table; document: ErdDocument }) {
  const updateTable = useDiagramStore((s) => s.updateTable);
  const renameTable = useDiagramStore((s) => s.renameTable);
  const showNotice = useDiagramStore((s) => s.showNotice);
  const [physical, setPhysical] = useState(table.name);
  const fkTargets = foreignKeyTargets(document, table);
  const pkColumns = table.columns.filter((c) => c.pk).map((c) => c.name);

  const commitRename = () => {
    const error = renameTable(table.name, physical);
    if (error) {
      showNotice({ tone: "error", title: error });
      setPhysical(table.name);
    }
  };

  return (
    <>
      <Section title="기본 정보">
        <FieldLabel>물리명 (PHYSICAL NAME)</FieldLabel>
        <input
          className={`${inputClass} mb-2.5 font-mono font-semibold`}
          value={physical}
          onChange={(e) => setPhysical(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setPhysical(table.name);
          }}
          spellCheck={false}
        />
        <FieldLabel>논리명 (LOGICAL NAME)</FieldLabel>
        <input
          className={`${inputClass} mb-2.5`}
          value={table.logicalName ?? ""}
          onChange={(e) => updateTable(table.name, { logicalName: e.target.value || undefined })}
        />
        <FieldLabel>코멘트 / 설명</FieldLabel>
        <textarea
          className={`${inputClass} mb-2.5 h-16 resize-none py-1.5`}
          value={table.comment ?? ""}
          onChange={(e) => updateTable(table.name, { comment: e.target.value || undefined })}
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
        title="컬럼 목록"
        aside={<span className="font-mono text-[11px] text-ink-3">{table.columns.length}</span>}
      >
        <ul className="-mx-1">
          {table.columns.map((col) => {
            const target = fkTargets.get(col.name.toLowerCase());
            return (
              <li key={col.name} className="rounded-md px-1 py-1.5 hover:bg-hover">
                <div className="flex min-w-0 items-baseline gap-1.5">
                  <span className="shrink-0 font-mono text-[12px] font-semibold">{col.name}</span>
                  {col.logicalName ? (
                    <span className="min-w-0 truncate text-[11px] text-ink-3">
                      ({col.logicalName})
                    </span>
                  ) : null}
                  <span
                    className="ml-auto max-w-[55%] min-w-0 truncate font-mono text-[11px] text-ink-2"
                    title={col.type}
                  >
                    {col.type}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-1">
                  {col.pk ? <Badge tone="pk">PK</Badge> : null}
                  {target ? <Badge tone="fk">FK</Badge> : null}
                  {isNotNull(col) ? <Badge tone="neutral">NN</Badge> : null}
                  {col.unique && !col.pk ? <Badge tone="uq">UQ</Badge> : null}
                  {col.autoIncrement ? <Badge tone="neutral">AI</Badge> : null}
                  {col.default ? (
                    <span className="truncate font-mono text-[10px] text-ink-3">
                      기본값 {col.default}
                    </span>
                  ) : null}
                  {target ? (
                    <span className="ml-auto truncate font-mono text-[10px] text-ink-3">
                      → {target}
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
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
    </>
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

function RelationshipProperties({
  relationship: rel,
  document,
}: {
  relationship: Relationship;
  document: ErdDocument;
}) {
  const logical = nameModeOf(document) === "logical";
  const label = (name: string) => {
    const t = findTable(document, name);
    return logical ? (t?.logicalName ?? name) : name;
  };
  const child = label(rel.from.table);
  const parent = label(rel.to.table);
  const opt = resolveOptionality(document, rel);
  const many = rel.cardinality === "many-to-one";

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

  const rows: [string, ReactNode][] = [
    ["자식 (FK)", <Mono key="from">{`${rel.from.table}.${rel.from.columns.join(", ")}`}</Mono>],
    ["부모 (참조)", <Mono key="to">{`${rel.to.table}.${rel.to.columns.join(", ")}`}</Mono>],
    ["차수", many ? "1 : N" : "1 : 1"],
    ["자식 쪽", opt.from === "mandatory" ? "필수 (실선)" : "선택 (점선)"],
    ["부모 쪽", opt.to === "mandatory" ? "필수 (실선)" : "선택 (점선)"],
    ["식별 관계", rel.identifying ? "예 (UID 바)" : "아니요"],
    ["ON DELETE", <Mono key="del">{rel.onDelete ?? "—"}</Mono>],
    ["ON UPDATE", <Mono key="upd">{rel.onUpdate ?? "—"}</Mono>],
  ];

  return (
    <>
      <Section title="바커 읽기">
        <p className="text-[13px] leading-5">{childSentence}</p>
        <p className="mt-1 text-[13px] leading-5">{parentSentence}</p>
      </Section>
      <Section title="관계 정보">
        <dl className="grid grid-cols-[88px_1fr] gap-x-2 gap-y-1.5 text-[12px]">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-ink-2">{k}</dt>
              <dd className="min-w-0 truncate">{v}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </>
  );
}

function Mono({ children }: { children: string }) {
  return <span className="font-mono text-[12px]">{children}</span>;
}
