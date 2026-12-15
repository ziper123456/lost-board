/**
 * LyricalCinema — full-screen kinetic-lyrics app tab.
 *
 * Follows whatever player Windows exposes through SMTC (Spotify, VLC, browsers,
 * Media Player…) and falls back to lost-board's Spotify poll when SMTC has no
 * session. Lyrics come from the existing Rust LRCLIB cache.
 *
 * Playback/render behaviour is inspired by the Kinetic Lyrics wallpaper, but
 * this is an independent implementation.
 */
(function () {
  "use strict";

  const APPS = (window.LostBoardApps = window.LostBoardApps || {});
  const Core = window.LyricsCinemaCore;
  const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
  // Local Japanese/Korean romanization keyed by `${trackKey}|${lang}`.
  const romanCache = new Map();

  const DEFAULTS = {
    layout: "auto",
    transition: "mixed",
    preset: "custom",
    intensity: 55,
    reactivity: 0,
    chaos: 35,
    mood: true,
    wordSync: true,
    carry: true,
    camera: "auto",
    cameraAmount: 50,
    choreo: true,
    background: "art",
    bgColor: "#0f0f14",
    invert: false,
    glow: true,
    flashes: true,
    autoAccent: true,
    accent: "#ff4d6e",
    dim: 55,
    infoSize: 100,
    hudLift: 0,
    clockSize: 100,
    showInfo: true,
    idleClock: true,
    clock24: true,
    pauseMode: "clock",
    fpsCap: 30,
    typeface: "auto",
    romanize: true,
    lowPower: false,
    autoReduce: true,
    reduceMotion: "auto",
    debug: false,
    offsetMs: 0,
    sessionId: "",
    autosync: true,
  };

  function escAttr(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[ch]);
  }

  function enumList(values, fallback) {
    return Array.from(new Set([...(values || []), ...fallback]));
  }

  const NUM_RANGES = {
    intensity: [0, 100],
    reactivity: [0, 100],
    chaos: [0, 100],
    cameraAmount: [0, 100],
    dim: [0, 100],
    infoSize: [60, 160],
    hudLift: [0, 20],
    clockSize: [50, 180],
    offsetMs: [-2000, 2000],
  };
  const BOOL_KEYS = [
    "mood", "wordSync", "carry", "choreo", "invert", "glow", "flashes", "autoAccent",
    "showInfo", "idleClock", "clock24", "romanize", "lowPower", "autoReduce", "debug", "autosync",
  ];
  const COLOR_KEYS = ["bgColor", "accent"];
  const HEX_RE = /^#[0-9a-f]{6}$/i;

  function enumMap() {
    const layouts = enumList(Core && Core.layouts, ["flow", "stack", "hero"]);
    const transitions = enumList(
      [...(Core && Core.transitions ? Core.transitions : []), ...(Core && Core.transitionGroups ? Core.transitionGroups : [])],
      ["mixed", "fade", "rise", "wipe", "pop", "slam"]
    );
    return {
      layout: enumList(["auto", "classic"], layouts),
      transition: enumList(["mixed"], transitions),
      camera: ["off", "auto", "drift", "subtle", "follow", "vertical", "stream"],
      background: ["art", "gradient", "solid", "color", "anim", "drift"],
      pauseMode: ["dim", "clock"],
      reduceMotion: ["auto", "on", "off"],
      typeface: [
        "auto", "be-vietnam", "playfair", "oswald", "anton", "roboto-mono",
        "system-serif", "system-sans", "system-mono",
      ],
    };
  }

  /// Merge defaults, migrate legacy values once, and coerce every field to the
  /// type/range the settings UI and renderer expect. Returns true if modified.
  function normalizeSettings(s) {
    if (!s || typeof s !== "object") return false;
    let changed = false;
    for (const [k, v] of Object.entries(DEFAULTS)) {
      if (s[k] === undefined) {
        s[k] = v;
        changed = true;
      }
    }
    const legacy = s.settingsVersion === undefined;
    if (legacy && !s.__replicaDefaults) {
      if (s.accent === "#ff9a62") s.accent = "#ff4d6e";
      if (s.bgColor === "#050507") s.bgColor = "#0f0f14";
      // Do not rewrite pauseMode: "dim" is a valid user choice.
      changed = true;
    }
    if (s.__replicaDefaults !== true) {
      s.__replicaDefaults = true;
      changed = true;
    }
    if (s.settingsVersion !== 2) {
      s.settingsVersion = 2;
      changed = true;
    }
    for (const [key, [min, max]] of Object.entries(NUM_RANGES)) {
      const n = Number(s[key]);
      if (!Number.isFinite(n)) {
        s[key] = DEFAULTS[key];
        changed = true;
      } else {
        const clamped = Math.max(min, Math.min(max, n));
        if (clamped !== s[key]) {
          s[key] = clamped;
          changed = true;
        }
      }
    }
    const fps = Number(s.fpsCap);
    const nextFps = fps === 60 ? 60 : 30;
    if (nextFps !== s.fpsCap) {
      s.fpsCap = nextFps;
      changed = true;
    }
    for (const key of BOOL_KEYS) {
      if (typeof s[key] !== "boolean") {
        s[key] = !!DEFAULTS[key];
        changed = true;
      }
    }
    const enums = enumMap();
    for (const [key, allowed] of Object.entries(enums)) {
      if (!allowed.includes(s[key])) {
        s[key] = DEFAULTS[key] && allowed.includes(DEFAULTS[key]) ? DEFAULTS[key] : allowed[0];
        changed = true;
      }
    }
    for (const key of COLOR_KEYS) {
      if (typeof s[key] !== "string" || !HEX_RE.test(s[key])) {
        s[key] = DEFAULTS[key];
        changed = true;
      }
    }
    if (typeof s.sessionId !== "string") {
      s.sessionId = "";
      changed = true;
    }
    return changed;
  }

  function settings(ctx) {
    if (!ctx.state.apps || typeof ctx.state.apps !== "object") ctx.state.apps = {};
    if (!ctx.state.apps.lyricalCinema || typeof ctx.state.apps.lyricalCinema !== "object") {
      ctx.state.apps.lyricalCinema = {};
    }
    const app = ctx.state.apps.lyricalCinema;
    if (!app.settings || typeof app.settings !== "object") app.settings = {};
    let dirty = normalizeSettings(app.settings);
    if (Object.prototype.hasOwnProperty.call(app, "hiddenSongs")) {
      delete app.hiddenSongs;
      dirty = true;
    }
    if (dirty) {
      try {
        ctx.saveState?.();
      } catch {}
    }
    return app.settings;
  }

  function numSetting(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function reduceMotion(s) {
    if (s.reduceMotion === "on") return true;
    if (s.reduceMotion === "off") return false;
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function clockText(clock24) {
    const d = new Date();
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: !clock24 });
  }

  function normalizeMedia(info, fallback, previous) {
    const same =
      fallback &&
      fallback.title === info.title &&
      fallback.artist === info.artist;
    const samePrevious =
      previous &&
      previous.title === info.title &&
      previous.artist === info.artist &&
      previous.album === info.album;
    return {
      title: info.title || "",
      artist: info.artist || "",
      album: info.album || "",
      duration_ms: Number(info.duration_ms) || 0,
      position_ms: Number(info.position_ms) || 0,
      playing: !!info.playing,
      art: info.art || (samePrevious ? previous.art || "" : "") || (same ? fallback.art || "" : ""),
      art_key: info.art_key || (samePrevious ? previous.art_key || "" : ""),
      accent: info.accent || (samePrevious ? previous.accent || "" : ""),
      secondary: info.secondary || (samePrevious ? previous.secondary || "" : ""),
      source: info.app_id || "",
    };
  }

  function normalizeSpotify(track) {
    if (!track) return null;
    return {
      title: track.title || "",
      artist: track.artist || "",
      album: track.album || "",
      duration_ms: Number(track.duration_ms) || 0,
      position_ms: Number(track.progress_ms) || 0,
      playing: !!track.playing,
      art: track.album_art || track.art || "",
      accent: "",
      secondary: "",
      art_key: "",
      source: "Spotify",
    };
  }

  APPS.lyricalCinema = {
    label: "LyricalCinema",
    defaults: DEFAULTS,
    normalizeSettings,
    mount(container, ctx) {
      const s = settings(ctx);
      const CoreRef = Core || window.LyricsCinemaCore;
      let reduced = reduceMotion(s);

      container.innerHTML = `
        <div class="lc-app${reduced ? " lc-reduced" : ""}${s.lowPower ? " lc-lowpower" : ""}" data-cinema-face="${escAttr(s.typeface || "auto")}">
          <div class="lc-bg" aria-hidden="true"></div>
          <div class="lc-blobs" aria-hidden="true"></div>
          <div class="lc-scrim" aria-hidden="true"></div>
          <div class="lc-glow" aria-hidden="true"></div>
          <div class="lc-stage" role="region" aria-label="Kinetic lyrics"><div class="lc-camera"></div></div>
          <div class="lc-idle-clock" hidden></div>
          <span class="lc-meas" aria-hidden="true"></span>
          <div class="lc-empty"></div>
          <div class="lc-debug" hidden></div>
          <div class="lc-hud">
            <div class="lc-song">
              <div class="lc-cover" aria-hidden="true"></div>
              <div class="lc-meta">
                <div class="lc-title"></div>
                <div class="lc-artist"></div>
                <div class="lc-progress"><span></span></div>
              </div>
            </div>
            <div class="lc-clock" hidden></div>
          </div>
          <div class="lc-sync" role="group" aria-label="Lyrics sync">
            <span class="lc-offset">0 ms</span>
            <span class="lc-auto" title="Auto-sync offset"></span>
            <button data-lc="earlier" title="Lyrics earlier">−100 ms</button>
            <button data-lc="later" title="Lyrics later">+100 ms</button>
            <button data-lc="reset" title="Reset this track offset">Reset</button>
            <button data-lc="romanize" class="lc-rom" aria-label="Toggle romanization" aria-pressed="true" title="Romanize Japanese/Korean lyrics">RO</button>
            <button data-lc="reload" title="Reload lyrics">Reload</button>
            <button data-lc="import" title="Import an .lrc for this track">Import LRC</button>
            <button data-lc="remove" title="Remove the imported LRC for this track" hidden>Remove LRC</button>
          </div>
          <div class="lc-status" aria-live="polite"></div>
          <div class="lc-degraded" hidden>Cinema reduced for performance</div>
        </div>`;

      const root = container.querySelector(".lc-app");
      const reduceMq = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
      const onReduceChange = () => {
        if (s.reduceMotion !== "auto") return;
        reduced = !!(reduceMq && reduceMq.matches);
        root.classList.toggle("lc-reduced", reduced);
      };
      if (reduceMq && reduceMq.addEventListener) {
        reduceMq.addEventListener("change", onReduceChange);
        ctx.addTimer(container, () => reduceMq.removeEventListener("change", onReduceChange));
      }
      const stage = root.querySelector(".lc-stage");
      const cameraEl = root.querySelector(".lc-camera");
      const measEl = root.querySelector(".lc-meas");
      // Immersive app tab: hide the shell app bar, like the Spotify app.
      ctx.setImmersive?.(true);
      const bg = root.querySelector(".lc-bg");
      const blobsEl = root.querySelector(".lc-blobs");
      const glow = root.querySelector(".lc-glow");
      const debugEl = root.querySelector(".lc-debug");
      const empty = root.querySelector(".lc-empty");
      const hud = root.querySelector(".lc-hud");
      const cover = root.querySelector(".lc-cover");
      const titleEl = root.querySelector(".lc-title");
      const artistEl = root.querySelector(".lc-artist");
      const progress = root.querySelector(".lc-progress span");
      const clockEl = root.querySelector(".lc-clock");
      const idleClockEl = root.querySelector(".lc-idle-clock");
      const offsetEl = root.querySelector(".lc-offset");
      const autoEl = root.querySelector(".lc-auto");
      const romBtn = root.querySelector(".lc-rom");
      const statusEl = root.querySelector(".lc-status");
      const degradedEl = root.querySelector(".lc-degraded");

      let alive = true;
      let track = null;
      let trackKey = "";
      let lyrics = null;
      let nativeLyrics = null;
      let romanLang = "";
      let lyricsToken = 0;
      let lineIndex = -2;
      let lineEl = null;
      let lineTheme = "fade";
      let lastPickedTheme = "";
      let lineStartAt = 0;
      let lineStartMs = 0;
      let camRevealAt = 0;
      let camRevealed = false;
      let units = [];
      let wordSpans = [];
      let lastHot = null;
      let lastAimAt = 0;
      let lastVisibilityAt = 0;
      let lastLightSize = 0;
      let lastDiveAt = -99999;
      let pendingDive = null;
      let currentSec = null;
      let lastSecKey = "";
      let lastLayout = "";
      let lastPos = 0;
      let buildCount = 0;
      let applyCount = 0;
      let changeCount = 0;
      let lastBuildAt = 0;
      let lineDur = 3;
      let lineFast = 1;
      let lineBox = null;
      let lineFlashed = false;
      let lineText = "";
      let lineRep = 0;
      let lineChorus = false;
      let camBase = { tx: 0, ty: 0, scale: 1 };
      let camZ = 1;
      let camFollow = false;
      let camLastTarget = null;
      let camAnim = null;
      let camWordAnim = null;
      let camLastPunch = 0;
      let camLastNudge = 0;
      let camRestoreRaf = 0;
      let camLastLine = -9;
      let camFollowCalls = 0;
      let camFollowInfo = null;
      let camEnsureCalls = 0;
      let camEnsureFixes = 0;
      let camEnsureInfo = null;
      let lineCamMode = "off";
      let linePhase = null;
      let lineWheel = null;
      let camShot = "follow";
      let camOpened = false;
      let camTravel = null;
      let camLastDir = null;
      let camHoldTimer = 0;
      let streamPruneTimer = 0;
      let streamEnsureTimer = 0;
      const streamLive = [];
      const canvasLive = [];
      let canvasLastIdx = -9;
      let canvasLimit = 0;
      let canvasDir = null;
      let canvasParks = 0;
      let canvasClears = 0;
      const canvasTrace = [];
      const audio = {
        low: 0,
        mid: 0,
        high: 0,
        tot: 0,
        rms: 0,
        avg: 0,
        lowA: 0.3,
        highA: 0.3,
        totSlow: 0.3,
        flat: 0,
        flatA: null,
        dist: 0,
        vocal: 0,
        e3: null,
        eSong: null,
        secE: 0.5,
        lastKick: 0,
        lastHat: 0,
        lastDrop: 0,
        evKick: 0,
        evHat: 0,
        evDrop: 0,
        pk: { l: 0.001, m: 0.001, h: 0.001, t: 0.001 },
        lastVisualKick: 0,
      };
      let autoOffsetSec = 0;
      let syncOnsets = [];
      let syncPrevMid = 0;
      let syncAvg = 0;
      let syncLast = -9;
      let syncCalcAt = 0;
      const mood = { intensity: 0.5, dark: 0.5, bpm: 0, gain: null, tags: [], src: "", now: 0.5 };
      let moodToken = 0;
      let moodRetried = false;
      let unlistenSpectrum = null;
      let animation = 0;
      let lastArt = "";
      let softArtSrc = "";
      let softArtBg = "";
      let softCoverArt = "";
      let softArtPending = "";
      let artAccent = "";
      let artAccentSrc = "";
      let artAccentPending = "";
      let coverPendingKey = "";
      let coverTriedKey = "";
      let palettePendingKey = "";
      let paletteTriedKey = "";
      let lastClockKey = "";
      let frameAvg = 16;
      let drawAvg = 16;
      let lastFrame = 0;
      let lastRaf = 0;
      let lastDebugAt = 0;
      let lastSpectrumAt = 0;
      let healthTimer = 0;
      let healthHeals = 0;
      let healthBadAt = 0;
      let lastLyricsRetry = 0;
      let lastBuildInfo = null;
      let lastTickInfo = null;
      let idleMode = false;
      let lastBuildError = "";
      let statusOverride = "";
      let lyricErrorTimer = 0;
      let lyricsPending = false;
      let lastStatusText = "";
      let lastSpotify = null;
      let lyricsRetryable = false;
      let emptyCardShown = false;
      let lastTitle = "";
      let lastArtist = "";
      let lastGlowEm = "";
      let lastProgress = "";
      let idleSince = performance.now();
      const clock = new CoreRef.LyricsClock();

      function measureText(text, font) {
        measEl.className = `lc-meas lc-${font || "f-cond"}`;
        measEl.textContent = text;
        const w = measEl.offsetWidth;
        const h = measEl.offsetHeight;
        measEl.textContent = "";
        return { w: Math.max(1, w), h: Math.max(1, h) };
      }

      const die = () => !alive || !root.isConnected;

      function showLyricError(prefix, err) {
        const raw = String((err && err.message) || err || "").replace(/\s+/g, " ").trim();
        statusOverride = raw ? `${prefix}: ${raw.slice(0, 90)}` : prefix;
        if (lyricErrorTimer) clearTimeout(lyricErrorTimer);
        lyricErrorTimer = setTimeout(() => {
          lyricErrorTimer = 0;
          if (die()) return;
          statusOverride = "";
        }, 6000);
      }

      function offsetFor(trackObj) {
        const key = window.LyricsUtil ? window.LyricsUtil.trackKey(trackObj) : `${trackObj.title}|${trackObj.artist}`;
        return Number(ctx.state.lyricsOffsets?.[key] || 0);
      }

      function totalOffset() {
        return (
          (Number(s.offsetMs) || 0) +
          (track ? offsetFor(track) : 0) +
          (s.autosync ? autoOffsetSec * 1000 : 0)
        );
      }

      function resetAutoSync() {
        autoOffsetSec = 0;
        syncOnsets = [];
        syncPrevMid = 0;
        syncAvg = 0;
        syncLast = -9;
        syncCalcAt = 0;
        clock.offsetMs = totalOffset();
        if (autoEl) autoEl.textContent = "";
      }

      function refreshOffsetUI() {
        const off = track ? offsetFor(track) : 0;
        offsetEl.textContent = `${off > 0 ? "+" : ""}${off} ms`;
        if (autoEl) {
          autoEl.textContent =
            s.autosync && Math.abs(autoOffsetSec) >= 0.01
              ? `auto ${autoOffsetSec > 0 ? "+" : ""}${autoOffsetSec.toFixed(2)}s`
              : "";
        }
        clock.offsetMs = totalOffset();
      }

      function refreshRomUI() {
        if (!romBtn) return;
        romBtn.hidden = !romanLang;
        romBtn.classList.toggle("on", s.romanize === true);
        romBtn.setAttribute("aria-pressed", s.romanize === true ? "true" : "false");
        romBtn.title = s.romanize
          ? "Romanization on — show romaji/romaja"
          : "Romanization off — show native Japanese/Korean lyrics";
      }

      refreshRomUI();

      const TAGW = {
        aggressive: [0.9, 0.7], angry: [0.85, 0.75], hardcore: [0.9, 0.6], metal: [0.85, 0.6],
        "heavy metal": [0.9, 0.6], dubstep: [0.9, 0.5], trap: [0.75, 0.55], drill: [0.8, 0.7],
        hype: [0.85, 0.35], energetic: [0.85, 0.3], workout: [0.85, 0.35], party: [0.8, 0.15],
        edm: [0.8, 0.3], "drum and bass": [0.85, 0.45], dnb: [0.85, 0.45], punk: [0.85, 0.5],
        rap: [0.7, 0.5], "hip-hop": [0.65, 0.45], "hip hop": [0.65, 0.45], rock: [0.65, 0.45],
        dance: [0.75, 0.2], electronic: [0.6, 0.4], pop: [0.55, 0.25], upbeat: [0.75, 0.15],
        happy: [0.6, 0.1], "feel good": [0.6, 0.1], uplifting: [0.6, 0.1], summer: [0.6, 0.1],
        fun: [0.65, 0.1], cheerful: [0.6, 0.05], chill: [0.25, 0.4], chillout: [0.25, 0.4],
        ambient: [0.15, 0.5], acoustic: [0.25, 0.35], mellow: [0.25, 0.4], "lo-fi": [0.25, 0.45],
        lofi: [0.25, 0.45], ballad: [0.2, 0.5], sleep: [0.1, 0.45], relax: [0.15, 0.35],
        relaxing: [0.15, 0.35], soft: [0.2, 0.35], piano: [0.2, 0.45], slow: [0.2, 0.5],
        folk: [0.3, 0.4], jazz: [0.35, 0.4], soul: [0.4, 0.4], "r&b": [0.4, 0.4], rnb: [0.4, 0.4],
        sad: [0.25, 0.9], melancholic: [0.25, 0.85], melancholy: [0.25, 0.85], dark: [0.55, 0.9],
        depressing: [0.2, 0.95], emo: [0.6, 0.8], heartbreak: [0.3, 0.85], gothic: [0.5, 0.9],
        atmospheric: [0.3, 0.6], love: [0.4, 0.3], romantic: [0.3, 0.3],
      };

      function moodFromInfo(info) {
        const m = { intensity: 0.5, dark: 0.5, bpm: 0, gain: null, tags: [], src: "", now: 0.5 };
        if (!info) return m;
        m.bpm = Number(info.bpm) || 0;
        m.gain = typeof info.gain === "number" ? info.gain : null;
        m.tags = Array.isArray(info.tags) ? info.tags : [];
        m.src = Array.isArray(info.source) ? info.source.filter(Boolean).join("+") : "";
        let iw = 0;
        let iv = 0;
        let dw = 0;
        let dv = 0;
        for (const t of m.tags) {
          const name = String(t.name || "").toLowerCase();
          let k = TAGW[name];
          if (!k) {
            const hit = Object.entries(TAGW).find(([n]) => name.includes(n));
            k = hit && hit[1];
          }
          if (!k) continue;
          const w = Math.max(1, Number(t.count) || 1);
          iv += k[0] * w;
          iw += w;
          dv += k[1] * w;
          dw += w;
        }
        const parts = [];
        if (iw) parts.push([iv / iw, 2]);
        if (m.bpm) {
          let b = m.bpm;
          if (b < 75 && iw && iv / iw > 0.6) b *= 2;
          parts.push([Math.max(0, Math.min(1, (b - 70) / 100)), 1]);
        }
        if (m.gain != null) parts.push([Math.max(0, Math.min(1, (m.gain + 14) / 10)), 0.6]);
        if (parts.length) {
          const tw = parts.reduce((a, p) => a + p[1], 0);
          m.intensity = parts.reduce((a, p) => a + p[0] * p[1], 0) / tw;
        }
        if (dw) m.dark = dv / dw;
        m.intensity = Math.max(0, Math.min(1, m.intensity));
        m.dark = Math.max(0, Math.min(1, m.dark));
        return m;
      }

      function moodHsl(h, sat, l) {
        if (s.mood === false) return [h, sat, l];
        const d = (Number(mood.dark) || 0.5) - 0.5;
        let nh = h;
        let ns = sat;
        let nl = l;
        if (sat > 12) {
          const toward = d > 0 ? 225 : 35;
          const dh = ((toward - h + 540) % 360) - 180;
          nh = (h + dh * Math.abs(d) * 0.5 + 360) % 360;
          ns = Math.max(sat, sat > 12 ? 60 : sat);
        }
        nl = Math.max(42, Math.min(74, l - d * 18));
        return [nh, ns, nl];
      }

      async function fetchMood(t) {
        if (!t || !t.title || s.mood === false || !ctx.native.moodLookup) return;
        const my = ++moodToken;
        const key = trackKey;
        try {
          const info = await ctx.native.moodLookup(t.title, t.artist || "", t.duration_ms || 0);
          if (my !== moodToken || die() || trackKey !== key) return;
          const next = moodFromInfo(info);
          mood.intensity = next.intensity;
          mood.dark = next.dark;
          mood.bpm = next.bpm;
          mood.gain = next.gain;
          mood.tags = next.tags;
          mood.src = next.src;
          setAccent();
          if (!next.src && !moodRetried) {
            moodRetried = true;
            setTimeout(() => {
              if (trackKey === key && !die()) void fetchMood(track);
            }, 20000);
          }
        } catch {}
      }

      function updateMoodNow() {
        const base = Number(mood.intensity) || 0.5;
        const live = Math.max(0, Math.min(1, base + (audio.secE - 0.5) * 0.8));
        mood.now = mood.now * 0.97 + live * 0.03;
      }

      function fontBiasNow(line) {
        if (s.mood === false) return null;
        if (mood.src) return mood.intensity < 0.38 ? "calm" : mood.intensity > 0.62 ? "intense" : null;
        return null;
      }

      function autoAccentColor() {
        if (s.autoAccent && artAccentSrc && track && artAccentSrc === track.art) return artAccent;
        return (s.autoAccent && track && track.accent) || s.accent;
      }

      function sectionAccentColor(sec) {
        const sc = CoreRef.sceneFor ? CoreRef.sceneFor(sec && sec.type) : null;
        if (!sc || s.choreo === false || !window.Colors) return null;
        const raw = autoAccentColor();
        if (!/^#[0-9a-f]{6}$/i.test(raw)) return null;
        const rgb = window.Colors.hexToRgb(raw);
        const hsl = window.Colors.rgbToHsl(rgb.r, rgb.g, rgb.b);
        const nh =
          (hsl.h * 360 + sc.hue + (sec.type === "verse" && sec.num % 2 === 0 ? -18 : 0) + 360) % 360;
        const sat = Math.max(8, Math.min(100, hsl.s * 100 * sc.sat));
        const light = Math.max(
          40,
          Math.min(78, hsl.l * 100 * (sec.type === "chorus" ? 1.04 : sec.type === "bridge" ? 0.9 : 1))
        );
        const [mh, ms, ml] = moodHsl(nh, sat, light);
        const out = window.Colors.hslToRgb(mh / 360, ms / 100, ml / 100);
        return window.Colors.rgbToHex(out.r, out.g, out.b);
      }

      function setAccent() {
        const raw = autoAccentColor();
        const secColor = currentSec ? sectionAccentColor(currentSec) : null;
        let safe = secColor || raw;
        if (!secColor && window.Colors && /^#[0-9a-f]{6}$/i.test(raw)) {
          const rgb = window.Colors.hexToRgb(raw);
          const hsl = window.Colors.rgbToHsl(rgb.r, rgb.g, rgb.b);
          if (mood.src && s.mood !== false) {
            const [mh, ms, ml] = moodHsl(hsl.h * 360, hsl.s * 100, hsl.l * 100);
            const out = window.Colors.hslToRgb(mh / 360, ms / 100, ml / 100);
            safe = window.Colors.rgbToHex(out.r, out.g, out.b);
          } else {
            const fromArt = s.autoAccent && artAccentSrc && track && artAccentSrc === track.art;
            safe = hsl.s < 0.22 && !fromArt ? s.accent : window.Colors.clampLightness(raw, 0.58, 0.82);
          }
        }
        const second = (track && track.secondary) || safe;
        const dim = String(numSetting(s.dim, 55) / 100);
        if (
          root.style.getPropertyValue("--lc-accent") === safe &&
          root.style.getPropertyValue("--lc-accent-2") === second &&
          root.style.getPropertyValue("--lc-dim") === dim
        ) {
          return;
        }
        root.style.setProperty("--lc-accent", safe);
        root.style.setProperty("--lc-accent-2", second);
        root.style.setProperty("--lc-dim", dim);
        if (s.background === "anim") renderBlobs("anim");
      }

      // Section palette and cuts, matching the original scene data.
      function applySectionChange(sec) {
        const sc = CoreRef.sceneFor ? CoreRef.sceneFor(sec && sec.type) : null;
        const key = sec ? `${sec.type}${sec.num}` : "";
        if (!sc || key === lastSecKey) {
          currentSec = sec || null;
          return;
        }
        const prevKey = lastSecKey;
        lastSecKey = key;
        currentSec = sec;
        setAccent();
        if (!prevKey || s.choreo === false || s.lowPower || reduced || !sc.cut) return;
        try {
          if (sc.cut === "burst" && s.flashes !== false) {
            glow.animate([{ opacity: 1 }, { opacity: s.glow ? 0.25 : 0 }], {
              duration: 1100,
              easing: "cubic-bezier(.12,.8,.25,1)",
            });
            bg.animate([{ opacity: 1 }, { opacity: 0.6 }], { duration: 900, easing: "ease-out" });
          } else if (sc.cut === "dip") {
            stage.animate(
              [{ opacity: 1 }, { opacity: 0.15, offset: 0.35 }, { opacity: 1 }],
              { duration: 1400, easing: "ease-in-out" }
            );
            bg.animate(
              [{ opacity: 0.6 }, { opacity: 0.1, offset: 0.4 }, { opacity: 0.6 }],
              { duration: 1800, easing: "ease-in-out" }
            );
          }
        } catch {}
      }

      function sectionChoreo(W, H) {
        const scn = CoreRef.sceneFor ? CoreRef.sceneFor(currentSec && currentSec.type) : null;
        if (!scn || s.choreo === false || s.lowPower || reduced || !currentSec || lineDur <= 1.2) return;
        const R = Math.max(0, Math.min(1, (Number(s.reactivity) || 0) / 100)) || 0.6;
        const f0 = currentSec.n > 1 ? currentSec.i / (currentSec.n - 1) : 0;
        const f1 = currentSec.n > 1 ? Math.min(1, (currentSec.i + 1) / (currentSec.n - 1)) : 1;
        const s0 = scn.ramp ? 1 + scn.push * f0 * 1.6 : 1;
        const dir = (currentSec.num || 1) % 2 ? 1 : -1;
        const pan0 = (f0 - 0.5) * 2 * scn.pan * dir;
        const pan1 = (f1 - 0.5) * 2 * scn.pan * dir;
        const box = lineBox || { x: 0, y: 0, w: W, h: H };
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        try {
          if (camSectionAnim) camSectionAnim.cancel();
          cameraEl.style.transformOrigin = `${cx.toFixed(1)}px ${cy.toFixed(1)}px`;
          camSectionAnim = cameraEl.animate(
            [
              { scale: String(s0), translate: `${(pan0 * box.w).toFixed(1)}px 0px` },
              { scale: String(s0 + scn.push * R), translate: `${(pan1 * box.w).toFixed(1)}px 0px` },
            ],
            { duration: lineDur * 1000, easing: "linear", fill: "forwards" }
          );
        } catch {}
      }

      function renderBlobs(mode) {
        if (!blobsEl) return;
        if (mode !== "anim" || s.lowPower || reduced) {
          blobsEl.classList.remove("lc-on");
          for (const c of blobsEl.children) {
            try {
              c.getAnimations().forEach((a) => a.cancel());
              c.style.transform = "";
            } catch {}
          }
          return;
        }
        blobsEl.classList.add("lc-on");
        const cs = getComputedStyle(root);
        const accent = cs.getPropertyValue("--lc-accent").trim() || s.accent || "#ff4d6e";
        const second = cs.getPropertyValue("--lc-accent-2").trim() || accent;
        const third =
          window.Colors && /^#[0-9a-f]{6}$/i.test(accent) && /^#[0-9a-f]{6}$/i.test(second)
            ? window.Colors.mixHex(accent, second, 0.5)
            : accent;
        const cols = [accent, second, third, accent];
        const key = cols.join("|");
        const same = blobsEl.dataset.k === key && blobsEl.children.length === 4;
        if (!same) {
          blobsEl.dataset.k = key;
          if (blobsEl.children.length !== 4) {
            blobsEl.innerHTML = "";
            for (let i = 0; i < 4; i++) {
              const c = document.createElement("canvas");
              c.width = 128;
              c.height = 128;
              blobsEl.appendChild(c);
            }
          }
          [...blobsEl.children].forEach((c, i) => {
            try {
              c.getAnimations().forEach((a) => a.cancel());
            } catch {}
            const x = c.getContext("2d");
            if (!x) return;
            x.clearRect(0, 0, 128, 128);
            const rgb = window.Colors && /^#[0-9a-f]{6}$/i.test(cols[i])
              ? window.Colors.hexToRgb(cols[i])
              : { r: 255, g: 154, b: 98 };
            const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
            g.addColorStop(0, `rgb(${rgb.r},${rgb.g},${rgb.b})`);
            g.addColorStop(0.55, `rgba(${rgb.r},${rgb.g},${rgb.b},0.35)`);
            g.addColorStop(1, "rgba(0,0,0,0)");
            x.fillStyle = g;
            x.fillRect(0, 0, 128, 128);
            const r = () => Math.random() * 2 - 1;
            const p = [0, 1, 2].map(
              () =>
                `translate(${(r() * 38).toFixed(1)}vmax,${(r() * 26).toFixed(1)}vmax) scale(${(
                  0.75 +
                  Math.random() * 0.6
                ).toFixed(2)})`
            );
            try {
              c.animate(
                [{ transform: p[0] }, { transform: p[1] }, { transform: p[2] }, { transform: p[0] }],
                { duration: 38000 + i * 9000, iterations: Infinity, easing: "ease-in-out", delay: -i * 7000 }
              );
            } catch {}
          });
        }
      }

      function setBgFallback() {
        const accent = autoAccentColor();
        const second = (track && track.secondary) || accent;
        bg.style.backgroundImage = `radial-gradient(80% 80% at 50% 20%, ${accent}44, ${s.bgColor || "#0f0f14"} 70%)`;
        bg.style.backgroundColor = "transparent";
      }

      function applySoftArt() {
        if (!track || !track.art || softArtSrc !== track.art || !softArtBg) return;
        if (softCoverArt) cover.style.backgroundImage = `url("${softCoverArt}")`;
        const mode = s.background || "art";
        if (mode === "art" || mode === "drift") {
          bg.style.backgroundImage = `url("${softArtBg}")`;
          bg.style.backgroundColor = "#050507";
        }
      }

      // Original softBg(): 12px palette source -> ~64px blurred texture. Keeping
      // the album art as a tiny data URL avoids a full-resolution blurred layer.
      function softenArt(src) {
        if (!src || softArtPending === src) return;
        softArtPending = src;
        const img = new Image();
        img.decoding = "async";
        // Spotify CDN sends CORS headers; without this the canvas is tainted
        // and toDataURL()/getImageData() throw.
        img.crossOrigin = "anonymous";
        img.onload = () => {
          if (softArtPending === src) softArtPending = "";
          if (!alive || !track || track.art !== src) return;
          try {
            const small = document.createElement("canvas");
            small.width = small.height = 12;
            const sx = small.getContext("2d");
            if (!sx) return;
            sx.filter = "saturate(1.5)";
            sx.drawImage(img, 0, 0, 12, 12);

            const bh = Math.max(16, Math.round(64 * (window.innerHeight / Math.max(1, window.innerWidth))));
            const soft = document.createElement("canvas");
            soft.width = 64;
            soft.height = bh;
            const bx = soft.getContext("2d");
            if (!bx) return;
            bx.imageSmoothingEnabled = true;
            bx.imageSmoothingQuality = "high";
            bx.filter = "blur(3px)";
            bx.drawImage(small, -6, -6, soft.width + 12, soft.height + 12);
            softArtBg = soft.toDataURL("image/jpeg", 0.82);

            const coverCanvas = document.createElement("canvas");
            coverCanvas.width = coverCanvas.height = 128;
            const cx = coverCanvas.getContext("2d");
            if (cx) {
              cx.imageSmoothingEnabled = true;
              cx.imageSmoothingQuality = "high";
              cx.drawImage(img, 0, 0, 128, 128);
              softCoverArt = coverCanvas.toDataURL("image/jpeg", 0.86);
            }
            softArtSrc = src;
            applySoftArt();
          } catch {}
        };
        img.onerror = () => {
          if (softArtPending === src) softArtPending = "";
        };
        img.src = src;
      }

      // Original accentFromImage(): sample at 24x24, choose the pixel with the
      // highest saturation * brightness, then force a readable vivid HSL.
      function extractArtAccent(src) {
        if (!src || !window.Colors || artAccentSrc === src || artAccentPending === src) return;
        artAccentPending = src;
        const img = new Image();
        img.decoding = "async";
        img.crossOrigin = "anonymous";
        img.onload = () => {
          if (artAccentPending === src) artAccentPending = "";
          if (!alive || !track || track.art !== src) return;
          try {
            const c = document.createElement("canvas");
            c.width = c.height = 24;
            const x = c.getContext("2d");
            if (!x) return;
            x.drawImage(img, 0, 0, 24, 24);
            const d = x.getImageData(0, 0, 24, 24).data;
            let best = -1;
            let bh = 0;
            let bs = 0;
            for (let i = 0; i < d.length; i += 4) {
              const r = d[i] / 255;
              const g = d[i + 1] / 255;
              const b = d[i + 2] / 255;
              const mx = Math.max(r, g, b);
              const mn = Math.min(r, g, b);
              const sat = mx ? (mx - mn) / mx : 0;
              const score = sat * mx;
              if (score > best) {
                best = score;
                bs = sat;
                const dd = mx - mn;
                bh = dd === 0 ? 0 : mx === r ? ((g - b) / dd) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4;
                bh = (bh * 60 + 360) % 360;
              }
            }
            const sPct = bs < 0.15 ? 0 : Math.max(65, bs * 100);
            const lPct = bs < 0.15 ? 94 : 64;
            const out = window.Colors.hslToRgb(bh / 360, sPct / 100, lPct / 100);
            const hex = window.Colors.rgbToHex(out.r, out.g, out.b);
            if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
            artAccent = hex;
            artAccentSrc = src;
            track.accent = hex;
            setAccent();
          } catch {
            /* CORS/tainted covers fall back to the native palette */
          }
        };
        img.onerror = () => {
          if (artAccentPending === src) artAccentPending = "";
        };
        img.src = src;
      }

      function setBackground() {
        root.classList.toggle("lc-invert", !!s.invert);
        if (!track) return;
        bg.classList.remove("lc-bg-anim", "lc-bg-drift");
        const accent = autoAccentColor();
        const second = track.secondary || accent;
        const mode = s.background || "art";
        renderBlobs(mode);
        if (track.art) {
          if (track.art !== lastArt) {
            // Drop the previous track's processed cover immediately; show the
            // new art directly until the blurred/softened copy is ready.
            softArtSrc = "";
            softArtBg = "";
            softCoverArt = "";
            softArtPending = "";
            cover.style.backgroundImage = `url("${track.art}")`;
          }
          lastArt = track.art;
          if (softArtSrc !== track.art) softenArt(track.art);
          extractArtAccent(track.art);
        } else {
          lastArt = "";
          softArtSrc = "";
          softArtBg = "";
          softCoverArt = "";
          softArtPending = "";
          cover.style.backgroundImage = "none";
        }
        if (mode === "solid") {
          bg.style.backgroundImage = "none";
          bg.style.backgroundColor = "#050507";
          bg.style.opacity = "1";
          return;
        }
        if (mode === "color") {
          bg.style.backgroundImage = "none";
          bg.style.backgroundColor = s.bgColor || "#0f0f14";
          bg.style.opacity = "1";
          return;
        }
        if (mode === "gradient") {
          bg.style.backgroundImage = `radial-gradient(90% 90% at 50% 12%, ${accent}66, ${second}22 45%, ${s.bgColor || "#0f0f14"} 78%)`;
          bg.style.backgroundColor = "transparent";
          bg.style.opacity = "";
          return;
        }
        if (mode === "anim") {
          bg.style.backgroundImage = "none";
          bg.style.backgroundColor = "#050507";
          bg.style.opacity = "1";
          return;
        }
        if (mode === "drift") bg.classList.add("lc-bg-drift");
        if (track.art && softArtSrc === track.art && softArtBg) {
          applySoftArt();
        } else {
          bg.style.backgroundImage = "none";
          setBgFallback();
        }
      }

      function renderIdleClock() {
        const d = new Date();
        let h = d.getHours();
        const suf = h < 12 ? " AM" : " PM";
        if (!s.clock24) h = h % 12 || 12;
        const time = `${s.clock24 ? String(h).padStart(2, "0") : h}:${String(d.getMinutes()).padStart(2, "0")}${
          s.clock24 ? "" : suf
        }`;
        const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
        const months = [
          "January", "February", "March", "April", "May", "June",
          "July", "August", "September", "October", "November", "December",
        ];
        const key = `${time}|${d.getDate()}`;
        if (key === lastClockKey && idleClockEl.children.length) return;
        lastClockKey = key;
        const style = ["center", "left", "stack"][CoreRef.hashStr(key) % 3];
        idleClockEl.dataset.style = style;
        idleClockEl.innerHTML = `<span class="lc-idle-day">${days[d.getDay()]}</span><span class="lc-idle-time">${time}</span><span class="lc-idle-date">${d.getDate()} ${
          months[d.getMonth()]
        }</span>`;
      }

      function lyricSourceLabel(source) {
        const src = String(source || "").toLowerCase();
        if (src.includes("search")) return "LRCLIB SEARCH";
        if (src.startsWith("lrclib")) return "LRCLIB";
        if (src.includes("local")) return "LOCAL LRC";
        if (src.includes("lyrics.ovh")) return "LYRICS.OVH";
        return src ? "LYRICS" : "";
      }

      function renderStatus() {
        if (!statusEl) return;
        let text = "";
        if (track) {
          if (lyricsPending) {
            text = statusOverride || "LOADING LYRICS…";
          } else if (statusOverride) {
            text = statusOverride;
          } else if (lyrics && lyrics.instrumental) {
            text = `${lyricSourceLabel(lyrics.source) || "LYRICS"} · INSTRUMENTAL`;
          } else if (lyrics && lyrics.synced && lyrics.synced.length) {
            const word = lyrics.synced.some(
              (L) => (Array.isArray(L.words) && L.words.length) || (Array.isArray(L.wt) && L.wt.length)
            );
            text = `${lyricSourceLabel(lyrics.source) || "LYRICS"} · ${word ? "WORD-SYNCED" : "LINE-SYNCED"}`;
          } else {
            const label = lyricSourceLabel(lyrics && lyrics.source);
            text = label ? `${label} · NO SYNCED LYRICS` : "NO SYNCED LYRICS";
          }
        }
        if (text === lastStatusText) return;
        lastStatusText = text;
        statusEl.textContent = text;
      }

      function renderHud() {
        const hudHidden = !s.showInfo || !track;
        if (hud.hidden !== hudHidden) hud.hidden = hudHidden;
        const nowMs = performance.now();
        const paused = !track || !track.playing;
        const dimHold =
          paused &&
          !!track &&
          s.pauseMode === "dim" &&
          !!(lyrics && lyrics.synced && lyrics.synced.length) &&
          nowMs - idleSince < 300000;
        const idle = !!(s.idleClock && nowMs - idleSince > 3000 && (!track || (paused && !dimHold)));
        idleMode = idle;
        const bigClock = idle;
        idleClockEl.hidden = !bigClock;
        if (bigClock) {
          renderIdleClock();
          clockEl.hidden = true;
        } else {
          clockEl.hidden = true;
        }
        root.classList.toggle("lc-paused", !!paused && !idle);
        root.classList.toggle("lc-pause-dim", !!paused && !idle && s.pauseMode === "dim");
        if (idle && lineEl) clearStage();
        if (!track) {
          if (lastTitle !== "") {
            lastTitle = "";
            titleEl.textContent = "";
          }
          if (lastArtist !== "") {
            lastArtist = "";
            artistEl.textContent = "";
          }
          if (lastProgress !== "scaleX(0)") {
            lastProgress = "scaleX(0)";
            progress.style.transform = lastProgress;
          }
          renderStatus();
          return;
        }
        const title = track.title || "Unknown title";
        const artist = track.artist || "";
        if (title !== lastTitle) {
          lastTitle = title;
          titleEl.textContent = title;
        }
        if (artist !== lastArtist) {
          lastArtist = artist;
          artistEl.textContent = artist;
        }
        const span = lyrics && lyrics.spanMs ? lyrics.spanMs : 0;
        const durMs =
          span > 30000 && (!track.duration_ms || track.duration_ms > span * 1.6) ? span : track.duration_ms || 0;
        const now = clock.position(performance.now());
        const scale = `scaleX(${durMs ? Math.min(1, now / durMs) : 0})`;
        if (scale !== lastProgress) {
          lastProgress = scale;
          progress.style.transform = scale;
        }
        renderStatus();
      }

      function renderDebugHud(now) {
        if (!debugEl) return;
        debugEl.hidden = !s.debug;
        if (!s.debug) return;
        if (now - lastDebugAt < 220) return;
        lastDebugAt = now;
        const lines = lyrics && lyrics.synced ? lyrics.synced.length : 0;
        const cur = lyrics && lyrics.synced && lineIndex >= 0 ? lyrics.synced[lineIndex] : null;
        const lcBox = root.getBoundingClientRect();
        debugEl.textContent = [
          `view ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio} host ${container.clientWidth}x${container.clientHeight} scroll ${container.scrollWidth}x${container.scrollHeight} lc ${Math.round(lcBox.width)}x${Math.round(lcBox.height)}@${Math.round(lcBox.left)},${Math.round(lcBox.top)} out ${window.outerWidth}x${window.outerHeight}`,
          `mem ${performance.memory ? (performance.memory.usedJSHeapSize / 1048576).toFixed(1) : "?"}MB js · dom ${document.querySelectorAll("*").length} · lines ${document.querySelectorAll(".lc-line").length} · units ${document.querySelectorAll(".lc-unit").length} · imgs ${document.images.length} · canvas ${document.querySelectorAll("canvas").length}`,
          `pos ${(clock.position(now) / 1000).toFixed(2)}s  line ${lineIndex + 1}/${lines}  ${cur && cur.text ? "text" : "—"}`,
          `build ${buildCount}  apply ${applyCount}  draw ${drawAvg > 0 ? Math.round(1000 / drawAvg) : 0} fps · raf ${
            frameAvg > 0 ? Math.round(1000 / frameAvg) : 0
          }  ${root.classList.contains("lc-degraded") ? "DEGRADED" : "ok"}`,
          `audio ${audio.low.toFixed(2)}/${audio.mid.toFixed(2)}/${audio.high.toFixed(2)}  mood ${mood.intensity.toFixed(
            2
          )}/${mood.dark.toFixed(2)} ${mood.src || "local"}`,
          `autosync ${s.autosync ? `${autoOffsetSec >= 0 ? "+" : ""}${autoOffsetSec.toFixed(2)}s` : "off"}  onsets ${
            syncOnsets.length
          }  heals ${healthHeals}`,
          `cam ${lineCamMode}/${camShot}  canvas ${canvasLive.length}  stream ${streamLive.length}`,
          lastBuildError ? `error ${lastBuildError.slice(0, 80)}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      }

      function healthTick() {
        if (die()) return;
        const now = performance.now();
        if (now - healthBadAt < 5000) return;
        if (track && track.playing) {
          if (lyrics && lyrics.synced && lyrics.synced.length) {
            if (lineIndex >= 0) {
              const L = lyrics.synced[lineIndex];
              if (L && L.text && (!lineEl || !lineEl.isConnected || (!units.length && !streamLive.length))) {
                healthHeals++;
                try {
                  buildLine(lineIndex);
                } catch {
                  healthBadAt = now;
                }
              }
            }
            if (audioWanted() && now - lastSpectrumAt > 3500) {
              healthHeals++;
              lastSpectrumAt = now;
              void ctx.native.cinemaAudioStart?.().catch(() => {});
            }
          } else if (track.title && lineIndex !== -1 && !lineEl) {
            try {
              buildLine(-1);
            } catch {
              healthBadAt = now;
            }
          }
          // Only retry a load that actually failed. Stable plain/instrumental/
          // negative results must not tear down the title/break line every
          // minute, and a cached reload should not flash the loading state.
          if (lyricsRetryable && !lyricsPending && now - lastLyricsRetry > 60000) {
            lastLyricsRetry = now;
            healthHeals++;
            void loadLyrics(track);
          }
        }
        if (s.autoReduce === false) {
          // Explicit opt-out: drop an existing auto-reduce latch immediately.
          if (root.classList.contains("lc-degraded")) {
            root.classList.remove("lc-degraded");
            degradedEl.hidden = true;
          }
        }
      }


      // Port of the original fallOut(): the unit's layout transform is kept and
      // the individual translate/rotate properties carry the fall, exactly like
      // the wallpaper. Rectangles are viewport-based, so camera scaling is included.
      function fallOut(el, stagger, exitFast) {
        if (reduced) {
          el.style.opacity = "0";
          return 0;
        }
        const nodes = [...el.querySelectorAll(".lc-unit")];
        const vh = window.innerHeight || stage.clientHeight || 1;
        const f = exitFast || 1;
        let k = 0;
        let end = 0;
        for (const node of nodes) {
          if (node.style.visibility === "hidden") continue;
          const r = node.getBoundingClientRect();
          if (!r.height) continue;
          const dist = vh - r.top + r.height * 0.15 + 60;
          const dur = Math.round((650 + 520 * Math.min(1.6, dist / vh)) * f);
          const delay = Math.round(k++ * stagger * f);
          try {
            node.animate(
              [
                { translate: "0 0", rotate: "0deg", opacity: 1 },
                { opacity: 1, offset: 0.35 },
                {
                  translate: `${(Math.random() * 2 - 1) * r.width * 0.15}px ${dist}px`,
                  rotate: `${(Math.random() * 2 - 1) * 28}deg`,
                  opacity: 0,
                },
              ],
              { duration: dur, delay, easing: "cubic-bezier(.5,0,.85,.4)", fill: "forwards" }
            );
          } catch {
            node.style.opacity = "0";
          }
          end = Math.max(end, delay + dur);
        }
        return end;
      }

      function retireGroup(el, exitMs) {
        setTimeout(() => {
          try {
            el.style.transition = "opacity .45s ease";
            el.style.opacity = "0";
          } catch {}
          setTimeout(() => {
            try {
              el.remove();
            } catch {}
          }, 500);
        }, Math.min(1700, Math.max(700, (exitMs || 0) + 60)));
      }

      // Port of the original retire(): normal themes move the whole exit wrapper,
      // drop/gravity fall each unit out, and collide throws each unit outwards.
      function exitLine(el, theme, W, H, fast, recs, box) {
        if (!el) return;
        el.querySelectorAll(".lc-w.is-hot").forEach((w) => w.classList.remove("is-hot"));
        const X = box && box.w ? box.w : W;
        const Y = box && box.h ? box.h : H;
        const exitFast = fast && fast < 1 ? Math.max(0.35, fast * 0.8) : 1;
        const nodes = [...el.querySelectorAll(".lc-unit")];
        el.style.transition = "";
        el.style.rotate = "";

        if (theme === "drop" || theme === "gravity") {
          const end = fallOut(el, theme === "drop" ? 30 : 55, exitFast);
          if (fast < 1) {
            el.style.transition = `opacity ${(0.45 * fast + 0.25).toFixed(2)}s ease ${(0.1 * fast).toFixed(2)}s`;
            el.style.opacity = "0";
          }
          retireGroup(el, end);
          return;
        }

        if (theme === "collide" && !reduced) {
          const dur = Math.round(520 * exitFast);
          const geo = new Map((recs || []).filter((r) => r && r.el).map((r) => [r.el, r.geo]));
          const cx = (box ? box.x : 0) + X / 2;
          const cy = (box ? box.y : 0) + Y / 2;
          for (const node of nodes) {
            if (node.style.visibility === "hidden") continue;
            const g = geo.get(node);
            if (!g) continue;
            // The original reads the unit's layout translate; geo is that same
            // scene-space centre, unaffected by the camera wrapper.
            const dx = g.x - cx;
            const dy = g.y - cy;
            const d = Math.hypot(dx, dy) || 1;
            try {
              node.animate(
                [
                  { translate: "0 0", scale: 1, opacity: 1 },
                  {
                    translate: `${((dx / d) * X * 0.35).toFixed(1)}px ${((dy / d) * Y * 0.35).toFixed(1)}px`,
                    scale: 1.6,
                    opacity: 0,
                  },
                ],
                { duration: dur, easing: "cubic-bezier(.1,.7,.3,1)", fill: "forwards" }
              );
            } catch {
              node.style.opacity = "0";
            }
          }
          retireGroup(el, 0);
          return;
        }

        // The wrapper itself carries the original .exit transition.
        el.style.transition = "";
        el.style.rotate = "";
        el.style.transformOrigin = box
          ? `${(box.x + box.w / 2).toFixed(1)}px ${(box.y + box.h / 2).toFixed(1)}px`
          : "";
        el.classList.add("lc-exit");
        void el.offsetWidth;
        if (fast < 1) el.style.transitionDuration = `${(0.4 * fast).toFixed(2)}s`;
        el.style.transform = CoreRef.transitionOut(theme, X, Y) || "translateY(-3%)";
        el.style.opacity = "0";
        retireGroup(el, 0);
      }

      function camOn() {
        return (
          s.camera !== "off" &&
          !s.lowPower &&
          !reduced &&
          !root.classList.contains("lc-degraded")
        );
      }

      function camModeNow(line) {
        if (!camOn()) return "off";
        if (s.camera !== "auto") return s.camera;
        // Original camEff(): auto is mostly Follow, with some verses flowing as
        // Stream. Sections choose; without sections the song hash does.
        const L = line || (lyrics && lyrics.synced ? lyrics.synced[lineIndex] : null);
        const bias = fontBiasNow(L || null);
        return CoreRef.autoCamMode(L && L.sec, track && track.title, track && track.artist, bias);
      }

      function cameraPick() {
        const sec = currentSec && currentSec.type;
        const base = { verse: 0.25, pre: 0.4, chorus: 0.6, bridge: 0.3 }[sec] ?? 0.35;
        const amt = Math.max(0, Math.min(100, numSetting(s.cameraAmount, 50))) / 50;
        const want = Math.min(1, base * amt);
        const h = (CoreRef.hashStr((lineText || "").toLowerCase() + "|cam|" + (lineRep || 0)) % 1000) / 1000;
        const prev = camLastLine === lineIndex - 1 && sec !== "chorus";
        const ok = !prev && h < want;
        if (ok) camLastLine = lineIndex;
        return ok;
      }

      function cameraBox() {
        if (!units.length) return null;
        let x0 = 1e9;
        let y0 = 1e9;
        let x1 = -1e9;
        let y1 = -1e9;
        for (const u of units) {
          const el = u.el;
          const w = el.offsetWidth;
          const h = el.offsetHeight;
          const x = parseFloat(el.style.left) || 0;
          const y = parseFloat(el.style.top) || 0;
          x0 = Math.min(x0, x - w / 2);
          x1 = Math.max(x1, x + w / 2);
          y0 = Math.min(y0, y - h / 2);
          y1 = Math.max(y1, y + h / 2);
        }
        return { x0, x1, y0, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, bw: x1 - x0, bh: y1 - y0 };
      }

      // Original followZ uses each non-deco unit's rotated footprint, not the
      // union of the whole line. Union boxes made stacked layouts fail the Z gate.
      function followZoom() {
        let Z = 1.6;
        const rw = lineBox ? lineBox.w : W2;
        const rh = lineBox ? lineBox.h : H2;
        for (const u of units) {
          if (u.deco || !u.el || u.el.classList.contains("lc-ghost")) continue;
          const w = u.el.offsetWidth;
          const h = u.el.offsetHeight;
          if (!w || !h) continue;
          const a = Math.abs(((u.geo && u.geo.r) || 0) * Math.PI) / 180;
          const c = Math.cos(a);
          const sn = Math.sin(a);
          const bw = w * c + h * sn;
          const bh = w * sn + h * c;
          Z = Math.min(Z, (rw * 0.8) / Math.max(1, bw), (rh * 0.62) / Math.max(1, bh));
        }
        return Math.max(0, Math.min(1.6, Z));
      }

      function lineCenter() {
        return lineBox
          ? { x: lineBox.x + lineBox.w / 2, y: lineBox.y + lineBox.h / 2 }
          : { x: W2 / 2, y: H2 / 2 };
      }

      function setCamera(tx, ty, scale, instant, dur) {
        camBase = { tx, ty, scale };
        camZ = scale;
        camLastTarget = { tx: Math.round(tx), ty: Math.round(ty), scale: +scale.toFixed(3), instant: !!instant };
        const ms = dur == null ? 550 : dur;
        cameraEl.style.transition = instant ? "none" : `transform ${Math.max(1, ms)}ms cubic-bezier(.33,0,.2,1)`;
        cameraEl.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${scale.toFixed(3)})`;
        canvasCameraSync(tx, ty, scale, instant ? 0 : ms);
        if (camRestoreRaf) cancelAnimationFrame(camRestoreRaf);
        if (instant) {
          camRestoreRaf = requestAnimationFrame(() => {
            camRestoreRaf = 0;
            if (die()) return;
            cameraEl.style.transition = "transform 550ms cubic-bezier(.33,0,.2,1)";
          });
        }
      }

      // Shot selection mirrors the original: path layouts open up, stacked layouts
      // crane, single-row lines dolly, everything else follows the hot word.
      function pickShot(layout, us, W, H, offsetY) {
        const path = ["arc", "spiral", "wave", "climb", "banners", "fan", "zigzag", "chaos", "diag"];
        const stacked = ["stack", "caps", "pyramid", "diamond", "typewriter", "quote", "sandwich", "stair", "column", "tilt", "tower", "headline", "split", "grid"];
        const oy = Number(offsetY) || 0;
        const rows = new Set(us.filter((u) => !u.deco).map((u) => Math.round(((u.y || 0) - oy) / (H * 0.08)))).size;
        const h = CoreRef.hashStr((lineText || "") + "|shot");
        if (path.includes(layout)) return h % 4 === 0 ? "open" : "follow";
        if (stacked.includes(layout) && rows >= 2) return h % 3 === 0 ? "open" : "crane";
        if (rows <= 1) return h % 2 ? "dolly" : "open";
        return ["follow", "open", "dolly"][h % 3];
      }

      function geoOf(unit) {
        return unit && unit.geo ? unit.geo : null;
      }

      function firstLastGeo() {
        const list = units
          .filter((u) => !u.deco && u.geo)
          .slice()
          .sort((a, b) => a.at - b.at);
        return { first: list.length ? list[0].geo : null, last: list.length ? list[list.length - 1].geo : null };
      }

      function clearCanvas(delay) {
        if (canvasLive.length) canvasClears++;
        while (canvasLive.length) {
          const item = canvasLive.pop();
          const el = item.el;
          el.querySelectorAll(".lc-w.is-hot").forEach((w) => w.classList.remove("is-hot"));
          el.style.transition = `opacity ${delay == null ? 0.35 : delay}s ease`;
          el.style.opacity = "0";
          setTimeout(() => el.remove(), (delay == null ? 350 : delay * 1000) + 80);
        }
        canvasLastIdx = -9;
        canvasLimit = 0;
      }

      function lineOffscreen(el, margin) {
        const r = wordRect(el);
        if (!r) return true;
        const sb = stage.getBoundingClientRect();
        const m = margin == null ? 60 : margin;
        return r.bottom < sb.top - m || r.top > sb.bottom + m || r.right < sb.left - m || r.left > sb.right + m;
      }

      function pruneCanvas() {
        if (die() || !canvasLive.length) return;
        for (let i = canvasLive.length - 1; i >= 0; i--) {
          const el = canvasLive[i].el;
          if (!el.isConnected) {
            canvasLive.splice(i, 1);
            continue;
          }
          if (!lineOffscreen(el, 80)) continue;
          el.style.opacity = "0";
          const dead = el;
          setTimeout(() => dead.remove(), 420);
          canvasLive.splice(i, 1);
        }
      }

      function parkCanvas(el) {
        if (!el) return;
        canvasParks++;
        el.querySelectorAll(".lc-w.is-hot").forEach((w) => w.classList.remove("is-hot"));
        const r = wordRect(el);
        const cs = Math.max(0.2, camBase.scale || 1);
        const cx = r ? (r.left + r.right) / 2 : (lineBox ? lineBox.x + lineBox.w / 2 : W2 / 2);
        const cy = r ? (r.top + r.bottom) / 2 : (lineBox ? lineBox.y + lineBox.h / 2 : H2 / 2);
        canvasLive.push({
          el,
          tx: 0,
          ty: 0,
          pushX: 0,
          pushY: 0,
          originX: (cx - camBase.tx) / cs,
          originY: (cy - camBase.ty) / cs,
          camX: camBase.tx,
          camY: camBase.ty,
          camScale: camBase.scale || 1,
        });
        while (canvasLive.length > 2) {
          const old = canvasLive.shift();
          old.el.style.opacity = "0";
          setTimeout(() => old.el.remove(), 500);
        }
      }

      function wordRect(el) {
        if (!el) return null;
        let x0 = 1e9;
        let y0 = 1e9;
        let x1 = -1e9;
        let y1 = -1e9;
        for (const u of el.querySelectorAll(".lc-unit")) {
          const r = u.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          x0 = Math.min(x0, r.left);
          y0 = Math.min(y0, r.top);
          x1 = Math.max(x1, r.right);
          y1 = Math.max(y1, r.bottom);
        }
        return x1 > x0 ? { left: x0, top: y0, right: x1, bottom: y1 } : null;
      }

      function canvasPlace(item, index, count, tx, ty, scale, ms) {
        const z = Math.max(0.2, scale || 1);
        const age = count - index;
        const base = age === 1 ? 0.62 : 0.45;
        const old = item.camScale || 1;
        const s = (base * old) / z;
        // Keep the parked line's old screen position and shrink it around its
        // own centre, independent of the new line's camera zoom.
        item.tx = (item.camX - tx + old * (item.originX || 0) * (1 - base)) / z + (item.pushX || 0);
        item.ty = (item.camY - ty + old * (item.originY || 0) * (1 - base)) / z + (item.pushY || 0);
        const d = Math.max(0, ms == null ? 750 : ms);
        item.el.style.transformOrigin = "0 0";
        item.el.style.transition = d
          ? `translate ${d}ms cubic-bezier(.33,0,.2,1), scale ${d}ms cubic-bezier(.33,0,.2,1), opacity 0.8s ease`
          : "opacity 0.8s ease";
        item.el.style.translate = `${item.tx.toFixed(1)}px ${item.ty.toFixed(1)}px`;
        item.el.style.scale = String(s);
      }

      function canvasCameraSync(tx, ty, scale, dur) {
        if (!canvasLive.length) return;
        const n = canvasLive.length;
        canvasLive.forEach((item, i) => canvasPlace(item, i, n, tx, ty, scale, dur));
      }

      function arrangeCanvas(prev, next, W, H) {
        if (!canvasLive.length) return;
        const count = canvasLive.length;
        canvasLive.forEach((item, i) => {
          const age = count - i;
          item.el.style.transformOrigin = "50% 50%";
          canvasPlace(item, i, count, next.tx || 0, next.ty || 0, next.scale || 1, 750);
          item.el.style.opacity = String(age === 1 ? 0.22 : 0.08);
        });
        // Push parked lines clear of the incoming line's actual word footprint.
        const newRect = wordRect(lineEl);
        if (newRect) {
          const z = Math.max(0.2, next.scale || 1);
          const pad = Math.min(W, H) * 0.05;
          const nx0 = newRect.left - pad;
          const ny0 = newRect.top - pad;
          const nx1 = newRect.right + pad;
          const ny1 = newRect.bottom + pad;
          for (const item of canvasLive) {
            const dirX = canvasDir ? canvasDir[0] : 1;
            const dirY = canvasDir ? canvasDir[1] : 0;
            for (let k = 0; k < 8; k++) {
              const r = wordRect(item.el);
              if (!r) break;
              if (r.right < nx0 || r.left > nx1 || r.bottom < ny0 || r.top > ny1) break;
              item.pushX = (item.pushX || 0) + (dirX * W * 0.03) / z;
              item.pushY = (item.pushY || 0) + (dirY * H * 0.03) / z;
              canvasPlace(item, canvasLive.indexOf(item), count, next.tx || 0, next.ty || 0, next.scale || 1, 750);
            }
          }
        }
        setTimeout(pruneCanvas, 850);
      }

      function clearStream(delay) {
        while (streamLive.length) {
          const item = streamLive.pop();
          const el = item.el;
          el.querySelectorAll(".lc-w.is-hot").forEach((w) => w.classList.remove("is-hot"));
          el.style.transition = `opacity ${delay == null ? 0.35 : delay}s ease`;
          el.style.opacity = "0";
          setTimeout(() => el.remove(), (delay == null ? 350 : delay * 1000) + 80);
        }
      }

      function pruneStream() {
        if (die()) return;
        if (!streamLive.length) return;
        for (let i = streamLive.length - 1; i >= 0; i--) {
          const el = streamLive[i].el;
          if (!el.isConnected) {
            streamLive.splice(i, 1);
            continue;
          }
          if (!lineOffscreen(el, 70)) continue;
          el.style.transition = "opacity 0.3s ease";
          el.style.opacity = "0";
          const dead = el;
          setTimeout(() => dead.remove(), 340);
          streamLive.splice(i, 1);
        }
      }

      function hopStream(prevEl) {
        if (!prevEl) return;
        prevEl.querySelectorAll(".lc-w.is-hot").forEach((w) => w.classList.remove("is-hot"));
        // The camera itself already walks the stream path, so the old line
        // needs no extra offset; just let it fall behind, dim and go.
        streamLive.push({ el: prevEl });
        for (let i = 0; i < streamLive.length; i++) {
          const item = streamLive[i];
          const age = streamLive.length - i;
          item.el.style.transition = "opacity 0.55s ease";
          item.el.style.opacity = String(age === 1 ? 0.58 : age === 2 ? 0.34 : 0.2);
        }
        while (streamLive.length > 4) {
          const old = streamLive.shift();
          old.el.style.opacity = "0";
          setTimeout(() => old.el.remove(), 400);
        }
      }

      function camEnter(W, H) {
        if (!camOn()) return;
        const mode = lineCamMode || camModeNow();
        if (mode !== "subtle" && mode !== "vertical") return;
        const h = CoreRef.hashStr((lineText || "") + "|cam|" + (lineRep || 0));
        const dir = h & 1 ? 1 : -1;
        let moves = ["whip", "spin", "swing", "punch", "rise", "whipV", "dutch", "punch", "whip"];
        let mv = moves[(h >>> 2) % moves.length];
        if (currentSec && currentSec.type === "chorus" && currentSec.i === 0) mv = "punch";
        if (lineDur < 1.4) mv = ["whip", "whipV", "rise"][Math.floor(Math.random() * 3)];
        const k = (s.camera === "subtle" ? 0.45 : 1) * (0.55 + 0.75 * ((Number(s.reactivity) || 0) / 100));
        const big = units
          .filter((u) => !u.deco && !u.el.classList.contains("lc-ghost"))
          .reduce((a, b) => {
            const ha = parseFloat(a.el.style.fontSize) || 0;
            const hb = parseFloat(b.el.style.fontSize) || 0;
            return hb > ha ? b : a;
          }, units.find((u) => !u.deco) || units[0]);
        let kf;
        let opt;
        if (mv === "whip") {
          kf = [{ transform: `translateX(${dir * W * 0.32 * k}px) skewX(${-dir * 16 * k}deg)` }, { transform: `translateX(${-dir * W * 0.025 * k}px) skewX(${dir * 2.5 * k}deg)`, offset: 0.62 }, { transform: "none" }];
          opt = { duration: 520, easing: "cubic-bezier(.15,.9,.3,1)" };
        } else if (mv === "whipV") {
          kf = [{ transform: `translateY(${dir * H * 0.38 * k}px) skewY(${dir * 6 * k}deg)` }, { transform: `translateY(${-dir * H * 0.03 * k}px)`, offset: 0.65 }, { transform: "none" }];
          opt = { duration: 480, easing: "cubic-bezier(.15,.9,.3,1)" };
        } else if (mv === "spin") {
          kf = [{ transform: `rotate(${dir * 16 * k}deg) scale(${1 + 0.12 * k})` }, { transform: `rotate(${-dir * 1.8 * k}deg) scale(${1 - 0.02 * k})`, offset: 0.6 }, { transform: "none" }];
          opt = { duration: 640, easing: "cubic-bezier(.2,.9,.25,1)" };
        } else if (mv === "swing") {
          kf = [{ transform: `perspective(1600px) rotateY(${dir * 40 * k}deg) rotateZ(${-dir * 3 * k}deg)` }, { transform: `perspective(1600px) rotateY(${-dir * 7 * k}deg)`, offset: 0.58 }, { transform: "perspective(1600px) rotateY(0deg)" }];
          opt = { duration: 780, easing: "cubic-bezier(.2,.85,.3,1)" };
        } else if (mv === "punch") {
          if (big) stage.style.transformOrigin = `${parseFloat(big.el.style.left) || W / 2}px ${parseFloat(big.el.style.top) || H / 2}px`;
          const z = Math.min(1.3, 1 + 0.3 * k);
          kf = [{ transform: `scale(${z})` }, { transform: `scale(${(z - 1) * 0.88 + 1})`, offset: 0.3 }, { transform: "scale(1)" }];
          opt = { duration: Math.min(1100, Math.max(650, (lineDur || 1) * 380)), easing: "cubic-bezier(.75,0,.2,1)" };
        } else if (mv === "rise") {
          kf = [{ transform: `translateY(${H * 0.2 * k}px) scale(${1 + 0.05 * k})` }, { transform: "none" }];
          opt = { duration: 560, easing: "cubic-bezier(.05,.9,.1,1)" };
        } else {
          kf = [{ transform: "rotate(0deg) scale(1)" }, { transform: `rotate(${dir * 3.2 * k}deg) scale(${1 + 0.045 * k})` }];
          opt = { duration: Math.max(800, (lineDur || 2) * 1000), easing: "cubic-bezier(.3,0,.2,1)", fill: "forwards" };
        }
        try {
          if (camAnim) camAnim.cancel();
          camAnim = stage.animate(kf, opt);
        } catch {}
      }

      function camPunch() {
        if (!camOn() || reduced || s.lowPower) return;
        const now = performance.now();
        if (now - camLastPunch < 210) return;
        camLastPunch = now;
        const k = (s.camera === "subtle" ? 0.45 : 1) * (0.55 + 0.75 * ((Number(s.reactivity) || 0) / 100));
        try {
          stage.animate([{ scale: String(1 + 0.055 * k) }, { scale: "1" }], { duration: 230, easing: "cubic-bezier(.15,.85,.3,1)" });
        } catch {}
      }

      function camShake() {
        if (!camOn() || reduced || s.lowPower) return;
        const k = (s.camera === "subtle" ? 0.45 : 1) * (0.55 + 0.75 * ((Number(s.reactivity) || 0) / 100));
        const kf = [];
        for (let i = 0; i <= 9; i++) {
          const d = 1 - i / 9;
          const a = (i % 2 ? 1 : -1) * (10 + Math.random() * 12) * d * k;
          const b = (Math.random() * 28 - 14) * d * k;
          kf.push({ translate: `${a.toFixed(1)}px ${b.toFixed(1)}px`, scale: String(1 + 0.08 * d * k), rotate: `${(a * 0.08).toFixed(2)}deg` });
        }
        kf.push({ translate: "0px 0px", scale: "1", rotate: "0deg" });
        try {
          stage.animate(kf, { duration: 520, easing: "linear" });
        } catch {}
      }

      function camNudgeWord(wordEl) {
        if (!camOn() || !wordEl || reduced) return;
        if (camFollow) return;
        const now = performance.now();
        if (now - camLastNudge < 140) return;
        camLastNudge = now;
        const r = wordEl.getBoundingClientRect();
        const b = stage.getBoundingClientRect();
        const cx = r.left + r.width / 2 - b.left;
        const cy = r.top + r.height / 2 - b.top;
        const k = (s.camera === "subtle" ? 0.45 : 1) * (0.55 + 0.75 * ((Number(s.reactivity) || 0) / 100));
        const dx = ((b.width / 2 - cx) * 0.07 * k).toFixed(1);
        const dy = ((b.height / 2 - cy) * 0.07 * k).toFixed(1);
        try {
          if (camWordAnim) camWordAnim.cancel();
          camWordAnim = stage.animate(
            [
              { translate: "0px 0px", scale: "1" },
              { translate: `${dx}px ${dy}px`, scale: String(1 + 0.03 * k), offset: 0.35 },
              { translate: "0px 0px", scale: "1" },
            ],
            { duration: 460, easing: "cubic-bezier(.25,.8,.3,1)" }
          );
        } catch {}
      }

      const STREAM_AIM = {
        right: [0.4, 0.52],
        down: [0.42, 0.4],
        diag: [0.42, 0.42],
        vert: [0.5, 0.38],
        wave: [0.42, 0.5],
        crescendo: [0.42, 0.56],
        rise: [0.42, 0.58],
        slam: [0.5, 0.5],
        arc: [0.5, 0.5],
      };

      function scheduleReveal() {
        let lastAt = lineStartAt;
        for (const w of wordSpans) if (w.at > lastAt) lastAt = w.at;
        camRevealAt = Math.max(lastAt + 550, lineStartMs + (lineDur || 2) * 1000 - 1000);
        camRevealed = false;
      }

      function camFollowWord(wordEl, hold) {
        if (!camOn() || !wordEl || !camFollow) return;
        const mode = lineCamMode;
        if (mode !== "follow" && mode !== "stream") return;
        const wi = wordSpans.findIndex((w) => w.el === wordEl);
        const at = wi >= 0 ? wordSpans[wi].at : lineStartAt;
        let next = null;
        for (const w of wordSpans) if (w.at > at && (next == null || w.at < next)) next = w.at;
        const gap = next != null ? Math.max(0.05, (next - at) / 1000) : 1.2;
        const last = wi >= 0 && !wordSpans.some((w) => w.at > at);
        const dur = mode === "stream"
          ? Math.round(linePhase === "slam" ? 190 : Math.max(260, Math.min(380, gap * 700)))
          : Math.round(Math.max(260, Math.min(460, gap * 780)));

        if (mode === "follow" && camShot === "open") {
          if (!camOpened) {
            camOpened = true;
            camRevealed = true;
            camRevealAt = 0;
            const firstAt = wordSpans.length ? wordSpans[0].at : lineStartAt;
            const remaining = Math.max(0, lineStartMs + (lineDur || 2) * 1000 - firstAt);
            const openDur = Math.max(1400, Math.min(3200, remaining * 0.7));
            setCamera(0, 0, 1, false, openDur);
          }
          return;
        }
        if (mode === "follow" && camShot === "dolly") {
          if (last) scheduleReveal();
          return;
        }

        const unit = units.find((u) => u.el === wordEl || u.el.contains(wordEl));
        const geo = geoOf(unit);
        if (geo) {
          const sr = stage.getBoundingClientRect();
          const cr = cameraEl.getBoundingClientRect();
          const wr = wordEl.getBoundingClientRect();
          const center = lineCenter();
          let tx;
          let ty;
          const wheelMode = mode === "stream" && linePhase === "wheel" && lineWheel && geo.theta != null && lineEl;
          if (wheelMode) {
            const a = -(geo.theta + 90);
            lineEl.style.transition = `rotate ${dur}ms cubic-bezier(.33,.0,.2,1)`;
            lineEl.style.rotate = `${a}deg`;
            tx = W2 / 2 - lineWheel.cx;
            ty = H2 * 0.55 - lineWheel.cy;
          } else if (mode === "stream") {
            // Aim at the word's final layout position. Reading its live rect
            // here would include the entrance transform and make the camera
            // chase a moving target, leaving the sung word off screen.
            const aim = STREAM_AIM[linePhase] || [0.45, 0.45];
            tx = W2 * aim[0] - geo.x;
            ty = H2 * aim[1] - geo.y;
          } else if (camShot === "crane") {
            tx = center.x * (1 - camZ);
            ty = center.y - camZ * geo.y;
          } else {
            tx = center.x - camZ * geo.x;
            ty = center.y - camZ * geo.y;
          }
          // Do not start a fresh pan from a stale transition; the target is
          // absolute now, so read the live style only for logging.
          setCamera(tx, ty, camZ, false, dur);
          camFollowCalls++;
          camFollowInfo = {
            word: String(wordEl.textContent || "").slice(0, 20),
            tx: Math.round(tx),
            ty: Math.round(ty),
            screen: [Math.round(wr?.left ?? 0), Math.round(wr?.top ?? 0)],
          };
          clearTimeout(camHoldTimer);
          if (!last && hold > 1.1 && mode === "follow") {
            const ang = (CoreRef.hashStr(String(wordEl.textContent || "") + "|drift") % 628) / 100;
            const d = Math.min(W2, H2) * 0.035;
            camHoldTimer = setTimeout(() => {
              if (die() || !camFollow || lastHot !== wordEl) return;
              setCamera(tx + Math.cos(ang) * d, ty + Math.sin(ang) * d, camZ, false, Math.max(300, (hold - 0.48) * 1000));
            }, 480);
          }
          if (last && mode === "follow") scheduleReveal();
          return;
        }
        const r = wordEl.getBoundingClientRect();
        const b = stage.getBoundingClientRect();
        if (!r.width || !b.width) return;
        const center = lineCenter();
        const dx = (center.x - (r.left + r.width / 2 - b.left)) / camZ;
        const dy = (center.y - (r.top + r.height / 2 - b.top)) / camZ;
        setCamera(camBase.tx + dx, camBase.ty + dy, camZ, false);
      }

      let W2 = 0;
      let H2 = 0;

      let camSectionAnim = null;

      function applyCamera(W, H) {
        W2 = W;
        H2 = H;
        cameraEl.style.transformOrigin = "0 0";
        stage.style.transformOrigin = "0 0";
        if (camOn() && camSectionAnim) {
          camSectionAnim.cancel();
          camSectionAnim = null;
        }
        root.classList.toggle("lc-drift", s.camera === "drift" && !reduced);
        currentSec = currentSec || null;
        if (!units.length) return;
        const mode = lineCamMode || "off";
        if (!camOn() || mode === "off") {
          camFollow = false;
          setCamera(0, 0, 1, true);
          sectionChoreo(W, H);
          return;
        }
        if (mode === "follow") {
          const box = cameraBox();
          // Original only gives follow-cam to lines with >=4 words and >=2 s.
          const picked = wordSpans.length >= 4 && (lineDur || 0) >= 2 && cameraPick();
          if (!picked || !box) {
            camFollow = false;
            camRevealAt = 0;
            camRevealed = false;
            arrangeCanvas({ ...camBase }, { tx: 0, ty: 0, scale: 1 }, W, H);
            setCamera(0, 0, 1, false, 220);
            return;
          }
          const prevCam = { ...camBase };
          const Z = followZoom();
          if (Z < 1.3) {
            camFollow = false;
            camRevealAt = 0;
            camRevealed = false;
            arrangeCanvas(prevCam, { tx: 0, ty: 0, scale: 1 }, W, H);
            setCamera(0, 0, 1, false, 220);
            return;
          }
          const fl = firstLastGeo();
          const first = fl.first;
          const center = lineCenter();
          camOpened = false;
          camRevealed = false;
          camRevealAt = 0;
          camFollow = true;
          const firstTarget = first
            ? { tx: center.x - first.x * Z, ty: center.y - first.y * Z }
            : { tx: center.x - box.cx * Z, ty: center.y - box.cy * Z };
          if (camShot === "crane") firstTarget.tx = center.x * (1 - Z);
          if (camShot === "dolly" && fl.first && fl.last) {
            const from = { tx: center.x - fl.first.x * Z, ty: center.y - fl.first.y * Z };
            const to = { tx: center.x - fl.last.x * Z, ty: center.y - fl.last.y * Z };
            setCamera(from.tx, from.ty, Z, true);
            requestAnimationFrame(() => setCamera(to.tx, to.ty, Z, false, Math.max(1200, (lineDur || 2) * 1000 * 0.82)));
          } else {
            // Original camFollowStart cuts the first framing into place.
            setCamera(firstTarget.tx, firstTarget.ty, Z, true);
          }
          const finalCam =
            camShot === "dolly" && fl.last
              ? { tx: center.x - fl.last.x * Z, ty: center.y - fl.last.y * Z, scale: Z }
              : { ...firstTarget, scale: Z };
          arrangeCanvas(prevCam, finalCam, W, H);
          return;
        }
        if (mode === "stream") {
          camTravel = null;
          if (canvasLive.length) clearCanvas(0.25);
          pendingDive = null;
          if (lineEl) {
            if (linePhase === "wheel" && lineWheel) {
              lineEl.style.transformOrigin = `${lineWheel.cx.toFixed(1)}px ${lineWheel.cy.toFixed(1)}px`;
              lineEl.style.transition = "rotate 0.35s cubic-bezier(.33,0,.2,1)";
            } else {
              lineEl.style.transformOrigin = "";
              lineEl.style.transition = "";
              lineEl.style.rotate = "";
            }
          }
          const box = cameraBox();
          const fl = firstLastGeo();
          const aim = STREAM_AIM[linePhase] || [0.45, 0.45];
          const tx = linePhase === "wheel" && lineWheel
            ? W / 2 - lineWheel.cx
            : fl.first
              ? lineBox.x + lineBox.w * aim[0] - fl.first.x
              : lineBox.x + lineBox.w * aim[0] - (box ? box.cx : 0);
          const ty = linePhase === "wheel" && lineWheel
            ? H * 0.55 - lineWheel.cy
            : fl.first
              ? lineBox.y + lineBox.h * aim[1] - fl.first.y
              : lineBox.y + lineBox.h * aim[1] - (box ? box.cy : 0);
          camFollow = true;
          const fresh = !streamLive.length && Math.abs(camBase.tx) < 1 && Math.abs(camBase.ty) < 1 && Math.abs(camBase.scale - 1) < 0.01;
          setCamera(tx, ty, 1, fresh, fresh ? 1 : 420);
          clearTimeout(streamEnsureTimer);
          streamEnsureTimer = setTimeout(ensureCurrentVisible, 260);
          clearTimeout(streamPruneTimer);
          streamPruneTimer = setTimeout(pruneStream, 700);
          return;
        }
        if (mode === "subtle" || mode === "vertical") {
          camFollow = false;
          setCamera(0, 0, 1, true);
          camEnter(W, H);
          return;
        }
        camFollow = false;
        setCamera(0, 0, 1, true);
      }

      function counterOfText(text, cs, width, height) {
        const fs = parseFloat(cs.fontSize) || 48;
        const k = Math.min(3, 140 / Math.max(1, height));
        const cw = Math.ceil(width * k) + 8;
        const ch = Math.ceil(height * k) + 8;
        const cv = document.createElement("canvas");
        cv.width = Math.max(2, cw);
        cv.height = Math.max(2, ch);
        const x = cv.getContext("2d", { willReadFrequently: true });
        if (!x) return null;
        x.font = `${cs.fontStyle} ${cs.fontWeight} ${fs * k}px ${cs.fontFamily}`;
        const m = x.measureText(text);
        const ascent = m.fontBoundingBoxAscent || fs * k * 0.8;
        x.fillStyle = "#000";
        x.textBaseline = "alphabetic";
        x.fillText(text, 4, 4 + ascent);
        const data = x.getImageData(0, 0, cv.width, cv.height).data;
        const N = cv.width * cv.height;
        const lab = new Int32Array(N);
        for (let i = 0; i < N; i++) lab[i] = data[i * 4 + 3] > 110 ? -1 : 0;
        const fill = (s0, id) => {
          const st = [s0];
          lab[s0] = id;
          let n = 0;
          let sx = 0;
          let sy = 0;
          let x0 = 1e9;
          let y0 = 1e9;
          let x1 = -1;
          let y1 = -1;
          while (st.length) {
            const p = st.pop();
            const px = p % cv.width;
            const py = (p / cv.width) | 0;
            n++;
            sx += px;
            sy += py;
            if (px < x0) x0 = px;
            if (px > x1) x1 = px;
            if (py < y0) y0 = py;
            if (py > y1) y1 = py;
            for (const q of [
              px > 0 ? p - 1 : -1,
              px < cv.width - 1 ? p + 1 : -1,
              py > 0 ? p - cv.width : -1,
              py < cv.height - 1 ? p + cv.width : -1,
            ]) {
              if (q >= 0 && lab[q] === 0) {
                lab[q] = id;
                st.push(q);
              }
            }
          }
          return { n, sx, sy, bw: x1 - x0 + 1, bh: y1 - y0 + 1 };
        };
        fill(0, 1);
        let best = null;
        let id = 2;
        for (let i = 0; i < N; i++) {
          if (lab[i] === 0) {
            const r = fill(i, id++);
            if (r.n > 40 && (!best || r.n > best.n)) best = r;
          }
        }
        if (!best) return null;
        const round = best.n / (best.bw * best.bh);
        const aspect = Math.min(best.bw, best.bh) / Math.max(best.bw, best.bh);
        if (round < 0.6 || aspect < 0.45) return null;
        return {
          fx: (best.sx / best.n - 4) / k / Math.max(1, width),
          fy: (best.sy / best.n - 4) / k / Math.max(1, height),
          r: (Math.min(best.bw, best.bh) * 0.45) / k,
        };
      }

      function diveCandidate(recs) {
        const stageRect = stage.getBoundingClientRect();
        const cands = recs
          .filter((u) => !u.deco && u.on && u.geo && u.el && u.el.style.visibility !== "hidden" && Math.abs(u.geo.r || 0) < 8)
          .sort((a, b) => b.geo.fs - a.geo.fs)
          .slice(0, 4);
        for (const u of cands) {
          const text = (u.el.textContent || "").trim();
          if (!text || text.length > 16 || !/[OoAaRrPpBbDdQqegG04689@&]/.test(text)) continue;
          const el = u.el;
          const rect = el.getBoundingClientRect();
          if (!rect.width || !rect.height) continue;
          if (rect.right < stageRect.left || rect.left > stageRect.right || rect.bottom < stageRect.top || rect.top > stageRect.bottom) continue;
          const cs = getComputedStyle(el);
          const measured = (() => {
            const cv = document.createElement("canvas").getContext("2d");
            if (!cv) return rect.width;
            cv.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
            return cv.measureText(text).width || rect.width;
          })();
          const co = counterOfText(text, cs, measured, rect.height);
          if (!co) continue;
          const ratio = rect.width / Math.max(1, measured);
          const cx = rect.left - stageRect.left + co.fx * rect.width;
          const cy = rect.top - stageRect.top + co.fy * rect.height;
          if (cx < 0 || cy < 0 || cx > stageRect.width || cy > stageRect.height) continue;
          const r0 = Math.max(2, co.r * ratio);
          const far = Math.max(
            Math.hypot(cx, cy),
            Math.hypot(stageRect.width - cx, cy),
            Math.hypot(cx, stageRect.height - cy),
            Math.hypot(stageRect.width - cx, stageRect.height - cy)
          );
          const Z = Math.min(140, (far / r0) * 2.2);
          if (Z < 4) continue;
          return { cx, cy, r0, Z, el, far };
        }
        return null;
      }

      function maybeDive(outgoing, recs, line, prev, index) {
        if (!outgoing || !recs.length || lineCamMode !== "follow" || !camOn()) return null;
        if (s.lowPower || reduced || !unitAreOn(recs)) return null;
        // Original retire() runs before idx advances and tests the outgoing line.
        const out = prev;
        const before = lyrics && lyrics.synced ? lyrics.synced[index - 2] : null;
        if (!out) return null;
        const prevSecKey = before && before.sec ? `${before.sec.type}${before.sec.num}` : "";
        const secKey = out.sec ? `${out.sec.type}${out.sec.num}` : "";
        const newSec = !!before && prevSecKey !== secKey;
        const intoBig = !!out.sec && (out.sec.type === "chorus" || out.sec.type === "bridge");
        const breath = !!before && (Number(out.t_ms) || 0) - (Number(before.t_ms) || 0) >= 2600;
        if (!(newSec && intoBig) && !(breath && !out.sec)) return null;
        if ((Number(out.t_ms) || 0) - lastDiveAt < 45000) return null;
        if (CoreRef.hashStr(String(out.text || "") + "|dive" + (index - 1)) % 100 >= 60) return null;
        return diveCandidate(recs);
      }

      function unitAreOn(recs) {
        return recs.some((u) => u.on && !u.deco);
      }

      function runDive(outgoing, recs, dive) {
        const dur = 1000;
        const E = Math.min(6, dive.Z);
        try {
          outgoing.style.zIndex = "4";
          outgoing.style.transformOrigin = `${((dive.cx - camBase.tx) / camZ).toFixed(1)}px ${((dive.cy - camBase.ty) / camZ).toFixed(1)}px`;
          outgoing.animate([{ transform: "scale(1)" }, { transform: `scale(${E.toFixed(2)})` }], {
            duration: dur,
            easing: "cubic-bezier(.4,0,.2,1)",
            fill: "forwards",
          });
          for (const u of recs) {
            if (u.el === dive.el) continue;
            u.el.animate(
              [
                { opacity: 1 },
                { opacity: 1, offset: 0.3 },
                { opacity: 0, offset: 0.68 },
                { opacity: 0 },
              ],
              { duration: dur, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" }
            );
          }
          dive.el.animate([{ scale: 1 }, { scale: Math.min(24, dive.Z / E) }], {
            duration: dur,
            easing: "cubic-bezier(.4,0,.2,1)",
            fill: "forwards",
          });
        } catch {}
        setTimeout(() => outgoing.remove(), dur + 80);
      }

      function ensureCurrentVisible() {
        if (die() || !lineEl || !units.length || !camOn()) return;
        const sr = stage.getBoundingClientRect();
        if (!sr.width) return;
        const active =
          lineEl.querySelector(".lc-w.is-hot") ||
          lineEl.querySelector(".lc-w.is-on") ||
          (units[0] && units[0].el);
        if (!active) return;
        camEnsureCalls++;
        const r = active.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const mode = lineCamMode;
        if (!camFollow || (mode !== "follow" && mode !== "stream")) return;
        const unit = units.find((u) => u.el === active || u.el.contains(active));
        const geo = geoOf(unit);
        camEnsureInfo = { w: String(active.textContent || "").slice(0, 16), x: Math.round(r.left), y: Math.round(r.top) };
        const aim = mode === "stream" ? STREAM_AIM[linePhase] || [0.45, 0.45] : null;
        const center = aim ? { x: sr.width * aim[0], y: sr.height * aim[1] } : lineCenter();
        const wc = { x: r.left + r.width / 2 - sr.left, y: r.top + r.height / 2 - sr.top };
        const fits = r.width < sr.width * 0.92 && r.height < sr.height * 0.92;
        const m = Math.min(sr.width, sr.height) * 0.035;
        const outside = fits
          ? r.left < sr.left + m || r.right > sr.right - m || r.top < sr.top + m || r.bottom > sr.bottom - m
          : wc.x < sr.width * 0.14 || wc.x > sr.width * 0.86 || wc.y < sr.height * 0.14 || wc.y > sr.height * 0.86;
        if (!outside) return;
        camEnsureFixes++;
        const cr = cameraEl.getBoundingClientRect();
        let tx;
        let ty;
        if (geo && !(lineEl.style.rotate && mode === "stream")) {
          tx = center.x - camZ * geo.x;
          ty = center.y - camZ * geo.y;
        } else {
          tx = cr.left - sr.left + (center.x - wc.x);
          ty = cr.top - sr.top + (center.y - wc.y);
        }
        const jump = Math.abs(tx - camBase.tx) > sr.width * 0.45 || Math.abs(ty - camBase.ty) > sr.height * 0.45;
        camEnsureInfo = {
          ...camEnsureInfo,
          w2: W2,
          h2: H2,
          crLeft: Math.round(cr.left),
          crTop: Math.round(cr.top),
          srLeft: Math.round(sr.left),
          rw: Math.round(r.width),
          rh: Math.round(r.height),
          far: true,
          tx: Math.round(tx),
          ty: Math.round(ty),
        };
        if (jump) setCamera(tx, ty, camZ, true);
        else setCamera(tx, ty, camZ, false, 180);
      }

      function applyDiveReveal() {
        if (!pendingDive || !lineEl) {
          pendingDive = null;
          return;
        }
        const d = pendingDive;
        pendingDive = null;
        const lx = (d.cx - camBase.tx) / camZ;
        const ly = (d.cy - camBase.ty) / camZ;
        const r0 = Math.max(1, d.r0 / camZ);
        const far = Math.max(1, d.far / camZ);
        const target = lineEl;
        try {
          target.style.clipPath = `circle(${r0.toFixed(1)}px at ${lx.toFixed(1)}px ${ly.toFixed(1)}px)`;
          const a = target.animate(
            [
              { clipPath: `circle(${r0.toFixed(1)}px at ${lx.toFixed(1)}px ${ly.toFixed(1)}px)` },
              { clipPath: `circle(${far.toFixed(1)}px at ${lx.toFixed(1)}px ${ly.toFixed(1)}px)` },
            ],
            { duration: 1000, easing: "cubic-bezier(.4,0,.2,1)" }
          );
          a.onfinish = () => {
            target.style.clipPath = "";
          };
        } catch {
          target.style.clipPath = "";
        }
        setTimeout(() => {
          if (target) target.style.clipPath = "";
        }, 1300);
      }

      function entryLeadFor(el, fallback) {
        try {
          const cs = getComputedStyle(el);
          const ds = cs.transitionDuration.split(",").map(parseFloat);
          const dl = cs.transitionDelay.split(",").map(parseFloat);
          let d = 0;
          const n = Math.max(ds.length, dl.length);
          for (let i = 0; i < n; i++) d = Math.max(d, (ds[i] || 0) * 0.55 + (dl[i] || 0));
          return Math.max(0, Math.min(0.5, d));
        } catch {
          return fallback;
        }
      }

      function buildBreakLine(index, line) {
        const W = stage.clientWidth || window.innerWidth;
        const H = stage.clientHeight || window.innerHeight;
        const old = lineEl;
        const oldUnits = units;
        const oldBox = lineBox;
        const oldFast = lineFast;
        if (old) exitLine(old, lineTheme, W, H, oldFast, oldUnits, oldBox);
        clearStream(0.2);
        clearCanvas(0.2);
        CoreRef.resetStream?.();
        lineEl = document.createElement("div");
        lineEl.className = "lc-line lc-break-line";
        lineEl.dataset.lineIndex = `break-${index}`;
        lineEl.style.transformOrigin = `${W / 2}px ${H / 2}px`;
        lineBox = { x: 0, y: 0, w: W, h: H };
        units = [];
        wordSpans = [];
        lastHot = null;
        lineText = "";
        lineTheme = "fade";
        lineChorus = false;
        const breakFast = CoreRef.fastFactor(0, s.mood !== false, mood.bpm, mood.now);
        lineFast = breakFast;
        currentSec = null;
        lineCamMode = "off";
        camFollow = false;
        camRevealAt = 0;
        camRevealed = false;
        const title = (track && track.title) || "♪";
        const artist = (track && track.artist) || "";
        const addUnit = (text, font, fs, x, y, mods, op) => {
          const el = document.createElement("div");
          el.className = ["lc-unit", `lc-${font}`, "lc-theme-fade", ...mods.map((m) => `lc-${m}`)].join(" ");
          el.textContent = text;
          el.style.left = `${x}px`;
          el.style.top = `${y}px`;
          el.style.fontSize = `${fs}px`;
          if (breakFast < 1) {
            el.style.transitionDuration = `${(0.7 * breakFast).toFixed(2)}s`;
            el.style.transitionDelay = "0s";
            el.style.animationDuration = `${(0.45 * breakFast).toFixed(2)}s`;
          } else if (breakFast > 1.02) {
            el.style.transitionDuration = `${(0.9 * breakFast).toFixed(2)}s`;
          }
          const final = "translate(-50%, -50%) rotate(0deg) scale(1)";
          const start = `translate(0px, ${(H * 0.03).toFixed(1)}px) translate(-50%, -50%) rotate(0deg) scale(1.04)`;
          el.style.transform = start;
          el.style.opacity = "0";
          lineEl.appendChild(el);
          units.push({
            el,
            at: -1e9,
            final,
            start,
            theme: "fade",
            op,
            on: false,
            lead: 0,
            key: "",
            geo: { x, y, r: 0, fs },
          });
        };
        const m = measureText(title, "f-serif");
        const fs = Math.min((100 * W * 0.5) / Math.max(1, m.w), H * 0.16);
        const th = (m.h * fs) / 100;
        addUnit(title, "f-serif", fs, W / 2, H * 0.48, ["ghost"], 0.7);
        if (artist) {
          const am = measureText(artist, "f-mono");
          const afs = Math.min(H * 0.03, (100 * W * 0.4) / Math.max(1, am.w));
          addUnit(artist, "f-mono", afs, W / 2, H * 0.48 + th / 2 + afs * 1.6, [], 0.6);
        }
        cameraEl.appendChild(lineEl);
        void lineEl.offsetWidth;
        lineIndex = index;
        camFollow = false;
        camTravel = null;
        setCamera(0, 0, 1, true);
        cameraEl.style.transform = "translate(0px, 0px) scale(1)";
      }

      function buildLine(index) {
        const titleLine = index === -1;
        if (titleLine) {
          if (!track || !track.title) return;
        } else if (!lyrics || !lyrics.synced || !lyrics.synced.length) return;
        buildCount++;
        lastBuildAt = performance.now();
        const line = titleLine
          ? { t_ms: -1e9, text: track.title, sec: null, rep: 0, words: null }
          : lyrics.synced[index];
        if (!line) return;
        lastBuildInfo = { index, t: Number(line.t_ms), text: String(line.text || "").slice(0, 24), titleLine };
        const next = titleLine ? null : lyrics.synced[index + 1];
        const prev = titleLine ? null : lyrics.synced[index - 1];
        // If this index is already on stage, a resize/HMR/refresh rebuilt the
        // same line. Drop those copies instead of letting them stack.
        const key = String(index);
        for (const old of [...document.querySelectorAll(`.lc-line[data-line-index="${key}"]`)]) {
          if (old === lineEl) {
            old.remove();
            lineEl = null;
            units = [];
            wordSpans = [];
            lastHot = null;
          } else {
            old.remove();
          }
        }
        const text = line.text || "";
        const lineStart = Number(line.t_ms) || 0;
        lineText = text;
        lineRep = line.rep || 0;
        lineChorus = !!line.chorus;
        const gapBefore =
          index === 0 || !prev || !prev.text || lineStart - Number(prev.t_ms || 0) > 3200;
        const gapAfter = !next || !next.text || Number(next.t_ms || 0) - lineStart > 4500;
        let blockStart = index;
        while (
          blockStart > 0 &&
          lyrics.synced[blockStart - 1] &&
          lyrics.synced[blockStart - 1].text &&
          Number(lyrics.synced[blockStart].t_ms || 0) -
            Number(lyrics.synced[blockStart - 1].t_ms || 0) <=
            3200
        ) {
          blockStart--;
        }
        if (!text) {
          buildBreakLine(index, line);
          return;
        }
        const W = stage.clientWidth || window.innerWidth;
        const H = stage.clientHeight || window.innerHeight;
        const prevCamMode = lineCamMode;
        currentSec = s.choreo !== false ? line.sec || null : null;
        if (s.choreo !== false) applySectionChange(line.sec);
        else if (lastSecKey) {
          lastSecKey = "";
          setAccent();
        }
        const wantedCam = camModeNow(titleLine ? null : s.choreo === false && line ? { ...line, sec: null } : line);
        lineCamMode = titleLine && wantedCam === "stream" ? "off" : wantedCam;
        if (lineCamMode !== "follow") pendingDive = null;
        const streamRun =
          lineCamMode === "stream" && prevCamMode === "stream" && !!prev;
        if (!streamRun) CoreRef.resetStream?.();
        const composed = CoreRef.composeLine(text, {
          W,
          H,
          measure: measureText,
          layout: s.layout === "auto" ? "auto" : s.layout,
          theme: s.transition,
          title: (track && track.title) || "",
          stream: !titleLine && lineCamMode === "stream",
          index,
          nextSec: next && next.sec ? next.sec : null,
          chaos: (() => {
            const base = Math.max(0, Math.min(1, numSetting(s.chaos, 35) / 100));
            return s.mood === false ? base : Math.min(1, base * (0.45 + (Number(mood.intensity) || 0.5) * 1.1));
          })(),
          repetition: line.rep || 0,
          chorus: !!line.chorus,
          lastTheme: lastPickedTheme,
          mood: s.mood === false ? null : mood.now,
          adlibOnly: !!line.adlibOnly,
          sec: s.choreo !== false ? line.sec || null : null,
          region: s.choreo !== false,
          prevLayout: lastLayout,
          fontBias: fontBiasNow(line),
          dur: next ? Math.max(0, (Number(next.t_ms) - lineStart) / 1000) : 3,
          first: titleLine ? true : gapBefore && !gapAfter,
          last: titleLine ? false : gapAfter && !gapBefore,
          splitWords: titleLine,
          k: index - blockStart,
          lowPower: s.lowPower,
        });
        linePhase = composed.phase || null;
        lineWheel = composed.wheel || null;
        camOpened = false;
        const tokens = composed.words || CoreRef.tokenize(text);
        const times = CoreRef.wordTimesForLine(line, next, tokens);
        if (line.adlibOnly) {
          for (const u of composed.units) {
            if (u.deco) continue;
            u.fs *= 0.6;
            u.font = "f-serif";
            u.mods = "";
          }
        }
        const outgoingBox = lineBox;
        const outgoingFast = lineFast;
        const theme =
          RTL.test(text) && (composed.theme === "cascade" || composed.theme === "wave") ? "fade" : composed.theme || "fade";
        if (!CoreRef.transitions.includes(s.transition)) lastPickedTheme = theme;
        lastLayout = composed.layout;
        const lineOut = Math.max(0, (next ? Number(next.t_ms) - lineStart : 3000) / 1000);
        const fast = CoreRef.fastFactor(lineOut, s.mood !== false, mood.bpm, mood.now);
        lineDur = lineOut || 3;
        const region = composed.region || { x: 0, y: 0, w: 1, h: 1 };
        lineBox = {
          x: Number(region.x || 0) * W,
          y: Number(region.y || 0) * H,
          w: Number(region.w || 1) * W,
          h: Number(region.h || 1) * H,
        };
        camShot = lineCamMode === "follow" ? pickShot(composed.layout, composed.units, lineBox.w, lineBox.h, lineBox.y) : "follow";
        const THEME_MS = {
          slam: 850, drop: 900, zoom: 700, spin: 1000, fade: 1400, wipe: 550, rise: 700, pop: 550,
          collide: 1000, gravity: 950, flip: 800, swing: 800, stretch: 600, squash: 500, rubber: 900,
          skew: 750, fly: 1000, orbit: 1100, split: 600, iris: 700, cascade: 700, wave: 700,
        };
        const unitLead = Math.min(0.5, ((THEME_MS[theme] || 700) * 0.55) / 1000);
        const prevWords = String((prev && prev.text) || "")
          .toLowerCase()
          .replace(/[^\p{L}\p{N} ]/gu, "")
          .split(/\s+/)
          .filter(Boolean);
        const newWords = tokens.map((w) =>
          String(w || "")
            .toLowerCase()
            .replace(/[^\p{L}\p{N}' ]/gu, "")
        );
        const carryBlocked =
          !!prev &&
          !!prev.text &&
          newWords.length > 0 &&
          newWords.filter((w) => prevWords.includes(w)).length / newWords.length > 0.6;

        const oldRecs = units;
        const oldWordSpans = wordSpans;
        const outgoing = lineEl;
        // A line that leaves early must not hide words it never reached; reveal them first.
        if (outgoing) {
          for (const r of oldRecs) {
            if (r.on) continue;
            r.on = true;
            r.el.classList.add("is-in");
            r.el.style.transform = r.final;
            r.el.style.opacity = String(r.op);
            if (r.theme === "wipe" || r.theme === "rise" || r.theme === "split") {
              r.el.style.clipPath = "inset(-40% -12% -40% -12%)";
            } else if (r.theme === "iris") {
              r.el.style.clipPath = "circle(110% at 50% 50%)";
            }
          }
          for (const w of oldWordSpans) {
            w.el.classList.add("is-on");
          }
        }
        camTravel = null;
        if (lineCamMode === "stream") {
          if (streamRun) {
            hopStream(outgoing);
          } else {
            if (streamLive.length) clearStream(0.35);
            if (outgoing) exitLine(outgoing, lineTheme, W, H, outgoingFast, oldRecs, outgoingBox);
          }
        } else {
          if (streamLive.length) clearStream(0.35);
          const prevSecKey = prev && prev.sec ? `${prev.sec.type}${prev.sec.num}` : "";
          const secKey = line.sec ? `${line.sec.type}${line.sec.num}` : "";
          const canvasOk =
            lineCamMode === "follow" &&
            !!outgoing &&
            prevCamMode === "follow" &&
            !!prev &&
            !!prev.text &&
            lineStart - Number(prev.t_ms || 0) <= 4200 &&
            prevSecKey === secKey &&
            !s.lowPower &&
            !reduced;
          canvasTrace.push({
            index,
            mode: lineCamMode,
            prevMode: prevCamMode,
            out: !!outgoing,
            gapBefore,
            sec: prevSecKey + "/" + secKey,
            last: canvasLastIdx,
            limit: canvasLimit,
            live: canvasLive.length,
            ok: canvasOk,
          });
          if (canvasTrace.length > 20) canvasTrace.shift();
          let kept = false;
          if (lineCamMode === "follow") {
            if (canvasOk && canvasLastIdx === index - 1 && canvasLive.length < canvasLimit) {
              const dirs = [[1, 0], [0, 1], [-1, 0], [0.8, 0.8], [-0.8, 0.8], [0.8, -0.8], [0, -1]];
              const h = CoreRef.hashStr((text || "") + "|dir" + index);
              let d = dirs[h % dirs.length];
              if (canvasDir && d[0] === -canvasDir[0] && d[1] === -canvasDir[1]) d = dirs[(h + 1) % dirs.length];
              canvasDir = d;
              parkCanvas(outgoing);
              kept = true;
            } else {
              if (canvasLive.length) clearCanvas(0.35);
              const limitText = (prev && prev.text) || text || "";
              canvasLimit = 2 + (CoreRef.hashStr(limitText + "|cv") % 4);
            }
            canvasLastIdx = index;
          } else {
            if (canvasLive.length) clearCanvas(0.35);
            canvasLastIdx = -9;
          }
          let dove = false;
          if (!kept && outgoing && lineCamMode === "follow") {
            const dive = maybeDive(outgoing, oldRecs, line, prev, index);
            if (dive) {
              pendingDive = dive;
              runDive(outgoing, oldRecs, dive);
              lastDiveAt = prev ? Number(prev.t_ms) || 0 : 0;
              dove = true;
            }
          }
          if (!kept && !dove && outgoing) {
            exitLine(outgoing, lineTheme, W, H, outgoingFast, oldRecs, outgoingBox);
          }
        }
        lineTheme = theme;
        lineEl = document.createElement("div");
        lineEl.className = "lc-line";
        lineEl.dataset.lineIndex = String(index);
        lineEl.style.transformOrigin = `${(lineBox.x + lineBox.w / 2).toFixed(1)}px ${(lineBox.y + lineBox.h / 2).toFixed(1)}px`;
        units = [];
        wordSpans = [];
        lastHot = null;
        lineStartAt = times.length ? times[0] : lineStart;
        lineStartMs = lineStart;
        camRevealAt = 0;
        camRevealed = false;
        lineFlashed = false;

        let unitIndex = 0;
        for (const u of composed.units) {
          const unitEl = document.createElement("div");
          const mods = (u.mods || "").trim().split(/\s+/).filter(Boolean);
          unitEl.className = ["lc-unit", `lc-${u.font || "f-cond"}`, `lc-theme-${theme}`, ...mods.map((m) => `lc-${m}`)].join(" ");
          if (theme === "cascade") unitEl.classList.add("lc-cascade");
          if (theme === "wave") unitEl.classList.add("lc-wave");
          if (!u.deco && RTL.test(text)) unitEl.dir = "rtl";
          unitEl.style.left = `${u.x}px`;
          unitEl.style.top = `${u.y}px`;
          unitEl.style.fontSize = `${u.fs}px`;
          if (fast < 1) {
            unitEl.style.transitionDuration = `${(0.7 * fast).toFixed(2)}s`;
            unitEl.style.transitionDelay = "0s";
            unitEl.style.animationDuration = `${(0.45 * fast).toFixed(2)}s`;
          } else if (fast > 1.02) {
            unitEl.style.transitionDuration = `${(0.9 * fast).toFixed(2)}s`;
          }
          // The original runs theme geometry inside inScreen(scene), i.e. in the
          // section region's coordinate space. Convert the absolute unit, then
          // convert the returned start point back to stage coordinates.
          const localU = Object.assign({}, u, { x: u.x - lineBox.x, y: u.y - lineBox.y });
          const from = CoreRef.transitionIn(theme, localU, unitIndex++, lineBox.w, lineBox.h);
          from.x += lineBox.x;
          from.y += lineBox.y;
          const pre = from.ex ? "perspective(1600px) " : "";
          const post = from.ex ? ` ${from.ex}` : "";
          const final = `${pre}translate(-50%, -50%) rotate(${u.r || 0}deg) scale(1)${from.id ? ` ${from.id}` : ""}`;
          let start = `${pre}translate(${from.x - u.x}px, ${from.y - u.y}px) translate(-50%, -50%) rotate(${
            from.r || 0
          }deg) scale(${from.s})${post}`;
          unitEl.style.transform = start;
          unitEl.style.opacity = "0";
          if (theme === "wipe") unitEl.style.clipPath = "inset(0 100% 0 0)";
          if (theme === "rise") unitEl.style.clipPath = "inset(100% 0 0 0)";
          if (theme === "split") unitEl.style.clipPath = "inset(0 50% 0 50%)";
          if (theme === "iris") unitEl.style.clipPath = "circle(0% at 50% 50%)";
          if (theme === "wipe" || theme === "rise" || theme === "split" || theme === "iris") {
            unitEl.addEventListener("transitionend", (ev) => {
              if (ev.propertyName === "clip-path" && unitEl.classList.contains("is-in")) unitEl.style.clipPath = "none";
            });
          }
          let at = u.deco ? lineStart : Math.min(...u.ids.map((i) => times[i] ?? lineStart));
          const op = u.op == null ? 1 : u.op;

          if (!u.deco && s.carry && !carryBlocked && !from.ex && prevCamMode !== "follow" && prevCamMode !== "stream") {
            const key = u.ids
              .map((i) => tokens[i] || "")
              .join(" ")
              .toLowerCase()
              .replace(/[^\p{L}\p{N}' ]/gu, "");
            const old = oldRecs.find((r) => r.key === key && r.on && !r.used);
            if (old) {
              old.used = true;
              old.el.style.visibility = "hidden";
              const scale = old.geo.fs / u.fs;
              start = `${pre}translate(${old.geo.x - u.x}px, ${old.geo.y - u.y}px) translate(-50%, -50%) rotate(${
                old.geo.r || 0
              }deg) scale(${scale})${post}`;
              unitEl.style.transform = start;
              unitEl.style.opacity = "1";
              unitEl.style.clipPath = "none";
              unitEl.classList.remove(`lc-theme-${theme}`);
              unitEl.classList.add("lc-carry", "lc-carried");
              at = lineStartAt;
            }
          }

          if (u.deco) {
            if (mods.includes("mirror")) {
              const sp = document.createElement("span");
              sp.className = "lc-mirror-text";
              sp.textContent = u.text;
              unitEl.appendChild(sp);
            } else {
              unitEl.textContent = u.text;
            }
          } else {
            const letters = theme === "cascade" || theme === "wave";
            u.ids.forEach((id, j) => {
              const span = document.createElement("span");
              span.className = "lc-w";
              const word = tokens[id] || "";
              if (letters) {
                let li = 0;
                for (const ch of Array.from(word)) {
                  const l = document.createElement("span");
                  l.className = "lc-l";
                  l.textContent = ch;
                  l.style.setProperty("--i", String(li++ % 14));
                  span.appendChild(l);
                }
              } else {
                span.textContent = word;
              }
              const wAt = times[id] ?? lineStart;
              span.dataset.at = String(wAt);
              span.dataset.word = word;
              unitEl.appendChild(span);
              if (j < u.ids.length - 1) unitEl.appendChild(document.createTextNode(CJKTest(tokens[id]) ? "" : " "));
              wordSpans.push({ el: span, at: wAt, word });
            });
          }
          lineEl.appendChild(unitEl);
          const key = u.deco
            ? ""
            : u.ids
                .map((i) => tokens[i] || "")
                .join(" ")
                .toLowerCase()
                .replace(/[^\p{L}\p{N}' ]/gu, "");
          units.push({
            el: unitEl,
            at,
            final,
            start,
            theme,
            op,
            on: false,
            lead: unitLead,
            key,
            collide: theme === "collide" && !u.deco && !unitEl.classList.contains("lc-carried"),
            geo: { x: u.x, y: u.y, r: u.r || 0, fs: u.fs, theta: u.theta },
          });
        }
        if (theme === "collide" && !reduced) {
          // Original collide entrance: pair neighbours, fly in from outside the
          // section, hit just past the midpoint, overshoot, then settle.
          const C = units.filter((r) => r.collide);
          const dur = Math.round(1000 * Math.max(0.45, fast));
          C.forEach((r, k) => {
            const mate = C[k ^ 1] || null;
            const g0 = r.geo;
            const mid = mate ? { x: (g0.x + mate.geo.x) / 2, y: (g0.y + mate.geo.y) / 2 } : { x: lineBox.x + lineBox.w / 2, y: g0.y };
            const dir = Math.sign(g0.x - mid.x) || (k % 2 ? 1 : -1);
            const atPoint = (x, y, rot, scale, extra) =>
              `translate(${(x - g0.x).toFixed(1)}px, ${(y - g0.y).toFixed(1)}px) translate(-50%, -50%) rotate(${rot}deg) scale(${scale})${extra ? ` ${extra}` : ""}`;
            const st = atPoint(mid.x + dir * lineBox.w * 0.75, mid.y + (g0.y - mid.y) * 0.3, g0.r, 1, "scale(1,1)");
            const hit = atPoint(mid.x + dir * lineBox.w * 0.012, mid.y, g0.r, 0.55, "scale(.6,1.35)");
            const over = atPoint(g0.x, g0.y, g0.r, 1.16, "scale(1.12,.9)");
            const fin = atPoint(g0.x, g0.y, g0.r, 1, "scale(1,1)");
            r.kf = [
              { transform: st, offset: 0, easing: "cubic-bezier(.5,0,.9,.5)" },
              { transform: hit, offset: 0.42, easing: "cubic-bezier(.1,.8,.3,1)" },
              { transform: over, offset: 0.72, easing: "cubic-bezier(.3,0,.3,1)" },
              { transform: fin, offset: 1 },
            ];
            r.kfDur = dur;
            r.final = fin;
            r.at = lineStart;
            r.impact = { x: mid.x, y: mid.y, at: dur * 0.42 };
            r.el.classList.add("lc-carried");
            r.el.style.transform = st;
          });
        }
        cameraEl.appendChild(lineEl);
        // Original build() forces a layout read here (`g.offsetWidth`) so the
        // initial transform/clip/opacity are committed before units receive
        // `.on`; without it entrance transitions can be skipped on line start.
        void lineEl.offsetWidth;
        for (const u of units) {
          u.lead = u.kf ? Math.min(0.5, (u.kfDur || 0) / 1000) : entryLeadFor(u.el, unitLead);
        }
        if (line.adlib) {
          const note = document.createElement("div");
          note.className = "lc-adlib";
          note.textContent = `(${line.adlib})`;
          const pts = units.filter((u) => !u.deco && u.geo).map((u) => u.geo);
          const corners = [
            [0.93, 0.1],
            [0.07, 0.1],
            [0.93, 0.9],
            [0.07, 0.9],
          ].filter(([cx, cy]) => !(cx < 0.5 && cy > 0.5 && s.showInfo));
          let best = corners[0] || [0.93, 0.1];
          let bd = -1;
          for (const [cx, cy] of corners) {
            const d = pts.length
              ? Math.min(...pts.map((g) => Math.hypot(g.x - cx * W, (g.y - cy * H) * 1.6)))
              : 0;
            if (d > bd) {
              bd = d;
              best = [cx, cy];
            }
          }
          const nfs = Math.max(14, Math.min(H * 0.035, ((W * 0.5) / Math.max(4, note.textContent.length)) * 1.6));
          note.style.left = `${best[0] * W}px`;
          note.style.top = `${best[1] * H}px`;
          note.style.right = "auto";
          note.style.bottom = "auto";
          note.style.fontSize = `${nfs}px`;
          note.style.transform = best[0] > 0.5 ? "translate(-100%, -50%)" : "translate(0, -50%)";
          note.style.textAlign = best[0] > 0.5 ? "right" : "left";
          note.style.opacity = "0";
          note.style.transition = "opacity 0.6s ease 0.3s";
          lineEl.appendChild(note);
          requestAnimationFrame(() => {
            note.style.opacity = "0.55";
          });
        }
        lineIndex = index;
        lineFast = fast;
        applyCamera(W, H);
        applyDiveReveal();
        requestAnimationFrame(ensureCurrentVisible);
        setTimeout(ensureCurrentVisible, 240);
        setTimeout(ensureCurrentVisible, 620);
        lineIndex = index;
      }

      function CJKTest(t) {
        return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(String(t || ""));
      }

      function applyWordFx(el, word, hold) {
        if (s.lowPower || reduced) return;
        const Rt = Math.max(0, Math.min(1, (Number(s.reactivity) || 0) / 100));
        if (Rt < 0.1) return;
        const kind = CoreRef.wordFxKind(word);
        const R = Math.max(0.2, numSetting(s.intensity, 55) / 100);
        const A = (kf, o) => {
          try {
            el.animate(kf, Object.assign({ easing: "cubic-bezier(.2,.8,.3,1)" }, o));
          } catch {
            /* animation support */
          }
        };
        if (!kind) {
          if (hold > 0.75) {
            A([{ scale: 1 }, { scale: 1 + Math.min(0.16, hold * 0.05) * Rt + 0.03 }], {
              duration: hold * 1000,
              easing: "cubic-bezier(.3,0,.3,1)",
              fill: "forwards",
            });
            return;
          }
          if (audio.mid > 0.72) {
            A([{ scale: 1 + (0.22 * Rt * (audio.mid - 0.6)) / 0.4 }, { scale: 1 }], { duration: 320 });
          }
          return;
        }
        switch (kind) {
          case "fall":
            A([{ translate: "0 -.7em", rotate: "-6deg" }, { translate: "0 .12em", rotate: "3deg", offset: 0.7 }, { translate: "0 0", rotate: "0deg" }], { duration: 700, easing: "cubic-bezier(.5,0,.5,1.4)" });
            return;
          case "rise":
            A([{ translate: "0 .6em", opacity: 0.3 }, { translate: "0 -.08em", opacity: 1, offset: 0.7 }, { translate: "0 0" }], { duration: 1100 });
            return;
          case "spin":
            A([{ rotate: "-360deg", scale: 0.6 }, { rotate: "0deg", scale: 1 }], { duration: 800 });
            return;
          case "shake":
            A([{ translate: "0 0" }, { translate: "-.05em .02em" }, { translate: ".05em -.02em" }, { translate: "-.04em 0" }, { translate: ".04em .02em" }, { translate: "0 0" }], { duration: 450, iterations: 2, easing: "linear" });
            return;
          case "boom":
            A([{ scale: 2.1, opacity: 0.2 }, { scale: 0.92, opacity: 1, offset: 0.55 }, { scale: 1 }], { duration: 650 });
            if (s.flashes !== false) {
              try {
                const r = el.getBoundingClientRect();
                const b = stage.getBoundingClientRect();
                impactFlash(r.left + r.width / 2 - b.left, r.top + r.height / 2 - b.top);
              } catch {}
            }
            return;
          case "small":
            A([{ scale: 1 }, { scale: 0.78, opacity: 0.75 }], { duration: 600, fill: "forwards" });
            return;
          case "big":
            A([{ scale: 1.55 }, { scale: 1 }], { duration: 700, easing: "cubic-bezier(.2,1.4,.4,1)" });
            return;
          case "fade":
            A([{ opacity: 1 }, { opacity: 0.35 }], { duration: Math.max(900, hold * 1000), fill: "forwards", easing: "ease-in" });
            return;
          case "stretch":
            A([{ scale: "1.7 1" }, { scale: "1 1" }], {
              duration: Math.max(700, hold * 900),
              easing: "cubic-bezier(.2,.9,.3,1)",
            });
            return;
          case "pulse":
            A([{ scale: 1 }, { scale: 1.18 }, { scale: 1 }, { scale: 1.12 }, { scale: 1 }], { duration: 900, easing: "ease-in-out" });
            return;
          default:
            return;
        }
      }

      function clearStage() {
        clearStream(0.25);
        clearCanvas(0.25);
        if (lineEl) {
          lineEl.remove();
          lineEl = null;
        }
        units = [];
        wordSpans = [];
        lineIndex = -2;
        lineFast = 1;
        lineBox = null;
        camFollow = false;
        camRevealAt = 0;
        camRevealed = false;
      }

      let lastSweepAt = 0;

      function sweepDuplicateLines(now) {
        if (now - lastSweepAt < 1200) return;
        lastSweepAt = now;
        const current = lineEl && lineEl.dataset ? lineEl.dataset.lineIndex : null;
        const seen = new Set();
        for (const el of root.querySelectorAll(".lc-line")) {
          const k = el.dataset ? el.dataset.lineIndex : "";
          if (!k) continue;
          if (k === current) {
            if (el !== lineEl) el.remove();
            continue;
          }
          if (seen.has(k)) el.remove();
          else seen.add(k);
        }
      }

      function updateFrame(now) {
        if (die()) return;
        sweepDuplicateLines(now);
        const pos = clock.position(now);
        const jumpedForward = pos - lastPos > 2500;
        // LyricsClock snaps a rewind after two persistent backward samples
        // (delta > 1 s each), so a 1.5–4 s seek can arrive as a 1.5–4 s jump
        // here. Keep the threshold below that snap range so the renderer also
        // resets autosync and allows stepping back to the previous line.
        const jumpedBack = pos - lastPos < -1500;
        const jumped = jumpedForward || jumpedBack;
        if (jumped) resetAutoSync();
        lastPos = pos;
        if (idleMode) {
          if (lineEl) clearStage();
          updateAudioVisuals(now);
          renderHud();
          renderDebugHud(now);
          return;
        }
        if (lyrics && lyrics.synced && lyrics.synced.length) {
          // Start the next line's entrance a little early so words land on
          // time, but not so early that the old line is gone and the stage
          // sits empty before the new line is sung.
          const lead = 0.18;
          let idx = -1;
          for (let k = 0; k < lyrics.synced.length; k++) {
            const L = lyrics.synced[k];
            const prev = lyrics.synced[k - 1];
            const gap = k === 0 || !prev || !prev.text || L.t_ms - prev.t_ms > lead * 2500;
            if (L.t_ms <= pos + (gap ? lead * 1000 : 0)) idx = k;
            else break;
          }
          if (idx < lineIndex && lineIndex >= 0 && !jumped) {
            const cur = lyrics.synced[lineIndex];
            if (cur && pos > cur.t_ms - 800) idx = lineIndex;
          }
          if (idx !== lineIndex) {
            try {
              if (idx >= 0) buildLine(idx);
              else if (track && track.title) buildLine(-1);
              else clearStage();
            } catch (e) {
              lastBuildError = String(e);
              clearStage();
            }
          }
          lastTickInfo = { pos: Math.round(pos), idx, lineIndex, len: lyrics.synced.length, first: Number(lyrics.synced[0] && lyrics.synced[0].t_ms) };
        } else if (track && track.title) {
          if (lineIndex !== -1) buildLine(-1);
        } else if (!track && lineEl) {
          clearStage();
        }
        for (const u of units) {
          if (!u.on && pos + (u.lead || 0) >= u.at) {
            u.on = true;
            u.el.classList.add("is-in");
            if (u.kf) {
              u.el.style.opacity = String(u.op);
              try {
                const a = u.el.animate(u.kf, { duration: u.kfDur, fill: "forwards" });
                a.onfinish = () => {
                  u.el.style.transform = u.final;
                  u.el.style.opacity = String(u.op);
                  try {
                    a.cancel();
                  } catch {}
                };
              } catch {
                u.el.style.transform = u.final;
                u.el.style.opacity = String(u.op);
              }
              if (u.impact && !lineFlashed) {
                lineFlashed = true;
                setTimeout(() => impactFlash(u.impact.x, u.impact.y), u.impact.at);
              }
            } else {
              u.el.style.transform = u.final;
              u.el.style.opacity = String(u.op);
              if (u.theme === "wipe" || u.theme === "rise" || u.theme === "split") {
                u.el.style.clipPath = "inset(-40% -12% -40% -12%)";
              } else if (u.theme === "iris") {
                u.el.style.clipPath = "circle(110% at 50% 50%)";
              }
            }
          }
        }
        let hot = null;
        let hotAt = -Infinity;
        let hotHold = 0;
        for (let wi = 0; wi < wordSpans.length; wi++) {
          const w = wordSpans[wi];
          const at = s.wordSync ? w.at : lineStartAt;
          const visible = pos + 0.12 >= at;
          const on = pos >= at;
          w.el.classList.toggle("is-on", visible);
          if (s.wordSync && on && at >= hotAt) {
            hot = w.el;
            hotAt = at;
          }
        }
        if (hot) {
          let nextAt = Infinity;
          for (const w of wordSpans) if (w.at > hotAt && w.at < nextAt) nextAt = w.at;
          hotHold = Number.isFinite(nextAt) ? Math.max(0, (nextAt - hotAt) / 1000) : 0;
        }
        for (const w of wordSpans) w.el.classList.toggle("is-hot", s.wordSync && w.el === hot);
        if (hot && hot !== lastHot) {
          lastHot = hot;
          applyWordFx(hot, hot.dataset.word || "", hotHold);
          camFollowWord(hot, hotHold);
          if (lineCamMode === "subtle" || lineCamMode === "vertical") camNudgeWord(hot);
          if (now - lastAimAt > 250) {
            lastAimAt = now;
            aimLight(hot);
          }
          requestAnimationFrame(ensureCurrentVisible);
        }
        if (lineEl && now - lastAimAt > 700) {
          lastAimAt = now;
          aimLight(hot);
        }
        if (hot && now - lastVisibilityAt > 120) {
          lastVisibilityAt = now;
          ensureCurrentVisible();
        }
        if (camFollow && camRevealAt && !camRevealed && pos >= camRevealAt) {
          camRevealed = true;
          setCamera(0, 0, 1, false, 900);
        }
        updateAudioVisuals(now);
        renderHud();
        renderDebugHud(now);
      }

      function loop(now) {
        if (die()) return;
        animation = requestAnimationFrame(loop);
        // Measure the browser's real frame cadence, not the capped render grid:
        // otherwise a 30 fps cap looks like permanent overload and degraded mode
        // could never clear.
        if (lastRaf) {
          const rafDelta = now - lastRaf;
          if (rafDelta > 0 && rafDelta < 200) frameAvg = frameAvg * 0.94 + rafDelta * 0.06;
        }
        lastRaf = now;
        const cap = s.fpsCap === 60 ? 60 : 30;
        const frameMs = 1000 / cap;
        if (now - lastFrame < frameMs) return;
        const drawDelta = now - lastFrame;
        lastFrame = now;
        if (drawDelta > 0 && drawDelta < 200) drawAvg = drawAvg * 0.94 + drawDelta * 0.06;
        if (s.autoReduce !== false && !root.classList.contains("lc-degraded") && frameAvg > 45) {
          root.classList.add("lc-degraded");
          root.classList.remove("lc-glow-on");
          degradedEl.hidden = false;
        }
        updateFrame(now);
      }

      async function resolveRomanLang(lines) {
        const text = lines.map((L) => (L && L.text) || "").join("\n");
        const direct = window.LyricsUtil
          ? window.LyricsUtil.romanizableLang(text, "")
          : "";
        if (direct) return direct;
        // Scriptless kanji-only Japanese: let local detection decide.
        try {
          const det = await ctx.native.lyricsDetect(text);
          const lang = det && String(det.lang || "").toLowerCase();
          if (lang === "ja" || lang === "ko") return lang;
        } catch {
          /* detection optional */
        }
        return "";
      }

      // Build the renderable `lyrics` from the fetched `nativeLyrics`, applying
      // the current romanization setting. Timings are line-based and unchanged;
      // native word timings are dropped when the text becomes romaji/romaja.
      async function applyLyrics(tk, my) {
        const base = nativeLyrics;
        if (!base || !base.synced || !base.synced.length) {
          lyrics = base ? { ...base } : null;
          return;
        }
        let lines = base.synced;
        if (!romanLang) {
          // Check the token before writing the shared language; a stale
          // detection from the previous track must not label the next one.
          const detected = await resolveRomanLang(lines);
          if (my !== lyricsToken || die()) return;
          romanLang = detected;
        }
        refreshRomUI();
        if (s.romanize && romanLang) {
          const trackKeyNow = window.LyricsUtil
            ? window.LyricsUtil.trackKey(tk)
            : `${tk.title}|${tk.artist}|${tk.album}|${tk.duration_ms || 0}`;
          const sourceTexts = lines.map((L) => (L && L.text) || "");
          const content = window.LyricsUtil && window.LyricsUtil.linesKey
            ? window.LyricsUtil.linesKey(sourceTexts)
            : String(sourceTexts.length);
          const cacheKey = `${trackKeyNow}|${romanLang}|${content}`;
          let rom = romanCache.get(cacheKey);
          if (rom && rom.length !== lines.length) {
            romanCache.delete(cacheKey);
            rom = null;
          }
          if (!rom) {
            try {
              rom = await ctx.native.lyricsRomanize(sourceTexts, romanLang);
            } catch {
              rom = null;
            }
            if (my !== lyricsToken || die()) return;
            if (Array.isArray(rom) && rom.length === lines.length) {
              if (romanCache.size > 200) romanCache.clear();
              romanCache.set(cacheKey, rom);
            } else rom = null;
          }
          if (rom) {
            lines = lines.map((L, i) => {
              const next = rom[i] && rom[i].trim();
              if (!L || !next || next === L.text) return L;
              return { ...L, text: next, words: null };
            });
          }
        }
        if (CoreRef.prepLines) {
          const merged = lines.map((L) =>
            L && L.alt ? { ...L, text: `${L.text} ${L.alt}`.trim(), words: null } : L
          );
          const synced = CoreRef.prepLines(merged, tk.duration_ms || 0);
          const last = synced.length ? Number(synced[synced.length - 1].t_ms) || 0 : 0;
          lyrics = { ...base, synced, spanMs: last > 0 ? last + 4000 : 0 };
        } else {
          lyrics = { ...base, synced: lines };
        }
      }

      function refreshRemoveUI() {
        const btn = root.querySelector('[data-lc="remove"]');
        if (!btn) return;
        btn.hidden = !(lyrics && String(lyrics.source || "").toLowerCase().includes("local"));
      }

      function finishLyrics(tk) {
        if (die()) return;
        lyricsPending = false;
        statusOverride = "";
        const hasSynced = !!(lyrics && lyrics.synced && lyrics.synced.length);
        if (!hasSynced) {
          clearStage();
          empty.hidden = true;
          empty.innerHTML = "";
          emptyCardShown = false;
          lineIndex = -2;
          if (track === tk) buildLine(-1);
        } else {
          empty.hidden = true;
          emptyCardShown = false;
          lineIndex = -2;
        }
        refreshRemoveUI();
      }

      async function loadLyrics(tk) {
        if (!tk || !tk.title) {
          lyricsToken++;
          lyrics = null;
          nativeLyrics = null;
          romanLang = "";
          lyricsPending = false;
          lyricsRetryable = false;
          statusOverride = "";
          refreshRomUI();
          clearStage();
          return;
        }
        const my = ++lyricsToken;
        lyrics = null;
        nativeLyrics = null;
        romanLang = "";
        lyricsPending = true;
        lyricsRetryable = false;
        resetAutoSync();
        refreshRomUI();
        refreshRemoveUI();
        clearStage();
        let failed = false;
        try {
          const res = await ctx.native.lyricsGet(tk.title, tk.artist, tk.album, tk.duration_ms || 0);
          if (my !== lyricsToken || die()) return;
          nativeLyrics = res || null;
          await applyLyrics(tk, my);
        } catch {
          if (my === lyricsToken) {
            nativeLyrics = null;
            lyrics = null;
            failed = true;
          }
        }
        if (my !== lyricsToken) return;
        // Keep a failed load retryable for the 60 s health tick; successful
        // loads (including stable plain/negative results) are terminal.
        lyricsRetryable = failed;
        finishLyrics(tk);
      }

      async function ensureCover(t) {
        if (!t || t.art || !t.title || !trackKey) return;
        const key = trackKey;
        if (coverPendingKey === key || coverTriedKey === key) return;
        coverPendingKey = key;
        try {
          const c = await ctx.native.mediaCoverLookup(t.title, t.artist, t.duration_ms || 0);
          if (c && c.art && trackKey === key && track) {
            track.art = c.art;
            track.accent = c.accent || track.accent;
            track.secondary = c.secondary || track.secondary;
            coverTriedKey = key;
            setAccent();
            setBackground();
          }
        } catch {
          /* artwork is optional */
        } finally {
          // Only the request that still owns this track may mark it tried;
          // a stale lookup from the previous track must not clobber the new one.
          if (coverPendingKey === key) {
            coverPendingKey = "";
            coverTriedKey = key;
          }
        }
      }

      async function ensurePalette(t) {
        if (!t || t.accent || !t.art || !/^https?:/i.test(t.art) || !trackKey) return;
        const key = trackKey;
        if (palettePendingKey === key || paletteTriedKey === key) return;
        palettePendingKey = key;
        try {
          const p = await ctx.native.spotifyCoverPalette(t.art);
          if (p && trackKey === key && track) {
            track.accent = p.accent || "";
            track.secondary = p.secondary || "";
            paletteTriedKey = key;
            setAccent();
          }
        } catch {
          /* palette is optional */
        } finally {
          if (palettePendingKey === key) {
            palettePendingKey = "";
            paletteTriedKey = key;
          }
        }
      }

      function applyTrack(next, at) {
        if (die() || !next || !next.title) return;
        applyCount++;
        // Identity deliberately excludes duration: SMTC players often report
        // EndTime=0 on the first poll and the real value a moment later, which
        // would otherwise look like a new track and reset the stage mid-line.
        const key = `${next.title || ""}|${next.artist || ""}|${next.album || ""}`;
        if (!track || track.playing !== next.playing) {
          idleSince = performance.now();
          if (track) resetAutoSync();
        }
        const changed = key !== trackKey;
        if (changed) {
          changeCount++;
          trackKey = key;
          track = next;
          coverPendingKey = "";
          coverTriedKey = "";
          palettePendingKey = "";
          paletteTriedKey = "";
          lastLayout = "";
          lastSecKey = "";
          currentSec = null;
          lastPos = 0;
          statusOverride = "NEXT SONG…";
          lyricsRetryable = false;
          empty.hidden = true;
          emptyCardShown = false;
          empty.innerHTML = "";
          CoreRef.resetStream?.();
          resetAutoSync();
          mood.intensity = 0.5;
          mood.dark = 0.5;
          mood.bpm = 0;
          mood.gain = null;
          mood.tags = [];
          mood.src = "";
          mood.now = 0.5;
          moodRetried = false;
          void fetchMood(next);
          setAccent();
          setBackground();
          refreshOffsetUI();
          void loadLyrics(next);
        } else {
          track = next;
        }
        if (track.art !== lastArt || changed) setBackground();
        void ensurePalette(track);
        void ensureCover(track);
        if (clock.durationMs !== next.duration_ms || changed) clock.durationMs = next.duration_ms;
        if (changed) clock.reset(next.position_ms, next.playing, at, next.duration_ms);
        else clock.sample(next.position_ms, next.playing, at, next.duration_ms);
        // `LyricsClock.reset()/sample()` must never be the only writer of the
        // offset; re-apply the global + per-track + autosync total.
        clock.offsetMs = totalOffset();
        setAccent();
      }

      // Dev-only hook (localhost) so the layout engine can be inspected without
      // waiting for a real track to reach a specific line.
      if (location.hostname === "localhost") {
        window.__lyricalCinemaDebug = {
          setLyrics(next) {
            lyrics = next;
            lineIndex = -2;
            empty.hidden = true;
          },
          setPosition(ms) {
            clock.reset(Number(ms) || 0, true, performance.now(), clock.durationMs || 300000);
            lineIndex = -2;
          },
          freezeClock(ms) {
            clock.reset(Number(ms) || 0, false, performance.now(), clock.durationMs || 300000);
            lineIndex = -2;
          },
          setLayout(name) {
            s.layout = name;
            lineIndex = -2;
          },
          setTheme(name) {
            s.transition = name;
            lineIndex = -2;
          },
          setCamera(name) {
            s.camera = name;
            lineIndex = -2;
          },
          cameraState() {
            return {
              mode: lineCamMode,
              shot: camShot,
              z: camZ,
              base: { ...camBase },
              lastTarget: camLastTarget,
              zoom: followZoom(),
              words: wordSpans.length,
              dur: lineDur,
              on: camOn(),
              follow: camFollow,
              opened: camOpened,
              sec: currentSec && currentSec.type,
              secKey: lastSecKey,
              choreo: s.choreo,
              phase: linePhase,
              wheel: !!lineWheel,
              accent: root.style.getPropertyValue("--lc-accent"),
              trackAccent: track && track.accent,
              followCalls: camFollowCalls,
              followInfo: camFollowInfo,
              ensureCalls: camEnsureCalls,
              ensureFixes: camEnsureFixes,
              ensureInfo: camEnsureInfo,
              transform: cameraEl.style.transform,
            };
          },
          audioState() {
            return {
              low: audio.low,
              mid: audio.mid,
              high: audio.high,
              tot: audio.tot,
              flat: audio.flat,
              dist: audio.dist,
              vocal: audio.vocal,
              secE: audio.secE,
              kick: audio.evKick,
              drop: audio.evDrop,
              autoOffset: autoOffsetSec,
              onsets: syncOnsets.length,
            };
          },
          canvasState() {
            return {
              lastIdx: canvasLastIdx,
              limit: canvasLimit,
              parks: canvasParks,
              clears: canvasClears,
              trace: canvasTrace.slice(-6),
              live: canvasLive.map((o) => ({ tx: o.tx, ty: o.ty, scale: o.el.style.scale, opacity: o.el.style.opacity })),
            };
          },
          probeDive() {
            const d = diveCandidate(units);
            return d ? { ok: true, r0: d.r0, Z: d.Z } : { ok: false };
          },
          buildLine(i) {
            buildLine(Number(i) || 0);
          },
          moodState() {
            return {
              intensity: mood.intensity,
              dark: mood.dark,
              bpm: mood.bpm,
              gain: mood.gain,
              now: mood.now,
              src: mood.src,
              tags: mood.tags.length,
            };
          },
          refreshMood() {
            void fetchMood(track);
          },
          setAutosync(on) {
            s.autosync = !!on;
            resetAutoSync();
          },
          render() {
            renderHud();
          },
          forceIdle() {
            idleSince = performance.now() - 4000;
            if (track) track = { ...track, playing: false };
            renderHud();
          },
          tickInfo() {
            return { tick: lastTickInfo, build: lastBuildInfo, lineIndex, error: lastBuildError };
          },
          lyricsDump() {
            return (lyrics && lyrics.synced ? lyrics.synced : []).map((l, i) => ({
              i,
              t: l.t_ms,
              text: l.text,
              inst: !!l.inst,
            }));
          },
          trackState() {
            return track
              ? {
                  title: track.title,
                  artist: track.artist,
                  playing: !!track.playing,
                  position: Number(track.position_ms) || 0,
                  duration: Number(track.duration_ms) || 0,
                  source: track.source || "",
                }
              : null;
          },
          lineState() {
            return {
              lineIndex,
              lineText,
              connected: !!(lineEl && lineEl.isConnected),
              lineDomText: lineEl ? lineEl.innerText.replace(/\n/g, " ").slice(0, 80) : null,
              lineUnits: lineEl ? lineEl.querySelectorAll(".lc-unit").length : 0,
              globalUnits: units.length,
              globalWords: wordSpans.length,
              domLines: [...document.querySelectorAll(".lc-line")].map((e) =>
                e.innerText.replace(/\n/g, " ").slice(0, 80)
              ),
              domUnits: document.querySelectorAll(".lc-unit").length,
              currentHot: lineEl
                ? (() => {
                    const h = lineEl.querySelector(".lc-w.is-hot");
                    if (!h) return null;
                    const r = h.getBoundingClientRect();
                    return {
                      text: h.innerText,
                      l: Math.round(r.left),
                      t: Math.round(r.top),
                      r: Math.round(r.right),
                      b: Math.round(r.bottom),
                    };
                  })()
                : null,
              currentOn: lineEl ? lineEl.querySelectorAll(".lc-w.is-on").length : 0,
            };
          },
          setBackground(mode) {
            s.background = String(mode || "art");
            setBackground();
          },
          debugState() {
            return {
              debug: !!s.debug,
              blobs: blobsEl ? { on: blobsEl.classList.contains("lc-on"), count: blobsEl.children.length } : null,
              healthHeals,
              degraded: root.classList.contains("lc-degraded"),
            };
          },
          feedSpectrum(bands) {
            onSpectrum({ bands, rms: 0.2 });
          },
          freeze(on) {
            debugFreeze = !!on;
          },
          setTrack(next) {
            track = next;
            idleSince = performance.now();
            trackKey = window.LyricsUtil.trackKey(next);
            clock.reset(next.position_ms || 0, true, performance.now(), next.duration_ms || 300000);
            lineIndex = -2;
          },
          state() {
            return { track, trackKey, lines: lyrics && lyrics.synced ? lyrics.synced.length : 0, units: units.length };
          },
          inspect() {
            return {
              lineIndex,
              pos: clock.position(performance.now()),
              lineStartAt,
              text: lineEl ? lineEl.innerText : "",
              words: wordSpans.map((w) => ({
                word: w.word,
                at: w.at,
                on: w.el.classList.contains("is-on"),
                hot: w.el.classList.contains("is-hot"),
              })),
              next: lyrics && lyrics.synced ? lyrics.synced.slice(Math.max(0, lineIndex), lineIndex + 3).map((l) => ({ t: l.t_ms, text: l.text })) : [],
              buildCount,
              applyCount,
              changeCount,
              lastBuildAt,
            };
          },
        };
      }

      function audioBaseGlow() {
        const R = Math.max(0, Math.min(1, (Number(s.reactivity) || 0) / 100));
        const scn = s.choreo !== false && CoreRef.sceneFor ? CoreRef.sceneFor(currentSec && currentSec.type) : null;
        const heat = Math.min(1, audio.dist * 1.6);
        const chorus = lineChorus ? 0.12 : 0;
        const brk = lineText ? 0 : -0.05;
        const lm = scn ? scn.light : 1;
        return Math.min(
          1,
          Math.max(0.06, (0.18 + audio.low * audio.low * 0.35 * R + heat * 0.3 * R + chorus * R + brk) * lm)
        );
      }

      function unitPulse(kf, duration, easing) {
        if (!lineEl) return;
        try {
          lineEl.animate(kf, { duration, easing: easing || "cubic-bezier(.2,.8,.3,1)" });
        } catch {}
      }

      // Original collide impact: the accent light snaps to the meeting point and
      // flashes, and every settled word gets a 1.05 -> 1 settle pulse.
      function impactFlash(x, y) {
        if (die() || reduced) return;
        try {
          if (s.glow !== false) {
            glow.style.transition = "none";
            glow.style.left = `${x.toFixed(1)}px`;
            glow.style.top = `${y.toFixed(1)}px`;
            void glow.offsetWidth;
            glow.style.transition = "";
            if (s.flashes !== false) {
              glow.animate(
                [
                  { opacity: 1, scale: 0.4 },
                  { opacity: Math.max(0.25, audioBaseGlow()), scale: 1.3 },
                ],
                { duration: 650, easing: "cubic-bezier(.1,.8,.3,1)" }
              );
            }
          }
          for (const u of units) {
            if (!u.on || u.kf) continue;
            u.el.animate([{ scale: 1.05 }, { scale: 1 }], { duration: 180 });
          }
        } catch {}
      }

      function pulseGlow(peak, duration, scale) {
        if (reduced || s.lowPower || !s.glow || s.reactivity < 10) return;
        const fromScale = scale ? 1.9 : 1;
        try {
          glow.animate(
            [
              { transform: `translate(-50%, -50%) scale(${fromScale})`, opacity: Math.min(1, peak) },
              { transform: `translate(-50%, -50%) scale(${scale ? 1 : 1.08})`, opacity: audioBaseGlow() },
            ],
            { duration: duration || 260, easing: "cubic-bezier(.2,.7,.3,1)" }
          );
        } catch {}
      }

      function runAudioEvents(now) {
        if (!track || !track.playing || reduced || s.lowPower || s.reactivity < 10) return;
        const R = Math.max(0, Math.min(1, (Number(s.reactivity) || 0) / 100));
        // Only an explicit subtle/tiktok camera may pulse; Auto must stay still.
        const camBeat = s.camera === "subtle" || s.camera === "vertical";
        if (audio.evKick) {
          const k = audio.evKick;
          audio.evKick = 0;
          // Visual pulses are capped to one every 900 ms so double-time kick
          // detection cannot flash the words and light at twice the musical rate.
          if (now - audio.lastVisualKick >= 900) {
            audio.lastVisualKick = now;
            pulseGlow(audioBaseGlow() + (0.25 + 0.35 * k) * R, 260);
            unitPulse([{ scale: 1 + 0.03 * R * (0.5 + k) }, { scale: 1 }], 190);
            if (camBeat) camPunch();
          }
        }
        if (audio.evDrop) {
          audio.evDrop = 0;
          if (s.flashes !== false) pulseGlow(1, 900, true);
          unitPulse([{ scale: 1 + 0.07 * R }, { scale: 1 }], 420, "cubic-bezier(.2,1.4,.4,1)");
          if (camBeat) camShake();
        }
      }

      function aimLight(el) {
        if (!s.glow) return;
        try {
          const b = stage.getBoundingClientRect();
          if (!b.width) return;
          const live = units.filter((u) => !u.deco && u.el && u.on);
          let cx = 0;
          let cy = 0;
          let n = 0;
          for (const u of live) {
            const r = u.el.getBoundingClientRect();
            if (!r.width) continue;
            cx += r.left + r.width / 2 - b.left;
            cy += r.top + r.height / 2 - b.top;
            n++;
          }
          if (!n && el) {
            const r = el.getBoundingClientRect();
            if (!r.width) return;
            cx = r.left + r.width / 2 - b.left;
            cy = r.top + r.height / 2 - b.top;
            n = 1;
          }
          if (!n) return;
          const sz = Math.round(Math.max(b.height * 1.7, 700));
          if (sz !== lastLightSize) {
            lastLightSize = sz;
            glow.style.width = `${sz}px`;
            glow.style.height = `${sz}px`;
          }
          glow.style.left = `${(cx / n).toFixed(1)}px`;
          glow.style.top = `${(cy / n).toFixed(1)}px`;
        } catch {}
      }

      function updateAudioVisuals(now) {
        updateMoodNow();
        if (root.classList.contains("lc-degraded")) return;
        if (!s.glow) {
          glow.style.opacity = "0";
          bg.style.opacity = "";
          return;
        }
        const R = s.reactivity < 10 ? 0 : Math.max(0, Math.min(1, (Number(s.reactivity) || 0) / 100));
        if (!R || !track || !track.playing) {
          glow.style.opacity = "0";
          bg.style.opacity = "";
          return;
        }
        glow.style.opacity = String(audioBaseGlow());
        const scn = s.choreo !== false && CoreRef.sceneFor ? CoreRef.sceneFor(currentSec && currentSec.type) : null;
        const heat = Math.min(1, audio.dist * 1.6);
        bg.style.opacity = String(
          Math.min(1, (0.42 + audio.low * 0.25 * R + heat * 0.2 * R) * (scn ? scn.bg : 1))
        );
        const glowEm = (Math.round((0.08 + audio.vocal * 0.22 * R) / 0.04) * 0.04).toFixed(2);
        if (glowEm !== lastGlowEm) {
          lastGlowEm = glowEm;
          root.style.setProperty("--lc-glow", `${glowEm}em`);
        }
      }

      function onSpectrum(payload) {
        if (!payload) return;
        lastSpectrumAt = performance.now();
        const raw = Array.isArray(payload.bands) ? payload.bands : [];
        const a = new Array(64).fill(0);
        if (raw.length) {
          for (let k = 0; k < 64; k++) {
            const v = Number(raw[k % raw.length]) || 0;
            a[k] = v > 0 && v < 50 ? v : 0;
          }
        } else {
          const low = Math.max(0, Number(payload.low) || 0);
          const mid = Math.max(0, Number(payload.mid) || 0);
          const high = Math.max(0, Number(payload.high) || 0);
          for (let k = 0; k < 64; k++) a[k] = k < 8 ? low : k < 36 ? mid : high;
        }
        const band = (lo, hi) => {
          let v = 0;
          for (let k = lo; k < hi; k++) v += a[k];
          return v / Math.max(1, hi - lo);
        };
        const rl = band(0, 5);
        const rm = band(8, 30);
        const rh = band(36, 63);
        const rt = band(0, 63);
        const now = performance.now();
        const dk = track && track.playing ? 1 : 0;
        const P = audio.pk;
        P.l = Math.max(P.l * (1 - 0.004 * dk), rl);
        P.m = Math.max(P.m * (1 - 0.004 * dk), rm);
        P.h = Math.max(P.h * (1 - 0.004 * dk), rh);
        P.t = Math.max(P.t * (1 - 0.002 * dk), rt);
        const quiet = P.t < 0.0015;
        const low = quiet ? 0 : rl / Math.max(P.l, 0.0015);
        const mid = quiet ? 0 : rm / Math.max(P.m, 0.0015);
        const high = quiet ? 0 : rh / Math.max(P.h, 0.0015);
        const tot = quiet ? 0 : rt / Math.max(P.t, 0.0015);
        audio.low = low;
        audio.mid = mid;
        audio.high = high;
        audio.tot = tot;
        audio.rms = Math.max(0, Number(payload.rms) || 0);
        audio.avg = audio.avg ? audio.avg * 0.92 + tot * 0.08 : tot;

        let lg = 0;
        let ar = 0;
        let n = 0;
        const eps = Math.max(P.t * 0.02, 1e-5);
        for (let k = 4; k < 60; k++) {
          const v = a[k] + eps;
          lg += Math.log(v);
          ar += v;
          n++;
        }
        const flat = n ? Math.exp(lg / n) / (ar / n) : 0;
        audio.flat = audio.flat * 0.8 + flat * 0.2;
        audio.flatA = (audio.flatA == null ? flat : audio.flatA) * 0.995 + flat * 0.005;

        if (low > audio.lowA * 1.3 + 0.08 && low > 0.45 && now - audio.lastKick > 160) {
          audio.evKick = Math.min(1, (low - audio.lowA) * 1.8);
          audio.lastKick = now;
        }
        if (high > audio.highA * 1.4 + 0.06 && high > 0.35 && now - audio.lastHat > 110) {
          audio.evHat = 1;
          audio.lastHat = now;
        }
        if (
          tot > audio.totSlow * 1.9 &&
          audio.totSlow < 0.4 &&
          tot > 0.7 &&
          now - audio.lastDrop > 4000
        ) {
          audio.evDrop = 1;
          audio.lastDrop = now;
        }
        audio.lowA = audio.lowA * 0.9 + low * 0.1;
        audio.highA = audio.highA * 0.85 + high * 0.15;
        audio.totSlow = audio.totSlow * 0.985 + tot * 0.015;
        audio.dist = audio.dist * 0.9 + (audio.flat > audio.flatA + 0.08 && tot > 0.55 ? 0.1 : 0);
        audio.vocal = audio.vocal * 0.92 + Math.min(1, mid / Math.max(0.15, (low + high) * 0.6)) * 0.08;
        if (track && track.playing) {
          audio.e3 = (audio.e3 == null ? tot : audio.e3) * 0.985 + tot * 0.015;
          audio.eSong = (audio.eSong == null ? tot : audio.eSong) * 0.999 + tot * 0.001;
          audio.secE = Math.max(0, Math.min(1, 0.5 + (audio.e3 - audio.eSong) * 2.2));
        }
        root.style.setProperty("--lc-bass", String(low));
        if (s.autosync && track && track.playing && lyrics && lyrics.synced && lyrics.synced.length) {
          let m = 0;
          for (let k = 8; k < 40; k++) m += a[k];
          const f = Math.max(0, m - syncPrevMid);
          syncPrevMid = m;
          syncAvg = syncAvg ? syncAvg * 0.97 + f * 0.03 : f;
          const rawSec = (clock.position(now) - clock.offsetMs) / 1000;
          if (f > syncAvg * 2.2 && f > 0.02 && rawSec - syncLast > 0.15) {
            syncOnsets.push({ t: rawSec, s: Math.min(4, f / Math.max(syncAvg, 1e-3)) });
            syncLast = rawSec;
            if (syncOnsets.length > 800) syncOnsets.shift();
          }
          if (now - syncCalcAt > 1000) {
            syncCalcAt = now;
            const manualSec =
              ((Number(s.offsetMs) || 0) + (track ? offsetFor(track) : 0)) / 1000;
            const target = CoreRef.estimateAutoSync
              ? CoreRef.estimateAutoSync(syncOnsets, lyrics.synced, rawSec, manualSec)
              : null;
            if (target != null && Math.abs(target - autoOffsetSec) > 0.06) {
              autoOffsetSec += (target - autoOffsetSec) * 0.6;
              clock.offsetMs = totalOffset();
              refreshOffsetUI();
            }
          }
        }
        runAudioEvents(now);
      }

      function audioWanted() {
        // Values 1–9 are intentionally "off" for visuals; do not start the
        // capture thread for a value the renderer will ignore.
        return numSetting(s.reactivity, 0) >= 10 || !!s.autosync;
      }

      function startAudio() {
        if (!window.__TAURI__ || !window.__TAURI__.event || !audioWanted()) return;
        void ctx.native.cinemaAudioStart().catch(() => {});
        window.__TAURI__.event
          .listen("cinema-spectrum", (e) => onSpectrum(e.payload))
          .then((fn) => {
            if (die()) fn();
            else unlistenSpectrum = fn;
          })
          .catch(() => {});
      }

      let mediaTimer = 0;
      let mediaSeq = 0;
      let mediaBusy = false;
      let emptyMediaPolls = 0;
      let lastArtKey = "";
      let debugFreeze = false;
      async function pollMedia() {
        if (debugFreeze || mediaBusy) return;
        if (die()) return;
        mediaBusy = true;
        const seq = ++mediaSeq;
        let info = null;
        try {
          info = await ctx.native.mediaNowPlaying(s.sessionId || "", lastArtKey);
        } catch {
          info = null;
        } finally {
          mediaBusy = false;
        }
        if (die() || seq !== mediaSeq) return;
        if (info && info.title) {
          emptyMediaPolls = 0;
          lastArtKey = info.art_key || "";
          applyTrack(normalizeMedia(info, lastSpotify, track), performance.now());
          return;
        }
        // Give a starting player a moment, then stop showing the last track if
        // its session disappeared (e.g. the player was closed).
        emptyMediaPolls += 1;
        if (emptyMediaPolls < 3) return;
        emptyMediaPolls = 0;
        lastArtKey = "";
        if (lastSpotify) {
          applyTrack(normalizeSpotify(lastSpotify), performance.now());
          return;
        }
        if (!track && emptyCardShown) return;
        // Transition to a clean idle state once, not every 1.5 s.
        lyricsToken++;
        track = null;
        trackKey = "";
        lyrics = null;
        nativeLyrics = null;
        romanLang = "";
        lyricsPending = false;
        lyricsRetryable = false;
        statusOverride = "";
        lastStatusText = "";
        statusEl.textContent = "";
        refreshRomUI();
        refreshRemoveUI();
        clearStage();
        resetAutoSync();
        clock.reset(0, false, performance.now(), 0);
        clock.offsetMs = totalOffset();
        lastArtKey = "";
        lastArt = "";
        softArtSrc = "";
        softArtBg = "";
        softCoverArt = "";
        softArtPending = "";
        cover.style.backgroundImage = "none";
        bg.classList.remove("lc-bg-anim", "lc-bg-drift");
        setBgFallback();
        empty.innerHTML = `<div class="lc-empty-card"><div class="lc-empty-disc" aria-hidden="true"></div><h2>LyricalCinema</h2><p>Play something in any Windows player.</p><p class="muted">Spotify, VLC, a browser, Media Player - SMTC is enough.</p></div>`;
        empty.hidden = false;
        emptyCardShown = true;
        hud.hidden = true;
      }

      function nudge(delta) {
        if (!track) return;
        const key = window.LyricsUtil
          ? window.LyricsUtil.trackKey(track)
          : `${track.title}|${track.artist}|${track.album}|${track.duration_ms}`;
        if (!ctx.state.lyricsOffsets || typeof ctx.state.lyricsOffsets !== "object") ctx.state.lyricsOffsets = {};
        const next = Math.max(-5000, Math.min(5000, (Number(ctx.state.lyricsOffsets[key]) || 0) + delta));
        ctx.state.lyricsOffsets[key] = next;
        resetAutoSync();
        refreshOffsetUI();
        ctx.saveState();
        lineIndex = -2;
      }

      root.addEventListener("click", (e) => {
        const btn = e.target.closest?.("[data-lc]");
        if (!btn) return;
        const action = btn.dataset.lc;
        if (action === "earlier") nudge(100);
        else if (action === "later") nudge(-100);
        else if (action === "reset") {
          if (track) {
            const key = window.LyricsUtil.trackKey(track);
            delete ctx.state.lyricsOffsets?.[key];
            resetAutoSync();
            refreshOffsetUI();
            ctx.saveState();
            lineIndex = -2;
          }
        } else if (action === "romanize") {
          s.romanize = s.romanize !== true;
          ctx.saveState();
          refreshRomUI();
          if (track && nativeLyrics) {
            const my = ++lyricsToken;
            lyricsPending = true;
            clearStage();
            void (async () => {
              await applyLyrics(track, my);
              if (my !== lyricsToken) return;
              finishLyrics(track);
            })();
          }
        } else if (action === "reload") {
          void loadLyrics(track);
        } else if (action === "import") {
          if (track) {
            const tk = track;
            void (async () => {
              try {
                const res = await ctx.native.lyricsImportLocal(
                  tk.title,
                  tk.artist,
                  tk.album,
                  tk.duration_ms || 0
                );
                if (track !== tk) return;
                if (res && res.synced && res.synced.length) {
                  nativeLyrics = res;
                  romanLang = "";
                  lyricsRetryable = false;
                  romanCache.clear();
                  ctx.invalidateLyricsCaches?.();
                  refreshRomUI();
                  const my = ++lyricsToken;
                  lyricsPending = true;
                  await applyLyrics(tk, my);
                  if (my !== lyricsToken) return;
                  finishLyrics(tk);
                  ctx.saveState();
                }
              } catch (e) {
                console.error("Import LRC failed", e);
                showLyricError("LRC IMPORT FAILED", e);
              }
            })();
          }
        } else if (action === "remove") {
          if (track) {
            const tk = track;
            void (async () => {
              try {
                await ctx.native.lyricsLocalRemove(
                  tk.title,
                  tk.artist,
                  tk.album,
                  tk.duration_ms || 0
                );
                if (track !== tk) return;
                romanCache.clear();
                ctx.invalidateLyricsCaches?.();
                romanLang = "";
                nativeLyrics = null;
                lyrics = null;
                refreshRomUI();
                refreshRemoveUI();
                await loadLyrics(tk);
              } catch (e) {
                console.error("Remove LRC failed", e);
                showLyricError("LRC REMOVE FAILED", e);
              }
            })();
          }
        }
      });

      // Spotify fallback: the shared poll also keeps lastSpotify fresh while
      // SMTC is unavailable. When SMTC works, it is ignored.
      ctx.subscribePlayback(container, (spotifyTrack) => {
        lastSpotify = spotifyTrack;
        if (die()) return;
        let hasSmtc = false;
        try {
          hasSmtc = !!(track && track.source && track.source !== "Spotify");
        } catch {
          hasSmtc = false;
        }
        if (!hasSmtc && spotifyTrack) {
          applyTrack(normalizeSpotify(spotifyTrack), performance.now());
        }
      }, { fast: true });

      ctx.addTimer(container, () => {
        alive = false;
        if (animation) cancelAnimationFrame(animation);
        animation = 0;
        if (mediaTimer) clearInterval(mediaTimer);
        mediaTimer = 0;
        if (camRestoreRaf) cancelAnimationFrame(camRestoreRaf);
        camRestoreRaf = 0;
        if (camHoldTimer) clearTimeout(camHoldTimer);
        if (streamEnsureTimer) clearTimeout(streamEnsureTimer);
        if (streamPruneTimer) clearTimeout(streamPruneTimer);
        if (lyricErrorTimer) clearTimeout(lyricErrorTimer);
        camHoldTimer = 0;
        streamEnsureTimer = 0;
        streamPruneTimer = 0;
        lyricErrorTimer = 0;
        if (unlistenSpectrum) {
          try {
            unlistenSpectrum();
          } catch {}
          unlistenSpectrum = null;
        }
        void ctx.native.cinemaAudioStop().catch(() => {});
      });

      let resizeT = 0;
      let lastResizeW = stage.clientWidth;
      let lastResizeH = stage.clientHeight;
      const onResize = () => {
        clearTimeout(resizeT);
        resizeT = setTimeout(() => {
          if (die()) return;
          const w = stage.clientWidth;
          const h = stage.clientHeight;
          if (Math.abs(w - lastResizeW) < 2 && Math.abs(h - lastResizeH) < 2) return;
          lastResizeW = w;
          lastResizeH = h;
          lineIndex = -2;
          updateFrame(performance.now());
        }, 220);
      };
      window.addEventListener("resize", onResize);
      ctx.addTimer(container, () => {
        clearTimeout(resizeT);
        window.removeEventListener("resize", onResize);
      });

      setAccent();
      root.classList.toggle("lc-invert", !!s.invert);
      root.classList.toggle("lc-glow-on", !!s.glow);
      root.classList.toggle("lc-drift", s.camera === "drift" && !reduced);
      root.style.setProperty("--lc-info-size", String((Number(s.infoSize) || 100) / 100));
      root.style.setProperty("--lc-hud-lift", String(Number(s.hudLift) || 0));
      root.style.setProperty("--lc-clock-size", String((Number(s.clockSize) || 100) / 100));
      startAudio();
      const onDebugKey = (e) => {
        if (e.ctrlKey && e.shiftKey && String(e.key).toLowerCase() === "d") {
          e.preventDefault();
          s.debug = !s.debug;
          renderDebugHud(performance.now());
        }
      };
      window.addEventListener("keydown", onDebugKey);
      ctx.addTimer(container, () => window.removeEventListener("keydown", onDebugKey));
      healthTimer = setInterval(healthTick, 1000);
      ctx.addTimer(container, () => clearInterval(healthTimer));
      if (s.clock24 !== undefined) clockEl.textContent = clockText(s.clock24);
      mediaTimer = setInterval(pollMedia, 500);
      ctx.addTimer(container, () => clearInterval(mediaTimer));
      pollMedia();
      lastFrame = performance.now();
      animation = requestAnimationFrame(loop);

      // Apply settings edited in the Cinema settings tab without unmounting:
      // keeps the media poller, spectrum thread and the current line alive.
      function applyLiveSettings() {
        reduced = reduceMotion(s);
        root.classList.toggle("lc-reduced", reduced);
        root.classList.toggle("lc-lowpower", !!s.lowPower);
        root.classList.toggle("lc-invert", !!s.invert);
        root.classList.toggle("lc-glow-on", !!s.glow);
        root.classList.toggle("lc-drift", s.camera === "drift" && !reduced);
        root.dataset.cinemaFace = s.typeface || "auto";
        root.style.setProperty("--lc-info-size", String(numSetting(s.infoSize, 100) / 100));
        root.style.setProperty("--lc-hud-lift", String(numSetting(s.hudLift, 0)));
        root.style.setProperty("--lc-clock-size", String(numSetting(s.clockSize, 100) / 100));
        root.style.setProperty("--lc-dim", String(numSetting(s.dim, 55) / 100));
        setAccent();
        setBackground();
        refreshRomUI();
        refreshRemoveUI();
        refreshOffsetUI();
        clock.offsetMs = totalOffset();
        lineIndex = -2;
        if (audioWanted()) {
          if (!unlistenSpectrum) startAudio();
          else void ctx.native.cinemaAudioStart?.().catch(() => {});
        } else {
          if (unlistenSpectrum) {
            try {
              unlistenSpectrum();
            } catch {}
            unlistenSpectrum = null;
          }
          void ctx.native.cinemaAudioStop?.().catch(() => {});
        }
      }

      return { setSettings: applyLiveSettings };
    },

    unmount(container, ctx) {
      if (window.__lyricalCinemaDebug) delete window.__lyricalCinemaDebug;
      ctx?.setImmersive?.(false);
      // Timers/rAF are registered through addTimer; clearBodyTimers runs on slot
      // switch. This is the belt-and-braces path for a direct unmount call.
      if (ctx?.clearBodyTimers) ctx.clearBodyTimers(container);
      container.innerHTML = "";
    },
  };
})();
