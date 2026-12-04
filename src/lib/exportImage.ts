import { getNodesBounds, getViewportForBounds, type Node } from "@xyflow/react";
import { getFontEmbedCSS, toBlob } from "html-to-image";
import { tr } from "../i18n";

/** 그림 가장자리 여백 */
const PADDING = 48;
/** 선명하게 2배로 그리되, 한 변이 이 크기를 넘지 않게 줄인다 (캔버스 한계·메모리) */
const MAX_SIDE = 8192;
const PREFERRED_RATIO = 2;

/** 이미지에 넣지 않는 것: 크기 조절 손잡이, 관계선 손잡이, 연결 점 */
const EXCLUDED = [
  "react-flow__resize-control",
  "erd-lane-grip",
  "erd-end-handle",
  "erd-info-button",
  "react-flow__handle",
];

let fontCss: Promise<string> | null = null;

/**
 * 다이어그램 전체(화면에 안 보이는 부분 포함)를 PNG로 그린다.
 * 지금 테마의 색 그대로 그리고, 글꼴은 앱에 든 글꼴을 이미지에 넣는다.
 */
export async function renderDiagramPng(nodes: Node[]): Promise<Uint8Array> {
  const viewport = document.querySelector<HTMLElement>(".react-flow__viewport");
  if (!viewport || nodes.length === 0) throw new Error(tr().actions.imageNothing);

  const bounds = getNodesBounds(nodes);
  const width = Math.ceil(bounds.width + PADDING * 2);
  const height = Math.ceil(bounds.height + PADDING * 2);
  const { x, y, zoom } = getViewportForBounds(bounds, width, height, 1, 1, 0);
  const pixelRatio = Math.max(0.25, Math.min(PREFERRED_RATIO, MAX_SIDE / Math.max(width, height)));
  const background = getComputedStyle(document.documentElement).getPropertyValue("--canvas");

  // 글꼴은 한 번만 읽어 둔다 (처음에는 1~2초 걸린다)
  fontCss ??= getFontEmbedCSS(viewport).catch(() => "");
  const blob = await toBlob(viewport, {
    width,
    height,
    pixelRatio,
    backgroundColor: background.trim() || undefined,
    fontEmbedCSS: await fontCss,
    style: {
      width: `${width}px`,
      height: `${height}px`,
      transform: `translate(${x}px, ${y}px) scale(${zoom})`,
    },
    filter: (el) =>
      !(el instanceof Element) || !EXCLUDED.some((name) => el.classList?.contains(name)),
  });
  if (!blob) throw new Error(tr().actions.imageFailed);
  return new Uint8Array(await blob.arrayBuffer());
}
