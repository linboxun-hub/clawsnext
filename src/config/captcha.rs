//! CAPTCHA automation preferences.
//!
//! The feature is disabled by default. Enabling the global switch is the user's
//! explicit authorization for ClawsNext to inspect and solve CAPTCHA challenges
//! encountered during browser automation. Third-party credentials are read from
//! environment variables and never written to preferences.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum CaptchaProvider {
    #[default]
    Local,
    Ttshitu,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CaptchaSettings {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub provider: CaptchaProvider,
    /// ttshitu image type id. Type 7 is the simple numeric CAPTCHA used by the
    /// reference integration; other sites can select a different type.
    #[serde(default = "default_ttshitu_type_id")]
    pub ttshitu_type_id: u8,
}

impl Default for CaptchaSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: CaptchaProvider::Local,
            ttshitu_type_id: default_ttshitu_type_id(),
        }
    }
}

fn default_ttshitu_type_id() -> u8 {
    7
}

impl CaptchaSettings {
    pub fn normalize(&mut self) {
        if self.ttshitu_type_id == 0 {
            self.ttshitu_type_id = default_ttshitu_type_id();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_preferences_default_to_disabled_local_solver() {
        let settings: CaptchaSettings = serde_json::from_str("{}").unwrap();
        assert!(!settings.enabled);
        assert_eq!(settings.provider, CaptchaProvider::Local);
        assert_eq!(settings.ttshitu_type_id, 7);
    }

    #[test]
    fn invalid_type_id_falls_back_to_seven() {
        let mut settings = CaptchaSettings {
            ttshitu_type_id: 0,
            ..CaptchaSettings::default()
        };
        settings.normalize();
        assert_eq!(settings.ttshitu_type_id, 7);
    }
}
