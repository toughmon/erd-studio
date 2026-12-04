//! 화면(WebView)에서 호출하는 IPC 커맨드.
//!
//! 커맨드를 추가하면 `build.rs`의 목록과 `capabilities/main.json`의 권한에도 넣어야
//! 화면에서 호출할 수 있다. 입력은 항상 신뢰하지 않는 값으로 다룬다.

use std::path::Path;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use ts_rs::TS;

use crate::acp::chat::{self, ChatEvent, ChatOutcome, ChatRequest, ChatState};
use crate::acp::{
    self, AcpProgress, AcpState, ImportOutcome, ImportRequest, MAX_AGENT_SOURCE_BYTES, SourceKind,
};
use crate::documents::{
    DocumentFiles, file_name_of, with_document_extension, with_extension_named, with_sql_extension,
    write_atomic, write_document,
};
use crate::error::AppError;
use crate::files::{MAX_IMPORT_BYTES, check_extension, decode_text, read_limited};
use crate::i18n::pick;
use crate::model::ErdDocument;
use crate::validate::{normalize, validate};

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    /// 빌드한 커밋 (CI가 `ERD_STUDIO_COMMIT`으로 넣는다). 로컬 빌드는 None
    pub commit: Option<String>,
    pub tauri_version: String,
    pub os: String,
    pub arch: String,
}

/// 상태 표시줄에 보여 줄 앱 정보
#[tauri::command]
pub fn app_info(app: tauri::AppHandle) -> AppInfo {
    let pkg = app.package_info();
    AppInfo {
        name: pkg.name.clone(),
        version: pkg.version.to_string(),
        commit: option_env!("ERD_STUDIO_COMMIT")
            .filter(|c| !c.is_empty())
            .map(str::to_string),
        tauri_version: tauri::VERSION.to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
    }
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct OpenedDocument {
    /// 화면 표시용 파일 이름 (전체 경로는 화면에 넘기지 않는다)
    pub file_name: String,
    pub document: ErdDocument,
    /// 같은 파일에 다시 저장할 때 쓰는 번호 (경로 대신)
    pub handle: u32,
}

/// ERD 프로젝트 파일(.erd.json / .json)을 연다.
/// 경로는 Rust가 OS 대화상자로 직접 받는다. 사용자가 취소하면 `None`.
#[tauri::command]
pub async fn open_document(
    app: tauri::AppHandle,
    files: tauri::State<'_, DocumentFiles>,
) -> Result<Option<OpenedDocument>, AppError> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title(pick("ERD 파일 열기", "Open ERD file"))
            .add_filter(pick("ERD 문서", "ERD document"), &["json"])
            .blocking_pick_file()
    })
    .await
    .map_err(|e| AppError::Dialog(e.to_string()))?;

    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|e| AppError::Dialog(e.to_string()))?;
    let mut opened = load_document(&path)?;
    opened.handle = files.register(path);
    Ok(Some(opened))
}

/// 파일 확인 → 크기 제한 읽기 → 디코딩 → 파싱 → 검증
pub fn load_document(path: &Path) -> Result<OpenedDocument, AppError> {
    check_extension(path, &["json"])?;
    let bytes = read_limited(path, MAX_IMPORT_BYTES)?;
    let decoded = decode_text(&bytes);
    let mut document: ErdDocument =
        serde_json::from_str(&decoded.text).map_err(|e| AppError::InvalidJson(e.to_string()))?;
    let issues = validate(&document);
    if !issues.is_empty() {
        return Err(AppError::Invalid(issues));
    }
    normalize(&mut document);
    Ok(OpenedDocument {
        file_name: file_name_of(path),
        document,
        handle: 0,
    })
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SavedDocument {
    pub file_name: String,
    pub handle: u32,
}

/// 문서를 저장한다. `handle`이 있고 `save_as`가 아니면 그 파일에 덮어쓰고,
/// 아니면 OS 대화상자로 위치를 받는다. 사용자가 취소하면 `None`.
/// 검증을 통과하지 못한 문서는 저장하지 않는다.
#[tauri::command]
pub async fn save_document(
    app: tauri::AppHandle,
    files: tauri::State<'_, DocumentFiles>,
    document: ErdDocument,
    handle: Option<u32>,
    save_as: bool,
) -> Result<Option<SavedDocument>, AppError> {
    let issues = validate(&document);
    if !issues.is_empty() {
        return Err(AppError::Invalid(issues));
    }

    let app_for_confirm = app.clone();
    let existing = handle.filter(|_| !save_as).and_then(|h| files.path(h));
    let path = match existing {
        Some(path) => path,
        None => {
            let default_name = format!(
                "{}.erd.json",
                document
                    .name
                    .as_deref()
                    .filter(|n| !n.trim().is_empty())
                    .unwrap_or("diagram")
                    .replace(['/', '\\', ':'], "_")
            );
            let picked = tauri::async_runtime::spawn_blocking(move || {
                app.dialog()
                    .file()
                    .set_title(pick("ERD 파일 저장", "Save ERD file"))
                    .add_filter(pick("ERD 문서", "ERD document"), &["json"])
                    .set_file_name(default_name)
                    .blocking_save_file()
            })
            .await
            .map_err(|e| AppError::Dialog(e.to_string()))?;
            let Some(picked) = picked else {
                return Ok(None);
            };
            let picked = picked
                .into_path()
                .map_err(|e| AppError::Dialog(e.to_string()))?;
            let path = with_document_extension(picked.clone());
            // 확장자를 붙여 이름이 바뀌었으면 OS 대화상자는 그 파일의 덮어쓰기를 묻지 않았다
            if path != picked && path.exists() && !confirm_replace(&app_for_confirm, &path).await? {
                return Ok(None);
            }
            path
        }
    };

    let to_write = document;
    let target = path.clone();
    tauri::async_runtime::spawn_blocking(move || write_document(&target, &to_write))
        .await
        .map_err(|e| AppError::Io(std::io::Error::other(e)))??;

    Ok(Some(SavedDocument {
        file_name: file_name_of(&path),
        handle: files.register(path),
    }))
}

/// 이미 있는 파일을 바꿀지 묻는다
async fn confirm_replace(app: &tauri::AppHandle, path: &Path) -> Result<bool, AppError> {
    let name = file_name_of(path);
    let message = tr!(
        "{name} 파일이 이미 있습니다. 바꿀까요?",
        "{name} already exists. Replace it?"
    );
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .message(message)
            .title(pick("파일 저장", "Save file"))
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                pick("바꾸기", "Replace").into(),
                pick("취소", "Cancel").into(),
            ))
            .blocking_show()
    })
    .await
    .map_err(|e| AppError::Dialog(e.to_string()))
}

/// DDL 스크립트 상한. 화면이 만든 글이지만 크기는 제한한다
pub const MAX_EXPORT_BYTES: usize = 20 * 1024 * 1024;

/// 이미지로 내보낼 수 있는 최대 크기
pub const MAX_IMAGE_BYTES: usize = 64 * 1024 * 1024;
const PNG_SIGNATURE: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// 화면이 그린 다이어그램 PNG를 저장한다. 본문은 PNG 바이트 그대로(raw)이고,
/// 기본 파일 이름은 `x-file-name` 헤더(URL 인코딩)로 받는다. 취소하면 `None`.
#[tauri::command]
pub async fn export_png(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<Option<String>, AppError> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::Io(std::io::Error::other(pick(
            "이미지 데이터가 없습니다",
            "No image data",
        ))));
    };
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(AppError::FileTooLarge {
            size: bytes.len() as u64,
            limit: MAX_IMAGE_BYTES as u64,
        });
    }
    if !bytes.starts_with(PNG_SIGNATURE) {
        return Err(AppError::Io(std::io::Error::other(pick(
            "PNG 이미지가 아닙니다",
            "Not a PNG image",
        ))));
    }
    let bytes = bytes.clone();
    let requested = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(percent_decode)
        .unwrap_or_else(|| "diagram.png".to_string());
    let default_name: String = requested
        .replace(['/', '\\', ':'], "_")
        .chars()
        .take(120)
        .collect();

    let dialog_app = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        dialog_app
            .dialog()
            .file()
            .set_title(pick("이미지로 내보내기", "Export image"))
            .add_filter(pick("PNG 이미지", "PNG image"), &["png"])
            .set_file_name(default_name)
            .blocking_save_file()
    })
    .await
    .map_err(|e| AppError::Dialog(e.to_string()))?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let picked = picked
        .into_path()
        .map_err(|e| AppError::Dialog(e.to_string()))?;
    let path = with_extension_named(picked.clone(), "png");
    if path != picked && path.exists() && !confirm_replace(&app, &path).await? {
        return Ok(None);
    }
    let target = path.clone();
    tauri::async_runtime::spawn_blocking(move || write_atomic(&target, &bytes))
        .await
        .map_err(|e| AppError::Io(std::io::Error::other(e)))??;
    Ok(Some(file_name_of(&path)))
}

/// `encodeURIComponent`로 보낸 헤더 값을 되돌린다 (잘못된 값은 그대로 둔다)
fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
            if let Ok(b) = u8::from_str_radix(hex, 16) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// 화면이 만든 DDL 스크립트를 .sql 파일로 저장한다.
/// 위치는 OS 대화상자로 받는다. 저장한 파일 이름을 돌려주고, 취소하면 `None`.
#[tauri::command]
pub async fn export_sql(
    app: tauri::AppHandle,
    text: String,
    file_name: String,
) -> Result<Option<String>, AppError> {
    if text.len() > MAX_EXPORT_BYTES {
        return Err(AppError::FileTooLarge {
            size: text.len() as u64,
            limit: MAX_EXPORT_BYTES as u64,
        });
    }
    let default_name: String = file_name
        .replace(['/', '\\', ':'], "_")
        .chars()
        .take(120)
        .collect();
    let dialog_app = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        dialog_app
            .dialog()
            .file()
            .set_title(pick("DDL 내보내기", "Export DDL"))
            .add_filter(pick("SQL 스크립트", "SQL script"), &["sql"])
            .set_file_name(default_name)
            .blocking_save_file()
    })
    .await
    .map_err(|e| AppError::Dialog(e.to_string()))?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let picked = picked
        .into_path()
        .map_err(|e| AppError::Dialog(e.to_string()))?;
    let path = with_sql_extension(picked.clone());
    if path != picked && path.exists() && !confirm_replace(&app, &path).await? {
        return Ok(None);
    }

    let target = path.clone();
    tauri::async_runtime::spawn_blocking(move || write_atomic(&target, text.as_bytes()))
        .await
        .map_err(|e| AppError::Io(std::io::Error::other(e)))??;
    Ok(Some(file_name_of(&path)))
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PickedSource {
    pub file_name: String,
    pub text: String,
    /// 감지한 원본 인코딩 (예: "UTF-8", "EUC-KR")
    pub encoding: String,
    /// 변환할 수 없는 글자가 있어 대체 문자로 바꿨는지
    pub had_errors: bool,
}

/// 가져올 SQL·JSON 파일을 고른다. 내용은 화면의 미리보기 칸에 채운다. 취소하면 `None`.
#[tauri::command]
pub async fn pick_import_file(
    app: tauri::AppHandle,
    kind: SourceKind,
) -> Result<Option<PickedSource>, AppError> {
    let extensions: &'static [&'static str] = match kind {
        SourceKind::Sql => &["sql", "ddl", "txt"],
        SourceKind::Json => &["json"],
    };
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let (title, filter) = match kind {
            SourceKind::Sql => (
                pick("SQL 스크립트 가져오기", "Import SQL script"),
                pick("SQL 스크립트", "SQL script"),
            ),
            SourceKind::Json => (
                pick("JSON 가져오기", "Import JSON"),
                pick("JSON 파일", "JSON file"),
            ),
        };
        app.dialog()
            .file()
            .set_title(title)
            .add_filter(filter, extensions)
            .blocking_pick_file()
    })
    .await
    .map_err(|e| AppError::Dialog(e.to_string()))?;

    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|e| AppError::Dialog(e.to_string()))?;
    read_source(&path, extensions).map(Some)
}

pub fn read_source(path: &Path, extensions: &[&str]) -> Result<PickedSource, AppError> {
    check_extension(path, extensions)?;
    let bytes = read_limited(path, MAX_AGENT_SOURCE_BYTES)?;
    let decoded = decode_text(&bytes);
    Ok(PickedSource {
        file_name: path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        text: decoded.text,
        encoding: decoded.encoding,
        had_errors: decoded.had_errors,
    })
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AcpStatus {
    pub available: bool,
    /// 실행 방법 (예: "npx @agentclientprotocol/claude-agent-acp@0.113.0")
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub launcher: Option<String>,
    /// 쓸 수 없을 때 이유
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub message: Option<String>,
    /// 화면에서 보낼 수 있는 원문 최대 크기
    pub max_source_bytes: u32,
}

/// Claude Code 연동을 쓸 수 있는지 확인한다 (실행 파일 위치만 본다. 로그인은 실행해야 안다)
#[tauri::command]
pub async fn acp_status() -> AcpStatus {
    let resolved = tauri::async_runtime::spawn_blocking(acp::launcher::resolve)
        .await
        .unwrap_or_else(|e| Err(e.to_string()));
    let max_source_bytes = MAX_AGENT_SOURCE_BYTES as u32;
    match resolved {
        Ok(launcher) => AcpStatus {
            available: true,
            launcher: Some(launcher.label),
            message: None,
            max_source_bytes,
        },
        Err(message) => AcpStatus {
            available: false,
            launcher: None,
            message: Some(message),
            max_source_bytes,
        },
    }
}

/// SQL·JSON 원문을 Claude Code(ACP)로 ERD 문서로 바꾼다. 진행 상황은 `on_progress`로 보낸다.
/// 결과는 `validate`를 통과한 문서만 돌려준다.
#[tauri::command]
pub async fn acp_import(
    state: tauri::State<'_, AcpState>,
    request: ImportRequest,
    on_progress: Channel<AcpProgress>,
) -> Result<ImportOutcome, AppError> {
    acp::check_source(&request.text)?;
    let guard = state.begin()?;
    tauri::async_runtime::spawn_blocking(move || {
        // 진단용 로그는 단계와 오류만 남긴다 (원문·결과 내용은 남기지 않는다)
        let launcher = acp::launcher_for(request.profile.as_deref())?;
        eprintln!(
            "[acp] 가져오기 시작: {:?}, {}바이트, {}",
            request.kind,
            request.text.len(),
            launcher.label
        );
        let mut logged_tables = None;
        let mut progress = |p: AcpProgress| {
            // 받기 단계는 테이블 수가 바뀔 때만 남긴다 (답이 나눠서 오는지 확인용)
            let log = match &p {
                AcpProgress::Receiving { tables, .. } => {
                    let changed = logged_tables != Some(*tables);
                    logged_tables = Some(*tables);
                    changed
                }
                _ => true,
            };
            if log {
                eprintln!("[acp] {p:?}");
            }
            let _ = on_progress.send(p);
        };
        let result = acp::run_import(
            &launcher,
            &request,
            &guard.token,
            acp::Timeouts::default(),
            &mut progress,
        );
        drop(guard);
        match &result {
            Ok(outcome) => eprintln!(
                "[acp] 완료: 테이블 {}개, 관계 {}개, 빠진 테이블 {}개",
                outcome.document.tables.len(),
                outcome.document.relationships.len(),
                outcome.missing_tables.len()
            ),
            Err(e) => eprintln!("[acp] 실패 ({}): {e}", e.code()),
        }
        result
    })
    .await
    .map_err(|e| AppError::Agent(e.to_string()))?
}

/// 가져오기에 쓸 수 있는 Claude Code 계정(설정 폴더) 목록. 첫 항목은 기본 설정이다
#[tauri::command]
pub async fn acp_profiles() -> Vec<acp::profiles::AgentProfile> {
    tauri::async_runtime::spawn_blocking(|| {
        acp::profiles::list()
            .into_iter()
            .map(|found| found.profile)
            .collect()
    })
    .await
    .unwrap_or_default()
}

/// 진행 중인 가져오기를 취소한다. 취소할 것이 있었으면 `true`
#[tauri::command]
pub fn acp_cancel(state: tauri::State<'_, AcpState>) -> bool {
    state.cancel()
}

/// 편집 창의 에이전트에게 모델 수정을 요청한다. 에이전트가 보내는 편집 명령은 하나씩
/// 검증해 적용하고, 바뀐 문서를 `on_event`로 바로 보낸다 (화면이 실시간으로 바뀐다).
/// 대화 세션은 요청 사이에 유지한다
#[tauri::command]
pub async fn agent_chat(
    state: tauri::State<'_, ChatState>,
    request: ChatRequest,
    on_event: Channel<ChatEvent>,
) -> Result<ChatOutcome, AppError> {
    chat::check_request(&request)?;
    let guard = state.begin()?;
    let slot = state.slot();
    tauri::async_runtime::spawn_blocking(move || {
        // 진단용 로그는 단계와 오류만 남긴다 (요청·문서 내용은 남기지 않는다)
        eprintln!(
            "[agent] 요청: {}바이트, 테이블 {}개",
            request.message.len(),
            request.document.tables.len()
        );
        let (mut session, generation) = slot.take();
        let launcher = || acp::launcher_for(request.profile.as_deref());
        let mut emit = |event: ChatEvent| {
            match &event {
                ChatEvent::Text { .. } | ChatEvent::Document { .. } => {}
                ChatEvent::Applied { .. } => {}
                other => eprintln!("[agent] {other:?}"),
            }
            let _ = on_event.send(event);
        };
        let result = chat::run_chat(
            &mut session,
            &launcher,
            &request,
            &guard.token,
            acp::Timeouts {
                startup: acp::Timeouts::default().startup,
                prompt: std::time::Duration::from_secs(10 * 60),
            },
            &mut emit,
        );
        match &result {
            Ok(outcome) => eprintln!(
                "[agent] 완료: 명령 {}개 적용, {}개 실패",
                outcome.applied, outcome.rejected
            ),
            Err(e) => {
                eprintln!("[agent] 실패 ({}): {e}", e.code());
                if !chat::keeps_session(e) {
                    session = None;
                }
            }
        }
        slot.put_back(session, generation, chat::SESSION_IDLE);
        drop(guard);
        result
    })
    .await
    .map_err(|e| AppError::Agent(e.to_string()))?
}

/// 진행 중인 에이전트 요청을 취소한다. 지금까지 적용한 변경은 남는다
#[tauri::command]
pub fn agent_chat_cancel(state: tauri::State<'_, ChatState>) -> bool {
    state.cancel()
}

/// 대화를 끝낸다 (새 대화). 에이전트 프로세스를 정리한다
#[tauri::command]
pub async fn agent_chat_reset(state: tauri::State<'_, ChatState>) -> Result<(), AppError> {
    let old = state.reset();
    // 프로세스 정리에 시간이 걸릴 수 있어 화면을 막지 않게 따로 정리한다
    tauri::async_runtime::spawn_blocking(move || drop(old))
        .await
        .map_err(|e| AppError::Agent(e.to_string()))
}

#[cfg(test)]
mod tests {
    #[test]
    fn decodes_percent_encoded_file_names() {
        assert_eq!(super::percent_decode("%EC%87%BC%ED%95%91.png"), "쇼핑.png");
        assert_eq!(super::percent_decode("a%2Fb%zz%"), "a/b%zz%");
    }

    use super::*;

    fn fixture(name: &str) -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../fixtures/json")
            .join(name)
    }

    #[test]
    fn reads_import_sources_with_extension_check() {
        let dir = std::env::temp_dir().join(format!("erd-studio-src-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let sql = dir.join("shop.SQL");
        std::fs::write(&sql, "CREATE TABLE a (id INT);").unwrap();
        let picked = read_source(&sql, &["sql"]).unwrap();
        assert_eq!(picked.file_name, "shop.SQL");
        assert_eq!(picked.encoding, "UTF-8");
        assert!(matches!(
            read_source(&sql, &["json"]),
            Err(AppError::UnsupportedExtension(_))
        ));

        let big = dir.join("big.sql");
        std::fs::write(&big, vec![b'x'; MAX_AGENT_SOURCE_BYTES as usize + 1]).unwrap();
        assert!(matches!(
            read_source(&big, &["sql"]),
            Err(AppError::FileTooLarge { .. })
        ));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn loads_sample_document() {
        let opened = load_document(&fixture("sample-shop.erd.json")).unwrap();
        assert_eq!(opened.file_name, "sample-shop.erd.json");
        assert_eq!(opened.document.tables.len(), 7);
    }

    #[test]
    fn rejects_non_erd_json_and_reports_validation_issues() {
        let dir = std::env::temp_dir().join(format!("erd-studio-cmd-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let not_erd = dir.join("package.json");
        std::fs::write(&not_erd, r#"{"name":"x"}"#).unwrap();
        assert!(matches!(
            load_document(&not_erd),
            Err(AppError::InvalidJson(_))
        ));

        let broken = dir.join("broken.erd.json");
        std::fs::write(
            &broken,
            r#"{"format":"erd-schema","version":1,"tables":[{"name":"a","columns":[]},{"name":"A","columns":[]}]}"#,
        )
        .unwrap();
        match load_document(&broken) {
            Err(AppError::Invalid(issues)) => assert_eq!(issues[0].path, "$.tables[1].name"),
            other => panic!("expected validation error, got {other:?}"),
        }
    }
}
