//! Windows System Media Transport Controls (SMTC) bridge.
//!
//! Lets LyricalCinema follow whatever player Windows exposes (Spotify, VLC,
//! browsers, Media Player, …) rather than only Spotify. Metadata, timeline,
//! artwork and playback state are read through the WinRT SMTC session manager;
//! nothing is sent anywhere.

use serde::Serialize;
use std::collections::HashMap;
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
    pub accent: Option<String>,
    pub secondary: Option<String>,
}

#[cfg(windows)]
mod platform {
    use super::*;
    use base64::Engine;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession,
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };
    use windows::Storage::Streams::DataReader;

    fn wait<T: windows::core::RuntimeType>(
        op: windows_future::IAsyncOperation<T>,
    ) -> windows::core::Result<T> {
        // Call GetResults until the operation completes, with a hard timeout.
        // Some SMTC thumbnail operations never signal through Status() on a
        // pool thread, so polling the result itself is safer than hanging.
        for _ in 0..120 {
            if let Ok(value) = op.GetResults() {
                return Ok(value);
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        Err(windows::core::Error::from_hresult(windows::core::HRESULT(
            0x8000_4005u32 as i32,
        )))
    }

    const MAX_ART_BYTES: u64 = 4 * 1024 * 1024;

    /// WinRT calls need a COM apartment on the calling thread. Tauri executes
    /// sync commands on a pool thread, so initialise MTA once per call; a
    /// changed-mode result just means the thread was already initialised.
    fn ensure_com() {
        unsafe {
            let _ = windows::Win32::System::Com::CoInitializeEx(
                None,
                windows::Win32::System::Com::COINIT_MULTITHREADED,
            );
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

    fn hstring(value: windows::core::Result<windows::core::HSTRING>) -> String {
        value.map(|s| s.to_string()).unwrap_or_default()
    }

    fn ms(ts: windows::Foundation::TimeSpan) -> i64 {
        ts.Duration / 10_000
    }

    fn sniff_mime(bytes: &[u8]) -> &'static str {
        if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
            "image/png"
        } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
            "image/jpeg"
        } else if bytes.starts_with(b"GIF8") {
            "image/gif"
        } else if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
            "image/webp"
        } else {
            "image/jpeg"
        }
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
            return (None, None, None);
        };
        let Ok(stream) = thumb
            .OpenReadAsync()
            .map_err(|_| ())
            .and_then(|op| wait(op).map_err(|_| ()))
        else {
            art_cache().lock().unwrap().insert(
                cache_key.to_string(),
                CachedArt {
                    uri: String::new(),
                    palette: None,
                },
            );
            return (None, None, None);
        };
        let size = stream.Size().unwrap_or(0).min(MAX_ART_BYTES);
        if size == 0 {
            return (None, None, None);
        }
        let Ok(input) = stream.GetInputStreamAt(0) else {
            return (None, None, None);
        };
        let Ok(reader) = DataReader::CreateDataReader(&input) else {
            return (None, None, None);
        };
        if reader
            .LoadAsync(size as u32)
            .map_err(|_| ())
            .and_then(|op| wait(op).map_err(|_| ()))
            .is_err()
        {
            return (None, None, None);
        }
        let mut bytes = vec![0u8; size as usize];
        if reader.ReadBytes(&mut bytes).is_err() {
            return (None, None, None);
        }
        let mime = sniff_mime(&bytes);
        let uri = format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&bytes)
        );
        let palette = crate::palette_from_image_bytes(&bytes).ok();
        art_cache().lock().unwrap().insert(
            cache_key.to_string(),
            CachedArt {
                uri: uri.clone(),
                palette: palette.clone(),
            },
        );
        (
            Some(uri),
            palette.as_ref().map(|p| p.accent.clone()),
            palette.as_ref().map(|p| p.secondary.clone()),
        )
    }

    pub fn now_playing(session_id: Option<String>) -> Result<MediaInfo, String> {
        ensure_com();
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
        let (art, accent, secondary) = read_thumbnail(&props, &cache_key);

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
            accent,
            secondary,
        })
    }

    pub fn list_sessions() -> Result<Vec<MediaSession>, String> {
        ensure_com();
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

    pub fn now_playing(_session_id: Option<String>) -> Result<MediaInfo, String> {
        Ok(MediaInfo::default())
    }

    pub fn list_sessions() -> Result<Vec<MediaSession>, String> {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub fn media_now_playing(session_id: Option<String>) -> Result<MediaInfo, String> {
    platform::now_playing(session_id)
}

#[tauri::command]
pub fn media_sessions() -> Result<Vec<MediaSession>, String> {
    platform::list_sessions()
}
