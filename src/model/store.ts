import { create } from "zustand";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { NameMode } from "../bindings/NameMode";
import type { Position } from "../bindings/Position";
import type { SourceKind } from "../bindings/SourceKind";
import type { Table } from "../bindings/Table";
import { sameName } from "./barker";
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

export type TablePatch = Partial<Pick<Table, "logicalName" | "comment" | "color">>;

type DiagramState = {
  screen: Screen;
  document: ErdDocument;
  fileName: string | null;
  /** 문서를 새로 열 때마다 1씩 늘어난다 (캔버스 화면 맞춤에 쓴다) */
  documentVersion: number;
  selection: Selection;
  notice: Notice | null;
  /** 열려 있는 가져오기 창 (SQL·JSON → Claude Code 변환) */
  importKind: SourceKind | null;

  newDocument: () => void;
  /**
   * 문서 전체를 바꾼다 (파일 열기, JSON 가져오기, ACP 에이전트 결과).
   * 넘기는 문서는 Rust 쪽 검증을 통과한 것이어야 한다.
   */
  loadDocument: (doc: ErdDocument, fileName: string | null) => void;
  select: (selection: Selection) => void;
  setNameMode: (mode: NameMode) => void;
  addTable: (position: Position) => string;
  updateTable: (name: string, patch: TablePatch) => void;
  /** 물리명 변경. 관계·좌표도 함께 바꾼다. 실패하면 이유를 돌려준다 */
  renameTable: (from: string, to: string) => string | null;
  moveTable: (name: string, position: Position) => void;
  showNotice: (notice: Notice) => void;
  dismissNotice: () => void;
  openImport: (kind: SourceKind) => void;
  closeImport: () => void;
};

export function nameModeOf(doc: ErdDocument): NameMode {
  return doc.view?.nameMode ?? "logical";
}

export const useDiagramStore = create<DiagramState>()((set, get) => ({
  screen: "start",
  document: createEmptyDocument(),
  fileName: null,
  documentVersion: 0,
  selection: null,
  notice: null,
  importKind: null,

  newDocument: () =>
    set((s) => ({
      screen: "editor",
      document: createEmptyDocument(),
      fileName: null,
      documentVersion: s.documentVersion + 1,
      selection: null,
    })),

  loadDocument: (doc, fileName) =>
    set((s) => ({
      screen: "editor",
      document: withLayout(doc),
      fileName,
      documentVersion: s.documentVersion + 1,
      selection: null,
    })),

  select: (selection) => set({ selection }),

  setNameMode: (mode) =>
    set((s) => ({
      document: {
        ...s.document,
        view: { showFkColumns: true, ...s.document.view, nameMode: mode },
      },
    })),

  addTable: (position) => {
    const { document } = get();
    let n = document.tables.length + 1;
    while (document.tables.some((t) => sameName(t.name, `table_${n}`))) n += 1;
    const name = `table_${n}`;
    // 같은 자리에 연달아 추가하면 카드가 완전히 겹치므로 빈 자리가 나올 때까지 비켜 놓는다
    const taken = Object.values(document.layout ?? {});
    const at = { ...position };
    while (taken.some((p) => Math.abs(p.x - at.x) < 8 && Math.abs(p.y - at.y) < 8)) {
      at.x += 32;
      at.y += 32;
    }
    const table: Table = {
      name,
      logicalName: "새 테이블",
      columns: [
        { name: "id", type: "BIGINT UNSIGNED", pk: true, nullable: false, autoIncrement: true },
      ],
    };
    set((s) => ({
      document: {
        ...s.document,
        tables: [...s.document.tables, table],
        layout: { ...s.document.layout, [name]: at },
      },
      selection: { kind: "table", name },
    }));
    return name;
  },

  updateTable: (name, patch) =>
    set((s) => ({
      document: {
        ...s.document,
        tables: s.document.tables.map((t) => (t.name === name ? { ...t, ...patch } : t)),
      },
    })),

  renameTable: (from, to) => {
    const next = to.trim();
    if (!next) return "물리명은 비워 둘 수 없습니다";
    if (next === from) return null;
    const { document } = get();
    if (document.tables.some((t) => t.name !== from && sameName(t.name, next))) {
      return `이미 있는 테이블 이름입니다: ${next}`;
    }
    const renameEnd = <T extends { table: string }>(end: T): T =>
      end.table === from ? { ...end, table: next } : end;
    const layout = { ...document.layout };
    if (layout[from]) {
      layout[next] = layout[from];
      delete layout[from];
    }
    set((s) => ({
      document: {
        ...s.document,
        tables: s.document.tables.map((t) => (t.name === from ? { ...t, name: next } : t)),
        relationships: s.document.relationships.map((r) => ({
          ...r,
          from: renameEnd(r.from),
          to: renameEnd(r.to),
        })),
        layout,
      },
      selection:
        s.selection?.kind === "table" && s.selection.name === from
          ? { kind: "table", name: next }
          : s.selection,
    }));
    return null;
  },

  moveTable: (name, position) =>
    set((s) => ({
      document: { ...s.document, layout: { ...s.document.layout, [name]: position } },
    })),

  showNotice: (notice) => set({ notice }),
  dismissNotice: () => set({ notice: null }),
  openImport: (kind) => set({ importKind: kind }),
  closeImport: () => set({ importKind: null }),
}));
