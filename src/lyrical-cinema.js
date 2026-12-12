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
    intensity: 55,
    wordSync: true,
    carry: true,
    camera: "drift",
    background: "art",
    glow: true,
    autoAccent: true,
    accent: "#ff9a62",
    dim: 55,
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
    if (!["off", "drift"].includes(s.camera)) s.camera = "drift";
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
      let lineStartAt = 0;
      let units = [];
      let wordSpans = [];
      let animation = 0;
      let lastArt = "";
      let frameAvg = 16;
      let lastFrame = 0;
      let hiddenNotice = false;
      let lastSpotify = null;
      const clock = new CoreRef.LyricsClock();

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
        const accent = s.autoAccent && track && track.accent ? track.accent : s.accent;
        root.style.setProperty("--lc-accent", accent);
        const second = (track && track.secondary) || accent;
        root.style.setProperty("--lc-accent-2", second);
        root.style.setProperty("--lc-dim", String((Number(s.dim) || 55) / 100));
      }

      function setBackground() {
        if (!track) return;
        if (s.background === "solid") {
          bg.style.backgroundImage = "none";
          bg.style.background = `linear-gradient(160deg, ${track.accent || s.accent}, #050507)`;
          return;
        }
        if (track.art) {
          if (track.art !== lastArt) {
            lastArt = track.art;
            bg.style.backgroundImage = `url("${track.art.replace(/"/g, '\\"')}")`;
            cover.style.backgroundImage = bg.style.backgroundImage;
          }
        } else {
          bg.style.backgroundImage = "none";
          bg.style.background = `radial-gradient(80% 80% at 50% 20%, ${track.accent || s.accent}44, #050507 70%)`;
        }
      }

      function renderHud() {
        hud.hidden = !s.showInfo;
        const paused = !track || !track.playing;
        const showClock = s.idleClock && paused && s.pauseMode === "clock";
        clockEl.hidden = !showClock;
        if (showClock) clockEl.textContent = clockText(s.clock24);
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

      function buildLine(index) {
        if (!lyrics || !lyrics.synced || !lyrics.synced.length) return;
        const line = lyrics.synced[index];
        if (!line) return;
        const next = lyrics.synced[index + 1];
        const text = line.text || "";
        const tokens = CoreRef.tokenizeLine(text);
        const times = CoreRef.wordTimesForLine(line, next).map((t) => t + totalOffset());
        const lineStart = Number(line.t_ms) || 0;
        const transition =
          s.transition && s.transition !== "mixed" && CoreRef.transitions.includes(s.transition)
            ? s.transition
            : CoreRef.chooseTransition(text, null);
        const composed = CoreRef.composeLine(text, {
          layout: s.layout === "auto" ? null : s.layout,
          repetition: 0,
        });

        const outgoing = lineEl;
        if (outgoing) {
          outgoing.classList.add("lc-out");
          setTimeout(() => outgoing.remove(), 420);
        }
        lineEl = document.createElement("div");
        lineEl.className = "lc-line";
        units = [];
        wordSpans = [];

        // A unit may contain several words; distribute the token timings in order.
        let tokenCursor = 0;
        for (const u of composed.units) {
          const unitEl = document.createElement("div");
          unitEl.className = `lc-unit lc-t-${transition}`;
          if (u.echo) unitEl.classList.add("lc-echo");
          if (u.font === "serif") unitEl.classList.add("lc-font-serif");
          if (u.font === "mono") unitEl.classList.add("lc-font-mono");
          unitEl.style.left = `${u.x}%`;
          unitEl.style.top = `${u.y}%`;
          unitEl.style.setProperty("--lc-size", `${u.size}vmin`);
          unitEl.style.setProperty("--lc-rot", `${u.rotate || 0}deg`);
          unitEl.style.setProperty("--lc-scale", String(u.scale || 1));
          unitEl.style.fontWeight = String(u.weight || 800);
          unitEl.style.animationDelay = `${Math.max(0, (times[tokenCursor] || lineStart) - lineStart)}ms`;
          const parts = CoreRef.tokenizeLine(u.text);
          parts.forEach((word) => {
            const span = document.createElement("span");
            span.className = "lc-w";
            span.textContent = word;
            const at = times[tokenCursor] ?? lineStart;
            span.dataset.at = String(at);
            span.dataset.wi = String(tokenCursor);
            unitEl.appendChild(span);
            unitEl.appendChild(document.createTextNode(" "));
            wordSpans.push(span);
            tokenCursor++;
          });
          const first = times[tokenCursor - parts.length] ?? lineStart;
          unitEl.dataset.at = String(first);
          lineEl.appendChild(unitEl);
          units.push(unitEl);
        }
        const firstAt = times.length ? times[0] : lineStart;
        lineStartAt = firstAt;
        stage.appendChild(lineEl);

        lineIndex = index;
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
        if (lyrics && lyrics.synced && lyrics.synced.length) {
          const idx = window.LyricsUtil
            ? window.LyricsUtil.activeIndex(lyrics.synced, pos)
            : -1;
          if (idx !== lineIndex) {
            if (idx >= 0) buildLine(idx);
            else clearStage();
          }
        }
        for (const u of units) {
          const at = Number(u.dataset.at) || 0;
          u.classList.toggle("is-in", pos >= at);
        }
        for (const w of wordSpans) {
          const at = s.wordSync ? Number(w.dataset.at) || 0 : lineStartAt;
          const on = pos >= at;
          w.classList.toggle("is-on", on);
          w.classList.toggle("is-past", on && (s.wordSync ? pos >= at + 900 : false));
        }
        if (s.glow && !root.classList.contains("lc-degraded")) {
          glow.style.opacity = String(0.18 + Math.min(0.24, (Number(s.intensity) || 55) / 420));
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
        const key = window.LyricsUtil
          ? window.LyricsUtil.trackKey(next)
          : `${next.title}|${next.artist}|${next.album}|${next.duration_ms}`;
        const changed = key !== trackKey;
        if (changed) {
          trackKey = key;
          track = next;
          setAccent();
          setBackground();
          refreshOffsetUI();
          void loadLyrics(next);
        } else {
          track = next;
        }
        if (track.art !== lastArt || changed) setBackground();
        void ensurePalette(track);
        if (clock.durationMs !== next.duration_ms || changed) clock.durationMs = next.duration_ms;
        if (changed) clock.reset(next.position_ms, next.playing, at, next.duration_ms);
        else clock.sample(next.position_ms, next.playing, at, next.duration_ms);
        setAccent();
      }

      let mediaTimer = 0;
      let mediaSeq = 0;
      async function pollMedia() {
        if (die()) return;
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
      });

      setAccent();
      root.classList.toggle("lc-glow-on", !!s.glow);
      root.classList.toggle("lc-drift", s.camera === "drift" && !reduced);
      if (s.clock24 !== undefined) clockEl.textContent = clockText(s.clock24);
      mediaTimer = setInterval(pollMedia, 1000);
      ctx.addTimer(container, () => clearInterval(mediaTimer));
      pollMedia();
      lastFrame = performance.now();
      animation = requestAnimationFrame(loop);
    },

    unmount(container, ctx) {
      // Timers/rAF are registered through addTimer; clearBodyTimers runs on slot
      // switch. This is the belt-and-braces path for a direct unmount call.
      if (ctx?.clearBodyTimers) ctx.clearBodyTimers(container);
      container.innerHTML = "";
    },
  };
})();
