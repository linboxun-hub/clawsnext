//! Automatic CAPTCHA handling for browser automation.
//!
//! The pipeline is deliberately conservative: detect a visible challenge, solve
//! only supported image/slider shapes, submit once, verify the result, and retry
//! at most once. Unsupported challenges are reported instead of being hammered.

pub mod detect;
pub mod image;
pub mod provider;
pub mod slider;

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use uuid::Uuid;

use crate::browser::BrowserClient;
use crate::config::captcha::{CaptchaProvider, CaptchaSettings};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChallengeKind {
    Image,
    Slider,
    Unsupported,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Challenge {
    pub kind: ChallengeKind,
    /// Frame id from `Page.getFrameTree`; the main frame is a real id too.
    pub frame_id: String,
    pub container_selector: String,
    #[serde(default)]
    pub image_selector: Option<String>,
    #[serde(default)]
    pub input_selector: Option<String>,
    #[serde(default)]
    pub submit_selector: Option<String>,
    #[serde(default)]
    pub refresh_selector: Option<String>,
    #[serde(default)]
    pub handle_selector: Option<String>,
    #[serde(default)]
    pub track_selector: Option<String>,
    #[serde(default)]
    pub image_selectors: Vec<String>,
    #[serde(default)]
    pub provider: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct HandleResult {
    pub detected: usize,
    pub solved: usize,
    pub unsupported: usize,
    pub notes: Vec<String>,
}

impl HandleResult {
    pub fn summary(&self) -> String {
        if self.detected == 0 {
            return String::new();
        }
        let mut parts = vec![format!("detected={}", self.detected)];
        if self.solved > 0 {
            parts.push(format!("solved={}", self.solved));
        }
        if self.unsupported > 0 {
            parts.push(format!("unsupported={}", self.unsupported));
        }
        for note in &self.notes {
            parts.push(note.clone());
        }
        format!("── CAPTCHA: {} ──", parts.join(" · "))
    }
}

pub(crate) struct TempImage {
    path: PathBuf,
}

impl TempImage {
    pub(crate) fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        let path = std::env::temp_dir().join(format!("nuphus-captcha-{}.png", Uuid::new_v4()));
        std::fs::write(&path, bytes).map_err(|e| format!("write CAPTCHA image failed: {e}"))?;
        Ok(Self { path })
    }

    pub(crate) fn path(&self) -> String {
        self.path.to_string_lossy().into_owned()
    }
}

impl Drop for TempImage {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

fn settings() -> CaptchaSettings {
    let mut settings = crate::config::UserPreferences::load().captcha;
    settings.normalize();
    settings
}

fn should_auto_trigger(tool_name: &str) -> bool {
    matches!(
        tool_name,
        "browser_navigate"
            | "browser_back"
            | "browser_forward"
            | "browser_click"
            | "browser_type"
            | "browser_press"
            | "browser_exec"
            | "browser_wait_for"
    )
}

/// Run after browser actions that can reveal a challenge. This is intentionally
/// best-effort: the original action already succeeded, so a CAPTCHA failure is
/// appended as structured status instead of discarding the action result.
pub async fn maybe_handle_after(client: &mut BrowserClient, tool_name: &str) -> Option<String> {
    let settings = settings();
    if !settings.enabled || !should_auto_trigger(tool_name) {
        return None;
    }
    match handle_now(client, &settings).await {
        Ok(result) => {
            let summary = result.summary();
            if summary.is_empty() {
                None
            } else {
                Some(summary)
            }
        }
        Err(error) => Some(format!("── CAPTCHA: detection failed: {error} ──")),
    }
}

/// Explicit tool entry point. Automatic browser hooks call the same pipeline.
pub async fn handle_now(
    client: &mut BrowserClient,
    settings: &CaptchaSettings,
) -> Result<HandleResult, String> {
    if !settings.enabled {
        return Err("CAPTCHA automation is disabled".to_string());
    }
    let challenges = detect::detect(client).await?;
    let mut result = HandleResult {
        detected: challenges.len(),
        solved: 0,
        unsupported: 0,
        notes: Vec::new(),
    };

    for challenge in challenges.into_iter().take(2) {
        match challenge.kind {
            ChallengeKind::Image => match image::solve(client, &challenge, settings).await {
                Ok(()) => result.solved += 1,
                Err(error) => result
                    .notes
                    .push(format!("image challenge failed: {error}")),
            },
            ChallengeKind::Slider => match slider::solve(client, &challenge, settings).await {
                Ok(()) => result.solved += 1,
                Err(error) => result
                    .notes
                    .push(format!("slider challenge failed: {error}")),
            },
            ChallengeKind::Unsupported => {
                result.unsupported += 1;
                result.notes.push(
                    "unsupported challenge type; left the page unchanged for manual handling"
                        .to_string(),
                );
            }
        }
    }

    Ok(result)
}

/// Fill a value in the challenge frame using the native input setter, then emit
/// the same events a user paste would trigger. Works for React-controlled inputs.
pub(crate) async fn fill_input(
    client: &BrowserClient,
    challenge: &Challenge,
    value: &str,
) -> Result<(), String> {
    let selector = challenge
        .input_selector
        .as_deref()
        .ok_or_else(|| "image challenge has no input selector".to_string())?;
    let selector_json = serde_json::to_string(selector).map_err(|e| e.to_string())?;
    let value_json = serde_json::to_string(value).map_err(|e| e.to_string())?;
    let script = format!(
        r#"(() => {{
            const el = document.querySelector({selector_json});
            if (!el) throw new Error('CAPTCHA input not found');
            const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            if (setter) setter.call(el, {value_json}); else el.value = {value_json};
            el.dispatchEvent(new Event('input', {{ bubbles: true }}));
            el.dispatchEvent(new Event('change', {{ bubbles: true }}));
            el.focus();
            return true;
        }})()"#
    );
    client
        .evaluate_in_frame(&challenge.frame_id, &script)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) async fn click_submit(
    client: &BrowserClient,
    challenge: &Challenge,
) -> Result<(), String> {
    let Some(selector) = challenge.submit_selector.as_deref() else {
        return Ok(());
    };
    let selector_json = serde_json::to_string(selector).map_err(|e| e.to_string())?;
    let script = format!(
        "(() => {{ const el = document.querySelector({selector_json}); if (!el) throw new Error('CAPTCHA submit not found'); el.click(); return true; }})()"
    );
    client
        .evaluate_in_frame(&challenge.frame_id, &script)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) async fn challenge_visible(
    client: &BrowserClient,
    challenge: &Challenge,
) -> Result<bool, String> {
    let selector = challenge
        .image_selector
        .as_deref()
        .or(challenge.input_selector.as_deref())
        .or(challenge.handle_selector.as_deref())
        .unwrap_or(&challenge.container_selector);
    let selector_json = serde_json::to_string(selector).map_err(|e| e.to_string())?;
    let script = format!(
        r#"(() => {{
            const el = document.querySelector({selector_json});
            if (!el) return false;
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden';
        }})()"#
    );
    client
        .evaluate_in_frame(&challenge.frame_id, &script)
        .await
        .map_err(|e| e.to_string())?
        .as_bool()
        .ok_or_else(|| "challenge visibility check returned non-boolean".to_string())
}

pub(crate) async fn wait_for_clear(
    client: &BrowserClient,
    challenge: &Challenge,
    timeout_ms: u64,
) -> Result<bool, String> {
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(timeout_ms);
    loop {
        match challenge_visible(client, challenge).await {
            Ok(false) => return Ok(true),
            Ok(true) => {}
            // A successful submit often navigates or removes the challenge
            // frame. A vanished execution context is a cleared challenge, not a
            // reason to retry the form.
            Err(_) => return Ok(true),
        }
        if std::time::Instant::now() >= deadline {
            return Ok(false);
        }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
}

pub(crate) async fn click_refresh(
    client: &BrowserClient,
    challenge: &Challenge,
) -> Result<(), String> {
    let Some(selector) = challenge.refresh_selector.as_deref() else {
        return Ok(());
    };
    let selector_json = serde_json::to_string(selector).map_err(|e| e.to_string())?;
    let script = format!(
        "(() => {{ const el = document.querySelector({selector_json}); if (el) el.click(); return true; }})()"
    );
    client
        .evaluate_in_frame(&challenge.frame_id, &script)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) fn third_party_allowed(settings: &CaptchaSettings) -> bool {
    settings.provider == CaptchaProvider::Ttshitu
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_trigger_only_after_navigation_or_actions() {
        assert!(should_auto_trigger("browser_navigate"));
        assert!(should_auto_trigger("browser_click"));
        assert!(should_auto_trigger("browser_type"));
        assert!(!should_auto_trigger("browser_screenshot"));
        assert!(!should_auto_trigger("browser_handle_captcha"));
    }
}
