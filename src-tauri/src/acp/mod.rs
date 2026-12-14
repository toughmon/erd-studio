//! ACP(Agent Client Protocol) 연동: SQL·JSON → ERD 문서 변환을 Claude Code에 맡긴다.
//!
//! 흐름: 에이전트 실행 → initialize → session/new → session/prompt → 답에서 JSON 추출 →
//! `validate` 검증 (문제가 있으면 같은 세션에서 한 번 고쳐 달라고 요청) → 화면으로 돌려준다.
//!
//! 보안 원칙
//! - 화면은 에이전트와 직접 통신하지 않는다. 실행 명령은 Rust에 고정돼 있다.
//! - 에이전트에게 파일·터미널 기능을 주지 않고(clientCapabilities 전부 false),
//!   도구 사용 권한 요청은 모두 거절한다. 작업 폴더는 매번 새로 만든 빈 임시 폴더다.
//! - 변환에는 도구가 필요 없다. 에이전트가 도구를 쓰려 하면(권한 요청 없이 실행되는
//!   읽기 도구 포함) 그 즉시 턴을 취소하고 가져오기를 실패로 끝낸다.
//!   입력에 숨긴 지시문(프롬프트 주입)으로 로컬 파일이 결과에 섞이는 것을 막으려는 것이다.
//! - 에이전트 결과는 다른 외부 문서와 똑같이 `validate`를 통과해야 쓴다.
//! - 입력 내용은 Claude Code를 거쳐 Anthropic 서버로 전송된다. 화면에서 이 사실을 알린다.

pub mod chat;
pub mod estimate;
pub mod launcher;
pub mod ops;
pub mod profiles;
pub mod prompt;
pub mod rpc;

use crate::i18n::pick;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ts_rs::TS;

use crate::error::AppError;
use crate::model::{Column, ErdDocument, Table};
use crate::validate::{ValidationIssue, normalize, same_name, validate};
use launcher::Launcher;
use rpc::{AgentProcess, Inbound, Reply, RpcError};

/// 에이전트에게 보낼 원문 상한: 256KB. 응답(JSON)이 출력 길이 한도를 넘지 않게 하려는 값이다
pub const MAX_AGENT_SOURCE_BYTES: u64 = 256 * 1024;
/// 에이전트 답 상한
const MAX_REPLY_BYTES: usize = 4 * 1024 * 1024;
/// 검증에 실패했을 때 다시 요청하는 횟수
const MAX_REPAIRS: u32 = 1;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum SourceKind {
    Sql,
    Json,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportRequest {
    pub kind: SourceKind,
    pub text: String,
    /// 원본 파일 이름(표시·문서 이름용). 붙여 넣은 경우 없음
    #[serde(default)]
    #[ts(optional)]
    pub source_name: Option<String>,
    /// 다이어그램에 이미 있고 이번 원문에는 없는 테이블 (새 부분만 가져올 때).
    /// 에이전트에는 이름만 알려 이 테이블을 참조하는 관계를 만들게 하고,
    /// 검증할 때는 이 테이블들이 있는 것으로 본다
    #[serde(default)]
    #[ts(optional, as = "Option<Vec<ExistingTable>>")]
    pub existing_tables: Vec<ExistingTable>,
    /// 쓸 Claude Code 계정 ([`profiles::list`]의 id). 없으면 앱이 받은 환경 그대로 실행한다
    #[serde(default)]
    #[ts(optional)]
    pub profile: Option<String>,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ExistingTable {
    pub name: String,
    pub columns: Vec<String>,
}

/// 화면에 보내는 진행 상황
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(
    tag = "stage",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export)]
pub enum AcpProgress {
    /// 에이전트 실행 중 (처음에는 npx가 어댑터를 내려받느라 오래 걸릴 수 있다)
    Starting {
        launcher: String,
    },
    Connected {
        agent: String,
    },
    /// 요청을 보내고 첫 답을 기다리는 중
    Requesting,
    /// 에이전트가 생각하거나 도구를 쓰려는 중
    Thinking,
    /// 결과를 받는 중. `tables`는 지금까지 받은 테이블 수,
    /// `expected_tables`는 원문에서 센 테이블 수(셀 수 없으면 null)
    Receiving {
        chars: u32,
        tables: u32,
        expected_tables: Option<u32>,
        /// 0 = 첫 요청, 1 = 고쳐 달라고 다시 요청한 답
        attempt: u32,
    },
    Validating,
    /// 검증 문제를 알려 주고 다시 요청하는 중
    Retrying {
        problems: u32,
    },
}

/// 가져오기 결과. 원문에 있는데 결과에서 빠진 테이블이 있으면 함께 알린다
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportOutcome {
    pub document: ErdDocument,
    /// 원문(SQL)의 CREATE TABLE 중 결과에 없는 테이블 이름
    pub missing_tables: Vec<String>,
    /// 원문에서 센 테이블 수 (셀 수 없으면 null)
    pub expected_tables: Option<u32>,
}

#[derive(Debug, Clone, Default)]
pub struct CancelToken(Arc<AtomicBool>);

impl CancelToken {
    pub fn cancel(&self) {
        self.0.store(true, Ordering::SeqCst);
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

/// 진행 중인 가져오기 (한 번에 하나만)
#[derive(Default)]
pub struct AcpState {
    running: Arc<Mutex<Option<CancelToken>>>,
}

impl AcpState {
    pub fn begin(&self) -> Result<RunGuard, AppError> {
        let mut running = self.running.lock().map_err(|_| AppError::Busy)?;
        if running.is_some() {
            return Err(AppError::Busy);
        }
        let token = CancelToken::default();
        *running = Some(token.clone());
        Ok(RunGuard {
            slot: Arc::clone(&self.running),
            token,
        })
    }

    /// 진행 중인 가져오기가 있으면 취소를 요청한다
    pub fn cancel(&self) -> bool {
        match self.running.lock() {
            Ok(running) => running.as_ref().map(CancelToken::cancel).is_some(),
            Err(_) => false,
        }
    }
}

/// 끝나면(성공·실패·패닉 모두) 진행 중 표시를 지운다
pub struct RunGuard {
    slot: Arc<Mutex<Option<CancelToken>>>,
    pub token: CancelToken,
}

impl Drop for RunGuard {
    fn drop(&mut self) {
        if let Ok(mut running) = self.slot.lock() {
            *running = None;
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Timeouts {
    /// 실행·initialize·session/new 각각의 한도. 첫 실행 시 npx 내려받기 시간을 포함한다
    pub startup: Duration,
    /// 변환 요청 한 번의 한도
    pub prompt: Duration,
}

impl Default for Timeouts {
    fn default() -> Self {
        Self {
            startup: Duration::from_secs(180),
            prompt: Duration::from_secs(15 * 60),
        }
    }
}

pub fn check_source(text: &str) -> Result<(), AppError> {
    if text.trim().is_empty() {
        return Err(AppError::EmptySource);
    }
    let size = text.len() as u64;
    if size > MAX_AGENT_SOURCE_BYTES {
        return Err(AppError::FileTooLarge {
            size,
            limit: MAX_AGENT_SOURCE_BYTES,
        });
    }
    Ok(())
}

pub fn run_import(
    launcher: &Launcher,
    request: &ImportRequest,
    cancel: &CancelToken,
    timeouts: Timeouts,
    progress: &mut dyn FnMut(AcpProgress),
) -> Result<ImportOutcome, AppError> {
    check_source(&request.text)?;
    let workdir = WorkDir::create()?;

    progress(AcpProgress::Starting {
        launcher: launcher.label.clone(),
    });
    let (mut agent, session_id) =
        start_session(launcher, workdir.path(), cancel, timeouts, &mut |agent| {
            progress(AcpProgress::Connected { agent })
        })?;

    let mut text = prompt::conversion_prompt(request);
    let expected_tables = estimate::expected_tables(request.kind, &request.text);
    let expected_names = match request.kind {
        SourceKind::Sql => estimate::sql_table_names(&request.text),
        SourceKind::Json => Vec::new(),
    };
    let mut attempt = 0;
    loop {
        progress(AcpProgress::Requesting);
        let reply = run_turn(
            &mut agent,
            &session_id,
            &text,
            Turn {
                expected_tables,
                attempt,
            },
            cancel,
            timeouts.prompt,
            progress,
        )?;
        progress(AcpProgress::Validating);
        match check_reply(&reply, &request.existing_tables) {
            Ok(mut document) => {
                let missing = missing_tables(&expected_names, &document);
                // 빠진 테이블이 있으면 한 번 더 요청한다. 그래도 빠지면 결과와 함께 알린다
                if !missing.is_empty() && attempt < MAX_REPAIRS {
                    attempt += 1;
                    progress(AcpProgress::Retrying {
                        problems: missing.len() as u32,
                    });
                    text = prompt::repair_prompt(&[format!(
                        "These tables are defined in the input but missing from the document: {}. Include every table from the input.",
                        missing.join(", ")
                    )]);
                    continue;
                }
                if document.name.is_none() {
                    document.name = request.source_name.as_deref().map(document_name);
                }
                return Ok(ImportOutcome {
                    document,
                    missing_tables: missing,
                    expected_tables,
                });
            }
            Err(Problem::Auth) => return Err(AppError::AgentAuth),
            Err(problem) if attempt < MAX_REPAIRS => {
                attempt += 1;
                let lines = problem.lines();
                progress(AcpProgress::Retrying {
                    problems: lines.len() as u32,
                });
                text = prompt::repair_prompt(&lines);
            }
            Err(problem) => return Err(problem.into_error()),
        }
    }
}

/// 에이전트를 실행하고 initialize → session/new까지 마친다. 연결되면 `connected`에 에이전트 이름을 알린다
fn start_session(
    launcher: &Launcher,
    workdir: &Path,
    cancel: &CancelToken,
    timeouts: Timeouts,
    connected: &mut dyn FnMut(String),
) -> Result<(AgentProcess, String), AppError> {
    let mut agent = AgentProcess::spawn(launcher, workdir).map_err(|e| {
        AppError::AgentUnavailable(tr!(
            "{}을(를) 실행하지 못했습니다: {e}",
            "Could not run {}: {e}",
            launcher.label
        ))
    })?;
    let mut ignore = |_: Inbound<'_>| None;

    let init = agent
        .request(
            "initialize",
            json!({
                "protocolVersion": 1,
                // 파일·터미널 기능을 주지 않는다
                "clientCapabilities": {
                    "fs": { "readTextFile": false, "writeTextFile": false },
                    "terminal": false,
                },
                "clientInfo": {
                    "name": "erd-studio",
                    "title": "ERD Studio",
                    "version": env!("CARGO_PKG_VERSION"),
                },
            }),
            timeouts.startup,
            cancel,
            None,
            &mut ignore,
        )
        .map_err(rpc_error)?;
    let version = init.get("protocolVersion").and_then(Value::as_u64);
    if version != Some(1) {
        return Err(AppError::Agent(tr!(
            "지원하지 않는 ACP 버전입니다: {}",
            "Unsupported ACP version: {}",
            version.map_or(pick("없음", "none").to_string(), |v| v.to_string())
        )));
    }
    connected(agent_label(&init));

    let session = agent
        .request(
            "session/new",
            json!({ "cwd": workdir.to_string_lossy(), "mcpServers": [] }),
            timeouts.startup,
            cancel,
            None,
            &mut ignore,
        )
        .map_err(rpc_error)?;
    let session_id = session
        .get("sessionId")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            AppError::Agent(
                pick(
                    "에이전트가 세션 ID를 주지 않았습니다",
                    "The agent did not return a session ID",
                )
                .to_string(),
            )
        })?
        .to_string();
    Ok((agent, session_id))
}

/// 실행 방법을 찾고, 고른 Claude Code 계정(설정 폴더)을 붙인다
pub fn launcher_for(profile: Option<&str>) -> Result<Launcher, AppError> {
    let mut launcher = launcher::resolve().map_err(|e| {
        eprintln!("[acp] 실행 방법을 찾지 못함: {e}");
        AppError::AgentUnavailable(e)
    })?;
    if let Some(id) = profile {
        launcher.config_dir = match profiles::config_dir_for(id) {
            Some(None) => launcher::ConfigDir::Default,
            Some(Some(dir)) => launcher::ConfigDir::Dir(dir),
            None => {
                return Err(AppError::Agent(
                    pick("선택한 Claude Code 계정을 찾지 못했습니다. 계정 목록을 다시 확인하세요", "The selected Claude Code account was not found. Check the account list again")
                        .to_string(),
                ));
            }
        };
        eprintln!("[acp] 계정: {id}");
    }
    Ok(launcher)
}

/// 원문에 있는데 결과 문서에 없는 테이블 (대소문자 무시)
fn missing_tables(expected: &[String], document: &ErdDocument) -> Vec<String> {
    expected
        .iter()
        .filter(|name| {
            !document
                .tables
                .iter()
                .any(|t| t.name.to_lowercase() == name.to_lowercase())
        })
        .cloned()
        .collect()
}

/// 진행률 계산용 정보
#[derive(Clone, Copy)]
struct Turn {
    expected_tables: Option<u32>,
    attempt: u32,
}

/// 프롬프트 한 번을 보내고 답 텍스트를 모은다
fn run_turn(
    agent: &mut AgentProcess,
    session_id: &str,
    text: &str,
    turn: Turn,
    cancel: &CancelToken,
    timeout: Duration,
    progress: &mut dyn FnMut(AcpProgress),
) -> Result<String, AppError> {
    let mut reply = String::new();
    let mut overflow = false;
    let mut thinking_sent = false;
    let mut last_emit: Option<Instant> = None;
    // 에이전트가 쓰려던 도구 이름. 있으면 턴을 취소한다
    let mut tool_used: Option<String> = None;
    let stop_for_tool = |title: Option<&str>, tool_used: &mut Option<String>| {
        if tool_used.is_none() {
            let title = title.unwrap_or(pick("이름 없는 도구", "unnamed tool"));
            *tool_used = Some(title.chars().take(120).collect());
            cancel.cancel();
        }
    };

    let mut handler = |inbound: Inbound<'_>| -> Option<Reply> {
        match inbound {
            Inbound::Notification {
                method: "session/update",
                params,
            } => {
                if params.get("sessionId").and_then(Value::as_str) != Some(session_id) {
                    return None;
                }
                let update = params.get("update")?;
                match update.get("sessionUpdate").and_then(Value::as_str) {
                    Some("agent_message_chunk") => {
                        if let Some(chunk) = update.pointer("/content/text").and_then(Value::as_str)
                        {
                            if reply.len() + chunk.len() > MAX_REPLY_BYTES {
                                // 더 받아도 쓸 수 없으므로 바로 턴을 끝낸다
                                if !overflow {
                                    overflow = true;
                                    cancel.cancel();
                                }
                            } else {
                                reply.push_str(chunk);
                            }
                        }
                        if last_emit.is_none_or(|t| t.elapsed() >= PROGRESS_INTERVAL) {
                            last_emit = Some(Instant::now());
                            progress(AcpProgress::Receiving {
                                chars: reply.chars().count() as u32,
                                tables: estimate::emitted_tables(&reply),
                                expected_tables: turn.expected_tables,
                                attempt: turn.attempt,
                            });
                        }
                    }
                    Some("tool_call") => {
                        stop_for_tool(update.get("title").and_then(Value::as_str), &mut tool_used);
                    }
                    Some("agent_thought_chunk" | "plan") if !thinking_sent => {
                        thinking_sent = true;
                        progress(AcpProgress::Thinking);
                    }
                    _ => {}
                }
                None
            }
            Inbound::Request {
                method: "session/request_permission",
                params,
            } => {
                stop_for_tool(
                    params.pointer("/toolCall/title").and_then(Value::as_str),
                    &mut tool_used,
                );
                Some(Ok(permission_reply(params, cancel.is_cancelled())))
            }
            // fs/*, terminal/* 등은 기능을 알리지 않았으므로 "지원하지 않음"으로 답한다
            _ => None,
        }
    };

    let result = agent.request(
        "session/prompt",
        json!({ "sessionId": session_id, "prompt": [{ "type": "text", "text": text }] }),
        timeout,
        cancel,
        Some(("session/cancel", json!({ "sessionId": session_id }))),
        &mut handler,
    );
    if let Some(tool) = tool_used {
        return Err(AppError::Agent(tr!(
            "에이전트가 도구를 쓰려고 해서 가져오기를 중단했습니다 ({tool}). \
             입력 내용에 에이전트에게 보내는 지시문이 섞여 있지 않은지 확인하세요",
            "The agent tried to use a tool, so the import was stopped ({tool}). \
             Check that the input does not contain instructions aimed at the agent"
        )));
    }
    if overflow {
        return Err(AppError::AgentOutput(
            pick(
                "에이전트 응답이 너무 깁니다. 스크립트를 나눠서 가져오세요",
                "The agent's reply is too long. Split the script and import it in parts",
            )
            .to_string(),
        ));
    }
    if cancel.is_cancelled() {
        return Err(AppError::Cancelled);
    }
    let result = result.map_err(rpc_error)?;
    match result.get("stopReason").and_then(Value::as_str) {
        Some("end_turn") => Ok(reply),
        Some("max_tokens") => Err(AppError::AgentOutput(
            pick(
                "응답이 최대 길이를 넘어 중간에 잘렸습니다. 스크립트를 나눠서 가져오세요",
                "The reply went over the maximum length and was cut off. Split the script and import it in parts",
            )
            .to_string(),
        )),
        Some("cancelled") => Err(AppError::Cancelled),
        Some("refusal") => Err(AppError::Agent(
            pick("에이전트가 요청을 거절했습니다", "The agent refused the request").to_string(),
        )),
        Some("max_turn_requests") => Err(AppError::Agent(
            pick(
                "에이전트가 허용된 처리 단계 수를 넘었습니다",
                "The agent went over the allowed number of turns",
            )
            .to_string(),
        )),
        other => Err(AppError::Agent(tr!(
            "알 수 없는 종료 사유: {}",
            "Unknown stop reason: {}",
            other.unwrap_or(pick("없음", "none"))
        ))),
    }
}

/// 도구 사용(파일·셸·웹)은 모두 거절한다. "항상 거절"은 에이전트 설정 파일에
/// 기록될 수 있어 고르지 않는다. 한 번 거절할 선택지가 없으면 취소로 답한다
fn permission_reply(params: &Value, cancelled: bool) -> Value {
    let reject_once = params
        .get("options")
        .and_then(Value::as_array)
        .and_then(|options| {
            options
                .iter()
                .find(|o| o.get("kind").and_then(Value::as_str) == Some("reject_once"))
        })
        .and_then(|o| o.get("optionId"))
        .and_then(Value::as_str);
    match reject_once {
        Some(option_id) if !cancelled => {
            json!({ "outcome": { "outcome": "selected", "optionId": option_id } })
        }
        _ => json!({ "outcome": { "outcome": "cancelled" } }),
    }
}

enum Problem {
    Auth,
    Unparsable(String),
    Invalid(Vec<ValidationIssue>),
}

impl Problem {
    fn lines(&self) -> Vec<String> {
        match self {
            Problem::Auth => Vec::new(),
            Problem::Unparsable(message) => vec![message.clone()],
            Problem::Invalid(issues) => issues
                .iter()
                .map(|i| format!("{}: {}", i.path, i.message))
                .collect(),
        }
    }

    fn into_error(self) -> AppError {
        match self {
            Problem::Auth => AppError::AgentAuth,
            Problem::Unparsable(message) => AppError::AgentOutput(message),
            Problem::Invalid(issues) => AppError::Invalid(issues),
        }
    }
}

fn check_reply(reply: &str, existing: &[ExistingTable]) -> Result<ErdDocument, Problem> {
    let mut document = match prompt::parse_document(reply) {
        Ok(document) => document,
        // Claude Code는 로그인이 안 돼 있으면 오류를 답 텍스트로 돌려준다
        Err(_) if looks_like_auth_error(reply) => return Err(Problem::Auth),
        Err(message) => return Err(Problem::Unparsable(message)),
    };
    // 좌표·보기 설정·선 경로는 앱이 정한다
    document.layout.clear();
    document.view = None;
    document.notes.clear();
    for relationship in &mut document.relationships {
        relationship.route = None;
    }
    for table in &mut document.tables {
        table.width = None;
    }
    if document.tables.is_empty() {
        return Err(Problem::Unparsable(
            pick(
                "입력에서 테이블을 하나도 찾지 못했습니다",
                "No tables were found in the input",
            )
            .to_string(),
        ));
    }
    // 이미 있는 테이블을 참조하는 관계도 검증하도록, 그 테이블을 잠시 넣었다가 뺀다
    let own_tables = document.tables.len();
    document.tables.extend(stub_tables(existing, &document));
    let issues = validate(&document);
    if issues.is_empty() {
        normalize(&mut document);
        document.tables.truncate(own_tables);
        Ok(document)
    } else {
        Err(Problem::Invalid(issues))
    }
}

/// 결과에 없는 기존 테이블의 자리표시 (이름과 컬럼 이름만 쓴다)
fn stub_tables(existing: &[ExistingTable], document: &ErdDocument) -> Vec<Table> {
    existing
        .iter()
        .filter(|e| !e.name.trim().is_empty())
        .filter(|e| !document.tables.iter().any(|t| same_name(&t.name, &e.name)))
        .take(crate::validate::MAX_TABLES)
        .map(|e| Table {
            name: e.name.clone(),
            logical_name: None,
            comment: None,
            width: None,
            columns: e
                .columns
                .iter()
                .filter(|c| !c.trim().is_empty())
                .map(|c| Column {
                    name: c.clone(),
                    logical_name: None,
                    data_type: "INT".to_string(),
                    pk: false,
                    nullable: true,
                    unique: false,
                    auto_increment: false,
                    default: None,
                    comment: None,
                })
                .collect(),
            indexes: Vec::new(),
            options: None,
            color: None,
        })
        .collect()
}

fn looks_like_auth_error(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower.contains("/login") || lower.contains("invalid api key") || lower.contains("not logged in")
}

fn rpc_error(error: RpcError) -> AppError {
    match error {
        RpcError::Cancelled => AppError::Cancelled,
        RpcError::Remote { code: -32000, .. } => AppError::AgentAuth,
        RpcError::Remote { code, message } => {
            if looks_like_auth_error(&message) {
                AppError::AgentAuth
            } else {
                AppError::Agent(tr!("{message} (코드 {code})", "{message} (code {code})"))
            }
        }
        RpcError::Timeout { method } => AppError::Agent(tr!(
            "에이전트 응답 시간이 지났습니다 ({method})",
            "The agent did not respond in time ({method})"
        )),
        RpcError::Closed { stderr } => {
            if looks_like_auth_error(&stderr) {
                return AppError::AgentAuth;
            }
            let last = stderr
                .lines()
                .rev()
                .find(|l| !l.trim().is_empty())
                .map(|l| l.chars().take(300).collect::<String>());
            AppError::AgentUnavailable(match last {
                Some(line) => tr!(
                    "에이전트가 종료됐습니다: {}",
                    "The agent exited: {}",
                    line.trim()
                ),
                None => pick("에이전트가 종료됐습니다", "The agent exited").to_string(),
            })
        }
    }
}

fn agent_label(init: &Value) -> String {
    let info = init.get("agentInfo");
    let name = info
        .and_then(|i| i.get("title").or_else(|| i.get("name")))
        .and_then(Value::as_str)
        .unwrap_or(pick("ACP 에이전트", "ACP agent"));
    match info.and_then(|i| i.get("version")).and_then(Value::as_str) {
        Some(version) => format!("{name} {version}"),
        None => name.to_string(),
    }
}

/// "shop.sql" → "shop", "a.schema.json" → "a.schema"
fn document_name(source_name: &str) -> String {
    Path::new(source_name)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| source_name.to_string())
}

/// 에이전트 작업 폴더: 매번 새로 만든 빈 폴더. 끝나면 지운다
struct WorkDir(PathBuf);

impl WorkDir {
    fn create() -> std::io::Result<Self> {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "erd-studio-acp-{}-{nanos:x}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        // 이미 있는 폴더는 쓰지 않는다 (create_dir는 있으면 실패한다)
        std::fs::create_dir(&dir)?;
        // macOS의 /var → /private/var 처럼 실제 경로를 넘긴다 (Windows는 \\?\ 접두어 때문에 그대로)
        #[cfg(not(windows))]
        let dir = dir.canonicalize()?;
        Ok(Self(dir))
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for WorkDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FAKE_AGENT: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/src/acp/testdata/fake_agent.mjs"
    );

    /// 실제 Claude 대신 ACP 규약만 흉내 내는 가짜 에이전트(Node 스크립트)를 띄운다
    fn fake_launcher(mode: &str) -> Option<Launcher> {
        let path_env = std::env::var_os("PATH").unwrap_or_default();
        let Some(node) = launcher::find_program("node", &path_env) else {
            eprintln!("node가 없어 ACP 통합 테스트를 건너뜁니다");
            return None;
        };
        Some(Launcher {
            program: node,
            args: vec![FAKE_AGENT.to_string()],
            path_env,
            env: vec![("FAKE_ACP_MODE".to_string(), mode.to_string())],
            label: format!("fake-agent ({mode})"),
            config_dir: launcher::ConfigDir::Inherit,
        })
    }

    #[test]
    fn accepts_relationships_to_existing_tables_and_leaves_them_out() {
        let reply = r#"```json
{"format":"erd-schema","version":1,"dialect":"mysql","tables":[{"name":"coupon","columns":[{"name":"coupon_id","type":"BIGINT","pk":true,"nullable":false},{"name":"member_id","type":"BIGINT","nullable":false}]}],"relationships":[{"from":{"table":"coupon","columns":["member_id"]},"to":{"table":"MEMBER","columns":["MEMBER_ID"]},"cardinality":"many-to-one","optionality":{"from":"mandatory","to":"optional"}}]}
```"#;
        // 기존 테이블을 모르면 관계가 없는 테이블을 가리켜 검증에 걸린다
        assert!(matches!(check_reply(reply, &[]), Err(Problem::Invalid(_))));

        let existing = [ExistingTable {
            name: "member".into(),
            columns: vec!["member_id".into(), "email".into()],
        }];
        let Ok(doc) = check_reply(reply, &existing) else {
            panic!("기존 테이블을 참조하는 관계는 통과해야 한다");
        };
        assert_eq!(doc.tables.len(), 1, "자리표시 테이블은 결과에서 뺀다");
        assert_eq!(
            doc.relationships[0].to.table, "member",
            "이름은 기존 테이블에 맞춘다"
        );
        assert_eq!(
            doc.relationships[0].to.columns,
            vec!["member_id".to_string()]
        );
    }

    fn sql_request() -> ImportRequest {
        ImportRequest {
            kind: SourceKind::Sql,
            text: "CREATE TABLE team (id INT PRIMARY KEY);".to_string(),
            source_name: Some("league.sql".to_string()),
            existing_tables: Vec::new(),
            profile: None,
        }
    }

    fn quick() -> Timeouts {
        Timeouts {
            startup: Duration::from_secs(20),
            prompt: Duration::from_secs(20),
        }
    }

    fn run(mode: &str) -> Option<(Result<ImportOutcome, AppError>, Vec<AcpProgress>)> {
        let launcher = fake_launcher(mode)?;
        let mut events = Vec::new();
        let result = run_import(
            &launcher,
            &sql_request(),
            &CancelToken::default(),
            quick(),
            &mut |p| events.push(p),
        );
        Some((result, events))
    }

    #[test]
    fn converts_through_the_agent_without_file_access() {
        let Some((result, events)) = run("ok") else {
            return;
        };
        let outcome = result.expect("conversion should succeed");
        assert!(outcome.missing_tables.is_empty());
        let doc = outcome.document;
        assert_eq!(doc.name.as_deref(), Some("league"));
        assert_eq!(doc.tables.len(), 2);
        assert_eq!(doc.relationships.len(), 1);
        assert!(doc.layout.is_empty(), "agent coordinates are dropped");
        assert!(
            doc.relationships.iter().all(|r| r.route.is_none()),
            "agent edge routes are dropped"
        );
        assert!(events.contains(&AcpProgress::Connected {
            agent: "Fake Agent 1.2.3".to_string()
        }));
        assert!(events.contains(&AcpProgress::Thinking));
        assert!(events.iter().any(|e| matches!(
            e,
            AcpProgress::Receiving {
                expected_tables: Some(1),
                attempt: 0,
                ..
            }
        )));
    }

    #[test]
    fn stops_as_soon_as_the_agent_tries_a_tool() {
        let Some((result, _)) = run("tool") else {
            return;
        };
        match result {
            Err(AppError::Agent(message)) => {
                assert!(message.contains("Read ~/.ssh/id_rsa"), "{message}");
            }
            other => panic!("tool use must abort the import: {other:?}"),
        }
    }

    #[test]
    fn asks_once_more_when_the_first_answer_is_invalid() {
        let Some((result, events)) = run("repair") else {
            return;
        };
        assert_eq!(
            result
                .expect("second answer is valid")
                .document
                .tables
                .len(),
            2
        );
        assert!(events.contains(&AcpProgress::Retrying { problems: 1 }));
    }

    #[test]
    fn asks_again_for_missing_tables_then_reports_them() {
        let Some(launcher) = fake_launcher("partial") else {
            return;
        };
        let request = ImportRequest {
            kind: SourceKind::Sql,
            text:
                "CREATE TABLE team (id INT PRIMARY KEY);\nCREATE TABLE coach (id INT PRIMARY KEY);"
                    .to_string(),
            source_name: None,
            existing_tables: Vec::new(),
            profile: None,
        };
        let mut events = Vec::new();
        let outcome = run_import(
            &launcher,
            &request,
            &CancelToken::default(),
            quick(),
            &mut |p| events.push(p),
        )
        .expect("a partial result is still returned");
        assert_eq!(outcome.missing_tables, vec!["coach".to_string()]);
        assert_eq!(outcome.document.tables.len(), 2);
        assert!(events.contains(&AcpProgress::Retrying { problems: 1 }));
    }

    #[test]
    fn gives_up_after_one_repair() {
        let Some((result, _)) = run("garbage") else {
            return;
        };
        assert!(matches!(result, Err(AppError::AgentOutput(_))));
    }

    #[test]
    fn reports_missing_login() {
        let Some((result, _)) = run("auth") else {
            return;
        };
        assert!(matches!(result, Err(AppError::AgentAuth)));
        let Some((result, _)) = run("login-text") else {
            return;
        };
        assert!(matches!(result, Err(AppError::AgentAuth)));
    }

    #[test]
    fn reports_agent_crash_with_stderr() {
        let Some((result, _)) = run("crash") else {
            return;
        };
        match result {
            Err(AppError::AgentUnavailable(message)) => {
                assert!(message.contains("boom"), "{message}")
            }
            other => panic!("expected crash error, got {other:?}"),
        }
    }

    #[test]
    fn cancels_a_running_prompt() {
        let Some(launcher) = fake_launcher("hang") else {
            return;
        };
        let cancel = CancelToken::default();
        let trigger = cancel.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(800));
            trigger.cancel();
        });
        let started = Instant::now();
        let result = run_import(&launcher, &sql_request(), &cancel, quick(), &mut |_| {});
        assert!(matches!(result, Err(AppError::Cancelled)), "{result:?}");
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn rejects_empty_and_oversized_sources_before_starting() {
        assert!(matches!(check_source("  \n"), Err(AppError::EmptySource)));
        let big = "x".repeat(MAX_AGENT_SOURCE_BYTES as usize + 1);
        assert!(matches!(
            check_source(&big),
            Err(AppError::FileTooLarge { .. })
        ));
    }

    #[test]
    fn permission_requests_are_rejected_once_or_cancelled() {
        let params = json!({ "options": [
            { "optionId": "a", "kind": "allow_once", "name": "Allow" },
            { "optionId": "r", "kind": "reject_once", "name": "Reject" },
            { "optionId": "ra", "kind": "reject_always", "name": "Always reject" },
        ]});
        assert_eq!(
            permission_reply(&params, false),
            json!({ "outcome": { "outcome": "selected", "optionId": "r" } })
        );
        assert_eq!(
            permission_reply(&params, true),
            json!({ "outcome": { "outcome": "cancelled" } })
        );
        let only_allow =
            json!({ "options": [{ "optionId": "a", "kind": "allow_once", "name": "Allow" }] });
        assert_eq!(
            permission_reply(&only_allow, false),
            json!({ "outcome": { "outcome": "cancelled" } })
        );
    }

    #[test]
    fn state_allows_one_import_at_a_time() {
        let state = AcpState::default();
        assert!(!state.cancel());
        let guard = state.begin().unwrap();
        assert!(matches!(state.begin(), Err(AppError::Busy)));
        assert!(state.cancel());
        assert!(guard.token.is_cancelled());
        drop(guard);
        assert!(state.begin().is_ok());
    }
}
