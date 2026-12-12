# 卡林巴练习器 · 多平台发布技术报告

> 目标产物：① 网页 / PWA ② 小红书小工具 ZIP ③（如适用）B 站内容
> 调研时间：**2026-12-12**；小红书容器文档最后更新 2026-12-11
> 本文所有数字都标注了来源；拿不到官方出处的，一律写「未确认」，不做推测性填充。

---

## 0. 结论摘要（先看这 10 行）

| 问题 | 结论 |
|---|---|
| 小红书小工具能不能跑这个应用 | **能跑，但不能直接跑**。3 个硬阻断：内联 `<script>`、Service Worker、`<input type="file" accept=".mid">` |
| 包体积上限 | **ZIP ≤ 10 MiB，解压后 ≤ 30 MiB，条目 ≤ 2000** |
| Service Worker / PWA | **明确禁止**。`navigator.serviceWorker.register` 被拦截；「离线」靠 ZIP 本身，不靠 SW |
| Web Audio | **文档未列为禁用，也未列为支持** → 代码层大概率可跑，但必须真机验证（标为未确认） |
| localStorage / IndexedDB | **正常业务禁止**，必须用容器 `window.xhs.miniTool.setStorage`（单 key ≤ 1 MB，总量 ≤ 10 MB，客户端 ≥ 9.46.0） |
| 外部域名请求 | **完全禁止**（fetch/XHR/外链图片字体媒体），必须全部打进 ZIP |
| 一套代码能不能兼容两边 | **一份 `app.js` 可以；一份 `index.html` 不行**。构建期必须分叉 HTML 外壳与平台适配层 |
| B 站能不能「玩」这个应用 | **不能**。B 站没有第三方 H5 托管/嵌入入口；「互动视频」是**分支视频**，不是网页 |
| B 站视频最大规格 | **4096×4096@120fps，文件 ≤ 16 GB（Lv3+ 网页端 64 GB）**，视频码率建议 20000 kbps |
| 本机工具现状 | `sau` 可用（bilibili 仅 login/check/upload-video）；`redapp`、`redminitool` **均未安装** |

---

## 1. 调研方法与可复现来源

| 来源 | 地址 | 用途 |
|---|---|---|
| 小红书小工具文档（老站，全量） | https://miniapp-sandbox.xiaohongshu.com/minitool/doc | 能力清单、CSP、禁用 API（已下载全文到 `_research/minitool-doc.txt`） |
| 小红书小工具文档（新站，Markdown 版） | https://miniapp-sandbox.xiaohongshu.com/minitool/guide/llms.txt | 专题索引；每篇有 `.md` 直链，便于机器读 |
| ZIP 打包与验收 | https://miniapp-sandbox.xiaohongshu.com/minitool/guide/docs/h5-zip.md | 包体门禁数字 |
| 不可用能力 | https://miniapp-sandbox.xiaohongshu.com/minitool/guide/docs/unavailable-capabilities.md | 禁用清单 |
| Storage | https://miniapp-sandbox.xiaohongshu.com/minitool/guide/docs/platform-api-storage.md | 配额与调用约定 |
| B 站帮助中心 · 创作中心 | https://www.bilibili.com/blackboard/help.html | 视频上传规格（`_research/bili-create.txt`） |
| B 站帮助中心 · 互动视频 | 同上，互动视频分类 | 互动视频投稿限制（`_research/bili-interactive.txt`） |
| B 站帮助中心 · 投稿规范 | 同上，投稿规则 → 投稿规范 | 封面/标题/标签要求（`_research/bili-spec.txt`） |

> 采集方式：小工具文档与 B 站帮助中心都是 SPA，直接 `web_fetch` 拿不到正文。小工具老站用 `Invoke-WebRequest` 抓 HTML 后转纯文本；B 站帮助中心用 `agent-browser` 逐级点开菜单读取渲染后 DOM。原始文本已留在 `_research/`，可复查。

---

## 2. 平台一：小红书小工具（重点）

### 2.1 它到底是什么

小工具 = **离线 H5 静态包**（ZIP）跑在小红书客户端的受控 WebView 容器里。不是小程序，没有服务端，没有自定义 appid 配置文件——**唯一硬性要求是 ZIP 根目录有且只有一个 `index.html`**。

入口：小红书创作服务平台 → **Builder Hub → 小工具 → 「用agent创作」**，勾选「让agent帮我管理小工具」，复制改写口令交给 Agent。
- 创服地址：https://creator.xiaohongshu.com/new/red-app
- 文档明确写了：**需要使用内测 AI 接口能力的小工具，暂时无法通过第三方 Agent 上传**（我们不用 AI 接口，不受影响）。

### 2.2 目录结构与必需文件

```
tool.zip
├── index.html          # 必需，必须在根目录，文件名不可改
├── app.js              # 必需（因为禁止内联脚本）
├── app.css             # 可选（样式可以内联）
├── icons/              # 可选，包内相对路径引用
└── assets/             # 可选；放这里的大资源可参与「平台静态资源外移」（客户端 ≥9.53.3）
```

**没有配置文件、没有权限声明文件、没有 icon 声明文件。** 这和微信小程序/快应用完全不同：

- **权限**：不是写在包里，而是在**送审表单**里勾选（`authorizations` 字段，来自 `redapp config` 返回的 code 列表）。我们不需要任何端权限。
- **icon**：是**上传素材**，不是包内文件（`iconFileId`）。包内 `icons/` 只是页面自用图。
- **标题/窗口样式**：由容器统一控制，包内 `<title>` 只影响文档标题。

**禁止出现在 ZIP 内**：`node_modules`、`.git`、`.DS_Store`、`*.map`、构建配置（`vite.config.*`）、多套一层目录（`app/index.html` 是错的）。

### 2.3 包的明确数字门禁

| 项目 | 数值 | 出处 |
|---|---|---|
| ZIP 大小 | **≤ 10 MiB**（非空） | `h5-zip.md`（CLI 预检实际执行） |
| 解压后总量 | **≤ 30 MiB** | 同上 |
| 条目数 | **≤ 2000** | 同上 |
| 单条 base64 解码后 | ≤ 1 MiB（>100 KiB 建议改独立文件） | `performance-budget` |
| 单个 html/css/js/json | 无硬上限，>2 MiB 触发风险提示 | 同上 |
| 上述文本文件解压合计 | 无硬上限，>5 MiB 触发风险提示 | 同上 |

我们的包 ≈ 34–40 KB，**距上限三个数量级，完全不是问题**。

**支持的文件类型（白名单）**：
`.html` `.css` `.js` `.png` `.jpg` `.jpeg` `.gif` `.webp` `.svg` `.mp3` `.m4a` `.aac` `.wav` `.mp4` `.woff` `.woff2` `.json`

> 注意 `manifest.webmanifest` **不在白名单**（后缀是 `.webmanifest`），PWA 清单必须从产物②中删掉。

### 2.4 容器 CSP / 资源加载规则（这是最大的改写量）

| 资源 | 允许 | 禁止 |
|---|---|---|
| 脚本 | `<script src="./app.js">` 包内**经典**脚本 | **内联 `<script>`**、`onclick=`、`javascript:`、`eval`/`new Function`、WASM、外域/`data:`/`blob:` 脚本 |
| 样式 | `<style>` 内联、`style=""`、包内 css | 外域样式表 |
| 图片 | 包内、`data:`、`blob:` | 外域图片 |
| 字体 | 包内 | 外域字体 |
| 音视频 | **仅包内文件** | 外域、`data:`、`blob:` 媒体 |
| iframe/object | — | 全部禁止 |
| Worker | 包内 classic Dedicated Worker（客户端 ≥9.53，**每页最多 1 个**） | module worker、SharedWorker、**Service Worker** |

**两个容易踩的细节**：
1. **脚本必须是经典脚本**：禁止 `type="module"`，禁止 `import`/`export`。典型症状是"页面渲染出来了但 JS 完全不执行"。
2. **路径必须相对**：`./assets/main.js` ✅，`/assets/main.js` ❌，`<base>` ❌。

### 2.5 容器能力清单（逐条对照本项目）

| 能力 | 结论 | 对本项目的含义 |
|---|---|---|
| Canvas 2D | ✅ 完整支持 | 下落音符渲染**不改** |
| WebGL | ✅ 纯渲染可用（我们没用） | 无关 |
| DOM / CSS / 触摸 / Pointer | ✅ | 琴键触摸**不改** |
| `alert` / `confirm` | ✅ 原生 UI | 可用 |
| `<video>` / `<audio>` 包内播放 | ✅ | 兜底音色方案可用 |
| `getUserMedia` video/audio | ✅ 需手势 + 授权 | 我们用不到 |
| `<input type="file">` | ⚠️ **只允许选图片和视频，无论 accept 怎么写** | **MIDI 导入直接失效** ← 必须分叉 |
| **Web Audio（AudioContext）** | **文档既未列入可用，也未列入禁用** | **未确认，必须真机验证** |
| `localStorage`/`IndexedDB`/Cookie/Cache API | 🔴 正常业务禁止；仅"明确低于 Storage 最低版本"的兼容路径可用 | 必须换容器 Storage |
| **Service Worker** | 🔴 明确禁止 | **离线缓存策略整体废弃** |
| `requestFullscreen` | 🔴 禁止（全屏由容器管） | 全屏逻辑必须删/改 CSS 沉浸式 |
| `a[download]` / blob 下载 | 🔴 禁止 | **webm 录制导出失效** |
| `navigator.clipboard` | 🔴 禁止 | 复制改为"可选中文本" |
| `window.open` / `prompt` / `target="_blank"` | 🔴 禁止 | 输入用页内 Modal |
| `fetch` / XHR / WebSocket / SSE | 🔴 禁止 | 我们本来就没有网络请求 ✅ |
| Web MIDI (`requestMIDIAccess`) | 🔴 移动端不支持 | 我们没用到 MIDI 硬件 ✅（用的是文件解析） |
| WASM / `eval` / `new Function` | 🔴 禁止 | 我们没用 ✅ |
| `DeviceMotion` / 陀螺仪（Web） | 🔴 禁止 | 无关 |

**兼容基线**：系统 Android 10+ / iOS 18.4+；内核 **Chrome/WebView 61**；JS 产物 **ES2017**；CSS 以 Chrome 61 为基线，新特性只能做增强。

### 2.6 关键问题逐个回答

#### Q1：Service Worker 能不能用？
**不能，确定不行。** 文档原文：「共享 / 持久后台线程：SharedWorker、**Service Worker**」列入 §4.1 已禁用 Web API；Worker 章节再次写明「不支持 SharedWorker 和 Service Worker」。

#### Q2：那还能离线运行吗？
**能，而且比 PWA 更彻底。**
小工具的"离线"是**包级离线**：整个 ZIP 就是应用本体，容器本地加载，不发网络请求。这恰恰是 SW 存在的理由被抹掉的原因——不需要缓存策略。

唯一例外：如果你把资源放进 `assets/` 参与「平台静态资源外移」（客户端 ≥9.53.3），文档明确写「**参与优化的资源不保证全部离线可用**」，要求页面准备占位/重试。→ 我们的 40 KB 应用**不要用 assets 外移**，全放主包。

#### Q3：Web Audio 能不能用？
**未确认。** 这是本次调研中最重要的不确定项。

事实：
- 文档 §2.1「页面与渲染」列了 Canvas/WebGL/文本选择，**没提音频**；
- §2.3「媒体与文件」只列了 `<video>`/`<audio>` 播放、`getUserMedia`，**没提 AudioContext**；
- §4 禁用清单里**没有** Web Audio / AudioContext / MediaRecorder / `canvas.captureStream`；
- CSP 只约束"脚本/样式/图片/字体/媒体/iframe"的**加载来源**，音频合成不是资源加载，理论上不受 CSP 限制。

推断（**标注为推断，不是文档结论**）：`AudioContext` 属于 WebView 原生能力，未被禁名单覆盖，大概率可跑。风险点在 **iOS WebView 的自动播放策略**——必须在用户手势里 `resume()`，这点网页端本来就要做。

**行动项**：在真机预览阶段第一件事就是验证 `new AudioContext()` + 振荡器发声；同时准备 `<audio>` 采样兜底（包内 `.wav` 敲击音），一条 `if` 切换。

#### Q4：localStorage / IndexedDB 能不能用？
**正常业务不能用。** 原文：「正常业务的本地键值数据**统一使用容器 Storage**」「版本未知、SDK/方法缺失及调用失败**均不能触发**回退」「只有明确低于对应版本要求的客户端才可进入必要兼容路径」。

容器 Storage 规格：
- `window.xhs.miniTool.setStorage/getStorage/getStorageInfo/removeStorage/clearStorage`
- 最低客户端 **9.46.0**，`data` 只接受 **JSON 字符串**
- **单 key ≤ 1 MB，当前小工具总量 ≤ 10 MB**
- iOS 上 key 不存在时**仍走成功回调，`data` 为 `""`**（不能直接 `JSON.parse("")`）
- 不保证永久持久化

我们的用量（内置曲谱、设置、最佳成绩）在几十 KB 量级，完全够。

#### Q5：能不能联网请求外部域名？
**不能。** `fetch`/XHR/外链图片/字体/媒体全部拦截；「页面不能直连 CDN」。所有资源必须进 ZIP。我们本来就是纯前端无后端 ✅。

#### Q6：尺寸自适应怎么做？
用平台 API `getWindowInfo()`（客户端 ≥9.49）读 `windowWidth/windowHeight/pixelRatio/safeArea/menuButtons`，**必须避开顶部胶囊**（9.55+ 胶囊容器 `menuButtons.capsule`，同时左边缘侧滑关闭手势被禁用、`gestureArea` 全 0）。

在普通浏览器里 `window.xhs` 是 `undefined`，所以降级到 `innerWidth/innerHeight + env(safe-area-inset-*)` 即可——文档 FAQ 自己就写了「`window.xhs` 是 `undefined` → 说明当前环境未注入平台能力（**如在普通浏览器中预览**）」，这句话正面确认了**同一份代码可以在普通浏览器里跑**。

#### Q7：还有两个"手感"相关能力
- `setKeepScreenOn`（屏幕常亮）——练习时别熄屏，**建议接入**；
- `vibrateShort` / `vibrateLong`——敲击反馈，可选。

### 2.7 打包命令

```powershell
# Windows / PowerShell（推荐，产物在 dist-xhs/）
$ErrorActionPreference = "Stop"
if (Test-Path .\kalimba-xhs.zip) { Remove-Item .\kalimba-xhs.zip }
# 注意：压缩的是「目录里的内容」，不是目录本身
Compress-Archive -Path .\dist-xhs\* -DestinationPath .\kalimba-xhs.zip -CompressionLevel Optimal
# 自检：顶层必须直接看到 index.html
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::OpenRead((Resolve-Path .\kalimba-xhs.zip)).Entries |
  Select-Object -First 10 FullName, Length
```

```bash
# bash / macOS（文档给出的官方写法）
test -f ./dist-xhs/index.html && test ! -e ./tool.zip && (
  cd ./dist-xhs && zip -r ../tool.zip . -x '.DS_Store' '*/.DS_Store'
)
unzip -l ../tool.zip | head        # 顶层应直接是 index.html
```

> 坑：`Compress-Archive -Path .\dist-xhs` 会多套一层目录，容器加载失败。必须 `.\dist-xhs\*`。

### 2.8 上传 / 预览 / 送审命令

⚠️ **这里有一个必须知道的版本分裂**：官方新文档用的是 `redminitool`（npm `@skillbuilder/minitool-cli`，本机查到最新 **0.2.2**，bin 为 `minitool`/`redminitool`/`red-minitool`/`xhs-minitool`）；本机 `redapp-cli` skill 用的是 `redapp`（npm `redskillhub-upload`，最新 **1.0.6**）。**两者都未安装**（`Get-Command` 探测为空）。

**方案 A：官方 CLI（文档当前推荐）**

```bash
node --version    # 需 ≥ 20
npm install --global @skillbuilder/minitool-cli@latest --registry=https://registry.npmjs.org/
redminitool --version
redminitool setup --client codex --mode skill --json    # 装随包 Skill，--client 可换 claude/cursor/vscode
redminitool setup --client codex --mode skill --check --json

# 上传前结构 + 体积预检（不会真的写远端）
redminitool upload --file ./tool.zip --type pkg --dry-run --json
```

**方案 B：本机 skill 的 `redapp`（`redapp-cli` skill 全流程，含 dry-run/confirm 两阶段）**

```bash
# 1) 版本门禁（必须先跑，读 CLI_VERSION_JSON，status 必须是 current|installed|updated）
node "C:\Users\T\.dsh\skills\redapp-cli\scripts\ensure-cli.mjs"

# 2) 登录（会出二维码，需用户本人扫）
redapp login --agent
redapp whoami --agent

# 3) 查类目/权限 code（source 是本项目已确认的 thirdAgent）
redapp config --source thirdAgent --agent

# 4) 上传素材：先 dry-run 拿 planHash，再 confirm
redapp upload --file "./tool.zip" --type pkg --dry-run --agent
redapp upload --file "./tool.zip" --type pkg --confirm "<ZIP_PLAN_HASH>" --agent
redapp upload --file "./icon.png" --type image --dry-run --agent
redapp upload --file "./cover.png" --type image --dry-run --agent

# 5) 手机预览（送审前强制，必须扫码确认「预览通过」）
redapp preview --source thirdAgent --file "./preview.json" --dry-run --agent
redapp preview --source thirdAgent --file "./preview.json" --confirm "<PLAN_HASH>" --qr-out "./preview-qr.png" --agent

# 6) 送审
redapp submit --source thirdAgent --file "./submit.json" --dry-run --agent
redapp submit --source thirdAgent --file "./submit.json" --confirm "<PLAN_HASH>" --agent

# 7) 查状态
redapp status --source thirdAgent --app-id "<APP_ID>" --agent
redapp history --source thirdAgent --app-id "<APP_ID>" --agent
```

`submit.json` 字段（CLI 会拒绝未声明字段）：

```json
{
  "appName": "卡林巴练习器",
  "slogan": "跟着下落音符敲卡林巴",
  "iconFileId": "<ICON_FILE_ID>",
  "coverFileId": "<COVER_FILE_ID>",
  "version": "1.0.0",
  "pkgFileId": "<ZIP_FILE_ID>",
  "md5": "<ZIP_MD5_32位>",
  "categories": ["<CATEGORY_CODE>"],
  "authorizations": []
}
```

本地模拟器调试（不需要登录，不需要送审资料）：

```bash
redapp dev --dir "./dist-xhs" --agent          # Node ≥20；首次自动装 @skillbuilder/miniapp-simulator@0.2.0
redapp dev --dir "./dist-xhs" --no-open --agent # 读 RESULT_JSON.data.url 自己开
```

> `redminitool` 是否也有等价 `dev` 子命令：**未确认**（官方 `dev.md` 只描述了 `redapp dev`）。

### 2.9 素材与表单的明确数字

| 字段 | 限制 | 备注 |
|---|---|---|
| `appName` | 必填，**≤ 14 字符**（JS `.length`，emoji 可能算 2） | CLI **不校验**，必须自己数 |
| `slogan` | 必填，**≤ 14 字符** | 同上 |
| 图标 | **JPG/JPEG/PNG，≤ 5 MiB，1:1 正方形** | 网页端裁剪输出 512×512；CLI 不裁剪 |
| 封面 | **JPG/JPEG/PNG，≤ 10 MiB，3:4**（`width*4 === height*3`） | CLI 不裁剪 |
| 代码包 | ZIP ≤ 10 MiB，根目录有 `index.html` | 解压 ≤ 30 MiB，≤ 2000 条目 |
| `version` | 三段数字，如 `1.0.0`；每段非 0 不能以 0 开头；不许 beta 后缀 | 更新必须用未用过的新版本号 |
| `categories` | **必须且只能 1 个** code | 取自 `config` 返回 |
| `authorizations` | 可空数组 = 不需要权限 | 我们填 `[]` |
| `edit` 接口 | **必须同时传** `appName`、`slogan`、`iconFileId` 三项且非空白 | 只改一项也要带另外两项的现值 |

### 2.10 审核流程与状态

状态码（`status`）：`0` 未发布 / `1` 审核中 / `2` 已发布 / `3` 未通过 / `4` 已下架。
历史版本 `auditStatus`：`-1` 历史版本 / `0` 未知 / `1` 审核中 / `2` 审核通过 / `3` 审核驳回 / `4` 创作者撤回。

流程：**上传素材 → 生成预览二维码 → 用户扫码确认 → 送审 → 后台审核 → 发布**。
其中「扫码预览确认」是 skill 流程强制项，CLI/接口本身没有这道门禁，但**不预览就送审很容易因为首屏/交互问题被驳回**。

**关于「常见拒绝原因」——必须如实说明：官方文档站没有公开审核驳回原因清单。** 我在 `llms.txt` 的 30+ 篇专题里没有任何一篇讲发布审核细则。可以确认的只有两条：
1. 网页版送审需要勾选《小工具发布安全规范》，并要求**部署成功**才能提交（CLI 没有协议确认参数，不要让 Agent 代勾）；
2. 可在 `status` 看到被驳回，具体理由需在创服页面看。

**可推导的高概率驳回项**（依据文档的硬性约束，非官方口径）：内联脚本/行内事件、外链资源、包含 Service Worker、超过 10 MiB、`index.html` 不在根、WebView 61 下白屏（ES2018+ 语法未转译）、首屏空白（JS 执行前无内容）。

---

## 3. 平台二：哔哩哔哩

### 3.1 a) 发布演奏录屏（有官方数字）

来源：帮助中心 → 创作中心 →「关于视频上传」（`_research/bili-create.txt`）

| 项目 | 官方数字 |
|---|---|
| 文件大小 | **≤ 16 GB**；权益等级 **Lv3 以上**，网页端可 **64 GB** |
| 容器格式 | `mp4` `flv` `avi` `wmv` `mov` `webm` `mpeg4` `ts` `mpg` `rm` `rmvb` `mkv` |
| 视频码率 | **建议 20000 kbps**，峰值 **≤ 60000 kbps**（H.264/AVC） |
| 音频码率 | **最高 320 kbps**（AAC） |
| 分辨率 | **最大 4096×4096（120 fps）** |
| 手机投稿 | 时长 **≥ 3 秒**，大小 ≤ 16 GB；iOS 分辨率不限，**Android 5.27 及以下不支持 > 1080p 素材** |
| 手机投稿分区 | 纪录片、电视剧、番剧三个分区**不支持**手机投稿 |
| 「极速发布」 | 网页端独有；勾选后高码率（>1080P30）视频先展示 1080P30，转码完成再补高清 |

**封面 / 标题 / 标签**（来源：投稿规范，均为**定性要求，无数字**）：

- 封面：内容须与视频主体一致或为视频截图；**不能是动态图**；不能含色情/恶心/钱币/国旗/政治等。
  → **封面像素尺寸与文件大小上限：官方帮助未给数字，未确认。** 实际以上传页实时提示为准（经验值 16:10，但**未经官方确认，不要写死**）。
- 标题：尽量中文；**禁止出现"画质/音质测试"类文字**；禁止无意义、与内容无关、挑衅引战式标题（官方举例：「一首很好听的歌」「这节目太厉害了！」「点开视频你会回来转的」「第一次投稿求支持」）。
  → **标题字数上限：未确认。**
- 标签：必须与内容相关（人物、团体、概念、视频属性）；自制须填「自制」，转载须填准确转载信息。
  → **标签个数上限：未确认。**
- 其它：撞车/重复投稿会**限制内容传播**；被删除下线的内容**只保留 15 天**。

**审核**：投稿页会显示队列预估——快速 <10 分钟、畅通 <20、繁忙 <40、拥挤 <60、爆满 <120、阻塞 >120 分钟（活动投稿另需复核）。
**违规成本**：信用分体系，满分/初始 100，最低 0；**扣分追诉有效期 28 天**；同一 bvid 不重复扣分；首次触犯某理由有 24h 新手保护（数据刷量除外）。

### 3.2 用 `sau` CLI 自动上传——支持什么、不支持什么

本机实测（2026-12-12）：

```
sau bilibili --help
  {login, check, upload-video}

sau bilibili upload-video --help
  --account    用户自定义 account_name（多账号隔离）
  --file       视频路径
  --title      标题
  --desc       简介
  --tid        分区 id（必填）
  --tags       逗号分隔
  --thumbnail  封面图路径（可选）   ← 实际 CLI 有，skill 的 cli-contract.md 没写
  --schedule   "YYYY-MM-DD HH:MM"
```

**能力边界（重要）**：
- ✅ 登录（`sau bilibili login --account <name>`，**必须用户本人在真实终端执行**，Agent 不要在非交互环境硬跑；二维码显示不全就去开当前目录的 `qrcode.png`）
- ✅ 账号校验（`check`，输出 `valid`/`invalid`）
- ✅ 单条视频上传（标题/简介/分区/标签/封面/定时）
- ❌ **不校验规格**：不检查分辨率、码率、时长、封面比例，传坏了才知道
- ❌ **不支持互动视频**（没有分P、没有剧情树接口，官方也说明剧情树必须手动提交）
- ❌ **不支持投稿后再编辑**（改标题/换封面/改分区都得回网页）
- ❌ 不支持批量、不支持多P稿件、不支持专栏/动态

底层依赖 `biliup`，首次运行会自动从 GitHub Release 下载/更新（国内网络慢可用 `gh-proxy` 前缀排障）。本机 `sau` 在 `C:\Users\T\.local\bin\sau.cmd`。

**推荐用法**：录屏 → 本地 ffmpeg 按上表规格转好 → `--dry-run` 不存在（sau 无 dry-run）→ 直接上传 → 回网页补封面/分区微调。

```powershell
sau bilibili login --account kalimba
sau bilibili check --account kalimba
sau bilibili upload-video --account kalimba `
  --file ".\media\kalimba-demo-1080p.mp4" `
  --title "用网页做了个卡林巴练习器，下落音符跟着敲" `
  --desc  "纯前端单文件 H5，Web Audio 合成音色，支持 MIDI 导入。demo 为 21 键《白色相簿》。" `
  --tid 188 --tags "卡林巴,拇指琴,前端,Web Audio,独立开发" `
  --thumbnail ".\media\cover.png"
```

> `--tid` 分区 id 需自己查（`188` 是"科技→计算机技术"的常见值，**未在本次调研中核实**，上传前请在网页投稿页确认目标分区 id）。

### 3.3 b) 发布「互动内容」——B 站到底有没有 H5 入口？

**结论：没有能让用户直接玩这个应用的入口。** 逐条排查：

| 候选形态 | 实际能力 | 能否承载本应用 |
|---|---|---|
| **互动视频** | 分支**视频**：上传 ≥3 个分P 视频，用网页版「世界线编辑器」搭剧情树，选项在分P最后一帧出现 | ❌ 只能演"分支视频"，不能跑 HTML/JS，不能发声合成、不能触摸弹琴 |
| **B 站开放平台**（openhome.bilibili.com） | 面向"业务开放/直播互动玩法"的 API 接入（内容分发、数据回流、直播长连） | ❌ 不是 H5 托管；直播互动玩法需资质且面向直播间 |
| **专栏 / 动态** | 图文，可写可放链接文字 | ❌ 不能内嵌 iframe 或运行页面 |
| **小游戏 / 网页游戏托管** | **本次调研未找到任何官方入口或文档** | ❓ 未确认（结论倾向"没有面向第三方开发者的 H5 托管"） |

**互动视频的硬限制（官方原文数字，若你想做"选难度/选曲子"的分支演示可用）**：

- **仅网页端可投稿**，APP 端只能看不能投
- 投稿步骤：创作中心 → 投稿 → **互动视频投稿** → 上传 **≥3 个分P** → 提交 → 进「剧情树管理」编辑并提交
- **最多 200 个分P、最多 200 个模块**
- 选项**只能出现在当前分P的最后一帧**，选中后必须跳转到**另一个分P**，不能在同P中间插分支
- **不支持 UP 主自身上传选项素材**，只能用官方皮肤
- 隐藏数值：**最多 4 个整数 + 1 个随机数**
- 定时投稿只对分P生效，**剧情树必须手动提交**；两者都过审才对外开放
- 观众端 APP 需 **≥ 5.44** 才能看

→ 对本项目的现实结论：**B 站这条线只做"宣传 + 引流"**，不做"运行"。
- 主产物：一段 60–120 秒的演奏录屏（展示 21 键《白色相簿》+ 下落提示 + MIDI 导入）
- 进阶玩法（可选）：把"8 键 / 17 键 / 21 键"三种编配做成 3 个分P 的互动视频，结尾选项跳回，勉强算"互动"，但**不是可玩的应用**
- 落地路径：视频简介/置顶评论放 PWA 网址（不要指望可点击，B 站简介链接一般是纯文本；**站外链接是否可点：未确认**）

---

## 4. 一套代码兼容两边吗？

### 4.1 直接回答

**同一份 `index.html` 不能直接同时跑两边。同一份 `app.js` 可以。**

原因是 4 个**硬阻断** + 4 个**行为差异**，全部来自实测本项目代码与容器文档的比对：

| # | 位置 | 现状 | 容器规则 | 性质 |
|---|---|---|---|---|
| 1 | `index.html:161` | `<script>` **内联**（全部逻辑） | 禁止内联脚本 | 🔴 硬阻断（页面直接白屏） |
| 2 | `index.html:1015` | `navigator.serviceWorker.register('./sw.js')` | SW 明确禁止 | 🔴 硬阻断（报错，虽已 `.catch`） |
| 3 | `index.html:140` | `<input type="file" accept=".mid,.midi,audio/midi">` | 只允许选图片/视频 | 🔴 硬阻断（MIDI 导入失效，功能缺失） |
| 4 | `manifest.webmanifest` | PWA 清单 | `.webmanifest` 不在白名单 | 🔴 硬阻断（包内非法文件） |
| 5 | `index.html:819/835` | `requestFullscreen` / `webkitRequestFullscreen` | 禁止 | 🟡 降级（视觉全屏改 CSS） |
| 6 | `index.html:773` | `a.download` + `a.click()` 导出 webm | 禁止下载 | 🟡 降级（改存相册） |
| 7 | `index.html:209` | `new AudioContext()` 实时合成 | 文档未表态 | 🟡 需验证 + 兜底 |
| 8 | `index.html:27` | `100dvh` | Chrome 61 无 `dvh` | 🟢 已有 `height:100%` 前置回退，安全 |

好消息（已实测）：
- **JS 语法已经天然合规**：全文 **0 处** 可选链 `?.`、**0 处** `??`、**0 处** `replaceAll`/`.at()`/`structuredClone`、**0 处** 模板字符串、**0 处** `eval`/`new Function`/WASM/`fetch`/XHR。`async` 只有 2 处（ES2017 支持）。→ **不需要 Babel，不需要构建期转译**。
- 无网络请求、无后端、无第三方库、无外链资源 → CSP 的"资源来源"部分零改造。

### 4.2 必须分叉的地方（构建期，不是运行期）

| 分叉项 | 网页/PWA | 小红书小工具 |
|---|---|---|
| `<script>` | 保留内联（首屏快、单文件自包含） | **必须外置** `app.js`（经典脚本，无 `type=module`） |
| `manifest.webmanifest` + `<link rel=manifest>` | 保留 | **删除** |
| `sw.js` + 注册代码 | 保留 | **删除**（连 `<link>`/文件一起） |
| `icons/` | 保留（PWA 用） | 保留（容器不用，但页面/分享图可用） |
| 全屏 | `requestFullscreen` | CSS 沉浸式 + `getWindowInfo` 避让胶囊 |
| 导出 | `a[download]` webm | `canvas.toDataURL` → `saveImageToPhotosAlbum` |
| MIDI 导入 | `<input type=file accept=.mid>` | **换成**：内置曲库 + 页内 textarea 粘贴 MIDI 的 base64/hex |
| 存储 | `localStorage` | `xhs.miniTool.setStorage`（≥9.46） |
| 安全区 | `env(safe-area-inset-*)` | `getWindowInfo().safeArea` + `menuButtons` |
| 尺寸 | `innerWidth/innerHeight` | `windowWidth/windowHeight`（逻辑像素，含小数） |
| 版本 | 无 | 三段数字 + 素材 fileId，走 CLI |

### 4.3 适配层设计（运行期，两边共用）

核心思想：**运行时探测 `window.xhs` 是否存在**（文档 FAQ 亲自确认这种写法成立），而不是探测 UA。

```js
// src/platform/env.js —— 唯一的环境判定
export const ENV = (() => {
  const xhs = typeof window !== 'undefined' && window.xhs;
  const isXhs = !!(xhs && xhs.miniTool);
  return {
    name: isXhs ? 'xhs' : 'web',
    isXhs,
    // 能力探测，不按 UA/机型分支（文档要求）
    hasSW: !isXhs && 'serviceWorker' in navigator,
    hasFs: !isXhs && !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen),
    hasDownload: !isXhs && 'download' in document.createElement('a'),
    hasWebAudio: !!(window.AudioContext || window.webkitAudioContext),
  };
})();
```

四个适配器（每个都极薄，~30–60 行）：

1. **`platform/storage.js`**
   ```js
   const MT = window.xhs && window.xhs.miniTool;
   export async function save(key, obj) {
     const data = JSON.stringify(obj);
     if (ENV.isXhs) {
       if (!MT || typeof MT.setStorage !== 'function') return false; // 不回退 localStorage
       const r = await MT.setStorage({ key, data });
       return !!r && r.errMsg === 'setStorage:ok';
     }
     try { localStorage.setItem(key, data); return true; } catch { return false; }
   }
   export async function load(key) {
     if (ENV.isXhs) {
       if (!MT || typeof MT.getStorage !== 'function') return null;
       const { data } = await MT.getStorage({ key });
       return (data === null || data === '') ? null : JSON.parse(data); // iOS 空串坑
     }
     try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; } catch { return null; }
   }
   ```
   > 注意：`getStorage` 在 key 不存在时 iOS 仍成功返回 `data: ""`，**不能直接 `JSON.parse("")`**。

2. **`platform/audio.js`** —— 一处封装发声，两套实现
   ```js
   // 主路径：Web Audio 合成（保持现有效果）
   // 兜底路径：<audio src="./assets/tap.wav"> 采样播放
   // 触发点：必须挂在第一次 pointerdown 上，调用 ctx.resume()（iOS 硬要求）
   ```
   真机验证 `AudioContext` 失败时，`ENV` 里加一个 `audioMode: 'synth' | 'sample'` 开关，`?audio=sample` 可强制切换，方便排查。

3. **`platform/midi-source.js`** —— 输入源抽象
   ```js
   // web:  <input type="file" accept=".mid,.midi">  → ArrayBuffer → parseSMF()
   // xhs:  ① 内置曲库（文件随包） ② textarea 粘贴 base64 → atob → ArrayBuffer → 同一个 parseSMF()
   // 解析器完全不变
   ```
   `parseSMF()` 的输入就是 `ArrayBuffer`，**这一层是纯 IO 差异，核心零改动**。

4. **`platform/shell.js`** —— 外壳能力
   ```js
   enterFullscreen()  // web: requestFullscreen | xhs: 什么都不做（容器已全屏）
   setKeepScreenOn()  // web: WakeLock（可用则用）| xhs: miniTool.setKeepScreenOn
   exportRecording()  // web: a[download] webm | xhs: canvas.toDataURL → saveImageToPhotosAlbum
   layout()           // web: innerW/H + safe-area | xhs: getWindowInfo()
   ```

### 4.4 推荐目录结构（一套源码 → 三产物）

```
kalimba-trainer/
├─ src/                          # 唯一真源
│  ├─ index.template.html        # 带 <!--@if web--> / <!--@if xhs--> 标记的骨架
│  ├─ app.js                     # 业务核心：状态机 / 渲染 / 判定 / 曲谱
│  ├─ app.css
│  ├─ smf.js                     # 手写 MIDI 解析（两边共用，输入 ArrayBuffer）
│  ├─ songs/                     # 内置曲谱 JSON
│  │  ├─ white-album.json
│  │  └─ c-major.json
│  └─ platform/
│     ├─ env.js                  # 环境与能力探测（唯一判定点）
│     ├─ storage.js
│     ├─ audio.js
│     ├─ midi-source.js
│     └─ shell.js                # 全屏 / 常亮 / 导出 / 布局
│
├─ build/
│  ├─ build.mjs                  # 一个脚本，两个 target，零依赖
│  └─ pack-xhs.ps1               # 打 ZIP + 结构自检
│
├─ dist-web/                     # 产物① 网页/PWA（直接丢 GitHub Pages）
│  ├─ index.html                 # 单文件，内联 style+script
│  ├─ manifest.webmanifest
│  ├─ sw.js
│  └─ icons/{icon-180,192,512}.png
│
├─ dist-xhs/                     # 产物② 小红书小工具（ZIP 的根）
│  ├─ index.html                 # 无内联脚本、无 manifest、无 SW
│  ├─ app.js                     # 经典脚本，ES2017
│  ├─ app.css
│  └─ assets/
│     ├─ tap.wav                 # Web Audio 兜底采样（可选）
│     └─ songs/*.json
│
├─ media/                        # 产物③ B 站素材（不进任何包）
│  ├─ kalimba-demo-1080p.mp4
│  ├─ cover.png                  # 比例以上传页提示为准（未确认）
│  └─ bili-script.md             # 标题/简介/标签/分P 剧本
│
└─ PLATFORMS.md                  # 本文件
```

### 4.5 构建脚本思路（`build/build.mjs`，约 120 行，零依赖）

```js
// 伪代码，够照抄
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync } from 'node:fs';

const read = p => readFileSync(p, 'utf8');
const js   = read('src/app.js');        // 已经是 ES2017，无需转译
const css  = read('src/app.css');
const tpl  = read('src/index.template.html');

// 1) 条件编译：保留 <!--@if web--> ... <!--@endif--> 或 @if xhs 段
function strip(html, target) {
  return html
    .replace(new RegExp(`<!--@if (?!${target})\\w+-->[\\s\\S]*?<!--@endif-->`, 'g'), '')
    .replace(/<!--@if \w+-->|<!--@endif-->/g, '');
}

// 2) 产物① 网页/PWA：内联一切，单文件
rmSync('dist-web', { recursive: true, force: true }); mkdirSync('dist-web');
writeFileSync('dist-web/index.html',
  strip(tpl, 'web')
    .replace('/*@css*/', css)
    .replace('/*@js*/', js));

// 3) 产物② 小工具：脚本必须外置 + 经典脚本 + 相对路径
rmSync('dist-xhs', { recursive: true, force: true }); mkdirSync('dist-xhs/assets', { recursive: true });
writeFileSync('dist-xhs/app.css', css);
writeFileSync('dist-xhs/app.js',  js);           // 无 import/export，无 type=module
writeFileSync('dist-xhs/index.html',
  strip(tpl, 'xhs')                              // 该分支里没有 manifest / sw / inline script
    .replace('<link rel="stylesheet" href="./app.css">', '<link rel="stylesheet" href="./app.css">')
    .replace('<script src="./app.js"></script>', '<script src="./app.js"></script>'));

// 4) 自检（构建即门禁，别等上传报错）
const out = read('dist-xhs/index.html');
const fail = [];
if (/<script(?![^>]*\bsrc=)/i.test(out))        fail.push('存在内联 <script>');
if (/on\w+\s*=/i.test(out))                     fail.push('存在行内事件属性');
if (/type=["']module["']/i.test(out))           fail.push('存在 type=module');
if (/<base\b/i.test(out))                       fail.push('存在 <base>');
if (/https?:\/\//i.test(out))                   fail.push('存在外域引用');
if (/serviceWorker/.test(read('dist-xhs/app.js'))) fail.push('残留 serviceWorker');
if (/localStorage/.test(read('dist-xhs/app.js')))  fail.push('残留 localStorage（需走 storage 适配层）');
if (fail.length) { console.error('❌ 小工具产物不合规:\n - ' + fail.join('\n - ')); process.exit(1); }
console.log('✅ dist-xhs 通过静态门禁');
```

> 如果以后引入 Vite，务必设 `build.target: ['es2017','chrome61']`、`cssTarget: 'chrome61'`、`base: './'`、`sourcemap: false`，产物用 IIFE/经典分片（不要 ESM）。当前项目规模**不需要**引入构建链。

### 4.6 验收清单（提交前逐条打勾）

**两边共有**
- [ ] 第一次 `pointerdown` 后有声（`AudioContext` 已 `resume`）
- [ ] 竖屏 8 键 / 横屏 21 键自动切换仍生效
- [ ] 内置曲目 97 秒完整走完，判定与计分正确
- [ ] 设置面板在小屏自动收起
- [ ] 页面隐藏时停 `requestAnimationFrame`，回来重置时间差（不然回前台会"补帧跳跃"）

**仅小工具**
- [ ] 真机验证 Web Audio 发声（**最关键的不确定项**）；失败则 `?audio=sample` 走采样兜底
- [ ] `window.xhs` 为 undefined 的普通浏览器里页面仍完整可用（降级不报错）
- [ ] 无内联脚本 / 无 `onclick` / 无 `type=module` / 无 `<base>` / 无 `http(s)://`
- [ ] 无 `serviceWorker` / `localStorage` / `IndexedDB` / `fetch` / `eval` 残留
- [ ] 顶部内容避开胶囊（`menuButtons.capsule` 或 `back/me/share` 的最大 `bottom`）
- [ ] `index.html` 在 ZIP 根，解压顶层直接是文件
- [ ] ZIP ≤ 10 MiB、解压 ≤ 30 MiB、条目 ≤ 2000
- [ ] 同一 ZIP 在**创服模拟器 + Android 真机 + iOS 真机**三处验证（普通浏览器通过不能算数）

**仅 PWA**
- [ ] HTTPS 下 SW 注册成功，断网可打开
- [ ] `manifest` 的 `start_url`/`display`/`icons` 正确，可"添加到主屏幕"

---

## 5. 必须你本人手动做的步骤

| # | 平台 | 事项 | 为什么不能由 Agent 代做 |
|---|---|---|---|
| 1 | 小红书 | 注册/登录小红书账号，进入**创作服务平台 → Builder Hub → 小工具**，勾选「让agent帮我管理小工具」并**复制改写口令**（口令绑定当次 Skill 版本，是上传授权的前提） | 账号与授权凭证必须在你自己名下 |
| 2 | 小红书 | `redapp login` / `redminitool` 登录的**二维码扫码** | 设备授权需本人手机确认 |
| 3 | 小红书 | **送审前的手机扫码预览**，并明确回复"预览通过" | 这是审核前唯一的功能验收，不能由 Agent 代替判断 |
| 4 | 小红书 | 网页版送审时**勾选《小工具发布安全规范》**；如需「高级能力配置」也在网页填 | CLI 没有协议确认参数，Agent 不应代你接受协议 |
| 5 | 小红书 | 提供**图标（1:1）**与**封面（3:4）**素材；命名（≤14 字）与一句话简介（≤14 字）最终定稿 | 品牌素材与文案应由你决定 |
| 6 | 小红书 | 若需真机安装测试版客户端（部分新能力要 9.46+/9.49+/9.53+） | 涉及你手机上的 App 安装 |
| 7 | B 站 | `sau bilibili login --account <name>` **在本地真实终端执行**并扫码 | 非交互环境无法完成登录 |
| 8 | B 站 | 实名认证 / 成为正式会员（部分分区与权益等级 Lv3 才解锁 64 GB 上传） | 身份认证 |
| 9 | B 站 | 手动确认分区 `--tid`（本次未核实具体值）与封面 | 平台页面实时提示 |
| 10 | 通用 | 录屏（OBS/系统录屏）与 ffmpeg 转码（如需 20000 kbps） | 素材制作 |

---

## 6. 未确认清单（不要当结论用）

| # | 事项 | 状态 | 怎么确认 |
|---|---|---|---|
| 1 | **`AudioContext` / Web Audio 在小红书容器内是否可用** | 🔴 文档未表态 | 上真机跑最小 demo（一个按钮 + 振荡器），或用 `redapp dev` 模拟器先看控制台 |
| 2 | `MediaRecorder` / `canvas.captureStream` 是否可用 | 🔴 未提及 | 同上；但导出已改存相册，不阻塞 |
| 3 | 官方 CLI 是否有 `redminitool dev` / `preview` / `submit` 子命令 | 🟡 只确认了 `upload ... --type pkg --dry-run --json` 与 `setup`、`--version` | 装好后 `redminitool --help` |
| 4 | B 站封面像素尺寸 / 文件大小上限 | 🔴 帮助中心只有定性要求 | 上传页实时提示 |
| 5 | B 站标题字数 / 简介字数 / 标签个数上限 | 🔴 未找到 | 同上 |
| 6 | B 站网页端投稿的时长上限 | 🔴 只查到手机端"≥3 秒" | 同上 |
| 7 | B 站是否存在面向第三方的 H5 小游戏托管 | 🟡 未找到官方入口（倾向"没有"） | 问 B 站开放平台商务，或查 `openhome.bilibili.com` 商务合作页 |
| 8 | B 站视频简介里的站外链接是否可点击 | 🔴 未确认 | 发一条测试稿件看 |
| 9 | 小红书小工具审核的具体驳回原因分类 | 🔴 文档站无公开清单 | 被驳回后看创服 `status` 详情 |
| 10 | `--tid` 分区 id 对照表 | 🔴 本次未核实 | 投稿页选择分区后看 URL/参数 |
| 11 | 小红书是否允许 `100dvh`（Chrome 61 无） | ✅ 已解决：CSS 里已有 `height:100%` 前置回退 | — |

---

## 7. 一页速查

```
小红书小工具
  包：ZIP ≤10MiB / 解压 ≤30MiB / ≤2000 条目 / 根目录 index.html
  禁：SW · 内联脚本 · 行内事件 · eval · WASM · iframe · fetch · 外域资源
      · requestFullscreen · a[download] · clipboard · window.open/prompt · MIDI
  存：xhs.miniTool.setStorage（≥9.46，单 key ≤1MB，总 ≤10MB）
  基线：Android 10+ / iOS 18.4+ / Chrome 61 / ES2017
  命令：npm i -g @skillbuilder/minitool-cli  →  redminitool upload --type pkg --dry-run
        或 node <redapp-cli>/scripts/ensure-cli.mjs → redapp upload/preview/submit

B 站
  视频：≤16GB(Lv3+ 64GB) · ≤4096×4096@120fps · 视频码率 20000kbps(峰值 60000) · 音频 320kbps AAC
        mp4/flv/avi/wmv/mov/webm/mpeg4/ts/mpg/rm/rmvb/mkv · 手机端 ≥3 秒
  互动：只有「互动视频」= 分支视频，≥3 分P，≤200 分P/200 模块，仅网页端投稿
  结论：B 站不能跑这个应用，只能做宣传片 + 引流
```

---

## 8. 参考链接

- 小红书小工具文档（新站）：https://miniapp-sandbox.xiaohongshu.com/minitool/guide
- 专题索引（机读）：https://miniapp-sandbox.xiaohongshu.com/minitool/guide/llms.txt
- 能力清单（老站全量）：https://miniapp-sandbox.xiaohongshu.com/minitool/doc
- ZIP 打包与验收：https://miniapp-sandbox.xiaohongshu.com/minitool/guide/docs/h5-zip
- 不可用能力：https://miniapp-sandbox.xiaohongshu.com/minitool/guide/docs/unavailable-capabilities
- 资源加载规则：https://miniapp-sandbox.xiaohongshu.com/minitool/guide/docs/capability-resource-loading
- Storage：https://miniapp-sandbox.xiaohongshu.com/minitool/guide/docs/platform-api-storage
- 窗口信息：https://miniapp-sandbox.xiaohongshu.com/minitool/guide/docs/platform-api-window-info
- 小工具模拟器 npm 指南：https://docs.xiaohongshu.com/doc/39ecf168ce62eed3ffe16f8c32d3a2ad
- 小红书创服（小工具入口）：https://creator.xiaohongshu.com/new/red-app
- B 站帮助中心：https://www.bilibili.com/blackboard/help.html
- B 站开放平台：https://openhome.bilibili.com/

---

# 附录：B 站 Toy（补充调研）

> 来源：https://www.bilibili.com/toy/intro 与《Toy开发者FAQ》（更新至 2026.12.01）

## 是什么

**Toy 是 B 站的网页互动内容发布平台**，支持上传测试、小游戏、工具。
作品本质是一个 H5 包，托管在 `https://www.bilibili.com/toy/<slug>/index.html`，
用户在 B 站 App / 网页内直接玩，不需要跳转。

## 怎么申请发布权限

1. **PC 端创作中心侧边栏**已新增 Toy 入口，符合条件可直接进发布平台
2. 未获资格：在 Toy 官方介绍页点 **「关注官号申请内测」**
   （官方称这是「Toy 权限唯一申请入口」）
3. **不需要事先提交创意等待审核**——进发布页就能发，前提是账号已有 Toy 权限
4. **能力权限**（排行榜、云存档、三连检测、用户信息等）单独申请：
   发布平台 → 点右上头像 → 【创作者设置】→ 申请
   → **每个工作日 14:00 集中处理**

## 硬性要求

| 项 | 要求 |
|---|---|
| 总包体积 | **≤ 50 MB**（更大需在创作者设置单独申请） |
| 入口 `index.html` | **≤ 1 MB**（官方建议把大脚本外置） |
| ZIP 结构 | **根目录必须包含 `index.html`** |
| 访问路径 | 支持自定义 slug |
| 更新 | 无限次修改，但建议攒一起减少审核次数 |
| 测试环境 | 用「链接可见」或「密码可见」+ 小号自测 |
| 外部资源 | **允许**（官方说权限会逐步收敛，建议少依赖） |
| 技术栈 | ThreeJS / Unity / Canvas 2D 均可；Godot 4.x 不推荐 |

## 内容红线

- **绝对禁止 UGC**（聊天室、用户自由输入文字），用 iframe 做聊天室也不行
- 禁止第三方平台登录（QQ / TapTap 等），Toy 内自动登录 B 站账号
- 禁止站外引导与收款（爱发电、微信/支付宝收款码）
- 类型设为「游戏」后，未成年人自动无法游玩
- 必须保留**免交互即可见**的内容

## SDK 能力（需权限账号登录才能看文档）

- **容器状态**：设备类型、可用尺寸、横竖屏、沉浸状态、安全区
- `setContainerMode` 切换横竖屏与沉浸模式（需 B 站 App ≥ 9.9.0）
- 排行榜：5 个榜位、支持周榜、同分先到先赢
- 云存档 / 共享存档（多端同步）
- 三连检测（`toy_getuservideoaction`）、用户昵称头像
- **「添加到桌面」已支持**
- 限流：排行榜与云存档约 **50 QPS**
- 本地存储易被清缓存，重要数据必须走云存档

## 与小红书小工具的对比

| 维度 | B 站 Toy | 小红书小工具 |
|---|---|---|
| 包体积 | 50 MB | 10 MiB |
| 入口文件 | ≤ 1 MB | 未见限制 |
| 外部资源 | 允许（会收敛） | **完全禁止** |
| 内联脚本 | 未禁止 | **禁止** |
| Service Worker | 未提及（无必要） | **明确禁止** |
| 全屏 / 沉浸 | SDK `setContainerMode` | **禁止** |
| 文件选择 | 未明确禁止 | **只允许图片/视频** |
| 添加到桌面 | **支持** | — |
| 音视频导出 | FAQ 有专门条目 | `a[download]` 禁止 |
| 申请门槛 | 需 Toy 权限 | 需开发者认证 |

**结论：Toy 的限制明显更宽松**，我们的应用几乎可以原样上传；
小红书需要去掉 manifest / Service Worker / 文件选择 / 全屏。

## 本项目在 Toy 上的落地

`dist/toy/` 已产出，入口 6.9 KB、总包 40.8 KB，**远低于 1 MB / 50 MB 上限**。

- 外壳 `src/shell.toy.html` 去掉了 manifest 与 apple-touch-icon
- 预留了 Toy SDK 的 `<script>` 挂载位（拿到 SDK 地址后取消注释）
- `app.js` 已做环境探测：检测到 Toy SDK 全局对象时启用
  `setContainerMode` 沉浸模式，并跳过 Service Worker 注册
- **待验证**：Toy SDK 的真实全局对象名（官方文档需权限账号查看，
  当前按 `ToySDK / toySDK / Toy / toy` 多名称探测）

## 补充：申请权限的实际页面流程（2026-12 实测）

Toy 介绍页 `https://www.bilibili.com/toy/intro` 上的「申请发布权限」不是普通链接，
是一个 `<button class="btn">`，点击后弹出 `application-dialog` 对话框。

对话框里给的路径是 **「私信官号说清玩法，通过更快」**：

1. 页面提示 **「✨已关注，点下面的按钮就能直接发私信」**
   —— 需要先关注官号 **哔哩哔哩Toy**
2. 点「去私信」按钮（同样是 JS 触发，没有固定 href）打开私信
3. 官方给了一段**可复制的模板**：

   > 你好，我是 XX 区 UP 主，粉丝 XX 万。
   > 我想做一个「玩法名称」的 Toy，大概玩法是 一句话说清怎么玩，
   > 计划 X 月 配合视频一起发，想申请发布权限。

4. 申请成功后弹窗会显示**微信二维码**：
   - 「微信扫码添加运营，享受 1v1 服务」
   - 「微信扫码加入社群，享受活动激励」

**要点**：模板里要写清 **分区、粉丝量、玩法一句话、配合视频的发布时间**。
官方明确说「说清玩法，通过更快」。

> 这一步必须用**你自己的 B 站账号**操作，我无法代做（涉及登录与私信）。
> 另外 PC 端创作中心侧边栏如果已经有 Toy 入口，说明账号已获权限，可直接发布。

## 实际申请记录（2026-12-12 已完成）

账号：知行学思（UID 4608012，95 粉丝）
状态：**无 Toy 权限**（创作中心侧边栏无 Toy 入口；`/toy/publish/sdk` 会跳回介绍页）

### 双通道都已提交

**① 私信官号**
- 路径：Toy 介绍页 →「申请发布权限」→ 弹窗「去私信」→ `message.bilibili.com/#/whisper/mid1211412540`
- 官号 UID：**1211412540**
- 按自动回复里的官方格式写的三段：①你是谁 ②你的创意 ③是否已有 demo/产物
- ⚠️ B 站限制：**对方回复或关注你之前，最多只能发 1 条私信**

**② 开发者小站发帖（官方主渠道）**
- 小站：https://www.bilibili.com/bubble/home/86
- 资格申请分区：https://www.bilibili.com/bubble/home/86?category_id=797
- 发帖入口：小站右下「发布帖子」→「发布入站申请帖」→ 去发布
- 标题规范（观察所得）：`【资格申请】+ 作品名 —— 一句话说明`
- 本次帖子：https://www.bilibili.com/opus/1280906337465663491

### 其他有价值的链接

| 用途 | 地址 |
|---|---|
| Toy SDK 文档（需权限） | https://www.bilibili.com/toy/publish/sdk |
| Toy 用户协议 | https://www.bilibili.com/toy/publish/agreement |
| Toy 发布常见问题 | https://www.bilibili.com/toy/publish/guide/faq |
| Toy 广场 | https://www.bilibili.com/btoy/square/ |
| Toy 运营白皮书 | https://www.bilibili.com/toy/toy-ops-whitepaper/index.html |
