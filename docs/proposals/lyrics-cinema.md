# Proposal: LyricalCinema (kinetic typography app tab)

> Status: **proposal only** — not implemented. Captured 2026-12-12.
>
> Reference studied: Wallpaper Engine item **3837239839 “Kinetic Lyrics” by Il-Kikkinu**
> (`index.html` 188 KB, `project.json`, preview GIF). It is a proprietary Workshop item with no
> license or source repository. **Do not copy its code, CSS, text or preview GIF.** This proposal
> is a clean-room reimplementation of the *behaviour*.

## 1. Why

The current Lyrics tile / Spotify Focus mode renders a readable list (prev/current/next or full
list) with line-level timing only. “Kinetic Lyrics” turns the same data into a full-screen
typographic music video: word-by-word reveals, per-line art direction, transitions, section-aware
scenes and album-art colour. That is the single biggest visual upgrade available without new data
sources.

## 2. What the reference does (behavioural summary)

- Single-file DOM/CSS renderer; no WebGL, framework or external JS. Words are spans positioned
  with transforms; one tiny canvas for a soft glow and blurred-art backgrounds.
- Media metadata, playback timeline and a 128-bin audio spectrum come from Wallpaper Engine APIs.
- Lyrics from LRCLIB (line + sometimes word timing via `lyricsfile`), with NetEase/Kugou/YRC/KRC
  as extra providers and Deezer/Last.fm mood metadata.
- 38 layouts and 22+ transition themes. Per-line layout/transition chosen by hashing the line text
  (deterministic: the same line always looks the same). Fit/declutter pass keeps rotated text
  inside the frame.
- Word-by-word reveal from enhanced LRC tags, or a length-weighted estimate when only line
  timestamps exist.
- Section detection (verse / pre-chorus / chorus / bridge) drives layout pools and camera energy.
- Shared words “carry” between consecutive lines; semantic word effects (fall, rise, spin, etc.).
- Camera modes (follow/stream/canvas/letter-dive) implemented as one transform on a stage wrapper.
- A robust playback clock intersects polled position windows instead of trusting one sample.
- Idle clock, reduced-power mode, 30 fps recommendation, self-healing loops, debug HUD.

## 3. What can and cannot be ported

### Portable (reimplement)

1. Deterministic per-line director: hash line text → layout + transition + seed.
2. Word-level reveal with a length-weighted fallback.
3. Layout units rendered once, then flipped to their final transform by timestamp.
4. Fit/declutter for rotated text.
5. Section detection and per-section layout pools.
6. Shared-word carry between lines.
7. Soft glow layer + blurred cover background + accent from the cover palette.
8. One-transform camera (pan/zoom only in v1).
9. A small curated set of semantic word effects.
10. Auto-degrade to the normal Lyrics list on error or poor frame times.

### Not portable

- `wallpaperRegisterAudioListener` spectrum and Wallpaper Engine media callbacks. Tauri WebView2
  has no equivalent. Spotify’s Web API exposes metadata + `progress_ms`, **not PCM/spectrum**, so
  true kick/bass reactivity requires a new Rust WASAPI-loopback FFT command (own project).
- Multi-monitor wallpaper canvas/roles are **excluded by decision** (app tab only). The reference’s
  `layoutmode`/`monitors`/`role`/`showscreens` properties intentionally have no equivalent.
- Wallpaper Engine’s FPS setting/process isolation — we self-throttle.
- Letter-hole dive and heavyweight `getBoundingClientRect()` camera work — too risky/expensive
  for v1.

## 4. Current baseline in lost-board

- `src/lyrics.js`: `activeIndex` binary search, `positionMs` extrapolation, `trackKey`,
  bilingual `^` line support.
- `src/main.js` `renderLyricsBody()`: Focus/Full modes, per-track offsets, alignment, context
  controls, translation, shared playback subscription, 400 ms line updates.
- Rust `lyrics_get`: LRCLIB exact/search + `lyrics.ovh` fallback, disk cache; `LyricsLine` is
  `{t_ms, text, alt}` — **line timing only**, `lyricsfile` word timings are ignored.
- Spotify app: full-window shell with focus mode, cover palette, seek, transport and shared 5 s /
  2.5 s playback poller.
- Cover palette already exists (`spotify_cover_palette`) and is used by the app.

## 5. Proposal: “LyricalCinema” full-screen app tab

**Locked scope (2026-12-12):** any Windows player via SMTC; LRCLIB + local `.lrc` import only;
WASAPI/FFT audio reactivity; app tab only (no detached/wallpaper windows); functional parity, not
pixel parity. Excluded: multi-monitor roles/spanned desktop, NetEase/Kugou/Musixmatch.

Build a **separate app tab** named **LyricalCinema**, not a mode inside the Spotify app. It is a
full-window presentation layer over the same playback/lyrics data, registered like
`spotify-app.js` (`window.LostBoardApps.lyricalCinema = { mount, unmount }`) and assigned to one of
the app-tab slots (2–9) in **Settings → Grid**, switched with `Ctrl+1..9` (slot 1 stays Board).
The Spotify app and normal Lyrics Focus/Full list remain unchanged as the readable/accessible
modes.

This keeps concerns separate: Spotify owns playback/queue/search; LyricalCinema owns the visual
show. Playback continues while the board or another app tab is visible.

### Milestone 1 — usable LyricalCinema (2–3 days)

- New `src/lyrical-cinema.js` + `src/lyrical-cinema.css`, loaded from `index.html` before
  `main.js`; public API `window.LyricalCinema.mount(host, opts) → { destroy, setSettings, nudge }`.
  `unmount()` must stop every timer/rAF loop.
- Full-window stage (app-tab surface, no Spotify chrome); the shared top bar/app bar remains
  available to switch tabs.
- **3 layouts** (`flow`, `stack`, `hero`), **5 transitions** (`fade`, `rise`, `wipe`, `pop`,
  `slam`), word-by-word reveal using estimated word times, whole-line fallback toggle.
- Background: static blurred cover + scrim; accent from `spotifyCoverPalette`.
- Reuse `ctx.subscribePlayback` (no new polling) and `state.lyricsOffsets` (±100 ms controls).
- Pause/seek/track-change handling, “no synced lyrics” and plain-lyrics states.
- Reduced-motion support (crossfades only), 30 fps cap, auto-degrade.
- Pure helpers in `lyrics.js` with tests in `scripts/test-lyrics.cjs`.

### Milestone 2 — real word timings (2–3 days)

- Extend Rust `LyricsLine` with optional `words: [{t_ms,text}]`; parse enhanced LRC
  (`<mm:ss.xx>word`) and LRCLIB `lyricsfile` YAML into it. Write a new Rust parser; do not copy
  the wallpaper’s JS.
- Add local `.lrc` import (native picker, keyed by track) and check it before LRCLIB. No
  NetEase/Kugou providers.
- `#[serde(default)]` so existing `lyrics-cache.json` still loads.
- Frontend uses real timings when the token count matches; otherwise estimates.
- Optional later: per-word highlight in the normal Focus renderer.

### Milestone 3 — art direction (3–5 days)

- 8–10 layouts, 10–12 transitions, deterministic director, fit/declutter, shared-word carry,
  semantic word effects.
- Section detection (verse/pre-chorus/chorus/bridge) and per-section pools.
- Subtle camera (per-line pan/zoom, ≤1.15×), background modes, glow.
- Settings UI for intensity/layout/transition/camera.

### Milestone 4 — audio reactivity (5–7 days)

- Rust `system_audio_spectrum` via WASAPI render-loopback: 64 log bands + RMS emitted at ~30 Hz
  through a Tauri event while the app tab is mounted/visible.
- AGC, bass/mid/high, spectral flatness, kick/hi-hat/drop onsets, section energy; wire
  `reactivity` and `flashes`.
- Start with an independent loopback tap; consolidate with the caption engine into a shared
  `audio_tap` only if CPU/device conflicts appear.
- Optional experimental autosync from vocal onsets, off by default; manual offsets stay the
  reliable path.

### Milestone 5 — universal media (4–5 days)

- SMTC metadata/timeline/artwork for any Windows player (implemented in Stage 0), hardened with
  session picking, artwork palette and no-session states.
- Spotify remains the control surface; LyricalCinema is display-only like the wallpaper.

Total: **~32–42 engineer-days**, with a usable app tab after M1–M2 (~2 weeks). Add ~20%
contingency.

## 6. Playback clock

The wallpaper’s window-intersection clock is the main idea worth adopting. For Spotify’s
millisecond reports, a simpler `LyricsClock` is enough for M1:

- Anchor: `anchorPos`, `anchorAt`, `playing`, `offset`.
- On each shared poll sample: predict from the anchor; compute `delta = progress_ms - predicted`.
- Hard snap when paused, on track change, after a seek, or when `|delta| > ~1200 ms`.
- Otherwise correct gently (e.g. `anchorPos += delta * 0.25`) and re-anchor.
- `now()` = clamp(anchor + elapsed + offset, 0, duration); freeze while paused.
- Per-track offsets stay in `state.lyricsOffsets` (shared with Focus mode).
- Never call `spotify_now_playing` from `requestAnimationFrame`.

If real-world reports prove quantised, adopt the window-intersection correction later.

## 7. Word timing fallback

With line-level lyrics only, distribute word starts over ~72% of the line duration, weighted by
`word.length + 2`, monotonic and bounded. This is already convincing for most pop/rock. Keep the
helper pure and tested (single word, CJK via `Intl.Segmenter`, punctuation).

Pre-processing worth adding as pure helpers:

- merge lines closer than ~350 ms;
- strip credit lines;
- split very long lines (>14 words);
- pull `(ad-lib)` parentheticals into a corner label;
- mark repeated lines as chorus for styling.

Do **not** add NetEase/Kugou/Musixmatch: unofficial endpoints, custom crypto, captcha/ToS risk.
If coverage becomes a problem, add user-supplied LRC import instead.

## 8. Visual system

- **Frame:** cover image blurred once (pre-blurred or CSS filter set once, never animated), dark
  scrim, display font stack from the theme (`Bahnschrift` / `Segoe UI Black` fallback), tight
  tracking.
- **Layouts:** content words large, function words small; or justified blocks; or a hero key word
  with context above/below.
- **Direction:** hash `text + layout + repetition`; chorus lines reuse their layout; lock to user
  choice when set; fall back to `flow`/`fade` if a layout exceeds the unit budget.
- **Reveal:** build word spans once; toggle an `--on` class at each word time; animate transform/
  opacity only; previously sung words stay final.
- **Glow:** one radial-gradient element, `mix-blend-mode: screen`, moved to the visible-word
  centroid; no per-word blur.
- **Camera:** M1 none or a very slow drift; M3 subtle per-line pan/zoom.
- **Empty states:** show track title/artist + “No synced lyrics”; dim while paused.

## 9. Settings

Add to `state.apps.lyricalCinema.settings`, edited from the **Lyrics** settings tab; assign the
app tab slot in **Settings → Grid**:

| Setting | Default | Purpose |
|---|---|---|
| `cinema` | false | Enable LyricalCinema (or gate on `spotify_connected`) |
| `cinemaIntensity` | 55 | Motion/glow/scale |
| `cinemaLayout` | auto | Lock a layout |
| `cinemaTransition` | mixed | Lock a transition pool |
| `cinemaWordSync` | true | Word-by-word vs whole line |
| `cinemaCarry` | true | Shared-word travel |
| `cinemaCamera` | drift | off/drift/subtle |
| `cinemaGlow` | true | Soft accent glow |
| `cinemaBackground` | art | art/gradient/solid |
| `cinemaReduceMotion` | auto | Respect OS, manual override |
| `cinemaFpsCap` | 30 | 30/60 |
| `cinemaOffsetMs` | 0 | Global offset (per-track still applies) |

## 10. Performance safeguards (WebView2)

1. One rAF loop, only while mounted + visible + playing; cancel on unmount/tab hide/app switch.
2. 30 fps default; skip frames; pause when hidden.
3. Budget: ≤1 current + 1 outgoing line, ≤24 word spans, ≤3 decorative units.
4. Layout once before append; no `getBoundingClientRect()` inside rAF.
5. Animate only `transform`/`opacity`; use `clip-path` sparingly and remove on `transitionend`.
6. Avoid animated full-screen `filter: blur`; pre-blur the cover.
7. Limit `mix-blend-mode` to the single glow layer.
8. `contain: layout paint style` on stage/line groups; `will-change` only while animating.
9. Auto-degrade: p95 frame >22 ms over 3 s → disable glow → background animation → transitions →
   fall back to the normal Focus list with a one-time notice.
10. No flashes by default; respect reduced motion; no new IPC per frame.

## 11. Acceptance criteria (M1)

- Enter/exit LyricalCinema in <300 ms; no leaked timers or rAF loops.
- Line changes within 150 ms of the normal Focus renderer.
- No frame >50 ms during a 3-minute track on the dev machine; p95 <25 ms at 30 fps.
- Seek ±30 s lands on the correct line within one poll (≤2.5 s), with no backward reveal flash.
- Reduced motion produces crossfades only.
- Missing/plain/instrumental lyrics and missing cover art produce clean states, no console errors.
- Same song renders identically across reloads (deterministic direction).

## 12. Risks

| Risk | Mitigation |
|---|---|
| Copying proprietary code | Clean-room only; keep the wallpaper’s code/snippets out of the repo; behavioural reference only |
| No audio spectrum from Spotify | Don’t promise beat reactivity in v1; optional Rust WASAPI FFT later |
| Poll latency/quantisation | `LyricsClock` + head snap + per-track offset; test across devices |
| Missing word timings | Weighted estimator; hide word mode for plain lyrics |
| Renderer duplication | One data path; share pure helpers with the existing renderer |
| WebView2 performance | 30 fps cap, node budget, auto-degrade |
| Photosensitivity/motion sickness | No flashes by default, reduced motion, intensity slider |
| Translation lines too long | Secondary small line; fit/fallback to Focus |
| CJK/RTL tokenisation | `Intl.Segmenter`; simple centred layouts for RTL; tests |
| Cache breakage from new fields | `serde(default)`, round-trip tests |
| Legal/ToS of providers | Stay on LRCLIB + lyrics.ovh; add user LRC import if needed |

## 13. Licensing summary

- Kinetic Lyrics: no license, no repository, Workshop copyright. **Code/CSS/text/preview GIF may
  not be reused.** Ideas and behaviour may be independently implemented.
- LRCLIB server is MIT, but lyrics remain publisher copyright; keep the local cache/no
  redistribution model. `lyrics.ovh` stays a plain fallback.
- Album art is displayed at runtime from Spotify; do not bundle or redistribute it.
- Use OFL/Apache fonts with licenses if new display fonts are shipped.
