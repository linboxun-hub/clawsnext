//! 右侧「文件」面板的目录列举。
//!
//! 前端文件树需要「列一层目录」的能力，而 `src/tools/builtin/file.rs` 的 `ListDir`
//! 是 **agent 工具**（走 ToolRegistry、返回给人看的 JSON 字符串、带 limit/truncated
//! 统计），不是 Tauri command，前端 invoke 不到。这里不重复实现一套遍历，而是
//! 复用同一组判据（相对路径以 `work_root()` 为基准、禁 `..`、隐藏文件过滤），
//! 输出形状改成前端可直接渲染的结构体数组。
//!
//! 为什么不做递归：文件树按「展开哪一层读哪一层」懒加载，一次递归大仓库会把
//! node_modules / target 全走一遍（本仓库实测 7 万+ 文件）。

use serde::Serialize;

/// 目录条目（一层）。`kind` 用字符串而非枚举：前端只做 icon 分流，序列化更省事。
#[derive(Debug, Clone, Serialize)]
pub struct RailDirEntry {
    pub name: String,
    /// 绝对路径（前端点开 / 拖拽都用它，不再自己拼）
    pub path: String,
    /// "dir" | "file"
    pub kind: String,
    /// 文件字节数；目录恒 0
    pub size: u64,
    /// 本地时间 "YYYY-MM-DD HH:mm"；取不到时为空串
    pub mtime: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct RailDirListing {
    /// canonicalize 后的目录绝对路径
    pub path: String,
    pub entries: Vec<RailDirEntry>,
    /// 命中 limit 被截断（提示用户「还有更多」）
    pub truncated: bool,
    /// 因隐藏过滤跳过的条目数
    pub skipped_hidden: usize,
}

/// 单层列举 `path`（相对路径以 `work_root()` 为基准）。
///
/// 目录在前、文件在后，各自按名称排序——文件树的稳定顺序比「读目录顺序」重要，
/// 否则每次刷新条目位置乱跳。
#[tauri::command(async)]
pub fn rail_list_dir(path: String, include_hidden: Option<bool>) -> Result<RailDirListing, String> {
    let include_hidden = include_hidden.unwrap_or(false);
    // 与 ListDir 同一条红线：禁路径穿越
    if path.contains("..") {
        return Err("路径不允许包含 ..".to_string());
    }
    let raw = path.trim();
    let p = if raw.is_empty() {
        nuphus::utils::work_root()
    } else {
        nuphus::utils::resolve_user_path(raw)
    };
    if !p.exists() {
        return Err(format!("目录不存在: {}", p.display()));
    }
    if !p.is_dir() {
        return Err(format!("不是目录: {}", p.display()));
    }
    let abs_root = std::fs::canonicalize(&p).unwrap_or(p);

    // 与 ListDir 同值：一次最多 500 条。文件树是懒加载，500 足够一屏；
    // 上限存在的意义是挡住「列一个装有十万文件的目录」把 IPC 通道堵死。
    const LIMIT: usize = 500;
    let mut entries: Vec<RailDirEntry> = Vec::new();
    let mut truncated = false;
    let mut skipped_hidden = 0usize;

    let read_dir = std::fs::read_dir(&abs_root).map_err(|e| format!("读取目录失败: {e}"))?;
    for ent in read_dir.flatten() {
        let name = ent.file_name().to_string_lossy().to_string();
        // 隐藏过滤：Unix 风格（. 开头）+ Windows 隐藏属性，与 ListDir 一致
        let is_hidden = if name.starts_with('.') {
            true
        } else {
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                ent.metadata()
                    .ok()
                    .map(|m| m.file_attributes() & 0x2 != 0) // FILE_ATTRIBUTE_HIDDEN
                    .unwrap_or(false)
            }
            #[cfg(not(windows))]
            {
                false
            }
        };
        // 隐藏文件：默认过滤，但计数照数（前端要显示「跳过了 N 个隐藏项」）。
        // 折叠成单个 if 是 clippy::collapsible_if 的要求（CI 是 -D warnings）。
        if is_hidden && !include_hidden {
            skipped_hidden += 1;
            continue;
        }
        if entries.len() >= LIMIT {
            truncated = true;
            continue;
        }
        let ent_path = ent.path();
        let is_dir = ent_path.is_dir();
        let (size, mtime) = match ent.metadata() {
            Ok(m) => {
                let size = if is_dir { 0 } else { m.len() };
                let mtime = m
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .and_then(|d| {
                        chrono::DateTime::<chrono::Utc>::from_timestamp(d.as_secs() as i64, 0)
                    })
                    .map(|dt| {
                        dt.with_timezone(&chrono::Local)
                            .format("%Y-%m-%d %H:%M")
                            .to_string()
                    })
                    .unwrap_or_default();
                (size, mtime)
            }
            Err(_) => (0, String::new()),
        };
        entries.push(RailDirEntry {
            name,
            path: ent_path.display().to_string(),
            kind: if is_dir { "dir".into() } else { "file".into() },
            size,
            mtime,
        });
    }

    // 目录在前、各自按名称排序（大小写不敏感，避免 Z 排在 a 前）
    entries.sort_by(|a, b| {
        let ka = if a.kind == "dir" { 0 } else { 1 };
        let kb = if b.kind == "dir" { 0 } else { 1 };
        ka.cmp(&kb)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(RailDirListing {
        path: abs_root.display().to_string(),
        entries,
        truncated,
        skipped_hidden,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_path_traversal() {
        let err = rail_list_dir("../../etc".to_string(), None).unwrap_err();
        assert!(err.contains(".."), "应明确拒绝路径穿越: {err}");
    }

    #[test]
    fn missing_dir_has_readable_error() {
        let err = rail_list_dir("__no_such_dir_xyz__".to_string(), None).unwrap_err();
        assert!(err.contains("目录不存在"), "错误信息应可读: {err}");
    }

    #[test]
    fn lists_work_root_and_sorts_dirs_first() {
        // 用 work_root() 本身：真实存在，且能验证排序口径（目录恒在文件前）
        let listing = rail_list_dir(String::new(), None).expect("work_root 应可列举");
        assert!(!listing.path.is_empty());
        let mut seen_file = false;
        for e in &listing.entries {
            if e.kind == "file" {
                seen_file = true;
            } else if seen_file {
                panic!("目录出现在文件之后: {}", e.name);
            }
        }
        // 隐藏条目被过滤（.git / .nuphus 之类）
        assert!(listing.entries.iter().all(|e| !e.name.starts_with('.')));
    }

    #[test]
    fn include_hidden_keeps_dot_entries() {
        let hidden = rail_list_dir(String::new(), Some(true)).expect("include_hidden 应可列举");
        let visible = rail_list_dir(String::new(), Some(false)).unwrap();
        assert!(
            hidden.entries.len() >= visible.entries.len(),
            "包含隐藏时条目不应更少"
        );
    }
}
