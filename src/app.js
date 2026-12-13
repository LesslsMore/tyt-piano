/* =========================================================
   0. 常量
   ========================================================= */
const NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const SEMI  = {C:0,'C#':1,D:2,'D#':3,E:4,F:5,'F#':6,G:7,'G#':8,A:9,'A#':10,B:11};
const MAJOR = [0,2,4,5,7,9,11];

const KEY_SIZES = [8, 10, 15, 17, 21];
const REC_PORTRAIT = 8;
const REC_LANDSCAPE = 21;
const KEY_AREA_RATIO = 0.58;   // 琴键占舞台高度比例 → 命中线在上方 42%

/* =========================================================
   运行环境适配
   web  = 普通浏览器 / PWA
   xhs  = 小红书小工具容器（无 Service Worker、无全屏、无下载）
   ========================================================= */
const XHS = (typeof window !== 'undefined' && window.xhs && window.xhs.miniTool) ? window.xhs.miniTool : null;
// B站 Toy 容器会注入 SDK，具体全局名以官方 SDK 文档为准，这里做多名称探测
const TOY = (typeof window !== 'undefined')
  ? (window.ToySDK || window.toySDK || window.Toy || window.toy || null)
  : null;

const ENV = XHS ? 'xhs' : (TOY ? 'toy' : 'web');
const IS_XHS = ENV === 'xhs';
const IS_TOY = ENV === 'toy';
const IS_BUNDLED = ENV !== 'web';   // 打包平台：自身已是离线包，不需要 Service Worker

// 存储：小工具禁止 localStorage，必须走平台 API
const Store = {
  get(k, dflt){
    try {
      if (IS_XHS){
        const v = XHS.getStorageSync(k);
        if (v === '' || v == null) return dflt;   // iOS 缺失时返回 ""，不能直接 JSON.parse
        return JSON.parse(v);
      }
      const s = localStorage.getItem(k);
      return s == null ? dflt : JSON.parse(s);
    } catch(e){ return dflt; }
  },
  set(k, v){
    try {
      const s = JSON.stringify(v);
      if (IS_XHS){ XHS.setStorageSync(k, s); return; }
      localStorage.setItem(k, s);
    } catch(e){}
  }
};

const midiName = m => NAMES[((m%12)+12)%12] + (Math.floor(m/12)-1);
function nameToMidi(s){
  const m = /^([A-G]#?)(-?\d+)$/.exec(String(s).trim());
  return m ? (parseInt(m[2],10)+1)*12 + SEMI[m[1]] : null;
}
function scaleNotes(n, startMidi){
  const out = []; let m = startMidi;
  while (out.length < n){ if (MAJOR.includes(((m%12)+12)%12)) out.push(m); m++; }
  return out;
}
function arrange(notes){
  const n = notes.length, center = Math.floor(n/2);
  const slots = new Array(n).fill(null);
  slots[center] = notes[0];
  let li = center-1, ri = center+1, turn = 'L';
  for (let i = 1; i < n; i++){
    if (turn === 'L' && li >= 0){ slots[li--] = notes[i]; turn = 'R'; }
    else if (turn === 'R' && ri < n){ slots[ri++] = notes[i]; turn = 'L'; }
    else if (li >= 0){ slots[li--] = notes[i]; }
    else if (ri < n){ slots[ri++] = notes[i]; }
  }
  return slots;
}
function jianpu(midi, baseMidi){
  const deg = MAJOR.indexOf(((midi%12)+12)%12);
  const oct = Math.floor(midi/12) - Math.floor(baseMidi/12);
  return { num: String(deg+1), dots: Math.max(0, oct) };
}

/* =========================================================
   1. 音频
   ========================================================= */
let actx = null, master = null, recDest = null;
function ensureAudio(){
  if (actx) return;
  actx = new (window.AudioContext || window.webkitAudioContext)();
  master = actx.createGain();
  master.gain.value = 0.85;
  const lp = actx.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = 8000;
  master.connect(lp).connect(actx.destination);
}
function playTine(midi, gain = 1){
  if (!actx) return;
  const f = 440 * Math.pow(2, (midi - 69) / 12);
  const t = actx.currentTime + 0.001;
  const dur = midi < 60 ? 1.8 : (midi < 76 ? 1.35 : 1.0);
  const partials = [[1,1,1],[2,0.30,0.55],[3.01,0.14,0.38],[4.20,0.07,0.26],[5.43,0.035,0.18]];
  for (const [mult, amp, len] of partials){
    const osc = actx.createOscillator();
    osc.type = 'sine'; osc.frequency.value = f * mult;
    const g = actx.createGain();
    const peak = Math.max(0.0008, amp * gain * 0.32);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.12, dur * len));
    osc.connect(g).connect(master);
    osc.start(t); osc.stop(t + Math.max(0.2, dur * len) + 0.05);
  }
}

/* =========================================================
   2. MIDI 解析
   ========================================================= */
function parseMidi(buffer){
  const dv = new DataView(buffer);
  let p = 0;
  const u8 = () => dv.getUint8(p++);
  const u16 = () => { const v = dv.getUint16(p); p += 2; return v; };
  const u32 = () => { const v = dv.getUint32(p); p += 4; return v; };
  const str4 = () => String.fromCharCode(u8(),u8(),u8(),u8());
  const vlq = () => { let v=0,b; do { b=u8(); v=(v<<7)|(b&0x7f); } while (b&0x80); return v; };

  if (str4() !== 'MThd') throw new Error('不是有效的 MIDI 文件');
  const hlen = u32();
  u16(); const ntrk = u16(); const div = u16();
  p = 8 + hlen;

  const raw = []; const tempos = [];
  for (let tr = 0; tr < ntrk; tr++){
    if (p + 8 > dv.byteLength) break;
    if (str4() !== 'MTrk') break;
    const len = u32(); const end = p + len;
    let tick = 0, running = null;
    while (p < end){
      tick += vlq();
      let st = dv.getUint8(p);
      if (st < 0x80){ st = running; } else { p++; if (st < 0xF0) running = st; }
      if (st === 0xFF){
        const meta = u8(); const ln = vlq();
        if (meta === 0x51 && ln === 3){
          const us = (dv.getUint8(p)<<16)|(dv.getUint8(p+1)<<8)|dv.getUint8(p+2);
          tempos.push({tick, us});
        }
        p += ln;
      } else if (st === 0xF0 || st === 0xF7){
        const ln = vlq(); p += ln;
      } else {
        const hi = st & 0xF0;
        if (hi === 0xC0 || hi === 0xD0){ p += 1; }
        else {
          const a = dv.getUint8(p), b = dv.getUint8(p+1); p += 2;
          if (hi === 0x90 && b > 0) raw.push({ tick, pitch: a });
        }
      }
    }
    p = end;
  }
  if (!raw.length) throw new Error('MIDI 里没有音符');

  tempos.sort((a,b)=>a.tick-b.tick);
  if (!tempos.length) tempos.push({tick:0, us:500000});
  const tp = (tick) => {
    let us = tempos[0].us, last = 0, sec = 0;
    for (const tm of tempos){
      if (tm.tick > tick) break;
      sec += (tm.tick - last) / div * (us / 1e6);
      last = tm.tick; us = tm.us;
    }
    sec += (tick - last) / div * (us / 1e6);
    return sec;
  };
  const t0 = Math.min(...raw.map(n => n.tick));
  const base = tp(t0);
  const notes = raw.map(n => ({ t: Math.max(0, tp(n.tick) - base), midi: n.pitch }))
                   .sort((a,b)=>a.t-b.t);

  const groups = new Map();
  for (const n of notes){
    const k = Math.round(n.t * 100);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(n.midi);
  }
  const mono = [...groups.keys()].sort((a,b)=>a-b)
    .map(k => ({ t: k/100, midi: Math.max(...groups.get(k)) }));
  return { notes: mono, rawCount: raw.length };
}

/* =========================================================
   3. 状态
   ========================================================= */
const S = {
  keyCount: 21, slots: [], baseMidi: 60,
  rawSong: [], song: [], songName: '—', duration: 0,
  transpose: 0,
  speed: 1, leadSec: 2.8, mode: 'demo',
  running: false, startWall: 0,
  score: 0, combo: 0, hits: 0, total: 0, bestCombo: 0,
  triggered: null, userPickedKeys: false
};

const $ = id => document.getElementById(id);
const els = {
  stage: $('stage'), canvas: $('scene'),
  keyCount: $('keyCount'), songSel: $('songSel'), mode: $('mode'),
  speed: $('speed'), lead: $('lead'), speedVal: $('speedVal'), leadVal: $('leadVal'),
  startBtn: $('startBtn'), stopBtn: $('stopBtn'), recBtn: $('recBtn'),
  importBtn: $('importBtn'), midiFile: $('midiFile'),
  panel: $('panel'), panelBtn: $('panelBtn'), orientChip: $('orientChip'),
  songname: $('songname'), prog: $('prog'), notecount: $('notecount'),
  judge: $('judge'), score: $('score'), combo: $('combo'), hits: $('hits'),
  transposeInfo: $('transposeInfo'), recInfo: $('recInfo'), recTime: $('recTime')
};
const ctx2d = els.canvas.getContext('2d');
const geom = { W:0, H:0, dpr:1, keyW:0, hitY:0, keys:[] };

KEY_SIZES.forEach(n => {
  const o = document.createElement('option');
  o.value = String(n); o.textContent = n + ' 键';
  els.keyCount.appendChild(o);
});

/* =========================================================
   4. 方向
   ========================================================= */
const isPortrait = () => window.innerHeight >= window.innerWidth;
function recommendedKeys(){ return isPortrait() ? REC_PORTRAIT : REC_LANDSCAPE; }
function updateOrientationChip(){
  els.orientChip.innerHTML = (isPortrait() ? '竖屏' : '横屏') + ' 推荐 <b>' + recommendedKeys() + '</b> 键';
}
function applyOrientationRecommendation(force){
  const rec = recommendedKeys();
  if (force || !S.userPickedKeys){
    // 必须无条件同步下拉框：初始 S.keyCount 已等于横屏推荐值 21 时，
    // 若只在数值变化时赋值，下拉框会一直停在上一个值
    S.keyCount = rec;
    els.keyCount.value = String(rec);
  }
  updateOrientationChip();
}

/* =========================================================
   5. 布局
   ========================================================= */
function buildLayout(){
  const n = S.keyCount;
  const W = els.stage.clientWidth || 360;
  const H = els.stage.clientHeight || 300;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  els.canvas.width = Math.round(W * dpr);
  els.canvas.height = Math.round(H * dpr);

  S.slots = arrange(scaleNotes(n, 60));
  KB_CHARS = kbLayout(n);
  S.baseMidi = Math.min(...S.slots.filter(v => v != null));

  const gap = W / n;
  const keyW = Math.max(10, gap * 0.88);
  const center = Math.floor(n/2);
  const maxDist = Math.max(center, n-1-center) || 1;

  const keysArea = H * KEY_AREA_RATIO;          // 琴键区高度
  const keysTop = H - keysArea;                 // 命中线（上方 42%）
  const maxH = Math.max(40, keysArea - 8);      // 底部留 8px，避免圆角被切
  const minH = Math.max(22, maxH * 0.52);

  geom.W = W; geom.H = H; geom.dpr = dpr;
  geom.keyW = keyW; geom.hitY = keysTop; geom.keysTop = keysTop;
  geom.keys = [];

  for (let i = 0; i < n; i++){
    const dist = Math.abs(i - center) / maxDist;
    const h = maxH - dist * (maxH - minH);
    const x = i * gap + (gap - keyW) / 2;
    geom.keys.push({ i, midi: S.slots[i], x, w: keyW, top: keysTop, h });
  }
  els.notecount.textContent = String(S.song.length);
}

/* =========================================================
   6. 绘制
   ========================================================= */
const active = new Map();   // keyIndex -> 到期时间戳

function markActive(i, ms){ active.set(i, performance.now() + ms); }
function isActive(i){ return (active.get(i) || 0) > performance.now(); }

function rr(c, x, y, w, h, rTop, rBot){
  const rt = Math.min(rTop, w/2, h/2), rb = Math.min(rBot, w/2, h/2);
  c.beginPath();
  c.moveTo(x+rt, y);
  c.lineTo(x+w-rt, y);
  c.arcTo(x+w, y, x+w, y+rt, rt);
  c.lineTo(x+w, y+h-rb);
  c.arcTo(x+w, y+h, x+w-rb, y+h, rb);
  c.lineTo(x+rb, y+h);
  c.arcTo(x, y+h, x, y+h-rb, rb);
  c.lineTo(x, y+rt);
  c.arcTo(x, y, x+rt, y, rt);
  c.closePath();
}

function drawScene(t){
  const c = ctx2d, W = geom.W, H = geom.H, dpr = geom.dpr;
  const th = TH();
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);

  // 背景
  c.fillStyle = th.bg;
  c.fillRect(0, 0, W, H);

  const hitY = geom.hitY;

  // 轨道线
  c.save();
  c.globalAlpha = 0.10;
  c.strokeStyle = th.accent;
  c.lineWidth = 1;
  for (const k of geom.keys){
    c.beginPath(); c.moveTo(k.x + k.w/2, 0); c.lineTo(k.x + k.w/2, hitY); c.stroke();
  }
  c.restore();

  // 下落音符
  const nw = Math.max(8, geom.keyW * 0.74);
  const nh = Math.max(10, Math.min(15, H * 0.026));
  const lead = S.leadSec;
  if (S.song.length && t >= 0){
    for (let i = 0; i < S.song.length; i++){
      const nt = S.song[i];
      const remWall = (nt.t - t) / S.speed;
      if (remWall > lead || remWall < -0.30) continue;
      const y = hitY * (1 - remWall / lead);
      if (y < -nh || y > H) continue;
      const idx = S.slots.indexOf(nt.midi);
      if (idx < 0) continue;
      const kx = geom.keys[idx].x + geom.keys[idx].w/2;
      const hue = 160 - ((nt.midi - 60) / 40) * 120;
      const passed = remWall <= 0;
      c.globalAlpha = passed ? 0.20 : 0.95;
      c.fillStyle = 'hsl(' + hue + ',85%,58%)';
      rr(c, kx - nw/2, Math.max(0, y - nh/2), nw, nh, 5, 5);
      c.fill();
    }
  }
  c.globalAlpha = 1;

  // 琴键
  drawKeys(c);

  // 命中线
  const gline = c.createLinearGradient(0, 0, W, 0);
  gline.addColorStop(0, th.lane + '0)');
  gline.addColorStop(0.5, th.lane + '0.65)');
  gline.addColorStop(1, th.lane + '0)');
  c.fillStyle = gline;
  c.fillRect(0, hitY - 1, W, 2);
}

/* =========================================================
   主题
   ========================================================= */
const THEMES = {
  dark: {
    bg:'#0b1210', panel:'#121b18', line:'#22302b',
    keyTop:'#0a7d6b', keyBot:'#065f52', keyBorder:'rgba(0,0,0,0.38)',
    keyHighlight:'rgba(255,255,255,0.10)',
    hlTop:'#ffd24a', hlBot:'#e0a800', hlBorder:'rgba(255,255,255,0.45)',
    glow:'rgba(255,210,74,0.90)', shadow:'rgba(0,0,0,0.50)',
    ink:'#e8f3ef', subInk:'rgba(232,243,239,0.50)', keyLabel:'rgba(232,243,239,0.38)',
    onInk:'#241a00', onInkDim:'rgba(36,26,0,0.75)',
    tineInk:'#eafff6', tineSub:'rgba(234,255,246,0.62)', tineKey:'rgba(234,255,246,0.50)',
    btnBg:'#0d1714', btnBorder:'#22302b',
    accent:'#3ddc97', lane:'rgba(61,220,151,'
  },
  light: {
    bg:'#eef4f1', panel:'#ffffff', line:'#d3e2dc',
    keyTop:'#16b981', keyBot:'#0f9d6e', keyBorder:'rgba(0,60,45,0.20)',
    keyHighlight:'rgba(255,255,255,0.38)',
    hlTop:'#ffc94d', hlBot:'#f59f00', hlBorder:'rgba(120,80,0,0.35)',
    glow:'rgba(245,159,0,0.55)', shadow:'rgba(0,60,45,0.20)',
    ink:'#0d2a20', subInk:'rgba(13,42,32,0.55)', keyLabel:'rgba(13,42,32,0.45)',
    onInk:'#3a2600', onInkDim:'rgba(58,38,0,0.78)',
    tineInk:'#ffffff', tineSub:'rgba(255,255,255,0.70)', tineKey:'rgba(255,255,255,0.58)',
    btnBg:'#ffffff', btnBorder:'#d3e2dc',
    accent:'#0f9d6e', lane:'rgba(15,157,110,'
  }
};
let themeName = 'dark';
const TH = () => THEMES[themeName] || THEMES.dark;

function applyTheme(name, persist){
  themeName = THEMES[name] ? name : 'dark';
  const th = TH();
  const r = document.documentElement.style;
  r.setProperty('--bg', th.bg);
  r.setProperty('--panel', th.panel);
  r.setProperty('--line', th.line);
  r.setProperty('--ink', th.ink);
  r.setProperty('--accent', th.accent);
  r.setProperty('--muted', th.subInk);
  r.setProperty('--btn-bg', th.btnBg);
  r.setProperty('--btn-border', th.btnBorder);
  document.documentElement.setAttribute('data-theme', themeName);
  const btn = document.getElementById('themeBtn');
  if (btn) btn.textContent = themeName === 'dark' ? '☀' : '☾';
  if (persist) Store.set('theme', themeName);
}
function toggleTheme(){
  applyTheme(themeName === 'dark' ? 'light' : 'dark', true);
}

function drawKeys(c){
  const th = TH();
  for (const k of geom.keys){
    const on = isActive(k.i);
    const jp = jianpu(k.midi, S.baseMidi);
    const compact = k.w < 30;
    const press = on ? 2 : 0;
    const top = k.top + press;
    const h = k.h - press;
    const rBot = Math.min(22, Math.max(8, k.w * 0.55));

    // 主体：上方形，下方大圆角（参考站点的手感）
    c.save();
    if (on){
      c.shadowColor = th.glow;
      c.shadowBlur = 26;
    } else {
      c.shadowColor = th.shadow;
      c.shadowBlur = 6;
      c.shadowOffsetY = 3;
    }
    const g = c.createLinearGradient(0, top, 0, top + h);
    if (on){ g.addColorStop(0, th.hlTop); g.addColorStop(1, th.hlBot); }
    else    { g.addColorStop(0, th.keyTop); g.addColorStop(1, th.keyBot); }
    rr(c, k.x, top, k.w, h, 3, rBot);
    c.fillStyle = g;
    c.fill();
    c.restore();

    // 描边
    c.save();
    rr(c, k.x + 0.75, top + 0.75, k.w - 1.5, h - 1.5, 3, rBot);
    c.strokeStyle = on ? th.hlBorder : th.keyBorder;
    c.lineWidth = 1.5;
    c.stroke();
    c.restore();

    // 顶部高光条
    c.save();
    rr(c, k.x + 2, top + 1.5, k.w - 4, 3, 1.5, 1.5);
    c.fillStyle = on ? 'rgba(255,255,255,0.55)' : th.keyHighlight;
    c.fill();
    c.restore();

    const fs = Math.max(9, Math.min(17, k.w * 0.44));
    c.textAlign = 'left';

    // 简谱数字（主）
    c.textBaseline = 'top';
    c.fillStyle = on ? th.onInk : th.tineInk;
    c.font = '800 ' + fs + 'px system-ui,sans-serif';
    c.fillText(jp.num + (jp.dots ? '·'.repeat(jp.dots) : ''), k.x + 4, top + 6);

    // 音名（次）
    if (!compact){
      c.fillStyle = on ? th.onInkDim : th.tineSub;
      c.font = '500 ' + Math.max(7, fs * 0.52) + 'px system-ui,sans-serif';
      c.fillText(midiName(k.midi), k.x + 4, top + 6 + fs + 1);
    }

    // 键盘键（斜体，参考站风格）
    c.fillStyle = on ? th.onInkDim : th.tineKey;
    c.font = 'italic 600 ' + Math.max(7, fs * 0.54) + 'px ui-monospace,monospace';
    c.textBaseline = 'bottom';
    c.fillText(keyChar(k.i).toUpperCase(), k.x + 4, top + h - 5);
  }
}

/* =========================================================
   7. 音高映射 + 编配
   ========================================================= */
function availableMidis(){
  return S.slots.filter(v => v != null).sort((a,b)=>a-b);
}

// 为当前乐器尺寸找最优移调：让尽量多的音落在音域内、尽量少折叠
function bestTranspose(raw){
  const list = availableMidis();
  const lo = list[0], hi = list[list.length-1];
  let best = 0, bestCost = Infinity;
  for (let t = -24; t <= 24; t++){
    let cost = 0;
    for (const n of raw){
      let p = n.midi + t, folds = 0;
      while (p < lo){ p += 12; folds++; }
      while (p > hi){ p -= 12; folds++; }
      let d = Infinity;
      for (const q of list){ const dd = Math.abs(q - p); if (dd < d) d = dd; }
      cost += d + folds * 4;
    }
    if (cost < bestCost - 1e-9){ bestCost = cost; best = t; }
  }
  return best;
}

function mapPitch(p){
  const list = availableMidis();
  const lo = list[0], hi = list[list.length-1];
  while (p < lo) p += 12;
  while (p > hi) p -= 12;
  let b = list[0], bd = Infinity;
  for (const q of list){ const d = Math.abs(q - p); if (d < bd){ bd = d; b = q; } }
  return b;
}

function remapSong(){
  if (!S.rawSong.length){ S.song = []; S.duration = 0; S.transpose = 0; return; }
  S.transpose = bestTranspose(S.rawSong);
  S.song = S.rawSong.map(n => ({ t: n.t, midi: mapPitch(n.midi + S.transpose) }));
  S.duration = S.song.length ? S.song[S.song.length-1].t : 0;
  els.transposeInfo.textContent = '移调 ' + (S.transpose >= 0 ? '+' : '') + S.transpose;
}

/* =========================================================
   8. 交互
   ========================================================= */
// 键盘映射：参考 kalimba-online 的 21 键方案（左→右）
//   P E R A S D F X C V B N M , H J K U I O W
// 中间最低音固定在 B（左手食指），键数变少时以 B 为中心取窗口，
// 这样无论多少键，中音区永远落在同一片手指下方。
const KB_MASTER = ['p','e','r','a','s','d','f','x','c','v','b','n','m',',','h','j','k','u','i','o','w'];
const KB_CENTER = 10;                      // 主序列里 'b' 的下标
let   KB_CHARS  = KB_MASTER.slice();       // 当前键数对应的映射

function kbLayout(n){
  const half = Math.floor(n / 2);
  let start = KB_CENTER - half;
  start = Math.max(0, Math.min(start, KB_MASTER.length - n));
  return KB_MASTER.slice(start, start + n);
}
const keyChar = i => KB_CHARS[i] || '';

function hitKey(i, byUser){
  const midi = S.slots[i];
  if (midi == null) return;
  autoFsOnce();
  ensureAudio();
  if (actx.state === 'suspended') actx.resume();
  playTine(midi);
  markActive(i, byUser ? 240 : 170);
  if (byUser && S.mode === 'practice' && S.running) judge(i, midi);
}
function releaseKey(i){ active.delete(i); }

// 就近命中：落在琴键区就取最近的键，缝隙不再吞掉触摸
function hexOf(x, y){
  if (y < geom.hitY - 24) return -1;
  let best = -1, bd = Infinity;
  for (const k of geom.keys){
    const cx = k.x + k.w / 2;
    const d = Math.abs(x - cx);
    if (d < bd){ bd = d; best = k.i; }
  }
  return best;
}

function judge(keyIdx, midi){
  const now = songTime();
  let best = -1, bd = Infinity;
  for (let k = 0; k < S.song.length; k++){
    if (S.triggered[k] || S.song[k].midi !== midi) continue;
    const d = Math.abs(S.song[k].t - now);
    if (d < bd){ bd = d; best = k; }
  }
  if (best >= 0 && bd <= 0.19){
    S.triggered[best] = 1; S.hits++;
    if (bd <= 0.09){ S.score += 100; showJudge('完美', 'perfect'); }
    else { S.score += 60; showJudge('良好', 'good'); }
    S.combo++; S.bestCombo = Math.max(S.bestCombo, S.combo);
  } else if (S.combo > 0){ S.combo = 0; showJudge('断', 'miss'); }
  updateHud();
}
function showJudge(txt, cls){
  els.judge.textContent = txt;
  els.judge.className = 'judge j-' + cls;
  clearTimeout(showJudge._t);
  showJudge._t = setTimeout(() => { els.judge.textContent = ' '; els.judge.className = 'judge'; }, 420);
}
function updateHud(){
  els.score.textContent = String(S.score);
  els.combo.textContent = String(S.combo);
  els.hits.textContent = S.hits + '/' + S.total;
}
function songTime(){ return S.running ? (performance.now() - S.startWall) / 1000 * S.speed : 0; }

/* =========================================================
   9. 主循环（常驻，保证录制时持续出帧）
   ========================================================= */
let rafId = 0;
function frame(){
  const t = songTime();
  if (S.running){
    for (let i = 0; i < S.song.length; i++){
      if (S.triggered[i]) continue;
      if (S.song[i].t <= t){
        S.triggered[i] = 1;
        if (S.mode === 'demo'){
          const idx = S.slots.indexOf(S.song[i].midi);
          if (idx >= 0) hitKey(idx, false);
          S.hits++; S.combo++; S.bestCombo = Math.max(S.bestCombo, S.combo);
          updateHud();
        }
      }
    }
    els.prog.textContent = t.toFixed(1) + ' / ' + S.duration.toFixed(1);
    if (t > S.duration + 1.2) stop();
  }
  drawScene(t);
  if (rec.state === 'recording') updateRecInfo();
  rafId = requestAnimationFrame(frame);
}

/* =========================================================
   10. 播放控制
   ========================================================= */
function start(){
  autoFsOnce();
  ensureAudio();
  if (actx.state === 'suspended') actx.resume();
  S.triggered = new Uint8Array(S.song.length);
  S.total = S.song.length;
  S.score = 0; S.combo = 0; S.hits = 0; S.bestCombo = 0;
  S.running = true; S.startWall = performance.now();
  updateHud();
  els.startBtn.disabled = true;
  els.stopBtn.disabled = false;
  els.prog.textContent = '0.0 / ' + S.duration.toFixed(1);
}
function stop(){
  S.running = false;
  els.startBtn.disabled = false;
  els.stopBtn.disabled = true;
  active.clear();
}

/* =========================================================
   11. 录制
   ========================================================= */
const rec = { state:'idle', mr:null, chunks:[], t0:0, mime:'' };

function pickMime(){
  const cands = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4'
  ];
  for (const m of cands){
    try { if (MediaRecorder.isTypeSupported(m)) return m; } catch(e){}
  }
  return '';
}

async function startRecording(){
  if (rec.state === 'recording') return;
  autoFsOnce();
  ensureAudio();

  // 音频上下文必须先真正跑起来，否则音轨不产数据，整段录制会卡死
  if (actx.state === 'suspended'){
    try {
      await Promise.race([actx.resume(), new Promise(r => setTimeout(r, 900))]);
    } catch(e){}
  }
  const audioOk = actx.state === 'running';

  if (!recDest && audioOk){
    recDest = actx.createMediaStreamDestination();
    master.connect(recDest);
  }

  if (!els.canvas.captureStream){
    showHint('当前浏览器不支持画布录制，请用 Chrome / Edge');
    return;
  }
  const vStream = els.canvas.captureStream(30);
  const tracks = vStream.getVideoTracks().slice();
  if (audioOk && recDest){
    tracks.push(...recDest.stream.getAudioTracks());
  }
  const mixed = new MediaStream(tracks);

  // 有音轨时优先带 opus，否则纯视频
  const mime = audioOk ? (pickMime() || 'video/webm') : 'video/webm;codecs=vp8';
  try {
    rec.mr = new MediaRecorder(mixed, {
      mimeType: mime || undefined,
      videoBitsPerSecond: 5000000,
      audioBitsPerSecond: 192000
    });
  } catch (e){
    showHint('录制启动失败：' + e.message);
    return;
  }

  rec.chunks = [];
  rec.mime = mime || 'video/webm';
  rec.audioOk = audioOk;
  rec.mr.ondataavailable = e => { if (e.data && e.data.size) rec.chunks.push(e.data); };
  rec.mr.onerror = e => { showHint('录制出错：' + (e.error && e.error.name || 'unknown')); };
  rec.mr.onstop = () => {
    const blob = new Blob(rec.chunks, { type: rec.mime });
    if (!blob.size){
      rec.state = 'idle'; rec.mr = null;
      els.recBtn.classList.remove('on'); els.recBtn.textContent = '●';
      els.recInfo.style.display = 'none';
      showHint('录制没有产生数据，请先点一下琴键再录');
      return;
    }
    // 小红书容器禁止 <a download>，只接受 xhsfile:// 或 Data URI
    if (IS_XHS){
      // Data URI 是官方接受的形式；blob URL / http / file:// 都不行
      const reader = new FileReader();
      reader.onload = () => {
        try {
          XHS.saveMediaToPhotosAlbum({
            items: [{ type: 'video', filePath: reader.result }],
            success: () => showHint('已保存到相册'),
            fail: (e) => showHint('保存失败：' + (e && e.errMsg || '未知'))
          });
        } catch(e){ showHint('保存失败：' + e.message); }
      };
      reader.onerror = () => showHint('视频编码失败');
      reader.readAsDataURL(blob);
    } else {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'kalimba-' + new Date().toISOString().replace(/[:.]/g,'-').slice(0,19) + '.webm';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
    }
    rec.state = 'idle';
    rec.mr = null;
    els.recBtn.classList.remove('on');
    els.recBtn.textContent = '●';
    els.recInfo.style.display = 'none';
    if (!IS_XHS) showHint('已保存 ' + (blob.size/1048576).toFixed(1) + ' MB' + (audioOk ? '' : '（无音轨）'));
  };

  rec.mr.start(1000);
  rec.state = 'recording';
  rec.t0 = performance.now();
  els.recBtn.classList.add('on');
  els.recBtn.textContent = '■';
  els.recInfo.style.display = '';
  showHint(audioOk ? '录制中 · 点 <b>■</b> 停止并保存'
                   : '录制中（无音轨，先点一下琴键可录音）');
}

function stopRecording(){
  if (rec.state !== 'recording' || !rec.mr) return;
  rec.mr.stop();
  rec.state = 'stopping';
}

function toggleRecording(){
  if (rec.state === 'recording') stopRecording();
  else startRecording();
}

function updateRecInfo(){
  const s = Math.floor((performance.now() - rec.t0) / 1000);
  els.recTime.textContent = Math.floor(s/60) + ':' + String(s%60).padStart(2,'0');
}

/* =========================================================
   12. 全屏
   ========================================================= */
const fsRoot = document.documentElement;
const fsHint = document.getElementById('fsHint');
const fsBtn = document.getElementById('fsBtn');
const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
// 小工具容器禁用 requestFullscreen；Toy 用 SDK 的 setContainerMode 切沉浸
const fsSupported = () => {
  if (IS_XHS) return false;
  if (IS_TOY) return !!(TOY && (TOY.setContainerMode || TOY.setImmersive));
  return !!(fsRoot.requestFullscreen || fsRoot.webkitRequestFullscreen);
};

let hintTimer = 0;
function showHint(html, ms = 2600){
  fsHint.innerHTML = html;
  fsHint.classList.add('show');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => fsHint.classList.remove('show'), ms);
}
function syncFsBtn(){
  const on = IS_TOY ? toyImmersive : isFs();
  document.body.classList.toggle('fs', on);
  if (fsBtn){ fsBtn.textContent = on ? '⤢' : '⛶'; fsBtn.title = on ? '退出全屏' : '全屏'; }
}
let toyImmersive = false;
function requestFs(){
  if (!fsSupported()) return false;
  if (IS_TOY){
    try {
      if (TOY.setContainerMode) TOY.setContainerMode({ immersive: true });
      else TOY.setImmersive(true);
      toyImmersive = true;
      syncFsBtn();
    } catch(e){}
    return true;
  }
  if (isFs()) return false;
  const p = (fsRoot.requestFullscreen || fsRoot.webkitRequestFullscreen).call(fsRoot, { navigationUI:'hide' });
  if (p && p.catch) p.catch(() => {});
  return true;
}
function exitFs(){
  if (IS_TOY){
    if (!toyImmersive) return;
    try {
      if (TOY.setContainerMode) TOY.setContainerMode({ immersive: false });
      else TOY.setImmersive(false);
      toyImmersive = false;
      syncFsBtn();
    } catch(e){}
    return;
  }
  if (!isFs()) return;
  const fn = document.exitFullscreen || document.webkitExitFullscreen;
  if (fn) fn.call(document);
}
function toggleFs(){ (IS_TOY ? toyImmersive : isFs()) ? exitFs() : requestFs(); }

let fsAutoTried = false;
function autoFsOnce(){
  if (fsAutoTried) return;
  fsAutoTried = true;
  if (!fsSupported() || isFs()) return;
  if (requestFs()) showHint('已进入全屏 · 点 <b>⤢</b> 退出');
}

/* =========================================================
   13. 曲目
   ========================================================= */
const PRESET_WA = [[0.0,"B4"],[0.3,"C5"],[0.6,"D5"],[0.9,"E5"],[1.2,"B5"],[2.1,"G5"],[2.7,"A5"],[3.6,"G5"],[4.2,"G5"],[4.5,"A5"],[4.8,"B5"],[5.1,"C6"],[6.0,"E5"],[6.3,"B5"],[6.9,"G5"],[7.5,"G5"],[8.7,"G5"],[9.6,"E5"],[9.9,"E5"],[10.5,"B4"],[10.8,"G4"],[10.95,"A4"],[12.0,"E5"],[12.3,"D5"],[12.9,"A4"],[13.35,"G4"],[13.8,"E4"],[14.1,"A4"],[14.4,"B4"],[14.7,"C5"],[15.0,"B4"],[15.3,"C5"],[15.6,"B4"],[15.9,"A4"],[16.5,"G4"],[16.95,"B4"],[17.7,"A4"],[18.0,"G4"],[19.2,"E5"],[19.5,"E5"],[20.1,"B4"],[20.4,"G4"],[20.55,"A4"],[21.6,"E5"],[21.9,"D5"],[22.5,"A4"],[22.95,"G4"],[23.7,"E4"],[24.0,"B4"],[24.3,"C5"],[24.9,"E4"],[25.2,"D5"],[25.5,"B4"],[26.1,"A4"],[26.7,"B4"],[27.9,"G4"],[28.8,"G4"],[29.1,"D5"],[30.0,"D5"],[30.3,"D5"],[30.9,"C5"],[31.5,"B4"],[31.8,"C5"],[31.95,"D5"],[32.25,"E5"],[32.55,"G4"],[33.3,"E4"],[33.6,"G4"],[33.9,"D5"],[34.8,"D5"],[35.1,"D5"],[35.7,"C5"],[36.3,"B4"],[36.6,"C5"],[36.75,"D5"],[37.5,"A4"],[38.1,"G4"],[38.4,"G4"],[38.7,"D5"],[39.6,"G4"],[39.9,"D5"],[40.5,"C5"],[41.1,"B4"],[41.4,"C5"],[41.7,"D5"],[42.0,"E5"],[42.9,"E4"],[43.2,"G5"],[43.8,"G5"],[44.1,"F5"],[44.4,"F5"],[44.7,"D5"],[45.0,"D5"],[45.3,"C5"],[45.6,"D5"],[45.9,"C5"],[46.5,"C5"],[47.1,"G4"],[47.4,"G4"],[48.0,"B4"],[48.3,"C5"],[48.6,"D5"],[48.9,"E5"],[49.2,"B5"],[50.1,"G5"],[50.7,"F5"],[51.0,"G5"],[51.3,"A5"],[51.6,"G5"],[52.8,"B4"],[53.1,"C5"],[53.4,"D5"],[53.7,"E5"],[54.0,"B5"],[54.6,"G5"],[55.2,"E5"],[55.5,"A5"],[55.95,"A5"],[56.4,"B5"],[57.6,"B4"],[57.9,"C5"],[58.2,"D5"],[58.5,"E5"],[58.8,"B5"],[59.4,"G5"],[60.0,"E5"],[60.3,"F5"],[60.6,"G5"],[60.9,"A5"],[61.2,"G5"],[61.8,"G5"],[62.1,"A5"],[62.4,"B5"],[63.6,"C5"],[64.2,"E5"],[64.8,"E5"],[65.1,"G5"],[65.7,"F5"],[66.3,"G5"],[66.6,"A5"],[67.2,"B4"],[67.5,"C5"],[67.8,"D5"],[68.1,"E5"],[68.4,"B5"],[69.0,"G5"],[69.9,"F5"],[70.2,"G5"],[70.5,"A5"],[70.8,"G5"],[72.0,"B4"],[72.3,"C5"],[72.6,"D5"],[72.9,"E5"],[73.2,"B5"],[73.8,"G5"],[74.4,"E5"],[74.7,"A5"],[75.15,"A5"],[75.6,"B5"],[76.8,"B4"],[77.1,"C5"],[77.4,"D5"],[77.7,"E5"],[78.0,"B5"],[78.9,"G5"],[79.5,"F5"],[79.8,"G5"],[80.1,"A5"],[80.4,"G5"],[81.0,"G5"],[81.3,"A5"],[81.6,"B5"],[82.8,"C5"],[83.4,"E5"],[84.0,"E5"],[84.3,"C6"],[84.9,"B5"],[85.5,"G5"],[85.8,"A5"],[86.4,"G5"],[87.6,"E4"],[88.2,"B4"],[89.1,"A4"],[90.0,"G4"],[91.5,"C5"],[91.8,"D5"],[92.1,"E5"],[92.4,"B5"],[93.3,"G5"],[93.9,"G5"],[95.19,"G5"],[96.71,"G4"],[96.79,"B4"],[96.87,"D5"],[96.95,"G5"]];

function loadPreset(kind){
  if (kind === 'wa'){
    S.rawSong = PRESET_WA.map(([t, nm]) => ({ t, midi: nameToMidi(nm) }))
                         .filter(n => n.midi != null).sort((a,b)=>a.t-b.t);
    S.songName = '白色相簿';
  } else if (kind === 'scale'){
    const seq = []; let t = 0;
    for (let r = 0; r < 2; r++){
      for (const d of MAJOR){ seq.push({t, midi: 60 + d}); t += 0.45; }
      seq.push({t, midi: 72}); t += 0.45;
    }
    S.rawSong = seq; S.songName = 'C 大调音阶';
  } else {
    S.rawSong = []; S.songName = '空白';
  }
  els.songname.textContent = S.songName;
  buildLayout();
  remapSong();
  els.notecount.textContent = String(S.song.length);
  els.prog.textContent = '0.0 / ' + S.duration.toFixed(1);
}

/* =========================================================
   14. 事件
   ========================================================= */
els.keyCount.addEventListener('change', () => {
  S.keyCount = parseInt(els.keyCount.value, 10);
  S.userPickedKeys = true;
  const wasRunning = S.running;
  stop(); buildLayout(); remapSong();
  els.notecount.textContent = String(S.song.length);
  if (wasRunning) start();
});
els.songSel.addEventListener('change', () => { stop(); loadPreset(els.songSel.value); });
els.mode.addEventListener('change', () => { S.mode = els.mode.value; stop(); });
els.speed.addEventListener('input', () => {
  S.speed = parseFloat(els.speed.value);
  els.speedVal.textContent = S.speed.toFixed(2) + '×';
});
els.lead.addEventListener('input', () => {
  S.leadSec = parseFloat(els.lead.value);
  els.leadVal.textContent = S.leadSec.toFixed(1) + 's';
});
els.startBtn.addEventListener('click', start);
els.stopBtn.addEventListener('click', stop);
els.recBtn.addEventListener('click', toggleRecording);
els.panelBtn.addEventListener('click', () => els.panel.classList.toggle('collapsed'));
fsBtn.addEventListener('click', () => {
  if (!fsSupported()){ showHint('当前浏览器不支持全屏，可用「添加到主屏幕」获得接近全屏的效果'); return; }
  toggleFs();
});
['fullscreenchange','webkitfullscreenchange'].forEach(ev =>
  document.addEventListener(ev, () => {
    syncFsBtn();
    const wasRunning = S.running;
    stop();
    buildLayout();
    if (wasRunning) start();
  })
);

// 小工具容器不提供原生文件选择（只能选图片/视频），MIDI 导入在小工具里不可用
if (els.importBtn){
  els.importBtn.addEventListener('click', () => { if (els.midiFile) els.midiFile.click(); });
}
if (els.midiFile) els.midiFile.addEventListener('change', async () => {
  const f = els.midiFile.files && els.midiFile.files[0];
  if (!f) return;
  try {
    const res = parseMidi(await f.arrayBuffer());
    stop();
    S.rawSong = res.notes;
    S.songName = f.name.replace(/\.(mid|midi)$/i, '');
    els.songname.textContent = S.songName;
    buildLayout(); remapSong();
    els.notecount.textContent = String(S.song.length);
    els.prog.textContent = '0.0 / ' + S.duration.toFixed(1);
    showJudge('导入 ' + S.song.length + ' 音', 'perfect');
  } catch (e){
    alert('MIDI 解析失败：' + e.message);
  }
  els.midiFile.value = '';
});

/* ---- 指针 ---- */
const pointers = new Map();   // pointerId -> keyIndex

els.canvas.addEventListener('pointerdown', e => {
  e.preventDefault();
  const r = els.canvas.getBoundingClientRect();
  const i = hexOf(e.clientX - r.left, e.clientY - r.top);
  if (i < 0) return;
  pointers.set(e.pointerId, i);
  try { els.canvas.setPointerCapture(e.pointerId); } catch(_){}
  hitKey(i, true);
});
function endPointer(e){
  const i = pointers.get(e.pointerId);
  if (i != null){ pointers.delete(e.pointerId); releaseKey(i); }
}
els.canvas.addEventListener('pointerup', endPointer);
els.canvas.addEventListener('pointercancel', endPointer);
els.canvas.addEventListener('pointerleave', endPointer);

/* ---- 键盘 ---- */
const kd = new Set();
window.addEventListener('keydown', e => {
  if (e.repeat) return;
  const ch = e.key.toLowerCase();
  const i = KB_CHARS.indexOf(ch);
  if (i >= 0 && i < S.keyCount){
    e.preventDefault();
    if (!kd.has(ch)){ kd.add(ch); hitKey(i, true); }
    return;
  }
  if (e.code === 'Space'){ e.preventDefault(); S.running ? stop() : start(); }
});
window.addEventListener('keyup', e => {
  const ch = e.key.toLowerCase();
  kd.delete(ch);
  const i = KB_CHARS.indexOf(ch);
  if (i >= 0 && i < S.keyCount) releaseKey(i);
});

/* ---- 尺寸 / 方向 ---- */
let rzT = 0, lastPortrait = isPortrait();
function onViewportChange(){
  clearTimeout(rzT);
  rzT = setTimeout(() => {
    const p = isPortrait();
    const changed = p !== lastPortrait;
    lastPortrait = p;
    const wasRunning = S.running;
    stop();
    applyOrientationRecommendation(changed);
    buildLayout(); remapSong();
    els.notecount.textContent = String(S.song.length);
    if (wasRunning) start();
    if (!p && !isFs() && fsSupported()){
      showHint('横屏建议全屏 · 点 <b>⛶</b> 可多出约 15% 高度');
    }
  }, 200);
}
window.addEventListener('resize', onViewportChange);
window.addEventListener('orientationchange', onViewportChange);

/* =========================================================
   15. 启动 + PWA
   ========================================================= */
function boot(){
  applyOrientationRecommendation(true);
  loadPreset('wa');
  els.panel.classList.toggle('collapsed', Math.min(window.innerWidth, window.innerHeight) < 520);
  // 小红书容器里 MediaRecorder / Web Audio 尚未确认可用，先隐藏录制入口
  if (IS_XHS && els.recBtn) els.recBtn.style.display = 'none';
  // 主题：优先用上次选择，否则跟随系统
  const savedTheme = Store.get('theme', null);
  const sysLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
  applyTheme(savedTheme || (sysLight ? 'light' : 'dark'), false);
  const themeBtnEl = document.getElementById('themeBtn');
  if (themeBtnEl) themeBtnEl.addEventListener('click', toggleTheme);

  syncFsBtn();
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(frame);
}
boot();

// 打包平台（小红书 / Toy）本身是离线包，不需要也不该注册 Service Worker
if (!IS_BUNDLED && 'serviceWorker' in navigator){
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}