//! 右侧「终端」面板的 PTY 后端。
//!
//! ## 为什么不引 `tauri-plugin-pty`
//!
//! 调研过（Tnze/tauri-plugin-pty，MIT，crate 0.3.1）。它把 `portable-pty` 又包了一层，
//! 但读输出是**前端轮询**：TS 侧 `for(;;){ await invoke('read') }` 直到拿到 `"EOF"`。
//! 面板里敲一句 `cargo build` 时那是个每帧一次的 IPC 往返，肉眼能看出抖动；
//! 另外它的 TS 类型收了 `useConpty` 而 Rust `spawn` 签名里没有这个参数（类型在说谎），
//! `dispose()` / `resume()` 直接抛 `"Method not implemented."`。仓库自述 "Developing!"。
//!
//! 所以这里**直接依赖 `portable-pty`**，自己写三个命令 + 一个事件推流：
//! 输出走 Tauri 的 `Channel` 语义（`app.emit` 由**读线程**主动推），前端零轮询。
//!
//! ## 输出为什么要 base64
//!
//! PTY 出来的是裸字节。ConPTY 承诺 UTF-8，但一次 `read` 可能把一个多字节汉字
//! 劈成两半（实测 32KB 缓冲区下中文输出常见）。若每次 read 都 `from_utf8_lossy`，
//! 那一半会变成 `�` 且下一半也变成 `�` —— 一个汉字坏成两个替换符。
//! 走 base64 保字节，前端用 `TextDecoder({stream:true})` 续接，劈开的字符能合回去。
//!
//! ## 生命周期
//!
//! 会话表是进程级单例（`TERM_SESSIONS`）。三条路径会清掉一条会话：
//! 读线程读到 EOF（shell 自己退出）、`rail_terminal_kill`、以及面板卸载时前端主动 kill。
//! 会话从表里摘掉后其 id 立即失效，后续 write/resize 返回 `未知会话` 而不是 panic。
//! 子进程不单独收割：ConPTY 的 slave 管道在读线程 EOF 时已经关闭，父进程退出时
//! Windows 自己回收整个 console，不会留孤儿。

use base64::Engine;
use portable_pty::{CommandBuilder, NativePtySystem, PtySize, PtySystem};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

/// 读线程单次读取的字节数。ConPTY 输出是流式的，32KB 足以让一次 `cargo build`
/// 的刷屏合成十几个事件而不是几百个 IPC。
const READ_CHUNK: usize = 32 * 1024;

/// 一条 PTY 会话。`master` 只为 `resize` 而活；`writer` / `child` 各自加锁，
/// 因为写来自 UI 线程、杀来自 kill 命令，而读线程只碰 reader（不进这个结构体）。
///
/// `master` 必须也包在 `Mutex` 里：会话表是 `static`，要求 `Sync`，而
/// `Box<dyn MasterPty + Send>` 只 `Send` 不 `Sync`（portable-pty 没给它 Sync 边界）。
/// `Mutex<T>` 在 `T: Send` 时就是 `Sync`，一层锁解决。
struct TermSession {
    master: Mutex<Box<dyn portable_pty::MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    child: Mutex<Box<dyn portable_pty::Child + Send + Sync>>,
    /// 面板显示用：实际跑的是哪个 shell、在哪个目录
    shell: String,
    cwd: String,
    /// false = 已退出 / 已 kill。读写两侧都先查它，避免对死管道报错。
    alive: Arc<AtomicBool>,
}

/// 进程级会话表。`LazyLock` + `Mutex`：命令可能来自不同窗口，持锁时间极短
/// （只是取 Arc / 插删），不做跨 await 持有。
static TERM_SESSIONS: LazyLock<Mutex<HashMap<String, Arc<TermSession>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// 取锁，中毒也照样拿里面的值。
///
/// 会话表被 mutex 护着，而持锁的路径里没有会 panic 的操作；真中毒了说明前面
/// 有人panic过，此时数据仍是一致的，直接 `into_inner()` 比让整个终端面板
/// 从此不可用要好。
fn lock_sessions() -> std::sync::MutexGuard<'static, HashMap<String, Arc<TermSession>>> {
    TERM_SESSIONS.lock().unwrap_or_else(|e| e.into_inner())
}

fn lock_session(s: &TermSession) -> std::sync::MutexGuard<'_, Box<dyn Write + Send>> {
    s.writer.lock().unwrap_or_else(|e| e.into_inner())
}

fn lock_child(
    s: &TermSession,
) -> std::sync::MutexGuard<'_, Box<dyn portable_pty::Child + Send + Sync>> {
    s.child.lock().unwrap_or_else(|e| e.into_inner())
}

fn lock_master(
    s: &TermSession,
) -> std::sync::MutexGuard<'_, Box<dyn portable_pty::MasterPty + Send>> {
    s.master.lock().unwrap_or_else(|e| e.into_inner())
}

// ─────────────────────────────────────────────────────────────
// shell 选择
// ─────────────────────────────────────────────────────────────

/// 探测可执行文件是否在 PATH 上。用 `where`（Windows）/ `which`（unix），
/// 不引新依赖；探测失败一律当「不存在」，宁可回落也不要起不来。
#[cfg(windows)]
fn on_path(exe: &str) -> bool {
    #[cfg(windows)]
    let (cmd, arg) = ("where", exe);
    #[cfg(not(windows))]
    let (cmd, arg) = ("which", exe);

    std::process::Command::new(cmd)
        .arg(arg)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// 选 shell，返回 `(程序名, 额外参数)`。
///
/// 顺序：pwsh（PowerShell 7）→ powershell（5.1，Win11 必有）→ cmd → unix 的 $SHELL / sh。
/// 不默认 `ComSpec`（portable-pty 的 `new_default_prog` 就是它）：面板是给开发者用的，
/// PowerShell 的 `ls` / `cat` / 别名比 cmd 友好，而 pwsh 与 5.1 的命令基本一致。
/// 两个都带 `-NoLogo`：开屏那一行版本横幅会占掉第一行输出。
fn pick_shell() -> (String, Vec<String>) {
    #[cfg(windows)]
    {
        if on_path("pwsh") {
            return ("pwsh".to_string(), vec!["-NoLogo".to_string()]);
        }
        if on_path("powershell") {
            return (
                "powershell".to_string(),
                vec!["-NoLogo".to_string(), "-NoProfile".to_string()],
            );
        }
        ("cmd".to_string(), vec![])
    }
    #[cfg(not(windows))]
    {
        let shell = std::env::var("SHELL").unwrap_or_default();
        let shell = if shell.trim().is_empty() {
            "/bin/sh".to_string()
        } else {
            shell
        };
        (shell, vec![])
    }
}

// ─────────────────────────────────────────────────────────────
// 命令
// ─────────────────────────────────────────────────────────────

/// spawn 的返回。除 id 外把 shell / cwd 也带回去，面板顶部能显示
/// 「pwsh · D:\...」——用户得知道自己敲命令打在哪个 shell 里。
///
/// 入参**不收成 struct**：Tauri v2 对「单结构体参数」的命令要求 IPC payload 带一个
/// 与参数同名的键（`{ "args": {...} }`），而本仓前端所有 invoke 都是平铺传键
/// （`invoke('rail_terminal_spawn', { cwd, cols, rows })`）。收成 struct 的后果是
/// 运行时才炸：`Invalid args 'args' ... missing required key args`
/// （2026-11-25 实测：终端面板一开就报「终端起不来」，而 tsc / clippy 全绿——
///  纯运行期契约，静态检查看不出来）。
/// 平铺三个参数与前端天然对齐，也不给调用方留第二种形状。
/// cols / rows 用 `Option`：命令参数缺键时 Tauri 只认 Option，
/// `#[serde(default = ...)]` 在命令参数上不被宏接受。
#[derive(Debug, Serialize)]
pub struct RailTerminalSpawnResult {
    pub id: String,
    pub shell: String,
    pub cwd: String,
    pub cols: u16,
    pub rows: u16,
}

fn default_cols() -> u16 {
    80
}
fn default_rows() -> u16 {
    24
}
fn clamp_dim(v: u16, lo: u16, hi: u16, fallback: u16) -> u16 {
    if v == 0 {
        return fallback;
    }
    v.clamp(lo, hi)
}

/// 解析起始目录。空串 = `work_root()`（与文件 / 变更面板同一个根）。
///
/// 分出来是为了可测：`rail_terminal_spawn` 要 `AppHandle`，测试里造不出来，
/// 而「目录不存在要给可读错误」这条校验值得钉住 —— 用户把项目目录删掉后
/// 面板该说「目录不存在」，不是起一个立刻退出的 shell。
///
/// `resolve_user_path` 不返回 `Result`（绝对路径原样、相对路径拼 work_root），
/// 所以「目录不存在」只能靠 `is_dir()` 判——这一步不能省：openpty 对不存在的
/// cwd 照样成功，shell 一起来就退，用户看到的是面板闪一下就没。
fn resolve_cwd(raw: &str) -> Result<std::path::PathBuf, String> {
    let dir = if raw.trim().is_empty() {
        nuphus::utils::work_root()
    } else {
        nuphus::utils::resolve_user_path(raw)
    };
    if !dir.is_dir() {
        return Err(format!("目录不存在: {}", dir.display()));
    }
    Ok(dir)
}

/// 起一个 shell 会话，返回会话 id。
///
/// 失败（PTY 打不开 / shell 起不来 / 目录不存在）返回 `Err`，由前端在面板里
/// 显示重试按钮——不返回一个「假 id」让后续 write 才炸。
///
/// 参数是**平铺**的而不是一个 struct：见 `RailTerminalSpawnArgs` 上的说明
/// （Tauri v2 的单结构体参数要求 payload 带 `args` 键，前端平铺传会运行时才炸）。
/// cols / rows 用 `Option`：缺键时 Tauri 只认 Option，宏不接受 serde default。
#[tauri::command(async)]
pub fn rail_terminal_spawn(
    app: AppHandle,
    cwd: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
) -> Result<RailTerminalSpawnResult, String> {
    let cols = clamp_dim(cols.unwrap_or(default_cols()), 20, 500, default_cols());
    let rows = clamp_dim(rows.unwrap_or(default_rows()), 4, 200, default_rows());

    let cwd = resolve_cwd(cwd.as_deref().unwrap_or(""))?;
    let (shell, shell_args) = pick_shell();

    let pty = NativePtySystem::default()
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("无法创建伪终端: {e}"))?;

    let mut cmd = CommandBuilder::new(&shell);
    for a in &shell_args {
        cmd.arg(a);
    }
    cmd.cwd(&cwd);
    // ConPTY 自己不设 TERM，git / bat / fd 这些靠 TERM 决定要不要上色的工具
    // 会退回无色。设成 256 色（不上 truecolor：前端只解析 16 色 + 256 索引）。
    cmd.env("TERM", "xterm-256color");

    let child = pty
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("无法启动 {shell}: {e}"))?;

    // writer 只能取一次（portable-pty 的约定），先取后起读线程。
    let writer = pty
        .master
        .take_writer()
        .map_err(|e| format!("无法取得终端写入端: {e}"))?;
    let reader = pty
        .master
        .try_clone_reader()
        .map_err(|e| format!("无法取得终端读取端: {e}"))?;

    let id = Uuid::new_v4().to_string();
    let alive = Arc::new(AtomicBool::new(true));
    let session = Arc::new(TermSession {
        master: Mutex::new(pty.master),
        writer: Mutex::new(writer),
        child: Mutex::new(child),
        shell: shell.clone(),
        cwd: cwd.display().to_string(),
        alive: Arc::clone(&alive),
    });
    lock_sessions().insert(id.clone(), Arc::clone(&session));

    // 读线程：唯一的输出通道。EOF（shell 退出）时推 exit 事件并摘除会话。
    let reader_id = id.clone();
    let reader_alive = Arc::clone(&alive);
    std::thread::Builder::new()
        .name("rail-terminal-reader".to_string())
        .spawn(move || {
            let mut buf = vec![0u8; READ_CHUNK];
            let mut reader = reader;
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let payload = serde_json::json!({
                            "id": reader_id,
                            "data": base64::engine::general_purpose::STANDARD
                                .encode(&buf[..n]),
                        });
                        if app.emit("rail-terminal-data", payload).is_err() {
                            // 前端窗口没了：再读也没人看，直接收工
                            reader_alive.store(false, Ordering::SeqCst);
                            break;
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(e) => {
                        tracing::debug!("[rail-terminal] 读失败 {reader_id}: {e}");
                        break;
                    }
                }
            }
            reader_alive.store(false, Ordering::SeqCst);
            // shell 自己退出（exit / Ctrl-D）：也推一个退出码，前端据此切状态
            let code = session_by_id(&reader_id).map(|s| {
                let mut c = lock_child(&s);
                c.try_wait().ok().flatten().map(|st| st.exit_code())
            });
            let _ = app.emit(
                "rail-terminal-exit",
                serde_json::json!({ "id": reader_id, "code": code.flatten() }),
            );
            lock_sessions().remove(&reader_id);
        })
        .map_err(|e| {
            // 线程起不来：撤掉已注册的会话，别留一个能写不能读的空壳
            lock_sessions().remove(&id);
            let mut c = lock_child(&session);
            let _ = c.kill();
            format!("无法启动输出读取线程: {e}")
        })?;

    // 从会话里回读 shell / cwd，而不是用局部变量：保证「面板显示的」与
    // 「实际跑起来的」永远是同一份（也顺带让这两个字段不是死代码）。
    Ok(RailTerminalSpawnResult {
        id,
        shell: session.shell.clone(),
        cwd: session.cwd.clone(),
        cols,
        rows,
    })
}

/// 从会话表里取一条（读线程收尾用）。
fn session_by_id(id: &str) -> Option<Arc<TermSession>> {
    lock_sessions().get(id).cloned()
}

/// 取一条活会话，或返回可读错误。
fn get_session(id: &str) -> Result<Arc<TermSession>, String> {
    let s = session_by_id(id).ok_or_else(|| "终端会话已结束".to_string())?;
    if !s.alive.load(Ordering::SeqCst) {
        return Err("终端会话已退出".to_string());
    }
    Ok(s)
}

/// 写入用户输入（按键序列）。
///
/// 前端已经把它该发的东西转成字节序列（`\r` / `\x1b[A` / `\x03` …），后端不解释内容 ——
/// 解释按键是前端的事，它才知道焦点在哪个输入框。
#[tauri::command(async)]
pub fn rail_terminal_write(id: String, data: String) -> Result<(), String> {
    let s = get_session(&id)?;
    let mut w = lock_session(&s);
    w.write_all(data.as_bytes())
        .map_err(|e| format!("写入终端失败: {e}"))
}

/// 改变窗口尺寸。前端用 ResizeObserver 实测容器后调用（防抖由前端做）。
#[tauri::command(async)]
pub fn rail_terminal_resize(id: String, cols: u16, rows: u16) -> Result<(), String> {
    let s = get_session(&id)?;
    // guard 必须先绑定成局部再 drop：写成 `lock_master(&s).resize(...)` 会让临时
    // guard 活到块尾，比 `s` 晚析构 → E0597。
    let guard = lock_master(&s);
    guard
        .resize(PtySize {
            rows: clamp_dim(rows, 4, 200, default_rows()),
            cols: clamp_dim(cols, 20, 500, default_cols()),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("调整终端尺寸失败: {e}"))
}

/// 结束会话。幂等：id 不存在时返回 Ok（面板卸载与用户点「关闭」可能各调一次）。
#[tauri::command(async)]
pub fn rail_terminal_kill(id: String) -> Result<(), String> {
    let Some(s) = session_by_id(&id) else {
        return Ok(());
    };
    s.alive.store(false, Ordering::SeqCst);
    let killed = {
        let mut c = lock_child(&s);
        c.kill().is_ok()
    };
    lock_sessions().remove(&id);
    if !killed {
        tracing::debug!("[rail-terminal] kill {id} 时进程已退出");
    }
    Ok(())
}

/// 当前会话数（诊断用：测试与「终端占着不放」的排查）。
#[tauri::command(async)]
pub fn rail_terminal_session_count() -> usize {
    lock_sessions().len()
}

// ─────────────────────────────────────────────────────────────
// 测试
// ─────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_pick_returns_something_runnable() {
        let (shell, _args) = pick_shell();
        assert!(!shell.trim().is_empty(), "shell 名不能为空");
        // 落点必须是绝对路径或裸名（后者靠 PATH 解析），不能带参数拼进去
        assert!(!shell.contains(' '), "shell 不能带空格: {shell}");
    }

    #[test]
    fn clamp_dim_guards_zero_and_extremes() {
        assert_eq!(clamp_dim(0, 20, 500, 80), 80, "0 视为未测量");
        assert_eq!(clamp_dim(5, 20, 500, 80), 20, "小于下限夹上来");
        assert_eq!(clamp_dim(9999, 20, 500, 80), 500, "大于上限夹下来");
        assert_eq!(clamp_dim(120, 20, 500, 80), 120, "区间内原样");
    }

    #[test]
    fn base64_roundtrip_keeps_split_multibyte() {
        // 一个汉字 3 字节。模拟 read 在第二个字节处断开：两段分别编码，
        // 拼回字节后必须还原成同一个字符串（这正是走 base64 的理由）。
        let full = "构建成功".as_bytes();
        let a = &full[..4];
        let b = &full[4..];
        let enc_a = base64::engine::general_purpose::STANDARD.encode(a);
        let enc_b = base64::engine::general_purpose::STANDARD.encode(b);
        // 前端侧：分别 decode 后交给同一个 TextDecoder(stream:true)
        let mut joined = Vec::new();
        for part in [enc_a, enc_b] {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(part)
                .expect("decode");
            joined.extend_from_slice(&bytes);
        }
        assert_eq!(joined, full);
        assert_eq!(String::from_utf8(joined).unwrap(), "构建成功");
    }

    #[test]
    fn write_to_unknown_session_is_error_not_panic() {
        let err = rail_terminal_write("no-such-id".to_string(), "x".to_string()).unwrap_err();
        assert!(err.contains("已结束"), "应给出可读原因: {err}");
    }

    #[test]
    fn resize_unknown_session_is_error_not_panic() {
        assert!(rail_terminal_resize("no-such-id".to_string(), 80, 24).is_err());
    }

    #[test]
    fn kill_unknown_session_is_ok() {
        // 幂等：面板卸载与用户点关闭会各调一次，第二次不许炸
        assert!(rail_terminal_kill("no-such-id".to_string()).is_ok());
    }

    #[test]
    fn resolve_cwd_rejects_missing_dir() {
        let bad =
            std::env::temp_dir().join(format!("nuphus-rail-term-missing-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&bad);
        let err = resolve_cwd(&bad.display().to_string()).unwrap_err();
        assert!(err.contains("目录不存在"), "应明确拒绝: {err}");
    }

    #[test]
    fn resolve_cwd_accepts_existing_dir() {
        let dir = std::env::temp_dir();
        let got = resolve_cwd(&dir.display().to_string()).expect("temp 目录应可用");
        assert!(got.is_dir());
    }

    #[test]
    fn resolve_cwd_empty_falls_back_to_work_root() {
        // work_root() 在测试机上是否真实存在不保证，这里只钉「不报目录不存在」
        // （空串走的是 work_root 而不是报错路径）
        let err = resolve_cwd("   ");
        if let Err(e) = err {
            assert!(!e.contains("目录不存在"), "空串不该走进目录校验: {e}");
        }
    }
}
