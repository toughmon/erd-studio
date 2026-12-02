import { Monitor, Moon, Sun } from "lucide-react";
import { NEXT_THEME, setThemePref, THEME_LABEL, useThemeStore } from "../lib/theme";

const ICON = { system: Monitor, light: Sun, dark: Moon } as const;

/** 테마 바꾸기: 누를 때마다 시스템 → 라이트 → 다크 */
export function ThemeToggle({ withLabel = false }: { withLabel?: boolean }) {
  const pref = useThemeStore((s) => s.pref);
  const Icon = ICON[pref];
  const next = NEXT_THEME[pref];
  const title = `화면 테마: ${THEME_LABEL[pref]} (누르면 ${THEME_LABEL[next]})`;
  return (
    <button
      type="button"
      onClick={() => setThemePref(next)}
      title={title}
      aria-label={title}
      className="flex h-7 items-center gap-1.5 rounded-md border border-line px-2 text-[12px] text-ink-2 hover:bg-hover hover:text-ink"
    >
      <Icon size={14} aria-hidden />
      {withLabel ? THEME_LABEL[pref] : null}
    </button>
  );
}
