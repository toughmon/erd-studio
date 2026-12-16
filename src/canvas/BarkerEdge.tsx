import {
  type Edge,
  type EdgeProps,
  Position as HandlePosition,
  type InternalNode,
  useInternalNode,
  useReactFlow,
} from "@xyflow/react";
import { memo, type MouseEvent, type PointerEvent, useRef, useState } from "react";
import type { AnchorSide } from "../bindings/AnchorSide";
import type { EdgeAnchor } from "../bindings/EdgeAnchor";
import type { EdgeRoute } from "../bindings/EdgeRoute";
import type { Participation } from "../bindings/Participation";
import { NODE_WIDTH } from "../model/layout";
import { useT } from "../i18n";
import { useDiagramStore } from "../model/store";
import { markDragged } from "./dragFlag";
import {
  anchorPoint,
  type End,
  laneValueAfterDrag,
  nearestAnchor,
  normal,
  orthogonalRoute,
  type Point,
  type Rect,
  segmentsOf,
  slideAnchor,
  splitHalves,
  toPath,
} from "./route";

export type BarkerEdgeData = {
  /** 문서의 관계 순서 (경로를 저장할 때 쓴다) */
  index: number;
  /** 자식(FK) 쪽 절반: mandatory = 실선, optional = 점선 */
  from: Participation;
  /** 부모(참조) 쪽 절반 */
  to: Participation;
  /** 자식 쪽 끝에 까마귀발(다)을 그릴지 (1:N) */
  many: boolean;
  /** 식별 관계면 자식 쪽에 UID 바를 그린다 */
  identifying: boolean;
  /** 사용자가 옮긴 경로 */
  route?: EdgeRoute;
  /** 선택한 엔터티에 연결된 선: 다른 색으로 칠하고 부모 → 자식 방향으로 흐르는 표시를 얹는다 */
  related?: boolean;
};

export type BarkerEdgeType = Edge<BarkerEdgeData, "barker">;

const FOOT = 12; // 까마귀발 길이
const FOOT_SPREAD = 6;
const DASH = "5 4";
/** 이만큼 움직여야 끌기로 본다 (클릭으로 선택만 할 때 경로가 바뀌지 않게) */
const DRAG_THRESHOLD = 3;
/** 끝점 손잡이를 카드 밖으로 띄우는 거리 (카드에 가려 잡히지 않는 일이 없게) */
const END_GRIP_OUT = 8;
/** 끝점 손잡이를 잡을 수 있는 반지름 (보이는 원은 5) */
const END_GRIP_HIT = 10;

/**
 * 끌고 있는 것
 * - lane: 꺾인 구간
 * - from/to: 시작점·끝점 손잡이 (카드 테두리 어디로든)
 * - slide: 끝 구간을 옆으로 끌기 (끝점이 붙은 변을 따라 함께 움직인다)
 */
type Drag =
  | { kind: "lane"; value: number }
  | { kind: "from" | "to"; anchor: EdgeAnchor }
  | { kind: "slide"; from?: EdgeAnchor; to?: EdgeAnchor };

/** 선 구간이 끌릴 때 하는 일: 시작 구간, 끝 구간, 한 줄짜리 선(양 끝), 꺾인 구간 */
type SegmentRole = "from" | "to" | "both" | "lane";

function rectOf(node: InternalNode | undefined): Rect | null {
  if (!node) return null;
  const { x, y } = node.internals.positionAbsolute;
  return { x, y, width: node.measured.width ?? NODE_WIDTH, height: node.measured.height ?? 0 };
}

const add = (p: Point, d: Point, k: number): Point => ({ x: p.x + d.x * k, y: p.y + d.y * k });

export const BarkerEdge = memo(function BarkerEdge({
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  data,
}: EdgeProps<BarkerEdgeType>) {
  const te = useT().edge;
  const { screenToFlowPosition } = useReactFlow();
  const setRoute = useDiagramStore((s) => s.setRelationshipRoute);
  const sourceRect = rectOf(useInternalNode(source));
  const targetRect = rectOf(useInternalNode(target));
  /** 끌고 있는 동안의 모양 (놓을 때 문서에 저장한다) */
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  /** 잡은 순간의 상태. 끄는 동안 경로 모양이 바뀌어도 이 값으로 계산한다 */
  const dragStart = useRef<{
    client: Point;
    flow: Point;
    laneValue: number;
    moved: boolean;
    role?: SegmentRole;
    /** 잡은 구간이 세로면 좌우로, 가로면 위아래로 움직인다 */
    vertical?: boolean;
    s: End;
    t: End;
  } | null>(null);

  const route = data?.route;
  const sideOf = (p: HandlePosition): AnchorSide => (p === HandlePosition.Right ? "right" : "left");
  const endAt = (anchor: EdgeAnchor | undefined, rect: Rect | null, auto: End): End =>
    anchor && rect ? { p: anchorPoint(rect, anchor), side: anchor.side } : auto;

  const fromAnchor =
    drag?.kind === "from"
      ? drag.anchor
      : drag?.kind === "slide" && drag.from
        ? drag.from
        : route?.from;
  const toAnchor =
    drag?.kind === "to" ? drag.anchor : drag?.kind === "slide" && drag.to ? drag.to : route?.to;
  const s = endAt(fromAnchor, sourceRect, {
    p: { x: sourceX, y: sourceY },
    side: sideOf(sourcePosition),
  });
  const t = endAt(toAnchor, targetRect, {
    p: { x: targetX, y: targetY },
    side: sideOf(targetPosition),
  });
  // 끝점을 옮기는 중에는 꺾인 구간 위치를 쓰지 않는다 (놓으면 자동으로 다시 잡는다)
  const endDragging = drag?.kind === "from" || drag?.kind === "to";
  const rects = { s: sourceRect, t: targetRect };
  const stored = orthogonalRoute(s, t, endDragging ? undefined : route, rects);
  const shown =
    drag?.kind === "lane" && stored.lane
      ? orthogonalRoute(s, t, { ...route, [stored.lane.axis]: drag.value }, rects)
      : stored;
  const { childHalf, parentHalf } = splitHalves(shown.points);
  const lane = shown.lane;

  // 격자 맞춤은 이동량에서 따로 하므로, 포인터 위치는 격자에 맞추지 않고 그대로 쓴다
  // (React Flow 기본값은 16px 격자에 맞춰서 잡는 순간 튀거나 이동량이 커진다)
  const toFlow = (e: PointerEvent<SVGElement>) =>
    screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false });

  const updateDrag = (next: Drag | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  const begin = (e: PointerEvent<SVGElement>, role?: SegmentRole, vertical?: boolean) => {
    if (e.button !== 0 || data === undefined) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStart.current = {
      client: { x: e.clientX, y: e.clientY },
      flow: toFlow(e),
      laneValue: stored.lane?.value ?? 0,
      moved: false,
      role,
      vertical,
      s,
      t,
    };
  };
  /** 문턱을 넘게 움직였으면 캔버스 좌표를 돌려준다 */
  const moveTo = (e: PointerEvent<SVGElement>): Point | null => {
    const start = dragStart.current;
    if (!start) return null;
    const dist = Math.hypot(e.clientX - start.client.x, e.clientY - start.client.y);
    if (!start.moved && dist < DRAG_THRESHOLD) return null;
    start.moved = true;
    markDragged();
    return toFlow(e);
  };
  const finish = (e: PointerEvent<SVGElement>) => {
    const start = dragStart.current;
    dragStart.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const last = dragRef.current;
    if (start?.moved && last && data) {
      if (last.kind === "lane") {
        if (stored.lane) setRoute(data.index, { [stored.lane.axis]: last.value });
      } else if (last.kind === "slide") {
        // 끝 구간을 민 경우는 꺾인 구간 위치를 그대로 둔다
        setRoute(data.index, {
          ...(last.from ? { from: last.from } : {}),
          ...(last.to ? { to: last.to } : {}),
        });
      } else {
        // 끝점을 옮기면 꺾인 구간은 새 모양에 맞춰 자동으로 다시 잡는다
        setRoute(data.index, { [last.kind]: last.anchor, x: null, y: null });
      }
    }
    updateDrag(null);
  };

  // 선 구간 끌기: 시작·끝 구간은 끝점과 함께 옆으로, 꺾인 구간은 그 자리에서 옮긴다.
  // 더블클릭하면 경로 전체를 자동으로
  const segmentHandlers = (role: SegmentRole | null, vertical: boolean) => ({
    onPointerDown: (e: PointerEvent<SVGElement>) => {
      if (!role || (role === "lane" && !stored.lane)) return;
      begin(e, role, vertical);
    },
    onPointerMove: (e: PointerEvent<SVGElement>) => {
      const p = moveTo(e);
      const st = dragStart.current;
      if (!p || !st?.role) return;
      if (st.role === "lane") {
        if (!stored.lane) return;
        updateDrag({
          kind: "lane",
          value: laneValueAfterDrag(stored.lane, st.laneValue, st.flow, p),
        });
        return;
      }
      const delta = st.vertical ? p.x - st.flow.x : p.y - st.flow.y;
      const next: Drag = { kind: "slide" };
      if ((st.role === "from" || st.role === "both") && sourceRect) {
        next.from = slideAnchor(sourceRect, st.s, delta);
      }
      if ((st.role === "to" || st.role === "both") && targetRect) {
        next.to = slideAnchor(targetRect, st.t, delta);
      }
      updateDrag(next);
    },
    onPointerUp: finish,
    onPointerCancel: finish,
    onDoubleClick: (e: MouseEvent<SVGElement>) => {
      e.stopPropagation();
      if (data) setRoute(data.index, null);
    },
  });

  const segments = segmentsOf(shown.points).map((seg, i, all) => {
    const vertical = seg.a.x === seg.b.x;
    const onLane =
      lane !== null &&
      (lane.axis === "x"
        ? vertical && seg.a.x === lane.value
        : !vertical && seg.a.y === lane.value);
    const role: SegmentRole | null =
      all.length === 1
        ? "both"
        : i === 0
          ? "from"
          : i === all.length - 1
            ? "to"
            : onLane
              ? "lane"
              : null;
    return { ...seg, vertical, role };
  });

  // 선 끝: 카드 테두리 어디로든 옮기고, 더블클릭하면 그 끝만 자동으로
  const endHandlers = (kind: "from" | "to", rect: Rect | null) => ({
    onPointerDown: (e: PointerEvent<SVGElement>) => {
      if (rect) begin(e);
    },
    onPointerMove: (e: PointerEvent<SVGElement>) => {
      const p = moveTo(e);
      if (!p || !rect) return;
      updateDrag({ kind, anchor: nearestAnchor(rect, p) });
    },
    onPointerUp: finish,
    onPointerCancel: finish,
    onDoubleClick: (e: MouseEvent<SVGElement>) => {
      e.stopPropagation();
      if (data) setRoute(data.index, { [kind]: null, x: null, y: null });
    },
  });

  // 바커 기호는 자식 쪽 끝에서 카드 바깥 방향으로 그린다
  const n = normal(s.side);
  const perp = { x: -n.y, y: n.x };
  const apex = add(s.p, n, FOOT); // 까마귀발 꼭짓점
  const foot1 = add(s.p, perp, FOOT_SPREAD);
  const foot2 = add(s.p, perp, -FOOT_SPREAD);
  const bar = add(s.p, n, FOOT + 6);
  const bar1 = add(bar, perp, 7);
  const bar2 = add(bar, perp, -7);

  const laneMid = lane ? (lane.from + lane.to) / 2 : 0;
  const laneGrip = lane
    ? lane.axis === "x"
      ? { x: lane.value - 3, y: laneMid - 9, width: 6, height: 18 }
      : { x: laneMid - 9, y: lane.value - 3, width: 18, height: 6 }
    : null;
  const laneCursor = lane ? (lane.axis === "x" ? "ew-resize" : "ns-resize") : undefined;
  const gripClass = (base: string) =>
    selected ? `${base} visible nopan nodrag` : `${base} nopan nodrag`;
  const endGrip = (end: End) => add(end.p, normal(end.side), END_GRIP_OUT);
  const sGrip = endGrip(s);
  const tGrip = endGrip(t);

  return (
    <g className={`erd-edge${drag === null ? "" : " dragging"}${data?.related ? " related" : ""}`}>
      <path
        className="erd-stroke"
        d={childHalf}
        fill="none"
        strokeDasharray={data?.from === "optional" ? DASH : undefined}
      />
      <path
        className="erd-stroke"
        d={parentHalf}
        fill="none"
        strokeDasharray={data?.to === "optional" ? DASH : undefined}
      />
      {data?.many ? (
        <path
          className="erd-stroke"
          d={`M ${apex.x} ${apex.y} L ${foot1.x} ${foot1.y} M ${apex.x} ${apex.y} L ${foot2.x} ${foot2.y}`}
          fill="none"
        />
      ) : null}
      {data?.identifying ? (
        <path
          className="erd-stroke"
          d={`M ${bar1.x} ${bar1.y} L ${bar2.x} ${bar2.y}`}
          fill="none"
        />
      ) : null}

      {/* 연관 방향 표시: 부모(참조받는 쪽)에서 자식(FK) 쪽으로 점선이 흐른다 */}
      {data?.related ? (
        <path className="erd-flow" d={toPath([...shown.points].reverse())} fill="none" />
      ) : null}

      {/* 클릭·호버 판정용 넓은 투명 경로. 구간마다 따로 두고, 끌 수 있는 방향의 커서를 보인다 */}
      {segments.map((seg, i) => (
        <path
          key={i}
          className="erd-edge-hit nopan nodrag"
          d={`M ${seg.a.x} ${seg.a.y} L ${seg.b.x} ${seg.b.y}`}
          fill="none"
          stroke="transparent"
          strokeWidth={14}
          strokeLinecap="square"
          style={{
            cursor: seg.role ? (seg.vertical ? "ew-resize" : "ns-resize") : undefined,
          }}
          {...segmentHandlers(seg.role, seg.vertical)}
        />
      ))}
      {laneGrip ? (
        <rect
          className={gripClass("erd-lane-grip")}
          {...laneGrip}
          rx={3}
          style={{ cursor: laneCursor }}
          {...segmentHandlers("lane", lane?.axis === "x")}
        >
          <title>{te.dragBend}</title>
        </rect>
      ) : null}
      {/* 시작점·끝점 손잡이: 끌면 카드 테두리를 따라 옮겨진다 */}
      <g className="erd-end-handle nopan nodrag" {...endHandlers("from", sourceRect)}>
        {/* 보이는 원보다 넓은 투명 원이 잡는 범위다 */}
        <circle className="erd-grip-hit" cx={sGrip.x} cy={sGrip.y} r={END_GRIP_HIT}>
          <title>{te.dragStart}</title>
        </circle>
        <circle className={gripClass("erd-end-grip")} cx={sGrip.x} cy={sGrip.y} r={5} />
      </g>
      <g className="erd-end-handle nopan nodrag" {...endHandlers("to", targetRect)}>
        {/* 보이는 원보다 넓은 투명 원이 잡는 범위다 */}
        <circle className="erd-grip-hit" cx={tGrip.x} cy={tGrip.y} r={END_GRIP_HIT}>
          <title>{te.dragEnd}</title>
        </circle>
        <circle className={gripClass("erd-end-grip")} cx={tGrip.x} cy={tGrip.y} r={5} />
      </g>
    </g>
  );
});
