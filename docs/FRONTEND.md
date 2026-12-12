# Frontend reference (plain JS)

> Source of truth: `src/main.js` (≈9,850 lines), `src/index.html`, `src/styles.css`,
> `src/spotify-app.js`, `src/drill.html`, and the helper modules. There is **no bundler, no
> framework, no TypeScript**; scripts are loaded as plain `<script>` tags and share globals.
>
> Last verified: 2026-12-12 against commit `f518bc9`.

## 1. Boot and module layout

`src/index.html` loads, in order: `lunar.js` → `holidays.js` → `colors.js` → `lyrics.js` →
`backup.js` → `palette.js` → `spotify-app.js` → `main.js`.

Helper modules expose globals:

| File | Global | Purpose |
|---|---|---|
| `lunar.js` | `Lunar` | Vietnamese lunar calendar + moon phase (UTC+7) |
| `holidays.js` | `Holidays` | Offline VN/DE/PK holiday tables |
| `colors.js` | `Colors` | Colour math / palette helpers |
| `lyrics.js` | `LyricsUtil` | LRC parsing, active-line search, focus windows |
| `backup.js` | `BackupUtil` | Backup scheduling helpers |
| `palette.js` | `PaletteUtil` | Quick-palette scoring/grouping |
| `spotify-app.js` | `LostBoardApps.spotify` | Full-screen Spotify app (`mount`/`unmount`) |
| `conjugate.js` | `window.Conjugate` | Spanish/German conjugation tables (drill) |
| `vocab-match.js` | `window.VocabMatch` | Article-aware answer matching (drill) |
| `vocab-context.js` | `window.VocabContext` | Masked example/context rendering (drill) |
| `main.js` | — | Everything else: state, grid, tiles, settings, theming, scheduler |

`main.js` module-scope boot:

1. Reads `localStorage["lost-board.state.v1"]` synchronously into `state` (provisional/offline).
2. Defines `DEFAULT_STATE`, `THEMES`, DOM refs, timer registry, playback poller, grid geometry.
3. Wires every settings control and `setInterval(vocabTick, 30_000)` at top level.
4. Calls `initialize()`:
   - Tauri `load_state` → merge over a clone of `DEFAULT_STATE`; save defaults on first run.
   - Register OS drag/drop, restore zoom/theme/background mode/fullscreen.
   - `render()`, app bar, tabs settings, backup scheduler.

`drill.html` is a separate page with its own inline script: it pulls popup theme/config, then
runs one of three modes — `review` (`vocab_due_batch`), `practice` (`vocab_practice_batch`) or
`lyrics` (`vocab_lyrics_batch`).

## 2. State and persistence

`state` is one plain object persisted **twice** on every `saveState()`:

1. `localStorage["lost-board.state.v1"]` (offline/browser fallback).
2. Tauri `save_state` → `%APPDATA%\dev.lostboard.app\dashboard-state.json` (authoritative).

On boot the Tauri state replaces localStorage when present. There is no periodic autosave; writes
are event-driven. Slider inputs debounce: Design 300 ms, Spotify app layout 300 ms, Vocab
speech controls 400 ms. Checkpoints/backups run on a 1-minute scheduler.

Core shape (see `DEFAULT_STATE` in `main.js`):

```js
{
  columns: 12, zoom: 1, theme: "dark", cornerRadius: 10,
  wall: false, backgroundMode: false,
  windowDefaults: { fullscreen: false, monitor: "" },
  viewTabs: { active: 1, slots: [{ slot: 1, app: "board" }, …9] },
  apps: {},                       // apps.spotify settings/lyrics/artist cache
  lyricsOffsets: {},              // trackKey → ms
  lyricsTranslate: false, lyricsDeeplFallback: false,
  lyricsLang: {}, lyricsTargets: {},   // per-track source / source→targets
  backup: { enabled, dir, schedule, time, lastExportAt, lastError, lastErrorAt },
  captions: { lang, deviceId, autoSave, saveDir, finalizeMs,
              translation: { target, provider, libreUrl, allowCloudFallback,
                             keepRunning, cleanup } },
  design: {},                     // design-token overrides
  vocab: {},                      // popup config + Rust-owned SRS keys
  memeCollection: [], memeTop100: [], memeSearchEngine, memeOutputDir,
  compartments: [ { id, kind, title, x, y, w, h, data?, …styling } ]
}
```

Per-tile common fields: `collapsed`, `collapsible`, `hideHeader`, `icon {type,value}`,
`iconColor`, `headerColor`, `contentColor`, `borderColor`, `borderWidth`, `radius`, `shadow`,
`fontSize`, `fontWeight`, `bgFrom`, `bgTo`, `bgAngle`, `tileBg`.

Rust protects its own `vocab` keys (`srs`, `srsEnabled`, `snoozeUntil`, `lastPopupAt`, `hidden`)
from main-window saves, so drill progress is never clobbered.

## 3. Grid and rendering

- Fixed-column absolute grid: `ROW_H = 44`, `GUTTER = 8`; `x/w` in columns, `y/h` in rows.
- Canvas widens to `viewport / zoom` when zoomed out so the scaled board still fills the window.
- Drag/resize via mouse events on `#dashboard`, snapped to cells; collision resolution pushes
  overlapping tiles down (anchor-relative, not a global compaction).
- Zoom 0.3–3 via CSS `transform: scale()`.
- `render()` reuses tile elements; header/body rebuild only when their signature strings change.
  Collapsed tiles become header bars (optional floating overlays).
- `renderCompartmentBody` is a **15-branch if/else dispatcher** — there is no tile registry.
  Adding a kind touches ~8 places (`KIND_DEFAULTS`, add menus, `KIND_TAB`, `KIND_LABELS`,
  render dispatch, settings dispatch, `activateTab`, `openTileSettings`).
- Body-scoped timers are registered with `addTimer(body, …)` and cleared on collapse, tab switch,
  re-render, and when switching to a full-screen app tab (`pauseBoardBodies()`).
- App tabs mount `LostBoardApps[id].mount/unmount` full-screen under the top bar.

## 4. Tile types (15)

| Kind | Default title | Main data | What it does |
|---|---|---|---|
| `launcher` | Folders & Files | `items[{kind,label,path}]` | Open folders/files via OS association; OS drag-drop adds items; missing paths marked red. |
| `project` | Projects | `roots[{path,name,color,collapsed,projects[{folder,solution}]}]` | Scan repo roots; Folder + Solution buttons per project; re-scan; manual overrides. |
| `bookmarks` | Bookmarks | `urls[{title,url}]` | Favicon + host; open in browser. |
| `azure` | Azure DevOps | `{org,project,repos[{label,repo}]}` | Per-repo PR / Files deep links. |
| `weather` | Weather | `{location:{name,lat,lon}}` | Open-Meteo current conditions + animated card + **one** local clock per tile. |
| `news` | News | `feeds[{label,url}]` | Independent RSS fetches, per-feed error states, success caching. |
| `translate` | Translate | `langs[3]` | Three fields, translate one into the other two via DeepL. |
| `frame` | Frame | `{path, fit}` | Local image/GIF, cover/contain/stretch. |
| `spotify` | Spotify | `{blur,brightness}` | Album-art hero, transport, shuffle/repeat/volume/seek, queue jump, interpolated progress. |
| `lyrics` | Lyrics | `{prevLines,nextLines,offsetMs,align,full,contextOpacity,contextScale}` | LRCLIB/lyrics.ovh synced/plain lyrics, Focus and Full modes, per-track offsets, up to 2 translations. |
| `caption` | Captions | `{split}` | WASAPI loopback → Vosk transcript, model/device controls, optional split translation, save/open. |
| `vocab` | Vocab | `{intervalSec,speak,voices,volume,rate}` | Rotating flashcard batch, EN→ES→DE speech, due stats, practice drill. |
| `meme` | Memes | `{intervalSec}` | imgflip top-100 + curated rotation, focus view, caption/export (GIF/PNG), search/add. |
| `calendar` | Calendar | `{weekStart,moonPhase,holidays{}}` | Bilingual month grid, lunar date, moon phase, VN/DE/PK holidays. |
| `system` | System | `{disks[]}` | CPU/RAM, selected disks, battery, uptime; 2 s polling. |

`healthcheck` no longer exists. Unknown kinds render a scaffold placeholder (hand-edited state
only).

## 5. Settings (20 tabs)

`grid, design, folders, bookmarks, azure, spotify, lyrics, cinema, weather, news, translate, frame,
projects, vocab, meme, calendar, captions, system, backup, config`.

- **Grid** — columns 4–24, theme, radius, tool-wall background, zoom, fullscreen + monitor,
  background mode, autostart, app-tab slots 1–9, add-tile form.
- **Design** — 6 presets; dynamic Spotify cover colours; background/panels/borders/radius;
  typography (system + Google Fonts); buttons/rows/inputs; tile shadow; accent; scrollbar;
  transitions. Every token has a reset. Sliders live-apply and debounce persistence.
- **Content tabs** — shared tile picker, CRUD lists, and the common Collapsible / Hide-header /
  Icon / colours / decoration rows.
- **Vocab** — rotation + speech, popup cadence/quiet hours/position/height/monitor, category and
  POS filters, session sizes, hard-word priority, hidden cards, SRS toggle/reset, mastery table.
- **Captions** — Vosk model catalog/download, device, finalize pause, auto-save folder,
  LibreTranslate start/stop/test, cloud fallback, keep-running, opencode cleanup.
- **Backup** — enable, folder, cadence (4h/daily/weekly/monthly), time, export now, status.
- **Config** — export/import JSON; shows whether DeepL and Spotify are configured locally.

Validation is mostly frontend clamps; config import is validated by Rust (with `.bak`).

## 6. Theming and tokens

- 12 themes: `dark, light, cozy, midnight, emerald, amber, dracula, nord, solarizedDark,
  solarizedLight, rosePine, gruvbox`.
- `applyAppearance()` writes ~40 CSS variables on `:root` (`--bg`, `--panel`, `--border`,
  `--text`, `--muted`, `--accent`, radii, button/input/tile tokens, fonts, scrollbar,
  transition, board background) plus `html[data-theme]` and `color-scheme`.
- Per-tile variables (`--tile-header`, `--tile-content`, `--tile-border`, `--tile-radius`,
  `--tile-shadow`, `--tile-font-size`, `--tile-font-weight`, `--tile-bg`) are set during render.
- Cozy rotates four pastel tints per stable tile index.
- Optional dynamic palette derives accent/secondary from the current Spotify cover and blends it
  into background/surfaces/borders.
- The drill popup receives the serialized `:root{…}` token block via `set_popup_theme` and its
  Google Font CSS via `set_popup_font_css`.
- The full-screen Spotify app has its own variables (`--sp-font-size`, `--sp-vinyl-w`,
  `--sp-lyrics-font`, `--sp-focus-lyrics-font`, `--sp-lyrics-h`, `--sp-split`, cover-derived
  `--sp-art-*`, `--sp-hero-bg`, `--sp-tonearm-angle`).

## 7. Interactions

- **Keyboard:** `Ctrl/Cmd+1..9` app tabs, `Ctrl+Space` quick palette, `F11` fullscreen,
  `Escape` back-out (palette → preview → app bar).
- **Spotify app:** `Ctrl/Cmd+K`/`Ctrl/Cmd+S` or `/` search, `F` focus mode, `Escape` close.
- **Context menus:** tile menu (Open/Collapse, Hide header, Preview, Settings, Rename, Duplicate,
  Remove) and empty-grid “Add a tile”. Delete confirmations use an in-app dialog, not `confirm()`.
- **Quick palette:** grouped Places / Tiles / Commands with fuzzy scoring; `Shift+Enter` previews
  a tile; commands include open settings, add tile, reset zoom, fullscreen, toggle tool wall.
- **Preview:** launcher/bookmarks/azure/projects get a desktop-style icon grid; other tiles render
  read-only.
- **App tabs:** a thin top hotspot reveals the tab bar; the Spotify app can hide it in focus mode.

## 8. Network calls

Direct `fetch()` from the frontend (CORS-permitted APIs only):

| URL | Use | Fallback |
|---|---|---|
| `api.open-meteo.com/v1/forecast` | Weather | “Weather unavailable” message |
| `geocoding-api.open-meteo.com/v1/search` | City → lat/lon | Alert |
| `api.imgflip.com/get_memes` | Meme templates (1-day cache) | Keep previous list / collection |

Everything else goes through Rust: Spotify Web API, LRCLIB/lyrics.ovh, DeepL, RSS, favicons,
Google Fonts, meme image bytes, Wikidata/Wikipedia artist info, caption translation
(LibreTranslate/DeepL), and opencode-based lyric/caption translation.

## 9. Major subsystems

- **Spotify** — tile + full-screen turntable app: shared 5 s/2.5 s playback poller, local progress
  interpolation, queue jump with paced-skip fallback, search with stale-response guards, artist
  panel (top tracks + Wikidata bio/links, 24 h cache), cover rack, playlist drawer, splitter,
  focus mode with optional idle auto-focus. The board lyrics renderer is reused in-app.
- **LyricalCinema** — app tab (registered by `lyrical-cinema.js`) with SMTC any-player input,
  a 38-layout/22-transition deterministic renderer (`lyrics-cinema-core.js`), word-by-word
  reveal, `LyricsClock`, local `.lrc` import, album palette, HUD/clock, reduced-motion and
  auto-degrade. Implemented: layouts, transitions, clock, SMTC metadata/timeline, local LRC.
  Pending: SMTC artwork, audio reactivity, camera modes beyond drift, sections/mood.
- **Lyrics** — LRC parse, binary-search active line, focus/plain modes, scroll-follow, leaving-line
  animation, per-track offsets, auto language detection, two translation targets, opencode
  primary + optional DeepL, cached translations.
- **Vocab + SRS** — rotating tile batch; drill popup in review/practice/lyrics mode; SM-2 in Rust;
  article-aware matching; masked context; conjugation; detail pane; hide/undo; snooze; mastery
  stats; hidden-card manager; quiet hours and cadence.
- **Captions** — WASAPI loopback + Vosk; model manager; transcript save; split translated view with
  retry and opencode “Fix”; Docker lifecycle for LibreTranslate.
- **Memes** — rotation, focus editor with top/bottom captions, original/GIF/PNG export, image
  search, add URL/file, drop zone, collection (references only, max 200).
- **Calendar** — dependency-free lunar math and offline holiday tables; midnight repaint.

## 10. Known frontend gaps

- `main.js` is a 9,850-line monolith; no modules/tests for state, grid, settings, or drill inline
  script. Pure helpers (`conjugate`, `match`, `context`, `colors`, `lyrics`, `backup`, `palette`)
  have Node tests.
- Dead/vestigial: `state.previewWidth`, per-tile `tileBg` (no writer), unused `spotify_transfer`
  and vocab batch wrappers, unused `settings.svg` / `azuredevops.svg` / country PNGs.
- Weather coordinates are `parseFloat`ed without validation; errors surface as alerts in several
  older paths.
- Collision resolution is anchor-relative and can leave gaps; no global compaction.
- Board does not repaint while an app tab is active (some editors work around it).
- `csp: null` in Tauri; the webview is the only boundary.
