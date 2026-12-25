<p align="right">
简体中文 | [繁體中文] | [English] | [日本語] | [한국어] | [Français] | [Deutsch] | [Español]
</p>

<p align="center"><a href="https://github.com/Hannam1VM/meow"><img src="app.png" alt="MEOW" width="300" /></a></p>

<p align="center">新一代学习通题目与答案提取工具<br>只读页面，批量提取，不贴链接、不填写、不提交</p>

<div align="center">

项目主页：[GitHub](https://github.com/Hannam1VM/meow) | 安装说明：[多语言文档](docs/01-安装说明.md) | 实机操作手册：[图解](docs/功能说明/18-实机操作手册.md) | 功能总览：[分类分模块](docs/功能说明/00-功能总览.md) | 说明索引：[文档入口](docs/说明索引.md) | 用户条款：[使用前必读](docs/用户条款.md) | 安全审查：[报告](docs/安全审查报告.md) | 版本说明：[v1.1.4 alpha](docs/版本说明.md) | 算法说明：[7/6 定理与论文图表](docs/算法说明.md) | v1.2 主线：[PC / 移动端下载](https://github.com/Hannam1VM/meow/releases)

</div>

<div align="center">

[![version](https://img.shields.io/badge/version-1.1.4--alpha-blue)](https://github.com/Hannam1VM/meow/releases/tag/v1.1.4-alpha)
[![platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-green)](https://github.com/Hannam1VM/meow/releases)
[![electron](https://img.shields.io/badge/Electron-28.3.3-teal)](https://www.electronjs.org/)
[![i18n](https://img.shields.io/badge/i18n-8%20languages-purple)](#优势)
[![license](https://img.shields.io/badge/license-ISC-orange)](LICENSE)
[![v1.2](https://img.shields.io/badge/v1.2-main-blue)](https://github.com/Hannam1VM/meow/releases/tag/v1.2)

</div>

## 优势

1. **只读提取:** 仅读取页面已有的题目与答案，不填写、不提交、不绕过任何风控。
2. **免贴链接:** 自动扫描章节例题、作业与考试，无需逐个手动粘贴网址。
3. **答案可靠:** 客观题采用双答案交叉校验，正确答案、我的答案、得分与解析一并导出。
4. **乱码还原:** 内置字体反混淆，动态字体自动解密；换终端缺依赖时回退到缓存映射，照常运行。
5. **八语界面:** 简体中文、繁體中文、English、日本語、한국어、Français、Deutsch、Español，界面与运行日志同步切换。
6. **后台静默:** 标签在后台打开提取，不打断你正在做的事，完成时有桌面通知。
7. **增量更新:** 选择更新包即可覆盖程序文件，无需重新下载完整安装包。
8. **结果归位:** 按课程例题 / 作业 / 考试分类写入独立「提取文件夹」（默认 `文档/MEOW-提取`，可在设置自定义），不覆盖程序与源码。
9. **模型驱动延宕:** 统一预测模型按角色/系统参数采样 CDP 操作延宕，总体时间严格控制在基线的 7/6 内；[算法说明](docs/算法说明.md)附论文格式图表与严谨性论证。

## 首次使用须知（重要）

第一次启动会显示**用户条款与注意事项**，弹窗内嵌完整条款：先滚动到末尾读完，才解锁勾选 / 签名 / 签字；主进程二次校验，签署记录（时间、版本、签名、语言、已读完标记）只写入本机 `meow-terms-signatures.jsonl`，不上传。请在使用前完整阅读：

- [用户条款](docs/用户条款.md) — 许可范围、使用限制、用户责任
- [隐私与免责声明](docs/隐私与免责声明.md) — 本机数据处理、Cookie 安全、无遥测
- [软件企划](docs/软件企划.md) / [需求分析](docs/需求分析.md) — 产品边界与需求追踪
- [安全审查报告](docs/安全审查报告.md) — 企业开源式审查流程、发现项与修复状态

## 使用文档（分类 · 分模块）

- [功能总览](docs/功能说明/00-功能总览.md) — 按 A–G 分类列出全部功能与入口
- [实机操作手册（图解）](docs/功能说明/18-实机操作手册.md) — 深色 / 浅色 / 向导 / 文档菜单实机截图 + 逐步讲解
- [参数语义手册](docs/功能说明/07-参数语义手册.md) — CV/H/Pij/CUSUM/β/η/ε/σ 各自含义与调参目的
- [面板拖出与停靠](docs/功能说明/13-面板拖出与停靠.md) — 四个面板 + 六类对话框双向拖出归还
- [模块联动关系](docs/功能说明/17-模块联动关系.md) — 与事件模块的连接与端到端检查

> 全部 19 份功能文档见 `docs/功能说明/`，软件内「左下角说明文档 → 功能说明」菜单同步可打开。
> 参与迭代与热修复见 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [开发规范 · 轻量 Git Flow](docs/开发规范-GitFlow.md)（双长期分支、feature/hotfix、tag 代替 release 分支）。

MEOW 只做本地只读整理：不填写、不提交、不绕过风控；请自行确认课程/平台允许此类整理，并只从可信来源获取更新包。

## v1.2 主线（当前版本 · Rust 底层 + 原版前端）

`main` 分支已合并 `rust-beta` 并打 tag **`v1.2`**；**之后所有修复都在 v1.2 上迭代**。下方「当前版本：v1.1.4 alpha」等章节为原 Electron 版线的历史记录，原文保留供追溯。Rust 工程位于 [`Rust 测试版/`](Rust%20测试版/README.md)，原版 Electron 源码仍保留在根目录作参考。

### 下载（PC 端与移动端分开）

Release：<https://github.com/Hannam1VM/meow/releases> · 每个 Release 只保留一个命名清晰的平台包 + `README.md`，GitHub 自动显示 `sha256` 摘要便于校验。

| 端 | Release | 资产 | 说明 |
|---|---|---|---|
| PC 端 | [v1.2-pc](https://github.com/Hannam1VM/meow/releases/tag/v1.2-pc) | `meow-v1.2-windows-x86_64.zip` | 解压运行 `MEOW-Beta.exe`（含 `meow-daemon.exe`、`meow_ffi.dll`、`WebView2Loader.dll`、README）；需系统 WebView2 Runtime |
| 移动端 | [v1.2-mobile](https://github.com/Hannam1VM/meow/releases/tag/v1.2-mobile) | `meow-v1.2-android-arm64.apk` | Android 7.0+ 独立版，v2 签名；已装旧版需先卸载再安装 |
| 说明 | 两个 Release 均附 | `README.md` | 本说明文件 |

macOS / iOS / Linux 包待对应平台构建环境就绪后按同一命名规则补充。

### v1.2 核心修复

- **题目提取**：`Page.getFrameTree` + `createIsolatedWorld` 跨多层 iframe 注入 `page_lib.js` 收集题目与答案；章节页无直接题目时按优先级自动切换含题标签；每条链接用独立后台标签抓取，完成即关，不干扰当前页面。
- **扫描与规划**：课程递归发现、目录/作业/考试扫描与提取规划完整移植；兼容新版课程主页目录 iframe 内联 `enc` 读取，修复「enc 校验失败」。
- **登录与体验**：扫码登录不再误报已登录、取码与换码稳定；启动即最大化、release 后台静默无控制台窗。
- **体积**：不捆绑 Electron/Chromium/Node，系统 WebView2 复用后安装占用约 6MB；原版 127 个 UI 文件逐字节一致（审美 100% / UI 98.48% / 架构 100%）。
- **回归**：`cargo test --workspace` 34/34、`functional-verify.py` 14/14、移动端资源同步 `mismatches=0`；实机出题：知识点 3/3、章节测验 4/4、作业 25/25、考试 60/60。

---

## 当前版本：v1.1.4 alpha（热修复发布）

`v1.1.4 alpha` 修复了内置文档公式与徽章图片显示乱码：离线集成 KaTeX，`$$...$$` / `$...$` 数学公式现在正常排版渲染（不再出现 `$$`、`\frac` 等原始 LaTeX）；同时修复 `[![徽章](...)](#锚点)` 被拆成 `[` 与 `](...)` 的问题，并放行主进程内联的 `data:image/*` 图片。覆盖全部 15 篇内置文档、180 个公式与 23 张图片。

`v1.1.3 beta` 修复了桌面与安装包图标仍为 Electron 默认图标的问题：通过 `afterPack` 钩子调用 `rcedit` 把 README 中的美少女头像 `app.ico` 真正嵌入 `MEOW.exe`、安装包与便携版；同时把「已实时保存」日志改为显示真实提取文件夹路径，清理全部遗留 `bin/` 文案。

`v1.1.2 beta` 修复了打包版三处关键回归：登录态不再写入只读 `app.asar`（改存 `%APPDATA%\meow\.cx-auth.json` 并自动迁移旧文件）、首次扫码二维码所属后台标签保持存活、首次启动 Edge 默认无头静默并等待登录页就绪；条款升级 v1.1，需重新阅读并签署后启用核心功能。

`v1.1.1 beta` 为上一轮**热修复发布**：延续 v1.1 安装包线，并已集成 v1.2.0 / v1.2.1 的全部功能与修复。

- 功能基线：v1.2.0 全局三原则（统一停止 / 最小等待 / 静默后台）、课程发现三步向导、玫瑰图 v16（黑瞳白高光）、三只像素猫进度条、六类对话框可拖出、独立「提取文件夹」。
- v1.2.1 修复：课程发现 IPC（`M()` 修正）、按钮绑定、文件夹递归去重；详见文末更新日志。
- 版本历史：v1.1.0 alpha（先锋版）/ v1.1.0 beta / v1.0.0 beta 的 Release 页仍在仓库 Releases 中。
- 随附文档：[README.md](README.md) · [说明索引](docs/说明索引.md) · [版本说明](docs/版本说明.md) · [参数说明](docs/参数说明.md) · [审美说明](docs/审美UI设计.md)。

> 当前 tag 为本地标签，未推送远端；需要远端 Release 或安装包时，由维护者按 [Git Flow 规范](docs/开发规范-GitFlow.md) 推送 tag 后创建。也可直接按源码运行 `npm start`。

## 快速安装

支持 `Windows x64` 与 `Linux x64`。v1.1.1 beta 提供**两种下载**：`Setup` 安装包与 `点击即用` 单文件 EXE。若系统安全策略拦截快捷方式创建，请下载 `点击即用` EXE，复制到桌面后双击即可，无需创建任何快捷方式。历史安装包： [Releases](https://github.com/Hannam1VM/meow/releases/tag/v1.1.0-beta) 中最近一次发布的 v1.1.0 beta：

- Windows x64：[MEOW-v1.1.0-beta-Setup-x64.exe](https://github.com/Hannam1VM/meow/releases/download/v1.1.0-beta/MEOW-v1.1.0-beta-Setup-x64.exe)
- Linux x64：[MEOW-v1.1.0-beta-Linux-x64.tar.gz](https://github.com/Hannam1VM/meow/releases/download/v1.1.0-beta/MEOW-v1.1.0-beta-Linux-x64.tar.gz)


Windows 双击运行安装包，按向导安装（可选目录，自动创建桌面与开始菜单快捷方式）。

Linux 解压后直接运行：

```shell
tar -xzf MEOW-v1.1.0-beta-Linux-x64.tar.gz
cd meow-linux-x64 && chmod +x meow && ./meow
```

macOS / iOS / Android 暂不提供原生安装包，原因见[版本说明](docs/版本说明.md)。更详细的引导见[安装说明](docs/01-安装说明.md)。

## 界面与交互

![MEOW 图标](app.png)

- PyCharm 风格深色 IDE 布局：项目树、阅读编辑器、运行日志三栏可拖拽调整。
- 运行配置下拉菜单与三角形执行按钮，鼠标悬停显示当前配置提示，F10 一键运行。
- 启动加载页、软件内自绘退出确认弹窗，统一绿白像素猫视觉。
- 等待挡位滑块（low / mid / high，9000ms 居中），支持键盘直接输入毫秒。
- 面板可拖出为独立窗口，毛玻璃质感，可随时停靠回主窗口。
- 主题三档：深色 / 浅色 / 跟随系统。

## 功能一览

- 课程例题 / 作业 / 考试三类扫描，结果按类别实时写入独立「提取文件夹」（默认 `文档/MEOW-提取`）。
- 完形填空逐空列出选项单词；填空题、问答题、判断题均支持。
- Markdown 阅读编辑器：预览、编辑、保存；桌面拖拽 `.md` 直接打开。
- 环境与部署页：自检 Edge、调试端口、Python、解密依赖与字体缓存，可手动指定浏览器路径。
- 解密环境降级：依赖不全时直接使用缓存映射，不中断提取。
- 卸载页：打开软件目录 / 结果目录 / 卸载程序，安全清除登录态与设置。

## 仓库结构

| 路径 | 类别 | 说明 |
| --- | --- | --- |
| `main.js` / `preload.js` | 入口 | Electron 窗口、IPC、安全桥接（根目录为运行时入口，不移动） |
| `core.js` / `delay-model.js` | 核心 | CDP 接管 Edge、扫描提取、延宕模型；字体解密器在 `resources/decipher/` |
| `index.html` / `i18n.js` / `main-i18n.js` | 界面 | IDE 风格 UI、八语言界面与日志 |
| `md-render.js` / `md-view.js` | 渲染 | 结果生成与 Markdown 阅读 |
| `modules/` | 业务模块 | auth / catalog / detection / font / rose / shared / i18n / logs / assets，按业务高聚合 |
| `config/` | 配置 | 默认配置、语言清单、更新参数 |
| `resources/decipher/` | 运行时资源 | decipher.py、ref_chars.json、字体样本映射（不入库样本） |
| `fonts/` | 运行时资源 | 字体缓存与映射（运行时生成，部分入库） |
| `scripts/` | 开发脚本 | 构建 / 截图 / 图表生成脚本，不含运行时代码 |
| `tests/` | 验证 | verify-*.js 端到端脚本；`tests/results/` 存放验证产物 |
| `docs/` | 文档 | 功能说明、实机手册、用户条款、安全审查、开发规范 |
| `releases/` | 安装包 | Windows 与 Linux 安装包（只在 Release 分发） |
| `splash.html` / `app.png` / `app.ico` | 资源 | 启动页与图标 |
| `Rust 测试版/` | v1.2 主线 | Rust 守护进程 + 系统 WebView 壳 + 内嵌原版前端；全平台工程、多平台 CI 矩阵、干净分端发布脚本 |

## 分支说明（轻量 Git Flow）

- `main` —— 稳定版（等同 master），始终可运行、可打包；发布用 tag（当前 `v1.1.1-beta`）记录，不建 release 分支。
  - 当前 `main` 为 **v1.2 主线**（由 `rust-beta` 合并，tag `v1.2`）；后续修复均基于 v1.2，`rust-beta` 分支保留作为历史追溯。
- `develop` —— 集成分支，新功能从 `main`/`develop` 汇入，日常迭代基于它。
- `feature/*` —— 从 `develop` 拉出、合回 `develop`；`hotfix/*` —— 从 `main` 拉出、同时合回 `main` 与 `develop`。
- 历史分支 `config/settings`、`feature/i18n`、`feature/md-reader` 仅供追溯。完整规范见 [docs/开发规范-GitFlow.md](docs/开发规范-GitFlow.md)。

## 技术栈

MEOW 构建在 Electron 之上，用 Playwright CDP 接管本地 Edge，字体反混淆由 Python 脚本配合字体样本完成。界面视觉参考 Lucian UX/UI Prompt 的深色电光绿风格，图标为绿底白猫耳的像素风设计。

v1.2 起主线改用 **Rust 守护进程（`meow-cdp` / `meow-daemon` / `meow-core` / `meow-ffi`）+ 系统 WebView2/wry 桌面壳 + 内嵌原版前端**，仍用 CDP 接管本地 Edge，Python 字体解密器作为可选桥接；移动端为原生 WebView / WKWebView 注入，独立于 CDP。界面视觉与像素风图标沿用原版。

## 心路历程

    最开始只是想给自己省点事：学习通的题目一页页翻、答案一段段抄，太慢。于是有了最初那个"左边贴链接、右边出结果"的小程序。后来发现手动贴链接依旧累，就让它自己去扫章节、作业和考试；再后来，页面里藏起来的第二个标签页、iframe、弹窗，一个个冒出来，只能逐个啃。

    最棘手的是乱码。题目里的字被自定义字体替换过，复制出来是一串看不懂的符号。为了还原它，翻字体文件、比对字形、写解密脚本，几经反复才做到换一台终端也能靠缓存映射解开。那一阵子经常盯着十六进制发呆，解出第一个字的时候，比写完整个界面还高兴。

    界面也改了很多版。从朴素的两个输入框，到 PyCharm 风格的深色 IDE，再到绿白像素猫、启动页、退出弹窗、浮动面板和多语言。每一处细节——按钮是否居中、图标是否被裁切、滑块有没有上下箭头——都反复调过。它不是一开始就长这样，而是被一次次"这里不太对"磨出来的。

    最后把它打包成 Windows 和 Linux 安装包，建了仓库、分好分支，传到了 GitHub 私有仓库。回头看，这更像是一个把"麻烦"慢慢拆成"可解"的过程：遇到一个问题，解决它，再顺手把下一个也解决掉。代码留下了，那些纠结和小心思也留在了提交记录里。

    如果你也是被题目淹没的人，希望它能帮你省下一点时间。

## Star 历史

<a href="https://www.star-history.com/?repos=Hannam1VM%2Fmeow&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=Hannam1VM/meow&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=Hannam1VM/meow&type=date&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=Hannam1VM/meow&type=date&legend=top-left" />
 </picture>
</a>

---

## v1.2.0 更新（全局三原则 + 向导化 + 活体 v15）

- **全局三原则**：统一停止信号（暂停键对旧扫描 / 课程发现 / 批量提取一致生效）、最小等待（≤700ms 心跳 + 已生成即展示）、静默后台标签。实现于 `modules/shared/{job-control,meow-runtime,background-page}.js`。
- **课程发现向导**：三步合并为「发现并选科目 → 选内容 → 提取」，搜索进度条、课程过滤、扁平列表（去掉无意义分组）、提取后自动关闭；右上角统一登录 + 开始/继续 + 暂停，状态监测移入反脚本模块。
- **玫瑰图 v15**：黄环眼 + 双蚊香圈晕眩、拖拽后匀速回正正面（1.9 rad/s）、点击上下跳跳；保留心跳/呼吸/液泡/追光/眼神跟随。
- **像素猫进度条**：绿 / 白 / 黑三只黄瞳像素猫，不同速率蹦跳直到提取完成（`modules/assets/animations/pixel-cats.js`）。
- **对话框可拖出**：扫码 / 课程向导 / 字体调试 / 设置 / 环境 / 卸载均可拖出为独立子窗口（`modules/shared/dialog-detach.js`）。
- **存储规范**：产品写入独立「提取文件夹」（首次安装指向 `文档/MEOW-提取`，可在设置自定义），不再写入 `bin/`；说明文档拆为 README / 参数说明 / 审美说明，界面左下「说明」按钮打开并可读可拖出。
- **减少冗余**：按钮触发器统一到单一运行时，去掉重复的启动 Edge 前台抢占；所有等待遵守最小等待原则。

详细参数见 `docs/参数说明.md`，视觉见 `审美UI设计.md`，模块边界见 `MODULE_MAP.md`。

---

## v1.2.1 修复

- **课程发现失败修复**：`main.js` 心跳调用误用未定义的 `T()`（应为 `M()`），导致 `discover-courses` / `plan-extraction` / `extract` 三个 IPC 在 try 块外抛 `ReferenceError: T is not defined`；已全部改为 `M()`。真实登录态下课程发现验证成功（29 门课程，11s）。
- **课程发现按钮绑定**：工具栏「课程与题目发现」按钮与空态绿色文件夹按钮此前未挂到 `CatalogPanel.open()`，现已统一绑定；「使用说明」与「说明文档」入口合并为单一文档菜单。
- **文件夹递归去重**：`catalog-discovery.js` 增加全局 `visitedFolders` 去重与上限，修复同层文件夹被反复递归（"大一下/大一下/…"）导致的超时。
- **玫瑰图 v16**：按反馈把黄环眼改回「黑色瞳孔 + 白高光」，保留眼神跟随/双蚊香圈晕眩/眨眼/匀速回正/点击跳跃。

---

## v1.2 更新（2026-12-25 · 题目提取修复与分端发布）

- **跨 iframe 题目提取**：新增 `crates/meow-cdp/src/frames.rs`（`FrameHub` 遍历所有 frame 注入 `page_lib.js`、合并题目与答案、自动切含题标签、字体反混淆）与 `extract_one_tab`（独立后台标签逐条提取，软等待 + 作业/考试 iframe 延长等待）。
- **扫描与规划完整移植**：新增 `crates/meow-cdp/src/scan.rs`，实现课程递归发现、目录/知识点/作业/考试扫描与规划；兼容新版课程主页 `a[data-url*=studentcourse]` 导航与目录 iframe 内联 `enc`；daemon 全命令改短锁执行，不阻塞状态轮询与统一停止。
- **扫码登录与窗口**：`check_status` 只认真实文档，修复 8 秒跳转过渡期误报已登录；取码链路带超时与重试；启动即最大化、release 无控制台窗。
- **分端发布**：PC 端 `v1.2-pc` 与移动端 `v1.2-mobile` 独立 Release，各仅一个平台包 + `README.md`，清理旧杂乱资产；发布脚本 `make-release.py` / `publish-release.py clean` 默认版本升为 `1.2`。
- **实机结果**：《操作系统原理与分析》规划 71 项（58 章节测试 / 12 作业 / 1 考试）；提取知识点 3/3、章节测验 4/4、作业 25/25、考试 60/60；`scan-catalog` 58、`scan-knowledge` 48、`scan-homework-exams` 12 作业 + 1 考试。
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
