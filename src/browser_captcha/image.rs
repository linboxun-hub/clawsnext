//! Image CAPTCHA solver: element screenshot, preprocessing, OCR, submit, verify.

use std::time::Duration;

use crate::browser::BrowserClient;
use crate::config::captcha::CaptchaSettings;
use crate::desktop::{paddle_ocr::PaddleOcr, vision_ocr};

use super::{click_refresh, click_submit, fill_input, wait_for_clear, Challenge, TempImage};

const MAX_ATTEMPTS: usize = 2;

pub async fn solve(
    client: &BrowserClient,
    challenge: &Challenge,
    settings: &CaptchaSettings,
) -> Result<(), String> {
    let selector = challenge
        .image_selector
        .as_deref()
        .ok_or_else(|| "image challenge has no image selector".to_string())?;

    for attempt in 0..MAX_ATTEMPTS {
        let bytes = client
            .screenshot_element_in_frame(&challenge.frame_id, selector)
            .await
            .map_err(|e| e.to_string())?;
        let text = solve_text(&bytes, settings).await?;
        fill_input(client, challenge, &text).await?;
        click_submit(client, challenge).await?;
        if wait_for_clear(client, challenge, 6_000).await? {
            return Ok(());
        }
        if attempt + 1 < MAX_ATTEMPTS {
            click_refresh(client, challenge).await?;
            tokio::time::sleep(Duration::from_millis(800)).await;
        }
    }

    Err("image CAPTCHA remained visible after two verified attempts".to_string())
}

async fn solve_text(bytes: &[u8], settings: &CaptchaSettings) -> Result<String, String> {
    for variant in preprocess_variants(bytes)? {
        let temp = TempImage::from_bytes(&variant)?;
        let path = temp.path();
        let text = match tokio::task::spawn_blocking(move || {
            PaddleOcr::with_engine(|engine| engine.ocr(&path))
        })
        .await
        {
            Ok(Ok(text)) => text,
            _ => String::new(),
        };
        if let Some(candidate) = normalize_candidate(&text) {
            return Ok(candidate);
        }
    }

    let temp = TempImage::from_bytes(bytes)?;
    let path = temp.path();
    let vision = vision_ocr::vision_ocr(
        &path,
        Some("识别这张图片验证码，只输出验证码字符本身，不要空格、标点或解释。"),
    )
    .await;
    if let Ok(text) = vision {
        if let Some(candidate) = normalize_candidate(&text) {
            return Ok(candidate);
        }
    }

    if super::third_party_allowed(settings) {
        if let Some(candidate) =
            super::provider::solve_ttshitu(bytes, settings.ttshitu_type_id).await?
        {
            if let Some(candidate) = normalize_candidate(&candidate) {
                return Ok(candidate);
            }
        }
    }

    Err("no reliable OCR candidate".to_string())
}

fn normalize_candidate(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let raw = if raw
        .get(..5)
        .is_some_and(|s| s.eq_ignore_ascii_case("code:"))
    {
        raw[5..].trim()
    } else if let Some(rest) = raw.strip_prefix("验证码：") {
        rest.trim()
    } else if let Some(rest) = raw.strip_prefix("验证码:") {
        rest.trim()
    } else {
        raw
    };
    let candidate: String = raw
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect::<String>();
    let count = candidate.chars().count();
    if (2..=12).contains(&count) && candidate.chars().any(|c| c.is_alphanumeric()) {
        Some(candidate)
    } else {
        None
    }
}

fn preprocess_variants(bytes: &[u8]) -> Result<Vec<Vec<u8>>, String> {
    let image = image::load_from_memory(bytes)
        .map_err(|e| format!("decode CAPTCHA image failed: {e}"))?
        .to_rgb8();
    let mut variants = Vec::new();
    push_png(&mut variants, image::DynamicImage::ImageRgb8(image.clone()))?;

    let gray = image::imageops::grayscale(&image);
    let gray = image::imageops::contrast(&gray, 24.0);
    let enlarged = image::imageops::resize(
        &gray,
        gray.width().saturating_mul(3).max(1),
        gray.height().saturating_mul(3).max(1),
        image::imageops::FilterType::Lanczos3,
    );
    push_png(
        &mut variants,
        image::DynamicImage::ImageLuma8(enlarged.clone()),
    )?;

    let binary = threshold(&enlarged, 152);
    push_png(&mut variants, image::DynamicImage::ImageLuma8(binary))?;
    Ok(variants)
}

fn threshold(image: &image::GrayImage, cutoff: u8) -> image::GrayImage {
    image::GrayImage::from_raw(
        image.width(),
        image.height(),
        image
            .pixels()
            .map(|p| if p[0] >= cutoff { 255 } else { 0 })
            .collect(),
    )
    .unwrap_or_else(|| image.clone())
}

fn push_png(out: &mut Vec<Vec<u8>>, image: image::DynamicImage) -> Result<(), String> {
    let mut cursor = std::io::Cursor::new(Vec::new());
    image
        .write_to(&mut cursor, image::ImageFormat::Png)
        .map_err(|e| format!("encode CAPTCHA variant failed: {e}"))?;
    out.push(cursor.into_inner());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn candidate_normalization_removes_labels_and_whitespace() {
        assert_eq!(normalize_candidate("Code: a7K9").as_deref(), Some("a7K9"));
        assert_eq!(normalize_candidate(" 1234 ").as_deref(), Some("1234"));
        assert!(normalize_candidate("unable to recognize").is_none());
    }

    #[test]
    fn preprocessing_returns_three_variants() {
        let image = image::RgbImage::from_pixel(80, 32, image::Rgb([255, 255, 255]));
        let mut bytes = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(image)
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        assert_eq!(preprocess_variants(bytes.get_ref()).unwrap().len(), 3);
    }
}
