import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  type FinalConnectionState,
  MiniMap,
  type NodeChange,
  type NodeChangeset,
  Panel,
  ReactFlow,
  SelectionMode,
  useNodesState,
  useReactFlow,
  useViewport,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Grid3x3, Maximize, Minus, Plus, Waypoints, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { NameMode } from "../bindings/NameMode";
import { TINT_HEX } from "../lib/tints";
import { findTable, resolveOptionality, sameName } from "../model/barker";
import { cardWidth } from "../model/cardSize";
import { pickSides } from "../model/edgeGeometry";
import { NOTE_HEIGHT, NOTE_WIDTH, type RelationKind } from "../model/edit";
import {
  nameModeOf,
  type Selection,
  selectedItems,
  selectionOf,
  useDiagramStore,
} from "../model/store";
import { BarkerEdge, type BarkerEdgeType } from "./BarkerEdge";
import { wasDragged, markDragged } from "./dragFlag";
import { EntityNode, type EntityNodeType } from "./EntityNode";
import { NoteNode, type NoteNodeType } from "./NoteNode";
import { type Messages, useT } from "../i18n";

const nodeTypes = { entity: EntityNode, note: NoteNode };
type CanvasNode = EntityNodeType | NoteNodeType;
/** 메모 카드 id 앞붙이 (테이블 이름과 겹치지 않게) */
const NOTE_PREFIX = "note:";
const isNoteNode = (id: string) => id.startsWith(NOTE_PREFIX);
const noteIdOf = (nodeId: string) => nodeId.slice(NOTE_PREFIX.length);
const NOTE_MINIMAP = "#e8c547";
/** 여러 개 고르기: ⌘(mac)·Ctrl·Shift+클릭 */
const MULTI_SELECT_KEYS = ["Meta", "Control", "Shift"];
/** 빈 곳을 끌 때 화면을 옮기는 마우스 버튼: 왼쪽(0)·가운데(1). 오른쪽은 선택 상자 */
const PAN_BUTTONS = [0, 1];
/** 이만큼 움직여야 오른쪽 끌기를 선택 상자로 본다 */
const BOX_THRESHOLD = 4;
const edgeTypes = { barker: BarkerEdge };
const GRID = 16;
const snapTo = (v: number) => Math.round(v / GRID) * GRID;

type NodeContext = {
  selection: Selection;
  nameMode: NameMode;
  connectMode: boolean;
  pendingParent: string | null;
};

/** 테이블(소문자 이름) → 그 테이블의 FK 컬럼(소문자) 집합. 관계를 한 번만 훑는다 */
function foreignKeysByTable(doc: ErdDocument): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const rel of doc.relationships) {
    const key = rel.from.table.toLowerCase();
    const set = map.get(key) ?? new Set<string>();
    for (const col of rel.from.columns) set.add(col.toLowerCase());
    map.set(key, set);
  }
  return map;
}

const EMPTY_SET: ReadonlySet<string> = new Set();

/** 고른 관계선이 잇는 컬럼: 테이블(소문자) → 컬럼(소문자) 집합. 관계선을 고르지 않았으면 비어 있다 */
function linkedColumnsByTable(doc: ErdDocument, selection: Selection): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  if (selection?.kind !== "relationship") return map;
  const rel = doc.relationships[selection.index];
  if (!rel) return map;
  for (const end of [rel.from, rel.to]) {
    const key = end.table.toLowerCase();
    const set = map.get(key) ?? new Set<string>();
    for (const col of end.columns) set.add(col.toLowerCase());
    map.set(key, set);
  }
  return map;
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

/**
 * 문서 → 캔버스 카드. 바뀌지 않은 카드는 이전 객체를 그대로 써서
 * 카드 하나만 고쳐도 나머지 카드가 다시 그려지지 않게 한다
 */
function buildNodes(
  doc: ErdDocument,
  { selection, nameMode, connectMode, pendingParent }: NodeContext,
  prev: CanvasNode[],
): CanvasNode[] {
  const prevById = new Map(prev.map((n) => [n.id, n]));
  const fks = foreignKeysByTable(doc);
  const linked = linkedColumnsByTable(doc, selection);
  const picked = selectedItems(selection);
  const tables = doc.tables.map((table): EntityNodeType => {
    const prevNode = prevById.get(table.name);
    const old = prevNode?.type === "entity" ? prevNode : undefined;
    const fkColumns = (fks.get(table.name.toLowerCase()) ?? EMPTY_SET) as Set<string>;
    const linkedColumns = (linked.get(table.name.toLowerCase()) ?? EMPTY_SET) as Set<string>;
    const pending = pendingParent === table.name;
    const width = cardWidth(doc, table);
    const data =
      old &&
      old.data.table === table &&
      old.data.nameMode === nameMode &&
      old.data.connectMode === connectMode &&
      old.data.pending === pending &&
      sameSet(old.data.fkColumns, fkColumns) &&
      sameSet(old.data.linkedColumns, linkedColumns)
        ? old.data
        : { table, nameMode, fkColumns, linkedColumns, connectMode, pending };
    const position = doc.layout?.[table.name] ?? old?.position ?? { x: 0, y: 0 };
    const selected = picked.tables.includes(table.name);
    if (
      old &&
      old.data === data &&
      old.selected === selected &&
      old.width === width &&
      old.position.x === position.x &&
      old.position.y === position.y
    ) {
      return old;
    }
    return { ...old, id: table.name, type: "entity", position, selected, width, data };
  });
  const notes = (doc.notes ?? []).map((note): NoteNodeType => {
    const id = NOTE_PREFIX + note.id;
    const prevNode = prevById.get(id);
    const old = prevNode?.type === "note" ? prevNode : undefined;
    const selected = picked.notes.includes(note.id);
    if (old && old.data.note === note && old.selected === selected) return old;
    return {
      ...old,
      id,
      type: "note",
      position: note.position,
      selected,
      width: note.width ?? NOTE_WIDTH,
      height: note.height ?? NOTE_HEIGHT,
      data: { note },
    };
  });
  return notes.length > 0 ? [...tables, ...notes] : tables;
}

function columnId(doc: ErdDocument, tableName: string, column: string | undefined): string {
  const table = findTable(doc, tableName);
  return table?.columns.find((c) => sameName(c.name, column ?? ""))?.name ?? column ?? "";
}

type EdgeBase = {
  rel: ErdDocument["relationships"][number];
  sourceColumn: string;
  targetColumn: string;
  selected: boolean;
  data: BarkerEdgeType["data"] & object;
};

/** 카드 위치로 관계선이 붙을 쪽을 정한다. 붙는 쪽이 그대로면 이전 객체를 써서 다시 그리지 않는다 */
function buildEdges(
  bases: EdgeBase[],
  nodes: CanvasNode[],
  prev: BarkerEdgeType[],
): BarkerEdgeType[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return bases.map((base, index) => {
    const { rel } = base;
    const child = byId.get(rel.from.table);
    const parent = byId.get(rel.to.table);
    const [childSide, parentSide] = pickSides(
      child?.position,
      parent?.position,
      !!child && child.id === parent?.id,
      child?.width,
      parent?.width,
    );
    const sourceHandle = `${base.sourceColumn}:${childSide}`;
    const targetHandle = `${base.targetColumn}:${parentSide}`;
    const old = prev[index];
    if (
      old &&
      old.data === base.data &&
      old.selected === base.selected &&
      old.sourceHandle === sourceHandle &&
      old.targetHandle === targetHandle
    ) {
      return old;
    }
    return {
      id: `rel-${index}`,
      type: "barker" as const,
      source: rel.from.table,
      target: rel.to.table,
      sourceHandle,
      targetHandle,
      selected: base.selected,
      data: base.data,
    };
  });
}

export function Canvas() {
  const document = useDiagramStore((s) => s.document);
  const documentVersion = useDiagramStore((s) => s.documentVersion);
  const selection = useDiagramStore((s) => s.selection);
  const select = useDiagramStore((s) => s.select);
  const tool = useDiagramStore((s) => s.tool);
  const pendingParent = useDiagramStore((s) => s.pendingParent);
  const pickForRelationship = useDiagramStore((s) => s.pickForRelationship);
  const connect = useDiagramStore((s) => s.connect);
  const showNotice = useDiagramStore((s) => s.showNotice);
  const fitRequest = useDiagramStore((s) => s.fitRequest);
  const { fitView, getIntersectingNodes, screenToFlowPosition, getViewport, setViewport } =
    useReactFlow();
  const mainRef = useRef<HTMLElement>(null);
  /** 오른쪽 버튼 선택 상자 (main 기준 좌표) */
  const [box, setBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  /**
   * 빈 곳을 오른쪽 버튼으로 끌면 선택 상자를 그린다 (React Flow 기본 상자는 왼쪽 버튼 전용).
   * 상자에 걸친 카드를 끄는 동안 바로 고르고, ⌘/Ctrl/Shift를 누르고 시작하면 지금 선택에 더한다
   */
  const onPointerDownCapture = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 2 || connectMode) return;
    const target = e.target as Element;
    if (!target.classList?.contains("react-flow__pane")) return;
    const main = mainRef.current;
    if (!main) return;
    e.preventDefault();
    e.stopPropagation();
    const state = useDiagramStore.getState();
    const additive = e.metaKey || e.ctrlKey || e.shiftKey;
    const base = additive ? selectedItems(state.selection) : { tables: [], notes: [] };
    const start = { x: e.clientX, y: e.clientY };
    let frame = 0;
    let started = false;

    const update = (x: number, y: number) => {
      const origin = main.getBoundingClientRect();
      setBox({
        left: Math.min(start.x, x) - origin.left,
        top: Math.min(start.y, y) - origin.top,
        width: Math.abs(x - start.x),
        height: Math.abs(y - start.y),
      });
      const a = screenToFlowPosition(start, { snapToGrid: false });
      const b = screenToFlowPosition({ x, y }, { snapToGrid: false });
      const hits = getIntersectingNodes(
        {
          x: Math.min(a.x, b.x),
          y: Math.min(a.y, b.y),
          width: Math.abs(b.x - a.x),
          height: Math.abs(b.y - a.y),
        },
        true,
      );
      const tables = new Set(base.tables);
      const notes = new Set(base.notes);
      for (const n of hits) {
        if (isNoteNode(n.id)) notes.add(noteIdOf(n.id));
        else tables.add(n.id);
      }
      useDiagramStore.getState().select(selectionOf([...tables], [...notes]));
    };
    const onMove = (ev: PointerEvent) => {
      if (!started && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < BOX_THRESHOLD) {
        return;
      }
      started = true;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => update(ev.clientX, ev.clientY));
    };
    const onUp = () => {
      cancelAnimationFrame(frame);
      setBox(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const nameMode = nameModeOf(document);
  const connectMode = tool === "relationship";
  const agentBusy = useDiagramStore((s) => s.agentBusy);
  const [snap, setSnap] = useState(true);

  // React Flow가 측정한 크기·드래그 중 위치는 로컬 노드에 두고, 문서가 바뀌면 다시 맞춘다
  const context: NodeContext = { selection, nameMode, connectMode, pendingParent };
  const [nodes, setNodes, applyChanges] = useNodesState<CanvasNode>(
    buildNodes(document, context, []),
  );
  const [synced, setSynced] = useState({ document, ...context });
  if (
    synced.document !== document ||
    synced.selection !== selection ||
    synced.nameMode !== nameMode ||
    synced.connectMode !== connectMode ||
    synced.pendingParent !== pendingParent
  ) {
    setSynced({ document, ...context });
    setNodes((prev) => buildNodes(document, context, prev));
  }

  /** 연결 점을 끌어 다른 테이블 위에 놓으면 관계를 만든다 (끈 쪽이 부모) */
  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      const parent = state.fromNode?.id;
      if (!parent) return;
      const point = "changedTouches" in event ? event.changedTouches[0] : event;
      if (!point) return;
      const dropped = window.document
        .elementFromPoint(point.clientX, point.clientY)
        ?.closest<HTMLElement>(".react-flow__node")?.dataset.id;
      const child = dropped ?? state.toNode?.id;
      if (!child || child === parent) return;
      const error = connect(parent, child);
      if (error) showNotice({ tone: "error", title: error });
    },
    [connect, showNotice],
  );

  /**
   * 놓은 위치를 격자에 맞춘다. 끄는 동안에는 맞추지 않아 카드가 마우스를 매끄럽게 따라온다
   * (16px씩 건너뛰면 프레임이 끊기는 것처럼 보인다).
   * 화살표 키는 React Flow가 1px씩 옮기므로, 격자를 켜면 한 칸(16px)씩 옮긴다
   */
  const settle = useCallback(
    (id: string, position: { x: number; y: number }, dragged: boolean) => {
      if (!snap) return position;
      if (dragged) return { x: snapTo(position.x), y: snapTo(position.y) };
      const doc = useDiagramStore.getState().document;
      const from = isNoteNode(id)
        ? doc.notes?.find((n) => n.id === noteIdOf(id))?.position
        : doc.layout?.[id];
      if (!from) return { x: snapTo(position.x), y: snapTo(position.y) };
      const step = (to: number, at: number) =>
        to === at ? snapTo(at) : snapTo(at) + Math.sign(to - at) * GRID;
      return { x: step(position.x, from.x), y: step(position.y, from.y) };
    },
    [snap],
  );

  /** 끌고 있는 카드 (놓을 때만 격자에 맞추고, 화살표 키 이동과 구분하려고 기억한다) */
  const draggingIds = useRef(new Set<string>());

  const onNodesChange = useCallback(
    (changes: NodeChangeset<CanvasNode>) => {
      // 선택은 스토어가 관리한다. React Flow가 알려 주는 선택 변경(클릭, ⌘/Ctrl+클릭,
      // 드래그 상자, 키보드)을 지금 선택에 더하고 빼서 스토어에 옮기고, 변경 자체는 버린다
      const selects: NodeChange<CanvasNode>[] = [];
      const moved: { kind: "table" | "note"; id: string; position: { x: number; y: number } }[] =
        [];
      for (const c of changes) {
        if (c.type === "select") selects.push(c);
        else if (c.type === "position" && c.dragging) {
          draggingIds.current.add(c.id);
          markDragged();
        }
        // 끌기를 마쳤거나 화살표 키로 옮긴 위치 (끄는 중에는 dragging이 true)
        else if (c.type === "position" && c.dragging === false && c.position) {
          const dragged = draggingIds.current.delete(c.id);
          const position = settle(c.id, c.position, dragged);
          moved.push(
            isNoteNode(c.id)
              ? { kind: "note", id: noteIdOf(c.id), position }
              : { kind: "table", id: c.id, position },
          );
        }
      }
      for (const c of selects) changes.remove(c);
      if (!changes.isEmpty()) applyChanges(changes);

      const state = useDiagramStore.getState();
      if (selects.length > 0 && state.tool === "select") {
        const current = selectedItems(state.selection);
        const tables = new Set(current.tables);
        const notes = new Set(current.notes);
        for (const c of selects) {
          if (c.type !== "select") continue;
          const [set, id] = isNoteNode(c.id) ? [notes, noteIdOf(c.id)] : [tables, c.id];
          if (c.selected) set.add(id);
          else set.delete(id);
        }
        const next = selectionOf([...tables], [...notes]);
        // 관계선을 고른 상태에서 빈 변경만 오면 관계 선택을 지우지 않는다
        if (next || state.selection?.kind !== "relationship") state.select(next);
      }
      // 함께 끌어 옮긴 카드는 되돌리기 한 번으로 묶는다
      if (moved.length > 0) state.moveItems(moved);
    },
    [applyChanges, settle],
  );

  // 관계선에서 카드 위치와 상관없는 부분은 문서·선택이 바뀔 때만 계산한다 (끄는 동안 재사용)
  const edgeBases = useMemo<EdgeBase[]>(() => {
    // 엔터티를 고르면 그 엔터티에 이어진 관계선을 모두 강조한다
    const focus = selectedItems(selection).tables;
    return document.relationships.map((rel, index) => {
      const optionality = resolveOptionality(document, rel);
      return {
        rel,
        sourceColumn: columnId(document, rel.from.table, rel.from.columns[0]),
        targetColumn: columnId(document, rel.to.table, rel.to.columns[0]),
        selected: selection?.kind === "relationship" && selection.index === index,
        data: {
          index,
          route: rel.route,
          from: optionality.from,
          to: optionality.to,
          many: rel.cardinality === "many-to-one",
          identifying: !!rel.identifying,
          related: focus.some((t) => sameName(rel.from.table, t) || sameName(rel.to.table, t)),
        },
      };
    });
  }, [document, selection]);
  const [edgeState, setEdgeState] = useState(() => ({
    bases: edgeBases,
    nodes,
    edges: buildEdges(edgeBases, nodes, []),
  }));
  let edges = edgeState.edges;
  if (edgeState.bases !== edgeBases || edgeState.nodes !== nodes) {
    edges = buildEdges(edgeBases, nodes, edgeState.edges);
    setEdgeState({ bases: edgeBases, nodes, edges });
  }

  // 자동 정렬·전체화면 뒤: React Flow가 새 위치·크기를 반영한 다음 프레임에 화면을 맞춘다.
  // OS 전체화면은 창 크기가 애니메이션으로 바뀌므로 끝난 뒤 한 번 더 맞춘다
  useEffect(() => {
    if (fitRequest === 0) return;
    const fit = () => void fitView({ padding: 0.06, maxZoom: 1.25, duration: 300 });
    const frame = requestAnimationFrame(fit);
    const later = window.setTimeout(fit, 800);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(later);
    };
  }, [fitRequest, fitView]);

  // 속성 패널이 펼쳐져 캔버스가 좁아지면, 고른 카드가 가려지지 않게 그만큼 화면을 민다
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    let lastWidth = main.clientWidth;
    const observer = new ResizeObserver(() => {
      const width = main.clientWidth;
      const shrank = width < lastWidth;
      lastWidth = width;
      if (!shrank) return;
      const sel = useDiagramStore.getState().selection;
      const id =
        sel?.kind === "table" ? sel.name : sel?.kind === "note" ? `${NOTE_PREFIX}${sel.id}` : null;
      if (id === null) return;
      const el = main.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
      if (!el) return;
      const box = main.getBoundingClientRect();
      const card = el.getBoundingClientRect();
      const MARGIN = 24;
      const overflow = card.right - (box.right - MARGIN);
      if (overflow <= 0) return;
      // 카드가 화면보다 넓으면 왼쪽 끝을 맞춘다
      const shift = Math.min(overflow, card.left - (box.left + MARGIN));
      if (shift <= 0) return;
      const vp = getViewport();
      void setViewport({ ...vp, x: vp.x - shift }, { duration: 200 });
    });
    observer.observe(main);
    return () => observer.disconnect();
  }, [getViewport, setViewport]);

  const isEmpty = document.tables.length === 0;

  return (
    <main
      ref={mainRef}
      className="relative min-h-0 bg-canvas"
      onPointerDownCapture={onPointerDownCapture}
      onContextMenu={(e) => e.preventDefault()}
    >
      <ReactFlow<CanvasNode, BarkerEdgeType>
        key={documentVersion}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(event, node) => {
          // 끌기를 마친 뒤 따라오는 클릭(WebKit)은 무시한다. 다시 고르면 속성 패널이 펼쳐지므로
          if (wasDragged()) return;
          // 관계 도구에서는 테이블만 고른다
          if (connectMode) {
            if (node.type === "entity") pickForRelationship(node.id);
            return;
          }
          // 여러 개를 고른 상태에서 그냥 클릭하면 그 하나만 고른다 (더하기·빼기는 onNodesChange)
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          select(
            node.type === "note"
              ? { kind: "note", id: noteIdOf(node.id) }
              : { kind: "table", name: node.id },
          );
        }}
        onEdgeClick={(_, edge) => {
          // 선을 끌어 옮긴 뒤 따라오는 클릭은 무시한다 (클릭해야 속성 패널이 펼쳐진다)
          if (wasDragged()) return;
          select({ kind: "relationship", index: Number(edge.id.slice(4)) });
        }}
        onPaneClick={() =>
          connectMode ? useDiagramStore.setState({ pendingParent: null }) : select(null)
        }
        onConnectEnd={onConnectEnd}
        connectionMode={ConnectionMode.Loose}
        nodesConnectable
        nodesDraggable={!connectMode && !agentBusy}
        // 클릭할 때 손이 조금 떨려도 끌기로 치지 않는다 (끌면 속성 패널을 펼치지 않으므로)
        nodeDragThreshold={4}
        // 빈 곳을 끌면 화면 이동, 오른쪽 버튼으로 끌거나 Shift+끌면 선택 상자
        selectionMode={SelectionMode.Partial}
        selectionKeyCode="Shift"
        multiSelectionKeyCode={MULTI_SELECT_KEYS}
        panOnDrag={PAN_BUTTONS}
        snapToGrid={false}
        minZoom={0.2}
        maxZoom={2}
        fitView
        fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
        proOptions={{ hideAttribution: true }}
        deleteKeyCode={null}
      >
        <Background variant={BackgroundVariant.Dots} gap={GRID} size={1.2} />
        <ZoomPanel snap={snap} onToggleSnap={() => setSnap((v) => !v)} />
        {connectMode ? <RelationshipHint pendingParent={pendingParent} /> : null}
        <MiniMap
          pannable
          zoomable
          nodeColor={(n) =>
            n.type === "note"
              ? NOTE_MINIMAP
              : TINT_HEX[(n as EntityNodeType).data.table.color ?? "slate"]
          }
          nodeBorderRadius={4}
          className="!rounded-lg !border !border-line !bg-surface"
        />
      </ReactFlow>
      {box ? (
        <div className="erd-box-select pointer-events-none absolute z-10" style={box} aria-hidden />
      ) : null}
      {isEmpty ? <EmptyHint /> : null}
    </main>
  );
}

function EmptyHint() {
  const t = useT().canvas;
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1">
      <p className="text-[13px] text-ink-2">{t.emptyTitle}</p>
      <p className="text-[12px] text-ink-3">{t.emptyHint}</p>
    </div>
  );
}

const RELATION_KINDS: { label: keyof Messages["canvas"]; kind: RelationKind }[] = [
  { label: "nonIdentifying1N", kind: { identifying: false, cardinality: "many-to-one" } },
  { label: "identifying1N", kind: { identifying: true, cardinality: "many-to-one" } },
  { label: "nonIdentifying11", kind: { identifying: false, cardinality: "one-to-one" } },
];

/** 관계 도구 안내: 순서 안내와 관계 종류 선택 */
function RelationshipHint({ pendingParent }: { pendingParent: string | null }) {
  const t = useT().canvas;
  const relationKind = useDiagramStore((s) => s.relationKind);
  const setRelationKind = useDiagramStore((s) => s.setRelationKind);
  const setTool = useDiagramStore((s) => s.setTool);

  return (
    <Panel position="top-center">
      <div className="flex items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-[12px] whitespace-nowrap shadow-popover">
        <Waypoints size={14} className="text-accent" aria-hidden />
        <span className="text-ink">
          {pendingParent ? (
            <>
              {t.pickChildBefore} <span className="font-mono font-semibold">{pendingParent}</span>{" "}
              {t.pickChildAfter}
            </>
          ) : (
            t.pickParent
          )}
        </span>
        <div
          className="flex items-center rounded-md border border-line bg-field p-0.5"
          role="group"
        >
          {RELATION_KINDS.map(({ label, kind }) => {
            const active =
              relationKind.identifying === kind.identifying &&
              relationKind.cardinality === kind.cardinality;
            return (
              <button
                key={label}
                type="button"
                onClick={() => setRelationKind(kind)}
                aria-pressed={active}
                className={`h-6 rounded px-2 ${
                  active ? "bg-accent font-medium text-white" : "text-ink-2 hover:text-ink"
                }`}
              >
                {t[label]}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => setTool("select")}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-ink-3 hover:bg-hover hover:text-ink"
          title={t.relationOff}
        >
          <X size={13} />
          Esc
        </button>
      </div>
    </Panel>
  );
}

function ZoomPanel({ snap, onToggleSnap }: { snap: boolean; onToggleSnap: () => void }) {
  const t = useT().canvas;
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const { zoom } = useViewport();
  const button =
    "flex size-7 items-center justify-center rounded-md text-ink-2 hover:bg-hover hover:text-ink";

  return (
    <Panel position="bottom-left">
      <div className="flex items-center gap-0.5 rounded-lg border border-line bg-surface p-0.5 shadow-popover">
        <button type="button" className={button} onClick={() => zoomOut()} title={t.zoomOut}>
          <Minus size={14} />
        </button>
        <span className="w-11 text-center font-mono text-[11px] text-ink-2">
          {Math.round(zoom * 100)}%
        </span>
        <button type="button" className={button} onClick={() => zoomIn()} title={t.zoomIn}>
          <Plus size={14} />
        </button>
        <span className="mx-0.5 h-4 w-px bg-line" />
        <button
          type="button"
          className={button}
          onClick={() => fitView({ padding: 0.15, maxZoom: 1, duration: 200 })}
          title={t.fitView}
        >
          <Maximize size={14} />
        </button>
        <button
          type="button"
          className={`${button} ${snap ? "bg-accent-soft text-accent" : ""}`}
          onClick={onToggleSnap}
          title={snap ? t.snapOff : t.snapOn}
          aria-pressed={snap}
        >
          <Grid3x3 size={14} />
        </button>
      </div>
    </Panel>
  );
}
