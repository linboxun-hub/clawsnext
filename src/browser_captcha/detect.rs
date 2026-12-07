//! CAPTCHA challenge detection across the main document and readable child frames.

use serde::Deserialize;

use crate::browser::BrowserClient;

use super::{Challenge, ChallengeKind};

const DETECT_JS: &str = r#"(() => {
    const clean = (s) => (s || '').trim();
    const visible = (el) => {
        if (!el || !el.isConnected) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const s = getComputedStyle(el);
        return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity || '1') > 0.02;
    };
    const escapeIdent = (s) => (window.CSS && CSS.escape) ? CSS.escape(s) : s.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
    const path = (el) => {
        if (!el) return '';
        if (el.id) return '#' + escapeIdent(el.id);
        const parts = [];
        let cur = el;
        while (cur && cur.nodeType === 1 && parts.length < 12) {
            let part = cur.tagName.toLowerCase();
            if (cur.classList && cur.classList.length) {
                part += Array.from(cur.classList).slice(0, 2).map((c) => '.' + escapeIdent(c)).join('');
            }
            const parent = cur.parentElement;
            if (parent) {
                const same = Array.from(parent.children).filter((n) => n.tagName === cur.tagName);
                if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(cur) + 1) + ')';
            }
            parts.unshift(part);
            if (cur.id) break;
            cur = parent;
        }
        return parts.join(' > ');
    };
    const signature = (el) => clean([
        el.id, el.name, el.getAttribute('placeholder'), el.getAttribute('aria-label'),
        el.getAttribute('autocomplete'), el.getAttribute('class'), el.getAttribute('src'),
        el.getAttribute('title'), el.getAttribute('alt')
    ].join(' ')).toLowerCase();
    const label = (el) => clean(el.innerText || el.textContent || el.value || el.getAttribute('aria-label') || el.title);
    const containerFor = (el) => el.closest(
        '[class*="captcha" i],[id*="captcha" i],[class*="verify" i],[id*="verify" i],' +
        '[class*="slider" i],[id*="slider" i],[class*="challenge" i],[id*="challenge" i],form'
    ) || el.closest('div') || document.body;
    const text = clean(document.body ? document.body.innerText : '').slice(0, 30000);
    const captchaText = /captcha|verification code|security check|verify you are human|verify you are|human verification|验证码|安全验证|滑动验证|拖动滑块|请完成验证/i.test(text);
    const out = [];
    const seen = new Set();
    const push = (kind, container, extra) => {
        if (!visible(container)) return;
        const c = path(container);
        const key = kind + '|' + c;
        if (seen.has(key)) return;
        seen.add(key);
        out.push(Object.assign({ kind, container: c }, extra || {}));
    };

    document.querySelectorAll('input,textarea').forEach((input) => {
        if (!visible(input)) return;
        const sig = signature(input);
        const looksCode = /captcha|verify|security|checkcode|验证码/.test(sig) ||
            (captchaText && /(^|[^a-z])(code|otp)([^a-z]|$)/i.test(sig));
        if (!looksCode) return;
        const container = containerFor(input);
        const image = Array.from(container.querySelectorAll('img,canvas')).find(visible) || (captchaText ? container : null);
        const submit = Array.from(container.querySelectorAll('button,[role="button"],input[type="submit"]'))
            .find((el) => /verify|submit|confirm|continue|验证|确认|确定|继续/i.test(label(el)));
        const refresh = Array.from(container.querySelectorAll('button,a,[role="button"]'))
            .find((el) => /refresh|reload|change|换一张|刷新/i.test(label(el)));
        push(image ? 'image' : 'unsupported', container, {
            image: image ? path(image) : '',
            input: path(input),
            submit: submit ? path(submit) : '',
            refresh: refresh ? path(refresh) : '',
            provider: /recaptcha/i.test(sig) ? 'recaptcha' : /hcaptcha/i.test(sig) ? 'hcaptcha' : /turnstile/i.test(sig) ? 'turnstile' : ''
        });
    });

    document.querySelectorAll('img,canvas').forEach((image) => {
        if (!visible(image)) return;
        const sig = signature(image);
        if (!/captcha|checkcode|验证码/.test(sig)) return;
        const container = containerFor(image);
        const input = Array.from(container.querySelectorAll('input,textarea')).find(visible);
        if (!input) return;
        const submit = Array.from(container.querySelectorAll('button,[role="button"],input[type="submit"]'))
            .find((el) => /verify|submit|confirm|continue|验证|确认|确定|继续/i.test(label(el)));
        push('image', container, {
            image: path(image), input: path(input), submit: submit ? path(submit) : '', provider: ''
        });
    });

    const sliderRoots = [];
    document.querySelectorAll('[class*="slider" i],[id*="slider" i],[role="slider"],[class*="captcha" i],[id*="captcha" i],[class*="verify" i],[id*="verify" i]').forEach((el) => {
        if (!visible(el)) return;
        if (sliderRoots.some((root) => root === el || root.contains(el))) return;
        const sig = signature(el);
        const sliderEvidence = /slider|滑块|拖动|drag|geetest|tencent/i.test(sig + ' ' + text) || el.matches('[role="slider"]');
        if (!sliderEvidence) return;
        const container = containerFor(el);
        if (out.some((item) => item.kind === 'image' && item.container === path(container))) return;
        const handle = Array.from(container.querySelectorAll('[class*="handle" i],[class*="btn" i],[role="slider"],button'))
            .find(visible) || (el.matches('[class*="handle" i],[role="slider"]') ? el : null);
        if (!handle) return;
        const track = Array.from(container.querySelectorAll('[class*="track" i],[class*="rail" i],[class*="bar" i]'))
            .find(visible) || container;
        const images = Array.from(container.querySelectorAll('img')).filter(visible).map(path).filter(Boolean);
        const submit = Array.from(container.querySelectorAll('button,[role="button"]'))
            .find((n) => /verify|submit|confirm|验证|确认|确定/i.test(label(n)));
        push('slider', container, {
            handle: path(handle), track: path(track), images,
            submit: submit ? path(submit) : '',
            provider: /geetest/i.test(sig) ? 'geetest' : /tencent/i.test(sig) ? 'tencent' : /recaptcha/i.test(sig) ? 'recaptcha' : ''
        });
        sliderRoots.push(container);
    });

    if (!out.length && captchaText) {
        const iframe = Array.from(document.querySelectorAll('iframe')).find(visible);
        if (iframe) push('unsupported', iframe, { provider: signature(iframe) });
    }

    return { url: location.href, challenges: out };
})()"#;

#[derive(Debug, Deserialize)]
struct FrameDetection {
    #[allow(dead_code)]
    url: String,
    #[serde(default)]
    challenges: Vec<RawChallenge>,
}

#[derive(Debug, Deserialize)]
struct RawChallenge {
    kind: String,
    container: String,
    #[serde(default)]
    image: Option<String>,
    #[serde(default)]
    input: Option<String>,
    #[serde(default)]
    submit: Option<String>,
    #[serde(default)]
    refresh: Option<String>,
    #[serde(default)]
    handle: Option<String>,
    #[serde(default)]
    track: Option<String>,
    #[serde(default)]
    images: Vec<String>,
    #[serde(default)]
    provider: Option<String>,
}

fn non_empty(value: Option<String>) -> Option<String> {
    value.filter(|s| !s.trim().is_empty())
}

/// Inspect every readable frame. Cross-origin frames are evaluated in a named
/// isolated world, so detection does not depend on top-document access.
pub async fn detect(client: &BrowserClient) -> Result<Vec<Challenge>, String> {
    let frame_ids = client.frame_ids().await.map_err(|e| e.to_string())?;
    let mut challenges = Vec::new();
    for frame_id in frame_ids.into_iter().take(16) {
        let value = match client.evaluate_in_frame(&frame_id, DETECT_JS).await {
            Ok(value) => value,
            Err(_) => continue,
        };
        let parsed: FrameDetection = match serde_json::from_value(value) {
            Ok(parsed) => parsed,
            Err(_) => continue,
        };
        for raw in parsed.challenges {
            let kind = match raw.kind.as_str() {
                "image" => ChallengeKind::Image,
                "slider" => ChallengeKind::Slider,
                _ => ChallengeKind::Unsupported,
            };
            challenges.push(Challenge {
                kind,
                frame_id: frame_id.clone(),
                container_selector: raw.container,
                image_selector: non_empty(raw.image),
                input_selector: non_empty(raw.input),
                submit_selector: non_empty(raw.submit),
                refresh_selector: non_empty(raw.refresh),
                handle_selector: non_empty(raw.handle),
                track_selector: non_empty(raw.track),
                image_selectors: raw.images,
                provider: non_empty(raw.provider),
            });
        }
    }
    challenges.sort_by_key(|c| match c.kind {
        ChallengeKind::Image => 0,
        ChallengeKind::Slider => 1,
        ChallengeKind::Unsupported => 2,
    });
    challenges.dedup_by(|a, b| {
        a.kind == b.kind && a.frame_id == b.frame_id && a.container_selector == b.container_selector
    });
    Ok(challenges)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_frame_detection_and_normalizes_empty_selectors() {
        let value = serde_json::json!({
            "url": "https://example.test",
            "challenges": [{
                "kind": "image",
                "container": "#captcha",
                "image": "img",
                "input": "",
                "submit": null,
                "images": []
            }]
        });
        let parsed: FrameDetection = serde_json::from_value(value).unwrap();
        assert_eq!(parsed.challenges.len(), 1);
        assert!(non_empty(parsed.challenges[0].input.clone()).is_none());
    }
}
