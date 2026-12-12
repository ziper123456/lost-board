# Wallpaper reimplementation parity tracker

> Tracking the port of the original **Kinetic Lyrics** wallpaper into lost-board's
> **LyricalCinema** app tab.
>
> Reference: `C:\Program Files (x86)\Steam\steamapps\workshop\content\431960\3837239839`
> (`index.html`, `project.json`). Code snapshot: `2351729` on `feat/lyrical-cinema`.
> Updated: 2026-12-12.
>
> Percentages are **coverage estimates**, not line counts. A feature at 100% means the
> behavior and settings path exist; it does not mean pixel-identical output.

## Overall score

| Measure | Score |
|---|---|
| **Visual/layout core** (compositions, typography, timing, carry, art direction) | **~96%** |
| **In-scope weighted parity** (everything except multi-screen and extra providers) | **79.4%** |
| **Full original surface** (including excluded multi-screen/providers) | **~74%** |

The in-scope number is lower than the visual number because camera choreography, audio
analysis, mood APIs and autosync are still substantially incomplete.

Weighted score uses these category weights (sum = 100):

| Category | Weight | Score | Weighted | Progress |
|---|---:|---:|---:|---|
| Layouts, director, measurement, fit/declutter | 15 | 100% | 15.00 | `██████████` |
| Transition entrances | 7 | 100% | 7.00 | `██████████` |
| Transition exits | 4 | 100% | 4.00 | `██████████` |
| Line lifecycle, lead, word visibility, retirement | 8 | 90% | 7.20 | `█████████░` |
| Lyrics data + word timing + prep | 7 | 90% | 6.30 | `█████████░` |
| Shared-word carry + semantic word FX | 5 | 90% | 4.50 | `█████████░` |
| Sections, regions, choreography | 7 | 90% | 6.30 | `█████████░` |
| Camera modes + follow/stream choreography | 12 | 78% | 9.36 | `████████░░` |
| Audio analysis + reactivity | 12 | 45% | 5.40 | `████░░░░░░` |
| Mood engine (Deezer/Last.fm/live energy) | 5 | 30% | 1.50 | `███░░░░░░░` |
| Art direction, palette, glow, backgrounds | 7 | 85% | 5.95 | `████████░░` |
| HUD, clock, settings, presets | 6 | 80% | 4.80 | `████████░░` |
| Performance, low-power, self-healing | 3 | 70% | 2.10 | `███████░░░` |
| Autosync | 2 | 0% | 0.00 | `░░░░░░░░░░` |
| **Total** | **100** | | **79.41%** | **`████████░░`** |

## Property-by-property comparison (`project.json`)

### Style

| Property | Original | LyricalCinema | Status | Coverage |
|---|---|---|---|---|
| `preset` | custom/minimal/calm/balanced/hype/chaos property bundles | same names, approximate bundles | 🟡 partial | 80% |
| `layout` | auto + 37 named layouts | auto + 38 compos (incl. extra `scatter`) | ✅ | 100% |
| `transition` | mixed/energetic/smooth/letters + 22 themes | same pools + 22 themes | ✅ | 90% |
| `chaos` | 0–100 share of unconventional layouts | implemented, section mood scales it | ✅ | 100% |
| `carry` | shared words travel between lines | implemented, skipped on immediate repeats | ✅ | 95% |
| `choreo` | section scenes + camera choreography | toggle, sections, regions, camera push/pan | ✅ | 92% |

### Camera

| Property | Original | LyricalCinema | Status | Coverage |
|---|---|---|---|---|
| `camera` | auto / follow / stream / tiktok / subtle / off | auto / follow / stream / vertical / subtle / off (+drift, crane/dolly/open shots) | ✅ | 78% |
| `camamount` | camera move strength | implemented | ✅ | 100% |

### Lyrics

| Property | Original | LyricalCinema | Status | Coverage |
|---|---|---|---|---|
| `provider` | auto / LRCLIB / NetEase / Kugou | LRCLIB + local `.lrc` only | ⛔ excluded by decision | 40% of original |
| `offset` | global lyric offset | global + per-track offsets, shared with Lyrics tile | ✅ | 100% |
| `autosync` | audio-onset auto sync | not implemented | ⛔ | 0% |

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
| `reactivity` | 0–100 spectrum reaction | 0–100; glow + kick pulse | 🟡 partial | 45% |
| `flashes` | impact flashes | glow flash on “boom” word FX only | 🟡 partial | 50% |
| `moodon` | BPM/tags/darkness mood | local section mood only | 🟡 partial | 30% |
| `lastfmkey` | Last.fm tags | not implemented | ⛔ | 0% |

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
| Line entrance lead | ✅ | 0.5 s gaps / 0.22 s adjacent |
| Unit entry lead | ✅ | Based on transition duration |
| Word visible 120 ms early | ✅ | `pos + 0.12 >= word.t` |
| Hot word at timestamp | ✅ | Semantic FX trigger |
| Tiny backward-wobble guard | ✅ | No line regression on jitter |
| Real seek backward rebuild | ✅ | >4 s backward |
| Previous-line retirement | ✅ | Immediate for adjacent; exit for gaps |
| Carry unresolved units on retire | ⛔ | Original reveals missing words during exit |
| Designed instrumental breaks | ✅ | `· · ·` pulse |
| Idle clock mode | ✅ | Large centered clock |
| Progress bar / sync bar | ✅ | Now-playing card + ±100 ms/reset/reload/hide |

Coverage: **90%**.

### Lyrics data / timing

| Feature | Status | Notes |
|---|---|---|
| LRCLIB synced + plain | ✅ | Rust cache, negatives |
| lyrics.ovh plain fallback | ✅ | Rust |
| Enhanced LRC word tags | ✅ | Rust → `LyricsLine.words` |
| LRCLIB `lyricsfile` word timing | ✅ | YAML parser in Rust |
| Local `.lrc` import | ✅ | Native picker, local wins |
| Word-time estimator | ✅ | 72% line span, length weighted |
| Credit-line filtering | ✅ | Prep filter |
| Ad-lib extraction | ✅ | Notes |
| Long-line split | ✅ | Two beats |
| Chorus/repetition detection | ✅ | `chorus`, `rep` |
| Section marking | ✅ | verse/pre/chorus/bridge |
| Instrumental break insertion | ✅ | >9 s gaps |
| NetEase / Kugou / YRC / KRC | ⛔ | Excluded by decision |
| Autosync | ⛔ | Not implemented |
| Translation | ✅ | Existing opencode/DeepL pipeline (not in original) |

Coverage: **90%** (excluding providers/autosync).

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
| Stream | 🟡 | Path composition + stacked live lines + per-word framing; wheel rotation missing |
| Vertical / tiktok | 🟡 | Line translates vertically; no full choreography |
| Subtle | ✅ | Constant 1.025–1.05 scale |
| Auto | ✅ | Follow/stream chosen by section, matching the original rule |
| Section push/pan | ✅ | Section-indexed scale push and pan |
| Kick punch / camera shake | ✅ | Spectrum kick punch and drop shake |
| Whip / spin / swing / punch moves | ✅ | Full move set incl. rise/dutch/whipV |
| Camera travel between lines | ✅ | Directional travel-in over 650 ms |
| Held-note drift | 🟡 | Last-word settle exists; long-hold drift missing |
| Canvas journey / camera dives | ⛔ | Not ported |
| Letter-hole dive | ⛔ | Not ported |

Coverage: **78%**.

### Audio reactivity

Original: 128-bin spectrum, per-band AGC, bass/mid/high, spectral flatness,
distortion/vocal estimates, kick/hat/drop onsets, section energy, camera/light/word
reactions.

| Feature | Status | Notes |
|---|---|---|
| System audio loopback | ✅ | WASAPI render-loopback |
| FFT spectrum | 🟡 | 64 log bands + RMS/low/mid/high (original 128 bins) |
| Per-band AGC | 🟡 | JS gain normalization, not the full original AGC |
| Bass / kick pulse | ✅ | Glow pulse |
| Hi-hat / drop detection | ⛔ | Not implemented |
| Spectral flatness / distortion / vocal presence | ⛔ | Not implemented |
| Section energy vs song | ⛔ | Not implemented |
| Camera punch/shake on kick | ⛔ | Not implemented |
| Belted-word boost | ⛔ | Word FX uses intensity, not audio |
| Impact flashes / light aim | 🟡 | Glow flash only, no light centroid tracking |

Coverage: **45%**.

### Mood

Original: Deezer BPM/gain, Last.fm tags, intensity/darkness, font bias, accent hue and
live section-energy adjustment.

| Feature | Status | Notes |
|---|---|---|
| Local intensity | 🟡 | Chorus/verse heuristics |
| Font bias | ✅ | Section-based calm/intense |
| Deezer BPM/gain | ⛔ | Not implemented |
| Last.fm tags | ⛔ | No key/settings |
| Darkness → accent hue/lightness | ⛔ | Not implemented |
| Live energy mood | ⛔ | Depends on deeper audio |

Coverage: **30%**.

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
| Autosync | Experimental; not wired |

## Prioritized gap backlog

### P0 — visible motion parity

1. **Stream wheel rotation** — rotate the path camera around the wheel centre.
2. **Canvas journey mode** — keep lines parked on a song canvas and travel the camera between them.
3. **Letter-hole dive** — fly through a glyph’s counter into the next line.
4. **Held-note drift** — keep the follow camera gliding during long word holds.
5. **Retire unresolved units visibly** on gap exits.

### P1 — audio/mood depth

6. **Hi-hat/drop onsets + spectral flatness/distortion/vocal presence**.
7. **Section energy** and belted-word swell.
8. **Deezer BPM/gain + Last.fm tags** (optional key in keyring) → darkness/intensity accent.
9. **Impact flash + light aiming** at the current words.

### P2 — polish

10. Exact preset bundles and camera amount curve.
11. Ticker / idempotent debug HUD / self-healing health loop.
12. RTL edge cases, CJK tokenisation, credit/ad-lib edge cases.
13. Multi-screen (only if the app-tab decision changes).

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
