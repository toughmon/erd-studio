import { ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { Minimize2, Scan } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AgentPanel, useAgentDocumentReset } from "../agent/AgentPanel";
import { useChatStore } from "../agent/chatStore";
import { Canvas } from "../canvas/Canvas";
import { cardDragged, resetCardDragged } from "../canvas/dragFlag";
import { EntityInfoLayer } from "../canvas/EntityInfoLayer";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { NoticeToast } from "../components/NoticeToast";
import { useLangSync, useT } from "../i18n";
import { isWindowFullscreen, setUnsaved, setWindowFullscreen } from "../lib/ipc";
import { useThemeSync } from "../lib/theme";
import { type Selection, useDiagramStore } from "../model/store";
import { Inspector, inspectorHasContent } from "../panels/Inspector";
import { TablePanel } from "../panels/TablePanel";
import { AUTOSAVE_MS, autoSave, isEditableTarget, newFile, openFile, saveFile } from "./actions";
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
  useThemeSync();
  useLangSync();
  useWindowFullscreenSync();
  useAutoSave();
  useAgentDocumentReset();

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

// ───── 마우스 버튼을 누르고 있는지 (카드를 끄는 동안 패널을 펼치지 않으려고) ─────
let pointerHeld = false;
const heldListeners = new Set<() => void>();
function setHeld(held: boolean) {
  if (pointerHeld === held) return;
  pointerHeld = held;
  heldListeners.forEach((l) => l());
}
function subscribeHeld(listener: () => void) {
  if (heldListeners.size === 0) {
    window.addEventListener("pointerdown", onHeldDown, true);
    window.addEventListener("pointerup", onHeldUp, true);
    window.addEventListener("pointercancel", onHeldUp, true);
    window.addEventListener("blur", onHeldUp);
  }
  heldListeners.add(listener);
  return () => {
    heldListeners.delete(listener);
    if (heldListeners.size > 0) return;
    window.removeEventListener("pointerdown", onHeldDown, true);
    window.removeEventListener("pointerup", onHeldUp, true);
    window.removeEventListener("pointercancel", onHeldUp, true);
    window.removeEventListener("blur", onHeldUp);
  };
}
const onHeldDown = () => {
  resetCardDragged();
  setHeld(true);
};
const onHeldUp = () => {
  // 카드를 끌어 옮기다 골라진 것이면 그 선택으로는 패널을 펼치지 않는다 (클릭해야 펼친다)
  if (cardDragged()) draggedSelection = useDiagramStore.getState().selection;
  setHeld(false);
};
/** 끌어 옮기면서 골라진 선택. 이 선택이 그대로인 동안은 속성 패널을 펼치지 않는다 */
let draggedSelection: Selection = null;

/**
 * 속성 패널을 펼칠지. 고른 것이 생기면 마우스를 놓은 뒤에 펼친다.
 * 카드를 끌어 옮기기만 했으면 펼치지 않고, 그 카드를 클릭하면 펼친다.
 * 한번 펼치면 고른 것이 없어질 때까지 둔다
 */
function useInspectorOpen(): boolean {
  const selection = useDiagramStore((s) => s.selection);
  const hasContent = useDiagramStore((s) => inspectorHasContent(s.document, s.selection));
  const held = useSyncExternalStore(subscribeHeld, () => pointerHeld);
  const [open, setOpen] = useState(hasContent);
  if (!hasContent && open) setOpen(false);
  if (hasContent && !held && !open && selection !== draggedSelection) setOpen(true);
  return open && hasContent;
}

/** 편집 화면: 툴바 / (테이블 목록 · 캔버스 · 속성 패널) / 상태 표시줄 */
function Editor() {
  const fullscreen = useDiagramStore((s) => s.fullscreen);
  const agentOpen = useChatStore((s) => s.open);
  const inspectorOpen = useInspectorOpen();
  // 전체화면에서는 캔버스만 남긴다. 자리(순서)는 그대로 두어 캔버스가 다시 만들어지지 않게 한다
  return (
    <div
      className={`relative grid h-full grid-cols-[minmax(0,1fr)] bg-surface text-ink ${
        fullscreen ? "grid-rows-[minmax(0,1fr)]" : "grid-rows-[auto_minmax(0,1fr)_auto]"
      }`}
    >
      {fullscreen ? null : <TopBar />}
      <div
        className={`grid min-h-0 ${
          fullscreen
            ? "grid-cols-[minmax(0,1fr)]"
            : agentOpen
              ? inspectorOpen
                ? // 넓은 창에서는 속성 패널과 에이전트를 나란히 둔다 (대화하면서 속성을 본다)
                  "grid-cols-[260px_minmax(0,1fr)_360px] min-[1600px]:grid-cols-[260px_minmax(0,1fr)_min(600px,30vw)_360px]"
                : "grid-cols-[260px_minmax(0,1fr)_360px]"
              : inspectorOpen
                ? // 속성 패널은 640px. 창이 좁으면 캔버스 자리를 남기도록 창 폭의 42%까지만
                  "grid-cols-[260px_minmax(0,1fr)_min(640px,42vw)]"
                : // 고른 것이 없으면 아이콘 줄만
                  "grid-cols-[260px_minmax(0,1fr)_44px]"
        }`}
      >
        {fullscreen ? null : <TablePanel />}
        <Canvas />
        {fullscreen ? null : agentOpen ? (
          <>
            {inspectorOpen ? (
              <div className="hidden min-h-0 min-w-0 min-[1600px]:grid">
                <Inspector />
              </div>
            ) : null}
            <AgentPanel />
          </>
        ) : (
          <Inspector collapsed={!inspectorOpen} />
        )}
      </div>
      {fullscreen ? <FullscreenBar /> : <StatusBar />}
      <EntityInfoLayer />
    </div>
  );
}

/** 전체화면 위쪽 안내 막대. 잠시 뒤 흐려지고 마우스를 올리면 다시 보인다 */
function FullscreenBar() {
  const t = useT();
  const setFullscreen = useDiagramStore((s) => s.setFullscreen);
  const { fitView } = useReactFlow();
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setIdle(true), 2500);
    return () => window.clearTimeout(id);
  }, []);
  const button =
    "flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-ink-2 hover:bg-hover hover:text-ink";
  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center">
      <div
        className={`pointer-events-auto flex items-center gap-1 rounded-lg border border-line bg-surface p-1 shadow-popover transition-opacity duration-300 hover:opacity-100 ${
          idle ? "opacity-30" : "opacity-100"
        }`}
      >
        <span className="px-2 text-[12px] text-ink-3">{t.fullscreen.label}</span>
        <button
          type="button"
          className={button}
          onClick={() => void fitView({ padding: 0.06, maxZoom: 1.25, duration: 200 })}
        >
          <Scan size={14} aria-hidden />
          {t.fullscreen.fit}
        </button>
        <button type="button" className={button} onClick={() => setFullscreen(false)}>
          <Minimize2 size={14} aria-hidden />
          {t.fullscreen.exit}
          <kbd className="font-mono text-[11px] text-ink-3">Esc</kbd>
        </button>
      </div>
    </div>
  );
}

/** 전체화면 보기 상태를 OS 창에도 맞춘다 */
function useWindowFullscreenSync() {
  const fullscreen = useDiagramStore((s) => s.fullscreen);
  useEffect(() => {
    setWindowFullscreen(fullscreen).catch(() => {});
    if (!fullscreen) return;

    // macOS는 OS 전체화면에서 Esc·초록 버튼을 직접 처리해 화면에 키가 오지 않는다.
    // 창 크기가 바뀌면(전체화면이 풀리면 바뀐다) 실제 창 상태를 물어 화면도 되돌린다.
    // 들어가는 애니메이션 동안의 크기 변화는 무시한다
    const enteredAt = Date.now();
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        if (Date.now() - enteredAt < 1200) return;
        const native = await isWindowFullscreen().catch(() => null);
        if (native === false && useDiagramStore.getState().fullscreen) {
          useDiagramStore.getState().setFullscreen(false);
        }
      }, 250);
    };
    window.addEventListener("resize", check);
    return () => {
      window.removeEventListener("resize", check);
      window.clearTimeout(timer);
    };
  }, [fullscreen]);
}

/** 저장 안 된 변경 여부를 Rust에 알린다. Rust는 창을 닫을 때 이 값으로 확인 창을 띄운다 */
/** 10초마다 바뀐 내용을 저장 위치에 덮어쓴다 (조건은 autoSave가 본다) */
function useAutoSave() {
  useEffect(() => {
    const id = window.setInterval(() => void autoSave(), AUTOSAVE_MS);
    return () => window.clearInterval(id);
  }, []);
}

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
 * K 에이전트 패널, Delete/Backspace 선택 삭제, Esc 관계 도구 취소.
 * 입력 칸 안에서는 저장·에이전트 패널 외에는 가로채지 않는다.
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

      // 전체화면 보기: ⌘/Ctrl+Shift+F 또는 F11로 켜고 끈다
      if (inEditor && (e.key === "F11" || (mod && e.shiftKey && key === "f"))) {
        e.preventDefault();
        state.setFullscreen(!state.fullscreen);
        return;
      }
      if (mod && !e.altKey) {
        if (key === "s" && inEditor) {
          e.preventDefault();
          void saveFile(e.shiftKey);
        } else if (key === "k" && !e.shiftKey && inEditor && !state.fullscreen) {
          e.preventDefault();
          const chat = useChatStore.getState();
          chat.setOpen(!chat.open);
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
        } else if (!editing && inEditor && key === "a" && isCanvasTarget(e.target)) {
          e.preventDefault();
          state.selectAll();
        } else if (
          !editing &&
          inEditor &&
          key === "c" &&
          isCanvasTarget(e.target) &&
          // 엔터티 정보 등에서 글자를 골랐으면 글자 복사를 그대로 둔다
          !window.getSelection()?.toString()
        ) {
          e.preventDefault();
          state.copySelection();
        } else if (!editing && inEditor && key === "v" && isCanvasTarget(e.target)) {
          e.preventDefault();
          state.paste();
        } else if (!editing && inEditor && key === "d" && isCanvasTarget(e.target)) {
          e.preventDefault();
          state.duplicateSelection();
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
        if (state.fullscreen) state.setFullscreen(false);
        else if (state.tool !== "select") state.setTool("select");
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
