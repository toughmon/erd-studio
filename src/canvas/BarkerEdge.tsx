import { type Edge, type EdgeProps, Position as HandlePosition } from "@xyflow/react";
import { memo } from "react";
import type { Participation } from "../bindings/Participation";

export type BarkerEdgeData = {
  /** 자식(FK) 쪽 절반: mandatory = 실선, optional = 점선 */
  from: Participation;
  /** 부모(참조) 쪽 절반 */
  to: Participation;
  /** 자식 쪽 끝에 까마귀발(다)을 그릴지 (1:N) */
  many: boolean;
  /** 식별 관계면 자식 쪽에 UID 바를 그린다 */
  identifying: boolean;
};

export type BarkerEdgeType = Edge<BarkerEdgeData, "barker">;

const GAP = 24; // 카드에서 처음 꺾이기까지의 거리
const FOOT = 12; // 까마귀발 길이
const FOOT_SPREAD = 6;
const DASH = "5 4";

type Point = { x: number; y: number };

/**
 * 직각 경로를 둘로 나눈다. 앞 절반은 source(자식) 쪽, 뒤 절반은 target(부모) 쪽이다.
 * 바커 표기는 선의 절반마다 가까운 엔티티의 선택성을 그리므로 반드시 둘로 나눠 그린다.
 */
export function splitOrthogonalPath(
  s: Point,
  sDir: 1 | -1,
  t: Point,
  tDir: 1 | -1,
): [string, string] {
  const my = (s.y + t.y) / 2;
  if (sDir === tDir) {
    // 같은 쪽으로 나가는 경우(자기 참조, 위아래로 겹친 카드): 바깥으로 돌아 들어온다
    const ox = sDir > 0 ? Math.max(s.x, t.x) + GAP : Math.min(s.x, t.x) - GAP;
    return [`M ${s.x} ${s.y} H ${ox} V ${my}`, `M ${ox} ${my} V ${t.y} H ${t.x}`];
  }
  const facing = (t.x - s.x) * sDir >= GAP * 2;
  if (facing) {
    const mx = (s.x + t.x) / 2;
    return [`M ${s.x} ${s.y} H ${mx} V ${my}`, `M ${mx} ${my} V ${t.y} H ${t.x}`];
  }
  // 서로 등지고 있는 경우: 양쪽에서 한 번씩 나갔다가 가운데서 만난다
  const p1 = s.x + GAP * sDir;
  const p2 = t.x + GAP * tDir;
  const mid = (p1 + p2) / 2;
  return [`M ${s.x} ${s.y} H ${p1} V ${my} H ${mid}`, `M ${mid} ${my} H ${p2} V ${t.y} H ${t.x}`];
}

export const BarkerEdge = memo(function BarkerEdge({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps<BarkerEdgeType>) {
  const sDir = sourcePosition === HandlePosition.Right ? 1 : -1;
  const tDir = targetPosition === HandlePosition.Right ? 1 : -1;
  const s = { x: sourceX, y: sourceY };
  const [childHalf, parentHalf] = splitOrthogonalPath(s, sDir, { x: targetX, y: targetY }, tDir);
  const ax = s.x + FOOT * sDir; // 까마귀발 꼭짓점

  return (
    <g className="erd-edge">
      {/* 클릭·호버 판정용 넓은 투명 경로 */}
      <path d={`${childHalf} ${parentHalf}`} fill="none" stroke="transparent" strokeWidth={14} />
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
          d={`M ${ax} ${s.y} L ${s.x} ${s.y - FOOT_SPREAD} M ${ax} ${s.y} L ${s.x} ${s.y + FOOT_SPREAD}`}
          fill="none"
        />
      ) : null}
      {data?.identifying ? (
        <path
          className="erd-stroke"
          d={`M ${s.x + (FOOT + 6) * sDir} ${s.y - 7} V ${s.y + 7}`}
          fill="none"
        />
      ) : null}
    </g>
  );
});
