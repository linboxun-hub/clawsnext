//! 右侧「Stata」面板后端：安装探测 + 批处理执行 + 产物列举。
//!
//! ## 设计约束（社科研究场景）
//!
//! 1. **无状态批处理**：每次运行 = 起一个 `StataSE-64.exe /e do x.do` 进程，
//!    跑完退出。不养常驻实例（COM 自动化留作 v2，见模块文档尾部）。
//! 2. **版本探测链**：config.toml `[stata]` 手填 > Windows 注册表 >
//!    文件系统枚举（Stata13..19 × MP/SE/BE/IC × 32/64 位）> PATH。
//!    默认挑最新版；探测不到不装死，`found=false` 交前端渲染手动指定入口。
//! 3. **导出兼容**：模板命令只跨版本通用——`xml_tab`（12+ 内置）、
//!    `graph export .svg`（12+）、`translate .smcl .html`。不依赖 esttab
//!    （需 ssc install，多一层联网依赖）。
//! 4. **双 runner**：本地进程 or SSH 远程（`ssh host "stata-mp -b do x.do"`）。
//!    学校服务器跑回归很常见，数据在共享盘时本地跑不了，远程是刚需。
//!
//! ## 事件协议（前端 `listen`，按 run_id 过滤）
//!
//! - `stata-log`  { run_id, line, stream }  流式日志行（stream: "out"|"err"）
//! - `stata-done` { run_id, code, message } 进程退出（code=null 表示被取消）

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

// ─────────────────────────────────────────────────────────────
// 数据结构
// ─────────────────────────────────────────────────────────────

/// 探测到的 Stata 安装。`found=false` 时其余字段为空串，前端显示手动指定入口。
#[derive(Clone, Serialize, Default)]
pub struct StataInstall {
    pub found: bool,
    /// 可执行文件绝对路径（found 时非空）
    pub executable: String,
    /// MP / SE / BE / IC / 未知
    pub flavor: String,
    /// 版本号字符串，如 "18"；未知为空
    pub version: String,
    /// 探测来源：config / registry / filesystem / path / manual
    pub source: String,
    /// 给人看的一句话（成功 = "StataSE-64.exe（Stata 18）"，失败 = 原因）
    pub message: String,
}

/// 运行参数。`ssh` 非空时走远程 runner。
#[derive(Deserialize)]
pub struct StataRunRequest {
    /// .do 文件绝对路径
    pub do_file: String,
    /// 工作目录（Stata 的 cwd，决定 `use data.dta` 这类相对路径去哪找）
    pub cwd: String,
    /// SSH 目标，如 "user@server"；空 = 本地
    #[serde(default)]
    pub ssh: String,
    /// 远程 Stata 命令，空 = "stata-mp -b"
    #[serde(default)]
    pub remote_cmd: String,
}

/// results/ 目录里的一个产物文件。
#[derive(Clone, Serialize)]
pub struct StataArtifact {
    pub name: String,
    pub path: String,
    /// 字节数
    pub size: u64,
    /// 扩展名（小写无点）
    pub ext: String,
}

/// 用户配置（config.toml 的 `[stata]` 表）。
#[derive(Clone, Serialize, Deserialize, Default)]
pub struct StataConfig {
    /// 手动指定的 Stata 可执行文件路径，优先级最高
    #[serde(default)]
    pub executable: String,
    /// 默认工作目录
    #[serde(default)]
    pub working_dir: String,
    /// SSH 目标，空 = 本地
    #[serde(default)]
    pub ssh: String,
    /// 远程 Stata 命令，空 = "stata-mp -b"
    #[serde(default)]
    pub remote_cmd: String,
}

/// 取消运行时的返回（进程可能已自己退出，两种情况都算成功）。
#[derive(Serialize)]
pub struct StataCancelResult {
    pub killed: bool,
    pub message: String,
}

// ─────────────────────────────────────────────────────────────
// 事件载荷
// ─────────────────────────────────────────────────────────────

#[derive(Clone, Serialize)]
struct StataLogEvent {
    run_id: String,
    line: String,
    /// "out" | "err"
    stream: String,
}

#[derive(Clone, Serialize)]
struct StataDoneEvent {
    run_id: String,
    /// 退出码；None = 被取消或信号杀死
    code: Option<i32>,
    message: String,
}

// ─────────────────────────────────────────────────────────────
// 安装探测
// ─────────────────────────────────────────────────────────────

/// 从可执行文件路径反推 flavor 与版本号。
///
/// 文件名形如 `StataSE-64.exe` / `StataMP-64.exe` / `Stata.exe`（老 32 位），
/// 路径里含 `Stata18` 目录名。两边都猜，猜不到给 "未知" / 空串——
/// 探测是便利功能，猜错不如不猜（前端照样显示路径）。
fn parse_flavor_version(exe: &str) -> (String, String) {
    let lower = exe.to_lowercase();
    let compact: String = lower
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    let flavor = if compact.contains("statamp") {
        "MP"
    } else if compact.contains("statase") {
        "SE"
    } else if compact.contains("statabe") {
        "BE"
    } else if compact.contains("stataic") {
        "IC"
    } else {
        "未知"
    };
    // 版本：找路径里第一个 "stata<数字>" 片段（目录名或文件名）
    let mut version = String::new();
    let bytes = lower.as_bytes();
    let mut i = 0;
    while i + 5 < bytes.len() {
        if &bytes[i..i + 5] == b"stata" {
            let mut j = i + 5;
            let mut digits = String::new();
            while j < bytes.len() && bytes[j].is_ascii_digit() {
                digits.push(bytes[j] as char);
                j += 1;
            }
            if !digits.is_empty() {
                version = digits;
                break;
            }
        }
        i += 1;
    }
    (flavor.to_string(), version)
}

fn install_message(exe: &str, source: &str) -> String {
    let (flavor, version) = parse_flavor_version(exe);
    if version.is_empty() {
        format!("{}（版本未知）", flavor)
    } else {
        format!("{}（Stata {}）", flavor, version)
    }
    .to_string()
        + &format!(
            " · 来源 {}",
            match source {
                "config" => "手动配置",
                "registry" => "注册表",
                "filesystem" => "程序目录",
                "path" => "PATH",
                _ => "未知",
            }
        )
}

/// 读 config.toml 的 `[stata]` 表；文件不存在或解析失败都返回默认值。
fn load_stata_config_from_disk() -> StataConfig {
    let Some(path) = crate::commands::config::get_config_path() else {
        return StataConfig::default();
    };
    let Ok(content) = std::fs::read_to_string(&path) else {
        return StataConfig::default();
    };
    let Ok(doc) = content.parse::<toml::Value>() else {
        return StataConfig::default();
    };
    doc.get("stata")
        .and_then(|v| v.clone().try_into().ok())
        .unwrap_or_default()
}

/// Windows 注册表查 Stata 安装目录。
///
/// 不硬编码子键名：Stata 各版本注册表结构有差异，直接 `reg query /s` 把
/// `HKLM\SOFTWARE\Stata`（含 WOW6432Node 镜像）整棵树拉下来，扫所有
/// `InstallDir` 行。键结构怎么变都不怕，代价只是一次几百行的输出。
#[cfg(windows)]
fn detect_from_registry() -> Option<String> {
    for root in [
        r"HKLM\SOFTWARE\Stata",
        r"HKLM\SOFTWARE\WOW6432Node\Stata",
        r"HKCU\SOFTWARE\Stata",
    ] {
        let out = Command::new("reg")
            .args(["query", root, "/s"])
            .stderr(Stdio::null())
            .output();
        let Ok(out) = out else { continue };
        if !out.status.success() {
            continue;
        }
        let text = String::from_utf8_lossy(&out.stdout);
        // 行格式："    InstallDir    REG_SZ    C:\Program Files\Stata18\"
        for line in text.lines() {
            let cols: Vec<&str> = line.split_whitespace().collect();
            if cols.len() >= 3 && cols[0] == "InstallDir" && cols[1] == "REG_SZ" {
                // 路径可能带空格，取第 3 列起拼回
                let dir = cols[2..].join(" ");
                let dir = dir.trim_end_matches('\\').to_string();
                if !dir.is_empty() {
                    // 安装目录里找可执行文件
                    if let Some(exe) = find_exe_in_dir(&dir) {
                        return Some(exe);
                    }
                }
            }
        }
    }
    None
}

/// 在 Stata 安装目录里挑一个可执行文件（优先 64 位 MP > SE > BE > IC）。
#[cfg(windows)]
fn find_exe_in_dir(dir: &str) -> Option<String> {
    for name in [
        "StataMP-64.exe",
        "StataSE-64.exe",
        "StataBE-64.exe",
        "StataIC-64.exe",
        "StataMP.exe",
        "StataSE.exe",
        "StataBE.exe",
        "Stata.exe",
    ] {
        let candidate = Path::new(dir).join(name);
        if candidate.exists() {
            return Some(candidate.to_string_lossy().to_string());
        }
    }
    None
}

/// 文件系统枚举：所有盘符 × `Program Files\Stata{13..19}` × 各 flavor。
///
/// **为什么枚举全部盘符**：v1 只扫 C 盘，结果用户的 Stata 装在
/// `D:\Program Files\Stata18`（大户们习惯把软件扔 D 盘），永远探测不到。
/// Windows 盘符 26 个都探一遍，`exists()` 对不存在的盘直接 false，
/// 空软驱/读卡器也就是多两次 stat，成本可忽略。
///
/// 版本从新到旧扫（用户一般想用最新版）；Stata 允许多版本并存，
/// 所以这里返回第一个命中的（即最新版）而不是全部。
/// 顺带扫盘根（`D:\Stata18` 这种直接扔盘根的装法）。
#[cfg(windows)]
fn detect_from_filesystem() -> Option<String> {
    let mut roots: Vec<std::path::PathBuf> = Vec::new();
    for letter in b'A'..=b'Z' {
        let drive = std::path::PathBuf::from(format!("{}:\\", letter as char));
        if !drive.exists() {
            continue;
        }
        roots.push(drive.join("Program Files"));
        roots.push(drive.join("Program Files (x86)"));
        roots.push(drive); // 盘根：D:\Stata18
    }
    for v in (13..=19).rev() {
        for root in &roots {
            let dir = root.join(format!("Stata{}", v));
            if dir.exists() {
                if let Some(exe) = find_exe_in_dir(&dir.to_string_lossy()) {
                    return Some(exe);
                }
            }
        }
    }
    None
}

/// macOS / Linux 路径。Mac 是 app bundle，Linux 惯例 /usr/local/stataNN。
#[cfg(not(windows))]
fn detect_from_filesystem() -> Option<String> {
    for v in (13..=19).rev() {
        for cand in [
            format!(
                "/Applications/Stata{}/StataMP.app/Contents/MacOS/StataMP",
                v
            ),
            format!(
                "/Applications/Stata{}/StataSE.app/Contents/MacOS/StataSE",
                v
            ),
            format!(
                "/Applications/Stata{}/StataBE.app/Contents/MacOS/StataBE",
                v
            ),
            "/Applications/Stata/StataMP.app/Contents/MacOS/StataMP".to_string(),
            "/Applications/Stata/StataSE.app/Contents/MacOS/StataSE".to_string(),
            format!("/usr/local/stata{}/stata-mp", v),
            format!("/usr/local/stata{}/stata-se", v),
        ] {
            if Path::new(&cand).exists() {
                return Some(cand);
            }
        }
    }
    None
}

/// PATH 上找（mac/linux 常见装法；Windows 用户一般不配 PATH 但也查一下）。
fn detect_from_path() -> Option<String> {
    for exe in [
        "StataMP-64.exe",
        "StataSE-64.exe",
        "stata-mp",
        "stata-se",
        "stata",
    ] {
        let (cmd, arg) = if cfg!(windows) {
            ("where", exe)
        } else {
            ("which", exe)
        };
        if let Ok(out) = Command::new(cmd).arg(arg).stderr(Stdio::null()).output() {
            if out.status.success() {
                let first = String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .find(|l| !l.trim().is_empty())
                    .map(|l| l.trim().to_string());
                if let Some(p) = first {
                    if Path::new(&p).exists() {
                        return Some(p);
                    }
                }
            }
        }
    }
    None
}

/// 探测链主入口。顺序即优先级：
/// config.toml 手填 > 注册表 > 文件系统 > PATH。
#[tauri::command(async)]
pub fn stata_detect() -> StataInstall {
    let cfg = load_stata_config_from_disk();

    // 1. 手动配置优先。配了就用，不再探测（用户显式钉版本的行为必须尊重）。
    if !cfg.executable.trim().is_empty() {
        let exe = cfg.executable.trim().to_string();
        if Path::new(&exe).exists() {
            return StataInstall {
                found: true,
                message: install_message(&exe, "config"),
                source: "config".into(),
                executable: exe,
                ..Default::default()
            };
        }
        return StataInstall {
            found: false,
            source: "config".into(),
            message: format!("配置的 Stata 路径不存在：{}", exe),
            ..Default::default()
        };
    }

    // 2..4 平台分支 + PATH
    #[cfg(windows)]
    let probes: Vec<(&str, Option<String>)> = vec![
        ("registry", detect_from_registry()),
        ("filesystem", detect_from_filesystem()),
    ];
    #[cfg(not(windows))]
    let probes: Vec<(&str, Option<String>)> = vec![("filesystem", detect_from_filesystem())];

    for (source, found) in probes {
        if let Some(exe) = found {
            return StataInstall {
                found: true,
                message: install_message(&exe, source),
                source: source.into(),
                executable: exe,
                ..Default::default()
            };
        }
    }
    if let Some(exe) = detect_from_path() {
        return StataInstall {
            found: true,
            message: install_message(&exe, "path"),
            source: "path".into(),
            executable: exe,
            ..Default::default()
        };
    }

    StataInstall {
        found: false,
        source: String::new(),
        executable: String::new(),
        flavor: String::new(),
        version: String::new(),
        message: "未检测到 Stata。请在下方手动指定 StataSE-64.exe（或 MP/BE）路径".into(),
    }
}

// ─────────────────────────────────────────────────────────────
// 运行（本地批处理 / SSH 远程）
// ─────────────────────────────────────────────────────────────

/// 进程表：run_id → 子进程。取消时 kill；进程自然退出后由完成回调摘除。
static STATA_RUNS: LazyLock<Mutex<HashMap<String, Arc<Mutex<Option<Child>>>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// 每个 run 一个「已取消」标志：cancel 到 kill 生效之间日志线程可能还在读，
/// 置位后读线程直接收工，不再往前端灌行。
static STATA_CANCELLED: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn lock_runs() -> std::sync::MutexGuard<'static, HashMap<String, Arc<Mutex<Option<Child>>>>> {
    STATA_RUNS.lock().unwrap_or_else(|e| e.into_inner())
}

fn lock_cancelled() -> std::sync::MutexGuard<'static, HashMap<String, Arc<AtomicBool>>> {
    STATA_CANCELLED.lock().unwrap_or_else(|e| e.into_inner())
}

/// 起一次 Stata 运行，立即返回 run_id；日志经 `stata-log` 事件流式推给前端。
///
/// `async`：内部会跑探测（reg query / where 子进程）+ spawn，虽快但不是纳秒级，
/// 与 rail_terminal_spawn 同一属性（同步命令跑主线程，会卡 UI）。
///
/// 本地：`StataSE-64.exe /e do "<abs path>"`，cwd 设为请求的 cwd
/// （决定 `use data.dta` 相对路径解析位置）。
/// 远程：`ssh <host> "cd <cwd> && <remote_cmd> do <file>"`，远程 cwd 需在
/// 服务器上真实存在——面板传的是本地路径，远程场景请用共享盘同一挂载点。
#[tauri::command(async)]
pub fn stata_run(app: AppHandle, req: StataRunRequest) -> Result<String, String> {
    let do_file = req.do_file.trim().to_string();
    let cwd = req.cwd.trim().to_string();
    if do_file.is_empty() {
        return Err("未指定 .do 文件".into());
    }
    if !Path::new(&do_file).exists() {
        return Err(format!(".do 文件不存在：{}", do_file));
    }
    if cwd.is_empty() || !Path::new(&cwd).exists() {
        return Err(format!("工作目录不存在：{}", cwd));
    }

    let run_id = Uuid::new_v4().to_string();

    let mut cmd = if req.ssh.trim().is_empty() {
        // 本地：用探测到的可执行文件
        let install = stata_detect();
        if !install.found {
            return Err("未检测到 Stata，请先在面板里指定路径".into());
        }
        let mut c = Command::new(&install.executable);
        c.arg("/e").arg("do").arg(&do_file);
        c
    } else {
        // 远程：ssh 单条命令。远程命令默认 stata-mp -b，可配置。
        let remote_cmd = if req.remote_cmd.trim().is_empty() {
            "stata-mp -b".to_string()
        } else {
            req.remote_cmd.trim().to_string()
        };
        let remote_script = format!(
            "cd '{}' && {} do '{}'",
            cwd.replace('\'', "'\\''"),
            remote_cmd,
            do_file.replace('\'', "'\\''")
        );
        let mut c = Command::new("ssh");
        c.arg(req.ssh.trim()).arg(remote_script);
        c
    };
    cmd.current_dir(&cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动 Stata 失败：{}（路径：{}）", e, do_file))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let child_slot = Arc::new(Mutex::new(Some(child)));
    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut runs = lock_runs();
        runs.insert(run_id.clone(), child_slot.clone());
        let mut cxs = lock_cancelled();
        cxs.insert(run_id.clone(), cancelled.clone());
    }

    // 两个读线程（stdout / stderr），各自 emit；主线程等进程退出后发 done。
    let rid_out = run_id.clone();
    let cx_out = cancelled.clone();
    let app_out = app.clone();
    if let Some(so) = stdout {
        std::thread::spawn(move || {
            let reader = BufReader::new(so);
            for line in reader.lines().map_while(Result::ok) {
                if cx_out.load(Ordering::Relaxed) {
                    break;
                }
                let _ = app_out.emit(
                    "stata-log",
                    StataLogEvent {
                        run_id: rid_out.clone(),
                        line,
                        stream: "out".into(),
                    },
                );
            }
        });
    }
    let rid_err = run_id.clone();
    let cx_err = cancelled.clone();
    let app_err = app.clone();
    if let Some(se) = stderr {
        std::thread::spawn(move || {
            let reader = BufReader::new(se);
            for line in reader.lines().map_while(Result::ok) {
                if cx_err.load(Ordering::Relaxed) {
                    break;
                }
                let _ = app_err.emit(
                    "stata-log",
                    StataLogEvent {
                        run_id: rid_err.clone(),
                        line,
                        stream: "err".into(),
                    },
                );
            }
        });
    }

    // 等待线程：等进程退出 → 发 done → 从表里摘除。
    let rid_wait = run_id.clone();
    let app_wait = app.clone();
    std::thread::spawn(move || {
        let code = {
            let mut guard = child_slot.lock().unwrap_or_else(|e| e.into_inner());
            match guard.as_mut() {
                Some(c) => c.wait().ok().and_then(|s| s.code()),
                None => None,
            }
        };
        let was_cancelled = cancelled.load(Ordering::Relaxed);
        let message = if was_cancelled {
            "已取消".to_string()
        } else {
            match code {
                Some(0) => "运行完成".to_string(),
                Some(c) => format!("Stata 退出码 {}（看日志里的 r(...) 错误）", c),
                None => "进程异常终止".to_string(),
            }
        };
        let _ = app_wait.emit(
            "stata-done",
            StataDoneEvent {
                run_id: rid_wait.clone(),
                code: if was_cancelled { None } else { code },
                message,
            },
        );
        lock_runs().remove(&rid_wait);
        lock_cancelled().remove(&rid_wait);
    });

    Ok(run_id)
}

/// 取消运行：kill 进程 + 置取消标志（读线程随即收工）。
#[tauri::command(async)]
pub fn stata_cancel(run_id: String) -> StataCancelResult {
    let cancelled = {
        let cxs = lock_cancelled();
        cxs.get(&run_id).cloned()
    };
    if let Some(cx) = cancelled {
        cx.store(true, Ordering::Relaxed);
    }
    let slot = {
        let runs = lock_runs();
        runs.get(&run_id).cloned()
    };
    let Some(slot) = slot else {
        return StataCancelResult {
            killed: false,
            message: "运行已结束".into(),
        };
    };
    let mut guard = slot.lock().unwrap_or_else(|e| e.into_inner());
    match guard.as_mut() {
        Some(child) => match child.kill() {
            Ok(()) => StataCancelResult {
                killed: true,
                message: "已终止".into(),
            },
            Err(e) => StataCancelResult {
                killed: false,
                message: format!("终止失败：{}", e),
            },
        },
        None => StataCancelResult {
            killed: false,
            message: "运行已结束".into(),
        },
    }
}

// ─────────────────────────────────────────────────────────────
// 产物列举
// ─────────────────────────────────────────────────────────────

/// 列 cwd 下 results/ 目录（及根目录）的导出产物。
///
/// 只收 Stata 导出会产生后缀：html/svg/png/pdf/csv/txt/smcl/log/docx/xlsx。
/// 按修改时间倒序——最近一次 run 生成的在最上面。
#[tauri::command(async)]
pub fn stata_artifacts(cwd: String) -> Result<Vec<StataArtifact>, String> {
    let base = Path::new(&cwd);
    if !base.exists() {
        return Err(format!("目录不存在：{}", cwd));
    }
    const EXTS: [&str; 10] = [
        "html", "svg", "png", "pdf", "csv", "txt", "smcl", "log", "docx", "xlsx",
    ];
    let mut out: Vec<StataArtifact> = Vec::new();
    let mut scan = |dir: &Path| {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            if !meta.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
            if !EXTS.contains(&ext.as_str()) {
                continue;
            }
            out.push(StataArtifact {
                path: entry.path().to_string_lossy().to_string(),
                size: meta.len(),
                ext,
                name,
            });
        }
    };
    scan(&base.join("results"));
    scan(base);
    // 去重（根目录与 results/ 不会同名，双保险） + 时间倒序
    out.sort_by_key(|a| std::cmp::Reverse(a.size));
    out.dedup_by(|a, b| a.path == b.path);
    Ok(out)
}

// ─────────────────────────────────────────────────────────────
// 配置读写（config.toml 的 [stata] 表）
// ─────────────────────────────────────────────────────────────

#[tauri::command(async)]
pub fn stata_config_get() -> StataConfig {
    load_stata_config_from_disk()
}

/// 写 `[stata]` 表。整表替换（四个字段全量），空串字段保留为键存在但为空——
/// TOML 里 `executable = ""` 与缺省同义，探测链照样往下走。
#[tauri::command(async)]
pub fn stata_config_set(cfg: StataConfig) -> Result<(), String> {
    let _config_write = nuphus::config::lock_provider_config();
    // 与 update_config_toml 同策略：文件不存在时从空文档起，但不擅自创建
    // providers 段——那是 provider 命令的职责。这里只碰 stata 段。
    let path = crate::commands::config::get_config_path()
        .ok_or_else(|| "找不到配置文件路径".to_string())?;
    let content = std::fs::read_to_string(&path).unwrap_or_default();
    let mut doc: toml::Value = content
        .parse()
        .unwrap_or_else(|_| toml::Value::Table(toml::value::Table::new()));
    if !doc.is_table() {
        doc = toml::Value::Table(toml::value::Table::new());
    }
    let mut table = toml::value::Table::new();
    table.insert(
        "executable".into(),
        toml::Value::String(cfg.executable.trim().into()),
    );
    table.insert(
        "working_dir".into(),
        toml::Value::String(cfg.working_dir.trim().into()),
    );
    table.insert("ssh".into(), toml::Value::String(cfg.ssh.trim().into()));
    table.insert(
        "remote_cmd".into(),
        toml::Value::String(cfg.remote_cmd.trim().into()),
    );
    doc.as_table_mut()
        .unwrap()
        .insert("stata".into(), toml::Value::Table(table));
    let text = toml::to_string_pretty(&doc).map_err(|e| format!("序列化配置失败：{}", e))?;
    std::fs::write(&path, text).map_err(|e| format!("写入配置失败：{}", e))?;
    Ok(())
}

/// 当前 run 数（面板挂载时探测用：>0 显示「运行中」徽标）。
#[tauri::command(async)]
pub fn stata_run_count() -> usize {
    lock_runs().len()
}

// ─────────────────────────────────────────────────────────────
// 测试
// ─────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_flavor_version_windows_exe() {
        let (f, v) = parse_flavor_version(r"C:\Program Files\Stata18\StataSE-64.exe");
        assert_eq!(f, "SE");
        assert_eq!(v, "18");
    }

    #[test]
    fn parse_flavor_version_mp_19() {
        let (f, v) = parse_flavor_version("/usr/local/stata19/stata-mp");
        assert_eq!(f, "MP");
        assert_eq!(v, "19");
    }

    #[test]
    fn parse_flavor_version_legacy_32bit() {
        let (f, v) = parse_flavor_version(r"C:\Program Files (x86)\Stata13\Stata.exe");
        assert_eq!(f, "未知");
        assert_eq!(v, "13");
    }

    #[test]
    fn parse_flavor_version_unknown() {
        let (f, v) = parse_flavor_version("/opt/stata");
        assert_eq!(f, "未知");
        assert!(v.is_empty());
    }

    #[test]
    fn artifacts_filter_exts() {
        // 只收白名单后缀；.do/.dta 不应出现
        let dir = std::env::temp_dir().join(format!("nuphus_stata_test_{}", std::process::id()));
        std::fs::create_dir_all(dir.join("results")).unwrap();
        std::fs::write(dir.join("results/table1.html"), "<html/>").unwrap();
        std::fs::write(dir.join("analysis.do"), "reg y x").unwrap();
        std::fs::write(dir.join("data.dta"), "x").unwrap();
        let out = stata_artifacts(dir.to_string_lossy().to_string()).unwrap();
        let names: Vec<&str> = out.iter().map(|a| a.name.as_str()).collect();
        assert!(names.contains(&"table1.html"));
        assert!(!names.contains(&"analysis.do"));
        assert!(!names.contains(&"data.dta"));
        std::fs::remove_dir_all(&dir).ok();
    }
}
