# lost-board

A single-user, local-only **Windows desktop dashboard** built with Tauri v2. It replaces a browser
start page with a customizable grid of live tiles: launch folders/solutions, scan repo roots, jump
to Azure DevOps, control Spotify (tile + full-screen app), read synced lyrics, drill vocabulary
with spaced repetition, rotate memes, caption system audio, and keep weather, news, a Vietnamese
lunar calendar, translations, photos and system stats on one board.

No account, no cloud sync, no telemetry, no server.

**[Current status & feature inventory →](docs/STATUS.md)** · **[Architecture →](docs/ARCHITECTURE.md)**

## Highlights

- **15 tile kinds** — Folders & Files, Projects, Bookmarks, Azure DevOps, Weather, News,
  Translate, Frame, Spotify, Lyrics, Captions, Vocab, Memes, Calendar, System.
- **12 themes + design tokens** — Cozy pastel rotation, 6 design presets, Google Fonts,
  per-tile colours/radius/shadow/typography, optional dynamic colours from the Spotify cover.
- **Spotify done twice** — compact tile and a full-screen app tab with turntable/tonearm,
  search, playlists, artist rail, queue and focus mode with idle auto-focus.
- **Lyrics** — LRCLIB synced lyrics with `lyrics.ovh` fallback, Focus/Full modes, per-track
  offsets, two translation targets (opencode LLM primary, DeepL fallback).
- **LyricalCinema** (in progress) — full-screen kinetic-typography app tab for **any Windows
  player** via SMTC: 38 layouts, 22 transitions, word-by-word reveal, local `.lrc` import,
  album palette, idle clock, reduced motion.
- **Vocab SRS** — 10,090-card deck, SM-2 scheduling, mastery buckets, capped sessions,
  struggling-first practice, hidden cards, masked context, conjugation, speech, drill popup.
- **Live captions** — WASAPI render-loopback + Vosk, 10 downloadable language packs,
  transcripts saved as Markdown, optional local LibreTranslate split view.
- **Desktop integration** — tray, autostart, fullscreen-on-launch + monitor choice,
  background mode (always-on-bottom/skip-taskbar), quick palette (`Ctrl+Space`), app tabs
  (`Ctrl+1..9`), scheduled backups and config export/import.

## Quick start

Prerequisites: Node 18+, Rust stable (MSVC), **Visual Studio Build Tools 2022 with “Desktop
development with C++”** (the MSVC linker is required). Optional: Docker Desktop for local caption
translation and the `opencode` CLI for LLM lyric/caption translation. Details in
[docs/OPERATIONS.md](docs/OPERATIONS.md).

```powershell
npm install
npm run dev      # serves src/ on :1420 and starts the Tauri app
npm run build    # release binary + installers under src-tauri/target/release/
```

Plain-browser UI prototyping (native calls unavailable): `npm run dev:frontend` → http://localhost:1420.

### Spotify setup

1. Create a Spotify developer app and add the redirect URI **exactly**
   `http://127.0.0.1:3937/callback`.
2. Settings → Spotify → paste the client ID → Connect (PKCE, no client secret).
3. Playback control needs Spotify Premium/Connect; the callback port must be free and only one
   app instance should run.

## Documentation

| Doc | Contents |
|---|---|
| **[docs/STATUS.md](docs/STATUS.md)** | Canonical feature inventory, recent PRs, known gaps, Phase 3 backlog |
| **[docs/PARITY.md](docs/PARITY.md)** | Wallpaper reimplementation tracker: weighted percentages per functionality |
| **[docs/reviews/PR-72-lyrical-cinema.md](docs/reviews/PR-72-lyrical-cinema.md)** | Deep review of PR #72 (LyricalCinema): findings, evidence, test gaps, merge order |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Process/window model, data flows, persistence, security, extension points |
| [docs/BACKEND.md](docs/BACKEND.md) | All 120 Tauri commands, state schema, caches, background services, build |
| [docs/FRONTEND.md](docs/FRONTEND.md) | Boot sequence, state shape, 15 tile types, settings, theming, shortcuts, network |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Prereqs, run/build, tests, data locations, backup/restore, troubleshooting |
| [docs/proposals/lyrics-cinema.md](docs/proposals/lyrics-cinema.md) | Proposal: kinetic “Cinema” lyrics mode (implemented in PR #72; see review above) |
| [spec.md](spec.md) | Historical requirements (EARS/AC). Partly predates current code — see STATUS |
| [PLAN.md](PLAN.md) | Historical roadmap through Phase 2; Phase 3 backlog |
| [REVIEW.md](REVIEW.md) | Historical code-review log (through PR #58) |
| [plans/](plans/) | Per-feature implementation plans and corrections logs (archive) |

## Project layout

```
src/                         # frontend, shipped as-is (no bundler)
  index.html                 # shell: top bar, grid, settings, palette, preview
  main.js                    # state, grid, 15 tile renderers, settings, theming, schedulers
  styles.css                 # tokens + layout + tile styling
  spotify-app.js/.css        # full-screen Spotify app tab (turntable, search, artist rail)
  lyrical-cinema.js/.css     # LyricalCinema app tab (SMTC, HUD, render loop)
  lyrics-cinema-core.js      # pure: 38 layouts, 22 transitions, clock, word timing
  drill.html                 # vocab drill popup (review / practice / lyrics)
  conjugate.js               # ES/DE conjugation (drill)
  vocab-match.js             # article-aware answer matching (drill)
  vocab-context.js           # masked example/context (drill)
  lyrics.js                  # LRC parsing / active-line math / focus windows
  palette.js                 # quick-palette scoring
  backup.js                  # backup schedule helpers
  colors.js                  # colour math for dynamic palettes
  lunar.js / holidays.js     # Vietnamese lunar calendar + VN/DE/PK holidays
  gifs/                      # bundled meme/frame assets

src-tauri/                   # Rust backend
  src/lib.rs                 # ~120 commands, state, Spotify, lyrics, vocab, tray, windows
  src/captions.rs            # WASAPI loopback + Vosk engine + model manager
  src/captions_translate.rs  # LibreTranslate/Docker lifecycle + DeepL fallback + polish
  src/media.rs               # Windows SMTC any-player metadata/timeline bridge
  src/bin/caption_spike.rs   # developer-only audio spike binary
  build.rs                   # extracts/links the bundled Vosk SDK on Windows
  tauri.conf.json            # window, bundle resources, CSP
  capabilities/              # main + drill window permissions
  resources/cards.csv        # 10,090-card vocabulary deck
  resources/cards-extra.json # 4.38 MB enrichment (pos, articles, examples, notes)
  resources/vosk/            # committed Vosk SDK zip (extracted at build time)

scripts/                     # Node tests + vocabulary data pipeline
docs/                        # current architecture/API/ops/status docs
spec.md PLAN.md REVIEW.md    # historical project records
plans/                       # historical implementation plans
```

## Tests and data tools

```powershell
npm run test:conjugate   # + test:match, test:context, test:colors, test:lyrics, test:backup
node scripts/test-palette.cjs   # or: npm run test:palette
cd src-tauri; cargo test              # 40 tests: SM-2, batches, backup, LRC, captions, translation
```

Vocabulary pipeline (offline, developer-only): `npm run enrich`, `repair:vocab`, `dedupe:vocab`,
`audit:vocab`, `audit:vocab:llm`, `apply:vocab`, `fix:audit-translations`.

## Data and privacy

- Config: `%APPDATA%\dev.lostboard.app\dashboard-state.json` (+ `.json.bak`).
- Caches: lyrics, translations, images, favicons, Google Fonts, transcripts, Vosk models — same
  directory.
- Secrets (DeepL key, Spotify client ID/tokens): **Windows Credential Manager**, service
  `lost-board`. Never exported, never included in backups.
- Backups: user-chosen folder, `lost-board-backup-*.json`, newest 30 kept.
- Outbound calls: Spotify, LRCLIB/lyrics.ovh, Open-Meteo, RSS feeds, imgflip, DuckDuckGo icons,
  Google Fonts, Wikidata/Wikipedia, DeepL (optional), `opencode` CLI (optional), LibreTranslate
  (local Docker), alphacephei.com (Vosk models).

## Known limitations

Windows-first (WASAPI/Vosk are unconditional), `csp: null`, unvalidated `open_url`,
no single-instance lock, unbounded image/favicon caches, no schema migrations, and no
close-to-tray. Full list and security notes: [docs/STATUS.md](docs/STATUS.md#known-gaps-and-accepted-risks).
