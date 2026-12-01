import type { HeaderColor } from "../bindings/HeaderColor";

export const HEADER_COLORS: HeaderColor[] = [
  "slate",
  "blue",
  "teal",
  "green",
  "amber",
  "orange",
  "rose",
  "purple",
];

export const HEADER_COLOR_LABEL: Record<HeaderColor, string> = {
  slate: "슬레이트",
  blue: "파랑",
  teal: "청록",
  green: "초록",
  amber: "호박",
  orange: "주황",
  rose: "장미",
  purple: "보라",
};

/** CSS 변수 (styles.css의 --tint-*) */
export function tintVar(color: HeaderColor | undefined): string {
  return `var(--tint-${color ?? "slate"})`;
}

/** 미니맵처럼 SVG 속성에 직접 넣는 곳에서 쓰는 고정 색 */
export const TINT_HEX: Record<HeaderColor, string> = {
  slate: "#64748b",
  blue: "#2563eb",
  teal: "#0d9488",
  green: "#16a34a",
  amber: "#d97706",
  orange: "#ea580c",
  rose: "#e11d48",
  purple: "#7c3aed",
};
