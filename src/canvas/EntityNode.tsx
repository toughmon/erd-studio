import {
  Handle,
  NodeResizeControl,
  ResizeControlVariant,
  type Node,
  type NodeProps,
  Position as HandlePosition,
  useUpdateNodeInternals,
} from "@xyflow/react";
import { Info, Table2 } from "lucide-react";
import { memo, useEffect } from "react";
import type { NameMode } from "../bindings/NameMode";
import type { Table } from "../bindings/Table";
import { Badge } from "../components/Badge";
import { tintVar } from "../lib/tints";
import { attributeMarker } from "../model/barker";
import { useT } from "../i18n";
import { useDiagramStore } from "../model/store";
import {
  clampWidth,
  MAX_CARD_WIDTH,
  MIN_CARD_WIDTH,
  NODE_HEADER_HEIGHT,
  NODE_ROW_HEIGHT,
} from "../model/cardSize";
import { HoverTip, useHoverTip } from "./HoverTip";

export type EntityNodeData = {
  table: Table;
  nameMode: NameMode;
  /** FK 컬럼 이름(소문자) 집합 */
  fkColumns: Set<string>;
  /** 고른 관계선이 잇는 컬럼 이름(소문자) 집합. 이 줄에 색을 입힌다 */
  linkedColumns: Set<string>;
  /** 관계 도구가 켜져 있는지 */
  connectMode: boolean;
  /** 관계 도구에서 부모로 고른 테이블인지 */
  pending: boolean;
};

export type EntityNodeType = Node<EntityNodeData, "entity">;

const MARKER_CLASS = { "#": "text-pk", "*": "text-ink-2", o: "text-ink-3" } as const;

/** 헤더 오른쪽 ⓘ: 엔터티 정보 레이어를 열고 닫는다 (카드 선택·끌기와 따로 동작) */
function InfoButton({ table, hasComment }: { table: string; hasComment: boolean }) {
  const t = useT().entity;
  const open = useDiagramStore((s) => s.entityInfo?.table === table);
  return (
    <button
      type="button"
      className={`erd-info-button nodrag nopan ml-auto flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-hover hover:text-accent ${
        open ? "bg-accent-soft text-accent" : hasComment ? "text-ink-2" : "text-ink-3"
      }`}
      title={t.info}
      aria-label={t.infoLabel}
      aria-pressed={open}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        const state = useDiagramStore.getState();
        if (open) {
          state.closeEntityInfo();
          return;
        }
        const r = e.currentTarget.getBoundingClientRect();
        state.openEntityInfo({
          table,
          anchor: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
        });
      }}
    >
      <Info size={14} aria-hidden />
    </button>
  );
}

/** 엔티티 카드. 바커 표기: 컬럼 앞 # 식별자, * 필수, o 선택 */
export const EntityNode = memo(function EntityNode({
  id,
  data,
  selected,
}: NodeProps<EntityNodeType>) {
  const t = useT().entity;
  const { table, nameMode, fkColumns, linkedColumns, connectMode, pending } = data;

  // 컬럼 이름이 바뀌면 관계선이 붙는 점(핸들)의 위치를 다시 잰다.
  // 이름만 바뀌면 카드 크기가 그대로라 React Flow가 스스로 다시 재지 않는다.
  const updateNodeInternals = useUpdateNodeInternals();
  const columnKey = table.columns.map((c) => c.name).join("\u0000");
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, columnKey, updateNodeInternals]);
  const logical = nameMode !== "physical";
  const both = nameMode === "both";
  const tip = useHoverTip();
  const ring = pending
    ? "border-pk ring-2 ring-pk"
    : selected
      ? "border-accent ring-1 ring-accent"
      : connectMode
        ? "border-line hover:border-accent hover:ring-1 hover:ring-accent"
        : "border-line";

  return (
    <div
      className={`relative rounded-[10px] border bg-surface text-ink ${ring} ${
        connectMode ? "cursor-crosshair" : ""
      }`}
      style={{ width: "100%", borderTopWidth: 3, borderTopColor: tintVar(table.color) }}
    >
      {/* 오른쪽 가장자리를 끌어 폭을 바꾼다. 더블클릭하면 내용에 맞춘 폭으로 돌아간다 */}
      <NodeResizeControl
        position="right"
        variant={ResizeControlVariant.Line}
        resizeDirection="horizontal"
        minWidth={MIN_CARD_WIDTH}
        maxWidth={MAX_CARD_WIDTH}
        className="erd-width-control"
        onResizeEnd={(_, p) =>
          useDiagramStore.getState().updateTable(table.name, { width: clampWidth(p.width) })
        }
      >
        <div
          className="erd-width-grip"
          title={table.width !== undefined ? t.resizeCustom : t.resize}
          onDoubleClick={(e) => {
            e.stopPropagation();
            useDiagramStore.getState().updateTable(table.name, { width: undefined });
          }}
        />
      </NodeResizeControl>
      {/* 끌어서 다른 테이블에 놓으면 관계를 만든다 (이 테이블이 부모) */}
      <Handle
        type="source"
        id="connect"
        position={HandlePosition.Right}
        isConnectable
        className={`erd-connect ${connectMode || selected ? "erd-connect-visible" : ""}`}
        title={t.connect}
        style={{ top: (NODE_HEADER_HEIGHT - 3) / 2 }}
      />
      <div
        className="flex items-center gap-2 overflow-hidden rounded-t-[8px] border-b border-line px-2.5"
        style={{ height: NODE_HEADER_HEIGHT - 3 }}
        {...tip.bind({ kind: "table" })}
      >
        <Table2 size={14} className="shrink-0 text-ink-2" aria-hidden />
        {logical ? (
          <>
            <span data-tip-name className="truncate text-[13px] font-semibold">
              {table.logicalName ?? table.name}
            </span>
            <span className="truncate font-mono text-[11px] text-ink-2">{table.name}</span>
          </>
        ) : (
          <>
            <span data-tip-name className="truncate font-mono text-[12px] font-semibold">
              {table.name}
            </span>
            {table.logicalName ? (
              <span className="truncate text-[11px] text-ink-2">{table.logicalName}</span>
            ) : null}
          </>
        )}
        <InfoButton table={table.name} hasComment={!!table.comment?.trim()} />
      </div>

      <div className="overflow-hidden rounded-b-[10px] py-0.5">
        {table.columns.length === 0 ? (
          <div
            className="flex items-center px-2.5 text-[12px] text-ink-3"
            style={{ height: NODE_ROW_HEIGHT }}
          >
            {t.noColumns}
          </div>
        ) : null}
        {table.columns.map((col) => {
          const marker = attributeMarker(col);
          const isFk = fkColumns.has(col.name.toLowerCase());
          // 고른 관계선이 잇는 컬럼: 줄 바탕은 옅은 노랑, 왼쪽 막대는 진한 노랑
          const linked = linkedColumns.has(col.name.toLowerCase());
          return (
            <div
              key={col.name}
              className={`relative flex items-center gap-1.5 px-2 ${
                linked
                  ? "bg-[var(--link-row)] font-semibold text-ink shadow-[inset_4px_0_0_var(--link-bar)]"
                  : "hover:bg-hover"
              }`}
              style={{ height: NODE_ROW_HEIGHT }}
              {...tip.bind({ kind: "column", name: col.name })}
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
                aria-label={
                  marker === "#" ? t.identifier : marker === "*" ? t.mandatory : t.optional
                }
              >
                {marker}
              </span>
              <span
                className={`max-w-[calc(100%-20px)] min-w-0 shrink-0 grow truncate ${
                  logical ? "text-[12px]" : "font-mono text-[12px]"
                } ${col.pk ? "font-semibold" : ""}`}
              >
                {/* 코멘트가 있는 컬럼은 점선 밑줄: 마우스를 올리면 툴팁으로 보인다 */}
                <span
                  data-tip-name
                  className={
                    col.comment?.trim()
                      ? "underline decoration-ink-3 decoration-dotted underline-offset-[3px]"
                      : ""
                  }
                >
                  {logical ? (col.logicalName ?? col.name) : col.name}
                </span>
                {both && col.logicalName ? (
                  <span className="ml-1.5 font-mono text-[11px] font-normal text-ink-2">
                    {col.name}
                  </span>
                ) : null}
              </span>
              {/* 좁히면 이름보다 타입이 먼저 줄어든다 */}
              <span className="min-w-0 shrink-[50] truncate font-mono text-[11px] text-ink-3">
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
      <HoverTip anchor={tip.anchor} table={table} />
    </div>
  );
});
