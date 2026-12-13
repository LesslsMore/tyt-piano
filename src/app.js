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

// 存储：小工具禁止 localStorage，必须走平台 API。
// 平台文档里的存储接口是异步的 setStorage/getStorage（Promise），
// 同步版 setStorageSync/getStorageSync 在真机上不存在——之前直接抛错被吞掉，
// 导致容器里 theme / rotated / 自定义曲目 全都存不下来。
// 这里用内存缓存做同步读写，启动时先 preloadStore() 把值拉进缓存。
const MEM = Object.create(null);
const Store = {
  get(k, dflt){
    try {
      if (k in MEM) return MEM[k];
      if (IS_XHS) return dflt;
      const s = localStorage.getItem(k);
      return s == null ? dflt : JSON.parse(s);
    } catch(e){ return dflt; }
  },
  set(k, v){
    MEM[k] = v;
    try {
      const s = JSON.stringify(v);
      if (!IS_XHS){ localStorage.setItem(k, s); return; }
      if (!XHS) return;
      if (typeof XHS.setStorageSync === 'function'){ XHS.setStorageSync(k, s); return; }
      if (typeof XHS.setStorage === 'function'){
        const r = XHS.setStorage({ key: k, data: s });
        if (r && typeof r.catch === 'function') r.catch(() => {});
      }
    } catch(e){}
  }
};
// 容器里把已有存档读进内存缓存；失败就当没有，不影响启动
function preloadStore(keys){
  return new Promise(resolve => {
    if (!IS_XHS || !XHS) return resolve();
    const getOne = (k) => {
      try {
        if (typeof XHS.getStorageSync === 'function'){
          const v = XHS.getStorageSync(k);
          if (v !== '' && v != null) MEM[k] = JSON.parse(v);
          return Promise.resolve();
        }
        if (typeof XHS.getStorage === 'function'){
          return Promise.resolve(XHS.getStorage({ key: k })).then(r => {
            const raw = r && (r.data !== undefined ? r.data : r.value);
            if (raw !== undefined && raw !== null && raw !== '') MEM[k] = JSON.parse(raw);
          });
        }
      } catch(_){}
      return Promise.resolve();
    };
    Promise.all(keys.map(k => getOne(k).catch(() => {}))).then(() => resolve(), () => resolve());
  });
}

// 平台用户名：能拿到就用，拿不到退回作者名
let userName = '知行学思';
function applyUserName(n){
  if (!n) return;
  userName = String(n).slice(0, 24);
  const el = document.querySelector('.author');
  if (el) el.innerHTML = 'by <b>' + userName.replace(/[<>&]/g, '') + '</b>';
}
function fetchUserName(){
  const cands = [
    () => window.xhs && window.xhs.miniTool && window.xhs.miniTool.getUserInfo && window.xhs.miniTool.getUserInfo(),
    () => window.xhs && window.xhs.miniTool && window.xhs.miniTool.getUserProfile && window.xhs.miniTool.getUserProfile(),
    () => window.xhs && typeof window.xhs.config === 'function' && window.xhs.config()
  ];
  for (const fn of cands){
    let r;
    try { r = fn(); } catch(e){ continue; }
    if (!r) continue;
    const pick = (o) => o && (o.nickname || o.nickName || o.userName || o.name ||
                              (o.userInfo && (o.userInfo.nickname || o.userInfo.nickName)) ||
                              (o.user && (o.user.nickname || o.user.nickName)));
    if (typeof r === 'object' && pick(r)) { applyUserName(pick(r)); return; }
    if (r && typeof r.then === 'function'){
      r.then(o => { const n = pick(o); if (n) applyUserName(n); }).catch(() => {});
      return;
    }
  }
}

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
  loadSamples();
}
function playSynth(midi, gain = 1){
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

/* ---- 采样音源：kalimba-online 的 Keylimba Soundfont ----
   28 个采样（A3–G6），没有的音用最近采样 + playbackRate 变调补齐，
   与 soundfont-player 的做法一致。音源未加载时回退到合成音。 */
let samples = null, samplePromise = null;

function loadSamples(){
  if (samplePromise) return samplePromise;
  const sf = (typeof MIDI !== 'undefined' && MIDI.Soundfont && MIDI.Soundfont.kalimba) ? MIDI.Soundfont.kalimba : null;
  if (!sf){ samplePromise = Promise.resolve(null); return samplePromise; }
  const entries = Object.keys(sf).map(n => ({ midi: nameToMidi(n), uri: sf[n] })).filter(e => e.midi != null);
  samplePromise = Promise.all(entries.map(e =>
    fetch(e.uri).then(r => r.arrayBuffer()).then(buf => new Promise(res => {
      try { actx.decodeAudioData(buf, b => res({ midi: e.midi, buf: b }), () => res(null)); }
      catch (_) { res(null); }
    })).catch(() => null)
  )).then(list => {
    samples = list.filter(Boolean).sort((a, b) => a.midi - b.midi);
    return samples;
  }).catch(() => null);
  return samplePromise;
}

function playSample(midi, gain){
  let best = samples[0], bd = Infinity;
  for (const sm of samples){
    const d = Math.abs(sm.midi - midi);
    if (d < bd){ bd = d; best = sm; }
  }
  const src = actx.createBufferSource();
  src.buffer = best.buf;
  src.playbackRate.value = Math.pow(2, (midi - best.midi) / 12);
  const g = actx.createGain();
  g.gain.value = Math.min(1.6, Math.max(0.2, 0.9 * gain));
  src.connect(g).connect(master);
  src.start();
}

function playTine(midi, gain = 1){
  if (!actx) return;
  if (samples && samples.length) playSample(midi, gain);
  else playSynth(midi, gain);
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
  startBtn: $('startBtn'), stopBtn: $('stopBtn'), recBtn: $('recBtn'), shareBtn: $('shareBtn'),
  midiFile: $('midiFile'),
  panel: $('panel'), panelBtn: $('panelBtn'), orientChip: $('orientChip'),
  songDel: $('songDel'), songRecBar: $('songRecBar'), songRecCount: $('songRecCount'),
  songRecSave: $('songRecSave'), songRecCancel: $('songRecCancel'),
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
let rotated = false;   // 伪横屏（CSS 旋转）
const isPortrait = () => rotated ? false : (window.innerHeight >= window.innerWidth);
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
// 容器安全区：env(safe-area-inset-*) 在 Android WebView 里恒为 0，
// 只能向平台要真实的状态栏/胶囊矩形，再按伪横屏的边对应关系写回 padding。
// 伪横屏下：内容 上/右/下/左 ↔ 物理 右/下/左/上
function applySafeInsets(){
  const mt = window.xhs && window.xhs.miniTool;
  if (!mt || typeof mt.getWindowInfo !== 'function') return;
  const apply = (info) => {
    if (!info) return;
    const W = info.windowWidth || window.innerWidth;
    const H = info.windowHeight || window.innerHeight;
    const sa = info.safeArea || {};
    const cap = info.menuButtons && info.menuButtons.capsule;
    const capB = (cap && cap.height > 0 && cap.bottom > 0) ? cap.bottom : 0;
    const physTop    = Math.max(sa.top || 0, capB);
    const physRight  = Math.max(0, W - (sa.right  == null ? W : sa.right));
    const physBottom = Math.max(0, H - (sa.bottom == null ? H : sa.bottom));
    const physLeft   = Math.max(0, sa.left || 0);
    const r = document.documentElement.style;
    const px = v => Math.round(v) + 'px';
    if (rotated){
      // 伪横屏：物理上=内容左。状态栏不允许被占，整页左移让开；
      // 右上角胶囊只挤顶栏（那里全是按钮），画布可以穿过去。
      const capExtra = Math.max(0, capB - (sa.top || 0));
      r.setProperty('--phys-status', px(sa.top || 0));
      r.setProperty('--capsule-extra', px(capExtra));
      r.setProperty('--safe-t', '0px');
    } else {
      r.setProperty('--phys-status', '0px');
      r.setProperty('--capsule-extra', '0px');
      r.setProperty('--safe-t', px(sa.top || 0));
    }
    // 尺寸变了，重排一次琴键
    if (rotated){ buildLayout(); remapSong(); }
  };
  try {
    const ret = mt.getWindowInfo();
    if (ret && typeof ret.then === 'function') ret.then(apply).catch(() => {});
    else apply(ret);
  } catch(_){}
}

// 顶栏实际高度写进 CSS 变量，供浮层设置面板定位
function syncBarMetrics(){
  const tb = document.getElementById('topbar');
  if (!tb) return;
  document.documentElement.style.setProperty('--topbar-h', tb.offsetHeight + 'px');
}
// 录制帧要复用页面上真实的栏高，做到"看到什么就录到什么"
function barHeights(){
  const tb = document.getElementById('topbar');
  const st = document.getElementById('status');
  return {
    top: Math.max(30, Math.round(tb ? tb.offsetHeight : 42)),
    bot: Math.max(22, Math.round(st ? st.offsetHeight : 26))
  };
}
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

  // 容器够宽（含伪横屏的 844）才把标题居中，避免窄屏和按钮重叠
  const tb = document.getElementById('topbar');
  if (tb) document.body.classList.toggle('wide', tb.clientWidth >= 560);
  syncBarMetrics();
  // 键数/模式会被 applyOrientationRecommendation 直接写 value，标签得跟着刷新
  syncPickLabels();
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

function drawScene(c, t){
  const W = geom.W, H = geom.H;
  const th = TH();
  // 清屏与坐标变换由调用方负责（实时预览 / 录制合成共用本函数）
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
// 琴键配色：参考站 kalimba-online 两套主题共用同一组青绿色，不随主题变化
const TINE = {
  top: '#00897b', bot: '#0aa695',
  border: 'rgba(0,40,36,0.22)',
  ink: '#ffffff', sub: 'rgba(255,255,255,0.80)', key: 'rgba(255,255,255,0.62)',
  hlTop: '#ffd24a', hlBot: '#e0a800', hlBorder: 'rgba(255,255,255,0.55)',
  onInk: '#241a00', onInkDim: 'rgba(36,26,0,0.78)',
  glow: 'rgba(255,210,74,0.90)'
};

// 页面配色：取自参考站（Pico CSS 1.5.13 + Material teal）
const THEMES = {
  dark: {
    bg:'#11191f', panel:'#1a232b', line:'#2c3a45',
    ink:'#bbc6ce', subInk:'rgba(187,198,206,0.55)',
    accent:'hsl(195,85%,41%)',
    btnBg:'#1a232b', btnBorder:'#2c3a45',
    lane:'rgba(0,137,123,', shadow:'rgba(0,0,0,0.55)'
  },
  light: {
    bg:'#ffffff', panel:'#f4f7f8', line:'#dfe6ea',
    ink:'#415462', subInk:'rgba(65,84,98,0.60)',
    accent:'hsl(195,85%,41%)',
    btnBg:'#ffffff', btnBorder:'#dfe6ea',
    lane:'rgba(0,137,123,', shadow:'rgba(0,60,45,0.20)'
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
  r.setProperty('--muted', th.subInk);
  r.setProperty('--accent', th.accent);
  r.setProperty('--btn-bg', th.btnBg);
  r.setProperty('--btn-border', th.btnBorder);
  document.documentElement.setAttribute('data-theme', themeName);
  document.documentElement.style.colorScheme = themeName;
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
      c.shadowColor = TINE.glow;
      c.shadowBlur = 26;
    } else {
      c.shadowColor = th.shadow;
      c.shadowBlur = 6;
      c.shadowOffsetY = 3;
    }
    const g = c.createLinearGradient(0, top, 0, top + h);
    if (on){ g.addColorStop(0, TINE.hlTop); g.addColorStop(1, TINE.hlBot); }
    else    { g.addColorStop(0, TINE.top); g.addColorStop(1, TINE.bot); }
    rr(c, k.x, top, k.w, h, 3, rBot);
    c.fillStyle = g;
    c.fill();
    c.restore();

    // 描边
    c.save();
    rr(c, k.x + 0.75, top + 0.75, k.w - 1.5, h - 1.5, 3, rBot);
    c.strokeStyle = on ? TINE.hlBorder : TINE.border;
    c.lineWidth = 1.5;
    c.stroke();
    c.restore();

    // 顶部高光条
    c.save();
    rr(c, k.x + 2, top + 1.5, k.w - 4, 3, 1.5, 1.5);
    c.fillStyle = on ? 'rgba(255,255,255,0.60)' : 'rgba(255,255,255,0.22)';
    c.fill();
    c.restore();

    const fs = Math.max(9, Math.min(17, k.w * 0.44));
    c.textAlign = 'left';

    // 简谱数字（主）
    c.textBaseline = 'top';
    c.fillStyle = on ? TINE.onInk : TINE.ink;
    c.font = '800 ' + fs + 'px system-ui,sans-serif';
    c.fillText(jp.num + (jp.dots ? '·'.repeat(jp.dots) : ''), k.x + 4, top + 6);

    // 音名（次）
    if (!compact){
      c.fillStyle = on ? TINE.onInkDim : TINE.sub;
      c.font = '500 ' + Math.max(7, fs * 0.52) + 'px system-ui,sans-serif';
      c.fillText(midiName(k.midi), k.x + 4, top + 6 + fs + 1);
    }

    // 键盘键（斜体，水平居中）
    c.fillStyle = on ? TINE.onInkDim : TINE.key;
    c.font = 'italic 600 ' + Math.max(7, fs * 0.54) + 'px ui-monospace,monospace';
    c.textAlign = 'center';
    c.textBaseline = 'bottom';
    c.fillText(keyChar(k.i).toUpperCase(), k.x + k.w / 2, top + h - 8);
    c.textAlign = 'left';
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
    // 同分时取 |t| 最小的：整首歌本来就在 C 调音阶里时，±12 的整数倍
    // 都能拿 0 分，不这样挑会一路选到 -7、-12 这种莫名其妙的大移调。
    if (cost < bestCost - 1e-9 ||
        (Math.abs(cost - bestCost) <= 1e-9 && Math.abs(t) < Math.abs(best))){
      bestCost = cost; best = t;
    }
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
  if (byUser && songRec.on){
    if (!songRec.t0) songRec.t0 = performance.now();
    songRec.notes.push({ t: (performance.now() - songRec.t0) / 1000, midi });
    if (els.songRecCount) els.songRecCount.textContent = String(songRec.notes.length);
  }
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
          // 演示模式自动命中，按"完美"计分；否则 HUD 和录制画面里分数永远停在 0
          S.score += 100;
          S.hits++; S.combo++; S.bestCombo = Math.max(S.bestCombo, S.combo);
          updateHud();
        }
      }
    }
    els.prog.textContent = t.toFixed(1) + ' / ' + S.duration.toFixed(1);
    if (t > S.duration + 1.2) stop();
  }
  const dpr = geom.dpr;
  ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx2d.clearRect(0, 0, geom.W, geom.H);
  drawScene(ctx2d, t);
  if (rec.state === 'recording'){
    // 6 秒还没收到任何分片 → 多半是音频轨或 vp9 在容器里编不出来，
    // 立刻退化为纯视频重录，别让用户白等。
    if (!rec.retryDone && rec.mr && rec.chunks.length === 0 && performance.now() - rec.t0 > 6000){
      rec.retryDone = true;
      rec.forceVideoOnly = true;
      try { rec.mr.onstop = null; rec.mr.stop(); } catch(_){}
      rec.state = 'idle'; rec.mr = null;
      startRecording();
      return;
    }
    drawRecordFrame(t); updateRecInfo();
  }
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
const recCanvas = document.createElement('canvas');

// 画面里画一个缩小的 8 键 logo
function drawMiniLogo(c, x, y, sz){
  const g = c.createLinearGradient(0, y, 0, y + sz);
  g.addColorStop(0, '#0aa695'); g.addColorStop(1, '#00897b');
  c.save();
  c.fillStyle = '#11191f';
  const r = sz * 0.22;
  c.beginPath();
  if (c.roundRect) c.roundRect(x, y, sz, sz, r); else c.rect(x, y, sz, sz);
  c.fill();
  const n = 8, center = 3.5, pad = sz * 0.15, area = sz - pad * 2;
  const gap = area / n, w = gap * 0.6;
  const maxH = sz * 0.54, minH = maxH * 0.52, top0 = y + (sz - maxH) * 0.46;
  c.fillStyle = g;
  for (let i = 0; i < n; i++){
    const dist = Math.abs(i - center) / center;
    const h = maxH - dist * (maxH - minH);
    const tx = x + pad + i * gap + (gap - w) / 2;
    c.beginPath();
    if (c.roundRect) c.roundRect(tx, top0, w, h, w * 0.46); else c.rect(tx, top0, w, h);
    c.fill();
  }
  c.restore();
}

// 录制帧 = 顶栏 + 乐器区 + 底栏，和页面上的常驻栏一一对应
// 栏高直接取真实 DOM 高度，避免"录制时才冒出状态栏"的割裂感
function drawRecordFrame(t){
  const W = geom.W, H = geom.H, dpr = geom.dpr;
  const th = TH();
  const bh = barHeights();
  const TOP = bh.top, BOT = bh.bot;
  const totalH = H + TOP + BOT;

  const wantW = Math.round(W * dpr), wantH = Math.round(totalH * dpr);
  if (recCanvas.width !== wantW || recCanvas.height !== wantH){
    recCanvas.width = wantW;
    recCanvas.height = wantH;
  }
  const c = recCanvas.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, totalH);

  // 上下栏底色
  c.fillStyle = th.panel;
  c.fillRect(0, 0, W, TOP);
  c.fillRect(0, TOP + H, W, BOT);

  /* ---- 顶栏：logo + 弹音听 TYT 拇指琴 + 曲目 + by 作者 ---- */
  const pad = Math.round(TOP * 0.34);
  const logoSize = Math.round(TOP * 0.62);
  drawMiniLogo(c, pad, Math.round((TOP - logoSize) / 2), logoSize);

  c.textBaseline = 'middle';
  c.textAlign = 'left';
  const big = Math.round(TOP * 0.40);
  let hx = pad + logoSize + Math.round(TOP * 0.24);
  c.font = '800 ' + big + 'px system-ui,sans-serif';
  c.fillStyle = th.ink;
  c.fillText('弹音听', hx, TOP / 2);
  hx += c.measureText('弹音听 ').width;
  c.fillStyle = th.accent;
  c.font = '600 ' + Math.round(big * 0.74) + 'px system-ui,sans-serif';
  c.fillText('TYT', hx, TOP / 2);
  hx += c.measureText('TYT ').width;
  c.font = '800 ' + big + 'px system-ui,sans-serif';
  c.fillStyle = th.ink;
  c.fillText('拇指琴', hx, TOP / 2);

  c.textAlign = 'center';
  c.font = Math.round(TOP * 0.34) + 'px system-ui,sans-serif';
  c.fillStyle = th.accent;
  c.fillText('曲目 ' + S.songName, W / 2, TOP / 2);

  c.textAlign = 'right';
  c.fillStyle = th.subInk;
  c.font = Math.round(TOP * 0.28) + 'px system-ui,sans-serif';
  c.fillText('by ' + userName, W - pad, TOP / 2);
  c.textAlign = 'left';

  /* ---- 乐器区 ---- */
  c.save();
  c.translate(0, TOP);
  drawScene(c, t);
  c.restore();

  /* ---- 底栏：进度 + 分/连/命中 ---- */
  const by = TOP + H + BOT / 2;
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  c.fillStyle = th.subInk;
  c.font = Math.round(BOT * 0.46) + 'px system-ui,sans-serif';
  c.fillText('进度 ' + t.toFixed(1) + ' / ' + S.duration.toFixed(1) + ' s', pad, by);

  c.textAlign = 'center';
  c.fillStyle = th.ink;
  c.font = Math.round(BOT * 0.52) + 'px system-ui,sans-serif';
  c.fillText('分 ' + S.score + '   连 ' + S.combo + '   命中 ' + S.hits + '/' + S.song.length,
             W / 2, by);
  c.textAlign = 'left';
}

const rec = { state:'idle', mr:null, chunks:[], t0:0, mime:'' };

function pickMime(withAudio, preferMp4){
  const webm = withAudio
    ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
    : ['video/webm;codecs=vp8', 'video/webm'];
  const mp4 = withAudio
    ? ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4']
    : ['video/mp4;codecs=avc1', 'video/mp4'];
  const cands = preferMp4 ? mp4.concat(webm) : webm.concat(mp4);
  for (const m of cands){
    try { if (MediaRecorder.isTypeSupported(m)) return m; } catch(e){}
  }
  return null;
}

async function startRecording(){
  if (rec.state === 'recording') return;
  if (!rec.retryDone) rec.forceVideoOnly = false;
  autoFsOnce();
  ensureAudio();

  // 音频上下文必须先真正跑起来，否则音轨不产数据，整段录制会卡死
  if (actx.state === 'suspended'){
    try {
      await Promise.race([actx.resume(), new Promise(r => setTimeout(r, 900))]);
    } catch(e){}
  }
  const audioOk = actx.state === 'running';
  // 音频轨在部分容器里会让封装整体失败，看门狗触发后降级为纯视频
  const wantAudio = audioOk && !rec.forceVideoOnly;

  if (!recDest && wantAudio){
    recDest = actx.createMediaStreamDestination();
    master.connect(recDest);
  }

  if (!els.canvas.captureStream){
    showHint('当前浏览器不支持画布录制，请用 Chrome / Edge');
    return;
  }
  drawRecordFrame(songTime());
  const vStream = recCanvas.captureStream(30);
  const tracks = vStream.getVideoTracks().slice();
  if (wantAudio && recDest){
    tracks.push(...recDest.stream.getAudioTracks());
  }
  const mixed = new MediaStream(tracks);

  // 有音轨时优先带 opus，否则纯视频
  // 小红书发布页基本只接受 MP4/H.264，WebM 会报「加载视频资源出错」
  const mime = pickMime(wantAudio, IS_XHS) || 'video/webm';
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
  rec.audioOk = wantAudio;
  rec.mr.ondataavailable = e => { if (e.data && e.data.size) rec.chunks.push(e.data); };
  rec.mr.onerror = e => { showHint('录制出错：' + (e.error && e.error.name || 'unknown')); };
  rec.mr.onstop = () => {
    // 类型要剥掉 codecs 参数：FileReader.readAsDataURL 会把
    // "video/mp4;codecs=avc1,mp4a.40.2" 原样拼进 data URI，
    // 容器校验 data:video/... 时会判成非法参数（errCode 10001）。
    const cleanType = String(rec.mime || 'video/webm').split(';')[0].trim() || 'video/webm';
    const blob = new Blob(rec.chunks, { type: cleanType });
    dbg('onstop chunks=' + rec.chunks.length + ' size=' + blob.size + ' ' + rec.mime);
    if (!blob.size){
      rec.state = 'idle'; rec.mr = null;
      els.recBtn.classList.remove('on'); els.recBtn.textContent = '●';
      els.recInfo.style.display = 'none';
      showHint('录制失败: ' + (rec.mime || '?') + (rec.audioOk ? ' +音频' : ' 纯视频'));
      return;
    }
    rec.blob = blob;
    if (IS_XHS){
      // 小红书容器禁止 <a download>：先存相册，再由用户点 ↗ 走 postNote 发布
      exportXhs(blob);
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
  rec.retryDone = false;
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

/* ---------- 小红书导出 / 发布 ---------- */
function mtApi(name){
  for (const ns of [window.xhs, window.xhs && window.xhs.miniTool]){
    if (ns && typeof ns[name] === 'function') return { fn: ns[name], owner: ns };
  }
  return null;
}
function blobToDataURI(b){
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(new Error('读取视频失败'));
    r.readAsDataURL(b);
  });
}
// 只要 base64 本体（不带 data: 前缀），writeFile 用
function blobToBase64(b){
  return blobToDataURI(b).then(u => String(u).slice(String(u).indexOf(',') + 1));
}
// 把录到的 Blob 变成 postNote 能用的引用。
// 顺序：writeTempFile（官方推荐）→ writeFile 分片写持久目录 → data URI 兜底
async function ensureVideoFile(blob){
  const mt = window.xhs && window.xhs.miniTool;
  if (!mt) throw new Error('没有 miniTool');
  const ext = /webm/.test(blob.type) ? 'webm' : 'mp4';

  const wt = mtApi('writeTempFile');
  if (wt){
    try {
      const w = await callApi(wt, { data: await blobToDataURI(blob) });
      const p = w && (w.filePath || w.path || w.tempFilePath);
      if (p) return { src: p, kind: '临时文件' };
    } catch(_){}
  }

  const wf = mtApi('writeFile');
  const ap = mtApi('appendFile');
  const gl = mtApi('getLaunchOptions');
  if (wf && ap && gl){
    const lo = await callApi(gl, {});
    const base = lo && lo.miniToolEnv && lo.miniToolEnv.userDataPath;
    if (base){
      const info = await callApi(mtApi('getFileStorageInfo') || { fn: () => null, owner: mt }, {});
      let chunk = (info && info.writeChunkMaxBytes) || 512 * 1024;
      chunk = Math.max(64 * 1024, chunk | 0);
      chunk -= chunk % 4;                       // base64 分片必须 4 字节对齐
      const b64 = await blobToBase64(blob);
      const path = String(base).replace(/\/+$/, '') + '/clip.' + ext;
      let off = 0;
      let first = true;
      while (off < b64.length){
        const part = b64.slice(off, off + chunk);
        if (first){
          await callApi(wf, { filePath: path, data: part, encoding: 'base64' });
          first = false;
        } else {
          await callApi(ap, { filePath: path, data: part, encoding: 'base64' });
        }
        off += chunk;
      }
      return { src: path, kind: '持久文件' };
    }
  }

  return { src: await blobToDataURI(blob), kind: 'dataURI' };
}
// 回调式 API 统一包成 Promise：success/fail 与 then 谁先到算谁，不重复结算
function callApi(api, payload){
  return new Promise((res, rej) => {
    let done = false;
    const ok = v => { if (!done){ done = true; res(v); } };
    const bad = e => { if (!done){ done = true; rej(e); } };
    let ret;
    try {
      ret = api.fn.call(api.owner, Object.assign({}, payload, { success: ok, fail: bad }));
    } catch(e){ return bad(e); }
    if (ret && typeof ret.then === 'function') ret.then(ok, bad);
  });
}
const errText = e => (e && (e.errMsg || e.errCode || e.message)) || String(e === undefined ? '未知' : e);

// 存相册：顶层 :ok 只代表"逐项处理完毕"，必须再看 results[].errCode
async function saveToAlbum(blob){
  const api = mtApi('saveMediaToPhotosAlbum');
  if (!api) return { ok: false, reason: '没有相册接口' };
  const dataURI = await blobToDataURI(blob);
  const r = await callApi(api, { items: [{ type: 'video', filePath: dataURI }] });
  const item = r && r.results && r.results[0];
  if (item && item.errCode) return { ok: false, reason: item.errCode + ' ' + (item.errMsg || '') };
  return { ok: true };
}

async function exportXhs(blob){
  rec.blob = blob;
  rec.tempPath = null;
  rec.tempKind = '';
  if (els.shareBtn) els.shareBtn.style.display = 'block';
  try {
    const r = await saveToAlbum(blob);
    if (r.ok) showHint('已保存到相册 · 点 <b>↗</b> 发布笔记');
    else showHint('相册未保存（' + r.reason + '）· 仍可点 <b>↗</b> 发布', 5000);
  } catch(e){
    showHint('相册保存失败（' + errText(e) + '）· 仍可点 <b>↗</b> 发布', 5000);
  }
}

// 一键发布：Blob -> writeTempFile 换真实路径 -> postNote(视频笔记)
// 官方要求 video_url 是本地路径；大体积 base64 必须先落临时文件
// 正文：第一行说清楚弹的哪首，空一行再摆话题。
// postNote 的 content 只是纯文本（最长 1000 字），平台不会把它解析成话题实体，
// 换行和 # 是我们在正文里唯一能控制的东西。
function buildShareContent(){
  const song = (S.songName || '').trim();
  const topics = ['#弹音听拇指琴'];
  const tag = song.replace(/[#\s《》]/g, '');
  if (tag) topics.push('#' + tag);
  topics.push('#拇指琴', '#卡林巴');
  const head = song ? ('用弹音听 TYT 拇指琴弹的《' + song + '》') : '用弹音听 TYT 拇指琴录的一段练习';
  return head + '\n\n' + topics.join(' ');
}

async function shareToNote(){
  if (!rec.blob){ showHint('先录制一段再发布'); return; }
  const post = mtApi('postNote');
  if (!post){ showHint('当前客户端不支持发布笔记'); return; }
  showHint('正在准备视频…', 8000);
  try {
    let src = rec.tempPath;
    let kind = rec.tempKind || '';
    if (!src){
      const r = await ensureVideoFile(rec.blob);
      src = r.src; kind = r.kind;
      rec.tempPath = src;
      rec.tempKind = kind;
    }
    showHint('发布中 · ' + kind, 8000);
    await callApi(post, {
      pageType: 'video_publish',
      title: '弹音听 拇指琴',
      content: buildShareContent(),
      mediaInfo: { video_resources: { video_url: src } }
    });
    showHint('发布页已打开 · ' + kind);
  } catch(e){
    showHint('发布失败：' + errText(e), 6000);
    try { alert('发布失败\n' + errText(e) + '\n\n路径: ' + String(rec.tempPath).slice(0, 90)); } catch(_){}
  }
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
const DBG_MAX = 260;
function dbg(msg){
  try {
    const el = document.getElementById('dbg');
    if (!el) return;
    el.style.display = 'block';
    el.style.left = '50%';
    el.style.top = '50%';
    el.style.bottom = 'auto';
    el.style.transform = 'translate(-50%,-50%)';
    el.style.fontSize = '15px';
    el.textContent = String(msg).slice(0, DBG_MAX);
    // 5 秒后自动淡出，不长期占据画面
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.display = 'none'; }, 5000);
  } catch(_){}
}
window.addEventListener('error', e => dbg('JS错误: ' + (e.message || '?') + ' @' + (e.lineno || '?')));
window.addEventListener('unhandledrejection', e => {
  const r = e.reason;
  dbg('Promise拒绝: ' + ((r && (r.message || r.errMsg)) || String(r)));
});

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

/* ---- 内置曲目：公有领域儿歌，音符表由 .mid 转出（C4~B6 全在 21 键范围内） ---- */
const BUILTIN_SONGS = [
  { id: 'twinkle', name: '小星星', notes: [[0.0,"C4"],[0.5,"C4"],[1.0,"G4"],[1.5,"G4"],[2.0,"A4"],[2.5,"A4"],[3.0,"G4"],[4.0,"F4"],[4.5,"F4"],[5.0,"E4"],[5.5,"E4"],[6.0,"D4"],[6.5,"D4"],[7.0,"C4"],[8.0,"G4"],[8.5,"G4"],[9.0,"F4"],[9.5,"F4"],[10.0,"E4"],[10.5,"E4"],[11.0,"D4"],[12.0,"C4"],[12.5,"C4"],[13.0,"G4"],[13.5,"G4"],[14.0,"A4"],[14.5,"A4"],[15.0,"G4"],[16.0,"F4"],[16.5,"F4"],[17.0,"E4"],[17.5,"E4"],[18.0,"D4"],[18.5,"D4"],[19.0,"C4"]] },
  { id: 'birthday', name: '生日快乐', notes: [[1.25,"G4"],[1.56,"G4"],[1.88,"A4"],[2.5,"G4"],[3.12,"C5"],[3.75,"B4"],[5.0,"G4"],[5.31,"G4"],[5.62,"A4"],[6.25,"G4"],[6.88,"D5"],[7.5,"C5"],[8.75,"G4"],[9.06,"G4"],[9.38,"G5"],[10.0,"E5"],[10.62,"C5"],[11.25,"B4"],[11.88,"A4"],[12.5,"F5"],[12.81,"F5"],[13.12,"E5"],[13.75,"C5"],[14.38,"D5"],[15.0,"C5"]] },
  { id: 'newyear', name: '新年好', notes: [[1.25,"C5"],[1.56,"C5"],[1.88,"C5"],[2.5,"G4"],[3.12,"E5"],[3.44,"E5"],[3.75,"E5"],[4.38,"C5"],[5.0,"C5"],[5.31,"E5"],[5.62,"G5"],[6.25,"G5"],[6.88,"F5"],[7.19,"E5"],[7.5,"D5"],[8.75,"D5"],[9.06,"E5"],[9.38,"F5"],[10.0,"F5"],[10.62,"E5"],[10.94,"D5"],[11.25,"E5"],[11.88,"C5"],[12.5,"C5"],[12.81,"E5"],[13.12,"D5"],[13.75,"A4"],[14.38,"B4"],[14.69,"D5"],[15.0,"C5"]] },
  { id: 'orchid', name: '兰花草', notes: [[0.0,"A4"],[0.3,"E5"],[0.6,"E5"],[0.9,"E5"],[1.2,"E5"],[2.1,"D5"],[2.4,"C5"],[2.85,"D5"],[3.0,"C5"],[3.3,"B4"],[3.6,"A4"],[4.8,"A5"],[5.1,"A5"],[5.4,"A5"],[5.7,"A5"],[6.0,"A5"],[6.9,"G5"],[7.2,"E5"],[7.5,"G5"],[7.8,"G5"],[8.1,"F5"],[8.4,"E5"],[9.6,"E5"],[9.9,"A5"],[10.2,"A5"],[10.5,"G5"],[10.8,"E5"],[11.7,"D5"],[12.0,"C5"],[12.45,"D5"],[12.6,"C5"],[12.9,"B4"],[13.2,"A4"],[13.8,"E4"],[14.4,"E4"],[14.7,"C5"],[15.0,"C5"],[15.3,"B4"],[15.6,"A4"],[16.5,"E5"],[16.8,"D5"],[17.25,"C5"],[17.4,"B4"],[17.7,"G4"],[18.0,"A4"],[19.2,"A4"],[19.5,"E5"],[19.8,"E5"],[20.1,"E5"],[20.4,"E5"],[21.3,"D5"],[21.6,"C5"],[22.05,"D5"],[22.2,"C5"],[22.5,"B4"],[22.8,"A4"],[24.0,"A5"],[24.3,"A5"],[24.6,"A5"],[24.9,"A5"],[25.2,"A5"],[26.1,"G5"],[26.4,"E5"],[26.7,"G5"],[27.0,"G5"],[27.3,"F5"],[27.6,"E5"],[28.8,"E5"],[29.1,"A5"],[29.4,"A5"],[29.7,"G5"],[30.0,"E5"],[30.9,"D5"],[31.2,"C5"],[31.65,"D5"],[31.8,"C5"],[32.1,"B4"],[32.4,"A4"],[33.0,"E4"],[33.6,"E4"],[33.9,"C5"],[34.2,"C5"],[34.5,"B4"],[34.8,"A4"],[35.7,"E5"],[36.0,"D5"],[36.45,"C5"],[36.6,"B4"],[36.9,"G4"],[37.2,"A4"]] },
  { id: 'firefly', name: '虫儿飞', notes: [[0.5,"E5"],[1.0,"E5"],[1.25,"E5"],[1.5,"F5"],[2.0,"G5"],[2.5,"E5"],[3.25,"D5"],[3.5,"D5"],[4.5,"C5"],[5.0,"C5"],[5.25,"C5"],[5.5,"D5"],[6.0,"E5"],[6.5,"E5"],[7.25,"B4"],[7.5,"B4"],[8.5,"A4"],[9.0,"E5"],[9.5,"D5"],[10.5,"A4"],[11.0,"E5"],[11.5,"D5"],[12.5,"A4"],[13.0,"E5"],[13.5,"D5"],[14.25,"C5"],[14.5,"C5"],[17.5,"E5"],[18.0,"D5"],[18.5,"G5"],[20.0,"F5"],[20.25,"E5"],[20.75,"D5"],[22.0,"G5"],[22.25,"F5"],[22.5,"E5"],[23.0,"F5"],[23.25,"G5"],[24.0,"E5"],[24.5,"D5"],[26.25,"C5"],[26.5,"A4"],[27.0,"E5"],[27.5,"D5"],[28.25,"C5"],[28.5,"G4"],[29.0,"D5"],[29.5,"C5"],[30.5,"F5"],[30.75,"E5"],[31.0,"F5"],[31.25,"E5"],[31.5,"C5"],[32.5,"F5"],[32.75,"E5"],[33.0,"F5"],[33.25,"E5"],[33.5,"C5"],[34.25,"D5"],[35.0,"C5"]] },
  { id: 'painter', name: '粉刷匠', notes: [[0.0,"D5"],[0.38,"B4"],[0.75,"D5"],[1.12,"B4"],[1.5,"D5"],[1.88,"B4"],[2.25,"G4"],[3.0,"A4"],[3.38,"C5"],[3.75,"B4"],[4.12,"A4"],[4.5,"D5"],[6.0,"D5"],[6.38,"B4"],[6.75,"D5"],[7.12,"B4"],[7.5,"D5"],[7.88,"B4"],[8.25,"G4"],[9.0,"A4"],[9.38,"C5"],[9.75,"B4"],[10.12,"A4"],[10.5,"G4"],[12.0,"A4"],[12.38,"A4"],[12.75,"C5"],[13.12,"C5"],[13.5,"B4"],[13.88,"G4"],[14.25,"D5"],[15.0,"A4"],[15.38,"C5"],[15.75,"B4"],[16.12,"A4"],[16.5,"D5"],[18.0,"D5"],[18.38,"B4"],[18.75,"D5"],[19.12,"B4"],[19.5,"D5"],[19.88,"B4"],[20.25,"G4"],[21.0,"A4"],[21.38,"C5"],[21.75,"B4"],[22.12,"A4"],[22.5,"G4"]] },
];
// 第一次打开先给最简单的：小星星 35 个音，全在 C4~A4
const DEFAULT_SONG = 'pre:twinkle';

/* 难度星级：按「一共要弹多少个音」和「要弹多久」估，音数权重更大。
   这是可复现的估算，不是凭感觉标星——阈值写死在这，改公式只改这一处。 */
function songStats(kind){
  if (kind === 'wa'){
    if (!PRESET_WA.length) return null;
    return { notes: PRESET_WA.length, dur: PRESET_WA[PRESET_WA.length - 1][0] };
  }
  if (kind.indexOf('pre:') === 0){
    const b = BUILTIN_SONGS.find(x => x.id === kind.slice(4));
    if (!b || !b.notes.length) return null;
    return { notes: b.notes.length, dur: b.notes[b.notes.length - 1][0] };
  }
  if (kind.indexOf('my:') === 0){
    const s = (S.mySongs || [])[parseInt(kind.slice(3), 10)];
    if (!s || !s.notes || !s.notes.length) return null;
    return { notes: s.notes.length, dur: s.notes[s.notes.length - 1].t };
  }
  if (kind === 'midi'){
    const s = S.midiSong;
    if (!s || !s.notes || !s.notes.length) return null;
    return { notes: s.notes.length, dur: s.notes[s.notes.length - 1].t };
  }
  return null;
}
const STAR_MAX = 5;
function starsOf(kind){
  const st = songStats(kind);
  if (!st) return 0;
  const score = st.notes / 30 + st.dur / 20;
  if (score <= 2.2) return 1;
  if (score <= 3)   return 2;
  if (score <= 4.5) return 3;
  if (score <= 7)   return 4;
  return 5;
}
function starText(n){
  if (!n) return '';
  let s = '';
  for (let i = 0; i < STAR_MAX; i++) s += i < n ? '★' : '☆';
  return s;
}

/* ---- 自绘选择器 ----
   容器里原生 <select> 的下拉弹不出来（点了没有任何反应，焦点也不变），
   所以界面上用按钮 + 纯 DOM 列表，把真正的 <select> 当数据源：
   选中后回写 value 并派发 change，原有事件逻辑不用改。 */
const pickerEl = document.getElementById('picker');
const pickerCard = document.getElementById('pickerCard');

function syncPickLabels(){
  const btns = document.querySelectorAll('.pick');
  for (let i = 0; i < btns.length; i++){
    const btn = btns[i];
    const sel = document.getElementById(btn.getAttribute('data-sel'));
    if (!sel) continue;
    const o = sel.options[sel.selectedIndex];
    btn.textContent = o ? o.textContent : '—';
  }
}
function closePicker(){ if (pickerEl) pickerEl.classList.remove('show'); }
function openPicker(selId){
  const sel = document.getElementById(selId);
  if (!sel || !pickerEl || !pickerCard) return;
  pickerCard.innerHTML = '';
  const addOpt = (o) => {
    const b = document.createElement('button');
    b.type = 'button';
    const nameEl = document.createElement('span');
    nameEl.className = 'nm';
    nameEl.textContent = o.textContent;
    b.appendChild(nameEl);
    const stars = o.dataset && o.dataset.stars !== '0' ? o.dataset.stars : '';
    if (stars){
      const sEl = document.createElement('span');
      sEl.className = 'stars';
      sEl.textContent = starText(parseInt(stars, 10));
      b.appendChild(sEl);
    }
    if (o.value === sel.value) b.className = 'on';
    b.addEventListener('click', () => {
      sel.value = o.value;
      sel.dispatchEvent(new Event('change'));
      syncPickLabels();
      closePicker();
    });
    pickerCard.appendChild(b);
  };
  for (let i = 0; i < sel.children.length; i++){
    const node = sel.children[i];
    if (node.tagName === 'OPTGROUP'){
      const h = document.createElement('div');
      h.className = 'grp';
      h.textContent = node.label;
      pickerCard.appendChild(h);
      for (let j = 0; j < node.children.length; j++) addOpt(node.children[j]);
    } else if (node.tagName === 'OPTION'){
      addOpt(node);
    }
  }
  pickerEl.classList.add('show');
}
if (pickerEl){
  pickerEl.addEventListener('click', e => { if (e.target === pickerEl) closePicker(); });
  const btns = document.querySelectorAll('.pick');
  for (let i = 0; i < btns.length; i++){
    const btn = btns[i];
    btn.addEventListener('click', () => openPicker(btn.getAttribute('data-sel')));
  }
}

/* ---- 自定义曲目（容器里不能联网、不能导入 .mid，只能现场录） ---- */
// 存储结构：[{ name, notes:[{t,midi}] }]
function mySongs(){
  const v = Store.get('mySongs', []);
  return Array.isArray(v) ? v : [];
}
function saveMySongs(list){
  Store.set('mySongs', list);
  S.mySongs = list;
  rebuildSongOptions();
}
function rebuildSongOptions(){
  if (!els.songSel) return;
  const list = S.mySongs || [];
  const keep = els.songSel.value;
  els.songSel.innerHTML = '';
  const add = (v, t) => {
    const o = document.createElement('option');
    o.value = v; o.textContent = t;
    els.songSel.appendChild(o);
  };
  if (BUILTIN_SONGS.length){
    const gb = document.createElement('optgroup');
    gb.label = '内置曲目';
    BUILTIN_SONGS.forEach(s => {
      const o = document.createElement('option');
      o.value = 'pre:' + s.id; o.textContent = s.name;
      o.dataset.stars = String(starsOf('pre:' + s.id));
      gb.appendChild(o);
    });
    els.songSel.appendChild(gb);
  }
  // 导入过的 .mid：存在本地，重启后这条还在，点开就能弹
  if (S.midiSong && S.midiSong.notes && S.midiSong.notes.length){
    const o = document.createElement('option');
    o.value = 'midi'; o.textContent = '导入：' + S.midiSong.name;
    o.dataset.stars = String(starsOf('midi'));
    els.songSel.appendChild(o);
  }
  add('wa', '白色相簿');
  if (els.songSel.lastElementChild) els.songSel.lastElementChild.dataset.stars = String(starsOf('wa'));
  if (list.length){
    const g = document.createElement('optgroup');
    g.label = '我的曲目';
    list.forEach((s, i) => {
      const o = document.createElement('option');
      o.value = 'my:' + i; o.textContent = s.name;
      o.dataset.stars = String(starsOf('my:' + i));
      g.appendChild(o);
    });
    els.songSel.appendChild(g);
  }
  add('__rec', '＋ 录制新曲目');
  // 只在有 file 输入的版本里出现（网页版；小红书容器禁止 <input type=file>）
  if (els.midiFile) add('__midiimp', '导入 MIDI…');
  els.songSel.value = keep && [...els.songSel.options].some(o => o.value === keep) ? keep : DEFAULT_SONG;
  syncSongDel();
  syncPickLabels();
}
function currentMyIndex(){
  const v = els.songSel ? els.songSel.value : '';
  return v.indexOf('my:') === 0 ? parseInt(v.slice(3), 10) : -1;
}
function syncSongDel(){
  const i = currentMyIndex();
  if (els.songDel) els.songDel.style.display = i >= 0 ? '' : 'none';
}

// 录制曲目：点琴键就记一个音，保存后进「我的曲目」
const songRec = { on: false, t0: 0, notes: [] };
function startSongRec(){
  stop();
  songRec.on = true;
  songRec.t0 = 0;            // 计时从第一个音开始，避免曲目前面拖一段静音
  songRec.notes = [];
  if (els.songRecBar) els.songRecBar.classList.add('show');
  if (els.songRecCount) els.songRecCount.textContent = '0';
  showHint('录制曲目中：点琴键记录音符，弹完点 <b>保存</b>', 4000);
}
function endSongRec(){
  songRec.on = false;
  if (els.songRecBar) els.songRecBar.classList.remove('show');
}
function cancelSongRec(){
  endSongRec();
  rebuildSongOptions();
  els.songSel.value = S.lastSongKey || DEFAULT_SONG;
  syncSongDel();
  loadPreset(els.songSel.value);
  showHint('已取消录制');
}
function saveSongRec(){
  const notes = songRec.notes.slice();
  if (notes.length < 2){ showHint('至少弹两个音再保存'); return; }
  const list = mySongs();
  const name = '我的曲目 ' + (list.length + 1);
  list.push({ name, notes });
  endSongRec();
  saveMySongs(list);
  els.songSel.value = 'my:' + (list.length - 1);
  syncSongDel();
  loadPreset(els.songSel.value);
  showHint('已保存「' + name + '」· 共 ' + notes.length + ' 音');
}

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
  } else if (kind === 'midi' && S.midiSong){
    S.rawSong = S.midiSong.notes.map(n => ({ t: n.t, midi: n.midi }));
    S.songName = S.midiSong.name;
  } else if (kind.indexOf('pre:') === 0){
    const b = BUILTIN_SONGS.find(x => x.id === kind.slice(4));
    S.rawSong = b ? b.notes.map(([t, nm]) => ({ t, midi: nameToMidi(nm) }))
                       .filter(n => n.midi != null) : [];
    S.songName = b ? b.name : '空白';
  } else if (kind.indexOf('my:') === 0){
    const s = mySongs()[parseInt(kind.slice(3), 10)];
    S.rawSong = s ? s.notes.map(n => ({ t: n.t, midi: n.midi })) : [];
    S.songName = s ? s.name : '空白';
  } else {
    S.rawSong = []; S.songName = '空白';
  }
  els.songname.textContent = S.songName;
  buildLayout();
  remapSong();
  els.notecount.textContent = String(S.song.length);
  els.prog.textContent = '0.0 / ' + S.duration.toFixed(1);
  syncPickLabels();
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
els.songSel.addEventListener('change', () => {
  const v = els.songSel.value;
  if (v === '__rec'){ startSongRec(); return; }
  if (v === '__midiimp'){
    // 选完/取消后要回到原曲目，不能停在"导入"这一项上
    els.songSel.value = S.lastSongKey || DEFAULT_SONG;
    syncPickLabels();
    pickMidiFile();
    return;
  }
  S.lastSongKey = v;
  stop(); loadPreset(v); syncSongDel();
});
if (els.songRecSave) els.songRecSave.addEventListener('click', saveSongRec);
if (els.songRecCancel) els.songRecCancel.addEventListener('click', cancelSongRec);
if (els.songDel) els.songDel.addEventListener('click', () => {
  const i = currentMyIndex();
  if (i < 0) return;
  const list = mySongs();
  const name = list[i] ? list[i].name : '';
  list.splice(i, 1);
  saveMySongs(list);
  els.songSel.value = DEFAULT_SONG;
  S.lastSongKey = DEFAULT_SONG;
  syncSongDel();
  loadPreset(DEFAULT_SONG);
  showHint('已删除「' + name + '」');
});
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
if (els.shareBtn) els.shareBtn.addEventListener('click', shareToNote);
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

function pickMidiFile(){ if (els.midiFile) els.midiFile.click(); }
if (els.midiFile) els.midiFile.addEventListener('change', async () => {
  const f = els.midiFile.files && els.midiFile.files[0];
  if (!f) return;
  try {
    const res = parseMidi(await f.arrayBuffer());
    if (!res.notes.length) throw new Error('没有解析到音符');
    stop();
    S.midiSong = { name: f.name.replace(/\.(mid|midi)$/i, ''), notes: res.notes };
    Store.set('midiSong', S.midiSong);
    S.lastSongKey = 'midi';
    rebuildSongOptions();
    els.songSel.value = 'midi';
    syncPickLabels();
    loadPreset('midi');
    syncSongDel();
    showHint('已导入「' + S.midiSong.name + '」· ' + res.notes.length + ' 音');
  } catch (e){
    showHint('MIDI 解析失败：' + (e && e.message ? e.message : e));
    try { alert('MIDI 解析失败：' + (e && e.message ? e.message : e)); } catch(_){}
  }
  els.midiFile.value = '';
});

/* ---- 指针 ---- */
const pointers = new Map();   // pointerId -> keyIndex

els.canvas.addEventListener('pointerdown', e => {
  e.preventDefault();
  // 屏幕坐标 → 画布局部坐标。
  // 注意：伪横屏是 rotate(90deg)，此时 getBoundingClientRect 返回的是
  // 旋转后的轴对齐包围盒，且合成事件的 offsetX 不可靠，所以显式换算。
  const rect = els.canvas.getBoundingClientRect();
  let px, py;
  if (rotated){
    px = e.clientY - rect.top;                       // 局部 x 沿屏幕竖直方向
    py = (rect.left + rect.width) - e.clientX;       // 局部 y 沿屏幕水平方向反向
  } else {
    px = e.clientX - rect.left;
    py = e.clientY - rect.top;
  }
  const i = hexOf(px, py);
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
    applySafeInsets();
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
// 伪横屏时把次要按钮搬到底栏（物理左侧），避免全挤在右侧
const MOVE_IDS = ['recBtn', 'shareBtn', 'themeBtn', 'fsBtn', 'rotBtn'];
// 顶栏右侧的工具按钮现在是常驻布局，旋转不再搬动 DOM。
// 保留函数仅为兼容旧调用点。
function applyRotTools(){}

function applyRotation(on, persist){
  rotated = !!on;
  document.body.classList.toggle('rot', rotated);
  applyRotTools(rotated);
  const btn = document.getElementById('rotBtn');
  if (btn) btn.textContent = rotated ? '⤿' : '⤾';
  if (persist) Store.set('rotated', rotated);
  // 旋转后视口尺寸变了，键数推荐也要跟着变（用户没手动选过才自动切）
  const wasRunning = S.running;
  stop();
  applyOrientationRecommendation(false);
  buildLayout();
  remapSong();
  els.notecount.textContent = String(S.song.length);
  if (wasRunning) start();
  applySafeInsets();
}
function toggleRotation(){ applyRotation(!rotated, true); }

function boot(){
  // 先把容器里的存档拉进内存缓存，再决定主题/旋转/曲目，否则每次启动都是默认值
  preloadStore(['theme', 'rotated', 'mySongs', 'midiSong', 'userName']).then(startApp, startApp);
}

// PWA 安装：Chrome 满足条件时会抛 beforeinstallprompt，这里拦下来存住，
// 在顶栏亮出一个 ⤓ 按钮，点它才唤起系统的安装框。
// 不拦的话浏览器自己的入口藏得很深（Chrome 菜单里），用户基本找不到。
let installPrompt = null;
function setupInstall(){
  const btn = document.getElementById('installBtn');
  if (!btn) return;
  const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
                     window.navigator.standalone === true;
  if (standalone) return;                  // 已经在桌面 App 里跑，不用再装
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    installPrompt = e;
    btn.style.display = '';
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    btn.style.display = 'none';
    try { showHint('已安装 · 以后从桌面图标启动就是全屏'); } catch(_){}
  });
  btn.addEventListener('click', async () => {
    if (!installPrompt){
      showHint('这个浏览器没给安装入口，用 Chrome 菜单里的「添加到主屏幕」', 4000);
      return;
    }
    btn.disabled = true;
    try {
      installPrompt.prompt();
      const r = await installPrompt.userChoice;
      if (r && r.outcome === 'accepted') showHint('正在安装…');
    } catch(_){}
    installPrompt = null;
    btn.disabled = false;
    btn.style.display = 'none';
  });
}

function startApp(){
  // netlify.app 域名下 Netlify 会往右下角钉一个 Powered by Netlify 角标，
  // 按域名给 body 加 .hud，让底栏让出一条并靠左（样式在 shell 里）。
  try { if (/\.netlify\.app$/i.test(location.hostname)) document.body.classList.add('hud'); } catch(_){}
  setupInstall();
  S.mySongs = mySongs();
  S.midiSong = Store.get('midiSong', null);
  S.lastSongKey = DEFAULT_SONG;
  rebuildSongOptions();
  // 静态 HTML 里那个 selected 的 option 已经被 innerHTML 重建冲掉了，
  // 重建时 keep 又读到旧的 'wa'，这里显式落回默认曲目
  els.songSel.value = DEFAULT_SONG;
  syncPickLabels();
  applyOrientationRecommendation(true);
  loadPreset(DEFAULT_SONG);
  els.panel.classList.toggle('collapsed', Math.min(window.innerWidth, window.innerHeight) < 520);
  // 小红书容器里 MediaRecorder / Web Audio 尚未确认可用，先隐藏录制入口
  // 录制在小红书容器里也可用（保存走 saveMediaToPhotosAlbum）
  // 主题：优先用上次选择，否则跟随系统
  // 默认夜间模式（不跟随系统），用户切换后记住
  const savedTheme = Store.get('theme', null);
  applyTheme(savedTheme || 'dark', false);
  const themeBtnEl = document.getElementById('themeBtn');
  if (themeBtnEl) themeBtnEl.addEventListener('click', toggleTheme);

  // 伪横屏只在小红书容器里需要：其它平台有真正的横屏能力，
  // 多一个旋转按钮反而会让人误解。
  // 长按标题：输出编码能力与完整 API 清单，便于真机排错
  (function(){
    const bg = document.querySelector('.brand-group');
    if (!bg) return;
    const show = () => {
      const t = m => { try { return MediaRecorder.isTypeSupported(m); } catch(e){ return 'err'; } };
      const caps = [
        'MP4 avc1      : ' + t('video/mp4;codecs=avc1'),
        'MP4 avc1+audio: ' + t('video/mp4;codecs=avc1,mp4a.40.2'),
        'WebM vp8+opus : ' + t('video/webm;codecs=vp8,opus'),
        '当前 mime     : ' + (rec.mime || '(未录制)')
      ];
      const names = [];
      const walk = (ns, label, depth) => {
        if (!ns || depth > 2) return;
        for (const k of Object.keys(ns)){
          let v; try { v = ns[k]; } catch(_){ continue; }
          if (typeof v === 'function') names.push(label + '.' + k);
          else if (v && typeof v === 'object' && depth < 2) walk(v, label + '.' + k, depth + 1);
        }
      };
      walk(window.xhs, 'xhs', 0);
      // 弹窗文本超出屏幕会被裁掉且翻不动，只挑本轮关心的几项打出来
      const has = n => names.some(s => s.toLowerCase() === n.toLowerCase());
      const relevant = names.filter(s => /user|profile|nick|avatar|account|media|photo|post|note|share|publish/i.test(s));
      const cfg = (() => {
        try {
          const r = window.xhs && window.xhs.config && window.xhs.config();
          return r === undefined ? 'undefined' : String(JSON.stringify(r)).slice(0, 260);
        } catch(e){ return 'ERR ' + e.message; }
      })();
      const out = caps.concat([
        '',
        '共 ' + names.length + ' 个',
        'saveMedia:' + has('xhs.saveMediaToPhotosAlbum') + '/' + has('xhs.miniTool.saveMediaToPhotosAlbum'),
        'postNote:' + has('xhs.postNote') + '/' + has('xhs.miniTool.postNote'),
        'getUserInfo:' + has('xhs.getUserInfo') + '/' + has('xhs.miniTool.getUserInfo'),
        'writeTempFile:' + has('xhs.writeTempFile') + '/' + has('xhs.miniTool.writeTempFile'),
        'saveFile:' + has('xhs.miniTool.saveFile') + ' writeFile:' + has('xhs.miniTool.writeFile'),
        'blob:' + (rec.blob ? Math.round(rec.blob.size / 1024) + 'KB ' + rec.blob.type : '-'),
        'src:' + String(rec.tempPath || '-').slice(0, 60),
        '',
        '相关: ' + (relevant.join(' ') || '(无)'),
        '',
        'config: ' + cfg
      ]);
      try { alert('诊断\n\n' + out.join('\n')); } catch(_){}
    };
    // 长按会被系统的文本选择菜单拦截，改成 3 秒内连点 5 下
    let taps = 0, firstTap = 0;
    bg.addEventListener('pointerdown', () => {
      const now = Date.now();
      if (now - firstTap > 3000){ taps = 0; firstTap = now; }
      if (++taps >= 5){ taps = 0; show(); }
    });
  })();

  try { fetchUserName(); } catch(_){}

  const rotBtnEl = document.getElementById('rotBtn');
  if (rotBtnEl){
    if (ENV === 'xhs'){
      rotBtnEl.addEventListener('click', toggleRotation);
      // 小红书默认就是横屏（容器不给方向 API，只能用 CSS 旋转），
      // 用户手动关掉后记住选择。
      if (Store.get('rotated', true)) applyRotation(true, false);
    } else {
      // 网页版也保留这个按钮，并且竖屏时默认转成伪横屏——
      rotBtnEl.addEventListener('click', toggleRotation);
      // 网页版默认竖屏：竖屏栏位已经单独排了两行，不用旋转也放得下；
      // 想要小红书那种整屏横向版式，点 ⤾ 切过去，选择会被记住。
      if (Store.get('rotated', false)) applyRotation(true, false);
    }
  }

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
