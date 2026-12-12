// Widget QA's images for a built page (`?qa`, src/qa/capture/images.ts): a frame as captured (a proposal's after image, a note's
// before image) and a note's reference images, each a file named by its content's SHA-256 in DATA_DIR/qa-images. The notes file can't
// hold them (1 MB, 64 KB a write), so a note or a proposal names its images by hash. Under `npm run dev` the page keeps them in the
// repo's src/qa/data/images (git-ignored) through Vite instead (src/qa/capture/images-dev.ts), with the same caps.
//
// The caps are tests/fixtures/qa/image-caps.json's, which images.ts holds too: a PNG at most 1920 px on its long edge and 1 MB; at most
// 4 reference images on a note (`references_problem`, for the note that carries them); and a folder of at most 50 MB, which warns from
// 40 MB on and refuses a new image past 50. The routes hold the notes' guards (qa_notes.rs `page_refusal`), and a write comes from the
// page (`page_only`).
//
// POST /api/qa/images          `{ png }` (base64) → 200 `{ hash, bytes, width, height, warning? }`
// GET  /api/qa/images/<hash>   → 200 the PNG

use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use axum::body::Body;
use axum::http::{Method, Response};
use base64::Engine;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::http::{self, Req};
use crate::qa_notes::{page_only, page_refusal, Failed, Route};
use crate::{store, App};

pub const DIR: &str = "qa-images";
/// The longest edge of an image (px), the largest one (bytes), and the most reference images on a note.
pub const EDGE_MAX: u32 = 1920;
pub const IMAGE_MAX_BYTES: usize = 1024 * 1024;
pub const REFERENCES_MAX: usize = 4;
/// The folder's cap (bytes), and where it starts to warn.
pub const FOLDER_MAX_BYTES: u64 = 50 * 1024 * 1024;
pub const FOLDER_WARN_BYTES: u64 = 40 * 1024 * 1024;
/// A write's body: one image as base64 and the JSON around it.
const MAX_BODY: usize = IMAGE_MAX_BYTES.div_ceil(3) * 4 + 1024;
const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

const ROUTE: Route = Route {
    name: "images",
    off: "Widget QA's images are kept in debug mode only: turn it on in Settings > Diagnostics.",
    methods: "GET an image or POST one",
};

/// A PNG's size from its header (`IHDR`); not a PNG: `None`.
pub fn png_size(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 24 || bytes[..8] != PNG_SIGNATURE || &bytes[12..16] != b"IHDR" {
        return None;
    }
    let at = |i: usize| u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]);
    let (width, height) = (at(16), at(20));
    (width > 0 && height > 0).then_some((width, height))
}

/// What is wrong with an image as stored; none: `None`. A PNG, at most `IMAGE_MAX_BYTES` and `EDGE_MAX` px on its long edge.
pub fn image_problem(bytes: &[u8]) -> Option<String> {
    if bytes.len() > IMAGE_MAX_BYTES {
        return Some(format!("the image is {} bytes, over {IMAGE_MAX_BYTES}", bytes.len()));
    }
    let Some((width, height)) = png_size(bytes) else { return Some("the image is not a PNG".into()) };
    (width.max(height) > EDGE_MAX).then(|| format!("the image is {width}x{height} px, over {EDGE_MAX} px on its long edge"))
}

/// What is wrong with `count` reference images on one note; none: `None`.
pub fn references_problem(count: usize) -> Option<String> {
    (count > REFERENCES_MAX).then(|| format!("{count} reference images, over {REFERENCES_MAX} on a note"))
}

/// The folder at `bytes` once a new image is in: refused past `FOLDER_MAX_BYTES` (the message), warned past `FOLDER_WARN_BYTES`.
pub fn folder_problem(bytes: u64) -> Result<Option<String>, String> {
    let mb = |b: u64| b / (1024 * 1024);
    if bytes > FOLDER_MAX_BYTES {
        return Err(format!(
            "Widget QA's images would take {} MB, over {} MB: delete notes you are done with (their images go with them)",
            mb(bytes),
            mb(FOLDER_MAX_BYTES)
        ));
    }
    Ok((bytes > FOLDER_WARN_BYTES).then(|| {
        format!("Widget QA's images take {} MB of {} MB: delete notes you are done with before it is full", mb(bytes), mb(FOLDER_MAX_BYTES))
    }))
}

/// An image's name: its SHA-256, 64 lowercase hex digits.
pub fn is_hash(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn hash_of(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// A PNG as RGBA, 8 bits a channel; one that does not decode: `None`.
fn rgba_of(bytes: &[u8]) -> Option<(Vec<u8>, u32, u32)> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().ok()?;
    let mut buf = vec![0; reader.output_buffer_size()?];
    let info = reader.next_frame(&mut buf).ok()?;
    let pixels = &buf[..info.line_size * info.height as usize];
    let rows = pixels.chunks(info.line_size);
    let rgba: Vec<u8> = match info.color_type {
        png::ColorType::Rgba => rows.flat_map(|r| r[..info.width as usize * 4].to_vec()).collect(),
        png::ColorType::Rgb => {
            rows.flat_map(|r| r[..info.width as usize * 3].chunks(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect::<Vec<_>>()).collect()
        }
        png::ColorType::GrayscaleAlpha => {
            rows.flat_map(|r| r[..info.width as usize * 2].chunks(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect::<Vec<_>>()).collect()
        }
        png::ColorType::Grayscale => {
            rows.flat_map(|r| r[..info.width as usize].iter().flat_map(|&g| [g, g, g, 255]).collect::<Vec<_>>()).collect()
        }
        png::ColorType::Indexed => return None,
    };
    Some((rgba, info.width, info.height))
}

/// `rgba` (`width` × `height`) scaled down to `w` × `h`, each pixel the mean of those it covers.
fn shrink(rgba: &[u8], width: u32, height: u32, w: u32, h: u32) -> Vec<u8> {
    let (sx, sy) = (f64::from(width) / f64::from(w), f64::from(height) / f64::from(h));
    let mut out = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        let (y0, y1) = ((f64::from(y) * sy) as u32, ((f64::from(y + 1) * sy).ceil() as u32).min(height));
        for x in 0..w {
            let (x0, x1) = ((f64::from(x) * sx) as u32, ((f64::from(x + 1) * sx).ceil() as u32).min(width));
            let mut sum = [0u64; 4];
            for yy in y0..y1 {
                for xx in x0..x1 {
                    let i = ((yy * width + xx) * 4) as usize;
                    for (c, s) in sum.iter_mut().enumerate() {
                        *s += u64::from(rgba[i + c]);
                    }
                }
            }
            let n = u64::from((y1 - y0) * (x1 - x0)).max(1);
            out.extend(sum.iter().map(|s| (s / n) as u8));
        }
    }
    out
}

fn encode(rgba: &[u8], width: u32, height: u32) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::High);
    let mut writer = encoder.write_header().ok()?;
    writer.write_image_data(rgba).ok()?;
    writer.finish().ok()?;
    Some(out)
}

/// `bytes` (a PNG) as one of at most `max` bytes, scaled down as little as that takes; its bytes and size. One that fits already is
/// itself; one that does not decode, or would be under 16 px wide to fit: `None`.
pub fn fit_png(bytes: &[u8], max: usize) -> Option<(Vec<u8>, u32, u32)> {
    let (width, height) = png_size(bytes)?;
    if bytes.len() <= max {
        return Some((bytes.to_vec(), width, height));
    }
    let (rgba, width, height) = rgba_of(bytes)?;
    // PNG size goes roughly with the pixel count: start at the area that would fit, then step down
    let mut scale = (max as f64 / bytes.len() as f64).sqrt().min(1.0);
    loop {
        let (w, h) = ((f64::from(width) * scale).round() as u32, (f64::from(height) * scale).round().max(1.0) as u32);
        if w < 16 {
            return None;
        }
        let png = encode(&shrink(&rgba, width, height, w, h), w, h)?;
        if png.len() <= max {
            return Some((png, w, h));
        }
        scale *= 0.8;
    }
}

/// `bytes` (a PNG) cropped to the rect at `x`, `y` of `width` × `height` px (held inside it), as a PNG: the desktop app's fallback
/// capture, which takes the whole viewport (src-tauri/src/qa_window.rs). One that does not decode, or a rect outside it: `None`.
pub fn crop_png(bytes: &[u8], x: u32, y: u32, width: u32, height: u32) -> Option<Vec<u8>> {
    let (rgba, full_w, full_h) = rgba_of(bytes)?;
    let (w, h) = (width.min(full_w.saturating_sub(x)), height.min(full_h.saturating_sub(y)));
    if w == 0 || h == 0 {
        return None;
    }
    let rows = (y..y + h).flat_map(|row| {
        let start = ((row * full_w + x) * 4) as usize;
        rgba[start..start + (w * 4) as usize].iter().copied()
    });
    encode(&rows.collect::<Vec<u8>>(), w, h)
}

/// The images in the data folder, written once each.
pub struct QaImages {
    dir: PathBuf,
    write: Mutex<()>,
}

impl QaImages {
    pub fn new(data_dir: &Path) -> Self {
        Self { dir: data_dir.join(DIR), write: Mutex::new(()) }
    }

    fn file(&self, hash: &str) -> PathBuf {
        self.dir.join(format!("{hash}.png"))
    }

    /// The bytes the folder's images take.
    fn folder_bytes(&self) -> u64 {
        std::fs::read_dir(&self.dir)
            .map(|entries| entries.flatten().filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum())
            .unwrap_or(0)
    }

    /// Keeps a checked image (one kept already is not written again); what it is: `{ hash, bytes, width, height, warning? }`.
    pub fn put(&self, bytes: &[u8]) -> Result<Value, Failed> {
        if let Some(problem) = image_problem(bytes) {
            return Err((if bytes.len() > IMAGE_MAX_BYTES { 413 } else { 400 }, format!("images: {problem}")));
        }
        let (width, height) = png_size(bytes).unwrap_or_default();
        let hash = hash_of(bytes);
        let _held = self.write.lock().unwrap_or_else(PoisonError::into_inner);
        let file = self.file(&hash);
        let kept = file.is_file();
        let total = self.folder_bytes() + if kept { 0 } else { bytes.len() as u64 };
        let warning = match folder_problem(total) {
            Ok(warning) => warning,
            Err(full) if !kept => return Err((507, format!("images: {full}"))),
            Err(full) => Some(full),
        };
        if !kept {
            std::fs::create_dir_all(&self.dir).map_err(|e| (500, format!("images: {DIR} could not be made: {}", e.kind())))?;
            store::write_atomic(&file, bytes).map_err(|e| (500, format!("images: the image could not be written: {}", e.kind())))?;
        }
        let mut stored = json!({ "hash": hash, "bytes": bytes.len(), "width": width, "height": height });
        if let Some(warning) = warning {
            stored["warning"] = warning.into();
        }
        Ok(stored)
    }

    /// The image named `hash`; none: `None`.
    pub fn get(&self, hash: &str) -> Option<Vec<u8>> {
        is_hash(hash).then(|| std::fs::read(self.file(hash)).ok()).flatten()
    }
}

/// POST /api/qa/images and GET /api/qa/images/<hash>.
pub async fn handle(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    if let Some(refusal) = page_refusal(app.cfg.debug, app.port, &req, &ROUTE) {
        return Ok(http::text(refusal.status, refusal.message));
    }
    let hash = req.path.strip_prefix("/api/qa/images").unwrap_or_default().trim_start_matches('/').to_string();
    if req.method == Method::GET {
        return Ok(match app.qa_images.get(&hash) {
            Some(png) => {
                let mut response = Response::new(Body::from(png));
                let headers = response.headers_mut();
                headers.insert("Content-Type", axum::http::HeaderValue::from_static("image/png"));
                headers.insert("Cache-Control", axum::http::HeaderValue::from_static("private, max-age=31536000, immutable"));
                response
            }
            None => http::text(404, "images: no such image"),
        });
    }
    if !hash.is_empty() {
        return Ok(http::text(405, "images: POST an image to /api/qa/images"));
    }
    if let Some(refusal) = page_only(
        req.header("sec-fetch-site").as_deref(),
        req.header("origin").as_deref(),
        "images: an image comes from the Widget QA page",
    ) {
        return Ok(http::text(refusal.status, refusal.message));
    }
    let body = match req.read_body(MAX_BODY).await {
        Ok(body) => body,
        Err(http::BodyRefused) => return Ok(http::closing(http::text(413, "images: the image is too large"))),
    };
    let png = crate::json::parse(&body)
        .and_then(|v| v.get("png").and_then(Value::as_str).map(String::from))
        .and_then(|b64| base64::engine::general_purpose::STANDARD.decode(b64).ok());
    let Some(png) = png else { return Ok(http::text(400, "images: send { png } (base64)")) };
    Ok(match app.qa_images.put(&png) {
        Ok(stored) => http::json(200, &stored),
        Err((status, message)) => http::text(status, message),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const CAPS: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../../tests/fixtures/qa/image-caps.json"));

    /// A `width` × `height` PNG of noise (so it does not compress away), RGB.
    fn noise(width: u32, height: u32) -> Vec<u8> {
        let mut seed = 0x2545_f491_u32;
        let pixels: Vec<u8> = (0..width * height * 3)
            .map(|_| {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                seed as u8
            })
            .collect();
        let mut out = Vec::new();
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().unwrap();
        writer.write_image_data(&pixels).unwrap();
        writer.finish().unwrap();
        out
    }

    #[test]
    fn holds_the_caps_images_ts_holds() {
        let caps: Value = serde_json::from_str(CAPS).unwrap();
        assert_eq!(caps["edge"], EDGE_MAX);
        assert_eq!(caps["imageBytes"], IMAGE_MAX_BYTES);
        assert_eq!(caps["referencesPerNote"], REFERENCES_MAX);
        assert_eq!(caps["folderBytes"], FOLDER_MAX_BYTES);
        assert_eq!(caps["folderWarnBytes"], FOLDER_WARN_BYTES);
    }

    #[test]
    fn takes_a_png_up_to_1920_px_and_1_mb_only() {
        assert_eq!(png_size(&noise(30, 20)), Some((30, 20)));
        assert_eq!(image_problem(&noise(30, 20)), None);
        assert_eq!(image_problem(b"GIF89a not a png at all"), Some("the image is not a PNG".into()));
        let wide = noise(1921, 1);
        assert_eq!(image_problem(&wide), Some("the image is 1921x1 px, over 1920 px on its long edge".into()));
        assert_eq!(image_problem(&noise(1, 1920)), None);
        let big = vec![0u8; IMAGE_MAX_BYTES + 1];
        assert!(image_problem(&big).unwrap().contains("over 1048576"));
        assert_eq!(references_problem(4), None);
        assert_eq!(references_problem(5), Some("5 reference images, over 4 on a note".into()));
    }

    #[test]
    fn the_folder_warns_from_40_mb_and_refuses_past_50() {
        assert_eq!(folder_problem(FOLDER_WARN_BYTES), Ok(None));
        assert!(folder_problem(FOLDER_WARN_BYTES + 1).unwrap().unwrap().contains("40 MB of 50 MB"));
        assert_eq!(folder_problem(FOLDER_MAX_BYTES).map(|w| w.is_some()), Ok(true));
        assert!(folder_problem(FOLDER_MAX_BYTES + 1).unwrap_err().contains("over 50 MB"));
    }

    #[test]
    fn keeps_an_image_once_by_its_hash_and_refuses_a_new_one_past_the_folder_cap() {
        let dir = tempfile::tempdir().unwrap();
        let images = QaImages::new(dir.path());
        let png = noise(40, 30);
        let stored = images.put(&png).unwrap();
        let hash = stored["hash"].as_str().unwrap().to_string();
        assert!(is_hash(&hash));
        assert_eq!(stored, json!({ "hash": hash, "bytes": png.len(), "width": 40, "height": 30 }));
        assert_eq!(images.get(&hash), Some(png.clone()));
        assert_eq!(images.put(&png).unwrap()["hash"], hash.as_str());
        assert_eq!(std::fs::read_dir(dir.path().join(DIR)).unwrap().count(), 1);
        assert_eq!(images.get("../qa-notes"), None);
        assert_eq!(images.put(b"not a png").unwrap_err().0, 400);
        // a folder near its cap: a warning; past it, a new image is refused and one kept already still answers
        std::fs::write(dir.path().join(DIR).join("filler.bin"), vec![0u8; (FOLDER_WARN_BYTES + 1) as usize]).unwrap();
        assert!(images.put(&noise(8, 8)).unwrap()["warning"].as_str().unwrap().contains("of 50 MB"));
        std::fs::write(dir.path().join(DIR).join("filler.bin"), vec![0u8; FOLDER_MAX_BYTES as usize]).unwrap();
        assert_eq!(images.put(&noise(9, 9)).unwrap_err().0, 507);
        assert!(images.put(&png).unwrap()["warning"].is_string());
    }

    #[test]
    fn crops_a_png_to_a_rect_held_inside_it() {
        let png = noise(50, 40);
        let crop = crop_png(&png, 10, 5, 20, 30).unwrap();
        assert_eq!(png_size(&crop), Some((20, 30)));
        let (whole, _, _) = rgba_of(&png).unwrap();
        let (cut, _, _) = rgba_of(&crop).unwrap();
        assert_eq!(cut[..4], whole[((5 * 50 + 10) * 4) as usize..][..4]);
        assert_eq!(png_size(&crop_png(&png, 40, 30, 100, 100).unwrap()), Some((10, 10)));
        assert_eq!(crop_png(&png, 50, 0, 10, 10), None);
        assert_eq!(crop_png(b"not a png", 0, 0, 1, 1), None);
    }

    #[test]
    fn fits_a_png_under_a_byte_cap_scaled_down_as_little_as_that_takes() {
        let png = noise(400, 200);
        assert!(png.len() > 64 * 1024);
        let (small, w, h) = fit_png(&png, 64 * 1024).unwrap();
        assert!(small.len() <= 64 * 1024, "{}", small.len());
        assert_eq!(png_size(&small), Some((w, h)));
        assert!((100..400).contains(&w) && (f64::from(w) / f64::from(h) - 2.0).abs() < 0.05, "{w}x{h}");
        assert_eq!(fit_png(&png, png.len()).unwrap().0, png);
        assert_eq!(fit_png(&png, 10), None);
        assert_eq!(fit_png(b"not a png", 10), None);
    }
}
