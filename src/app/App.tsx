import { ReactFlowProvider } from "@xyflow/react";
import { useEffect } from "react";
import { Canvas } from "../canvas/Canvas";
import { NoticeToast } from "../components/NoticeToast";
import { useDiagramStore } from "../model/store";
import { Inspector } from "../panels/Inspector";
import { TablePanel } from "../panels/TablePanel";
import { openFile } from "./actions";
import { ImportDialog } from "./ImportDialog";
import { StartScreen } from "./StartScreen";
import { StatusBar } from "./StatusBar";
import { TopBar } from "./TopBar";

export function App() {
  const screen = useDiagramStore((s) => s.screen);
  const importKind = useDiagramStore((s) => s.importKind);
  useGlobalShortcuts();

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

function useGlobalShortcuts() {
  const newDocument = useDiagramStore((s) => s.newDocument);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (useDiagramStore.getState().importKind) return; // 가져오기 창이 열려 있으면 무시
      const key = e.key.toLowerCase();
      if (key === "n") {
        e.preventDefault();
        newDocument();
      } else if (key === "o") {
        e.preventDefault();
        void openFile();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newDocument]);
}
