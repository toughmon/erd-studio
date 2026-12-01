import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  type FinalConnectionState,
  MiniMap,
  type Node,
  type NodeChange,
  type NodeChangeset,
  Panel,
  ReactFlow,
  useNodesState,
  useReactFlow,
  useViewport,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Grid3x3, Maximize, Minus, Plus, Waypoints, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { NameMode } from "../bindings/NameMode";
import { TINT_HEX } from "../lib/tints";
import { findTable, foreignKeyTargets, resolveOptionality, sameName } from "../model/barker";
import { NODE_WIDTH } from "../model/layout";
import type { RelationKind } from "../model/edit";
import { nameModeOf, type Selection, useDiagramStore } from "../model/store";
import { BarkerEdge, type BarkerEdgeType } from "./BarkerEdge";
import { EntityNode, type EntityNodeType } from "./EntityNode";

const nodeTypes = { entity: EntityNode };
const edgeTypes = { barker: BarkerEdge };
const GRID = 16;

type NodeContext = {
  selection: Selection;
  nameMode: NameMode;
  connectMode: boolean;
  pendingParent: string | null;
};

function buildNodes(
  doc: ErdDocument,
  { selection, nameMode, connectMode, pendingParent }: NodeContext,
  prev: EntityNodeType[],
): EntityNodeType[] {
  const prevById = new Map(prev.map((n) => [n.id, n]));
  return doc.tables.map((table) => {
    const old = prevById.get(table.name);
    return {
      ...old,
      id: table.name,
      type: "entity",
      position: doc.layout?.[table.name] ?? old?.position ?? { x: 0, y: 0 },
      selected: selection?.kind === "table" && selection.name === table.name,
      data: {
        table,
        nameMode,
        fkColumns: new Set(foreignKeyTargets(doc, table).keys()),
        connectMode,
        pending: pendingParent === table.name,
      },
    };
  });
}

/** 자식·부모 카드의 상대 위치로 관계선이 붙을 쪽(L/R)을 고른다 */
function pickSides(child: Node | undefined, parent: Node | undefined): ["L" | "R", "L" | "R"] {
  if (!child || !parent || child.id === parent.id) return ["R", "R"];
  const cx = child.position.x + NODE_WIDTH / 2;
  const px = parent.position.x + NODE_WIDTH / 2;
  if (Math.abs(cx - px) < NODE_WIDTH + 48) return ["R", "R"]; // 위아래로 겹친 경우
  return cx < px ? ["R", "L"] : ["L", "R"];
}

function columnId(doc: ErdDocument, tableName: string, column: string | undefined): string {
  const table = findTable(doc, tableName);
  return table?.columns.find((c) => sameName(c.name, column ?? ""))?.name ?? column ?? "";
}

export function Canvas() {
  const document = useDiagramStore((s) => s.document);
  const documentVersion = useDiagramStore((s) => s.documentVersion);
  const selection = useDiagramStore((s) => s.selection);
  const select = useDiagramStore((s) => s.select);
  const moveTable = useDiagramStore((s) => s.moveTable);
  const tool = useDiagramStore((s) => s.tool);
  const pendingParent = useDiagramStore((s) => s.pendingParent);
  const pickForRelationship = useDiagramStore((s) => s.pickForRelationship);
  const connect = useDiagramStore((s) => s.connect);
  const showNotice = useDiagramStore((s) => s.showNotice);
  const nameMode = nameModeOf(document);
  const connectMode = tool === "relationship";
  const [snap, setSnap] = useState(true);

  // React Flow가 측정한 크기·드래그 중 위치는 로컬 노드에 두고, 문서가 바뀌면 다시 맞춘다
  const context: NodeContext = { selection, nameMode, connectMode, pendingParent };
  const [nodes, setNodes, applyChanges] = useNodesState<EntityNodeType>(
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

  const onNodesChange = useCallback(
    (changes: NodeChangeset<EntityNodeType>) => {
      // 선택은 스토어가 관리하므로 select 변경은 버린다
      const selects: NodeChange<EntityNodeType>[] = [];
      for (const c of changes) if (c.type === "select") selects.push(c);
      for (const c of selects) changes.remove(c);
      if (!changes.isEmpty()) applyChanges(changes);
    },
    [applyChanges],
  );

  const edges = useMemo<BarkerEdgeType[]>(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    return document.relationships.map((rel, index) => {
      const [childSide, parentSide] = pickSides(byId.get(rel.from.table), byId.get(rel.to.table));
      const optionality = resolveOptionality(document, rel);
      return {
        id: `rel-${index}`,
        type: "barker",
        source: rel.from.table,
        target: rel.to.table,
        sourceHandle: `${columnId(document, rel.from.table, rel.from.columns[0])}:${childSide}`,
        targetHandle: `${columnId(document, rel.to.table, rel.to.columns[0])}:${parentSide}`,
        selected: selection?.kind === "relationship" && selection.index === index,
        data: {
          index,
          route: rel.route,
          from: optionality.from,
          to: optionality.to,
          many: rel.cardinality === "many-to-one",
          identifying: !!rel.identifying,
        },
      };
    });
  }, [document, nodes, selection]);

  const isEmpty = document.tables.length === 0;

  return (
    <main className="relative min-h-0 bg-canvas">
      <ReactFlow<EntityNodeType, BarkerEdgeType>
        key={documentVersion}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, node) =>
          connectMode ? pickForRelationship(node.id) : select({ kind: "table", name: node.id })
        }
        onEdgeClick={(_, edge) => select({ kind: "relationship", index: Number(edge.id.slice(4)) })}
        onPaneClick={() =>
          connectMode ? useDiagramStore.setState({ pendingParent: null }) : select(null)
        }
        onConnectEnd={onConnectEnd}
        onNodeDragStop={(_, __, dragged) => {
          for (const n of dragged) moveTable(n.id, n.position);
        }}
        connectionMode={ConnectionMode.Loose}
        nodesConnectable
        nodesDraggable={!connectMode}
        snapToGrid={snap}
        snapGrid={[GRID, GRID]}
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
          nodeColor={(n) => TINT_HEX[(n as EntityNodeType).data.table.color ?? "slate"]}
          nodeBorderRadius={4}
          className="!rounded-lg !border !border-line !bg-surface"
        />
      </ReactFlow>
      {isEmpty ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1">
          <p className="text-[13px] text-ink-2">아직 테이블이 없습니다.</p>
          <p className="text-[12px] text-ink-3">
            툴바의 &lsquo;테이블 추가&rsquo;로 시작하세요. 카드 오른쪽 점을 다른 카드로 끌면 관계가
            만들어집니다.
          </p>
        </div>
      ) : null}
    </main>
  );
}

const RELATION_KINDS: { label: string; kind: RelationKind }[] = [
  { label: "비식별 1:N", kind: { identifying: false, cardinality: "many-to-one" } },
  { label: "식별 1:N", kind: { identifying: true, cardinality: "many-to-one" } },
  { label: "비식별 1:1", kind: { identifying: false, cardinality: "one-to-one" } },
];

/** 관계 도구 안내: 순서 안내와 관계 종류 선택 */
function RelationshipHint({ pendingParent }: { pendingParent: string | null }) {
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
              부모 <span className="font-mono font-semibold">{pendingParent}</span> → 자식 테이블을
              클릭하세요
            </>
          ) : (
            "부모 테이블을 클릭하세요"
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
                {label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => setTool("select")}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-ink-3 hover:bg-hover hover:text-ink"
          title="관계 도구 끄기 (Esc)"
        >
          <X size={13} />
          Esc
        </button>
      </div>
    </Panel>
  );
}

function ZoomPanel({ snap, onToggleSnap }: { snap: boolean; onToggleSnap: () => void }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const { zoom } = useViewport();
  const button =
    "flex size-7 items-center justify-center rounded-md text-ink-2 hover:bg-hover hover:text-ink";

  return (
    <Panel position="bottom-left">
      <div className="flex items-center gap-0.5 rounded-lg border border-line bg-surface p-0.5 shadow-popover">
        <button type="button" className={button} onClick={() => zoomOut()} title="축소">
          <Minus size={14} />
        </button>
        <span className="w-11 text-center font-mono text-[11px] text-ink-2">
          {Math.round(zoom * 100)}%
        </span>
        <button type="button" className={button} onClick={() => zoomIn()} title="확대">
          <Plus size={14} />
        </button>
        <span className="mx-0.5 h-4 w-px bg-line" />
        <button
          type="button"
          className={button}
          onClick={() => fitView({ padding: 0.15, maxZoom: 1, duration: 200 })}
          title="화면 맞춤"
        >
          <Maximize size={14} />
        </button>
        <button
          type="button"
          className={`${button} ${snap ? "bg-accent-soft text-accent" : ""}`}
          onClick={onToggleSnap}
          title={snap ? "격자 맞춤 끄기" : "격자 맞춤 켜기"}
          aria-pressed={snap}
        >
          <Grid3x3 size={14} />
        </button>
      </div>
    </Panel>
  );
}
