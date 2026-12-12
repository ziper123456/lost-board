# Implementation Plans - archive (features merged through PR #70, 2026-11-30)

Plans live here per feature; the conventions below still apply to new work.
Read the relevant file before implementing.

> These are historical design records, not a status source. See
> [`docs/STATUS.md`](../docs/STATUS.md) for the canonical feature inventory and known gaps.

## Conventions (both machines)

1. **Compiler is truth.** Sketches are uncompiled reference — verify every API at
   build time and fix drift.
2. **Close the loop (blocking, not prose).** Every implementation commit must do all three:
   (a) reference the plan file (e.g. `implements plans/background-mode.md`);
   (b) append dated entries to that plan's **Corrections log** (§8) for every API name
   that differed from the sketches;
   (c) state divergences (what changed from the plan and why).
   A commit without (b) is the early-warning sign from the 2026-10-07 pre-mortem —
   it means drift is going unrecorded.
3. **One plan per work item.** Small fixes live as GitHub issues (with code);
   larger features get a file here. Never duplicate code in both places —
   point at the single source.

## Plan archive

| Item | Plan / tracking | Spec |
|---|---|---|
| Background mode (tray + autostart + always-on-bottom) | [`background-mode.md`](background-mode.md) ✅ PR #30 | `spec.md` §2.12, AC-018..020 |
| Vocab flashcard tile + drill popup + TTS | [`vocab-flashcard-popup.md`](vocab-flashcard-popup.md) ✅ PRs #31, #33 | `spec.md` §2.13, AC-021..026, AC-034 |
| Meme tile (rotation + captioning + expanded view) | [`meme-tile.md`](meme-tile.md) ✅ PR #32 | `spec.md` §2.14, AC-027..033 |
| Calendar tile (lunar + moon phase + holidays) | [`calendar-tile.md`](calendar-tile.md) ✅ PR #41 | `spec.md` §2.15, AC-035..037 |
| Vocab spaced repetition (SM-2) | [`vocab-srs.md`](vocab-srs.md) ✅ PR #43 | `spec.md` §2.13, FR-VOC-010..014 |
| Vocab mastery ladder + forgiving lapses | [`vocab-mastery-ladder.md`](vocab-mastery-ladder.md) ✅ PR #61 | `spec.md` §2.13, FR-VOC-010/014, AC-039 |
| Full-width grid + quick palette | [`quick-palette.md`](quick-palette.md) ✅ PR #62 | `spec.md` FR-LAY-000..002/007, FR-UI-002..007, AC-055..056 |
| Vocab drill sessions (cap + struggling pile + practice) | [`vocab-sessions.md`](vocab-sessions.md) ✅ PR #45 | `spec.md` §2.13, FR-VOC-015..016 |
| Vocab card details (usage, conjugation, gender/article) | [`vocab-details.md`](vocab-details.md) ✅ PR #47 | `spec.md` §2.13, FR-VOC-017..020, AC-041..043 |
| Vocab context + full data audit | [`vocab-context-audit.md`](vocab-context-audit.md) ✅ PR #63 | `spec.md` §2.13, FR-VOC-017..020, AC-041/043 |
| Vocab part-of-speech filter | [`vocab-pos-filter.md`](vocab-pos-filter.md) ✅ | `spec.md` §2.13, FR-VOC-021, AC-044 |
| Dynamic board colours from the Spotify cover | [`spotify-cover-colors.md`](spotify-cover-colors.md) ✅ | `spec.md` §2.16, FR-DSN-005, AC-045 |
| Lyrics tile (synced, LRCLIB) | [`lyrics-tile.md`](lyrics-tile.md) ✅ Phase 1 | `spec.md` §2.18, FR-LYR-001..005, AC-046..048 |
| Captions translation (split view, local LibreTranslate) | [`captions-translation.md`](captions-translation.md) ✅ PR #59 | `spec.md` FR-CAP-007..010, AC-054 |
| UI overhaul — design-token system | [`design-tokens.md`](design-tokens.md) ✅ PR #42 | `spec.md` §2.16, FR-DSN-001..004 |
| Healthcheck tab removal | [`healthcheck-tab-removal.md`](healthcheck-tab-removal.md) ✅ PR #29 | `spec.md` §2.9/§7 (dropped) |
| Spotify queue-jump fast path | Issue #18 ✅ PR #24 | `spec.md` FR-SPT-007 |
| Projects tile resurrect fix | Issue #19 ✅ PR #22 | — (bugfix) |
| Scanner single-pass + symlinks | Issue #20 ✅ PR #23 | `spec.md` FR-PRJ-001 |
| Config export/import | Issue #21 ✅ PR #25 | see `docs/OPERATIONS.md` |

**Merged after the plan cut-off (no plan file):** system stats/backup polish (#53/#54), UI polish
(#55), answer normalization (#56), captions tile (#58), lyrics focus morph (#60), popup
height/stats (#64), hidden vocab cards (#65), filtered due/mature stats (#66), Cozy theme (#67),
and the full-screen Spotify app (#68–#70). See [`docs/STATUS.md`](../docs/STATUS.md).

**Smaller PRs without a plan file** (shipped directly): themes (#35), vocab drill options
(#36), Spotify volume/progress/seek (#37), tile context menu (#38), animated weather card (#39),
per-tile Hide header (#40), vocab mastery view (#44). See `PLAN.md` Phase 2d and `REVIEW.md` §12.

## Build order (phases through 2026-10-15; remaining work is PLAN.md Phase 3)

1. ~~Healthcheck tab removal~~ ✅ PR #29.
2. ~~Issues #19 → #20~~ ✅ PRs #22, #23.
3. ~~Background mode~~ ✅ PR #30.
4. ~~Vocab flashcard + popup (+TTS)~~ ✅ PRs #31, #33.
5. ~~Meme tile~~ ✅ PR #32.
6. ~~Issues #18 → #21~~ ✅ PRs #24, #25.
7. ~~Themes, context menu, hide header, weather card, Spotify seek~~ ✅ PRs #35, #37..#40.
8. ~~Calendar tile + design tokens~~ ✅ PRs #41, #42.
9. ~~Vocab SRS + mastery + drill sessions/practice~~ ✅ PRs #43..#45.
