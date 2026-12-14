//! Windows System Media Transport Controls (SMTC) bridge.
//!
//! Lets LyricalCinema follow whatever player Windows exposes (Spotify, VLC,
//! browsers, Media Player, …) rather than only Spotify. Metadata, timeline,
//! artwork and playback state are read through the WinRT SMTC session manager;
//! nothing is sent anywhere.

use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::sync::{Mutex as StdMutex, OnceLock};

use crate::CoverPalette;

#[derive(Serialize, Clone, Default)]
pub struct MediaSession {
    pub id: String,
    pub app_id: String,
    pub title: String,
    pub artist: String,
    pub playing: bool,
}

#[derive(Serialize, Clone, Default)]
pub struct MediaInfo {
    pub session_id: String,
    pub app_id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: i64,
    pub position_ms: i64,
    pub playing: bool,
    /// data: URI for the session thumbnail, when the player provides one.
    pub art: Option<String>,
    /// Cache key for `art`; echoed back so polls can skip re-sending it.
    #[serde(default)]
    pub art_key: String,
    pub accent: Option<String>,
    pub secondary: Option<String>,
}

/// Downscale player/iTunes artwork before it crosses the IPC boundary. Keeping
/// the original multi-megabyte JPEG and letting the WebView decode it made the
/// renderer/GPU image caches grow with every listened track, while the UI only
/// ever paints a 54-128px cover and a 64px blurred background.
fn small_art_data(bytes: &[u8]) -> Option<(String, Option<CoverPalette>)> {
    let img = crate::decode_cover_image(bytes).ok()?;
    let small = img.resize(256, 256, image::imageops::FilterType::Triangle);
    let mut out = Vec::new();
    small
        .write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Jpeg)
        .ok()?;
    let palette = crate::palette_from_image_bytes(&out).ok();
    let uri = format!(
        "data:image/jpeg;base64,{}",
        base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &out)
    );
    Some((uri, palette))
}

#[cfg(test)]
mod art_tests {
    use super::*;

    #[test]
    fn artwork_is_downscaled_before_ipc() {
        let img = image::RgbImage::from_pixel(800, 800, image::Rgb([190, 100, 55]));
        let mut png = Vec::new();
        image::DynamicImage::ImageRgb8(img)
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let (uri, palette) = small_art_data(&png).expect("tiny jpeg data uri");
        assert!(uri.starts_with("data:image/jpeg;base64,"));
        assert!(uri.len() < 150_000, "art should stay small, got {} bytes", uri.len());
        let raw = base64::Engine::decode(
            &base64::engine::general_purpose::STANDARD,
            uri.trim_start_matches("data:image/jpeg;base64,"),
        )
        .unwrap();
        let decoded = image::load_from_memory(&raw).unwrap();
        assert!(decoded.width() <= 256 && decoded.height() <= 256);
        assert!(palette.is_some());
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use windows_future::AsyncStatus;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession,
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };
    use windows::Storage::Streams::DataReader;
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

    /// Balances a successful `CoInitializeEx` on this (possibly pooled) thread.
    struct ComInit(bool);

    impl Drop for ComInit {
        fn drop(&mut self) {
            if self.0 {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    fn wait<T: windows::core::RuntimeType>(
        op: windows_future::IAsyncOperation<T>,
    ) -> windows::core::Result<T> {
        // Poll Status so permanent failures return immediately instead of
        // masquerading as a 600 ms timeout.
        for _ in 0..120 {
            match op.Status() {
                Ok(AsyncStatus::Completed) => return op.GetResults(),
                Ok(AsyncStatus::Canceled) => {
                    return Err(windows::core::Error::from_hresult(
                        windows::core::HRESULT(0x8000_4004u32 as i32),
                    ))
                }
                Ok(AsyncStatus::Error) => {
                    let hr = op
                        .ErrorCode()
                        .unwrap_or(windows::core::HRESULT(0x8000_4005u32 as i32));
                    return Err(windows::core::Error::from_hresult(hr));
                }
                Ok(_) => {}
                Err(e) => return Err(e),
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        Err(windows::core::Error::from_hresult(windows::core::HRESULT(
            0x8000_4005u32 as i32,
        )))
    }

    const MAX_ART_BYTES: u64 = 4 * 1024 * 1024;
    /// Artwork data URIs are megabytes each; keep the in-process cache bounded.
    const MAX_ART_CACHE: usize = 8;

    /// WinRT calls need a COM apartment on the calling thread. Tauri executes
    /// sync commands on a pool thread, so initialise MTA per call and balance
    /// it with `CoUninitialize`; a changed-mode result means the pooled thread
    /// is not usable for these calls.
    fn ensure_com() -> Result<ComInit, String> {
        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            if hr.is_ok() {
                Ok(ComInit(true))
            } else {
                Err(format!("COM apartment unavailable: {hr}"))
            }
        }
    }

    struct CachedArt {
        uri: String,
        palette: Option<CoverPalette>,
    }

    fn art_cache() -> &'static StdMutex<HashMap<String, CachedArt>> {
        static CACHE: OnceLock<StdMutex<HashMap<String, CachedArt>>> = OnceLock::new();
        CACHE.get_or_init(|| StdMutex::new(HashMap::new()))
    }

    fn cache_art(cache_key: &str, uri: String, palette: Option<CoverPalette>) {
        let mut cache = art_cache().lock().unwrap();
        if cache.len() >= MAX_ART_CACHE {
            cache.clear();
        }
        cache.insert(cache_key.to_string(), CachedArt { uri, palette });
    }

    /// Cache every no-artwork path so a player with a missing/zero/unreadable
    /// thumbnail cannot trigger the full WinRT thumbnail pipeline every poll.
    fn no_art(cache_key: &str) -> (Option<String>, Option<String>, Option<String>) {
        cache_art(cache_key, String::new(), None);
        (None, None, None)
    }

    fn hstring(value: windows::core::Result<windows::core::HSTRING>) -> String {
        value.map(|s| s.to_string()).unwrap_or_default()
    }

    fn ms(ts: windows::Foundation::TimeSpan) -> i64 {
        ts.Duration / 10_000
    }

    fn read_thumbnail(
        props: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties,
        cache_key: &str,
    ) -> (Option<String>, Option<String>, Option<String>) {
        if let Some(hit) = art_cache().lock().unwrap().get(cache_key) {
            if hit.uri.is_empty() {
                return (None, None, None);
            }
            return (
                Some(hit.uri.clone()),
                hit.palette.as_ref().map(|p| p.accent.clone()),
                hit.palette.as_ref().map(|p| p.secondary.clone()),
            );
        }
        let Ok(thumb) = props.Thumbnail() else {
            return no_art(cache_key);
        };
        let Ok(stream) = thumb
            .OpenReadAsync()
            .map_err(|_| ())
            .and_then(|op| wait(op).map_err(|_| ()))
        else {
            return no_art(cache_key);
        };
        let size = stream.Size().unwrap_or(0).min(MAX_ART_BYTES);
        if size == 0 {
            return no_art(cache_key);
        }
        let Ok(input) = stream.GetInputStreamAt(0) else {
            return no_art(cache_key);
        };
        let Ok(reader) = DataReader::CreateDataReader(&input) else {
            return no_art(cache_key);
        };
        if reader
            .LoadAsync(size as u32)
            .map_err(|_| ())
            .and_then(|op| wait(op).map_err(|_| ()))
            .is_err()
        {
            return no_art(cache_key);
        }
        let mut bytes = vec![0u8; size as usize];
        if reader.ReadBytes(&mut bytes).is_err() {
            return no_art(cache_key);
        }
        let Some((uri, palette)) = small_art_data(&bytes) else {
            return no_art(cache_key);
        };
        cache_art(cache_key, uri.clone(), palette.clone());
        (
            Some(uri),
            palette.as_ref().map(|p| p.accent.clone()),
            palette.as_ref().map(|p| p.secondary.clone()),
        )
    }

    pub fn now_playing(
        session_id: Option<String>,
        known_art_key: Option<String>,
    ) -> Result<MediaInfo, String> {
        let _com = ensure_com()?;
        let op = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .map_err(|e| format!("SMTC manager: {e}"))?;
        let manager = wait(op).map_err(|e| format!("SMTC manager: {e}"))?;

        let mut chosen: Option<GlobalSystemMediaTransportControlsSession> = None;
        let sessions = match manager.GetSessions() {
            Ok(list) => list,
            Err(e) => return Err(format!("SMTC sessions: {e}")),
        };
        let count = sessions.Size().unwrap_or(0);
        for i in 0..count {
            let Ok(s) = sessions.GetAt(i) else { continue };
            let app_id = hstring(s.SourceAppUserModelId());
            if let Some(want) = session_id.as_deref() {
                if app_id == want {
                    chosen = Some(s);
                    break;
                }
            }
        }
        if chosen.is_none() {
            if let Ok(current) = manager.GetCurrentSession() {
                chosen = Some(current);
            }
        }
        if chosen.is_none() {
            for i in 0..count {
                let Ok(s) = sessions.GetAt(i) else { continue };
                if let Ok(info) = s.GetPlaybackInfo() {
                    if info
                        .PlaybackStatus()
                        .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
                        .unwrap_or(false)
                    {
                        chosen = Some(s);
                        break;
                    }
                }
            }
            if chosen.is_none() && count > 0 {
                chosen = sessions.GetAt(0).ok();
            }
        }

        let Some(session) = chosen else {
            return Ok(MediaInfo::default());
        };
        let app_id = hstring(session.SourceAppUserModelId());
        let props = wait(
            session
                .TryGetMediaPropertiesAsync()
                .map_err(|e| format!("SMTC properties: {e}"))?,
        )
        .map_err(|e| format!("SMTC properties: {e}"))?;
        let title = hstring(props.Title());
        let artist = hstring(props.Artist());
        let album = hstring(props.AlbumTitle());
        if title.trim().is_empty() && artist.trim().is_empty() {
            return Ok(MediaInfo {
                session_id: app_id.clone(),
                app_id,
                ..Default::default()
            });
        }

        let playback = session.GetPlaybackInfo().ok();
        let playing = playback
            .as_ref()
            .and_then(|p| p.PlaybackStatus().ok())
            .map(|s| s == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
            .unwrap_or(false);
        let (duration_ms, position_ms) = session
            .GetTimelineProperties()
            .map(|t| (ms(t.EndTime().unwrap_or_default()), ms(t.Position().unwrap_or_default())))
            .unwrap_or((0, 0));

        let cache_key = format!("{app_id}|{title}|{artist}|{album}");
        // The webview keeps the last artwork; only send it when the key changes
        // (track change or first poll after a remount), never twice a second.
        let already_sent = known_art_key.as_deref() == Some(cache_key.as_str());
        let (art, accent, secondary) = if already_sent {
            (None, None, None)
        } else {
            read_thumbnail(&props, &cache_key)
        };
        let art_key = if art.is_some() || already_sent {
            cache_key
        } else {
            String::new()
        };

        Ok(MediaInfo {
            session_id: app_id.clone(),
            app_id,
            title,
            artist,
            album,
            duration_ms,
            position_ms,
            playing,
            art,
            art_key,
            accent,
            secondary,
        })
    }

    pub fn list_sessions() -> Result<Vec<MediaSession>, String> {
        let _com = ensure_com()?;
        let manager = wait(
            GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
                .map_err(|e| format!("SMTC manager: {e}"))?,
        )
        .map_err(|e| format!("SMTC manager: {e}"))?;
        let sessions = manager.GetSessions().map_err(|e| format!("SMTC sessions: {e}"))?;
        let mut out = Vec::new();
        for i in 0..sessions.Size().unwrap_or(0) {
            let Ok(s) = sessions.GetAt(i) else { continue };
            let app_id = hstring(s.SourceAppUserModelId());
            let (title, artist) = match s
                .TryGetMediaPropertiesAsync()
                .map_err(|_| ())
                .and_then(|op| wait(op).map_err(|_| ()))
            {
                Ok(props) => (hstring(props.Title()), hstring(props.Artist())),
                Err(_) => (String::new(), String::new()),
            };
            let playing = s
                .GetPlaybackInfo()
                .ok()
                .and_then(|p| p.PlaybackStatus().ok())
                .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
                .unwrap_or(false);
            out.push(MediaSession {
                id: app_id.clone(),
                app_id,
                title,
                artist,
                playing,
            });
        }
        Ok(out)
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    pub fn now_playing(
        _session_id: Option<String>,
        _known_art_key: Option<String>,
    ) -> Result<MediaInfo, String> {
        Ok(MediaInfo::default())
    }

    pub fn list_sessions() -> Result<Vec<MediaSession>, String> {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub async fn media_now_playing(
    session_id: Option<String>,
    known_art_key: Option<String>,
) -> Result<MediaInfo, String> {
    tauri::async_runtime::spawn_blocking(move || platform::now_playing(session_id, known_art_key))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn media_sessions() -> Result<Vec<MediaSession>, String> {
    tauri::async_runtime::spawn_blocking(platform::list_sessions)
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Serialize, Clone)]
pub struct CoverLookup {
    pub url: String,
    pub art: String,
    pub accent: String,
    pub secondary: String,
}

/// Covers are full-size data URIs; keep a few and remember misses so a player
/// without artwork cannot trigger an iTunes request on every poll.
const MAX_COVER_CACHE: usize = 4;
static COVER_LOOKUPS: OnceLock<StdMutex<HashMap<String, Option<CoverLookup>>>> = OnceLock::new();

fn cover_lookups() -> &'static StdMutex<HashMap<String, Option<CoverLookup>>> {
    COVER_LOOKUPS.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn norm_text(s: &str) -> String {
    s.to_lowercase()
        .replace(['(', '[', ')', ']'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Fallback artwork for players that do not expose an SMTC thumbnail. Uses the
/// public iTunes Search API (no key) and caches both hits and misses.
#[tauri::command]
pub async fn media_cover_lookup(
    title: String,
    artist: String,
    duration_ms: u64,
) -> Result<Option<CoverLookup>, String> {
    tauri::async_runtime::spawn_blocking(move || cover_lookup_sync(title, artist, duration_ms))
        .await
        .map_err(|e| e.to_string())?
}

fn cover_lookup_sync(
    title: String,
    artist: String,
    duration_ms: u64,
) -> Result<Option<CoverLookup>, String> {
    let title = title.trim().to_string();
    let artist = artist.trim().to_string();
    if title.is_empty() {
        return Ok(None);
    }
    let key = format!(
        "{}|{}|{}",
        title.to_lowercase(),
        artist.to_lowercase(),
        duration_ms / 1000
    );
    if let Some(hit) = cover_lookups().lock().unwrap().get(&key).cloned() {
        return Ok(hit);
    }
    let out = cover_lookup_uncached(&title, &artist, duration_ms)?;
    {
        let mut cache = cover_lookups().lock().unwrap();
        if cache.len() >= MAX_COVER_CACHE {
            cache.clear();
        }
        cache.insert(key, out.clone());
    }
    Ok(out)
}

fn cover_lookup_uncached(
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Result<Option<CoverLookup>, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent("lost-board/0.1")
        .build()
        .map_err(|e| e.to_string())?;
    let term = format!("{artist} {title}");
    let resp = client
        .get("https://itunes.apple.com/search")
        .query(&[("term", term.as_str()), ("entity", "song"), ("limit", "10")])
        .send()
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        // Do not negative-cache transient API errors.
        return Err(format!("iTunes search: {}", resp.status()));
    }
    let json: serde_json::Value = resp.json().map_err(|e| e.to_string())?;
    let results = json.get("results").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let nt = norm_text(title);
    let na = norm_text(artist);
    let mut best: Option<(i64, String, String)> = None;
    for r in results {
        let track = r.get("trackName").and_then(|v| v.as_str()).unwrap_or("");
        let who = r.get("artistName").and_then(|v| v.as_str()).unwrap_or("");
        let art = r.get("artworkUrl100").and_then(|v| v.as_str()).unwrap_or("");
        if art.is_empty() {
            continue;
        }
        let mut score = 0i64;
        if norm_text(track) == nt {
            score += 6;
        } else if norm_text(track).contains(&nt) || nt.contains(&norm_text(track)) {
            score += 3;
        }
        if na.is_empty() || norm_text(who) == na {
            score += 3;
        } else if norm_text(who).contains(&na) || na.contains(&norm_text(who)) {
            score += 1;
        }
        if duration_ms > 0 {
            if let Some(ms) = r.get("trackTimeMillis").and_then(|v| v.as_i64()) {
                if (ms - duration_ms as i64).abs() < 4000 {
                    score += 2;
                }
            }
        }
        if best.as_ref().map(|(s, _, _)| score > *s).unwrap_or(true) {
            best = Some((score, art.replace("100x100", "600x600"), who.to_string()));
        }
    }
    let Some((score, url, _who)) = best else {
        return Ok(None);
    };
    if score < 3 {
        return Ok(None);
    }
    let resp = client
        .get(&url)
        .send()
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("iTunes artwork: {}", resp.status()));
    }
    const MAX_ART_DOWNLOAD: usize = 8 * 1024 * 1024;
    if resp.content_length().unwrap_or(0) as usize > MAX_ART_DOWNLOAD {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    resp.take((MAX_ART_DOWNLOAD + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > MAX_ART_DOWNLOAD {
        return Ok(None);
    }
    let Some((art, palette)) = small_art_data(&bytes) else {
        return Ok(None);
    };
    Ok(Some(CoverLookup {
        url,
        art,
        accent: palette.as_ref().map(|p| p.accent.clone()).unwrap_or_default(),
        secondary: palette.as_ref().map(|p| p.secondary.clone()).unwrap_or_default(),
    }))
}
