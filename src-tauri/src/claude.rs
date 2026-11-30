//! Claude Code 联动。
//!
//! Claude Code 的 hooks 会运行 `clawd-pet.exe --clawd-pet-hook <端口> <令牌>`（就是本程序，换了个身份；
//! 用 exec 形式直接启动、不经过 shell，路径里有空格或者日文都没关系），
//! 它从 stdin 读事件 JSON，精简后通过本机 TCP 交给正在运行的宠物，然后马上退出。
//! 宠物没开就连不上，静默退出（不在 Claude Code 里刷 hook 报错）。
//!
//! 权限请求（PermissionRequest）例外：hook 会一直等，直到用户在宠物的气泡上点了允许/拒绝，
//! 或者在终端里自己处理了（Claude Code 结束这个 hook，连接断开，气泡跟着收起来）。
//!
//! 协议：一行 JSON 请求，一行回复。只监听 127.0.0.1，并且要带令牌，网页之类的本地访问进不来。

use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter};

use crate::lang::tr;
use crate::platform;

/// 固定端口：hook 命令行里写的就是它
pub const PORT: u16 = 47326;
/// hook 命令行里的标记，用来认出哪些 hooks 是我们装的
const MARKER: &str = "--clawd-pet-hook";
/// hook 在 Claude 没开宠物时自己拉起 GUI 时带的参数
pub const AUTOSTART_FLAG: &str = "--claude-autostart";
/// 自动拉起时把当前 Claude 会话 id 一并带进来
pub const SESSION_FLAG: &str = "--claude-session";
/// 自动拉起时把 Claude 进程 PID 一并带进来（SessionEnd 丢失时靠它兜底退出）
pub const PID_FLAG: &str = "--claude-pid";
/// 一行请求最长多少字节（工具输入在客户端已经精简过了）
const MAX_LINE: u64 = 256 * 1024;
/// 权限请求最多等多久（比 hook 的超时短一点，先把"没决定"交回去）
const PERMISSION_WAIT: Duration = Duration::from_secs(590);
/// 自动拉起的宠物在最后一个会话结束后等多久再退出（/clear、resume 会先 End 再 Start）
const EXIT_GRACE: Duration = Duration::from_secs(8);
/// 自动拉起后等待 bridge 就绪的时间
const LAUNCH_WAIT: Duration = Duration::from_secs(10);

/// 状态类事件：后台跑（async），不拖慢 Claude
const STATE_EVENTS: &[&str] = &[
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "Notification",
    "Stop",
    "StopFailure",
    "SubagentStart",
    "SubagentStop",
    "PreCompact",
    "PostCompact",
    "SessionEnd",
];

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        let mut t: String = s.chars().take(max.saturating_sub(1)).collect();
        t.push('…');
        t
    }
}

// =====================================================================
// hook 客户端
// =====================================================================

/// `clawd-pet.exe --clawd-pet-hook <端口> <令牌>`：返回进程退出码（总是 0，失败也不打扰 Claude Code）
pub fn hook_main(args: &[String]) -> i32 {
    let codex = args.iter().any(|a| a == crate::codex::MARKER);
    let i = args.iter().position(|a| a == MARKER || a == crate::codex::MARKER).unwrap_or(0);
    let port: u16 = args.get(i + 1).and_then(|p| p.parse().ok()).unwrap_or(PORT);
    let token = args.get(i + 2).cloned().unwrap_or_default();

    let mut input = String::new();
    let _ = std::io::stdin().take(16 * 1024 * 1024).read_to_string(&mut input);
    // 经过 PowerShell 管道转来的输入可能带 UTF-8 BOM
    let Ok(v) = serde_json::from_str::<Value>(input.trim_start_matches('\u{feff}')) else { return 0 };
    let msg = if codex {
        crate::codex::summarize(&v, args.iter().any(|a| a == crate::codex::OBSERVE_PERMISSION))
    } else { summarize(&v) };
    let is_permission = msg.get("event").and_then(Value::as_str) == Some("PermissionRequest");
    let event = msg.get("event").and_then(Value::as_str).unwrap_or("").to_string();
    let session = msg.get("session_id").and_then(Value::as_str).unwrap_or("").to_string();
    let ancestors = platform::ancestor_pids();
    log_lifecycle(&event, &session, &ancestors, "(started)");
    let reply = relay(msg, port, token);
    log_lifecycle(&event, &session, &ancestors, &reply);
    // 只有权限请求的决定需要交给 Claude Code；其他事件回的是 "ok"
    if is_permission && reply.starts_with('{') {
        let mut out = std::io::stdout();
        let _ = out.write_all(reply.as_bytes());
        let _ = out.flush();
    }
    0
}

/// 只记录会话开始/结束到 %TEMP%\clawd-pet-hook.log，方便排查“关掉 Claude 宠物没退出”。
fn log_lifecycle(event: &str, session: &str, ancestors: &[u32], reply: &str) {
    if event != "SessionStart" && event != "SessionEnd" {
        return;
    }
    let path = std::env::temp_dir().join("clawd-pet-hook.log");
    let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) else { return };
    let reply = if reply.is_empty() { "(no reply)".to_string() } else { truncate(reply, 40) };
    let _ = writeln!(
        file,
        "{} pid={} event={} session={} ancestors={:?} reply={}",
        now_ms(),
        std::process::id(),
        event,
        session,
        ancestors,
        reply
    );
}

/// 把精简过的事件交给宠物，返回宠物回的那一行（连不上 / 没回就是空串）。
/// 权限请求会一直等到气泡上有了决定
pub(crate) fn relay(mut msg: Map<String, Value>, port: u16, token: String) -> String {
    let ancestors = platform::ancestor_pids();
    msg.insert("token".into(), Value::String(token));
    msg.insert("ancestors".into(), json!(ancestors));
    let event = msg.get("event").and_then(Value::as_str).unwrap_or("").to_string();
    let is_permission = event == "PermissionRequest";
    // 只有 Claude 自己的事件才参与“跟着会话启停”；Codex / Antigravity 有 provider 字段
    let claude_event = msg.get("provider").and_then(Value::as_str).is_none_or(|p| p == "claude");

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = match connect(&addr) {
        Some(s) => Some(s),
        None if claude_event && event == "SessionStart" => {
            // 宠物没开：按当前会话 id 拉起 GUI，然后等 bridge 就绪再转发
            let session = msg.get("session_id").and_then(Value::as_str).unwrap_or("");
            launch_pet(session, &ancestors);
            wait_for_bridge(&addr)
        }
        None => None,
    };
    let Some(mut stream) = stream.take() else { return String::new() };
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
    let mut line = Value::Object(msg).to_string();
    line.push('\n');
    if stream.write_all(line.as_bytes()).is_err() {
        return String::new();
    }
    let wait = if is_permission { PERMISSION_WAIT + Duration::from_secs(5) } else { Duration::from_secs(3) };
    let _ = stream.set_read_timeout(Some(wait));
    let mut reply = String::new();
    let _ = BufReader::new(&stream).take(MAX_LINE).read_line(&mut reply);
    reply.trim().to_string()
}

fn connect(addr: &SocketAddr) -> Option<TcpStream> {
    TcpStream::connect_timeout(addr, Duration::from_millis(400)).ok()
}

/// 拉起 GUI 后等 bridge 就绪：每 200ms 试一次，最多 LAUNCH_WAIT
fn wait_for_bridge(addr: &SocketAddr) -> Option<TcpStream> {
    let deadline = Instant::now() + LAUNCH_WAIT;
    while Instant::now() < deadline {
        thread::sleep(Duration::from_millis(200));
        if let Some(stream) = connect(addr) {
            return Some(stream);
        }
    }
    None
}

/// 用 ShellExecute 拉起宠物本体（不经过 hook，不会再进 hook 分支）。
/// 传 --claude-autostart 让它知道自己是“跟着 Claude 启动的”，最后一个会话结束后可以自己退出。
#[cfg(windows)]
fn launch_pet(session: &str, ancestors: &[u32]) {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let Ok(exe) = std::env::current_exe() else { return };
    let mut params = AUTOSTART_FLAG.to_string();
    if !session.is_empty() {
        // session_id 是 UUID，这里只是防御性处理
        params.push(' ');
        params.push_str(SESSION_FLAG);
        params.push_str(" \"");
        params.push_str(&session.replace('"', ""));
        params.push('"');
    }
    if let Some(pid) = platform::claude_pid_among(ancestors) {
        params.push(' ');
        params.push_str(PID_FLAG);
        params.push(' ');
        params.push_str(&pid.to_string());
    }
    let op = HSTRING::from("open");
    let file = HSTRING::from(exe.to_string_lossy().to_string());
    let args = HSTRING::from(params);
    unsafe {
        ShellExecuteW(None, &op, &file, &args, PCWSTR::null(), SW_SHOWNORMAL);
    }
}

#[cfg(target_os = "macos")]
fn launch_pet(session: &str, ancestors: &[u32]) {
    let Ok(exe) = std::env::current_exe() else { return };
    let mut cmd = std::process::Command::new(exe);
    cmd.arg(AUTOSTART_FLAG);
    if !session.is_empty() {
        cmd.arg(SESSION_FLAG).arg(session);
    }
    if let Some(pid) = platform::claude_pid_among(ancestors) {
        cmd.arg(PID_FLAG).arg(pid.to_string());
    }
    // 不继承 hook 的 stdin/stdout，避免拖住 Claude Code
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    let _ = cmd.spawn();
}

/// 从 hook 输入里挑出宠物要用的字段，大的内容（文件正文、工具输出）一律不带
pub(crate) fn summarize(v: &Value) -> Map<String, Value> {
    let s = |k: &str| v.get(k).and_then(Value::as_str);
    let mut m = Map::new();
    let mut put = |k: &str, val: Value| {
        if !val.is_null() {
            m.insert(k.into(), val);
        }
    };
    put("event", json!(s("hook_event_name").unwrap_or("")));
    put("session_id", json!(s("session_id").unwrap_or("")));
    put("cwd", json!(s("cwd").unwrap_or("")));
    put("t", json!(now_ms()));
    if let Some(name) = s("tool_name") {
        put("tool_name", json!(name));
        put("tool", json!(tool_summary(name, v.get("tool_input"))));
    }
    for k in ["notification_type", "agent_id", "agent_type", "trigger", "reason", "permission_mode"] {
        if let Some(x) = s(k) {
            put(k, json!(truncate(x, 80)));
        }
    }
    if let Some(x) = s("message") {
        put("message", json!(truncate(x, 300)));
    }
    if let Some(x) = s("title") {
        put("title", json!(truncate(x, 120)));
    }
    // StopFailure 的 error 是字符串；PostToolUseFailure 的也是
    if let Some(x) = v.get("error") {
        let text = x.as_str().map(str::to_string).unwrap_or_else(|| x.to_string());
        put("error", json!(truncate(&text, 200)));
    }
    if let Some(x) = v.get("is_interrupt").and_then(Value::as_bool) {
        put("is_interrupt", json!(x));
    }
    if let Some(x) = s("last_assistant_message") {
        put("last", json!(truncate(x.trim(), 160)));
    }
    m
}

/// 气泡上显示的一行工具说明：命令、文件、网址……
fn tool_summary(name: &str, input: Option<&Value>) -> String {
    let Some(input) = input else { return String::new() };
    let s = |k: &str| input.get(k).and_then(Value::as_str);
    let text = match name {
        "Bash" | "PowerShell" => s("command").map(str::to_string),
        "apply_patch" => s("command").map(str::to_string),
        // Antigravity 的原生工具
        "run_command" => s("CommandLine").map(str::to_string),
        "write_to_file" | "replace_file_content" | "multi_replace_file_content" => s("TargetFile").map(str::to_string),
        "view_file" => s("AbsolutePath").map(str::to_string),
        "read_url_content" => s("Url").map(str::to_string),
        "search_web" => s("query").map(str::to_string),
        "Edit" | "Write" | "MultiEdit" | "Read" | "NotebookEdit" => {
            s("file_path").or(s("notebook_path")).map(str::to_string)
        }
        "WebFetch" => s("url").map(str::to_string),
        "WebSearch" => s("query").map(str::to_string),
        "Task" | "Agent" => s("description").map(str::to_string),
        "Glob" | "Grep" => s("pattern").map(str::to_string),
        _ => None,
    };
    let text = text.or_else(|| {
        // 其他工具（MCP 之类）：挑第一个短字符串字段
        input.as_object()?.values().find_map(|x| x.as_str().filter(|t| !t.is_empty()).map(str::to_string))
    });
    truncate(text.unwrap_or_default().trim(), 400)
}

// =====================================================================
// 桥接服务（宠物这边）
// =====================================================================

/// 会话生命周期：只在“由 hook 自动拉起”的实例里，最后一个 Claude 会话结束后自动退出。
struct QuitState {
    auto_started: bool,
    /// session_id -> Claude 进程 PID（可能拿不到）
    sessions: Mutex<HashMap<String, Option<u32>>>,
    /// 每次 SessionStart 自增，用来取消待执行的退出
    generation: AtomicU64,
}

impl QuitState {
    fn new(auto_started: bool, initial: Option<String>, initial_pid: Option<u32>) -> Self {
        let mut sessions = HashMap::new();
        if let Some(id) = initial.filter(|s| !s.is_empty()) {
            sessions.insert(id, initial_pid);
        }
        Self { auto_started, sessions: Mutex::new(sessions), generation: AtomicU64::new(0) }
    }

    fn started(&self, id: &str, claude_pid: Option<u32>) {
        self.observed(id, claude_pid);
    }

    /// 任意 Claude 事件都说明这个会话还活着：宠物中途启动、或别的窗口先有事件时也能登记进来。
    /// 同时取消待执行的退出（有活动就说明还有会话）。
    fn observed(&self, id: &str, claude_pid: Option<u32>) {
        if id.is_empty() {
            return;
        }
        {
            let mut sessions = self.sessions.lock().unwrap();
            match sessions.get_mut(id) {
                Some(slot) => {
                    if claude_pid.is_some() {
                        *slot = claude_pid;
                    }
                }
                None => {
                    sessions.insert(id.to_string(), claude_pid);
                }
            }
        }
        self.generation.fetch_add(1, Ordering::SeqCst);
    }

    /// 这个会话是否还没有 Claude PID（决定要不要再查一次进程）
    fn needs_pid(&self, id: &str) -> bool {
        if id.is_empty() {
            return false;
        }
        !matches!(self.sessions.lock().unwrap().get(id), Some(Some(_)))
    }

    /// 返回 true 表示“最后一个会话刚结束，且本实例是自动拉起的”
    fn ended(&self, id: &str) -> bool {
        if id.is_empty() {
            return false;
        }
        let mut sessions = self.sessions.lock().unwrap();
        let was_there = sessions.remove(id).is_some();
        was_there && sessions.is_empty() && self.auto_started
    }

    fn is_empty(&self) -> bool {
        self.sessions.lock().unwrap().is_empty()
    }

    /// Claude 被强制关闭时 SessionEnd 可能收不到：把进程已经不在的会话删掉。
    /// 返回被删掉的 session id，供前端把对应的宠物也收走。
    fn prune_dead(&self) -> Vec<String> {
        let mut removed = Vec::new();
        let mut sessions = self.sessions.lock().unwrap();
        sessions.retain(|id, pid| {
            let alive = pid.is_none_or(|p| platform::pid_alive(p));
            if !alive {
                removed.push(id.clone());
            }
            alive
        });
        removed
    }
}

fn schedule_quit(state: Arc<QuitState>, app: AppHandle) {
    if !state.auto_started {
        return;
    }
    let generation = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
    let _ = thread::Builder::new().name("claude-quit".into()).spawn(move || {
        thread::sleep(EXIT_GRACE);
        let idle = state.generation.load(Ordering::SeqCst) == generation;
        if idle && state.sessions.lock().unwrap().is_empty() {
            app.exit(0);
        }
    });
}

pub struct Bridge {
    token: String,
    pending: Mutex<HashMap<u64, Sender<String>>>,
    next_id: AtomicU64,
    /// 监听失败的原因（端口被占用之类）
    pub error: Mutex<Option<String>>,
    /// 上一次收到事件的时间（ms）
    pub last_event: AtomicU64,
    pub last_codex_event: AtomicU64,
    pub last_dsh_event: AtomicU64,
    pub last_agy_event: AtomicU64,
    quit: Arc<QuitState>,
}

impl Bridge {
    pub fn new(
        token: String,
        auto_started: bool,
        initial_session: Option<String>,
        initial_pid: Option<u32>,
    ) -> Arc<Self> {
        Arc::new(Self {
            token,
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            error: Mutex::new(None),
            last_event: AtomicU64::new(0),
            last_codex_event: AtomicU64::new(0),
            last_dsh_event: AtomicU64::new(0),
            last_agy_event: AtomicU64::new(0),
            quit: Arc::new(QuitState::new(auto_started, initial_session, initial_pid)),
        })
    }

    /// 气泡上点了按钮：behavior 是 allow / deny；其他值（pass）= 不做决定，交还终端
    pub fn decide(&self, id: u64, behavior: &str) -> bool {
        let Some(tx) = self.pending.lock().unwrap().remove(&id) else { return false };
        let reply = match behavior {
            "allow" => json!({
                "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "allow" } }
            })
            .to_string(),
            "deny" => json!({
                "hookSpecificOutput": {
                    "hookEventName": "PermissionRequest",
                    "decision": { "behavior": "deny", "message": "The user denied this from the Clawd desktop pet." }
                }
            })
            .to_string(),
            _ => String::new(),
        };
        tx.send(reply).is_ok()
    }

    pub fn start(self: &Arc<Self>, app: AppHandle) {
        let listener = match TcpListener::bind(("127.0.0.1", PORT)) {
            Ok(l) => l,
            Err(e) => {
                *self.error.lock().unwrap() = Some(tr(
                    &format!("端口 {PORT} 被占用：{e}"),
                    &format!("ポート {PORT} は使用中です：{e}"),
                    &format!("Port {PORT} is already in use: {e}"),
                ));
                return;
            }
        };
        // Claude 被强杀时 SessionEnd 可能永远收不到：每 5 秒看看会话对应的 claude.exe 还在不在
        {
            let quit = self.quit.clone();
            let watch_app = app.clone();
            let _ = thread::Builder::new().name("claude-session-watch".into()).spawn(move || loop {
                thread::sleep(Duration::from_secs(5));
                let removed = quit.prune_dead();
                for id in &removed {
                    let _ = watch_app.emit("cc-session-gone", json!({ "session_id": id }));
                }
                if !removed.is_empty() && quit.is_empty() {
                    schedule_quit(quit.clone(), watch_app.clone());
                }
            });
        }
        let bridge = self.clone();
        thread::Builder::new()
            .name("claude-bridge".into())
            .spawn(move || {
                for conn in listener.incoming() {
                    let Ok(stream) = conn else { continue };
                    let (b, a) = (bridge.clone(), app.clone());
                    let _ = thread::Builder::new()
                        .name("claude-conn".into())
                        .spawn(move || b.handle(a, stream));
                }
            })
            .expect("failed to spawn claude bridge");
    }

    fn handle(&self, app: AppHandle, mut stream: TcpStream) {
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut line = String::new();
        if BufReader::new(&stream).take(MAX_LINE).read_line(&mut line).is_err() {
            return;
        }
        let Ok(Value::Object(mut msg)) = serde_json::from_str::<Value>(line.trim()) else { return };
        let token = msg.remove("token").and_then(|t| t.as_str().map(str::to_string)).unwrap_or_default();
        if !same(&token, &self.token) {
            return;
        }
        let last = match msg.get("provider").and_then(Value::as_str) {
            Some("codex") => &self.last_codex_event,
            Some("dsh") => &self.last_dsh_event,
            Some("agy") => &self.last_agy_event,
            _ => &self.last_event,
        };
        last.store(now_ms(), Ordering::Relaxed);
        let ancestors: Vec<u32> = msg
            .remove("ancestors")
            .and_then(|a| serde_json::from_value(a).ok())
            .unwrap_or_default();
        let event = msg.get("event").and_then(Value::as_str).unwrap_or("").to_string();
        let claude_event = msg.get("provider").and_then(Value::as_str).is_none_or(|p| p == "claude");
        if claude_event {
            let session = msg.get("session_id").and_then(Value::as_str).unwrap_or("");
            match event.as_str() {
                "SessionStart" => {
                    let claude_pid = platform::claude_pid_among(&ancestors);
                    self.quit.started(session, claude_pid);
                }
                "SessionEnd" => {
                    if self.quit.ended(session) {
                        schedule_quit(self.quit.clone(), app.clone());
                    }
                }
                _ => {
                    // 其它事件也登记会话：这样“另一个窗口早就开着”也能被算进去，不会提前退出
                    let claude_pid = if self.quit.needs_pid(session) {
                        platform::claude_pid_among(&ancestors)
                    } else {
                        None
                    };
                    self.quit.observed(session, claude_pid);
                }
            }
        }
        // 要宠物跑过去敲的窗口：跑着这个 Claude Code 的终端 / 编辑器 / 桌面 App
        if matches!(event.as_str(), "PermissionRequest" | "Notification" | "Stop") {
            if let Some(w) = platform::window_for_pids(&ancestors) {
                msg.insert("window".into(), json!(w));
            }
        }

        if event != "PermissionRequest" {
            let _ = app.emit("cc-event", Value::Object(msg));
            let _ = stream.write_all(b"ok\n");
            return;
        }

        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = channel::<String>();
        self.pending.lock().unwrap().insert(id, tx);
        msg.insert("id".into(), json!(id));
        let _ = app.emit("cc-permission", Value::Object(msg));

        let start = Instant::now();
        let mut probe = [0u8; 1];
        let reply = loop {
            match rx.recv_timeout(Duration::from_millis(250)) {
                Ok(r) => break Some(r),
                Err(RecvTimeoutError::Disconnected) => break None,
                Err(RecvTimeoutError::Timeout) => {}
            }
            // 用户在终端里先处理了：Claude Code 结束 hook 进程，连接断开
            let _ = stream.set_nonblocking(true);
            let gone = matches!(stream.peek(&mut probe), Ok(0))
                || matches!(&stream.peek(&mut probe), Err(e) if e.kind() != std::io::ErrorKind::WouldBlock);
            let _ = stream.set_nonblocking(false);
            if gone || start.elapsed() >= PERMISSION_WAIT {
                break None;
            }
        };
        self.pending.lock().unwrap().remove(&id);
        match reply {
            Some(r) => {
                let _ = stream.write_all(format!("{r}\n").as_bytes());
            }
            None => {
                let _ = stream.write_all(b"\n");
                let _ = app.emit("cc-permission-gone", json!({ "id": id }));
            }
        }
        let _ = stream.shutdown(Shutdown::Both);
    }
}

/// 比较令牌（长度相同时逐字节比完，不提前返回）
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// 随机令牌：系统随机种子的哈希，128 位
pub fn new_token() -> String {
    let mut out = String::new();
    for i in 0..2u64 {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(now_ms() ^ (std::process::id() as u64) ^ i);
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

// =====================================================================
// 安装 / 卸载 hooks（~/.claude/settings.json）
// =====================================================================

pub fn settings_path() -> Option<PathBuf> {
    // Claude Code 自己也认这个变量：设了就不在 ~/.claude 里
    if let Some(dir) = std::env::var_os("CLAUDE_CONFIG_DIR").filter(|d| !d.is_empty()) {
        return Some(PathBuf::from(dir).join("settings.json"));
    }
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    Some(PathBuf::from(home).join(".claude").join("settings.json"))
}

/// 一条 hook：exec 形式（command 是本程序的绝对路径，args 是参数），不经过 shell
pub fn hook_entry(token: &str) -> Option<Value> {
    let exe = std::env::current_exe().ok()?;
    Some(json!({
        "type": "command",
        "command": exe.to_string_lossy(),
        "args": [MARKER, PORT.to_string(), token],
    }))
}

fn is_ours(hook: &Value) -> bool {
    let in_args = hook
        .get("args")
        .and_then(Value::as_array)
        .is_some_and(|a| a.iter().any(|x| x.as_str() == Some(MARKER)));
    in_args || hook.get("command").and_then(Value::as_str).is_some_and(|c| c.contains(MARKER))
}

fn read_settings(path: &PathBuf) -> Result<Map<String, Value>, String> {
    if !path.exists() {
        return Ok(Map::new());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    // 记事本、PowerShell 5.1 存出来的文件可能带 BOM，或者是 UTF-16 / 系统代码页（日文系统是 Shift_JIS）
    let text = String::from_utf8(bytes).map_err(|_| {
        tr(
            "settings.json 不是 UTF-8 编码，没有改动（请用 UTF-8 重新保存）",
            "settings.json がUTF-8ではないため、変更していません（UTF-8で保存し直してください）",
            "settings.json is not UTF-8, so it was left unchanged (re-save it as UTF-8)",
        )
    })?;
    let text = text.trim_start_matches('\u{feff}');
    if text.trim().is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Object(m)) => Ok(m),
        Ok(_) => Err(tr(
            "settings.json 不是一个 JSON 对象",
            "settings.json がJSONオブジェクトではありません",
            "settings.json is not a JSON object",
        )),
        Err(e) => Err(tr(
            &format!("settings.json 格式不对，没有改动：{e}"),
            &format!("settings.json の形式が正しくないため、変更していません：{e}"),
            &format!("settings.json is not valid JSON, so it was left unchanged: {e}"),
        )),
    }
}

/// 去掉我们装的 hooks，顺手清理因此变空的分组/事件
fn strip_ours(settings: &mut Map<String, Value>) {
    let Some(Value::Object(hooks)) = settings.get_mut("hooks") else { return };
    for groups in hooks.values_mut() {
        let Value::Array(list) = groups else { continue };
        for g in list.iter_mut() {
            if let Some(Value::Array(hs)) = g.get_mut("hooks") {
                hs.retain(|h| !is_ours(h));
            }
        }
        list.retain(|g| g.get("hooks").and_then(Value::as_array).is_none_or(|hs| !hs.is_empty()));
    }
    hooks.retain(|_, groups| groups.as_array().is_none_or(|l| !l.is_empty()));
    if hooks.is_empty() {
        settings.remove("hooks");
    }
}

fn write_settings(path: &PathBuf, settings: Map<String, Value>) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    // 第一次改之前备份一份
    let backup = path.with_extension("json.clawd-backup");
    if path.exists() && !backup.exists() {
        std::fs::copy(path, &backup).map_err(|e| e.to_string())?;
    }
    let mut text = serde_json::to_string_pretty(&Value::Object(settings)).map_err(|e| e.to_string())?;
    text.push('\n');
    let tmp = path.with_extension("json.clawd-tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// 装上（或者更新）我们的 hooks。permission：是否接管权限请求
pub fn install(token: &str, permission: bool) -> Result<(), String> {
    let path = settings_path().ok_or_else(|| tr("找不到用户目录", "ユーザーフォルダが見つかりません", "Could not find the user folder"))?;
    let entry = hook_entry(token)
        .ok_or_else(|| tr("找不到本程序的路径", "このアプリの場所が分かりません", "Could not determine this app's location"))?;
    install_into(&path, entry, permission)
}

fn install_into(path: &PathBuf, entry: Value, permission: bool) -> Result<(), String> {
    let path = path.clone();
    let mut settings = read_settings(&path)?;
    strip_ours(&mut settings);
    let hooks = settings.entry("hooks").or_insert_with(|| Value::Object(Map::new()));
    let Value::Object(hooks) = hooks else {
        return Err(tr(
            "settings.json 里的 hooks 不是对象",
            "settings.json の hooks がオブジェクトではありません",
            "\"hooks\" in settings.json is not an object",
        ));
    };
    let mut add = |event: &str, hook: Value| {
        let list = hooks.entry(event).or_insert_with(|| Value::Array(vec![]));
        if let Value::Array(list) = list {
            list.push(json!({ "hooks": [hook] }));
        }
    };
    for e in STATE_EVENTS {
        let mut h = entry.clone();
        h["async"] = json!(true);
        add(e, h);
    }
    if permission {
        let mut h = entry.clone();
        h["timeout"] = json!(600);
        add("PermissionRequest", h);
    }
    write_settings(&path, settings)
}

pub fn uninstall() -> Result<(), String> {
    let Some(path) = settings_path() else { return Ok(()) };
    if !path.exists() {
        return Ok(());
    }
    let mut settings = read_settings(&path)?;
    let before = Value::Object(settings.clone());
    strip_ours(&mut settings);
    if Value::Object(settings.clone()) == before {
        return Ok(());
    }
    write_settings(&path, settings)
}

#[derive(serde::Serialize)]
pub struct HookStatus {
    /// 装了我们的 hooks
    pub installed: bool,
    /// 接管了权限请求
    pub permission: bool,
    /// hooks 里的命令和本程序现在的路径、令牌一致（不一致要重新装）
    pub current: bool,
    pub settings_path: String,
    pub error: Option<String>,
}

pub fn status(token: &str) -> HookStatus {
    let path = settings_path();
    let expected = hook_entry(token);
    let mut st = HookStatus {
        installed: false,
        permission: false,
        current: true,
        settings_path: path.as_ref().map(|p| p.display().to_string()).unwrap_or_default(),
        error: None,
    };
    let Some(path) = path else { return st };
    let settings = match read_settings(&path) {
        Ok(s) => s,
        Err(e) => {
            st.error = Some(e);
            return st;
        }
    };
    let Some(Value::Object(hooks)) = settings.get("hooks") else { return st };
    for (event, groups) in hooks {
        for g in groups.as_array().into_iter().flatten() {
            for h in g.get("hooks").and_then(Value::as_array).into_iter().flatten() {
                if !is_ours(h) {
                    continue;
                }
                st.installed = true;
                if event == "PermissionRequest" {
                    st.permission = true;
                }
                let same_target = expected
                    .as_ref()
                    .is_some_and(|e| h.get("command") == e.get("command") && h.get("args") == e.get("args"));
                if !same_target {
                    st.current = false;
                }
            }
        }
    }
    st
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_instance_quits_only_after_the_last_session() {
        let manual = QuitState::new(false, Some("a".into()), None);
        assert!(!manual.ended("a"), "手动启动的实例不跟随退出");

        let auto = QuitState::new(true, None, None);
        auto.started("a", None);
        auto.started("b", None);
        assert!(!auto.ended("a"), "还有一个会话，不能退出");
        assert!(auto.ended("b"), "最后一个会话结束，自动实例可以退出");
    }

    #[test]
    fn summary_keeps_small_fields_only() {
        let v = json!({
            "hook_event_name": "PreToolUse",
            "session_id": "s1",
            "cwd": "E:/x",
            "tool_name": "Write",
            "tool_input": { "file_path": "E:/x/a.txt", "content": "很长的文件内容".repeat(1000) },
        });
        let m = summarize(&v);
        assert_eq!(m["event"], "PreToolUse");
        assert_eq!(m["tool"], "E:/x/a.txt");
        assert!(Value::Object(m).to_string().len() < 300);
    }

    #[test]
    fn bash_summary_is_the_command() {
        let input = json!({ "command": "npm test", "description": "Run tests" });
        assert_eq!(tool_summary("Bash", Some(&input)), "npm test");
        let mcp = json!({ "query": "", "repo": "a/b" });
        assert_eq!(tool_summary("mcp__gh__search", Some(&mcp)), "a/b");
    }

    #[test]
    fn strip_keeps_other_hooks() {
        let mut s: Map<String, Value> = serde_json::from_value(json!({
            "model": "x",
            "hooks": {
                "PreToolUse": [
                    { "matcher": "Bash", "hooks": [{ "type": "command", "command": "mine.sh" }] },
                    { "hooks": [{ "type": "command", "command": "C:/a/clawd-pet.exe", "args": ["--clawd-pet-hook", "1", "t"] }] }
                ],
                "Stop": [{ "hooks": [{ "type": "command", "command": "x --clawd-pet-hook 1 t", "async": true }] }]
            }
        }))
        .unwrap();
        strip_ours(&mut s);
        assert_eq!(
            Value::Object(s),
            json!({
                "model": "x",
                "hooks": { "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "mine.sh" }] }] }
            })
        );
    }

    fn temp_settings(name: &str, content: &[u8]) -> PathBuf {
        // 目录名带日文和空格：用户名是日文的机器上 ~/.claude 就是这样的路径
        let dir = std::env::temp_dir().join(format!("clawd テスト {name} {}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("settings.json");
        std::fs::write(&p, content).unwrap();
        p
    }

    fn fake_entry() -> Value {
        json!({ "type": "command", "command": "C:/Users/れいげつ/AppData/Local/Clawd Pet/clawd-pet.exe", "args": [MARKER, "47326", "tok"] })
    }

    #[test]
    fn install_and_uninstall_roundtrip_keeps_user_settings() {
        // 带 BOM 的 UTF-8、用户自己的 hook 和别的设置
        let mut original = vec![0xEF, 0xBB, 0xBF];
        original.extend_from_slice(
            json!({
                "theme": "dark",
                "memo": "日本語のメモ",
                "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "mine.cmd" }] }] }
            })
            .to_string()
            .as_bytes(),
        );
        let p = temp_settings("roundtrip", &original);
        install_into(&p, fake_entry(), true).unwrap();
        let after: Value = serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert_eq!(after["memo"], "日本語のメモ");
        assert_eq!(after["hooks"]["Stop"].as_array().unwrap().len(), 2, "他人的 Stop hook 还在");
        assert_eq!(after["hooks"]["PermissionRequest"][0]["hooks"][0]["timeout"], 600);
        assert_eq!(after["hooks"]["PreToolUse"][0]["hooks"][0]["async"], true);
        // 备份是原样的
        assert_eq!(std::fs::read(p.with_extension("json.clawd-backup")).unwrap(), original);
        // 再装一次不会重复
        install_into(&p, fake_entry(), false).unwrap();
        let again: Value = serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert_eq!(again["hooks"]["Stop"].as_array().unwrap().len(), 2);
        assert!(again["hooks"].get("PermissionRequest").is_none(), "关掉权限接管后撤掉那条");
        // 卸载：只剩用户自己的
        let mut s = read_settings(&p).unwrap();
        strip_ours(&mut s);
        assert_eq!(s["hooks"]["Stop"].as_array().unwrap().len(), 1);
        assert!(s["hooks"].get("PreToolUse").is_none());
        let _ = std::fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn non_utf8_settings_is_left_alone_with_a_clear_error() {
        // Shift_JIS 的"設定"
        let p = temp_settings("sjis", b"{\"memo\":\"\x90\xdd\x92\xe8\"}");
        let err = install_into(&p, fake_entry(), true).unwrap_err();
        assert!(err.contains("UTF-8"), "{err}");
        assert_eq!(std::fs::read(&p).unwrap(), b"{\"memo\":\"\x90\xdd\x92\xe8\"}", "文件没被动");
        let _ = std::fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn roundtrip_over_tcp() {
        // 客户端 → 服务端的一行协议，用临时端口跑一遍
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = thread::spawn(move || {
            let (s, _) = listener.accept().unwrap();
            let mut line = String::new();
            BufReader::new(&s).read_line(&mut line).unwrap();
            (&s).write_all(b"ok\n").unwrap();
            line
        });
        let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
        c.write_all(b"{\"event\":\"Stop\",\"token\":\"t\"}\n").unwrap();
        let mut reply = String::new();
        BufReader::new(&c).read_line(&mut reply).unwrap();
        assert_eq!(reply, "ok\n");
        assert!(server.join().unwrap().contains("Stop"));
        assert!(same("abc", "abc") && !same("abc", "abd") && !same("abc", "ab"));
    }
}
