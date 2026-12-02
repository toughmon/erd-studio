import { useReactFlow } from "@xyflow/react";
import { useCallback } from "react";
import type { SourceKind } from "../bindings/SourceKind";
import { openDocument, saveDocument, toAppError } from "../lib/ipc";
import { NODE_WIDTH } from "../model/layout";
import { useDiagramStore } from "../model/store";

export const isMac =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
export const modKey = isMac ? "⌘" : "Ctrl+";

function showError(e: unknown) {
  const err = toAppError(e);
  useDiagramStore.getState().showNotice({
    tone: "error",
    title: err.message,
    lines: err.issues.map((i) => `${i.path}: ${i.message}`),
  });
}

/**
 * 입력 칸은 포커스를 잃을 때 값을 반영하므로, 저장·새 문서 전에 포커스를 빼서 반영시킨다.
 * 포커스가 있던 칸을 돌려준다 (저장 뒤 다시 포커스를 주려고)
 */
export function commitPendingInput(): HTMLElement | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !isEditableTarget(active)) return null;
  active.blur();
  return active;
}

/** 저장하지 않은 변경이 있으면 버려도 되는지 묻고 나서 실행한다 */
export function guardUnsaved(action: () => void, what: string): void {
  commitPendingInput();
  const { dirty, screen, askConfirm } = useDiagramStore.getState();
  if (!dirty || screen !== "editor") {
    action();
    return;
  }
  askConfirm({
    title: "저장하지 않은 변경 사항이 있습니다",
    message: `${what} 지금 문서의 변경 내용은 사라집니다. 계속할까요?`,
    confirmLabel: "버리고 계속",
    onConfirm: action,
  });
}

export function newFile(): void {
  guardUnsaved(() => useDiagramStore.getState().newDocument(), "새 다이어그램을 만들면");
}

/** 파일 열기: Rust가 대화상자·읽기·검증을 맡고, 화면은 결과만 받는다 */
export function openFile(): void {
  guardUnsaved(async () => {
    try {
      const opened = await openDocument();
      if (opened) {
        useDiagramStore.getState().loadDocument(opened.document, opened.fileName, opened.handle);
      }
    } catch (e) {
      showError(e);
    }
  }, "다른 파일을 열면");
}

export function openImport(kind: SourceKind): void {
  guardUnsaved(() => useDiagramStore.getState().openImport(kind), "가져온 결과로 바꾸면");
}

/** 저장이 진행 중인지 (⌘S를 연달아 눌러도 저장 대화상자·쓰기가 겹치지 않게) */
let saving = false;

/** 저장. 저장한 적이 없거나 saveAs면 위치를 묻는다 */
export async function saveFile(saveAs = false): Promise<void> {
  if (saving) return;
  const editing = commitPendingInput();
  const { document, fileHandle, markSaved, showNotice } = useDiagramStore.getState();
  if (editing?.isConnected) editing.focus();
  saving = true;
  try {
    const saved = await saveDocument(document, fileHandle, saveAs);
    if (!saved) return;
    // 저장하는 동안 바뀐 내용이 있으면 "변경됨" 표시를 유지한다
    const changedMeanwhile = useDiagramStore.getState().document !== document;
    markSaved(saved.fileName, saved.handle);
    if (changedMeanwhile) useDiagramStore.setState({ dirty: true });
    showNotice({ tone: "info", title: `저장했습니다: ${saved.fileName}` });
  } catch (e) {
    showError(e);
  } finally {
    saving = false;
  }
}

/** 현재 보이는 캔버스 가운데에 새 테이블을 넣는다 (ReactFlowProvider 안에서만 쓴다) */
export function useAddTable(): () => void {
  const { screenToFlowPosition } = useReactFlow();
  const addTable = useDiagramStore((s) => s.addTable);
  return useCallback(() => {
    const pane = document.querySelector(".react-flow")?.getBoundingClientRect();
    const center = pane
      ? { x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    const p = screenToFlowPosition(center);
    addTable({ x: Math.round(p.x - NODE_WIDTH / 2), y: Math.round(p.y - 40) });
  }, [addTable, screenToFlowPosition]);
}

/** 입력 칸에서 누른 키인지 (단축키가 글자 입력을 가로채지 않게) */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}
