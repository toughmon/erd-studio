use serde::ser::SerializeStruct;

use crate::validate::ValidationIssue;

/// 화면으로 돌려주는 오류. 직렬화하면 `{ code, message, issues }` 형태가 된다.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("파일이 너무 큽니다 ({size} bytes, 최대 {limit} bytes)")]
    FileTooLarge { size: u64, limit: u64 },

    #[error("지원하지 않는 파일 형식입니다: {0}")]
    UnsupportedExtension(String),

    #[error("파일을 읽거나 쓸 수 없습니다: {0}")]
    Io(#[from] std::io::Error),

    #[error("ERD 문서 형식이 아닙니다: {0}")]
    InvalidJson(String),

    #[error("문서에 문제가 {}건 있습니다", .0.len())]
    Invalid(Vec<ValidationIssue>),

    #[error("파일 대화상자를 열 수 없습니다: {0}")]
    Dialog(String),

    #[error("변환할 내용이 없습니다")]
    EmptySource,

    #[error("이미 가져오기가 진행 중입니다")]
    Busy,

    #[error("가져오기를 취소했습니다")]
    Cancelled,

    #[error("Claude Code 연동을 시작할 수 없습니다: {0}")]
    AgentUnavailable(String),

    #[error(
        "Claude Code 로그인이 필요합니다. 터미널에서 claude를 실행해 로그인한 뒤 다시 시도하세요"
    )]
    AgentAuth,

    #[error("Claude Code 연동 중 오류가 났습니다: {0}")]
    Agent(String),

    #[error("변환 결과를 쓸 수 없습니다: {0}")]
    AgentOutput(String),

    #[error("에이전트가 아직 이전 요청을 처리하고 있습니다")]
    AgentBusy,

    #[error(
        "에이전트가 도구를 쓰려고 해서 중단하고 이번 변경을 되돌렸습니다 ({0}). 요청이나 문서 내용에 에이전트에게 보내는 지시문이 섞여 있지 않은지 확인하세요"
    )]
    AgentTool(String),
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
