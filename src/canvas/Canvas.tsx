import {
  Background,
  BackgroundVariant,
  ConnectionMode,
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
import { Grid3x3, Maximize, Minus, Plus } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { NameMode } from "../bindings/NameMode";
import { TINT_HEX } from "../lib/tints";
import { findTable, foreignKeyTargets, resolveOptionality, sameName } from "../model/barker";
import { NODE_WIDTH } from "../model/layout";
import { nameModeOf, type Selection, useDiagramStore } from "../model/store";
import { BarkerEdge, type BarkerEdgeType } from "./BarkerEdge";
import { EntityNode, type EntityNodeType } from "./EntityNode";

const nodeTypes = { entity: EntityNode };
const edgeTypes = { barker: BarkerEdge };
const GRID = 16;

function buildNodes(
  doc: ErdDocument,
  selection: Selection,
  nameMode: NameMode,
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
  const nameMode = nameModeOf(document);
  const [snap, setSnap] = useState(true);

  // React Flow가 측정한 크기·드래그 중 위치는 로컬 노드에 두고, 문서가 바뀌면 다시 맞춘다
  const [nodes, setNodes, applyChanges] = useNodesState<EntityNodeType>(
    buildNodes(document, selection, nameMode, []),
  );
  const [synced, setSynced] = useState({ document, selection, nameMode });
  if (
    synced.document !== document ||
    synced.selection !== selection ||
    synced.nameMode !== nameMode
  ) {
    setSynced({ document, selection, nameMode });
    setNodes((prev) => buildNodes(document, selection, nameMode, prev));
  }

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
        onNodeClick={(_, node) => select({ kind: "table", name: node.id })}
        onEdgeClick={(_, edge) => select({ kind: "relationship", index: Number(edge.id.slice(4)) })}
        onPaneClick={() => select(null)}
        onNodeDragStop={(_, __, dragged) => {
          for (const n of dragged) moveTable(n.id, n.position);
        }}
        connectionMode={ConnectionMode.Loose}
        nodesConnectable={false}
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
          <p className="text-[12px] text-ink-3">툴바의 &lsquo;테이블 추가&rsquo;로 시작하세요.</p>
        </div>
      ) : null}
    </main>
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
