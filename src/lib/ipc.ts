/**
 * Rust 커맨드 호출은 모두 이 파일을 거친다.
 * 커맨드가 늘면 여기에 타입이 붙은 함수를 추가한다 (타입은 src/bindings에서 가져온다).
 */
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { tr } from "../i18n";
import type { AcpProgress } from "../bindings/AcpProgress";
import type { AcpStatus } from "../bindings/AcpStatus";
import type { AgentProfile } from "../bindings/AgentProfile";
import type { AppInfo } from "../bindings/AppInfo";
import type { ChatEvent } from "../bindings/ChatEvent";
import type { ChatOutcome } from "../bindings/ChatOutcome";
import type { ChatRequest } from "../bindings/ChatRequest";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { ImportOutcome } from "../bindings/ImportOutcome";
import type { ImportRequest } from "../bindings/ImportRequest";
import type { OpenedDocument } from "../bindings/OpenedDocument";
import type { PickedSource } from "../bindings/PickedSource";
import type { SavedDocument } from "../bindings/SavedDocument";
import type { SourceKind } from "../bindings/SourceKind";
import type { ValidationIssue } from "../bindings/ValidationIssue";

/** Rust `AppError`의 직렬화 형태 */
export type AppError = {
  code: string;
  message: string;
  issues: ValidationIssue[];
};

export function toAppError(e: unknown): AppError {
  if (e && typeof e === "object" && "code" in e && "message" in e) {
    const err = e as Partial<AppError>;
    return {
      code: String(err.code),
      message: String(err.message),
      issues: Array.isArray(err.issues) ? err.issues : [],
    };
  }
  return { code: "unknown", message: String(e), issues: [] };
}

function notTauri(): AppError {
  return { code: "not_tauri", message: tr().common.desktopOnly, issues: [] };
}

/** 커맨드를 호출하고, 실패하면 AppError를 던진다 */
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) throw notTauri();
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    throw toAppError(e);
  }
}

/** Tauri 창 밖(브라우저 미리보기, 테스트)에서는 null을 돌려준다 */
export async function getAppInfo(): Promise<AppInfo | null> {
  if (!isTauri()) return null;
  return invoke<AppInfo>("app_info");
}

/** OS 파일 대화상자로 ERD 문서를 연다. 취소하면 null */
export function openDocument(): Promise<OpenedDocument | null> {
  return call<OpenedDocument | null>("open_document");
}

/**
 * 문서를 저장한다. handle이 있고 saveAs가 아니면 같은 파일에 덮어쓰고, 아니면 저장 위치를 묻는다.
 * 취소하면 null. 검증에 실패하면 AppError(issues 포함)를 던진다
 */
export function saveDocument(
  document: ErdDocument,
  handle: number | null,
  saveAs: boolean,
): Promise<SavedDocument | null> {
  return call<SavedDocument | null>("save_document", { document, handle, saveAs });
}

/** DDL 스크립트를 OS 대화상자로 고른 위치에 .sql로 저장한다. 저장한 파일 이름, 취소하면 null */
export function exportSql(text: string, fileName: string): Promise<string | null> {
  return call<string | null>("export_sql", { text, fileName });
}

/**
 * 다이어그램 PNG를 저장한다. 바이트는 그대로(raw) 보내고 파일 이름은 헤더로 보낸다.
 * 저장한 파일 이름을 돌려주고, 취소하면 null
 */
export async function exportPng(bytes: Uint8Array, fileName: string): Promise<string | null> {
  if (!isTauri()) throw notTauri();
  try {
    return await invoke<string | null>("export_png", bytes, {
      headers: { "x-file-name": encodeURIComponent(fileName) },
    });
  } catch (e) {
    throw toAppError(e);
  }
}

/** 가져올 SQL·JSON 파일을 OS 대화상자로 고른다. 취소하면 null */
export function pickImportFile(kind: SourceKind): Promise<PickedSource | null> {
  return call<PickedSource | null>("pick_import_file", { kind });
}

/** Claude Code(ACP) 연동을 쓸 수 있는지. 데스크톱 앱이 아니면 null */
export async function getAcpStatus(): Promise<AcpStatus | null> {
  if (!isTauri()) return null;
  return call<AcpStatus>("acp_status");
}

/** 가져오기에 쓸 수 있는 Claude Code 계정(설정 폴더) 목록. 첫 항목은 기본 설정 */
export async function listAgentProfiles(): Promise<AgentProfile[]> {
  if (!isTauri()) return [];
  return call<AgentProfile[]>("acp_profiles");
}

/**
 * SQL·JSON 원문을 Claude Code로 ERD 문서로 바꾼다.
 * 결과 문서는 Rust에서 검증을 통과한 것이고, 원문에서 빠진 테이블이 있으면 함께 온다.
 * 진행 상황은 onProgress로 받는다.
 */
export function importWithAgent(
  request: ImportRequest,
  onProgress: (progress: AcpProgress) => void,
): Promise<ImportOutcome> {
  const channel = new Channel<AcpProgress>();
  channel.onmessage = onProgress;
  return call<ImportOutcome>("acp_import", { request, onProgress: channel });
}

/** 저장 안 된 변경이 있는지 Rust에 알린다. 있으면 창을 닫을 때 확인을 받는다 */
export async function setUnsaved(unsaved: boolean): Promise<void> {
  if (!isTauri()) return;
  await call<void>("set_unsaved", { unsaved });
}

/** 창 제목 표시줄 등 OS 창 테마를 맞춘다. null이면 OS 설정을 따른다 */
export async function setWindowTheme(theme: "light" | "dark" | null): Promise<void> {
  if (!isTauri()) return;
  await call<void>("set_window_theme", { theme });
}

/** 화면 언어를 앱에 알린다. 파일 대화상자·창 닫기 확인·오류 문구·메뉴가 이 언어를 쓴다 */
export async function setAppLocale(locale: "ko" | "en"): Promise<void> {
  if (!isTauri()) return;
  await call<void>("set_locale", { locale });
}

/** 창을 OS 전체화면으로 바꾸거나 되돌린다 */
export async function setWindowFullscreen(fullscreen: boolean): Promise<void> {
  if (!isTauri()) return;
  await call<void>("set_window_fullscreen", { fullscreen });
}

/** 창이 지금 OS 전체화면인지. 데스크톱 앱이 아니면 null */
export async function isWindowFullscreen(): Promise<boolean | null> {
  if (!isTauri()) return null;
  return call<boolean>("is_window_fullscreen");
}

/** 진행 중인 가져오기를 취소한다 */
export async function cancelImport(): Promise<boolean> {
  if (!isTauri()) return false;
  return call<boolean>("acp_cancel");
}

/**
 * 편집 창의 에이전트에게 모델 수정을 요청한다. 에이전트가 고친 문서는 명령을 적용할 때마다
 * onEvent(document)로 오고 (Rust 검증 통과), 끝나면 최종 문서가 돌아온다.
 */
export function chatWithAgent(
  request: ChatRequest,
  onEvent: (event: ChatEvent) => void,
): Promise<ChatOutcome> {
  const channel = new Channel<ChatEvent>();
  channel.onmessage = onEvent;
  return call<ChatOutcome>("agent_chat", { request, onEvent: channel });
}

/** 진행 중인 에이전트 요청을 멈춘다 (지금까지 적용한 변경은 남는다) */
export async function cancelAgentChat(): Promise<boolean> {
  if (!isTauri()) return false;
  return call<boolean>("agent_chat_cancel");
}

/** 에이전트 대화를 끝낸다 (새 대화). 에이전트 프로세스를 정리한다 */
export async function resetAgentChat(): Promise<void> {
  if (!isTauri()) return;
  await call<void>("agent_chat_reset");
}
