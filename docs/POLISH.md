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

- [ ] When there is no current timed line, compose the song title as a title line.
- [ ] When synced lyrics are absent but a track exists, keep the title line visible instead of the empty card.
- [ ] When an instrumental break line is reached, compose title + artist using the original `showBreak` styling.
- [ ] Keep the "hidden song" and true error/empty states as distinct states.
- [ ] Title lines must retire through the normal line lifecycle, not be cleared abruptly.

#### Acceptance checks

- [ ] Start a track with a 10 s intro: title is visible during the intro and transitions to the first lyric.
- [ ] Play a track with no synced lyrics: title remains visible and readable.
- [ ] Reach a prepared long gap: title + artist appear instead of dots.
- [ ] Hide the song: no title is shown, only the hidden state.

---

### P0-2. Camera bounds, mode cleanup and clipped lines

#### Symptoms observed

- On **Serotonin**, the first few words are fine, then the camera moves partly/fully outside the screen.
- The next lines appear missing.
- Some lines are cut vertically at the viewport edge rather than scaled down.

#### Confirmed code defects

- [ ] **Canvas/stream state is not cleared on mode changes.**  
  `buildLine` clears `canvasLive` in the follow branch, but the stream branch does not. Canvas-parked lines can survive into stream mode with old translate/scale values.
- [ ] **No camera target clamp.**  
  Follow/dolly/crane targets are applied directly; a target can place the current line outside the viewport.
- [ ] **Stream scale floor is too low.**  
  `Math.max(0.5, ...)` can still leave a line wider/taller than the screen; stage `contain`/`overflow` then clips it visibly.
- [ ] **Stream path can drift.**  
  `compStream` accumulates path coordinates across a run; unbounded drift produces very large boxes and unreachable camera targets.
- [ ] **Dolly has no final reveal.**  
  Dolly ends centred on the last word; the rest of the line can remain outside the frame.
- [ ] **Dive clip has no safety cleanup.**  
  An interrupted dive can leave `clip-path` on the new line, producing a hard-edged partial line.

#### Required fixes

- [ ] Before applying any camera transform, clamp the current line's screen box to a safe inset of the stage. At minimum, keep the line centre and a margin visible.
- [ ] Clear `canvasLive`, `streamLive`, `pendingDive` and stale inline transforms whenever the effective camera mode changes.
- [ ] Normalise/limit `compStream` world coordinates; wrap or reset the path when the box exceeds the intended canvas.
- [ ] Make stream fit the whole line: raise the minimum scale or cap the box before applying the camera.
- [ ] Dolly: after travelling to the last word, pull back to frame the whole line.
- [ ] Crane: clamp the vertical target so the active word stays visible.
- [ ] Dive: reject holes outside the viewport, convert coordinates with the final camera transform, and always clear `clip-path` after a timeout.
- [ ] Drop canvas/stream lines that are fully outside the viewport instead of leaving clipped fragments.

#### Acceptance checks

- [ ] Play Serotonin start-to-end without a line leaving the screen.
- [ ] Switch follow → stream → follow during playback; no old lines remain.
- [ ] Seek rapidly across sections; no stale canvas/stream/clip fragments.
- [ ] Long lines, one-word lines and very tall lines all fit or intentionally crop only decorative bleed, never the words.
- [ ] Dolly ends with the full line visible.
- [ ] Dive either reveals the next line fully or aborts without leaving a clip.

---

## P1 — fidelity audit findings

These are additional gaps found while comparing the original wallpaper with the current port.

### Lifecycle / text treatment

- [ ] **Intro title line** — missing (see P0-1).
- [ ] **No-lyrics title line** — missing (see P0-1).
- [ ] **Break title + artist** — current `· · ·` placeholder is not the original.
- [ ] **Ad-lib corner placement** — original chooses the corner farthest from all words and avoids the HUD corner; current note is fixed bottom-right.
- [ ] **Ad-lib opacity/entry** — original fades in at 55% after 0.3 s; verify current timing.
- [ ] **Line fetch retry** — original retries twice at 20 s/60 s; current health loop retries indefinitely at 60 s.
- [ ] **Title line during empty lyrics** — title should not be replaced by the empty card.

### Idle clock / pause

- [ ] **Idle clock composition** — original composes time + weekday + date with random centre/left/stack style and `f-cond/f-black/f-impact`; current clock is a single text run.
- [ ] **Pause mode default** — original `pausemode = clock`; current default is `dim`.
- [ ] **Pause dim timing** — original dims lyrics for up to 5 minutes after pause, then idle clock; current pause/idle transition needs side-by-side verification.
- [ ] **Clock scale/hud lift** — verify all three clock scales use the original percentage semantics.

### Camera architecture

- [ ] **Follow scaling** — original scales the composition at build time by `followZ` (cap 1.6) and then only translates the camera. Current version scales the camera container; this changes line boxes, clipping and reveal behaviour.
- [ ] **Camera amount semantics** — original `camamount` changes how often follow is picked, not the follow zoom cap. Current `maxScale` also uses it.
- [ ] **Stream path camera** — original uses `pathCamTo` across live lines with `pathAim`; current uses a line-box camera with stacked DOM lines.
- [ ] **Canvas journey** — original has per-screen exit containers, world coordinates, shrink/push/collision logic; current approximates with line translation/scale.
- [ ] **Letter dive** — original finds a specific glyph counter and carries that letter; current renders the whole unit and finds the largest hole.
- [ ] **Wheel rotation** — verify origin and rotation against the original path camera.
- [ ] **Held-note drift** — verify duration/amplitude against `camFollowTo` hold logic.
- [ ] **Beat camera gating** — fixed; only subtle/tiktok punch/shake.

### Lyrics / metadata

- [ ] **LRCLIB candidate scoring** — original has `lrcPenalty`, `scoreCand`, `sim`, main-artist parsing, duration penalties; current Rust search uses a simplified scorer.
- [ ] **Title cleaning** — original strips bracketed qualifiers and ` - ...` suffixes; current `clean_title` handles brackets only.
- [ ] **Mood retry** — original retries mood once after 20 s on network failure; current has no retry.
- [ ] **Autosync on pause/resume** — onset history should reset or re-anchor when playback pauses/resumes.
- [ ] **Last.fm key validation** — UI says connected for any non-empty key; original key may be invalid until a request fails.
- [ ] **Provider selection** — intentionally excluded; document the decision in review.

### Art direction / colour

- [ ] **Three-colour palette** — original extracts `c0/c1/c2` from cover pixels with dim factors `.85/.7/.5`; current uses accent/secondary.
- [ ] **Light texture and size** — original canvas light with `--lsz`; current radial glow has a fixed size.
- [ ] **Blob palette** — original uses the cover palette plus accent; current uses accent/secondary (verify after palette work).
- [ ] **Default accent** — original default is red-pink `1 0.3 0.43`; current default is orange `#ff9a62`.
- [ ] **Default background colour** — original `0.06 0.06 0.08`; current `#050507`.
- [ ] **Background drift** — verify original drift speed/direction and parallax against current CSS.

### HUD / settings / debug

- [ ] **Progress-bar fallback** — original uses lyric-file duration when player duration is missing/impossible; current uses `track.duration_ms` only.
- [ ] **Ticker/status text** — original has a debug/status ticker; current debug HUD is a separate overlay.
- [ ] **Presets** — now exact bundles; verify every preset application path.
- [ ] **Debug HUD** — added; verify it does not affect layout or performance.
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

- [ ] Health loop: guard against repeated line rebuilds when composition throws.
- [ ] Health loop: only restart audio when capture is actually stale, not every quiet passage.
- [ ] Camera: clamp all targets through one helper instead of per-mode fixes.
- [ ] Camera: reset inline `translate/scale/rotate/clipPath` on line retirement.
- [ ] Dive: add an abort path and a 1.2 s clip cleanup timer.
- [ ] Canvas/stream: cap DOM line elements and remove offscreen nodes.
- [ ] Add debug HUD fields for line boxes and camera target/actual.
- [ ] Check reduced-motion and low-power for blobs, glow, dive and canvas.
- [ ] Profile 4K + all blobs + stream canvas; verify FPS cap and degradation.
- [ ] Document intentional exclusions: multi-monitor roles, ribbon/echo, showscreens, extra providers.

---

## PR #72 review — fidelity-first

**Intent:** add LyricalCinema as an app tab with kinetic lyrics, SMTC support, audio reactivity and camera/art systems.

**Verdict: Request changes for a true replica.**

### Critical

1. Intro/no-lyrics title fallback is missing.
2. Camera can move lines outside the viewport; canvas/stream state can leak across modes.
3. No test currently catches either regression.

### Major

1. Several camera and dive behaviours are structural approximations (container scaling, whole-unit dive, canvas line translation) rather than the original's composition/world-coordinate model.
2. Visual verification is manual; the parity table overstates fidelity.
3. The app file is a large monolith (camera, audio, mood, HUD, lyrics), making regressions likely.

### Minor

1. Defaults differ from the original (`pauseMode`, accent, background colour).
2. Mood retry, title-clean suffix and palette details are approximate.
3. Health-loop retry and debug instrumentation need guards.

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
