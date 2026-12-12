# Operations: setup, run, test, recovery

> Verified 2026-12-12 on Windows. The app is Windows-first; macOS/Linux builds are not currently
> supported end-to-end (WASAPI/Vosk deps).

## 1. Prerequisites

| Requirement | Why | Check |
|---|---|---|
| Node.js 18+ | Tauri CLI + `serve` dev server | `node -v` |
| Rust stable (MSVC toolchain) | Backend | `rustc -V`, `cargo -V` |
| Visual Studio Build Tools 2022 + **Desktop development with C++** | MSVC `link.exe`; Rust cannot link without it | `vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath` |
| WebView2 Runtime | Tauri webview (preinstalled on current Windows 10/11) | — |
| Docker Desktop (optional) | Local LibreTranslate for caption translation | `docker version` |
| `opencode` CLI (optional) | LLM lyric translation / caption polish | `opencode --version` |
| Internet | Spotify, lyrics, weather, news, fonts | — |

If `cargo` is installed but not on PATH, prepend `%USERPROFILE%\.cargo\bin` for the session:

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
```

## 2. Install and run

```powershell
npm install        # Tauri CLI + serve
npm run dev        # starts `serve src --listen 1420` and the Tauri app
```

- First run compiles ~600 crates; later runs are incremental.
- `build.rs` extracts the bundled Vosk SDK on Windows into
  `src-tauri/resources/vosk/extracted/` (git-ignored).
- The dev app persists to the same `%APPDATA%\dev.lostboard.app` as release builds.
- Plain-browser prototyping (native calls stubbed/unavailable):

  ```powershell
  npm run dev:frontend     # http://localhost:1420
  ```

### Build a release bundle

```powershell
npm run build
```

Outputs under `src-tauri/target/release/` (installer + binary). The release profile is LTO,
single codegen unit, size-optimized, stripped.

## 3. Tests

Only pure frontend helpers and selected Rust logic are covered. There is **no** test for
`main.js`, `drill.html`'s inline script, or Tauri command integration.

```powershell
npm run test:conjugate   # scripts/test-conjugate.cjs
npm run test:match       # scripts/test-match.cjs
npm run test:context     # scripts/test-context.cjs
npm run test:colors      # scripts/test-colors.cjs
npm run test:palette     # scripts/test-palette.cjs
npm run test:lyrics      # scripts/test-lyrics.cjs
npm run test:backup      # scripts/test-backup.cjs
cd src-tauri; cargo test # SM-2, backup, palette, LRC, captions, translation
```

Vocab data tooling (offline scripts, not shipped):

```powershell
npm run enrich
npm run repair:vocab
npm run dedupe:vocab
npm run audit:vocab          # --check
npm run audit:vocab:llm
npm run apply:vocab
npm run fix:audit-translations
```

## 4. Data locations and reset

Windows app-data directory: `%APPDATA%\dev.lostboard.app`.

| Item | Path |
|---|---|
| Config | `dashboard-state.json` (backup `.json.bak`) |
| Lyrics caches | `lyrics-cache.json`, `lyrics-translations.json` |
| Image/favicon/font caches | `images\`, `favicons\`, `google-fonts\` |
| Transcripts | `captions\captions-*.md` |
| Vosk models | `models\vosk\` |
| Secrets | Windows Credential Manager → service `lost-board` |

Reset the whole dashboard (destructive): quit the app, rename/delete
`dashboard-state.json`, relaunch. Reset only vocab SRS: Settings → Vocab → Reset SRS.
Clear Spotify/DeepL credentials: disconnect/re-enter them in Settings (or delete the
`lost-board` credentials in Windows Credential Manager).

### Backup, export, import

- **Backup**: Settings → Backup — choose a folder, schedule (4 h/daily/weekly/monthly) and time.
  Each bundle contains state + all localStorage + lyric caches; newest 30 are kept. Manual
  “Export now” is available.
- **Config export/import**: Settings → Config. Export writes raw state JSON; import validates,
  backs up the previous file to `.json.bak`, and overwrites. Secrets are never included.
- **Lyrics translation cache**: Settings → Lyrics → export/import.

## 5. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `linker 'link.exe' not found` | Install VS Build Tools with “Desktop development with C++”, then reopen the shell. |
| `cargo` not recognized | Add `%USERPROFILE%\.cargo\bin` to PATH (or restart the terminal). |
| App opens but tiles are empty | Dev server not running / port 1420 busy; `npm run dev` should start `serve`. |
| Spotify Connect fails | Redirect URI must be exactly `http://127.0.0.1:3937/callback` in the Spotify app; port 3937 must be free; only one app instance. |
| Spotify “connected” but no metadata | Playback must be active on some device; the Web API returns 204 with no active player. |
| Lyrics missing | LRCLIB has no match; plain lyrics fall back to lyrics.ovh. Check Settings → Lyrics offset/language. |
| Translation returns errors | `opencode` CLI missing/not on PATH (or set `OPENCODE_BIN`); DeepL key absent unless fallback enabled. |
| Caption translation unavailable | Docker Desktop not running / LibreTranslate not started (Settings → Captions → Test/Start). |
| Captions silent | Wrong output device, or nothing is playing (capture is render-loopback, not microphone). |
| Caption stale/behind | Vosk large models are slower; use a small model; backlog is capped at 4 s. |
| High CPU | Large Vosk model, heavy tile polling, or animated GIF memes; reduce tiles/zoom. |
| Config corrupt | The app renames the bad file to `dashboard-state.json.bak` and starts with defaults. |
| Second instance misbehaves | No single-instance guard exists; close all instances before OAuth or state edits. |
| Build fails on Vosk | Delete `src-tauri/resources/vosk/extracted/` and rebuild; the committed zip is the source. |

## 6. Dependency and environment knobs

- `OPENCODE_BIN` — absolute path to the opencode executable (otherwise resolved from standard
  Node global locations, then `cmd /C opencode`).
- Spotify client ID — Settings → Spotify (stored in the OS credential store, not in state).
- DeepL key — Settings → Translate/Lyrics (credential store).
- LibreTranslate endpoint — Settings → Captions; container port is discovered dynamically.
- Vosk model downloads come from `alphacephei.com`; Docker image is
  `libretranslate/libretranslate:latest`.

## 7. Release checklist

1. `npm install` and `npm run dev` on a clean machine (prereqs above).
2. Run the JS tests + `cargo test`.
3. `npm run build`; install the produced bundle and smoke-test: state persistence, tray,
   autostart, Spotify OAuth, captions, backup.
4. Verify `dashboard-state.json` compatibility (no schema version exists — imports are only
   skeleton-validated).
5. Update [STATUS.md](STATUS.md) and [docs/](.) when behavior changes.
