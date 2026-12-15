import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Column } from "../bindings/Column";
import type { Table } from "../bindings/Table";
import { useT } from "../i18n";

/** 마우스를 올린 뒤 툴팁이 뜨기까지 (지나가며 스친 것에는 뜨지 않게) */
const SHOW_DELAY = 300;
const GAP = 8;
const MARGIN = 8;

export type TipTarget = { kind: "table" } | { kind: "column"; name: string };

type Anchor = { target: TipTarget; row: DOMRect; card: DOMRect };

/**
 * 카드 위에 마우스를 올리면 코멘트를 보여 주는 툴팁.
 * 카드 오른쪽(자리가 없으면 왼쪽)에, 올린 줄 높이에 맞춰 띄운다.
 */
export function useHoverTip() {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const hide = () => {
    window.clearTimeout(timer.current);
    setAnchor(null);
  };

  // 끌기·확대·이동이 시작되면 자리가 어긋나므로 닫는다
  useEffect(() => {
    if (!anchor) return;
    window.addEventListener("pointerdown", hide, true);
    window.addEventListener("wheel", hide, true);
    return () => {
      window.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("wheel", hide, true);
    };
  }, [anchor]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const bind = (target: TipTarget) => ({
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
      if (e.buttons !== 0) return;
      const el = e.currentTarget;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        const card = el.closest(".react-flow__node") ?? el;
        setAnchor({
          target,
          row: el.getBoundingClientRect(),
          card: card.getBoundingClientRect(),
        });
      }, SHOW_DELAY);
    },
    onPointerLeave: hide,
  });

  return { anchor, bind };
}

export function HoverTip({ anchor, table }: { anchor: Anchor | null; table: Table }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!anchor || !boxRef.current) {
      setPosition(null);
      return;
    }
    const { width, height } = boxRef.current.getBoundingClientRect();
    let left = anchor.card.right + GAP;
    if (left + width > window.innerWidth - MARGIN) left = anchor.card.left - GAP - width;
    left = Math.max(MARGIN, left);
    const top = Math.max(
      MARGIN,
      Math.min(anchor.row.top - 6, window.innerHeight - height - MARGIN),
    );
    setPosition({ left, top });
  }, [anchor]);

  if (!anchor) return null;
  const column =
    anchor.target.kind === "column"
      ? table.columns.find((c) => anchor.target.kind === "column" && c.name === anchor.target.name)
      : undefined;
  if (anchor.target.kind === "column" && !column) return null;

  return createPortal(
    <div
      ref={boxRef}
      role="tooltip"
      className="pointer-events-none fixed z-50 max-w-[440px] min-w-[200px] rounded-lg border border-line bg-surface px-3.5 py-2.5 text-[14px] text-ink shadow-modal"
      style={{
        left: position?.left ?? -9999,
        top: position?.top ?? 0,
        visibility: position ? "visible" : "hidden",
      }}
    >
      {column ? <ColumnTip column={column} /> : <TableTip table={table} />}
    </div>,
    document.body,
  );
}

function Names({ logical, physical }: { logical?: string; physical: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="font-semibold break-all">{logical ?? physical}</span>
      {logical ? (
        <span className="font-mono text-[13px] break-all text-ink-3">{physical}</span>
      ) : null}
    </div>
  );
}

function CommentText({ text }: { text?: string }) {
  const t = useT().entity;
  const comment = text?.trim();
  return comment ? (
    <p className="mt-1.5 border-t border-line pt-1.5 leading-relaxed whitespace-pre-wrap text-ink-2">
      {comment}
    </p>
  ) : (
    <p className="mt-1.5 border-t border-line pt-1.5 text-ink-3">{t.noComment}</p>
  );
}

function TableTip({ table }: { table: Table }) {
  return (
    <>
      <Names logical={table.logicalName} physical={table.name} />
      <CommentText text={table.comment} />
    </>
  );
}

function ColumnTip({ column }: { column: Column }) {
  const t = useT().entity;
  const flags = [
    column.pk ? "PK" : null,
    column.pk || column.nullable === false ? "NOT NULL" : "NULL",
    column.autoIncrement ? "AUTO_INCREMENT" : null,
    column.unique && !column.pk ? "UNIQUE" : null,
    column.default?.trim() ? `${t.defaultValue} ${column.default.trim()}` : null,
  ].filter(Boolean);
  return (
    <>
      <Names logical={column.logicalName} physical={column.name} />
      <div className="mt-0.5 font-mono text-[13px] break-all text-ink-2">{column.type}</div>
      <div className="mt-0.5 text-[13px] text-ink-3">{flags.join(" · ")}</div>
      <CommentText text={column.comment} />
    </>
  );
}
