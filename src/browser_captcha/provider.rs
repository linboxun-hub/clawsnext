//! Optional third-party CAPTCHA backend.
//!
//! Credentials are read from environment variables and are never persisted or
//! logged. The backend is used only after local OCR and the configured vision
//! model fail, and only when the user selects the third-party fallback.

use base64::Engine;

#[derive(Debug, serde::Deserialize)]
struct PredictResponse {
    success: bool,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    data: Option<PredictData>,
}

#[derive(Debug, serde::Deserialize)]
struct PredictData {
    #[serde(default)]
    result: Option<String>,
}

fn env_value(new_key: &str, legacy_key: &str) -> Option<String> {
    std::env::var(new_key)
        .ok()
        .filter(|value| !value.trim().is_empty())
        .or_else(|| {
            std::env::var(legacy_key)
                .ok()
                .filter(|value| !value.trim().is_empty())
        })
}

pub async fn solve_ttshitu(bytes: &[u8], type_id: u8) -> Result<Option<String>, String> {
    let username = env_value(
        "CLAWSNEXT_CAPTCHA_TTSHITU_USERNAME",
        "NUPHUS_CAPTCHA_TTSHITU_USERNAME",
    )
    .ok_or_else(|| "CLAWSNEXT_CAPTCHA_TTSHITU_USERNAME is not set".to_string())?;
    let password = env_value(
        "CLAWSNEXT_CAPTCHA_TTSHITU_PASSWORD",
        "NUPHUS_CAPTCHA_TTSHITU_PASSWORD",
    )
    .ok_or_else(|| "CLAWSNEXT_CAPTCHA_TTSHITU_PASSWORD is not set".to_string())?;
    let endpoint = env_value(
        "CLAWSNEXT_CAPTCHA_TTSHITU_ENDPOINT",
        "NUPHUS_CAPTCHA_TTSHITU_ENDPOINT",
    )
    .unwrap_or_else(|| "https://api.ttshitu.com/predict".to_string());
    let image = base64::engine::general_purpose::STANDARD.encode(bytes);
    let response = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(25))
        .build()
        .map_err(|e| format!("create CAPTCHA HTTP client failed: {e}"))?
        .post(endpoint)
        .json(&serde_json::json!({
            "username": username,
            "password": password,
            "typeid": type_id,
            "image": image,
        }))
        .send()
        .await
        .map_err(|e| format!("third-party CAPTCHA request failed: {e}"))?
        .error_for_status()
        .map_err(|e| format!("third-party CAPTCHA HTTP error: {e}"))?
        .json::<PredictResponse>()
        .await
        .map_err(|e| format!("third-party CAPTCHA response parse failed: {e}"))?;

    if !response.success {
        return Err(response
            .message
            .unwrap_or_else(|| "third-party CAPTCHA rejected the image".to_string()));
    }
    Ok(response.data.and_then(|data| data.result))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_success_and_failure_payloads() {
        let ok: PredictResponse =
            serde_json::from_str(r#"{"success":true,"data":{"result":"1234"}}"#).unwrap();
        assert!(ok.success);
        assert_eq!(ok.data.unwrap().result.as_deref(), Some("1234"));

        let failed: PredictResponse =
            serde_json::from_str(r#"{"success":false,"message":"bad image"}"#).unwrap();
        assert!(!failed.success);
        assert_eq!(failed.message.as_deref(), Some("bad image"));
    }
}
