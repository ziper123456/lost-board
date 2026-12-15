// Node self-test for lyrics helpers: node scripts/test-lyrics.cjs
const assert = require("node:assert/strict");
const L = require("../src/lyrics.js");

const lines = [{ t_ms: 1000 }, { t_ms: 5000 }, { t_ms: 9000 }];
assert.equal(L.activeIndex(lines, 0), -1);
assert.equal(L.activeIndex(lines, 999), -1);
assert.equal(L.activeIndex(lines, 1000), 0);
assert.equal(L.activeIndex(lines, 4999), 0);
assert.equal(L.activeIndex(lines, 5000), 1);
assert.equal(L.activeIndex(lines, 999999), 2);
assert.equal(L.activeIndex([], 100), -1);
// Timestamped blank lines (instrumental breaks) must not blank the shared
// lyric views; the previous real line stays current.
const withBlank = [
  { t_ms: 0, text: "first" },
  { t_ms: 1000, text: "" },
  { t_ms: 2000, text: "second" },
];
assert.equal(L.activeIndex(withBlank, 1500), 0);
assert.equal(L.activeIndex(withBlank, 2000), 2);
assert.equal(L.activeIndex([{ t_ms: 0, text: "" }], 100), -1);

assert.deepEqual(L.focusWindow(10, 5, 2, 3), { start: 3, end: 9 });
assert.deepEqual(L.focusWindow(10, 0, 3, 3), { start: 0, end: 4 });
assert.deepEqual(L.focusWindow(10, 9, 3, 3), { start: 6, end: 10 });
assert.deepEqual(L.focusWindow(0, 0, 3, 3), { start: 0, end: 0 });
assert.deepEqual(L.focusWindow(5, 2, 0, 0), { start: 2, end: 3 });

// Focus display order: next lines above, current, then previous below.
assert.deepEqual(L.focusOrder(10, 5, 0, 1), [6, 5]);
assert.deepEqual(L.focusOrder(10, 5, 2, 2), [7, 6, 5, 4, 3]);
assert.deepEqual(L.focusOrder(10, 0, 0, 1), [1, 0]);
assert.deepEqual(L.focusOrder(10, 9, 2, 0), [9, 8, 7]);
assert.deepEqual(L.focusOrder(0, 0, 2, 2), []);

// positionMs: playing interpolates; paused does not; duration clamps; offset adds.
assert.equal(L.positionMs({ progress_ms: 1000, playing: true, duration_ms: 10000 }, 100, 600, 0), 1500);
assert.equal(L.positionMs({ progress_ms: 1000, playing: false, duration_ms: 10000 }, 100, 600, 0), 1000);
assert.equal(L.positionMs({ progress_ms: 9900, playing: true, duration_ms: 10000 }, 0, 500, 0), 10000);
assert.equal(L.positionMs({ progress_ms: 1000, playing: false, duration_ms: 10000 }, 0, 0, 250), 1250);
assert.equal(L.positionMs(null, 0, 0, 0), 0);

// Leaving-clone geometry must use layout offsets, not viewport rects: the board
// zoom scales the tile, and a rect-based clone would be positioned/sized twice.
assert.deepEqual(
  L.leavingCloneBox(
    { offsetLeft: 0, offsetTop: 12, offsetWidth: 300, getBoundingClientRect: () => ({ left: 999, top: 999, width: 450 }) },
    { scrollTop: 4 }
  ),
  { left: 0, top: 16, width: 300 }
);
assert.deepEqual(
  L.leavingCloneBox({ offsetLeft: 5, offsetTop: 0, offsetWidth: 100 }, { scrollTop: 0 }),
  { left: 5, top: 0, width: 100 }
);

assert.deepEqual(L.parsePlain("a\n  b \n\nc\r\n"), ["a", "b", "c"]);
assert.deepEqual(L.parsePlain("Hola mundo^Hello world\nOtra linea^Another line"), ["Hola mundo", "Otra linea"]);

assert.equal(L.trackKey({ title: "T", artist: "A", album: "Al", duration_ms: 123 }), "T|A|Al|123");
assert.equal(L.trackKey(null), "");
assert.equal(L.trackKey({ title: "T" }), "T|||0");

const targetMap = { en: ["de", "es"], de: ["en", "es"], es: ["en", "de"], vi: ["de", "es"], default: ["en"] };
assert.deepEqual(L.targetsFor(targetMap, "en"), ["de", "es"]);
assert.deepEqual(L.targetsFor(targetMap, "fra"), ["en"]); // Other → English
assert.deepEqual(L.targetsFor(targetMap, "EN"), ["de", "es"]); // case-insensitive
// never translate to the source, cap at 2, and empty list = no targets
assert.deepEqual(L.targetsFor({ en: ["en", "de", "es"] }, "en"), ["de", "es"]);
assert.deepEqual(L.targetsFor({ fr: [] }, "fr"), []);
assert.deepEqual(L.targetsFor(null, "ja"), ["en"]);

assert.ok(L.flagSvg("de").includes("<svg"));
assert.ok(L.flagSvg("ES").includes("<svg"));
assert.equal(L.flagSvg("fr"), "");

// Local romanization: kana/Hangul win, Latin stays native, and a ja/ko
// fallback only applies to scriptless (kanji-only) text.
assert.equal(L.romanizableLang("夜に駆ける", ""), "ja");
assert.equal(L.romanizableLang("안녕하세요", ""), "ko");
assert.equal(L.romanizableLang("Hello world", ""), "");
assert.equal(L.romanizableLang("Việt Nam", ""), "");
assert.equal(L.romanizableLang("日本語", "ja"), "ja");
assert.equal(L.romanizableLang("東京 I love you", "ja"), "");
assert.equal(L.romanizableLang("ｺﾝﾆﾁﾊ", ""), "ja");
assert.equal(L.romanizableLang("", "ja"), "");
assert.equal(L.romanizableLang("123", "ja"), "");
assert.equal(L.romanizableLang("!!!", "ko"), "");

// Content fingerprint changes when lyrics change even with the same line count.
assert.notEqual(L.linesKey(["same", "count"]), L.linesKey(["changed", "text"]));
assert.equal(L.linesKey(["a", "b"]), L.linesKey(["a", "b"]));
assert.notEqual(L.linesKey(["a", "b"]), L.linesKey(["a\nb"]));

console.log("lyrics: all assertions passed");
