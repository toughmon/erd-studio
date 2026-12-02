import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// 폰트는 앱에 내장한다 (외부 CDN 요청 없음)
import "pretendard/dist/web/variable/pretendardvariable.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/600.css";
import "./styles.css";
import { App } from "./app/App";
import { resolveTheme, useThemeStore } from "./lib/theme";

// 첫 화면이 그려지기 전에 테마를 붙여 깜빡임을 막는다 (창 테마는 App이 맞춘다)
document.documentElement.dataset.theme = resolveTheme(useThemeStore.getState().pref);

const root = document.getElementById("root");
if (!root) throw new Error("#root 요소가 없습니다");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
