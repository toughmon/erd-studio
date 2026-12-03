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

  it("되돌리기로 관계 순서가 바뀌어도 같은 관계를 계속 가리킨다", () => {
    state().loadDocument(sampleDoc, null);
    const rels = state().document.relationships;
    state().deleteRelationship(0);
    state().select({ kind: "relationship", index: 1 }); // 원래 2번 관계
    const selected = state().document.relationships[1];
    state().undo();
    expect(state().selection).toEqual({ kind: "relationship", index: 2 });
    expect(state().document.relationships[2]).toBe(selected);
    expect(selected).toBe(rels[2]);
    state().redo();
    expect(state().selection).toEqual({ kind: "relationship", index: 1 });
  });

  it("관계를 지우는 다른 편집 뒤에도 선택한 관계를 따라간다", () => {
    state().loadDocument(sampleDoc, null);
    const last = state().document.relationships.length - 1;
    const target = state().document.relationships[last]!;
    state().select({ kind: "relationship", index: last });
    state().deleteRelationship(0);
    const sel = state().selection;
    expect(sel?.kind === "relationship" && state().document.relationships[sel.index]).toBe(target);
  });

  it("테이블을 지우면 안내를 띄우고, 관계 도구에서 고른 부모도 비운다", () => {
    state().loadDocument(sampleDoc, null);
    state().setTool("relationship");
    state().pickForRelationship("member");
    expect(state().pendingParent).toBe("member");
    state().deleteTable("member");
    expect(state().pendingParent).toBeNull();
    expect(state().notice?.title).toBe("member 테이블을 지웠습니다");
    expect(state().notice?.lines?.some((l) => l.includes("orders.member_id"))).toBe(true);
  });

  it("같은 테이블을 연달아 옮기면 되돌리기 한 번으로 돌아간다", () => {
    state().loadDocument(sampleDoc, null);
    const start = state().document.layout!.member!;
    state().moveTable("member", { x: start.x + 16, y: start.y });
    state().moveTable("member", { x: start.x + 32, y: start.y });
    state().undo();
    expect(state().document.layout!.member).toEqual(start);
  });

  it("자동 정렬은 모든 테이블을 다시 놓고, 직접 옮긴 관계선 경로를 자동 구간으로 바꾸며 되돌릴 수 있다", () => {
    state().loadDocument(sampleDoc, null);
    state().setRelationshipRoute(0, { x: 999, from: { side: "top", offset: 0.5 } });
    const before = state().document;
    state().arrange(16 / 9);
    const { document } = state();
    expect(Object.keys(document.layout ?? {})).toHaveLength(7);
    // 직접 옮긴 시작점은 지우고, 꺾이는 세로 구간(x)과 부모 쪽에서 벌린 끝점(to)만 자동으로 정한다
    for (const r of document.relationships) {
      for (const key of Object.keys(r.route ?? {})) expect(["x", "to"]).toContain(key);
    }
    expect(document.relationships[0]!.route?.x).not.toBe(999);
    expect(state().notice?.lines?.[0]).toContain("관계선 1개");
    state().undo();
    expect(state().document.layout).toBe(before.layout);
    expect(state().document.relationships[0]!.route).toEqual({
      x: 999,
      from: { side: "top", offset: 0.5 },
    });
  });

  it("전체화면 보기에 들어가면 화면을 맞추고 관계 도구를 끈다", () => {
    state().loadDocument(sampleDoc, null);
    state().setTool("relationship");
    state().pickForRelationship("member");
    const fit = state().fitRequest;
    state().setFullscreen(true);
    expect(state()).toMatchObject({ fullscreen: true, tool: "select", pendingParent: null });
    expect(state().fitRequest).toBe(fit + 1);
    state().setFullscreen(false);
    expect(state().fullscreen).toBe(false);
    expect(state().fitRequest).toBe(fit + 1);
  });

  it("엔터티 정보 레이어는 테이블 이름을 바꾸면 따라가고, 다른 문서를 열면 닫힌다", () => {
    state().loadDocument(sampleDoc, null);
    const anchor = { left: 0, top: 0, right: 10, bottom: 10 };
    state().openEntityInfo({ table: "member", anchor });
    state().renameTable("member", "users");
    expect(state().entityInfo).toEqual({ table: "users", anchor });
    state().loadDocument(sampleDoc, null);
    expect(state().entityInfo).toBeNull();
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

describe("되돌리기와 저장 상태", () => {
  beforeEach(() => {
    state().newDocument();
  });

  it("편집을 되돌리고 다시 실행한다", () => {
    const name = state().addTable({ x: 0, y: 0 });
    state().addColumn(name);
    expect(state().document.tables[0]!.columns).toHaveLength(2);
    state().undo();
    expect(state().document.tables[0]!.columns).toHaveLength(1);
    state().undo();
    expect(state().document.tables).toHaveLength(0);
    expect(state().selection).toBeNull();
    state().redo();
    state().redo();
    expect(state().document.tables[0]!.columns).toHaveLength(2);
    expect(state().future).toHaveLength(0);
  });

  it("같은 칸을 연달아 입력하면 되돌리기 한 번으로 묶는다", () => {
    const name = state().addTable({ x: 0, y: 0 });
    state().updateTable(name, { logicalName: "회" });
    state().updateTable(name, { logicalName: "회원" });
    state().updateTable(name, { comment: "설명" });
    expect(state().past).toHaveLength(3); // 추가, 논리명, 코멘트
    state().undo();
    state().undo();
    expect(state().document.tables[0]!.logicalName).toBe("새 테이블");
  });

  it("관계 도구: 부모 → 자식 클릭으로 관계를 만들고 선택 도구로 돌아간다", () => {
    const parent = state().addTable({ x: 0, y: 0 });
    const child = state().addTable({ x: 400, y: 0 });
    state().setTool("relationship");
    state().pickForRelationship(parent);
    expect(state().pendingParent).toBe(parent);
    state().pickForRelationship(child);
    expect(state().document.relationships).toHaveLength(1);
    expect(state().selection).toEqual({ kind: "relationship", index: 0 });
    expect(state().tool).toBe("select");
  });

  it("편집하면 변경됨, 저장하면 저장됨, 파일에서 연 문서는 저장된 상태로 시작한다", () => {
    expect(state().dirty).toBe(false);
    state().addTable({ x: 0, y: 0 });
    expect(state().dirty).toBe(true);
    state().markSaved("a.erd.json", 3);
    expect(state()).toMatchObject({ dirty: false, fileName: "a.erd.json", fileHandle: 3 });
    state().loadDocument(sampleDoc, "sample.erd.json", 4);
    expect(state()).toMatchObject({ dirty: false, fileHandle: 4 });
    expect(state().past).toHaveLength(0);
    state().loadDocument(sampleDoc, null);
    expect(state()).toMatchObject({ dirty: true, fileHandle: null });
  });

  it("되돌리기로 저장한 상태에 돌아오면 다시 저장됨으로 본다", () => {
    state().loadDocument(sampleDoc, "sample.erd.json", 4);
    state().addTable({ x: 0, y: 0 });
    expect(state().dirty).toBe(true);
    state().undo();
    expect(state().dirty).toBe(false);
    state().redo();
    expect(state().dirty).toBe(true);

    // 저장하는 동안 바뀌었으면 저장 뒤에도 변경됨
    const saving = state().document;
    state().addTable({ x: 400, y: 0 });
    state().markSaved("sample.erd.json", 4, saving);
    expect(state().dirty).toBe(true);
    state().undo();
    expect(state().dirty).toBe(false);
  });

  it("선택한 관계를 Delete로 지운다", () => {
    state().loadDocument(sampleDoc, null);
    state().select({ kind: "relationship", index: 0 });
    state().deleteSelection();
    expect(state().document.relationships).toHaveLength(sampleDoc.relationships.length - 1);
    expect(state().selection).toBeNull();
  });
});

describe("메모와 여러 개 선택", () => {
  beforeEach(() => {
    useDiagramStore.setState({ screen: "start", selection: null, past: [], future: [] });
    state().loadDocument(sampleDoc, "sample-shop.erd.json");
  });

  it("메모를 만들면 선택되고 바로 쓰기 상태가 되며, 글과 크기를 고칠 수 있다", () => {
    const id = state().addNote({ x: 10, y: 20 });
    expect(state().selection).toEqual({ kind: "note", id });
    expect(state().editingNote).toBe(id);
    state().updateNote(id, { text: "주문 흐름 메모" });
    state().updateNote(id, { width: 300, height: 160, position: { x: 0, y: 0 } });
    expect(state().document.notes?.[0]).toMatchObject({
      id,
      text: "주문 흐름 메모",
      width: 300,
      height: 160,
      position: { x: 0, y: 0 },
    });
    state().deleteSelection();
    expect(state().document.notes).toBeUndefined();
  });

  it("⌘/Ctrl+클릭으로 더하고 빼며, 하나만 남으면 단일 선택이 된다", () => {
    state().select({ kind: "table", name: "member" });
    state().toggleSelect({ kind: "table", id: "orders" });
    expect(state().selection).toEqual({ kind: "group", tables: ["member", "orders"], notes: [] });
    const note = state().addNote({ x: 0, y: 0 });
    state().select({ kind: "group", tables: ["member", "orders"], notes: [] });
    state().toggleSelect({ kind: "note", id: note });
    expect(state().selection).toEqual({
      kind: "group",
      tables: ["member", "orders"],
      notes: [note],
    });
    state().toggleSelect({ kind: "table", id: "member" });
    state().toggleSelect({ kind: "note", id: note });
    expect(state().selection).toEqual({ kind: "table", name: "orders" });
  });

  it("함께 옮긴 카드는 되돌리기 한 번으로 돌아간다", () => {
    const note = state().addNote({ x: 0, y: 0 });
    const before = state().document;
    state().moveItems([
      { kind: "table", id: "member", position: { x: 999, y: 1 } },
      { kind: "table", id: "orders", position: { x: 888, y: 2 } },
      { kind: "note", id: note, position: { x: 777, y: 3 } },
    ]);
    expect(state().document.layout?.member).toEqual({ x: 999, y: 1 });
    expect(state().document.notes?.[0]?.position).toEqual({ x: 777, y: 3 });
    state().undo();
    expect(state().document).toEqual(before);
  });

  it("여러 개를 한꺼번에 지우고 연결된 관계도 지운다", () => {
    const note = state().addNote({ x: 0, y: 0 });
    state().select({ kind: "group", tables: ["delivery", "payment"], notes: [note] });
    const rels = state().document.relationships.length;
    state().deleteSelection();
    const doc = state().document;
    expect(doc.tables.map((t) => t.name)).not.toContain("delivery");
    expect(doc.tables.map((t) => t.name)).not.toContain("payment");
    expect(doc.notes).toBeUndefined();
    expect(doc.relationships).toHaveLength(rels - 2);
    expect(state().selection).toBeNull();
    state().undo();
    expect(state().document.tables).toHaveLength(7);
  });

  it("⌘A는 테이블과 메모를 모두 고르고, 지워진 항목은 선택에서 빠진다", () => {
    const note = state().addNote({ x: 0, y: 0 });
    state().selectAll();
    expect(state().selection).toMatchObject({ kind: "group", notes: [note] });
    state().deleteTable("member");
    const sel = state().selection;
    expect(sel?.kind === "group" && sel.tables).not.toContain("member");
  });
});

describe("agent turns", () => {
  beforeEach(() => {
    useDiagramStore.setState({ screen: "start", document: createEmptyDocument(), selection: null });
    state().loadDocument(sampleDoc, "sample-shop.erd.json", 1);
  });

  const withCoupon = (doc: ErdDocument): ErdDocument => ({
    ...doc,
    tables: [
      ...doc.tables,
      { name: "coupon", columns: [{ name: "id", type: "BIGINT", nullable: false }] },
    ],
  });

  it("에이전트 요청 하나는 되돌리기 한 번으로 묶이고, 새 테이블에는 자리를 준다", () => {
    const before = state().document;
    const pastLength = state().past.length;
    state().agentBegin();
    // Rust가 보내는 문서에는 새 테이블의 좌표가 없다
    const first = withCoupon({ ...before, layout: before.layout });
    state().agentApply(first);
    expect(state().document.layout?.coupon).toBeDefined();
    state().agentApply({ ...first, name: "renamed" });
    expect(state().past.length).toBe(pastLength);

    state().agentEnd({ revert: false, select: ["coupon"] });
    expect(state().agentBusy).toBe(false);
    expect(state().past.length).toBe(pastLength + 1);
    expect(state().selection).toEqual({ kind: "table", name: "coupon" });
    expect(state().dirty).toBe(true);

    state().undo();
    expect(state().document.tables.some((t) => t.name === "coupon")).toBe(false);
    expect(state().document.name).toBe(before.name);
  });

  it("진행 중에는 직접 편집을 막고, 되돌려 끝내면 시작 전 문서로 돌아간다", () => {
    const before = state().document;
    state().agentBegin();
    state().agentApply(withCoupon(before));
    expect(state().addTable({ x: 0, y: 0 })).toBe("");
    state().deleteTable("member");
    expect(state().document.tables.some((t) => t.name === "member")).toBe(true);
    state().undo();
    expect(state().document.tables.some((t) => t.name === "coupon")).toBe(true);

    state().agentEnd({ revert: true });
    expect(state().document.tables).toBe(before.tables);
    expect(state().past.length).toBe(0);
    expect(state().dirty).toBe(false);
  });

  it("바뀐 것 없이 끝나면 되돌리기 기록을 남기지 않는다", () => {
    state().agentBegin();
    state().agentEnd({ revert: false });
    expect(state().past.length).toBe(0);
  });

  it("다른 문서를 열면 진행 중인 에이전트 결과를 받지 않는다", () => {
    state().agentBegin();
    state().newDocument();
    state().agentApply(withCoupon(sampleDoc));
    expect(state().document.tables).toHaveLength(0);
  });
});
