//! `captureStill`: one sharp picture of part of a client's window at its own pixels, for a paired
//! device to read text from (in-game prices). Read-only. Answered with one `APP_KIND_STILL` frame
//! (`protocol::encode_still_frame`) and then the JSON reply, or with a JSON error alone.
//!
//! The picture comes from the same capture as live previews (`instances::window::full_shot`), so a
//! window behind others is fine and nothing focuses, raises or clicks it; a minimized one has none.

use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde_json::json;
use tauri::{AppHandle, Manager};

use super::protocol::{StillFormat, StillRegion, encode_still_frame};
use crate::App;
use crate::instances::window::{self, Status};
use crate::model::{InstanceState, RemoteRole};

/// `maxW` is clamped to this range; a crop is scaled down only when wider than it.
pub const MIN_W: u32 = 160;
pub const MAX_W: u32 = 1920;
const DEFAULT_QUALITY: u8 = 90;
const MIN_QUALITY: u8 = 60;
const MAX_QUALITY: u8 = 95;
const QUALITY_STEP: u8 = 10;
/// Each try at a smaller size is this fraction of the last one's width.
const SHRINK: f64 = 0.8;
/// At most one still per instance this often, whoever asks.
pub const EVERY: Duration = Duration::from_secs(2);
/// How long a still waits for a picture taken after it was asked for.
const WAIT: Duration = Duration::from_secs(2);
const POLL: Duration = Duration::from_millis(40);

pub struct Request {
    pub instance_id: String,
    pub region: Option<StillRegion>,
    pub max_w: Option<u32>,
    pub format: Option<StillFormat>,
    pub quality: Option<u8>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Still {
    pub width: u32,
    pub height: u32,
    pub format: StillFormat,
    pub age_ms: u32,
    pub image: Vec<u8>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Refusal {
    pub code: &'static str,
    pub message: String,
}

fn refuse(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal { code, message: message.into() }
}

/// The reply to `captureStill` and, on success, its picture frame (sent first). `cap` is the most
/// image bytes one frame can carry.
pub async fn answer(app: &AppHandle, role: RemoteRole, req_id: u32, req: Request, cap: usize) -> (super::protocol::RemoteEvent, Option<Vec<u8>>) {
    use super::protocol::RemoteEvent;
    let result = if role == RemoteRole::Control || app.state::<App>().db.settings().is_ok_and(|s| s.remote.allow_view_previews) {
        capture(app, &req, cap).await
    } else {
        Err(refuse("previews_off", "Pictures of clients are off for view-only devices on this PC."))
    };
    match result {
        Ok(still) => {
            let frame = encode_still_frame(req_id, still.width, still.height, still.format, still.age_ms, &still.image);
            let format = match still.format {
                StillFormat::Png => "png",
                StillFormat::Jpeg => "jpeg",
            };
            let data = json!({ "w": still.width, "h": still.height, "bytes": still.image.len(), "format": format, "ageMs": still.age_ms });
            log::debug!("remote: still of instance {}: {}x{} {format}, {} bytes", req.instance_id, still.width, still.height, still.image.len());
            match frame {
                Some(frame) => (RemoteEvent::RpcResult { req_id, ok: true, data: Some(data), error: None, code: None }, Some(frame)),
                None => (RemoteEvent::RpcResult { req_id, ok: false, data: None, error: Some("The picture is too large.".into()), code: Some("too_large".into()) }, None),
            }
        }
        Err(r) => (RemoteEvent::RpcResult { req_id, ok: false, data: None, error: Some(r.message), code: Some(r.code.to_owned()) }, None),
    }
}

async fn capture(app: &AppHandle, req: &Request, cap: usize) -> Result<Still, Refusal> {
    let s = app.state::<App>();
    let inst = s.tracker.get(&req.instance_id).ok_or_else(|| refuse("not_found", "That client isn't on this PC."))?;
    if inst.state == InstanceState::Exited {
        return Err(refuse("not_running", "That client isn't running."));
    }
    if req.region.is_some_and(|r| crop_rect(Some(r), 100, 100).is_none()) {
        return Err(refuse("invalid", "The region must be fractions of the window: x and y from 0 up to 1, w and h above 0."));
    }
    if !admit(&req.instance_id, Instant::now()) {
        return Err(refuse("rate_limited", "One picture of a client every 2 seconds. Try again shortly."));
    }
    let since = Instant::now();
    let shot = loop {
        let pid = s.tracker.window_pid(&req.instance_id);
        let (status, shot) = tauri::async_runtime::spawn_blocking(move || window::full_shot(pid, since))
            .await
            .map_err(|e| refuse("failed", format!("The picture could not be taken: {e}")))?;
        match (status, shot) {
            (_, Some(shot)) => break shot,
            (Status::NoWindow, _) => return Err(refuse("not_running", "That client has no window right now.")),
            (Status::Minimized, _) => return Err(refuse("minimized", "That client is minimized, so there is nothing to see. Restore it first.")),
            (Status::Unsupported, _) => return Err(refuse("unsupported", "This PC can't take pictures of client windows.")),
            _ if since.elapsed() >= WAIT => return Err(refuse("not_ready", "No new picture of that client came in time. Try again.")),
            _ => tokio::time::sleep(POLL).await,
        }
    };
    let format = req.format.unwrap_or_default();
    let quality = req.quality.unwrap_or(DEFAULT_QUALITY).clamp(MIN_QUALITY, MAX_QUALITY);
    let max_w = req.max_w.unwrap_or(MAX_W).clamp(MIN_W, MAX_W);
    let region = req.region;
    let at = shot.at;
    let made = tauri::async_runtime::spawn_blocking(move || {
        let t = &shot.thumb;
        let (left, top, w, h) = crop_rect(region, t.width, t.height)?;
        let pixels = crop(&t.rgba, t.width, left, top, w, h);
        fit(&pixels, w, h, max_w, format, quality, cap)
    })
    .await
    .map_err(|e| refuse("failed", format!("The picture could not be made: {e}")))?;
    let (width, height, image) = made.ok_or_else(|| refuse("too_large", "The picture is too large to send, even made smaller. Ask for a smaller region."))?;
    let age_ms = u32::try_from(at.elapsed().as_millis()).unwrap_or(u32::MAX);
    Ok(Still { width, height, format, age_ms, image })
}

/// Whether a still of this instance may be taken now (at most one per `EVERY`); counts it if so.
fn admit(instance_id: &str, now: Instant) -> bool {
    static LAST: LazyLock<Mutex<HashMap<String, Instant>>> = LazyLock::new(Mutex::default);
    let mut last = LAST.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    last.retain(|_, at| now.saturating_duration_since(*at) < EVERY);
    if last.contains_key(instance_id) {
        return false;
    }
    last.insert(instance_id.to_owned(), now);
    true
}

/// The pixels a region covers in a `w` x `h` picture: (left, top, width, height), at least one
/// pixel; the whole picture without a region. None for a region that is not fractions inside it.
pub fn crop_rect(region: Option<StillRegion>, w: u32, h: u32) -> Option<(u32, u32, u32, u32)> {
    if w == 0 || h == 0 {
        return None;
    }
    let Some(r) = region else { return Some((0, 0, w, h)) };
    let inside = [r.x, r.y, r.w, r.h].iter().all(|v| v.is_finite()) && (0.0..1.0).contains(&r.x) && (0.0..1.0).contains(&r.y) && r.w > 0.0 && r.h > 0.0;
    if !inside {
        return None;
    }
    // A hair of slack so a fraction like 0.15 of 600 doesn't land a pixel out.
    const SLACK: f64 = 1e-9;
    let edge = |from: f64, size: f64, total: u32| {
        let t = f64::from(total);
        let start = ((from * t + SLACK).floor() as u32).min(total - 1);
        let end = (((from + size).min(1.0) * t - SLACK).ceil() as u32).clamp(start + 1, total);
        (start, end - start)
    };
    let (left, width) = edge(r.x, r.w, w);
    let (top, height) = edge(r.y, r.h, h);
    Some((left, top, width, height))
}

fn crop(rgba: &[u8], stride_w: u32, left: u32, top: u32, w: u32, h: u32) -> Vec<u8> {
    let (stride, row) = (stride_w as usize * 4, w as usize * 4);
    let mut out = Vec::with_capacity(row * h as usize);
    for y in top as usize..(top + h) as usize {
        let at = y * stride + left as usize * 4;
        out.extend_from_slice(&rgba[at..at + row]);
    }
    out
}

/// For each of `dst` pixels, the `src` pixels it covers and how much of it each makes up.
fn spans(src: u32, dst: u32) -> Vec<Vec<(usize, f32)>> {
    let scale = f64::from(src) / f64::from(dst);
    (0..dst)
        .map(|d| {
            let (a, b) = (f64::from(d) * scale, f64::from(d + 1) * scale);
            let mut out = Vec::new();
            let mut i = a.floor() as u32;
            while f64::from(i) < b && i < src {
                let covered = b.min(f64::from(i + 1)) - a.max(f64::from(i));
                if covered > 0.0 {
                    out.push((i as usize, (covered / scale) as f32));
                }
                i += 1;
            }
            out
        })
        .collect()
}

/// Scales RGBA down to `dw` x `dh` by averaging the area each new pixel covers, which keeps text
/// readable (no halving steps).
pub fn resize_area(src: &[u8], sw: u32, sh: u32, dw: u32, dh: u32) -> Vec<u8> {
    if (sw, sh) == (dw, dh) {
        return src.to_vec();
    }
    let (xs, ys) = (spans(sw, dw), spans(sh, dh));
    let (sw, dw) = (sw as usize, dw as usize);
    let mut rows = vec![0f32; dw * sh as usize * 4];
    for y in 0..sh as usize {
        for (x, span) in xs.iter().enumerate() {
            let mut px = [0f32; 4];
            for &(i, wgt) in span {
                for (acc, &v) in px.iter_mut().zip(&src[(y * sw + i) * 4..(y * sw + i) * 4 + 4]) {
                    *acc += f32::from(v) * wgt;
                }
            }
            rows[(y * dw + x) * 4..(y * dw + x) * 4 + 4].copy_from_slice(&px);
        }
    }
    let mut out = vec![0u8; dw * dh as usize * 4];
    for (y, span) in ys.iter().enumerate() {
        for x in 0..dw {
            let mut px = [0f32; 4];
            for &(i, wgt) in span {
                for (acc, &v) in px.iter_mut().zip(&rows[(i * dw + x) * 4..(i * dw + x) * 4 + 4]) {
                    *acc += v * wgt;
                }
            }
            for (o, v) in out[(y * dw + x) * 4..(y * dw + x) * 4 + 4].iter_mut().zip(px) {
                *o = v.round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    out
}

pub fn encode_png(w: u32, h: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let rgb: Vec<u8> = rgba.as_chunks::<4>().0.iter().flat_map(|p| [p[0], p[1], p[2]]).collect();
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, w, h);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().ok()?;
    writer.write_image_data(&rgb).ok()?;
    writer.finish().ok()?;
    Some(out)
}

pub fn encode_jpeg(w: u32, h: u32, rgba: &[u8], quality: u8) -> Option<Vec<u8>> {
    let (w, h) = (u16::try_from(w).ok()?, u16::try_from(h).ok()?);
    let mut out = Vec::with_capacity(64 * 1024);
    jpeg_encoder::Encoder::new(&mut out, quality).encode(rgba, w, h, jpeg_encoder::ColorType::Rgba).ok()?;
    Some(out)
}

/// The JPEG qualities tried, best first: the one asked for, then 10 lower at a time, down to 60.
fn qualities(asked: u8) -> impl Iterator<Item = u8> {
    std::iter::successors(Some(asked.clamp(MIN_QUALITY, MAX_QUALITY)), |&q| (q > MIN_QUALITY).then_some(q.saturating_sub(QUALITY_STEP).max(MIN_QUALITY)))
}

/// Encodes a `w` x `h` crop at most `max_w` wide (scaled only when wider) in `cap` bytes: JPEG
/// lowers its quality first, then both formats get smaller, down to 160 wide. Gives (width,
/// height, bytes); None when nothing fits.
pub fn fit(rgba: &[u8], w: u32, h: u32, max_w: u32, format: StillFormat, quality: u8, cap: usize) -> Option<(u32, u32, Vec<u8>)> {
    let smallest = w.min(MIN_W);
    let mut tw = w.min(max_w.max(1));
    loop {
        let th = ((f64::from(h) * f64::from(tw) / f64::from(w)).round() as u32).max(1);
        let pixels = if tw == w { Cow::Borrowed(rgba) } else { Cow::Owned(resize_area(rgba, w, h, tw, th)) };
        let found = match format {
            StillFormat::Png => encode_png(tw, th, &pixels).filter(|b| b.len() <= cap),
            StillFormat::Jpeg => qualities(quality).find_map(|q| encode_jpeg(tw, th, &pixels, q).filter(|b| b.len() <= cap)),
        };
        if let Some(bytes) = found {
            return Some((tw, th, bytes));
        }
        if tw <= smallest {
            return None;
        }
        tw = ((f64::from(tw) * SHRINK) as u32).max(smallest);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn region(x: f64, y: f64, w: f64, h: f64) -> Option<StillRegion> {
        Some(StillRegion { x, y, w, h })
    }

    fn noise(w: u32, h: u32) -> Vec<u8> {
        let mut x = 0x2545_F491_u32;
        (0..w * h * 4)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 17;
                x ^= x << 5;
                x as u8
            })
            .collect()
    }

    #[test]
    fn regions_become_whole_pixels_inside_the_window() {
        assert_eq!(crop_rect(None, 800, 600), Some((0, 0, 800, 600)));
        assert_eq!(crop_rect(region(0.2, 0.15, 0.6, 0.7), 800, 600), Some((160, 90, 480, 420)));
        assert_eq!(crop_rect(region(0.9, 0.9, 0.5, 0.5), 100, 100), Some((90, 90, 10, 10)), "clipped at the edge");
        assert_eq!(crop_rect(region(0.999, 0.0, 0.0001, 0.0001), 100, 100), Some((99, 0, 1, 1)), "at least a pixel");
        for bad in [region(-0.1, 0.0, 0.5, 0.5), region(1.0, 0.0, 0.5, 0.5), region(0.0, 0.0, 0.0, 0.5), region(f64::NAN, 0.0, 0.5, 0.5)] {
            assert_eq!(crop_rect(bad, 100, 100), None);
        }
    }

    #[test]
    fn crop_takes_exactly_the_region() {
        let rgba: Vec<u8> = (0..4u8 * 3).flat_map(|i| [i, i, i, 255]).collect();
        assert_eq!(crop(&rgba, 4, 1, 1, 2, 2), [5, 5, 5, 255, 6, 6, 6, 255, 9, 9, 9, 255, 10, 10, 10, 255]);
    }

    #[test]
    fn area_scaling_averages_and_keeps_flat_colour() {
        let two = [0u8, 0, 0, 255, 200, 100, 50, 255];
        assert_eq!(resize_area(&two, 2, 1, 1, 1), [100, 50, 25, 255]);
        let flat = [30u8, 60, 90, 255].repeat(7 * 5);
        assert_eq!(resize_area(&flat, 7, 5, 3, 2), [30u8, 60, 90, 255].repeat(3 * 2), "uneven ratios stay exact on flat colour");
        let same = noise(5, 4);
        assert_eq!(resize_area(&same, 5, 4, 5, 4), same);
    }

    #[test]
    fn encodes_real_png_and_jpeg() {
        let rgba = [32u8, 120, 220, 255].repeat(64 * 48);
        let png = encode_png(64, 48, &rgba).unwrap();
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
        let jpg = encode_jpeg(64, 48, &rgba, 90).unwrap();
        assert_eq!((&jpg[..2], &jpg[jpg.len() - 2..]), (&[0xFF, 0xD8][..], &[0xFF, 0xD9][..]));
    }

    #[test]
    fn jpeg_quality_steps_down_to_sixty() {
        assert_eq!(qualities(90).collect::<Vec<_>>(), [90, 80, 70, 60]);
        assert_eq!(qualities(65).collect::<Vec<_>>(), [65, 60]);
        assert_eq!(qualities(99).next(), Some(95));
        assert_eq!(qualities(10).collect::<Vec<_>>(), [60]);
    }

    #[test]
    fn a_crop_is_scaled_only_when_wider_than_max_w() {
        let rgba = [10u8, 20, 30, 255].repeat(400 * 100);
        let (w, h, _) = fit(&rgba, 400, 100, 1920, StillFormat::Png, 90, usize::MAX).unwrap();
        assert_eq!((w, h), (400, 100), "native pixels when it fits");
        let (w, h, _) = fit(&rgba, 400, 100, 300, StillFormat::Png, 90, usize::MAX).unwrap();
        assert_eq!((w, h), (300, 75), "scaled to max_w, not halved to 200");
    }

    #[test]
    fn an_image_over_the_cap_gets_smaller_or_is_refused() {
        let rgba = noise(640, 480);
        let full = encode_png(640, 480, &rgba).unwrap().len();
        let (w, _, png) = fit(&rgba, 640, 480, 1920, StillFormat::Png, 90, full / 2).unwrap();
        assert!(w < 640 && png.len() <= full / 2);
        let best = encode_jpeg(640, 480, &rgba, 90).unwrap().len();
        let (w, _, jpg) = fit(&rgba, 640, 480, 1920, StillFormat::Jpeg, 90, best - 1).unwrap();
        assert!(jpg.len() < best);
        assert_eq!(w, 640, "jpeg lowers its quality before its size");
        assert_eq!(fit(&rgba, 640, 480, 1920, StillFormat::Png, 90, 100), None);
    }

    #[test]
    fn one_still_per_instance_every_two_seconds() {
        let t0 = Instant::now();
        assert!(admit("rate-test-a", t0));
        assert!(!admit("rate-test-a", t0 + Duration::from_millis(1999)));
        assert!(admit("rate-test-b", t0 + Duration::from_millis(10)), "others aren't held up");
        assert!(admit("rate-test-a", t0 + EVERY));
    }
}
