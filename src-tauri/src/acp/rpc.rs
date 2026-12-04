//! ACP 에이전트와의 연결: 에이전트 프로세스의 stdin/stdout으로 JSON-RPC 2.0 메시지를
//! 한 줄에 하나씩 주고받는다.

use crate::i18n::pick;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::CancelToken;
use super::launcher::{ConfigDir, Launcher};

/// 한 줄(메시지 하나) 상한. 넘으면 연결을 끊는다
const MAX_LINE_BYTES: usize = 32 * 1024 * 1024;
const STDERR_TAIL_BYTES: usize = 4096;
const POLL: Duration = Duration::from_millis(100);
/// 취소 알림 후 에이전트가 턴을 끝내길 기다리는 시간
const CANCEL_GRACE: Duration = Duration::from_secs(5);

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug)]
pub enum RpcError {
    /// 에이전트가 종료됐거나 파이프가 닫혔다. stderr 끝부분을 함께 담는다
    Closed {
        stderr: String,
    },
    Timeout {
        method: String,
    },
    Cancelled,
    /// 에이전트가 JSON-RPC 오류로 답했다
    Remote {
        code: i64,
        message: String,
    },
}

/// 응답을 기다리는 동안 에이전트가 보낸 메시지
pub enum Inbound<'a> {
    Notification { method: &'a str, params: &'a Value },
    Request { method: &'a str, params: &'a Value },
}

/// 에이전트 요청에 대한 답. `Err`는 JSON-RPC 오류 (code, message)
pub type Reply = Result<Value, (i64, String)>;

enum Incoming {
    Message(Value),
    Closed,
}

pub struct AgentProcess {
    child: Child,
    stdin: Option<ChildStdin>,
    incoming: Receiver<Incoming>,
    next_id: u64,
    stderr_tail: Arc<Mutex<String>>,
}

impl AgentProcess {
    pub fn spawn(launcher: &Launcher, cwd: &Path) -> io::Result<Self> {
        let mut command = Command::new(&launcher.program);
        command
            .args(&launcher.args)
            .current_dir(cwd)
            .env("PATH", &launcher.path_env)
            .envs(launcher.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        match &launcher.config_dir {
            ConfigDir::Inherit => {}
            ConfigDir::Default => {
                command.env_remove("CLAUDE_CONFIG_DIR");
            }
            ConfigDir::Dir(dir) => {
                command.env("CLAUDE_CONFIG_DIR", dir);
            }
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // 종료할 때 npx → node → claude 로 이어지는 자식 프로세스까지 한 번에 정리한다
            command.process_group(0);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = command.spawn()?;
        track(child.id());
        let stdin = child.stdin.take();
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| io::Error::other(pick("stdout 없음", "no stdout")))?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| io::Error::other(pick("stderr 없음", "no stderr")))?;

        let (tx, incoming) = mpsc::channel();
        thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = Vec::new();
            while let Ok(n) = read_line_limited(&mut reader, &mut line, MAX_LINE_BYTES) {
                if n == 0 {
                    break;
                }
                // 에이전트가 stdout에 로그를 섞어도 JSON이 아닌 줄은 무시한다
                if let Ok(value) = serde_json::from_slice::<Value>(&line)
                    && tx.send(Incoming::Message(value)).is_err()
                {
                    return;
                }
            }
            let _ = tx.send(Incoming::Closed);
        });

        let stderr_tail = Arc::new(Mutex::new(String::new()));
        let tail = Arc::clone(&stderr_tail);
        thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut chunk = [0u8; 4096];
            while let Ok(n) = reader.read(&mut chunk) {
                if n == 0 {
                    break;
                }
                if let Ok(mut t) = tail.lock() {
                    t.push_str(&String::from_utf8_lossy(&chunk[..n]));
                    if t.len() > STDERR_TAIL_BYTES * 2 {
                        let mut cut = t.len() - STDERR_TAIL_BYTES;
                        while !t.is_char_boundary(cut) {
                            cut += 1;
                        }
                        t.drain(..cut);
                    }
                }
            }
        });

        Ok(Self {
            child,
            stdin,
            incoming,
            next_id: 0,
            stderr_tail,
        })
    }

    pub fn notify(&mut self, method: &str, params: Value) -> Result<(), RpcError> {
        self.send(&json!({ "jsonrpc": "2.0", "method": method, "params": params }))
    }

    /// 요청을 보내고 응답을 기다린다. 기다리는 동안 들어온 알림·요청은 `handler`가 처리한다.
    /// 취소되면 `on_cancel` 알림(예: session/cancel)을 보내고 잠시 응답을 더 기다린다.
    pub fn request(
        &mut self,
        method: &str,
        params: Value,
        timeout: Duration,
        cancel: &CancelToken,
        on_cancel: Option<(&str, Value)>,
        handler: &mut dyn FnMut(Inbound<'_>) -> Option<Reply>,
    ) -> Result<Value, RpcError> {
        self.next_id += 1;
        let id = self.next_id;
        self.send(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))?;

        let mut deadline = Instant::now() + timeout;
        let mut cancel_sent = false;
        loop {
            if cancel.is_cancelled() && !cancel_sent {
                cancel_sent = true;
                match &on_cancel {
                    Some((cancel_method, cancel_params)) => {
                        let _ = self.notify(cancel_method, cancel_params.clone());
                        deadline = Instant::now() + CANCEL_GRACE;
                    }
                    None => return Err(RpcError::Cancelled),
                }
            }
            let now = Instant::now();
            if now >= deadline {
                return Err(if cancel_sent {
                    RpcError::Cancelled
                } else {
                    RpcError::Timeout {
                        method: method.to_string(),
                    }
                });
            }

            let msg = match self.incoming.recv_timeout((deadline - now).min(POLL)) {
                Ok(Incoming::Message(msg)) => msg,
                Err(RecvTimeoutError::Timeout) => continue,
                Ok(Incoming::Closed) | Err(RecvTimeoutError::Disconnected) => {
                    // stderr 스레드가 마지막 출력을 모을 시간을 조금 준다
                    thread::sleep(Duration::from_millis(100));
                    return Err(self.closed_error());
                }
            };

            let msg_method = msg.get("method").and_then(Value::as_str);
            let params = msg.get("params").unwrap_or(&Value::Null);
            match (msg_method, msg.get("id")) {
                (Some(m), Some(request_id)) => {
                    let reply = handler(Inbound::Request { method: m, params })
                        .unwrap_or_else(|| Err((-32601, format!("지원하지 않는 메서드: {m}"))));
                    let response = match reply {
                        Ok(result) => {
                            json!({ "jsonrpc": "2.0", "id": request_id, "result": result })
                        }
                        Err((code, message)) => json!({
                            "jsonrpc": "2.0",
                            "id": request_id,
                            "error": { "code": code, "message": message },
                        }),
                    };
                    self.send(&response)?;
                }
                (Some(m), None) => {
                    handler(Inbound::Notification { method: m, params });
                }
                (None, Some(response_id)) if response_id.as_u64() == Some(id) => {
                    if let Some(error) = msg.get("error") {
                        return Err(RpcError::Remote {
                            code: error.get("code").and_then(Value::as_i64).unwrap_or(-32603),
                            message: error
                                .get("message")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string(),
                        });
                    }
                    return Ok(msg.get("result").cloned().unwrap_or(Value::Null));
                }
                // 이미 포기한 요청의 응답 등은 버린다
                _ => {}
            }
        }
    }

    fn send(&mut self, msg: &Value) -> Result<(), RpcError> {
        // serde_json은 문자열 안의 줄바꿈을 \n으로 이스케이프하므로 한 메시지 = 한 줄이다
        let mut line = serde_json::to_vec(msg).unwrap_or_default();
        line.push(b'\n');
        let ok = match self.stdin.as_mut() {
            Some(stdin) => stdin.write_all(&line).and_then(|()| stdin.flush()).is_ok(),
            None => false,
        };
        if ok { Ok(()) } else { Err(self.closed_error()) }
    }

    fn closed_error(&self) -> RpcError {
        RpcError::Closed {
            stderr: self
                .stderr_tail
                .lock()
                .map(|t| t.clone())
                .unwrap_or_default(),
        }
    }
}

impl Drop for AgentProcess {
    fn drop(&mut self) {
        // stdin을 닫으면 ACP 에이전트는 스스로 끝난다. 2초 안에 안 끝나면 강제로 정리한다
        self.stdin = None;
        let deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < deadline {
            match self.child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) => thread::sleep(Duration::from_millis(50)),
                Err(_) => break,
            }
        }
        kill_tree(&mut self.child);
        let _ = self.child.wait();
        untrack(self.child.id());
    }
}

/// 실행 중인 에이전트 프로세스(그룹) ID. 앱이 끝날 때 남은 것을 정리한다
static ACTIVE: Mutex<Vec<u32>> = Mutex::new(Vec::new());

fn track(pid: u32) {
    if let Ok(mut active) = ACTIVE.lock() {
        active.push(pid);
    }
}

fn untrack(pid: u32) {
    if let Ok(mut active) = ACTIVE.lock() {
        active.retain(|p| *p != pid);
    }
}

/// 앱 종료 때 부른다. 아직 돌고 있는 에이전트 프로세스를 자식까지 모두 끝낸다
pub fn kill_all_agents() {
    let pids = ACTIVE.lock().map(|a| a.clone()).unwrap_or_default();
    for pid in pids {
        kill_group(pid);
    }
}

/// 에이전트와 그 자식 프로세스(어댑터가 띄운 claude 등)까지 정리한다
fn kill_tree(child: &mut Child) {
    kill_group(child.id());
    let _ = child.kill();
}

/// 프로세스 그룹 전체를 끝낸다. 먼저 TERM으로 정리할 기회를 주고,
/// 1초 뒤에도 남은 프로세스가 있으면 KILL로 끝낸다 (TERM을 무시하는 손자 프로세스 대비)
#[cfg(unix)]
pub fn kill_group(pid: u32) {
    // process_group(0)으로 띄웠으므로 그룹 ID = 자식 PID
    let group = format!("-{pid}");
    let signal = |sig: &str| {
        Command::new("/bin/kill")
            .args(["-s", sig, "--", &group])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    };
    if !signal("TERM") {
        return; // 그룹이 이미 없다
    }
    let deadline = Instant::now() + Duration::from_secs(1);
    while Instant::now() < deadline {
        thread::sleep(Duration::from_millis(50));
        if !signal("0") {
            return; // 모두 끝났다
        }
    }
    signal("KILL");
}

#[cfg(windows)]
pub fn kill_group(pid: u32) {
    use std::os::windows::process::CommandExt;
    let _ = Command::new("taskkill")
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// `\n`까지 읽되 `limit`을 넘으면 오류. EOF면 0
fn read_line_limited(
    reader: &mut impl BufRead,
    buf: &mut Vec<u8>,
    limit: usize,
) -> io::Result<usize> {
    buf.clear();
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            return Ok(buf.len());
        }
        if let Some(i) = available.iter().position(|b| *b == b'\n') {
            buf.extend_from_slice(&available[..=i]);
            reader.consume(i + 1);
            return Ok(buf.len());
        }
        let n = available.len();
        buf.extend_from_slice(available);
        reader.consume(n);
        if buf.len() > limit {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                pick("메시지가 너무 깁니다", "The message is too long"),
            ));
        }
    }
}

#[cfg(test)]
mod tests {
    #[cfg(unix)]
    #[test]
    fn kill_group_ends_children_that_ignore_term() {
        use std::os::unix::process::CommandExt;
        // TERM을 무시하는 셸과 그 자식(sleep)
        let mut child = Command::new("/bin/sh")
            .args(["-c", "trap '' TERM; sleep 30 & sleep 30 & wait"])
            .process_group(0)
            .spawn()
            .unwrap();
        thread::sleep(Duration::from_millis(200));
        let group = format!("-{}", child.id());
        let alive = || {
            Command::new("/bin/kill")
                .args(["-s", "0", "--", &group])
                .stderr(Stdio::null())
                .status()
                .is_ok_and(|s| s.success())
        };
        assert!(alive());
        kill_group(child.id());
        let _ = child.wait();
        assert!(!alive(), "every process in the group is gone");
    }

    use super::*;

    #[test]
    fn reads_lines_with_a_size_limit() {
        let mut reader = io::Cursor::new(b"{\"a\":1}\nlong-line-without-end".to_vec());
        let mut buf = Vec::new();
        assert_eq!(read_line_limited(&mut reader, &mut buf, 100).unwrap(), 8);
        assert_eq!(buf, b"{\"a\":1}\n");
        assert!(read_line_limited(&mut reader, &mut buf, 5).is_err());

        let mut empty = io::Cursor::new(Vec::new());
        assert_eq!(read_line_limited(&mut empty, &mut buf, 100).unwrap(), 0);
    }
}
