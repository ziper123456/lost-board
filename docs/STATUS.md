# Project status — canonical snapshot

> This is the **single source of truth for “what is built”**. `spec.md`, `PLAN.md`, `REVIEW.md`
> and `plans/` are historical records; when they disagree with this file, the code and this file
> win. See [README.md](README.md) for the doc map.
>
> Snapshot date: **2026-12-12** · HEAD `f518bc9` (PR #70, 2026-11-30) · worktree clean.

## Snapshot facts

| Fact | Value | Evidence |
|---|---|---|
| Native Tauri commands | **120** | `src-tauri/src/{lib,captions,captions_translate}.rs` |
| Tile kinds | **15** | `src/main.js` `KIND_DEFAULTS` |
| Settings tabs | **20** | `src/index.html` |
| Built-in themes | **12** | `src/main.js` `THEMES` |
| Design presets | **6** (Default, Cozy, Glass, Neon, Soft, Terminal) | `DESIGN_PRESETS` |
| Vocabulary deck | **10,090 cards** + 4.38 MB enrichment | `src-tauri/resources/cards.csv`, `cards-extra.json` |
| Vosk language packs | **10** (DE/DE-large/EN/ES/ES-large/FR/IT/PT/NL/RU) | `captions.rs` catalog |
| Rust tests | **44** | `cargo test` |
| Node helper tests | **7 wired** | `package.json`, `scripts/` |
| Platform | Windows-first (WASAPI/Vosk unconditional) | `Cargo.toml` |

## Feature inventory

### Shell, layout, personalization

- ✅ Fixed-column grid, drag/resize/snap, collision push-down, zoom 0.3–3, tool-wall background.
- ✅ 15 tile kinds, collapse, hide-header, per-tile icons/colours/gradients/shadow/typography.
- ✅ 19-tab settings panel (draggable), tile picker per section, in-app add/rename/duplicate/remove.
- ✅ 12 themes + Cozy pastel rotation, 6 design presets, ~40 design tokens, per-tile overrides.
- ✅ Google Fonts download + disk cache; arbitrary family with validation (`load_google_font`).
- ✅ Dynamic colours derived from the current Spotify cover (accent/background/surfaces).
- ✅ Quick palette (`Ctrl+Space`) for places/tiles/commands and floating tile preview.
- ✅ App-tab shell (slots 1–9, `Ctrl+1..9`), Board fixed to slot 1.
- ✅ Tray (Show/Hide/Quit), autostart, optional fullscreen + monitor on launch,
  background mode (`always-on-bottom`, `skip-taskbar`, fullscreen). Closing the window exits
  (no close-to-tray).
- ✅ Scheduled backup (4 h/daily/weekly/monthly), config export/import, lyric-cache export/import.

### Launchers and work tiles

- ✅ **Folders & Files** — native pickers, click-to-open, OS drag-drop, missing-path states.
- ✅ **Projects** — repo-root scan (`.sln` > `.slnx` > `.csproj`, depth ≤4), per-project
  Folder/Solution, re-scan, manual rows, per-root name/color/collapse.
- ✅ **Bookmarks** — CRUD, favicons via DuckDuckGo cache, browser open.
- ✅ **Azure DevOps** — deep links only (PRs/Files per repo); **no PAT, no live tiles**.
- ✅ **Frame** — local image/GIF, cover/contain/stretch.
- ✅ **Translate** — three fields, DeepL key in the OS credential store.

### Live information

- ✅ **Weather** — Open-Meteo current conditions, animated country card, one local clock per tile,
  geocoding by city. (Not a multi-city “world clocks” feature.)
- ✅ **News** — independent RSS/Atom feeds (backend fetch, 20 items), per-feed errors, caching.
- ✅ **System** — CPU/RAM, selected disks, battery, uptime; 2 s polling.
- ✅ **Calendar** — ES/DE month grid, Vietnamese lunar date + leap months, moon phase,
  VN/DE/PK offline holidays, midnight repaint.

### Spotify and lyrics

- ✅ **Spotify tile** — album-art hero, transport, shuffle (smart flag), repeat, volume, seek,
  interpolated progress, queue with jump, shared 5 s / 2.5 s poller.
- ✅ **Full-screen Spotify app** (app tab) — turntable with sleeve/disc/tonearm choreography,
  search overlay (debounced, stale-response safe, add-to-queue), playlist drawer, cover rack,
  artist rail with top tracks + Wikidata/Wikipedia bio/links (24 h cache), splitter,
  focus/immersive mode with optional idle auto-focus.
- ✅ **Lyrics tile** — LRCLIB synced lyrics + `lyrics.ovh` plain fallback, disk cache incl.
  negatives, Focus/Full modes, scroll-follow, leaving-line animation, per-track ±5 s offsets,
  alignment, context dim/size, up to two translation targets per source language.
- ✅ **Translation** — offline language detection (`whatlang`), **opencode CLI LLM** primary,
  optional DeepL fallback, disk translation cache + export/import.

### LyricalCinema (new app tab — in progress)

- ✅ **Any Windows player** via SMTC: title/artist/album, duration, position, play state and
  active-session selection (`media_now_playing`, `media_sessions`), with Spotify poll fallback.
- ✅ **App tab** `LostBoardApps.lyricalCinema`, assignable to slots 2–9 and switched with
  `Ctrl+1..9`; 20th **Cinema** settings tab.
- ✅ **38 composition layouts + auto** and **22 transitions** + mixed/energetic/smooth/letters
  pools, ported from the original engine with pixel measurement, deterministic seeded direction,
  fit/declutter and word-by-word reveal.
- ✅ **Playback clock** (`LyricsClock`) with gentle drift correction and seek snap; per-track
  offsets shared with the Lyrics tile; SMTC latency handled by interpolation.
- ✅ **Local `.lrc` import** (Rust picker, `lyrics-local.json`) and enhanced-LRC word timings
  (`<mm:ss.xx>word`), preferred over LRCLIB.
- ✅ Album-art palette, blurred cover/gradient backgrounds, HUD, idle clock, pause modes, reduced
  motion, 30/60 fps cap, auto-degrade.
- ✅ **Section engine** — merges near lines, extracts ad-libs, splits long lines, detects
  chorus/repetition, labels verse/pre-chorus/chorus/bridge, and inserts designed instrumental
  breaks. Scene pools drive layouts/transitions; local mood affects chaos.
- ✅ **Renderer parity** — ported exit animations, shared-word carry, semantic word FX, fit/declutter,
  fill/glow, cover/gradient/tinted/animated/drifting backgrounds.
- ✅ **Audio reactivity** — WASAPI loopback → FFT (64 bands + RMS) at ~30 Hz, visual glow and kick
  pulses; independent of the caption engine.
- ✅ **Artwork fallback** — iTunes Search API lookup/cache when the player exposes no SMTC thumbnail.
- ✅ **Timing/retirement** — line entrances start up to 0.5 s early, words become visible 120 ms
  before their timestamp, units use the transition lead, and adjacent lines retire immediately so
  the previous line never overlaps the current one.
- ⏳ **Remaining polish:** true stream/vertical camera choreography (options exist but currently
  approximate), autosync, and consolidating the spectrum tap with captions.
  See [`PARITY.md`](PARITY.md) for the full weighted tracker and remaining gaps.

### Learning, media, audio

- ✅ **Vocab tile** — 20-card rotating batch, EN→ES→DE speech with per-language voices,
  due/mature counts **scoped to the current category/POS drill filters**, practice launch.
- ✅ **Drill popup** — review / practice / lyric-phrase modes; capped sessions, struggling-first
  pile, SM-2 grading (again/hard/good/easy), mastery buckets, per-category stats, hidden cards
  with undo, article-aware matching, masked context before answering, conjugation/detail pane,
  quiet hours, snooze, configurable position/height/monitor. Correct answers wait for
  Next/Enter (no auto-close).
- ✅ **Memes** — imgflip top-100 + curated rotation, focus editor, top/bottom captions,
  original/GIF/PNG export, image search, add URL/file, drop zone, collection (references only,
  max 200).
- ✅ **Captions** — WASAPI render-loopback + Vosk live transcript, 10 downloaded language packs,
  device/model selection, auto-save Markdown, 500-line cap, optional split translation via
  local LibreTranslate (Docker), DeepL fallback, per-line opencode “Fix”.

## Recent work (post-`spec.md`/`PLAN.md` cut-off)

The docs were frozen around 2026-10-15/10-23. Merged afterwards:

| PR | Work |
|---|---|
| #53–#57 | System stats/backup polish, UI polish, answer normalization, lyric focus |
| #58 | **Captions tile** (WASAPI + Vosk) |
| #59 | **Captions translation** (LibreTranslate split view) |
| #60 | Lyrics focus morph |
| #61 | Vocab mastery ladder |
| #62 | **Quick palette + floating preview** |
| #63 | Vocab context audit (masked context, 10,090-card deck) |
| #64 | Popup height/stats |
| #65 | **Vocab hidden cards** |
| #66 | **Filtered due/mature tile stats** |
| #67 | **Cozy theme** (+ Google Fonts, pastel rotation) |
| #68–#70 | **Full-screen Spotify app** + search/cover colours/focus/aria; vinyl/tonearm choreography |

## Known gaps and accepted risks

### Security
- `csp: null`; `withGlobalTauri: true`; the webview is the only boundary.
- `open_url` is unvalidated and opens via `cmd /C start`: cmd metacharacters can be re-parsed.
- Arbitrary local-file reads by design (`load_tile_icon`, `load_frame_image`).
- Outbound fetchers accept any host; only image size/content-type and font URL host are limited.
- Spotify OAuth has no `state` check; callback is a one-shot loopback server on port 3937.
- No single-instance guard — two instances share state, caches and the OAuth port.

### Platform / packaging
- Windows-only in practice (`wasapi`, `vosk` unconditional); macOS/Linux builds unsupported.
- `libvosk.dll` + MinGW runtime DLLs are bundled, but `resources/vosk/NOTICE.txt` is **not** in
  `bundle.resources`.
- Product descriptions in `tauri.conf.json`/`Cargo.toml` still mention the removed healthcheck.
- LibreTranslate image is pinned to `:latest` (non-reproducible).

### Data / performance
- Image and favicon disk caches never evict; lyrics/translation caches clear wholesale at caps.
- `save_state` and vocab writes are in place (not atomic); lyrics caches and backups use
  tmp+rename.
- `get_system_stats` blocks 300 ms per call and is polled every 2 s.
- Large Vosk models (up to ~1.9 GB) download from `alphacephei.com` without checksum.
- No schema version/migrations; import validates only the skeleton.
- No Rust timers; all scheduling is frontend-driven (hidden tiles are paused).
- `main.js` is a ~9,850-line monolith with no unit tests for state/grid/settings/drill.

### UX/dead code
- Weather coordinates are not validated; several older error paths use `alert()`.
- Grid collision resolution is anchor-relative (gaps can remain; no global compaction).
- Dead: `state.previewWidth`, per-tile `tileBg` (no writer), unused `spotify_transfer` and vocab
  batch wrappers, unused SVG/country-PNG assets.

## Phase 3 backlog

- Offline/stale-data badges for remote tiles.
- Formal play-test of acceptance criteria (now AC-001..056).
- macOS/Linux support (requires removing Windows-only audio or gating it).
- Multi-monitor/status-bar improvements.
- Weather forecast detail / unit selection.
- Security hardening: CSP, validate `open_url`, bound remote response sizes, add OAuth `state`,
  single-instance lock.
- Packaging: bundle Vosk `NOTICE`, refresh product metadata, pin the LibreTranslate image.

## How to verify a claim

```powershell
# command inventory
Select-String -Path src-tauri/src/*.rs -Pattern '#\[tauri::command\]' | Measure-Object
# tile kinds / themes / presets
Select-String -Path src/main.js -Pattern 'KIND_DEFAULTS|^const THEMES|DESIGN_PRESETS'
# deck size
(Get-Content src-tauri/resources/cards.csv | Measure-Object -Line).Lines
# tests
npm run test:lyrics
cd src-tauri; cargo test
```
