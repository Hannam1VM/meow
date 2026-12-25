# MEOW v1.2 · Rust 底层 + 原版前端

> 主线版本：`main` 分支即 **v1.2**，后续修复均基于 v1.2 迭代；源码位于 `Rust 测试版/`，原版 Electron 文件保留作参考。
> 只读页面，批量提取，不贴链接、不填写、不提交、不绕过风控。

## 下载（v1.2 · PC 端与移动端分开）

GitHub Release：<https://github.com/Hannam1VM/meow/releases>
每个 Release 只保留必要文件，GitHub 会自动显示每个资产的 `sha256` 摘要，便于校验。

| 端 | Release | 资产 | 说明 |
|---|---|---|---|
| PC 端 | [v1.2-pc](https://github.com/Hannam1VM/meow/releases/tag/v1.2-pc) | `meow-v1.2-windows-x86_64.zip` | 解压后运行 `MEOW-Beta.exe`（含 `meow-daemon.exe`、`meow_ffi.dll`、`WebView2Loader.dll`、README） |
| 移动端 | [v1.2-mobile](https://github.com/Hannam1VM/meow/releases/tag/v1.2-mobile) | `meow-v1.2-android-arm64.apk` | Android 7.0+ 独立版，v2 签名；已安装旧版需先卸载再安装 |
| 说明 | 两个 Release 均附 | `README.md` | 本说明文件 |

> macOS / iOS / Linux 包待对应平台构建环境就绪后，按同一命名规则补充到 `v1.2-pc` / `v1.2-mobile`。

## 一句话概览

把 Electron 28 + Playwright + Node 的捆绑运行时（~211MB 安装占用）替换为
**Rust 守护进程 + 系统 WebView2/wry 壳 + 内嵌原版 Web 前端 + 可选 Python 字体解密**：
底层调度、CDP、7/6 延宕模型、存储与 IPC 由 Rust 实现；反检测史莱姆、像素猫、玫瑰图、Markdown/KaTeX 阅读器与全部审美资产沿用原版 Py/JS/CSS，实现三维度 ≥ 98% 拟合。

## 已实测（本机 Windows x64）

| 指标 | v1.1.4-alpha 原版 | Rust Beta | 变化 |
|---|---|---|---|
| 桌面外壳 | 176MB `MEOW.exe` + Electron 运行时 | **4.5MB** `MEOW-Beta.exe` + 157KB `WebView2Loader.dll` | ↓ 38× |
| 守护进程 | 随 Electron 主进程 | **1.3MB** `meow-daemon.exe` | — |
| 安装后实际占用 | ~211MB | **~6MB**（复用系统 WebView2 Runtime） | ↓ 35× |
| 审美资产 | 127 个 UI 文件 | **127/127 逐字节 SHA-256 一致** | 100% |
| 相似度验收 | 基线 | 审美 **100.00%** / UI **98.48%** / 架构 **100.00%**（视觉子项 **98.10%**） | ✅ 全部 ≥98% |
| 功能回归 | 基线 | **14/14 PASS**（窗口按钮 / 登录态 / MD / 卸载更新） | ✅ 100% |
| Cargo 测试 | — | **34 / 34 PASS** | — |
| IPC 覆盖 | 61 preload 方法+事件 / 55 ipcMain 通道 | **55/55 方法 + 6/6 事件 + 55/55 通道** | 100% |
| exe 图标 | `app.ico`（7 尺寸） | **7/7 图标资源逐字节一致**（windres 内嵌） | 100% |

## 架构模式

```
┌─────────────────────────────────────────────────────────────────┐
│ meow-shell (Rust + wry/WebView2)                                │
│  ├─ 内嵌原版 ui/（127 文件，字节一致）经 /ui/ HTTP 加载          │
│  └─ shim.js：window.api 55 方法 / 6 事件 / 旧版 localStorage 迁移 │
├─────────────────────────────────────────────────────────────────┤
│ meow-daemon (Rust，~1.15MB)：HTTP/JSON + SSE + /ui/ 静态服务     │
│  条款闸门 · 7/6 延宕注入 · 存储策略 · 八语 · 分类 · 字体解密桥接  │
├─────────────────────────────────────────────────────────────────┤
│ meow-cdp (Rust)：系统 Edge/Chrome/Chromium + CDP + page_lib.js   │
└─────────────────────────────────────────────────────────────────┘
```

- **半 Rust 半 Python/JS**：Rust 负责底层调用与进程/窗口/CDP/延宕；原版 JS 负责史莱姆反检测面板、像素猫与玫瑰动画、MD/KaTeX 阅读与 i18n；`resources/decipher/decipher.py` 作为可选 Python 字体解密器由 Rust 调用，并以 `fonts/*.map.json` 缓存兜底。
- **不捆绑 Electron/Chromium/Node**：桌面使用系统 WebView2（macOS/Linux 为系统 WebKit），浏览器接管复用用户已安装的 Edge。

## 平台支持

| 平台 | 运行方式 | 状态 |
|---|---|---|
| Windows x64 | `MEOW-Beta.exe`（系统 WebView2） | ✅ 已编译并完成 98% 实机对比 |
| macOS arm64/x64 | `meow-shell` 使用系统 WKWebView + `meow-daemon`，`.app`/`.dmg`/Homebrew | 🟡 工程与脚本已补齐，需 Mac 或 CI 构建 |
| Linux x64 | `meow-shell` 使用系统 WebKitGTK + `meow-daemon`，`.deb` | 🟡 Docker 容器已就绪，Linux 核心库 `cargo check` 通过；GUI 全量构建需 `rust>=1.92` 镜像 |
| HarmonyOS | `meow-ohos` (ohos-rs/napi-ohos) + ArkTS 客户端 | ⬜ 需 DevEco NDK |
| iOS | 原版 UI + `WKWebView` 原生注入 + `meow-ffi`（**无 CDP，独立运行**） | 🟡 业务层与资源已补齐，需 Mac + Xcode 签名出 IPA |
| Android | 原版 UI + `WebView` 原生注入 + `libmeow_ffi.so`（**无 CDP，独立运行**） | ✅ **已实编产出** `dist/android/MeowBeta-release.apk`（9.3MB，v2 签名，三 ABI，UI 127/127 逐字节一致）与 `MeowBeta-debug.apk` |

> **macOS 不能在 Docker 容器中运行**：Apple EULA 禁止在非 Apple 硬件上运行 macOS，容器也无 macOS 内核与 Xcode 签名环境。
> 因此本机 Docker 负责 Linux + Android；macOS / iOS 使用 Mac 本机或 GitHub Actions `macos-14` runner（见 `.github/workflows/build.yml`）。

**手机独立版不需要 CDP、Edge 或桌面守护进程**：使用系统 `WebView` / `WKWebView` 直接打开学习通网页，
注入与原版逐字节一致的 `page_lib.js`，由 `evaluateJavascript` 完成扫码登录、课程发现与题目搜罗；
Rust `meow-ffi` 负责题目→Markdown、32 键 MD 阅读器、i18n、条款与分类，`window.api` 55/55、
UI 127/127 逐字节一致。另保留局域网配对守护进程与内置 Web 控制台（`http://<电脑IP>:17800/`）作为可选遥控方式。
验收命令：`python scripts/mobile-compat-check.py`（UI / API / MD / WebView 全项检查）。

## 目录结构

```
Rust 测试版/
├── Cargo.toml                  # Workspace + 体积优先 release profile
├── ui/                         # 原版前端 127 文件逐字节副本（审美/UI 基线，内嵌二进制）
├── crates/
│   ├── meow-shell/             # wry/WebView2 桌面壳 + shim.js + api.rs（原版 preload 兼容层）
│   ├── meow-core/              # 配置/八语/7-6 延宕模型/侦测/条款/存储/分类/协议
│   ├── meow-cdp/               # 系统浏览器启动 + 轻量 CDP WebSocket + 提取引擎 + Python 字体解密桥接
│   ├── meow-daemon/            # 全量 IPC 的 HTTP/SSE 服务 + /ui/ 静态服务 + 移动端 Web 控制台
│   ├── meow-desktop/           # 跨端核心 GUI 组件参考实现
│   ├── meow-ffi/               # C ABI：Swift / Kotlin 原生桥接
│   └── meow-ohos/              # ohos-rs / napi-ohos：ArkTS 原生桥接
├── platforms/{ios,android,harmonyos}/  # 三大移动/鸿蒙客户端壳
├── installer/                  # NSIS / deb / Homebrew 精简打包
├── docker/                     # Linux / Android 容器化构建环境（Dockerfile + compose）
├── .github/workflows/build.yml # Windows / macOS / Linux / Android / iOS 多平台 CI 矩阵
├── scripts/                    # 构建、采集与相似度验收脚本
├── dist/windows-x64/           # 已编译 Windows Beta 成品
└── docs/                       # 相似度报告 / 功能对照 / 平台架构 / 体积对比 / 构建说明
```

## 快速开始（Windows）

```bat
cd "Rust 测试版"
dist\windows-x64\MEOW-Beta.exe
```

首次启动显示用户条款 v1.1（先滚动读完 → 勾选 → 签名），主进程二次校验；
之后点击「启动 Edge」调用系统浏览器并自动迁移旧版 `.cx-auth.json` 与 Electron `localStorage` 布局设置。
桌面 GUI 会自动在 `127.0.0.1:17800` 启动守护进程，控制台输出移动端配对码。

## 多系统打包（Docker + CI）

```bash
# Docker 容器：Linux 桌面 + .deb、Android NDK 交叉编译 .so
bash scripts/build-docker.sh linux
bash scripts/build-docker.sh android
# 或统一入口
bash scripts/build-matrix.sh all-container

# Mac 本机（或 GitHub Actions macos-14）：
bash scripts/build-macos.sh     # MEOW-Beta.app / .dmg / Homebrew tarball
MEOW_DEVELOPMENT_TEAM=XXXXXXXXXX bash scripts/build-ios.sh  # XCFramework / IPA

# Android APK（需 cargo-ndk 产出的 jniLibs）：
cd platforms/android && gradle assembleDebug
```

GitHub Actions 矩阵见 `.github/workflows/build.yml`：Windows / macOS / Linux / Android / iOS 一次触发并行产出 Artifact。

### Windows 中枢：打包 → 上传测试 → 兼容性检查 → 最终安装包

```bash
bash scripts/release-pipeline.sh   # Windows 构建 + 汇总各系统产物 + 清单/下载页 + 兼容检查
python scripts/publish-release.py serve --host <本机IP> --port 18080  # 供 macOS/iOS/Linux 下载测试
python scripts/publish-release.py github --repo <owner>/<repo>        # 上传 GitHub Releases
python scripts/compat-check.py --daemon http://<电脑IP>:17800         # 在测试机上执行
```

发布目录 `releases/v1.2/` 含 `index.html` 下载页、`manifest.json`、`SHA256SUMS.txt` 与各平台安装包；
GitHub Release 仅上传命名清晰的单一平台包与 `README.md`，避免零散文件混杂。
详细说明见 [平台支持与架构](docs/平台支持与架构.md)。

移动端接入：确保手机与电脑同一局域网（或 Tailscale），
手机浏览器打开 `http://<电脑IP>:17800/`，输入配对码即可使用；
或用 `platforms/` 下的原生客户端工程。

## 相似度验收

```bash
python scripts/capture-compare.py --wait 6.0
python scripts/parity-check.py --orig-shot docs/compare/orig.png --beta-shot docs/compare/beta.png --json docs/compare/parity-result.json
```

结果见 [相似度对比报告](docs/相似度对比报告.md)：审美资产 **100.00%**、UI **98.48%**（视觉 **98.10%**）、架构模式 **100.00%**，三维度全部 ≥ 98%。

实机功能回归（真实点击原版按钮 + Win32 窗口状态 + 更新/卸载链路）：

```bash
python scripts/functional-verify.py --wait 3.0
# 14/14 PASS
```

### 2026-12-25 修复（启动全屏 · 静默后台 · 扫码登录）

- **启动即铺满屏幕**：`WindowBuilder::with_maximized(true)` + `with_visible(true)`，首帧即最大化（`IsZoomed=True`），无中间小窗；`shim.js` 同步 `#winMax` 初态（`data-maxed=1`，提示「还原」），点击一次即按还原语义切换；原版 127 个 UI 文件保持逐字节一致。
- **后台静默**：release 版以 Windows GUI 子系统启动（PE subsystem=2，无黑色控制台窗），守护进程在 `MEOW-Beta.exe` 进程内后台线程运行（`127.0.0.1:17800`）；无头 Edge 也不抢焦点，界面观感不受影响。
- **扫码登录修复（抓不到二维码 / 误报已登录）**：
  - `check_status` 只认页面内**真实文档**（`location.href` / `readyState` / 正文长度 / 真实 DOM），不再用 `/json/list` 尚未提交导航的乐观 URL；`i.chaoxing.com → passport2` 约 8 秒跳转过渡期的 `about:blank` 与历史 Cookie 不再被误判为「已登录」，扫码面板不会提前弹「扫码成功」并终止取码。
  - `qr_login_fetch`：所有 CDP 调用带超时（15s/9s/…），页面跳转销毁上下文不再挂死状态锁；优先复用已有/自建登录标签（多个时挑已渲染 `#quickCode` 的），自建标签仅后台打开且在面板关闭时精确回收（`closed=true`），绝不关闭用户自己的标签。
  - 取图链路：等图片解码 → `fetch` 3 次重试 → 同源 `canvas` 兜底；返回与图像一致的最终 `src/uuid`，换码不错位；刷新仅调用页面自带 `refrushEwm()`。
  - 实测（真实 `MEOW-Beta.exe` + CDP 驱动）：冷启 Edge → 点「扫码登录」**3.3s** 出码（`naturalWidth=270`）；Edge 已运行 **1.8s** 复用出码；12 秒轮询保持「二维码已就绪」且 `loggedIn=true` 次数为 **0**；连点换码 3 次 **0.45–0.79s** 均成功且 uuid 各不相同；面板关闭后自建标签被回收。
  - 回归：`cargo +stable-x86_64-pc-windows-gnu test --workspace` **34/34 PASS**；`python scripts/functional-verify.py` **14/14 PASS**；移动端资源同步 `mismatches=0`；`releases/v1.1.4-beta` 与 `dist/MEOW-v1.1.4-beta-release-bundle.zip` 已刷新。

### 2026-12-25 修复（题目提取 / 目录扫描：跨 iframe 出题 · 正确 enc · 自动等待）

- **问题根因**：`scan-catalog` / `scan-knowledge` / `scan-homework-exams` / `list-pages` / `discover-courses` / `plan-extraction` / `extract` 在 Rust Beta 中仍是占位实现（只扫主文档、只取顶层页面），而学习通章节页的题目实际藏在多层 iframe 内（`studentstudy → knowledge/cards → ananas/modules/work → selectWorkQuestionYiPiYue`），课程主页目录 iframe 的 `enc` 也不是 URL 上的 `stuenc` → 表现为「题目不能正常使用」。
- **Port 原版核心逻辑**：
  - `crates/meow-cdp/src/frames.rs`：`FrameHub` 用 `Page.getFrameTree` + `Page.createIsolatedWorld` 在所有 frame 求值并注入 `page_lib.js`；`collectAllFrames` 合并各 frame 题目/答案；`huntTabsForQuestions` 按 `章节测验 > 单元小结 > 随堂练习 > 作业 > 考试 > 例题 > 活动 > 题库 > 答案` 优先级自动切换含题 tab；字体反混淆（缓存 map + 在线字体 Python 解密打分，并收紧乱码判定避免正常生僻字误触发）。
  - `crates/meow-cdp/src/scan.rs`：`discover-courses`（`i.chaoxing.com/base` 递归文件夹发现课程）、`plan-extraction`（逐课程后台标签导航并汇总章节/作业/考试）、`scan-catalog` / `scan-knowledge` / `scan-homework-exams`、`list-pages`。新版 `mooc2-ans/mycourse/stu` 页兼容：`章节` 导航改为 `a[data-url*=studentcourse]`，目录 `enc` 从目录 iframe 内联脚本 `var enc = "..."` 读取（原 `window.toOld` 在新版页面已非全局函数，旧逻辑会拿到失效 enc →「enc校验失败」）；作业/考试导航点击与 iframe 读取带轮询等待。
  - `crates/meow-cdp/src/extract.rs`：`extract_one_tab` 为每条链接开**独立后台标签页**抓取（不抢焦点、不污染用户当前页，完成即关），跨 frame 汇总；`waitMs` 软等待 + 仅当页面存在作业/考试类 iframe 时延长硬等待（≤13s），解决嵌套题目加载慢导致 0 题；章节页无直接题目时兜底切含题 tab。
  - `crates/meow-daemon/src/lib.rs`：全部命令改为短锁取端口/配置/停止信号后释放锁执行，扫描/提取期间不阻塞 `status` 轮询与统一停止。
  - `crates/meow-cdp/src/client.rs`：新增指定 frame `executionContextId` 求值；收到 `Page.javascriptDialogOpening` 自动 `Page.handleJavaScriptDialog(accept:true)`（对应原版 `silenceDialogs`）。
- **实机验证（新 `MEOW-Beta.exe` + 真实已登录 Edge）**：
  - `discover-courses` 4.5s 返回真实课程列表；`plan-extraction` 对《操作系统原理与分析》返回 **71** 项（58 章节测试 / 12 作业 / 1 考试），对《思想道德与法治》返回 20 项章节；
  - `extract`：章节页测验 **4/4 题**、知识点章节嵌入测验 **3/3 题**、作业 **25/25 题**、半期考试 **60/60 题**，均含正确答案与解析，Markdown 正常；纯视频/文档章节返回 0 题属正常（页面无题）；
  - 实机 `scan-catalog` 58 项、`scan-knowledge` 48 项、`scan-homework-exams` 12 作业 + 1 考试（另跳过 1 份待批阅）；`list-pages` 正常列出页面。
  - 回归：`cargo test --workspace` **34/34 PASS**；`functional-verify.py` **14/14 PASS**（无已登录学习通标签的干净环境）；`sync-mobile-assets.py mismatches=0`；`releases/v1.1.4-beta` 与 `dist/MEOW-v1.1.4-beta-release-bundle.zip` 已刷新，`dist/windows-x64/` 已同步新版三件套。

### 2026-12-25 多平台同步、v1.2 合入 main 与分端发布

- **主线合并**：`rust-beta` 已并入 `main` 作为 **v1.2**（tag `v1.2`），后续所有修复都在 v1.2 上迭代；本地仍保留 `.github/workflows/build.yml` 原始模板待 workflow 授权后启用云端 CI。
- **移动端资产同步**：`sync-mobile-assets.py` 通过后，`ui/` 127 文件、50 个 MD 文档与图片、`shim.js`、`page_lib.js` 在 Android / iOS 资源目录与桌面版逐字节一致（`mismatches=0`）。
- **分端发布（v1.2 干净资产）**：`scripts/make-release.py --split` 与 `scripts/publish-release.py clean` 按 PC 端与移动端生成独立清单、下载页、校验和，并只上传命名清晰的平台包 + `README.md`：
  - PC 端：<https://github.com/Hannam1VM/meow/releases/tag/v1.2-pc> → `meow-v1.2-windows-x86_64.zip`
  - 移动端：<https://github.com/Hannam1VM/meow/releases/tag/v1.2-mobile> → `meow-v1.2-android-arm64.apk`
- **本次实编产物**：Windows x64 三件套 + WebView2Loader（修复版）；Android `MeowBeta-release.apk` 与 `MeowBeta-debug.apk`（重建并 v2 签名，含最新移动端资产与 Rust 核心）。Android 测试签名证书已更新，若手机已安装旧版请先卸载再安装。
- **其余平台**：macOS / iOS 需 Apple 硬件与 Xcode（见 `.github/workflows/build.yml` 的 `macos-14` job），Linux 需 Docker 或 Ubuntu Runner；当前 GitHub OAuth 令牌缺少 `workflow` scope，云端 CI 触发需先执行 `gh auth refresh -s workflow` 后推送工作流文件并运行 `gh workflow run build.yml --ref main`。

## 卸载、下载与更新逻辑

- **卸载**：设置 → 卸载，与原版一致；`openAppDir` / `openBin` 打开程序与结果目录，`clearAppData` 清除登录态与设置（**不删除提取结果**），`openUninstaller` 在 NSIS 安装版启动「Uninstall MEOW.exe」，绿色版返回 `PORTABLE` 并提示删除软件目录即可。
- **下载**：首次弹窗与「环境与部署」中的「下载 Python」/「打开 Edge 下载页」通过 `open-external` 调用系统默认浏览器打开官方下载页；更新包由原生文件对话框选择（`.zip` / `.tar.gz` / `.gz`）。
- **更新**：`update-info` 列出 `updates/` 中的更新包与当前版本；`apply-update` 用系统 `tar` 解压并覆盖程序目录（拒绝符号链接，保留用户数据），随后 `restart-app` 重启。
- **图标**：`crates/*/build.rs` 通过 `windres` 把原版 `ui/app.ico` 的 7 个尺寸逐字节嵌入 exe 资源；NSIS 安装/卸载程序与桌面快捷方式也使用同一图标。

## 文档

- [相似度对比报告](docs/相似度对比报告.md) ⭐ 98% 验收依据
- [功能保留对照表](docs/功能保留对照表.md)
- [平台支持与架构](docs/平台支持与架构.md)
- [体积对比与优化](docs/体积对比与优化.md)
- [Beta 构建与使用说明](docs/Beta-构建与使用说明.md)
- **Android 桥接修复（v1.2 同版本修订）**：`MeowIpcBridge.call()` 补 `@JavascriptInterface` 注解，修复 Android WebView 不暴露 `window.AndroidMeow.call`、条款签字报「Android 桥接尚未就绪」的问题；重编并重签 `meow-v1.2-android-arm64.apk`。

### 2026-12-25 v1.2 移动端重构（竖版/横屏双 UI · 图标 · 条款持久化 · 随包 Python 环境）

> 仅增量补充，保留上文全部历史内容；后续修复继续基于 v1.2。

- **独立移动端 UI（不再把桌面多栏挤进手机）**：`platforms/android/src/main/assets/mobile-ui/` 新增独立页面（`index.html` / `mobile.css` / `mobile.js` / `app.png`）。按 `mobile-ui-design` 轻量 iOS 风落 Design Tokens（绿色主色、16px 圆角、8dp 网格、48dp 触控、按压/禁用/选中/空态/加载态齐全）；**竖版**为顶栏 + 滚动内容 + 4 Tab 底部栏，**横屏**为左侧图标导航栏 + 42%/58% 双栏内容；条款签字与文档阅读改为适配手机的底部抽屉。横竖屏切换通过 `configChanges` 保持 WebView 不重建。
- **应用图标**：补齐 `mipmap-mdpi` ~ `xxxhdpi` 五档启动器图标及 Android 8+ 自适应图标（`ic_launcher.xml` + 前景图 + `meow_icon_bg`），`AndroidManifest.xml` 绑定 `android:icon` / `android:roundIcon`，应用名统一为 `MEOW`。
- **用户条款不再反复弹出**：根因是 Rust `user_data_dir()` 在 Android 上依赖不可靠的 `HOME`，且 `MeowIpcBridge` 把 Rust 的 `ok=false` 伪装成 `ok=true`。修复：`crates/meow-core/src/platform.rs` 新增 `set_user_data_dir`；`crates/meow-ffi` 新增 `meow_init_ext(lang, data_dir)`、`terms::status_response` / `sign_response`；`MeowIpcBridge` 透传 Rust 真实响应并把条款日志固定到应用私有目录 `files/meow/meow-terms-signatures.jsonl`；`mobile.js` 以原生签署状态为准，成功写入本机标记后才关闭弹窗。
- **Python 环境随安装包一并布置**：通过 Chaquopy 17.2 把 **CPython 3.13 + numpy 2.6.0rc1 + fontTools** 直接内置进 APK，并随包携带 `decipher.py`、`ref_bits.npy`、`ref_chars.json`、纯 numpy/fontTools 轮廓解密器 `mobile_decipher.py` 与 6 份已校准缓存字体映射；首次启动由 `MeowPython.setup()` 在后台自动释放到 `files/meow/python/decipher/` 并校验依赖、通过 `meow_env_report` 上报给 Rust `env-info`，全程无需用户手动安装 Python 或 pip。受限网络下 Pillow 的 Android wheel 源不可达，移动端改为纯 `numpy + fontTools` 字形轮廓方案（缓存映射精确命中，未知字体走轮廓最近邻）；桌面端仍保留原 Pillow 精确解密。
- **Rust 核心同步增强**：`meow-ffi` 新增 `env-info`、`font-decode`、`meow_env_report`；`meow-core` 支持宿主私有数据目录覆盖与规范条款 IPC 响应；JNI 补 `meow_init_ext` / `meow_env_report` 导出。
- **回归与产物**：`cargo test -p meow-core -p meow-ffi` 25/25 PASS；`scripts/mobile-compat-check.py` 全项通过（55/55 API、32/32 文档键、7/7 JS 语法、竖版/横屏/图标/条款/Python 环境 16 项）；`scripts/sync-mobile-assets.py mismatches=0`；竖版 390×844 与横屏 844×390 实渲染截图验收通过。新签名 APK `meow-v1.2-android-arm64.apk`（46MB，arm64-v8a，v2 签名，证书 SHA-256 `98f773f5…`）sha256 `20dc9340e2485e955b3ea666262861a3adc7b9c1b4b88aaec57c59e4b7992cfb`，已覆盖上传至 `v1.2-mobile`。与上一版签名证书相同，可直接覆盖安装。

### 2026-12-25 v1.2 移动端补强（WebView 主线程 · 反检测史莱姆 · 说明文档 MD 阅读器）

> 仅增量补充，保留上文全部历史内容；基于真机反馈修复。

- **扫码登录线程错误修复**：`@JavascriptInterface` 的 `call()` 运行在 `JavaBridge` 线程，原先直接调用 `MeowPageRuntime` 的 WebView 方法会触发 `A WebView method was called on thread 'JavaBridge'`。现 `MeowIpcBridge.call()` 将全部分发 `handler.post` 到主线程，`MeowPageRuntime` 增加 `onUi()` 兜底，登录 / 扫描 / 提取 / 页面求值全部回到主线程执行。
- **反检测史莱姆回归**：移动端新增第 5 个 Tab「侦测」，同源复用原版 `rose-chart.js`（WebGL 活体史莱姆 + 2D 降级）、`delay-model.js`、`markov-temporal.js`、`anti-script-detector.js`、`panel.js` 与对应 CSS / i18n；8 参数玫瑰图、5 组预设、判定读数与参数语义手册完整可用，首页新增「反检测史莱姆」快捷入口。
- **说明文档 / MD 阅读器回归**：首页「说明文档」与「我的」文档入口打开全屏 MD 阅读器（`#readerMask`），接入原版 `md-view.js` 渲染标题 / 表格 / 代码块 / 引用 / 图片，内置 32 篇离线文档目录与关键词搜索；`MeowAssets.ensure` 补 `README.md` 根级副本，修复 `readme` 文档键；条款正文也改为 Markdown 渲染。
- **回归**：`scripts/mobile-compat-check.py` 全项通过（新增主线程、史莱姆面板、MD 阅读器、5 Tab、readme 资源 5 项），浏览器竖版 390×844 与横屏 844×390 实渲染验收通过。

### 2026-12-25 v1.2 移动端补强（32 篇文档全量恢复 · 账密 / 验证码登录）

> 仅增量补充，保留上文全部历史内容；基于真机反馈修复。

- **说明文档全部缺失修复**：根因是 Android `MeowAssets.ensure` 把 `assets/docs`（其下已是 `README.md` + `docs/*.md` 的桌面根目录布局）又多套了一层 `docs/` 释放，导致 `MOBILE_DOC_MAP` 的 32 个相对路径除 README 外全部落空；而且资源版本标记 `meow-assets-v1.2-1` 未随上次改动升级，已安装用户不会重新释放。现改为 `copyTree(ctx, "docs", root)` 并把标记升为 `meow-assets-v1.2-3`，升级覆盖安装即自动重新释放；兼容检查新增 `doc_assets_resolved` 逐项校验 32 个映射路径在内置资源中真实存在。
- **账密 / 短信验证码登录（不再依赖扫码）**：首页「登录学习通」弹出三模式登录面板（账号密码 / 短信验证码 / 扫码）。账密模式可勾选「记住本机账密」（仅写入应用私有目录 `files/meow/meow-login.json`，不上传），下次自动回填并一键登录；点击后把学习通真实登录 WebView 置顶显示（`MainActivity` 登录层 + `MeowPageRuntime.login`），自动同意协议、预填账密、提交表单，遇到图形/滑块验证可直接在该页完成。验证码模式打开 `/mlogin?loginType=2`，可直接输入手机号、获取短信验证码并完成滑块。检测到 `UID` / `p_auth_token` 等登录 Cookie 且离开登录页后自动收起登录层并刷新登录态、发现课程。
- **回归**：`scripts/mobile-compat-check.py` 全项通过（新增 `doc_assets_resolved` / `credential_login`），浏览器竖版 390×844 登录面板交互验收通过。

### 2026-12-25 v1.2 移动端稳定性加固（启动崩溃兜底 · 独立登录 WebView · 崩溃日志落盘）

> 仅增量补充，保留上文全部历史内容；基于真机「打不开闪退」反馈修复。

- **消除 View 迁移风险**：登录页改用独立 `loginWeb`（`MeowPageRuntime`），不再把运行中的 `page.web` 在父容器之间搬进搬出；`MainActivity` 一次性组装 `root`（uiWeb + 进度层 + 登录层）再 `setContentView`，不再先 `setContentView(box)` 后迁移。
- **启动全链路兜底**：`MeowAssets.copyTree` 单文件异常不再中断整体释放，版本标记 `meow-assets-v1.2-4` 仅在关键文档齐全后写入；`MeowBridge.init`、`MeowPython.setup`、`MeowIpcBridge.dispatch` 全部改为捕获 `Throwable`（含 native `Error`），避免后台线程未捕获异常直接终止进程。
- **崩溃日志自动落盘与诊断页**：新增 `MeowCrashGuard`，所有线程未捕获异常把完整堆栈写入 `files/meow/meow-crash.log` 与文档目录副本；若 10 分钟内发生过崩溃，下次启动显示诊断页并可一键复制日志、清除后继续启动，不再「一闪就没、无从排查」。
- **回归**：`scripts/mobile-compat-check.py` 全项通过（新增 `crash_guard`、`isolated_login_webview` 两项）。

### 2026-12-25 v1.2 账密登录防抽搐修复（单次注入 · 单例轮询 · 验证让位）

> 仅增量补充，保留上文全部历史内容；基于真机「打开账密登录一直抽搐、不能用」反馈修复。

- **根因**：`MeowPageRuntime.loginWeb` 每次 `onPageFinished` 都重新调度 `onLoginPageReady()`，无条件预填账密并延迟自动提交 `loginByPhoneAndPwd()`；一旦密码有误、触发滑块/图形验证或登录页自身重定向，就形成「重载 → 自动提交 → 报错/验证 → 再重载」的无限循环；同时每次页面就绪都新起一条 1.2s 的 `pollLogin()` 轮询链，多条链叠加进一步拖垮界面。
- **修复**：
  - `MeowPageRuntime`：登录页注入改为**按 URL 幂等**（同一 URL 只填表一次），`onPageFinished` 取消上一次未执行的注入回调；`loginReadyTask` / `loginPollTask` / `loginTimeoutTask` / `loginSubmitTask` 统一由 `cancelLoginTasks()` 管理，`pollLogin()` 改为**单例轮询**，登录态结束或切换时全部清理。
  - 自动提交严格**只尝试一次**（`autoSubmitAttempted`），提交前先检查验证码 / 滑块 / 报错元素，命中即停手并提示「已填入账密 · 请完成页面验证后点登录」；登录页重载达到 4 次自动停止填入并提示手动登录，顶部栏通过 `LoginHost.onLoginHint` 实时反馈状态。
  - `login()` 增加防重入（登录已在进行则复用当前等待，不重复 `loadUrl` / `addView`）；`MeowIpcBridge` 的 `login-open` 增加 `page.isLoginActive()` 守卫；`mobile.js` 的 `submitLogin()` 增加 `loginSubmitting` 防连点。
- **回归**：`scripts/mobile-compat-check.py` 全项通过（新增 `login_no_twitch` 检查）；Gradle `assembleRelease` 编译通过；`apksigner verify` 通过，证书 SHA-256 `98f773f5…` 与上一版一致，可直接覆盖安装。新包 `dist/v1.2/meow-v1.2-android-arm64.apk`（47,609,256 bytes）sha256 `93609061d58e936f59fa0b999f937d786a175da19dc91dd8bab1c71943a57d12`。

### 2026-12-25 v1.2 通用动态解码 · 题型识别 · 自适应文档加载（真机反馈）

> 仅增量补充，保留上文全部历史内容；基于真机「题目乱码仍识别不了、文档内引用路径是电脑的、登录仍有问题」反馈修复。

- **通用动态字体解码（PC / 移动端统一，不再套用别人的固定缓存表）**：每个人的学习通加密字体映射随机，旧版 `decipher_result` 先按覆盖率挑缓存 `map.json`，即使缓存来自别人的字体也会因「覆盖率高、看似通顺」被误判为成功（如「以关哪种展无方人最出利者者户验证志程中的漏洞？」）。现统一 PC 与移动端为同一套纯 `numpy + fontTools` 轮廓栅格化最近邻解密器（`assets/optional/decipher/decipher.py` 与 `platforms/android/src/main/assets/python/decipher/mobile_decipher.py` 同源），用 6 份真实加密字体 + 校准映射网格搜索标定参数 `scale=0.078 / center=400`（旧值 `0.095 / 380` 仅 41% 准确，标定后 6 份字体 267 个字形 **100% 准确**）；动态结果压倒性优先，缓存仅在字体无法解析时兜底，且只回写动态解密得到的映射。PC 端随包附带 `decipher/decipher.py`、`ref_chars.json`、`ref_bits.npy`，不再依赖本机原版工程目录；移动端 `mobile_runtime.js` 新增 `fontB64s()` 扫描当前页与同源 iframe 的 `@font-face`，`MeowPageRuntime` 后台线程调用内置 Python 动态解密后就地改写采集结果，`@font-face` 抓取也不再限于 `cxsecret`。
- **题型分类与选项兜底**：`assets/embedded/page_lib.js` 新增 `typeFromText()`，DOM 缺 `typename` 时从题干 `【单选题】/【多选题】/【判断题】/【不定项选择题】` 等标记补齐 `typename` 与 `type`（不再把带【单选题】的题目归为「填空/简答」）；`optionsOf()` 增加按行解析 `A./B./C./D.` 选项兜底，并避免题干与选项重复拼接。
- **自适应文档加载模块**：新增 `ui/doc-loader.js`（PC / Android / iOS 共用，128 个 UI 文件逐字节一致），`ui/md-view.js` 渲染前统一调用 `prepareMarkdown()`：`.md` 内链按 32 键文档映射转换为阅读器跳转（`data-doc`），图片与资源按平台解析（移动端 `file:///android_asset/docs/docs/...`，PC 端保留内联 data URI 或本地服务路径），修复移动端点击文档内链报 `file:///android_asset/mobile-ui/13-… ERR_FILE_NOT_FOUND`。
- **移动端登录态与稳定性**：登录态改为以 Android `CookieManager` 多域并集为准（`UID` / `p_auth_token` / `cx_p_token`），不再因 WebView 停在 `about:blank` 或跨域导致 `document.cookie` 为空而误报未登录；提取单条结果增加异常隔离，避免单个页面异常中断整批任务。
- **回归与产物**：`cargo test -p meow-core -p meow-ffi` 25/25 PASS；`scripts/mobile-compat-check.py` 全项通过（新增 `font_dynamic_decipher`、`doc_loader_adaptive`、`question_type_fallback`），`scripts/compat-check.py` 与 Node 模拟移动端文档渲染通过；PC 端 `meow-daemon.exe` / `MEOW-Beta.exe` / `meow_ffi.dll` 重编并随包附带通用解密器；Android APK 47,630,993 bytes，sha256 `c54c6782177d080290bc1935b1490986cf2c0f1ae90fef1d84eb613c9fab5dfa`，同证书 `98f773f5…` 可直接覆盖安装。

### 2026-12-25 v1.2 偶发红块/黑底撕裂与抖动排查：Android 虚拟手机环境 + WebView 合成加固

> 仅增量补充，保留上文全部历史内容；基于真机「偶尔会出现红块/黑底画面、手机抖动很奇怪」反馈排查。

- **可复现的 Android 虚拟环境（`scripts/docker-android.sh`）**：Docker Hub 大镜像 `budtmo/docker-android:emulator_13.0` 在部分网络下被 CDN 重置/限速，改用本机 WSL2 Ubuntu 24.04 的 `/dev/kvm` + Google Android SDK 官方源安装 Android 13 x86_64(Google Play) 系统镜像，并把已装好依赖的 Ubuntu 根文件系统导入为本地 Docker 基础镜像 `meow/ubuntu-base:24.04`，全流程不依赖 Docker Hub。容器以 `--network host --device /dev/kvm` 运行，对外提供 ADB `5554/5555` 与浏览器实时画面 `http://127.0.0.1:6080`。支持两种 GPU 模式：
  - `MEOW_GPU=swiftshader_indirect`（默认）：复现 GPU 合成层压力、掉帧与 ANR 类问题；
  - `MEOW_GPU=off`：稳定功能回归模式，实测 0 ANR。
  - 常用命令：`bash scripts/docker-android.sh vm-start|docker-build|docker-start|install <APK>|probe|logs|repro|screenshot|stop`。正式发布包为 `arm64-v8a` 单 ABI，虚拟环境 x86_64 验证使用临时签名调试包，不改正式 ABI 配置。
- **复现与日志证据**：连续抓帧显示首页/登录 WebView 均为 `pure_red=0.000%`，无红块撕裂；但软件 GPU 模式下 ANR 堆栈显示主线程阻塞在 `HardwareRenderer.syncAndDrawFrame`，RenderThread 卡在 `libEGL.so eglSwapBuffersWithDamageKHR → egl_display_t::getObject` 互斥锁，伴随 `eglCreateContext` 频繁创建、`Choreographer: Skipped 590 frames`、`OpenGLRenderer: Davey! duration=10098ms`。这与偶发画面撕裂/抖动属同一类 GPU 合成资源争用；`MEOW_GPU=off` 下同一路径 0 ANR、连续 12 帧 `red=0.000% / diff=0.00`。
- **WebView 合成加固**：`MeowPageRuntime` 改用 Activity Context 构造 `web` 与 `loginWeb`（避免 `applicationContext` 下窗口 token/Surface 异常），`MainActivity` 登录层只 `attachLoginPage` 一次、后续只切 `visibility`（杜绝反复 `removeView/addView` 造成 Surface 残影），并为两个 WebView 启用软件合成层 `setLayerType(View.LAYER_TYPE_SOFTWARE, null)` 以避开双 WebView 与 HWUI 的 EGL display 锁争用；`MeowIpcBridge` 把 Rust/Python/文件读写等重活挪到 `coreExecutor` 单线程后台执行，仅 WebView 相关调用留主线程，`respond` 统一切回主线程。
- **回归与产物**：`scripts/mobile-compat-check.py` 全项通过（新增 `webview_software_layer`、`ipc_off_main_thread`，累计 34 项移动端检查）；正式 arm64 APK 沿用同证书 `98f773f5…`（可直接覆盖安装），`apksigner verify` 通过，`native-code: arm64-v8a`，47,631,985 bytes，sha256 `b73e67bb286a299e82d765a44481f5dc9471de32a7a9464fa0c81c8e21543112`。
