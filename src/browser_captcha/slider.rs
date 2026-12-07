//! Slider CAPTCHA adapter.
//!
//! The generic adapter first tries image-pair template matching, then asks the
//! configured vision model for the gap ratio. Provider-specific adapters share
//! the same measured-coordinate drag path and can be extended without changing
//! the browser primitives.

use std::time::Duration;

use crate::browser::BrowserClient;
use crate::config::captcha::CaptchaSettings;
use crate::desktop::vision_ocr;

use super::{click_refresh, click_submit, wait_for_clear, Challenge, TempImage};

const MAX_ATTEMPTS: usize = 2;

#[derive(Debug, Clone, Copy)]
enum SliderAdapter {
    Generic,
    Geetest,
    Tencent,
}

impl SliderAdapter {
    fn for_provider(provider: Option<&str>) -> Self {
        match provider.unwrap_or_default().to_ascii_lowercase().as_str() {
            "geetest" => Self::Geetest,
            "tencent" => Self::Tencent,
            _ => Self::Generic,
        }
    }
}

pub async fn solve(
    client: &BrowserClient,
    challenge: &Challenge,
    _settings: &CaptchaSettings,
) -> Result<(), String> {
    let handle_selector = challenge
        .handle_selector
        .as_deref()
        .ok_or_else(|| "slider challenge has no handle selector".to_string())?;
    let track_selector = challenge
        .track_selector
        .as_deref()
        .unwrap_or(&challenge.container_selector);
    let adapter = SliderAdapter::for_provider(challenge.provider.as_deref());

    for attempt in 0..MAX_ATTEMPTS {
        let ratio = solve_ratio(client, challenge, adapter).await?;
        if !(0.0..=1.0).contains(&ratio) {
            return Err(format!("slider adapter returned invalid ratio {ratio}"));
        }
        let handle = client
            .element_bounds_in_frame(&challenge.frame_id, handle_selector)
            .await
            .map_err(|e| e.to_string())?;
        let track = client
            .element_bounds_in_frame(&challenge.frame_id, track_selector)
            .await
            .map_err(|e| e.to_string())?;
        let (hx, hy) = handle.center();
        let target_x = track.x + track.width * ratio as f64;
        let delta_x = target_x - hx;
        client
            .drag_coordinates(hx, hy, delta_x, 0.0, 28, 12)
            .await
            .map_err(|e| e.to_string())?;
        if challenge.submit_selector.is_some() {
            click_submit(client, challenge).await?;
        }
        if wait_for_clear(client, challenge, 6_000).await? {
            return Ok(());
        }
        if attempt + 1 < MAX_ATTEMPTS {
            click_refresh(client, challenge).await?;
            tokio::time::sleep(Duration::from_millis(900)).await;
        }
    }

    Err("slider CAPTCHA remained visible after two verified attempts".to_string())
}

async fn solve_ratio(
    client: &BrowserClient,
    challenge: &Challenge,
    adapter: SliderAdapter,
) -> Result<f32, String> {
    if challenge.image_selectors.len() >= 2 {
        let first = client
            .screenshot_element_in_frame(&challenge.frame_id, &challenge.image_selectors[0])
            .await
            .map_err(|e| e.to_string())?;
        let second = client
            .screenshot_element_in_frame(&challenge.frame_id, &challenge.image_selectors[1])
            .await
            .map_err(|e| e.to_string())?;
        if let Some(ratio) = ratio_from_image_pair(&first, &second, adapter) {
            return Ok(ratio);
        }
    }

    let container = challenge.container_selector.clone();
    let bytes = client
        .screenshot_element_in_frame(&challenge.frame_id, &container)
        .await
        .map_err(|e| e.to_string())?;
    let temp = TempImage::from_bytes(&bytes)?;
    let path = temp.path();
    let prompt = "这是滑块验证码。请找到缺口在滑轨上的水平位置，返回严格 JSON：{\"ratio\":0.0}。ratio 是缺口中心占滑轨总宽度的比例，范围 0 到 1。不要解释。";
    let text = vision_ocr::vision_ocr(&path, Some(prompt))
        .await
        .map_err(|e| e.to_string())?;
    parse_ratio(&text).ok_or_else(|| "vision model did not return a valid slider ratio".to_string())
}

fn ratio_from_image_pair(first: &[u8], second: &[u8], adapter: SliderAdapter) -> Option<f32> {
    let a = image::load_from_memory(first).ok()?.to_rgba8();
    let b = image::load_from_memory(second).ok()?.to_rgba8();
    let (mut background, mut gap) = if a.width() >= b.width() && a.height() >= b.height() {
        (a, b)
    } else if b.width() >= a.width() && b.height() >= a.height() {
        (b, a)
    } else {
        return None;
    };
    if gap.width() == 0
        || gap.height() == 0
        || gap.width() >= background.width()
        || gap.height() >= background.height()
    {
        return None;
    }

    // High-DPI element screenshots can be much larger than the CSS box. Keep
    // matching bounded while preserving the same scale for both images.
    const MAX_MATCH_WIDTH: u32 = 800;
    if background.width() > MAX_MATCH_WIDTH {
        let scale = MAX_MATCH_WIDTH as f32 / background.width() as f32;
        let width = MAX_MATCH_WIDTH;
        let height = (background.height() as f32 * scale).round().max(1.0) as u32;
        let gap_width = (gap.width() as f32 * scale).round().max(1.0) as u32;
        let gap_height = (gap.height() as f32 * scale).round().max(1.0) as u32;
        background = image::imageops::resize(
            &background,
            width,
            height,
            image::imageops::FilterType::Triangle,
        );
        gap = image::imageops::resize(
            &gap,
            gap_width,
            gap_height,
            image::imageops::FilterType::Triangle,
        );
    }

    let max_x = background.width() - gap.width();
    let max_y = background.height() - gap.height();
    let mut best_x = 0u32;
    let mut best_score = f32::INFINITY;
    let step = match adapter {
        SliderAdapter::Generic => 2,
        SliderAdapter::Geetest => 1,
        SliderAdapter::Tencent => 1,
    };
    let sample_step = ((gap.width().min(gap.height()) as f32 / 24.0).ceil() as u32).max(2);
    for y in 0..=max_y {
        for x in (0..=max_x).step_by(step as usize) {
            let mut score = 0.0f32;
            let mut count = 0u32;
            for gy in (0..gap.height()).step_by(sample_step as usize) {
                for gx in (0..gap.width()).step_by(sample_step as usize) {
                    let gp = gap.get_pixel(gx, gy);
                    if gp[3] < 48 {
                        continue;
                    }
                    let bp = background.get_pixel(x + gx, y + gy);
                    let dr = (gp[0] as f32 - bp[0] as f32).abs();
                    let dg = (gp[1] as f32 - bp[1] as f32).abs();
                    let db = (gp[2] as f32 - bp[2] as f32).abs();
                    score += (dr + dg + db) / 3.0;
                    count += 1;
                }
            }
            if count == 0 {
                continue;
            }
            score /= count as f32;
            if score < best_score {
                best_score = score;
                best_x = x;
            }
        }
    }
    if !best_score.is_finite() || best_score > 45.0 {
        return None;
    }
    Some(((best_x + gap.width() / 2) as f32 / background.width() as f32).clamp(0.0, 1.0))
}

fn parse_ratio(raw: &str) -> Option<f32> {
    let trimmed = raw.trim();
    if let Ok(value) = trimmed.parse::<f32>() {
        return value.is_finite().then_some(value);
    }
    let start = trimmed.find('{')?;
    let end = trimmed.rfind('}')?;
    let value: serde_json::Value = serde_json::from_str(&trimmed[start..=end]).ok()?;
    value
        .get("ratio")
        .and_then(|v| v.as_f64())
        .map(|v| v as f32)
        .filter(|v| v.is_finite())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ratio_from_json_or_plain_number() {
        assert_eq!(parse_ratio("{\"ratio\":0.63}"), Some(0.63));
        assert_eq!(parse_ratio("0.41"), Some(0.41));
        assert!(parse_ratio("not a ratio").is_none());
    }

    #[test]
    fn template_match_finds_known_gap_offset() {
        let mut background = image::RgbaImage::from_pixel(120, 40, image::Rgba([20, 20, 20, 255]));
        let mut gap = image::RgbaImage::from_pixel(12, 20, image::Rgba([0, 0, 0, 0]));
        for y in 0..20 {
            for x in 0..12 {
                gap.put_pixel(x, y, image::Rgba([220, 220, 220, 255]));
                background.put_pixel(70 + x, 10 + y, image::Rgba([220, 220, 220, 255]));
            }
        }
        let mut b = std::io::Cursor::new(Vec::new());
        let mut g = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(background)
            .write_to(&mut b, image::ImageFormat::Png)
            .unwrap();
        image::DynamicImage::ImageRgba8(gap)
            .write_to(&mut g, image::ImageFormat::Png)
            .unwrap();
        let ratio =
            ratio_from_image_pair(b.get_ref(), g.get_ref(), SliderAdapter::Generic).unwrap();
        assert!((ratio - 76.0 / 120.0).abs() < 0.03, "ratio={ratio}");
    }
}
