import { isTauri } from "@tauri-apps/api/core";
import { useReactFlow } from "@xyflow/react";
import { useCallback } from "react";
import type { SourceKind } from "../bindings/SourceKind";
import { tr } from "../i18n";
import { renderDiagramPng } from "../lib/exportImage";
import { exportPng, openDocument, saveDocument, toAppError } from "../lib/ipc";
import { NOTE_HEIGHT, NOTE_WIDTH } from "../model/edit";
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
    title: tr().common.unsavedTitle,
    message: tr().actions.discardMessage(what),
    confirmLabel: tr().actions.discardConfirm,
    onConfirm: action,
  });
}

export function newFile(): void {
  guardUnsaved(() => useDiagramStore.getState().newDocument(), tr().actions.whenNew);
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
  }, tr().actions.whenOpen);
}

/** 가져오기 창을 연다. 통째로 바꿀지(변경 사항이 사라지는지)는 창에서 변환을 시작할 때 묻는다 */
export function openImport(kind: SourceKind): void {
  commitPendingInput();
  if (useDiagramStore.getState().agentBusy) {
    useDiagramStore.getState().showNotice({
      tone: "info",
      title: tr().actions.importBusy,
    });
    return;
  }
  useDiagramStore.getState().openImport(kind);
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
    // 저장한 문서를 기준으로 삼는다 (저장하는 동안 바뀐 내용이 있으면 "변경됨"이 유지된다)
    markSaved(saved.fileName, saved.handle, document);
    useDiagramStore.getState().setAutoSave(null);
    showNotice({ tone: "info", title: tr().actions.saved(saved.fileName) });
  } catch (e) {
    showError(e);
  } finally {
    saving = false;
  }
}

/** 자동 저장 간격 */
export const AUTOSAVE_MS = 10_000;

/**
 * 자동 저장: 저장 위치가 정해진 문서에 바뀐 내용이 있으면 그 파일에 조용히 덮어쓴다.
 * 토스트를 띄우지 않고 상태 표시줄에만 알리며, 입력 중인 칸의 포커스도 건드리지 않는다
 * (아직 반영하지 않은 입력은 포커스를 잃을 때 반영되고, 다음 자동 저장에 들어간다).
 * 한 번도 저장하지 않은 문서는 위치를 물어야 하므로 건너뛴다.
 */
export async function autoSave(): Promise<void> {
  const state = useDiagramStore.getState();
  // 에이전트가 고치는 중이면 끝난 뒤에 저장한다 (중간 상태를 쓰지 않게)
  if (saving || state.screen !== "editor" || !state.dirty || state.fileHandle === null) return;
  if (state.agentBusy) return;
  const { document, fileHandle, documentVersion } = state;
  saving = true;
  try {
    const saved = await saveDocument(document, fileHandle, false);
    const now = useDiagramStore.getState();
    // 저장하는 사이 다른 문서를 열었으면 결과를 새 문서에 붙이지 않는다
    if (!saved || now.documentVersion !== documentVersion || now.fileHandle !== fileHandle) return;
    now.markSaved(saved.fileName, saved.handle, document);
    now.setAutoSave({ at: Date.now() });
  } catch (e) {
    useDiagramStore.getState().setAutoSave({ error: toAppError(e).message });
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

/** 현재 보이는 캔버스 가운데에 새 메모를 넣고 바로 쓰기 시작한다 (ReactFlowProvider 안에서만 쓴다) */
export function useAddNote(): () => void {
  const { screenToFlowPosition } = useReactFlow();
  const addNote = useDiagramStore((s) => s.addNote);
  return useCallback(() => {
    const pane = document.querySelector(".react-flow")?.getBoundingClientRect();
    const center = pane
      ? { x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    const p = screenToFlowPosition(center);
    addNote({ x: Math.round(p.x - NOTE_WIDTH / 2), y: Math.round(p.y - NOTE_HEIGHT / 2) });
  }, [addNote, screenToFlowPosition]);
}

let exportingImage = false;

/**
 * 다이어그램 전체를 PNG로 저장한다 (ReactFlowProvider 안에서만 쓴다).
 * 선택 표시가 그림에 들어가지 않게 잠시 선택을 풀었다가 되돌린다
 */
export function useExportImage(): () => Promise<void> {
  const { getNodes } = useReactFlow();
  return useCallback(async () => {
    if (exportingImage) return;
    commitPendingInput();
    const state = useDiagramStore.getState();
    if (state.document.tables.length === 0 && !state.document.notes?.length) {
      state.showNotice({ tone: "info", title: tr().actions.imageEmpty });
      return;
    }
    exportingImage = true;
    const selection = state.selection;
    state.select(null);
    try {
      await nextFrames(2);
      const bytes = await renderDiagramPng(getNodes());
      const name = `${baseName(state.fileName, state.document.name)}.png`;
      if (!isTauri()) {
        // 브라우저 미리보기: 내려받기로 대신한다
        downloadBlob(bytes, name);
        return;
      }
      const saved = await exportPng(bytes, name);
      if (saved) state.showNotice({ tone: "info", title: tr().actions.imageSaved(saved) });
    } catch (e) {
      showError(e);
    } finally {
      exportingImage = false;
      if (useDiagramStore.getState().selection === null) {
        useDiagramStore.getState().select(selection);
      }
    }
  }, [getNodes]);
}

function nextFrames(n: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (left: number) =>
      left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1));
    step(n);
  });
}

/** 파일 이름에서 확장자(.erd.json, .json)를 뗀 이름. 없으면 문서 이름이나 diagram */
function baseName(fileName: string | null, docName?: string): string {
  const fromFile = fileName?.replace(/\.erd\.json$|\.json$/i, "");
  return (fromFile || docName || "diagram").replace(/[\\/:]/g, "_");
}

function downloadBlob(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/png" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
