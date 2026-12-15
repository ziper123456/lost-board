/**
 * LyricalCinema core — ported kinetic layout engine.
 *
 * The composition functions and transition set are ported from the owner's
 * Kinetic Lyrics wallpaper and adapted to run inside lost-board's stage:
 * pixel coordinates measured against the live stage size.
 *
 * Pure-ish: the host passes a `measure(text, font)` function. Node tests use a
 * canvas/approximate fallback.
 */
(function (root) {
  "use strict";

  const FONTS = ["f-cond", "f-black", "f-impact", "f-serif", "f-mono"];
  const SMALL = new Set(
    "a an the to of in on at by for and or but so if is am are was be i my me you your we our it its it's i'm i'll you're that this with from as up oh ooh yeah no do don't can just like".split(
      " "
    )
  );
  const isSmall = (w) => SMALL.has(w.toLowerCase().replace(/[^\p{L}']/gu, ""));
  const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
  const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
  const SEG = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;

  let W = 1920;
  let H = 1080;
  let RNG = null;
  let measureImpl = null;
  let FONT_BIAS = null;
  const FONT_W = {
    calm: { "f-serif": 3, "f-mono": 2, "f-cond": 2, "f-black": 0.6, "f-impact": 0.3 },
    intense: { "f-impact": 3, "f-black": 2.5, "f-cond": 2, "f-serif": 0.4, "f-mono": 0.5 },
  };
  const RR = () => (RNG ? RNG() : Math.random());
  const rnd = (a, b) => a + RR() * (b - a);
  // Transitions in the original use Math.random directly, independent of the
  // seeded composition RNG, so repeated lines do not always move the same way.
  const trnd = (a, b) => a + Math.random() * (b - a);
  const tpick = (a) => a[Math.floor(Math.random() * a.length)];
  const pick = (a) => {
    if (FONT_BIAS && a.length > 1 && typeof a[0] === "string" && a[0].startsWith("f-")) {
      const weights = a.map((f) => FONT_W[FONT_BIAS][f] ?? 1);
      const total = weights.reduce((x, y) => x + y, 0);
      let r = RR() * total;
      for (let i = 0; i < a.length; i++) {
        r -= weights[i];
        if (r <= 0) return a[i];
      }
      return a[a.length - 1];
    }
    return a[Math.floor(RR() * a.length)];
  };
  const shuffle = (a) => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(RR() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const hashStr = (t) => {
    let h = 2166136261;
    for (const c of String(t)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return h >>> 0;
  };
  const seeded = (seed) => () => {
    seed = seed + 0x6d2b79f5 | 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t = t + Math.imul(t ^ (t >>> 7), t | 61) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  function fallbackMeasure(text, font) {
    const scale = font === "f-impact" ? 0.48 : font === "f-serif" ? 0.5 : font === "f-mono" ? 0.62 : 0.55;
    return { w: Math.max(1, String(text).length * 100 * scale), h: 90 };
  }
  function measure(text, font) {
    return measureImpl ? measureImpl(text, font) : fallbackMeasure(text, font);
  }

  function chunk(ids, words, max) {
    const rows = [];
    let cur = [];
    let len = 0;
    for (const i of ids) {
      const l = words[i].length;
      if (cur.length && len + l > max) {
        rows.push(cur);
        cur = [];
        len = 0;
      }
      cur.push(i);
      len += l + 1;
    }
    if (cur.length) rows.push(cur);
    return rows;
  }

  function tokenize(text) {
    const value = String(text ?? "");
    if (!CJK.test(value)) return value.split(/\s+/).filter(Boolean);
    const out = [];
    if (SEG) {
      for (const sg of SEG.segment(value)) {
        const t = sg.segment.trim();
        if (!t) continue;
        if (!sg.isWordLike && out.length && /^[\p{P}\p{S}]+$/u.test(t)) {
          out[out.length - 1] += t;
          continue;
        }
        out.push(t);
      }
    } else for (const ch of String(text).replace(/\s+/g, "")) out.push(ch);
    const cjkOnly = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+$/u;
    const m = [];
    for (const t of out) {
      const prev = m[m.length - 1];
      if (
        prev &&
        prev.length < 2 &&
        cjkOnly.test(prev) &&
        CJK.test(t) &&
        t.length < 2
      ) {
        m[m.length - 1] += t;
      } else {
        m.push(t);
      }
    }
    return m;
  }

  const STREAM = { path: null };

  const PHASES = ["right", "down", "diag", "vert", "wheel", "wave", "crescendo", "rise", "slam", "arc"];
  const PH_VERT = ["down", "vert", "slam"];

  function compStream(words, ctx) {
    let P = STREAM.path;
    if (!P) {
      const h = hashStr((ctx.title || ctx.text) + "|path" + (ctx.index || 0)) >>> 0;
      const phase = ["right", "diag", "right", "down"][h % 4];
      P = STREAM.path = {
        x: 0,
        y: 0,
        phase,
        n: 0,
        len: 2 + (h % 2),
        font: ["f-cond", "f-impact", "f-black"][(h >>> 3) % 3],
        lastWheel: -99,
        k: 0,
      };
    } else if (P.n >= P.len) {
      const h = hashStr(words.join(" ") + "|ph" + (ctx.index || 0)) >>> 0;
      let opts = PHASES.filter(
        (p) =>
          p !== P.phase &&
          !(p === "wheel" && ((ctx.index || 0) - P.lastWheel < 10 || P.phase === "vert")) &&
          !(p === "slam" && ((ctx.index || 0) - (P.lastSlam ?? -99) < 6 || words.length > 4)) &&
          !((p === "down" || p === "vert") && words.length > 8) &&
          !(p === "arc" && (ctx.index || 0) - (P.lastArc ?? -99) < 5)
      );
      const sec = ctx.section && ctx.section.type;
      const nsec = ctx.nextSection && ctx.nextSection.type;
      const build = sec === "pre" || (nsec === "chorus" && sec !== "chorus");
      const big = sec === "chorus" || ctx.fontBias === "intense";
      const calm = sec === "verse" && ctx.fontBias === "calm";
      const pref = build ? ["crescendo", "rise"] : big ? ["slam", "diag", "wave", "crescendo"] : calm ? ["wave", "arc", "down", "right"] : null;
      const pp = pref && opts.filter((p) => pref.includes(p));
      let np = pp && pp.length && (h >>> 8) % 10 < 7 ? pp[(h >>> 12) % pp.length] : opts[h % opts.length];
      if (np === "slam" && words.length > 4) np = "crescendo";
      const b = H * 0.15;
      const wasV = PH_VERT.includes(P.phase);
      const isV = PH_VERT.includes(np);
      if (isV) {
        P.y += b * 1.25;
        if (!wasV) P.x -= H * 0.3;
      } else {
        P.y += b * 0.9;
        if (P.phase === "wheel" || P.phase === "arc") P.y -= b * 0.9;
        if (wasV) P.x = Math.max(P.x, P.ex || P.x) + b * 0.4;
        if (np === "rise") P.y += b * 1.2;
      }
      P.phase = np;
      P.n = 0;
      P.len = np === "wheel" || np === "arc" ? 1 : np === "slam" ? 1 + ((h >>> 4) % 2) : 1 + ((h >>> 4) % 3);
      if (np === "wheel") P.lastWheel = ctx.index || 0;
      if (np === "slam") P.lastSlam = ctx.index || 0;
      if (np === "arc") P.lastArc = ctx.index || 0;
    }
    P.n++;
    P.k++;
    if ((P.phase === "wheel" || P.phase === "arc") && P.n === 1) P.x = Math.max(P.x, P.ex || P.x) + H * 0.15;
    const font = P.font || "f-black";
    const base = H * 0.15;
    const us = [];
    const mm = words.map((w) => measure(w, font));
    let longest = 0;
    words.forEach((w, i) => {
      if (w.length > words[longest].length) longest = i;
    });
    const unitU = (i, fs, x, y, r, mods, fx, fy) => ({
      ids: [i],
      font,
      fs,
      x,
      y,
      r,
      mods,
      from: { x: x + fx, y: y + fy, r, s: 1 },
    });
    const ph = P.phase;
    let wheel = null;
    if (ph === "right") {
      let x = P.x;
      words.forEach((w, i) => {
        const fs = base * (i === longest ? 1.45 : 1);
        const ww = (mm[i].w * fs) / 100;
        us.push(unitU(i, fs, x + ww / 2, P.y, 0, i === longest ? "acc" : "", W * 0.08, 0));
        x += ww * (i === longest ? 1.12 : 1) + base * 0.32;
      });
      P.x = x + base * 0.25;
    } else if (ph === "down") {
      let y = P.y;
      words.forEach((w, i) => {
        const fs = Math.min((H * 0.2), (W * 0.3 * 100) / mm[i].w);
        const ww = (mm[i].w * fs) / 100;
        const hh = (mm[i].h * fs) / 100;
        us.push(unitU(i, fs, P.x + ww / 2, y + hh * 0.42, 0, i === longest ? "acc" : i % 3 === 2 ? "outline" : "", 0, H * 0.08));
        y += hh * 0.84;
      });
      P.y = y + base * 0.1;
    } else if (ph === "diag") {
      let x = P.x;
      let y = P.y;
      words.forEach((w, i) => {
        const fs = base * (i === longest ? 1.3 : 1);
        const ww = (mm[i].w * fs) / 100;
        const hh = (mm[i].h * fs) / 100;
        us.push(unitU(i, fs, x + ww / 2, y, 0, i === longest ? "acc" : "", W * 0.05, H * 0.05));
        x += ww * (i === longest ? 0.75 : 0.66) + base * 0.18;
        y += hh * 0.74;
      });
      P.x = x;
      P.y = y;
    } else if (ph === "vert") {
      let y = P.y;
      words.forEach((w, i) => {
        const fs = base * (i === longest ? 1.35 : 1.05);
        const ww = (mm[i].w * fs) / 100;
        us.push(unitU(i, fs, P.x, y + ww / 2, 90, i === longest ? "acc" : "", 0, H * 0.1));
        y += ww + base * 0.3;
      });
      P.y = y + base * 0.2;
    } else if (ph === "wave") {
      let x = P.x;
      let a = P.wv || 0;
      const amp = H * 0.11;
      words.forEach((w, i) => {
        const fs = base * (i === longest ? 1.3 : 0.95);
        const ww = (mm[i].w * fs) / 100;
        const mid = a + ww / (base * 2.2);
        const y = P.y + Math.sin(mid) * amp;
        const sl = (Math.atan((Math.cos(mid) * amp) / (base * 2.2)) * 180) / Math.PI * 0.7;
        us.push(unitU(i, fs, x + ww / 2, y, sl, i === longest ? "acc" : "", 0, H * 0.08));
        x += ww * 1.06 + base * 0.42;
        a += (ww * 1.06 + base * 0.42) / (base * 2.2);
      });
      P.x = x + base * 0.2;
      P.wv = a;
    } else if (ph === "crescendo") {
      let x = P.x;
      const n = words.length;
      words.forEach((w, i) => {
        const fs = base * (0.55 + (1.35 * (n > 1 ? i / (n - 1) : 1)));
        const ww = (mm[i].w * fs) / 100;
        const hh = (mm[i].h * fs) / 100;
        us.push(unitU(i, fs, x + ww / 2, P.y + base * 0.45 - hh * 0.45, 0, i === n - 1 ? "acc" : "", W * 0.04, 0));
        x += ww + fs * 0.22;
      });
      P.x = x + base * 0.3;
    } else if (ph === "rise") {
      let x = P.x;
      let y = P.y;
      words.forEach((w, i) => {
        const fs = base * (i === longest ? 1.3 : 1);
        const ww = (mm[i].w * fs) / 100;
        const hh = (mm[i].h * fs) / 100;
        us.push(unitU(i, fs, x + ww / 2, y, 0, i === longest ? "acc" : "", 0, H * 0.06));
        x += ww * (i === longest ? 0.75 : 0.66) + base * 0.18;
        y -= hh * 0.74;
      });
      P.x = x;
      P.y = y;
    } else if (ph === "slam") {
      let y = P.y;
      words.forEach((w, i) => {
        const fs = Math.min((H * 0.34), (W * 0.6 * 100) / mm[i].w);
        const ww = (mm[i].w * fs) / 100;
        const hh = (mm[i].h * fs) / 100;
        us.push(unitU(i, fs, P.x + ww / 2, y + hh * 0.42, 0, i % 2 ? "outline" : "acc", 0, -H * 0.05));
        y += hh * 0.86;
      });
      P.y = y + base * 0.1;
    } else if (ph === "arc") {
      let fs = base * 0.95;
      let arc = words.reduce((a, w, i) => a + ((mm[i].w * fs) / 100) * (i === longest ? 1.12 : 1) + fs * 0.6, 0);
      let R = Math.max(H * 0.3, arc / (Math.PI * 0.92));
      if (R > H * 0.55) {
        fs *= (H * 0.55) / R;
        arc *= (H * 0.55) / R;
        R = H * 0.55;
      }
      const cx = P.x + R;
      const cy = P.y + R * 0.35;
      let th = Math.PI + (Math.PI - arc / R) / 2;
      words.forEach((w, i) => {
        const ww = ((mm[i].w * fs) / 100) * (i === longest ? 1.12 : 1);
        const step = (ww + fs * 0.6) / R;
        th += step / 2;
        const t = th;
        th += step / 2;
        us.push(unitU(i, fs, cx + R * Math.cos(t), cy + R * Math.sin(t), (t * 180) / Math.PI + 90, i === longest ? "acc" : "", 0, H * 0.05));
      });
      P.x = cx + R + base * 0.5;
      P.y = cy;
    } else {
      let fs = base * 0.95;
      let arc = words.reduce((a, w, i) => a + (mm[i].w * fs) / 100 + fs * 0.45, 0);
      let R = Math.max(H * 0.26, arc / (2 * Math.PI * 0.82));
      if (R > H * 0.4) {
        fs *= (H * 0.4) / R;
        arc *= (H * 0.4) / R;
        R = H * 0.4;
      }
      const cx = P.x + R;
      const cy = P.y;
      let th = -Math.PI / 2;
      wheel = { cx, cy, R };
      words.forEach((w, i) => {
        const ww = (mm[i].w * fs) / 100;
        const step = (ww + fs * 0.45) / R;
        th += step / 2;
        const t = th;
        th += step / 2;
        const u = unitU(i, fs, cx + R * Math.cos(t), cy + R * Math.sin(t), (t * 180) / Math.PI + 90, i === longest ? "acc" : "", 0, 0);
        u.theta = (t * 180) / Math.PI;
        us.push(u);
      });
      P.x = cx + R + base * 0.6;
      P.y = cy;
    }
    P.ex = Math.max(P.ex || -1e9, ...us.map((u) => u.x + (u.r === 90 ? u.fs * 0.5 : (measure(words[u.ids[0]], font).w * u.fs) / 200)));
    return { units: us, phase: ph, wheel };
  }

  function resetStream() {
    STREAM.path = null;
  }

  function compStack(words){
  const font=pick(['f-cond','f-impact','f-black']);
  const rows=chunk(words.map((_,i)=>i),words,words.length>6?14:9);
  const bw=W*rnd(.48,.64);
  const us=rows.map(r=>{const m=measure(r.map(i=>words[i]).join(' '),font);const fs=Math.min(100*bw/m.w,H*.34);return{ids:r,font,fs,w:m.w*fs/100,h:m.h*fs/100}});
  let tot=us.reduce((a,u)=>a+u.h,0);const k=Math.min(1,H*.78/tot);us.forEach(u=>{u.fs*=k;u.w*=k;u.h*=k});tot*=k;
  const align=pick(['left','center','right']),left=(W-bw*k)/2,acc=Math.floor(RR()*us.length);
  let y=(H-tot)/2;
  us.forEach((u,i)=>{
    u.y=y+u.h/2;y+=u.h;
    u.x=align==='left'?left+u.w/2:align==='right'?left+bw*k-u.w/2:W/2;
    u.r=0;u.mods=(i===acc?'acc ':'')+(i%2&&RR()<.6?'outline':'');
    const side=i%2?1:-1;u.from={x:u.x+side*W*.7,y:u.y,r:0,s:1};
  });
  return us;
}
function compHero(words){
  let hi=0;words.forEach((w,i)=>{if(w.length>words[hi].length)hi=i});
  const font=pick(['f-impact','f-cond','f-black','f-serif']);
  const m=measure(words[hi],font),fs=Math.min(100*W*.84/m.w,100*H*.5/m.h),h=m.h*fs/100,r=words.length>4?pick([0,0,-4,4]):pick([0,0,-4,4,-90]);
  const vert=r===-90, fsv=vert?Math.min(fs,100*H*.85/m.w):fs, hx=vert?W*.5:W/2;
  const us=[{ids:[hi],font,fs:fsv,x:hx,y:H/2,r,mods:pick(['','acc','outline','outline acc']),from:{x:hx,y:H/2,r:r+rnd(-20,20),s:2.8}}];
  const sm='f-mono',ids=words.map((_,i)=>i),before=ids.slice(0,hi),after=ids.slice(hi+1),hw=m.w*fs/100,off=vert?0:h/2+Math.abs(Math.sin(r*Math.PI/180))*hw/2,vh=m.h*fsv/100;
  const side=(grp,dir)=>{if(!grp.length)return;const mm=measure(grp.map(i=>words[i]).join(' '),sm);const f=Math.min(H*.045,100*W*.7/mm.w);
    const sw=mm.w*f/100,y=vert?H/2:H/2+dir*(off+f*.9), x=vert?W/2+dir*(vh/2+sw/2+W*.02):W/2;
    us.push({ids:grp,font:sm,fs:f,x,y,r:0,mods:'',from:{x,y:y+dir*70,r:0,s:1}})};
  side(before,-1);side(after,1);
  return us;
}
function compScatter(words){
  const cols=3,rows=3,cw=W*.8/cols,ch=H*.76/rows,cells=shuffle([...Array(9).keys()]);
  return words.map((w,i)=>{
    const c=cells[i%9],cx=W*.1+(c%cols+.5)*cw+rnd(-.06,.06)*cw,cy=H*.12+(Math.floor(c/cols)+.5)*ch+rnd(-.05,.05)*ch;
    const r=pick([0,0,0,-90,90,-7,7]),font=pick(['f-cond','f-serif','f-impact','f-black','f-mono']),m=measure(w,font),vert=Math.abs(r)===90;
    const fs=Math.min(100*(vert?ch*.9:cw*.88)/m.w,100*(vert?cw:ch)*.7/m.h,H*.3);
    return{ids:[i],font,fs,x:cx,y:cy,r,mods:pick(['','','outline','acc']),from:{x:cx+rnd(-120,120),y:cy+rnd(-120,120),r:r+rnd(-50,50),s:0}};
  });
}
function compDiag(words){
  const t=words.join(' '),font=pick(['f-cond','f-impact','f-black']),m=measure(t,font),r=pick([-12,-8,8,12]);
  const fs=Math.min(100*W*.95/m.w,100*H*.26/m.h),rad=r*Math.PI/180,dx=Math.cos(rad)*W,dy=Math.sin(rad)*W;
  const ox=-Math.sin(rad)*m.h*fs/100*1.02,oy=Math.cos(rad)*m.h*fs/100*1.02;
  const us=[{ids:words.map((_,i)=>i),font,fs,x:W/2,y:H/2,r,mods:pick(['','acc']),from:{x:W/2-dx,y:H/2-dy,r,s:1}}];
  for(const k of [-2,-1,1,2])us.push({deco:true,text:t,font,fs,x:W/2+k*ox,y:H/2+k*oy,r,op:.32/Math.abs(k),mods:'ghost',from:{x:W/2+k*ox+k*dx*.5,y:H/2+k*oy+k*dy*.5,r,s:1}});
  return us;
}
// one clean line
function compCenter(words){
  const f=pick(['f-cond','f-black']),t=words.join(' '),m=measure(t,f),fs=Math.min(100*W*.86/m.w,100*H*.32/m.h);
  if(fs<H*.07&&words.length>3)return compStack(words);
  return[{ids:words.map((_,i)=>i),font:f,fs,x:W/2,y:H/2,r:0,mods:'',from:{x:W/2,y:H/2,r:0,s:1}}];
}
// poster flow: content words big, little words small, wrapped and centred
function compFlow(words){
  const bigF=pick(['f-cond','f-black','f-impact']),smF=pick(['f-serif','f-mono']),maxW=W*.84;
  const lay=base=>{const rows=[];let row=[],rw=0;
    words.forEach((w,i)=>{const sm=isSmall(w)&&words.length>2,f=sm?smF:bigF,fs=sm?base*.42:base,m=measure(w,f),ww=m.w*fs/100,hh=m.h*fs/100,gap=base*.16;
      if(row.length&&rw+gap+ww>maxW){rows.push({row,rw});row=[];rw=0}
      row.push({i,f,fs,ww,hh});rw+=(row.length>1?gap:0)+ww});
    if(row.length)rows.push({row,rw});return rows};
  let base=H*.4,rows;
  for(let k=0;k<30;k++){rows=lay(base);const th=rows.reduce((a,r)=>a+Math.max(...r.row.map(x=>x.hh)),0)*1.02;if(th<=H*.8&&rows.every(r=>r.rw<=maxW))break;base*=.9}
  const tot=rows.reduce((a,r)=>a+Math.max(...r.row.map(x=>x.hh))*1.02,0),us=[];let y=(H-tot)/2,longest=-1,lw=0;
  words.forEach((w,i)=>{if(!isSmall(w)&&w.length>lw){lw=w.length;longest=i}});
  for(const r of rows){const rh=Math.max(...r.row.map(x=>x.hh));let x=(W-r.rw)/2;
    for(const c of r.row){us.push({ids:[c.i],font:c.f,fs:c.fs,x:x+c.ww/2,y:y+rh-c.hh/2,r:0,mods:c.i===longest?'acc':'',from:{x:x+c.ww/2,y:y+rh-c.hh/2,r:0,s:1}});x+=c.ww+base*.16}
    y+=rh*1.02}
  return us;
}
// staircase: one word per step, stepping right and down
function compStair(words){
  const f=pick(['f-cond','f-black']),n=words.length,ms=words.map(w=>measure(w,f));
  const pad=Math.min(W,H)*.03;let fs=Math.min(100*(H*.84-pad*n)/n/ms[0].h,H*.3);
  for(let k=0;k<30;k++){const mw=Math.max(...ms.map(m=>m.w))*fs/100;if(mw<=W*.84-(n-1)*W*.03&&n*(ms[0].h*fs/100+pad)<=H*.86)break;fs*=.92}
  const rowH=ms[0].h*fs/100+pad,step=Math.max(0,(W*.84-Math.max(...ms.map(m=>m.w))*fs/100)/Math.max(1,n-1)),top=(H-rowH*n)/2;
  return words.map((w,i)=>{const ww=ms[i].w*fs/100,x=W*.08+i*step+ww/2,y=top+rowH*(i+.5);return{ids:[i],font:f,fs,x,y,r:0,mods:i%2?'outline':(i===n-1?'acc':''),from:{x,y,r:0,s:1}}});
}
// column: every word stretched to the same width
function compColumn(words){
  const f=pick(['f-cond','f-impact','f-black']),colW=W*rnd(.3,.42),cx=pick([W*.3,W/2,W*.7]);
  let us=words.map((w,i)=>{const m=measure(w,f);const fs=100*colW/m.w;return{ids:[i],font:f,fs,h:m.h*fs/100}});
  const pad=Math.min(W,H)*.025;
  let tot=us.reduce((a,u)=>a+u.h+pad,0);const k=Math.min(1,H*.86/tot);us.forEach(u=>{u.fs*=k;u.h*=k});tot=us.reduce((a,u)=>a+u.h+pad,0);
  let y=(H-tot)/2;
  return us.map((u,i)=>{const yy=y+u.h/2+pad/2;y+=u.h+pad;return{ids:u.ids,font:f,fs:u.fs,x:cx,y:yy,r:0,mods:i%3===1?'outline':(u.h===Math.max(...us.map(q=>q.h))?'acc':''),from:{x:cx,y:yy,r:0,s:1}}});
}
// split: first half top-left, second half bottom-right in a contrasting face
function compSplit(words){
  const h=Math.ceil(words.length/2),A=words.slice(0,h),B=words.slice(h),fa=pick(['f-serif','f-cond']),fb=fa==='f-serif'?pick(['f-cond','f-black']):'f-serif';
  const ma=measure(A.join(' '),fa),fsa=Math.min(100*W*.66/Math.max(1,ma.w),H*.3),wa=ma.w*fsa/100;
  const a={ids:A.map((_,i)=>i),font:fa,fs:fsa,x:W*.07+wa/2,y:H*.33,r:0,mods:'',from:{x:W*.07+wa/2,y:H*.33,r:0,s:1}};
  if(!B.length)return[a];
  const mb=measure(B.join(' '),fb),fsb=Math.min(100*W*.66/Math.max(1,mb.w),H*.3),wb=mb.w*fsb/100;
  return[a,
         {ids:B.map((_,i)=>i+h),font:fb,fs:fsb,x:W*.93-wb/2,y:H*.67,r:0,mods:'acc',from:{x:W*.93-wb/2,y:H*.67,r:0,s:1}}];
}
// grid: words in reading order on a tidy grid, alternating upright / turned
function compGrid(words){
  const n=words.length,cols=n<=4?2:3,rows=Math.ceil(n/cols),cw=W*.84/cols,ch=H*.8/rows,f=pick(['f-cond','f-black']);
  return words.map((w,i)=>{const c=i%cols,r=Math.floor(i/cols),turned=(i%4===3)&&w.length>3,m=measure(w,f);
    const fs=Math.min(100*(turned?ch:cw)*.86/m.w,100*(turned?cw:ch)*.72/m.h),x=W*.08+(c+.5)*cw,y=H*.1+(r+.5)*ch;
    return{ids:[i],font:f,fs,x,y,r:turned?-90:0,mods:i%3===2?'outline':'',from:{x,y,r:turned?-90:0,s:1}}});
}
// ---- controlled chaos ----
// words alternate horizontal / vertical, laid out left to right
function compZigzag(words){
  const f=pick(['f-cond','f-black','f-impact']),dir=pick([-90,90]),ms=words.map(w=>measure(w,f)),n=words.length,gap=.12;
  const foot=(fs)=>{let w=0,h=0;ms.forEach((m,i)=>{const v=i%2===1;w+=(v?m.h:m.w)*fs/100+(i?gap*fs:0);h=Math.max(h,(v?m.w:m.h)*fs/100)});return{w,h}};
  let fs=H*.5;for(let k=0;k<40;k++){const F=foot(fs);if(F.w<=W*.88&&F.h<=H*.84)break;fs*=.92}
  const F=foot(fs);let x=(W-F.w)/2;
  return words.map((w,i)=>{const v=i%2===1,m=ms[i],fw=(v?m.h:m.w)*fs/100;const cx=x+fw/2;x+=fw+gap*fs;
    return{ids:[i],font:f,fs,x:cx,y:H/2,r:v?dir:0,mods:v?(i%4===1?'acc':'outline'):'',from:{x:cx,y:H/2,r:v?dir:0,s:1}}});
}
// longest word runs vertically through the middle, the rest crosses it
function compCross(words){
  let li=0;words.forEach((w,i)=>{if(w.length>words[li].length)li=i});
  const sf=pick(['f-cond','f-impact']),hf=pick(['f-serif','f-black','f-mono']),dir=pick([-90,90]);
  const sm=measure(words[li],sf),sfs=Math.min(100*H*.9/sm.w,100*W*.22/sm.h),thick=sm.h*sfs/100;
  const sx=W*pick([.38,.5,.62]);
  const L=words.slice(0,li),Rr=words.slice(li+1),side=(arr,room)=>{if(!arr.length)return 0;const m=measure(arr.join(' '),hf);return Math.min(100*room/m.w,100*H*.18/m.h)};
  const roomL=sx-thick/2-W*.06,roomR=W-(sx+thick/2)-W*.06,fl=side(L,roomL),fr=side(Rr,roomR),gap=W*.02;
  const us=[{ids:[li],font:sf,fs:sfs,x:sx,y:H/2,r:dir,mods:'acc',from:{x:sx,y:H/2,r:dir,s:1}}];
  if(L.length){const w=measure(L.join(' '),hf).w*fl/100,x=sx-thick/2-gap-w/2;us.push({ids:L.map((_,i)=>i),font:hf,fs:fl,x,y:H/2,r:0,mods:'',from:{x,y:H/2,r:0,s:1}})}
  if(Rr.length){const w=measure(Rr.join(' '),hf).w*fr/100,x=sx+thick/2+gap+w/2;us.push({ids:Rr.map((_,i)=>i+li+1),font:hf,fs:fr,x,y:H/2,r:0,mods:'',from:{x,y:H/2,r:0,s:1}})}
  return us;
}
// one big word in the middle, the rest runs round the edges like a border
function compFrame(words){
  let li=0;words.forEach((w,i)=>{if(w.length>words[li].length)li=i});
  const rest=words.map((_,i)=>i).filter(i=>i!==li),f=pick(['f-mono','f-cond']),cf=pick(['f-black','f-serif','f-impact']);
  const mx=W*.06,my=H*.07,band=Math.min(W,H)*.1;
  const sides=[[],[],[],[]];rest.forEach((id,k)=>sides[Math.min(3,Math.floor(k*4/rest.length))].push(id));
  const geo=[{x:W/2,y:my+band/2,r:0,len:W-2*mx-2*band},{x:W-mx-band/2,y:H/2,r:90,len:H-2*my-2*band},{x:W/2,y:H-my-band/2,r:0,len:W-2*mx-2*band},{x:mx+band/2,y:H/2,r:-90,len:H-2*my-2*band}];
  const us=[];sides.forEach((ids,k)=>{if(!ids.length)return;const t=ids.map(i=>words[i]).join(' '),m=measure(t,f),g=geo[k];
    const fs=Math.min(100*g.len*.9/m.w,100*band*.8/m.h);us.push({ids,font:f,fs,x:g.x,y:g.y,r:g.r,mods:k===1?'acc':'',from:{x:g.x,y:g.y,r:g.r,s:1}})});
  const cm=measure(words[li],cf),cfs=Math.min(100*(W-2*mx-2*band)*.8/cm.w,100*(H-2*my-2*band)*.75/cm.h);
  us.push({ids:[li],font:cf,fs:cfs,x:W/2,y:H/2,r:0,mods:pick(['','outline']),from:{x:W/2,y:H/2,r:0,s:1}});
  return us;
}
// giant vertical word on one side, the rest stacked beside it
function compTower(words){
  let li=0;words.forEach((w,i)=>{if(w.length>words[li].length)li=i});
  const f=pick(['f-cond','f-impact']),left=pick([true,false]),m=measure(words[li],f),fs=Math.min(100*H*.92/m.w,100*W*.24/m.h),thick=m.h*fs/100;
  const tx=left?W*.05+thick/2:W*.95-thick/2;
  const us=[{ids:[li],font:f,fs,x:tx,y:H/2,r:left?-90:90,mods:'acc',from:{x:tx,y:H/2,r:left?-90:90,s:1}}];
  const rest=words.map((_,i)=>i).filter(i=>i!==li);if(!rest.length)return us;
  const rx0=left?tx+thick/2+W*.04:W*.06,rx1=left?W*.94:tx-thick/2-W*.04,rw=rx1-rx0;
  const sub=rest.map(i=>words[i]),w0=W,h0=H;W=rw;H=h0*.86;let st;try{st=compStack(sub)}finally{W=w0;H=h0}
  for(const u of st){u.ids=u.ids.map(k=>rest[k]);u.x+=rx0;u.y+=H*.07;u.from={x:u.x,y:u.y,r:u.r||0,s:1};us.push(u)}
  return us;
}
// mixed angles, faces and sizes — seeded, so it's the same every time
function compChaos(words){
  const n=words.length,cols=n<=4?2:n<=6?3:4,rows=Math.ceil(n/cols),cw=W*.86/cols,ch=H*.82/rows,cells=shuffle([...Array(cols*rows).keys()]);
  return words.map((w,i)=>{const c=cells[i],r=pick([0,0,0,90,-90,-7,7]),f=pick(['f-cond','f-serif','f-impact','f-black','f-mono']),m=measure(w,f),vert=Math.abs(r)===90;
    const big=.55+Math.min(.45,w.length/14);
    const fs=Math.min(100*(vert?ch:cw)*.92*big/m.w,100*(vert?cw:ch)*.8*big/m.h);
    const x=W*.07+(c%cols+.5)*cw,y=H*.09+(Math.floor(c/cols)+.5)*ch;
    return{ids:[i],font:f,fs,x,y,r,mods:pick(['','','outline','acc']),from:{x,y,r,s:1}}});
}
// ---- new layouts ----
// arc: the line bends along an arch (or a smile), every word tilted to follow the curve
function compArc(words){
  const f=pick(['f-cond','f-black','f-impact']),down=RR()<.35,ms=words.map(w=>measure(w,f)),n=words.length;
  const span=Math.min(100,46+n*9)*Math.PI/180,gap=.26;
  let fs=H*.42,R,L,hh;
  for(let k=0;k<50;k++){hh=ms[0].h*fs/100;L=ms.reduce((a,m)=>a+m.w*fs/100,0)+gap*fs*(n-1);R=L/span;
    const ew=2*R*Math.sin(span/2)+hh*1.1,eh=R*(1-Math.cos(span/2))+hh*1.5;if(ew<=W*.92&&eh<=H*.8)break;fs*=.95}
  const eh=R*(1-Math.cos(span/2))+hh,top=(H-eh)/2,us=[];
  const cy=down?top+eh-hh/2-R:top+hh/2+R;let acc=-span/2,big=0;
  ms.forEach((m,i)=>{if(m.w>ms[big].w)big=i});
  ms.forEach((m,i)=>{const ww=m.w*fs/100,a=acc+(ww/2)/R;acc+=(ww+gap*fs)/R;
    const x=W/2+R*Math.sin(a),y=down?cy+R*Math.cos(a):cy-R*Math.cos(a),r=(down?-a:a)*180/Math.PI;
    us.push({ids:[i],font:f,fs,x,y,r,mods:i===big?'acc':(i%3===1?'outline':''),from:{x:W/2,y:down?cy:cy,r:0,s:.2}})});
  return us;
}
// pyramid: a tip of one word widening into a base, each row a little bigger
function compPyramid(words){
  const f=pick(['f-cond','f-black','f-impact']),n=words.length,sizes=[];let left=n,k=1;
  while(left>0){sizes.push(Math.min(k,left));left-=k;k++}
  if(sizes.length>1&&sizes[sizes.length-1]<sizes[sizes.length-2]-1){const l=sizes.pop();sizes[sizes.length-1]+=l}
  const inv=RR()<.3;if(inv)sizes.reverse();   // upside-down: wide rows first, but words stay in reading order
  const rows=[];let i=0;for(const z of sizes){rows.push(words.slice(i,i+z).map((_,j)=>i+j));i+=z}
  const R=rows.length,us=rows.map((r,j)=>{const t=r.map(q=>words[q]).join(' '),m=measure(t,f),frac=R>1?(inv?1-j/(R-1):j/(R-1)):1,tw=W*(.34+.58*frac);
    const fs=Math.min(100*tw/m.w,100*H*.3/m.h);return{ids:r,font:f,fs,w:m.w*fs/100,h:m.h*fs/100}});
  let tot=us.reduce((a,u)=>a+u.h,0)*1.04;const sc=Math.min(1,H*.84/tot);us.forEach(u=>{u.fs*=sc;u.w*=sc;u.h*=sc});tot*=sc;
  let y=(H-tot)/2;const tip=inv?R-1:0;
  return us.map((u,j)=>{const yy=y+u.h/2;y+=u.h*1.04;return{ids:u.ids,font:u.font,fs:u.fs,x:W/2,y:yy,r:0,mods:j===tip?'acc':(j%2?'outline':''),from:{x:W/2,y:inv?-H*.2:H*1.2,r:0,s:1}}});
}
// big initial: the first letter as a giant drop-cap, the line set in a block beside it
function compInitial(words){
  const cf=pick(['f-serif','f-black','f-impact']),ch=(words[0].match(/\p{L}|\p{N}/u)||[words[0][0]])[0],cm=measure(ch,cf);
  const cfs=Math.min(100*H*.86/cm.h,100*W*.34/cm.w),cw=cm.w*cfs/100,left=RR()<.65;
  const cx=left?W*.05+cw/2:W*.95-cw/2;
  const us=[{deco:true,text:ch,font:cf,fs:cfs,x:cx,y:H/2,r:0,op:.9,mods:'acc',from:{x:cx,y:H/2,r:0,s:1.4}}];
  const rx0=left?cx+cw/2+W*.04:W*.05,rx1=left?W*.95:cx-cw/2-W*.04,rw=rx1-rx0,w0=W,h0=H;
  let st;W=rw;H=h0*.8;try{st=words.length<=3?compStair(words):compStack(words)}finally{W=w0;H=h0}
  for(const u of st){u.x+=rx0;u.y+=H*.1;u.from={x:u.x,y:u.y,r:u.r||0,s:1};u.mods=(u.mods||'').replace('acc','').trim();us.push(u)}
  return us;
}
// caps: one word per row like a magazine cover, rows alternate face, width and side
function compCaps(words){
  const fa=pick(['f-black','f-impact','f-cond']),fb=pick(['f-serif','f-mono']),n=words.length,pad=H*.012;
  let us=words.map((w,i)=>{const sm=isSmall(w)&&n>2,f=sm?fb:(i%2?fb:fa),m=measure(w,f),tw=sm?W*.22:(i%2?W*.5:W*.78);
    const fs=Math.min(100*tw/m.w,100*H*.34/m.h);return{ids:[i],font:f,fs,w:m.w*fs/100,h:m.h*fs/100,sm}});
  let tot=us.reduce((a,u)=>a+u.h+pad,0);const k=Math.min(1,H*.78/tot);us.forEach(u=>{u.fs*=k;u.w*=k;u.h*=k});tot=us.reduce((a,u)=>a+u.h+pad,0);
  let y=(H-tot)/2-H*.03,big=0;us.forEach((u,i)=>{if(u.fs*u.w>us[big].fs*us[big].w)big=i});
  return us.map((u,i)=>{const yy=y+u.h/2;y+=u.h+pad;const side=u.sm?.5:(i%2?.72:.32),x=Math.min(W*.95-u.w/2,Math.max(W*.05+u.w/2,W*side));
    return{ids:u.ids,font:u.font,fs:u.fs,x,y:yy,r:0,mods:i===big?'acc':(u.font===fb&&!u.sm?'':i%3===2?'outline':''),from:{x:i%2?W*1.3:-W*.3,y:yy,r:0,s:1}}});
}
// climb: words step up diagonally from one corner to the other, growing as they go
function compClimb(words){
  const f=pick(['f-cond','f-black','f-impact']),n=words.length,ms=words.map(w=>measure(w,f)),up=false,mir=RR()<.4,grow=i=>.55+.45*i/Math.max(1,n-1);
  let fs=H*.3;for(let k=0;k<40;k++){const mw=Math.max(...ms.map((m,i)=>m.w*fs*grow(i)/100)),th=ms.reduce((a,m,i)=>a+m.h*fs*grow(i)/100,0)*1.02;if(mw<=W*.62&&th<=H*.78)break;fs*=.93}
  const hs=ms.map((m,i)=>m.h*fs*grow(i)/100*1.02),ws=ms.map((m,i)=>m.w*fs*grow(i)/100),tot=hs.reduce((a,b)=>a+b,0);
  let y=up?(H+tot)/2:(H-tot)/2-H*.03;
  return words.map((w,i)=>{const t0=n>1?i/(n-1):.5,t=mir?1-t0:t0,x0=W*.06+ws[i]/2,x1=W*.94-ws[i]/2,x=x0+(x1-x0)*t,yy=up?y-hs[i]/2:y+hs[i]/2;y+=up?-hs[i]:hs[i];
    return{ids:[i],font:f,fs:fs*grow(i),x,y:yy,r:0,mods:i===n-1?'acc':(i%2?'outline':''),from:{x:x-W*.15,y:yy+(up?H*.2:-H*.2),r:0,s:1}}});
}
// wave: one row of words riding a gentle wave, tilted with the slope
function compWave(words){
  const f=pick(['f-cond','f-black','f-impact','f-serif']),n=words.length,ms=words.map(w=>measure(w,f)),gap=.42,ph=rnd(0,Math.PI);
  let fs=H*.3;for(let k=0;k<40;k++){const tw=ms.reduce((a,m)=>a+m.w*fs/100,0)+gap*fs*(n-1);if(tw<=W*.9&&ms[0].h*fs/100<=H*.3)break;fs*=.94}
  const tw=ms.reduce((a,m)=>a+m.w*fs/100,0)+gap*fs*(n-1),A=Math.min(H*.2,(H*.86-ms[0].h*fs/100)/2);let x=(W-tw)/2,big=0;
  ms.forEach((m,i)=>{if(m.w>ms[big].w)big=i});
  return words.map((w,i)=>{const ww=ms[i].w*fs/100,cx=x+ww/2;x+=ww+gap*fs;const t=(cx/W)*Math.PI*1.6+ph,y=H/2+A*Math.sin(t),r=Math.cos(t)*5;
    return{ids:[i],font:f,fs,x:cx,y,r,mods:i===big?'acc':(i%3===2?'outline':''),from:{x:cx,y:y+(i%2?H*.3:-H*.3),r:0,s:1}}});
}
// sandwich: first and last word huge top and bottom, the rest small in between
function compSandwich(words){
  const n=words.length,bf=pick(['f-black','f-impact','f-cond']),sf=pick(['f-mono','f-serif']);
  const big=(i,yf,fromY)=>{const m=measure(words[i],bf),fs=Math.min(100*W*.84/m.w,100*H*.34/m.h);return{ids:[i],font:bf,fs,x:W/2,y:H*yf,r:0,h:m.h*fs/100,mods:'',from:{x:W/2,y:fromY,r:0,s:1}}};
  const top=big(0,.25,-H*.3),bot=big(n-1,.75,H*1.3);bot.mods='acc';
  const mid=words.map((_,i)=>i).slice(1,-1),room=H*.5-(top.h+bot.h)/2,us=[top,bot];
  if(mid.length){const rows=chunk(mid,words,18),rh=Math.max(H*.03,room*.8/rows.length);
    rows.forEach((r,j)=>{const m=measure(r.map(i=>words[i]).join(' '),sf),fs=Math.min(100*W*.7/m.w,100*rh*.9/m.h),y=H/2+(j-(rows.length-1)/2)*rh;
      us.push({ids:r,font:sf,fs,x:W/2,y,r:0,mods:'',from:{x:W/2,y,r:0,s:0}})})}
  // keep the big words clear of the middle if it got crowded
  const midH=us.slice(2).reduce((a,u)=>a,0);top.y=Math.min(top.y,H/2-room/2-top.h/2+top.h*.02);bot.y=Math.max(bot.y,H/2+room/2+bot.h/2-bot.h*.02);
  return us.map(u=>{delete u.h;return u});
}
// billboard: the key word printed huge and faint behind, the full line crisp on top
function compBillboard(words){
  let k=0;words.forEach((w,i)=>{if(!isSmall(w)&&w.length>words[k].length||isSmall(words[k]))k=i});
  const df=pick(['f-black','f-impact']),dm=measure(words[k],df),dfs=Math.min(100*W*.96/dm.w,100*H*.7/dm.h);
  const us=[{deco:true,text:words[k],font:df,fs:dfs,x:W/2,y:H/2,r:0,op:.16,mods:'outline',from:{x:W/2,y:H/2,r:0,s:1.15}}];
  const w0=W,h0=H;let st;W=w0*.86;H=h0*.62;try{st=words.length<=3?compCenter(words):compStack(words)}finally{W=w0;H=h0}
  for(const u of st){u.x+=W*.07;u.y+=H*.19;u.from={x:u.x,y:u.y,r:0,s:1};us.push(u)}
  return us;
}
const upr=d=>{d=((d+180)%360+360)%360-180;return Math.abs(d)>90?d+(d>0?-180:180):d};
// ===== 15 prototype layouts =====
// spiral: the line winds inward, each word following the curve
function compSpiral(words){
  const f=pick(['f-cond','f-black','f-impact']),ms=words.map(w=>measure(w,f)),n=words.length,cx=W/2,cy=H/2,R0=Math.min(W,H)*.36,gap=.4,sx=Math.min(1.3,W*.4/(Math.min(W,H)*.36));
  let fs=H*.16,ok=false;
  for(let k=0;k<50&&!ok;k++){let th=-Math.PI*.95,R=R0;ok=true;
    for(const m of ms){const ww=m.w*fs/100+gap*fs;th+=ww/R;R=R0*(1-.42*(th+Math.PI*.95)/(Math.PI*2));if(R<R0*.4)ok=false}
    if(!ok)fs*=.93}
  let th=-Math.PI*.95,R=R0;const us=[];
  ms.forEach((m,i)=>{const ww=m.w*fs/100;const a=th+(ww/2)/R;th+=(ww+gap*fs)/R;R=R0*(1-.42*(th+Math.PI*.95)/(Math.PI*2));
    const rr=R0*(1-.42*(a+Math.PI*.95)/(Math.PI*2)),x=cx+rr*Math.cos(a)*sx,y=cy+rr*Math.sin(a);
    us.push({ids:[i],font:f,fs,x,y,r:upr(a*180/Math.PI+90),mods:i===n-1?'acc':(i%3===1?'outline':''),from:{x:cx,y:cy,r:0,s:.1}})});
  return us;
}
// corner: the line runs along the top edge and turns down the right side
function compCorner(words){
  const f=pick(['f-cond','f-black','f-impact']),n=words.length,h=Math.ceil(n/2),A=words.map((_,i)=>i).slice(0,h),B=words.map((_,i)=>i).slice(h);
  const ma=measure(A.map(i=>words[i]).join(' '),f),fa=Math.min(100*W*.72/ma.w,100*H*.24/ma.h),ha=ma.h*fa/100,wa=ma.w*fa/100;
  const us=[{ids:A,font:f,fs:fa,x:W*.05+wa/2,y:H*.07+ha/2,r:0,mods:'',from:{x:-W*.3,y:H*.07+ha/2,r:0,s:1}}];
  if(B.length){const mb=measure(B.map(i=>words[i]).join(' '),f),fb=Math.min(100*(H*.88-ha)/mb.w,100*W*.2/mb.h),hb=mb.h*fb/100,wb=mb.w*fb/100;
    us.push({ids:B,font:f,fs:fb,x:W*.95-hb/2,y:H*.07+ha+H*.03+wb/2,r:90,mods:'acc',from:{x:W*.95-hb/2,y:H*1.3,r:90,s:1}})}
  return us;
}
// echo: the line three times, small and faint growing to big and solid
function compEcho(words){
  const f=pick(['f-cond','f-black','f-impact']),t=words.join(' '),m=measure(t,f),fs=Math.min(100*W*.86/m.w,100*H*.22/m.h),h=m.h*fs/100;
  const us=[],y3=H*.5+h*.9;[[.5,.22,2.3],[.72,.45,1.25]].forEach(([k,op,d])=>{us.push({deco:true,text:t,font:f,fs:fs*k,x:W/2,y:y3-h*d,r:0,op,mods:'',from:{x:W/2,y:y3,r:0,s:k}})});
  us.push({ids:words.map((_,i)=>i),font:f,fs,x:W/2,y:y3,r:0,mods:'acc',from:{x:W/2,y:H*.5,r:0,s:.5}});
  return us;
}
// mirror: the line, with a faint upside-down reflection under it
function compMirror(words){
  const f=pick(['f-cond','f-black','f-serif','f-impact']),t=words.join(' '),m=measure(t,f),fs=Math.min(100*W*.86/m.w,100*H*.3/m.h),h=m.h*fs/100,y=H*.42;
  return[{ids:words.map((_,i)=>i),font:f,fs,x:W/2,y,r:0,mods:'',from:{x:W/2,y:y-H*.2,r:0,s:1}},
         {deco:true,text:t,font:f,fs,x:W/2,y:y+h*1.02,r:0,op:.28,mods:'mirror',from:{x:W/2,y:y+h*1.02+H*.2,r:0,s:1}}];
}
// quote: oversized quotation marks framing the line in a serif face
function compQuote(words){
  const f='f-serif',sw=measure(words.join(' '),f),rows=chunk(words.map((_,i)=>i),words,words.length>6?16:12);
  const qm=measure('“',f),qfs=Math.min(H*.55,100*H*.5/qm.h),qw=qm.w*qfs/100;
  const tw=W*.9-2*qw,us=[];let tot=0;const rs=rows.map(r=>{const m=measure(r.map(i=>words[i]).join(' '),f),fs=Math.min(100*tw/m.w,100*H*.22/m.h);tot+=m.h*fs/100;return{r,fs,h:m.h*fs/100}});
  const k=Math.min(1,H*.66/tot);let y=(H-tot*k)/2;
  rs.forEach((o,j)=>{const hh=o.h*k;us.push({ids:o.r,font:f,fs:o.fs*k,x:W/2,y:y+hh/2,r:0,mods:j===rs.length-1?'acc':'',from:{x:W/2,y:y+hh/2+H*.05,r:0,s:1}});y+=hh});
  us.push({deco:true,text:'“',font:f,fs:qfs,x:W*.05+qw/2,y:H*.3,r:0,op:.5,mods:'acc',from:{x:W*.05+qw/2,y:H*.3,r:0,s:1.3}});
  us.push({deco:true,text:'”',font:f,fs:qfs,x:W*.95-qw/2,y:H*.72,r:0,op:.5,mods:'acc',from:{x:W*.95-qw/2,y:H*.72,r:0,s:1.3}});
  return us;
}
// typewriter: small mono text set left like a page, with a block cursor at the end
function compTypewriter(words){
  const f='f-mono',rows=chunk(words.map((_,i)=>i),words,14);let fs=H*.14;
  for(let k=0;k<40;k++){const mw=Math.max(...rows.map(r=>measure(r.map(i=>words[i]).join(' '),f).w))*fs/100;if(mw<=W*.78&&rows.length*fs*1.25<=H*.7)break;fs*=.93}
  const lh=fs*1.25,top=(H-rows.length*lh)/2,x0=W*.12,us=[];let lastEnd=0,lastY=0;
  rows.forEach((r,j)=>{const t=r.map(i=>words[i]).join(' '),w=measure(t,f).w*fs/100,y=top+lh*(j+.5);us.push({ids:r,font:f,fs,x:x0+w/2,y,r:0,mods:j===rows.length-1?'acc':'',from:{x:x0+w/2,y,r:0,s:1}});lastEnd=x0+w;lastY=y});
  us.push({deco:true,text:'▌',font:f,fs,x:lastEnd+fs*.45,y:lastY,r:0,op:.8,mods:'acc',from:{x:lastEnd+fs*.45,y:lastY,r:0,s:1}});
  return us;
}
// headline: a small kicker above, a giant headline, a small line beneath
function compHeadline(words){
  const n=words.length;let k=0;words.forEach((w,i)=>{if(!isSmall(w)&&w.length>words[k].length||isSmall(words[k]))k=i});
  const before=words.map((_,i)=>i).slice(0,k),after=words.map((_,i)=>i).slice(k+1),hf=pick(['f-black','f-impact','f-cond']);
  const hm=measure(words[k],hf),hfs=Math.min(100*W*.86/hm.w,100*H*.42/hm.h),hh=hm.h*hfs/100,us=[{ids:[k],font:hf,fs:hfs,x:W/2,y:H/2,r:0,mods:'acc',from:{x:W/2,y:H/2,r:0,s:1.3}}];
  const side=(ids,dir,f)=>{if(!ids.length)return;const m=measure(ids.map(i=>words[i]).join(' '),f),fs=Math.min(100*W*.7/m.w,H*.07),y=H/2+dir*(hh/2+fs*.95);us.push({ids,font:f,fs,x:W/2,y,r:0,mods:'',from:{x:W/2,y:y+dir*H*.1,r:0,s:1}})};
  side(before,-1,'f-mono');side(after,1,'f-serif');return us;
}
// pillars: the line split into two tall vertical columns side by side
function compPillars(words){
  const f=pick(['f-cond','f-black','f-impact']),n=words.length,h=Math.ceil(n/2),G=[words.map((_,i)=>i).slice(0,h),words.map((_,i)=>i).slice(h)].filter(g=>g.length);
  const us=[];G.forEach((g,j)=>{const m=measure(g.map(i=>words[i]).join(' '),f),fs=Math.min(100*H*.84/m.w,100*W*.2/m.h),x=G.length>1?W*(j?.62:.38):W/2;
    us.push({ids:g,font:f,fs,x,y:H/2,r:-90,mods:j?'acc':'outline',from:{x,y:j?-H*.4:H*1.4,r:-90,s:1}})});
  return us;
}
// banners: each word hangs vertically from the top like a row of flags
function compBanners(words){
  const f=pick(['f-cond','f-impact','f-black']),n=words.length,ms=words.map(w=>measure(w,f)),cw=W*.86/n;
  let fs=Math.min(...ms.map(m=>Math.min(100*H*.78/m.w,100*cw*.85/m.h)));
  return words.map((w,i)=>{const len=ms[i].w*fs/100,x=W*.07+cw*(i+.5),y=H*.08+len/2;return{ids:[i],font:f,fs,x,y,r:90,mods:i%2?'outline':(len===Math.max(...ms.map(m=>m.w*fs/100))?'acc':''),from:{x,y:-len,r:90,s:1}}});
}
// fan: words radiate from a point at the bottom like rays
function compFan(words){
  const f=pick(['f-cond','f-black','f-impact']),n=words.length,ms=words.map(w=>measure(w,f)),ox=W/2,oy=H*.96,spread=Math.min(150,30+n*20)*Math.PI/180;
  let fs=H*.2;const maxW=Math.max(...ms.map(m=>m.w));for(let k=0;k<40;k++){if(maxW*fs/100+H*.12+ms[0].h*fs/100<=Math.min(H*.84,W*.42))break;fs*=.93}
  const inner=H*.12;
  return words.map((w,i)=>{const a=-Math.PI/2-spread/2+spread*(n>1?i/(n-1):.5),len=ms[i].w*fs/100,d=inner+len/2,x=ox+d*Math.cos(a),y=oy+d*Math.sin(a);
    return{ids:[i],font:f,fs,x,y,r:upr(a*180/Math.PI),mods:i===n-1?'acc':(i%2?'outline':''),from:{x:ox,y:oy,r:upr(a*180/Math.PI),s:.2}}});
}
// ransom: every word in a different face, size and slight tilt, packed into rows
function compRansom(words){
  const faces=['f-cond','f-serif','f-impact','f-black','f-mono'],maxW=W*.86,cfg=words.map((w,i)=>({f:faces[(i*3+hashStr(w))%faces.length],k:.6+((hashStr(w)>>>3)%50)/100,r:((hashStr(w)>>>5)%9)-4}));
  const lay=base=>{const rows=[];let row=[],rw=0;words.forEach((w,i)=>{const c=cfg[i],m=measure(w,c.f),fs=base*c.k,ww=m.w*fs/100,hh=m.h*fs/100,gap=base*.18;if(row.length&&rw+gap+ww>maxW){rows.push({row,rw});row=[];rw=0}row.push({i,c,fs,ww,hh});rw+=(row.length>1?gap:0)+ww});if(row.length)rows.push({row,rw});return rows};
  let base=H*.3,rows;for(let k=0;k<40;k++){rows=lay(base);const th=rows.reduce((a,r)=>a+Math.max(...r.row.map(x=>x.hh))*1.1,0);if(th<=H*.78&&rows.every(r=>r.rw<=maxW))break;base*=.92}
  const tot=rows.reduce((a,r)=>a+Math.max(...r.row.map(x=>x.hh))*1.1,0),us=[];let y=(H-tot)/2;
  for(const r of rows){const rh=Math.max(...r.row.map(x=>x.hh))*1.1;let x=(W-r.rw)/2;for(const c of r.row){us.push({ids:[c.i],font:c.c.f,fs:c.fs,x:x+c.ww/2,y:y+rh/2,r:c.c.r,mods:c.i%4===1?'acc':(c.i%4===3?'outline':''),from:{x:x+c.ww/2,y:y+rh/2,r:c.c.r*4,s:0}});x+=c.ww+base*.18}y+=rh}
  return us;
}
// tilt: a stacked block where each row leans the opposite way
function compTilt(words){
  const st=compStack(words);st.forEach((u,i)=>{u.r=i%2?3.5:-3.5;u.fs*=.92;u.from={x:u.x+(i%2?W*.6:-W*.6),y:u.y,r:u.r*3,s:1}});return st;
}
// bookends: first and last word stand vertical at the edges, the rest in the middle
function compBookends(words){
  const n=words.length,f=pick(['f-cond','f-impact']),cf=pick(['f-black','f-serif']);
  const side=(i,left)=>{const m=measure(words[i],f),fs=Math.min(100*H*.86/m.w,100*W*.16/m.h),th=m.h*fs/100,x=left?W*.04+th/2:W*.96-th/2;return{u:{ids:[i],font:f,fs,x,y:H/2,r:left?-90:90,mods:left?'':'acc',from:{x:left?-W*.2:W*1.2,y:H/2,r:left?-90:90,s:1}},th}};
  const a=side(0,true),b=side(n-1,false),mid=words.map((_,i)=>i).slice(1,-1),us=[a.u,b.u];
  if(mid.length){const x0=W*.04+a.th+W*.04,x1=W*.96-b.th-W*.04,w0=W,h0=H;let st;W=x1-x0;H=h0*.8;try{st=compStack(mid.map(i=>words[i]))}finally{W=w0;H=h0}
    for(const u of st){u.ids=u.ids.map(k=>mid[k]);u.x+=x0;u.y+=H*.1;u.from={x:u.x,y:u.y,r:0,s:1};u.mods=(u.mods||'').replace('acc','').trim();us.push(u)}}
  return us;
}
// diamond: rows grow then shrink, like a diamond
function compDiamond(words){
  const f=pick(['f-cond','f-black','f-impact']),n=words.length,sizes=[];let l=n,k=1,up=true;
  while(l>0){sizes.push(Math.min(k,l));l-=k;if(up&&k>=Math.ceil(Math.sqrt(n)))up=false;k+=up?1:-1;if(k<1)k=1}
  const rows=[];let i=0;for(const z of sizes){rows.push(words.slice(i,i+z).map((_,j)=>i+j));i+=z}
  const R=rows.length,mid=(R-1)/2,us=rows.map((r,j)=>{const m=measure(r.map(q=>words[q]).join(' '),f),frac=R>1?1-Math.abs(j-mid)/Math.max(1,mid):1,tw=W*(.3+.55*frac);const fs=Math.min(100*tw/m.w,100*H*.24/m.h);return{ids:r,fs,h:m.h*fs/100}});
  let tot=us.reduce((a,u)=>a+u.h,0)*1.04;const sc=Math.min(1,H*.82/tot);tot*=sc;let y=(H-tot)/2;
  return us.map((u,j)=>{const hh=u.h*sc,yy=y+hh/2;y+=hh*1.04;return{ids:u.ids,font:f,fs:u.fs*sc,x:W/2,y:yy,r:0,mods:Math.abs(j-mid)<.6?'acc':(j%2?'outline':''),from:{x:W/2,y:H/2,r:0,s:.2}}});
}
// ring: the first word large in the centre, the rest orbiting it on an ellipse
function compRing(words){
  const n=words.length,cf=pick(['f-black','f-impact','f-serif']),rf=pick(['f-cond','f-mono']),cm=measure(words[0],cf);
  const cfs=Math.min(100*W*.4/cm.w,100*H*.3/cm.h),us=[{ids:[0],font:cf,fs:cfs,x:W/2,y:H/2,r:0,mods:'acc',from:{x:W/2,y:H/2,r:0,s:.3}}];
  const rest=words.map((_,i)=>i).slice(1),rx=W*.38,ry=H*.36;
  rest.forEach((id,j)=>{const a=-Math.PI/2+j*2*Math.PI/rest.length,m=measure(words[id],rf),fs=Math.min(100*W*.2/m.w,H*.1),x=W/2+rx*Math.cos(a),y=H/2+ry*Math.sin(a);
    us.push({ids:[id],font:rf,fs,x,y,r:0,mods:j%2?'outline':'',from:{x:W/2,y:H/2,r:0,s:0}})});
  return us;
}

  const COMPS = {
    zigzag: compZigzag,
    cross: compCross,
    frame: compFrame,
    tower: compTower,
    chaos: compChaos,
    stack: compStack,
    hero: compHero,
    scatter: compScatter,
    diag: compDiag,
    center: compCenter,
    flow: compFlow,
    stair: compStair,
    column: compColumn,
    split: compSplit,
    grid: compGrid,
    arc: compArc,
    pyramid: compPyramid,
    initial: compInitial,
    caps: compCaps,
    climb: compClimb,
    wave: compWave,
    sandwich: compSandwich,
    billboard: compBillboard,
    spiral: compSpiral,
    corner: compCorner,
    echo: compEcho,
    mirror: compMirror,
    quote: compQuote,
    typewriter: compTypewriter,
    headline: compHeadline,
    pillars: compPillars,
    banners: compBanners,
    fan: compFan,
    ransom: compRansom,
    tilt: compTilt,
    bookends: compBookends,
    diamond: compDiamond,
    ring: compRing,
  };

  // Word-count guards from the original director.
  const FITS = {
    stair: (n) => n <= 7,
    column: (n) => n <= 7,
    grid: (n) => n <= 9,
    zigzag: (n) => n >= 2 && n <= 6,
    cross: (n) => n >= 3 && n <= 10,
    frame: (n) => n >= 4 && n <= 10,
    tower: (n) => n >= 3 && n <= 9,
    chaos: (n) => n >= 2 && n <= 9,
    arc: (n) => n >= 3 && n <= 8,
    pyramid: (n) => n >= 3 && n <= 10,
    caps: (n) => n >= 3 && n <= 7,
    climb: (n) => n >= 3 && n <= 7,
    wave: (n) => n >= 3 && n <= 7,
    sandwich: (n) => n >= 3 && n <= 12,
    billboard: (n) => n >= 2 && n <= 9,
    spiral: (n) => n >= 3 && n <= 5,
    corner: (n) => n >= 2 && n <= 10,
    echo: (n) => n >= 2 && n <= 7,
    mirror: (n) => n >= 2 && n <= 8,
    quote: (n) => n >= 3 && n <= 14,
    typewriter: (n) => n >= 2 && n <= 16,
    headline: (n) => n >= 2 && n <= 10,
    pillars: (n) => n >= 3 && n <= 10,
    banners: (n) => n >= 3 && n <= 7,
    fan: (n) => n >= 3 && n <= 5,
    ransom: (n) => n >= 3 && n <= 10,
    tilt: (n) => n >= 3 && n <= 10,
    bookends: (n) => n >= 3 && n <= 9,
    diamond: (n) => n >= 4 && n <= 12,
    ring: (n) => n >= 4 && n <= 7,
    initial: (n, words) =>
      n >= 2 &&
      n <= 12 &&
      /^[\p{L}\p{N}]/u.test((words && words[0]) || "") &&
      !RTL.test((words || []).join(" ")),
  };

  // Scene pools and palette/choreography metadata from the original.
  const SCENES = {
    verse: {
      region: (n) => (n % 2 ? { x: 0.04, y: 0.06, w: 0.64, h: 0.88 } : { x: 0.32, y: 0.06, w: 0.64, h: 0.88 }),
      layouts: ["flow", "stair", "split", "column", "grid", "caps", "initial", "climb", "sandwich", "typewriter", "quote", "corner", "tilt"],
      themes: ["fade", "rise", "wipe", "slam", "skew", "fly"],
      sat: 0.55,
      light: 0.85,
      bg: 0.8,
      pan: 0.035,
      push: 0.03,
      kick: 0.8,
      chaos: 0.6,
      hue: 0,
    },
    pre: {
      region: () => ({ x: 0.14, y: 0.1, w: 0.72, h: 0.8 }),
      layouts: ["center", "stack", "zigzag", "flow", "arc", "pyramid", "climb", "wave", "fan", "diamond"],
      themes: ["zoom", "stretch", "pop", "iris"],
      sat: 0.8,
      light: 1,
      bg: 0.95,
      pan: 0,
      push: 0.09,
      kick: 1,
      chaos: 0.8,
      hue: 0,
      ramp: true,
    },
    chorus: {
      region: () => ({ x: 0, y: 0, w: 1, h: 1 }),
      layouts: ["hero", "stack", "diag", "cross", "frame", "tower", "flow", "arc", "pyramid", "billboard", "wave", "headline", "banners", "ransom", "bookends"],
      themes: ["collide", "slam", "gravity", "zoom", "flip", "split"],
      sat: 1.15,
      light: 1.35,
      bg: 1.2,
      pan: 0,
      push: 0.05,
      kick: 1.6,
      chaos: 1.2,
      hue: 0,
      cut: "burst",
    },
    bridge: {
      region: () => ({ x: 0.27, y: 0.2, w: 0.46, h: 0.6 }),
      layouts: ["center", "hero", "flow", "column", "arc", "initial", "billboard", "mirror", "quote", "ring", "spiral"],
      themes: ["fade", "iris", "wave", "cascade", "orbit"],
      sat: 0.5,
      light: 0.6,
      bg: 0.45,
      pan: 0.015,
      push: 0.06,
      kick: 0.5,
      chaos: 0.2,
      hue: -70,
      cut: "dip",
    },
  };

  function own(obj, key) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function sceneFor(type) {
    return type && own(SCENES, type) ? SCENES[type] : null;
  }

  function sceneRegion(sec) {
    const sc = sceneFor(sec && sec.type);
    return sc ? sc.region((sec && sec.num) || 1) : { x: 0, y: 0, w: 1, h: 1 };
  }

  function layoutFor(words, ctx, forced, prevLayout) {
    const n = words.length;
    const fits = (L) => (FITS[L] ? FITS[L](n, words, ctx) : true);
    if (ctx.adlibOnly) return "center";
    if (forced && forced !== "auto" && forced !== "classic" && own(COMPS, forced)) {
      return fits(forced) ? forced : "flow";
    }
    const scn = sceneFor(ctx.sec && ctx.sec.type);
    if (scn && !(ctx.dur && ctx.dur < 1.5) && n > 2) {
      const pool = scn.layouts.filter(fits);
      if (pool.length) {
        const h0 = hashStr((ctx.text || words.join(" ")).toLowerCase());
        const j = ctx.chorus ? h0 + (ctx.rep || 0) * 3 : (ctx.sec.i || 0) + (ctx.sec.num || 1) * 2 + (ctx.rep || 0);
        let L = pool[j % pool.length];
        if (L === prevLayout && pool.length > 1) L = pool[(j + 1) % pool.length];
        return L;
      }
    }
    const h = hashStr(words.join(" ").toLowerCase());
    let chaosEff = Math.max(0, Math.min(1, Number(ctx.chaos) || 0));
    const scc = sceneFor(ctx.sec && ctx.sec.type);
    if (scc) chaosEff = Math.min(1, chaosEff * scc.chaos);
    if (chaosEff > 0 && n >= 3 && !(ctx.dur && ctx.dur < 1.5) && h % 100 < chaosEff * 100) {
      const pool = ["zigzag", "cross", "frame", "tower", "chaos"].filter(fits);
      if (pool.length) {
        const cj = (h >>> 8) + (ctx.rep || 0);
        let L = pool[cj % pool.length];
        if (L === prevLayout && pool.length > 1) L = pool[(cj + 1) % pool.length];
        return L;
      }
    }
    if (n <= 2) return "hero";
    if (ctx.dur && ctx.dur < 1.5) return n <= 6 ? "center" : "flow";
    if (ctx.first) return n <= 6 ? "hero" : "diag";
    if (ctx.last) return n <= 9 ? "stack" : "flow";
    const pool = (
      n <= 4
        ? ["stair", "column", "grid", "split", "arc", "initial", "climb", "billboard", "headline", "mirror", "corner", "pillars", "banners", "fan", "ring"]
        : n <= 7
        ? ["flow", "stair", "split", "column", "grid", "arc", "pyramid", "caps", "initial", "climb", "wave", "sandwich", "billboard", "spiral", "corner", "mirror", "quote", "typewriter", "headline", "pillars", "banners", "fan", "ransom", "tilt", "bookends", "diamond", "ring"]
        : n <= 12
        ? ["flow", "split", "stack", "pyramid", "initial", "sandwich", "quote", "typewriter", "ransom", "tilt", "diamond", "corner", "pillars"]
        : ["flow", "stack", "typewriter", "quote"]
    ).filter(fits);
    let L = pool[((ctx.k || 0) + (ctx.rep || 0)) % pool.length];
    if (L === prevLayout && pool.length > 1) L = pool[((ctx.k || 0) + (ctx.rep || 0) + 1) % pool.length];
    return L;
  }

  function composeOne(words, opts, prevLayout) {
    if (opts.layout === "classic") {
      const n = words.length;
      let options =
        n <= 2
          ? ["hero", "hero", "diag"]
          : n <= 7
          ? ["hero", "scatter", "stack", "diag", "stack"]
          : n <= 12
          ? ["stack", "diag", "hero"]
          : ["stack"];
      const filtered = options.filter((o) => o !== prevLayout);
      RNG = seeded(hashStr(words.join(" ").toLowerCase() + "|classic|" + (opts.rep || 0)));
      try {
        const name = pick(filtered.length ? filtered : options);
        return { layout: name, units: COMPS[name](words) };
      } finally {
        RNG = null;
      }
    }
    const layout = layoutFor(words, opts, opts.layout, prevLayout);
    RNG = seeded(hashStr(words.join(" ").toLowerCase() + "|" + layout + "|" + (opts.rep || 0)));
    try {
      const units = COMPS[layout](words);
      if (opts.chorus) {
        let big = null;
        for (const u of units) if (!u.deco && (!big || u.fs > big.fs)) big = u;
        if (big) big.mods = ((big.mods || "").replace("outline", "").trim() + " acc").trim();
      }
      return { layout, units };
    } finally {
      RNG = null;
    }
  }

  // Rotated footprint then shrink/nudge until nothing overlaps (ported).
  function boxOf(u, words) {
    const txt = u.deco ? u.text : u.ids.map((i) => words[i]).join(" ");
    const m = measure(txt, u.font);
    const k = u.fs / 100;
    const w = m.w * k;
    const h = m.h * k;
    const a = Math.abs((u.r || 0) * Math.PI) / 180;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    const bw = w * c + h * sn;
    const bh = w * sn + h * c;
    return { x0: u.x - bw / 2, x1: u.x + bw / 2, y0: u.y - bh / 2, y1: u.y + bh / 2, w, h };
  }

  function fit(units, words) {
    const m = Math.min(W, H) * 0.02;
    for (const u of units) {
      if (u.deco) continue;
      for (let k = 0; k < 8; k++) {
        const b = boxOf(u, words);
        const bw = b.x1 - b.x0;
        const bh = b.y1 - b.y0;
        if (bw > W - 2 * m || bh > H - 2 * m) {
          u.fs *= 0.9;
          continue;
        }
        if (b.x0 < m) u.x += m - b.x0;
        if (b.x1 > W - m) u.x -= b.x1 - (W - m);
        if (b.y0 < m) u.y += m - b.y0;
        if (b.y1 > H - m) u.y -= b.y1 - (H - m);
        break;
      }
    }
    return units;
  }

  function declutter(units, words) {
    const real = units.filter((u) => !u.deco);
    if (real.length < 2 && !real.some((u) => boxOf(u, words).x1 > W)) return fit(units, words);
    const pad = Math.min(W, H) * 0.012;
    real.forEach((u) => (u.fs0 = u.fs0 || u.fs));
    for (let it = 0; it < 80; it++) {
      let hit = false;
      const B = real.map((u) => boxOf(u, words));
      for (let i = 0; i < real.length; i++) {
        for (let j = i + 1; j < real.length; j++) {
          const a = B[i];
          const b = B[j];
          if (a.x0 < b.x1 + pad && b.x0 < a.x1 + pad && a.y0 < b.y1 + pad && b.y0 < a.y1 + pad) {
            hit = true;
            const big = a.w * a.h > b.w * b.h ? i : j;
            const sm = big === i ? j : i;
            if (real[big].fs > real[big].fs0 * 0.5) real[big].fs *= 0.92;
            if (real[sm].fs > real[sm].fs0 * 0.6) real[sm].fs *= 0.97;
            const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
            const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
            const ui = real[i];
            const uj = real[j];
            if (ox < oy) {
              const d = (ui.x < uj.x ? -1 : 1) * (ox + pad) * 0.3;
              ui.x += d;
              uj.x -= d;
            } else {
              const d = (ui.y < uj.y ? -1 : 1) * (oy + pad) * 0.3;
              ui.y += d;
              uj.y -= d;
            }
          }
        }
      }
      if (!hit) break;
    }
    return fit(units, words);
  }

  const THEME_SETS = {
    mixed: ["slam", "drop", "zoom", "spin", "fade", "wipe", "rise", "pop", "collide", "gravity", "flip", "swing", "stretch", "squash", "rubber", "skew", "fly", "orbit", "split", "iris", "cascade", "wave"],
    energetic: ["collide", "gravity", "slam", "drop", "pop", "spin", "zoom", "stretch", "squash", "rubber", "fly", "flip", "skew"],
    smooth: ["fade", "wipe", "rise", "zoom", "iris", "split", "swing", "cascade", "wave", "orbit"],
    letters: ["cascade", "wave"],
  };
  const THEME_NAMES = new Set(THEME_SETS.mixed);

  function pickTransition(text, theme, rep, lastTheme, low, sec, mood, chorus) {
    if (low) return tpick(["fade", "rise", "wipe"]);
    // An explicit theme bypasses every pool. Check the theme list, not the
    // group table: THEME_SETS only contains the group names.
    if (THEME_NAMES.has(theme)) return theme;
    const name = own(THEME_SETS, theme) ? theme : "mixed";
    const scene = name === "mixed" && sec ? sceneFor(sec.type) : null;
    // A chorus always keeps the same shot for the same text. This branch runs
    // before the mood pools and still honours the scene pool when choreography
    // is active, matching the original order.
    if (chorus && text) {
      const set = (scene ? scene.themes : THEME_SETS[name] || THEME_SETS.mixed).filter((t) => t !== "glitch");
      const j = hashStr(text.toLowerCase()) + (rep || 0) * 5;
      let t = set[j % set.length];
      if (t === lastTheme && set.length > 1) t = set[(j + 1) % set.length];
      return t;
    }
    let set = THEME_SETS[name];
    if (name === "mixed" && mood != null) {
      if (mood < 0.35) set = THEME_SETS.smooth;
      else if (mood > 0.66) set = THEME_SETS.energetic;
    }
    if (scene) set = scene.themes;
    const filtered = lastTheme ? set.filter((t) => t !== lastTheme) : set;
    return tpick(filtered.length ? filtered : set);
  }

  function resolveTheme(theme, text) {
    return (theme === "cascade" || theme === "wave") && RTL.test(text || "") ? "fade" : theme;
  }

  // Original fast-line factor: short lines plus live BPM/energy.
  function fastFactor(lineDur, moodOn, bpm, moodNow) {
    let fast = lineDur && lineDur < 2.4 ? Math.max(0.28, lineDur / 2.4) : 1;
    if (moodOn) {
      const b = Number(bpm) || 0;
      const speed = b ? (b > 140 ? 0.82 : b < 85 ? 1.25 : 1) : 1;
      const energy = moodNow < 0.3 ? 1.15 : moodNow > 0.7 ? 0.88 : 1;
      fast = Math.min(1.35, fast * speed * energy);
    }
    return fast;
  }

  // Original camEff(): sectioned songs are mostly Follow with some Stream
  // verses; unsectioned songs choose one mode for the whole song by hash.
  function autoCamMode(sec, title, artist, bias) {
    if (sec && sec.type) {
      return sec.type === "verse" && hashStr(`${title || ""}|v${sec.num || 1}|stream`) % 100 < 40 ? "stream" : "follow";
    }
    const h = hashStr(`${title || ""}|${artist || ""}|cam`) % 100;
    return h < (bias === "intense" ? 85 : 70) ? "follow" : "stream";
  }

  const WORD_FX = [
    [/^(fall|falls|falling|fell|drop|drops|dropping|down|sink|sinking|crash|crashing|gravity)$/, "fall"],
    [/^(rise|rising|rose|up|high|higher|fly|flying|float|floating|sky|heaven|lift|soar)$/, "rise"],
    [/^(spin|spinning|turn|turning|around|twist|round|roll|rolling|circle|world)$/, "spin"],
    [/^(shake|shaking|tremble|shiver|scared|nervous|rage|angry|fire|burn|burning|crazy|insane)$/, "shake"],
    [/^(explode|exploding|boom|bang|blow|blowing|burst|blast|bomb|kaboom|pop)$/, "boom"],
    [/^(whisper|whispers|quiet|small|little|soft|softly|shh|tiny|silent|silence)$/, "small"],
    [/^(loud|louder|big|bigger|huge|scream|screaming|shout|giant|massive|everything|forever)$/, "big"],
    [/^(fade|fading|gone|disappear|vanish|away|lost|goodbye|ghost|empty)$/, "fade"],
    [/^(stretch|long|longer|slow|slowly|wait|waiting)$/, "stretch"],
    [/^(heart|love|loving|beat|beating|pulse|alive)$/, "pulse"],
  ];

  function wordFxKind(word) {
    const w = String(word || "").toLowerCase().replace(/[^\p{L}']/gu, "");
    for (const [re, kind] of WORD_FX) if (re.test(w)) return kind;
    return null;
  }

  function markSections(lines) {
    const blocks = [];
    let cur = null;
    lines.forEach((L, i) => {
      if (!L.text) {
        cur = null;
        return;
      }
      const prev = lines[i - 1];
      if (!cur || !prev || !prev.text || L.t_ms - prev.t_ms > 3600) {
        cur = { lines: [], start: L.t_ms };
        blocks.push(cur);
      }
      cur.lines.push(L);
      cur.end = L.t_ms;
    });
    blocks.forEach((b) => {
      const c = b.lines.filter((l) => l.chorus).length;
      b.type = c / b.lines.length >= 0.5 ? "chorus" : "verse";
    });
    blocks.forEach((b, i) => {
      const n = blocks[i + 1];
      if (b.type === "chorus" && n && n.type === "chorus" && n.start - b.end < 7000 && b.lines.length <= 4) b.type = "pre";
    });
    blocks.forEach((b, i) => {
      const n = blocks[i + 1];
      if (b.type === "verse" && n && n.type === "chorus" && b.lines.length <= 3 && i > 0) b.type = "pre";
    });
    let seen = 0;
    const T = lines.length ? lines[lines.length - 1].t_ms : 1;
    blocks.forEach((b) => {
      if (b.type === "chorus") seen++;
      b.after = seen;
    });
    for (let i = blocks.length - 1; i >= 0; i--) {
      const b = blocks[i];
      if (b.type !== "chorus" && b.after >= 2 && b.start > T * 0.5) {
        b.type = "bridge";
        break;
      }
    }
    const num = Object.create(null);
    blocks.forEach((b) => {
      num[b.type] = (num[b.type] || 0) + 1;
      b.num = num[b.type];
      b.lines.forEach((L, k) => {
        L.sec = { type: b.type, num: b.num, i: k, n: b.lines.length, start: b.start, end: b.end };
      });
    });
  }

  function prepLines(lines, durationMs) {
    const CREDIT =
      /^(作词|作曲|编曲|制作|监制|混音|母带|和声|吉他|贝斯|鼓|录音|弦乐|出品|发行|sakushi|sakkyoku|henkyoku|seisaku|ensou|kashi|producer|produced by|composer|composed by|lyricist|lyrics by|lyrics|written by|arrange|arranged by|mix|mixed by|master|كلمات|ألحان|الحان|توزيع|غناء|مكساج|ماستر|מילים|לחן|עיבוד)[^:：]{0,14}[:：]/i;
    const src = [];
    for (const rawLine of lines || []) {
      if (!rawLine || typeof rawLine !== "object") continue;
      const text = rawLine.text == null ? "" : String(rawLine.text).trim();
      const L0 = { ...rawLine, text };
      if (text && CREDIT.test(text)) continue;
      const pv = src[src.length - 1];
      if (pv && text && pv.text && !pv.inst && L0.t_ms - pv.t_ms < 350) {
        pv.text = pv.text + " " + text;
        pv.words = pv.words && L0.words && pv.words.length === tokenize(pv.text).length - tokenize(text).length
          ? pv.words.concat(L0.words)
          : null;
        continue;
      }
      src.push(L0);
    }
    const out = [];
    for (let idx = 0; idx < src.length; idx++) {
      let L = { ...src[idx] };
      if (L.text) {
        const ad = [...L.text.matchAll(/\(([^)]+)\)/g)].map((m) => m[1].trim()).filter(Boolean);
        if (ad.length) {
          const rest = L.text.replace(/\s*\([^)]*\)\s*/g, " ").trim();
          if (rest) {
            L.text = rest;
            L.adlib = ad.join(" · ");
            L.words = null;
          } else {
            L.text = ad.join(" ");
            L.words = null;
            L.adlibOnly = true;
          }
        }
        // Split repeatedly until every chunk fits the 14-token budget.
        for (let guard = 0; guard < 12 && tokenize(L.text).length > 14; guard++) {
          const w = tokenize(L.text);
          const h = Math.max(1, Math.min(14, Math.ceil(w.length / 2)));
          const n = src[idx + 1];
          const end = n ? n.t_ms : L.t_ms + 6000;
          const words = L.words && L.words.length === w.length ? L.words : null;
          const timeOf = (entry) => (typeof entry === "number" ? entry : Number(entry && entry.t_ms) || 0);
          const tMid = words
            ? timeOf(words[h]) || L.t_ms
            : L.t_ms + ((end - L.t_ms) * w.slice(0, h).join(" ").length) / Math.max(1, w.join(" ").length);
          const sep = CJK.test(L.text) ? "" : " ";
          const first = { ...L, text: w.slice(0, h).join(sep), words: words ? words.slice(0, h) : null };
          L = {
            ...L,
            t_ms: Math.max(L.t_ms, tMid),
            text: w.slice(h).join(sep),
            words: words ? words.slice(h) : null,
            adlib: null,
          };
          out.push(first);
        }
      }
      out.push(L);
    }
    const key = (t) => String(t || "").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").trim();
    const cnt = Object.create(null);
    for (const L of out) if (L.text) cnt[key(L.text)] = (cnt[key(L.text)] || 0) + 1;
    for (const L of out) L.chorus = !!(L.text && cnt[key(L.text)] > 1 && tokenize(L.text).length >= 2);
    const seen = Object.create(null);
    for (const L of out) {
      if (L.text) {
        const k = key(L.text);
        L.rep = seen[k] || 0;
        seen[k] = L.rep + 1;
      }
    }
    markSections(out);
    const fin = [];
    out.forEach((L, i) => {
      fin.push(L);
      const n = out[i + 1];
      if (L.text && n && n.t_ms - L.t_ms > 9000) {
        const said = Math.min(6, tokenize(L.text).length * 0.45 + 2.5);
        fin.push({ t_ms: L.t_ms + said * 1000, text: "", inst: true });
      }
    });
    return fin;
  }

  function composeLine(text, opts) {
    const o = opts || {};
    const words = o.splitWords ? String(text || "").split(/\s+/).filter(Boolean) : tokenize(text);
    if (!words.length) return { layout: "", units: [], words: [] };
    const baseW = Number(o.W) || 1920;
    const baseH = Number(o.H) || 1080;
    const region = o.sec && o.region !== false ? sceneRegion(o.sec) : { x: 0, y: 0, w: 1, h: 1 };
    W = baseW * region.w;
    H = baseH * region.h;
    measureImpl = o.measure || null;
    FONT_BIAS = o.fontBias || null;
    if (o.stream) {
      W = baseW;
      H = baseH;
      RNG = seeded(hashStr(text.toLowerCase() + "|stream"));
      try {
        const streamed = compStream(words, {
          text,
          title: o.title || "",
          index: o.index || 0,
          section: o.sec,
          nextSection: o.nextSec,
          fontBias: o.fontBias,
        });
        const units = streamed.units;
        if (RTL.test(text)) {
          if (streamed.wheel) streamed.wheel.cx = W - streamed.wheel.cx;
          for (const u of units) {
            u.x = W - u.x;
            if (u.r) u.r = -u.r;
            if (u.theta != null) u.theta = 180 - u.theta;
            if (u.from) {
              u.from.x = W - u.from.x;
              if (u.from.r) u.from.r = -u.from.r;
            }
          }
        }
        const theme = resolveTheme(
          pickTransition(text, o.theme || "mixed", o.repetition || 0, o.lastTheme, o.lowPower, o.region === false ? null : o.sec, o.mood, o.chorus),
          text
        );
        return {
          layout: "stream",
          units,
          theme,
          words,
          phase: streamed.phase,
          wheel: streamed.wheel,
          region: { x: 0, y: 0, w: 1, h: 1 },
        };
      } finally {
        RNG = null;
      }
    }
    const base = {
      layout: o.layout || "auto",
      chaos: o.chaos == null ? 0.35 : o.chaos,
      dur: o.dur || 0,
      first: !!o.first,
      last: !!o.last,
      chorus: !!o.chorus,
      rep: o.repetition || 0,
      k: o.k || 0,
      adlibOnly: !!o.adlibOnly,
      sec: o.sec || null,
      text: text,
    };
    const composed = composeOne(words, base, o.prevLayout);
    composed.units = declutter(composed.units, words);
    FONT_BIAS = null;
    if (RTL.test(text)) {
      for (const u of composed.units) {
        u.x = W - u.x;
        if (u.r) u.r = -u.r;
        if (u.from) {
          u.from.x = W - u.from.x;
          if (u.from.r) u.from.r = -u.from.r;
        }
      }
    }
    const theme = resolveTheme(
      pickTransition(text, o.theme || "mixed", base.rep, o.lastTheme, o.lowPower, o.region === false ? null : o.sec, o.mood, o.chorus),
      text
    );
    if (region.x || region.y) {
      const ox = baseW * region.x;
      const oy = baseH * region.y;
      for (const u of composed.units) {
        u.x += ox;
        u.y += oy;
      }
    }
    return { layout: composed.layout, units: composed.units, theme, words, region };
  }

  function transitionIn(theme, u, i, w, h) {
    const X = w || W;
    const Y = h || H;
    switch (theme) {
      case "slam":
        return { x: u.x + (i % 2 ? 1 : -1) * X * 0.7, y: u.y, r: u.r || 0, s: 1 };
      case "drop":
        return { x: u.x, y: -Y * 0.45, r: (u.r || 0) + trnd(-8, 8), s: 1 };
      case "zoom":
        return { x: u.x, y: u.y, r: u.r || 0, s: 3.2 };
      case "spin":
        return { x: u.x, y: u.y, r: (u.r || 0) + tpick([-1, 1]) * 160, s: 0.15 };
      case "fade":
        return { x: u.x, y: u.y + Y * 0.03, r: u.r || 0, s: 1.04 };
      case "wipe":
        return { x: u.x, y: u.y, r: u.r || 0, s: 1 };
      case "rise":
        return { x: u.x, y: u.y + Y * 0.06, r: u.r || 0, s: 1 };
      case "pop":
        return { x: u.x, y: u.y, r: u.r || 0, s: 0.3 };
      case "collide":
        return { x: u.x, y: u.y, r: u.r || 0, s: 1 };
      case "gravity":
        return { x: u.x + trnd(-X * 0.03, X * 0.03), y: -Y * 0.45 - i * Y * 0.08, r: (u.r || 0) + trnd(-14, 14), s: 1 };
      case "flip":
        return { x: u.x, y: u.y, r: u.r || 0, s: 1, ex: "rotateX(-100deg)", id: "rotateX(0deg)" };
      case "swing":
        return { x: u.x, y: u.y, r: u.r || 0, s: 1, ex: `rotateY(${i % 2 ? 95 : -95}deg)`, id: "rotateY(0deg)" };
      case "stretch":
        return { x: u.x + (i % 2 ? 1 : -1) * X * 0.25, y: u.y, r: u.r || 0, s: 1, ex: "scale(3.2,.35)", id: "scale(1,1)" };
      case "squash":
        return { x: u.x, y: u.y, r: u.r || 0, s: 1, ex: "scale(1.4,0)", id: "scale(1,1)" };
      case "rubber":
        return { x: u.x, y: u.y, r: u.r || 0, s: 1, ex: "scale(.2,1.9)", id: "scale(1,1)" };
      case "skew":
        return { x: u.x, y: u.y + Y * 0.25, r: u.r || 0, s: 1, ex: "skewX(-38deg)", id: "skewX(0deg)" };
      case "fly": {
        const a = Math.random() * Math.PI * 2;
        const d = Math.max(X, Y) * 0.8;
        return { x: u.x + Math.cos(a) * d, y: u.y + Math.sin(a) * d, r: (u.r || 0) + trnd(-120, 120), s: 0.6 };
      }
      case "orbit": {
        const cx = X / 2;
        const cy = Y / 2;
        const dx = u.x - cx;
        const dy = u.y - cy;
        const a = tpick([-1, 1]) * 1.4;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        return { x: cx + dx * c - dy * sn, y: cy + dx * sn + dy * c, r: (u.r || 0) + a * 57, s: 0.5 };
      }
      case "split":
        return { x: u.x, y: u.y, r: u.r || 0, s: 1 };
      case "iris":
        return { x: u.x, y: u.y, r: u.r || 0, s: 1.08 };
      case "cascade":
        return { x: u.x, y: u.y, r: u.r || 0, s: 1, letters: true };
      case "wave":
        return { x: u.x, y: u.y, r: u.r || 0, s: 1, letters: true };
      default:
        return { x: u.x, y: u.y, r: u.r || 0, s: 1 };
    }
  }

  // Whole-line exit transform from the original THEMES[theme].out handlers.
  // drop/gravity/collide are per-unit animations and are handled by the player.
  function transitionOut(theme, w, h) {
    const X = w || W;
    const Y = h || H;
    switch (theme) {
      case "drop":
      case "gravity":
      case "collide":
        return "";
      case "slam":
        return `translateX(${tpick([-1, 1]) * X * 0.6}px) skewX(${trnd(-20, 20)}deg)`;
      case "zoom":
        return "scale(2.2)";
      case "spin":
        return `rotate(${tpick([-1, 1]) * 30}deg) scale(.2)`;
      case "fade":
        return `translateY(${-Y * 0.03}px)`;
      case "wipe":
        return `translateX(${X * 0.15}px)`;
      case "rise":
        return `translateY(${-Y * 0.3}px)`;
      case "pop":
        return "scale(.6)";
      case "flip":
        return "perspective(1600px) rotateX(85deg)";
      case "swing":
        return "perspective(1600px) rotateY(-80deg)";
      case "stretch":
        return `translateX(${X * 0.2}px) scale(3,.3)`;
      case "squash":
        return "scale(1.3,0)";
      case "rubber":
        return "scale(.1,1.6)";
      case "skew":
        return `translateY(${-Y * 0.2}px) skewX(35deg)`;
      case "fly": {
        const a = Math.random() * Math.PI * 2;
        return `translate(${Math.cos(a) * X * 0.6}px,${Math.sin(a) * Y * 0.6}px) rotate(${trnd(-60, 60)}deg)`;
      }
      case "orbit":
        return `rotate(${tpick([-1, 1]) * 45}deg) scale(.4)`;
      case "split":
        return "scale(1,.02)";
      case "iris":
        return "scale(.85)";
      case "cascade":
        return `translateY(${Y * 0.25}px)`;
      case "wave":
        return `translateY(${-Y * 0.2}px)`;
      default:
        // Original fallback is THEMES.slam.
        return `translateX(${tpick([-1, 1]) * X * 0.6}px) skewX(${trnd(-20, 20)}deg)`;
    }
  }

  function wordTimes(words, t0, t1) {
    const span = Math.min((t1 - t0) * 0.72, words.length * 420);
    const wt = words.map((w) => w.length + 2);
    const tot = wt.reduce((a, b) => a + b, 0);
    let acc = 0;
    return wt.map((x) => {
      const t = t0 + (span * acc) / tot;
      acc += x;
      return t;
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
      } else hi = mid - 1;
    }
    return found;
  }

  function wordTimesForLine(line, nextLine, words) {
    if (!line) return [];
    const t0 = Number(line.t_ms) || 0;
    const t1 = nextLine ? Number(nextLine.t_ms) || t0 + 5000 : t0 + 5000;
    const tokens = words || tokenize(line.text || "");
    if (Array.isArray(line.words) && line.words.length === tokens.length && line.words.length > 1) {
      const times = line.words.map((w) => (typeof w === "number" ? w : Number(w.t_ms) || 0));
      let spread = false;
      for (let i = 1; i < times.length; i++) {
        if (times[i] !== times[i - 1]) {
          spread = true;
          break;
        }
      }
      if (spread) return times;
    }
    return wordTimes(words || tokenize(line.text || ""), t0, t1);
  }

  // Estimate a lyric sync offset from vocal onsets. Returns null when there are
  // too few samples or the spread is too wide to trust.
  function estimateAutoSync(onsets, lines, posSec, manualOffsetSec) {
    if (!Array.isArray(onsets) || !onsets.length || !Array.isArray(lines)) return null;
    const ds = [];
    const p = Number(posSec) || 0;
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      if (!L || !L.text) continue;
      const t = (Number(L.t_ms) || 0) / 1000;
      if (t + 2.2 > p) break;
      let best = null;
      for (const o of onsets) {
        const d = t - (Number(o.t) || 0);
        if (d < -1.2 || d > 1.2) continue;
        if (!best || (Number(o.s) || 0) > best.s) best = { d, s: Number(o.s) || 0 };
      }
      if (best) {
        ds.push(best.d);
        const prev = lines[i - 1];
        if (i && prev && t - (Number(prev.t_ms) || 0) / 1000 > 2) ds.push(best.d);
      }
    }
    if (ds.length < 8) return null;
    ds.sort((a, b) => a - b);
    const med = ds[ds.length >> 1];
    const dev = ds.map((x) => Math.abs(x - med)).sort((a, b) => a - b);
    const mad = dev[dev.length >> 1];
    if (mad > 0.32) return null;
    return Math.max(-0.6, Math.min(0.6, med + 0.12 - (Number(manualOffsetSec) || 0)));
  }

  class LyricsClock {
    constructor() {
      // External state: callers own the live offset and it must survive
      // reset()/pause/resume/track changes.
      this.offsetMs = 0;
      this.reset(0, false, 0);
    }
    reset(positionMs, playing, at, durationMs) {
      this.anchorPos = Math.max(0, Number(positionMs) || 0);
      this.anchorAt = Number(at) || 0;
      this.playing = !!playing;
      this.durationMs = Math.max(0, Number(durationMs) || 0);
      this.lastDelta = 0;
      this.lastReported = this.anchorPos;
      this.pendingBack = null;
    }
    sample(positionMs, playing, at, durationMs) {
      const pos = Math.max(0, Number(positionMs) || 0);
      const now = Number(at) || 0;
      const wasPlaying = this.playing;
      if (Number.isFinite(Number(durationMs)) && Number(durationMs) > 0) this.durationMs = Number(durationMs);
      if (!this.playing || !playing) {
        this.reset(pos, playing, now, this.durationMs);
        return;
      }
      const predicted = this.anchorPos + (now - this.anchorAt);
      const delta = pos - predicted;
      this.lastDelta = delta;
      const prev = this.lastReported;
      // A real rewind makes the *reported* position move backwards. Stale or
      // quantised SMTC reports repeat the same position while playback advances;
      // that makes the predicted clock run ahead (negative delta) but is not a
      // seek, so it must never pull the lyric clock back. A clear backward jump
      // (>1.5 s) snaps immediately; a 1–1.5 s jump waits one sample to be
      // confirmed so one-off report jitter is ignored.
      let seekBack = false;
      if (prev != null && pos < prev - 1500) {
        seekBack = true;
        this.pendingBack = null;
      } else if (this.pendingBack != null) {
        if (pos < this.pendingBack - 750) seekBack = true;
        this.pendingBack = null;
      } else if (prev != null && pos < prev - 1000) {
        this.pendingBack = prev;
      }
      if (!wasPlaying || delta > 2000 || seekBack) {
        this.anchorPos = pos;
        this.anchorAt = now;
        this.pendingBack = null;
      } else if (delta > 0) {
        // Reports are quantised/delayed; correct forward quickly, but never
        // drag the lyric clock backwards on small noisy samples.
        this.anchorPos = predicted + Math.min(delta, 600) * 0.6;
        this.anchorAt = now;
      } else {
        // Keep stale/report noise from moving the clock backwards.
        this.anchorPos = predicted + delta * 0.03;
        this.anchorAt = now;
      }
      this.lastReported = pos;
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

  const api = {
    layouts: Object.keys(COMPS),
    transitions: THEME_SETS.mixed,
    transitionGroups: Object.keys(THEME_SETS),
    composeLine,
    prepLines,
    wordFxKind,
    resetStream,
    sceneLayouts: SCENES,
    sceneFor,
    sceneRegion,
    transitionIn,
    transitionOut,
    pickTransition,
    resolveTheme,
    fastFactor,
    autoCamMode,
    tokenize,
    measure: fallbackMeasure,
    wordTimes,
    wordTimesForLine,
    estimateAutoSync,
    activeWordIndex,
    LyricsClock,
    hashStr,
    seeded,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.LyricsCinemaCore = api;
})(typeof window !== "undefined" ? window : globalThis);
