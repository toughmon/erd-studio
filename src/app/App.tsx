import { ReactFlowProvider } from "@xyflow/react";
import { useEffect } from "react";
import { Canvas } from "../canvas/Canvas";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { NoticeToast } from "../components/NoticeToast";
import { setUnsaved } from "../lib/ipc";
import { useDiagramStore } from "../model/store";
import { Inspector } from "../panels/Inspector";
import { TablePanel } from "../panels/TablePanel";
import { isEditableTarget, newFile, openFile, saveFile } from "./actions";
import { ExportDialog } from "./ExportDialog";
import { ImportDialog } from "./ImportDialog";
import { StartScreen } from "./StartScreen";
import { StatusBar } from "./StatusBar";
import { TopBar } from "./TopBar";

export function App() {
  const screen = useDiagramStore((s) => s.screen);
  const importKind = useDiagramStore((s) => s.importKind);
  const exportOpen = useDiagramStore((s) => s.exportOpen);
  useGlobalShortcuts();
  useUnsavedSync();

  return (
    <>
      {screen === "start" ? (
        <StartScreen />
      ) : (
        <ReactFlowProvider>
          <Editor />
        </ReactFlowProvider>
      )}
      {importKind ? <ImportDialog kind={importKind} /> : null}
      {exportOpen && screen === "editor" ? <ExportDialog /> : null}
      <ConfirmDialog />
      <NoticeToast />
    </>
  );
}

/** 편집 화면: 툴바 / (테이블 목록 · 캔버스 · 속성 패널) / 상태 표시줄 */
function Editor() {
  return (
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)_auto] bg-surface text-ink">
      <TopBar />
      <div className="grid min-h-0 grid-cols-[260px_minmax(0,1fr)_320px]">
        <TablePanel />
        <Canvas />
        <Inspector />
      </div>
      <StatusBar />
    </div>
  );
}

/** 저장 안 된 변경 여부를 Rust에 알린다. Rust는 창을 닫을 때 이 값으로 확인 창을 띄운다 */
function useUnsavedSync() {
  useEffect(() => {
    let last = false;
    const sync = () => {
      const { screen, dirty, draftPending } = useDiagramStore.getState();
      const unsaved = screen === "editor" && (dirty || draftPending);
      if (unsaved === last) return;
      last = unsaved;
      setUnsaved(unsaved).catch(() => {});
    };
    sync();
    return useDiagramStore.subscribe(sync);
  }, []);
}

/**
 * ⌘/Ctrl+N 새 문서, O 열기, S 저장, ⇧S 다른 이름으로 저장, Z 되돌리기, ⇧Z·Y 다시 실행,
 * Delete/Backspace 선택 삭제, Esc 관계 도구 취소. 입력 칸 안에서는 저장 외에는 가로채지 않는다.
 */
function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const state = useDiagramStore.getState();
      // 창이 떠 있으면 그 창이 키를 받는다
      if (state.importKind || state.exportOpen || state.confirm) return;
      const editing = isEditableTarget(e.target);
      const inEditor = state.screen === "editor";
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (mod && !e.altKey) {
        if (key === "s" && inEditor) {
          e.preventDefault();
          void saveFile(e.shiftKey);
        } else if (key === "n" && !e.shiftKey) {
          e.preventDefault();
          newFile();
        } else if (key === "o" && !e.shiftKey) {
          e.preventDefault();
          openFile();
        } else if (!editing && inEditor && key === "z") {
          e.preventDefault();
          if (e.shiftKey) state.redo();
          else state.undo();
        } else if (!editing && inEditor && key === "y") {
          e.preventDefault();
          state.redo();
        }
        return;
      }
      if (editing || !inEditor) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        // 패널의 버튼·토글에 포커스가 있을 때는 지우지 않는다 (캔버스나 빈 곳에서만)
        if (!isCanvasTarget(e.target)) return;
        if (state.selection) {
          e.preventDefault();
          state.deleteSelection();
        }
      } else if (e.key === "Escape") {
        if (state.tool !== "select") state.setTool("select");
        else state.select(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** 캔버스 안이거나 포커스가 아무 데도 없을 때 누른 키인지 */
function isCanvasTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  if (target === document.body || target === document.documentElement) return true;
  return target.closest(".react-flow") !== null;
}
