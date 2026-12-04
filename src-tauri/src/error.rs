use serde::ser::SerializeStruct;

use crate::validate::ValidationIssue;

/// 화면으로 돌려주는 오류. 직렬화하면 `{ code, message, issues }` 형태가 된다.
/// 문구(`Display`)는 화면 언어를 따른다.
#[derive(Debug)]
pub enum AppError {
    FileTooLarge { size: u64, limit: u64 },
    UnsupportedExtension(String),
    Io(std::io::Error),
    InvalidJson(String),
    Invalid(Vec<ValidationIssue>),
    Dialog(String),
    EmptySource,
    Busy,
    Cancelled,
    AgentUnavailable(String),
    AgentAuth,
    Agent(String),
    AgentOutput(String),
    AgentBusy,
    AgentTool(String),
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let message = match self {
            AppError::FileTooLarge { size, limit } => tr!(
                "파일이 너무 큽니다 ({size} bytes, 최대 {limit} bytes)",
                "The file is too large ({size} bytes, limit {limit} bytes)"
            ),
            AppError::UnsupportedExtension(ext) => tr!(
                "지원하지 않는 파일 형식입니다: {ext}",
                "Unsupported file type: {ext}"
            ),
            AppError::Io(e) => tr!(
                "파일을 읽거나 쓸 수 없습니다: {e}",
                "Cannot read or write the file: {e}"
            ),
            AppError::InvalidJson(e) => {
                tr!("ERD 문서 형식이 아닙니다: {e}", "Not an ERD document: {e}")
            }
            AppError::Invalid(issues) if crate::i18n::english() => format!(
                "The document has {}",
                crate::i18n::count(issues.len(), "problem")
            ),
            AppError::Invalid(issues) => format!("문서에 문제가 {}건 있습니다", issues.len()),
            AppError::Dialog(e) => tr!(
                "파일 대화상자를 열 수 없습니다: {e}",
                "Cannot open the file dialog: {e}"
            ),
            AppError::EmptySource => tr!("변환할 내용이 없습니다", "There is nothing to convert"),
            AppError::Busy => tr!(
                "이미 가져오기가 진행 중입니다",
                "An import is already running"
            ),
            AppError::Cancelled => tr!("가져오기를 취소했습니다", "The import was cancelled"),
            AppError::AgentUnavailable(e) => tr!(
                "Claude Code 연동을 시작할 수 없습니다: {e}",
                "Cannot start Claude Code: {e}"
            ),
            AppError::AgentAuth => tr!(
                "Claude Code 로그인이 필요합니다. 터미널에서 claude를 실행해 로그인한 뒤 다시 시도하세요",
                "Claude Code needs you to log in. Run claude in a terminal, log in, and try again"
            ),
            AppError::Agent(e) => tr!(
                "Claude Code 연동 중 오류가 났습니다: {e}",
                "Claude Code reported an error: {e}"
            ),
            AppError::AgentOutput(e) => tr!(
                "변환 결과를 쓸 수 없습니다: {e}",
                "The result cannot be used: {e}"
            ),
            AppError::AgentBusy => tr!(
                "에이전트가 아직 이전 요청을 처리하고 있습니다",
                "The agent is still working on the previous request"
            ),
            AppError::AgentTool(tool) => tr!(
                "에이전트가 도구를 쓰려고 해서 중단하고 이번 변경을 되돌렸습니다 ({tool}). 요청이나 문서 내용에 에이전트에게 보내는 지시문이 섞여 있지 않은지 확인하세요",
                "The agent tried to use a tool, so it was stopped and this change was undone ({tool}). Check that the request or the document does not contain instructions aimed at the agent"
            ),
        };
        f.write_str(&message)
    }
}

impl std::error::Error for AppError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            AppError::Io(e) => Some(e),
            _ => None,
        }
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::Io(e)
    }
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            AppError::FileTooLarge { .. } => "file_too_large",
            AppError::UnsupportedExtension(_) => "unsupported_extension",
            AppError::Io(_) => "io",
            AppError::InvalidJson(_) => "invalid_json",
            AppError::Invalid(_) => "invalid_document",
            AppError::Dialog(_) => "dialog",
            AppError::EmptySource => "empty_source",
            AppError::Busy => "busy",
            AppError::Cancelled => "cancelled",
            AppError::AgentUnavailable(_) => "agent_unavailable",
            AppError::AgentAuth => "agent_auth",
            AppError::Agent(_) => "agent",
            AppError::AgentOutput(_) => "agent_output",
            AppError::AgentBusy => "agent_busy",
            AppError::AgentTool(_) => "agent_tool",
        }
    }
}

impl serde::Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut state = serializer.serialize_struct("AppError", 3)?;
        state.serialize_field("code", self.code())?;
        state.serialize_field("message", &self.to_string())?;
        let issues: &[ValidationIssue] = match self {
            AppError::Invalid(issues) => issues,
            _ => &[],
        };
        state.serialize_field("issues", issues)?;
        state.end()
    }
}
