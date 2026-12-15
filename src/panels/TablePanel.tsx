import { useReactFlow } from "@xyflow/react";
import { Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useT } from "../i18n";
import { tintVar } from "../lib/tints";
import { nameModeOf, selectedItems, useDiagramStore } from "../model/store";
import { useAddTable } from "../app/actions";

/** 왼쪽 패널: 테이블 목록과 검색 */
export function TablePanel() {
  const tt = useT().tablePanel;
  const document = useDiagramStore((s) => s.document);
  const selection = useDiagramStore((s) => s.selection);
  const select = useDiagramStore((s) => s.select);
  const addTable = useAddTable();
  const { getNode, getZoom, setCenter } = useReactFlow();
  /** 목록에서 고른 테이블을 선택하고 캔버스 가운데로 옮긴다 (확대 비율은 그대로) */
  const reveal = (name: string) => {
    select({ kind: "table", name });
    const node = getNode(name);
    if (!node) return;
    const width = node.measured?.width ?? 0;
    const height = node.measured?.height ?? 0;
    void setCenter(node.position.x + width / 2, node.position.y + height / 2, {
      zoom: getZoom(),
      duration: 200,
    });
  };
  const [query, setQuery] = useState("");
  const logical = nameModeOf(document) !== "physical";

  const tables = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return document.tables;
    return document.tables.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.logicalName ?? "").toLowerCase().includes(q) ||
        t.columns.some(
          (c) => c.name.toLowerCase().includes(q) || (c.logicalName ?? "").includes(q),
        ),
    );
  }, [document.tables, query]);

  return (
    <aside className="flex min-h-0 flex-col border-r border-line bg-surface">
      <div className="flex h-10 items-center gap-2 px-3">
        <h2 className="text-[14px] font-semibold">{tt.title}</h2>
        <span className="rounded bg-hover px-1.5 font-mono text-[11px] text-ink-2">
          {document.tables.length}
        </span>
        <button
          type="button"
          onClick={addTable}
          className="ml-auto flex size-6 items-center justify-center rounded-md text-ink-2 hover:bg-hover hover:text-ink"
          title={tt.add}
          aria-label={tt.add}
        >
          <Plus size={15} />
        </button>
      </div>

      <div className="px-3 pb-2">
        <label className="flex h-[26px] items-center gap-1.5 rounded-md border border-line bg-field px-2 focus-within:border-focus">
          <Search size={13} className="text-ink-3" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tt.search}
            aria-label={tt.search}
            className="min-w-0 flex-1 bg-transparent text-[12px] outline-none placeholder:text-ink-3"
          />
        </label>
      </div>

      <ul className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {tables.map((table) => {
          const active = selectedItems(selection).tables.includes(table.name);
          return (
            <li key={table.name}>
              <button
                type="button"
                onClick={() => reveal(table.name)}
                className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left ${
                  active ? "bg-accent-soft" : "hover:bg-hover"
                }`}
              >
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: tintVar(table.color) }}
                  aria-hidden
                />
                <span
                  className={`truncate text-[13px] ${active ? "font-semibold text-accent" : ""}`}
                >
                  {logical ? (table.logicalName ?? table.name) : table.name}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-2">
                  {logical && table.logicalName ? table.name : ""}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-ink-3">
                  {table.columns.length} cols
                </span>
              </button>
            </li>
          );
        })}
        {document.tables.length > 0 && tables.length === 0 ? (
          <li className="px-2 py-3 text-[12px] text-ink-3">{tt.noResults}</li>
        ) : null}
        {document.tables.length === 0 ? (
          <li className="px-2 py-3 text-[12px] text-ink-3">{tt.empty}</li>
        ) : null}
      </ul>
    </aside>
  );
}
