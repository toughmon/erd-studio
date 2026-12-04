import { type Node, NodeResizer, type NodeProps } from "@xyflow/react";
import { memo, useEffect, useRef, useState } from "react";
import type { Note } from "../bindings/Note";
import { useT } from "../i18n";
import { useDiagramStore } from "../model/store";

export type NoteNodeData = { note: Note };
export type NoteNodeType = Node<NoteNodeData, "note">;

export const NOTE_MIN_WIDTH = 140;
export const NOTE_MIN_HEIGHT = 72;

/**
 * 캔버스 메모. 더블클릭하면 글을 고치고, 선택하면 모서리를 끌어 크기를 바꾼다.
 * 글은 입력을 마칠 때(포커스를 잃을 때) 문서에 반영한다
 */
export const NoteNode = memo(function NoteNode({ data, selected }: NodeProps<NoteNodeType>) {
  const t = useT().note;
  const { note } = data;
  const updateNote = useDiagramStore((s) => s.updateNote);
  const editingNote = useDiagramStore((s) => s.editingNote);
  const setEditingNote = useDiagramStore((s) => s.setEditingNote);
  const setDraftPending = useDiagramStore((s) => s.setDraftPending);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.text);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  // 새로 만든 메모는 바로 글을 쓰기 시작한다
  const isEditing = editing || editingNote === note.id;

  useEffect(() => {
    if (!isEditing) return;
    const area = areaRef.current;
    area?.focus();
    area?.setSelectionRange(area.value.length, area.value.length);
  }, [isEditing]);

  const finish = () => {
    setEditing(false);
    if (editingNote === note.id) setEditingNote(null);
    setDraftPending(false);
    if (draft !== note.text) updateNote(note.id, { text: draft });
  };

  return (
    <>
      <NodeResizer
        isVisible={selected && !isEditing}
        minWidth={NOTE_MIN_WIDTH}
        minHeight={NOTE_MIN_HEIGHT}
        lineClassName="erd-note-resize-line"
        handleClassName="erd-note-resize-handle"
        onResizeEnd={(_, p) =>
          updateNote(note.id, {
            position: { x: Math.round(p.x), y: Math.round(p.y) },
            width: Math.round(p.width),
            height: Math.round(p.height),
          })
        }
      />
      <div
        className={`erd-note flex h-full w-full flex-col rounded-md border shadow-sm ${
          selected ? "border-accent" : "border-[var(--note-line)]"
        }`}
        onDoubleClick={() => {
          setDraft(note.text);
          setEditing(true);
        }}
      >
        <div className="h-2 shrink-0 rounded-t-md bg-[var(--note-band)]" aria-hidden />
        {isEditing ? (
          <textarea
            ref={areaRef}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setDraftPending(true);
            }}
            onBlur={finish}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") e.currentTarget.blur();
            }}
            maxLength={16384}
            placeholder={t.placeholder}
            aria-label={t.label}
            className="nodrag nowheel nopan min-h-0 flex-1 resize-none bg-transparent px-2.5 py-1.5 text-[12px] leading-5 text-[var(--note-ink)] outline-none placeholder:text-[var(--note-ink-3)]"
          />
        ) : (
          <div
            className={`min-h-0 flex-1 overflow-y-auto px-2.5 py-1.5 text-[12px] leading-5 whitespace-pre-wrap ${
              note.text ? "text-[var(--note-ink)]" : "text-[var(--note-ink-3)]"
            } ${selected ? "nowheel" : ""}`}
            title={t.editHint}
          >
            {note.text || t.empty}
          </div>
        )}
      </div>
    </>
  );
});
