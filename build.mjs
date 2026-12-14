// 卡林巴练习器 · 构建脚本
//
// 一套源码 → 两个产物
//   dist/web/   普通网页 / PWA（manifest + service worker + 全屏 + 下载）
//   dist/xhs/   小红书小工具（单页离线包，去掉 SW / 全屏 / 下载 / 文件选择）
//
// 用法： node build.mjs

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SRC = join(ROOT, 'src');
const DIST = join(ROOT, 'dist');

const XHS_ZIP_LIMIT = 10 * 1024 * 1024;   // 小工具包体积上限 10 MiB

function reset(dir){
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}

function copy(src, dst){
  cpSync(src, dst, { recursive: true });
}

/* ---------------- web ---------------- */
function buildWeb(){
  const out = join(DIST, 'web');
  reset(out);

  const stamp = Date.now().toString(36);
  // 脚本地址带上构建戳：浏览器 HTTP 缓存和 Service Worker 两层缓存都在，
  // 地址不变就可能一直吃旧的 app.js（改完代码看不到效果多半是这个）。
  // 图标同理——装成 PWA 之后桌面图标是浏览器缓存里的，不换地址就一直用老的。
  const html = readFileSync(join(SRC, 'shell.web.html'), 'utf8')
    .replace('./app.js"', `./app.js?v=${stamp}"`)
    .replace('./soundfont.js"', `./soundfont.js?v=${stamp}"`)
    .replace('./icons/icon-180.png', `./icons/icon-180.png?v=${stamp}`)
    .replace('./icons/icon-192.png', `./icons/icon-192.png?v=${stamp}`)
    .replace('./manifest.webmanifest', `./manifest.webmanifest?v=${stamp}`);
  writeFileSync(join(out, 'index.html'), html);
  copy(join(SRC, 'app.js'), join(out, 'app.js'));
  copy(join(SRC, 'soundfont.js'), join(out, 'soundfont.js'));
  // manifest 里的图标地址也打戳，否则装完桌面图标还是旧的
  const manifest = readFileSync(join(ROOT, 'manifest.webmanifest'), 'utf8')
    .replace(/\.\/icons\/(icon-\d+\.png)/g, `./icons/$1?v=${stamp}`);
  writeFileSync(join(out, 'manifest.webmanifest'), manifest);
  // Service Worker 对静态资源是「缓存优先」，缓存名不变就永远读旧的 app.js。
  // 每次构建换一个缓存名，用户下次打开自动拿新文件、顺手清掉旧缓存。
  const swSrc = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  writeFileSync(
    join(out, 'sw.js'),
    swSrc.replace(/const CACHE = '[^']*';/, `const CACHE = 'kalimba-${stamp}';`)
  );
  copy(join(ROOT, 'icons'), join(out, 'icons'));

  return out;
}

/* ---------------- xhs ---------------- */
function buildXhs(){
  const out = join(DIST, 'xhs');
  reset(out);

  // 小工具要求：ZIP 根目录有且只有一个 index.html，禁止内联脚本
  writeFileSync(join(out, 'index.html'), readFileSync(join(SRC, 'shell.xhs.html')));
  copy(join(SRC, 'app.js'), join(out, 'app.js'));
  copy(join(SRC, 'soundfont.js'), join(out, 'soundfont.js'));

  return out;
}

/* ---------------- toy ---------------- */
function buildToy(){
  const out = join(DIST, 'toy');
  reset(out);

  // Toy 要求：ZIP 根目录放 index.html；入口文件 ≤ 1MB；允许外部资源
  writeFileSync(join(out, 'index.html'), readFileSync(join(SRC, 'shell.toy.html')));
  copy(join(SRC, 'app.js'), join(out, 'app.js'));
  copy(join(SRC, 'soundfont.js'), join(out, 'soundfont.js'));

  return out;
}

/* ---------------- 自检 ---------------- */
function checkXhs(dir){
  const errs = [];
  const warns = [];
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  const js = readFileSync(join(dir, 'app.js'), 'utf8');

  if (/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i.test(html))
    errs.push('存在内联 <script>，小工具会白屏');
  if (/serviceWorker/.test(js) && !/IS_XHS|!IS_XHS/.test(js))
    errs.push('Service Worker 未做环境隔离');
  if (/localStorage\./.test(js) && !/IS_XHS/.test(js))
    errs.push('localStorage 未做环境隔离');
  if (/type=["']file["']/.test(html))
    errs.push('存在 file 输入框，小工具禁止');
  if (/requestFullscreen/.test(js) && !/IS_XHS/.test(js))
    errs.push('requestFullscreen 未做环境隔离');
  if (/manifest/i.test(html))
    errs.push('引用了 manifest，不在小工具白名单');
  if (/a\.download|\.download\s*=/.test(js) && !/IS_XHS/.test(js))
    errs.push('download 属性未做环境隔离');

  // ES2017 兼容（小工具内核 Chrome 61）
  const modern = [
    [/\?\./g, '可选链 ?.'],
    [/\?\?/g, '空值合并 ??'],
    [/\.replaceAll\(/g, 'String.replaceAll'],
    [/\.at\(/g, 'Array.at'],
    [/structuredClone\(/g, 'structuredClone'],
  ];
  for (const [re, name] of modern){
    if (re.test(js)) errs.push(`使用了 ${name}，超出 ES2017`);
  }

  // 体积
  let total = 0;
  const walk = d => {
    for (const e of readdirSync(d, { withFileTypes: true })){
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else total += statSync(p).size;
    }
  };
  walk(dir);
  if (total > XHS_ZIP_LIMIT) errs.push(`包体积 ${(total/1048576).toFixed(2)} MB 超过 10 MiB`);

  if (!/xhs\.miniTool|XHS\b/.test(js)) warns.push('未检测到小工具 API 适配代码');

  return { errs, warns, total };
}

/* ---------------- 执行 ---------------- */
mkdirSync(DIST, { recursive: true });

const web = buildWeb();
const xhs = buildXhs();
const toy = buildToy();

console.log('✓ dist/web  →', web);
console.log('✓ dist/xhs  →', xhs);
console.log('✓ dist/toy  →', toy);

const { errs, warns, total } = checkXhs(xhs);
console.log('');
console.log('小红书包体积:', (total/1024).toFixed(1), 'KB / 上限 10 MiB');

const toySize = statSync(join(toy, 'index.html')).size;
const toyTotal = readdirSync(toy).reduce((a, f) => a + statSync(join(toy, f)).size, 0);
console.log('Toy 入口文件:', (toySize/1024).toFixed(1), 'KB / 上限 1 MB');
console.log('Toy 包体积  :', (toyTotal/1024).toFixed(1), 'KB / 上限 50 MB');

if (toySize > 1024*1024){
  errs.push('Toy 入口 index.html 超过 1 MB');
}
if (toyTotal > 50*1024*1024){
  errs.push('Toy 包体积超过 50 MB');
}

if (warns.length){
  console.log('');
  for (const w of warns) console.log('⚠ ', w);
}

if (errs.length){
  console.log('');
  for (const e of errs) console.log('✗ ', e);
  process.exitCode = 1;
} else {
  console.log('✓ 小工具自检通过');
}
