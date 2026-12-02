import { create } from "zustand";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { NameMode } from "../bindings/NameMode";
import type { Position } from "../bindings/Position";
import type { SourceKind } from "../bindings/SourceKind";
import * as edit from "./edit";
import { withLayout } from "./layout";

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
  { kind: "table"; name: string } | { kind: "relationship"; index: number } | null;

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
};

export type Tool = "select" | "relationship";
export type TablePatch = edit.TablePatch;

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
  /** 입력 칸에 아직 반영하지 않은(포커스를 잃기 전) 값이 있는지 */
  draftPending: boolean;
  /** 문서를 새로 열 때마다 1씩 늘어난다 (캔버스 화면 맞춤에 쓴다) */
  documentVersion: number;
  selection: Selection;
  notice: Notice | null;
  confirm: Confirm | null;
  /** 열려 있는 가져오기 창 (SQL·JSON → Claude Code 변환) */
  importKind: SourceKind | null;
  /** DDL 내보내기 창이 열려 있는지 */
  exportOpen: boolean;

  past: ErdDocument[];
  future: ErdDocument[];
  lastEdit: { key: string; at: number } | null;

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
  markSaved: (fileName: string, handle: number) => void;
  select: (selection: Selection) => void;
  setNameMode: (mode: NameMode) => void;

  undo: () => void;
  redo: () => void;

  addTable: (position: Position) => string;
  updateTable: (name: string, patch: TablePatch) => void;
  /** 물리명 변경. 관계·좌표도 함께 바꾼다. 실패하면 이유를 돌려준다 */
  renameTable: (from: string, to: string) => string | null;
  moveTable: (name: string, position: Position) => void;
  deleteTable: (name: string) => void;

  addColumn: (table: string) => number | null;
  /** 실패하면 이유를 돌려준다. key가 같으면 되돌리기 기록을 묶는다 */
  updateColumn: (table: string, index: number, patch: edit.ColumnPatch) => string | null;
  moveColumn: (table: string, index: number, delta: -1 | 1) => number | null;
  deleteColumn: (table: string, index: number) => void;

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
  showNotice: (notice: Notice) => void;
  dismissNotice: () => void;
  askConfirm: (confirm: Confirm) => void;
  closeConfirm: () => void;
  openImport: (kind: SourceKind) => void;
  closeImport: () => void;
  openExport: () => void;
  closeExport: () => void;
};

export function nameModeOf(doc: ErdDocument): NameMode {
  return doc.view?.nameMode ?? "logical";
}

function validSelection(doc: ErdDocument, selection: Selection): Selection {
  if (selection?.kind === "table") {
    return doc.tables.some((t) => t.name === selection.name) ? selection : null;
  }
  if (selection?.kind === "relationship") {
    return selection.index < doc.relationships.length ? selection : null;
  }
  return null;
}

const freshDocumentState = {
  past: [] as ErdDocument[],
  future: [] as ErdDocument[],
  lastEdit: null,
  selection: null,
  tool: "select" as Tool,
  pendingParent: null,
};

export const useDiagramStore = create<DiagramState>()((set, get) => {
  /** 문서를 바꾸고 되돌리기 기록을 남긴다 */
  const commit = (doc: ErdDocument, key?: string, extra?: Partial<DiagramState>) =>
    set((s) => {
      const now = Date.now();
      const coalesce = !!key && s.lastEdit?.key === key && now - s.lastEdit.at < COALESCE_MS;
      return {
        document: doc,
        past: coalesce ? s.past : [...s.past, s.document].slice(-HISTORY_LIMIT),
        future: [],
        lastEdit: key ? { key, at: now } : null,
        dirty: true,
        ...extra,
      };
    });

  const notifyError = (error: string) => set({ notice: { tone: "error", title: error } });

  return {
    screen: "start",
    document: createEmptyDocument(),
    fileName: null,
    fileHandle: null,
    dirty: false,
    draftPending: false,
    documentVersion: 0,
    notice: null,
    confirm: null,
    importKind: null,
    exportOpen: false,
    relationKind: { identifying: false, cardinality: "many-to-one" },
    ...freshDocumentState,

    newDocument: () =>
      set((s) => ({
        ...freshDocumentState,
        screen: "editor",
        document: createEmptyDocument(),
        fileName: null,
        fileHandle: null,
        dirty: false,
        documentVersion: s.documentVersion + 1,
      })),

    loadDocument: (doc, fileName, handle = null) =>
      set((s) => ({
        ...freshDocumentState,
        screen: "editor",
        document: withLayout(doc),
        fileName,
        fileHandle: handle,
        // 파일에서 연 문서만 "저장됨"이다. 가져온 결과는 아직 저장 전이다
        dirty: handle === null,
        documentVersion: s.documentVersion + 1,
      })),

    markSaved: (fileName, handle) => set({ fileName, fileHandle: handle, dirty: false }),

    select: (selection) => set({ selection }),

    setNameMode: (mode) =>
      set((s) => ({
        document: {
          ...s.document,
          view: { showFkColumns: true, ...s.document.view, nameMode: mode },
        },
        dirty: true,
      })),

    undo: () =>
      set((s) => {
        const prev = s.past.at(-1);
        if (!prev) return {};
        const document = { ...prev, view: s.document.view };
        return {
          document,
          past: s.past.slice(0, -1),
          future: [s.document, ...s.future].slice(0, HISTORY_LIMIT),
          lastEdit: null,
          dirty: true,
          selection: validSelection(document, s.selection),
        };
      }),

    redo: () =>
      set((s) => {
        const next = s.future[0];
        if (!next) return {};
        const document = { ...next, view: s.document.view };
        return {
          document,
          past: [...s.past, s.document].slice(-HISTORY_LIMIT),
          future: s.future.slice(1),
          lastEdit: null,
          dirty: true,
          selection: validSelection(document, s.selection),
        };
      }),

    addTable: (position) => {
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
      const r = edit.renameTable(get().document, from, to);
      if (!r.ok) return r.error;
      if (r.doc === get().document) return null;
      const next = to.trim();
      const selection = get().selection;
      commit(r.doc, undefined, {
        selection:
          selection?.kind === "table" && selection.name === from
            ? { kind: "table", name: next }
            : selection,
      });
      return null;
    },

    moveTable: (name, position) => commit(edit.moveTable(get().document, name, position)),

    deleteTable: (name) =>
      commit(edit.deleteTable(get().document, name), undefined, { selection: null }),

    addColumn: (table) => {
      const r = edit.addColumn(get().document, table);
      if (!r.ok) {
        notifyError(r.error);
        return null;
      }
      commit(r.doc);
      return r.index;
    },

    updateColumn: (table, index, patch) => {
      const r = edit.updateColumn(get().document, table, index, patch);
      if (!r.ok) return r.error;
      commit(r.doc, `column:${table}:${index}:${Object.keys(patch).join(",")}`);
      return null;
    },

    moveColumn: (table, index, delta) => {
      const r = edit.moveColumn(get().document, table, index, delta);
      if (!r.ok) return null;
      commit(r.doc);
      return r.index;
    },

    deleteColumn: (table, index) => {
      const r = edit.deleteColumn(get().document, table, index);
      if (!r.ok) return notifyError(r.error);
      commit(r.doc);
      if (r.removedRelationships > 0) {
        set({
          notice: {
            tone: "info",
            title: `이 컬럼을 쓰던 관계 ${r.removedRelationships}개도 함께 지웠습니다`,
            lines: ["되돌리려면 ⌘Z / Ctrl+Z"],
          },
        });
      }
    },

    connect: (parent, child) => {
      const r = edit.connectTables(get().document, parent, child, get().relationKind);
      if (!r.ok) return r.error;
      commit(r.doc, undefined, {
        selection: { kind: "relationship", index: r.index },
        pendingParent: null,
        tool: "select",
      });
      return null;
    },

    updateRelationship: (index, patch) => {
      const r = edit.updateRelationship(get().document, index, patch);
      if (!r.ok) return r.error;
      commit(r.doc);
      return null;
    },

    setRelationshipRoute: (index, route) => {
      const r = edit.setRelationshipRoute(get().document, index, route);
      if (r.ok) commit(r.doc);
    },

    deleteRelationship: (index) =>
      commit(edit.deleteRelationship(get().document, index), undefined, { selection: null }),

    deleteSelection: () => {
      const { selection } = get();
      if (selection?.kind === "table") get().deleteTable(selection.name);
      else if (selection?.kind === "relationship") get().deleteRelationship(selection.index);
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
  };
});
