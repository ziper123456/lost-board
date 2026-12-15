/* LyricalCinema pure-core tests (Node, no DOM). */
const assert = require("assert");
const Core = require("../src/lyrics-cinema-core.js");

assert.deepStrictEqual(Core.tokenize("hello  world"), ["hello", "world"]);
const cjk = Core.tokenize("你好世界");
assert.ok(cjk.length > 0);
assert.strictEqual(cjk.join(""), "你好世界");
assert.deepStrictEqual(Core.tokenize("   "), []);

// word-time estimator: monotonic, bounded, weighted
const words = ["we", "are", "the", "champions"];
const times = Core.wordTimes(words, 1000, 3000);
assert.strictEqual(times.length, words.length);
assert.ok(times[0] === 1000);
for (let i = 1; i < times.length; i++) assert.ok(times[i] >= times[i - 1]);
assert.ok(times[times.length - 1] < 3000);
assert.ok(times[3] - times[0] > times[1] - times[0]);

// explicit word timings are preferred
const line = { t_ms: 1000, text: "a b", words: [{ t_ms: 1100, text: "a" }, { t_ms: 1400, text: "b" }] };
assert.deepStrictEqual(Core.wordTimesForLine(line, { t_ms: 2000 }), [1100, 1400]);

// active word index
assert.strictEqual(Core.activeWordIndex([1000, 2000, 3000], 500), -1);
assert.strictEqual(Core.activeWordIndex([1000, 2000, 3000], 2000), 1);
assert.strictEqual(Core.activeWordIndex([1000, 2000, 3000], 9999), 2);

// deterministic composition in pixel space
const opts = { W: 1600, H: 900 };
const a = Core.composeLine("hold the line", { ...opts, repetition: 0 });
const b = Core.composeLine("hold the line", { ...opts, repetition: 0 });
assert.strictEqual(a.layout, b.layout);
assert.deepStrictEqual(
  a.units.map((u) => [u.ids, u.x, u.y, u.fs]),
  b.units.map((u) => [u.ids, u.x, u.y, u.fs])
);
const forced = Core.composeLine("hold the line", { ...opts, layout: "hero" });
assert.strictEqual(forced.layout, "hero");

// every layout produces finite in-stage-ish units for short and long lines
for (const name of Core.layouts) {
  const composed = Core.composeLine("hold the line tonight", { ...opts, layout: name });
  assert.strictEqual(composed.layout, name);
  assert.ok(composed.units.length > 0, `${name} returned no units`);
  for (const u of composed.units) {
    assert.ok(Number.isFinite(u.x) && Number.isFinite(u.y), `${name} coords`);
    assert.ok(u.x > -800 && u.x < opts.W + 800, `${name} x ${u.x}`);
    assert.ok(u.y > -800 && u.y < opts.H + 800, `${name} y ${u.y}`);
    assert.ok(u.fs > 0, `${name} size`);
  }
}
assert.strictEqual(Core.transitions.length, 22);
assert.ok(Core.transitions.includes("iris"));

// classic director + stream composition
const classic = Core.composeLine("hold the line tonight", { ...opts, layout: "classic" });
assert.ok(["hero", "scatter", "stack", "diag"].includes(classic.layout), classic.layout);
Core.resetStream();
const stream = Core.composeLine("hold the line tonight", { ...opts, stream: true, index: 0 });
assert.strictEqual(stream.layout, "stream");
assert.ok(stream.units.length > 0);
assert.strictEqual(typeof stream.phase, "string");
Core.resetStream();

// prep: adlibs, chorus repetition, section labels, long-line split
const raw = [
  { t_ms: 1000, text: "Hello (oh)" },
  { t_ms: 1500, text: "world" },
  { t_ms: 6000, text: "We are the champions" },
  { t_ms: 9000, text: "We are the champions" },
  { t_ms: 12000, text: "We are the champions my friend and we will keep on fighting till the end" },
];
const prepped = Core.prepLines(raw, 60000);
assert.ok(prepped.some((l) => l.adlib === "oh" || l.adlibOnly));
assert.ok(prepped.some((l) => l.chorus));
assert.ok(prepped.some((l) => l.sec && l.sec.type));
assert.ok(prepped.length >= raw.length);

// prep: credits are filtered in every supported script, close lines merge
const creditFiltered = Core.prepLines(
  [
    { t_ms: 0, text: "作词: Someone" },
    { t_ms: 500, text: "كلمات: Someone" },
    { t_ms: 1000, text: "מילים: Someone" },
    { t_ms: 1500, text: "Producer: Someone" },
    { t_ms: 2000, text: "actual lyric" },
  ],
  10000
);
assert.deepStrictEqual(
  creditFiltered.map((l) => l.text),
  ["actual lyric"]
);
const merged = Core.prepLines(
  [
    { t_ms: 0, text: "first" },
    { t_ms: 200, text: "second" },
  ],
  10000
);
assert.strictEqual(merged.length, 1);
assert.strictEqual(merged[0].text, "first second");

// sections expose the original region and choreography metadata
assert.deepStrictEqual(Core.sceneRegion({ type: "chorus", num: 1 }), { x: 0, y: 0, w: 1, h: 1 });
assert.deepStrictEqual(Core.sceneRegion({ type: "bridge", num: 1 }), { x: 0.27, y: 0.2, w: 0.46, h: 0.6 });
const scene = Core.sceneFor("chorus");
assert.strictEqual(scene.push, 0.05);
assert.strictEqual(scene.cut, "burst");
assert.strictEqual(scene.kick, 1.6);

// semantic word FX
assert.strictEqual(Core.wordFxKind("burning"), "shake");
assert.strictEqual(Core.wordFxKind("falling"), "fall");
assert.strictEqual(Core.wordFxKind("ordinary"), null);

// transitions return entrance geometry
const heroUnit = forced.units[0];
const ent = Core.transitionIn("zoom", heroUnit, 0, 1600, 900);
assert.ok(ent.s > 1);

// every explicit theme really bypasses the pools (regression: the old guard
// checked THEME_SETS, which only contains group names)
for (const name of Core.transitions) {
  assert.strictEqual(Core.pickTransition("any line", name, 0, "fade", false, null, 0.5, false), name, name);
}
assert.strictEqual(Core.transitions.length, 22);

// chorus shots are stable and never repeat the immediately previous theme
const chorusA = Core.pickTransition("Same chorus line", "mixed", 2, "fade", false, { type: "chorus" }, 0.1, true);
const chorusB = Core.pickTransition("Same chorus line", "mixed", 2, "fade", false, { type: "chorus" }, 0.9, true);
assert.strictEqual(chorusA, chorusB);
assert.notStrictEqual(chorusA, "fade");
assert.ok(Core.pickTransition("line", "mixed", 0, "fade", false, { type: "chorus" }, 0.1, true) !== "fade");

// scene pools override mood pools, exactly like the original order
const versePick = Core.pickTransition("line", "mixed", 0, null, false, { type: "verse" }, 0.1, false);
assert.ok(["fade", "rise", "wipe", "slam", "skew", "fly"].includes(versePick), versePick);

// RTL text never runs the letter-split themes
assert.strictEqual(Core.composeLine("مرحبا بالعالم", { ...opts, theme: "cascade" }).theme, "fade");
assert.strictEqual(Core.composeLine("שלום עולם", { ...opts, theme: "wave" }).theme, "fade");

// whole-line exit transforms match the original THEMES.out handlers
assert.strictEqual(Core.transitionOut("fade", 1000, 500), "translateY(-15px)");
assert.strictEqual(Core.transitionOut("wipe", 1000, 500), "translateX(150px)");
assert.strictEqual(Core.transitionOut("rise", 1000, 500), "translateY(-150px)");
assert.strictEqual(Core.transitionOut("skew", 1000, 500), "translateY(-100px) skewX(35deg)");
assert.strictEqual(Core.transitionOut("cascade", 1000, 500), "translateY(125px)");
assert.strictEqual(Core.transitionOut("wave", 1000, 500), "translateY(-100px)");
assert.strictEqual(Core.transitionOut("zoom", 1000, 500), "scale(2.2)");
assert.strictEqual(Core.transitionOut("split", 1000, 500), "scale(1,.02)");
assert.strictEqual(Core.transitionOut("iris", 1000, 500), "scale(.85)");
for (const name of ["drop", "gravity", "collide"]) assert.strictEqual(Core.transitionOut(name, 1000, 500), "");
for (const name of Core.transitions) {
  if (name === "drop" || name === "gravity" || name === "collide") continue;
  const out = Core.transitionOut(name, 1000, 500);
  assert.ok(out && /[a-z(]/i.test(out), `${name} exit ${out}`);
  assert.ok(!/NaN|undefined/.test(out), `${name} exit ${out}`);
}

// regional entrances are expressed in region space (orbit centres on the region)
const orbit = Core.transitionIn("orbit", { x: 100, y: 50 }, 0, 300, 200);
assert.ok(Number.isFinite(orbit.x) && Number.isFinite(orbit.y));
assert.ok(orbit.r !== 0 && orbit.s < 1);

// every theme returns valid entrance geometry in region space
for (const name of Core.transitions) {
  const e = Core.transitionIn(name, { x: 120, y: 80, r: 7 }, 1, 640, 360);
  assert.ok(Number.isFinite(e.x) && Number.isFinite(e.y), `${name} entrance position`);
  assert.ok(Number.isFinite(e.r) && Number.isFinite(e.s), `${name} entrance rotation/scale`);
  if (name === "cascade" || name === "wave") assert.ok(e.letters, `${name} letters`);
}

// fast-line factor: short line + BPM/energy multiplier, capped at 1.35
assert.ok(Math.abs(Core.fastFactor(2.4, false, 0, 0.5) - 1) < 1e-9);
assert.ok(Math.abs(Core.fastFactor(1.2, false, 0, 0.5) - 0.5) < 1e-9);
assert.ok(Math.abs(Core.fastFactor(0.5, false, 0, 0.5) - 0.28) < 1e-9);
assert.ok(Math.abs(Core.fastFactor(3, true, 150, 0.5) - 0.82) < 1e-9);
assert.ok(Math.abs(Core.fastFactor(3, true, 60, 0.5) - 1.25) < 1e-9);
assert.ok(Math.abs(Core.fastFactor(3, true, 60, 0.9) - 1.1) < 1e-9);
assert.ok(Math.abs(Core.fastFactor(1, true, 60, 0.2) - (1 / 2.4) * 1.25 * 1.15) < 1e-9);
assert.ok(Math.abs(Core.fastFactor(0.2, true, 60, 0.2) - 0.28 * 1.25 * 1.15) < 1e-9);
assert.ok(Math.abs(Core.fastFactor(2.3, true, 60, 0.2) - 1.35) < 1e-9);

// original camEff(): sectioned auto is mostly Follow, some verses Stream;
// unsectioned songs choose once by hash and mood bias.
assert.strictEqual(Core.autoCamMode({ type: "verse", num: 1 }, "Serotonin", "Test", null), "stream");
assert.strictEqual(Core.autoCamMode({ type: "verse", num: 1 }, "Transition Lab", "Test", null), "follow");
assert.strictEqual(Core.autoCamMode({ type: "chorus", num: 1 }, "Serotonin", "Test", null), "follow");
assert.strictEqual(Core.autoCamMode({ type: "chorus", num: 2 }, "Serotonin", "Test", null), "follow");
assert.strictEqual(Core.autoCamMode(null, "Track 4", "Test", "intense"), "follow");
assert.strictEqual(Core.autoCamMode(null, "Song 17", "Test", "intense"), "stream");

// autosync: median offset with confidence gate
const syncLines = Array.from({ length: 10 }, (_, i) => ({ t_ms: i * 5000 + 5000, text: "line " + i }));
const syncOnsets = syncLines.map((l) => ({ t: l.t_ms / 1000 - 0.1, s: 1 }));
const syncOffset = Core.estimateAutoSync(syncOnsets, syncLines, 60, 0);
assert.ok(Math.abs(syncOffset - 0.22) < 1e-6, `sync ${syncOffset}`);
assert.strictEqual(
  Core.estimateAutoSync([{ t: 10, s: 1 }], syncLines, 60, 0),
  null
);
assert.strictEqual(
  Core.estimateAutoSync(
    syncLines.map((l, i) => ({ t: l.t_ms / 1000 + (i % 5 - 2) * 0.5, s: 1 })),
    syncLines,
    60,
    0
  ),
  null
);

// clock: interpolation, pause freeze, seek snap, offset
const clock = new Core.LyricsClock();
clock.reset(1000, true, 0, 200000);
assert.strictEqual(Math.round(clock.position(1000)), 2000);
clock.sample(2100, true, 1000, 200000);
assert.ok(Math.abs(clock.position(2000) - 3025) < 50);
clock.sample(50000, true, 2000, 200000);
assert.ok(Math.abs(clock.position(2500) - 50500) < 5);
clock.sample(0, false, 3000, 200000);
assert.strictEqual(clock.position(9000), 0);
clock.offsetMs = 250;
assert.strictEqual(clock.position(9000), 250);

// offset is caller-owned: pause/resume and reset must not wipe it
const offsetClock = new Core.LyricsClock();
offsetClock.reset(1000, true, 0, 200000);
offsetClock.offsetMs = 500;
assert.strictEqual(offsetClock.position(0), 1500);
offsetClock.sample(1100, false, 100, 200000);
assert.strictEqual(offsetClock.offsetMs, 500);
assert.strictEqual(offsetClock.position(100), 1600);
offsetClock.sample(1100, true, 200, 200000);
assert.strictEqual(offsetClock.offsetMs, 500);
offsetClock.reset(2000, true, 300, 200000);
assert.strictEqual(offsetClock.offsetMs, 500);
assert.strictEqual(offsetClock.position(300), 2500);

// a real 3s rewind moves the reported position backwards and snaps immediately
const seekClock = new Core.LyricsClock();
seekClock.reset(10000, true, 10000, 200000);
seekClock.sample(7000, true, 11000, 200000);
assert.strictEqual(seekClock.offsetMs, 0);
assert.ok(Math.abs(seekClock.position(11000) - 7000) < 5);
seekClock.sample(7600, true, 11500, 200000);
assert.ok(Math.abs(seekClock.position(11500) - 7600) < 60);

// a 1-1.5s backward jump waits for a second lower report before snapping
const confirmClock = new Core.LyricsClock();
confirmClock.reset(10000, true, 10000, 200000);
confirmClock.sample(8700, true, 10800, 200000);
confirmClock.sample(8900, true, 11200, 200000);
assert.ok(Math.abs(confirmClock.position(11200) - 8900) < 5);

// one-off backward jitter (single small report) does not snap backwards
const jitterClock = new Core.LyricsClock();
jitterClock.reset(10000, true, 10000, 200000);
jitterClock.sample(8500, true, 11000, 200000);
assert.ok(jitterClock.position(11000) > 10400, "jitter should not rewind");
jitterClock.sample(11500, true, 11200, 200000);
assert.ok(jitterClock.position(11200) > 10400, "recovered jitter should not rewind");

// Stale/quantised reports repeat the same position while playback advances;
// they must keep predicting forward instead of snapping back every few seconds.
const staleClock = new Core.LyricsClock();
staleClock.reset(10000, true, 0, 200000);
let stalePrev = 10000;
for (let t = 500; t <= 6000; t += 500) {
  staleClock.sample(10000, true, t, 200000);
  const p = staleClock.position(t);
  assert.ok(p >= stalePrev - 1, `stale clock went backwards at ${t}: ${p} < ${stalePrev}`);
  stalePrev = p;
}
assert.ok(staleClock.position(6000) > 13500, `stale clock drifted back: ${staleClock.position(6000)}`);

// Position updates every 2s still advance without backward line snaps.
const stepClock = new Core.LyricsClock();
stepClock.reset(8000, true, 0, 200000);
let stepPrev = 8000;
for (let t = 500; t <= 8000; t += 500) {
  stepClock.sample(8000 + Math.floor(t / 2000) * 2000, true, t, 200000);
  const p = stepClock.position(t);
  assert.ok(p >= stepPrev - 1, `quantised clock went backwards at ${t}: ${p} < ${stepPrev}`);
  stepPrev = p;
}

// tokenization: null and mixed Latin/CJK keep word boundaries
assert.deepStrictEqual(Core.tokenize(null), []);
assert.deepStrictEqual(Core.tokenize("I 愛 you"), ["I", "愛", "you"]);

// forced split on a one-word line has no phantom empty unit
const oneSplit = Core.composeLine("hello", { W: 1600, H: 900, layout: "split" });
assert.strictEqual(oneSplit.units.length, 1);
assert.ok(oneSplit.units.every((u) => u.ids.length > 0));

// prototype-ish keys and lyric text do not leak inherited properties
assert.strictEqual(Core.sceneFor("constructor"), null);
assert.strictEqual(Core.sceneRegion({ type: "constructor" }).w, 1);
assert.doesNotThrow(() => Core.composeLine("hello world", { ...opts, layout: "constructor" }));
assert.ok(Core.transitions.includes(Core.pickTransition("line", "constructor", 0, null, false, null, 0.5, false)));
const ctorLine = Core.prepLines([{ t_ms: 0, text: "constructor" }], 1000)[0];
assert.strictEqual(ctorLine.rep, 0);

// long-line split loops and supports numeric word timings
const longWords = Array.from({ length: 30 }, (_, i) => "w" + i);
const longLine = Core.prepLines([{ t_ms: 0, text: longWords.join(" ") }], 30000);
assert.ok(longLine.length >= 3);
assert.ok(longLine.every((l) => Core.tokenize(l.text).length <= 14));
const numericWords = longWords.map((_, i) => i * 100);
const numericSplit = Core.prepLines(
  [{ t_ms: 0, text: longWords.join(" "), words: numericWords }],
  30000
);
assert.ok(numericSplit[1].t_ms > numericSplit[0].t_ms, "numeric word times split the line");
const whitespace = Core.prepLines(
  [
    { t_ms: 0, text: "hello there" },
    { t_ms: 1000, text: "   " },
    { t_ms: 2000, text: "after break" },
  ],
  5000
);
assert.strictEqual(whitespace[1].text, "");

console.log("cinema core tests passed");
