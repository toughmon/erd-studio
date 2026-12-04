import { Languages } from "lucide-react";
import { type Lang, LANG_LABEL, setLang, useLangStore, useT } from "../i18n";

const SHORT: Record<Lang, string> = { ko: "한", en: "EN" };

/** 화면 언어 고르기 (한국어 / English). 누르면 바로 바뀌고, 이 PC에 기억한다 */
export function LanguageToggle({ withLabel = false }: { withLabel?: boolean }) {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  return (
    <div
      className="flex h-7 items-center gap-0.5 rounded-md border border-line bg-field p-0.5"
      role="group"
      aria-label={t.lang.title}
      title={t.lang.title}
    >
      {withLabel ? <Languages size={13} className="mx-1 text-ink-3" aria-hidden /> : null}
      {(["ko", "en"] as const).map((value) => (
        <button
          key={value}
          type="button"
          lang={value}
          onClick={() => setLang(value)}
          aria-pressed={lang === value}
          aria-label={LANG_LABEL[value]}
          title={LANG_LABEL[value]}
          className={`h-6 rounded px-1.5 text-[12px] whitespace-nowrap ${
            lang === value
              ? "bg-raised font-medium text-ink shadow-sm"
              : "text-ink-2 hover:text-ink"
          }`}
        >
          {withLabel ? LANG_LABEL[value] : SHORT[value]}
        </button>
      ))}
    </div>
  );
}
