//! lost-board native backend.
//!
//! Exposes Tauri commands that a pure web page cannot do:
//! - open a folder in the OS file explorer
//! - open a `.sln` (or any file) using its registered OS file association
//! - read live CPU / RAM usage
//!
//! All commands are local-only (single-user app). No network server is exposed.

use serde::Serialize;
use std::{fs, path::{Path, PathBuf}};
use tauri::Manager;
use sysinfo::{CpuRefreshKind, MemoryRefreshKind, RefreshKind, System};
use base64::Engine;

mod captions;
mod captions_translate;
mod media;
mod romanize;
mod spectrum;
use captions::{
    caption_clear, caption_devices, caption_download_model, caption_models, caption_open_folder,
    caption_poll, caption_remove_model, caption_save, caption_set_device, caption_start,
    caption_stop,
};
use captions_translate::{
    caption_polish_line, caption_translate_batch, caption_translate_health, caption_translator_start,
    caption_translator_set_keep_running, caption_translator_status, caption_translator_stop,
};

#[derive(Serialize, Clone)]
struct DiskStat {
    mount: String,
    name: String,
    total_bytes: u64,
    used_bytes: u64,
    percent: f32,
}

#[derive(Serialize)]
struct BatteryStat {
    percent: u8,
    charging: bool,
    ac: bool,
}

#[derive(Serialize)]
struct SystemStats {
    cpu_percent: f32,
    ram_used_bytes: u64,
    ram_total_bytes: u64,
    ram_percent: f32,
    uptime_secs: u64,
    disks: Vec<DiskStat>,
    battery: Option<BatteryStat>,
}

/// Open a folder in the OS file explorer. Accepts an absolute path.
#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.is_dir() {
        return Err(format!("Folder not found: {path}"));
    }
    open_path(&path)
}

/// Open a solution (`.sln`) or any file via its registered OS file association.
/// This *opens* the file — it does NOT build the solution.
#[tauri::command]
fn open_solution(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("File not found: {path}"));
    }
    open_path(&path)
}

/// Open a URL in the default browser.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    open_path(&url)
}

/// Open a native folder picker; returns the chosen absolute path or `None`.
#[tauri::command]
async fn pick_folder() -> Result<Option<String>, String> {
    let dir = rfd::AsyncFileDialog::new()
        .set_title("Choose a folder")
        .pick_folder()
        .await;
    Ok(dir.map(|d| d.path().to_string_lossy().into_owned()))
}

/// Open a native file picker filtered to solutions; returns the path or `None`.
#[tauri::command]
async fn pick_solution() -> Result<Option<String>, String> {
    let file = rfd::AsyncFileDialog::new()
        .set_title("Choose a solution (.sln)")
        .add_filter("Solution", &["sln"])
        .pick_file()
        .await;
    Ok(file.map(|f| f.path().to_string_lossy().into_owned()))
}

/// Open a native image picker for a custom tile-head icon; returns path or None.
#[tauri::command]
async fn pick_icon() -> Result<Option<String>, String> {
    let file = rfd::AsyncFileDialog::new()
        .set_title("Choose an icon (.ico, .png, .jpg, .svg)")
        .add_filter("Icon", &["ico", "png", "jpg", "jpeg", "svg"])
        .pick_file()
        .await;
    Ok(file.map(|f| f.path().to_string_lossy().into_owned()))
}

/// Classify a dropped path so the frontend can add it as a folder or a solution:
/// returns `"dir"`, `"sln"` (a solution/project file), or `"file"` (any other file).
#[tauri::command]
fn classify_path(path: String) -> String {
    let p = Path::new(&path);
    if p.is_dir() {
        "dir".into()
    } else if p.is_file()
        && matches!(
            p.extension().and_then(|e| e.to_str()),
            Some("sln" | "slnx" | "csproj")
        )
    {
        "sln".into()
    } else if p.is_file() {
        "file".into()
    } else {
        "missing".into()
    }
}

/// Read an image file (e.g. a custom tile-head icon) and return it as a data URI.
/// Validates that it's an image extension; reuses the base64 helpers.
#[tauri::command]
fn load_tile_icon(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let mime = match ext.as_str() {
        "ico" => "image/x-icon",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "svg" => "image/svg+xml",
        _ => return Err("unsupported icon file type".into()),
    };
    let bytes = fs::read(p).map_err(|e| format!("Failed to read icon: {e}"))?;
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:{mime};base64,{b64}"))
}

/// Open a native image picker for a frame tile (image/GIF); returns path or None.
#[tauri::command]
async fn pick_image() -> Result<Option<String>, String> {
    let file = rfd::AsyncFileDialog::new()
        .set_title("Choose an image or GIF")
        .add_filter("Image", &["png", "jpg", "jpeg", "gif", "webp", "svg"])
        .pick_file()
        .await;
    Ok(file.map(|f| f.path().to_string_lossy().into_owned()))
}

/// Read an image/GIF file for a photo-frame tile and return it as a data URI.
#[tauri::command]
fn load_frame_image(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => return Err("unsupported image file type".into()),
    };
    let bytes = fs::read(p).map_err(|e| format!("Failed to read image: {e}"))?;
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:{mime};base64,{b64}"))
}

#[derive(Serialize)]
struct ProjectEntry {
    /// Full path of the project folder.
    folder: String,
    /// Optional solution path found within (or below) the project folder.
    solution: Option<String>,
}

/// Scan a repository root: every immediate subfolder becomes a "project". For
/// each, walk downward until a solution file (.sln/.slnx/.csproj) is found.
/// Also returns any solution files loose in the root itself.
#[tauri::command]
fn scan_project_root(root: String) -> Result<Vec<ProjectEntry>, String> {
    let root_p = Path::new(&root);
    if !root_p.is_dir() {
        return Err(format!("Root folder not found: {root}"));
    }

    // Solutions loose in the root (e.g. repo-level .sln) get a "root" pseudo-project.
    let mut projects = Vec::new();
    let mut root_solutions: Vec<String> = Vec::new();
    for entry in fs::read_dir(root_p)
        .map_err(|e| format!("Failed to read root: {e}"))?
        .filter_map(Result::ok)
    {
        // Never follow symlinked entries at the root either.
        if entry.file_type().map(|t| t.is_symlink()).unwrap_or(false) {
            continue;
        }
        let p = entry.path();
        if p.is_file() {
            if let Some(sln) = solution_in(&p) {
                root_solutions.push(sln);
            }
        } else if p.is_dir() {
            // Skip common ignored dirs and hidden/dot-dirs (e.g. .vs, .idea).
            let name = p.file_name().and_then(|x| x.to_str()).unwrap_or("");
            if is_ignored_dir(name) {
                continue;
            }
            let solution = find_solution(&p, 0);
            projects.push(ProjectEntry {
                folder: p.to_string_lossy().into_owned(),
                solution,
            });
        }
    }

    if !root_solutions.is_empty() {
        projects.insert(0, ProjectEntry {
            folder: root_p.to_string_lossy().into_owned(),
            solution: pick_best_solution(&mut root_solutions),
        });
    }

    projects.sort_by(|a, b| a.folder.cmp(&b.folder));
    Ok(projects)
}

/// Directories never treated as projects and never recursed into.
fn is_ignored_dir(name: &str) -> bool {
    name.starts_with('.')
        || matches!(
            name,
            "node_modules" | "bin" | "obj" | "target" | "dist" | "out"
        )
}

/// A folder can hold several candidates (e.g. a .sln next to a .csproj).
/// The Solution button opens exactly one path, so pick a single winner:
/// .sln first, then .slnx, then .csproj, alphabetical within each kind.
fn pick_best_solution(candidates: &mut Vec<String>) -> Option<String> {
    candidates.sort();
    let rank = |s: &str| {
        if s.ends_with(".sln") {
            0
        } else if s.ends_with(".slnx") {
            1
        } else {
            2
        }
    };
    candidates.sort_by_key(|s| rank(s));
    candidates.into_iter().next().cloned()
}

fn solution_in(p: &Path) -> Option<String> {
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
    if matches!(ext, "sln" | "slnx" | "csproj") {
        Some(p.to_string_lossy().into_owned())
    } else {
        None
    }
}

/// Recursively search `dir` for a solution file, up to `depth` levels.
/// Single pass: collects candidate files + subdirs together, skipping
/// symlinked entries up front so linked trees are never followed.
fn find_solution(dir: &Path, depth: usize) -> Option<String> {
    let mut here = Vec::new();
    let mut subdirs = Vec::new();
    if let Ok(read) = fs::read_dir(dir) {
        for entry in read.filter_map(Result::ok) {
            // Never follow symlinked dirs (avoids cycles / duplicated trees).
            if entry.file_type().map(|t| t.is_symlink()).unwrap_or(false) {
                continue;
            }
            let p = entry.path();
            if p.is_file() {
                if let Some(s) = solution_in(&p) {
                    here.push(s);
                }
            } else if p.is_dir() {
                subdirs.push(p);
            }
        }
    }
    if !here.is_empty() {
        return pick_best_solution(&mut here);
    }
    if depth >= 4 {
        return None;
    }
    for p in subdirs {
        let name = p.file_name().and_then(|x| x.to_str()).unwrap_or("");
        if is_ignored_dir(name) {
            continue;
        }
        if let Some(s) = find_solution(&p, depth + 1) {
            return Some(s);
        }
    }
    None
}

#[derive(Serialize)]
struct FeedItem {
    title: String,
    link: String,
}

#[derive(Serialize)]
struct FeedResult {
    feed_title: String,
    items: Vec<FeedItem>,
}

/// Fetch and parse an RSS/Atom feed. Running in Rust avoids browser CORS
/// restrictions that would block arbitrary news feeds from the webview.
/// Returns the feed title and its entries (title + link each).
#[tauri::command]
async fn fetch_rss(url: String) -> Result<FeedResult, String> {
    let body = reqwest::Client::new()
        .get(&url)
        .header("User-Agent", "lost-board/0.1")
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("request failed: {e}"))?
        .bytes()
        .await
        .map_err(|e| format!("read failed: {e}"))?;

    let feed = feed_rs::parser::parse(&body[..])
        .map_err(|e| format!("parse failed: {e}"))?;

    let items = feed
        .entries
        .into_iter()
        .filter_map(|e| {
            let link = e
                .links
                .iter()
                .find(|l| l.rel.as_deref().unwrap_or("alternate") == "alternate" || l.href.starts_with("http"))
                .map(|l| l.href.clone())
                .or(e.links.first().map(|l| l.href.clone()));
            let title = e.title.map(|t| t.content).unwrap_or_default();
            let link = link.unwrap_or_default();
            if title.is_empty() && link.is_empty() {
                None
            } else {
                Some(FeedItem { title, link })
            }
        })
        .take(20)
        .collect();

    Ok(FeedResult {
        feed_title: feed.title.map(|t| t.content).unwrap_or_default(),
        items,
    })
}

const FAVICON_DIR: &str = "favicons";

/// Fetch a site favicon (via DuckDuckGo's keyless icon service), cache it under
/// the app-data dir, and return it as a `data:` URI. Subsequent calls for the
/// same host are served from the on-disk cache (no network), so the app works
/// offline once an icon has been fetched.
#[tauri::command]
async fn cache_favicon(app: tauri::AppHandle, host: String) -> Result<String, String> {
    // Sanitize the host into a safe file name.
    let safe: String = host
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '.' || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect();
    if safe.is_empty() {
        return Err("invalid host".into());
    }

    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to locate app-data directory: {e}"))?
        .join(FAVICON_DIR);
    let path = dir.join(format!("{safe}.ico"));

    let bytes = if path.exists() {
        fs::read(&path).map_err(|e| format!("Failed to read cached favicon: {e}"))?
    } else {
        let url = format!("https://icons.duckduckgo.com/ip3/{host}.ico");
        let resp = reqwest::Client::new()
            .get(&url)
            .header("User-Agent", "lost-board/0.1")
            .timeout(std::time::Duration::from_secs(15))
            .send()
            .await
            .map_err(|e| format!("favicon request failed: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("favicon HTTP {}", resp.status()));
        }
        let b = resp
            .bytes()
            .await
            .map_err(|e| format!("favicon read failed: {e}"))?
            .to_vec();
        fs::create_dir_all(&dir).map_err(|e| format!("Failed to create favicon dir: {e}"))?;
        fs::write(&path, &b).map_err(|e| format!("Failed to cache favicon: {e}"))?;
        b
    };

    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:image/x-icon;base64,{b64}"))
}

const IMAGE_DIR: &str = "images";
const MAX_IMAGE_BYTES: usize = 15 * 1024 * 1024;

fn sha256_hex(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(data))
}

const GOOGLE_FONT_DIR: &str = "google-fonts";
const GOOGLE_FONT_CACHE_VERSION: &str = "v1";
const GOOGLE_FONT_CACHE_MARKER: &str = "/* lost-board-google-font-cache */";
const GOOGLE_FONT_MAX_BYTES: usize = 12 * 1024 * 1024;

#[derive(Serialize)]
struct GoogleFontCss {
    css: String,
    cached: bool,
}

fn google_font_family(family: &str) -> Result<String, String> {
    let family = family.split_whitespace().collect::<Vec<_>>().join(" ");
    if family.is_empty() || family.len() > 80 {
        return Err("invalid Google font family".into());
    }
    if !family
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_'))
    {
        return Err("invalid Google font family".into());
    }
    Ok(family)
}

fn google_font_cache_path(app: &tauri::AppHandle, family: &str) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to locate app-data directory: {e}"))?
        .join(GOOGLE_FONT_DIR);
    let key = sha256_hex(family.to_ascii_lowercase().as_bytes());
    Ok(dir.join(format!("{GOOGLE_FONT_CACHE_VERSION}-{key}.css")))
}

fn extract_css_urls(css: &str) -> Vec<String> {
    let mut urls = Vec::new();
    let mut rest = css;
    while let Some(start) = rest.find("url(") {
        let after = &rest[start + 4..];
        let Some(end) = after.find(')') else {
            break;
        };
        let raw = after[..end].trim().trim_matches('"').trim_matches('\'');
        if raw.starts_with("https://fonts.gstatic.com/") && !urls.iter().any(|u| u == raw) {
            urls.push(raw.to_string());
        }
        rest = &after[end + 1..];
    }
    urls
}

fn font_mime_for_url(url: &str) -> &'static str {
    let path = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    if path.ends_with(".woff2") {
        "font/woff2"
    } else if path.ends_with(".woff") {
        "font/woff"
    } else if path.ends_with(".ttf") {
        "font/ttf"
    } else if path.ends_with(".otf") {
        "font/otf"
    } else {
        "application/octet-stream"
    }
}

/// Download a Google font's CSS and all referenced woff2 files, inline the font
/// bytes as data URIs, and cache the result under the app-data directory. The
/// cached file is used on later launches, so a downloaded font works offline.
#[tauri::command]
async fn load_google_font(app: tauri::AppHandle, family: String) -> Result<GoogleFontCss, String> {
    let family = google_font_family(&family)?;
    let path = google_font_cache_path(&app, &family)?;
    if let Ok(css) = fs::read_to_string(&path) {
        if css.contains("@font-face")
            && (css.contains(GOOGLE_FONT_CACHE_MARKER)
                || css.contains("data:font/woff2;base64,"))
        {
            return Ok(GoogleFontCss { css, cached: true });
        }
    }

    let query = family.replace(' ', "+");
    let url = format!(
        "https://fonts.googleapis.com/css2?family={query}:wght@400;700&display=swap"
    );
    let client = reqwest::Client::new();
    let resp = client
        .get(&url)
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
             (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        )
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| format!("Google Fonts request failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Google Fonts HTTP {}", resp.status()));
    }
    let css = resp
        .text()
        .await
        .map_err(|e| format!("Google Fonts read failed: {e}"))?;
    let urls = extract_css_urls(&css);
    if urls.is_empty() {
        return Err("Google Fonts returned no font files".into());
    }

    let mut inlined = css;
    for font_url in urls {
        let font_resp = client
            .get(&font_url)
            .header("User-Agent", "lost-board/0.1")
            .timeout(std::time::Duration::from_secs(30))
            .send()
            .await
            .map_err(|e| format!("font download failed: {e}"))?;
        if !font_resp.status().is_success() {
            return Err(format!("font download HTTP {}", font_resp.status()));
        }
        let bytes = font_resp
            .bytes()
            .await
            .map_err(|e| format!("font read failed: {e}"))?;
        if bytes.len() > GOOGLE_FONT_MAX_BYTES {
            return Err("font file is too large".into());
        }
        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        let mime = font_mime_for_url(&font_url);
        let data_uri = format!("data:{mime};base64,{b64}");
        inlined = inlined.replace(&font_url, &data_uri);
    }

    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create font cache dir: {e}"))?;
    }
    let cached = format!("{GOOGLE_FONT_CACHE_MARKER}\n{inlined}");
    fs::write(&path, &cached).map_err(|e| format!("Failed to cache Google font: {e}"))?;
    Ok(GoogleFontCss {
        css: cached,
        cached: false,
    })
}

/// MIME from a cached file extension (only types this command ever stores).
fn image_mime_for(ext: &str) -> &'static str {
    match ext {
        "jpg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    }
}

fn image_data_uri(ext: &str, bytes: &[u8]) -> String {
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:{};base64,{b64}", image_mime_for(ext))
}

/// Resolve an image extension: sniff the response Content-Type first
/// (Pinterest URLs often lack usable extensions), fall back to the URL
/// extension, reject anything that isn't an image.
fn image_ext_for(content_type: &str, url: &str) -> Option<&'static str> {
    match content_type {
        "image/jpeg" => Some("jpg"),
        "image/png" => Some("png"),
        "image/gif" => Some("gif"),
        "image/webp" => Some("webp"),
        "image/svg+xml" => Some("svg"),
        "image/bmp" => Some("bmp"),
        "image/avif" => Some("avif"),
        "image/x-icon" => Some("ico"),
        _ => {
            let ext = url
                .rsplit(['?', '#'])
                .next()
                .unwrap_or(url)
                .rsplit('.')
                .next()
                .unwrap_or("")
                .to_ascii_lowercase();
            match ext.as_str() {
                "jpg" | "jpeg" => Some("jpg"),
                "png" => Some("png"),
                "gif" => Some("gif"),
                "webp" => Some("webp"),
                "svg" => Some("svg"),
                "bmp" => Some("bmp"),
                "avif" => Some("avif"),
                "ico" => Some("ico"),
                _ => None,
            }
        }
    }
}

/// Fetch any image URL (meme templates, Pinterest direct links), cache the
/// bytes under app-data `images/` keyed by SHA-256 of the URL, and return a
/// data-URI. State holds the cache key (reference), never the bytes.
/// Fetching through here (never remote `<img src>`) kills CORS, hotlink
/// blocks, and URL rot after the first fetch.
#[tauri::command]
async fn fetch_image_cached(app: tauri::AppHandle, url: String) -> Result<String, String> {
    let url = url.trim().to_string();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("only http(s) image URLs can be fetched".into());
    }
    let key = sha256_hex(url.as_bytes());
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to locate app-data directory: {e}"))?
        .join(IMAGE_DIR);

    if let Ok(rd) = fs::read_dir(&dir) {
        for entry in rd.filter_map(Result::ok) {
            let p = entry.path();
            if p.file_stem().and_then(|s| s.to_str()) == Some(key.as_str()) {
                let bytes = fs::read(&p).map_err(|e| format!("Failed to read cached image: {e}"))?;
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("bin")
                    .to_string();
                return Ok(image_data_uri(&ext, &bytes));
            }
        }
    }

    let (ext, bytes) = download_image(&url).await?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create image dir: {e}"))?;
    fs::write(dir.join(format!("{key}.{ext}")), &bytes)
        .map_err(|e| format!("Failed to cache image: {e}"))?;
    Ok(image_data_uri(&ext, &bytes))
}

/// Download + validate a remote image without caching: returns extension and
/// bytes. Shared by fetch_image_cached (which also stores) and
/// save_meme_source (export path).
async fn download_image(url: &str) -> Result<(String, Vec<u8>), String> {
    let resp = reqwest::Client::new()
        .get(url)
        .header("User-Agent", "lost-board/0.1")
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| format!("image request failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("image HTTP {}", resp.status()));
    }
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if !content_type.is_empty() && !content_type.starts_with("image/") {
        return Err(format!("URL is not an image ({content_type})"));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("image read failed: {e}"))?
        .to_vec();
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err("image exceeds the 15 MB limit".into());
    }
    let ext = image_ext_for(&content_type, url).ok_or("could not determine image type")?;
    Ok((ext.to_string(), bytes))
}

#[derive(serde::Serialize)]
struct CachedImageRef {
    key: String,
    uri: String,
}

/// Import a local image file (file browse / OS drop) into the image cache.
/// Content-addressed by SHA-256 of the bytes; state stores the key only.
#[tauri::command]
async fn import_image_file(app: tauri::AppHandle, path: String) -> Result<CachedImageRef, String> {
    let ext = Path::new(&path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let ext = match ext.as_str() {
        "jpg" | "jpeg" => "jpg".to_string(),
        "png" | "gif" | "webp" | "svg" | "bmp" | "avif" | "ico" => ext,
        _ => return Err("not a supported image file".into()),
    };
    let bytes = fs::read(&path).map_err(|e| format!("Failed to read image: {e}"))?;
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err("image exceeds the 15 MB limit".into());
    }
    let key = sha256_hex(&bytes);
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to locate app-data directory: {e}"))?
        .join(IMAGE_DIR);
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create image dir: {e}"))?;
    fs::write(dir.join(format!("{key}.{ext}")), &bytes)
        .map_err(|e| format!("Failed to cache image: {e}"))?;
    Ok(CachedImageRef {
        key,
        uri: image_data_uri(&ext, &bytes),
    })
}

/// Resolve a cache key to a data-URI (collection render path). File-backed
/// entries re-fetch from `sourceUrl` on a miss via `fetch_image_cached`.
#[tauri::command]
async fn load_cached_image(app: tauri::AppHandle, key: String) -> Result<String, String> {
    if key.is_empty() || !key.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("invalid cache key".into());
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to locate app-data directory: {e}"))?
        .join(IMAGE_DIR);
    if let Ok(rd) = fs::read_dir(&dir) {
        for entry in rd.filter_map(Result::ok) {
            let p = entry.path();
            if p.file_stem().and_then(|s| s.to_str()) == Some(key.as_str()) {
                let bytes = fs::read(&p).map_err(|e| format!("Failed to read cached image: {e}"))?;
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("bin")
                    .to_string();
                return Ok(image_data_uri(&ext, &bytes));
            }
        }
    }
    Err("image not in cache".into())
}

/// Save an exported meme PNG (base64 payload from the canvas export). When
/// `dir` names an existing folder the file lands there as `filename` — the
/// caller shows the full path, so exports are never lost in a silent
/// download folder. With an empty `dir`, a native save dialog asks each time.
/// Returns the written path, or None when the dialog was cancelled.
#[tauri::command]
async fn save_meme_png(dir: String, filename: String, png_base64: String) -> Result<Option<String>, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png_base64.trim())
        .map_err(|e| format!("bad image data: {e}"))?;
    if bytes.len() < 8 || &bytes[..8] != b"\x89PNG\r\n\x1a\n" {
        return Err("payload is not a PNG image".into());
    }
    let safe = sanitize_meme_filename(&filename)?;
    let dest = match resolve_meme_dest(&dir, &safe, "Save meme PNG", "PNG", &["png"]).await? {
        Some(d) => d,
        None => return Ok(None),
    };
    fs::write(&dest, &bytes).map_err(|e| format!("Failed to save PNG: {e}"))?;
    Ok(Some(dest.to_string_lossy().into_owned()))
}

#[derive(serde::Serialize)]
struct SavedMeme {
    path: String,
    ext: String,
}

/// Save the ORIGINAL source bytes of a collection entry (no re-encode): a GIF
/// stays an animated GIF, a JPG stays a JPG. Used for caption-less exports;
/// anything with caption text still goes through the PNG canvas render.
/// Resolution order: disk cache by key, then remote download by URL (which
/// also refreshes the cache). Returns path + extension, or None on cancel.
#[tauri::command]
async fn save_meme_source(
    app: tauri::AppHandle,
    dir: String,
    stem: String,
    cache_key: String,
    source_url: String,
) -> Result<Option<SavedMeme>, String> {
    let (ext, bytes) = resolve_meme_source_bytes(&app, &cache_key, &source_url).await?;
    let stem = sanitize_meme_stem(&stem)?;
    let dest = match resolve_meme_dest(
        &dir,
        &format!("{stem}.{ext}"),
        "Save meme",
        "Images",
        &["png", "jpg", "jpeg", "gif", "webp", "bmp"],
    )
    .await?
    {
        Some(d) => d,
        None => return Ok(None),
    };
    fs::write(&dest, &bytes).map_err(|e| format!("Failed to save image: {e}"))?;
    Ok(Some(SavedMeme {
        path: dest.to_string_lossy().into_owned(),
        ext,
    }))
}

/// Shared resolution of a collection entry to its original (extension,
/// bytes): disk cache by key first, then remote download by URL (which also
/// refreshes the cache).
async fn resolve_meme_source_bytes(
    app: &tauri::AppHandle,
    cache_key: &str,
    source_url: &str,
) -> Result<(String, Vec<u8>), String> {
    let image_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to locate app-data directory: {e}"))?
        .join(IMAGE_DIR);
    if !cache_key.is_empty() && cache_key.chars().all(|c| c.is_ascii_hexdigit()) {
        if let Ok(rd) = fs::read_dir(&image_dir) {
            for entry in rd.filter_map(Result::ok) {
                let p = entry.path();
                if p.file_stem().and_then(|s| s.to_str()) == Some(cache_key) {
                    let bytes = fs::read(&p).map_err(|e| format!("Failed to read cached image: {e}"))?;
                    let ext = p
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("bin")
                        .to_string();
                    return Ok((ext, bytes));
                }
            }
        }
    }
    if source_url.starts_with("http://") || source_url.starts_with("https://") {
        if let Ok((ext, bytes)) = download_image(source_url.trim()).await {
            let key = sha256_hex(source_url.trim().as_bytes());
            fs::create_dir_all(&image_dir).map_err(|e| format!("Failed to create image dir: {e}"))?;
            let _ = fs::write(image_dir.join(format!("{key}.{ext}")), &bytes);
            return Ok((ext, bytes));
        }
    }
    Err("original image unavailable (offline and uncached)".into())
}

fn sanitize_meme_stem(stem: &str) -> Result<String, String> {
    let safe: String = stem
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect();
    if safe.is_empty() {
        return Err("invalid file name".into());
    }
    Ok(safe)
}

/// Filename variant that additionally allows dots (for caller-built names
/// like `meme-123.png` that already carry their extension).
fn sanitize_meme_filename(name: &str) -> Result<String, String> {
    let safe: String = name
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '.' || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect();
    if safe.is_empty() || safe == ".png" {
        return Err("invalid file name".into());
    }
    Ok(safe)
}

/// Resolve the export destination: fixed output dir, or a native save dialog.
/// Returns None when the dialog was cancelled.
async fn resolve_meme_dest(
    dir: &str,
    filename: &str,
    dialog_title: &str,
    filter_name: &str,
    filter_exts: &[&str],
) -> Result<Option<std::path::PathBuf>, String> {
    if dir.trim().is_empty() {
        match rfd::AsyncFileDialog::new()
            .set_title(dialog_title)
            .set_file_name(filename)
            .add_filter(filter_name, filter_exts)
            .save_file()
            .await
        {
            Some(f) => Ok(Some(f.path().to_path_buf())),
            None => Ok(None),
        }
    } else {
        let d = std::path::PathBuf::from(dir.trim());
        if !d.is_dir() {
            return Err("output folder no longer exists — pick it again".into());
        }
        Ok(Some(d.join(filename)))
    }
}

/// Load a Windows caption font (Impact preferred, bold Arial fallback).
fn load_meme_font() -> Result<Vec<u8>, String> {
    let windir = std::env::var("WINDIR").unwrap_or_else(|_| r"C:\Windows".to_string());
    for name in ["impact.ttf", "arialbd.ttf"] {
        let p = Path::new(&windir).join("Fonts").join(name);
        if let Ok(bytes) = fs::read(&p) {
            if !bytes.is_empty() {
                return Ok(bytes);
            }
        }
    }
    Err("no caption font found (expected Impact or Arial Bold in Windows Fonts)".into())
}

/// Draw one Impact-style caption (white fill, black outline, word-wrapped,
/// uppercased like the canvas preview) onto a composited GIF frame.
fn draw_meme_caption(
    img: &mut image::RgbaImage,
    text: &str,
    top_side: bool,
    font: &ab_glyph::FontRef,
) {
    let clean = text.trim().to_uppercase();
    if clean.is_empty() {
        return;
    }
    let w = img.width();
    let h = img.height();
    let size = (w / 10).max(16);
    let scale = ab_glyph::PxScale::from(size as f32);
    let mut lines: Vec<String> = Vec::new();
    let mut line = String::new();
    for word in clean.split_whitespace() {
        let test = if line.is_empty() {
            word.to_string()
        } else {
            format!("{line} {word}")
        };
        let (tw, _) = imageproc::drawing::text_size(scale, font, &test);
        if tw > (w as f32 * 0.94) as u32 && !line.is_empty() {
            lines.push(std::mem::take(&mut line));
            line = word.to_string();
        } else {
            line = test;
        }
    }
    if !line.is_empty() {
        lines.push(line);
    }
    let black = image::Rgba([0, 0, 0, 255]);
    let white = image::Rgba([255, 255, 255, 255]);
    let d = (size / 14).max(2) as i32;
    let step = size as i32 + d * 2;
    for (i, ln) in lines.iter().enumerate() {
        let (tw, _) = imageproc::drawing::text_size(scale, font, ln);
        let x = (w as i32 - tw as i32) / 2;
        let y = if top_side {
            (size / 3) as i32 + step * i as i32
        } else {
            h as i32 - (size / 3) as i32 - step * (lines.len() - i) as i32
        };
        for (dx, dy) in [
            (-d, -d),
            (0, -d),
            (d, -d),
            (-d, 0),
            (d, 0),
            (-d, d),
            (0, d),
            (d, d),
        ] {
            imageproc::drawing::draw_text_mut(img, black, x + dx, y + dy, scale, font, ln);
        }
        imageproc::drawing::draw_text_mut(img, white, x, y, scale, font, ln);
    }
}

/// Caption every frame of an animated GIF and re-encode it, preserving frame
/// delays and disposal semantics (partial frames composited onto a running
/// canvas, like a player would). Caps at 500 frames for sanity.
fn caption_gif_frames(
    bytes: &[u8],
    top: &str,
    bottom: &str,
    font: &ab_glyph::FontRef,
) -> Result<Vec<u8>, String> {
    let mut opts = gif::DecodeOptions::new();
    opts.set_color_output(gif::ColorOutput::RGBA);
    let mut reader = opts
        .read_info(std::io::Cursor::new(bytes))
        .map_err(|e| format!("GIF decode: {e}"))?;
    let (gw, gh) = (reader.width() as u32, reader.height() as u32);
    if gw == 0 || gh == 0 {
        return Err("GIF has no dimensions".into());
    }
    let mut canvas = image::RgbaImage::new(gw, gh);
    let mut out: Vec<image::Frame> = Vec::new();
    let mut count = 0u32;
    while let Some(frame) = reader
        .read_next_frame()
        .map_err(|e| format!("GIF frame: {e}"))?
    {
        count += 1;
        if count > 500 {
            return Err("GIF has too many frames (500+ cap)".into());
        }
        let (fw, fh) = (frame.width as u32, frame.height as u32);
        let (fx, fy) = (frame.left as u32, frame.top as u32);
        if fw == 0 || fh == 0 || frame.buffer.len() < (fw * fh * 4) as usize {
            continue;
        }
        let snapshot = if frame.dispose == gif::DisposalMethod::Previous {
            Some(canvas.clone())
        } else {
            None
        };
        if let Some(sub) = image::RgbaImage::from_raw(fw, fh, frame.buffer.to_vec()) {
            let cx = fx.min(gw.saturating_sub(1)) as i64;
            let cy = fy.min(gh.saturating_sub(1)) as i64;
            image::imageops::overlay(&mut canvas, &sub, cx, cy);
        }
        let mut composed = canvas.clone();
        draw_meme_caption(&mut composed, top, true, font);
        draw_meme_caption(&mut composed, bottom, false, font);
        let delay = image::Delay::from_numer_denom_ms(frame.delay as u32 * 10, 1);
        out.push(image::Frame::from_parts(composed, 0, 0, delay));
        match frame.dispose {
            gif::DisposalMethod::Background => {
                let clear = image::Rgba([0, 0, 0, 0]);
                for y in fy..(fy + fh).min(gh) {
                    for x in fx..(fx + fw).min(gw) {
                        canvas.put_pixel(x, y, clear);
                    }
                }
            }
            gif::DisposalMethod::Previous => {
                if let Some(s) = snapshot {
                    canvas = s;
                }
            }
            _ => {}
        }
    }
    if out.is_empty() {
        return Err("GIF has no frames".into());
    }
    let mut buf = Vec::new();
    {
        let mut enc = image::codecs::gif::GifEncoder::new(&mut buf);
        enc.set_repeat(image::codecs::gif::Repeat::Infinite)
            .map_err(|e| format!("GIF encode: {e}"))?;
        enc.encode_frames(out)
            .map_err(|e| format!("GIF encode: {e}"))?;
    }
    Ok(buf)
}

/// Save a CAPTIONED animated GIF: decode the source, overlay Impact-style
/// captions on every frame (delays + disposal preserved), re-encode. Falls
/// back to the static PNG path in the frontend when this fails.
#[tauri::command]
async fn save_meme_captioned_gif(
    app: tauri::AppHandle,
    dir: String,
    stem: String,
    cache_key: String,
    source_url: String,
    top: String,
    bottom: String,
) -> Result<Option<SavedMeme>, String> {
    let (ext, bytes) = resolve_meme_source_bytes(&app, &cache_key, &source_url).await?;
    if ext != "gif" {
        return Err("source is not a GIF".into());
    }
    if top.trim().is_empty() && bottom.trim().is_empty() {
        return Err("no caption text".into());
    }
    let font_bytes = load_meme_font()?;
    let stem = sanitize_meme_stem(&stem)?;
    // Resolve the destination (dialog) BEFORE the heavy CPU work so a
    // cancellation returns fast instead of waiting out the encode.
    let dest = match resolve_meme_dest(&dir, &format!("{stem}.gif"), "Save meme GIF", "GIF", &["gif"]).await? {
        Some(d) => d,
        None => return Ok(None),
    };
    // Decode + caption + re-encode is pure CPU (up to 500 frames of text
    // rasterization + quantization): keep it off the async runtime workers.
    let top_owned = top.clone();
    let bottom_owned = bottom.clone();
    let gif_bytes = tokio::task::spawn_blocking(move || {
        let font = ab_glyph::FontRef::try_from_slice(&font_bytes)
            .map_err(|e| format!("caption font: {e}"))?;
        caption_gif_frames(&bytes, &top_owned, &bottom_owned, &font)
    })
    .await
    .map_err(|e| format!("GIF worker: {e}"))??;
    fs::write(&dest, &gif_bytes).map_err(|e| format!("Failed to save GIF: {e}"))?;
    Ok(Some(SavedMeme {
        path: dest.to_string_lossy().into_owned(),
        ext: "gif".into(),
    }))
}

const KEYRING_SERVICE: &str = "lost-board";
const DEEPL_KEY_USER: &str = "deepl_api_key";
const LASTFM_KEY_USER: &str = "lastfm_api_key";

/// Store the DeepL API key in the OS secret store (never in config/git).
#[tauri::command]
fn set_deepl_key(key: String) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, DEEPL_KEY_USER)
        .map_err(|e| format!("secret store error: {e}"))?;
    entry
        .set_password(&key)
        .map_err(|e| format!("failed to store DeepL key: {e}"))
}

/// Whether a DeepL API key is currently stored (does not return the key).
#[tauri::command]
fn deepl_key_status() -> bool {
    keyring::Entry::new(KEYRING_SERVICE, DEEPL_KEY_USER)
        .and_then(|e| e.get_password())
        .map(|p| !p.is_empty())
        .unwrap_or(false)
}

/// Remove the stored DeepL API key.
#[tauri::command]
fn clear_deepl_key() -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, DEEPL_KEY_USER)
        .map_err(|e| format!("secret store error: {e}"))?;
    match entry.delete_credential() {
        Ok(()) => Ok(()),
        // Deleting a non-existent entry is fine.
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("failed to clear DeepL key: {e}")),
    }
}

/// Store the Last.fm API key in the OS secret store.
#[tauri::command]
fn set_lastfm_key(key: String) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, LASTFM_KEY_USER)
        .map_err(|e| format!("secret store error: {e}"))?;
    entry
        .set_password(&key)
        .map_err(|e| format!("failed to store Last.fm key: {e}"))
}

/// Whether a Last.fm API key is stored (does not return the key).
#[tauri::command]
fn lastfm_key_status() -> bool {
    keyring::Entry::new(KEYRING_SERVICE, LASTFM_KEY_USER)
        .and_then(|e| e.get_password())
        .map(|p| !p.is_empty())
        .unwrap_or(false)
}

/// Remove the stored Last.fm API key.
#[tauri::command]
fn clear_lastfm_key() -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, LASTFM_KEY_USER)
        .map_err(|e| format!("secret store error: {e}"))?;
    match entry.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("failed to clear Last.fm key: {e}")),
    }
}

#[derive(Clone, serde::Serialize, Default)]
struct MoodTag {
    name: String,
    count: f64,
}

#[derive(Clone, serde::Serialize, Default)]
struct MoodInfo {
    bpm: Option<f64>,
    gain: Option<f64>,
    tags: Vec<MoodTag>,
    source: Vec<String>,
}

static MOOD_CACHE: std::sync::OnceLock<
    StdMutex<std::collections::HashMap<String, MoodInfo>>,
> = std::sync::OnceLock::new();

fn mood_cache() -> &'static StdMutex<std::collections::HashMap<String, MoodInfo>> {
    MOOD_CACHE.get_or_init(|| StdMutex::new(std::collections::HashMap::new()))
}

fn main_artist_name(artist: &str) -> String {
    let mut cut = artist.len();
    // Do not split on `&`: "Above & Beyond" and "R&B" are single artists, and
    // keeping the full credit still works for multi-artist collabs.
    for marker in [",", " feat", " ft.", " x "] {
        // ASCII markers only: scan the original so a lowercased string whose
        // byte length differs (e.g. ẞ → ß, İ → i̇) can never split a char.
        for (i, _) in artist.char_indices() {
            let Some(slice) = artist.get(i..i + marker.len()) else {
                continue;
            };
            if slice.eq_ignore_ascii_case(marker) {
                cut = cut.min(i);
                break;
            }
        }
    }
    artist[..cut].trim().to_string()
}

/// Deezer tempo/loudness plus optional Last.fm mood tags. Cached per track for
/// the session; network failure is non-fatal and returns an empty mood.
#[tauri::command]
async fn mood_lookup(title: String, artist: String, duration_ms: u64) -> Result<MoodInfo, String> {
    // Duration is part of the identity because it selects the Deezer version;
    // keeping it out let an early EndTime=0 poll poison the cache for every
    // later play of the same title/artist.
    let key = format!(
        "{}|{}|{}",
        title.trim().to_lowercase(),
        artist.trim().to_lowercase(),
        duration_ms / 1000
    );
    if let Some(hit) = mood_cache().lock().unwrap().get(&key).cloned() {
        return Ok(hit);
    }
    let client = reqwest::Client::new();
    let timeout = std::time::Duration::from_secs(10);
    let mut info = MoodInfo::default();
    let mut album_id: Option<i64> = None;
    let clean = clean_title(&title);
    let lead = main_artist_name(&artist);
    let target = (duration_ms as f64 / 1000.0).round();

    let query = format!("{} {}", lead, clean);
    if let Ok(resp) = client
        .get("https://api.deezer.com/search")
        .query(&[("q", query.as_str()), ("limit", "6")])
        .header("User-Agent", LYRICS_UA)
        .timeout(timeout)
        .send()
        .await
    {
        if let Ok(v) = resp.json::<serde_json::Value>().await {
            if let Some(list) = v.get("data").and_then(|x| x.as_array()) {
                let mut best: Option<(f64, i64)> = None;
                for item in list {
                    let t = item.get("title").and_then(|x| x.as_str()).unwrap_or("");
                    let a = item
                        .get("artist")
                        .and_then(|x| x.get("name"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("");
                    let dur = item.get("duration").and_then(|x| x.as_f64()).unwrap_or(0.0);
                    let mut score = 0.0;
                    let tl = t.to_lowercase();
                    if tl == clean.to_lowercase() {
                        score += 3.0;
                    } else if tl.contains(&clean.to_lowercase()) || clean.to_lowercase().contains(&tl) {
                        score += 1.5;
                    } else {
                        score -= 2.0;
                    }
                    if a.to_lowercase().contains(&lead.to_lowercase()) {
                        score += 2.0;
                    }
                    if target > 1.0 && dur > 0.0 {
                        let d = (dur - target).abs();
                        score += if d < 2.0 { 2.0 } else if d < 6.0 { 1.0 } else if d < 15.0 { 0.0 } else { -1.5 };
                    }
                    if let Some(id) = item.get("id").and_then(|x| x.as_i64()) {
                        if best.as_ref().map(|(s, _)| score > *s).unwrap_or(true) {
                            best = Some((score, id));
                        }
                    }
                }
                if let Some((score, id)) = best {
                    if score >= 3.0 {
                        if let Ok(resp) = client
                            .get(format!("https://api.deezer.com/track/{id}"))
                            .header("User-Agent", LYRICS_UA)
                            .timeout(timeout)
                            .send()
                            .await
                        {
                            if let Ok(t) = resp.json::<serde_json::Value>().await {
                                let bpm = t.get("bpm").and_then(|x| x.as_f64()).unwrap_or(0.0);
                                if bpm > 0.0 {
                                    info.bpm = Some(bpm);
                                }
                                if let Some(gain) = t.get("gain").and_then(|x| x.as_f64()) {
                                    info.gain = Some(gain);
                                }
                                album_id = t
                                    .get("album")
                                    .and_then(|x| x.get("id"))
                                    .and_then(|x| x.as_i64());
                                info.source.push("deezer".into());
                            }
                        }
                    }
                }
            }
        }
    }

    let lfm_key = tauri::async_runtime::spawn_blocking(|| {
        keyring::Entry::new(KEYRING_SERVICE, LASTFM_KEY_USER)
            .and_then(|e| e.get_password())
            .ok()
            .filter(|k| !k.is_empty())
    })
    .await
    .ok()
    .flatten();
    if let Some(key) = lfm_key {
        let base = "https://ws.audioscrobbler.com/2.0/?format=json&autocorrect=1".to_string();
        let mut tags: Vec<MoodTag> = Vec::new();
        if let Ok(resp) = client
            .get(&base)
            .query(&[
                ("api_key", key.as_str()),
                ("method", "track.gettoptags"),
                ("artist", lead.as_str()),
                ("track", clean.as_str()),
            ])
            .header("User-Agent", LYRICS_UA)
            .timeout(timeout)
            .send()
            .await
        {
            if let Ok(v) = resp.json::<serde_json::Value>().await {
                for t in v
                    .get("toptags")
                    .and_then(|x| x.get("tag"))
                    .and_then(|x| x.as_array())
                    .into_iter()
                    .flatten()
                {
                    let name = t.get("name").and_then(|x| x.as_str()).unwrap_or("").to_lowercase();
                    if !name.is_empty() {
                        tags.push(MoodTag {
                            name,
                            count: t.get("count").and_then(|x| x.as_str()).and_then(|x| x.parse().ok()).unwrap_or(1.0),
                        });
                    }
                }
            }
        }
        if tags.len() < 3 {
            if let Ok(resp) = client
                .get(&base)
                .query(&[
                    ("api_key", key.as_str()),
                    ("method", "artist.gettoptags"),
                    ("artist", lead.as_str()),
                ])
                .header("User-Agent", LYRICS_UA)
                .timeout(timeout)
                .send()
                .await
            {
                if let Ok(v) = resp.json::<serde_json::Value>().await {
                    for t in v
                        .get("toptags")
                        .and_then(|x| x.get("tag"))
                        .and_then(|x| x.as_array())
                        .into_iter()
                        .flatten()
                    {
                        let name = t.get("name").and_then(|x| x.as_str()).unwrap_or("").to_lowercase();
                        if !name.is_empty() {
                            tags.push(MoodTag {
                                name,
                                count: t.get("count").and_then(|x| x.as_str()).and_then(|x| x.parse().ok()).unwrap_or(1.0) * 0.6,
                            });
                        }
                    }
                }
            }
        }
        if !tags.is_empty() {
            info.tags = tags.into_iter().take(15).collect();
            info.source.push("last.fm".into());
        }
    }

    if info.tags.is_empty() {
        if let Some(id) = album_id {
            if let Ok(resp) = client
                .get(format!("https://api.deezer.com/album/{id}"))
                .header("User-Agent", LYRICS_UA)
                .timeout(timeout)
                .send()
                .await
            {
                if let Ok(v) = resp.json::<serde_json::Value>().await {
                    let mut genres = Vec::new();
                    for g in v
                        .get("genres")
                        .and_then(|x| x.get("data"))
                        .and_then(|x| x.as_array())
                        .into_iter()
                        .flatten()
                    {
                        let name = g.get("name").and_then(|x| x.as_str()).unwrap_or("").to_lowercase();
                        if !name.is_empty() {
                            genres.push(MoodTag { name, count: 1.0 });
                        }
                    }
                    if !genres.is_empty() {
                        info.tags = genres;
                        info.source.push("deezer-genres".into());
                    }
                }
            }
        }
    }

    if !info.source.is_empty() {
        const MOOD_CACHE_MAX: usize = 500;
        let mut cache = mood_cache().lock().unwrap();
        if cache.len() >= MOOD_CACHE_MAX {
            cache.clear();
        }
        cache.insert(key, info.clone());
    }
    Ok(info)
}

#[derive(serde::Deserialize)]
struct DeepLTranslation {
    text: String,
}

#[derive(serde::Deserialize)]
struct DeepLResponse {
    translations: Vec<DeepLTranslation>,
}

/// Translate text with DeepL. `source_lang` may be empty for auto-detect.
/// Uses the free endpoint for keys ending in ":fx", otherwise the pro endpoint.
#[tauri::command]
async fn deepl_translate(
    text: String,
    source_lang: String,
    target_lang: String,
) -> Result<String, String> {
    let key = keyring::Entry::new(KEYRING_SERVICE, DEEPL_KEY_USER)
        .and_then(|e| e.get_password())
        .map_err(|_| "No DeepL API key configured".to_string())?;
    if key.is_empty() {
        return Err("No DeepL API key configured".into());
    }

    let endpoint = if key.trim_end().ends_with(":fx") {
        "https://api-free.deepl.com/v2/translate"
    } else {
        "https://api.deepl.com/v2/translate"
    };

    let mut form: Vec<(&str, String)> = vec![
        ("text", text),
        ("target_lang", target_lang.to_uppercase()),
    ];
    if !source_lang.is_empty() {
        form.push(("source_lang", source_lang.to_uppercase()));
    }

    let resp = reqwest::Client::new()
        .post(endpoint)
        .header("Authorization", format!("DeepL-Auth-Key {key}"))
        .form(&form)
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| format!("DeepL request failed: {e}"))?;

    let status = resp.status();
    let body = resp.text().await.map_err(|e| format!("DeepL read failed: {e}"))?;
    if !status.is_success() {
        return Err(format!("DeepL HTTP {status}: {body}"));
    }

    let parsed: DeepLResponse =
        serde_json::from_str(&body).map_err(|e| format!("DeepL parse failed: {e}"))?;
    parsed
        .translations
        .into_iter()
        .next()
        .map(|t| t.text)
        .ok_or_else(|| "DeepL returned no translation".into())
}

// ---------------------------------------------------------------------------
// Spotify. OAuth 2.0 Authorization Code + PKCE via a localhost callback server.
// Client id, access token, and refresh token are stored in the OS secret store.
// The tile acts as a remote control for the installed Spotify app / a Connect
// device (the API does not stream audio).
// ---------------------------------------------------------------------------
const SPOTIFY_CLIENT_ID: &str = "spotify_client_id";
const SPOTIFY_ACCESS: &str = "spotify_access_token";
const SPOTIFY_REFRESH: &str = "spotify_refresh_token";
const SPOTIFY_EXPIRES: &str = "spotify_token_expires_at";

// PKCE verifier is kept in memory between the authorize step and the callback.
use std::sync::Mutex as StdMutex; // avoid clash with tauri::Manager
static SPOTIFY_VERIFIER: StdMutex<Option<String>> = StdMutex::new(None);

fn spot_key(user: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, user).map_err(|e| format!("secret store error: {e}"))
}
fn spot_get(user: &str) -> Result<String, String> {
    spot_key(user)
        .and_then(|e| e.get_password().map_err(|er| format!("{er}")))
        .map(|s| s.to_string())
}
fn spot_set(user: &str, val: &str) -> Result<(), String> {
    let e = spot_key(user)?;
    e.set_password(val).map_err(|er| format!("failed to store: {er}"))
}
fn base64url_encode(data: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(data)
}
fn random_verifier() -> String {
    use rand::Rng;
    let bytes: Vec<u8> = (0..64).map(|_| rand::thread_rng().r#gen()).collect();
    base64url_encode(&bytes)
}
fn pkce_challenge(verifier: &str) -> String {
    use sha2::{Digest, Sha256};
    base64url_encode(&Sha256::digest(verifier.as_bytes()))
}

/// Store the Spotify client id in the secret store.
#[tauri::command]
fn set_spotify_client_id(id: String) -> Result<(), String> {
    spot_set(SPOTIFY_CLIENT_ID, id.trim())
}

/// Whether a Spotify client id is stored and a refresh token exists.
#[tauri::command]
fn spotify_connected() -> bool {
    spot_get(SPOTIFY_CLIENT_ID).is_ok() && spot_get(SPOTIFY_REFRESH).is_ok()
}

/// Begin Spotify authorization: open the browser to the PKCE authorize URL and
/// start a localhost callback server. Returns a URL to open.
#[tauri::command]
async fn spotify_begin() -> Result<String, String> {
    let client_id = spot_get(SPOTIFY_CLIENT_ID).map_err(|_| "No Spotify client id set".to_string())?;
    let verifier = random_verifier();
    *SPOTIFY_VERIFIER.lock().unwrap() = Some(verifier.clone());
    let challenge = pkce_challenge(&verifier);
    let redirect = "http://127.0.0.1:3937/callback";
    let scope = "user-read-playback-state user-modify-playback-state user-read-currently-playing playlist-read-private playlist-read-collaborative";
    let url = format!(
        "https://accounts.spotify.com/authorize?client_id={}&response_type=code&redirect_uri={}&scope={}&code_challenge={}&code_challenge_method=S256",
        client_id, redirect, scope, challenge
    );
    Ok(url)
}

/// Exchange the authorization code (captured on the localhost callback) for
/// tokens and store them. Call after the user returns from the browser.
#[tauri::command]
async fn spotify_capture() -> Result<(), String> {
    let verifier = SPOTIFY_VERIFIER.lock().unwrap().take();
    if verifier.is_none() {
        return Err("no pending authorization".into());
    }
    let verifier = verifier.unwrap();
    let client_id = spot_get(SPOTIFY_CLIENT_ID).map_err(|_| "No Spotify client id set".to_string())?;
    let redirect = "http://127.0.0.1:3937/callback";
    let server = tiny_http::Server::http("127.0.0.1:3937")
        .map_err(|e| format!("callback server: {e}"))?;
    let request = server
        .recv_timeout(std::time::Duration::from_secs(120))
        .map_err(|_| "timed out waiting for Spotify callback".to_string())?
        .ok_or("timed out waiting for Spotify callback".to_string())?;
    let code = {
        let url = request.url().to_string();
        let _ = request.respond(tiny_http::Response::from_string("You can close this window."));
        url.split("code=").nth(1).and_then(|s| s.split('&').next()).map(|s| s.to_string())
            .ok_or("no code in callback".to_string())?
    };
    let params = [
        ("grant_type", "authorization_code"),
        ("code", &code),
        ("redirect_uri", redirect),
        ("client_id", &client_id),
        ("code_verifier", &verifier),
    ];
    let resp = reqwest::Client::new()
        .post("https://accounts.spotify.com/api/token")
        .form(&params)
        .send()
        .await
        .map_err(|e| format!("token request: {e}"))?;
    let body = resp.text().await.map_err(|e| format!("token read: {e}"))?;
    let v: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("token parse: {e}, body: {body}"))?;
    let access = v
        .get("access_token")
        .and_then(|x| x.as_str())
        .ok_or("no access_token in response")?
        .to_string();
    let refresh = v
        .get("refresh_token")
        .and_then(|x| x.as_str())
        .unwrap_or_default()
        .to_string();
    if refresh.is_empty() {
        return Err("no refresh_token returned (PKCE should provide one)".into());
    }
    spot_set(SPOTIFY_ACCESS, &access)?;
    spot_set(SPOTIFY_REFRESH, &refresh)?;
    // Store when the access token expires (refresh proactively after that).
    let expires_in = v.get("expires_in").and_then(|x| x.as_u64()).unwrap_or(3600).min(3600);
    let expires_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() + expires_in)
        .unwrap_or(0);
    spot_set(SPOTIFY_EXPIRES, &expires_at.to_string())?;
    Ok(())
}

/// Get a valid access token, refreshing via refresh_token when expired/missing.
async fn spotify_access_token() -> Result<String, String> {
    // Valid (unexpired) token already stored? Use it.
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let valid = spot_get(SPOTIFY_EXPIRES)
        .ok()
        .and_then(|e| e.parse::<u64>().ok())
        .map(|exp| now + 60 < exp) // leave a 60s safety margin
        .unwrap_or(false);
    if valid {
        if let Ok(t) = spot_get(SPOTIFY_ACCESS) {
            return Ok(t);
        }
    }

    let refresh = spot_get(SPOTIFY_REFRESH).map_err(|_| "not connected".to_string())?;
    let client_id = spot_get(SPOTIFY_CLIENT_ID).map_err(|_| "no client id".to_string())?;
    let params = [
        ("grant_type", "refresh_token"),
        ("refresh_token", &refresh),
        ("client_id", &client_id),
    ];
    let resp = reqwest::Client::new()
        .post("https://accounts.spotify.com/api/token")
        .form(&params)
        .send()
        .await
        .map_err(|e| format!("refresh request: {e}"))?;
    let body = resp.text().await.map_err(|e| format!("refresh read: {e}"))?;
    let v: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("refresh parse: {e}, body: {body}"))?;
    let access = v
        .get("access_token")
        .and_then(|x| x.as_str())
        .ok_or_else(|| format!("refresh failed: {body}"))?
        .to_string();
    spot_set(SPOTIFY_ACCESS, &access)?;
    let expires_in = v.get("expires_in").and_then(|x| x.as_u64()).unwrap_or(3600).min(3600);
    let expires_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() + expires_in)
        .unwrap_or(0);
    spot_set(SPOTIFY_EXPIRES, &expires_at.to_string())?;
    Ok(access)
}

#[derive(serde::Serialize)]
struct SpotifyTrack {
    id: String,
    uri: String,
    title: String,
    artist: String,
    artist_id: String,
    album: String,
    art: String,
    playing: bool,
    progress_ms: u64,
    duration_ms: u64,
    shuffle: bool,
    smart_shuffle: bool,
    repeat: String,
    context_uri: String,
    context_type: String,
    device_name: String,
    device_type: String,
    device_active: bool,
}

/// Fetch the current playback state (track + shuffle/repeat flags).
/// Uses GET /me/player (a superset of currently-playing) so one call also
/// yields shuffle_state, smart_shuffle and repeat_state.
#[tauri::command]
async fn spotify_now_playing() -> Result<Option<SpotifyTrack>, String> {
    let token = spotify_access_token().await?;
    let resp = reqwest::Client::new()
        .get("https://api.spotify.com/v1/me/player")
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("now-playing request: {e}"))?;
    if resp.status() == reqwest::StatusCode::NO_CONTENT {
        return Ok(None);
    }
    let body = resp.text().await.map_err(|e| format!("read: {e}"))?;
    let v: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("parse: {e}, body: {body}"))?;
    let item = match v.get("item") {
        Some(it) if !it.is_null() => it,
        _ => return Ok(None),
    };
    let id = item.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let uri = item.get("uri").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let title = item.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let artist = item
        .get("artists")
        .and_then(|a| a.as_array())
        .and_then(|a| a.first())
        .and_then(|x| x.get("name"))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let artist_id = item
        .get("artists")
        .and_then(|a| a.as_array())
        .and_then(|a| a.first())
        .and_then(|x| x.get("id"))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let album = item.get("album").and_then(|x| x.get("name")).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let art = item
        .get("album")
        .and_then(|x| x.get("images"))
        .and_then(|x| x.as_array())
        .and_then(|a| a.first())
        .and_then(|x| x.get("url"))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let playing = v.get("is_playing").and_then(|x| x.as_bool()).unwrap_or(false);
    let progress_ms = v.get("progress_ms").and_then(|x| x.as_u64()).unwrap_or(0);
    let duration_ms = item.get("duration_ms").and_then(|x| x.as_u64()).unwrap_or(0);
    let shuffle = v.get("shuffle_state").and_then(|x| x.as_bool()).unwrap_or(false);
    let smart_shuffle = v.get("smart_shuffle").and_then(|x| x.as_bool()).unwrap_or(false);
    let repeat = v
        .get("repeat_state")
        .and_then(|x| x.as_str())
        .unwrap_or("off")
        .to_string();
    let context_uri = v
        .get("context")
        .and_then(|c| c.get("uri"))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let context_type = v
        .get("context")
        .and_then(|c| c.get("type"))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let device = v.get("device");
    let device_name = device
        .and_then(|d| d.get("name"))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let device_type = device
        .and_then(|d| d.get("type"))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let device_active = device
        .and_then(|d| d.get("is_active"))
        .and_then(|x| x.as_bool())
        .unwrap_or(false);
    Ok(Some(SpotifyTrack {
        id,
        uri,
        title,
        artist,
        artist_id,
        album,
        art,
        playing,
        progress_ms,
        duration_ms,
        shuffle,
        smart_shuffle,
        repeat,
        context_uri,
        context_type,
        device_name,
        device_type,
        device_active,
    }))
}

/// Start a playlist/album context on the active device.
#[tauri::command]
async fn spotify_play_context(context_uri: String) -> Result<(), String> {
    if !context_uri.starts_with("spotify:") {
        return Err("expected a spotify: context URI".to_string());
    }
    let token = spotify_access_token().await?;
    let payload = serde_json::json!({ "context_uri": context_uri });
    let resp = reqwest::Client::new()
        .put("https://api.spotify.com/v1/me/player/play")
        .bearer_auth(&token)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("play context request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    Ok(())
}

#[derive(serde::Serialize)]
struct SpotifySearchItem {
    kind: String,
    id: String,
    uri: String,
    name: String,
    subtitle: String,
    image: String,
    duration_ms: u64,
}

fn first_image_url(item: &serde_json::Value) -> String {
    item.get("images")
        .and_then(|i| i.as_array())
        .and_then(|a| a.first())
        .and_then(|x| x.get("url"))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string()
}

fn joined_artists(item: &serde_json::Value) -> String {
    item.get("artists")
        .and_then(|a| a.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.get("name").and_then(|n| n.as_str()))
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default()
}

/// Catalogue search for the app's command palette. Returns a flat list in a
/// stable order (tracks, artists, albums, playlists) so the UI can group and
/// navigate it with one index.
#[tauri::command]
async fn spotify_search(query: String) -> Result<Vec<SpotifySearchItem>, String> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    if query.chars().count() > 120 {
        return Err("search query too long".to_string());
    }
    let token = spotify_access_token().await?;
    let resp = reqwest::Client::new()
        .get("https://api.spotify.com/v1/search")
        .bearer_auth(&token)
        .query(&[
            ("q", query),
            ("type", "track,artist,album,playlist"),
            ("limit", "6"),
        ])
        .send()
        .await
        .map_err(|e| format!("search request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.map_err(|e| format!("search read: {e}"))?;
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    let v: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("search parse: {e}, body: {body}"))?;
    let mut items = Vec::new();

    if let Some(tracks) = v.pointer("/tracks/items").and_then(|x| x.as_array()) {
        for t in tracks.iter().filter(|t| !t.is_null()) {
            let uri = t.get("uri").and_then(|x| x.as_str()).unwrap_or("");
            if !uri.starts_with("spotify:track:")
                || matches!(t.get("is_playable").and_then(|x| x.as_bool()), Some(false))
            {
                continue;
            }
            items.push(SpotifySearchItem {
                kind: "track".to_string(),
                id: t.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                uri: uri.to_string(),
                name: t.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                subtitle: joined_artists(t),
                image: t.get("album").map(first_image_url).unwrap_or_default(),
                duration_ms: t.get("duration_ms").and_then(|x| x.as_u64()).unwrap_or(0),
            });
        }
    }

    if let Some(artists) = v.pointer("/artists/items").and_then(|x| x.as_array()) {
        for a in artists.iter().filter(|a| !a.is_null()) {
            let uri = a.get("uri").and_then(|x| x.as_str()).unwrap_or("");
            if !uri.starts_with("spotify:artist:") {
                continue;
            }
            items.push(SpotifySearchItem {
                kind: "artist".to_string(),
                id: a.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                uri: uri.to_string(),
                name: a.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                subtitle: "Artist".to_string(),
                image: first_image_url(a),
                duration_ms: 0,
            });
        }
    }

    if let Some(albums) = v.pointer("/albums/items").and_then(|x| x.as_array()) {
        for a in albums.iter().filter(|a| !a.is_null()) {
            let uri = a.get("uri").and_then(|x| x.as_str()).unwrap_or("");
            if !uri.starts_with("spotify:album:") {
                continue;
            }
            items.push(SpotifySearchItem {
                kind: "album".to_string(),
                id: a.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                uri: uri.to_string(),
                name: a.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                subtitle: joined_artists(a),
                image: first_image_url(a),
                duration_ms: 0,
            });
        }
    }

    if let Some(playlists) = v.pointer("/playlists/items").and_then(|x| x.as_array()) {
        for p in playlists.iter().filter(|p| !p.is_null()) {
            let uri = p.get("uri").and_then(|x| x.as_str()).unwrap_or("");
            if !uri.starts_with("spotify:playlist:") {
                continue;
            }
            items.push(SpotifySearchItem {
                kind: "playlist".to_string(),
                id: p.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                uri: uri.to_string(),
                name: p.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                subtitle: p
                    .get("owner")
                    .and_then(|o| o.get("display_name"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                image: first_image_url(p),
                duration_ms: 0,
            });
        }
    }

    Ok(items)
}

/// Add one track/episode to the user's playback queue.
#[tauri::command]
async fn spotify_add_to_queue(uri: String) -> Result<(), String> {
    if !(uri.starts_with("spotify:track:") || uri.starts_with("spotify:episode:")) {
        return Err("expected a spotify:track: or spotify:episode: URI".to_string());
    }
    let token = spotify_access_token().await?;
    let resp = reqwest::Client::new()
        .post("https://api.spotify.com/v1/me/player/queue")
        .bearer_auth(&token)
        .query(&[("uri", uri.as_str())])
        .header("Content-Length", "0")
        .send()
        .await
        .map_err(|e| format!("queue add request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    Ok(())
}

#[derive(serde::Serialize)]
struct SpotifyContext {
    name: String,
    image: String,
    kind: String,
    uri: String,
}

/// Current playlist/album/artist context metadata (cover + name).
#[tauri::command]
async fn spotify_context(context_uri: String) -> Result<Option<SpotifyContext>, String> {
    let parts: Vec<&str> = context_uri.split(':').collect();
    if parts.len() < 3 || parts[0] != "spotify" {
        return Ok(None);
    }
    let kind = parts[1];
    let id = parts[2..].join(":");
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Ok(None);
    }
    let url = match kind {
        "playlist" => format!("https://api.spotify.com/v1/playlists/{id}"),
        "album" => format!("https://api.spotify.com/v1/albums/{id}"),
        "artist" => format!("https://api.spotify.com/v1/artists/{id}"),
        _ => return Ok(None),
    };
    let token = spotify_access_token().await?;
    let resp = reqwest::Client::new()
        .get(&url)
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("context request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.map_err(|e| format!("context read: {e}"))?;
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    let v: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("context parse: {e}, body: {body}"))?;
    Ok(Some(SpotifyContext {
        name: v.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        image: v
            .get("images")
            .and_then(|i| i.as_array())
            .and_then(|a| a.first())
            .and_then(|x| x.get("url"))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        kind: kind.to_string(),
        uri: context_uri,
    }))
}

#[derive(serde::Serialize)]
struct SpotifyPlaylist {
    id: String,
    name: String,
    uri: String,
    image: String,
    tracks: u64,
    owner: String,
}

/// The user's playlists for the bottom drawer. Requires playlist-read scopes;
/// a missing scope surfaces as HTTP 403 and the app offers a reconnect.
#[tauri::command]
async fn spotify_playlists() -> Result<Vec<SpotifyPlaylist>, String> {
    let token = spotify_access_token().await?;
    let resp = reqwest::Client::new()
        .get("https://api.spotify.com/v1/me/playlists?limit=50")
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("playlists request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.map_err(|e| format!("playlists read: {e}"))?;
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    let v: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("playlists parse: {e}, body: {body}"))?;
    Ok(v.get("items")
        .and_then(|items| items.as_array())
        .map(|items| {
            items
                .iter()
                .filter(|item| !item.is_null())
                .map(|item| SpotifyPlaylist {
                    id: item.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    name: item.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    uri: item.get("uri").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    image: item
                        .get("images")
                        .and_then(|i| i.as_array())
                        .and_then(|a| a.first())
                        .and_then(|x| x.get("url"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string(),
                    tracks: item
                        .get("items")
                        .and_then(|t| t.get("total"))
                        .and_then(|x| x.as_u64())
                        .or_else(|| {
                            item.get("tracks")
                                .and_then(|t| t.get("total"))
                                .and_then(|x| x.as_u64())
                        })
                        .unwrap_or(0),
                    owner: item
                        .get("owner")
                        .and_then(|o| o.get("display_name"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string(),
                })
                .collect()
        })
        .unwrap_or_default())
}

#[derive(serde::Serialize)]
struct SpotifyArtist {
    id: String,
    name: String,
    image: String,
    genres: Vec<String>,
    followers: u64,
    popularity: u8,
}

/// Artist metadata for the Spotify app's artist card. Spotify has no biography
/// endpoint, so this returns image/genres/followers/popularity.
#[tauri::command]
async fn spotify_artist(id: String) -> Result<SpotifyArtist, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("invalid artist id".to_string());
    }
    let token = spotify_access_token().await?;
    let resp = reqwest::Client::new()
        .get(format!("https://api.spotify.com/v1/artists/{id}"))
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("artist request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.map_err(|e| format!("artist read: {e}"))?;
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    let v: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("artist parse: {e}, body: {body}"))?;
    Ok(SpotifyArtist {
        id: v.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        name: v.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        image: v
            .get("images")
            .and_then(|x| x.as_array())
            .and_then(|a| a.first())
            .and_then(|x| x.get("url"))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        genres: v
            .get("genres")
            .and_then(|x| x.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|g| g.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default(),
        followers: v
            .get("followers")
            .and_then(|f| f.get("total"))
            .and_then(|x| x.as_u64())
            .unwrap_or(0),
        popularity: v
            .get("popularity")
            .and_then(|x| x.as_u64())
            .unwrap_or(0)
            .min(100) as u8,
    })
}

#[derive(serde::Serialize)]
struct SpotifyDevice {
    id: String,
    name: String,
    device_type: String,
    active: bool,
    volume_percent: Option<u64>,
}

/// Available playback devices for the "Playing on" picker.
#[tauri::command]
async fn spotify_devices() -> Result<Vec<SpotifyDevice>, String> {
    let token = spotify_access_token().await?;
    let resp = reqwest::Client::new()
        .get("https://api.spotify.com/v1/me/player/devices")
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("devices request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.map_err(|e| format!("devices read: {e}"))?;
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    let v: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("devices parse: {e}, body: {body}"))?;
    Ok(v.get("devices")
        .and_then(|d| d.as_array())
        .map(|arr| {
            arr.iter()
                .map(|d| SpotifyDevice {
                    id: d.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    name: d.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    device_type: d.get("type").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    active: d.get("is_active").and_then(|x| x.as_bool()).unwrap_or(false),
                    volume_percent: d.get("volume_percent").and_then(|x| x.as_u64()),
                })
                .collect()
        })
        .unwrap_or_default())
}

/// Move playback to a device. `play` starts the current context on it.
#[tauri::command]
async fn spotify_transfer(device_id: String, play: bool) -> Result<(), String> {
    if device_id.is_empty() {
        return Err("missing device id".to_string());
    }
    let token = spotify_access_token().await?;
    let payload = serde_json::json!({
        "device_ids": [device_id],
        "play": play,
    });
    let resp = reqwest::Client::new()
        .put("https://api.spotify.com/v1/me/player")
        .bearer_auth(&token)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("transfer request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    Ok(())
}

#[derive(serde::Serialize)]
struct SpotifyTopTrack {
    id: String,
    uri: String,
    name: String,
    artists: String,
    album: String,
    art: String,
    duration_ms: u64,
}

/// Artist top tracks for the About card. Uses the user's market implicitly
/// (valid user token takes priority over the optional market parameter).
/// The endpoint is marked deprecated by Spotify; callers treat errors as
/// "no top tracks" and keep the rest of the card.
#[tauri::command]
async fn spotify_artist_top_tracks(id: String) -> Result<Vec<SpotifyTopTrack>, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("invalid artist id".to_string());
    }
    let token = spotify_access_token().await?;
    let resp = reqwest::Client::new()
        .get(format!("https://api.spotify.com/v1/artists/{id}/top-tracks"))
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("top tracks request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.map_err(|e| format!("top tracks read: {e}"))?;
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    let v: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("top tracks parse: {e}, body: {body}"))?;
    Ok(v.get("tracks")
        .and_then(|t| t.as_array())
        .map(|tracks| {
            tracks
                .iter()
                .take(5)
                .map(|t| SpotifyTopTrack {
                    id: t.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    uri: t.get("uri").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    name: t.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    artists: t
                        .get("artists")
                        .and_then(|a| a.as_array())
                        .map(|a| {
                            a.iter()
                                .filter_map(|x| x.get("name").and_then(|n| n.as_str()))
                                .collect::<Vec<_>>()
                                .join(", ")
                        })
                        .unwrap_or_default(),
                    album: t
                        .get("album")
                        .and_then(|a| a.get("name"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string(),
                    art: t
                        .get("album")
                        .and_then(|a| a.get("images"))
                        .and_then(|i| i.as_array())
                        .and_then(|a| a.first())
                        .and_then(|x| x.get("url"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string(),
                    duration_ms: t.get("duration_ms").and_then(|x| x.as_u64()).unwrap_or(0),
                })
                .collect()
        })
        .unwrap_or_default())
}

/// Start one specific track (used by the artist top-tracks list).
#[tauri::command]
async fn spotify_play_uri(track_uri: String) -> Result<(), String> {
    if !track_uri.starts_with("spotify:track:") {
        return Err("expected a spotify:track: URI".to_string());
    }
    let token = spotify_access_token().await?;
    let payload = serde_json::json!({ "uris": [track_uri] });
    let resp = reqwest::Client::new()
        .put("https://api.spotify.com/v1/me/player/play")
        .bearer_auth(&token)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("play track request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    Ok(())
}

#[derive(serde::Serialize)]
struct ArtistLink {
    label: String,
    url: String,
}

#[derive(serde::Serialize)]
struct ArtistWebInfo {
    summary: String,
    wikipedia_url: String,
    links: Vec<ArtistLink>,
}

const ARTIST_UA: &str =
    "lost-board/0.1 (personal dashboard; https://github.com/ziper123456/lost-board)";

fn wd_value(row: &serde_json::Value, key: &str) -> Option<String> {
    row.get(key)
        .and_then(|v| v.get("value"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

/// Wikipedia summary + social links for an artist, resolved by the exact
/// Spotify artist id through Wikidata property P1902. Returns None when the
/// artist has no Wikidata match; callers then show the Spotify-only card.
#[tauri::command]
async fn artist_web_info(spotify_id: String) -> Result<Option<ArtistWebInfo>, String> {
    if spotify_id.is_empty() || !spotify_id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Ok(None);
    }
    let query = format!(
        r#"SELECT ?item ?articleEn ?articleDe ?articleEs ?website ?instagram ?facebook ?tiktok ?youtube WHERE {{
  ?item wdt:P1902 "{spotify_id}".
  OPTIONAL {{ ?articleEn schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>. }}
  OPTIONAL {{ ?articleDe schema:about ?item; schema:isPartOf <https://de.wikipedia.org/>. }}
  OPTIONAL {{ ?articleEs schema:about ?item; schema:isPartOf <https://es.wikipedia.org/>. }}
  OPTIONAL {{ ?item wdt:P856 ?website. }}
  OPTIONAL {{ ?item wdt:P2003 ?instagram. }}
  OPTIONAL {{ ?item wdt:P2013 ?facebook. }}
  OPTIONAL {{ ?item wdt:P7085 ?tiktok. }}
  OPTIONAL {{ ?item wdt:P2397 ?youtube. }}
}}
LIMIT 40"#
    );
    let client = reqwest::Client::new();
    let resp = client
        .get("https://query.wikidata.org/sparql")
        .header("User-Agent", ARTIST_UA)
        .query(&[("format", "json"), ("query", query.as_str())])
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| format!("wikidata request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.map_err(|e| format!("wikidata read: {e}"))?;
    if !status.is_success() {
        return Err(format!("Wikidata HTTP {status}: {body}"));
    }
    let v: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("wikidata parse: {e}, body: {body}"))?;
    let rows = v
        .pointer("/results/bindings")
        .and_then(|b| b.as_array())
        .cloned()
        .unwrap_or_default();
    if rows.is_empty() {
        return Ok(None);
    }

    let mut article = String::new();
    let mut website = String::new();
    let mut instagram = String::new();
    let mut facebook = String::new();
    let mut tiktok = String::new();
    let mut youtube = String::new();
    for row in &rows {
        if article.is_empty() {
            article = wd_value(row, "articleEn")
                .or_else(|| wd_value(row, "articleDe"))
                .or_else(|| wd_value(row, "articleEs"))
                .unwrap_or_default();
        }
        if website.is_empty() {
            website = wd_value(row, "website").unwrap_or_default();
        }
        if instagram.is_empty() {
            instagram = wd_value(row, "instagram").unwrap_or_default();
        }
        if facebook.is_empty() {
            facebook = wd_value(row, "facebook").unwrap_or_default();
        }
        if tiktok.is_empty() {
            tiktok = wd_value(row, "tiktok").unwrap_or_default();
        }
        if youtube.is_empty() {
            youtube = wd_value(row, "youtube").unwrap_or_default();
        }
    }

    let mut summary = String::new();
    let mut wikipedia_url = article.clone();
    if !article.is_empty() {
        if let Ok(parsed) = url::Url::parse(&article) {
            let host = parsed.host_str().unwrap_or("en.wikipedia.org").to_string();
            if let Some(title) = parsed.path().strip_prefix("/wiki/") {
                let endpoint = format!("https://{host}/api/rest_v1/page/summary/{title}");
                if let Ok(resp) = client
                    .get(&endpoint)
                    .header("User-Agent", ARTIST_UA)
                    .timeout(std::time::Duration::from_secs(10))
                    .send()
                    .await
                {
                    if resp.status().is_success() {
                        if let Ok(text) = resp.text().await {
                            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) {
                                summary = json
                                    .get("extract")
                                    .and_then(|x| x.as_str())
                                    .unwrap_or("")
                                    .to_string();
                                if let Some(url) = json
                                    .pointer("/content_urls/desktop/page")
                                    .and_then(|x| x.as_str())
                                {
                                    wikipedia_url = url.to_string();
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let mut links: Vec<ArtistLink> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut push_link = |label: &str, url: String| {
        if url.is_empty() || !seen.insert(url.clone()) {
            return;
        }
        links.push(ArtistLink {
            label: label.to_string(),
            url,
        });
    };
    push_link("Wikipedia", wikipedia_url.clone());
    if website.starts_with("http") {
        push_link("Website", website);
    }
    if !instagram.is_empty() {
        push_link(
            "Instagram",
            format!("https://www.instagram.com/{}/", instagram.trim_start_matches('@')),
        );
    }
    if !facebook.is_empty() {
        push_link(
            "Facebook",
            format!("https://www.facebook.com/{}/", facebook.trim_start_matches('@')),
        );
    }
    if !tiktok.is_empty() {
        push_link(
            "TikTok",
            format!("https://www.tiktok.com/@{}/", tiktok.trim_start_matches('@')),
        );
    }
    if !youtube.is_empty() {
        push_link(
            "YouTube",
            format!("https://www.youtube.com/channel/{youtube}"),
        );
    }
    drop(push_link);
    if links.is_empty() && summary.is_empty() {
        return Ok(None);
    }

    Ok(Some(ArtistWebInfo {
        summary,
        wikipedia_url,
        links,
    }))
}

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
pub(crate) struct CoverPalette {
    accent: String,
    secondary: String,
}

static COVER_PALETTES: std::sync::OnceLock<
    StdMutex<std::collections::HashMap<String, CoverPalette>>,
> = std::sync::OnceLock::new();

fn cover_palette_cache() -> &'static StdMutex<std::collections::HashMap<String, CoverPalette>> {
    COVER_PALETTES.get_or_init(|| StdMutex::new(std::collections::HashMap::new()))
}

fn rgb_to_hsl(r: u8, g: u8, b: u8) -> (f32, f32, f32) {
    let (r, g, b) = (r as f32 / 255.0, g as f32 / 255.0, b as f32 / 255.0);
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) / 2.0;
    if (max - min).abs() < 1e-6 {
        return (0.0, 0.0, l);
    }
    let d = max - min;
    let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
    let h = if (max - r).abs() < 1e-6 {
        ((g - b) / d + if g < b { 6.0 } else { 0.0 }) / 6.0
    } else if (max - g).abs() < 1e-6 {
        ((b - r) / d + 2.0) / 6.0
    } else {
        ((r - g) / d + 4.0) / 6.0
    };
    (h, s, l)
}

fn hex_color(r: u8, g: u8, b: u8) -> String {
    format!("#{r:02x}{g:02x}{b:02x}")
}

/// Decode untrusted cover/thumbnail bytes with strict dimension and allocation
/// limits. Shared by the Spotify cover command and the Windows media source.
pub(crate) fn decode_cover_image(bytes: &[u8]) -> Result<image::DynamicImage, String> {
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| format!("guess cover format: {e}"))?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limits);
    reader.decode().map_err(|e| format!("decode cover: {e}"))
}

/// Decode an image and derive the accent/secondary pair. Shared by the Spotify
/// cover command and the Windows media (SMTC) source.
pub(crate) fn palette_from_image_bytes(bytes: &[u8]) -> Result<CoverPalette, String> {
    let img = decode_cover_image(bytes)?;
    let small = img
        .resize_exact(64, 64, image::imageops::FilterType::Triangle)
        .to_rgb8();
    let (accent, secondary) = pick_palette(small.pixels().map(|p| (p[0], p[1], p[2])));
    Ok(CoverPalette {
        accent: hex_color(accent.0, accent.1, accent.2),
        secondary: hex_color(secondary.0, secondary.1, secondary.2),
    })
}

/// Pick (accent, secondary) from image pixels: quantize to 4 bits/channel, then
/// favour frequent, saturated, non-extreme colours. Pure (unit-tested).
fn pick_palette(
    pixels: impl Iterator<Item = (u8, u8, u8)>,
) -> ((u8, u8, u8), (u8, u8, u8)) {
    use std::collections::HashMap;
    let mut bins: HashMap<u16, (u32, u32, u32, u32)> = HashMap::new();
    for (r, g, b) in pixels {
        let key = (((r >> 4) as u16) << 8) | (((g >> 4) as u16) << 4) | ((b >> 4) as u16);
        let e = bins.entry(key).or_insert((0, 0, 0, 0));
        e.0 += 1;
        e.1 += r as u32;
        e.2 += g as u32;
        e.3 += b as u32;
    }
    let mut scored: Vec<((u8, u8, u8), f32)> = bins
        .values()
        .filter(|e| e.0 > 0)
        .map(|&(n, sr, sg, sb)| {
            let r = (sr / n) as u8;
            let g = (sg / n) as u8;
            let b = (sb / n) as u8;
            let (_, s, l) = rgb_to_hsl(r, g, b);
            let extreme = if l < 0.12 || l > 0.94 { 0.12 } else { 1.0 };
            ((r, g, b), n as f32 * (0.25 + s) * extreme)
        })
        .collect();
    scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let accent = scored.first().map(|x| x.0).unwrap_or((124, 58, 237));
    let secondary = scored.get(1).map(|x| x.0).unwrap_or(accent);
    (accent, secondary)
}

/// Extract a small palette from a Spotify cover image (cached per URL). Done in
/// Rust because reading pixels from a remote image in a canvas taints it.
#[tauri::command]
async fn spotify_cover_palette(url: String) -> Result<CoverPalette, String> {
    let url = url.trim().to_string();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("invalid cover URL".into());
    }
    if let Some(p) = cover_palette_cache().lock().unwrap().get(&url).cloned() {
        return Ok(p);
    }
    let (_ext, bytes) = download_image(&url).await?;
    let palette = palette_from_image_bytes(&bytes)?;
    cover_palette_cache().lock().unwrap().insert(url, palette.clone());
    Ok(palette)
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
struct LyricWord {
    t_ms: u64,
    text: String,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
struct LyricsLine {
    t_ms: u64,
    text: String,
    /// Built-in bilingual translation (LRCLIB sometimes stores `original^translation`).
    #[serde(default)]
    alt: Option<String>,
    /// Enhanced-LRC / lyricsfile word timings. Older caches omit this.
    #[serde(default)]
    words: Option<Vec<LyricWord>>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
struct LyricsResult {
    synced: Vec<LyricsLine>,
    plain: String,
    instrumental: bool,
    source: String,
}

const LYRICS_UA: &str = "lost-board/0.1 (+https://github.com/ziper123456/lost-board)";
const LYRICS_CACHE_MAX: usize = 500;

static LYRICS_CACHE: std::sync::OnceLock<
    StdMutex<std::collections::HashMap<String, Option<LyricsResult>>>,
> = std::sync::OnceLock::new();
static LYRICS_DISK_LOADED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn lyrics_cache() -> &'static StdMutex<std::collections::HashMap<String, Option<LyricsResult>>> {
    LYRICS_CACHE.get_or_init(|| StdMutex::new(std::collections::HashMap::new()))
}

fn lyrics_cache_file(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|d| d.join("lyrics-cache.json"))
}

/// Load the on-disk cache once per process (so replays/restarts are instant and
/// work offline). Missing/corrupt files are ignored.
fn ensure_lyrics_cache_loaded(app: &tauri::AppHandle) {
    use std::sync::atomic::Ordering;
    if LYRICS_DISK_LOADED.swap(true, Ordering::SeqCst) {
        return;
    }
    let Some(path) = lyrics_cache_file(app) else { return };
    if let Ok(text) = fs::read_to_string(&path) {
        if let Ok(map) =
            serde_json::from_str::<std::collections::HashMap<String, Option<LyricsResult>>>(&text)
        {
            *lyrics_cache().lock().unwrap() = map;
        }
    }
}

fn persist_lyrics_cache(app: &tauri::AppHandle) {
    let Some(path) = lyrics_cache_file(app) else { return };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let map = lyrics_cache().lock().unwrap().clone();
    if let Ok(text) = serde_json::to_string(&map) {
        let tmp = path.with_extension("json.tmp");
        if fs::write(&tmp, text).is_ok() {
            let _ = fs::rename(&tmp, &path);
        }
    }
}

static LOCAL_LYRICS: std::sync::OnceLock<StdMutex<std::collections::HashMap<String, LyricsResult>>> =
    std::sync::OnceLock::new();
static LOCAL_LYRICS_LOADED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

fn local_lyrics() -> &'static StdMutex<std::collections::HashMap<String, LyricsResult>> {
    LOCAL_LYRICS.get_or_init(|| StdMutex::new(std::collections::HashMap::new()))
}

fn local_lyrics_file(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|d| d.join("lyrics-local.json"))
}

fn ensure_local_lyrics_loaded(app: &tauri::AppHandle) {
    use std::sync::atomic::Ordering;
    // Hold the map lock while loading so a concurrent import/remove cannot
    // insert into an empty map that is then overwritten by the old file.
    let mut map = local_lyrics().lock().unwrap();
    if LOCAL_LYRICS_LOADED.swap(true, Ordering::SeqCst) {
        return;
    }
    let Some(path) = local_lyrics_file(app) else { return };
    if let Ok(text) = fs::read_to_string(&path) {
        if let Ok(loaded) =
            serde_json::from_str::<std::collections::HashMap<String, LyricsResult>>(&text)
        {
            *map = loaded;
        }
    }
}

fn persist_local_lyrics(app: &tauri::AppHandle) -> Result<(), String> {
    let path = local_lyrics_file(app).ok_or_else(|| "no app data directory".to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create lyrics-local dir: {e}"))?;
    }
    let map = local_lyrics().lock().unwrap().clone();
    let text = serde_json::to_string(&map).map_err(|e| format!("serialize local lyrics: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    if let Err(e) = fs::write(&tmp, text) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("write local lyrics: {e}"));
    }
    if let Err(e) = fs::rename(&tmp, &path) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("replace local lyrics: {e}"));
    }
    Ok(())
}

fn lyrics_key(title: &str, artist: &str, album: &str, duration_ms: u64) -> String {
    format!(
        "{}\u{1f}{}\u{1f}{}\u{1f}{}",
        title.trim(),
        artist.trim(),
        album.trim(),
        duration_ms / 1000
    )
}

/// Local user-imported lyrics are identified by title + artist only: players
/// report EndTime=0 and sometimes an album-less/renamed album on early polls,
/// and durations can differ by a second between players; none of that must
/// hide the user's own LRC.
fn local_lyrics_key(title: &str, artist: &str) -> String {
    format!("local\u{1f}{}\u{1f}{}", title.trim(), artist.trim())
}

/// Key written by the first duration-independent local format. Kept as a
/// fallback/removal key so imports made before the album was dropped still work.
fn local_lyrics_album_key(title: &str, artist: &str, album: &str) -> String {
    format!(
        "local\u{1f}{}\u{1f}{}\u{1f}{}",
        title.trim(),
        artist.trim(),
        album.trim()
    )
}

/// Older local entries were keyed by `lyrics_key` (title/artist/album/duration).
fn local_lyrics_legacy_prefix(title: &str, artist: &str, album: &str) -> String {
    format!(
        "{}\u{1f}{}\u{1f}{}\u{1f}",
        title.trim(),
        artist.trim(),
        album.trim()
    )
}

fn local_lyrics_get(title: &str, artist: &str, album: &str) -> Option<LyricsResult> {
    let map = local_lyrics().lock().unwrap();
    map.get(&local_lyrics_key(title, artist))
        .or_else(|| map.get(&local_lyrics_album_key(title, artist, album)))
        .or_else(|| {
            let prefix = local_lyrics_legacy_prefix(title, artist, album);
            map.iter()
                .find(|(k, _)| k.starts_with(&prefix))
                .map(|(_, v)| v)
        })
        .cloned()
}

/// Remove every local key that can belong to this track (current title+artist
/// key, the album-including key from the first fix, and legacy duration keys).
/// Returns the removed entries so a failed persistence write can restore them.
fn remove_local_lyrics_entries(
    map: &mut std::collections::HashMap<String, LyricsResult>,
    title: &str,
    artist: &str,
    album: &str,
) -> std::collections::HashMap<String, LyricsResult> {
    let mut removed = std::collections::HashMap::new();
    let key = local_lyrics_key(title, artist);
    if let Some(v) = map.remove(&key) {
        removed.insert(key, v);
    }
    let album_key = local_lyrics_album_key(title, artist, album);
    if let Some(v) = map.remove(&album_key) {
        removed.insert(album_key, v);
    }
    let prefix = local_lyrics_legacy_prefix(title, artist, album);
    let legacy: Vec<String> = map
        .keys()
        .filter(|k| k.starts_with(&prefix))
        .cloned()
        .collect();
    for key in legacy {
        if let Some(v) = map.remove(&key) {
            removed.insert(key, v);
        }
    }
    removed
}

/// Parse an LRC tag like `mm:ss.xx` / `mm:ss.xxx` into milliseconds.
fn parse_time_tag(tag: &str) -> Option<u64> {
    let (min_s, rest) = tag.split_once(':')?;
    let minutes: u64 = min_s.trim().parse().ok()?;
    let (sec_s, frac) = match rest.split_once('.') {
        Some((s, f)) => (s, f),
        None => (rest, ""),
    };
    let seconds: u64 = sec_s.trim().parse().ok()?;
    let frac = frac.trim();
    let ms = match frac.len() {
        0 => 0,
        1 => frac.parse::<u64>().ok()? * 100,
        2 => frac.parse::<u64>().ok()? * 10,
        _ => frac.get(..3)?.parse::<u64>().ok()?,
    };
    minutes
        .checked_mul(60_000)?
        .checked_add(seconds.checked_mul(1_000)?)?
        .checked_add(ms)
}

fn shift_time(t: u64, offset_ms: i64) -> u64 {
    let shifted = t as i128 + offset_ms as i128;
    shifted.clamp(0, u64::MAX as i128) as u64
}

/// Parse enhanced-LRC inline word tags (`<mm:ss.xx>word`).
///
/// Returns `(word timings, display text)`. The display text is the original
/// line with only valid word tags removed, so CJK lines and mid-word tags keep
/// their exact spacing (`こんにちは`, `mid-ocean`). Word entries are tokenised
/// from each tagged segment; the frontend ignores them when the token count
/// does not match and falls back to estimated word times.
fn parse_word_tags(raw: &str) -> (Option<Vec<LyricWord>>, String) {
    let mut tags: Vec<(usize, usize, u64)> = Vec::new();
    let mut cursor = 0usize;
    while let Some(rel) = raw[cursor..].find('<') {
        let start = cursor + rel;
        let Some(end_rel) = raw[start..].find('>') else { break };
        let end = start + end_rel;
        if let Some(t) = parse_time_tag(raw[start + 1..end].trim()) {
            tags.push((start, end + 1, t));
        }
        cursor = end + 1;
    }

    // Strip valid tags while preserving every other character, including
    // spaces and literal angle brackets that were not timestamps.
    let mut text = String::with_capacity(raw.len());
    let mut last = 0usize;
    for (start, after, _) in &tags {
        text.push_str(&raw[last..*start]);
        last = *after;
    }
    text.push_str(&raw[last..]);
    let text = text.trim().to_string();

    if tags.is_empty() {
        return (None, text);
    }

    let mut out = Vec::new();
    for (i, (tag_start, after, t)) in tags.iter().enumerate() {
        let end = tags.get(i + 1).map(|x| x.0).unwrap_or(raw.len());
        let mut piece = raw[*after..end].to_string();
        if i == 0 {
            let prefix = &raw[..*tag_start];
            if !prefix.is_empty() {
                piece = format!("{prefix}{piece}");
            }
        }
        for word in piece.split_whitespace() {
            out.push(LyricWord {
                t_ms: *t,
                text: word.to_string(),
            });
        }
    }
    if out.is_empty() {
        (None, text)
    } else {
        (Some(out), text)
    }
}

/// Parse LRC text into sorted lines. Handles multiple timestamps per line,
/// `[offset:]` (ms) and metadata tags. Pure, unit-tested.
fn parse_lrc(raw: &str) -> Vec<LyricsLine> {
    let mut offset_ms: i64 = 0;
    for line in raw.lines() {
        let t = line.trim();
        if let Some(v) = t.strip_prefix("[offset:").and_then(|x| x.strip_suffix(']')) {
            if let Ok(n) = v.trim().parse::<i64>() {
                offset_ms = n;
            }
        }
    }
    let mut out: Vec<LyricsLine> = Vec::new();
    for line in raw.lines() {
        let mut rest = line.trim();
        let mut stamps: Vec<u64> = Vec::new();
        let mut had_meta = false;
        while let Some(after) = rest.strip_prefix('[') {
            let Some(end) = after.find(']') else { break };
            let tag = &after[..end];
            match parse_time_tag(tag) {
                Some(t) => stamps.push(t),
                None => {
                    if tag.contains(':') {
                        had_meta = true;
                    }
                }
            }
            rest = after[end + 1..].trim_start();
        }
        if stamps.is_empty() {
            let _ = had_meta;
            continue;
        }
        let raw = rest.trim();
        // Enhanced LRC: <mm:ss.xx>word tags provide per-word timings.
        let (words, line_text) = parse_word_tags(raw);
        // Some providers store bilingual lines as `original^translation`.
        let (text, alt) = match line_text.split_once('^') {
            Some((left, right)) => (
                left.trim().to_string(),
                Some(right.trim().to_string()).filter(|s| !s.is_empty()),
            ),
            None => (line_text.trim().to_string(), None),
        };
        for t in stamps {
            let shifted_words = words.as_ref().map(|ws| {
                ws.iter()
                    .map(|w| LyricWord {
                        t_ms: shift_time(w.t_ms, offset_ms),
                        text: w.text.clone(),
                    })
                    .collect()
            });
            out.push(LyricsLine {
                t_ms: shift_time(t, offset_ms),
                text: text.clone(),
                alt: alt.clone(),
                words: shifted_words,
            });
        }
    }
    out.sort_by_key(|l| l.t_ms);
    out
}

/// Split legacy cached bilingual lines (`original^translation`) that predate
/// the parser change.
fn normalize_bilingual(result: &mut LyricsResult) {
    for line in result.synced.iter_mut() {
        if line.alt.is_none() {
            let split = line
                .text
                .split_once('^')
                .map(|(left, right)| (left.trim().to_string(), right.trim().to_string()));
            if let Some((left, right)) = split {
                line.text = left;
                if !right.is_empty() {
                    line.alt = Some(right);
                }
            }
        }
    }
}

fn yaml_u64(v: &serde_yaml::Value) -> Option<u64> {
    v.as_u64()
        .or_else(|| v.as_f64().map(|f| f.max(0.0).round() as u64))
        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<f64>().ok()).map(|f| f.max(0.0).round() as u64))
}

/// LRCLIB also exposes a YAML `lyricsfile` with per-word `start_ms` values.
/// Parse it into LyricsLine/words; lines without a start are dropped.
fn parse_lyricsfile(raw: &str) -> Vec<LyricsLine> {
    let Ok(doc) = serde_yaml::from_str::<serde_yaml::Value>(raw) else {
        return Vec::new();
    };
    let Some(lines) = doc.get("lines").and_then(|v| v.as_sequence()) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for line in lines {
        let Some(t) = line.get("start_ms").and_then(yaml_u64) else {
            continue;
        };
        let raw_text = line
            .get("text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if raw_text.is_empty() {
            continue;
        }
        let mut pieces: Vec<LyricWord> = Vec::new();
        let mut cur = String::new();
        let mut cur_t: Option<u64> = None;
        let flush = |cur: &mut String, cur_t: &mut Option<u64>, pieces: &mut Vec<LyricWord>| {
            if cur.is_empty() {
                return;
            }
            if let Some(t) = cur_t.take() {
                pieces.push(LyricWord {
                    t_ms: t,
                    text: std::mem::take(cur),
                });
            }
        };
        if let Some(list) = line.get("words").and_then(|v| v.as_sequence()) {
            for word in list {
                let Some(wt) = word.get("start_ms").and_then(yaml_u64) else {
                    continue;
                };
                let wtext = word.get("text").and_then(|v| v.as_str()).unwrap_or("");
                if wtext.is_empty() {
                    continue;
                }
                if wtext.chars().next().map(|c| c.is_whitespace()).unwrap_or(false) {
                    flush(&mut cur, &mut cur_t, &mut pieces);
                }
                let parts: Vec<&str> = wtext.split_whitespace().collect();
                for (idx, part) in parts.iter().enumerate() {
                    if idx > 0 {
                        flush(&mut cur, &mut cur_t, &mut pieces);
                    }
                    if cur.is_empty() {
                        cur_t = Some(wt);
                    }
                    cur.push_str(part);
                }
                if wtext.chars().last().map(|c| c.is_whitespace()).unwrap_or(false) {
                    flush(&mut cur, &mut cur_t, &mut pieces);
                }
            }
        }
        flush(&mut cur, &mut cur_t, &mut pieces);
        // Only trust word timings when they line up with the line's token count.
        let token_count = raw_text.split_whitespace().count();
        // Some files omit the trailing spaces; fall back to one token per word.
        if pieces.len() != token_count {
            let mut simple: Vec<LyricWord> = Vec::new();
            if let Some(list) = line.get("words").and_then(|v| v.as_sequence()) {
                for word in list {
                    let Some(wt) = word.get("start_ms").and_then(yaml_u64) else {
                        continue;
                    };
                    let wtext = word.get("text").and_then(|v| v.as_str()).unwrap_or("");
                    for part in wtext.split_whitespace() {
                        simple.push(LyricWord {
                            t_ms: wt,
                            text: part.to_string(),
                        });
                    }
                }
            }
            if simple.len() == token_count {
                pieces = simple;
            }
        }
        let words = if !pieces.is_empty() && pieces.len() == token_count {
            Some(pieces)
        } else {
            None
        };
        let text = if let Some(ref w) = words {
            w.iter().map(|x| x.text.as_str()).collect::<Vec<_>>().join(" ")
        } else {
            raw_text
        };
        out.push(LyricsLine {
            t_ms: t,
            text,
            alt: None,
            words,
        });
    }
    out.sort_by_key(|l| l.t_ms);
    out
}

fn parse_lrclib_record(v: &serde_json::Value, source: &str) -> Option<(LyricsResult, i64)> {
    let synced_raw = v.get("syncedLyrics").and_then(|x| x.as_str()).unwrap_or("");
    let plain = v
        .get("plainLyrics")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let instrumental = v.get("instrumental").and_then(|x| x.as_bool()).unwrap_or(false);
    let duration = v.get("duration").and_then(|x| x.as_f64()).unwrap_or(0.0).round() as i64;
    let mut synced = parse_lrc(synced_raw);
    if let Some(raw) = v.get("lyricsfile").and_then(|x| x.as_str()) {
        let worded = parse_lyricsfile(raw);
        let with_words = worded
            .iter()
            .filter(|l| l.words.as_ref().map(|w| !w.is_empty()).unwrap_or(false))
            .count();
        // The original only trusts the lyricsfile when most lines are word-timed.
        if !worded.is_empty() && with_words * 2 >= worded.len() {
            synced = worded;
        }
    }
    if synced.is_empty() && plain.is_empty() && !instrumental {
        return None;
    }
    Some((
        LyricsResult {
            synced,
            plain,
            instrumental,
            source: source.to_string(),
        },
        duration,
    ))
}

/// Strip parenthetical/bracketed qualifiers ("(feat. …)", "[Remastered]") and
/// collapse whitespace so the search query matches more often.
fn clean_title(title: &str) -> String {
    let mut out = String::new();
    let mut depth = 0i32;
    for ch in title.chars() {
        match ch {
            '(' | '[' => depth += 1,
            ')' | ']' => depth = (depth - 1).max(0),
            _ if depth == 0 => out.push(ch),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
        .split(" - ")
        .next()
        .unwrap_or("")
        .trim()
        .to_string()
}

async fn lrclib_get(
    client: &reqwest::Client,
    artist: &str,
    title: &str,
    album: Option<&str>,
    secs: u64,
    timeout: std::time::Duration,
) -> Option<LyricsResult> {
    let mut params: Vec<(&str, String)> = vec![
        ("artist_name", artist.to_string()),
        ("track_name", title.to_string()),
        ("duration", secs.to_string()),
    ];
    if let Some(a) = album {
        if !a.is_empty() {
            params.push(("album_name", a.to_string()));
        }
    }
    let resp = client
        .get("https://lrclib.net/api/get")
        .query(&params)
        .header("User-Agent", LYRICS_UA)
        .timeout(timeout)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let v: serde_json::Value = resp.json().await.ok()?;
    parse_lrclib_record(&v, "lrclib").map(|(r, _)| r)
}

/// Plain-lyrics fallback from lyrics.ovh (keyless, unsynced). Used only when
/// LRCLIB has nothing; failures are ignored.
async fn lyrics_ovh_get(
    client: &reqwest::Client,
    artist: &str,
    title: &str,
    timeout: std::time::Duration,
) -> Option<LyricsResult> {
    if artist.is_empty() || title.is_empty() {
        return None;
    }
    let mut url = url::Url::parse("https://api.lyrics.ovh/v1/").ok()?;
    url.path_segments_mut().ok()?.push(artist).push(title);
    let resp = client
        .get(url)
        .header("User-Agent", LYRICS_UA)
        .timeout(timeout)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let v: serde_json::Value = resp.json().await.ok()?;
    let lyrics = v
        .get("lyrics")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if lyrics.is_empty() {
        return None;
    }
    Some(LyricsResult {
        synced: Vec::new(),
        plain: lyrics,
        instrumental: false,
        source: "lyrics.ovh".into(),
    })
}

/// Fetch lyrics from LRCLIB (exact get, then search + closest duration). Returns
/// None when nothing is available. Cached (including negative results) by track.
#[tauri::command]
async fn lyrics_get(
    app: tauri::AppHandle,
    title: String,
    artist: String,
    album: String,
    duration_ms: u64,
) -> Result<Option<LyricsResult>, String> {
    let title = title.trim().to_string();
    let artist = artist.trim().to_string();
    let album = album.trim().to_string();
    if title.is_empty() {
        return Ok(None);
    }
    let secs = duration_ms / 1000;
    let key = lyrics_key(&title, &artist, &album, duration_ms);
    ensure_local_lyrics_loaded(&app);
    if let Some(hit) = local_lyrics_get(&title, &artist, &album) {
        return Ok(Some(hit));
    }
    ensure_lyrics_cache_loaded(&app);
    let cached_entry = lyrics_cache().lock().unwrap().get(&key).cloned();
    let mut cached_result: Option<LyricsResult> = None;
    let mut retrying_cached_plain = false;
    if let Some(cached) = cached_entry {
        let Some(mut hit) = cached else {
            return Ok(None);
        };
        normalize_bilingual(&mut hit);
        // Old caches could contain a plain-only match that hid a word-synced
        // version. Retry those once; a still-plain result is stored with a
        // "-plain" source so it is trusted afterwards.
        retrying_cached_plain = hit.synced.is_empty()
            && !hit.instrumental
            && !hit.plain.is_empty()
            && !hit.source.ends_with("-plain");
        if !retrying_cached_plain {
            return Ok(Some(hit));
        }
        cached_result = Some(hit);
    }

    let client = reqwest::Client::new();
    let timeout = std::time::Duration::from_secs(12);
    let mut result = lrclib_get(&client, &artist, &title, Some(&album), secs, timeout).await;
    // Some LRCLIB entries have a different album name; retry without it.
    if result.is_none() && !album.is_empty() {
        result = lrclib_get(&client, &artist, &title, None, secs, timeout).await;
    }

    // A duration/album match can still be a plain-only promo entry. Search for
    // a word-synced version whenever the exact match has no synced lyrics.
    if result
        .as_ref()
        .map(|r| r.synced.is_empty() && !r.instrumental)
        .unwrap_or(true)
    {
        let search_title = clean_title(&title);
        let q = format!("{artist} {search_title}");
        if let Ok(resp) = client
            .get("https://lrclib.net/api/search")
            .query(&[("q", q.as_str())])
            .header("User-Agent", LYRICS_UA)
            .timeout(timeout)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(arr) = resp.json::<Vec<serde_json::Value>>().await {
                    let target = secs as i64;
                    let mut best: Option<(i64, LyricsResult)> = None;
                    for v in arr.iter() {
                        if let Some((r, dur)) = parse_lrclib_record(v, "lrclib-search") {
                            let score = if r.synced.is_empty() { 1_000_000 } else { 0 }
                                + (dur - target).abs();
                            if best.as_ref().map(|(s, _)| score < *s).unwrap_or(true) {
                                best = Some((score, r));
                            }
                        }
                    }
                    if let Some((_, candidate)) = best {
                        // Never discard a valid exact plain match for nothing.
                        // Prefer the search hit when it is synced, or when there
                        // was no exact match at all.
                        let current_synced = result
                            .as_ref()
                            .map(|r| !r.synced.is_empty())
                            .unwrap_or(false);
                        if !current_synced && (result.is_none() || !candidate.synced.is_empty()) {
                            result = Some(candidate);
                        }
                    }
                }
            }
        }
    }

    if result.is_none() {
        result = lyrics_ovh_get(&client, &artist, &title, timeout).await;
    }

    if let Some(r) = result.as_mut() {
        if r.synced.is_empty() && !r.instrumental && !r.plain.is_empty() && !r.source.ends_with("-plain") {
            r.source.push_str("-plain");
        }
    }

    // A failed retry must not wipe good cached plain lyrics, and must mark them
    // as trusted plain results so the next lookup does not repeat the network
    // timeout sequence.
    if result.is_none() && retrying_cached_plain {
        if let Some(mut hit) = cached_result {
            if hit.synced.is_empty()
                && !hit.instrumental
                && !hit.plain.is_empty()
                && !hit.source.ends_with("-plain")
            {
                hit.source.push_str("-plain");
            }
            {
                let mut cache = lyrics_cache().lock().unwrap();
                cache.insert(key, Some(hit.clone()));
            }
            persist_lyrics_cache(&app);
            return Ok(Some(hit));
        }
        return Ok(None);
    }

    {
        let mut cache = lyrics_cache().lock().unwrap();
        if cache.len() > LYRICS_CACHE_MAX {
            cache.clear();
        }
        cache.insert(key, result.clone());
    }
    persist_lyrics_cache(&app);
    Ok(result)
}

fn decode_lrc_bytes(bytes: &[u8]) -> String {
    if let Some((encoding, _)) = encoding_rs::Encoding::for_bom(bytes) {
        return encoding.decode(bytes).0.into_owned();
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.trim_start_matches('\u{feff}').to_string();
    }
    // Legacy Windows files: let a detector choose the code page rather than
    // rejecting the import outright.
    let mut detector = chardetng::EncodingDetector::new();
    detector.feed(bytes, true);
    let encoding = detector.guess(None, false);
    encoding.decode(bytes).0.into_owned()
}

/// Import a local `.lrc` for one track. Parsed once, stored in
/// `lyrics-local.json`, and preferred over LRCLIB on every later lookup.
#[tauri::command]
async fn lyrics_import_local(
    app: tauri::AppHandle,
    title: String,
    artist: String,
    album: String,
    duration_ms: u64,
) -> Result<Option<LyricsResult>, String> {
    let title = title.trim().to_string();
    if title.is_empty() {
        return Err("no track title".into());
    }
    // Local keys intentionally ignore duration; keep the parameter for API
    // compatibility but do not use it for identity.
    let _ = duration_ms;
    let Some(file) = rfd::AsyncFileDialog::new()
        .add_filter("LRC lyrics", &["lrc", "txt"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path().to_path_buf();
    let parsed = tauri::async_runtime::spawn_blocking(move || -> Result<LyricsResult, String> {
        const MAX_LRC_BYTES: u64 = 2 * 1024 * 1024;
        let meta = fs::metadata(&path).map_err(|e| format!("read {}: {e}", path.display()))?;
        if meta.len() > MAX_LRC_BYTES {
            return Err("LRC file is too large (max 2 MB)".into());
        }
        let bytes = fs::read(&path).map_err(|e| format!("read {}: {e}", path.display()))?;
        let raw = decode_lrc_bytes(&bytes);
        let synced = parse_lrc(&raw);
        if synced.is_empty() {
            return Err("no timestamped lines found in this file".into());
        }
        Ok(LyricsResult {
            synced,
            plain: String::new(),
            instrumental: false,
            source: "local-lrc".into(),
        })
    })
    .await
    .map_err(|e| e.to_string())??;

    ensure_local_lyrics_loaded(&app);
    let key = local_lyrics_key(&title, &artist);
    // Replace the track's local entry under the current key and drop any
    // duplicate stored under the older album/duration keys. Keep the previous
    // entries so a failed disk write restores the exact prior state.
    let previous = {
        let mut map = local_lyrics().lock().unwrap();
        let mut previous = remove_local_lyrics_entries(&mut map, &title, &artist, &album);
        if let Some(old) = map.insert(key.clone(), parsed.clone()) {
            previous.insert(key.clone(), old);
        }
        previous
    };
    if let Err(e) = persist_local_lyrics(&app) {
        // Do not report a successful import that will vanish on restart.
        let mut map = local_lyrics().lock().unwrap();
        map.remove(&key);
        for (old_key, old_value) in previous {
            map.insert(old_key, old_value);
        }
        return Err(e);
    }
    Ok(Some(parsed))
}

#[tauri::command]
async fn lyrics_local_remove(
    app: tauri::AppHandle,
    title: String,
    artist: String,
    album: String,
    duration_ms: u64,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        ensure_local_lyrics_loaded(&app);
        let _ = duration_ms;
        let removed = {
            let mut map = local_lyrics().lock().unwrap();
            remove_local_lyrics_entries(&mut map, &title, &artist, &album)
        };
        let any = !removed.is_empty();
        if any {
            if let Err(e) = persist_local_lyrics(&app) {
                // The disk still holds the local LRC; put it back in memory.
                let mut map = local_lyrics().lock().unwrap();
                for (old_key, old_value) in removed {
                    map.insert(old_key, old_value);
                }
                return Err(e);
            }
        }
        Ok(any)
    })
    .await
    .map_err(|e| e.to_string())?
}

const LYRICS_LLM_MODEL: &str = "opencode-go/deepseek-v4.1-flash";

#[derive(serde::Serialize)]
struct LyricsLang {
    lang: String,
    confidence: f64,
}

fn lang_code(lang: whatlang::Lang) -> String {
    use whatlang::Lang;
    match lang {
        Lang::Eng => "en",
        Lang::Deu => "de",
        Lang::Spa => "es",
        Lang::Vie => "vi",
        other => other.code(),
    }
    .to_string()
}

/// Detect the dominant language of lyric text (offline).
#[tauri::command]
fn lyrics_detect(text: String) -> Result<LyricsLang, String> {
    match whatlang::detect(&text) {
        Some(info) => Ok(LyricsLang { lang: lang_code(info.lang()), confidence: info.confidence() }),
        None => Ok(LyricsLang { lang: String::new(), confidence: 0.0 }),
    }
}

fn deepl_lang(code: &str, target: bool) -> String {
    match code.to_ascii_uppercase().as_str() {
        "EN" if target => "EN-US".to_string(),
        other => other.to_string(),
    }
}

/// Batch-translate lines with DeepL, preserving order (one request per ≤50 lines).
pub(crate) async fn deepl_translate_batch(
    lines: &[String],
    source: &str,
    target: &str,
) -> Result<Vec<String>, String> {
    let key = keyring::Entry::new(KEYRING_SERVICE, DEEPL_KEY_USER)
        .and_then(|e| e.get_password())
        .map_err(|_| "No DeepL API key configured".to_string())?;
    if key.is_empty() {
        return Err("No DeepL API key configured".into());
    }
    let endpoint = if key.trim_end().ends_with(":fx") {
        "https://api-free.deepl.com/v2/translate"
    } else {
        "https://api.deepl.com/v2/translate"
    };
    let client = reqwest::Client::new();
    let mut out: Vec<String> = Vec::with_capacity(lines.len());
    for chunk in lines.chunks(50) {
        let mut form: Vec<(&str, String)> = Vec::new();
        for line in chunk {
            form.push(("text", line.clone()));
        }
        form.push(("target_lang", deepl_lang(target, true)));
        if !source.is_empty() {
            form.push(("source_lang", deepl_lang(source, false)));
        }
        let resp = client
            .post(endpoint)
            .header("Authorization", format!("DeepL-Auth-Key {key}"))
            .form(&form)
            .timeout(std::time::Duration::from_secs(25))
            .send()
            .await
            .map_err(|e| format!("DeepL request failed: {e}"))?;
        let status = resp.status();
        let body = resp.text().await.map_err(|e| format!("DeepL read failed: {e}"))?;
        if !status.is_success() {
            return Err(format!("DeepL HTTP {status}: {body}"));
        }
        let parsed: DeepLResponse =
            serde_json::from_str(&body).map_err(|e| format!("DeepL parse failed: {e}"))?;
        if parsed.translations.len() != chunk.len() {
            return Err("DeepL returned a mismatched line count".into());
        }
        out.extend(parsed.translations.into_iter().map(|t| t.text));
    }
    Ok(out)
}

/// Resolve the opencode executable (direct exe, else the PATH shim via `cmd /C`).
fn opencode_program() -> (String, Vec<String>) {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(p) = std::env::var("OPENCODE_BIN") {
        candidates.push(p.into());
    }
    if let Ok(pf) = std::env::var("ProgramFiles") {
        candidates.push(
            std::path::PathBuf::from(pf).join("nodejs/node_modules/opencode-ai/bin/opencode.exe"),
        );
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        candidates.push(
            std::path::PathBuf::from(appdata).join("npm/node_modules/opencode-ai/bin/opencode.exe"),
        );
    }
    for c in candidates {
        if c.is_file() {
            return (c.to_string_lossy().to_string(), Vec::new());
        }
    }
    #[cfg(target_os = "windows")]
    {
        return ("cmd".to_string(), vec!["/C".to_string(), "opencode".to_string()]);
    }
    #[cfg(not(target_os = "windows"))]
    {
        ("opencode".to_string(), Vec::new())
    }
}

fn parse_opencode_text(stdout: &str) -> String {
    let mut text = String::new();
    for line in stdout.lines() {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
            if v.get("type").and_then(|x| x.as_str()) == Some("text") {
                if let Some(t) = v
                    .get("part")
                    .and_then(|p| p.get("text"))
                    .and_then(|x| x.as_str())
                {
                    text.push_str(t);
                } else if let Some(t) = v.get("text").and_then(|x| x.as_str()) {
                    text.push_str(t);
                }
            }
        }
    }
    text
}

fn parse_opencode_session_id(stdout: &str) -> Option<String> {
    for line in stdout.lines() {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
            if let Some(id) = v.get("sessionID").and_then(|x| x.as_str()) {
                if !id.is_empty() {
                    return Some(id.to_string());
                }
            }
        }
    }
    None
}

/// Best-effort removal of the one-shot session created by `opencode run`, so the
/// user's session list doesn't grow by one per translation.
async fn delete_opencode_session(id: &str) {
    let (program, leading) = opencode_program();
    let mut cmd = tokio::process::Command::new(program);
    cmd.args(&leading);
    cmd.args(["session", "delete", id]);
    cmd.stdout(std::process::Stdio::null());
    cmd.stderr(std::process::Stdio::null());
    cmd.kill_on_drop(true);
    let _ = tokio::time::timeout(std::time::Duration::from_secs(20), cmd.status()).await;
}

fn extract_json_object(text: &str) -> Option<serde_json::Value> {
    let start = text.find('{')?;
    let end = text.rfind('}')?;
    serde_json::from_str(&text[start..=end]).ok()
}

/// Translate one chunk of aligned lines with the opencode LLM (strict JSON).
/// Returns None when the CLI is unavailable / fails / returns a mismatched
/// line count.
async fn llm_translate_chunk(
    lines: &[String],
    targets: &[String],
    source: &str,
) -> Option<std::collections::HashMap<String, Vec<String>>> {
    let payload = serde_json::to_string(lines).ok()?;
    let targets_note = targets.join(", ");
    // Inline the lines (do NOT use `-f`: opencode's --file is an array and would
    // swallow the instruction as another file path).
    let instruction = format!(
        "You are translating song lyrics (source language: {source}). Translate EACH line in this JSON array into these target languages: {targets_note}. \
Return ONLY JSON (no markdown, no prose, no tool calls) shaped exactly as {{\"translations\":{{\"<lang>\":[\"...\"]}}}} with exactly the same number of strings per language, \
in the same order. Keep lines short and natural; do not merge or split lines; use an empty string for empty/instrumental lines. Lines: {payload}"
    );
    let (program, leading) = opencode_program();
    let mut cmd = tokio::process::Command::new(program);
    cmd.args(&leading);
    cmd.args([
        "run",
        "--agent",
        "plan",
        "--format",
        "json",
        "-m",
        LYRICS_LLM_MODEL,
        "--title",
        "lost-board lyrics",
        &instruction,
    ]);
    cmd.stdout(std::process::Stdio::piped());
    cmd.stderr(std::process::Stdio::piped());
    cmd.kill_on_drop(true);
    let output = tokio::time::timeout(std::time::Duration::from_secs(120), cmd.output())
        .await
        .ok()?
        .ok()?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    // Do not leave a session behind for every translation.
    if let Some(session_id) = parse_opencode_session_id(&stdout) {
        delete_opencode_session(&session_id).await;
    }
    if !output.status.success() {
        return None;
    }
    let text = parse_opencode_text(&stdout);
    let obj = extract_json_object(&text)?;
    let tr = obj.get("translations")?.as_object()?;
    // Models occasionally capitalise target keys (EN / DE); normalise them.
    let by_lang: std::collections::HashMap<String, &serde_json::Value> = tr
        .iter()
        .map(|(k, v)| (k.to_ascii_lowercase(), v))
        .collect();
    let mut out = std::collections::HashMap::new();
    for t in targets {
        let key = t.to_lowercase();
        let arr = by_lang.get(&key)?.as_array()?;
        let lines_out: Vec<String> = arr
            .iter()
            .map(|v| v.as_str().unwrap_or("").to_string())
            .collect();
        if lines_out.len() != lines.len() {
            return None;
        }
        out.insert(key, lines_out);
    }
    Some(out)
}

/// Translate aligned lines with the opencode LLM in bounded chunks. Large
/// requests can exceed the model's JSON response budget, which silently pushed
/// the whole request to DeepL (and burned API quota); splitting keeps each
/// request small and preserves line order.
pub(crate) async fn llm_translate_lines(
    lines: &[String],
    targets: &[String],
    source: &str,
) -> Option<std::collections::HashMap<String, Vec<String>>> {
    const CHUNK_LINES: usize = 40;
    let keys: Vec<String> = targets.iter().map(|t| t.to_lowercase()).collect();
    let mut out: std::collections::HashMap<String, Vec<String>> = keys
        .iter()
        .map(|key| (key.clone(), Vec::with_capacity(lines.len())))
        .collect();
    for chunk in lines.chunks(CHUNK_LINES) {
        let part = llm_translate_chunk(chunk, targets, source).await?;
        for key in &keys {
            out.get_mut(key)?.extend(part.get(key)?.iter().cloned());
        }
    }
    if out.values().all(|v| v.len() == lines.len()) {
        Some(out)
    } else {
        None
    }
}

/// Explicit per-line cleanup for captions. Sends the source, the draft
/// translation, and nearby lines to opencode; returns corrected English only.
pub(crate) async fn llm_polish_line(
    source: &str,
    draft: &str,
    context: &str,
) -> Option<String> {
    let instruction = format!(
        "You are correcting one line of a live English caption transcript. The source is automatic speech recognition and may contain errors. \
Source: {source}\nDraft English: {draft}\nNearby source lines: {context}\n\
Return ONLY the corrected English line (no quotes, labels, markdown, prose, or tool calls)."
    );
    let (program, leading) = opencode_program();
    let mut cmd = tokio::process::Command::new(program);
    cmd.args(&leading);
    cmd.args([
        "run",
        "--agent",
        "plan",
        "--format",
        "json",
        "-m",
        LYRICS_LLM_MODEL,
        "--title",
        "lost-board captions",
        &instruction,
    ]);
    cmd.stdout(std::process::Stdio::piped());
    cmd.stderr(std::process::Stdio::piped());
    cmd.kill_on_drop(true);
    let output = tokio::time::timeout(std::time::Duration::from_secs(120), cmd.output())
        .await
        .ok()?
        .ok()?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    if let Some(session_id) = parse_opencode_session_id(&stdout) {
        delete_opencode_session(&session_id).await;
    }
    if !output.status.success() {
        return None;
    }
    let text = parse_opencode_text(&stdout).trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

#[derive(serde::Serialize, Clone)]
struct LyricsTranslation {
    provider: String,
    translations: std::collections::HashMap<String, Vec<String>>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Default)]
struct TranslationEntry {
    provider: String,
    translations: std::collections::HashMap<String, Vec<String>>,
    /// Exact source lines used for this translation. Missing in older cache
    /// files (serde default); the lyrics category backfills them from the
    /// lyrics cache so phrases survive a later lyrics-cache clear.
    #[serde(default)]
    source_lines: Vec<String>,
}

const TRANSLATION_CACHE_MAX: usize = 1000;

static TRANSLATION_CACHE: std::sync::OnceLock<
    StdMutex<std::collections::HashMap<String, TranslationEntry>>,
> = std::sync::OnceLock::new();
static TRANSLATION_DISK_LOADED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

fn translation_cache() -> &'static StdMutex<std::collections::HashMap<String, TranslationEntry>> {
    TRANSLATION_CACHE.get_or_init(|| StdMutex::new(std::collections::HashMap::new()))
}

fn translation_cache_file(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|d| d.join("lyrics-translations.json"))
}

fn ensure_translation_cache_loaded(app: &tauri::AppHandle) {
    use std::sync::atomic::Ordering;
    if TRANSLATION_DISK_LOADED.swap(true, Ordering::SeqCst) {
        return;
    }
    let Some(path) = translation_cache_file(app) else { return };
    if let Ok(text) = fs::read_to_string(&path) {
        if let Ok(map) = serde_json::from_str(&text) {
            *translation_cache().lock().unwrap() = map;
        }
    }
}

fn persist_translation_cache(app: &tauri::AppHandle) {
    let Some(path) = translation_cache_file(app) else { return };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let map = translation_cache().lock().unwrap().clone();
    if let Ok(text) = serde_json::to_string(&map) {
        let tmp = path.with_extension("json.tmp");
        if fs::write(&tmp, text).is_ok() {
            let _ = fs::rename(&tmp, &path);
        }
    }
}

/// Cache key: hash of the exact lines + source + targets (edited lyrics or a
/// different target set re-translate).
fn translation_key(lines: &[String], source: &str, targets: &[String]) -> String {
    format!(
        "{}|{}|{}",
        sha256_hex(lines.join("\n").as_bytes()),
        source.to_ascii_lowercase(),
        targets.join(",")
    )
}

/// Translate lyric lines: disk cache → LLM (opencode) → optional DeepL fallback.
#[tauri::command]
async fn lyrics_translate(
    app: tauri::AppHandle,
    lines: Vec<String>,
    source: String,
    targets: Vec<String>,
    allow_deepl_fallback: bool,
) -> Result<LyricsTranslation, String> {
    if lines.is_empty() || targets.is_empty() {
        return Err("no lines or targets".into());
    }
    ensure_translation_cache_loaded(&app);
    let key = translation_key(&lines, &source, &targets);
    if let Some(entry) = translation_cache().lock().unwrap().get(&key).cloned() {
        return Ok(LyricsTranslation { provider: entry.provider, translations: entry.translations });
    }

    let (provider, translations) =
        if let Some(translations) = llm_translate_lines(&lines, &targets, &source).await {
            ("opencode".to_string(), translations)
        } else if allow_deepl_fallback {
            // DeepL only supports a subset of source languages; auto-detect otherwise.
            let dl_source = if ["en", "de", "es"].contains(&source.to_ascii_lowercase().as_str()) {
                source.clone()
            } else {
                String::new()
            };
            let mut m = std::collections::HashMap::new();
            for target in &targets {
                let out =
                    deepl_translate_batch(&lines, &dl_source, &target.to_ascii_uppercase()).await?;
                m.insert(target.to_ascii_lowercase(), out);
            }
            ("deepl".to_string(), m)
        } else {
            return Err(
                "opencode translation failed; DeepL fallback is disabled in Lyrics settings"
                    .into(),
            );
        };

    {
        let mut cache = translation_cache().lock().unwrap();
        if cache.len() > TRANSLATION_CACHE_MAX {
            cache.clear();
        }
        cache.insert(
            key,
            TranslationEntry {
                provider: provider.clone(),
                translations: translations.clone(),
                source_lines: lines.to_vec(),
            },
        );
    }
    persist_translation_cache(&app);
    Ok(LyricsTranslation { provider, translations })
}

/// Clear the persisted translation cache.
#[tauri::command]
fn lyrics_translations_clear(app: tauri::AppHandle) -> Result<(), String> {
    ensure_translation_cache_loaded(&app);
    translation_cache().lock().unwrap().clear();
    persist_translation_cache(&app);
    Ok(())
}

/// Export the translation cache to a JSON file. Returns the entry count, or None
/// when the dialog is cancelled.
#[tauri::command]
async fn lyrics_translations_export(app: tauri::AppHandle) -> Result<Option<usize>, String> {
    ensure_translation_cache_loaded(&app);
    let map = translation_cache().lock().unwrap().clone();
    let text =
        serde_json::to_string_pretty(&map).map_err(|e| format!("serialize translations: {e}"))?;
    let dest = rfd::AsyncFileDialog::new()
        .set_title("Export lyric translations")
        .set_file_name("lyrics-translations.json")
        .add_filter("JSON", &["json"])
        .save_file()
        .await;
    let Some(dest) = dest else { return Ok(None) };
    fs::write(dest.path(), text).map_err(|e| format!("write translations: {e}"))?;
    Ok(Some(map.len()))
}

/// Merge imported entries into the cache without overwriting existing keys.
/// Returns the number of newly added entries. Pure (unit-tested).
fn merge_translations(
    cache: &mut std::collections::HashMap<String, TranslationEntry>,
    imported: std::collections::HashMap<String, TranslationEntry>,
) -> usize {
    let mut added = 0;
    for (key, entry) in imported {
        if !cache.contains_key(&key) {
            cache.insert(key, entry);
            added += 1;
        }
    }
    added
}

/// Import a translation cache file, **merging** into the existing cache without
/// overwriting existing entries. Returns how many new entries were added.
#[tauri::command]
async fn lyrics_translations_import(app: tauri::AppHandle) -> Result<Option<usize>, String> {
    ensure_translation_cache_loaded(&app);
    let src = rfd::AsyncFileDialog::new()
        .set_title("Import lyric translations")
        .add_filter("JSON", &["json"])
        .pick_file()
        .await;
    let Some(src) = src else { return Ok(None) };
    let text = fs::read_to_string(src.path()).map_err(|e| format!("read translations: {e}"))?;
    let imported: std::collections::HashMap<String, TranslationEntry> =
        serde_json::from_str(&text).map_err(|e| format!("invalid translations file: {e}"))?;
    let added = {
        let mut cache = translation_cache().lock().unwrap();
        merge_translations(&mut cache, imported)
    };
    persist_translation_cache(&app);
    Ok(Some(added))
}

/// Toggle regular shuffle on the active device.
/// (Smart Shuffle cannot be enabled via the Web API — it is read-only here
/// and surfaced through `smart_shuffle` in now-playing.)
#[tauri::command]
async fn spotify_shuffle(state: bool) -> Result<(), String> {
    let token = spotify_access_token().await?;
    let url = format!("https://api.spotify.com/v1/me/player/shuffle?state={state}");
    let resp = reqwest::Client::new()
        .put(&url)
        .bearer_auth(&token)
        .header("Content-Length", "0")
        .send()
        .await
        .map_err(|e| format!("shuffle request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    Ok(())
}

/// Set repeat mode on the active device: off | context | track.
#[tauri::command]
async fn spotify_repeat(state: String) -> Result<(), String> {
    if !matches!(state.as_str(), "off" | "context" | "track") {
        return Err("repeat state must be off, context or track".to_string());
    }
    let token = spotify_access_token().await?;
    let url = format!("https://api.spotify.com/v1/me/player/repeat?state={state}");
    let resp = reqwest::Client::new()
        .put(&url)
        .bearer_auth(&token)
        .header("Content-Length", "0")
        .send()
        .await
        .map_err(|e| format!("repeat request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    Ok(())
}

/// Play (or pause) on the active device.
#[tauri::command]
async fn spotify_play(play: bool) -> Result<(), String> {
    let token = spotify_access_token().await?;
    let url = if play { "https://api.spotify.com/v1/me/player/play" } else { "https://api.spotify.com/v1/me/player/pause" };
    let resp = reqwest::Client::new()
        .put(url)
        .bearer_auth(&token)
        .header("Content-Length", "0") // 411 without it (body-less PUT/POST)
        .send()
        .await
        .map_err(|e| format!("play request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    Ok(())
}

/// Jump directly to a track within its context (album/playlist) in one call.
/// Uses PUT /me/player/play with context_uri + offset.uri — instant, no
/// skip-loop, preserves context and repeat mode. Fails when the track is not
/// part of the context (callers fall back to paced skips).
#[tauri::command]
async fn spotify_jump(context_uri: String, track_uri: String) -> Result<(), String> {
    let token = spotify_access_token().await?;
    let payload = serde_json::json!({
        "context_uri": context_uri,
        "offset": { "uri": track_uri },
    });
    let resp = reqwest::Client::new()
        .put("https://api.spotify.com/v1/me/player/play")
        .bearer_auth(&token)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("jump request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    Ok(())
}

/// Skip to next / previous.
#[tauri::command]
async fn spotify_skip(next: bool) -> Result<(), String> {
    let token = spotify_access_token().await?;
    let url = if next { "https://api.spotify.com/v1/me/player/next" } else { "https://api.spotify.com/v1/me/player/previous" };
    let resp = reqwest::Client::new()
        .post(url)
        .bearer_auth(&token)
        .header("Content-Length", "0")
        .send()
        .await
        .map_err(|e| format!("skip request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    Ok(())
}

/// Seek to a position (ms) on the active device. Used by the tile's
/// click/drag on the progress bar.
#[tauri::command]
async fn spotify_seek(position_ms: u64) -> Result<(), String> {
    let token = spotify_access_token().await?;
    let url = format!("https://api.spotify.com/v1/me/player/seek?position_ms={position_ms}");
    let resp = reqwest::Client::new()
        .put(&url)
        .bearer_auth(&token)
        .header("Content-Length", "0")
        .send()
        .await
        .map_err(|e| format!("seek request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    Ok(())
}

/// Set volume on the active device (0-100).
#[tauri::command]
async fn spotify_volume(percent: u8) -> Result<(), String> {
    let token = spotify_access_token().await?;
    let p = percent.min(100);
    let url = format!("https://api.spotify.com/v1/me/player/volume?volume_percent={p}");
    let resp = reqwest::Client::new()
        .put(&url)
        .bearer_auth(&token)
        .header("Content-Length", "0")
        .send()
        .await
        .map_err(|e| format!("volume request: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Spotify HTTP {status}: {body}"));
    }
    Ok(())
}

#[derive(serde::Serialize)]
struct SpotifyQueueItem {
    title: String,
    artist: String,
    uri: String,
    art: String,
}

/// Fetch the current playback queue (the next-up tracks).
#[tauri::command]
async fn spotify_queue() -> Result<Vec<SpotifyQueueItem>, String> {
    let token = spotify_access_token().await?;
    let resp = reqwest::Client::new()
        .get("https://api.spotify.com/v1/me/player/queue")
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("queue request: {e}"))?;
    let body = resp.text().await.map_err(|e| format!("queue read: {e}"))?;
    let v: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("queue parse: {e}, body: {body}"))?;
    Ok(v.get("queue")
        .and_then(|q| q.as_array())
        .map(|arr| {
            arr.iter()
                .map(|it| SpotifyQueueItem {
                    title: it.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    artist: it
                        .get("artists")
                        .and_then(|a| a.as_array())
                        .and_then(|a| a.first())
                        .and_then(|x| x.get("name"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string(),
                    uri: it.get("uri").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    art: it
                        .get("album")
                        .and_then(|a| a.get("images"))
                        .and_then(|i| i.as_array())
                        .and_then(|a| a.first())
                        .and_then(|x| x.get("url"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string(),
                })
                .collect()
        })
        .unwrap_or_default())
}

/// A process-wide `System` kept alive so CPU usage (a delta between samples)
/// accumulates across calls instead of resetting to 0 on every fresh instance.
/// Memory is only measured if `.with_ram()` is set — a bare `MemoryRefreshKind::new()` is an *empty* set and yields 0 for both used and total RAM.
fn system_handle() -> &'static std::sync::Mutex<System> {
    use std::sync::{Mutex, OnceLock};
    static SYSTEM: OnceLock<Mutex<System>> = OnceLock::new();
    SYSTEM.get_or_init(|| {
        Mutex::new(System::new_with_specifics(
            RefreshKind::new()
                .with_cpu(CpuRefreshKind::new().with_cpu_usage())
                .with_memory(MemoryRefreshKind::new().with_ram()),
        ))
    })
}

/// Read current CPU and RAM usage.
#[cfg(target_os = "windows")]
fn battery_status() -> Option<BatteryStat> {
    use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut status: SYSTEM_POWER_STATUS = unsafe { std::mem::zeroed() };
    if unsafe { GetSystemPowerStatus(&mut status) } == 0 {
        return None;
    }
    // BatteryFlag 128 = no system battery; BatteryLifePercent 255 = unknown.
    if status.BatteryFlag == 128 || status.BatteryLifePercent == 255 {
        return None;
    }
    Some(BatteryStat {
        percent: status.BatteryLifePercent,
        charging: status.BatteryFlag & 8 != 0,
        ac: status.ACLineStatus == 1,
    })
}

#[cfg(not(target_os = "windows"))]
fn battery_status() -> Option<BatteryStat> {
    None
}

/// Disks change slowly and enumerating volumes (especially disconnected network
/// drives) can block, so snapshot them at most once every 30s instead of on
/// every 2s stats poll. The cached list is cloned out; the enumeration itself
/// runs without holding the system-stats mutex.
fn disk_snapshot() -> Vec<DiskStat> {
    use std::time::{Duration, Instant};
    const TTL: Duration = Duration::from_secs(30);

    let cache = DISK_SNAPSHOT.get_or_init(|| {
        std::sync::Mutex::new((Instant::now() - TTL, Vec::new()))
    });
    {
        let guard = cache.lock().expect("disk cache poisoned");
        if guard.0.elapsed() < TTL {
            return guard.1.clone();
        }
    }

    let disks: Vec<DiskStat> = sysinfo::Disks::new_with_refreshed_list()
        .iter()
        .map(|d| {
            let total = d.total_space();
            let used = total.saturating_sub(d.available_space());
            DiskStat {
                mount: d.mount_point().to_string_lossy().to_string(),
                name: d.name().to_string_lossy().to_string(),
                total_bytes: total,
                used_bytes: used,
                percent: if total > 0 {
                    (used as f64 / total as f64 * 100.0) as f32
                } else {
                    0.0
                },
            }
        })
        .collect();

    let mut guard = cache.lock().expect("disk cache poisoned");
    *guard = (Instant::now(), disks.clone());
    disks
}

static DISK_SNAPSHOT: std::sync::OnceLock<
    std::sync::Mutex<(std::time::Instant, Vec<DiskStat>)>,
> = std::sync::OnceLock::new();

#[tauri::command]
fn get_system_stats() -> SystemStats {
    let (cpu_percent, ram_used_bytes, ram_total_bytes, ram_percent) = {
        let mut sys = system_handle().lock().expect("system mutex poisoned");
        // Let a little time pass so the CPU delta since the previous sample is meaningful.
        std::thread::sleep(std::time::Duration::from_millis(300));
        sys.refresh_cpu_usage();
        sys.refresh_memory();

        let cpu_percent = sys.global_cpu_usage();
        let ram_used_bytes = sys.used_memory();
        let ram_total_bytes = sys.total_memory();
        let ram_percent = if ram_total_bytes > 0 {
            (ram_used_bytes as f64 / ram_total_bytes as f64 * 100.0) as f32
        } else {
            0.0
        };
        (cpu_percent, ram_used_bytes, ram_total_bytes, ram_percent)
    };

    SystemStats {
        cpu_percent,
        ram_used_bytes,
        ram_total_bytes,
        ram_percent,
        uptime_secs: System::uptime(),
        disks: disk_snapshot(),
        battery: battery_status(),
    }
}

#[cfg(target_os = "windows")]
fn open_path(path: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    // 0x00000008 = SW_HIDE, avoid flashing a console window.
    std::process::Command::new("cmd")
        .args(["/C", "start", "", path])
        .creation_flags(0x08000000)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Failed to open '{path}': {e}"))
}

#[cfg(target_os = "macos")]
fn open_path(path: &str) -> Result<(), String> {
    std::process::Command::new("open")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Failed to open '{path}': {e}"))
}

#[cfg(target_os = "linux")]
fn open_path(path: &str) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Failed to open '{path}': {e}"))
}

#[derive(Serialize, Clone)]
struct MonitorInfo {
    id: String,
    name: String,
    width: u32,
    height: u32,
    x: i32,
    y: i32,
}

fn monitor_id(monitor: &tauri::window::Monitor) -> String {
    monitor
        .name()
        .filter(|name| !name.is_empty())
        .cloned()
        .unwrap_or_else(|| {
            let size = monitor.size();
            let pos = monitor.position();
            format!("{}x{}@{},{}", size.width, size.height, pos.x, pos.y)
        })
}

#[tauri::command]
fn list_monitors(app: tauri::AppHandle) -> Result<Vec<MonitorInfo>, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not available".to_string())?;
    let monitors = window.available_monitors().map_err(|e| e.to_string())?;
    Ok(monitors
        .iter()
        .enumerate()
        .map(|(index, m)| {
            let size = m.size();
            MonitorInfo {
                id: monitor_id(m),
                name: m
                    .name()
                    .filter(|name| !name.is_empty())
                    .cloned()
                    .unwrap_or_else(|| format!("Display {}", index + 1)),
                width: size.width,
                height: size.height,
                x: m.position().x,
                y: m.position().y,
            }
        })
        .collect())
}

#[tauri::command]
fn apply_window_display(
    app: tauri::AppHandle,
    fullscreen: bool,
    monitor: String,
) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not available".to_string())?;
    if !fullscreen {
        return window.set_fullscreen(false).map_err(|e| e.to_string());
    }
    let monitors = window.available_monitors().map_err(|e| e.to_string())?;
    let primary = window.primary_monitor().ok().flatten();
    let target = monitors
        .iter()
        .find(|m| monitor_id(m) == monitor)
        .or(primary.as_ref())
        .or_else(|| monitors.first());
    if let Some(target) = target {
        let pos = target.position();
        return window
            .set_fullscreen_on_monitor(tauri::PhysicalPosition::new(pos.x as f64, pos.y as f64))
            .map_err(|e| e.to_string());
    }
    window.set_fullscreen(true).map_err(|e| e.to_string())
}

/// Apply the saved display preference before the frontend loads. This is what
/// makes `npm run dev` open fullscreen directly on the chosen monitor.
fn apply_startup_window_defaults(app: &tauri::AppHandle) {
    let Some(dir) = app.path().app_data_dir().ok() else {
        return;
    };
    let Ok(text) = fs::read_to_string(dir.join(STATE_FILE_NAME)) else {
        return;
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
        return;
    };
    let Some(display) = value.get("windowDefaults") else {
        return;
    };
    if display.get("fullscreen").and_then(|v| v.as_bool()) != Some(true) {
        return;
    }
    let monitor = display
        .get("monitor")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let _ = apply_window_display(app.clone(), true, monitor.to_string());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .setup(|app| {
            use tauri::{
                menu::{MenuBuilder, MenuItemBuilder},
                tray::TrayIconBuilder,
                Manager,
            };
            let show = MenuItemBuilder::new("Show").id("show").build(app)?;
            let hide = MenuItemBuilder::new("Hide").id("hide").build(app)?;
            let quit = MenuItemBuilder::new("Quit").id("quit").build(app)?;
            let menu = MenuBuilder::new(app).items(&[&show, &hide, &quit]).build()?;
            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("lost-board")
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => {
                        let _ = app.get_webview_window("main").map(|w| {
                            let _ = w.show();
                            let _ = w.set_focus();
                        });
                    }
                    "hide" => {
                        let _ = app.get_webview_window("main").map(|w| {
                            let _ = w.hide();
                        });
                    }
                    "quit" => app.exit(0),
                    _ => {}
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            // A missing tray must never prevent the app itself from starting —
            // log it and continue without one.
            if let Err(e) = tray.build(app) {
                eprintln!("lost-board: failed to create tray icon: {e}");
            }
            apply_startup_window_defaults(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            list_monitors,
            apply_window_display,
            load_google_font,
            export_config,
            import_config,
            backup_export,
            set_autostart,
            autostart_enabled,
            read_vocab_cards,
            vocab_categories,
            vocab_pos_counts,
            vocab_due_card,
            vocab_due_batch,
            vocab_practice_batch,
            vocab_lyrics_batch,
            lyrics_phrase_count,
            vocab_set_hidden,
            vocab_hidden_list,
            vocab_clear_hidden,
            vocab_record_review,
            vocab_due_count,
            vocab_reset_srs,
            vocab_set_srs,
            vocab_srs_enabled,
            vocab_srs_stats,
            vocab_category_stats,
            vocab_card_detail,
            vocab_set_popup_expanded,
            set_popup_theme,
            set_popup_font_css,
            get_popup_theme,
            vocab_popup_config,
            open_vocab_popup,
            close_vocab_popup,
            snooze_vocab_popup,
            clear_vocab_snooze,
            vocab_popup_state,
            vocab_tick,
            pick_folder,
            pick_solution,
            pick_icon,
            classify_path,
            open_folder,
            caption_start,
            caption_stop,
            caption_poll,
            caption_set_device,
            caption_clear,
            caption_devices,
            caption_models,
            caption_download_model,
            caption_remove_model,
            caption_save,
            caption_open_folder,
            caption_polish_line,
            caption_translate_batch,
            caption_translate_health,
            caption_translator_start,
            caption_translator_set_keep_running,
            caption_translator_status,
            caption_translator_stop,
            open_solution,
            open_url,
            fetch_rss,
            cache_favicon,
            fetch_image_cached,
            import_image_file,
            load_cached_image,
            save_meme_png,
            save_meme_source,
            save_meme_captioned_gif,
            set_deepl_key,
            deepl_key_status,
            clear_deepl_key,
            set_lastfm_key,
            lastfm_key_status,
            clear_lastfm_key,
            mood_lookup,
            deepl_translate,
            load_tile_icon,
            pick_image,
            load_frame_image,
            scan_project_root,
            set_spotify_client_id,
            spotify_connected,
            spotify_begin,
            spotify_capture,
            spotify_now_playing,
            spotify_cover_palette,
            spotify_artist,
            spotify_devices,
            spotify_transfer,
            spotify_artist_top_tracks,
            spotify_play_uri,
            artist_web_info,
            spotify_playlists,
            spotify_play_context,
            spotify_context,
            spotify_search,
            spotify_add_to_queue,
            lyrics_get,
            lyrics_import_local,
            lyrics_local_remove,
            lyrics_detect,
            romanize::lyrics_romanize,
            lyrics_translate,
            lyrics_translations_clear,
            lyrics_translations_export,
            lyrics_translations_import,
            spotify_play,
            spotify_skip,
            spotify_jump,
            spotify_shuffle,
            spotify_repeat,
            spotify_volume,
            spotify_seek,
            spotify_queue,
            get_system_stats,
            media::media_now_playing,
            media::media_sessions,
            media::media_cover_lookup,
            spectrum::cinema_audio_start,
            spectrum::cinema_audio_stop,
        ])
        .build(tauri::generate_context!())
        .expect("error while building lost-board");
    app.run(|_app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            spectrum::stop_on_exit();
            captions_translate::stop_on_exit();
        }
    });
}

const STATE_FILE_NAME: &str = "dashboard-state.json";

// ---------------------------------------------------------------------------
// Background mode: launch-on-login via tauri-plugin-autostart, wrapped in our
// own commands so the frontend never touches plugin commands directly.
// ---------------------------------------------------------------------------

/// Enable or disable launch-on-login for this app.
#[tauri::command]
fn set_autostart(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let m = app.autolaunch();
    if enabled {
        m.enable()
    } else {
        m.disable()
    }
    .map_err(|e| format!("autostart: {e}"))
}

/// Whether launch-on-login is currently enabled.
#[tauri::command]
fn autostart_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch()
        .is_enabled()
        .map_err(|e| format!("autostart: {e}"))
}

// ---------------------------------------------------------------------------
// Vocab flashcards: bundled CSV word list + drill popup window management.
// The popup is created Rust-side (no frontend window-API needed); the main
// window drives it through a periodic vocab_tick() call. Transient popup
// state (last fire time) lives in process statics; snooze is persisted in
// the state file under `vocab.snoozeUntil` so restarts stay snoozed.
// ---------------------------------------------------------------------------

#[derive(serde::Serialize, serde::Deserialize, Clone)]
struct VocabCard {
    id: String,
    en: String,
    es: String,
    de: String,
    cats: Vec<String>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
struct HiddenCard {
    id: String,
    en: String,
    es: String,
    de: String,
    #[serde(default)]
    cats: Vec<String>,
    #[serde(default)]
    hidden_at: u64,
}

/// Optional per-card enrichment (usage examples, gender/article, plural, POS).
/// Lives in `resources/cards-extra.json` keyed by card id; absent means the
/// card drills exactly as before.
#[derive(serde::Serialize, serde::Deserialize, Clone, Default)]
struct DetailLangs {
    #[serde(default)]
    es: String,
    #[serde(default)]
    de: String,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Default)]
struct DetailExample {
    #[serde(default)]
    en: String,
    #[serde(default)]
    es: String,
    #[serde(default)]
    de: String,
    /// Exact surface form used in the ES/DE sentence, for bolding.
    #[serde(default)]
    hl_es: String,
    #[serde(default)]
    hl_de: String,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Default)]
struct CardDetail {
    #[serde(default)]
    pos: String,
    #[serde(default)]
    article: DetailLangs,
    #[serde(default)]
    plural: DetailLangs,
    #[serde(default)]
    example: DetailExample,
    #[serde(default)]
    note: String,
}

#[derive(serde::Serialize, Clone, Default)]
struct VocabPopupConfig {
    lang: String,
    cats: Vec<String>,
    /// Max graded cards per popup (0 = all due). Drives the session loop.
    session_size: usize,
    /// Surface high-lapse due cards first.
    struggling_first: bool,
    /// Practice mode: show not-due struggling cards, never graded.
    practice: bool,
    /// Cards per practice session (0 = all). Separate from the review cap.
    practice_size: usize,
    /// Placement preset (used so resize keeps the anchored corner fixed).
    position: String,
    /// Part-of-speech filter (empty = all).
    pos: Vec<String>,
    /// Show English + masked target context before answering.
    show_context: bool,
    /// Compact drill height in logical pixels.
    height: f64,
    /// Monitor id for the drill window (empty = board/current monitor).
    monitor: String,
}

#[derive(serde::Serialize)]
struct VocabCategory {
    name: String,
    count: usize,
}

static VOCAB: std::sync::OnceLock<Vec<VocabCard>> = std::sync::OnceLock::new();
static CARD_DETAILS: std::sync::OnceLock<std::collections::HashMap<String, CardDetail>> =
    std::sync::OnceLock::new();
static VOCAB_POPUP: StdMutex<VocabPopupConfig> = StdMutex::new(VocabPopupConfig {
    lang: String::new(),
    cats: Vec::new(),
    session_size: 1,
    struggling_first: true,
    practice: false,
    practice_size: 10,
    position: String::new(),
    pos: Vec::new(),
    show_context: true,
    height: 460.0,
    monitor: String::new(),
});
static VOCAB_LAST_POPUP_AT: StdMutex<u64> = StdMutex::new(0);

fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Normalize a raw `categories` CSV field into clean category names: split on
/// commas, strip stray brackets/quotes/whitespace baked into the snapshot
/// (`["Adjectives"]`, `"Beginner"`), drop empties, dedupe preserving order.
fn normalize_vocab_cats(raw: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for tok in raw.split(',') {
        let clean = tok
            .trim()
            .trim_matches(|c| c == '[' || c == ']' || c == '"' || c == '\'')
            .trim()
            .to_string();
        if !clean.is_empty() && !out.iter().any(|c| c == &clean) {
            out.push(clean);
        }
    }
    out
}

fn load_vocab_cards(app: &tauri::AppHandle) -> Vec<VocabCard> {
    use tauri::path::BaseDirectory;
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(p) = app.path().resolve("resources/cards.csv", BaseDirectory::Resource) {
        candidates.push(p);
    }
    candidates.push(std::path::PathBuf::from("src-tauri/resources/cards.csv"));
    candidates.push(std::path::PathBuf::from("resources/cards.csv"));
    let path = candidates.into_iter().find(|p| p.is_file());
    let path = match path {
        Some(p) => p,
        None => {
            eprintln!("lost-board: cards.csv not found in any candidate location");
            return Vec::new();
        }
    };
    let mut rdr = match csv::Reader::from_path(&path) {
        Ok(r) => r,
        Err(e) => {
            eprintln!("lost-board: failed to open {}: {e}", path.display());
            return Vec::new();
        }
    };
    // Columns: id,categories,studyCount,en_US,es_ES,de_DE. Categories contain
    // quoted commas, so index into parsed records (never split lines by hand).
    // Header row is consumed by the csv reader; skip short/bad rows.
    rdr.records()
        .filter_map(|r| r.ok())
        .filter_map(|rec| {
            if rec.len() < 6 {
                return None;
            }
            let (id, en, es, de) = (
                rec.get(0)?.trim(),
                rec.get(3)?.trim(),
                rec.get(4)?.trim(),
                rec.get(5)?.trim(),
            );
            // All three languages are required: an empty translation would
            // auto-match an empty input and close the drill instantly.
            if id.is_empty() || en.is_empty() || es.is_empty() || de.is_empty() {
                return None;
            }
            Some(VocabCard {
                id: id.to_string(),
                en: en.to_string(),
                es: es.to_string(),
                de: de.to_string(),
                cats: normalize_vocab_cats(rec.get(1).unwrap_or("")),
            })
        })
        .collect()
}

/// Load `resources/cards-extra.json` (optional). Missing/malformed → empty map,
/// so the drill keeps working without enrichment.
fn load_card_details(app: &tauri::AppHandle) -> std::collections::HashMap<String, CardDetail> {
    use tauri::path::BaseDirectory;
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(p) = app
        .path()
        .resolve("resources/cards-extra.json", BaseDirectory::Resource)
    {
        candidates.push(p);
    }
    candidates.push(std::path::PathBuf::from("src-tauri/resources/cards-extra.json"));
    candidates.push(std::path::PathBuf::from("resources/cards-extra.json"));
    let Some(path) = candidates.into_iter().find(|p| p.is_file()) else {
        return std::collections::HashMap::new();
    };
    match fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_default(),
        Err(_) => std::collections::HashMap::new(),
    }
}

fn card_details(app: &tauri::AppHandle) -> &'static std::collections::HashMap<String, CardDetail> {
    CARD_DETAILS.get_or_init(|| load_card_details(app))
}

/// Details for one card (null when unenriched). Loaded lazily on first use so
/// the (large) enrichment file never slows main-window startup.
#[tauri::command]
fn vocab_card_detail(app: tauri::AppHandle, id: String) -> Result<Option<CardDetail>, String> {
    Ok(card_details(&app).get(&id).cloned())
}

/// Grow/shrink the drill popup (compact ↔ full detail). Async so it runs off the
/// main/IPC path (blocking window getters won't stall the event loop), and
/// idempotent — it always applies the requested size, so a missed call can never
/// leave the popup stuck at the enlarged size.
#[tauri::command]
async fn vocab_set_popup_expanded(app: tauri::AppHandle, expanded: bool) -> Result<(), String> {
    use tauri::Manager;
    let Some(w) = app.get_webview_window("drill") else {
        return Ok(());
    };
    let compact_h = VOCAB_POPUP
        .lock()
        .unwrap()
        .height
        .clamp(DRILL_H_MIN, DRILL_H_MAX);
    let scale = w.scale_factor().unwrap_or(1.0);
    let max_h = work_area_bounds(&w)
        .map(|(_, top, _, bottom)| ((bottom - top) as f64 / scale - 24.0).max(DRILL_H_MIN))
        .unwrap_or(f64::INFINITY);
    let (width, mut height) = if expanded {
        (DRILL_W_EXPANDED, (compact_h + 240.0).max(DRILL_H_EXPANDED))
    } else {
        (DRILL_W, compact_h)
    };
    height = height.min(max_h);

    // Capture the geometry *before* resizing so we can keep the anchored corner
    // fixed (otherwise set_size pins the top-left, and a bottom-anchored popup
    // would jump up when it shrinks).
    let old_pos = w.outer_position().ok();
    let old_size = w.inner_size().ok();
    let preset = VOCAB_POPUP.lock().unwrap().position.clone();

    w.set_size(tauri::LogicalSize::new(width, height))
        .map_err(|e| format!("resize drill popup: {e}"))?;

    let new_w = (width * scale).round() as i32;
    let new_h = (height * scale).round() as i32;

    if let (Some(pos), Some(size)) = (old_pos, old_size) {
        let old_w = size.width as i32;
        let old_h = size.height as i32;
        // horizontal anchor: left edge, right edge, or centered
        let dx = if preset.contains("right") {
            old_w - new_w
        } else if preset.contains("left") || !preset.contains("center") {
            0
        } else {
            (old_w - new_w) / 2
        };
        // vertical anchor: top edge, bottom edge, or centered
        let dy = if preset.starts_with("top") {
            0
        } else if preset.starts_with("bottom") || preset.is_empty() {
            old_h - new_h
        } else {
            (old_h - new_h) / 2
        };
        // Compute the final target once (anchor + clamp) to avoid reading back a
        // stale position while the async window move is still pending.
        let mut x = pos.x + dx;
        let mut y = pos.y + dy;
        if let Some((l, t, r, b)) = work_area_bounds(&w) {
            x = x.min(r - new_w).max(l);
            y = y.min(b - new_h).max(t);
        }
        if x != pos.x || y != pos.y {
            let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
        }
    } else {
        clamp_window_to_work_area(&w, new_w, new_h);
    }
    Ok(())
}

/// Return `count` random cards (shuffled each call; tile and popup draw
/// independently by design — different words in each is variety, not a bug).
/// A non-empty `categories` filter restricts to cards in ANY of them (the
/// drill popup's topic filter); empty means all cards (tile rotation).
#[tauri::command]
fn read_vocab_cards(
    app: tauri::AppHandle,
    count: usize,
    categories: Vec<String>,
) -> Result<Vec<VocabCard>, String> {
    let all = VOCAB.get_or_init(|| load_vocab_cards(&app));
    if all.is_empty() {
        return Err("no vocabulary cards available".into());
    }
    use rand::seq::SliceRandom;
    let mut rng = rand::thread_rng();
    let hidden = hidden_ids(&app);
    let mut idx: Vec<usize> = (0..all.len())
        .filter(|&i| {
            !hidden.contains(&all[i].id)
                && (categories.is_empty()
                    || all[i].cats.iter().any(|c| categories.contains(c)))
        })
        .collect();
    if idx.is_empty() {
        return Err("no cards match the selected categories".into());
    }
    idx.shuffle(&mut rng);
    let n = count.max(1).min(idx.len());
    Ok(idx
        .into_iter()
        .take(n)
        .map(|i| all[i].clone())
        .collect())
}

/// Normalized category list with per-category card counts, for the settings
/// checkbox UI. Computed from the same normalized values stored per card.
#[tauri::command]
fn vocab_categories(app: tauri::AppHandle) -> Result<Vec<VocabCategory>, String> {
    let all = VOCAB.get_or_init(|| load_vocab_cards(&app));
    let hidden = hidden_ids(&app);
    let mut counts: std::collections::BTreeMap<String, usize> = std::collections::BTreeMap::new();
    for card in all.iter().filter(|c| !hidden.contains(&c.id)) {
        for c in card.cats.iter() {
            *counts.entry(c.clone()).or_insert(0) += 1;
        }
    }
    Ok(counts
        .into_iter()
        .map(|(name, count)| VocabCategory { name, count })
        .collect())
}

#[derive(serde::Serialize, Clone)]
struct VocabPos {
    pos: String,
    count: usize,
}

/// Per-part-of-speech card counts (from enrichment), in a fixed display order.
#[tauri::command]
fn vocab_pos_counts(app: tauri::AppHandle) -> Result<Vec<VocabPos>, String> {
    const ORDER: [&str; 6] = ["noun", "verb", "adjective", "adverb", "phrase", "other"];
    let all = VOCAB.get_or_init(|| load_vocab_cards(&app));
    let details = card_details(&app);
    let hidden = hidden_ids(&app);
    let mut counts = [0usize; 6];
    for c in all.iter().filter(|c| !hidden.contains(&c.id)) {
        let pos = details.get(&c.id).map(|d| d.pos.as_str()).unwrap_or("other");
        let i = ORDER.iter().position(|p| *p == pos).unwrap_or(5);
        counts[i] += 1;
    }
    Ok(ORDER
        .iter()
        .enumerate()
        .map(|(i, p)| VocabPos { pos: (*p).to_string(), count: counts[i] })
        .collect())
}

fn read_vocab_section(app: &tauri::AppHandle) -> serde_json::Map<String, serde_json::Value> {
    let path = match state_file_path(app) {
        Ok(p) => p,
        Err(_) => return serde_json::Map::new(),
    };
    let text = match fs::read_to_string(&path) {
        Ok(t) => t,
        Err(_) => return serde_json::Map::new(),
    };
    serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|v| v.get("vocab").cloned())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn write_vocab_keys(app: &tauri::AppHandle, keys: &[(&str, serde_json::Value)]) -> Result<(), String> {
    let path = state_file_path(app)?;
    let text = fs::read_to_string(&path).unwrap_or_else(|_| "{}".into());
    let mut v: serde_json::Value =
        serde_json::from_str(&text).unwrap_or(serde_json::Value::Object(serde_json::Map::new()));
    let obj = v.as_object_mut().ok_or("state root is not an object")?;
    let vocab = obj
        .entry("vocab")
        .or_insert(serde_json::Value::Object(serde_json::Map::new()));
    let vobj = vocab.as_object_mut().ok_or("vocab is not an object")?;
    for (k, val) in keys {
        vobj.insert((*k).to_string(), val.clone());
    }
    fs::write(&path, serde_json::to_string(&v).map_err(|e| format!("serialize: {e}"))?)
        .map_err(|e| format!("Failed to save vocab state: {e}"))
}

// ---------------------------------------------------------------------------
// Spaced repetition (SM-2) for the vocab drill. Per-card state lives in the
// state file under `vocab.srs` (keyed by card id) so both the drill window and
// the tile read one source of truth. Design follows the spaced-repetition
// methodology: expanding intervals, honest grading (reveal = fail), and an
// interval cap to guard SM-2's "interval explosion".
// ---------------------------------------------------------------------------

#[derive(serde::Serialize, serde::Deserialize, Clone, Default)]
struct SrsEntry {
    #[serde(default)]
    due: u64, // unix seconds; 0 = never reviewed (due immediately)
    #[serde(default)]
    ivl: i64, // interval in days
    #[serde(default)]
    ease: f64, // 0 = unset (defaults to 2.5)
    #[serde(default)]
    reps: u32,
    #[serde(default)]
    lapses: u32,
}

#[derive(serde::Serialize)]
struct DueCard {
    card: VocabCard,
    due: bool,
    stage: String,
    interval_days: i64,
    reps: u32,
    lapses: u32,
}

#[derive(serde::Serialize)]
struct ReviewState {
    stage: String,
    interval_days: i64,
    due: u64,
    reps: u32,
    lapses: u32,
}

fn srs_map(app: &tauri::AppHandle) -> serde_json::Map<String, serde_json::Value> {
    read_vocab_section(app)
        .get("srs")
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn hidden_map(app: &tauri::AppHandle) -> serde_json::Map<String, serde_json::Value> {
    read_vocab_section(app)
        .get("hidden")
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn hidden_ids(app: &tauri::AppHandle) -> std::collections::HashSet<String> {
    hidden_map(app).keys().cloned().collect()
}

/// Hide or restore a card. Hidden cards are excluded from drills and stats but
/// keep their SRS state, so restoring them resumes the previous schedule.
#[tauri::command]
fn vocab_set_hidden(app: tauri::AppHandle, mut card: HiddenCard, hidden: bool) -> Result<(), String> {
    let mut map = hidden_map(&app);
    if hidden {
        card.hidden_at = now_secs();
        map.insert(
            card.id.clone(),
            serde_json::to_value(card).map_err(|e| format!("serialize hidden card: {e}"))?,
        );
    } else {
        map.remove(&card.id);
    }
    write_vocab_keys(&app, &[("hidden", serde_json::Value::Object(map))])
}

#[tauri::command]
fn vocab_hidden_list(app: tauri::AppHandle) -> Result<Vec<HiddenCard>, String> {
    let mut cards: Vec<HiddenCard> = hidden_map(&app)
        .into_values()
        .filter_map(|v| serde_json::from_value(v).ok())
        .collect();
    cards.sort_by(|a, b| b.hidden_at.cmp(&a.hidden_at));
    Ok(cards)
}

#[tauri::command]
fn vocab_clear_hidden(app: tauri::AppHandle) -> Result<(), String> {
    write_vocab_keys(
        &app,
        &[("hidden", serde_json::Value::Object(serde_json::Map::new()))],
    )
}

fn srs_enabled(app: &tauri::AppHandle) -> bool {
    read_vocab_section(app)
        .get("srsEnabled")
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

fn get_srs(map: &serde_json::Map<String, serde_json::Value>, id: &str) -> SrsEntry {
    map.get(id)
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default()
}

/// Deserialize the whole SRS map once (avoids a JSON parse per card in the
/// due/stats scans).
fn parse_srs(map: &serde_json::Map<String, serde_json::Value>) -> std::collections::HashMap<String, SrsEntry> {
    map.iter()
        .filter_map(|(k, v)| serde_json::from_value::<SrsEntry>(v.clone()).ok().map(|e| (k.clone(), e)))
        .collect()
}

fn write_srs_entry(app: &tauri::AppHandle, id: &str, entry: &SrsEntry) -> Result<(), String> {
    let mut map = srs_map(app);
    map.insert(
        id.to_string(),
        serde_json::to_value(entry).map_err(|e| format!("serialize srs: {e}"))?,
    );
    write_vocab_keys(app, &[("srs", serde_json::Value::Object(map))])
}

/// SM-2: quality 0–5; <3 fails (relearn soon), else expanding interval by an
/// ease factor. A fail keeps half the old interval as a relearning step (capped
/// below Mature, so a failed card can never stay Mature) instead of zeroing all
/// progress. Intervals are capped at 730 days so ease never explodes.
fn sm2_next(mut e: SrsEntry, quality: u32, now: u64) -> SrsEntry {
    let q = quality.min(5);
    if e.ease < 1.3 {
        e.ease = 2.5;
    }
    if q < 3 {
        e.lapses += 1;
        e.reps = 0;
        e.ivl = (e.ivl / 2).clamp(1, MATURE_DAYS - 1);
        e.ease = (e.ease - 0.15).max(1.3);
        e.due = now + 10 * 60; // relearn in ~10 minutes
    } else {
        e.reps += 1;
        // Rep 1 preserves the half-interval left by a lapse; a brand-new card
        // starts at 1 day. Rep 2 never shortens a preserved interval below 6.
        e.ivl = if e.reps == 1 {
            e.ivl.max(1)
        } else if e.reps == 2 {
            e.ivl.max(6)
        } else {
            ((e.ivl.max(1) as f64) * e.ease).round() as i64
        };
        e.ivl = e.ivl.min(730);
        e.ease = (e.ease + (0.1 - (5 - q) as f64 * (0.08 + (5 - q) as f64 * 0.02))).clamp(1.3, 3.0);
        e.due = now + (e.ivl as u64) * 86_400;
    }
    e
}

fn vocab_matching<'a>(all: &'a [VocabCard], categories: &[String]) -> Vec<&'a VocabCard> {
    all.iter()
        .filter(|c| categories.is_empty() || c.cats.iter().any(|x| categories.contains(x)))
        .collect()
}

/// True when the POS filter is empty, or the card's POS is among the selected.
fn pos_passes(pos: &[String], card_pos: Option<&str>) -> bool {
    pos.is_empty()
        || card_pos
            .map(|p| pos.iter().any(|x| x == p))
            .unwrap_or(false)
}

/// Category, POS and hidden filters (empty category/POS = all). POS comes from
/// the enrichment map, which is only loaded when a POS filter is active — so
/// empty-filter calls (e.g. the tile's due count) stay cheap.
fn vocab_filtered<'a>(
    app: &tauri::AppHandle,
    all: &'a [VocabCard],
    categories: &[String],
    pos: &[String],
) -> Vec<&'a VocabCard> {
    let hidden = hidden_ids(app);
    let base: Vec<&VocabCard> = vocab_matching(all, categories)
        .into_iter()
        .filter(|c| !hidden.contains(&c.id))
        .collect();
    if pos.is_empty() {
        return base;
    }
    let details = card_details(app);
    base.into_iter()
        .filter(|c| {
            // Missing enrichment is treated as "other", matching vocab_pos_counts.
            let card_pos = details.get(&c.id).map(|d| d.pos.as_str()).unwrap_or("other");
            pos_passes(pos, Some(card_pos))
        })
        .collect()
}

/// One card for the drill: a due card (graded) when any are due, otherwise a
/// random card flagged `due:false` for passive exposure (never graded — the
/// methodology says don't pre-empt the schedule).
#[tauri::command]
fn vocab_due_card(app: tauri::AppHandle, categories: Vec<String>, pos: Vec<String>) -> Result<Option<DueCard>, String> {
    let all = VOCAB.get_or_init(|| load_vocab_cards(&app));
    let matching = vocab_filtered(&app, all, &categories, &pos);
    if matching.is_empty() {
        return Ok(None);
    }
    use rand::seq::SliceRandom;
    let now = now_secs();
    let srs_on = srs_enabled(&app);
    let typed = if srs_on {
        parse_srs(&srs_map(&app))
    } else {
        std::collections::HashMap::new()
    };
    let mut due: Vec<&VocabCard> = if srs_on {
        matching
            .iter()
            .copied()
            .filter(|c| typed.get(&c.id).map(|e| e.due).unwrap_or(0) <= now)
            .collect()
    } else {
        Vec::new()
    };
    if !due.is_empty() {
        due.shuffle(&mut rand::thread_rng());
        let card = due[0];
        return Ok(Some(due_card(card, true, typed.get(&card.id))));
    }
    let mut m = matching.clone();
    m.shuffle(&mut rand::thread_rng());
    let card = m[0];
    Ok(Some(due_card(card, false, typed.get(&card.id))))
}

/// Pick up to `limit` distinct due cards (0 = all), shuffled; when
/// `struggling_first`, high-lapse cards lead. Falls back to one not-due exposure
/// card when nothing is due (parity with the single-card behavior). Pure, so it
/// can be unit-tested.
fn pick_due_batch<'a>(
    matching: &[&'a VocabCard],
    typed: &std::collections::HashMap<String, SrsEntry>,
    now: u64,
    limit: usize,
    struggling_first: bool,
) -> Vec<DueCard> {
    use rand::seq::SliceRandom;
    let mut due: Vec<&VocabCard> = matching
        .iter()
        .copied()
        .filter(|c| typed.get(&c.id).map(|e| e.due).unwrap_or(0) <= now)
        .collect();
    due.shuffle(&mut rand::thread_rng());
    if struggling_first {
        let (mut s, r): (Vec<&VocabCard>, Vec<&VocabCard>) =
            due.into_iter().partition(|c| is_struggling(typed.get(&c.id)));
        s.extend(r);
        due = s;
    }
    let take = if limit == 0 { due.len() } else { limit.min(due.len()) };
    let out: Vec<DueCard> = due
        .into_iter()
        .take(take)
        .map(|c| due_card(c, true, typed.get(&c.id)))
        .collect();
    if out.is_empty() {
        if let Some(c) = matching.choose(&mut rand::thread_rng()) {
            return vec![due_card(c, false, typed.get(&c.id))];
        }
    }
    out
}

/// A session's worth of due cards for the drill popup. `limit` = cards per
/// session (0 = all due). Only due cards come back `due:true` (graded); a lone
/// exposure card comes back `due:false` when nothing is scheduled.
#[tauri::command]
fn vocab_due_batch(
    app: tauri::AppHandle,
    categories: Vec<String>,
    pos: Vec<String>,
    limit: usize,
    prefer_struggling: bool,
) -> Result<Vec<DueCard>, String> {
    let all = VOCAB.get_or_init(|| load_vocab_cards(&app));
    let matching = vocab_filtered(&app, all, &categories, &pos);
    if !srs_enabled(&app) {
        use rand::seq::SliceRandom;
        return Ok(matching
            .choose(&mut rand::thread_rng())
            .map(|c| vec![due_card(c, false, None)])
            .unwrap_or_default());
    }
    let typed = parse_srs(&srs_map(&app));
    Ok(pick_due_batch(&matching, &typed, now_secs(), limit, prefer_struggling))
}

/// Extra practice pool: matching cards that are NOT due but that you keep
/// failing. Pure, for testing.
fn pick_practice_batch<'a>(
    matching: &[&'a VocabCard],
    typed: &std::collections::HashMap<String, SrsEntry>,
    now: u64,
    limit: usize,
) -> Vec<&'a VocabCard> {
    use rand::seq::SliceRandom;
    let mut pool: Vec<&VocabCard> = matching
        .iter()
        .copied()
        .filter(|c| {
            let e = typed.get(&c.id);
            e.map(|e| e.due > now).unwrap_or(false) && is_struggling(e)
        })
        .collect();
    pool.shuffle(&mut rand::thread_rng());
    let take = if limit == 0 { pool.len() } else { limit.min(pool.len()) };
    pool.truncate(take);
    pool
}

/// Extra practice: matching cards that are NOT due but that you keep failing
/// (high lapses). Never graded - the popup must not call vocab_record_review,
/// so these reps leave the schedule and mastery untouched. The state is still
/// included read-only so the popup can show the current level.
#[tauri::command]
fn vocab_practice_batch(
    app: tauri::AppHandle,
    categories: Vec<String>,
    pos: Vec<String>,
    limit: usize,
) -> Result<Vec<DueCard>, String> {
    let all = VOCAB.get_or_init(|| load_vocab_cards(&app));
    let matching = vocab_filtered(&app, all, &categories, &pos);
    let typed = parse_srs(&srs_map(&app));
    Ok(pick_practice_batch(&matching, &typed, now_secs(), limit)
        .into_iter()
        .map(|c| due_card(c, false, typed.get(&c.id)))
        .collect())
}

// ---------------------------------------------------------------------------
// Lyrics drill: random translated lyric phrases (never graded).
// The translation cache stores target lines keyed by a hash of the source
// lines but not the source text itself; recover it from the lyrics cache.
// ---------------------------------------------------------------------------

const LYRICS_CATEGORY: &str = "__lyrics__";

fn parse_plain_lines(text: &str) -> Vec<String> {
    text.split('\n')
        .map(|line| line.split('^').next().unwrap_or("").trim().to_string())
        .filter(|line| !line.is_empty())
        .collect()
}

fn clean_lyric_line(line: &str) -> String {
    line.split('^').next().unwrap_or("").trim().to_string()
}

fn useful_lyric_text(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.starts_with('[') {
        return false;
    }
    trimmed.chars().filter(|c| c.is_alphabetic()).count() >= 3
}

fn translation_lines<'a>(
    translations: &'a std::collections::HashMap<String, Vec<String>>,
    target: &str,
) -> Option<&'a Vec<String>> {
    translations
        .get(target)
        .or_else(|| translations.iter().find(|(k, _)| k.eq_ignore_ascii_case(target)).map(|(_, v)| v))
}

fn translation_line(
    translations: &std::collections::HashMap<String, Vec<String>>,
    target: &str,
    index: usize,
    count: usize,
) -> Option<String> {
    translation_lines(translations, target)
        .filter(|lines| lines.len() == count)
        .and_then(|lines| lines.get(index))
        .map(|line| clean_lyric_line(line))
}

/// Build one lyrics card for `lang` (es | de | both). The drill always renders
/// `en` as the prompt, so that field holds the prompt language (not necessarily
/// English); `es`/`de` hold the requested answers.
fn make_lyric_card(
    source_lang: &str,
    source_line: &str,
    translations: &std::collections::HashMap<String, Vec<String>>,
    count: usize,
    index: usize,
    lang: &str,
) -> Option<(String, String, String)> {
    let source_lang = source_lang.to_ascii_lowercase();
    let source = clean_lyric_line(source_line);
    if !useful_lyric_text(&source) {
        return None;
    }
    let es = || translation_line(translations, "es", index, count);
    let de = || translation_line(translations, "de", index, count);
    let en = || translation_line(translations, "en", index, count);

    let (prompt, es_answer, de_answer) = match lang {
        "es" => {
            if source_lang != "es" {
                (source, es()?, String::new())
            } else {
                (en().or_else(de)?, source, String::new())
            }
        }
        "de" => {
            if source_lang != "de" {
                (source, String::new(), de()?)
            } else {
                (en().or_else(es)?, String::new(), source)
            }
        }
        "both" => {
            if source_lang != "es" && source_lang != "de" {
                (source, es()?, de()?)
            } else if source_lang == "es" {
                (en()?, source, de()?)
            } else {
                (en()?, es()?, source)
            }
        }
        _ => return None,
    };

    if !useful_lyric_text(&prompt) {
        return None;
    }
    let ok = match lang {
        "es" => useful_lyric_text(&es_answer),
        "de" => useful_lyric_text(&de_answer),
        "both" => useful_lyric_text(&es_answer) && useful_lyric_text(&de_answer),
        _ => false,
    };
    ok.then_some((prompt, es_answer, de_answer))
}

fn lyric_source_sets() -> std::collections::HashMap<String, Vec<String>> {
    let results: Vec<Option<LyricsResult>> =
        lyrics_cache().lock().unwrap().values().cloned().collect();
    let mut sets = std::collections::HashMap::new();
    for result in results.into_iter().flatten() {
        if !result.synced.is_empty() {
            let lines: Vec<String> = result.synced.iter().map(|l| l.text.clone()).collect();
            sets.entry(sha256_hex(lines.join("\n").as_bytes())).or_insert(lines);
        }
        if !result.plain.is_empty() {
            let lines = parse_plain_lines(&result.plain);
            if !lines.is_empty() {
                sets.entry(sha256_hex(lines.join("\n").as_bytes())).or_insert(lines);
            }
        }
    }
    sets
}

fn collect_lyric_cards(
    source_sets: &std::collections::HashMap<String, Vec<String>>,
    translations: &std::collections::HashMap<String, TranslationEntry>,
    lang: &str,
) -> Vec<VocabCard> {
    let mut cards = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for (key, entry) in translations {
        let mut parts = key.split('|');
        let (Some(hash), Some(source), Some(_targets)) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        let lines = if !entry.source_lines.is_empty() {
            &entry.source_lines
        } else {
            match source_sets.get(hash) {
                Some(lines) => lines,
                None => continue,
            }
        };
        for (index, line) in lines.iter().enumerate() {
            let Some((prompt, es, de)) =
                make_lyric_card(source, line, &entry.translations, lines.len(), index, lang)
            else {
                continue;
            };
            let dedup = format!("{prompt}\u{1f}{es}\u{1f}{de}");
            if !seen.insert(dedup) {
                continue;
            }
            let short = &hash[..hash.len().min(12)];
            cards.push(VocabCard {
                id: format!("lyrics-{short}-{index}-{lang}"),
                en: prompt,
                es,
                de,
                cats: vec![LYRICS_CATEGORY.to_string()],
            });
        }
    }
    cards
}

/// Backfill `source_lines` on legacy cache entries while the lyrics cache still
/// has the matching lines. Without this, clearing/pruning the lyrics cache would
/// silently drop old phrase cards even though their translations remain.
fn backfill_translation_sources(app: &tauri::AppHandle) {
    let source_sets = lyric_source_sets();
    let mut changed = false;
    {
        let mut cache = translation_cache().lock().unwrap();
        for (key, entry) in cache.iter_mut() {
            if !entry.source_lines.is_empty() {
                continue;
            }
            let Some(hash) = key.split('|').next() else { continue };
            if let Some(lines) = source_sets.get(hash) {
                entry.source_lines = lines.clone();
                changed = true;
            }
        }
    }
    if changed {
        persist_translation_cache(app);
    }
}

/// Number of lyric phrase cards available for a drill language.
#[tauri::command]
fn lyrics_phrase_count(app: tauri::AppHandle, lang: String) -> Result<usize, String> {
    ensure_lyrics_cache_loaded(&app);
    ensure_translation_cache_loaded(&app);
    backfill_translation_sources(&app);
    let source_sets = lyric_source_sets();
    let entries = translation_cache().lock().unwrap().clone();
    let hidden = hidden_ids(&app);
    Ok(collect_lyric_cards(&source_sets, &entries, &lang)
        .into_iter()
        .filter(|c| !hidden.contains(&c.id))
        .count())
}

/// Random, ungraded lyric phrase cards (session-sized by the caller).
#[tauri::command]
fn vocab_lyrics_batch(
    app: tauri::AppHandle,
    lang: String,
    limit: usize,
) -> Result<Vec<VocabCard>, String> {
    ensure_lyrics_cache_loaded(&app);
    ensure_translation_cache_loaded(&app);
    backfill_translation_sources(&app);
    let source_sets = lyric_source_sets();
    let entries = translation_cache().lock().unwrap().clone();
    let mut cards = collect_lyric_cards(&source_sets, &entries, &lang);
    let hidden = hidden_ids(&app);
    cards.retain(|c| !hidden.contains(&c.id));
    use rand::seq::SliceRandom;
    cards.shuffle(&mut rand::thread_rng());
    if limit > 0 && cards.len() > limit {
        cards.truncate(limit);
    }
    Ok(cards)
}

/// Record a graded review. `grade` is again | hard | good | easy.
#[tauri::command]
fn vocab_record_review(app: tauri::AppHandle, card_id: String, grade: String) -> Result<ReviewState, String> {
    let q = match grade.as_str() {
        "again" => 2,
        "hard" => 3,
        "good" => 4,
        "easy" => 5,
        _ => 4,
    };
    let map = srs_map(&app);
    let next = sm2_next(get_srs(&map, &card_id), q, now_secs());
    write_srs_entry(&app, &card_id, &next)?;
    Ok(review_state(&next))
}

/// How many cards are due right now (for the tile badge). 0 when SRS is off.
#[tauri::command]
fn vocab_due_count(app: tauri::AppHandle, categories: Vec<String>, pos: Vec<String>) -> Result<usize, String> {
    if !srs_enabled(&app) {
        return Ok(0);
    }
    let all = VOCAB.get_or_init(|| load_vocab_cards(&app));
    let now = now_secs();
    let typed = parse_srs(&srs_map(&app));
    Ok(vocab_filtered(&app, all, &categories, &pos)
        .iter()
        .filter(|c| typed.get(&c.id).map(|e| e.due).unwrap_or(0) <= now)
        .count())
}

/// Clear all review history.
#[tauri::command]
fn vocab_reset_srs(app: tauri::AppHandle) -> Result<(), String> {
    write_vocab_keys(&app, &[("srs", serde_json::Value::Object(serde_json::Map::new()))])
}

/// Toggle spaced repetition on/off.
#[tauri::command]
fn vocab_set_srs(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    write_vocab_keys(&app, &[("srsEnabled", serde_json::Value::from(enabled))])
}

/// Whether spaced repetition is currently enabled.
#[tauri::command]
fn vocab_srs_enabled(app: tauri::AppHandle) -> bool {
    srs_enabled(&app)
}

/// Mastery is read back from the card's own SM-2 state. The interval only grows
/// with repeated success and is halved on a fail, so it reflects durability,
/// not just "was shown". The milestones give visible progress before maturity.
#[derive(PartialEq)]
enum Mastery {
    New,
    Relearning,
    Learning,
    Young,
    Strong,
    Mature,
}

const LEARNING_DAYS: i64 = 6; // interval < 6 days => still learning
const STRONG_DAYS: i64 = 14; // interval >= 14 days => strong milestone
const MATURE_DAYS: i64 = 21; // interval >= 21 days => scheduler trusts ~3+ weeks recall
const STRUGGLE_LAPSES: u32 = 3; // failed this many times => a "leech"

fn mastery_of(e: Option<&SrsEntry>) -> Mastery {
    match e {
        None => Mastery::New,
        Some(e) if e.reps == 0 => Mastery::Relearning,
        Some(e) if e.ivl >= MATURE_DAYS => Mastery::Mature,
        Some(e) if e.ivl >= STRONG_DAYS => Mastery::Strong,
        Some(e) if e.ivl < LEARNING_DAYS => Mastery::Learning,
        Some(_) => Mastery::Young,
    }
}

fn mastery_label(m: &Mastery) -> &'static str {
    match m {
        Mastery::New => "new",
        Mastery::Relearning => "relearning",
        Mastery::Learning => "learning",
        Mastery::Young => "young",
        Mastery::Strong => "strong",
        Mastery::Mature => "mature",
    }
}

/// One drill card plus the SRS state the popup needs for its per-card progress
/// line. Exposure cards can still show a previously-seen card's stage.
fn due_card(card: &VocabCard, due: bool, e: Option<&SrsEntry>) -> DueCard {
    DueCard {
        card: card.clone(),
        due,
        stage: mastery_label(&mastery_of(e)).to_string(),
        interval_days: e.map(|x| x.ivl).unwrap_or(0),
        reps: e.map(|x| x.reps).unwrap_or(0),
        lapses: e.map(|x| x.lapses).unwrap_or(0),
    }
}

fn review_state(e: &SrsEntry) -> ReviewState {
    ReviewState {
        stage: mastery_label(&mastery_of(Some(e))).to_string(),
        interval_days: e.ivl,
        due: e.due,
        reps: e.reps,
        lapses: e.lapses,
    }
}

/// A card you keep forgetting. Same threshold as the "struggling" stat so the
/// pile and the number on screen agree.
fn is_struggling(e: Option<&SrsEntry>) -> bool {
    e.map(|e| e.lapses >= STRUGGLE_LAPSES).unwrap_or(false)
}

#[derive(serde::Serialize)]
struct SrsStats {
    total: usize,
    due: usize,
    seen: usize,
    new: usize,
    relearning: usize,
    learning: usize,
    young: usize,
    strong: usize,
    mature: usize,
    struggling: usize,
}

/// Review progress for the settings tab: totals, due now, and mastery buckets.
#[tauri::command]
fn vocab_srs_stats(app: tauri::AppHandle, categories: Vec<String>, pos: Vec<String>) -> Result<SrsStats, String> {
    let all = VOCAB.get_or_init(|| load_vocab_cards(&app));
    let matching = vocab_filtered(&app, all, &categories, &pos);
    let now = now_secs();
    let typed = parse_srs(&srs_map(&app));
    let mut s = SrsStats {
        total: matching.len(),
        due: 0,
        seen: 0,
        new: 0,
        relearning: 0,
        learning: 0,
        young: 0,
        strong: 0,
        mature: 0,
        struggling: 0,
    };
    for c in &matching {
        let e = typed.get(&c.id);
        if e.map(|e| e.due <= now).unwrap_or(true) {
            s.due += 1;
        }
        if let Some(e) = e {
            s.seen += 1;
            if e.lapses >= STRUGGLE_LAPSES {
                s.struggling += 1;
            }
        }
        match mastery_of(e) {
            Mastery::New => s.new += 1,
            Mastery::Relearning => s.relearning += 1,
            Mastery::Learning => s.learning += 1,
            Mastery::Young => s.young += 1,
            Mastery::Strong => s.strong += 1,
            Mastery::Mature => s.mature += 1,
        }
    }
    Ok(s)
}

#[derive(serde::Serialize)]
struct CategoryStat {
    category: String,
    total: usize,
    due: usize,
    new: usize,
    relearning: usize,
    learning: usize,
    young: usize,
    strong: usize,
    mature: usize,
}

/// Synthetic bucket so cards with no category still reconcile in the table.
const UNCATEGORIZED: &str = "(uncategorized)";

/// Category labels for a card; uncategorized cards get the synthetic bucket so
/// they can't silently drop out of the per-category totals.
fn card_categories(c: &VocabCard) -> Vec<&str> {
    if c.cats.is_empty() {
        vec![UNCATEGORIZED]
    } else {
        c.cats.iter().map(|s| s.as_str()).collect()
    }
}

/// Per-category mastery breakdown for the settings tab, so you can see which
/// categories you've got and which are still stuck in learning. Scoped to the
/// same `categories` filter as the mastery bar (empty = all). Sorted by size.
#[tauri::command]
fn vocab_category_stats(app: tauri::AppHandle, categories: Vec<String>, pos: Vec<String>) -> Result<Vec<CategoryStat>, String> {
    let all = VOCAB.get_or_init(|| load_vocab_cards(&app));
    let typed = parse_srs(&srs_map(&app));
    let now = now_secs();
    let mut map: std::collections::HashMap<String, CategoryStat> = std::collections::HashMap::new();
    for c in vocab_filtered(&app, all, &categories, &pos) {
        let e = typed.get(&c.id);
        let is_due = e.map(|e| e.due <= now).unwrap_or(true);
        let bucket = mastery_of(e);
        for cat in card_categories(c) {
            let s = map.entry(cat.to_string()).or_insert_with(|| CategoryStat {
                category: cat.to_string(),
                total: 0,
                due: 0,
                new: 0,
                relearning: 0,
                learning: 0,
                young: 0,
                strong: 0,
                mature: 0,
            });
            s.total += 1;
            if is_due {
                s.due += 1;
            }
            match bucket {
                Mastery::New => s.new += 1,
                Mastery::Relearning => s.relearning += 1,
                Mastery::Learning => s.learning += 1,
                Mastery::Young => s.young += 1,
                Mastery::Strong => s.strong += 1,
                Mastery::Mature => s.mature += 1,
            }
        }
    }
    let mut out: Vec<CategoryStat> = map.into_values().collect();
    out.sort_by(|a, b| b.total.cmp(&a.total).then(a.category.cmp(&b.category)));
    Ok(out)
}

// The drill is a separate window with its own stylesheet, so it can't read the
// main window's CSS variables. The main window pushes its computed theme tokens
// here (a `:root{...}` string) and the popup pulls them on load, so the popup is
// decorated like the rest of the board.
static POPUP_THEME: StdMutex<String> = StdMutex::new(String::new());
static POPUP_FONT_CSS: StdMutex<String> = StdMutex::new(String::new());

#[tauri::command]
fn set_popup_theme(css: String) {
    *POPUP_THEME.lock().unwrap() = css;
}

#[tauri::command]
fn set_popup_font_css(app: tauri::AppHandle, css: String) {
    *POPUP_FONT_CSS.lock().unwrap() = css.clone();
    // Keep an already-open drill in sync; the next launch also gets the CSS via
    // get_popup_theme, so this is only for live updates.
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("drill") {
        let payload = serde_json::to_string(&css).unwrap_or_else(|_| "\"\"".into());
        let js = format!(
            "(() => {{ const id = 'lost-board-font-css'; let s = document.getElementById(id); if (!s) {{ s = document.createElement('style'); s.id = id; document.head.appendChild(s); }} s.textContent = {payload}; }})();"
        );
        let _ = w.eval(&js);
    }
}

#[tauri::command]
fn get_popup_theme() -> String {
    let theme = POPUP_THEME.lock().unwrap().clone();
    let font_css = POPUP_FONT_CSS.lock().unwrap().clone();
    if font_css.is_empty() {
        theme
    } else {
        format!("{theme}\n{font_css}")
    }
}

/// Drill language + category filter, stored at open time so drill.html needs
/// no URL-query parsing. (Replaces the earlier lang-only command.)
#[tauri::command]
fn vocab_popup_config() -> Result<VocabPopupConfig, String> {
    Ok(VOCAB_POPUP.lock().unwrap().clone())
}

// Drill popup sizes must match `drill_position`'s placement math exactly, or a
// bottom-anchored popup hangs off the bottom of the screen.
const DRILL_W: f64 = 420.0;
const DRILL_H: f64 = 460.0;
const DRILL_H_MIN: f64 = 360.0;
const DRILL_H_MAX: f64 = 900.0;
const DRILL_W_EXPANDED: f64 = 680.0;
const DRILL_H_EXPANDED: f64 = 700.0;

/// Map a 3x3 placement preset to logical-pixel coordinates on the target
/// monitor, using the configured compact height. Unknown values fall back to
/// bottom-right (the spec default).
fn drill_position(
    preset: &str,
    mon_x: f64,
    mon_y: f64,
    mon_w: f64,
    mon_h: f64,
    height: f64,
) -> (f64, f64) {
    const W: f64 = DRILL_W;
    let h = height;
    const M: f64 = 16.0;
    let hx = if preset.contains("left") {
        0
    } else if preset.contains("right") {
        2
    } else if preset.contains("center") {
        1
    } else {
        2
    };
    let vy = if preset.starts_with("top") {
        0
    } else if preset.starts_with("bottom") {
        2
    } else if preset.contains("center") {
        1
    } else {
        2
    };
    let x = match hx {
        0 => mon_x + M,
        2 => mon_x + mon_w - W - M,
        _ => mon_x + (mon_w - W) / 2.0,
    };
    let y = match vy {
        0 => mon_y + M,
        2 => mon_y + mon_h - h - M,
        _ => mon_y + (mon_h - h) / 2.0,
    };
    (x, y)
}

/// Work-area bounds for the window's monitor in physical pixels:
/// `(left, top, right, bottom)`.
fn work_area_bounds(w: &tauri::WebviewWindow) -> Option<(i32, i32, i32, i32)> {
    let mon = w
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| w.primary_monitor().ok().flatten())?;
    let area = mon.work_area();
    Some((
        area.position.x,
        area.position.y,
        area.position.x + area.size.width as i32,
        area.position.y + area.size.height as i32,
    ))
}

/// Clamp the window's top-left so its full `phys_w`×`phys_h` body stays inside
/// the work area (taskbar-excluded) — the guard against off-screen windows.
fn clamp_window_to_work_area(w: &tauri::WebviewWindow, phys_w: i32, phys_h: i32) {
    let Ok(pos) = w.outer_position() else {
        return;
    };
    let Some((l, t, r, b)) = work_area_bounds(w) else {
        return;
    };
    let x = pos.x.min(r - phys_w).max(l);
    let y = pos.y.min(b - phys_h).max(t);
    if x != pos.x || y != pos.y {
        let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
    }
}

fn open_drill_window(
    app: &tauri::AppHandle,
    lang: &str,
    cats: &[String],
    pos_filter: &[String],
    position: &str,
    focus_existing: bool,
    practice: bool,
) -> Result<&'static str, String> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    let cfg = read_vocab_section(app);
    let session_size = cfg
        .get("cardsPerSession")
        .and_then(|v| v.as_u64())
        .unwrap_or(1) as usize;
    let struggling_first = cfg
        .get("strugglingFirst")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let practice_size = cfg
        .get("practicePerSession")
        .and_then(|v| v.as_u64())
        .unwrap_or(10) as usize;
    let show_context = cfg
        .get("showContext")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let drill_height = cfg
        .get("drillHeight")
        .and_then(|v| v.as_f64())
        .unwrap_or(DRILL_H)
        .clamp(DRILL_H_MIN, DRILL_H_MAX);
    let popup_monitor = cfg
        .get("popupMonitor")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let mut new_config = VocabPopupConfig {
        lang: lang.to_string(),
        cats: cats.to_vec(),
        session_size,
        struggling_first,
        practice,
        practice_size,
        position: position.to_string(),
        pos: pos_filter.to_vec(),
        show_context,
        height: drill_height,
        monitor: popup_monitor.to_string(),
    };
    // Target the selected monitor, else the monitor the board is on, else the
    // primary one.
    let main_win = app.get_webview_window("main");
    let mon = main_win
        .as_ref()
        .and_then(|w| {
            if popup_monitor.is_empty() {
                return None;
            }
            w.available_monitors()
                .ok()
                .and_then(|monitors| monitors.into_iter().find(|m| monitor_id(m) == popup_monitor))
        })
        .or_else(|| main_win.as_ref().and_then(|w| w.current_monitor().ok().flatten()))
        .or_else(|| app.primary_monitor().ok().flatten())
        .ok_or("no monitor")?;
    let scale = mon.scale_factor().max(1.0);
    let area = mon.work_area();
    let (bx, by, bw, bh) = (
        area.position.x as f64 / scale,
        area.position.y as f64 / scale,
        area.size.width as f64 / scale,
        area.size.height as f64 / scale,
    );
    let drill_height = drill_height.min((bh - 32.0).max(DRILL_H_MIN));
    new_config.height = drill_height;
    let (x, y) = drill_position(position, bx, by, bw, bh, drill_height);
    let phys_x = (x * scale).round() as i32;
    let phys_y = (y * scale).round() as i32;
    if let Some(w) = app.get_webview_window("drill") {
        // A different mode must be honoured: reload the popup so it re-reads the
        // config and rebuilds its queue. Same mode → just focus (never steal
        // focus on the scheduler tick).
        let same_mode = {
            let old = VOCAB_POPUP.lock().unwrap();
            let old_lyrics = old.cats.iter().any(|c| c == LYRICS_CATEGORY);
            let new_lyrics = cats.iter().any(|c| c == LYRICS_CATEGORY);
            old.practice == practice && old_lyrics == new_lyrics
        };
        if !same_mode {
            *VOCAB_POPUP.lock().unwrap() = new_config;
            let _ = w.eval("location.reload()");
        } else if focus_existing {
            // Keep an explicitly requested Preview in sync with the settings.
            *VOCAB_POPUP.lock().unwrap() = new_config;
        }
        if focus_existing {
            let _ = w.show();
            let _ = w.unminimize();
            let _ = w.set_size(tauri::LogicalSize::new(DRILL_W, drill_height));
            let _ = w.set_position(tauri::PhysicalPosition::new(phys_x, phys_y));
            let _ = w.set_focus();
        }
        return Ok("already-open");
    }
    *VOCAB_POPUP.lock().unwrap() = new_config;
    let win = WebviewWindowBuilder::new(app, "drill", WebviewUrl::App("drill.html".into()))
        .title("Vocab drill")
        .inner_size(DRILL_W, drill_height)
        .position(x, y)
        .decorations(false)
        .resizable(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .build()
        .map_err(|e| format!("popup: {e}"))?;
    let _ = win.show();
    let _ = win.unminimize();
    if focus_existing {
        let _ = win.set_focus();
    }
    // Safety net: whatever the placement math produced, never let the popup's
    // body extend past the work area (the taskbar).
    let win_scale = win.scale_factor().unwrap_or(scale);
    clamp_window_to_work_area(
        &win,
        (DRILL_W * win_scale).round() as i32,
        (drill_height * win_scale).round() as i32,
    );
    Ok("opened")
}

/// Open (or focus) the drill popup. Used by the scheduler and the settings
/// Preview button alike. Categories filter the drilled cards (popup-only);
/// position is a 3x3 preset (default bottom-right).
#[tauri::command]
async fn open_vocab_popup(
    app: tauri::AppHandle,
    lang: String,
    categories: Vec<String>,
    pos: Vec<String>,
    position: String,
    practice: bool,
) -> Result<String, String> {
    open_drill_window(&app, &lang, &categories, &pos, &position, true, practice).map(|s| s.to_string())
}

/// Close the drill popup (called from the popup itself).
#[tauri::command]
async fn close_vocab_popup(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("drill") {
        w.close().map_err(|e| format!("close popup: {e}"))?;
    }
    Ok(())
}

/// Snooze popups for 30 minutes (spec FR-VOC-008). Persisted so a restart
/// stays snoozed; the popup closes itself right after.
#[tauri::command]
async fn snooze_vocab_popup(app: tauri::AppHandle) -> Result<(), String> {
    let until = now_secs() + 30 * 60;
    write_vocab_keys(&app, &[("snoozeUntil", serde_json::Value::from(until))])?;
    close_vocab_popup(app).await
}

/// Clear a snooze early (settings button).
#[tauri::command]
async fn clear_vocab_snooze(app: tauri::AppHandle) -> Result<(), String> {
    write_vocab_keys(&app, &[("snoozeUntil", serde_json::Value::from(0))])
}

#[derive(serde::Serialize)]
struct VocabPopupState {
    snooze_until: u64,
    last_popup_at: u64,
}

/// Live popup timing for the main window to mirror into memory: the file is
/// the source of truth for snooze (written by the popup itself), the static
/// for the session's last fire time. The main window merges these without
/// saving, so its full-state writes can never clobber a popup-set snooze.
#[tauri::command]
fn vocab_popup_state(app: tauri::AppHandle) -> Result<VocabPopupState, String> {
    let cfg = read_vocab_section(&app);
    let snooze_until = cfg.get("snoozeUntil").and_then(|v| v.as_u64()).unwrap_or(0);
    let file_last = cfg.get("lastPopupAt").and_then(|v| v.as_u64()).unwrap_or(0);
    let live_last = *VOCAB_LAST_POPUP_AT.lock().unwrap();
    Ok(VocabPopupState {
        snooze_until,
        last_popup_at: file_last.max(live_last),
    })
}

fn in_quiet_hours(start: &str, end: &str) -> bool {
    if start.is_empty() || end.is_empty() {
        return false;
    }
    let parse = |s: &str| {
        let mut it = s.split(':');
        match (it.next()?.parse::<u32>().ok()?, it.next()?.parse::<u32>().ok()?) {
            (h, m) if h < 24 && m < 60 => Some(h * 60 + m),
            _ => None,
        }
    };
    let (s, e) = match (parse(start), parse(end)) {
        (Some(a), Some(b)) => (a, b),
        _ => return false,
    };
    if s == e {
        return false;
    }
    let now = {
        use chrono::Local;
        let t = Local::now();
        use chrono::Timelike;
        t.hour() * 60 + t.minute()
    };
    if s < e {
        now >= s && now < e
    } else {
        now >= s || now < e
    }
}

/// Scheduler tick (called from the main window every ~30s). Reads popup config
/// from the state file and decides: opens the popup or reports why not.
/// Returns one of: opened | disabled | snoozed | quiet-hours | too-soon |
/// already-open.
#[tauri::command]
async fn vocab_tick(app: tauri::AppHandle) -> Result<String, String> {
    let cfg = read_vocab_section(&app);
    let enabled = cfg.get("enabled").and_then(|v| v.as_bool()).unwrap_or(false);
    if !enabled {
        return Ok("disabled".into());
    }
    let now = now_secs();
    let snooze_until = cfg.get("snoozeUntil").and_then(|v| v.as_u64()).unwrap_or(0);
    if snooze_until > now {
        return Ok("snoozed".into());
    }
    let qs = cfg.get("quietStart").and_then(|v| v.as_str()).unwrap_or("");
    let qe = cfg.get("quietEnd").and_then(|v| v.as_str()).unwrap_or("");
    if in_quiet_hours(qs, qe) {
        return Ok("quiet-hours".into());
    }
    let every_min = cfg.get("everyMin").and_then(|v| v.as_u64()).unwrap_or(30).max(1);
    // Seed the session cooldown from the persisted value once, so a restart
    // doesn't immediately re-fire a popup that just showed.
    let last = {
        let mut slot = VOCAB_LAST_POPUP_AT.lock().unwrap();
        if *slot == 0 {
            *slot = cfg.get("lastPopupAt").and_then(|v| v.as_u64()).unwrap_or(0);
        }
        *slot
    };
    if last > 0 && now < last + every_min * 60 {
        return Ok("too-soon".into());
    }
    let lang = cfg.get("lang").and_then(|v| v.as_str()).unwrap_or("es");
    let cats: Vec<String> = cfg
        .get("drillCats")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let pos: Vec<String> = cfg
        .get("drillPos")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let position = cfg
        .get("popupPosition")
        .and_then(|v| v.as_str())
        .unwrap_or("bottom-right");
    let status = open_drill_window(&app, lang, &cats, &pos, position, false, false)?;
    if status == "opened" {
        *VOCAB_LAST_POPUP_AT.lock().unwrap() = now;
        let _ = write_vocab_keys(&app, &[("lastPopupAt", serde_json::Value::from(now))]);
    }
    Ok(status.into())
}

/// Validate the expected dashboard-state schema. The payload must be an object
/// with a positive-integer `columns` and an array of `compartments`, each a
/// valid compartment object. This guards against syntactically-valid but
/// semantically-broken payloads (e.g. `[]`, `"oops"`, `{ "columns": "12" }`)
/// that would otherwise break render logic later.
fn validate_state(state_json: &str) -> bool {
    let value: serde_json::Value = match serde_json::from_str(state_json) {
        Ok(v) => v,
        Err(_) => return false,
    };

    let obj = match value.as_object() {
        Some(o) => o,
        None => return false,
    };

    let columns = match obj.get("columns") {
        Some(serde_json::Value::Number(n)) => n.as_i64(),
        _ => None,
    };
    if !matches!(columns, Some(n) if n > 0) {
        return false;
    }

    let compartments = match obj.get("compartments") {
        Some(serde_json::Value::Array(a)) => a,
        _ => return false,
    };

    compartments.iter().all(validate_compartment)
}

/// A compartment is valid when it has a string `id`, a string `kind`, a string
/// `title`, and numeric `x`, `y`, `w`, `h`. `data` is optional (objects only).
fn validate_compartment(c: &serde_json::Value) -> bool {
    let obj = match c.as_object() {
        Some(o) => o,
        None => return false,
    };

    let is_string = |k: &str| matches!(obj.get(k), Some(serde_json::Value::String(_)));
    let is_num = |k: &str| matches!(obj.get(k), Some(serde_json::Value::Number(_)));

    if !is_string("id") || !is_string("kind") || !is_string("title") {
        return false;
    }
    if !is_num("x") || !is_num("y") || !is_num("w") || !is_num("h") {
        return false;
    }
    match obj.get("data") {
        None => true,
        Some(serde_json::Value::Object(_)) => true,
        Some(_) => false,
    }
}

/// Read non-secret dashboard configuration from the app-data directory.
/// A file that is not valid, expected dashboard state is preserved as `.bak`
/// and treated as absent (so the app falls back to defaults).
#[tauri::command]
fn load_state(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = state_file_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }

    let contents = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read dashboard state: {e}"))?;

    if validate_state(&contents) {
        Ok(Some(contents))
    } else {
        let backup = path.with_extension("json.bak");
        fs::rename(&path, &backup)
            .map_err(|e| format!("Failed to back up corrupt dashboard state: {e}"))?;
        Ok(None)
    }
}

/// Save ordinary dashboard configuration. Credentials belong in the OS secret
/// store and must never be included in this JSON payload.
#[tauri::command]
fn save_state(app: tauri::AppHandle, state_json: String) -> Result<(), String> {
    if !validate_state(&state_json) {
        return Err("Refusing to save dashboard state that does not match the expected schema".into());
    }

    let path = state_file_path(&app)?;
    let parent = path.parent().ok_or("Dashboard state has no parent directory")?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("Failed to create app-data directory: {e}"))?;
    // Preserve Rust-managed `vocab` keys (see `preserve_rust_vocab_keys`).
    let existing = fs::read_to_string(&path).unwrap_or_default();
    let merged = preserve_rust_vocab_keys(&state_json, &existing);
    fs::write(&path, merged).map_err(|e| format!("Failed to save dashboard state: {e}"))
}

/// Merge Rust-managed `vocab` keys from the on-disk state into an incoming
/// full-state payload. SRS progress and popup timing are written by the drill
/// window and are not tracked by the main window's in-memory state, so a
/// full-state save must not regress them. Returns the payload unchanged when
/// either side can't be parsed.
fn preserve_rust_vocab_keys(state_json: &str, existing: &str) -> String {
    let mut v: serde_json::Value = match serde_json::from_str(state_json) {
        Ok(v) => v,
        Err(_) => return state_json.to_string(),
    };
    let old: serde_json::Value = match serde_json::from_str(existing) {
        Ok(v) => v,
        Err(_) => return state_json.to_string(),
    };
    if let Some(old_vocab) = old.get("vocab").and_then(|x| x.as_object()) {
        if let Some(obj) = v.as_object_mut() {
            let vocab = obj
                .entry("vocab")
                .or_insert(serde_json::Value::Object(serde_json::Map::new()));
            if let Some(vobj) = vocab.as_object_mut() {
                for k in ["srs", "srsEnabled", "snoozeUntil", "lastPopupAt", "hidden"] {
                    if let Some(val) = old_vocab.get(k) {
                        vobj.insert(k.to_string(), val.clone());
                    }
                }
            }
        }
    }
    serde_json::to_string(&v).unwrap_or_else(|_| state_json.to_string())
}

fn state_file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join(STATE_FILE_NAME))
        .map_err(|e| format!("Failed to locate app-data directory: {e}"))
}

/// Export the current dashboard configuration to a user-chosen `.json` file.
/// Secrets are never in the state file (they live in each machine's OS secret
/// store), so the export contains no credentials by construction.
#[tauri::command]
async fn export_config(app: tauri::AppHandle, filename: String) -> Result<Option<String>, String> {
    let path = state_file_path(&app)?;
    if !path.exists() {
        return Err("No saved configuration to export yet".into());
    }
    let contents = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read dashboard state: {e}"))?;
    let dest = rfd::AsyncFileDialog::new()
        .set_title("Export dashboard configuration")
        .set_file_name(&filename)
        .add_filter("JSON", &["json"])
        .save_file()
        .await;
    let dest = match dest {
        Some(d) => d,
        None => return Ok(None),
    };
    fs::write(dest.path(), contents)
        .map_err(|e| format!("Failed to write export file: {e}"))?;
    Ok(Some(dest.path().to_string_lossy().into_owned()))
}

/// Import a dashboard configuration file: validate it, back up the current
/// state to `.bak`, then replace it. An invalid file is rejected and the
/// current setup is left untouched. Returns the imported JSON so the frontend
/// can adopt it without re-reading the file.
#[tauri::command]
async fn import_config(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let src = rfd::AsyncFileDialog::new()
        .set_title("Import dashboard configuration")
        .add_filter("JSON", &["json"])
        .pick_file()
        .await;
    let src = match src {
        Some(f) => f,
        None => return Ok(None),
    };
    let bytes = fs::read(src.path())
        .map_err(|e| format!("Failed to read import file: {e}"))?;
    let text = String::from_utf8(bytes)
        .map_err(|_| "Import file is not valid text".to_string())?;
    if !validate_state(&text) {
        return Err("Not a valid lost-board configuration file — current setup unchanged".into());
    }
    let path = state_file_path(&app)?;
    if path.exists() {
        let backup = path.with_extension("json.bak");
        fs::copy(&path, &backup)
            .map_err(|e| format!("Failed to back up current configuration: {e}"))?;
    } else if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create app-data directory: {e}"))?;
    }
    fs::write(&path, &text)
        .map_err(|e| format!("Failed to save imported configuration: {e}"))?;
    Ok(Some(text))
}

/// Bundle shape for a backup run. Pure so the section layout is testable.
fn build_backup_bundle(
    state: serde_json::Value,
    local_storage: serde_json::Value,
    translations: serde_json::Value,
    lyrics: serde_json::Value,
    exported_at: u64,
) -> serde_json::Value {
    serde_json::json!({
        "app": "lost-board",
        "kind": "backup",
        "version": 1,
        "exported_at": exported_at,
        "state": state,
        "local_storage": local_storage,
        "lyrics": { "translations": translations, "cache": lyrics },
    })
}

/// Never clobber an existing backup: if the timestamped name is taken (two
/// runs in the same second, or a manual export), add a numeric suffix.
fn unique_backup_path(dir: &Path, filename: &str) -> PathBuf {
    let path = dir.join(filename);
    if !path.exists() {
        return path;
    }
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("lost-board-backup")
        .to_string();
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("json")
        .to_string();
    for n in 1..=1000 {
        let candidate = dir.join(format!("{stem}-{n}.{ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    dir.join(format!("{stem}-{nanos}.{ext}"))
}

const BACKUP_RETENTION: usize = 30;

/// Keep the destination folder bounded: retain the newest `BACKUP_RETENTION`
/// files created by this feature (timestamped names sort chronologically).
fn prune_backups(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    let mut backups: Vec<(String, PathBuf)> = entries
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with("lost-board-backup-") && name.ends_with(".json") {
                Some((name, e.path()))
            } else {
                None
            }
        })
        .collect();
    if backups.len() <= BACKUP_RETENTION {
        return;
    }
    backups.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, path) in backups.into_iter().skip(BACKUP_RETENTION) {
        let _ = fs::remove_file(path);
    }
}

/// Write a complete backup bundle into `dest_dir`: the dashboard state, a
/// snapshot of the webview's localStorage, and the lyrics translation/lyrics
/// caches. Everything lands in a single timestamped JSON file. The frontend
/// supplies the in-memory state (authoritative) and localStorage snapshot;
/// the lyrics caches are read from app-data.
#[tauri::command]
async fn backup_export(
    app: tauri::AppHandle,
    dest_dir: String,
    filename: String,
    state_json: String,
    local_storage_json: String,
) -> Result<String, String> {
    let dir = PathBuf::from(&dest_dir);
    if !dir.is_dir() {
        return Err(format!("Backup folder not found: {dest_dir}"));
    }
    if filename.is_empty() || filename.contains(['/', '\\']) || filename.contains("..") {
        return Err("Invalid backup filename".into());
    }

    let state: serde_json::Value =
        serde_json::from_str(&state_json).unwrap_or(serde_json::Value::Null);
    let local_storage: serde_json::Value = serde_json::from_str(&local_storage_json)
        .unwrap_or_else(|_| serde_json::json!({}));

    let read_cached_json = |name: &str| -> serde_json::Value {
        let Some(dir) = app.path().app_data_dir().ok() else {
            return serde_json::json!({});
        };
        let path = dir.join(name);
        match fs::read_to_string(&path) {
            Ok(text) => match serde_json::from_str(&text) {
                Ok(value) => value,
                Err(e) => {
                    eprintln!("backup: {name} is not valid JSON: {e}");
                    serde_json::json!({})
                }
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => serde_json::json!({}),
            Err(e) => {
                eprintln!("backup: cannot read {name}: {e}");
                serde_json::json!({})
            }
        }
    };
    let translations = read_cached_json("lyrics-translations.json");
    let lyrics = read_cached_json("lyrics-cache.json");

    let exported_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let bundle = build_backup_bundle(state, local_storage, translations, lyrics, exported_at);
    let text =
        serde_json::to_string_pretty(&bundle).map_err(|e| format!("serialize backup: {e}"))?;

    let path = unique_backup_path(&dir, &filename);
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text).map_err(|e| format!("write backup: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("finalize backup: {e}"))?;
    prune_backups(&dir);
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod srs_tests {
    use super::*;

    #[test]
    fn backup_bundle_keeps_all_sections() {
        let bundle = build_backup_bundle(
            serde_json::json!({ "columns": 12 }),
            serde_json::json!({ "lost-board.state.v1": "{}" }),
            serde_json::json!({ "abc|en|de": { "lines": [] } }),
            serde_json::json!({ "track|1": null }),
            123,
        );
        assert_eq!(bundle["app"], "lost-board");
        assert_eq!(bundle["kind"], "backup");
        assert_eq!(bundle["version"], 1);
        assert_eq!(bundle["exported_at"], 123);
        assert_eq!(bundle["state"]["columns"], 12);
        assert_eq!(bundle["local_storage"]["lost-board.state.v1"], "{}");
        assert!(bundle["lyrics"]["translations"].is_object());
        assert!(bundle["lyrics"]["cache"].is_object());
    }

    #[test]
    fn backup_filename_never_overwrites() {
        let dir = std::env::temp_dir().join(format!("lb-backup-unique-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("lost-board-backup-x.json"), "{}").unwrap();
        let path = unique_backup_path(&dir, "lost-board-backup-x.json");
        assert_eq!(
            path.file_name().unwrap().to_string_lossy(),
            "lost-board-backup-x-1.json"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn backup_prune_keeps_newest_thirty() {
        let dir = std::env::temp_dir().join(format!("lb-backup-prune-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        for i in 0..35 {
            let name = format!("lost-board-backup-2026-01-01_00-00-{i:02}.json");
            fs::write(dir.join(name), "{}").unwrap();
        }
        fs::write(dir.join("unrelated.txt"), "keep").unwrap();
        prune_backups(&dir);
        let remaining = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("lost-board-backup-"))
            .count();
        assert_eq!(remaining, 30);
        assert!(dir.join("lost-board-backup-2026-01-01_00-00-34.json").exists());
        assert!(!dir.join("lost-board-backup-2026-01-01_00-00-00.json").exists());
        assert!(dir.join("unrelated.txt").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sm2_new_card_expands_intervals() {
        let now = 1_000_000u64;
        let e1 = sm2_next(SrsEntry::default(), 4, now);
        assert_eq!(e1.reps, 1);
        assert_eq!(e1.ivl, 1);
        assert_eq!(e1.due, now + 86_400);

        let e2 = sm2_next(e1, 4, now);
        assert_eq!(e2.reps, 2);
        assert_eq!(e2.ivl, 6);

        let e3 = sm2_next(e2, 4, now);
        assert!(e3.ivl > 6, "interval must expand past 6 days, got {}", e3.ivl);
        assert!(e3.due > now);
    }

    #[test]
    fn sm2_fail_relearns_soon_and_lowers_ease() {
        let now = 1_000_000u64;
        let seed = SrsEntry { reps: 3, ivl: 30, ease: 2.5, due: now, lapses: 0 };
        let e = sm2_next(seed, 2, now);
        assert_eq!(e.reps, 0);
        assert_eq!(e.ivl, 15, "fail keeps half the previous interval");
        assert_eq!(e.lapses, 1);
        assert_eq!(e.due, now + 600);
        assert!(e.ease < 2.5);
    }

    #[test]
    fn sm2_fail_cannot_stay_mature_and_recovers_half_interval() {
        let now = 1_000_000u64;
        let seed = SrsEntry { reps: 4, ivl: 60, ease: 2.5, due: now, lapses: 0 };
        let failed = sm2_next(seed, 2, now);
        assert_eq!(failed.ivl, MATURE_DAYS - 1);
        assert!(matches!(mastery_of(Some(&failed)), Mastery::Relearning));

        let recovered = sm2_next(failed, 4, now);
        assert_eq!(recovered.reps, 1);
        assert_eq!(recovered.ivl, MATURE_DAYS - 1, "first pass preserves the lapse interval");
        assert!(matches!(mastery_of(Some(&recovered)), Mastery::Strong));

        let second = sm2_next(recovered, 4, now);
        assert_eq!(second.reps, 2);
        assert_eq!(second.ivl, MATURE_DAYS - 1, "second pass never shortens below the lapse interval");
    }

    #[test]
    fn sm2_interval_is_capped() {
        let now = 1_000_000u64;
        let seed = SrsEntry { reps: 10, ivl: 700, ease: 3.0, due: now, lapses: 0 };
        let e = sm2_next(seed, 5, now);
        assert!(e.ivl <= 730, "interval must be capped, got {}", e.ivl);
    }

    #[test]
    fn preserves_rust_vocab_keys_on_save() {
        // Main-window payload lacks srs/srsEnabled; the on-disk file has them.
        let payload = r#"{"columns":12,"compartments":[],"vocab":{"enabled":true,"everyMin":30}}"#;
        let existing = r#"{"columns":12,"compartments":[],"vocab":{"srs":{"a":{"due":5,"ivl":1,"ease":2.5,"reps":1,"lapses":0}},"srsEnabled":true,"snoozeUntil":99,"hidden":{"a":{"id":"a","en":"x","es":"","de":"","cats":[],"hidden_at":1}}}}"#;
        let merged = preserve_rust_vocab_keys(payload, existing);
        let v: serde_json::Value = serde_json::from_str(&merged).unwrap();
        assert_eq!(v["vocab"]["srs"]["a"]["due"].as_u64(), Some(5));
        assert_eq!(v["vocab"]["srsEnabled"].as_bool(), Some(true));
        assert_eq!(v["vocab"]["snoozeUntil"].as_u64(), Some(99));
        assert_eq!(v["vocab"]["hidden"]["a"]["id"].as_str(), Some("a"));
        assert_eq!(v["vocab"]["enabled"].as_bool(), Some(true)); // payload's own key kept
        assert_eq!(v["vocab"]["everyMin"].as_u64(), Some(30));
    }

    #[test]
    fn preserve_is_safe_without_existing_or_valid_json() {
        let payload = r#"{"columns":12,"compartments":[]}"#;
        // No on-disk file at all.
        let merged = preserve_rust_vocab_keys(payload, "");
        let v: serde_json::Value = serde_json::from_str(&merged).unwrap();
        assert!(v["vocab"].is_null(), "no vocab added when there was none");
        // Garbage existing content must fail open, not corrupt.
        assert_eq!(preserve_rust_vocab_keys(payload, "not json"), payload);
    }

    #[test]
    fn mastery_buckets_follow_interval_and_reps() {
        assert!(matches!(mastery_of(None), Mastery::New));
        let relearning = SrsEntry { reps: 0, ivl: 0, ..Default::default() };
        assert!(matches!(mastery_of(Some(&relearning)), Mastery::Relearning));
        let learning = SrsEntry { reps: 1, ivl: 1, ..Default::default() };
        assert!(matches!(mastery_of(Some(&learning)), Mastery::Learning));
        let young = SrsEntry { reps: 3, ivl: 6, ..Default::default() };
        assert!(matches!(mastery_of(Some(&young)), Mastery::Young));
        let strong = SrsEntry { reps: 4, ivl: STRONG_DAYS, ..Default::default() };
        assert!(matches!(mastery_of(Some(&strong)), Mastery::Strong));
        let mature = SrsEntry { reps: 4, ivl: MATURE_DAYS, ..Default::default() };
        assert!(matches!(mastery_of(Some(&mature)), Mastery::Mature));
        // A just-failed card is Relearning even if it had lapsed far.
        let relapsed = SrsEntry { reps: 0, ivl: MATURE_DAYS - 1, lapses: 4, ..Default::default() };
        assert!(matches!(mastery_of(Some(&relapsed)), Mastery::Relearning));
    }

    #[test]
    fn uncategorized_cards_get_a_synthetic_bucket() {
        let mut c = VocabCard {
            id: "a".into(),
            en: "a".into(),
            es: String::new(),
            de: String::new(),
            cats: vec!["Food".into()],
        };
        assert_eq!(card_categories(&c), vec!["Food"]);
        c.cats.clear();
        assert_eq!(card_categories(&c), vec![UNCATEGORIZED]);
    }

    fn tcard(id: &str) -> VocabCard {
        VocabCard {
            id: id.into(),
            en: id.into(),
            es: String::new(),
            de: String::new(),
            cats: vec!["x".into()],
        }
    }

    #[test]
    fn due_batch_caps_and_only_returns_due_cards() {
        let a = tcard("a");
        let b = tcard("b");
        let c = tcard("c");
        let matching = vec![&a, &b, &c];
        let mut typed = std::collections::HashMap::new();
        typed.insert("a".to_string(), SrsEntry { due: 100, ..Default::default() });
        typed.insert("b".to_string(), SrsEntry { due: 100, ..Default::default() });
        typed.insert("c".to_string(), SrsEntry { due: 10_000, ..Default::default() }); // not due
        let out = pick_due_batch(&matching, &typed, 200, 5, false);
        assert_eq!(out.len(), 2, "only due cards are returned");
        assert!(out.iter().all(|d| d.due));
        assert_eq!(pick_due_batch(&matching, &typed, 200, 1, false).len(), 1, "cap respected");
    }

    #[test]
    fn due_batch_falls_back_to_exposure_card() {
        let a = tcard("a");
        let matching = vec![&a];
        let mut typed = std::collections::HashMap::new();
        typed.insert("a".to_string(), SrsEntry { due: 10_000, ..Default::default() });
        let out = pick_due_batch(&matching, &typed, 200, 0, false);
        assert_eq!(out.len(), 1);
        assert!(!out[0].due, "exposure card must not be graded");
    }

    #[test]
    fn due_card_carries_stage_and_interval_progress() {
        let a = tcard("a");
        let entry = SrsEntry { reps: 3, ivl: 6, lapses: 1, ..Default::default() };
        let due = due_card(&a, true, Some(&entry));
        assert_eq!(due.stage, "young");
        assert_eq!(due.interval_days, 6);
        assert_eq!(due.reps, 3);
        assert_eq!(due.lapses, 1);
        assert!(due.due);

        let exposure = due_card(&a, false, None);
        assert_eq!(exposure.stage, "new");
        assert_eq!(exposure.interval_days, 0);
        assert!(!exposure.due);
    }

    #[test]
    fn review_state_reports_the_post_review_level() {
        let now = 1_000_000u64;
        let learned = sm2_next(SrsEntry::default(), 4, now);
        let state = review_state(&learned);
        assert_eq!(state.stage, "learning");
        assert_eq!(state.interval_days, 1);
        assert_eq!(state.due, now + 86_400);
        assert_eq!(state.reps, 1);

        let seed = SrsEntry { reps: 3, ivl: 30, ease: 2.5, due: now, lapses: 0 };
        let failed = sm2_next(seed, 2, now);
        let state = review_state(&failed);
        assert_eq!(state.stage, "relearning");
        assert_eq!(state.interval_days, 15);
        assert_eq!(state.lapses, 1);
        assert_eq!(state.due, now + 600);
    }

    #[test]
    fn due_batch_prefers_struggling_first() {
        let a = tcard("a");
        let b = tcard("b");
        let c = tcard("c");
        let matching = vec![&a, &b, &c];
        let mut typed = std::collections::HashMap::new();
        typed.insert("a".to_string(), SrsEntry { due: 100, ..Default::default() });
        typed.insert("b".to_string(), SrsEntry { due: 100, ..Default::default() });
        typed.insert(
            "c".to_string(),
            SrsEntry { due: 100, lapses: STRUGGLE_LAPSES, ..Default::default() },
        );
        // With cap 1 + struggling-first, the leech must always be the one picked.
        for _ in 0..25 {
            assert_eq!(pick_due_batch(&matching, &typed, 200, 1, true)[0].card.id, "c");
        }
    }

    #[test]
    fn practice_pool_is_not_due_and_struggling() {
        let a = tcard("a"); // not due + struggling -> include
        let b = tcard("b"); // due + struggling -> exclude (graded as a normal review)
        let c = tcard("c"); // not due, not struggling -> exclude
        let matching = vec![&a, &b, &c];
        let mut typed = std::collections::HashMap::new();
        typed.insert(
            "a".to_string(),
            SrsEntry { due: 10_000, lapses: STRUGGLE_LAPSES, ..Default::default() },
        );
        typed.insert(
            "b".to_string(),
            SrsEntry { due: 100, lapses: STRUGGLE_LAPSES, ..Default::default() },
        );
        typed.insert("c".to_string(), SrsEntry { due: 10_000, ..Default::default() });
        let ids: Vec<String> = pick_practice_batch(&matching, &typed, 200, 0)
            .into_iter()
            .map(|c| c.id.clone())
            .collect();
        assert_eq!(ids, vec!["a".to_string()]);
    }

    #[test]
    fn pos_filter_logic() {
        // empty filter = everything
        assert!(pos_passes(&[], Some("verb")));
        assert!(pos_passes(&[], None));
        // selected POS matches
        assert!(pos_passes(&["verb".to_string()], Some("verb")));
        assert!(pos_passes(&["noun".to_string(), "verb".to_string()], Some("verb")));
        // mismatch or unknown POS excluded when a filter is set
        assert!(!pos_passes(&["noun".to_string()], Some("verb")));
        assert!(!pos_passes(&["verb".to_string()], None));
    }

    #[test]
    fn cover_palette_prefers_vivid_colour() {
        let mut px: Vec<(u8, u8, u8)> = Vec::new();
        for _ in 0..80 {
            px.push((200, 20, 20)); // dominant, vivid red
        }
        for _ in 0..20 {
            px.push((128, 128, 128)); // minor, greyscale
        }
        let (accent, _secondary) = pick_palette(px.into_iter());
        assert_eq!(accent, (200, 20, 20));
    }

    #[test]
    fn lrc_parsing_handles_timestamps_offsets_and_metadata() {
        let lrc = "[ar:Artist]\n[ti:Title]\n[00:01.50]First line\n[00:05.00][00:09.20]Repeated\n";
        let lines = parse_lrc(lrc);
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].t_ms, 1500);
        assert_eq!(lines[0].text, "First line");
        assert_eq!(lines[1].t_ms, 5000);
        assert_eq!(lines[1].text, "Repeated");
        assert_eq!(lines[2].t_ms, 9200);

        // [offset:] shifts every timestamp (positive ms).
        let shifted = parse_lrc("[offset:500]\n[00:02.00]Shift");
        assert_eq!(shifted.len(), 1);
        assert_eq!(shifted[0].t_ms, 2500);

        // Metadata-only lines are dropped; timestamped blank lines are kept so
        // the player can render the original designed instrumental break.
        let blank = parse_lrc("[ar:Only]\n[00:03.00]\n");
        assert_eq!(blank.len(), 1);
        assert!(blank[0].text.is_empty());
        // 1- and 3-digit fractions.
        assert_eq!(parse_lrc("[00:01.5]a")[0].t_ms, 1500);
        assert_eq!(parse_lrc("[00:01.123]a")[0].t_ms, 1123);

        // Bilingual lines (`original^translation`) split into text + alt.
        let bilingual = parse_lrc("[00:01.00]Hola^Hello\n[00:02.00]Mundo");
        assert_eq!(bilingual[0].text, "Hola");
        assert_eq!(bilingual[0].alt.as_deref(), Some("Hello"));
        assert_eq!(bilingual[1].text, "Mundo");
        assert_eq!(bilingual[1].alt, None);
    }

    #[test]
    fn lrc_parsing_reads_enhanced_word_timings() {
        let lines = parse_lrc("[00:01.00]<00:01.00>Hello <00:01.40>world\n");
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].text, "Hello world");
        let words = lines[0].words.as_ref().unwrap();
        assert_eq!(words.len(), 2);
        assert_eq!(words[0].t_ms, 1000);
        assert_eq!(words[0].text, "Hello");
        assert_eq!(words[1].t_ms, 1400);
        assert_eq!(words[1].text, "world");
    }

    #[test]
    fn enhanced_lrc_preserves_cjk_spacing_and_applies_offset() {
        let lines = parse_lrc("[offset:500]\n[00:01.00]<00:01.00>こん<00:01.40>にちは\n");
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].t_ms, 1500);
        assert_eq!(lines[0].text, "こんにちは");
        let words = lines[0].words.as_ref().unwrap();
        assert_eq!(words.len(), 2);
        assert_eq!(words[0].t_ms, 1500);
        assert_eq!(words[1].t_ms, 1900);
        assert_eq!(words[0].text, "こん");
        assert_eq!(words[1].text, "にちは");
    }

    #[test]
    fn enhanced_lrc_keeps_mid_word_text_but_does_not_invent_spaces() {
        let lines = parse_lrc("[00:01.00]mid-<00:01.20>ocean\n");
        assert_eq!(lines[0].text, "mid-ocean");
        assert!(lines[0].words.is_some());
    }

    #[test]
    fn absurd_lrc_timestamps_do_not_overflow() {
        assert!(parse_time_tag("999999999999999:00").is_none());
        assert_eq!(shift_time(0, -5_000), 0);
        assert_eq!(shift_time(1_000, 250), 1_250);
    }

    #[test]
    fn local_lyrics_identity_ignores_duration_and_album_jitter() {
        let a = local_lyrics_key("Song", "Artist");
        let b = local_lyrics_key(" Song ", " Artist ");
        assert_eq!(a, b);
        assert!(!a.contains("Album"));
        assert_eq!(
            local_lyrics_album_key("Song", "Artist", "Album"),
            "local\u{1f}Song\u{1f}Artist\u{1f}Album"
        );
        assert_ne!(a, lyrics_key("Song", "Artist", "Album", 200_000));
    }

    #[test]
    fn local_lrc_removal_captures_every_legacy_key() {
        let mk = |text: &str| LyricsResult {
            synced: vec![LyricsLine {
                t_ms: 0,
                text: text.into(),
                alt: None,
                words: None,
            }],
            plain: String::new(),
            instrumental: false,
            source: "local-lrc".into(),
        };
        let mut map = std::collections::HashMap::new();
        map.insert(local_lyrics_key("Song", "Artist"), mk("new"));
        map.insert(local_lyrics_album_key("Song", "Artist", "Album"), mk("album"));
        map.insert(lyrics_key("Song", "Artist", "Album", 200_000), mk("legacy"));
        map.insert(lyrics_key("Other", "Artist", "Album", 100_000), mk("other"));
        let removed = remove_local_lyrics_entries(&mut map, "Song", "Artist", "Album");
        assert_eq!(removed.len(), 3);
        assert!(map.contains_key(&lyrics_key("Other", "Artist", "Album", 100_000)));
        // A failed persistence write restores the exact prior map.
        for (k, v) in removed {
            map.insert(k, v);
        }
        assert_eq!(map.len(), 4);
        assert_eq!(
            map.get(&local_lyrics_key("Song", "Artist")).unwrap().synced[0].text,
            "new"
        );
    }

    #[test]
    fn lrc_import_decodes_utf8_utf16_and_legacy_bytes() {
        assert_eq!(decode_lrc_bytes(b"plain lyric"), "plain lyric");
        let mut utf16 = vec![0xFF, 0xFE];
        for unit in "こんにちは".encode_utf16() {
            utf16.extend_from_slice(&unit.to_le_bytes());
        }
        assert_eq!(decode_lrc_bytes(&utf16), "こんにちは");
        // Non-UTF-8 legacy input must not reject the import outright.
        assert!(!decode_lrc_bytes(&[0x81, 0x60, 0x82, 0xA0]).is_empty());
    }

    #[test]
    fn lrc_without_word_tags_keeps_words_none() {
        let lines = parse_lrc("[00:01.00]plain line");
        assert!(lines[0].words.is_none());
        assert_eq!(lines[0].text, "plain line");
    }

    #[test]
    fn lyricsfile_yaml_reads_word_timings() {
        let yaml = "lines:\n  - text: Hello world\n    start_ms: 1000\n    words:\n      - text: Hello\n        start_ms: 1000\n      - text: world\n        start_ms: 1400\n";
        let lines = parse_lyricsfile(yaml);
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].text, "Hello world");
        let words = lines[0].words.as_ref().unwrap();
        assert_eq!(words[0].t_ms, 1000);
        assert_eq!(words[1].t_ms, 1400);
    }


    #[test]
    fn lyricsfile_word_timings_need_most_lines_timed() {
        // Only one of three lines word-timed: fall back to the regular synced LRC.
        let sparse = serde_json::json!({
            "syncedLyrics": "[00:00.00]first\n[00:01.00]second",
            "plainLyrics": "",
            "lyricsfile": "lines:\n  - text: first\n    start_ms: 0\n    words:\n      - text: first\n        start_ms: 0\n  - text: second\n    start_ms: 1000\n  - text: third\n    start_ms: 2000\n"
        });
        let (sparse, _) = parse_lrclib_record(&sparse, "lrclib").unwrap();
        assert_eq!(sparse.synced.len(), 2);
        assert!(sparse.synced.iter().all(|l| l.words.is_none()));

        // All lines word-timed: use the lyricsfile timings.
        let full = serde_json::json!({
            "syncedLyrics": "[00:00.00]first\n[00:01.00]second",
            "plainLyrics": "",
            "lyricsfile": "lines:\n  - text: first\n    start_ms: 0\n    words:\n      - text: first\n        start_ms: 0\n  - text: second\n    start_ms: 1000\n    words:\n      - text: second\n        start_ms: 1000\n"
        });
        let (full, _) = parse_lrclib_record(&full, "lrclib").unwrap();
        assert!(full.synced.iter().all(|l| l.words.as_ref().map(|w| !w.is_empty()).unwrap_or(false)));
    }

    #[test]
    fn lyricsfile_joins_hyphenated_word_pieces() {
        let yaml = "lines:\n  - text: Jump ship in mid-ocean\n    start_ms: 0\n    words:\n      - text: 'Jump '\n        start_ms: 0\n      - text: 'ship '\n        start_ms: 100\n      - text: 'in '\n        start_ms: 200\n      - text: mid-\n        start_ms: 300\n      - text: ocean\n        start_ms: 400\n";
        let lines = parse_lyricsfile(yaml);
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].text, "Jump ship in mid-ocean");
        let words = lines[0].words.as_ref().unwrap();
        assert_eq!(words.len(), 4);
        assert_eq!(words[3].text, "mid-ocean");
        assert_eq!(words[3].t_ms, 300);
    }

    #[test]
    fn clean_title_strips_qualifiers() {
        assert_eq!(clean_title("Song (feat. Someone) [Remastered]"), "Song");
        assert_eq!(clean_title("A (Live) B"), "A B");
        assert_eq!(clean_title("Plain Title"), "Plain Title");
        assert_eq!(clean_title("Song - Remastered 2011"), "Song");
        assert_eq!(clean_title("(Intro)"), "");
    }

    #[test]
    fn main_artist_name_handles_unicode_and_ascii_markers() {
        // Lowercasing can change byte lengths (ẞ → ß, İ → i̇); slicing the
        // original at a lowercased byte index used to split a char and panic.
        assert_eq!(main_artist_name("ẞ&"), "ẞ&");
        assert_eq!(main_artist_name("İrem & Guest"), "İrem & Guest");
        assert_eq!(main_artist_name("İİ&İ周"), "İİ&İ周");
        assert_eq!(main_artist_name("Above & Beyond"), "Above & Beyond");
        assert_eq!(main_artist_name("R&B"), "R&B");
        assert_eq!(main_artist_name("A feat. B"), "A");
        assert_eq!(main_artist_name("Plain Artist"), "Plain Artist");
    }

    #[test]
    fn detects_common_lyric_languages() {
        assert_eq!(lang_code(whatlang::detect("Hello, how are you today? I like music and the sun.").unwrap().lang()), "en");
        assert_eq!(lang_code(whatlang::detect("Hola, ¿cómo estás? Me gusta la música y el sol.").unwrap().lang()), "es");
        assert_eq!(lang_code(whatlang::detect("Hallo, wie geht es dir? Ich mag Musik und die Sonne.").unwrap().lang()), "de");
    }

    #[test]
    fn translation_import_merges_without_overwriting() {
        let mut cache = std::collections::HashMap::new();
        cache.insert(
            "a".to_string(),
            TranslationEntry { provider: "opencode".into(), translations: std::collections::HashMap::new(), ..Default::default() },
        );
        let mut imported = std::collections::HashMap::new();
        imported.insert(
            "a".to_string(),
            TranslationEntry { provider: "deepl".into(), translations: std::collections::HashMap::new(), ..Default::default() },
        );
        imported.insert(
            "b".to_string(),
            TranslationEntry { provider: "deepl".into(), translations: std::collections::HashMap::new(), ..Default::default() },
        );
        let added = merge_translations(&mut cache, imported);
        assert_eq!(added, 1, "only the new key is added");
        assert_eq!(cache.get("a").unwrap().provider, "opencode", "existing entry kept");
        assert!(cache.contains_key("b"));
    }

    #[test]
    fn lyric_cards_pick_prompt_and_targets() {
        let mut tr = std::collections::HashMap::new();
        tr.insert("es".to_string(), vec!["No me creas".to_string()]);
        tr.insert("de".to_string(), vec!["Glaub mir nicht".to_string()]);
        assert_eq!(
            make_lyric_card("en", "Don't believe me", &tr, 1, 0, "es"),
            Some(("Don't believe me".into(), "No me creas".into(), String::new()))
        );
        assert_eq!(
            make_lyric_card("en", "Don't believe me", &tr, 1, 0, "both"),
            Some(("Don't believe me".into(), "No me creas".into(), "Glaub mir nicht".into()))
        );

        // Spanish source: an English prompt is used so the answer is not leaked.
        let mut es_source = std::collections::HashMap::new();
        es_source.insert("en".to_string(), vec!["Don't believe me".to_string()]);
        es_source.insert("de".to_string(), vec!["Glaub mir nicht".to_string()]);
        assert_eq!(
            make_lyric_card("es", "No me creas", &es_source, 1, 0, "es"),
            Some(("Don't believe me".into(), "No me creas".into(), String::new()))
        );
        assert_eq!(
            make_lyric_card("es", "No me creas", &es_source, 1, 0, "both"),
            Some(("Don't believe me".into(), "No me creas".into(), "Glaub mir nicht".into()))
        );
        assert_eq!(make_lyric_card("en", "Hello world", &es_source, 1, 0, "both"), None);
    }

    #[test]
    fn lyric_plain_lines_strip_bilingual_alt() {
        assert_eq!(
            parse_plain_lines("A^B\r\nC^D\n\n"),
            vec!["A".to_string(), "C".to_string()]
        );
    }

    #[test]
    fn lyric_cards_skip_junk_and_duplicates() {
        let lines = vec![
            "Hello there".to_string(),
            "Oh".to_string(),
            "[Music]".to_string(),
        ];
        let hash = sha256_hex(lines.join("\n").as_bytes());
        let mut sets = std::collections::HashMap::new();
        sets.insert(hash.clone(), lines);
        let mut translations = std::collections::HashMap::new();
        translations.insert(
            "es".to_string(),
            vec!["Hola".to_string(), "Oh".to_string(), "Musica".to_string()],
        );
        let mut entries = std::collections::HashMap::new();
        entries.insert(
            format!("{hash}|en|es"),
            TranslationEntry { provider: "test".into(), translations, ..Default::default() },
        );
        let cards = collect_lyric_cards(&sets, &entries, "es");
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].en, "Hello there");
        assert_eq!(cards[0].es, "Hola");
        assert_eq!(cards[0].cats, vec![LYRICS_CATEGORY.to_string()]);
    }

    #[test]
    fn lyric_cards_use_stored_source_lines() {
        let mut translations = std::collections::HashMap::new();
        translations.insert("es".to_string(), vec!["Hola".to_string()]);
        let mut entries = std::collections::HashMap::new();
        entries.insert(
            "deadbeef|en|es".to_string(),
            TranslationEntry {
                provider: "test".into(),
                translations,
                source_lines: vec!["Hello there".to_string()],
            },
        );
        // No lyrics-cache source set: the entry is self-contained.
        let sets = std::collections::HashMap::new();
        let cards = collect_lyric_cards(&sets, &entries, "es");
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].en, "Hello there");
        assert_eq!(cards[0].es, "Hola");
    }

    #[test]
    fn drill_position_uses_configured_height() {
        let (x, y) = drill_position("bottom-right", 0.0, 0.0, 1000.0, 800.0, 560.0);
        assert_eq!(x, 564.0);
        assert_eq!(y, 224.0);

        let (x, y) = drill_position("top-left", 0.0, 0.0, 1000.0, 800.0, 360.0);
        assert_eq!(x, 16.0);
        assert_eq!(y, 16.0);
    }

    #[test]
    fn google_font_family_is_validated_and_normalized() {
        assert_eq!(google_font_family("  Inter  ").unwrap(), "Inter");
        assert_eq!(
            google_font_family("Be   Vietnam Pro").unwrap(),
            "Be Vietnam Pro"
        );
        assert!(google_font_family("").is_err());
        assert!(google_font_family("Inter; drop table").is_err());
    }

    #[test]
    fn google_font_css_urls_are_extracted_once() {
        let css = r#"
@font-face { src: url(https://fonts.gstatic.com/s/inter/a.woff2) format('woff2'); }
@font-face { src: url("https://fonts.gstatic.com/s/inter/b.woff2") format('woff2'); }
@font-face { src: url(https://example.com/c.woff2); }
@font-face { src: url(https://fonts.gstatic.com/s/inter/a.woff2); }
"#;
        assert_eq!(
            extract_css_urls(css),
            vec![
                "https://fonts.gstatic.com/s/inter/a.woff2".to_string(),
                "https://fonts.gstatic.com/s/inter/b.woff2".to_string(),
            ]
        );
    }

    #[test]
    fn google_font_mime_matches_the_downloaded_file() {
        assert_eq!(
            font_mime_for_url("https://fonts.gstatic.com/s/inter/a.woff2"),
            "font/woff2"
        );
        assert_eq!(
            font_mime_for_url("https://fonts.gstatic.com/s/inter/a.woff?v=1"),
            "font/woff"
        );
        assert_eq!(
            font_mime_for_url("https://fonts.gstatic.com/s/inter/a.ttf"),
            "font/ttf"
        );
        assert_eq!(
            font_mime_for_url("https://fonts.gstatic.com/s/inter/a.otf"),
            "font/otf"
        );
    }
}
