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

  const DEFAULTS = {
    layout: "auto",
    transition: "mixed",
    preset: "custom",
    intensity: 55,
    reactivity: 60,
    chaos: 35,
    mood: true,
    wordSync: true,
    carry: true,
    camera: "auto",
    cameraAmount: 50,
    choreo: true,
    background: "art",
    bgColor: "#050507",
    invert: false,
    glow: true,
    flashes: true,
    autoAccent: true,
    accent: "#ff9a62",
    dim: 55,
    infoSize: 100,
    hudLift: 0,
    clockSize: 100,
    showInfo: true,
    idleClock: true,
    clock24: true,
    pauseMode: "dim",
    fpsCap: 30,
    lowPower: false,
    reduceMotion: "auto",
    offsetMs: 0,
    sessionId: "",
    autosync: false,
  };

  function settings(ctx) {
    if (!ctx.state.apps || typeof ctx.state.apps !== "object") ctx.state.apps = {};
    const app = (ctx.state.apps.lyricalCinema = ctx.state.apps.lyricalCinema || {});
    if (!app.settings || typeof app.settings !== "object") app.settings = {};
    if (!app.hiddenSongs || typeof app.hiddenSongs !== "object") app.hiddenSongs = {};
    const s = app.settings;
    for (const [k, v] of Object.entries(DEFAULTS)) {
      if (s[k] === undefined) s[k] = v;
    }
    if (!["off", "auto", "drift", "subtle", "follow", "vertical", "stream"].includes(s.camera)) s.camera = "auto";
    return s;
  }

  function appData(ctx) {
    settings(ctx);
    return ctx.state.apps.lyricalCinema;
  }

  function reduceMotion(s) {
    if (s.reduceMotion === "on") return true;
    if (s.reduceMotion === "off") return false;
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function fmtTime(ms) {
    const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }

  function clockText(clock24) {
    const d = new Date();
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: !clock24 });
  }

  function normalizeMedia(info, fallback) {
    const same =
      fallback &&
      fallback.title === info.title &&
      fallback.artist === info.artist;
    return {
      title: info.title || "",
      artist: info.artist || "",
      album: info.album || "",
      duration_ms: Number(info.duration_ms) || 0,
      position_ms: Number(info.position_ms) || 0,
      playing: !!info.playing,
      art: info.art || (same ? fallback.art || "" : ""),
      accent: info.accent || "",
      secondary: info.secondary || "",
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
      source: "Spotify",
    };
  }

  APPS.lyricalCinema = {
    label: "LyricalCinema",
    mount(container, ctx) {
      const s = settings(ctx);
      const data = appData(ctx);
      const CoreRef = Core || window.LyricsCinemaCore;
      const reduced = reduceMotion(s);

      container.innerHTML = `
        <div class="lc-app${reduced ? " lc-reduced" : ""}${s.lowPower ? " lc-lowpower" : ""}">
          <div class="lc-bg" aria-hidden="true"></div>
          <div class="lc-scrim" aria-hidden="true"></div>
          <div class="lc-glow" aria-hidden="true"></div>
          <div class="lc-stage" role="region" aria-label="Kinetic lyrics"></div>
          <div class="lc-idle-clock" hidden></div>
          <span class="lc-meas" aria-hidden="true"></span>
          <div class="lc-empty"></div>
          <div class="lc-hud">
            <div class="lc-song">
              <div class="lc-cover" aria-hidden="true"></div>
              <div class="lc-meta">
                <div class="lc-title"></div>
                <div class="lc-artist"></div>
                <div class="lc-progress"><span></span></div>
                <div class="lc-times"><span class="lc-now">0:00</span><span class="lc-dur">0:00</span></div>
              </div>
            </div>
            <div class="lc-clock" hidden></div>
          </div>
          <div class="lc-sync" role="group" aria-label="Lyrics sync">
            <span class="lc-offset">0 ms</span>
            <button data-lc="earlier" title="Lyrics earlier">−100 ms</button>
            <button data-lc="later" title="Lyrics later">+100 ms</button>
            <button data-lc="reset" title="Reset this track offset">Reset</button>
            <button data-lc="reload" title="Reload lyrics">Reload</button>
            <button data-lc="import" title="Import an .lrc for this track">Import LRC</button>
            <button data-lc="hide" title="Hide lyrics for this track">Hide song</button>
            <span class="lc-source"></span>
          </div>
          <div class="lc-degraded" hidden>Cinema reduced for performance</div>
        </div>`;

      const root = container.querySelector(".lc-app");
      const stage = root.querySelector(".lc-stage");
      const measEl = root.querySelector(".lc-meas");
      // Immersive app tab: hide the shell app bar, like the Spotify app.
      ctx.setImmersive?.(true);
      const bg = root.querySelector(".lc-bg");
      const glow = root.querySelector(".lc-glow");
      const empty = root.querySelector(".lc-empty");
      const hud = root.querySelector(".lc-hud");
      const cover = root.querySelector(".lc-cover");
      const titleEl = root.querySelector(".lc-title");
      const artistEl = root.querySelector(".lc-artist");
      const progress = root.querySelector(".lc-progress span");
      const nowEl = root.querySelector(".lc-now");
      const durEl = root.querySelector(".lc-dur");
      const clockEl = root.querySelector(".lc-clock");
      const idleClockEl = root.querySelector(".lc-idle-clock");
      const offsetEl = root.querySelector(".lc-offset");
      const sourceEl = root.querySelector(".lc-source");
      const degradedEl = root.querySelector(".lc-degraded");

      let alive = true;
      let track = null;
      let trackKey = "";
      let lyrics = null;
      let lyricsToken = 0;
      let lineIndex = -2;
      let lineEl = null;
      let lineTheme = "fade";
      let lineStartAt = 0;
      let units = [];
      let wordSpans = [];
      let lastHot = null;
      let currentSec = null;
      let lastLayout = "";
      let lastPos = 0;
      let buildCount = 0;
      let applyCount = 0;
      let changeCount = 0;
      let lastBuildAt = 0;
      const audio = { low: 0, mid: 0, high: 0, rms: 0, avg: 0, lastKick: 0 };
      let unlistenSpectrum = null;
      let animation = 0;
      let lastArt = "";
      let frameAvg = 16;
      let lastFrame = 0;
      let hiddenNotice = false;
      let lastSpotify = null;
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

      function offsetFor(trackObj) {
        const key = window.LyricsUtil ? window.LyricsUtil.trackKey(trackObj) : `${trackObj.title}|${trackObj.artist}`;
        return Number(ctx.state.lyricsOffsets?.[key] || 0);
      }

      function totalOffset() {
        return (Number(s.offsetMs) || 0) + (track ? offsetFor(track) : 0);
      }

      function refreshOffsetUI() {
        const off = track ? offsetFor(track) : 0;
        offsetEl.textContent = `${off > 0 ? "+" : ""}${off} ms`;
        clock.offsetMs = totalOffset();
      }

      function setAccent() {
        const raw = (s.autoAccent && track && track.accent) || s.accent;
        let safe = raw;
        if (window.Colors && /^#[0-9a-f]{6}$/i.test(raw)) {
          const rgb = window.Colors.hexToRgb(raw);
          const hsl = window.Colors.rgbToHsl(rgb.r, rgb.g, rgb.b);
          safe = hsl.s < 0.22 ? s.accent : window.Colors.clampLightness(raw, 0.58, 0.82);
        }
        root.style.setProperty("--lc-accent", safe);
        root.style.setProperty("--lc-accent-2", (track && track.secondary) || safe);
        root.style.setProperty("--lc-dim", String((Number(s.dim) || 55) / 100));
      }

      function setBackground() {
        if (!track) return;
        bg.classList.remove("lc-bg-anim", "lc-bg-drift");
        root.classList.toggle("lc-invert", !!s.invert);
        const accent = (s.autoAccent && track.accent) || s.accent;
        const second = track.secondary || accent;
        const mode = s.background || "art";
        if (mode === "solid") {
          bg.style.backgroundImage = "none";
          bg.style.background = s.bgColor || "#050507";
          return;
        }
        if (mode === "color") {
          bg.style.backgroundImage = "none";
          bg.style.background = `linear-gradient(160deg, ${accent}55, ${s.bgColor || "#050507"} 72%)`;
          return;
        }
        if (mode === "gradient") {
          bg.style.backgroundImage = "none";
          bg.style.background = `radial-gradient(90% 90% at 50% 12%, ${accent}66, ${second}22 45%, ${s.bgColor || "#050507"} 78%)`;
          return;
        }
        if (mode === "anim") {
          bg.style.backgroundImage = "none";
          bg.style.background = `radial-gradient(60% 70% at 25% 30%, ${accent}55, transparent 70%), radial-gradient(55% 65% at 78% 70%, ${second}44, transparent 72%), ${s.bgColor || "#050507"}`;
          bg.classList.add("lc-bg-anim");
          return;
        }
        if (track.art) {
          if (track.art !== lastArt || !bg.style.backgroundImage.startsWith("url(")) {
            lastArt = track.art;
            bg.style.backgroundImage = `url("${track.art.replace(/"/g, '\\"')}")`;
            cover.style.backgroundImage = bg.style.backgroundImage;
          }
          if (mode === "drift") bg.classList.add("lc-bg-drift");
        } else {
          lastArt = "";
          bg.style.backgroundImage = "none";
          bg.style.background = `radial-gradient(80% 80% at 50% 20%, ${accent}44, ${s.bgColor || "#050507"} 70%)`;
        }
      }

      function renderHud() {
        hud.hidden = !s.showInfo;
        const paused = !track || !track.playing;
        const bigClock = !!(s.idleClock && paused && s.pauseMode === "clock");
        idleClockEl.hidden = !bigClock;
        if (bigClock) {
          idleClockEl.textContent = clockText(s.clock24);
          clockEl.hidden = true;
        } else {
          const showClock = s.idleClock && paused && s.pauseMode === "clock";
          clockEl.hidden = !showClock;
          if (showClock) clockEl.textContent = clockText(s.clock24);
        }
        root.classList.toggle("lc-paused", !!paused);
        root.classList.toggle("lc-pause-dim", !!paused && s.pauseMode === "dim");
        if (!track) {
          titleEl.textContent = "";
          artistEl.textContent = "";
          durEl.textContent = "0:00";
          nowEl.textContent = "0:00";
          progress.style.width = "0%";
          return;
        }
        titleEl.textContent = track.title || "Unknown title";
        artistEl.textContent = track.artist || "";
        durEl.textContent = fmtTime(track.duration_ms);
        sourceEl.textContent = track.source === "Spotify" ? "Spotify" : track.source ? "System media" : "";
        const now = clock.position(performance.now());
        nowEl.textContent = fmtTime(now);
        progress.style.width = `${track.duration_ms ? Math.min(100, (now / track.duration_ms) * 100) : 0}%`;
      }

      function fallOut(el, stagger, W, H) {
        const nodes = [...el.querySelectorAll(".lc-unit")];
        let end = 0;
        nodes.forEach((node, i) => {
          const left = parseFloat(node.style.left) || 0;
          const top = parseFloat(node.style.top) || 0;
          const dist = H - top + 80;
          const dur = Math.round(650 + 520 * Math.min(1.6, dist / Math.max(1, H)));
          const delay = i * stagger;
          try {
            node.animate(
              [
                { transform: node.style.transform || "none", opacity: 1 },
                { opacity: 1, offset: 0.35 },
                {
                  transform: `translate(${(left % 2 ? 1 : -1) * (30 + (left % 50))}px, ${dist}px) rotate(${left % 2 ? 24 : -24}deg)`,
                  opacity: 0,
                },
              ],
              { duration: dur, delay, easing: "cubic-bezier(.5,0,.85,.4)", fill: "forwards" }
            );
          } catch {
            node.style.opacity = "0";
          }
          end = Math.max(end, delay + dur);
        });
        return end;
      }

      function exitLine(el, theme, W, H, fast) {
        if (!el) return;
        const nodes = [...el.querySelectorAll(".lc-unit")];
        const EXIT_MS = {
          slam: 620, drop: 900, zoom: 620, spin: 750, fade: 900, wipe: 600, rise: 600, pop: 500,
          collide: 620, gravity: 950, flip: 700, swing: 700, stretch: 600, squash: 550, rubber: 700,
          skew: 650, fly: 850, orbit: 850, split: 600, iris: 650, cascade: 650, wave: 650,
        };
        const dur = Math.round((EXIT_MS[theme] || 600) * (fast || 1));
        if (theme === "drop" || theme === "gravity") {
          const end = fallOut(el, theme === "drop" ? 30 : 55, W, H);
          setTimeout(() => el.remove(), end + 80);
          return;
        }
        nodes.forEach((node, i) => {
          const left = parseFloat(node.style.left) || 0;
          const top = parseFloat(node.style.top) || 0;
          let out = "translateY(-3vh)";
          switch (theme) {
            case "slam":
              out = `translateX(${(left < W / 2 ? -1 : 1) * W * 0.6}px) skewX(${left % 2 ? -20 : 20}deg)`;
              break;
            case "drop":
            case "gravity":
              out = `translateY(${H + 120}px) rotate(${left % 2 ? 24 : -24}deg)`;
              break;
            case "zoom":
              out = "scale(2.2)";
              break;
            case "spin":
              out = `rotate(${left % 2 ? 30 : -30}deg) scale(.2)`;
              break;
            case "fade":
              out = "translateY(-3vh)";
              break;
            case "wipe":
              out = `translateX(${W * 0.15}px)`;
              break;
            case "rise":
              out = `translateY(${-H * 0.3}px)`;
              break;
            case "pop":
              out = "scale(.6)";
              break;
            case "collide": {
              const dx = left - W / 2;
              const dy = top - H / 2;
              const d = Math.hypot(dx, dy) || 1;
              out = `translate(${(dx / d) * W * 0.35}px, ${(dy / d) * H * 0.35}px) scale(1.6)`;
              break;
            }
            case "flip":
              out = "perspective(1600px) rotateX(85deg)";
              break;
            case "swing":
              out = "perspective(1600px) rotateY(-80deg)";
              break;
            case "stretch":
              out = `translateX(${W * 0.2}px) scale(3, .3)`;
              break;
            case "squash":
              out = "scale(1.3, 0)";
              break;
            case "rubber":
              out = "scale(.1, 1.6)";
              break;
            case "skew":
              out = `translateY(${-H * 0.2}px) skewX(35deg)`;
              break;
            case "fly":
              out = `translate(${(left < W / 2 ? 1 : -1) * W * 0.6}px, ${(top < H / 2 ? 1 : -1) * H * 0.6}px) rotate(${left % 2 ? 60 : -60}deg)`;
              break;
            case "orbit":
              out = `rotate(${left % 2 ? 45 : -45}deg) scale(.4)`;
              break;
            case "split":
              out = "scale(1, .02)";
              break;
            case "iris":
              out = "scale(.85)";
              break;
            case "cascade":
              out = `translateY(${H * 0.25}px)`;
              break;
            case "wave":
              out = `translateY(${-H * 0.2}px)`;
              break;
            default:
              break;
          }
          try {
            node.animate(
              [
                { transform: node.style.transform || "none", opacity: node.style.opacity || "1" },
                { transform: out, opacity: 0 },
              ],
              { duration: dur, delay: i * 8, easing: "cubic-bezier(.5,0,.85,.4)", fill: "forwards" }
            );
          } catch {
            node.style.opacity = "0";
          }
        });
        setTimeout(() => el.remove(), dur + nodes.length * 8 + 100);
      }

      function applyCamera(W, H) {
        stage.style.transformOrigin = "0 0";
        root.classList.toggle("lc-drift", s.camera === "drift" && !reduced);
        currentSec = currentSec || null;
        if (!units.length) return;
        const cam = s.camera === "auto" ? "subtle" : s.camera;
        const boxes = units
          .filter((u) => u.on || true)
          .map((u) => {
            const el = u.el;
            const w = el.offsetWidth;
            const h = el.offsetHeight;
            const x = parseFloat(el.style.left) || 0;
            const y = parseFloat(el.style.top) || 0;
            return { x0: x - w / 2, x1: x + w / 2, y0: y - h / 2, y1: y + h / 2 };
          });
        const x0 = Math.min(...boxes.map((b) => b.x0));
        const x1 = Math.max(...boxes.map((b) => b.x1));
        const y0 = Math.min(...boxes.map((b) => b.y0));
        const y1 = Math.max(...boxes.map((b) => b.y1));
        const cx = (x0 + x1) / 2;
        const cy = (y0 + y1) / 2;
        if (cam === "follow") {
          const bw = Math.max(1, x1 - x0);
          const bh = Math.max(1, y1 - y0);
          const maxScale = 1 + (Math.max(0, Math.min(100, Number(s.cameraAmount) || 50)) / 100) * 0.85;
          const scale = Math.min(maxScale, W / (bw * 1.1), H / (bh * 1.1));
          stage.style.transform =
            scale > 1.06
              ? `translate(${(W / 2 - cx * scale).toFixed(1)}px, ${(H / 2 - cy * scale).toFixed(1)}px) scale(${scale.toFixed(3)})`
              : "none";
        } else if (cam === "stream") {
          const bw = Math.max(1, x1 - x0);
          const bh = Math.max(1, y1 - y0);
          const scale = Math.max(0.5, Math.min(1.4, W / (bw * 1.15), H / (bh * 1.15)));
          stage.style.transform = `translate(${(W / 2 - cx * scale).toFixed(1)}px, ${(H / 2 - cy * scale).toFixed(1)}px) scale(${scale.toFixed(3)})`;
        } else if (cam === "subtle") {
          stage.style.transform = `scale(${(1 + ((Number(s.cameraAmount) || 50) / 100) * 0.05).toFixed(3)})`;
        } else if (cam === "vertical") {
          stage.style.transform = "none";
          try {
            stage.animate([{ translate: "0 5vh" }, { translate: "0 0" }], { duration: 700, easing: "cubic-bezier(.2,.8,.3,1)" });
          } catch {}
        } else {
          stage.style.transform = "none";
          stage.classList.remove("lc-vertical");
        }
      }

      function buildLine(index) {
        if (!lyrics || !lyrics.synced || !lyrics.synced.length) return;
        buildCount++;
        lastBuildAt = performance.now();
        const line = lyrics.synced[index];
        if (!line) return;
        const next = lyrics.synced[index + 1];
        const prev = lyrics.synced[index - 1];
        const text = line.text || "";
        const lineStart = Number(line.t_ms) || 0;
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
          const old = lineEl;
          if (old) {
            old.style.transition = "opacity 0.12s ease";
            old.style.opacity = "0";
            setTimeout(() => old.remove(), 160);
          }
          lineEl = document.createElement("div");
          lineEl.className = "lc-line";
          const brk = document.createElement("div");
          brk.className = "lc-break";
          brk.innerHTML = "<span>·</span><span>·</span><span>·</span>";
          lineEl.appendChild(brk);
          stage.appendChild(lineEl);
          units = [];
          wordSpans = [];
          lineIndex = index;
          stage.style.transform = "none";
          return;
        }
        const W = stage.clientWidth || window.innerWidth;
        const H = stage.clientHeight || window.innerHeight;
        const composed = CoreRef.composeLine(text, {
          W,
          H,
          measure: measureText,
          layout: s.layout === "auto" ? "auto" : s.layout,
          theme: s.transition,
          stream: s.camera === "stream",
          index,
          nextSec: next && next.sec ? next.sec : null,
          chaos:
            ((Number(s.chaos) || 35) / 100) *
            (0.45 +
              (s.mood === false
                ? 0.5
                : line.sec
                ? { chorus: 0.85, pre: 0.65, verse: 0.4, bridge: 0.3 }[line.sec.type] || 0.5
                : 0.5) *
                1.1),
          repetition: line.rep || 0,
          chorus: !!line.chorus,
          sec: s.choreo === false ? null : line.sec || null,
          region: s.choreo !== false,
          prevLayout: lastLayout,
          fontBias:
            s.mood === false
              ? null
              : s.choreo !== false && line.sec
              ? line.sec.type === "chorus"
                ? "intense"
                : line.sec.type === "verse"
                ? "calm"
                : null
              : null,
          dur: next ? Math.max(0, (Number(next.t_ms) - lineStart) / 1000) : 3,
          first: gapBefore && !gapAfter,
          last: gapAfter && !gapBefore,
          k: index - blockStart,
          lowPower: s.lowPower,
        });
        const tokens = composed.words || CoreRef.tokenize(text);
        const times = CoreRef.wordTimesForLine(line, next, tokens).map((t) => t + totalOffset());
        if (line.adlibOnly) {
          for (const u of composed.units) {
            if (u.deco) continue;
            u.fs *= 0.6;
            u.font = "f-serif";
            u.mods = "";
          }
        }
        const theme = composed.theme || "fade";
        lastLayout = composed.layout;
        const lineOut = Math.max(0, (next ? Number(next.t_ms) - lineStart : 3000) / 1000);
        const fast = lineOut > 0 && lineOut < 2.4 ? Math.max(0.28, lineOut / 2.4) : 1;
        const THEME_MS = {
          slam: 850, drop: 900, zoom: 700, spin: 1000, fade: 1400, wipe: 550, rise: 700, pop: 550,
          collide: 1000, gravity: 950, flip: 800, swing: 800, stretch: 600, squash: 500, rubber: 900,
          skew: 750, fly: 1000, orbit: 1100, split: 600, iris: 700, cascade: 700, wave: 700,
        };
        const unitLead = Math.min(0.5, ((THEME_MS[theme] || 700) * 0.55) / 1000);
        const repeatLine =
          !!prev &&
          String(prev.text || "")
            .toLowerCase()
            .replace(/[^\p{L}\p{N} ]/gu, "")
            .trim() ===
            String(text || "")
              .toLowerCase()
              .replace(/[^\p{L}\p{N} ]/gu, "")
              .trim();

        const oldRecs = units;
        currentSec = line.sec || null;
        const outgoing = lineEl;
        if (outgoing) {
          const adjacentGap = prev ? lineStart - Number(prev.t_ms || 0) : 99999;
          if (adjacentGap < 1500) {
            outgoing.style.transition = "opacity 0.12s ease";
            outgoing.style.opacity = "0";
            setTimeout(() => outgoing.remove(), 160);
          } else {
            exitLine(outgoing, lineTheme, W, H, fast);
          }
        }
        lineTheme = theme;
        lineEl = document.createElement("div");
        lineEl.className = "lc-line";
        units = [];
        wordSpans = [];
        lastHot = null;
        lineStartAt = times.length ? times[0] : lineStart;

        let unitIndex = 0;
        for (const u of composed.units) {
          const unitEl = document.createElement("div");
          const mods = (u.mods || "").trim().split(/\s+/).filter(Boolean);
          unitEl.className = ["lc-unit", `lc-${u.font || "f-cond"}`, `lc-theme-${theme}`, ...mods.map((m) => `lc-${m}`)].join(" ");
          if (theme === "cascade") unitEl.classList.add("lc-cascade");
          if (theme === "wave") unitEl.classList.add("lc-wave");
          unitEl.style.left = `${u.x}px`;
          unitEl.style.top = `${u.y}px`;
          unitEl.style.fontSize = `${u.fs}px`;
          if (fast < 1) unitEl.style.transitionDuration = `${(0.7 * fast).toFixed(2)}s`;
          const from = CoreRef.transitionIn(theme, u, unitIndex++, W, H);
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
          let at = u.deco ? lineStartAt : Math.min(...u.ids.map((i) => times[i] ?? lineStart));
          const op = u.op == null ? 1 : u.op;

          if (!u.deco && s.carry && !repeatLine) {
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
                old.geo.r - (u.r || 0)
              }deg) scale(${scale})${post}`;
              unitEl.style.transform = start;
              unitEl.style.opacity = "1";
              unitEl.classList.add("lc-carried");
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
            geo: { x: u.x, y: u.y, r: u.r || 0, fs: u.fs },
          });
        }
        stage.appendChild(lineEl);
        if (line.adlib) {
          const note = document.createElement("div");
          note.className = "lc-adlib";
          note.textContent = line.adlib;
          lineEl.appendChild(note);
        }
        applyCamera(W, H);
        lineIndex = index;
      }

      function CJKTest(t) {
        return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(String(t || ""));
      }

      function applyWordFx(el, word) {
        if (s.lowPower || reduced) return;
        const kind = CoreRef.wordFxKind(word);
        if (!kind) return;
        const R = Math.max(0.2, (Number(s.intensity) || 55) / 100);
        const A = (kf, o) => {
          try {
            el.animate(kf, Object.assign({ easing: "cubic-bezier(.2,.8,.3,1)" }, o));
          } catch {
            /* animation support */
          }
        };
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
                glow.animate([{ opacity: 0.9, scale: 0.4 }, { opacity: 0.25, scale: 1.3 }], { duration: 650 });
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
            A([{ opacity: 1 }, { opacity: 0.35 }], { duration: 900, fill: "forwards", easing: "ease-in" });
            return;
          case "stretch":
            A([{ scale: "1.7 1" }, { scale: "1 1" }], { duration: 900, easing: "cubic-bezier(.2,.9,.3,1)" });
            return;
          case "pulse":
            A([{ scale: 1 }, { scale: 1.18 }, { scale: 1 }, { scale: 1.12 }, { scale: 1 }], { duration: 900, easing: "ease-in-out" });
            return;
          default:
            break;
        }
        A([{ scale: 1 }, { scale: 1 + 0.12 * R }, { scale: 1 }], { duration: 700, easing: "ease-out" });
      }

      function clearStage() {
        if (lineEl) {
          lineEl.remove();
          lineEl = null;
        }
        units = [];
        wordSpans = [];
        lineIndex = -1;
      }

      function updateFrame(now) {
        if (die()) return;
        const pos = clock.position(now);
        const jumpedForward = pos - lastPos > 2500;
        const jumpedBack = pos - lastPos < -4000;
        const jumped = jumpedForward || jumpedBack;
        lastPos = pos;
        if (lyrics && lyrics.synced && lyrics.synced.length) {
          const lead = 0.5;
          let idx = -1;
          for (let k = 0; k < lyrics.synced.length; k++) {
            const L = lyrics.synced[k];
            const prev = lyrics.synced[k - 1];
            const gap = k === 0 || !prev || !prev.text || L.t_ms - prev.t_ms > lead * 2500;
            if (L.t_ms <= pos + (gap ? lead * 1000 : 220)) idx = k;
            else break;
          }
          if (idx < lineIndex && lineIndex >= 0 && !jumped) {
            const cur = lyrics.synced[lineIndex];
            if (cur && pos > cur.t_ms - 800) idx = lineIndex;
          }
          if (idx !== lineIndex) {
            if (idx >= 0) buildLine(idx);
            else clearStage();
          }
        }
        for (const u of units) {
          if (!u.on && pos + (u.lead || 0) >= u.at) {
            u.on = true;
            u.el.classList.add("is-in");
            if (u.theme === "collide") {
              try {
                const a = u.el.animate(
                  [
                    { transform: u.start, opacity: 0, offset: 0 },
                    { transform: u.final, opacity: u.op, offset: 0.72 },
                    { transform: `${u.final} scale(1.03)`, opacity: u.op, offset: 0.86 },
                    { transform: u.final, opacity: u.op, offset: 1 },
                  ],
                  { duration: 1000, easing: "cubic-bezier(.1,.7,.3,1)", fill: "forwards" }
                );
                a.onfinish = () => {
                  u.el.style.transform = u.final;
                  u.el.style.opacity = String(u.op);
                  try { a.cancel(); } catch {}
                };
              } catch {
                u.el.style.transform = u.final;
                u.el.style.opacity = String(u.op);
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
        for (const w of wordSpans) {
          const at = s.wordSync ? w.at : lineStartAt;
          const visible = pos + 0.12 >= at;
          const on = pos >= at;
          w.el.classList.toggle("is-on", visible);
          if (on) hot = w.el;
        }
        for (const w of wordSpans) w.el.classList.toggle("is-hot", s.wordSync && w.el === hot);
        if (hot && hot !== lastHot) {
          lastHot = hot;
          applyWordFx(hot, hot.dataset.word || "");
        }
        if (s.glow && !root.classList.contains("lc-degraded")) {
          const react = Math.max(0, Math.min(1, (Number(s.reactivity) || 0) / 100));
          glow.style.opacity = String(
            Math.min(0.72, 0.16 + Math.min(0.2, (Number(s.intensity) || 55) / 500) + audio.low * 0.26 * react)
          );
        }
        renderHud();
      }

      function loop(now) {
        if (die()) return;
        animation = requestAnimationFrame(loop);
        const cap = s.fpsCap === 60 ? 60 : 30;
        const frameMs = 1000 / cap;
        if (now - lastFrame < frameMs) return;
        const delta = now - lastFrame;
        lastFrame = now;
        if (delta > 0 && delta < 200) frameAvg = frameAvg * 0.94 + delta * 0.06;
        if (!root.classList.contains("lc-degraded") && frameAvg > 45) {
          root.classList.add("lc-degraded");
          root.classList.remove("lc-glow-on");
          degradedEl.hidden = false;
        }
        updateFrame(now);
      }

      async function loadLyrics(tk) {
        if (!tk || !tk.title) {
          lyrics = null;
          clearStage();
          return;
        }
        const my = ++lyricsToken;
        lyrics = null;
        clearStage();
        try {
          const res = await ctx.native.lyricsGet(tk.title, tk.artist, tk.album, tk.duration_ms || 0);
          if (my !== lyricsToken || die()) return;
          lyrics = res || null;
          if (lyrics && lyrics.synced && CoreRef.prepLines) {
            lyrics = { ...lyrics, synced: CoreRef.prepLines(lyrics.synced, tk.duration_ms || 0) };
          }
        } catch {
          if (my === lyricsToken) lyrics = null;
        }
        if (die()) return;
        const hasSynced = !!(lyrics && lyrics.synced && lyrics.synced.length);
        const hidden = data.hiddenSongs[trackKey] === true;
        if (!hasSynced) {
          clearStage();
          empty.innerHTML = hidden
            ? `<div class="lc-empty-card"><h2>Hidden for this song</h2><p>${ctx.escapeHtml(tk.title)}</p><button class="btn ghost" data-lc="unhide">Show lyrics</button></div>`
            : `<div class="lc-empty-card"><h2>${ctx.escapeHtml(tk.title)}</h2><p>${ctx.escapeHtml(tk.artist || "")}</p><p class="muted">${lyrics && lyrics.instrumental ? "Instrumental" : "No synced lyrics found"}</p></div>`;
          empty.hidden = false;
          hiddenNotice = hidden;
        } else {
          empty.hidden = true;
          hiddenNotice = false;
        }
        lineIndex = -2;
      }

      async function ensureCover(t) {
        if (!t || t.art || t._coverPending || !t.title) return;
        t._coverPending = true;
        try {
          const c = await ctx.native.mediaCoverLookup(t.title, t.artist, t.duration_ms || 0);
          if (c && track === t && c.art) {
            t.art = c.art;
            t.accent = c.accent || t.accent;
            t.secondary = c.secondary || t.secondary;
            setAccent();
            setBackground();
          }
        } catch {
          /* artwork is optional */
        }
      }

      async function ensurePalette(t) {
        if (!t || t.accent || !t.art || !/^https?:/i.test(t.art) || t._palettePending) return;
        t._palettePending = true;
        try {
          const p = await ctx.native.spotifyCoverPalette(t.art);
          if (p && track === t) {
            t.accent = p.accent || "";
            t.secondary = p.secondary || "";
            setAccent();
          }
        } catch {
          /* palette is optional */
        }
      }

      function applyTrack(next, at) {
        if (die() || !next || !next.title) return;
        applyCount++;
        const key = window.LyricsUtil
          ? window.LyricsUtil.trackKey(next)
          : `${next.title}|${next.artist}|${next.album}|${next.duration_ms}`;
        const changed = key !== trackKey;
        if (changed) {
          changeCount++;
          trackKey = key;
          track = next;
          lastLayout = "";
          lastPos = 0;
          CoreRef.resetStream?.();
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
          freeze(on) {
            debugFreeze = !!on;
          },
          setTrack(next) {
            track = next;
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

      function onSpectrum(payload) {
        if (!payload) return;
        const low = Math.max(0, Number(payload.low) || 0);
        const mid = Math.max(0, Number(payload.mid) || 0);
        const high = Math.max(0, Number(payload.high) || 0);
        const rms = Math.max(0, Number(payload.rms) || 0);
        audio.avg = audio.avg ? audio.avg * 0.92 + low * 0.08 : low;
        const gain = Math.max(0.6, Math.min(4, 0.2 / (audio.avg || 0.05)));
        audio.low = Math.min(2, low * gain);
        audio.mid = Math.min(2, mid * gain);
        audio.high = Math.min(2, high * gain);
        audio.rms = Math.min(2, rms * gain);
        root.style.setProperty("--lc-bass", String(audio.low));
        const now = performance.now();
        if (s.reactivity > 0 && audio.low > Math.max(0.35, audio.avg * gain * 1.55) && now - audio.lastKick > 180) {
          audio.lastKick = now;
          pulseGlow(0.9);
        }
      }

      function pulseGlow(strength) {
        if (reduced || s.lowPower || s.reactivity <= 0) return;
        const k = (Number(s.reactivity) || 60) / 100;
        try {
          glow.animate(
            [
              { transform: "translate(-50%, -50%) scale(1)", opacity: 0.3 },
              { transform: `translate(-50%, -50%) scale(${1 + 0.18 * strength * k})`, opacity: 0.65 },
              { transform: "translate(-50%, -50%) scale(1)", opacity: 0.3 },
            ],
            { duration: 520, easing: "cubic-bezier(.2,.8,.3,1)" }
          );
        } catch {
          /* optional */
        }
      }

      function startAudio() {
        if (!window.__TAURI__ || !window.__TAURI__.event) return;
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
      let debugFreeze = false;
      async function pollMedia() {
        if (debugFreeze) return;        if (die()) return;
        const seq = ++mediaSeq;
        let info = null;
        try {
          info = await ctx.native.mediaNowPlaying(s.sessionId || "");
        } catch {
          info = null;
        }
        if (die() || seq !== mediaSeq) return;
        if (info && info.title) {
          applyTrack(normalizeMedia(info, lastSpotify), performance.now());
        } else if (!lastSpotify) {
          track = null;
          trackKey = "";
          clearStage();
          empty.innerHTML = `<div class="lc-empty-card"><div class="lc-empty-disc" aria-hidden="true"></div><h2>LyricalCinema</h2><p>Play something in any Windows player.</p><p class="muted">Spotify, VLC, a browser, Media Player — SMTC is enough.</p></div>`;
          empty.hidden = false;
          hud.hidden = true;
        }
      }

      function nudge(delta) {
        if (!track) return;
        const key = window.LyricsUtil
          ? window.LyricsUtil.trackKey(track)
          : `${track.title}|${track.artist}|${track.album}|${track.duration_ms}`;
        if (!ctx.state.lyricsOffsets || typeof ctx.state.lyricsOffsets !== "object") ctx.state.lyricsOffsets = {};
        const next = Math.max(-5000, Math.min(5000, (Number(ctx.state.lyricsOffsets[key]) || 0) + delta));
        ctx.state.lyricsOffsets[key] = next;
        refreshOffsetUI();
        ctx.saveState();
        lineIndex = -2;
      }

      root.addEventListener("click", (e) => {
        const btn = e.target.closest?.("[data-lc]");
        if (!btn) return;
        const action = btn.dataset.lc;
        if (action === "earlier") nudge(-100);
        else if (action === "later") nudge(100);
        else if (action === "reset") {
          if (track) {
            const key = window.LyricsUtil.trackKey(track);
            delete ctx.state.lyricsOffsets?.[key];
            refreshOffsetUI();
            ctx.saveState();
            lineIndex = -2;
          }
        } else if (action === "reload") {
          void loadLyrics(track);
        } else if (action === "import") {
          if (track) {
            void (async () => {
              try {
                const res = await ctx.native.lyricsImportLocal(
                  track.title,
                  track.artist,
                  track.album,
                  track.duration_ms || 0
                );
                if (res && res.synced && res.synced.length) {
                  lyrics = res;
                  delete data.hiddenSongs[trackKey];
                  empty.hidden = true;
                  lineIndex = -2;
                  ctx.saveState();
                }
              } catch (e) {
                console.error("Import LRC failed", e);
              }
            })();
          }
        } else if (action === "hide") {
          if (trackKey) data.hiddenSongs[trackKey] = true;
          ctx.saveState();
          void loadLyrics(track);
        } else if (action === "unhide") {
          if (trackKey) delete data.hiddenSongs[trackKey];
          ctx.saveState();
          void loadLyrics(track);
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
        if (unlistenSpectrum) {
          try {
            unlistenSpectrum();
          } catch {}
          unlistenSpectrum = null;
        }
        void ctx.native.cinemaAudioStop().catch(() => {});
      });

      let resizeT = 0;
      const onResize = () => {
        clearTimeout(resizeT);
        resizeT = setTimeout(() => {
          if (die()) return;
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
      root.classList.toggle("lc-glow-on", !!s.glow);
      root.classList.toggle("lc-drift", s.camera === "drift" && !reduced);
      root.style.setProperty("--lc-info-size", String((Number(s.infoSize) || 100) / 100));
      root.style.setProperty("--lc-hud-lift", String(Number(s.hudLift) || 0));
      root.style.setProperty("--lc-clock-size", String((Number(s.clockSize) || 100) / 100));
      startAudio();
      if (s.clock24 !== undefined) clockEl.textContent = clockText(s.clock24);
      mediaTimer = setInterval(pollMedia, 500);
      ctx.addTimer(container, () => clearInterval(mediaTimer));
      pollMedia();
      lastFrame = performance.now();
      animation = requestAnimationFrame(loop);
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
