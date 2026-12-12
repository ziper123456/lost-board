# Architecture

> Code-derived architecture for lost-board as of commit `f518bc9` (2026-12-12). For exhaustive
> inventories see [BACKEND.md](BACKEND.md) and [FRONTEND.md](FRONTEND.md).

## 1. What the app is

A single-user, local-only Windows desktop dashboard built with **Tauri v2**. It replaces a browser
start page with a configurable grid of live tiles (launchers, repo scanner, bookmarks, Azure
deep links, weather, news, Spotify, synced lyrics, vocabulary SRS, memes, captions, calendar,
system stats, translate, frame). There is no server, account, sync, or telemetry.

## 2. Stack

| Layer | Choice | Notes |
|---|---|---|
| Shell | Tauri v2 (Rust) | Windows WebView2; tray; autostart; native dialogs |
| Frontend | Plain HTML/CSS/ES modules-free JS | No bundler, no framework; `src/` is shipped as-is |
| Backend | Rust 2021 | 120 Tauri commands; process-global statics (no managed state) |
| Audio ASR | WASAPI render-loopback + Vosk | Windows-only in practice |
| Translation | Local LibreTranslate (Docker) + DeepL + `opencode` CLI LLM | Cloud calls are opt-in |
| Lyrics | LRCLIB / lyrics.ovh | Cached on disk |
| Spotify | Web API + OAuth PKCE | Tokens in Windows Credential Manager |
| Secrets | `keyring` crate | Windows Credential Manager, service `lost-board` |

## 3. Process and window model

```
┌────────────────────────────── lost-board.exe ──────────────────────────────┐
│                                                                            │
│  main window (WebView2, 1280×800)                                          │
│    index.html + main.js                                                    │
│      ├─ grid renderer / 15 tile kinds / settings / palette / theming       │
│      ├─ polls Rust: stats 2s, vocab_tick 30s, captions ~0.4–1.5s           │
│      └─ polls Spotify via Rust: 5s idle / 2.5s playing                     │
│                                                                            │
│  drill window (borderless, always-on-top, skip-taskbar)                    │
│    drill.html + inline script + conjugate/match/context helpers            │
│      └─ calls Rust directly for due/practice/lyrics batches + grading      │
│                                                                            │
│  Rust backend (IPC thread pool)                                            │
│    ├─ filesystem / pickers / project scan / Windows opener                 │
│    ├─ state validation + atomic-ish JSON writes                            │
│    ├─ HTTP: RSS, favicons, fonts, images, Spotify, LRCLIB, DeepL, Wikidata │
│    ├─ caches on disk: lyrics, translations, images, favicons, fonts        │
│    ├─ caption thread: WASAPI → Vosk → transcript (+ auto-save)             │
│    ├─ Docker lifecycle: LibreTranslate on demand                           │
│    └─ opencode CLI subprocess for LLM translation/polish                   │
│                                                                            │
│  Tray icon: Show / Hide / Quit                                             │
└────────────────────────────────────────────────────────────────────────────┘
```

There is **one process**; no background daemon and no single-instance lock. Closing the last
window exits. Closing the app can stop the LibreTranslate container unless “keep running” is set.

## 4. Runtime flows

### Boot

1. Rust `setup()` builds the tray and applies startup fullscreen/monitor preferences read
   directly from `dashboard-state.json`.
2. `index.html` loads helpers, registers the Spotify app, then `main.js`.
3. `main.js` reads localStorage provisionally, then `initialize()` loads the authoritative Tauri
   state, merges defaults, restores appearance/window modes, renders, and starts schedulers.
4. `drill.html` is only created on demand (scheduler, tile button, or settings preview).

### State write

`saveState()` → localStorage snapshot **and** `save_state` IPC → Rust validates the skeleton,
merges Rust-owned vocab progress, writes `dashboard-state.json` in place. Corruption on load is
renamed to `.bak` and defaults are used.

### Tile data

Tiles fetch on mount/render and poll with body-scoped timers. Timers are cleared when a tile is
collapsed/removed or when an app tab takes over the screen, so hidden tiles do not keep polling.
External data flows through Rust except Open-Meteo weather/geocoding and imgflip templates.

### Vocab popup

The main window calls `vocab_tick` every 30 s. Rust decides based on `vocab.enabled`, snooze,
quiet hours, cadence, and whether the drill window is open, then creates/reloads the `drill`
window. Grading writes SM-2 state into `vocab.srs` (protected from main-window saves).

### Captions

`caption_start` spawns an OS thread reading WASAPI render-loopback, resampling to 16 kHz mono and
feeding 100 ms chunks to Vosk. Sentences finalize on Vosk events or partial silence. Optional
translation batches go to local LibreTranslate (Docker), with DeepL fallback and opencode polish.

## 5. Persistence and secrets

| Concern | Location |
|---|---|
| Main config | `%APPDATA%\dev.lostboard.app\dashboard-state.json` (+ `.json.bak`) |
| Lyrics caches | same dir: `lyrics-cache.json`, `lyrics-translations.json` |
| Image/favicon/font caches | same dir: `images/`, `favicons/`, `google-fonts/` |
| Transcripts / Vosk models | same dir: `captions/`, `models/vosk/` |
| Secrets | Windows Credential Manager, service `lost-board` |
| Backups | user-chosen folder, `lost-board-backup-*.json`, newest 30 kept |
| Browser fallback | `localStorage["lost-board.state.v1"]` |

Secrets are excluded from export/import and backup bundles by construction. The frontend owns the
rich config schema; Rust validates only `columns` and the `compartments` array shape.

Full details: [BACKEND.md §3](BACKEND.md#3-data-locations).

## 6. IPC surface

- 120 custom commands, all in `src-tauri/src/lib.rs` (captions split into modules), registered in
  one `generate_handler!`.
- Frontend wrappers live in the `native` object in `main.js`; `drill.html` invokes directly.
- No custom-command ACL; Tauri capabilities only cover core/plugin APIs (`main` gets fullscreen,
  always-on-bottom, skip-taskbar, opener, shell-open; `drill` gets core defaults).
- Naming is flat and feature-prefixed: `spotify_*`, `vocab_*`, `caption_*`, `lyrics_*`,
  `meme`/image helpers, `backup_*`.

Command-by-command reference: [BACKEND.md §2](BACKEND.md#2-command-inventory).

## 7. Build pipeline

```
npm run dev ──t┬─ beforeDevCommand: `serve src --listen 1420`
               └─ cargo run (build.rs extracts bundled Vosk SDK on Windows)
npm run build ── tauri build ── static src/ + Rust binary + bundled cards.csv/Vosk DLLs
```

- No frontend build step (`beforeBuildCommand` is empty).
- `build.rs` unpacks `resources/vosk/vosk-win64-0.3.45.zip` into git-ignored
  `resources/vosk/extracted/`, links `libvosk`, and copies runtime DLLs next to the binary.
- Release profile: LTO, single codegen unit, `opt-level = "s"`, stripped.
- Dev/debug builds populate the same app-data directory as release; expect shared state.

## 8. Security model

- Local, single-user, no auth. The threat model is mostly “don't let local content or URLs
  execute unintended commands”.
- `csp: null` and `withGlobalTauri: true`: the WebView is the boundary; remote HTML is not loaded
  directly, but remote images/feeds are rendered.
- **Main risk:** `open_url` is unvalidated and opens through `cmd /C start` on Windows, so
  cmd-metacharacter values can be re-parsed. Callers are UI actions, but any injected URL (e.g.
  from an RSS item title/link) reaches this path.
- Arbitrary local file reads exist by design (`load_tile_icon`, `load_frame_image`).
- Outbound HTTP accepts arbitrary hosts (RSS/images), with size and content-type limits for images.
- Secrets stay in the OS credential store; they are never serialized into config/backups.
- Spotify OAuth `state` is not verified; the callback is a one-shot loopback server on port 3937.

A prioritized fix list is in [STATUS.md](STATUS.md#known-gaps).

## 9. Extension points

### Add a backend command

1. Implement `#[tauri::command] fn …` in `lib.rs` (or a module).
2. Add it to `generate_handler![…]`.
3. Add a wrapper in the `native` object in `main.js` if the UI needs it.
4. Document it in [BACKEND.md](BACKEND.md).

### Add a tile kind

Touch these places in `main.js`/`index.html`:
`KIND_DEFAULTS`, Grid Add-tile `<select>` and context-menu list, `KIND_TAB`, `KIND_LABELS`,
`renderCompartmentBody`, its settings renderer + `activateTab`/`openTileSettings` dispatch, and
`addTile` geometry defaults. Then document it in [FRONTEND.md §4](FRONTEND.md#4-tile-types-15).

### Add an app tab

Register `window.LostBoardApps.<id> = { label, mount(ctx), unmount() }` in a script loaded before
`main.js`; implement `mount/unmount` against `appContext()`; assign it to a tab slot in Settings →
Grid. See `spotify-app.js` for the reference implementation.

## 10. Constraints and design trade-offs

- Windows-first: WASAPI/Vosk are unconditional; macOS/Linux need work.
- No managed state/single-instance lock: two instances can fight over files and the OAuth port.
- Monolithic frontend keeps startup simple and build-free but makes changes expensive.
- Tauri IPC per poll (stats 2 s, playback 2.5–5 s) is simple and reliable; no event push yet.
- Disk caches for images/favicons never evict; lyrics/translation caches clear wholesale when
  capped.
- Some integrations depend on external local tooling: Docker (LibreTranslate) and the `opencode`
  CLI (LLM translation/polish). Missing tooling degrades gracefully but is not obvious in the UI.
