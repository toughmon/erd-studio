import { create } from "zustand";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { NameMode } from "../bindings/NameMode";
import type { Position } from "../bindings/Position";
import type { SourceKind } from "../bindings/SourceKind";
import { placeAgentTables } from "./agentPlacement";
import { sameName } from "./barker";
import { tr } from "../i18n";
import * as edit from "./edit";
import { autoArrange, canvasAspect, routeOf, withLayout } from "./layout";
import { withTidyLines } from "./tidyLines";
import { type Clip, copyItems, pasteItems } from "./clipboard";

export function createEmptyDocument(): ErdDocument {
  return {
    format: "erd-schema",
    version: 1,
    dialect: "mysql",
    tables: [],
    relationships: [],
  };
}

export type Screen = "start" | "editor";

export type Selection =
  | { kind: "table"; name: string }
  | { kind: "relationship"; index: number }
  | { kind: "note"; id: string }
  /** 여러 개 (드래그 상자, ⌘/Ctrl+클릭). 항상 2개 이상 */
  | { kind: "group"; tables: string[]; notes: string[] }
  | null;

/** 선택에 든 테이블·메모 */
export function selectedItems(selection: Selection): { tables: string[]; notes: string[] } {
  if (selection?.kind === "table") return { tables: [selection.name], notes: [] };
  if (selection?.kind === "note") return { tables: [], notes: [selection.id] };
  if (selection?.kind === "group") return { tables: selection.tables, notes: selection.notes };
  return { tables: [], notes: [] };
}

/** 테이블·메모 목록을 선택으로 바꾼다 (하나면 단일 선택, 없으면 선택 없음) */
export function selectionOf(tables: string[], notes: string[]): Selection {
  if (tables.length + notes.length === 0) return null;
  if (tables.length === 1 && notes.length === 0) return { kind: "table", name: tables[0]! };
  if (notes.length === 1 && tables.length === 0) return { kind: "note", id: notes[0]! };
  return { kind: "group", tables, notes };
}

export type Notice = {
  tone: "error" | "info";
  title: string;
  lines?: string[];
};

export type Confirm = {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  /** 확인 버튼 색: 되돌리기 어려운 일은 danger(기본), 고르기만 하면 primary */
  tone?: "danger" | "primary";
  /** 두 번째 선택지 (예: 선만 정리 / 전체 다시 배치) */
  secondary?: { label: string; onSelect: () => void };
};

export type Tool = "select" | "relationship";
export type EntityInfo = {
  table: string;
  anchor: { left: number; top: number; right: number; bottom: number };
};
export type TablePatch = edit.TablePatch;

export type AutoSaveStatus = { at: number } | { error: string } | null;

const HISTORY_LIMIT = 100;
/** 같은 칸을 연달아 고치면(타이핑) 되돌리기 한 번으로 묶는 시간 */
const COALESCE_MS = 1200;

type DiagramState = {
  screen: Screen;
  document: ErdDocument;
  fileName: string | null;
  /** 저장할 파일 번호 (Rust가 경로를 기억한다). 아직 저장한 적이 없으면 null */
  fileHandle: number | null;
  /** 마지막 저장 이후 바뀌었는지 */
  dirty: boolean;
  /** 마지막으로 저장했거나 파일에서 연 문서. 되돌리기로 이 상태에 오면 "저장됨"으로 본다 */
  savedDocument: ErdDocument | null;
  /** 입력 칸에 아직 반영하지 않은(포커스를 잃기 전) 값이 있는지 */
  draftPending: boolean;
  /** 문서를 새로 열 때마다 1씩 늘어난다 (캔버스 화면 맞춤에 쓴다) */
  documentVersion: number;
  /** 자동 정렬처럼 배치가 통째로 바뀌었을 때 1씩 늘어난다 (캔버스가 그려진 뒤 화면을 맞춘다) */
  fitRequest: number;
  /** 전체화면 보기: 툴바·패널을 숨기고 캔버스만 보인다 */
  fullscreen: boolean;
  selection: Selection;
  notice: Notice | null;
  confirm: Confirm | null;
  /** 열려 있는 가져오기 창 (SQL·JSON → Claude Code 변환) */
  importKind: SourceKind | null;
  /** DDL 내보내기 창이 열려 있는지 */
  exportOpen: boolean;
  /** 엔터티 정보 레이어: 보여 줄 테이블과 연 버튼의 화면 위치 */
  entityInfo: EntityInfo | null;
  /** 바로 글을 쓰기 시작할 메모 (새로 만든 메모) */
  editingNote: string | null;
  /** 마지막 자동 저장 결과 (상태 표시줄에 보인다. 토스트는 띄우지 않는다) */
  autoSave: AutoSaveStatus;

  past: ErdDocument[];
  future: ErdDocument[];
  lastEdit: { key: string; at: number } | null;

  /** 에이전트가 문서를 고치는 중인지. 그동안 직접 편집은 막는다 */
  agentBusy: boolean;
  /** 에이전트 요청을 시작할 때의 문서 (요청 하나를 되돌리기 한 번으로 묶고, 중단 시 되돌린다) */
  agentBase: ErdDocument | null;

  tool: Tool;
  relationKind: edit.RelationKind;
  /** 관계 도구에서 먼저 고른 부모 테이블 */
  pendingParent: string | null;

  newDocument: () => void;
  /**
   * 문서 전체를 바꾼다 (파일 열기, 가져오기).
   * 넘기는 문서는 Rust 쪽 검증을 통과한 것이어야 한다.
   */
  loadDocument: (doc: ErdDocument, fileName: string | null, handle?: number | null) => void;
  /** 저장을 마쳤을 때. `saved`는 실제로 저장한 문서 (생략하면 지금 문서) */
  markSaved: (fileName: string, handle: number, saved?: ErdDocument) => void;
  /** 가져온 결과를 지금 문서에 합친 결과로 바꾼다 (되돌리기 가능, 화면 맞춤) */
  applyMerged: (doc: ErdDocument) => void;
  setAutoSave: (status: AutoSaveStatus) => void;
  select: (selection: Selection) => void;
  setNameMode: (mode: NameMode) => void;

  undo: () => void;
  redo: () => void;

  addTable: (position: Position) => string;
  updateTable: (name: string, patch: TablePatch) => void;
  /** 물리명 변경. 관계·좌표도 함께 바꾼다. 실패하면 이유를 돌려준다 */
  renameTable: (from: string, to: string) => string | null;
  moveTable: (name: string, position: Position) => void;
  /** 함께 끌어 옮긴 테이블·메모 (되돌리기 한 번) */
  moveItems: (moves: { kind: "table" | "note"; id: string; position: Position }[]) => void;
  addNote: (position: Position) => string;
  updateNote: (id: string, patch: edit.NotePatch) => void;
  setEditingNote: (id: string | null) => void;
  /** ⌘/Ctrl+클릭: 선택에 더하거나 뺀다 */
  toggleSelect: (item: { kind: "table" | "note"; id: string }) => void;
  /** 테이블·메모 전체 선택 */
  selectAll: () => void;
  /** 고른 테이블·메모를 앱 안 클립보드에 복사한다 */
  copySelection: () => void;
  /** 클립보드의 테이블·메모를 붙여 넣고 고른다 */
  paste: () => void;
  /** 고른 테이블·메모를 바로 옆에 복제한다 */
  duplicateSelection: () => void;
  /**
   * 모든 테이블을 다시 자동 배치한다. `aspect`는 캔버스의 너비/높이.
   * 직접 옮긴 관계선 경로는 새 배치와 맞지 않으므로 지운다
   */
  arrange: (aspect: number) => void;
  /** 카드 위치는 두고 관계선만 정리한다 */
  tidyLines: () => void;
  deleteTable: (name: string) => void;

  addColumn: (table: string) => number | null;
  /** 실패하면 이유를 돌려준다. key가 같으면 되돌리기 기록을 묶는다 */
  updateColumn: (table: string, index: number, patch: edit.ColumnPatch) => string | null;
  /** 컬럼을 `to`번째로 옮긴다. 옮긴 자리를 돌려준다 */
  moveColumn: (table: string, index: number, to: number) => number | null;
  deleteColumn: (table: string, index: number) => void;
  addIndex: (table: string) => number | null;
  /** 실패하면 이유를 돌려준다 */
  updateIndex: (table: string, index: number, patch: edit.IndexPatch) => string | null;
  deleteIndex: (table: string, index: number) => void;

  connect: (parent: string, child: string) => string | null;
  updateRelationship: (index: number, patch: edit.RelationshipPatch) => string | null;
  deleteRelationship: (index: number) => void;
  /** 관계선 경로(시작·끝점, 꺾인 구간) 변경. null인 항목은 자동으로 되돌린다 */
  setRelationshipRoute: (index: number, patch: edit.RoutePatch | null) => void;
  /** 선택한 테이블·관계를 지운다 */
  deleteSelection: () => void;

  setTool: (tool: Tool) => void;
  setRelationKind: (kind: edit.RelationKind) => void;
  /** 관계 도구에서 테이블을 클릭했을 때: 첫 클릭은 부모, 두 번째 클릭은 자식 */
  pickForRelationship: (table: string) => void;

  setDraftPending: (pending: boolean) => void;
  setFullscreen: (fullscreen: boolean) => void;
  showNotice: (notice: Notice) => void;
  dismissNotice: () => void;
  askConfirm: (confirm: Confirm) => void;
  closeConfirm: () => void;
  openImport: (kind: SourceKind) => void;
  closeImport: () => void;
  openExport: () => void;
  closeExport: () => void;
  openEntityInfo: (info: EntityInfo) => void;
  closeEntityInfo: () => void;

  /** 에이전트 요청 시작. 지금 문서를 기준으로 삼는다 */
  agentBegin: () => void;
  /** 에이전트가 고친 문서를 바로 보여 준다 (Rust 검증을 통과한 문서). 새 테이블에는 자리를 준다 */
  agentApply: (doc: ErdDocument) => void;
  /** 에이전트 요청 끝. 바뀐 것이 있으면 되돌리기 한 번으로 남긴다. `revert`면 시작 전으로 되돌린다 */
  agentEnd: (options: { revert: boolean; select?: string[] }) => void;
};

export function nameModeOf(doc: ErdDocument): NameMode {
  return doc.view?.nameMode ?? "logical";
}

/** 관계를 구별하는 값 (관계에는 ID가 없어 양 끝 테이블·컬럼으로 찾는다) */
function relationshipKey(r: ErdDocument["relationships"][number]): string {
  const end = (e: { table: string; columns: string[] }) =>
    [e.table, ...e.columns].map((s) => s.toLowerCase()).join(",");
  return `${end(r.from)}>${end(r.to)}`;
}

/**
 * 문서가 바뀐 뒤에도 같은 대상을 가리키도록 선택을 맞춘다.
 * 관계는 순서 번호로 선택하므로, 되돌리기 등으로 순서가 바뀌면 같은 관계를 다시 찾는다
 */
function validSelection(prev: ErdDocument, doc: ErdDocument, selection: Selection): Selection {
  if (selection?.kind === "table") {
    return doc.tables.some((t) => t.name === selection.name) ? selection : null;
  }
  if (selection?.kind === "note") {
    return doc.notes?.some((n) => n.id === selection.id) ? selection : null;
  }
  if (selection?.kind === "group") {
    const tables = selection.tables.filter((name) => doc.tables.some((t) => t.name === name));
    const notes = selection.notes.filter((id) => doc.notes?.some((n) => n.id === id));
    if (tables.length === selection.tables.length && notes.length === selection.notes.length) {
      return selection;
    }
    return selectionOf(tables, notes);
  }
  if (selection?.kind === "relationship") {
    const rel = prev.relationships[selection.index];
    if (!rel) return null;
    if (doc.relationships[selection.index] === rel) return selection;
    let index = doc.relationships.indexOf(rel);
    if (index < 0) {
      const key = relationshipKey(rel);
      index = doc.relationships.findIndex((r) => relationshipKey(r) === key);
    }
    return index < 0 ? null : { kind: "relationship", index };
  }
  return null;
}

/** 저장한 문서와 내용이 같은지. 편집 함수는 바뀌지 않은 부분을 그대로 두므로 참조로 비교한다 */
function sameContent(doc: ErdDocument, saved: ErdDocument | null): boolean {
  if (!saved) return false;
  if (doc === saved) return true;
  return (
    doc.tables === saved.tables &&
    doc.relationships === saved.relationships &&
    doc.layout === saved.layout &&
    doc.notes === saved.notes &&
    doc.name === saved.name &&
    JSON.stringify(doc.view ?? null) === JSON.stringify(saved.view ?? null)
  );
}

/** 관계 도구에서 고른 부모 테이블이 사라졌으면 비운다 */
function validPending(doc: ErdDocument, pending: string | null): string | null {
  return pending && doc.tables.some((t) => t.name === pending) ? pending : null;
}

const freshDocumentState = {
  past: [] as ErdDocument[],
  future: [] as ErdDocument[],
  lastEdit: null,
  selection: null,
  tool: "select" as Tool,
  pendingParent: null,
  entityInfo: null,
  editingNote: null as string | null,
  autoSave: null as AutoSaveStatus,
  agentBusy: false,
  agentBase: null as ErdDocument | null,
};

function agentBusyNotice(): Notice {
  const t = tr().notices;
  return { tone: "info", title: t.agentBusyTitle, lines: [t.agentBusyLine] };
}

/** 앱 안 클립보드 (문서를 바꿔도 남는다). 같은 것을 여러 번 붙여 넣으면 점점 비켜 놓는다 */
let clip: Clip | null = null;
let pasteTimes = 0;

export const useDiagramStore = create<DiagramState>()((set, get) => {
  /** 문서를 바꾸고 되돌리기 기록을 남긴다. 에이전트가 고치는 중에는 받지 않는다 */
  const commit = (doc: ErdDocument, key?: string, extra?: Partial<DiagramState>) =>
    set((s) => {
      if (s.agentBusy) return s.document === doc ? {} : { notice: agentBusyNotice() };
      const now = Date.now();
      const coalesce = !!key && s.lastEdit?.key === key && now - s.lastEdit.at < COALESCE_MS;
      return {
        document: doc,
        past: coalesce ? s.past : [...s.past, s.document].slice(-HISTORY_LIMIT),
        future: [],
        lastEdit: key ? { key, at: now } : null,
        dirty: !sameContent(doc, s.savedDocument),
        selection: validSelection(s.document, doc, s.selection),
        pendingParent: validPending(doc, s.pendingParent),
        ...extra,
      };
    });

  const notifyError = (error: string) => set({ notice: { tone: "error", title: error } });

  /** 에이전트가 고치는 중이면 알리고 true. 편집 동작은 시작할 때 이것으로 막는다 */
  const agentBusy = () => {
    if (!get().agentBusy) return false;
    set({ notice: agentBusyNotice() });
    return true;
  };
  const busyError = () => tr().notices.agentBusyError;

  return {
    screen: "start",
    document: createEmptyDocument(),
    fileName: null,
    fileHandle: null,
    dirty: false,
    savedDocument: null,
    draftPending: false,
    documentVersion: 0,
    fitRequest: 0,
    fullscreen: false,
    notice: null,
    confirm: null,
    importKind: null,
    exportOpen: false,
    relationKind: { identifying: false, cardinality: "many-to-one" },
    ...freshDocumentState,

    newDocument: () =>
      set((s) => {
        const document = createEmptyDocument();
        return {
          ...freshDocumentState,
          screen: "editor",
          document,
          savedDocument: document,
          fileName: null,
          fileHandle: null,
          dirty: false,
          documentVersion: s.documentVersion + 1,
        };
      }),

    loadDocument: (doc, fileName, handle = null) =>
      set((s) => {
        const document = withLayout(doc, canvasAspect());
        return {
          ...freshDocumentState,
          screen: "editor",
          document,
          // 파일에서 연 문서만 "저장됨"이다. 가져온 결과는 아직 저장 전이다
          savedDocument: handle === null ? null : document,
          fileName,
          fileHandle: handle,
          dirty: handle === null,
          documentVersion: s.documentVersion + 1,
        };
      }),

    markSaved: (fileName, handle, saved) =>
      set((s) => {
        const savedDocument = saved ?? s.document;
        // 저장하는 동안 바뀐 내용이 있으면 "변경됨"을 유지한다
        return {
          fileName,
          fileHandle: handle,
          savedDocument,
          dirty: !sameContent(s.document, savedDocument),
        };
      }),

    setAutoSave: (autoSave) => set({ autoSave }),

    applyMerged: (doc) => commit(doc, undefined, { fitRequest: get().fitRequest + 1 }),

    select: (selection) => set({ selection }),

    setNameMode: (mode) =>
      set((s) => {
        const document = {
          ...s.document,
          view: { showFkColumns: true, ...s.document.view, nameMode: mode },
        };
        return { document, dirty: !sameContent(document, s.savedDocument) };
      }),

    undo: () =>
      set((s) => {
        if (s.agentBusy) return { notice: agentBusyNotice() };
        const prev = s.past.at(-1);
        if (!prev) return {};
        const document = { ...prev, view: s.document.view };
        return {
          document,
          past: s.past.slice(0, -1),
          future: [s.document, ...s.future].slice(0, HISTORY_LIMIT),
          lastEdit: null,
          dirty: !sameContent(document, s.savedDocument),
          selection: validSelection(s.document, document, s.selection),
          pendingParent: validPending(document, s.pendingParent),
        };
      }),

    redo: () =>
      set((s) => {
        if (s.agentBusy) return { notice: agentBusyNotice() };
        const next = s.future[0];
        if (!next) return {};
        const document = { ...next, view: s.document.view };
        return {
          document,
          past: [...s.past, s.document].slice(-HISTORY_LIMIT),
          future: s.future.slice(1),
          lastEdit: null,
          dirty: !sameContent(document, s.savedDocument),
          selection: validSelection(s.document, document, s.selection),
          pendingParent: validPending(document, s.pendingParent),
        };
      }),

    addTable: (position) => {
      if (agentBusy()) return "";
      const r = edit.addTable(get().document, position);
      if (!r.ok) return "";
      commit(r.doc, undefined, { selection: { kind: "table", name: r.name } });
      return r.name;
    },

    updateTable: (name, patch) => {
      const field = Object.keys(patch).join(",");
      commit(edit.updateTable(get().document, name, patch), `table:${name}:${field}`);
    },

    renameTable: (from, to) => {
      if (agentBusy()) return busyError();
      const r = edit.renameTable(get().document, from, to);
      if (!r.ok) return r.error;
      if (r.doc === get().document) return null;
      const next = to.trim();
      const selection = get().selection;
      const info = get().entityInfo;
      commit(r.doc, undefined, {
        selection:
          selection?.kind === "table" && selection.name === from
            ? { kind: "table", name: next }
            : selection,
        entityInfo: info?.table === from ? { ...info, table: next } : info,
      });
      return null;
    },

    arrange: (aspect) => {
      if (agentBusy()) return;
      const doc = get().document;
      if (doc.tables.length === 0) return;
      const routed = doc.relationships.filter((r) => r.route).length;
      // 관계선이 꺾이는 세로 구간도 함께 정해 선끼리 겹치거나 엇갈리지 않게 한다.
      // 직접 옮긴 경로(끝점 위치 포함)는 새 배치와 맞지 않으므로 지운다
      const arrangement = autoArrange(doc, aspect);
      commit({
        ...doc,
        layout: arrangement.positions,
        relationships: doc.relationships.map((r, i) => {
          const route = routeOf(arrangement, i);
          if (route) return { ...r, route };
          if (!r.route) return r;
          const next = { ...r };
          delete next.route;
          return next;
        }),
      });
      set((s) => ({
        fitRequest: s.fitRequest + 1,
        notice: {
          tone: "info",
          title: tr().notices.arranged(doc.tables.length),
          lines: [...(routed > 0 ? [tr().notices.routesReset(routed)] : []), tr().common.undoHint],
        },
      }));
    },

    tidyLines: () => {
      if (agentBusy()) return;
      const doc = get().document;
      if (doc.relationships.length === 0) return;
      commit(withTidyLines(doc));
      set({
        notice: {
          tone: "info",
          title: tr().notices.linesTidied(doc.relationships.length),
          lines: [tr().notices.cardsKept, tr().common.undoHint],
        },
      });
    },

    // 키보드로 여러 번 옮기면 되돌리기 한 번으로 묶는다
    moveTable: (name, position) =>
      commit(edit.moveTable(get().document, name, position), `move:${name}`),

    moveItems: (moves) => {
      if (moves.length === 0) return;
      const key = moves.length === 1 ? `move:${moves[0]!.id}` : undefined;
      commit(edit.moveItems(get().document, moves), key);
    },

    addNote: (position) => {
      if (agentBusy()) return "";
      const { doc, id } = edit.addNote(get().document, position);
      commit(doc, undefined, { selection: { kind: "note", id }, editingNote: id });
      return id;
    },

    updateNote: (id, patch) => {
      const field = Object.keys(patch).join(",");
      commit(edit.updateNote(get().document, id, patch), `note:${id}:${field}`);
    },

    setEditingNote: (editingNote) => set({ editingNote }),

    toggleSelect: (item) => {
      const { tables, notes } = selectedItems(get().selection);
      const list = item.kind === "table" ? tables : notes;
      const next = list.includes(item.id) ? list.filter((x) => x !== item.id) : [...list, item.id];
      set({
        selection: item.kind === "table" ? selectionOf(next, notes) : selectionOf(tables, next),
      });
    },

    copySelection: () => {
      const { tables, notes } = selectedItems(get().selection);
      const copied = copyItems(get().document, tables, notes);
      if (!copied) return;
      clip = copied;
      pasteTimes = 0;
      set({
        notice: {
          tone: "info",
          title: tr().notices.copied(tr().common.selection(tables.length, notes.length)),
        },
      });
    },

    paste: () => {
      if (!clip || agentBusy()) return;
      pasteTimes += 1;
      const r = pasteItems(get().document, clip, pasteTimes);
      commit(r.doc, undefined, { selection: selectionOf(r.tables, r.notes) });
    },

    duplicateSelection: () => {
      if (agentBusy()) return;
      const { tables, notes } = selectedItems(get().selection);
      const copied = copyItems(get().document, tables, notes);
      if (!copied) return;
      const r = pasteItems(get().document, copied);
      commit(r.doc, undefined, { selection: selectionOf(r.tables, r.notes) });
    },

    selectAll: () => {
      const doc = get().document;
      set({
        selection: selectionOf(
          doc.tables.map((t) => t.name),
          (doc.notes ?? []).map((n) => n.id),
        ),
      });
    },

    deleteTable: (name) => {
      if (agentBusy()) return;
      const doc = get().document;
      const touching = doc.relationships.filter(
        (r) => sameName(r.from.table, name) || sameName(r.to.table, name),
      );
      // 이 테이블을 부모로 둔 자식의 FK 컬럼은 남는다 (관계를 지울 때와 같은 동작)
      const leftFks = touching
        .filter((r) => sameName(r.to.table, name) && !sameName(r.from.table, name))
        .map((r) => `${r.from.table}.${r.from.columns.join(", ")}`);
      commit(edit.deleteTable(doc, name), undefined, { selection: null });
      const lines: string[] = [];
      const t = tr();
      if (touching.length > 0) lines.push(t.notices.relationsRemoved(touching.length));
      if (leftFks.length > 0) lines.push(t.notices.fksKept(leftFks.join(" · ")));
      lines.push(t.common.undoHint);
      set({ notice: { tone: "info", title: t.notices.tableDeleted(name), lines } });
    },

    addColumn: (table) => {
      if (agentBusy()) return null;
      const r = edit.addColumn(get().document, table);
      if (!r.ok) {
        notifyError(r.error);
        return null;
      }
      commit(r.doc);
      return r.index;
    },

    updateColumn: (table, index, patch) => {
      if (agentBusy()) return busyError();
      const r = edit.updateColumn(get().document, table, index, patch);
      if (!r.ok) return r.error;
      commit(r.doc, `column:${table}:${index}:${Object.keys(patch).join(",")}`);
      return null;
    },

    moveColumn: (table, index, to) => {
      if (agentBusy()) return null;
      const r = edit.moveColumn(get().document, table, index, to);
      if (!r.ok) return null;
      commit(r.doc);
      return r.index;
    },

    addIndex: (table) => {
      if (agentBusy()) return null;
      const r = edit.addIndex(get().document, table);
      if (!r.ok) {
        notifyError(r.error);
        return null;
      }
      commit(r.doc);
      return r.index;
    },

    updateIndex: (table, index, patch) => {
      if (agentBusy()) return busyError();
      const r = edit.updateIndex(get().document, table, index, patch);
      if (!r.ok) return r.error;
      commit(r.doc, `index:${table}:${index}:${Object.keys(patch).join(",")}`);
      return null;
    },

    deleteIndex: (table, index) => {
      if (agentBusy()) return;
      const r = edit.deleteIndex(get().document, table, index);
      if (!r.ok) return notifyError(r.error);
      commit(r.doc);
    },

    deleteColumn: (table, index) => {
      if (agentBusy()) return;
      const r = edit.deleteColumn(get().document, table, index);
      if (!r.ok) return notifyError(r.error);
      commit(r.doc);
      if (r.removedRelationships > 0) {
        set({
          notice: {
            tone: "info",
            title: tr().notices.columnRelationsRemoved(r.removedRelationships),
            lines: [tr().common.undoHint],
          },
        });
      }
    },

    connect: (parent, child) => {
      if (agentBusy()) return busyError();
      const r = edit.connectTables(get().document, parent, child, get().relationKind);
      if (!r.ok) return r.error;
      commit(r.doc, undefined, {
        selection: { kind: "relationship", index: r.index },
        pendingParent: null,
        tool: "select",
      });
      if (r.sameParent) {
        set({
          notice: {
            tone: "info",
            title: tr().notices.extraFk(child, parent),
            lines: [tr().notices.extraFkLine(r.fkColumns.join(", ")), tr().notices.mistakeUndo],
          },
        });
      }
      return null;
    },

    updateRelationship: (index, patch) => {
      if (agentBusy()) return busyError();
      const r = edit.updateRelationship(get().document, index, patch);
      if (!r.ok) return r.error;
      commit(r.doc);
      return null;
    },

    setRelationshipRoute: (index, route) => {
      const r = edit.setRelationshipRoute(get().document, index, route);
      if (r.ok) commit(r.doc);
    },

    deleteRelationship: (index) => {
      const { selection } = get();
      const removedSelected = selection?.kind === "relationship" && selection.index === index;
      commit(
        edit.deleteRelationship(get().document, index),
        undefined,
        removedSelected ? { selection: null } : undefined,
      );
    },

    deleteSelection: () => {
      if (agentBusy()) return;
      const { selection } = get();
      if (selection?.kind === "table") get().deleteTable(selection.name);
      else if (selection?.kind === "relationship") get().deleteRelationship(selection.index);
      else if (selection?.kind === "note") {
        commit(edit.deleteNotes(get().document, [selection.id]), undefined, { selection: null });
      } else if (selection?.kind === "group") {
        let doc = edit.deleteNotes(get().document, selection.notes);
        const before = doc.relationships.length;
        for (const name of selection.tables) doc = edit.deleteTable(doc, name);
        const removed = before - doc.relationships.length;
        commit(doc, undefined, { selection: null });
        const t = tr();
        set({
          notice: {
            tone: "info",
            title: t.notices.deletedItems(selection.tables.length, selection.notes.length),
            lines: [
              ...(removed > 0 ? [t.notices.relationsRemoved(removed)] : []),
              t.common.undoHint,
            ],
          },
        });
      }
    },

    setTool: (tool) => set({ tool, pendingParent: null }),

    setRelationKind: (relationKind) => set({ relationKind }),

    pickForRelationship: (table) => {
      const { pendingParent } = get();
      if (!pendingParent) {
        set({ pendingParent: table, selection: { kind: "table", name: table } });
        return;
      }
      const error = get().connect(pendingParent, table);
      if (error) {
        notifyError(error);
        set({ pendingParent: null });
      }
    },

    setFullscreen: (fullscreen) => {
      if (get().fullscreen === fullscreen) return;
      // 들어갈 때는 다이어그램 전체가 보이게 맞춘다
      set((s) => ({
        fullscreen,
        fitRequest: fullscreen ? s.fitRequest + 1 : s.fitRequest,
        tool: fullscreen ? "select" : s.tool,
        pendingParent: fullscreen ? null : s.pendingParent,
      }));
    },

    setDraftPending: (pending) => {
      if (get().draftPending !== pending) set({ draftPending: pending });
    },
    showNotice: (notice) => set({ notice }),
    dismissNotice: () => set({ notice: null }),
    askConfirm: (confirm) => set({ confirm }),
    closeConfirm: () => set({ confirm: null }),
    openImport: (kind) => set({ importKind: kind }),
    closeImport: () => set({ importKind: null }),
    openExport: () => set({ exportOpen: true, tool: "select", pendingParent: null }),
    closeExport: () => set({ exportOpen: false }),
    openEntityInfo: (info) => set({ entityInfo: info }),
    closeEntityInfo: () => set({ entityInfo: null }),

    agentBegin: () =>
      set((s) => ({
        agentBusy: true,
        agentBase: s.document,
        tool: "select",
        pendingParent: null,
        editingNote: null,
      })),

    agentApply: (doc) =>
      set((s) => {
        if (!s.agentBusy) return {};
        // 보기 설정(논리·물리)은 진행 중에도 바꿀 수 있으므로 지금 값을 쓴다
        const document = placeAgentTables({ ...doc, view: s.document.view });
        return {
          document,
          dirty: !sameContent(document, s.savedDocument),
          selection: validSelection(s.document, document, s.selection),
        };
      }),

    agentEnd: ({ revert, select }) =>
      set((s) => {
        const base = s.agentBase;
        if (!s.agentBusy || !base) return { agentBusy: false, agentBase: null };
        const document = revert ? { ...base, view: s.document.view } : s.document;
        const changed = !revert && document !== base;
        const selection =
          changed && select && select.length > 0
            ? selectionOf(
                select.filter((name) => document.tables.some((t) => t.name === name)),
                [],
              )
            : validSelection(s.document, document, s.selection);
        return {
          agentBusy: false,
          agentBase: null,
          document,
          past: changed ? [...s.past, base].slice(-HISTORY_LIMIT) : s.past,
          future: changed ? [] : s.future,
          lastEdit: null,
          dirty: !sameContent(document, s.savedDocument),
          selection,
          pendingParent: validPending(document, s.pendingParent),
        };
      }),
  };
});
