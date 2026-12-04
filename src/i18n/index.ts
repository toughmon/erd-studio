/**
 * 화면 언어 (한국어 / English).
 * 고른 언어는 이 PC의 앱 저장소(localStorage)에 기억한다. 처음에는 OS 언어를 따른다 (한국어가 아니면 영어).
 * 문구는 ko.ts가 기준이고, en.ts는 같은 모양이어야 타입 검사를 통과한다.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { setAppLocale } from "../lib/ipc";
import { en } from "./en";
import { ko, type Messages } from "./ko";

export type Lang = "ko" | "en";
export type { Messages };

const STORAGE_KEY = "erd-studio:lang";
const MESSAGES: Record<Lang, Messages> = { ko, en };

/** 언어 버튼에 보이는 이름 (언제나 그 언어 자체로 쓴다) */
export const LANG_LABEL: Record<Lang, string> = { ko: "한국어", en: "English" };

function systemLang(): Lang {
  const list =
    typeof navigator === "undefined" ? [] : (navigator.languages ?? [navigator.language]);
  return list[0]?.toLowerCase().startsWith("ko") ? "ko" : "en";
}

function readLang(): Lang {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (value === "ko" || value === "en") return value;
  } catch {
    // 저장소를 못 쓰면 OS 언어
  }
  return systemLang();
}

export const useLangStore = create<{ lang: Lang }>(() => ({
  lang: typeof window === "undefined" ? "ko" : readLang(),
}));

export function setLang(lang: Lang): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // 저장하지 못해도 이번 실행 동안은 바꾼 언어를 쓴다
  }
  useLangStore.setState({ lang });
}

/** 화면 컴포넌트에서 쓰는 지금 언어의 문구. 언어를 바꾸면 다시 그린다 */
export function useT(): Messages {
  return MESSAGES[useLangStore((s) => s.lang)];
}

/** 컴포넌트 밖(스토어·액션)에서 쓰는 지금 언어의 문구 */
export function tr(): Messages {
  return MESSAGES[useLangStore.getState().lang];
}

export function currentLang(): Lang {
  return useLangStore.getState().lang;
}

/** 앱 맨 위에서 한 번 쓴다: <html lang>과 앱(대화상자·오류 문구·메뉴)의 언어를 맞춘다 */
export function useLangSync(): void {
  const lang = useLangStore((s) => s.lang);
  useEffect(() => {
    document.documentElement.lang = lang;
    setAppLocale(lang).catch(() => {});
  }, [lang]);
}
