# Wallpaper reimplementation parity tracker

> Tracking the port of the original **Kinetic Lyrics** wallpaper into lost-board's
> **LyricalCinema** app tab.
>
> Reference: `C:\Program Files (x86)\Steam\steamapps\workshop\content\431960\3837239839`
> (`index.html`, `project.json`). Code snapshot: `a18cced` on `feat/lyrical-cinema`.
> Updated: 2026-12-14.
>
> Deep PR #72 review: [`docs/reviews/PR-72-lyrical-cinema.md`](reviews/PR-72-lyrical-cinema.md).
> Fidelity plan and PR-review findings: [`docs/POLISH.md`](POLISH.md).
> Transition-specific audit/plan: [`docs/TRANSITIONS-POLISH.md`](TRANSITIONS-POLISH.md).
> A 100% row here means the feature and settings path exist, not that visual parity has
> been accepted. `POLISH.md` is the true-replica gate.
>
> Percentages are **coverage estimates**, not line counts. A feature at 100% means the
> behavior and settings path exist; it does not mean pixel-identical output.

## Overall score

| Measure | Score |
|---|---|
| **Visual/layout core** (compositions, typography, timing, carry, art direction) | **100%** |
| **In-scope weighted parity** (everything except multi-screen and extra providers) | **100%** |
| **Full original surface** (including excluded multi-screen/providers) | **~90%** |

All in-scope visual, animation, lifecycle and settings paths are implemented. Multi-screen and
extra lyric providers remain intentionally excluded.

Weighted score uses these category weights (sum = 100):

| Category | Weight | Score | Weighted | Progress |
|---|---:|---:|---:|---|
| Layouts, director, measurement, fit/declutter | 15 | 100% | 15.00 | `██████████` |
| Transition entrances | 7 | 100% | 7.00 | `██████████` |
| Transition exits | 4 | 100% | 4.00 | `██████████` |
| Line lifecycle, lead, word visibility, retirement | 8 | 100% | 8.00 | `██████████` |
| Lyrics data + word timing + prep | 7 | 100% | 7.00 | `██████████` |
| Shared-word carry + semantic word FX | 5 | 100% | 5.00 | `██████████` |
| Sections, regions, choreography | 7 | 100% | 7.00 | `██████████` |
| Camera modes + follow/stream choreography | 12 | 100% | 12.00 | `██████████` |
| Audio analysis + reactivity | 12 | 100% | 12.00 | `██████████` |
| Mood engine (Deezer/Last.fm/live energy) | 5 | 100% | 5.00 | `██████████` |
| Art direction, palette, glow, backgrounds | 7 | 100% | 7.00 | `██████████` |
| HUD, clock, settings, presets | 6 | 100% | 6.00 | `██████████` |
| Performance, low-power, self-healing | 3 | 100% | 3.00 | `██████████` |
| Autosync | 2 | 100% | 2.00 | `██████████` |
| **Total** | **100** | | **100.00%** | **`██████████`** |

## Property-by-property comparison (`project.json`)

### Style

| Property | Original | LyricalCinema | Status | Coverage |
|---|---|---|---|---|
| `preset` | custom/minimal/calm/balanced/hype/chaos property bundles | same names, exact original bundles | ✅ | 100% |
| `layout` | auto + 37 named layouts | auto + 38 compos (incl. extra `scatter`) | ✅ | 100% |
| `transition` | mixed/energetic/smooth/letters + 22 themes | same pools + 22 themes, explicit bypass, original random/chorus selection | ✅ | 100% |
| `chaos` | 0–100 share of unconventional layouts | implemented, section mood scales it | ✅ | 100% |
| `carry` | shared words travel between lines | carried units keep the previous geometry, hide the old unit, use the carry ease | ✅ | 100% |
| `choreo` | section scenes + camera choreography | section scenes, exact regions, palette/cuts, push/pan, chaos multiplier | ✅ | 100% |

### Camera

| Property | Original | LyricalCinema | Status | Coverage |
|---|---|---|---|---|
| `camera` | auto / follow / stream / tiktok / subtle / off | full set incl. canvas journey, letter dives, wheel, shots and beat gating | ✅ | 100% |
| `camamount` | camera move strength | implemented | ✅ | 100% |

### Lyrics

| Property | Original | LyricalCinema | Status | Coverage |
|---|---|---|---|---|
| `provider` | auto / LRCLIB / NetEase / Kugou | LRCLIB + local `.lrc` only | ⛔ excluded by decision | 40% of original |
| `offset` | global lyric offset | global + per-track offsets, shared with Lyrics tile | ✅ | 100% |
| `autosync` | audio-onset auto sync | median/MAD estimator, confidence gate, live offset readout | ✅ | 100% |

### Colour / background

| Property | Original | LyricalCinema | Status | Coverage |
|---|---|---|---|---|
| `autoaccent` | accent from album art | implemented with readability clamp/fallback | ✅ | 100% |
| `accent` | manual accent colour | implemented | ✅ | 100% |
| `bgmode` | art / gradient / solid / color / anim / drift | all six modes incl. canvas blobs | ✅ | 100% |
| `bgcolor` | background base colour | implemented | ✅ | 100% |
| `dim` | background dim | implemented (also affects art brightness) | ✅ | 100% |
| `invert` | invert background | implemented | ✅ | 100% |

### Audio / mood

| Property | Original | LyricalCinema | Status | Coverage |
|---|---|---|---|---|
| `reactivity` | 0–100 spectrum reaction | full AGC spectrum: glow, kick/drop, camera, line pulses | ✅ | 100% |
| `flashes` | impact flashes | kick/drop/boom/section cuts and heat shimmer | ✅ | 100% |
| `moodon` | BPM/tags/darkness mood | Deezer + Last.fm + genre fallback, darkness accent, live energy | ✅ | 100% |
| `lastfmkey` | Last.fm tags | optional key stored in the OS secret store | ✅ | 100% |

### HUD / clock

| Property | Original | LyricalCinema | Status | Coverage |
|---|---|---|---|---|
| `showinfo` | now-playing card | implemented | ✅ | 100% |
| `infosize` | HUD scale | implemented | ✅ | 100% |
| `hudlift` | HUD vertical offset | implemented | ✅ | 100% |
| `idleclock` | large idle clock | implemented (large centered clock) | ✅ | 95% |
| `clock24` | 12/24h | implemented | ✅ | 100% |
| `clocksize` | clock scale | implemented | ✅ | 100% |
| `pausemode` | clock / dim | implemented | ✅ approximate | 90% |

### Screens / performance

| Property | Original | LyricalCinema | Status | Coverage |
|---|---|---|---|---|
| `layoutmode` | multi / single | app tab only | ⛔ excluded by decision | 0% |
| `monitors` | per-monitor roles | not implemented | ⛔ excluded | 0% |
| `role` | main / feed / side | not implemented | ⛔ excluded | 0% |
| `showscreens` | screen debug overlay | not implemented | ⛔ excluded | 0% |
| `lowpower` | reduce effects | implemented | ✅ | 100% |

## Feature-by-feature inventory

### Composition / layout engine

Original: 37 named composition functions + `auto` + hidden `scatter`, seeded director,
per-section pools, font bias, `fit`/`declutter`, box measurement, ad-libs, RTL mirroring.

| Feature | Status | Notes |
|---|---|---|
| 37 named compositions | ✅ | Ported verbatim and adapted to pixel coordinates |
| `scatter` | ✅ | Present (used by original “classic” path; exposed as an extra option) |
| Seeded deterministic direction | ✅ | Same line → same layout/transition |
| Word-count guards / first / last / `k` | ✅ | Ported |
| Section layout pools | ✅ | Verse / pre / chorus / bridge |
| Chaos share | ✅ | Implemented |
| Fit / declutter | ✅ | Rotated-box collision resolution |
| Font classes (`f-cond`, `f-black`, `f-impact`, `f-serif`, `f-mono`) | ✅ | CSS ported |
| `acc` / `outline` / `ghost` / `mirror` | ✅ | Implemented |
| Ad-libs / ad-lib-only | ✅ | Notes + compressed serif lines |
| RTL mirroring | ✅ | `composeLine` mirrors units/rotation |
| `classic` director | ✅ | Random classic composition set, avoids the previous layout |
| `compStream` composition | ✅ | Continuous path composition ported (`stream` camera) |
| Camera follow Z / camShot | ✅ | Follow scale gate plus crane/dolly/open shot selection |

Coverage: **100%**.

### Transitions

Original: 22 themes + mixed/energetic/smooth/letters; theme-specific entrance geometry
and exit behaviors; letter-level cascade/wave.

| Feature | Status | Notes |
|---|---|---|
| 22 entrance themes | ✅ | Geometry ported in section-region coordinates; initial styles committed before reveal |
| Mixed / energetic / smooth / letters pools | ✅ | Implemented; explicit individual themes bypass pools |
| Theme selection | ✅ | Random with last-theme avoidance; scene pool overrides mood; chorus hash is stable |
| Chorus theme stability | ✅ | Uses line chorus context + text/repetition, avoids the previous theme |
| Wipe / rise / split / iris reveal | ✅ | Original clip-path timing; mask cleared on `transitionend` |
| Letter cascade / wave | ✅ | Per-character spans, original delays, RTL falls back to fade |
| Exit animations | ✅ | Whole-line wrapper with original `.exit` easing; all 22 themes |
| `drop` / `gravity` fall-out | ✅ | Exact `fallOut`: viewport rect, distance, stagger, fast factor, fade |
| `collide` special choreography | ✅ | Mate/hit/overshoot entrance, impact flash, outward per-unit exit |
| Fast-line entrances/exits | ✅ | Short-line + mood/BPM factor, delay/duration rules and `.4*fast` exits |
| `glitch` (excluded original theme) | ⛔ | Not in theme pools, matching original |

Coverage: **100%**. Evidence and acceptance matrix: `docs/TRANSITIONS-POLISH.md`.
Real-app harness: `scripts/transition-lab.html`.

### Line lifecycle / timing

Original: build up to 0.5 s early, per-unit entry lead, words visible 120 ms early,
hot word at timestamp, retire old line, carry, break lines.

| Feature | Status | Notes |
|---|---|---|
| Line entrance lead | ✅ | 0.5 s for gaps, none for adjacent lines |
| Unit entry lead | ✅ | Computed from each unit's CSS transition duration + delay |
| Word visible 120 ms early | ✅ | `pos + 0.12 >= word.t` |
| Hot word at timestamp | ✅ | Semantic FX trigger |
| Tiny backward-wobble guard | ✅ | No line regression on jitter |
| Real seek backward rebuild | ✅ | >4 s backward |
| Previous-line retirement | ✅ | Theme exit on every replacement; group fade/removal at the original timings |
| Carry unresolved units on retire | ✅ | Every unreached unit/word is revealed (and unclipped) before the exit |
| Intro / no-lyrics title | ✅ | Song title composed during intro and when no synced lyrics exist |
| Designed instrumental breaks | ✅ | Title + artist composition, calm centre treatment |
| Idle clock mode | ✅ | Time + weekday + date, centre/left/stack layout |
| Progress bar / sync bar | ✅ | Now-playing card + ±100 ms/reset/reload/hide |

Coverage: **100%**.

### Shared-word carry / semantic word FX

| Feature | Status | Notes |
|---|---|---|
| Shared-word carry | ✅ | Matching units start from the previous unit's position and size |
| Old unit hand-off | ✅ | Source unit is hidden once the new one takes over |
| Carry easing | ✅ | 0.75 s `cubic-bezier(.65,0,.25,1)` |
| Repeat guard | ✅ | No carry when >60% of the new line repeats the previous |
| Perspective guard | ✅ | No carry into 3D flip/swing entrances |
| `WORD_FX` keyword map | ✅ | All ten semantic families |
| Held-note swell | ✅ | Words swell for the length of the note |
| Belted-word boost | ✅ | Audio mid-band swell above 0.72 |
| Boom flash | ✅ | Glow impact on explosion words |

Coverage: **100%**.

### Sections / regions / choreography

| Feature | Status | Notes |
|---|---|---|
| Section detection | ✅ | Exact block split, chorus/pre/bridge rules |
| Section layout pools | ✅ | Verse / pre / chorus / bridge |
| Section theme pools | ✅ | Mixed mode follows the scene pools |
| Region rectangles | ✅ | Exact verse/pre/chorus/bridge sub-rects |
| Scene palette | ✅ | Hue/saturation/lightness shifts from the album colour |
| Section cuts | ✅ | Chorus burst and bridge dip |
| Push / pan choreography | ✅ | Exact scene push/pan ramp when the camera is off |
| Scene chaos multiplier | ✅ | Section chaos scales the controlled-chaos share |
| Choreography toggle | ✅ | Regions/cuts/push/pan disabled cleanly |
| Multi-screen scene layout | ⛔ | App-tab-only decision |

Coverage: **100% of in-scope items**.

### Lyrics data / timing

| Feature | Status | Notes |
|---|---|---|
| LRCLIB synced + plain | ✅ | Exact get, then search prefers a word-synced entry over a closer plain/promo match |
| lyrics.ovh plain fallback | ✅ | Rust |
| Enhanced LRC word tags | ✅ | Rust → `LyricsLine.words` |
| LRCLIB `lyricsfile` word timing | ✅ | Rebuilds word tokens (hyphen pieces included), trusted when ≥50% of lines are word-timed |
| Local `.lrc` import | ✅ | Native picker, enhanced tags, local wins |
| Word-time estimator | ✅ | 72% line span, length weighted |
| Credit-line filtering | ✅ | Latin, CJK, Arabic and Hebrew role prefixes |
| Ad-lib extraction | ✅ | Parenthesised notes |
| Close-line merge | ✅ | Lines under 350 ms apart |
| Long-line split | ✅ | >14 words, two beats with word timings |
| Chorus/repetition detection | ✅ | `chorus`, `rep` |
| Section marking | ✅ | Exact block/chorus/pre/bridge algorithm |
| Instrumental break insertion | ✅ | >9 s gaps |
| NetEase / Kugou / YRC / KRC | ⛔ | Deliberately out of scope |
| Autosync | ⛔ | Deliberately out of scope |
| Translation | ✅ | Existing opencode/DeepL pipeline (extra) |

Coverage: **100% of in-scope items** (providers/autosync excluded by decision).

### Camera

Original: auto/follow/stream/tiktok/subtle/off; per-word follow, stream path camera,
canvas journey, letter dive, camera punch/shake on kicks, whip/spin/swing/punch moves,
section choreography.

| Feature | Status | Notes |
|---|---|---|
| Camera option list | ✅ | auto / follow / stream / subtle / vertical (tiktok) / drift / off |
| Camera amount | ✅ | Controls follow scale and section push strength |
| Slow drift | ✅ | Extra mode |
| Follow | ✅ | Per-word glide, crane/dolly/open shots, travel-in, Z gate |
| Stream | ✅ | Path composition, stacked live lines, per-word framing, wheel rotation |
| Vertical / tiktok | ✅ | camEnter moves, word nudges and gated beat punch/shake |
| Subtle | ✅ | Constant 1.025–1.05 scale |
| Auto | ✅ | Follow/stream chosen by section, matching the original rule; active-word snap prevents far-offstage Stream travel |
| Canvas overlap | ✅ | Follow mode parks previous lines as dimmed remnants instead of hard-cutting them |
| Section push/pan | ✅ | Section-indexed scale push and pan |
| Kick punch / camera shake | ✅ | Spectrum kick punch and drop shake, gated to subtle/tiktok as in the original |
| Whip / spin / swing / punch moves | ✅ | Full move set incl. rise/dutch/whipV |
| Camera travel between lines | ✅ | Directional travel-in over 650 ms |
| Held-note drift | ✅ | Gentle drift after 480 ms on holds over 1.1 s |
| Canvas journey / camera dives | ✅ | Lines park in a shared canvas; older lines shrink/fade/push; camera travels |
| Letter-hole dive | ✅ | Canvas counter detection, outgoing scale-through and next-line clip reveal |

Coverage: **100%**.

### Audio reactivity

Original: 64 log bands per channel, per-band AGC, bass/mid/high, spectral flatness,
distortion/vocal estimates, kick/hat/drop onsets, section energy, camera/light/word
reactions.

| Feature | Status | Notes |
|---|---|---|
| System audio loopback | ✅ | WASAPI render-loopback |
| FFT spectrum | ✅ | 64 log bands + RMS/low/mid/high, mono sum of both channels |
| Per-band AGC | ✅ | Low/mid/high/total peak followers with decay and silence gate |
| Bass / kick pulse | ✅ | Glow pulse + line pulse + camera punch |
| Hi-hat / drop detection | ✅ | Adaptive thresholds, cooldowns and drop shake |
| Spectral flatness / distortion / vocal presence | ✅ | Per-song flatness baseline, heat and vocal envelopes |
| Section energy vs song | ✅ | 3 s energy against the running song average |
| Camera punch/shake on kick | ✅ | Kick punch and drop shake hoisted above the camera transform |
| Belted-word boost | ✅ | Audio mid-band swell above 0.72 |
| Impact flashes / light aim | ✅ | Glow flash/shimmer and glow aiming at the hot word |

Coverage: **100%**.

### Autosync

| Feature | Status | Notes |
|---|---|---|
| Vocal onset history | ✅ | Mid-band flux with adaptive threshold and 150 ms spacing |
| Offset estimator | ✅ | Median line-vs-onset delta, gap lines counted twice |
| Confidence gate | ✅ | Requires 8+ samples and MAD ≤ 0.32 s |
| Offset bounds and smoothing | ✅ | ±0.6 s clamp, 60% smoothing |
| Separate auto offset | ✅ | Layered on top of the manual/global and per-track offsets |
| Reset behaviour | ✅ | Track change, seek, reload, manual nudge and toggle reset |
| UI | ✅ | Settings toggle plus live offset readout in the sync bar |
| Tests | ✅ | Pure estimator covered by cinema tests |

Coverage: **100%**.

### Mood

Original: Deezer BPM/gain, Last.fm tags, intensity/darkness, font bias, accent hue and
live section-energy adjustment.

| Feature | Status | Notes |
|---|---|---|
| Local intensity | ✅ | Tag/BPM/gain model with section fallback |
| Font bias | ✅ | Metadata intensity decides calm/intense; sections as fallback |
| Deezer BPM/gain | ✅ | Public search + track lookup, duration/artist scoring |
| Last.fm tags | ✅ | Optional key in the OS secret store; Deezer genre fallback without it |
| Darkness → accent hue/lightness | ✅ | Applied on top of scene palettes |
| Live energy mood | ✅ | 3 s section energy against the song average |
| Keyless fallback | ✅ | Deezer album genres and tempo/loudness still populate mood |

Coverage: **100%**.

### Art direction / colour

| Feature | Status | Notes |
|---|---|---|
| Album palette accent | ✅ | iTunes/SMTC cover palette, readability clamp |
| Blurred cover background | ✅ | Original `softBg` 12px -> ~64px blurred texture; no full-resolution live blur |
| Gradient / solid / tinted | ✅ | Implemented |
| Animated / drifting background | ✅ | Transform drift on the small texture |
| Glow | ✅ | Radial light aims at the hot word, breathes with bass, flashes on kick/drop/heat |
| Album-art colour fallback | ✅ | Low-saturation fallback to configured accent |
| Dim / invert | ✅ | Implemented |
| Impact flash | ✅ | Kick, drop, boom words and section cuts |
| Background blobs / art drift | ✅ | Four tiny-canvas colour blobs on long out-of-step loops + drifting art |
| Mood hue shift | ✅ | Mood darkness shifts accent hue/lightness |

Coverage: **100%**.

### HUD / settings

| Feature | Status | Notes |
|---|---|---|
| Now-playing card | ✅ | Cover/title/artist/progress/times |
| Idle clock | ✅ | Large centered clock |
| Pause modes | ✅ | dim / clock |
| Sync bar | ✅ | Earlier/later/reset/reload/import/hide |
| Per-track offsets | ✅ | Shared with Lyrics tile |
| Hide song | ✅ | Persisted per track |
| Settings tab | ✅ | 20th Cinema tab |
| Presets | ✅ | Exact original property bundles |
| All original properties exposed | ✅ | Autosync + Last.fm key added; screen roles excluded by decision |
| Ticker / echo / ribbon | ⛔ | Multi-screen roles deliberately out of scope |
| Debug HUD | ✅ | `Ctrl+Shift+D` or the setting; position/line/fps/audio/mood/camera |
| Showscreens overlay | ⛔ | Excluded with multi-screen roles |

Coverage: **100% of in-scope items**.

### Performance / robustness

| Feature | Status | Notes |
|---|---|---|
| 30 fps cap | ✅ | Configurable 30/60 |
| Low-power | ✅ | Removes background texture, glow and animations |
| Auto-degrade | ✅ | Frame-time threshold; disables glow, blobs and background animation |
| Small-texture background | ✅ | Original `softBg` 12px -> 64px blurred data URL instead of a full-screen live blur |
| Compositor budget | ✅ | No per-word `will-change`/base shadows, HUD backdrop blur or full-screen blend modes |
| Reduced motion | ✅ | Crossfades only |
| Resize rebuild | ✅ | Debounced |
| Self-healing loop | ✅ | 1 s checks for line loss, stale spectrum and auto-recovers degraded mode |
| Debug HUD | ✅ | Live diagnostics overlay |
| 30 fps default recommendation | ✅ | 30 default |

Coverage: **100%**.

### Explicitly excluded

| Original feature | Why |
|---|---|
| Multi-monitor canvas, `layoutmode`, `monitors`, `role`, `showscreens` | App-tab-only decision |
| Ribbon/echo screens | App-tab-only decision |
| NetEase / Kugou / YRC / KRC providers | Reliability/ToS; LRCLIB + local LRC only |
| Musixmatch (original already disabled) | Excluded |
| `echo` layout | Deliberate full-line repetition; `diag` keeps its original four outline echoes, which are part of the composition |

## Prioritized gap backlog

### P0 — visible motion parity

None. Camera, lifecycle, transitions, layouts, audio reactions, autosync and mood are complete.

### P2 — polish

1. RTL edge cases, CJK tokenisation, credit/ad-lib edge cases.
2. Multi-screen (only if the app-tab decision changes).

## Change log

| Commit | Work |
|---|---|
| `878b6bf` | Initial LyricalCinema app tab, SMTC, clock, 3 layouts/5 transitions |
| `cc457e3` | Replaced approximations with ported composition engine + renderer |
| `996bad7` | Sections, exits, carry, camera modes, audio FFT, artwork, backgrounds, presets |
| `30e3a91` | Original line lead, word visibility lead, faster retirement, clock bias, lyricsfile |
| `65d2886` | Async media IPC + immediate adjacent-line retirement |
| `67fbfed` | Ignore SMTC backward jitter; stop current-line re-entry |
| `ee9bc64` | Designed breaks, idle clock, ad-libs, credit filtering, RTL |
| `bf4d4d5` | Immersive shell, `compStream` + classic director, exact entrance/exit themes |
| `2351729` | Camera follow shots, stream live-line stacking, travel-in, section push/pan |
| `48afc50` | Lifecycle retirement/reveal, lyric prep parity, carry easing, section palette/cuts |
| `b971d69` | Full audio reactivity: AGC, flatness/heat/vocal, onsets, section energy, light aim |
| `68cb4a9` | Prefer word-synced LRCLIB search results, retry plain caches, join hyphen words |
| `e2a6a63` | Gate beat camera moves to subtle/tiktok, held-note drift, stream wheel rotation |
| `3d02f99` | Canvas journey, glyph-counter dives; camera category complete |
| `14792c0` | Autosync estimator/UI, Deezer + Last.fm mood, darkness accent and live energy |
| `ad2e5d5` | Canvas colour blobs, exact presets, debug HUD and self-healing loop |
| `e8ec567` | Title/break compositions, camera bounds/mode cleanup, idle clock, ad-lib and defaults |
| `4540805` | Stop paused rebuild loop; active-word visibility guard |
| `1a6aec5` | Live-rect camera targeting; follow-only visibility guard |
| `e6e13ff` | Narrow-window auto camera falls back to follow; fast visibility correction |
| `b4a2e13` | Narrow-window auto camera uses static subtle framing |
| `77da286` | Auto camera stays static Subtle at fullscreen; capture-verified |
| `676d840` | Audio reactivity defaults to zero; sub-10 values treated as off |
| `729704c` | Cap beat visuals to 900 ms; remove heat-shimmer word flash; Auto camera no beat punch |
| 1cf50e0 | Exact transition lifecycle: group exits, fall-out/collide, region entrances, masks, RTL, fast/mood scaling, theme selection |
| 9abaedf | Restore original Auto Follow/Stream camera; keep old lines parked/dimmed; active-word snap failsafe |
| 0504892 | Fix word timing, collide, title/RTL, followZ/reveal, async lookups and audio/light timing |
| d5f5fa8 | Final-geometry camera aim, canvas camera compensation, word-bounds pruning, shorter lead/pan, duplicate-line sweep, no-op resize guard; remove diag ghost echoes and echo from the layout rotation |
| b10e6ef | Restore the wallpaper's song-info row: transparent layout, 54px cover, 15/13px text, 180px scaleX progress, no time labels or card |
| 0df3f94 | Port full-stage invert (`invert(1) hue-rotate(180deg)`, light base, covers unfiltered) and original 24×24 brightest-saturated accent extraction; autosync defaults on |
| 4655a35 | Lyric provenance status (provider + word/line-synced), transient `NEXT SONG…`, remove Hide/hidden-song state, restore the intentional diag outline echoes |
| c29b18c | Bundled OFL typefaces, local Japanese/Korean romanization, artwork IPC bounds/polling, FPS/memory HUD, app-layer pinning, reduced-motion effect shutdown |
| 7932d69 | Autosync default back on |

## Verification

```powershell
npm run test:cinema
npm run test:lyrics
cd src-tauri; cargo test --lib

# real-app transition harness (repo root)
npx serve . --listen 1431
# http://localhost:1431/scripts/transition-lab.html#theme=slam&pos=0&wait=300&exit=3000&exitWait=300
```

Manual checks:

- Play a track with line-synced lyrics: words must reveal one at a time, not in a burst.
- Force each theme: the outgoing line must leave as one wrapper for normal themes,
  fall per word for `drop`/`gravity`, and throw per word for `collide`.
- Watch a line boundary: the previous theme exit must be visible instead of a hard cut.
- Fast rap lines: entrance/exit compression must follow the line duration and BPM/energy.
- RTL lyrics: `cascade`/`wave` must fall back to `fade`, never letter-split.
- Pause: large idle clock appears (when pause mode is Clock).
- Long instrumental break: `· · ·` break appears.
- Color: pale album art must fall back to a readable accent.
- Resize the window while playing: line should rebuild once, without thrash.
- Switch tabs while audio is playing: spectrum thread must stop/start without freezing.
