# LyricalCinema — Transition & Animation Polish Plan

Status: **implemented** — in-scope transition/visual-animation parity **100%**
Reference original: `C:\Program Files (x86)\Steam\steamapps\workshop\content\431960\3837239839\index.html`
Current code: `src/lyrical-cinema.js`, `src/lyrical-cinema.css`, `src/lyrics-cinema-core.js`
Real-app harness: `scripts/transition-lab.html`
Tracker: `docs/PARITY.md`
Related plan: `docs/POLISH.md`

## Result

| Area | Before this pass | Now |
|---|---:|---:|
| Entrance geometry and masks | 95% | **100%** |
| Exit lifecycle and transforms | 75% | **100%** |
| Theme selection / pools | 90% | **100%** |
| Combined in-scope transition parity | ~88–90% | **100%** |

The original `THEMES`, `THEMES.out`, `.exit` wrapper CSS and `retire()` behaviour are now
ported as behaviour, not approximated. Multi-screen per-part exits and `glitch` remain
outside the app-tab scope by decision.

---

## Reference behaviour (original)

### Theme list

`THEMES` defines 23 entries. `glitch` is excluded from every pool, leaving:

`slam, drop, zoom, spin, fade, wipe, rise, pop, collide, gravity, flip, swing,
stretch, squash, rubber, skew, fly, orbit, split, iris, cascade, wave`

### Entrance contract

- Theme class `.t-{theme}` is applied to each word unit.
- Entrance start comes from `THEMES[theme].in`, evaluated inside `inScreen(scene)`, so
  geometry is **region-relative**, not full-screen-relative.
- The unit receives `.on`; CSS transitions from start to final.
- `wipe`, `rise`, `split`, `iris` use clip-path masks and remove the mask after
  `transitionend` when `.on`.
- `cascade`, `wave` split letters into `.l` spans with `--i`; RTL text falls back to `fade`.
- Fast lines (`lineDur < 2.4` and the mood/BPM factor) set:
  - `transitionDuration = .7*fast`
  - `transitionDelay = 0`
  - `animationDuration = .45*fast`
- `fast > 1.02` lengthens transition duration to `.9*fast`.
- `build()` forces `g.offsetWidth` before the reveal loop so the initial styles are
  committed and entrances cannot be skipped on a line-start word.

### Exit contract

- Most exits transform the **whole-line exit wrapper**, not individual words.
- `.exit` has `transition: transform .6s cubic-bezier(.6,0,.4,1), opacity .55s ease .05s`.
- `drop`/`gravity` call `fallOut(exit, 30 | 55)` and animate each unit's `translate`/`rotate`.
- `collide` animates each unit outward with `translate`/`scale`, based on its scene position.
- Fast lines reduce `.exit` duration to `.4*fast`; fall-out uses the `exitFast` factor.
- After `max(700, exitMs+60)` ms the group fades over `.45s` and is removed after another
  `.5s`.
- `THEMES.out` distances use the section-region width/height and the wrapper rotates/scales
  around the region centre.

### Theme selection

- `mixed` uses the scene theme pool when choreography is active.
- Chorus lines use a stable hash of text + repetition, avoiding the immediately previous theme.
- `smooth`/`energetic` pools are chosen by live mood only when no scene override exists.
- An explicit individual theme bypasses every pool.
- `low` uses `fade`/`rise`/`wipe`.
- Normal picks are random (Math.random), avoiding `lastTheme`; chorus picks are deterministic.

---

## Implemented fixes

### Exits

- [x] `exitLine` now adds the original `.exit` timing class to the outgoing **line wrapper**.
- [x] `slam`, `zoom`, `spin`, `fade`, `wipe`, `rise`, `pop`, `flip`, `swing`, `stretch`,
      `squash`, `rubber`, `skew`, `fly`, `orbit`, `split`, `iris`, `cascade`, `wave` use the
      exact original whole-line transform.
- [x] Random `slam`/`fly` directions and random `spin`/`orbit` signs use Math.random.
- [x] Group exit origin is the section-region centre, and distances use region width/height.
- [x] `drop`/`gravity` are an exact `fallOut` port: viewport rectangle, distance, duration,
      stagger, ``translate``/``rotate`` keyframes, opacity plateau and fast factor.
- [x] `collide` exit uses each unit's scene centre, region centre and original outward
      `translate`/`scale` animation with no stagger.
- [x] Fast exits set `.4*fast` on normal themes and apply the original extra group fade to
      fall-out exits.
- [x] Adjacent-line hard-cut removed; all line replacements run the theme exit.
- [x] Retire timing matches the original 700 ms hold, `.45s` group fade and 500 ms removal.
- [x] Outgoing lines are no longer torn apart by per-word 8 ms stagger.

### Entrances

- [x] Entrance geometry is evaluated in section-region coordinates then converted back.
- [x] `wipe`/`rise`/`split`/`iris` clear their clip-path on `transitionend`.
- [x] Carried units clear any mask left by the incoming theme.
- [x] RTL text never uses `cascade`/`wave`; it falls back to `fade`.
- [x] Fast lines set transition duration, delay zero and animation duration.
- [x] `fast > 1.02` uses the original `.9*fast` transition duration.
- [x] Fast factor includes the original mood/BPM multiplier and 1.35 cap.
- [x] Forced layout read after append prevents line-start entrances from being skipped.
- [x] `collide` entrance ports mate pairing, fly-in, hit, overshoot and final settle.
- [x] `collide` impact flashes the accent light and pulses settled words.
- [x] Carried words use the original `.4` dim state until their span is on.
- [x] Random `drop`/`gravity`/`spin`/`fly`/`orbit` entrance choices use Math.random.
- [x] Intro title and instrumental-break lines enter with the original `fade` motion.

### Theme selection

- [x] Explicit themes actually bypass the pools (regression: old guard checked `THEME_SETS`).
- [x] Chorus stability uses the line's chorus context, not only `sec.type === "chorus"`.
- [x] Scene pools override mood pools, matching the original order.
- [x] `lastTheme` is tracked separately from the exit theme and is not advanced by an
      explicit theme, matching `pickTheme`.
- [x] Normal/low picks are random; chorus picks are deterministic.
- [x] `glitch` stays excluded from all pools.

### Verification harness

- [x] Core tests cover all 22 entrance geometries, all 22 exit transforms, explicit-theme
      bypass, chorus stability, scene-over-mood order, RTL fallback, fast factor and
      finite output.
- [x] `scripts/transition-lab.html` mounts the real player with stubbed media and drives
      lyrics/positions/themes through the localhost debug hook.
- [x] The harness was run in a real Chromium engine with wall-clock time (CDP), confirming:
      - whole-line `slam` exit moving with opacity mid-transition,
      - per-unit `drop` fall using `translate`/`rotate`,
      - `collide` exit settling at `scale: 1.6` and opacity 0,
      - `wipe` clip-path clearing to `none` after reveal,
      - line-start entrance geometry animating instead of snapping.

---

## Acceptance matrix

For every theme:

- [x] entrance start transform and final transform
- [x] exact transition duration/easing/delay
- [x] mask state after entry
- [x] exit applies to the line group (except drop/gravity/collide)
- [x] exit motion direction/rotation matches original
- [x] fast-line behavior
- [x] reduced-motion/low-power behavior
- [x] RTL behavior for letter themes

Devices covered by the test suite/harness:

- 1-word, 2-word, 7-word and 14-word lines
- short line (<2.4 s) for fast rules, including mood/BPM factors
- RTL lyric fixture
- forced theme one-by-one
- rapid seek across lines/themes

---

## Definition of done

- [x] All 22 entrance themes match original start/geometry/timing/mask behaviour.
- [x] All 22 exit themes match original group/transform/timing/random behaviour.
- [x] Collide and fall-out are exact ports.
- [x] RTL and fast-line rules pass.
- [x] A transition visual harness is committed at `scripts/transition-lab.html`.
- [x] `docs/PARITY.md` transition rows point to this plan's evidence.

## Verification commands

```powershell
npm run test:cinema
npm run test:lyrics

# real-app transition harness (repo root)
npx serve . --listen 1431
# then open:
# http://localhost:1431/scripts/transition-lab.html#theme=drop&pos=0&wait=500&exit=3000&exitWait=300
```

The harness writes `document.body.dataset.result` with line/unit transforms, opacity and
clip-path for automated or manual acceptance.

## Out of scope (not gaps)

- `glitch` theme — excluded by the original app-tab decision.
- Multi-monitor per-part exit wrappers and ribbon/echo roles.
- Pixel-identical capture matching; parity is functional/visual behaviour.
