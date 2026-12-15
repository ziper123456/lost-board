# PR #72 review follow-up fixes

> Branch: `fix/pr-72-review-followups` — [PR #73](https://github.com/ziper123456/lost-board/pull/73)
> Base: `feat/lyrical-cinema` (PR #72), reviewed at `a18cced` / report committed at `5a188ee`.
> Scope: every finding in [`PR-72-lyrical-cinema.md`](PR-72-lyrical-cinema.md).
> Updated: 2026-12-14.

## Status matrix

| Finding | Status | Change |
|---|---|---|
| **C1** WASAPI capture cannot stop; stop joins forever | **Fixed** | `spectrum.rs` now owns `{handle, stop, running}` in one state machine; stop sets the worker flag, joins, and serializes start/stop. Exit calls a synchronous `stop_on_exit()`. Live test: 5 start/stop cycles resolve in the running app. |
| **C2** Unvalidated settings interpolated into `innerHTML` | **Fixed** | `normalizeSettings()` coerces/clamps every persisted field, validates enums/colors/booleans, migrates once (`settingsVersion: 2`), and is used by both the app and Cinema settings. All setting values are escaped; `data-cinema-face` is attribute-escaped. Hostile-value probe returns defaults and inserts no HTML. |
| **M1** Sync offsets wiped on track change/pause | **Fixed** | `LyricsClock.reset()` no longer clears `offsetMs`; the renderer re-applies `totalOffset()` after every reset/sample. Core tests cover pause/resume/reset survival. |
| **M2** 1.5-4 s backward seeks never snap | **Fixed** | Seek detection uses the *reported* position moving backwards: a clear rewind (>1.5 s) snaps immediately, 1–1.5 s is confirmed on the next lower report, and one-off jitter is ignored. Stale/quantised SMTC reports that repeat an old position while playback advances keep predicting forward instead of snapping the clock (and line index) backwards. Core tests cover 3 s/confirmed rewinds, jitter, stale and 2 s-quantised reports. |
| **M3** `lyrics_get` could discard a plain exact match | **Fixed** | Search results only replace the exact match when they are synced or no exact result exists; a `None` search result no longer overwrites a valid plain result. |
| **M4** Plain/no-sync retry loop and 60 s stage reload | **Fixed** | Failed plain retries persist the `-plain` marker and return/update the cache; Cinema only retries loads that actually failed (`lyricsRetryable` survives `finishLyrics` for the 60 s health tick), not stable plain/instrumental/negative states. |
| **M5** Empty state kept stale lyrics/HUD and rebuilt every 1.5 s | **Fixed** | Entering idle invalidates `lyricsToken`, clears lyrics/romanization/art/background/clock, clears status/remove UI, builds the card once, and hides it when a track starts. HUD visibility now requires a track. |
| **M6** Spotify artwork taints the canvas / stale cover | **Fixed** | `softenArt`/`extractArtAccent` set `crossOrigin`; a new track shows its direct cover immediately, clears processed-art state, and falls back cleanly if CORS/decode fails. |
| **M7** Local LRC import not round-trip safe | **Fixed** | Import is async (`AsyncFileDialog` + `spawn_blocking`), capped at 2 MB, decodes UTF-8/UTF-16/legacy via `encoding_rs` + `chardetng`, stores an album/duration-independent title+artist local key (legacy keys still match), and propagates persistence errors with rollback to the previous entries. A `Remove LRC` button now appears when local lyrics are active; `lyrics_local_remove` is wired through `ctx.native.lyricsLocalRemove`; import/remove failures show in the Cinema status line. |
| **M8** Zero values ignored on sliders | **Fixed** | `dim`, `cameraAmount`, `chaos` and `intensity` use finite-number fallbacks, so 0 is honored (verified live: dim 0 → `--lc-dim: 0`). The Minimal preset now is minimal. |
| **M9** Romanization race/stale caches/RO state | **Fixed** | Cinema resolves into a local variable before assigning `romanLang`; romanization/translation caches include a lyric content fingerprint; both the renderer caches and Cinema’s module cache are bounded and invalidated on import/remove; unchanged lines keep their word timings; romaji credit lines are filtered; RO button refreshes on reset/no-lyric paths and its tooltip is correct. |
| **M10** SMTC thumbnail failures retried every 500 ms | **Fixed** | Every no-art path (`Thumbnail`, zero size, input/reader/load/read/decode failures) negative-caches the cache key. `wait()` checks `AsyncStatus` and returns completed errors immediately instead of sleeping to a fake timeout. |
| **M11** Timestamped blank lines leaked into shared lyric views | **Fixed** | Shared Lyrics/Focus loaders filter blank synced lines before rendering/translating; Cinema still uses timestamped breaks through `prepLines`. |
| **Core minors** split phantom unit, long-line one-pass/numeric words, null/mixed-CJK tokenization, prototype-keyed maps, RTL wheel | **Fixed** | Repeated 14-token splitting with numeric/object word times, CJK-safe whitespace trimming, null-safe tokenization, own-property checks/`Object.create(null)` maps, mirrored `wheel.cx`/`theta`; tests added. |
| **Rust minors** word-tag offset/CJK text, timestamp overflow, `&` artist split, mood cache/keyring, image limits, COM guard | **Fixed** | Word timestamps receive `[offset:]`; enhanced-LRC display text preserves original spacing; time math is checked; artist names keep `&`; mood cache is duration-keyed/bounded and keyring work is off-thread; decoded images are limited to 4096×4096/64 MB and cover bodies stream to an 8 MB cap; COM init is RAII and errors are surfaced. |
| **Renderer minors** reduced motion, timers, per-frame writes, invert, accessibility, WordSync FX, artwork races, migration, settings remount, audio gate | **Fixed** | Reduced-motion CSS/JS + media-query listener; tracked camera/stream timers; cached title/artist/progress/glow writes + scoped duplicate sweep; invert survives reduced/low-power and empty state; visible settings affordance, hoverable sync bar, RO aria-label; word FX disabled with wordSync; stale artwork finally-guards; legacy migration runs once for unversioned state and preserves a chosen `pauseMode`; the backward-seek jump threshold matches `LyricsClock` snapping; `setSettings()` applies changes without remounting; reactivity 1-9 does not start capture. |
| **CI missing** | **Fixed** | `.github/workflows/tests.yml` runs Node tests on Ubuntu and `cargo test` on Windows. |
| **Playwright claim / stale PR body** | **Documented** | No Playwright suite exists in the repository; the PR description is corrected rather than claiming it. |

## Validation

```powershell
npm run test:cinema      # pass
npm run test:lyrics      # pass
npm run test:colors      # pass
npm run test:palette     # pass
npm run test:backup      # pass
cd src-tauri; cargo test # 57 passed
node --check src/lyrical-cinema.js; node --check src/lyrics-cinema-core.js; node --check src/main.js; node --check src/lyrics.js
```

Live app checks (WebView2 CDP):

- `cinema_audio_start` → `cinema_audio_stop` resolves; repeated 5× with no timeout.
- Hostile settings (`chaos: '"><img ...>'`, invalid typeface/enums/colors) normalize to defaults and render no injected HTML.
- Cinema settings apply in place (`__appHandle.setSettings`): same mounted element, dim 0 honored, typeface/invert update immediately.
- Cached `diag` line still renders 1 main + 4 ghost units; provenance status and RO visibility still correct.

## Remaining / deliberate

- The mocked Playwright checks described in the original PR body were never committed. The PR description is updated to remove that claim; no browser test dependency was added.
- CI runs the existing unit suites only; no JS-DOM/browser harness is included.
