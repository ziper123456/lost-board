# LyricalCinema — Transition & Animation Polish Plan

Status: audit complete, implementation pending
Reference original: `C:\Program Files (x86)\Steam\steamapps\workshop\content\431960\3837239839\index.html`
Current code: `src/lyrical-cinema.js`, `src/lyrical-cinema.css`, `src/lyrics-cinema-core.js`
Tracker: `docs/PARITY.md`
Related plan: `docs/POLISH.md`

## Why this plan exists

The theme names, entrance transforms and CSS timings are mostly present, but the
**animation lifecycle is not yet a faithful port**. A theme can exist in the current code and
still behave differently because:

- exits animate each word separately instead of the original line container,
- exit easing/duration is not the original `.exit` transition,
- several exit directions use deterministic left/right rules instead of the original
  random picks,
- `collide` has a different entrance/exit choreography,
- fall-out exits use different distance/stagger math,
- entrance masks are not cleared after reveal,
- letter-by-letter themes do not fall back for RTL text,
- the `fast` line scaling does not match the original CSS handling.

Estimated current transition/visual-animation parity: **88–90%**.
Entrances are stronger than exits; the exits are the main reason it is not 100%.

---

## Reference behaviour

### Original theme list (22 active + glitch excluded)

`THEMES` (`index.html` ~789–844) defines 23 entries. `glitch` is intentionally excluded
from all pools, leaving:

`slam, drop, zoom, spin, fade, wipe, rise, pop, collide, gravity, flip, swing,
stretch, squash, rubber, skew, fly, orbit, split, iris, cascade, wave`

### Original entrance contract

- Theme class `.t-{theme}` is applied to each word unit.
- Entrance start is set from `THEMES[theme].in`.
- The unit receives `.on`; CSS transitions from start to final.
- `wipe`, `rise`, `split`, `iris` use clip-path masks and remove the mask after
  `transitionend` when `.on`.
- `cascade`, `wave` split *letters* into `.l` spans with `--i`; RTL text falls back to
  `fade`.
- Fast lines (`lineDur < 2.4`) set:
  - `transitionDuration = .7*fast`,
  - `transitionDelay = 0`,
  - `animationDuration = .45*fast`.
- `fast > 1.02` lengthens transition duration to `.9*fast`.

### Original exit contract

- Most exits transform the **exit container for the whole line**, not individual words.
- The `.exit` wrapper has:
  `transition: transform .6s cubic-bezier(.6,0,.4,1), opacity .55s ease .05s`.
- Theme-specific exit transforms are assigned to that wrapper.
- `drop`/`gravity` call `fallOut(exit, 30 | 55)`.
- `collide` iterates words, calculates their actual screen direction from the current
  transform, and animates them outward with scale/opacity.
- Fast lines reduce `.exit` transition duration and add a short fade.

### Original theme selection

- `mixed` uses the scene theme pool when sections exist.
- Chorus lines use a stable theme derived from text + repetition, avoiding the last theme.
- `smooth`/`energetic` pools can be selected by live mood when no scene override exists.
- Explicit theme bypasses pools.
- `low` uses `fade`/`rise`/`wipe`.

---

## Current implementation vs original

### Entrance themes

| Theme | Start geometry | CSS timing | Mask | Notes |
|---|---|---|---|---|
| slam | ✅ | ✅ | — | Alternating direction matches |
| drop | ✅ | ✅ | — | Scene-y offset missing; currently 0 in app |
| zoom | ✅ | ✅ | — | OK |
| spin | ✅ | ✅ | — | Random direction is deterministic |
| fade | ✅ | ✅ | — | OK |
| wipe | ✅ | ✅ | ✅ | Mask not removed after reveal |
| rise | ✅ | ✅ | ✅ | Mask not removed after reveal |
| pop | ✅ | ✅ | — | OK |
| collide | 🟡 | 🟡 | — | No original mate/hit/overshoot keyframes |
| gravity | ✅ | ✅ | — | Direction uses deterministic RNG |
| flip | ✅ | ✅ | — | OK |
| swing | ✅ | ✅ | — | OK |
| stretch | ✅ | ✅ | — | OK |
| squash | ✅ | ✅ | — | OK |
| rubber | ✅ | ✅ | — | OK |
| skew | ✅ | ✅ | — | OK |
| fly | ✅ | ✅ | — | Random angle replaced by deterministic angle |
| orbit | ✅ | ✅ | — | Random sign replaced by deterministic sign |
| split | ✅ | ✅ | ✅ | Mask not removed after reveal |
| iris | ✅ | ✅ | ✅ | Mask not removed after reveal |
| cascade | ✅ | ✅ | — | Letter split present |
| wave | ✅ | ✅ | — | Letter split present |

Missing entrance behaviours:

- [ ] Remove wipe/rise/split/iris clip-path after the transition completes.
- [ ] RTL text must never use cascade/wave letter themes; fall back to fade.
- [ ] `fast` handling must set transition delay to zero and scale animation duration.
- [ ] Apply mood/BPM fast factor like the original, not only line duration.
- [ ] Port original `collide` collision keyframes, mate pairing and impact point.
- [ ] Use the original deterministic/random choice semantics for spin, gravity, fly, orbit.

### Exit themes

| Theme | Whole-line transform | Easing/timing | Current status | Gap |
|---|---|---|---|---|
| slam | random ±X + random skew | `.exit` 0.6s | 🟡 | Per-word stagger and left-based direction |
| drop | fallOut(30) | custom fall | 🟡 | Distance/stagger/duration differ |
| zoom | scale 2.2 | `.exit` 0.6s | 🟡 | Per-word, not wrapper |
| spin | random ±30° scale .2 | `.exit` 0.6s | 🟡 | Per-word, deterministic sign |
| fade | translateY -3% | `.exit` 0.6s | 🟡 | Per-word |
| wipe | translateX .15w | `.exit` 0.6s | 🟡 | Per-word |
| rise | translateY -.3h | `.exit` 0.6s | 🟡 | Per-word |
| pop | scale .6 | `.exit` 0.6s | 🟡 | Per-word |
| collide | outward unit animation | 520ms + fast | 🟡 | Uses style.left/top, not current transform; wrong easing |
| gravity | fallOut(55) | custom fall | 🟡 | Same fall-out math gap |
| flip | perspective rotateX 85° | `.exit` 0.6s | 🟡 | Per-word |
| swing | perspective rotateY -80° | `.exit` 0.6s | 🟡 | Per-word |
| stretch | translateX .2w scale(3,.3) | `.exit` 0.6s | 🟡 | Per-word |
| squash | scale(1.3,0) | `.exit` 0.6s | 🟡 | Per-word |
| rubber | scale(.1,1.6) | `.exit` 0.6s | 🟡 | Per-word |
| skew | translateY -.2h skewX(35°) | `.exit` 0.6s | 🟡 | Per-word |
| fly | random angle, distance .6w/.6h, rotate ±60° | `.exit` 0.6s | 🟡 | Deterministic quadrant instead of random |
| orbit | random ±45° scale .4 | `.exit` 0.6s | 🟡 | Deterministic sign |
| split | scale(1,.02) | `.exit` 0.6s | 🟡 | Per-word |
| iris | scale(.85) | `.exit` 0.6s | 🟡 | Per-word |
| cascade | translateY .25h | `.exit` 0.6s | 🟡 | Per-word stagger instead of whole line |
| wave | translateY -.2h | `.exit` 0.6s | 🟡 | Per-word stagger instead of whole line |

Missing exit behaviours:

- [ ] Animate the outgoing **line container** for every theme except drop/gravity/collide.
- [ ] Use the original `.exit` easing and 600/550 ms durations.
- [ ] Use original random direction/skew for slam and fly.
- [ ] Use original random signs for spin/orbit.
- [ ] Port fallOut exactly (distance, stagger, fast factor, opacity offset).
- [ ] Port collide exit using the actual rendered transform of each word.
- [ ] Apply fast-line exit duration and fade exactly.
- [ ] Remove stale exit timing table and per-word 8 ms stagger.

### Theme selection / pools

- [x] 22 active themes.
- [x] Mixed/energetic/smooth/letters groups.
- [x] Scene pools and explicit override.
- [ ] Chorus theme stability should use the line's `chorus` context directly, not only
  `sec.type === "chorus"`.
- [ ] Mood-driven pools should match the original smooth/energetic thresholds and be
  overridden by scene pools in the same order.
- [ ] `fast` should include the original mood/BPM factor.

---

## Priority plan

### P0 — make exits faithful and stable

1. Refactor `exitLine`:
   - one exit wrapper animation for normal themes,
   - original CSS transition (`.6s cubic-bezier(.6,0,.4,1)`, opacity `.55s .05s`),
   - keep `fallOut` only for drop/gravity,
   - keep per-word animation only for collide.
2. Port `fallOut` math exactly.
3. Port collide exit using each word's current transform/actual screen direction.
4. Remove per-word stagger for all other themes.
5. Verify with a 22-theme synthetic test: each line leaves as one group.

### P1 — entrance fidelity

1. Remove wipe/rise/split/iris clip-path after reveal.
2. Port collide entrance mate/hit/overshoot keyframes and impact flash timing.
3. Implement RTL letter-theme fallback.
4. Implement fast transition delay/animation duration rules.
5. Add mood/BPM fast factor.
6. Align random vs deterministic choices with the original.

### P2 — theme selection + tests

1. Match chorus theme hashing exactly.
2. Match mood pool thresholds/order.
3. Add a 22-theme visual fixture and screenshot comparison.
4. Add tests for exit group vs per-unit, fast lines, RTL, clip cleanup.

---

## Acceptance matrix

For every theme verify:

- [ ] entrance start transform and final transform,
- [ ] exact transition duration/easing/delay,
- [ ] mask state after entry,
- [ ] exit applies to the line group (except drop/gravity/collide),
- [ ] exit motion direction/rotation matches original,
- [ ] fast-line behavior,
- [ ] reduced-motion/low-power behavior,
- [ ] RTL behavior for letter themes.

Recommended devices:

- 1-word, 2-word, 7-word, 14-word lines,
- short line (<1.5 s) for fast rules,
- RTL lyric fixture,
- rapid seek across themes,
- theme forced one-by-one in settings.

---

## Definition of done

- All 22 entrance themes match original start/geometry/timing/mask behaviour.
- All 22 exit themes match original group/transform/timing/random behaviour.
- Collide and fall-out are exact ports.
- RTL and fast-line rules pass.
- A 22-theme visual fixture is committed alongside the code.
- `docs/PARITY.md` transition rows point to this plan's evidence.
