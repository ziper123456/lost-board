# Wallpaper reimplementation parity tracker

> Tracking the port of the original **Kinetic Lyrics** wallpaper into lost-board's
> **LyricalCinema** app tab.
>
> Reference: `C:\Program Files (x86)\Steam\steamapps\workshop\content\431960\3837239839`
> (`index.html`, `project.json`). Code snapshot: `14792c0` on `feat/lyrical-cinema`.
> Updated: 2026-12-12.
>
> Percentages are **coverage estimates**, not line counts. A feature at 100% means the
> behavior and settings path exist; it does not mean pixel-identical output.

## Overall score

| Measure | Score |
|---|---|
| **Visual/layout core** (compositions, typography, timing, carry, art direction) | **~98%** |
| **In-scope weighted parity** (everything except multi-screen and extra providers) | **96.9%** |
| **Full original surface** (including excluded multi-screen/providers) | **~88%** |

The remaining in-scope gap is mostly art-direction/HUD/performance polish; multi-screen and
extra lyric providers are intentionally excluded.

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
| Art direction, palette, glow, backgrounds | 7 | 85% | 5.95 | `████████░░` |
| HUD, clock, settings, presets | 6 | 80% | 4.80 | `████████░░` |
| Performance, low-power, self-healing | 3 | 70% | 2.10 | `███████░░░` |
| Autosync | 2 | 100% | 2.00 | `██████████` |
| **Total** | **100** | | **96.85%** | **`██████████`** |

## Property-by-property comparison (`project.json`)

### Style

| Property | Original | LyricalCinema | Status | Coverage |
|---|---|---|---|---|
| `preset` | custom/minimal/calm/balanced/hype/chaos property bundles | same names, approximate bundles | 🟡 partial | 80% |
| `layout` | auto + 37 named layouts | auto + 38 compos (incl. extra `scatter`) | ✅ | 100% |
| `transition` | mixed/energetic/smooth/letters + 22 themes | same pools + 22 themes | ✅ | 90% |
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
| `autoaccent` | accent from album art | implemented with readability clamp/fallback | ✅ | 95% |
| `accent` | manual accent colour | implemented | ✅ | 100% |
| `bgmode` | art / gradient / solid / color / anim / drift | all six modes | ✅ approximate | 90% |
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
| 22 entrance themes | ✅ | Geometry ported |
| Mixed / energetic / smooth / letters pools | ✅ | Implemented |
| Deterministic theme selection | ✅ | Hash + section pools |
| Chorus theme stability | ✅ | Section/chorus pools used; per-theme timing matched |
| Wipe clip reveal | ✅ | Clip-path with original inset timing |
| Letter cascade / wave | ✅ | Per-character spans and original delays |
| Exit animations | ✅ | All themes implemented for gap lines; adjacent lines hard-cut to avoid overlap |
| `collide` special choreography | ✅ | Collision keyframes on entrance; outward exits |
| `glitch` (excluded original theme) | ⛔ | Not in theme pools, matching original |

Coverage: **100%** (entrances and exits; adjacent-line hard-cut is deliberate).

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
| Previous-line retirement | ✅ | Immediate for adjacent; exit for gaps |
| Carry unresolved units on retire | ✅ | Every unreached unit/word is revealed before the exit |
| Designed instrumental breaks | ✅ | `· · ·` pulse |
| Idle clock mode | ✅ | Large centered clock |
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
| Auto | ✅ | Follow/stream chosen by section, matching the original rule |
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
| Blurred cover background | ✅ | + dim/brightness |
| Gradient / solid / tinted | ✅ | Implemented |
| Animated / drifting background | ✅ | CSS approximations |
| Glow | 🟡 | CSS radial glow, not the original canvas light aiming at words |
| Album-art colour fallback | ✅ | Low-saturation fallback to configured accent |
| Dim / invert | ✅ | Implemented |
| Impact flash | 🟡 | Boom-word glow only |
| Background blobs / art drift | 🟡 | Animated gradient, not the original tiny-canvas blobs |
| Mood hue shift | ⛔ | Depends on mood engine |

Coverage: **85%**.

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
| Presets | 🟡 | Approximate property bundles |
| All original properties exposed | 🟡 | Missing autosync, lastfm key, screens (excluded) |
| Ticker / echo / ribbon | ⛔ | Multi-screen roles excluded |
| Debug HUD | ⛔ | Not implemented |
| Showscreens overlay | ⛔ | Excluded |

Coverage: **80%**.

### Performance / robustness

| Feature | Status | Notes |
|---|---|---|
| 30 fps cap | ✅ | Configurable 30/60 |
| Low-power | ✅ | Disables background blur/glow animation |
| Auto-degrade | ✅ | Frame-time threshold |
| Reduced motion | ✅ | Crossfades only |
| Resize rebuild | ✅ | Debounced |
| Self-healing loop | 🟡 | Basic rebuild on errors/missing; no 1 s health loop |
| Debug HUD | ⛔ | Not implemented |
| 30 fps default recommendation | ✅ | 30 default |

Coverage: **70%**.

### Explicitly excluded

| Original feature | Why |
|---|---|
| Multi-monitor canvas, `layoutmode`, `monitors`, `role`, `showscreens` | App-tab-only decision |
| Ribbon/echo screens | App-tab-only decision |
| NetEase / Kugou / YRC / KRC providers | Reliability/ToS; LRCLIB + local LRC only |
| Musixmatch (original already disabled) | Excluded |

## Prioritized gap backlog

### P0 — visible motion parity

None. Camera, lifecycle, transitions, layouts, audio reactions, autosync and mood are complete.

### P2 — polish

1. Exact preset bundles and camera amount curve.
2. Ticker / idempotent debug HUD / self-healing health loop.
3. RTL edge cases, CJK tokenisation, credit/ad-lib edge cases.
4. Multi-screen (only if the app-tab decision changes).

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

## Verification

```powershell
npm run test:cinema
cd src-tauri; cargo test --lib
```

Manual checks:

- Play a track with line-synced lyrics: words must reveal one at a time, not in a burst.
- Watch a line boundary: the previous line must disappear before the next timestamp.
- Pause: large idle clock appears (when pause mode is Clock).
- Long instrumental break: `· · ·` break appears.
- Color: pale album art must fall back to a readable accent.
- Resize the window while playing: line should rebuild once, without thrash.
- Switch tabs while audio is playing: spectrum thread must stop/start without freezing.
