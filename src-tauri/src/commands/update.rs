//! ClawsNext 更新检查 —— 更新源**由用户自配**，默认不连接任何官方源。
//!
//! # 为什么必须换掉编译期端点
//!
//! ClawsNext 没有自有更新服务器。若沿用上游的更新端点，「检查更新」会拉到
//! **别人的**安装包，而「下载并安装」会直接用它覆盖本应用 —— 这不是显示瑕疵，
//! 是会把用户程序替换掉的数据安全问题。
//!
//! 因此：
//!   * 编译期 `tauri.conf.json` 的 `updater.endpoints` 指向 `.invalid` 保留域名
//!     （RFC 2606 保证永不可解析），任何走编译期路径的调用都只会失败，不会外联；
//!   * 真正可用的检查/下载/安装走本模块的动态 endpoint + pubkey（用户自建源），
//!     前端不再直接调用 `plugin:updater|check`（那条路径固定用编译期端点）。
//!
//! # 事件
//!
//! * `clawsnext-update-progress` → `{ chunk, total }`，下载进度
//! * `clawsnext-update-done` → 下载完成（安装随后进行）

use serde::Serialize;
use tauri::{AppHandle, Emitter, Url};
use tauri_plugin_updater::UpdaterExt;

/// 下载进度事件名（前端 listen 用）。
pub const UPDATE_PROGRESS_EVENT: &str = "clawsnext-update-progress";
/// 下载完成事件名（前端 listen 用）。
pub const UPDATE_DONE_EVENT: &str = "clawsnext-update-done";

/// 检查结果（前端渲染用）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    /// 是否配置了更新源。未配置时其余字段无意义。
    pub configured: bool,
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

/// 归一化用户填的 endpoint：空串视为未配置；裸域名补 https://。
fn normalize_endpoint(raw: Option<String>) -> Option<String> {
    let value = raw?.trim().to_string();
    if value.is_empty() {
        return None;
    }
    let with_scheme = if value.starts_with("http://") || value.starts_with("https://") {
        value
    } else {
        format!("https://{value}")
    };
    Some(with_scheme)
}

/// 构造 updater：动态 endpoint（覆盖编译期）+ 可选 pubkey（覆盖编译期公钥）。
///
/// pubkey 缺省时沿用编译期 `tauri.conf.json` 的公钥 —— 用户自建源需要用与之
/// 配对的私钥签名，否则签名校验会失败（这是刻意的安全默认，不静默降级）。
fn build_updater(
    app: &AppHandle,
    endpoint: Option<String>,
    pubkey: Option<String>,
) -> Result<tauri_plugin_updater::Updater, String> {
    let Some(endpoint) = normalize_endpoint(endpoint) else {
        return Err("未配置更新源".to_string());
    };
    let url = Url::parse(&endpoint).map_err(|e| format!("更新源地址无效: {e}"))?;
    let mut builder = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| format!("更新源配置失败: {e}"))?;
    if let Some(pk) = pubkey
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
    {
        builder = builder.pubkey(pk);
    }
    builder
        .build()
        .map_err(|e| format!("更新器初始化失败: {e}"))
}

/// 检查更新。未配置更新源 → `configured: false`（不是错误，前端据此显示配置引导）。
#[tauri::command]
pub async fn check_app_update(
    app: AppHandle,
    endpoint: Option<String>,
    pubkey: Option<String>,
) -> Result<AppUpdateInfo, String> {
    let current_version = app.package_info().version.to_string();
    let Some(raw_endpoint) = endpoint else {
        return Ok(AppUpdateInfo {
            configured: false,
            available: false,
            version: String::new(),
            current_version,
            body: String::new(),
        });
    };
    if raw_endpoint.trim().is_empty() {
        return Ok(AppUpdateInfo {
            configured: false,
            available: false,
            version: String::new(),
            current_version,
            body: String::new(),
        });
    }

    let updater = build_updater(&app, Some(raw_endpoint), pubkey)?;
    match updater.check().await {
        Ok(Some(update)) => Ok(AppUpdateInfo {
            configured: true,
            available: true,
            version: update.version.clone(),
            current_version,
            body: update.body.clone().unwrap_or_default(),
        }),
        Ok(None) => Ok(AppUpdateInfo {
            configured: true,
            available: false,
            version: String::new(),
            current_version,
            body: String::new(),
        }),
        Err(e) => Err(format!("检查更新失败: {e}")),
    }
}

/// 下载并安装更新。走用户自配源，**不会**碰编译期的上游端点。
#[tauri::command]
pub async fn install_app_update(
    app: AppHandle,
    endpoint: Option<String>,
    pubkey: Option<String>,
) -> Result<(), String> {
    let updater = build_updater(&app, endpoint, pubkey)?;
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
