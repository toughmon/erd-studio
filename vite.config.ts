import process from "node:process";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const host = process.env.TAURI_DEV_HOST;
const isDebug = !!process.env.TAURI_ENV_DEBUG;

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],

  // Tauri 개발 환경용 설정
  // 1. Rust 오류가 가려지지 않게 화면을 지우지 않는다
  clearScreen: false,
  // 2. Tauri는 고정 포트를 기대하므로, 포트를 쓸 수 없으면 실패한다
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    // 3. src-tauri 변경은 Vite가 감시하지 않는다
    watch: { ignored: ["**/src-tauri/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    // Windows는 WebView2(Chromium), macOS는 WKWebView(Safari)
    target: process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "safari13",
    minify: !isDebug,
    sourcemap: isDebug,
    // 보안: 폰트·이미지를 data: URI로 인라인하지 않는다 (CSP font-src 'self' 유지)
    assetsInlineLimit: 0,
  },
  test: {
    include: ["src/**/*.test.ts"],
  },
});
