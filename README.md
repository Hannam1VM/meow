<p align="center"><a href="https://github.com/Hannam1VM/meow"><img src="app.png" alt="MEOW" width="260" /></a></p>

<p align="center">新一代学习通题目与答案提取工具 · 只读页面、批量提取、不贴链接、不填写、不提交、不绕过风控</p>

<div align="center">

[![version](https://img.shields.io/badge/version-1.2-blue)](https://github.com/Hannam1VM/meow/releases/tag/v1.2)
[![platform](https://img.shields.io/badge/platform-Windows%20%7C%20Android-green)](https://github.com/Hannam1VM/meow/releases)
[![license](https://img.shields.io/badge/license-ISC-orange)](LICENSE)

</div>

## v1.2 主线说明

`main` 分支即 **v1.2**（tag `v1.2`），由原 `rust-beta` 合并而来；**之后所有修复都在 v1.2 上迭代**。
v1.2 采用 **Rust 守护进程 + 系统 WebView2/wry 壳 + 内嵌原版 Web 前端**，不捆绑 Electron/Chromium/Node，安装占用约 6MB；原版 Electron 源码保留在仓库根目录作参考，Rust 工程位于 [`Rust 测试版/`](Rust%20测试版/README.md)。

v1.2 核心修复（2026-12-25）：

- **题目提取**：跨多层 iframe 收集题目与答案（`Page.getFrameTree` + `createIsolatedWorld` + `page_lib.js`），章节页无直接题目时自动切换含题标签；后台标签独立抓取，不干扰当前页面。
- **扫描与规划**：课程递归发现、目录/作业/考试扫描、规划链路完整移植；兼容新版课程主页 `enc` 读取，修复「enc 校验失败」。
- **登录与体验**：扫码登录不再误报已登录、取码稳定；启动即最大化、release 后台静默无控制台窗。
- **回归**：`cargo test --workspace` 34/34、`functional-verify.py` 14/14、移动端资源同步 `mismatches=0`；实机出题：知识点 3/3、章节测验 4/4、作业 25/25、考试 60/60。

## 下载（PC 端与移动端分开）

Release 地址：<https://github.com/Hannam1VM/meow/releases>
每个 Release 只保留一个命名清晰的平台包与 `README.md`，GitHub 自动显示每个资产的 `sha256` 摘要，便于下载校验。

| 端 | Release | 资产 | 安装方式 |
|---|---|---|---|
| PC 端 | [v1.2-pc](https://github.com/Hannam1VM/meow/releases/tag/v1.2-pc) | `meow-v1.2-windows-x86_64.zip` | 解压后运行 `MEOW-Beta.exe`（含 `meow-daemon.exe`、`meow_ffi.dll`、`WebView2Loader.dll`、README）；需系统 WebView2 Runtime |
| 移动端 | [v1.2-mobile](https://github.com/Hannam1VM/meow/releases/tag/v1.2-mobile) | `meow-v1.2-android-arm64.apk` | Android 7.0+ 独立版，v2 签名；已安装旧版需先卸载再安装 |

> macOS / iOS / Linux 安装包将在对应平台构建环境就绪后按同一命名规则补充。

## 快速开始

1. 下载 PC 端 zip 并解压，双击 `MEOW-Beta.exe`（首次启动需阅读并签署用户条款 v1.1）。
2. 点击「启动 Edge」打开学习通并扫码登录；随后可发现课程、规划提取、批量导出 Markdown。
3. 手机可选：与电脑同局域网后浏览器打开 `http://<电脑IP>:17800/`，输入配对码遥控；或直接安装 Android 独立版。

## 文档与源码

- [Rust 测试版完整说明](Rust%20测试版/README.md) — 架构、平台支持、构建命令、修复记录
- [相似度对比报告](Rust%20测试版/docs/相似度对比报告.md) — 审美 100% / UI 98.48% / 架构 100%
- [平台支持与架构](Rust%20测试版/docs/平台支持与架构.md)
- [用户条款](docs/用户条款.md) · [隐私与免责声明](docs/隐私与免责声明.md)

MEOW 只做本地只读整理：不填写、不提交、不绕过风控；请自行确认课程/平台允许此类整理，并只从可信来源获取更新包。
