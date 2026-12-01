import { useReactFlow } from "@xyflow/react";
import { useCallback } from "react";
import { openDocument, toAppError } from "../lib/ipc";
import { NODE_WIDTH } from "../model/layout";
import { useDiagramStore } from "../model/store";

export const isMac =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
export const modKey = isMac ? "⌘" : "Ctrl+";

/** 파일 열기: Rust가 대화상자·읽기·검증을 맡고, 화면은 결과만 받는다 */
export async function openFile(): Promise<void> {
  const { loadDocument, showNotice } = useDiagramStore.getState();
  try {
    const opened = await openDocument();
    if (opened) loadDocument(opened.document, opened.fileName);
  } catch (e) {
    const err = toAppError(e);
    showNotice({
      tone: "error",
      title: err.message,
      lines: err.issues.map((i) => `${i.path}: ${i.message}`),
    });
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
