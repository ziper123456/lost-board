# PR #72 review — LyricalCinema app tab

| | |
|---|---|
| **PR** | [#72 — feat(cinema): LyricalCinema app tab with SMTC and kinetic lyrics](https://github.com/ziper123456/lost-board/pull/72) |
| **Branch** | `feat/lyrical-cinema` |
| **Reviewed commit** | `a18cced` (85 commits, 55 files, +11,391 / −61 vs `origin/main` at `70c5b72`) |
| **Review date** | 2026-12-14 |
| **Method** | `code-reviewer` skill (review checklist + spec-compliance pass against `docs/POLISH.md`, `docs/PARITY.md`, and the PR body) |
| **Verdict** | **Request Changes** |

> **Follow-up fixes:** branch `fix/pr-72-review-followups` — see
> [`PR-72-fixes.md`](PR-72-fixes.md) for the finding-by-finding fix matrix and validation.

## Summary

The PR delivers an ambitious, well-structured LyricalCinema app tab: a DOM-free composition
engine, a large renderer, SMTC/media integration, WASAPI spectrum capture, local LRC/word
timings, romanization, bundled fonts, and extensive documentation. The architecture is
generally sound and the test suites pass, but the branch is **not merge-ready**: the WASAPI
capture thread can never be stopped, sync offsets are silently discarded, and several
cache/state paths can hide or corrupt lyrics.

### Severity summary

- **2 Critical** — audio capture can never stop; stored settings allow HTML/JS injection in the privileged WebView.
- **11 Major** — sync-offset loss, seek recovery, lyric cache loss/retry loops, stale empty state, artwork CORS, local-LRC round trip, zero-value sliders, romanization races/caches, SMTC thumbnail retries, shared blank-line regression.
- **15 Minor clusters** — core edge cases, RTL stream wheel, enhanced-LRC details, reduced motion, timers, per-frame DOM churn, accessibility, docs drift.

### Spec / parity compliance

Delivered and present in the branch:

- App tab + Cinema settings tab, slots, presets, camera, choreography/mood toggles.
- Any Windows player via SMTC (`media.rs`), Spotify fallback, iTunes artwork fallback.
- 38 layouts + scatter, 22 transitions, word-by-word reveal, carry, word FX, sections, breaks.
- Camera modes, WASAPI reactivity, autosync (default on), invert + cover-safe filtering,
  original HUD geometry, provenance status, restored `diag` echoes, removed Hide/hidden state.
- LRCLIB + local `.lrc` only, enhanced-LRC/lyricsfile word timings, local JP/KR romanization,
  bundled OFL typefaces.

Gaps against stated behaviour:

- `docs/BACKEND.md` says the spectrum thread runs only while Cinema is mounted and stops/joins
  on stop; finding **C1** makes that false.
- Manual/global/per-track offsets are dropped after track change and pause/resume (**M1**).
- Local LRC cannot be removed in-app, persistence errors are ignored, and duration-keyed entries
  can miss (**M9**).
- Shared Lyrics/Focus views now receive timestamped blank lines they were not designed to
  render (**M11**).
- PR description is stale (autosync default, Rust test count, and mocked Playwright checks not
  present in the tree).

---

## Critical Issues (Must Fix)

### C1. WASAPI capture can never stop; `cinema_audio_stop` hangs and leaks the capture thread

`src-tauri/src/spectrum.rs:167-194`, `src-tauri/src/lib.rs:4543-4544`, `src/lyrical-cinema.js:3747`

```rust
// start_audio_sync: the Arc stop flag is moved into the thread and dropped
let stop = Arc::new(AtomicBool::new(false));
let stop_thread = stop.clone();
let join = thread::spawn(move || { capture_loop(app, stop_thread); ... });

// stop_audio_sync: sets RUNNING, which capture_loop never reads
RUNNING.store(false, ...);
if let Some(h) = handle().lock().unwrap().take() {
    let _ = h.join();   // blocks forever
}
```

- `capture_loop` loops on `stop.load(...)`, but `stop` is never set anywhere.
  `stop_audio_sync` only touches `RUNNING`, which the loop never reads.
- `h.join()` therefore blocks forever, holding the `HANDLE` mutex. Any later
  `cinema_audio_start` spawns a *new* capture thread and then deadlocks acquiring the same
  mutex, while the old thread keeps capturing and emitting `cinema-spectrum` events.
- Every Cinema unmount/remount leaks another capture thread. Tauri blocking-pool threads leak
  until commands stop running.
- Exit cleanup is also a no-op: `let _ = spectrum::cinema_audio_stop();` (`lib.rs:4544`) drops
  the async future without polling it.

**Fix:** store the stop flag beside the handle, set it before joining, release the mutex before
`join()`, and serialize start/stop through one state machine. Expose a synchronous
`stop_on_exit()` and call that from `RunEvent::Exit`.

### C2. Stored Cinema settings are interpolated into `innerHTML` without validation or escaping (privileged WebView XSS)

`src/main.js:1699-1712` (no validation, unlike `spotifyAppSettings`),
`src/main.js:9404-9405, 9529-9531, 9573-9575, 9615`, `src/lyrical-cinema.js:146`

```js
// main.js:9404
value="${s.chaos}" ... ${s.chaos}
// lyrical-cinema.js:146
<div class="lc-app ... data-cinema-face="${s.typeface || "auto"}">
```

`s.chaos`, `s.cameraAmount`, `s.intensity`, `s.reactivity`, `s.dim`, `s.infoSize`,
`s.hudLift`, `s.clockSize`, `s.offsetMs`, and `s.typeface` are persisted state and are
inserted raw. A crafted config/backup or corrupted state containing `"><img src=x onerror=...>`
executes script in the Tauri WebView, which has `window.__TAURI__` IPC access. The neighbouring
settings correctly use `escapeHtml` for `accent`/`bgColor`, so this is clearly an oversight.

Requires an attacker-controlled config/state (import/backup or local tampering); it is not
remotely reachable by itself, but the WebView is privileged.

**Fix:** validate/coerce every `lyricalCinemaSettings()` field (finite numbers clamped to the UI
ranges, enum allow-lists for typeface/layout/transition/camera/background/pause/reduced-motion),
tolerate non-object `state.apps.lyricalCinema`, and escape every interpolated value (or build
rows with DOM APIs). Add a test with hostile persisted values.

---

## Major Issues (Should Fix)

### M1. Manual global and per-track sync offsets are wiped on every track change and pause/resume

`src/lyrics-cinema-core.js:1540-1555`, `src/lyrical-cinema.js:3060-3062, 3091-3101`

`LyricsClock.reset()` sets `this.offsetMs = 0`, and `sample()` calls `reset()` whenever playback
is paused or was previously paused. But the renderer restores offsets *before* resetting the
clock:

```js
resetAutoSync();          // sets clock.offsetMs = totalOffset()
refreshOffsetUI();        // sets clock.offsetMs = totalOffset()
...
if (changed) clock.reset(...);   // wipes it again
else clock.sample(...);          // reset() on pause/resume wipes it
```

Verified against the core: setting `offsetMs = 500`, then `sample(..., false, ...)`, leaves
`offsetMs = 0`. The UI still displays the saved offset, so lyrics silently play out of sync
after pausing or changing tracks.

**Fix:** make `offsetMs` externally owned — never clear it in `reset()`/`sample()` — or assign
`clock.offsetMs = totalOffset()` after every `reset`/`sample`. Add tests for offset survival
across pause/resume and track change.

### M2. Backward seeks of 1.5–4 s are never snapped; lyrics stay ahead for tens of seconds

`src/lyrics-cinema-core.js:1557-1573`, `src/lyrical-cinema.js:2731-2734`

Only `delta < -4000 ms` is treated as a seek. A 2–3 s rewind is treated as jitter and corrected
at **3% per sample**, so a 3 s rewind leaves lyrics ~3 s ahead for roughly a minute at 1 s
polling. The frontend's seek detection also only considers `< -4000 ms`.

**Fix:** snap on `delta < -1500` (or after two consecutive backward samples), or use a shorter
confidence window for backward deltas. Add a test asserting a 3 s rewind snaps immediately.

### M3. `lyrics_get` can discard a valid plain LRCLIB match and then negative-cache it

`src-tauri/src/lib.rs:3280-3311, 3330-3335`

The new conditional runs the search whenever the exact result is plain-only, then
unconditionally does:

```rust
result = best.map(|(_, r)| r);
```

If the search succeeds but returns `[]` (or only unparseable rows), `best` is `None`, so the
exact plain result is replaced with `None`. The code then falls back to lyrics.ovh and, if that
fails, caches `None` — permanently hiding lyrics that were already found.

**Fix:** never overwrite an existing result with `None`; only replace it when `best` is `Some`,
and prefer keeping the exact match as a fallback.

### M4. Plain/no-synced tracks retry forever, stall for up to ~48 s, and reload the stage every 60 s

`src-tauri/src/lib.rs:3252-3267, 3324-3327`, `src/lyrical-cinema.js:1020-1028, 2973-3005`

- When a legacy cached plain result fails its retry, the early return at `3324-3327` does
  **not** update the cache with the `-plain` marker. Every later lookup repeats up to four
  sequential 12 s requests (exact with album, exact without album, search, lyrics.ovh) before
  returning the cached result again.
- The Cinema health tick treats any track without `lyrics.synced` (plain-only, instrumental,
  negative result) as broken and calls `loadLyrics(track)` every 60 s. `loadLyrics` clears the
  stage and sets `lyricsPending`, so the title line is torn down and rebuilt every minute, with
  a `LOADING LYRICS…` flash even when the cached result is instant.

**Fix:** persist the `-plain` marker on the failed-retry path; only retry when the result is
missing/pending, not for stable plain/instrumental/no-lyrics states; avoid clearing the stage
for a cached reload.

### M5. Empty/no-track state keeps stale lyrics, overwrites the empty card every 1.5 s, and has a dead `hud.hidden` assignment

`src/lyrical-cinema.js:3627-3643, 2743-2774, 2956-2970, 922-923`

When the player disappears, `pollMedia` clears `track`/`trackKey` and the stage but does
**not** clear `lyrics`, `nativeLyrics`, `romanLang`, or `lyricsToken`. On the next frame,
`updateFrame` sees the old `lyrics` and rebuilds the old track's line behind the empty card.
An in-flight `loadLyrics` from the stopped track also shares the token, and `finishLyrics` can
hide the empty card again. Meanwhile `empty.innerHTML` is rewritten every 1.5 s, restarting the
disc animation.

`hud.hidden = true` at line 3642 is also immediately undone by `renderHud()` at line 923,
which runs every frame and only checks `s.showInfo`. The user sees an empty cover
square/progress bar over the idle card.

**Fix:** on the transition to empty, bump `lyricsToken`, clear lyrics/romanization/art/
background/clock state, stop autosync, hide the empty card when a new track is applied, and
make HUD visibility depend on `!!track`.

### M6. Spotify fallback artwork taints the canvas, so blurred art/accent extraction fails and the old cover can remain visible

`src/lyrical-cinema.js:120-135, 710-755, 759-810, 812-830`

`normalizeSpotify()` passes `album_art` URLs (`https://i.scdn.co/...`) to `softenArt()`/
`extractArtAccent()`, which draw them to a canvas **without `img.crossOrigin = "anonymous"`**.
The canvas becomes tainted, `toDataURL()`/`getImageData()` throw, and the empty `catch` blocks
swallow it. The result:

- the blurred-cover background silently falls back to the gradient,
- the 24×24 accent extraction is skipped (the native palette masks it),
- the previous track's cover remains on the HUD because `setBackground()` never clears
  `cover.style.backgroundImage` when the new track has art.

**Fix:** set `crossOrigin` before `src` (Spotify CDN supports CORS) or fetch/downscale through
the native command and return a data URI. Clear `softArt*`/cover state on track change and
failure.

### M7. Local LRC import is not round-trip safe: main-thread blocking, no removal UI, ignored persistence errors, duration-keyed entries

`src-tauri/src/lib.rs:3342-3393, 2808-2820`, `src/main.js:594-595`

- `lyrics_import_local` is a **synchronous** Tauri command using blocking `rfd::FileDialog`
  while every other picker in the repo uses `rfd::AsyncFileDialog` (`lib.rs:163`). It blocks
  the main thread for the dialog, file read, parse, and JSON rewrite, and has no file-size cap.
- `lyrics_local_remove` exists and is registered, and `native.lyricsLocalRemove` exists in
  `main.js`, but **nothing calls either**. Once a bad/local LRC is imported it always wins over
  LRCLIB, with no in-app way to remove it.
- `persist_local_lyrics` ignores `create_dir_all`/`write`/`rename` failures, and both commands
  return success anyway. On a disk-full/permission/sharing failure the import disappears after
  restart and the removal reappears.
- Local entries are keyed by duration (`lyrics_key` includes `duration_ms / 1000`). SMTC
  players report `EndTime=0` on the first poll, so an import made then is stored under `...|0`
  and never matches the real duration later.
- `fs::read_to_string` rejects UTF-16/ANSI LRC files, which are common on Windows.

**Fix:** make the command `async`/`spawn_blocking` (or use `AsyncFileDialog`), cap file size,
decode UTF-8/UTF-16/legacy encodings, propagate persistence errors, use a duration-independent
track identity for local data, and add a “Remove imported LRC” action.

### M8. Zero values are ignored on four sliders; the “minimal” preset is not minimal

`src/lyrical-cinema.js:560, 1183, 2229, 2623`, `src/main.js:9388`

`Number(s.dim) || 55`, `Number(s.cameraAmount) || 50`, `(Number(s.chaos) || 35)`, and
`Math.max(0.2, (Number(s.intensity) || 55) / 100)` all treat `0` as “use the default”. All four
controls have `min="0"`, and `PRESETS.minimal` sets `chaos: 0`, so selecting Minimal still
renders at 35 chaos.

**Fix:** use `Number.isFinite(Number(v)) ? Number(v) : default`, and add a preset/zero-value
test.

### M9. Romanization state races and caches go stale

`src/lyrical-cinema.js:2910-2914, 2916-2937, 2988, 3694-3709`, `src/main.js:2341-2356`

- In Cinema, `romanLang = await resolveRomanLang(lines)` assigns the shared variable **before**
  the token check. If the user skips tracks while detection is pending, the next track can
  inherit the previous track's language and romanize with the wrong backend.
- `romanCache` / `lyricsRomanizationCache` are keyed only by `${trackKey}|${lang}` and
  invalidated only on a line-count mismatch. `lyricsTranslationCache` has no length check at
  all. Importing a local LRC with the same line count leaves old romaji/translation overlaid on
  the new text, and Cinema's import only clears its local `romanCache`, not the shared caches.
- `loadLyrics` resets `romanLang = ""` but does not call `refreshRomUI()`/`updateRomBtn()` on
  the early `res === null`/no-synced path, so the RO button stays visible from a previous
  Japanese/Korean track and clicking it does nothing.

**Fix:** resolve into a local variable, check the token, then assign; key caches by a content
hash (or store source lines); invalidate shared caches on local import/removal; update the RO
button whenever `romanLang` changes.

### M10. SMTC thumbnail failures are not all negative-cached; a bad thumbnail can be retried every 500 ms

`src-tauri/src/media.rs:96-111, 155-212`

Only `OpenReadAsync` failure and `small_art_data` failure cache an empty art entry.
`Thumbnail()` failure, `Size() == 0`, `GetInputStreamAt` failure, `LoadAsync` failure, and
`ReadBytes` failure return without caching. The frontend sees `art_key: ""` and retries on every
poll; a `LoadAsync`/`wait` failure can add up to 600 ms of COM polling per 500 ms poll.

Separately, `wait()` cannot distinguish “still running” from “completed with an error” — it
retries `GetResults()` 120 times and then fabricates `E_FAIL`, so permanent failures always cost
the full timeout.

**Fix:** funnel every no-art path through one negative-cache helper, and check
`op.Status()`/`ErrorCode()` so completed failures return immediately.

### M11. Timestamped blank lines now leak into the shared Lyrics/Focus views

`src-tauri/src/lib.rs:2930-2954`, `src/lyrics.js:22-24`, `src/main.js:2498-2517, 2645`

`parse_lrc` now keeps timestamped blank lines (intended for Cinema breaks).
`LyricsUtil.activeIndex` skips them, but the shared renderer still builds line nodes for every
`synced` entry, so Full mode renders blank rows and Focus mode can use a blank line as the
previous/next slot. `startTranslation` also sends empty strings to the translator. Cinema's
`prepLines` has its own break handling, so the shared views should filter blank entries at
render/translation time.

---

## Minor Issues

### Core engine (`src/lyrics-cinema-core.js`)

- `split` on a one-word line emits a phantom unit with `ids: []` (`435-441`); `FITS` has no
  `split` guard. Verified: `composeLine("hello", {layout:"split"})` returns a second unit with
  no words.
- Long-line splitting runs only once (`prepLines:1195-1216`); a 120-word line becomes two
  60-word lines, and the numeric-word path uses `L.words[h].t_ms` even though
  `wordTimesForLine` supports numeric entries. `declutter` then performs hundreds/thousands of
  measurements.
- `tokenize(null)` returns `["null"]`, and the CJK merge can fuse whitespace-separated
  mixed-script words (`tokenize("I 愛 you")` → `["I愛", "you"]`) (`98-116`).
- Text/settings maps are plain objects (`cnt`, `seen`, `COMPS`, `THEME_SETS`, `SCENES`):
  `"constructor"`/`"__proto__"` keys can produce non-numeric `rep` or throw in
  `layoutFor`/`pickTransition`/`sceneRegion` (`1220-1231, 875, 1044-1050, 862-869`). Validate
  persisted `layout`/`transition` too.
- RTL stream mirroring flips units but not `wheel.cx` or `u.theta` (`1270-1290, 326-338`), so
  the camera/wheel aim at the unmirrored side for Arabic/Hebrew wheel phases.

### Rust / lyrics

- Enhanced LRC word timestamps ignore `[offset:]`, while line timestamps apply it
  (`lib.rs:2930-2954`), so lyrics with word tags + offset highlight early/late.
- `parse_word_tags` joins words with spaces and splits on whitespace (`lib.rs:2878-2886,
  2930-2938`), corrupting unspaced CJK and mid-word tags (`こん にちは`, `Hel lo`) and breaking
  the token-count check.
- `parse_time_tag` arithmetic can overflow on absurd timestamps (`minutes * 60_000`,
  `t as i64 + offset`) (`lib.rs:2842-2848, 2948`); the enhanced/local-import paths now expose it
  to arbitrary files.
- `main_artist_name` splits legitimate names on `&` (`Above & Beyond` → `Above`, `R&B` → `R`)
  (`lib.rs:1267-1283`).
- `mood_lookup` caches by title/artist without duration, is unbounded, and performs blocking
  keyring reads on the async runtime thread (`lib.rs:1259-1373`).
- Artwork decode has byte limits but no width/height/decode-allocation limits, and
  `resp.bytes()` is unbounded when `Content-Length` is absent (`media.rs:46-58, 527-533`).
- COM initialization ignores the HRESULT and has no matching `CoUninitialize`
  (`media.rs:117-127`).

### Renderer / CSS

- Reduced motion still runs `fallOut`/collide Web Animations and letter cascade/wave
  transitions; `const reduced` is captured once and does not observe OS changes
  (`lyrical-cinema.js:1043-1145`, `lyrical-cinema.css:257-260`).
- Untracked `setTimeout`/rAF work survives unmount (`fetchMood` retry, `camHoldTimer`,
  `streamEnsure/Prune`, visibility timers, camera transition restore), and the instant-camera
  rAF can overwrite a later pan's transition (`lyrical-cinema.js:499-501, 1248-1250,
  1665-1668, 1743, 1786-1788, 2600-2610, 2839`).
- Per-frame DOM writes and layout thrash: `renderHud` rewrites title/artist and toggles classes
  every frame; `sweepDuplicateLines` queries the whole document every 1.2 s;
  `aimLight`/`ensureCurrentVisible` read rects and write transforms in the same turn
  (`lyrical-cinema.js:922-958, 2710-2729, 3411-3444`).
- Invert is disabled by equal-specificity `filter: none` rules in reduced/low-power/degraded
  modes, and the empty card is not inverted despite the light background
  (`lyrical-cinema.css:42-58 vs 111, 138-142, 664; 538-568`). `setBackground()` returns before
  applying `lc-invert` when there is no track.
- In Cinema, the settings button is fully transparent until hover/focus
  (`styles.css:1679-1691`), and the sync bar remains clickable at 0.18 opacity
  (`lyrical-cinema.css:583-605`). The RO button also needs an `aria-label` rather than only
  `title`.
- `wordSync` off still chooses the last word as `hot`, so semantic word FX and follow camera
  fire on it (`lyrical-cinema.js:2813-2834`).
- `ensureCover`/`ensurePalette` `finally` blocks unconditionally overwrite
  `coverTriedKey`/`paletteTriedKey` from a stale track (`lyrical-cinema.js:3024-3028,
  3046-3050`).
- The `__replicaDefaults` migration marker is in-memory only and not versioned; choosing
  Paused=Dim before the first Cinema mount is silently reset to Clock
  (`lyrical-cinema.js:74-79`).
- Settings changes remount the whole app (stopping/restarting capture and media polling),
  `#lc-offset` registers `refresh()` twice, and debounce/async callbacks are not guarded
  against a re-rendered panel (`main.js:9366-9699`).
- `audioWanted()` starts capture for reactivity 1–9 even though visuals treat `<10` as off
  (`lyrical-cinema.js:3585-3587 vs 3373, 3387, 3454`).
- PR description is stale: autosync is now **on**, Rust tests are 51 (not 47), and the claimed
  mocked Playwright checks are not in the PR tree (`gh pr checks` reports “no checks”).
- `docs/BACKEND.md` claims the spectrum thread runs only while Cinema is mounted and joins on
  stop; finding C1 makes that false.

---

## Positive Feedback

- **Clear separation of concerns:** pure composition engine (`lyrics-cinema-core.js`) +
  renderer + Rust media/lyrics/spectrum modules is the right architecture for this feature.
- **No lyric-text XSS:** Cinema renders lyric words, adlibs, titles, artists, and idle-clock
  text through `textContent`/DOM APIs. The only injection surface is the persisted settings
  template.
- **Good lifecycle intent:** `showSlot` unmounts the *actually mounted* app, `ctx.addTimer`/
  `clearBodyTimers` runs cleanup functions, playback subscriptions unregister, and a
  late-resolving spectrum listener unsubscribes if the mount died.
- **Backend hardening is visibly considered:** artwork is downscaled before IPC, art/cover
  caches are bounded, SMTC polls cannot overlap, transient iTunes failures are not
  negative-cached, and the iTunes/cover paths use `spawn_blocking`.
- **Compatibility handled:** `LyricsLine.words` uses `serde(default)` so existing
  `lyrics-cache.json` loads; local lyrics win over LRCLIB; romanization is fully local.
- **Tests are useful and pass:** `test:cinema`, `test:lyrics`, `test:colors`, `test:palette`,
  `test:backup`, and 51 Rust tests all pass; JS syntax checks are clean.
- **Documentation is unusually thorough** (`PARITY.md`, `POLISH.md`, `TRANSITIONS-POLISH.md`,
  backend/frontend notes), even though a few claims are now stale.

---

## Questions for the Author

1. **Audio capture policy:** with autosync defaulting on, should the WASAPI thread run even when
   no track is playing or the Cinema tab is idle? The PR body still says autosync defaults off;
   which behavior is intended?
2. **Playwright verification:** the PR description mentions mocked Playwright checks for art
   handshake/defaults/audio/negative-cache. Those files are not in the PR. Were they run outside
   the repo, or should they be committed?
3. **Shared blank lines:** should timestamped blank lines remain visible in the regular
   Lyrics/Spotify Focus views, or only drive Cinema breaks? Today `activeIndex` skips them but
   the lists/translations still include them.
4. **Local LRC removal:** is `lyrics_local_remove` meant to be wired to a UI action, or is
   manual JSON editing the only supported removal path?
5. **Artist splitting:** is `&` intentionally a multi-artist separator for Deezer/Last.fm, even
   though it breaks names such as “Above & Beyond” and “R&B”?

---

## Test Coverage Assessment

- [x] Happy-path composition/layout/transition/clock/prep tests pass.
- [x] Rust LRC/enhanced-word/lyricsfile/clean-title/artist/romanization tests pass.
- [x] No XSS from lyric/track metadata (textContent paths).
- [ ] Stored-settings interpolation/validation is untested.
- [ ] Audio start/stop/unmount/exit lifecycle has no test (C1 would be caught by one).
- [ ] Clock offset survival and 1.5–4 s backward-seek snapping are untested (the existing clock
      test sets `offsetMs` only after its paused sample).
- [ ] Local import/removal, persistence failure, UTF-16 input, and duration-key mismatch are
      untested.
- [ ] Romanization race/cache invalidation, RO stale state, RTL wheel mirroring, one-word
      `split`, long-line multi-split, and shared blank-line rendering are untested.
- [ ] No CI checks are configured for this branch (`gh pr checks`: “no checks reported”).
- [ ] The claimed mocked Playwright suite is not present in the repository.

---

## Recommended Merge Order

1. Fix the spectrum state machine and register a synchronous exit stop (**C1**).
2. Validate/escape Cinema settings (**C2**).
3. Fix `LyricsClock` offset preservation and backward-seek snapping (**M1**, **M2**).
4. Fix `lyrics_get` result fallback and plain-cache retry termination; stop the 60 s Cinema
   reload loop (**M3**, **M4**).
5. Fix empty-state invalidation and Spotify artwork CORS (**M5**, **M6**).
6. Complete the local-LRC round trip (async import, removal UI, persistence errors, encoding,
   duration-independent key) (**M7**).
7. Address zero-value sliders, romanization caches/race, SMTC thumbnail caching, and shared
   blank-line filtering (**M8**–**M11**).

---

## Review Commands and Evidence

Run from the repository root on `feat/lyrical-cinema` @ `a18cced`:

```powershell
npm run test:cinema      # pass
npm run test:lyrics      # pass
npm run test:colors      # pass
npm run test:palette     # pass
npm run test:backup      # pass
cd src-tauri; cargo test # 51 passed
node --check src/lyrical-cinema.js; node --check src/lyrics-cinema-core.js; node --check src/main.js; node --check src/lyrics.js
gh pr checks 72          # no checks reported
```

Additional probes:

- `LyricsClock`: `reset(1000, true, 0, 200000); offsetMs = 500; sample(1100, false, 100, 200000)`
  leaves `offsetMs = 0`.
- `composeLine("hello", { W: 1600, H: 900, layout: "split" })` returns a second unit with
  `ids: []`.
- `composeLine("hello", { layout: "split" })`, `prepLines` long-line/numeric-word cases,
  `tokenize("I 愛 you")`, RTL stream `wheel`, and prototype-keyed maps were probed against
  `src/lyrics-cinema-core.js` in Node.

Related docs: [`docs/PARITY.md`](../PARITY.md), [`docs/POLISH.md`](../POLISH.md),
[`docs/TRANSITIONS-POLISH.md`](../TRANSITIONS-POLISH.md),
[`docs/proposals/lyrics-cinema.md`](../proposals/lyrics-cinema.md).
