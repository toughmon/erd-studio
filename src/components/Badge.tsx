type Tone = "pk" | "fk" | "uq" | "neutral";

const TONE_CLASS: Record<Tone, string> = {
  pk: "text-pk bg-pk/10 border-pk/25",
  fk: "text-fk bg-fk/10 border-fk/25",
  uq: "text-uq bg-uq/10 border-uq/25",
  neutral: "text-ink-2 bg-hover border-line",
};

/** PK·FK·UQ·NN 같은 제약조건 표시 (DESIGN: 높이 16px, 10px 고정폭 굵게) */
export function Badge({ tone, children }: { tone: Tone; children: string }) {
  return (
    <span
      className={`inline-flex h-4 items-center rounded border px-1 font-mono text-[10px] leading-none font-bold ${TONE_CLASS[tone]}`}
    >
      {children}
    </span>
  );
}
