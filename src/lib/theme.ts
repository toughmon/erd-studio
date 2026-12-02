/**
 * 화면 테마 (시스템 / 라이트 / 다크).
 * 고른 값은 이 PC의 앱 저장소(localStorage)에 기억한다. 문서 파일에는 넣지 않는다.
 * 실제 색은 <html data-theme="light|dark">와 styles.css의 토큰이 정한다.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { setWindowTheme } from "./ipc";

export type ThemePref = "system" | "light" | "dark";
export type Theme = "light" | "dark";

const STORAGE_KEY = "erd-studio:theme";

export const THEME_LABEL: Record<ThemePref, string> = {
  system: "시스템",
  light: "라이트",
  dark: "다크",
};

/** 버튼을 누를 때마다 넘어가는 순서 */
export const NEXT_THEME: Record<ThemePref, ThemePref> = {
  system: "light",
  light: "dark",
  dark: "system",
};

function readPref(): ThemePref {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (value === "system" || value === "light" || value === "dark") return value;
  } catch {
    // 저장소를 못 쓰면 기본값
  }
  return "system";
}

function systemTheme(): Theme {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function resolveTheme(pref: ThemePref): Theme {
  return pref === "system" ? systemTheme() : pref;
}

/** <html>에 테마를 붙이고, 창 제목 표시줄도 맞춘다 */
export function applyTheme(pref: ThemePref): void {
  document.documentElement.dataset.theme = resolveTheme(pref);
  setWindowTheme(pref === "system" ? null : pref).catch(() => {});
}

type ThemeState = { pref: ThemePref };

export const useThemeStore = create<ThemeState>(() => ({
  pref: typeof window === "undefined" ? "system" : readPref(),
}));

export function setThemePref(pref: ThemePref): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // 저장하지 못해도 이번 실행 동안은 바뀐 테마를 쓴다
  }
  useThemeStore.setState({ pref });
}

/** 앱 맨 위에서 한 번 쓴다: 테마를 적용하고, "시스템"이면 OS 설정이 바뀔 때 따라간다 */
export function useThemeSync(): void {
  const pref = useThemeStore((s) => s.pref);
  useEffect(() => {
    applyTheme(pref);
    if (pref !== "system") return;
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    media?.addEventListener("change", onChange);
    return () => media?.removeEventListener("change", onChange);
  }, [pref]);
}
