# Backend reference (Rust / Tauri v2)

> Source of truth: `src-tauri/src/lib.rs`, `captions.rs`, `captions_translate.rs`, `build.rs`,
> `tauri.conf.json`, `capabilities/*.json`. Regenerate/re-verify when commands change; the README
> command list is intentionally replaced by this file.
>
> Last verified: 2026-12-12 against commit `f518bc9`.

## 1. Runtime shape

- Binary crate `lost-board`, lib `lost_board_lib`; thin `main.rs` calls `lost_board_lib::run()`.
  The console window is hidden in release builds.
- **No managed Tauri state.** Everything mutable is module-level `static` / `OnceLock<Mutex<…>>`.
  Consequence: there is **no single-instance guard** — two launches share the state file, caches
  and OAuth callback port.
- No Rust timers. All scheduling (system stats, vocab popup, Spotify polling, lyrics sync) is
  driven by the frontend; Rust owns long-lived worker threads and on-demand work.
- Plugins: `tauri-plugin-autostart` is used (wrapped by two commands). `opener` and `shell` are
  registered but never invoked — the backend opens things with `cmd /C start` (Windows),
  `open` (macOS), `xdg-open` (Linux).
- Platform support is effectively **Windows-only**: `wasapi` + `vosk` are unconditional
  dependencies even though `build.rs` only prepares Vosk on Windows.

### Windows

| Window | Created by | Characteristics |
|---|---|---|
| `main` | `tauri.conf.json` | 1280×800, min 640×480, resizable, centered; startup fullscreen/monitor applied from state in `setup()` |
| `drill` | `open_drill_window` (`lib.rs`) | borderless, resizable, always-on-top, skip-taskbar, never focused, 420 px wide, 360–900 px tall; 3×3 placement presets with work-area clamping |

### Tray and exit

- Tray menu: **Show / Hide / Quit**. No left-click action, no close-to-tray handler: closing the
  last window exits the app (Wallpaper Engine-style "background mode" is a frontend/window
  concept, not a tray-resident process).
- Autostart: `set_autostart(enabled)` / `autostart_enabled()`.
- On `RunEvent::Exit`, `captions_translate::stop_on_exit()` may synchronously
  `docker stop lost-board-libretranslate` unless "keep running" was enabled.

## 2. Command inventory

All commands are registered in `lib.rs`; JS-visible names match the Rust names. Custom commands
are not ACL-gated (capabilities only gate core/plugin APIs). `()` serializes to `null`.

### 2.1 Launcher, files, pickers

| Command | Args → Return | Behaviour |
|---|---|---|
| `open_folder(path)` | `String → Result<()>` | Requires `is_dir`; opens in the OS file manager. |
| `open_solution(path)` | `String → Result<()>` | Requires `exists`; opens via OS file association (`.sln` → Visual Studio). Never builds. |
| `open_url(url)` | `String → Result<()>` | **No validation**; passed to the OS opener (see Security). |
| `pick_folder()` | `→ Result<Option<String>>` | Native folder picker (rfd). |
| `pick_solution()` | `→ Result<Option<String>>` | File picker filtered to `*.sln`. |
| `pick_icon()` | `→ Result<Option<String>>` | ico/png/jpg/jpeg/svg. |
| `pick_image()` | `→ Result<Option<String>>` | png/jpg/jpeg/gif/webp/svg. |
| `classify_path(path)` | `String → String` | `dir` / `sln` / `file` / `missing`; `.sln/.slnx/.csproj` count as `sln`. |
| `load_tile_icon(path)` | `String → Result<String>` | Reads an arbitrary local image (ext allow-list) and returns a `data:` URI. |
| `load_frame_image(path)` | `String → Result<String>` | Same for the Frame tile (adds webp). |
| `scan_project_root(root)` | `String → Result<Vec<ProjectEntry>>` | Immediate subfolders as projects; recursive solution search ≤4 levels; prefers `.sln` > `.slnx` > `.csproj`; skips hidden, `node_modules`, `bin`, `obj`, `target`, `dist`, `out`, symlinks; root-level solutions appear as a pseudo-project. |

### 2.2 State, config, backup

Paths on Windows: `%APPDATA%\dev.lostboard.app\`.

| Command | Args → Return | Behaviour |
|---|---|---|
| `load_state()` | `→ Result<Option<String>>` | Reads `dashboard-state.json`; corrupt/invalid JSON is renamed to `dashboard-state.json.bak` and `None` is returned. |
| `save_state(state_json)` | `String → Result<()>` | Validates only the skeleton; merges Rust-owned `vocab` keys from disk; writes in place (no temp/rename). |
| `export_config(filename)` | `→ Result<Option<String>>` | Copies the raw state JSON to a chosen location. No secrets. |
| `import_config()` | `→ Result<Option<String>>` | Pick + validate; copies the previous state to `.json.bak`; overwrites; returns the new text. |
| `backup_export(dest_dir, filename, state_json, local_storage_json)` | `→ Result<String>` | Writes a versioned bundle (state + localStorage + lyric caches) atomically; prunes to the newest 30 `lost-board-backup-*.json`. |
| `set_autostart(enabled)` / `autostart_enabled()` | `bool → Result<()>` / `→ Result<bool>` | Autostart plugin wrappers. |

`dashboard-state.json` is validated structurally only (`columns` positive int; `compartments`
array with string `id/kind/title`, numeric `x/y/w/h`, optional object `data`). No schema version,
no migrations, no Rust-side defaults. The rich schema is owned by the frontend (see
[FRONTEND.md](FRONTEND.md)).

Rust owns these `vocab` keys and preserves them across full-state saves:
`srs`, `srsEnabled`, `snoozeUntil`, `lastPopupAt`, `hidden`.

Backup bundle shape:

```json
{ "app": "lost-board", "kind": "backup", "version": 1, "exported_at": 0,
  "state": {}, "local_storage": {},
  "lyrics": { "translations": {}, "cache": {} } }
```

### 2.3 System and monitors

| Command | Args → Return | Behaviour |
|---|---|---|
| `get_system_stats()` | `→ SystemStats` | CPU/RAM/uptime + disks (30 s TTL) + Windows battery. **Sleeps 300 ms** per call; frontend polls every 2 s. |
| `list_monitors()` | `→ Result<Vec<MonitorInfo>>` | Uses the main window's monitors; friendly fallback names. |
| `apply_window_display(fullscreen, monitor)` | `→ Result<()>` | Exit fullscreen or fullscreen on the matched monitor. |

### 2.4 Network content: RSS, favicons, fonts, images, memes

| Command | Args → Return | Behaviour |
|---|---|---|
| `fetch_rss(url)` | `→ Result<FeedResult>` | 15 s timeout, UA `lost-board/0.1`, max 20 items. Any URL. |
| `cache_favicon(host)` | `→ Result<String>` | `%APPDATA%\…\favicons\<host>.ico`; miss → DuckDuckGo icons; no eviction. |
| `load_google_font(family)` | `→ Result<GoogleFontCss>` | Validated family name; caches Google CSS with all gstatic fonts inlined as base64 (≤12 MB each). |
| `fetch_image_cached(url)` | `→ Result<String>` | http(s) only; `images\<sha256(url)>.<ext>`; ≤15 MB; no eviction. |
| `import_image_file(path)` | `→ Result<{key,uri}>` | Content-addressed by SHA-256 bytes into the image cache. |
| `load_cached_image(key)` | `→ Result<String>` | Hex key only; used by the Meme tile. |
| `save_meme_png(dir, filename, png_base64)` | `→ Result<Option<String>>` | Requires PNG magic, sanitized filename; falls back to a save dialog. |
| `save_meme_source(dir, stem, cache_key, source_url)` | `→ Result<Option<SavedMeme>>` | Original bytes from cache or re-download; preserves GIF/JPG/PNG format. |
| `save_meme_captioned_gif(dir, stem, cache_key, source_url, top, bottom)` | `→ Result<Option<SavedMeme>>` | ≤500 frames; preserves frame delays/disposal; uses Impact/Arial Bold from `%WINDIR%\Fonts`. |

### 2.5 DeepL

Secrets live in the OS credential store, service `lost-board`, user `deepl_api_key`.

| Command | Args → Return | Behaviour |
|---|---|---|
| `set_deepl_key(key)` | `→ Result<()>` | Store key. |
| `deepl_key_status()` | `→ bool` | Presence only; never returns the key. |
| `clear_deepl_key()` | `→ Result<()>` | Delete key. |
| `deepl_translate(text, source_lang, target_lang)` | `→ Result<String>` | Free endpoint for `:fx` keys, else Pro; 20 s. |

### 2.6 Spotify (OAuth PKCE + Web API)

Keyring users: `spotify_client_id`, `spotify_access_token`, `spotify_refresh_token`,
`spotify_token_expires_at`.

| Command | Args → Return | Behaviour |
|---|---|---|
| `set_spotify_client_id(id)` | `→ Result<()>` | Store trimmed client id. |
| `spotify_connected()` | `→ bool` | Client id **and** refresh token present. |
| `spotify_begin()` | `→ Result<String>` | PKCE verifier/challenge; returns authorize URL. Redirect is hard-coded to `http://127.0.0.1:3937/callback`. |
| `spotify_capture()` | `→ Result<()>` | Runs a one-shot `tiny_http` server on `127.0.0.1:3937` (120 s), exchanges the code, stores tokens. |
| `spotify_now_playing()` | `→ Result<Option<SpotifyTrack>>` | Full player snapshot: track/artists/album/art/playing/progress/duration/shuffle/repeat/context/device. |
| `spotify_play_context(context_uri)` | `→ Result<()>` | Requires `spotify:` prefix. |
| `spotify_search(query)` | `→ Result<Vec<SpotifySearchItem>>` | ≤120 chars; tracks, artists, albums, playlists; playable tracks only. |
| `spotify_add_to_queue(uri)` | `→ Result<()>` | Track/episode URIs only. |
| `spotify_context(uri)` | `→ Result<Option<SpotifyContext>>` | Playlist/album/artist metadata + cover. |
| `spotify_playlists()` | `→ Result<Vec<SpotifyPlaylist>>` | First 50 playlists. |
| `spotify_artist(id)` | `→ Result<SpotifyArtist>` | Image, genres, followers, popularity (no biography). |
| `spotify_devices()` | `→ Result<Vec<SpotifyDevice>>` | Available devices. |
| `spotify_transfer(device_id, play)` | `→ Result<()>` | Move playback to a device. |
| `spotify_artist_top_tracks(id)` | `→ Result<Vec<SpotifyTopTrack>>` | Deprecated endpoint; top 5. |
| `spotify_play_uri(track_uri)` | `→ Result<()>` | Play a single track URI. |
| `artist_web_info(spotify_id)` | `→ Result<Option<ArtistWebInfo>>` | Wikidata SPARQL + optional Wikipedia summary + social links. |
| `spotify_cover_palette(url)` | `→ Result<CoverPalette>` | Quantizes the cover to accent/secondary hex (JPEG/PNG/GIF in practice). |
| `spotify_shuffle(state)` | `bool → Result<()>` | Smart shuffle is read-only via the API. |
| `spotify_repeat(state)` | `off\|context\|track → Result<()>` | |
| `spotify_play(play)` | `bool → Result<()>` | Sends `Content-Length: 0` to satisfy the API. |
| `spotify_jump(context_uri, track_uri)` | `→ Result<()>` | Play context at a specific offset. |
| `spotify_skip(next)` | `bool → Result<()>` | Next/previous. |
| `spotify_seek(position_ms)` | `→ Result<()>` | |
| `spotify_volume(percent)` | `u8 → Result<()>` | Clamped to 100. |
| `spotify_queue()` | `→ Result<Vec<SpotifyQueueItem>>` | Upcoming queue with art. |

Token refresh is lazy (60 s expiry margin) inside every command. No request timeouts are set on
Spotify calls.

### 2.7 Lyrics

| Command | Args → Return | Behaviour |
|---|---|---|
| `lyrics_get(title, artist, album, duration_ms)` | `→ Result<Option<LyricsResult>>` | Cache → LRCLIB exact → retry without album → LRCLIB search (closest duration) → lyrics.ovh plain fallback. 12 s each; negatives cached; `lyrics-cache.json` (500 entries → clear all). |
| `lyrics_detect(text)` | `→ Result<LyricsLang>` | Offline `whatlang` language/confidence. |
| `lyrics_translate(lines, source, targets, allow_deepl_fallback)` | `→ Result<LyricsTranslation>` | Primary path spawns the **`opencode` CLI LLM** (model hard-coded `opencode-go/deepseek-v4.1-flash`, 40-line chunks, 120 s); optional DeepL fallback; `lyrics-translations.json` (1000 → clear all). |
| `lyrics_translations_clear()` | `→ Result<()>` | Clear translation cache. |
| `lyrics_translations_export()` | `→ Result<Option<usize>>` | Save cache as pretty JSON. |
| `lyrics_translations_import()` | `→ Result<Option<usize>>` | Merge without overwriting; returns added count. |
| `lyrics_import_local(title, artist, album, duration_ms)` | `→ Result<Option<LyricsResult>>` | Async native picker; decode UTF-8/UTF-16/legacy (max 2 MB), parse `.lrc` incl. enhanced word tags, store under an album/duration-independent title+artist local key in `lyrics-local.json` (legacy keys still match), return it. Local lyrics win over LRCLIB; a failed disk write restores the previous entries and returns the error. |
| `lyrics_local_remove(title, artist, album, duration_ms)` | `→ Result<bool>` | Remove a stored local LRC for a track across all key formats (wired to the Cinema “Remove LRC” button); a failed persistence write restores the entries and propagates the error. |

Enhanced LRC `<mm:ss.xx>word` tags are parsed into `LyricsLine.words`; older cache entries load
via `#[serde(default)]` and fall back to the estimated word timings in the frontend.

`opencode` resolution: `OPENCODE_BIN` → `%ProgramFiles%\nodejs\node_modules\opencode-ai\bin\opencode.exe`
→ `%APPDATA%\npm\node_modules\opencode-ai\bin\opencode.exe` → `cmd /C opencode`. Runs
`opencode run --agent plan --format json -m <model> --title …`, parses JSON lines, kills after
120 s, deletes the created session best-effort.

### 2.8 Vocabulary, SRS and the drill popup

Data comes from bundled `resources/cards.csv` (`id,categories,studyCount,en_US,es_ES,de_DE`) and
the optional `resources/cards-extra.json` (`pos`, articles, plurals, examples, notes).

Cards and categories:

| Command | Args → Return | Behaviour |
|---|---|---|
| `read_vocab_cards(count, categories)` | `→ Result<Vec<VocabCard>>` | Random distinct cards for the tile; honours hidden + category filters. |
| `vocab_categories()` | `→ Result<Vec<{name,count}>>` | Excludes hidden. |
| `vocab_pos_counts()` | `→ Result<Vec<{pos,count}>>` | noun/verb/adjective/adverb/phrase/other. |
| `vocab_card_detail(id)` | `→ Result<Option<CardDetail>>` | Lazy enrichment (usage, conjugation, articles, plurals). |
| `vocab_set_hidden(card, hidden)` | `→ Result<()>` | Hides without losing SRS history. |
| `vocab_hidden_list()` / `vocab_clear_hidden()` | `→ Result<…>` | Manage hidden cards. |

SRS and sessions:

| Command | Args → Return | Behaviour |
|---|---|---|
| `vocab_due_card(categories, pos)` | `→ Result<Option<DueCard>>` | One due card, else one ungraded exposure card. |
| `vocab_due_batch(categories, pos, limit, prefer_struggling)` | `→ Result<Vec<DueCard>>` | Session batch (`0` = all due), struggling-first, exposure fallback. |
| `vocab_practice_batch(categories, pos, limit)` | `→ Result<Vec<DueCard>>` | Not-due + high-lapse cards, ungraded. |
| `vocab_lyrics_batch(lang, limit)` | `→ Result<Vec<VocabCard>>` | Random ungraded lyric-phrase cards (category `__lyrics__`). |
| `lyrics_phrase_count(lang)` | `→ Result<usize>` | Phrase-card count from lyric caches. |
| `vocab_record_review(card_id, grade)` | `→ Result<ReviewState>` | again/hard/good/easy → SM-2 (q 2/3/4/5). |
| `vocab_due_count(categories, pos)` | `→ Result<usize>` | 0 when SRS disabled. |
| `vocab_srs_stats(categories, pos)` | `→ Result<SrsStats>` | total/due/seen/new/relearning/learning/young/strong/mature/struggling. |
| `vocab_category_stats(categories, pos)` | `→ Result<Vec<CategoryStat>>` | Per-category mastery; uncategorized bucket `(uncategorized)`. |
| `vocab_set_srs(enabled)` / `vocab_srs_enabled()` | `bool → Result<()>` / `→ bool` | Toggle (default on). |
| `vocab_reset_srs()` | `→ Result<()>` | Clear all schedules. |

SM-2 details:
- Entry: `{ due, ivl, ease, reps, lapses }`.
- Fail (q < 3): `lapses += 1`, `reps = 0`, `ivl = clamp(ivl/2, 1, 20)`, `ease -= 0.15` (min 1.3),
  due in 10 minutes.
- Pass: interval 1 day → 6 days → `round(ivl * ease)`, capped at 730 days; ease updated by the
  SM-2 formula and clamped 1.3–3.0.
- Mastery buckets: New (no entry), Relearning (`reps = 0`), Learning (`ivl < 6`), Young (6–13),
  Strong (14–20), Mature (≥21); *struggling* = ≥3 lapses.

Popup / theme:

| Command | Args → Return | Behaviour |
|---|---|---|
| `open_vocab_popup(lang, categories, pos, position, practice)` | `→ Result<String>` | Create/focus `drill`; returns `opened` / `already-open`. |
| `close_vocab_popup()` | `→ Result<()>` | Close the drill window. |
| `vocab_set_popup_expanded(expanded)` | `→ Result<()>` | Resize the drill in place, anchored corner preserved. |
| `snooze_vocab_popup()` / `clear_vocab_snooze()` | `→ Result<()>` | 30-minute snooze persisted in state. |
| `vocab_popup_state()` | `→ Result<{snooze_until,last_popup_at}>` | Persisted snooze + last-open time. |
| `vocab_popup_config()` | `→ Result<VocabPopupConfig>` | Snapshot of the last open config. |
| `vocab_tick()` | `→ Result<String>` | Frontend calls every 30 s. Returns `disabled` / `snoozed` / `quiet-hours` / `too-soon` / `opened` / `already-open`. |
| `set_popup_theme(css)` | `→ ()` | Store `:root{…}` token CSS. |
| `set_popup_font_css(css)` | `→ ()` | Store + inject a `<style>` into an open drill. |
| `get_popup_theme()` | `→ String` | Theme + font CSS. |

Scheduler reads `vocab.enabled`, `everyMin` (default 30), `lang` (es), `drillCats`, `drillPos`,
`popupPosition` (bottom-right), `quietStart`/`quietEnd`, `cardsPerSession` (1), `strugglingFirst`
(true), `practicePerSession` (10), `showContext` (true), `drillHeight` (460, clamp 360–900),
`popupMonitor`.

### 2.9 Live captions (WASAPI + Vosk)

| Command | Args → Return | Behaviour |
|---|---|---|
| `caption_start(model_id, device_id, auto_save, save_dir, finalize_ms)` | `→ Result<()>` | Validates model, restarts engine, spawns OS thread. |
| `caption_stop()` | `→ ()` | Sets stop flag and **joins** the capture thread. |
| `caption_poll()` | `→ CaptionStatus` | status/lang/model/device/partial/lines/error/save_error/session. |
| `caption_set_device(device_id)` | `→ Result<()>` | Restarts capture preserving transcript, or stores the id. |
| `caption_clear()` | `→ Result<()>` | Refuses while running. |
| `caption_devices()` | `→ Result<Vec<CaptionDevice>>` | Render (loopback) devices, default first. |
| `caption_models()` | `→ Result<Vec<CaptionModelInfo>>` | Catalog + installed/downloading/progress/error. |
| `caption_download_model(model_id)` | `→ Result<()>` | Returns immediately; background HTTP download + zip install. |
| `caption_remove_model(model_id)` | `→ Result<()>` | Refuses if active. |
| `caption_save()` | `→ Result<Option<String>>` | Markdown transcript via save dialog. |
| `caption_open_folder()` | `→ Result<()>` | Create + open the transcript folder. |
| `caption_translate_health(endpoint)` | `→ Result<bool>` | LibreTranslate `/health`, 5 s. |
| `caption_translate_batch(lines, source, target, provider, endpoint, allow_cloud_fallback)` | `→ Result<{provider, translations, error}>` | LibreTranslate batch + 2000-entry memory cache + optional DeepL fallback; 180 s. |
| `caption_polish_line(source, draft, context)` | `→ Result<String>` | Corrects one ASR line via the `opencode` LLM; 120 s. |
| `caption_translator_status()` | `→ Result<TranslatorStatus>` | Docker/daemon/image/container/health probe. |
| `caption_translator_start()` | `→ Result<TranslatorStatus>` | Single-flight pull/run/start, health poll ≤60 s. |
| `caption_translator_stop()` | `→ Result<()>` | `docker stop --time 3`. |
| `caption_translator_set_keep_running(keep)` | `→ ()` | Keep the container alive after exit. |

Pipeline: WASAPI **render-loopback** → 16 kHz mono → 100 ms chunks → Vosk on a dedicated thread.
Sentence ends on Vosk finalization, 700 ms of unchanged partial (`finalize_ms` clamp 300–5000), or
partial disappearing; 4 s backlog cap; 500-line cap. Auto-save appends Markdown to
`<appdata>\captions\captions-<timestamp>.md` (fallback to app-data on error). 10 Vosk models
(31 MB–1.9 GB) come from `alphacephei.com`; no checksum verification.

### 2.10 LibreTranslate (Docker)

Container `lost-board-libretranslate`, image `libretranslate/libretranslate:latest` (pinned to
`latest`), port `5000/tcp` mapped to a random loopback port, volume
`lost-board-lt-models:/home/libretranslate/.local`, `LT_LOAD_ONLY=en,de,es,fr,it,pt,nl,ru`,
`--restart unless-stopped`. Nothing starts at launch; the UI drives start/stop. On exit the
container is stopped unless keep-running is set.

### 2.10 Windows media (SMTC)

| Command | Args → Return | Behaviour |
|---|---|---|
| `media_now_playing(session_id?)` | `Option<String> → Result<MediaInfo>` | Reads the active/selected Windows SMTC session: app id, title, artist, album, duration, position, playing, artwork, palette. Falls back to the current session, then the first playing session. |
| `media_sessions()` | `→ Result<Vec<MediaSession>>` | Lists SMTC sessions (app id, title, artist, playing) for the player picker. |
| `media_cover_lookup(title, artist, duration_ms)` | `→ Result<Option<CoverLookup>>` | iTunes Search API fallback artwork + palette, cached per title/artist. |
| `cinema_audio_start()` | `→ Result<()>` | Start the loopback FFT thread; emits `cinema-spectrum` at ~30 Hz. |
| `cinema_audio_stop()` | `→ Result<()>` | Stop and join the spectrum thread. |

SMTC runs on a pool thread with a balanced COM MTA apartment (RAII `CoUninitialize`). Async WinRT
operations check `AsyncStatus` and return completed errors immediately; pending results are polled
with a short timeout, so a misbehaving player can never hang the app. Every no-thumbnail path is
negative-cached per track. The media/artwork/spectrum commands are async `spawn_blocking` wrappers,
so thumbnail/network/join waits never block the UI thread. Decoded artwork is limited to
4096×4096 / 64 MB and cover downloads stream-cap at 8 MB.
Thumbnail reads can time out for some sessions (`IRandomAccessStreamReference::OpenReadAsync`);
the frontend then falls back to the iTunes lookup (or Spotify cover art).

The spectrum thread opens the default render device for loopback capture, converts stereo i16 to
mono, applies a Hann window and a 1024-point FFT, and emits 64 log-spaced bands plus RMS/low/mid/
high. It starts only when reactivity ≥ 10 or auto-sync is on, stops/joins on Cinema unmount or
when those settings turn off, and is also stopped synchronously on app exit (`stop_on_exit`).

## 3. Data locations

`app_data_dir()` = `%APPDATA%\dev.lostboard.app` on Windows.

| Path | Purpose |
|---|---|
| `dashboard-state.json` (+ `.json.bak`) | Main config (frontend schema + Rust vocab keys) |
| `lyrics-cache.json` | LRCLIB/lyrics.ovh results incl. negatives |
| `lyrics-local.json` | User-imported `.lrc` lyrics keyed by track |
| `lyrics-translations.json` | LLM/DeepL translation cache |
| `images\<sha256>.<ext>` | Meme/image pool (no eviction) |
| `favicons\<host>.ico` | Favicon cache (no eviction) |
| `google-fonts\v1-<sha256>.css` | Inlined Google Fonts CSS |
| `captions\captions-*.md` | Auto-saved transcripts |
| `models\vosk\<model>` | Installed Vosk models |

Secrets (Windows Credential Manager, service `lost-board`): `deepl_api_key`, `spotify_client_id`,
`spotify_access_token`, `spotify_refresh_token`, `spotify_token_expires_at`. Secrets are never
exported or included in backups.

## 4. Build-time behaviour

- `build.rs` runs `setup_vosk()` on Windows: extracts `resources/vosk/vosk-win64-0.3.45.zip` into
  the git-ignored `resources/vosk/extracted/`, copies `libvosk.lib` → `vosk.lib`, emits link
  search/lib, and copies the four Vosk runtime DLLs into `target/<profile>` and `deps`.
- `tauri.conf.json` bundles `cards.csv`, `cards-extra.json` and the four DLLs at the bundle root.
- `beforeBuildCommand` is empty; `frontendDist` is static `src/` (no bundler).
- Release profile: `codegen-units = 1`, `lto = true`, `opt-level = "s"`, `strip = true`.

## 5. Security and robustness notes

1. **No CSP** (`security.csp = null`) and `withGlobalTauri: true`; the webview is the only
   boundary.
2. **`open_url` is unvalidated** and goes through `cmd /C start` on Windows. Values containing
   `&`, `|`, `^`, `%…%` can be interpreted by `cmd.exe`. This is the main injection surface
   (local, user-driven, but real).
3. Arbitrary local-file reads by design: `load_tile_icon`, `load_frame_image`.
4. Arbitrary outbound HTTP for RSS/images/fonts (SSRF-ish, acceptable for a single-user local app).
5. Blanket timeouts are missing on Spotify calls; `get_system_stats` blocks 300 ms per poll.
6. Disk caches for images/favicons never evict.
7. Save paths: state and vocab writes are in place, while lyrics caches and backup bundles use
   tmp+rename.
8. OAuth callback has no `state` verification.
9. Vosk model downloads are HTTPS but unverified (no checksum).
10. Mutex poisoning panics (many `lock().unwrap()`).

These are known trade-offs, not necessarily bugs; fix list lives in
[STATUS.md](STATUS.md#known-gaps-and-accepted-risks).
