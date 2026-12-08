//! ClawsNext 官方更新检查与安装。
//!
//! 更新清单地址与 minisign 公钥内置于 `tauri.conf.json`。前端只触发检查或安装，
//! 不接收端点与公钥，避免用户误配到其他项目的发布通道。
//!
//! # 事件
//!
//! * `clawsnext-update-progress` → `{ downloaded, total }`，下载进度
//! * `clawsnext-update-done` → 下载完成（安装随后进行）

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

/// 下载进度事件名（前端 listen 用）。
pub const UPDATE_PROGRESS_EVENT: &str = "clawsnext-update-progress";
/// 下载完成事件名（前端 listen 用）。
pub const UPDATE_DONE_EVENT: &str = "clawsnext-update-done";

/// 检查结果（前端渲染用）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    /// 是否存在比当前版本更新的版本。
    pub available: bool,
    /// 新版本号（available 时有效）。
    pub version: String,
    /// 当前版本号。
    pub current_version: String,
    /// 发布说明（Markdown 原文）。
    pub body: String,
}

/// 下载进度。
#[derive(Debug, Clone, Serialize)]
pub struct UpdateProgress {
    /// **累计**已下载字节数（Rust 侧累加后发，前端只需直接显示）。
    pub downloaded: usize,
    /// 总字节数（服务端未给 Content-Length 时为 None）。
    pub total: Option<u64>,
}

/// 使用编译期配置构造官方 updater。
fn build_updater(app: &AppHandle) -> Result<tauri_plugin_updater::Updater, String> {
    app.updater().map_err(|e| format!("更新器初始化失败: {e}"))
}

/// 检查官方 Release 中的新版本。
#[tauri::command]
pub async fn check_app_update(app: AppHandle) -> Result<AppUpdateInfo, String> {
    let current_version = app.package_info().version.to_string();
    let updater = build_updater(&app)?;
    match updater.check().await {
        Ok(Some(update)) => Ok(AppUpdateInfo {
            available: true,
            version: update.version.clone(),
            current_version,
            body: update.body.clone().unwrap_or_default(),
        }),
        Ok(None) => Ok(AppUpdateInfo {
            available: false,
            version: String::new(),
            current_version,
            body: String::new(),
        }),
        Err(e) => Err(format!("检查更新失败: {e}")),
    }
}

/// 从官方源下载并安装更新，安装过程保留签名校验。
#[tauri::command]
pub async fn install_app_update(app: AppHandle) -> Result<(), String> {
    let updater = build_updater(&app)?;
    let update = updater
        .check()
        .await
        .map_err(|e| format!("检查更新失败: {e}"))?
        .ok_or_else(|| "没有可安装的新版本".to_string())?;

    let progress_handle = app.clone();
    let done_handle = app.clone();
    // 累加放在 Rust 侧：事件是 fire-and-forget，前端可能漏收，
    // 若由前端累加，进度条会随丢包永久偏低。
    let downloaded = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let downloaded_for_cb = downloaded.clone();
    update
        .download_and_install(
            move |chunk, total| {
                let done = downloaded_for_cb.fetch_add(chunk, std::sync::atomic::Ordering::Relaxed)
                    + chunk;
                let _ = progress_handle.emit(
                    UPDATE_PROGRESS_EVENT,
                    UpdateProgress {
                        downloaded: done,
                        total,
                    },
                );
            },
            move || {
                let _ = done_handle.emit(UPDATE_DONE_EVENT, ());
            },
        )
        .await
        .map_err(|e| format!("下载/安装失败: {e}"))?;
    Ok(())
}
