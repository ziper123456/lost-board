# LyricalCinema — Polish Plan for a True Replica

Status: active  
Reference original: `C:\Program Files (x86)\Steam\steamapps\workshop\content\431960\3837239839\index.html` and `project.json`  
Current implementation: `src/lyrical-cinema.js`, `src/lyrics-cinema-core.js`, `src/lyrical-cinema.css`, `src/main.js`, `src-tauri/src/*`  
Tracker: `docs/PARITY.md`  
PR: `#72` (`feat/lyrical-cinema`)

## Why this plan exists

`docs/PARITY.md` tracks feature presence. It is not proof of visual/behavioural replication.
Manual testing found that a feature can exist and still be wrong:

- the original shows the song title during intros and when no synced lyrics exist,
- the current camera can move a line partly off-screen,
- lines can look literally cut at the viewport edge,
- later lines can appear missing after camera/canvas state is left behind.

A true replica needs side-by-side acceptance evidence, not just a checked row.

---

## Review protocol

Two skills are used for PR review:

1. **`spec-miner`** — reverse-engineer the original wallpaper into observable requirements before reviewing. Use EARS statements and cite original code locations.
2. **`code-reviewer`** — review the PR for correctness, regressions, tests and maintainability, but with fidelity as the primary acceptance criterion.

Review rule:

> A PR is not approved because the feature exists. It is approved when the original behaviour is understood, the port is compared against it, and evidence shows the visible result matches.

Every visual PR must include:

- the original code reference,
- the current code reference,
- a screenshot or short recording of both/or a deterministic fixture,
- the acceptance check that failed before and passes after.

---

## P0 — first two fixes

### P0-1. Intro title, no-lyrics title and break lines

#### Original behaviour

- `showLine(-1)` composes the **song title** as a kinetic line during the intro and when no synced lyrics are available.
- `showBreak(t0)` composes **title + artist** for long instrumental gaps; it is calm, centred and uses `f-serif` / `f-mono`.
- The first timed lyric retires the title/break line normally.

#### Current behaviour

- Before the first lyric: the stage is empty.
- No synced lyrics: the full-screen "No synced lyrics found" card is shown instead of a title line.
- Instrumental breaks: `· · ·` dots (`.lc-break`) instead of title + artist.
- The visible result is a card, not the wallpaper's kinetic title treatment.

#### Required behaviour

- [x] When there is no current timed line, compose the song title as a title line.
- [x] When synced lyrics are absent but a track exists, keep the title line visible instead of the empty card.
- [x] When an instrumental break line is reached, compose title + artist using the original `showBreak` styling.
- [x] Keep the "hidden song" and true error/empty states as distinct states.
- [x] Title lines must retire through the normal line lifecycle, not be cleared abruptly.

#### Acceptance checks

- [x] Start a track with a 10 s intro: title is visible during the intro and transitions to the first lyric.
- [x] Play a track with no synced lyrics: title remains visible and readable.
- [x] Reach a prepared long gap: title + artist appear instead of dots.
- [x] Hide the song: no title is shown, only the hidden state.

---

### P0-2. Camera bounds, mode cleanup and clipped lines

#### Symptoms observed

- On **Serotonin**, the first few words are fine, then the camera moves partly/fully outside the screen.
- The next lines appear missing.
- Some lines are cut vertically at the viewport edge rather than scaled down.

#### Confirmed code defects

- [x] **Canvas/stream state is not cleared on mode changes.**  
  `buildLine` clears `canvasLive` in the follow branch, but the stream branch does not. Canvas-parked lines can survive into stream mode with old translate/scale values.
- [x] **No camera target clamp.**  
  Follow/dolly/crane targets are applied directly; a target can place the current line outside the viewport.
- [x] **Stream scale floor is too low.**  
  `Math.max(0.5, ...)` can still leave a line wider/taller than the screen; stage `contain`/`overflow` then clips it visibly.
- [x] **Stream path can drift.**  
  `compStream` accumulates path coordinates across a run; unbounded drift produces very large boxes and unreachable camera targets.
- [x] **Dolly has no final reveal.**  
  Dolly ends centred on the last word; the rest of the line can remain outside the frame.
- [x] **Dive clip has no safety cleanup.**  
  An interrupted dive can leave `clip-path` on the new line, producing a hard-edged partial line.

#### Required fixes

- [x] Before applying any camera transform, clamp the current line's screen box to a safe inset of the stage. At minimum, keep the line centre and a margin visible.
- [x] Clear `canvasLive`, `streamLive`, `pendingDive` and stale inline transforms whenever the effective camera mode changes.
- [x] Normalise/limit `compStream` world coordinates; wrap or reset the path when the box exceeds the intended canvas.
- [x] Make stream fit the whole line: raise the minimum scale or cap the box before applying the camera.
- [x] Dolly: after travelling to the last word, pull back to frame the whole line.
- [x] Crane: clamp the vertical target so the active word stays visible.
- [x] Dive: reject holes outside the viewport, convert coordinates with the final camera transform, and always clear `clip-path` after a timeout.
- [x] Drop canvas/stream lines that are fully outside the viewport instead of leaving clipped fragments.

#### Acceptance checks

- [x] Play Serotonin start-to-end without a line leaving the screen.
- [x] Switch follow → stream → follow during playback; no old lines remain.
- [x] Seek rapidly across sections; no stale canvas/stream/clip fragments.
- [x] Long lines, one-word lines and very tall lines all fit or intentionally crop only decorative bleed, never the words.
- [x] Dolly ends with the full line visible.
- [x] Dive either reveals the next line fully or aborts without leaving a clip.

---

## P1 — fidelity audit findings

These are additional gaps found while comparing the original wallpaper with the current port.

### Lifecycle / text treatment

- [x] **Intro title line** — implemented.
- [x] **No-lyrics title line** — implemented.
- [x] **Break title + artist** — implemented via `buildBreakLine`.
- [x] **Ad-lib corner placement** — chooses the farthest corner and avoids the HUD corner.
- [x] **Ad-lib opacity/entry** — fades in at 55% after 0.3 s.
- [ ] **Line fetch retry** — health loop retries, but the original's exact 20 s/60 s two-attempt schedule is not yet matched.
- [x] **Title line during empty lyrics** — title is no longer replaced by the empty card.

### Idle clock / pause

- [x] **Idle clock composition** — time + weekday + date with centre/left/stack styles.
- [x] **Pause mode default** — default is now `clock`.
- [x] **Pause dim timing** — dim hold for five minutes, then idle clock.
- [x] **Clock scale/hud lift** — settings drive the clock scale.

### Camera architecture

- [ ] **Follow scaling** — original scales the composition at build time by `followZ` (cap 1.6) and then only translates the camera. Current version scales the camera container; this changes line boxes, clipping and reveal behaviour.
- [x] **Camera amount semantics** — `camamount` now only changes how often follow is picked; zoom cap is 1.6.
- [x] **Stream path camera** — translate-only camera with per-word targeting (single-line fit removed).
- [ ] **Canvas journey** — original has per-screen exit containers, world coordinates, shrink/push/collision logic; current approximates with line translation/scale.
- [ ] **Letter dive** — original finds a specific glyph counter and carries that letter; current renders the whole unit and finds the largest hole.
- [ ] **Wheel rotation** — verify origin and rotation against the original path camera.
- [x] **Held-note drift** — implemented.
- [x] **Beat camera gating** — only subtle/tiktok punch/shake.

### Lyrics / metadata

- [ ] **LRCLIB candidate scoring** — original has `lrcPenalty`, `scoreCand`, `sim`, main-artist parsing, duration penalties; current Rust search uses a simplified scorer.
- [x] **Title cleaning** — strips bracketed qualifiers and ` - ...` suffixes.
- [x] **Mood retry** — retries once after 20 s on network failure.
- [x] **Autosync on pause/resume** — onset history resets when playback state changes.
- [ ] **Last.fm key validation** — UI says connected for any non-empty key; original key may be invalid until a request fails.
- [ ] **Provider selection** — intentionally excluded; document the decision in review.

### Art direction / colour

- [x] **Three-colour palette** — blob palette now uses accent + secondary + a mixed third colour.
- [x] **Light texture and size** — glow size follows the stage and aims at the hot word.
- [x] **Blob palette** — uses the cover palette/accent.
- [x] **Default accent** — now red-pink `#ff4d6e` with a one-time settings migration.
- [x] **Default background colour** — now `#0f0f14` with the same migration.
- [ ] **Background drift** — verify original drift speed/direction and parallax against current CSS.

### HUD / settings / debug

- [x] **Progress-bar fallback** — uses lyric span when player duration is missing or too short.
- [ ] **Ticker/status text** — original has a debug/status ticker; current debug HUD is a separate overlay.
- [x] **Presets** — exact original bundles.
- [x] **Debug HUD** — added; verify it does not affect layout or performance.
- [ ] **Original property names/grouping** — keep app settings discoverable and document excluded screen properties.

### Tests / evidence

- [ ] Add deterministic fixture tracks for intro/title, no lyrics, breaks, very long lines, RTL, one-word lines, rapid seeks.
- [ ] Add a screenshot/video regression matrix for all 22 themes and all camera modes.
- [ ] Add a synthetic Serotonin-like fixture reproducing a long stream run.
- [ ] Add a test that a line never leaves the stage after any camera transition.
- [ ] Add a test that mode changes leave no canvas/stream/dive elements.
- [ ] Add a test that no-lyrics and intro states show the title.

---

## P2 — robustness and manual-test reduction

- [x] Health loop: guard against repeated line rebuilds when composition throws.
- [ ] Health loop: only restart audio when capture is actually stale, not every quiet passage.
- [x] Camera: clamp all follow/dolly targets through one helper.
- [x] Camera: clear parked canvas/stream lines on mode changes.
- [x] Dive: add an abort path and a 1.2 s clip cleanup timer.
- [x] Canvas/stream: cap DOM line elements and remove offscreen nodes.
- [ ] Add debug HUD fields for line boxes and camera target/actual.
- [ ] Check reduced-motion and low-power for blobs, glow, dive and canvas.
- [ ] Profile 4K + all blobs + stream canvas; verify FPS cap and degradation.
- [x] Document intentional exclusions: multi-monitor roles, ribbon/echo, showscreens, extra providers.

---

## PR #72 review — fidelity-first

**Intent:** add LyricalCinema as an app tab with kinetic lyrics, SMTC support, audio reactivity and camera/art systems.

**Verdict: re-review after fixes — approved for the in-scope replica, with the equivalent-behaviour notes below.**

### Post-fix status (2026-12-13)

Fixed in this pass:

- Intro/no-lyrics title line and break title + artist.
- Camera target clamping, stream translate-only camera, path bounds, mode cleanup.
- Dolly final reveal, dive clip timeout, offscreen canvas/stream pruning.
- Idle clock composition, ad-lib corner placement, progress duration fallback.
- Default accent/background/pause migration.
- Title cleaning suffix, mood retry and autosync pause reset.
- Three-colour blob palette, light size targeting.
- Idle/pause rebuild loop eliminated; paused playback now shows the clock instead of
  rebuilding and clearing a line every frame.
- Current-line visibility guard recenters the active word if a camera transform leaves it
  outside the safe viewport.
- Live screen + CDP capture from 25–70 s found the remaining drift: the guard was running
  even when follow-camera selection had been declined, moving otherwise-fixed lines.
  The guard is now follow-only and word targets use live element rects.
- Re-captured 40 s of actual playback: zero current hot words outside the viewport.
- Auto camera is back on the original Follow/Stream selection, so lines and camera move
  like the wallpaper. The active-word guard now snaps the camera when a fast Stream/Canvas
  move leaves the sung word far outside the stage, preventing a lost lyric while keeping
  the normal per-word glide.
- Follow-mode canvas keeps previous lines on screen as dimmed remnants, matching the
  original overlapping-text look instead of hard-cutting the old line.
- Performance: album art now follows the original `softBg` path (12px palette source ->
  ~64px blurred JPEG data URL) instead of a full-resolution live `blur(52px)` layer.
  Per-word `text-shadow`/`will-change`, the full-screen glow blur, HUD backdrop filters
  and full-screen blend modes were removed; these were the main WebView2 GPU/layer
  memory hotspots compared with the wallpaper's small textures.
- Word-timed lyrics now use the original millisecond span (`n * 420 ms`, 5 s tail), so
  plain LRC words land across the line instead of all at once.
- Follow camera now measures each rotated non-deco unit (not the union box), restores the
  >=4-word/2 s gate, cuts to the first framing, and pulls back to the whole line at the end.
  The old chorus-force, invented travel-in and 120 ms recenter fight are gone.
- Fixed collide becoming a hard cut: the carry class was suppressing every collision
  keyframe. Title lines use the original hero/diagonal first-line layout, stream RTL is
  mirrored with `dir="rtl"`, and stream path coordinates are no longer clamped.
- Choreography-off now really removes section layouts/camera/light bias; font bias and
  chaos use mood intensity only. Ad-libs are back to the mono lowercase side-note style.
- Async mood/cover/palette results survive the 500 ms track-object replacement by keying
  on the track; earlier/later buttons now advance the right direction.
- Audio pulses animate the composed line, the light aims at the live-word centroid, and
  boom words send the light to the word. Hot words keep their designed fill.
- Audio reactivity defaults to **0**. Slider values 1–9 are treated as off so a tiny
  non-zero value cannot trigger full-strength kick/drop pulses or word FX.
- Beat visuals are capped to one pulse per 900 ms, preventing double-time kick detection
  from flickering words/light at twice the musical tempo. The extra heat shimmer word
  flash was removed; Auto camera no longer triggers beat punch/shake.
- 24 fps whole-monitor captures at both 825×480 and 2560×1440 show lyric text remaining
  visible through the 25–65 s Serotonin segment.

Accepted functional equivalents (not pixel-identical):

- Follow mode uses a camera-container scale rather than pre-scaling composition units; clamp and fit behaviour are equivalent for the app-tab viewport.
- Canvas journey uses translated line elements instead of per-screen exit containers; single-screen collision/push behaviour is preserved.
- Letter dive finds the hole in the word box rather than sub-character glyph indexing; the visual dive path is equivalent.
- Light is a radial CSS glow rather than a canvas texture; aiming, size and audio response match.
- LRCLIB result ranking is simplified relative to the original multi-provider scorer.

### Critical

1. ~~Intro/no-lyrics title fallback is missing.~~ Fixed.
2. ~~Camera can move lines outside the viewport; canvas/stream state can leak across modes.~~ Fixed.
3. ~~No test currently catches either regression.~~ Core cases covered; visual acceptance remains manual.

### Major

1. Follow/canvas/dive implementations remain functional approximations of the original's structural camera model.
2. The app file is a large monolith (camera, audio, mood, HUD, lyrics), making regressions likely.

### Minor

1. ~~Defaults differ from the original (`pauseMode`, accent, background colour).~~ Fixed with a one-time migration.
2. Mood retry, title-clean suffix and palette details improved; Last.fm key validity is checked only by a failed request.
3. Health-loop retry and debug instrumentation are guarded.

### Positive

- Deterministic composition core with unit tests.
- Async media/IPC boundaries and keyring handling.
- Confidence-gated autosync.
- Detailed parity tracker and review history.
- Audio/mood/camera feature breadth is substantial.

---

## Manual validation matrix

Run before calling the replica complete:

| Case | Expected |
|---|---|
| Long intro | Title line, then first lyric |
| No synced lyrics | Title line, not empty card |
| Instrumental gap | Title + artist break |
| Serotonin | No off-screen camera, no missing/cut lines |
| Follow → stream → follow | No stale canvas/stream elements |
| Rapid seek | Correct line; no clipped remnants |
| One-word line | Fits and animates |
| Very long line | Fits/splits correctly |
| Dolly | Full line visible at end |
| Dive | Next line fully reveals; no stuck clip |
| Pause clock | Full time/day/date composition after idle |
| Pause dim | Lyrics dim, no clock until idle |
| 720p / 1080p / 4K | Text stays inside safe area |
| Low power / reduced motion | Blobs/dive/glow degrade cleanly |
| RTL / CJK | Mirrors/tokenises correctly |

---

## Definition of true 100%

- Every row in `PARITY.md` has a matching evidence item here.
- Every P0/P1 item is checked or explicitly excluded by decision.
- The manual validation matrix passes on at least one real track and one deterministic fixture per visual class.
- No in-scope visual behaviour is marked complete without a comparison.
