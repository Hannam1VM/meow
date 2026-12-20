# MEOW

**M**ining & **E**xtracting **O**nline **W**ork —— 学习通题目与答案提取器（只读页面，批量提取，不贴链接、不填写、不提交）。

版本：`1.0.0-beta`　许可证：ISC

---

## 仓库分类结构

| 路径 | 类别 | 说明 |
| --- | --- | --- |
| `main.js` / `preload.js` | 主进程 | Electron 窗口、IPC、更新、MD 读写 |
| `core.js` | 核心 | CDP 接管 Edge、扫描、提取、字体解密 |
| `index.html` | 界面 | IDE 风格 UI、三挡滑块、MD 阅读器、浮动面板 |
| `i18n.js` | 国际化 | 简体中文 / 繁體中文 / English / 日本語 |
| `md-render.js` / `md-view.js` | 渲染 | 结果生成 Markdown / Markdown 阅读渲染 |
| `config/` | 配置 | 默认配置、语言清单、更新参数 |
| `docs/` | 文档 | 多语言安装与使用说明 |
| `scripts/` | 脚本 | 图标生成等构建脚本 |
| `resources/` | 资源 | 字体解密数据与缓存 |
| `splash.html` / `app.png` / `app.ico` | 资源 | 启动页、图标 |

## 分支说明

- `main` —— 主分支，完整可运行代码。
- `config/settings` —— 配置与设置相关（主题 / 语言 / 等待挡位 / 更新）。
- `feature/i18n` —— 多语言模块。
- `feature/md-reader` —— MD 阅读编辑器与拖拽打开。

## 功能

- 免贴链接：自动扫描章节例题 / 作业 / 考试的题目、做题记录与正确答案。
- 三挡等待滑块（low / mid / high，9000ms 居中），可键盘直接输入毫秒。
- MD 阅读编辑器：预览 / 编辑 / 保存；桌面拖拽 `.md` 直接打开。
- 面板可拖出为独立窗口（项目树 / 阅读器 / 日志），毛玻璃质感，可停靠回。
- 增量更新：选择更新包（.zip）直接覆盖程序文件，无需重下完整安装包。
- 四种语言：简体中文 / 繁體中文 / English / 日本語（界面 + 安装向导）。
- 主题：深色 / 浅色 / 跟随系统；题目导出无 emoji。

## 安装

见 [`docs/01-安装说明.md`](docs/01-安装说明.md)（含简体中文 / 繁體中文 / English / 日本語）。

# 分支：config/settings

本分支聚焦配置与设置系统：主题（深色/浅色/跟随系统）、界面语言、等待三挡滑块（low/mid/high，9000ms 居中）、仅带答案、完成通知、弹窗处理、增量更新配置。

配置文件见 `config/defaults.json`，设置界面见 `index.html` 的 `#settingsOverlay`。
