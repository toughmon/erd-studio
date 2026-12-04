//! 가져오기에 쓸 Claude Code 계정(설정 폴더) 찾기.
//!
//! Claude Code는 `CLAUDE_CONFIG_DIR`마다 로그인을 따로 갖는다. 이 Mac에 있는 설정 폴더를 찾아
//! 로그인된 계정과 함께 보여 주고, 고른 폴더로 에이전트를 실행한다.
//! 화면은 여기서 만든 id만 넘길 수 있다 (임의 경로를 환경 변수로 넘기지 못하게).

use crate::i18n::pick;
use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;
use ts_rs::TS;

pub const DEFAULT_ID: &str = "default";

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AgentProfile {
    pub id: String,
    /// 어디서 온 설정인지: "기본", "Orca", 폴더 이름
    pub source: String,
    /// 로그인된 계정 이메일 (모르면 없음)
    pub email: Option<String>,
    pub organization: Option<String>,
}

/// 찾은 프로필과 설정 폴더 (기본은 `None`: `CLAUDE_CONFIG_DIR` 없이 실행)
#[derive(Debug, Clone)]
pub struct FoundProfile {
    pub profile: AgentProfile,
    pub config_dir: Option<PathBuf>,
}

pub fn list() -> Vec<FoundProfile> {
    // 윈도우에는 HOME이 보통 없고 USERPROFILE에 홈 폴더가 있다
    let Some(home) = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
    else {
        return Vec::new();
    };
    list_in(&home)
}

/// id로 설정 폴더를 찾는다. 없는 id면 `None`, 기본이면 `Some(None)`
pub fn config_dir_for(id: &str) -> Option<Option<PathBuf>> {
    list()
        .into_iter()
        .find(|p| p.profile.id == id)
        .map(|p| p.config_dir)
}

fn list_in(home: &Path) -> Vec<FoundProfile> {
    let mut found = Vec::new();

    // 기본: ~/.claude.json + ~/.claude
    let (email, organization) = account(&home.join(".claude.json"));
    found.push(FoundProfile {
        profile: AgentProfile {
            id: DEFAULT_ID.to_string(),
            source: pick("기본", "default").to_string(),
            email,
            organization,
        },
        config_dir: None,
    });

    // ~/.claude-<이름> (CLAUDE_CONFIG_DIR로 나눠 쓰는 흔한 방식)
    for dir in sorted_dirs(home) {
        let Some(name) = dir.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if let Some(suffix) = name.strip_prefix(".claude-") {
            push_logged_in(&mut found, &format!("home:{suffix}"), name, dir.clone());
        }
    }

    // Orca 프로필: ~/Library/Application Support/orca/claude-profiles/<id>/home
    let orca = home.join("Library/Application Support/orca/claude-profiles");
    for dir in sorted_dirs(&orca) {
        let Some(name) = dir.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        push_logged_in(
            &mut found,
            &format!("orca:{name}"),
            "Orca",
            dir.join("home"),
        );
    }
    found
}

/// 로그인된 설정 폴더만 넣는다 (로그인 안 된 폴더는 골라도 쓸 수 없다)
fn push_logged_in(found: &mut Vec<FoundProfile>, id: &str, source: &str, dir: PathBuf) {
    let (email, organization) = account(&dir.join(".claude.json"));
    if email.is_none() {
        return;
    }
    found.push(FoundProfile {
        profile: AgentProfile {
            id: id.to_string(),
            source: source.to_string(),
            email,
            organization,
        },
        config_dir: Some(dir),
    });
}

fn sorted_dirs(parent: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(parent) else {
        return Vec::new();
    };
    let mut dirs: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    dirs.sort();
    dirs
}

/// `.claude.json`의 로그인 계정 (이메일, 조직). 다른 내용은 읽어 두지 않는다
fn account(path: &Path) -> (Option<String>, Option<String>) {
    let Ok(file) = File::open(path) else {
        return (None, None);
    };
    let Ok(json) = serde_json::from_reader::<_, Value>(BufReader::new(file)) else {
        return (None, None);
    };
    let field = |key: &str| {
        json.get("oauthAccount")
            .and_then(|a| a.get(key))
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    (field("emailAddress"), field("organizationName"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_account(dir: &Path, email: &str) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(
            dir.join(".claude.json"),
            format!(
                r#"{{"projects":{{}},"oauthAccount":{{"emailAddress":"{email}","organizationName":"org"}}}}"#
            ),
        )
        .unwrap();
    }

    #[test]
    fn finds_default_named_and_orca_profiles_that_are_logged_in() {
        let home = std::env::temp_dir().join(format!("erd-profiles-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        write_account(&home, "work@example.com");
        write_account(&home.join(".claude-personal"), "me@example.com");
        std::fs::create_dir_all(home.join(".claude-empty")).unwrap(); // 로그인 안 됨
        let orca = home.join("Library/Application Support/orca/claude-profiles");
        write_account(&orca.join("p1/home"), "orca@example.com");

        let found = list_in(&home);
        let ids: Vec<&str> = found.iter().map(|f| f.profile.id.as_str()).collect();
        assert_eq!(ids, vec!["default", "home:personal", "orca:p1"]);
        assert_eq!(found[0].profile.email.as_deref(), Some("work@example.com"));
        assert_eq!(found[0].config_dir, None);
        assert_eq!(found[1].config_dir, Some(home.join(".claude-personal")));
        assert_eq!(found[2].profile.source, "Orca");
        assert_eq!(found[2].config_dir, Some(orca.join("p1/home")));
        let _ = std::fs::remove_dir_all(&home);
    }
}
