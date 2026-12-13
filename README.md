# 弹音听 TYT · 拇指琴练习器

可调键数的拇指琴（卡林巴）模拟器与练习器，**移动优先**，一套源码产出三个平台产物，支持 PWA 安装。

> 原名「卡林巴练习器」，现品牌为 **弹音听 TYT**。

---

## 功能

| 功能 | 说明 |
|---|---|
| **可调键数** | 8 / 10 / 15 / 17 / 21（真实拇指琴产品规格） |
| **方向自适应** | 竖屏推荐 **8 键**，横屏推荐 **21 键**，旋转自动跟随 |
| **按尺寸编配** | 换键数时自动重算移调，见下文 |
| **全屏** | 首次触摸自动进入全屏；右上 `⛶` 可手动切换 |
| **录制** | Canvas + 音轨录制，导出 webm（仅网页版 / Toy） |
| **内置曲目** | 白色相簿（单音旋律，196 音 / 97 秒）、C 大调音阶 |
| **MIDI 导入** | 解析 `.mid` 并提取旋律为单音（网页版 / Toy 可用） |
| **下落提示** | 音符从上方落向琴键，到线发声 |
| **两种模式** | 演示（自动弹）/ 练习（你跟弹，判定 + 计分） |
| **可调参数** | 速度 0.5–1.8×、提前量 1.5–6s |
| **PWA** | 可添加到主屏幕，离线可用 |

### 操作

- 点击 / 触摸琴键发声（**无需先点开始**；点在键缝里也会就近命中）
- 空格：开始 / 停止
- `●` 录制 · `⛶` 全屏 · `☀/☾` 亮暗主题 · `⚙` 设置

---

## 键盘映射（参考 kalimba-online）

按键映射按**音高升序**分配，中间最低音固定在 **`B`**（左手食指），
向两侧展开时依次换到 home 行、上排——手不用大跨。

21 键完整方案（左 → 右）：

```
P  E  R  A  S  D  F  X  C  V  B  N  M  ,  H  J  K  U  I  O  W
A6 F6 D6 B5 G5 E5 C5 A4 F4 D4 C4 E4 G4 B4 D5 F5 A5 C6 E6 G6 B6
                        ↑
                    最低音 C4
```

**键数变少时以 `B` 为中心取窗口**，所以无论几键，中音区永远落在同一片手指下方：

| 键数 | 键盘映射 |
|---|---|
| 8 | `F X C V B N M ,` |
| 10 | `D F X C V B N M , H` |
| 15 | `A S D F X C V B N M , H J K` |
| 17 | `R A S D F X C V B N M , H J K U` |
| 21 | `P E R A S D F X C V B N M , H J K U I O W` |

---

## 亮暗主题

右上角 `☀ / ☾` 一键切换，选择会存到本地（`xhs.miniTool.setStorage` 或 `localStorage`），
首次访问跟随系统的 `prefers-color-scheme`。

主题同时作用于 DOM（顶栏、面板、状态栏）和 Canvas（琴键渐变、高亮、下落音符、轨道线）——
两套配色定义在 `app.js` 的 `THEMES` 里，Canvas 绘制全部走 `TH()` 取值。

---

## 快速开始

```powershell
# 本地预览
pwsh -File serve.ps1

# 或构建后直接用任意静态服务器
node build.mjs
```

浏览器打开 `http://localhost:8080/`。

---

## 构建：一套源码 → 三个产物

```powershell
node build.mjs
```

| 产物 | 用途 | 体积限制 |
|---|---|---|
| `dist/web/` | 网页 / PWA | — |
| `dist/xhs/` | 小红书小工具 | 10 MiB |
| `dist/toy/` | B 站 Toy | 入口 ≤1 MB，总包 ≤50 MB |

构建脚本带**合规自检**：内联脚本、Service Worker 隔离、localStorage 回退、
file 输入框、manifest、download 属性、ES2017 兼容性、包体积——
任一项不符直接 `exit 1`，避免把白屏包传上去。

### 平台差异

| 能力 | web | 小红书 | B 站 Toy |
|---|---|---|---|
| Service Worker | 注册 | 跳过（容器禁止） | 跳过（包本身离线） |
| 全屏 | Fullscreen API | 跳过（容器禁止） | SDK `setContainerMode` |
| 存储 | localStorage | `xhs.miniTool.setStorageSync` | localStorage |
| 录制保存 | `<a download>` | 隐藏（媒体保存待验证） | `<a download>` |
| MIDI 导入 | ✅ | ❌（容器只允许选图片/视频） | ✅ |

---

## 部署（Netlify）

仓库已带 `netlify.toml`，Netlify 会执行 `node build.mjs` 并发布 `dist/web`。

```bash
netlify deploy --build --prod
```

首次部署需先关联站点：`netlify init`，或用 `netlify sites:create`。

---

## 拇指琴排列算法

核心逻辑，与真实拇指琴一致：

1. 音阶音符**升序排列**
2. **最低音放在正中间**
3. 其余音符**左右交替**展开（左边先）

效果是相邻键相差三度，形成 V 形。实测各档：

| 键数 | 从左到右 |
|---|---|
| 8 | C5 A4 F4 D4 **[C4]** E4 G4 B4 |
| 10 | E5 D5 A4 F4 D4 **[C4]** E4 G4 B4 D5 |
| 17 | D6 B5 G5 E5 C5 A4 F4 D4 **[C4]** E4 G4 B4 D5 F5 A5 C6 E6 |
| 21 | A6 F6 D6 B5 G5 E5 C5 A4 F4 D4 **[C4]** E4 G4 B4 D5 F5 A5 C6 E6 G6 B6 |

---

## 为什么需要按尺寸编配

**一版 MIDI 兼容不了所有尺寸**。《白色相簿》旋律跨三个八度，21 键（C4–B6）刚好；
塞进 8 键（C4–C5，只有一个八度）时必然大量折叠八度，听起来会乱。

所以换键数时会**重新算最优移调**：

```
对 t ∈ [-24, +24]：
    cost = Σ(折叠次数 × 4 + 到最近可用键的半音距离)
取 cost 最小的 t
```

- 21 键时通常选 `0`（原调直接放）
- 8 键时实测选 **−7**

面板会显示当前移调量。即便如此，**8 键只有一个八度，复杂曲子注定要简化**。

---

## 音色

没用采样文件，全部 **Web Audio 实时合成**：
基频 + 4 个非谐泛音（2×、3.01×、4.2×、5.43×），3ms 起音 + 指数衰减，
模拟金属簧片敲击。音越低衰减越长。

---

## 目录结构

```
.
├── src/
│   ├── app.js              全部逻辑，三个平台共用
│   ├── shell.web.html      网页外壳
│   ├── shell.xhs.html      小红书外壳
│   └── shell.toy.html      B 站 Toy 外壳
├── dist/                   构建产物（git 忽略）
├── icons/                  图标源文件
├── build.mjs               构建 + 合规自检
├── serve.ps1               本地静态服务器
├── netlify.toml            Netlify 部署配置
├── manifest.webmanifest    PWA 清单
├── sw.js                   Service Worker
├── PLATFORMS.md            各平台发布调研
└── README.md
```

---

## 已知限制

- 只支持**大调**。小调或变化音会被映射到最近的调内音
- 只提取**单音**，不支持和弦
- 忽略力度，所有音等响
- 变速只改节奏，不改音高
- 小红书容器**没有横竖屏控制 API**，方向由容器决定
- 小红书容器内 Web Audio 是否可用尚未验证

---

## 平台发布

各平台的申请流程、包规范、API 能力对比，详见 [PLATFORMS.md](PLATFORMS.md)。
