/* LyricalCinema pure-core tests (Node, no DOM). */
const assert = require("assert");
const Core = require("../src/lyrics-cinema-core.js");

// tokenizer
assert.deepStrictEqual(Core.tokenizeLine("hello  world"), ["hello", "world"]);
assert.ok(Core.tokenizeLine("你好世界").length === 4);
assert.deepStrictEqual(Core.tokenizeLine("   "), []);

// word-time estimator: monotonic, bounded, weighted
const words = ["we", "are", "the", "champions"];
const times = Core.estimateWordTimes(words, 1000, 3000);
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

// deterministic composition
const a = Core.composeLine("hold the line", { repetition: 0 });
const b = Core.composeLine("hold the line", { repetition: 0 });
assert.deepStrictEqual(a, b);
assert.ok(Core.layouts.includes(a.layout));
assert.ok(a.units.length >= 2);
const forced = Core.composeLine("hold the line", { layout: "hero" });
assert.strictEqual(forced.layout, "hero");

// every layout produces in-bounds units for short and long lines
for (const name of Core.layouts) {
  const lineText = name === "caps" ? "we are the champions my friend" : "hold the line tonight";
  const composed = Core.composeLine(lineText, { layout: name });
  assert.strictEqual(composed.layout, name);
  assert.ok(composed.units.length > 0, `${name} returned no units`);
  for (const u of composed.units) {
    assert.ok(Number.isFinite(u.x) && u.x >= 0 && u.x <= 100, `${name} x ${u.x}`);
    assert.ok(Number.isFinite(u.y) && u.y >= 0 && u.y <= 100, `${name} y ${u.y}`);
    assert.ok(u.size > 0, `${name} size`);
  }
}
assert.strictEqual(Core.transitions.length, 22);
assert.ok(Core.transitions.includes("iris"));

// clock: interpolation, pause freeze, seek snap, offset
const clock = new Core.LyricsClock();
clock.reset(1000, true, 0, 200000);
assert.strictEqual(Math.round(clock.position(1000)), 2000);
clock.sample(2100, true, 1000, 200000); // slight drift correction
assert.ok(Math.abs(clock.position(2000) - 3025) < 50);
clock.sample(50000, true, 2000, 200000); // seek -> hard snap
assert.ok(Math.abs(clock.position(2500) - 50500) < 5);
clock.sample(0, false, 3000, 200000); // pause
assert.strictEqual(clock.position(9000), 0);
clock.offsetMs = 250;
assert.strictEqual(clock.position(9000), 250);

console.log("cinema core tests passed");
