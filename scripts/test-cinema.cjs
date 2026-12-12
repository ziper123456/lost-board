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

console.log("cinema core tests passed");
