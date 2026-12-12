/**
 * LyricalCinema core — pure helpers (no DOM, no Tauri).
 *
 * Loaded before main.js and also importable from Node tests. Everything here is
 * deterministic given a seed so the same lyric line always looks the same.
 */
(function (root) {
  "use strict";

  function hashSeed(text) {
    let h = 2166136261 >>> 0;
    const s = String(text || "");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function rng() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Tokens: words plus punctuation kept visible. CJK text is split per
  // character so long lines still fit the layout grid.
  function tokenizeLine(text) {
    const raw = String(text || "").trim();
    if (!raw) return [];
    if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(raw)) {
      return Array.from(raw).filter((c) => c.trim());
    }
    return raw.split(/\s+/).filter(Boolean);
  }

  const FUNCTION_WORDS = new Set([
    "a", "an", "the", "and", "or", "but", "of", "to", "in", "on", "at", "for",
    "with", "from", "by", "as", "is", "are", "was", "were", "be", "been", "being",
    "it", "its", "this", "that", "these", "those", "i", "you", "he", "she", "we",
    "they", "me", "him", "her", "us", "them", "my", "your", "his", "our", "their",
    "de", "la", "el", "los", "las", "un", "una", "y", "o", "que", "en", "con",
    "por", "para", "es", "son", "der", "die", "das", "und", "oder", "ein", "eine",
    "ist", "sind", "mit", "von", "zu", "im", "den", "dem",
  ]);

  function isFunctionWord(word) {
    return FUNCTION_WORDS.has(String(word || "").toLowerCase().replace(/[^\p{L}]/gu, ""));
  }

  /**
   * Length-weighted word starts across ~72% of the line duration. Used when the
   * provider only has line timings. Monotonic and bounded by t1.
   */
  function estimateWordTimes(words, t0, t1) {
    const list = Array.isArray(words) ? words : [];
    if (!list.length) return [];
    const start = Number(t0) || 0;
    const end = Math.max(start + 300, Number(t1) || start + 2400);
    const span = Math.min((end - start) * 0.72, list.length * 420);
    const weights = list.map((w) => Array.from(String(w)).length + 2);
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    let acc = 0;
    return weights.map((w) => {
      const t = start + (span * acc) / total;
      acc += w;
      return Math.round(t);
    });
  }

  function activeWordIndex(times, posMs) {
    if (!times || !times.length) return -1;
    let lo = 0;
    let hi = times.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= posMs) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return found;
  }

  /**
   * Monotonic playback clock. Feed it polled samples; it corrects gently and
   * hard-snaps on pause, seek, track change or a large delta.
   */
  class LyricsClock {
    constructor() {
      this.reset(0, false, 0);
    }

    reset(positionMs, playing, at, durationMs) {
      this.anchorPos = Math.max(0, Number(positionMs) || 0);
      this.anchorAt = Number(at) || 0;
      this.playing = !!playing;
      this.durationMs = Math.max(0, Number(durationMs) || 0);
      this.offsetMs = 0;
      this.lastDelta = 0;
    }

    sample(positionMs, playing, at, durationMs) {
      const pos = Math.max(0, Number(positionMs) || 0);
      const now = Number(at) || 0;
      const wasPlaying = this.playing;
      if (Number.isFinite(Number(durationMs)) && Number(durationMs) > 0) {
        this.durationMs = Number(durationMs);
      }
      if (!this.playing || !playing) {
        this.reset(pos, playing, now, this.durationMs);
        return;
      }
      const predicted = this.anchorPos + (now - this.anchorAt);
      const delta = pos - predicted;
      this.lastDelta = delta;
      if (!wasPlaying || Math.abs(delta) > 1200 || delta < -1500) {
        this.anchorPos = pos;
        this.anchorAt = now;
      } else {
        this.anchorPos = predicted + delta * 0.25;
        this.anchorAt = now;
      }
      this.playing = true;
    }

    position(at) {
      const now = Number(at) || 0;
      let pos = this.anchorPos + (this.playing ? now - this.anchorAt : 0);
      pos += this.offsetMs;
      if (this.durationMs > 0) pos = Math.min(pos, this.durationMs);
      return Math.max(0, pos);
    }
  }

  function wordTimesForLine(line, nextLine) {
    if (!line) return [];
    if (Array.isArray(line.words) && line.words.length) {
      return line.words.map((w) => (typeof w === "number" ? w : Number(w.t_ms) || 0));
    }
    const words = tokenizeLine(line.text || "");
    const t0 = Number(line.t_ms) || 0;
    const t1 = nextLine ? Number(nextLine.t_ms) || t0 + 2400 : t0 + 2400;
    return estimateWordTimes(words, t0, t1);
  }

  function splitRows(words, maxRows) {
    const n = Math.max(1, Math.min(maxRows || 3, Math.ceil(words.length / 3)));
    const rows = Array.from({ length: n }, () => []);
    const per = Math.ceil(words.length / n);
    words.forEach((w, i) => rows[Math.min(n - 1, Math.floor(i / per))].push(w));
    return rows.filter((r) => r.length);
  }

  function unit(text, x, y, size, opts) {
    const t = String(text || "");
    // Rough fit: keep the estimated word box inside the stage. Detailed
    // declutter comes in a later pass, but this prevents egregious overflow.
    const half = Math.min(44, t.length * size * 0.30);
    return {
      text: t,
      x: Math.max(half + 2, Math.min(98 - half, x)),
      y: Math.max(7, Math.min(93, y)),
      size,
      rotate: 0,
      scale: 1,
      weight: 800,
      font: "display",
      ...(opts || {}),
    };
  }

  function layoutFlow(words, rng) {
    const rows = splitRows(words, 3);
    const units = [];
    const base = 8 - Math.min(3, Math.max(0, words.length - 4) * 0.4);
    rows.forEach((row, r) => {
      const y = rows.length === 1 ? 50 : 26 + (48 * r) / Math.max(1, rows.length - 1);
      const sizes = row.map((w) => (isFunctionWord(w) ? base * 0.52 : base));
      const total = sizes.reduce((a, b) => a + b, 0) + row.length * base * 0.1;
      let cursor = 50 - total / 2;
      row.forEach((w, i) => {
        const size = sizes[i];
        const x = cursor + size / 2;
        cursor += size + base * 0.1;
        units.push(unit(w, x, y + (rng() - 0.5) * 2, size, { weight: isFunctionWord(w) ? 500 : 850 }));
      });
    });
    return units;
  }

  function layoutStack(words, rng) {
    const rows = splitRows(words, 3);
    const units = [];
    rows.forEach((row, r) => {
      const text = row.join(" ");
      const y = rows.length === 1 ? 50 : 24 + (52 * r) / Math.max(1, rows.length - 1);
      const size = Math.max(4.2, 11 - text.length * 0.18);
      units.push(unit(text, 50 + (rng() - 0.5) * 1.2, y, size, { weight: 900 }));
    });
    return units;
  }

  function layoutHero(words, rng) {
    if (words.length <= 1) return layoutStack(words, rng);
    let hero = 0;
    for (let i = 1; i < words.length; i++) {
      if (words[i].length > words[hero].length) hero = i;
    }
    const units = [];
    const heroWord = words[hero];
    units.push(unit(heroWord, 50, 53, Math.max(10, 19 - heroWord.length * 0.5), { weight: 900 }));
    const before = words.slice(0, hero).join(" ");
    const after = words.slice(hero + 1).join(" ");
    if (before) units.push(unit(before, 50 - 6 + (rng() - 0.5) * 2, 24, 4.2, { weight: 500 }));
    if (after) units.push(unit(after, 50 + 6 + (rng() - 0.5) * 2, 80, 4.2, { weight: 500 }));
    return units;
  }

  function spread(n, from, to) {
    if (n <= 1) return [(from + to) / 2];
    return Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));
  }

  function rowsFrom(words, count) {
    const n = Math.max(1, Math.min(count, words.length));
    const rows = Array.from({ length: n }, () => []);
    const per = Math.ceil(words.length / n);
    words.forEach((w, i) => rows[Math.min(n - 1, Math.floor(i / per))].push(w));
    return rows.filter((r) => r.length);
  }

  function layoutStair(words, rng) {
    return spread(words.length, 16, 84).map((x, i) =>
      unit(words[i], x, 18 + (64 * i) / Math.max(1, words.length - 1), 7.5 - i * 0.15, {
        rotate: -7,
        weight: 850,
      })
    );
  }

  function layoutColumn(words, rng) {
    return spread(words.length, 12, 88).map((y, i) =>
      unit(words[i], 50 + (rng() - 0.5) * 4, y, 8.4, { weight: 900 })
    );
  }

  function layoutSplit(words, rng) {
    const half = Math.ceil(words.length / 2);
    const left = words.slice(0, half);
    const right = words.slice(half);
    const units = [];
    const put = (list, x) => {
      spread(list.length, 18, 82).forEach((y, i) =>
        units.push(unit(list[i], x + (rng() - 0.5) * 3, y, 7.2, { weight: 850 }))
      );
    };
    put(left, 27);
    put(right, 73);
    return units;
  }

  function layoutGrid(words, rng) {
    const cols = Math.max(2, Math.ceil(Math.sqrt(words.length)));
    const rows = Math.ceil(words.length / cols);
    return words.map((w, i) => {
      const c = i % cols;
      const r = Math.floor(i / cols);
      return unit(w, 16 + (68 * c) / Math.max(1, cols - 1), 18 + (64 * r) / Math.max(1, rows - 1), 7, {
        weight: 850,
      });
    });
  }

  function layoutDiag(words, rng) {
    return spread(words.length, 14, 86).map((x, i) =>
      unit(words[i], x, 78 - (58 * i) / Math.max(1, words.length - 1), 8.6, {
        rotate: -11,
        weight: 900,
      })
    );
  }

  function layoutCenter(words, rng) {
    if (!words.length) return [];
    let hero = 0;
    words.forEach((w, i) => {
      if (w.length > words[hero].length) hero = i;
    });
    const units = [unit(words[hero], 50, 50, 16, { weight: 900, rotate: (rng() - 0.5) * 4 })];
    words.forEach((w, i) => {
      if (i === hero) return;
      const a = (i / words.length) * Math.PI * 2;
      units.push(
        unit(w, 50 + Math.cos(a) * 34, 50 + Math.sin(a) * 30, 4.6, {
          weight: 500,
          rotate: (rng() - 0.5) * 12,
        })
      );
    });
    return units;
  }

  function layoutZigzag(words, rng) {
    return words.map((w, i) =>
      unit(w, i % 2 ? 70 : 30, 20 + (60 * i) / Math.max(1, words.length - 1), 7.8, {
        weight: i % 2 ? 900 : 700,
        rotate: i % 2 ? 4 : -4,
      })
    );
  }

  function layoutCross(words, rng) {
    const half = Math.ceil(words.length / 2);
    const units = [];
    spread(half, 15, 85).forEach((x, i) => units.push(unit(words[i], x, 42, 6.4, { weight: 800 })));
    spread(words.length - half, 18, 82).forEach((y, i) =>
      units.push(unit(words[half + i], 50, y, 6.4, { weight: 500, rotate: 90 }))
    );
    return units;
  }

  function layoutFrame(words, rng) {
    const n = Math.max(4, words.length);
    const pts = [];
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const side = Math.floor(t * 4);
      const p = t * 4 - side;
      if (side === 0) pts.push([8 + 84 * p, 12]);
      else if (side === 1) pts.push([92, 12 + 76 * p]);
      else if (side === 2) pts.push([92 - 84 * p, 88]);
      else pts.push([8, 88 - 76 * p]);
    }
    return words.map((w, i) => {
      const [x, y] = pts[i % pts.length];
      return unit(w, x, y, 5.6, { weight: 750, rotate: (rng() - 0.5) * 10 });
    });
  }

  function layoutTower(words, rng) {
    return spread(words.length, 14, 86).map((y, i) =>
      unit(words[i], 50, y, Math.max(4.2, 12.5 - i * 0.5), { weight: 900 })
    );
  }

  function layoutChaos(words, rng) {
    return words.map((w) =>
      unit(w, 12 + rng() * 76, 14 + rng() * 72, 4.5 + rng() * 10, {
        rotate: (rng() - 0.5) * 36,
        weight: rng() > 0.5 ? 900 : 500,
      })
    );
  }

  function layoutArc(words, rng) {
    return words.map((w, i) => {
      const a = -Math.PI / 2 + (Math.PI * i) / Math.max(1, words.length - 1);
      return unit(w, 50 + Math.cos(a) * 38, 58 + Math.sin(a) * 38, 7.6, {
        weight: 850,
        rotate: (a * 180) / Math.PI + 90,
      });
    });
  }

  function layoutPyramid(words, rng) {
    const rows = rowsFrom(words, Math.min(4, Math.ceil(words.length / 2)));
    const units = [];
    rows.forEach((row, r) => {
      const y = 24 + (52 * r) / Math.max(1, rows.length - 1);
      spread(row.length, 24, 76).forEach((x, i) =>
        units.push(unit(row[i], x, y, Math.max(4.6, 10 - r), { weight: 900 }))
      );
    });
    return units;
  }

  function layoutInitial(words, rng) {
    const units = words.map((w, i) => {
      const a = (i / Math.max(1, words.length)) * Math.PI * 2;
      return unit(w, 50 + Math.cos(a) * 36, 50 + Math.sin(a) * 32, 6.2, {
        weight: 800,
        rotate: (rng() - 0.5) * 14,
      });
    });
    units.push(unit(words.map((w) => Array.from(w)[0] || "").join(""), 50, 50, 18, { weight: 900 }));
    return units;
  }

  function layoutCaps(words, rng) {
    const rows = rowsFrom(words, Math.min(3, Math.ceil(words.length / 3)));
    const units = [];
    rows.forEach((row, r) => {
      units.push(
        unit(row.join(" ").toUpperCase(), 50, 26 + (48 * r) / Math.max(1, rows.length - 1), 10, {
          weight: 900,
        })
      );
    });
    return units;
  }

  function layoutClimb(words, rng) {
    return words.map((w, i) =>
      unit(w, 16 + (70 * i) / Math.max(1, words.length - 1), 82 - (64 * i) / Math.max(1, words.length - 1), 7.4, {
        weight: 850,
        rotate: 7,
      })
    );
  }

  function layoutWave(words, rng) {
    return words.map((w, i) =>
      unit(w, 12 + (76 * i) / Math.max(1, words.length - 1), 50 + Math.sin(i * 1.3) * 20, 6.8, {
        weight: 800,
        rotate: Math.sin(i * 1.3) * 8,
      })
    );
  }

  function layoutSandwich(words, rng) {
    const units = [];
    units.push(unit(words[0], 50, 20, 5.2, { weight: 500 }));
    const mid = words.slice(1, -1).join(" ") || words[0];
    units.push(unit(mid, 50, 52, Math.max(7, 15 - mid.length * 0.25), { weight: 900 }));
    if (words.length > 1) units.push(unit(words[words.length - 1], 50, 82, 5.2, { weight: 500 }));
    return units;
  }

  function layoutBillboard(words, rng) {
    const rows = rowsFrom(words, Math.min(2, Math.ceil(words.length / 3)));
    return rows.map((row, r) => unit(row.join(" "), 50, rows.length === 1 ? 50 : 32 + r * 34, 11 - r, { weight: 900 }));
  }

  function layoutSpiral(words, rng) {
    return words.map((w, i) => {
      const a = i * 1.15;
      const r = 8 + (34 * i) / Math.max(1, words.length - 1);
      return unit(w, 50 + Math.cos(a) * r, 50 + Math.sin(a) * r * 0.72, 6.4, {
        rotate: (a * 180) / Math.PI,
        weight: 800,
      });
    });
  }

  function layoutCorner(words, rng) {
    const corners = [
      [18, 22],
      [82, 22],
      [18, 78],
      [82, 78],
    ];
    return words.map((w, i) => {
      const [x, y] = corners[i % 4];
      return unit(w, x + (rng() - 0.5) * 6, y + (rng() - 0.5) * 6, 6.4, { weight: 850 });
    });
  }

  function layoutEcho(words, rng) {
    const hero = words.reduce((best, w, i) => (w.length > words[best].length ? i : best), 0);
    const units = [unit(words[hero], 50, 50, 16, { weight: 900 })];
    words.forEach((w, i) => {
      if (i === hero) return;
      units.push(
        unit(w, 50 + (rng() - 0.5) * 50, 50 + (rng() - 0.5) * 46, 5.4, {
          weight: 500,
          echo: true,
        })
      );
    });
    return units;
  }

  function layoutMirror(words, rng) {
    return words.map((w, i) =>
      unit(w, i % 2 ? 72 : 28, 17 + (66 * i) / Math.max(1, words.length - 1), 6.8, {
        weight: 850,
        scale: i % 2 ? -1 : 1,
      })
    );
  }

  function layoutQuote(words, rng) {
    const units = [unit("“", 22, 22, 26, { weight: 900, font: "serif" })];
    const rows = rowsFrom(words, Math.min(2, Math.ceil(words.length / 3)));
    rows.forEach((row, r) => {
      units.push(unit(row.join(" "), 52, 44 + r * 22, 8.5 - r * 0.8, { weight: 700, font: "serif" }));
    });
    return units;
  }

  function layoutTypewriter(words, rng) {
    return words.map((w, i) =>
      unit(w, 20 + (i % 3) * 12, 24 + (52 * i) / Math.max(1, words.length - 1), 4.8, {
        weight: 500,
        font: "mono",
        rotate: (rng() - 0.5) * 3,
      })
    );
  }

  function layoutHeadline(words, rng) {
    const rows = rowsFrom(words, Math.min(3, Math.max(1, Math.ceil(words.length / 4))));
    return rows.map((row, r) =>
      unit(row.join(" "), 50, rows.length === 1 ? 50 : 25 + (50 * r) / Math.max(1, rows.length - 1), 12 - r, {
        weight: 900,
      })
    );
  }

  function layoutPillars(words, rng) {
    const cols = Math.min(3, Math.max(2, Math.ceil(words.length / 3)));
    const groups = rowsFrom(words, cols);
    const units = [];
    groups.forEach((group, c) => {
      const x = cols === 1 ? 50 : 24 + (52 * c) / (cols - 1);
      spread(group.length, 20, 80).forEach((y, i) =>
        units.push(unit(group[i], x, y, 5.8, { weight: 850 }))
      );
    });
    return units;
  }

  function layoutBanners(words, rng) {
    const rows = rowsFrom(words, Math.min(3, Math.ceil(words.length / 3)));
    return rows.map((row, r) =>
      unit(row.join(" "), 50, 24 + (52 * r) / Math.max(1, rows.length - 1), 8.4, {
        weight: 900,
        scale: 1 + r * 0.02,
      })
    );
  }

  function layoutFan(words, rng) {
    return words.map((w, i) => {
      const a = -40 + (80 * i) / Math.max(1, words.length - 1);
      return unit(w, 50 + Math.sin((a * Math.PI) / 180) * 34, 52 + Math.abs(a) * 0.35, 6.2, {
        weight: 850,
        rotate: a,
      });
    });
  }

  function layoutRansom(words, rng) {
    return words.map((w) =>
      unit(w, 16 + rng() * 68, 16 + rng() * 66, 5 + rng() * 11, {
        rotate: (rng() - 0.5) * 22,
        weight: rng() > 0.45 ? 900 : 400,
      })
    );
  }

  function layoutTilt(words, rng) {
    return spread(words.length, 15, 85).map((x, i) =>
      unit(words[i], x, 52 + (x - 50) * -0.25, 6.8, {
        weight: 850,
        rotate: -9,
      })
    );
  }

  function layoutBookends(words, rng) {
    if (words.length === 1) return [unit(words[0], 50, 50, 12, { weight: 900 })];
    const units = [unit(words[0], 15, 50, 8.5, { weight: 900 })];
    const middle = words.slice(1, -1).join(" ");
    if (middle) units.push(unit(middle, 50, 50, 6.2, { weight: 500 }));
    units.push(unit(words[words.length - 1], 85, 50, 8.5, { weight: 900 }));
    return units;
  }

  function layoutDiamond(words, rng) {
    return words.map((w, i) => {
      const a = (i / Math.max(1, words.length)) * Math.PI * 2 - Math.PI / 2;
      const radius = 36;
      return unit(w, 50 + Math.cos(a) * radius, 50 + Math.sin(a) * (radius * 0.85), 6.2, {
        weight: 850,
        rotate: (rng() - 0.5) * 12,
      });
    });
  }

  function layoutRing(words, rng) {
    return words.map((w, i) => {
      const a = (i / Math.max(1, words.length)) * Math.PI * 2;
      return unit(w, 50 + Math.cos(a) * 38, 50 + Math.sin(a) * 34, 5.8, {
        weight: 800,
        rotate: (a * 180) / Math.PI,
      });
    });
  }

  function layoutClassic(words, rng) {
    const rows = rowsFrom(words, Math.min(3, Math.ceil(words.length / 3)));
    return rows.map((row, r) =>
      unit(row.join(" "), 50, 28 + (44 * r) / Math.max(1, rows.length - 1), 9.2 - r * 0.7, {
        weight: 600,
        font: "serif",
      })
    );
  }

  const LAYOUTS = {
    flow: layoutFlow,
    stack: layoutStack,
    hero: layoutHero,
    stair: layoutStair,
    column: layoutColumn,
    split: layoutSplit,
    grid: layoutGrid,
    diag: layoutDiag,
    center: layoutCenter,
    zigzag: layoutZigzag,
    cross: layoutCross,
    frame: layoutFrame,
    tower: layoutTower,
    chaos: layoutChaos,
    arc: layoutArc,
    pyramid: layoutPyramid,
    initial: layoutInitial,
    caps: layoutCaps,
    climb: layoutClimb,
    wave: layoutWave,
    sandwich: layoutSandwich,
    billboard: layoutBillboard,
    spiral: layoutSpiral,
    corner: layoutCorner,
    echo: layoutEcho,
    mirror: layoutMirror,
    quote: layoutQuote,
    typewriter: layoutTypewriter,
    headline: layoutHeadline,
    pillars: layoutPillars,
    banners: layoutBanners,
    fan: layoutFan,
    ransom: layoutRansom,
    tilt: layoutTilt,
    bookends: layoutBookends,
    diamond: layoutDiamond,
    ring: layoutRing,
    classic: layoutClassic,
  };

  function chooseLayout(lineText, repetition, forced) {
    if (forced && LAYOUTS[forced]) return forced;
    const keys = Object.keys(LAYOUTS);
    const rng = mulberry32(hashSeed(`${lineText}|${repetition || 0}|layout`));
    return keys[Math.floor(rng() * keys.length)];
  }

  function composeLine(text, opts) {
    const words = tokenizeLine(text);
    if (!words.length) return [];
    const repetition = (opts && opts.repetition) || 0;
    const name = chooseLayout(text, repetition, opts && opts.layout);
    const rng = mulberry32(hashSeed(`${text}|${repetition}|${name}`));
    return { layout: name, units: LAYOUTS[name](words, rng) };
  }

  const TRANSITION_GROUPS = {
    mixed: ["fade", "rise", "wipe", "pop", "slam", "zoom", "drop", "cascade", "wave", "iris"],
    energetic: ["slam", "drop", "zoom", "spin", "collide", "gravity", "swing"],
    smooth: ["fade", "rise", "wipe", "stretch", "skew", "rubber", "fly", "orbit"],
    letters: ["cascade", "wave", "iris", "split"],
  };

  const TRANSITIONS = {
    fade: 1,
    rise: 1,
    wipe: 1,
    pop: 1,
    slam: 1,
    collide: 1,
    gravity: 1,
    drop: 1,
    zoom: 1,
    spin: 1,
    flip: 1,
    swing: 1,
    stretch: 1,
    squash: 1,
    rubber: 1,
    skew: 1,
    fly: 1,
    orbit: 1,
    split: 1,
    iris: 1,
    cascade: 1,
    wave: 1,
  };

  function chooseTransition(lineText, forced) {
    if (forced && TRANSITIONS[forced]) return forced;
    if (forced && TRANSITION_GROUPS[forced]) {
      const list = TRANSITION_GROUPS[forced];
      const rng = mulberry32(hashSeed(`${lineText}|${forced}`));
      return list[Math.floor(rng() * list.length)];
    }
    const list = TRANSITION_GROUPS.mixed;
    const rng = mulberry32(hashSeed(`${lineText}|transition`));
    return list[Math.floor(rng() * list.length)];
  }

  function detectSections(lines) {
    // Placeholder for later stages: group lines by silence gaps and repetition.
    return (lines || []).map(() => "verse");
  }

  const api = {
    hashSeed,
    mulberry32,
    tokenizeLine,
    isFunctionWord,
    estimateWordTimes,
    activeWordIndex,
    LyricsClock,
    wordTimesForLine,
    splitRows,
    layouts: Object.keys(LAYOUTS),
    transitions: Object.keys(TRANSITIONS),
    transitionGroups: Object.keys(TRANSITION_GROUPS),
    chooseLayout,
    composeLine,
    chooseTransition,
    detectSections,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.LyricsCinemaCore = api;
})(typeof window !== "undefined" ? window : globalThis);
