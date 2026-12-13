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
// The folder keeps itself under its cap: a new image that would pass it first removes the oldest images no note and no waiting
// proposal names (a 64-hex hash anywhere in the notes file or the proposals), and is refused only when what is left is all held. A write
// is a PNG that decodes, whole (its chunks end at `IEND`); the server never decodes a size past `DECODE_EDGE_MAX` / `DECODE_PIXELS_MAX`.
//
// POST /api/qa/images          `{ png }` (base64) → 200 `{ hash, bytes, width, height, warning? }`
// GET  /api/qa/images/<hash>   → 200 the PNG

use std::collections::HashSet;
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
/// The folder a dev setup names in place of DATA_DIR/qa-images: the repo's `src/qa/data/images`, which the Vite dev page writes (set by
/// tools/start.mjs `--dev` only, beside qa_notes.rs `DEV_ENV`).
pub const DEV_ENV: &str = "DASHBOARD_QA_IMAGES";
/// The longest edge of an image (px), the largest one (bytes), and the most reference images on a note.
pub const EDGE_MAX: u32 = 1920;
pub const IMAGE_MAX_BYTES: usize = 1024 * 1024;
pub const REFERENCES_MAX: usize = 4;
/// The folder's cap (bytes), and where it starts to warn.
pub const FOLDER_MAX_BYTES: u64 = 50 * 1024 * 1024;
pub const FOLDER_WARN_BYTES: u64 = 40 * 1024 * 1024;
/// The most the server decodes of a PNG, whatever it declares: its longest edge and its pixels (a header can say anything).
pub const DECODE_EDGE_MAX: u32 = 8192;
pub const DECODE_PIXELS_MAX: u64 = 40_000_000;
/// The longest edge of a picture sent to the agent (the model API's own resize point).
pub const SHOT_EDGE: u32 = 1568;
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

/// Whether `bytes` are PNG chunks from the signature to an `IEND` that ends them: `IHDR` first, some `IDAT`, nothing after.
pub fn png_whole(bytes: &[u8]) -> bool {
    let (mut at, mut first, mut data) = (PNG_SIGNATURE.len(), true, false);
    while let Some(head) = bytes.get(at..at + 8) {
        let len = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let name = &head[4..8];
        if (first && name != b"IHDR") || (!first && name == b"IHDR") {
            return false;
        }
        data |= name == b"IDAT";
        let Some(end) = at.checked_add(12).and_then(|n| n.checked_add(len)) else { return false };
        if end > bytes.len() {
            return false;
        }
        if name == b"IEND" {
            return data && end == bytes.len();
        }
        (first, at) = (false, end);
    }
    false
}

/// What is wrong with an image as stored; none: `None`. A PNG, whole, at most `IMAGE_MAX_BYTES` and `EDGE_MAX` px on its long edge.
pub fn image_problem(bytes: &[u8]) -> Option<String> {
    if bytes.len() > IMAGE_MAX_BYTES {
        return Some(format!("the image is {} bytes, over {IMAGE_MAX_BYTES}", bytes.len()));
    }
    let Some((width, height)) = png_size(bytes) else { return Some("the image is not a PNG".into()) };
    if width.max(height) > EDGE_MAX {
        return Some(format!("the image is {width}x{height} px, over {EDGE_MAX} px on its long edge"));
    }
    (!png_whole(bytes)).then(|| "the image is not a whole PNG".into())
}

/// Why a PNG that declares `width` × `height` is not decoded here; fine: `None`. Read from the header, before any decoder or buffer.
pub fn decode_problem(width: u32, height: u32) -> Option<String> {
    (width.max(height) > DECODE_EDGE_MAX || u64::from(width) * u64::from(height) > DECODE_PIXELS_MAX).then(|| {
        format!(
            "the image declares {width}x{height} px, too large to read (at most {DECODE_EDGE_MAX} px a side, {} Mpx)",
            DECODE_PIXELS_MAX / 1_000_000
        )
    })
}

/// What is wrong with `count` reference images on one note; none: `None`.
pub fn references_problem(count: usize) -> Option<String> {
    (count > REFERENCES_MAX).then(|| format!("{count} reference images, over {REFERENCES_MAX} on a note"))
}

/// The folder at `bytes` once a new image is in (after the oldest images no note holds have gone): refused past `FOLDER_MAX_BYTES` (the
/// message), warned past `FOLDER_WARN_BYTES`.
pub fn folder_problem(bytes: u64) -> Result<Option<String>, String> {
    let mb = |b: u64| b / (1024 * 1024);
    if bytes > FOLDER_MAX_BYTES {
        return Err(format!(
            "Widget QA's images would take {} MB, over {} MB, and every image kept is held by a note or a waiting proposal: delete notes you are done with, or reject proposals, and try again",
            mb(bytes),
            mb(FOLDER_MAX_BYTES)
        ));
    }
    Ok((bytes > FOLDER_WARN_BYTES).then(|| {
        format!(
            "Widget QA's images take {} MB of {} MB: at {} MB the oldest images no note holds are removed to make room",
            mb(bytes),
            mb(FOLDER_MAX_BYTES),
            mb(FOLDER_MAX_BYTES)
        )
    }))
}

fn mb_of(bytes: u64) -> u64 {
    bytes / (1024 * 1024)
}

/// Every image name (64 lowercase hex digits) in `text`: how a note or a proposal holds an image, whatever field it is in.
pub fn hashes_in(text: &str) -> HashSet<String> {
    text.split(|c: char| !(c.is_ascii_digit() || ('a'..='f').contains(&c))).filter(|s| is_hash(s)).map(String::from).collect()
}

/// An image's name: its SHA-256, 64 lowercase hex digits.
pub fn is_hash(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn hash_of(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// A PNG as RGBA, 8 bits a channel; one that does not decode, or declares more than `decode_problem` allows: `None`. The size is read
/// from the header first, and the output buffer (which the decoder's own limit does not count) is checked before it is made.
fn rgba_of(bytes: &[u8]) -> Option<(Vec<u8>, u32, u32)> {
    let (width, height) = png_size(bytes)?;
    if decode_problem(width, height).is_some() {
        return None;
    }
    let mut decoder = png::Decoder::new_with_limits(std::io::Cursor::new(bytes), png::Limits { bytes: 64 * 1024 * 1024 });
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().ok()?;
    let size = reader.output_buffer_size().filter(|n| *n as u64 <= DECODE_PIXELS_MAX * 4)?;
    let mut buf = vec![0; size];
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

/// `bytes` (a PNG) as one of at most `max` bytes and `SHOT_EDGE` px on its long edge, scaled down as little as that takes; its bytes
/// and size. One that fits already is itself, decoded never; one that declares too much to decode (`decode_problem`), does not decode,
/// or would be under 16 px wide to fit: `None`.
pub fn fit_png(bytes: &[u8], max: usize) -> Option<(Vec<u8>, u32, u32)> {
    let (width, height) = png_size(bytes)?;
    let edge = f64::from(width.max(height));
    if bytes.len() <= max && width.max(height) <= SHOT_EDGE {
        return Some((bytes.to_vec(), width, height));
    }
    let (rgba, width, height) = rgba_of(bytes)?;
    // PNG size goes roughly with the pixel count: start at the area that would fit, then step down
    let mut scale = (f64::from(SHOT_EDGE) / edge).min(1.0);
    if bytes.len() > max {
        scale = scale.min((max as f64 / bytes.len() as f64).sqrt());
    }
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
        Self::at(data_dir.join(DIR))
    }

    /// The images in `dir`: the data folder's, or the one a dev setup names (`DEV_ENV`).
    pub fn at(dir: PathBuf) -> Self {
        Self { dir, write: Mutex::new(()) }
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

    /// Removes the oldest images (`<hash>.png`) not in `held`, other than `keep`, until `need` bytes are free or none is left; how many
    /// went.
    fn evict(&self, need: u64, keep: &str, held: &HashSet<String>) -> usize {
        let Ok(entries) = std::fs::read_dir(&self.dir) else { return 0 };
        let mut old: Vec<(std::time::SystemTime, String, u64)> = entries
            .flatten()
            .filter_map(|e| {
                let hash = e.file_name().to_str()?.strip_suffix(".png")?.to_string();
                let meta = e.metadata().ok().filter(|m| m.is_file())?;
                (is_hash(&hash) && hash != keep && !held.contains(&hash))
                    .then(|| (meta.modified().unwrap_or(std::time::UNIX_EPOCH), hash, meta.len()))
            })
            .collect();
        old.sort();
        let (mut freed, mut gone) = (0, 0);
        for (_, hash, len) in old {
            if freed >= need {
                break;
            }
            if std::fs::remove_file(self.file(&hash)).is_ok() {
                freed += len;
                gone += 1;
            }
        }
        gone
    }

    /// Keeps a checked image (one kept already is not written again); what it is: `{ hash, bytes, width, height, warning? }`. One that
    /// would take the folder past its cap first removes the oldest images `referenced` does not name (the hashes the notes and the
    /// waiting proposals hold; `None`: not known, so none goes) and is refused only if that is not enough.
    pub fn put(&self, bytes: &[u8], referenced: impl FnOnce() -> Option<HashSet<String>>) -> Result<Value, Failed> {
        if let Some(problem) = image_problem(bytes) {
            return Err((if bytes.len() > IMAGE_MAX_BYTES { 413 } else { 400 }, format!("images: {problem}")));
        }
        // at most EDGE_MAX px a side by now: a decode is cheap, and it says the bytes are the picture the header claims
        if rgba_of(bytes).is_none() {
            return Err((400, "images: the image does not decode as a PNG".into()));
        }
        let (width, height) = png_size(bytes).unwrap_or_default();
        let hash = hash_of(bytes);
        let _held = self.write.lock().unwrap_or_else(PoisonError::into_inner);
        let file = self.file(&hash);
        let kept = file.is_file();
        let mut total = self.folder_bytes() + if kept { 0 } else { bytes.len() as u64 };
        let mut evicted = 0;
        if !kept && total > FOLDER_MAX_BYTES {
            if let Some(held) = referenced() {
                evicted = self.evict(total - FOLDER_MAX_BYTES, &hash, &held);
                total = self.folder_bytes() + bytes.len() as u64;
            }
        }
        let mut warning = match folder_problem(total) {
            Ok(warning) => warning,
            Err(full) if !kept => return Err((507, format!("images: {full}"))),
            Err(full) => Some(full),
        };
        if evicted > 0 {
            warning =
                Some(format!("Widget QA's images were at {} MB: the {evicted} oldest no note holds were removed", mb_of(FOLDER_MAX_BYTES)));
        }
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
    // the images a note or a waiting proposal holds stay; the notes or proposals unread: none is removed
    let referenced = || {
        let notes = serde_json::to_string(&app.qa_notes.get().ok()?).ok()?;
        let proposals = serde_json::to_string(&app.qa_channel.proposals()).ok()?;
        Some(&hashes_in(&notes) | &hashes_in(&proposals))
    };
    Ok(match app.qa_images.put(&png, referenced) {
        Ok(stored) => http::json(200, &stored),
        Err((status, message)) => http::text(status, message),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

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
        let stored = images.put(&png, || None).unwrap();
        let hash = stored["hash"].as_str().unwrap().to_string();
        assert!(is_hash(&hash));
        assert_eq!(stored, json!({ "hash": hash, "bytes": png.len(), "width": 40, "height": 30 }));
        assert_eq!(images.get(&hash), Some(png.clone()));
        assert_eq!(images.put(&png, || None).unwrap()["hash"], hash.as_str());
        assert_eq!(std::fs::read_dir(dir.path().join(DIR)).unwrap().count(), 1);
        assert_eq!(images.get("../qa-notes"), None);
        assert_eq!(images.put(b"not a png", || None).unwrap_err().0, 400);
        // a folder near its cap: a warning; past it, a new image is refused and one kept already still answers
        std::fs::write(dir.path().join(DIR).join("filler.bin"), vec![0u8; (FOLDER_WARN_BYTES + 1) as usize]).unwrap();
        assert!(images.put(&noise(8, 8), || None).unwrap()["warning"].as_str().unwrap().contains("of 50 MB"));
        std::fs::write(dir.path().join(DIR).join("filler.bin"), vec![0u8; FOLDER_MAX_BYTES as usize]).unwrap();
        assert_eq!(images.put(&noise(9, 9), || None).unwrap_err().0, 507);
        assert!(images.put(&png, || None).unwrap()["warning"].is_string());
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

    /// A PNG's signature and header only, `width` × `height`, RGBA 16 bits: what a hostile page could send in 33 bytes.
    fn lying_header(width: u32, height: u32) -> Vec<u8> {
        let mut out = PNG_SIGNATURE.to_vec();
        out.extend_from_slice(&[0, 0, 0, 13]);
        out.extend_from_slice(b"IHDR");
        out.extend_from_slice(&width.to_be_bytes());
        out.extend_from_slice(&height.to_be_bytes());
        out.extend_from_slice(&[16, 6, 0, 0, 0, 0, 0, 0, 0]);
        out
    }

    #[test]
    fn a_header_that_declares_a_huge_picture_is_refused_before_any_decode() {
        for (w, h) in [(65_535, 65_535), (8193, 1), (1, 8193), (7000, 6000)] {
            let hostile = lying_header(w, h);
            assert!(decode_problem(w, h).is_some(), "{w}x{h}");
            assert_eq!(fit_png(&hostile, 10), None, "{w}x{h}");
            assert_eq!(crop_png(&hostile, 0, 0, 10, 10), None, "{w}x{h}");
            assert!(rgba_of(&hostile).is_none(), "{w}x{h}");
        }
        assert_eq!(decode_problem(8192, 4880), None);
        assert!(decode_problem(8192, 4883).is_some(), "over 40 Mpx");
        // a lying header over a real stream does not decode either, whatever its size
        let mut lie = noise(40, 30);
        lie[16..20].copy_from_slice(&60_000u32.to_be_bytes());
        assert_eq!(fit_png(&lie, 10), None);
    }

    #[test]
    fn a_png_is_whole_from_its_signature_to_its_iend() {
        let png = noise(20, 20);
        assert!(png_whole(&png));
        assert_eq!(image_problem(&png), None);
        let mut trailing = png.clone();
        trailing.extend_from_slice(b"<script>alert(1)</script>");
        assert_eq!(image_problem(&trailing), Some("the image is not a whole PNG".into()));
        assert!(!png_whole(&png[..png.len() - 5]));
        assert!(!png_whole(&lying_header(10, 10)), "a header alone");
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(QaImages::new(dir.path()).put(&trailing, || None).unwrap_err().0, 400);
        // whole in shape, not a picture: a decode says so
        let mut empty = lying_header(10, 10);
        empty[24] = 8;
        empty[25] = 2;
        empty.extend_from_slice(&[0, 0, 0, 4]);
        empty.extend_from_slice(b"IDAT");
        empty.extend_from_slice(&[1, 2, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0]);
        empty.extend_from_slice(b"IEND");
        empty.extend_from_slice(&[0; 4]);
        assert!(png_whole(&empty));
        assert_eq!(QaImages::new(dir.path()).put(&empty, || None).unwrap_err(), (400, "images: the image does not decode as a PNG".into()));
    }

    #[test]
    fn a_picture_over_the_edge_is_scaled_down_keeping_its_aspect_even_when_its_bytes_fit() {
        let png = noise(1700, 40);
        assert!(png.len() < 1024 * 1024);
        let (small, w, h) = fit_png(&png, usize::MAX).unwrap();
        assert_eq!((w, h), (SHOT_EDGE, 37));
        assert_eq!(png_size(&small), Some((w, h)));
        let (tall, w, h) = fit_png(&noise(40, 1700), usize::MAX).unwrap();
        assert_eq!((w, h), (37, SHOT_EDGE));
        assert_eq!(png_size(&tall), Some((w, h)));
        // the byte cap is held after the scaling
        let (tight, _, _) = fit_png(&png, 40 * 1024).unwrap();
        assert!(tight.len() <= 40 * 1024);
    }

    /// Sets `file`'s modified time to `secs` seconds after the epoch.
    fn age(file: &Path, secs: u64) {
        let f = std::fs::OpenOptions::new().write(true).open(file).unwrap();
        f.set_modified(std::time::UNIX_EPOCH + Duration::from_secs(secs)).unwrap();
    }

    #[test]
    fn at_the_cap_the_oldest_images_no_note_holds_make_room_and_a_held_one_stays() {
        let dir = tempfile::tempdir().unwrap();
        let images = QaImages::new(dir.path());
        let folder = dir.path().join(DIR);
        let (old, held, young) = (noise(30, 30), noise(31, 30), noise(32, 30));
        let hash = |png: &[u8]| images.put(png, || None).unwrap()["hash"].as_str().unwrap().to_string();
        let (old_hash, held_hash, young_hash) = (hash(&old), hash(&held), hash(&young));
        for (h, at) in [(&old_hash, 1_000), (&held_hash, 500), (&young_hash, 2_000)] {
            age(&folder.join(format!("{h}.png")), at);
        }
        // the folder is full but for the three
        let used: u64 = (old.len() + held.len() + young.len()) as u64;
        std::fs::write(folder.join("filler.bin"), vec![0u8; (FOLDER_MAX_BYTES - used) as usize]).unwrap();
        let fresh = noise(28, 30);
        // nothing known of the references: nothing goes, the image is refused
        assert_eq!(images.put(&fresh, || None).unwrap_err().0, 507);
        assert!(images.get(&old_hash).is_some());
        // the notes hold `held`: the oldest of the rest goes, the held one stays though it is older, the new one is kept
        let stored = images.put(&fresh, || Some(HashSet::from([held_hash.clone()]))).unwrap();
        assert!(stored["warning"].as_str().unwrap().contains("1 oldest no note holds were removed"));
        assert_eq!(images.get(&old_hash), None);
        assert!(images.get(&held_hash).is_some() && images.get(&young_hash).is_some());
        assert_eq!(images.get(stored["hash"].as_str().unwrap()), Some(fresh));
        // everything left is held (or not an image): refused, and nothing more goes
        let all = HashSet::from([held_hash.clone(), young_hash.clone(), stored["hash"].as_str().unwrap().to_string()]);
        std::fs::write(folder.join("filler.bin"), vec![0u8; (FOLDER_MAX_BYTES - 2_000) as usize]).unwrap();
        let (status, message) = images.put(&noise(34, 30), || Some(all.clone())).unwrap_err();
        assert_eq!(status, 507);
        assert!(message.contains("held by a note"), "{message}");
        assert!(images.get(&held_hash).is_some() && images.get(&young_hash).is_some());
    }

    #[test]
    fn an_image_name_is_found_wherever_a_note_or_proposal_holds_it() {
        let (a, b) = ("a".repeat(64), "0123456789abcdef".repeat(4));
        let text = format!(r#"{{"Clock":{{"2x1":{{"before":"{a}","refs":["{b}","{}","{}F"]}}}}}}"#, "c".repeat(63), "d".repeat(63));
        assert_eq!(hashes_in(&text), HashSet::from([a, b]));
    }
}
