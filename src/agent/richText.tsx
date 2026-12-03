import type { ReactNode } from "react";

/**
 * 에이전트 답의 가벼운 마크다운: **굵게**와 `코드`만 꾸민다.
 * HTML로 바꾸지 않고 React 요소로 만든다 (글은 항상 텍스트로 렌더링한다)
 */
export function richText(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /\*\*([^*\n]+)\*\*|`([^`\n]+)`/g;
  let last = 0;
  let key = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    if (match[1] !== undefined) {
      out.push(
        <strong key={key++} className="font-semibold">
          {match[1]}
        </strong>,
      );
    } else {
      out.push(
        <code key={key++} className="rounded bg-field px-1 font-mono text-[12px]">
          {match[2]}
        </code>,
      );
    }
    last = at + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
