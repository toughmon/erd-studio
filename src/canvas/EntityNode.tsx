import { Handle, type Node, type NodeProps, Position as HandlePosition } from "@xyflow/react";
import { Table2 } from "lucide-react";
import { memo } from "react";
import type { NameMode } from "../bindings/NameMode";
import type { Table } from "../bindings/Table";
import { Badge } from "../components/Badge";
import { tintVar } from "../lib/tints";
import { attributeMarker } from "../model/barker";
import { NODE_HEADER_HEIGHT, NODE_ROW_HEIGHT, NODE_WIDTH } from "../model/layout";

export type EntityNodeData = {
  table: Table;
  nameMode: NameMode;
  /** FK 컬럼 이름(소문자) 집합 */
  fkColumns: Set<string>;
};

export type EntityNodeType = Node<EntityNodeData, "entity">;

const MARKER_CLASS = { "#": "text-pk", "*": "text-ink-2", o: "text-ink-3" } as const;

/** 엔티티 카드. 바커 표기: 컬럼 앞 # 식별자, * 필수, o 선택 */
export const EntityNode = memo(function EntityNode({ data, selected }: NodeProps<EntityNodeType>) {
  const { table, nameMode, fkColumns } = data;
  const logical = nameMode === "logical";

  return (
    <div
      className={`overflow-hidden rounded-[10px] border bg-surface text-ink ${
        selected ? "border-accent ring-1 ring-accent" : "border-line"
      }`}
      style={{ width: NODE_WIDTH, borderTopWidth: 3, borderTopColor: tintVar(table.color) }}
    >
      <div
        className="flex items-center gap-2 border-b border-line px-2.5"
        style={{ height: NODE_HEADER_HEIGHT - 3 }}
      >
        <Table2 size={14} className="shrink-0 text-ink-2" aria-hidden />
        {logical ? (
          <>
            <span className="truncate text-[13px] font-semibold">
              {table.logicalName ?? table.name}
            </span>
            <span className="truncate font-mono text-[11px] text-ink-3">{table.name}</span>
          </>
        ) : (
          <>
            <span className="truncate font-mono text-[12px] font-semibold">{table.name}</span>
            {table.logicalName ? (
              <span className="truncate text-[11px] text-ink-3">{table.logicalName}</span>
            ) : null}
          </>
        )}
      </div>

      <div className="py-0.5">
        {table.columns.length === 0 ? (
          <div
            className="flex items-center px-2.5 text-[12px] text-ink-3"
            style={{ height: NODE_ROW_HEIGHT }}
          >
            컬럼 없음
          </div>
        ) : null}
        {table.columns.map((col) => {
          const marker = attributeMarker(col);
          const isFk = fkColumns.has(col.name.toLowerCase());
          return (
            <div
              key={col.name}
              className="relative flex items-center gap-1.5 px-2 hover:bg-hover"
              style={{ height: NODE_ROW_HEIGHT }}
            >
              <Handle
                type="source"
                id={`${col.name}:L`}
                position={HandlePosition.Left}
                isConnectable={false}
                className="erd-handle"
              />
              <span
                className={`w-3.5 shrink-0 text-center font-mono text-[12px] font-bold ${MARKER_CLASS[marker]}`}
                aria-label={marker === "#" ? "식별자" : marker === "*" ? "필수" : "선택"}
              >
                {marker}
              </span>
              <span
                className={`min-w-0 flex-1 truncate ${
                  logical ? "text-[12px]" : "font-mono text-[12px]"
                } ${col.pk ? "font-semibold" : ""}`}
              >
                {logical ? (col.logicalName ?? col.name) : col.name}
              </span>
              <span className="max-w-[92px] shrink-0 truncate font-mono text-[11px] text-ink-3">
                {col.type}
              </span>
              {isFk ? <Badge tone="fk">FK</Badge> : null}
              {col.unique && !col.pk ? <Badge tone="uq">UQ</Badge> : null}
              <Handle
                type="source"
                id={`${col.name}:R`}
                position={HandlePosition.Right}
                isConnectable={false}
                className="erd-handle"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
});
