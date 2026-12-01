import { beforeEach, describe, expect, it } from "vitest";
import sample from "../../fixtures/json/sample-shop.erd.json";
import type { ErdDocument } from "../bindings/ErdDocument";
import { attributeMarker, resolveOptionality } from "./barker";
import { createEmptyDocument, useDiagramStore } from "./store";

const sampleDoc = sample as ErdDocument;
const state = () => useDiagramStore.getState();

describe("diagram store", () => {
  beforeEach(() => {
    useDiagramStore.setState({
      screen: "start",
      document: createEmptyDocument(),
      fileName: null,
      selection: null,
    });
  });

  it("새 다이어그램은 빈 MySQL 문서로 편집 화면을 연다", () => {
    state().newDocument();
    expect(state().screen).toBe("editor");
    expect(state().document.dialect).toBe("mysql");
    expect(state().document.tables).toHaveLength(0);
  });

  it("좌표가 없는 문서를 열면 모든 테이블을 자동 배치한다", () => {
    state().select({ kind: "table", name: "member" });
    state().loadDocument(sampleDoc, "sample-shop.erd.json");

    const { document, selection, fileName } = state();
    expect(document.tables).toHaveLength(7);
    expect(Object.keys(document.layout ?? {})).toHaveLength(7);
    expect(selection).toBeNull();
    expect(fileName).toBe("sample-shop.erd.json");
  });

  it("물리명을 바꾸면 관계와 좌표도 따라 바뀐다", () => {
    state().loadDocument(sampleDoc, null);
    state().select({ kind: "table", name: "orders" });

    expect(state().renameTable("orders", "order_header")).toBeNull();
    const { document, selection } = state();
    expect(document.tables.some((t) => t.name === "orders")).toBe(false);
    expect(document.relationships.filter((r) => r.to.table === "order_header")).toHaveLength(3);
    expect(document.relationships.filter((r) => r.from.table === "order_header")).toHaveLength(1);
    expect(document.layout?.order_header).toBeDefined();
    expect(selection).toEqual({ kind: "table", name: "order_header" });
  });

  it("중복되거나 빈 물리명으로는 바꾸지 않는다", () => {
    state().loadDocument(sampleDoc, null);
    expect(state().renameTable("orders", "MEMBER")).toMatch(/이미 있는/);
    expect(state().renameTable("orders", "  ")).toMatch(/비워/);
    expect(state().document.tables.some((t) => t.name === "orders")).toBe(true);
  });

  it("테이블을 추가하면 겹치지 않는 이름으로 만들고 선택한다", () => {
    state().newDocument();
    const a = state().addTable({ x: 0, y: 0 });
    const b = state().addTable({ x: 300, y: 0 });
    expect([a, b]).toEqual(["table_1", "table_2"]);
    expect(state().selection).toEqual({ kind: "table", name: "table_2" });
  });
});

describe("addTable placement", () => {
  it("같은 자리에 연달아 추가하면 겹치지 않게 비켜 놓는다", () => {
    useDiagramStore.setState({ document: createEmptyDocument(), selection: null });
    const a = state().addTable({ x: 100, y: 100 });
    const b = state().addTable({ x: 100, y: 100 });
    const layout = state().document.layout ?? {};
    expect(layout[a]).toEqual({ x: 100, y: 100 });
    expect(layout[b]).toEqual({ x: 132, y: 132 });
  });
});

describe("barker notation", () => {
  it("컬럼 기호는 PK #, NOT NULL *, NULL 허용 o", () => {
    const category = sampleDoc.tables.find((t) => t.name === "category")!;
    expect(category.columns.map(attributeMarker)).toEqual(["#", "o", "*"]);
  });

  it("선택성이 없으면 FK NOT NULL 여부로 자식 쪽을 정하고 부모 쪽은 선택으로 둔다", () => {
    const rel = { ...sampleDoc.relationships[0]!, optionality: undefined };
    expect(resolveOptionality(sampleDoc, rel)).toEqual({ from: "mandatory", to: "optional" });
    const selfRel = { ...sampleDoc.relationships[2]!, optionality: undefined };
    expect(resolveOptionality(sampleDoc, selfRel)).toEqual({ from: "optional", to: "optional" });
  });
});
