//! 右侧「变更 / 提交」面板的 Git 后端。
//!
//! 全仓原本**没有任何 git 能力**（grep 只剩 `skill_install_git` 这个技能安装入口），
//! 这两个面板要从零补。这里选择 shell 调 `git` CLI 而不是引 `git2` crate：
//!   · 不加编译依赖：git2 带 libgit2 静态库，Windows 上要多一份构建脚本与链接配置，
//!     而这里用到的能力（status / diff / stage / commit）CLI 全都有；
//!   · 行为与用户终端一致：同一个仓库、同一份 config，不会出现「面板说干净、
//!     `git status` 说有改动」的分裂；
//!   · 代价：多一次进程往返（每次命令 10~30ms），面板操作频率远低于此，可接受。
//!
//! 命令一律带 `-c core.quotepath=false`：否则非 ASCII 路径（中文目录名）会被
//! 反向引号转义，前端拿到的是 `\344\275\240` 而不是真名。

use serde::Serialize;
use std::process::Command;

/// 仓库状态总览。「is_repo=false」时其余字段为空——前端据此显示「不是 git 仓库」。
#[derive(Debug, Clone, Serialize)]
pub struct RailGitStatus {
    pub is_repo: bool,
    /// 仓库根（canonicalize 后的绝对路径）
    pub root: String,
    /// 当前分支名；detached HEAD 时为空串
    pub branch: String,
    /// 未跟踪文件数（`??`）
    pub untracked: usize,
    pub files: Vec<RailGitFile>,
    /// `git` 不可用 / 非仓库时的可读原因（is_repo=true 时为 None）
    pub error: Option<String>,
}

/// 单个变更文件。status 取 git 的两字母码（XY），另给派生字段方便前端分流。
#[derive(Debug, Clone, Serialize)]
pub struct RailGitFile {
    pub path: String,
    /// git porcelain 的两字母状态码，如 "M " / " M" / "??" / "A " /"D "
    pub status: String,
    /// 已进暂存区（X 位非空格非 ?）
    pub staged: bool,
    /// 新增行数；二进制文件或新文件为 None
    pub additions: Option<u32>,
    /// 删除行数
    pub deletions: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RailGitDiff {
    pub path: String,
    /// 统一 diff 全文（可能很长，前端自己截断展示）
    pub text: String,
    pub additions: u32,
    pub deletions: u32,
    /// 二进制文件：git 说 "Binary files differ"，没有可显示的行
    pub binary: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct RailGitCommitResult {
    pub ok: bool,
    /// commit 成功时的短 hash；失败为 None
    pub short_hash: Option<String>,
    pub message: String,
}

/// 统一执行入口：所有命令都在 `root` 下跑，并强制英文输出
/// （`-c i18n.*` + `LC_ALL=C`，避免中文 git 提示把解析打乱）。
///
/// 分出 `root` 参数是为了可测：命令版固定用 `work_root()`，而测试要在临时目录里
/// 自己 `git init` 一个仓库——否则测试会依赖开发机配置的 project_dir
/// （实测：用户把项目目录配成 `D:\nuphus`，那不是 git 仓库，happy path 直接挂）。
fn git_at(root: &std::path::Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(root);
    cmd.args(["-c", "core.quotepath=false"]);
    cmd.args(args);
    cmd.env("LC_ALL", "C");
    cmd.env("GIT_TERMINAL_PROMPT", "0"); // 永不为凭证弹窗卡住面板
    let out = cmd
        .output()
        .map_err(|e| format!("无法执行 git（是否已安装并在 PATH 中？）: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!(
            "git {} 失败: {}",
            args.first().copied().unwrap_or(""),
            stderr.trim()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// 命令版：固定在本机工作目录（work_root）下执行。
fn git(args: &[&str]) -> Result<String, String> {
    git_at(&nuphus::utils::work_root(), args)
}

/// 解析 `git status --porcelain` 的一行：`XY<space>path`
/// 路径可能被引号包裹（`core.quotepath=false` 时仅特殊字符触发），统一去引号。
fn parse_status_line(line: &str) -> Option<(String, String)> {
    if line.len() < 4 {
        return None;
    }
    let xy = line[..2].to_string();
    let mut path = line[3..].trim().to_string();
    // 重命名/复制的 old -> new 形式：面板只关心新路径
    if let Some(idx) = path.find(" -> ") {
        path = path[idx + 4..].to_string();
    }
    if path.len() >= 2 && path.starts_with('"') && path.ends_with('"') {
        path = path[1..path.len() - 1].to_string();
    }
    Some((xy, path))
}

/// 从 `git diff --numstat` 取每个文件的增删行数。
/// 输出形如 `3\t1\tsrc/a.rs`；二进制文件是 `-\t-\tpath`。
fn parse_numstat(text: &str) -> std::collections::HashMap<String, (Option<u32>, Option<u32>)> {
    let mut map = std::collections::HashMap::new();
    for line in text.lines() {
        let mut it = line.splitn(3, '\t');
        let add = it.next();
        let del = it.next();
        let path = it.next();
        let (Some(add), Some(del), Some(path)) = (add, del, path) else {
            continue;
        };
        let parse = |s: &str| {
            if s == "-" {
                None
            } else {
                s.parse::<u32>().ok()
            }
        };
        // 重命名形式 `old => new`：与 status 一致，只留新路径
        let owned = if let Some(idx) = path.find(" -> ") {
            path[idx + 4..].to_string()
        } else {
            path.to_string()
        };
        map.insert(owned, (parse(add), parse(del)));
    }
    map
}

/// 仓库状态 + 变更文件列表（含暂存与未暂存的增删行数）。
pub fn status_at(root: &std::path::Path) -> RailGitStatus {
    // 先确认是仓库：`rev-parse --show-toplevel` 失败即非仓库
    let repo_root = match git_at(root, &["rev-parse", "--show-toplevel"]) {
        Ok(s) => s.trim().to_string(),
        Err(e) => {
            return RailGitStatus {
                is_repo: false,
                root: String::new(),
                branch: String::new(),
                untracked: 0,
                files: vec![],
                error: Some(e),
            }
        }
    };
    let branch = git_at(root, &["rev-parse", "--abbrev-ref", "HEAD"])
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let porcelain = match git_at(root, &["status", "--porcelain"]) {
        Ok(s) => s,
        Err(e) => {
            return RailGitStatus {
                is_repo: true,
                root: repo_root,
                branch,
                untracked: 0,
                files: vec![],
                error: Some(e),
            }
        }
    };

    // 增删行数分两次取：未暂存看 worktree，已暂存看 index。
    // 单个文件只展示一份，故已暂存的用 index 侧数字、未暂存的用 worktree 侧。
    let unstaged = parse_numstat(&git_at(root, &["diff", "--numstat"]).unwrap_or_default());
    let staged =
        parse_numstat(&git_at(root, &["diff", "--cached", "--numstat"]).unwrap_or_default());

    let mut files = Vec::new();
    let mut untracked = 0usize;
    for line in porcelain.lines() {
        let Some((status, path)) = parse_status_line(line) else {
            continue;
        };
        if status == "??" {
            untracked += 1;
        }
        let is_staged = !status.starts_with(' ') && status != "??";
        // 取哪一侧的数字：已暂存的文件读 index，未暂存的读 worktree
        let nums = if is_staged {
            staged.get(&path).or_else(|| unstaged.get(&path))
        } else {
            unstaged.get(&path).or_else(|| staged.get(&path))
        };
        let (additions, deletions) = match nums {
            Some((a, d)) => (*a, *d),
            None => (None, None),
        };
        files.push(RailGitFile {
            path,
            status,
            staged: is_staged,
            additions,
            deletions,
        });
    }
    RailGitStatus {
        is_repo: true,
        root: repo_root,
        branch,
        untracked,
        files,
        error: None,
    }
}

/// 仓库状态（命令入口，固定 work_root）。
#[tauri::command(async)]
pub fn rail_git_status() -> RailGitStatus {
    status_at(&nuphus::utils::work_root())
}

/// 单个文件的 diff 全文。`staged` 决定看 index 还是 worktree。
#[tauri::command(async)]
pub fn rail_git_diff(path: String, staged: bool) -> Result<RailGitDiff, String> {
    let mut args = vec!["diff", "--no-color", "--no-ext-diff"];
    if staged {
        args.push("--cached");
    }
    args.push("--");
    args.push(&path);
    let text = git(&args)?;
    let mut additions = 0u32;
    let mut deletions = 0u32;
    let mut binary = false;
    for line in text.lines() {
        if line.starts_with("Binary files") {
            binary = true;
        } else if line.starts_with('+') && !line.starts_with("+++") {
            additions += 1;
        } else if line.starts_with('-') && !line.starts_with("---") {
            deletions += 1;
        }
    }
    Ok(RailGitDiff {
        path,
        text,
        additions,
        deletions,
        binary,
    })
}

/// 暂存 / 取消暂存。`paths` 为空 = 全部（`git add -A` / `git reset`）。
#[tauri::command(async)]
pub fn rail_git_stage(paths: Vec<String>, stage: bool) -> Result<(), String> {
    if paths.is_empty() {
        return if stage {
            git(&["add", "-A"]).map(|_| ())
        } else {
            git(&["reset"]).map(|_| ())
        };
    }
    let mut args: Vec<&str> = if stage {
        vec!["add", "--"]
    } else {
        vec!["reset", "-q", "--"]
    };
    for p in &paths {
        args.push(p);
    }
    git(&args).map(|_| ())
}

/// 提交。空 message 直接拒（后端也要挡，不能只靠前端 disabled）。
///
/// 参数平铺而不是一个 struct：Tauri v2 的「单结构体参数」命令要求 IPC payload 带
/// 与参数同名的键（`{ "args": {...} }`），而前端是平铺传的
/// （`invoke('rail_git_commit', { message, staged_only })`）。收成 struct 只会在
/// 点「提交」时炸 `missing required key args`——编译期完全看不出来。
/// 同一个坑在 rail_terminal_spawn 上踩过一遍（2026-11-25），这里不再留。
#[tauri::command(async)]
pub fn rail_git_commit(message: String, staged_only: bool) -> Result<RailGitCommitResult, String> {
    let message = message.trim().to_string();
    if message.is_empty() {
        return Err("提交信息不能为空".to_string());
    }
    let mut cmd_args: Vec<&str> = vec!["commit", "-m", &message];
    if !staged_only {
        cmd_args.push("-a");
    }
    git(&cmd_args)?;
    let short_hash = git(&["rev-parse", "--short", "HEAD"])
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    Ok(RailGitCommitResult {
        ok: true,
        short_hash: Some(short_hash),
        message,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};

    /// 在临时目录里 `git init` 一个仓库，返回其路径。
    ///
    /// 为什么必须自建：`rail_git_status()` 用的是 `work_root()`，而那取决于开发机
    /// 配置的 project_dir（实测用户配成 `D:\nuphus`，不是 git 仓库）—— happy path
    /// 会随机器变。测试自己建仓库才与外部配置无关。
    fn temp_repo(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("nuphus-rail-git-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("建临时目录");
        // git init 需要 user.email / user.name，否则后续 commit 失败
        git_at(&dir, &["init", "-q"]).expect("git init");
        git_at(&dir, &["config", "user.email", "test@example.com"]).expect("config email");
        git_at(&dir, &["config", "user.name", "Test"]).expect("config name");
        dir
    }

    fn write(dir: &Path, name: &str, body: &str) {
        let p = dir.join(name);
        if let Some(parent) = p.parent() {
            std::fs::create_dir_all(parent).expect("建子目录");
        }
        std::fs::write(p, body).expect("写文件");
    }

    #[test]
    fn parses_porcelain_two_letter_codes() {
        assert_eq!(parse_status_line(" M src/a.rs").unwrap().1, "src/a.rs");
        assert_eq!(parse_status_line("M  src/a.rs").unwrap().0, "M ");
        assert_eq!(parse_status_line("?? new.txt").unwrap().0, "??");
        assert_eq!(parse_status_line("A  added.txt").unwrap().1, "added.txt");
    }

    #[test]
    fn rename_keeps_new_path() {
        // `R  old -> new`：面板只关心新路径
        let (xy, path) = parse_status_line("R  old.rs -> new.rs").unwrap();
        assert_eq!(path, "new.rs");
        assert_eq!(xy, "R ");
    }

    #[test]
    fn numstat_handles_binary_and_missing() {
        let map = parse_numstat("3\t1\tsrc/a.rs\n-\t-\timg.png\n");
        assert_eq!(map.get("src/a.rs"), Some(&(Some(3), Some(1))));
        assert_eq!(map.get("img.png"), Some(&(None, None)));
        assert_eq!(map.get("nope"), None);
    }

    #[test]
    fn status_on_temp_repo_lists_modified_and_untracked() {
        let dir = temp_repo("status");
        write(&dir, "a.txt", "one\ntwo\nthree\n");
        git_at(&dir, &["add", "a.txt"]).unwrap();
        git_at(&dir, &["commit", "-q", "-m", "init"]).unwrap();

        // 改一个已跟踪文件 + 加一个未跟踪文件
        write(&dir, "a.txt", "one\nTWO\nthree\nfour\n");
        write(&dir, "b.txt", "brand new\n");

        let s = status_at(&dir);
        assert!(s.is_repo, "应识别为 git 仓库: {:?}", s.error);
        assert!(!s.branch.is_empty(), "应拿到分支名");
        assert_eq!(s.untracked, 1, "应数到一个未跟踪文件");

        let a = s
            .files
            .iter()
            .find(|f| f.path == "a.txt")
            .expect("a.txt 应在列表里");
        assert_eq!(a.status, " M");
        assert!(!a.staged, "未 add 过 → 不在暂存区");
        assert_eq!(a.additions, Some(2), "改后多两行");
        assert_eq!(a.deletions, Some(1), "删了一行");

        let b = s
            .files
            .iter()
            .find(|f| f.path == "b.txt")
            .expect("b.txt 应在列表里");
        assert_eq!(b.status, "??");
        assert!(!b.staged);
        // 未跟踪文件没有 numstat → 增删为 None（前端不显示 +0 -0）
        assert_eq!(b.additions, None);
    }

    #[test]
    fn stage_then_status_shows_it_in_index() {
        let dir = temp_repo("stage");
        write(&dir, "a.txt", "v1\n");
        git_at(&dir, &["add", "a.txt"]).unwrap();
        git_at(&dir, &["commit", "-q", "-m", "init"]).unwrap();
        write(&dir, "a.txt", "v2\n");

        // 暂存前：工作区态
        let before = status_at(&dir);
        assert!(!before.files[0].staged);
        assert_eq!(before.files[0].status, " M");

        git_at(&dir, &["add", "a.txt"]).unwrap();
        let after = status_at(&dir);
        assert!(after.files[0].staged, "add 之后应进暂存区");
        assert_eq!(after.files[0].status, "M ");
        assert_eq!(after.files[0].additions, Some(1));
    }

    #[test]
    fn diff_of_modified_file_has_additions_and_deletions() {
        let dir = temp_repo("diff");
        write(&dir, "a.txt", "one\ntwo\n");
        git_at(&dir, &["add", "a.txt"]).unwrap();
        git_at(&dir, &["commit", "-q", "-m", "init"]).unwrap();
        write(&dir, "a.txt", "one\nTWO\nthree\n");

        // 与 rail_git_diff 同一套统计逻辑，只是显式给 root
        let text = git_at(
            &dir,
            &["diff", "--no-color", "--no-ext-diff", "--", "a.txt"],
        )
        .unwrap();
        assert!(text.contains("+three"), "diff 应含新增行: {text}");
        assert!(text.contains("-two"), "diff 应含删除行: {text}");
    }

    #[test]
    fn commit_rejects_empty_message() {
        let err = rail_git_commit("   ".to_string(), true).unwrap_err();
        assert!(err.contains("提交信息"), "应明确拒绝空信息: {err}");
    }

    #[test]
    fn non_repo_dir_reports_not_a_repo() {
        let dir =
            std::env::temp_dir().join(format!("nuphus-rail-git-nonrepo-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let s = status_at(&dir);
        assert!(!s.is_repo, "非仓库应报告 is_repo=false");
        assert!(s.error.is_some(), "应带可读原因");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
