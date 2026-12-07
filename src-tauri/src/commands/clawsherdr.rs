//! ClawsHerdr integration — standalone launcher plus native child-window embedding.

use std::path::PathBuf;
use std::process::{Child, Command};
#[cfg(windows)]
use std::sync::Mutex;

#[cfg(windows)]
use tauri::Manager;
use tauri::{AppHandle, State};

#[derive(Default)]
pub struct ClawsHerdrEmbedState {
    #[cfg(windows)]
    session: Mutex<Option<EmbedSession>>,
}

#[cfg(windows)]
struct EmbedSession {
    child: Option<Child>,
    pid: u32,
    hwnd: isize,
}

fn clawsherdr_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("ClawsHerdr.exe"));
            candidates.push(dir.join("clawsherdr.exe"));
            candidates.push(dir.join("clawsherdr").join("ClawsHerdr.exe"));
        }
    }
    if let Some(local) = dirs::data_local_dir() {
        candidates.push(
            local
                .join("Programs")
                .join("ClawsHerdr")
                .join("ClawsHerdr.exe"),
        );
    }
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    candidates.push(manifest.join("../../clawsherdr/src-tauri/target/debug/clawsherdr.exe"));
    candidates.push(manifest.join("../../clawsherdr/src-tauri/target/release/clawsherdr.exe"));
    candidates
}

fn find_clawsherdr_executable() -> Option<PathBuf> {
    clawsherdr_candidates()
        .into_iter()
        .find(|path| path.is_file())
}

fn spawn_clawsherdr(embedded: bool) -> Result<Child, String> {
    let path = find_clawsherdr_executable()
        .ok_or_else(|| "未找到 ClawsHerdr。请先构建或安装 ClawsHerdr 科研工作台。".to_string())?;
    let mut command = Command::new(path);
    if embedded {
        command.arg("--embed");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
        .spawn()
        .map_err(|error| format!("启动 ClawsHerdr 失败：{error}"))
}

#[tauri::command(async)]
pub fn launch_clawsherdr() -> Result<(), String> {
    spawn_clawsherdr(false).map(|_| ())
}

#[cfg(windows)]
mod windows_embed {
    use super::{ClawsHerdrEmbedState, EmbedSession};
    use std::thread;
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Emitter, Manager};
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetClientRect, GetParent, GetWindowLongPtrW,
        GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, MoveWindow, SetParent,
        SetWindowLongPtrW, SetWindowPos, ShowWindow, GWL_EXSTYLE, GWL_STYLE, SWP_FRAMECHANGED,
        SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE, SW_SHOW, SW_SHOWNOACTIVATE, WS_CAPTION,
        WS_CHILD, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_POPUP,
        WS_SYSMENU, WS_THICKFRAME,
    };

    const EMBED_TOP_BAR_HEIGHT: i32 = 0;

    struct FindWindow {
        pid: u32,
        hwnd: Option<isize>,
    }

    unsafe extern "system" fn enum_window(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let find = &mut *(lparam as *mut FindWindow);
        let mut window_pid = 0;
        GetWindowThreadProcessId(hwnd, &mut window_pid);
        if window_pid != find.pid || !GetParent(hwnd).is_null() {
            return 1;
        }
        let mut class_name = [0u16; 256];
        let class_length = GetClassNameW(hwnd, class_name.as_mut_ptr(), class_name.len() as i32);
        if class_length <= 0 {
            return 1;
        }
        let class_name = String::from_utf16_lossy(&class_name[..class_length as usize]);
        if !class_name.contains("Tauri") {
            return 1;
        }
        find.hwnd = Some(hwnd as isize);
        0
    }

    fn find_window_now(pid: u32) -> Option<isize> {
        let mut find = FindWindow { pid, hwnd: None };
        unsafe {
            EnumWindows(Some(enum_window), &mut find as *mut FindWindow as LPARAM);
        }
        find.hwnd
    }

    fn find_window(pid: u32) -> Option<isize> {
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            if let Some(hwnd) = find_window_now(pid) {
                return Some(hwnd);
            }
            if Instant::now() >= deadline {
                return None;
            }
            thread::sleep(Duration::from_millis(100));
        }
    }

    fn existing_clawsherdr_pids() -> Vec<u32> {
        let mut system = sysinfo::System::new();
        system.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
        system
            .processes()
            .values()
            .filter_map(|process| {
                let name = process.name().to_string_lossy();
                if name.eq_ignore_ascii_case("clawsherdr")
                    || name.eq_ignore_ascii_case("clawsherdr.exe")
                {
                    Some(process.pid().as_u32())
                } else {
                    None
                }
            })
            .collect()
    }

    fn terminate_pid(pid: u32) {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x08000000)
            .status();
    }

    fn position_child(child: isize, parent: isize) {
        unsafe {
            if IsWindow(child as HWND) == 0 || IsWindow(parent as HWND) == 0 {
                return;
            }
            if IsIconic(parent as HWND) != 0 {
                ShowWindow(child as HWND, SW_HIDE);
                return;
            }
            let mut rect = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            GetClientRect(parent as HWND, &mut rect);
            let width = (rect.right - rect.left).max(1);
            let height = (rect.bottom - rect.top - EMBED_TOP_BAR_HEIGHT).max(1);
            MoveWindow(child as HWND, 0, EMBED_TOP_BAR_HEIGHT, width, height, 1);
            if IsWindowVisible(child as HWND) == 0 {
                ShowWindow(child as HWND, SW_SHOWNOACTIVATE);
            }
        }
    }

    fn reparent(child: isize, parent: isize) -> Result<(), String> {
        unsafe {
            if IsWindow(child as HWND) == 0 {
                return Err("ClawsHerdr 窗口未创建成功。".into());
            }
            let style = GetWindowLongPtrW(child as HWND, GWL_STYLE);
            let remove_style = (WS_POPUP
                | WS_CAPTION
                | WS_THICKFRAME
                | WS_MINIMIZEBOX
                | WS_MAXIMIZEBOX
                | WS_SYSMENU) as isize;
            SetWindowLongPtrW(
                child as HWND,
                GWL_STYLE,
                (style & !remove_style) | WS_CHILD as isize,
            );
            let ex_style = GetWindowLongPtrW(child as HWND, GWL_EXSTYLE);
            SetWindowLongPtrW(
                child as HWND,
                GWL_EXSTYLE,
                (ex_style & !(WS_EX_APPWINDOW as isize)) | WS_EX_TOOLWINDOW as isize,
            );
            SetParent(child as HWND, parent as HWND);
            SetWindowPos(
                child as HWND,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED,
            );
            position_child(child, parent);
            ShowWindow(child as HWND, SW_SHOW);
        }
        Ok(())
    }

    fn monitor(app: AppHandle) {
        thread::spawn(move || loop {
            let exited;
            {
                let state = app.state::<ClawsHerdrEmbedState>();
                let mut guard = state
                    .session
                    .lock()
                    .unwrap_or_else(|error| error.into_inner());
                let Some(session) = guard.as_mut() else { break };
                exited = if let Some(child) = session.child.as_mut() {
                    child.try_wait().ok().flatten().is_some()
                } else {
                    unsafe { IsWindow(session.hwnd as HWND) == 0 }
                };
                if !exited {
                    if let Some(window) = app.get_webview_window("main") {
                        if let Ok(hwnd) = window.hwnd() {
                            position_child(session.hwnd, hwnd.0 as isize);
                        }
                    }
                }
            }
            if exited {
                {
                    let state = app.state::<ClawsHerdrEmbedState>();
                    state
                        .session
                        .lock()
                        .unwrap_or_else(|error| error.into_inner())
                        .take();
                }
                let _ = app.emit("clawsherdr-embed-exited", ());
                break;
            }
            thread::sleep(Duration::from_millis(200));
        });
    }

    pub fn embed(app: AppHandle) -> Result<(), String> {
        {
            let state = app.state::<ClawsHerdrEmbedState>();
            if state
                .session
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .is_some()
            {
                return Ok(());
            }
        }
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "主窗口不可用。".to_string())?;
        let parent = window.hwnd().map_err(|error| error.to_string())?.0 as isize;

        for pid in existing_clawsherdr_pids() {
            if let Some(hwnd) = find_window_now(pid) {
                reparent(hwnd, parent)?;
                let state = app.state::<ClawsHerdrEmbedState>();
                let mut guard = state
                    .session
                    .lock()
                    .unwrap_or_else(|error| error.into_inner());
                *guard = Some(EmbedSession {
                    child: None,
                    pid,
                    hwnd,
                });
                drop(guard);
                monitor(app.clone());
                return Ok(());
            }
        }

        let mut child = super::spawn_clawsherdr(true)?;
        let pid = child.id();
        let hwnd = find_window(pid).ok_or_else(|| {
            let _ = child.kill();
            let _ = child.wait();
            "ClawsHerdr 窗口启动超时。".to_string()
        })?;
        if let Err(error) = reparent(hwnd, parent) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
        {
            let state = app.state::<ClawsHerdrEmbedState>();
            let mut guard = state
                .session
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            *guard = Some(EmbedSession {
                child: Some(child),
                pid,
                hwnd,
            });
        }
        monitor(app);
        Ok(())
    }

    pub fn close(state: &ClawsHerdrEmbedState) -> Result<(), String> {
        let session = state
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .take();
        if let Some(session) = session {
            if let Some(mut child) = session.child {
                let _ = child.kill();
                let _ = child.wait();
            } else {
                terminate_pid(session.pid);
            }
        }
        Ok(())
    }
}

#[tauri::command(async)]
pub fn embed_clawsherdr(app: AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    {
        windows_embed::embed(app)
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("当前平台暂不支持主窗口内嵌 ClawsHerdr，请使用独立工作台。".into())
    }
}

#[tauri::command(async)]
pub fn close_clawsherdr(state: State<'_, ClawsHerdrEmbedState>) -> Result<(), String> {
    #[cfg(windows)]
    {
        windows_embed::close(&state)
    }
    #[cfg(not(windows))]
    {
        let _ = state;
        Ok(())
    }
}

pub fn shutdown_embed(app: &AppHandle) {
    #[cfg(windows)]
    {
        windows_embed::close(&app.state::<ClawsHerdrEmbedState>()).ok();
    }
    #[cfg(not(windows))]
    {
        let _ = app;
    }
}
