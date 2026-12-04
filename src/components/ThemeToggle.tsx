import { Monitor, Moon, Sun } from "lucide-react";
import { useT } from "../i18n";
import { NEXT_THEME, setThemePref, useThemeStore } from "../lib/theme";

const ICON = { system: Monitor, light: Sun, dark: Moon } as const;

/** 테마 바꾸기: 누를 때마다 시스템 → 라이트 → 다크 */
export function ThemeToggle({ withLabel = false }: { withLabel?: boolean }) {
  const t = useT();
  const pref = useThemeStore((s) => s.pref);
  const Icon = ICON[pref];
  const next = NEXT_THEME[pref];
  const title = t.theme.toggle(t.theme[pref], t.theme[next]);
  return (
    <button
      type="button"
      onClick={() => setThemePref(next)}
      title={title}
      aria-label={title}
      className="flex h-7 items-center gap-1.5 rounded-md border border-line px-2 text-[12px] text-ink-2 hover:bg-hover hover:text-ink"
    >
      <Icon size={14} aria-hidden />
      {withLabel ? t.theme[pref] : null}
    </button>
  );
}
