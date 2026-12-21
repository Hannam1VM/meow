# MEOW 审美 UI 设计指南

> 面向 MEOW 学习通提取器的界面审美规范。主题锁定 **绿 / 黑 / 白** 三色体系，不引入新的色相。
> 本指南综合 21st.dev、Land-book、Awwwards、Lapa Ninja、SiteInspire 的评审要点，以及 B 站「让 AI 网页瞬间变高级的 8 个神级动效」的微交互思路，落到可执行的 CSS 规则上。

---

## 0. 设计信条

1. **克制优于炫技**：动效只在「状态变化」和「可点击元素」上出现，静止内容保持安静。
2. **一个主角**：每个视口只有一个高饱和绿色焦点，其余降到灰阶。
3. **可预期**：同一交互（hover / active / 进入）在所有组件用同一套时长与缓动曲线。
4. **无障并肩**：动效尊重 `prefers-reduced-motion`，对比度满足 WCAG AA。

---

## 1. 色彩系统（锁定三色）

| 角色 | 变量 | 值（深色 / 浅色） | 用途 |
| --- | --- | --- | --- |
| 主绿 | `--primary` | `#00d992` / `#00a873` | 焦点、激活、进度、成功 |
| 柔绿 | `--primary-soft` | `#2fd6a1` / `#008f62` | 次级文字、图标 |
| 深绿 | `--primary-deep` | `#10b981` / `#00c98b` | 边框、悬停描边 |
| 墨黑 | `--ink` | `#ececec` / `#101010` | 正文标题 |
| 画布白 | `--canvas` | `#141414` / `#ffffff` | 背景 |
| 中性灰 | `--mute` | `#8a8a8a` / `#6b6b6b` | 次要信息 |

**禁止**：红/蓝/橙/紫作为装饰色（红色仅用于错误与关闭按钮）；渐变只允许同色相绿阶渐变（`--primary` → `--primary-deep`）。

---

## 2. 排版（Land-book / SiteInspire 共性）

- **字体层级**：标题 17–22px / 正文 12–13px / 标签 10–11px，行高 1.6–1.8。
- **字重对比**：标题 700–750，正文 400，强调 600；不要全篇同一字重。
- **字距**：全大写标签（如 `MD READER`）用 `letter-spacing: .3px`~`1.2px`。
- **留白**：卡片内边距 ≥ 16px；段落间距 8–12px；模块之间 24px 起。
- **等宽字体**：数字、状态、代码用 `--mono`，保证对齐。

---

## 3. 动效八式（参考视频 + 21st.dev）

| # | 动效 | 触发 | CSS 要点 | 时长 / 缓动 |
| --- | --- | --- | --- | --- |
| 1 | **进入渐起** | 面板/空状态首次出现 | `opacity 0→1` + `translateY(10px→0)` | `.4s cubic-bezier(.2,.8,.3,1)` |
| 2 | **图标漂浮** | 空状态图标常驻 | `translateY(0→-4px)` 循环 | `3.4s ease-in-out infinite` |
| 3 | **光晕呼吸** | 主图标背后 | `drop-shadow(0 0 7px green)` 循环 | 与漂浮同相位 |
| 4 | **Liquid-glass 悬停** | 按钮 hover | `translateY(-2px)` + 内高光 + 外发光 | `.22s cubic-bezier(.34,1.56,.64,1)` |
| 5 | **图标轻摆** | 按钮/标签 hover | `scale(1.18) rotate(-6deg)` | `.25s` 同上 |
| 6 | **文本旋转** | 状态标题切换 | 两行文本 `opacity+blur+translateY` 交叉 | `.45s` 分延迟 |
| 7 | **扫描线** | 文档/读取图标 | 一条绿线 `translateY` 循环 | `2.6s ease-in-out` |
| 8 | **粒子绽放** | 完成/成功瞬间 | 3–6 个点 `scale+translateY+fade` | `.7s` 错峰延迟 |

**缓动曲线速查**：
- 进入：`cubic-bezier(.2,.8,.3,1)`（快出慢收）
- 弹性：`cubic-bezier(.34,1.56,.64,1)`（轻微回弹，不夸张）
- 退出：`ease-in`（快收）

---

## 4. 组件规范（可直接使用）

### 4.1 MD 阅读器空状态（已实现）
- 左侧 46×46 图标舞台：文档 SVG + 三条线依次 `scaleX` 展开 + 扫描线 + 三粒子绽放。
- 右侧标题「MEOW · 学习通提取器」+ 副标 `MD READER · 只读阅读`。
- 提示行逐行 `md-in` 错峰 60ms 进入。

### 4.2 按钮（已实现）
```css
button { transition: transform .22s cubic-bezier(.34,1.56,.64,1), box-shadow .22s; }
button:hover { transform: translateY(-2px);
  box-shadow: 0 6px 16px -10px var(--primary), inset 0 1px 0 rgba(255,255,255,.25); }
button:active { transform: translateY(0) scale(.96); }
```

### 4.3 标签页（已实现）
- 新建标签 `md-tab-in` 从左侧滑入；hover 时文件图标 `md-tick` 轻摆。

### 4.4 阅读正文（已实现）
- 二级标题前置 3px 绿色竖条，强化视觉锚点但不喧宾夺主。

---

## 5. 实机效果图（八语）

以下截图均由 **真实 Electron 28.3.3 窗口**（CDP 直连，非模拟器）采集，窗口 1320×860 CSS px、设备像素 1980×1290。每张都已核对语言标题、副标题、按钮文案与阅读器图标动画状态；截图时鼠标移出工具栏，避免 tooltip 入镜。截图脚本：`capture-ui-langs.js`，元数据：`docs/screenshots/manifest.json`。

| 语言 | 实机截图 |
| --- | --- |
| 简体中文 | ![简体中文界面](docs/screenshots/ui-zh-CN.png) |
| 繁體中文 | ![繁體中文介面](docs/screenshots/ui-zh-TW.png) |
| English | ![English UI](docs/screenshots/ui-en.png) |
| 日本語 | ![日本語 UI](docs/screenshots/ui-ja.png) |
| 한국어 | ![한국어 UI](docs/screenshots/ui-ko.png) |
| Français | ![Interface Français](docs/screenshots/ui-fr.png) |
| Deutsch | ![Deutsche Oberfläche](docs/screenshots/ui-de.png) |
| Español | ![Interfaz Español](docs/screenshots/ui-es.png) |

**从效果图可验证的设计约束**：
- 三色体系在八语下完全一致：主绿仅出现在激活项、图标与 CTA，黑底白字承担全部信息层级；
- 文档扫描图标（漂浮 + 光晕 + 扫描线 + 粒子）在八语界面中均正常渲染，不因字形切换而错位；
- 长文案语言（Français / Deutsch / Español）未出现按钮截断或换行破版，左侧项目树与右侧阅读器的栅格保持稳定；
- 副标题 `welcome.tag` 已随语言切换（简/繁/EN/日/韩/法/德/西），避免「本地化半成品」感。

> 采集日期：2026-12-21。所有截图均为应用实机运行画面，未做后期合成。

---

## 6. 视觉层次（Awwwards 评分维度）

Awwwards 的评审维度可浓缩为三条可执行检查：

1. **Design（设计）**：是否有统一的网格与间距节奏？三色是否克制？
2. **Usability（可用）**：动效是否妨碍阅读？点击热区是否 ≥ 24px？
3. **Creativity（创意）**：是否有一个「记忆点」图标动画（本项目 = 文档扫描 + 粒子）？

每项达到即算合格；不必追求全部「炫酷」——Lapa Ninja 上大量高分站点靠的是排版与留白，而非特效堆叠。

---

## 7. 无障碍与降级

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important;
    animation-iteration-count: 1 !important; transition-duration: .01ms !important; }
}
```

- 动效不承载信息（状态变化必须同时有文字/颜色提示）。
- 绿白对比度 ≥ 4.5:1；柔绿文字在深底上 ≥ 3:1。

---

## 8. 参考来源

- 21st.dev — Liquid Glass Button / Text Rotate / Animated Card / Sidebar 组件模式
- Land-book — 克制排版、留白、AI 产品 landing 的绿阶用法
- Awwwards — Design / Usability / Creativity 三维评审
- Lapa Ninja — custom cursor、页面转场、滚动动画的「酷炫」尺度
- SiteInspire — 字体与色彩搭配、编辑式排版
- 哔哩哔哩 BV1gvCkzaEBQ —「让 AI 网页瞬间变高级的 8 个神级动效」微交互清单

> 访问日期：2026-12-21。本指南仅提炼可执行的审美原则，不复制任何站点的具体设计。
