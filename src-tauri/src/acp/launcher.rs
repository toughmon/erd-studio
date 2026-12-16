//! ACP 에이전트(Claude Code 어댑터) 실행 방법 찾기.
//!
//! 실행 명령은 Rust에 고정한다. 화면(WebView)은 명령·인자·환경 변수를 넘길 수 없다.
//! 1. `claude-agent-acp`가 PATH에 있으면 그대로 실행한다 (여러 PC에 배포할 때 권장).
//! 2. 없으면 `npx`로 버전을 고정한 어댑터 패키지를 실행한다 (처음 한 번 npm에서 내려받는다).

use crate::i18n::pick;
use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Claude Code용 ACP 어댑터 (Apache-2.0). 올릴 때는 변경 내역을 확인하고 버전을 바꾼다
pub const ADAPTER_PACKAGE: &str = "@agentclientprotocol/claude-agent-acp";
pub const ADAPTER_VERSION: &str = "0.113.0";
const ADAPTER_BIN: &str = "claude-agent-acp";

#[derive(Debug, Clone)]
pub struct Launcher {
    pub program: PathBuf,
    pub args: Vec<String>,
    /// 에이전트 프로세스의 PATH. macOS 앱은 셸 PATH를 물려받지 못해 따로 만든다
    pub path_env: OsString,
    pub env: Vec<(String, String)>,
    /// 화면에 보여 줄 실행 방법
    pub label: String,
    /// 쓸 Claude Code 설정 폴더 (계정)
    pub config_dir: ConfigDir,
}

/// 에이전트의 `CLAUDE_CONFIG_DIR`
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum ConfigDir {
    /// 앱이 받은 환경 그대로
    #[default]
    Inherit,
    /// 기본 설정 (`~/.claude`): 물려받은 `CLAUDE_CONFIG_DIR`도 지운다
    Default,
    /// 이 폴더의 설정
    Dir(PathBuf),
}

pub fn resolve() -> Result<Launcher, String> {
    let path_env = agent_path_env().clone();
    // 어댑터가 ACP v2(실험)를 고르지 않도록 v1으로 고정한다
    let env = vec![("CLAUDE_AGENT_ACP_PROTOCOL".to_string(), "v1".to_string())];

    if let Some(program) = find_program(ADAPTER_BIN, &path_env) {
        return Ok(Launcher {
            program,
            args: Vec::new(),
            path_env,
            env,
            label: ADAPTER_BIN.to_string(),
            config_dir: ConfigDir::Inherit,
        });
    }
    if let Some(program) = find_program("npx", &path_env) {
        let spec = format!("{ADAPTER_PACKAGE}@{ADAPTER_VERSION}");
        return Ok(Launcher {
            program,
            args: vec!["--yes".to_string(), spec.clone()],
            path_env,
            env,
            label: format!("npx {spec}"),
            config_dir: ConfigDir::Inherit,
        });
    }
    Err(pick(
        "Node.js(npx)를 찾지 못했습니다. Node.js 22 이상과 Claude Code를 설치하세요",
        "Node.js (npx) was not found. Install Node.js 22 or later and Claude Code",
    )
    .to_string())
}

/// PATH의 디렉터리에서만 찾는다 (현재 디렉터리는 보지 않는다)
pub fn find_program(name: &str, path_env: &OsString) -> Option<PathBuf> {
    let names: Vec<String> = if cfg!(windows) {
        ["exe", "cmd", "bat"]
            .iter()
            .map(|ext| format!("{name}.{ext}"))
            .collect()
    } else {
        vec![name.to_string()]
    };
    std::env::split_paths(path_env)
        .filter(|dir| dir.is_absolute())
        .flat_map(|dir| names.iter().map(move |n| dir.join(n)))
        .find(|candidate| is_executable(candidate))
}

#[cfg(unix)]
fn is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata()
        .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

#[cfg(not(unix))]
fn is_executable(path: &Path) -> bool {
    path.is_file()
}

fn agent_path_env() -> &'static OsString {
    static PATH_ENV: OnceLock<OsString> = OnceLock::new();
    PATH_ENV.get_or_init(build_path_env)
}

/// 로그인 셸 PATH + 앱 PATH + 흔한 설치 위치를 합친다
fn build_path_env() -> OsString {
    let mut dirs: Vec<PathBuf> = Vec::new();
    #[cfg(unix)]
    if let Some(path) = login_shell_path() {
        dirs.extend(std::env::split_paths(&path));
    }
    if let Some(path) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path));
    }
    dirs.extend(common_dirs());

    let mut unique: Vec<PathBuf> = Vec::new();
    for dir in dirs {
        if dir.is_absolute() && !unique.contains(&dir) {
            unique.push(dir);
        }
    }
    std::env::join_paths(unique).unwrap_or_default()
}

fn common_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if cfg!(windows) {
        for (var, sub) in [("APPDATA", "npm"), ("ProgramFiles", "nodejs")] {
            if let Some(base) = std::env::var_os(var) {
                dirs.push(PathBuf::from(base).join(sub));
            }
        }
    } else {
        if let Some(home) = std::env::var_os("HOME") {
            let home = PathBuf::from(home);
            for sub in [".local/bin", ".volta/bin", ".npm-global/bin", ".bun/bin"] {
                dirs.push(home.join(sub));
            }
        }
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
    }
    dirs
}

/// macOS에서 Finder로 연 앱은 셸 설정(nvm, Homebrew 등)의 PATH를 모른다.
/// 사용자의 로그인 셸에 PATH만 물어본다. 5초 안에 답이 없으면 포기한다.
#[cfg(unix)]
fn login_shell_path() -> Option<OsString> {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    const MARKER: &str = "__ERD_STUDIO_PATH__=";
    let shell = std::env::var_os("SHELL")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| OsString::from("/bin/zsh"));
    use std::os::unix::process::CommandExt;

    let mut child = Command::new(shell)
        .args([
            "-i",
            "-l",
            "-c",
            "printf '\\n__ERD_STUDIO_PATH__=%s\\n' \"$PATH\"",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        // 셸 설정이 띄운 백그라운드 프로세스까지 한 번에 정리하려고 별도 그룹으로 띄운다
        .process_group(0)
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut out = String::new();
        let _ = stdout.read_to_string(&mut out);
        let _ = tx.send(out);
    });

    // 셸 설정이 띄운 프로세스가 출력 파이프를 물고 있으면 셸이 끝나도 EOF가 안 온다.
    // 그래서 읽기도 같은 마감 시간 안에서만 기다린다
    let deadline = Instant::now() + Duration::from_secs(5);
    let out = loop {
        if let Ok(out) = rx.try_recv() {
            break Some(out);
        }
        if Instant::now() >= deadline {
            break None;
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    super::rpc::kill_group(child.id());
    let _ = child.kill();
    let _ = child.wait();
    let out = out?;
    out.lines()
        .find_map(|line| line.strip_prefix(MARKER))
        .map(|p| OsString::from(p.trim()))
        .filter(|p| !p.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_programs_only_in_absolute_path_dirs() {
        let dir = std::env::temp_dir().join(format!("erd-studio-launcher-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = if cfg!(windows) {
            "fake-tool.cmd"
        } else {
            "fake-tool"
        };
        let file = dir.join(name);
        std::fs::write(&file, "").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        }

        let path_env = std::env::join_paths([PathBuf::from("relative"), dir.clone()]).unwrap();
        assert_eq!(find_program("fake-tool", &path_env), Some(file));
        assert_eq!(find_program("missing-tool", &path_env), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn skips_files_without_execute_permission() {
        let dir = std::env::temp_dir().join(format!("erd-studio-noexec-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("plain"), "").unwrap();
        let path_env = std::env::join_paths([dir.clone()]).unwrap();
        assert_eq!(find_program("plain", &path_env), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
