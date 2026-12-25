# MEOW 模块地图（多 Agent 并行协作规范）

> 目标：把单体 Electron 应用拆成**边界清晰、可独立修补**的模块，让多个 Agent 同时操作不同模块时互不冲突。
> 每个模块标注了 **Owner Agent**、**可改文件**、**对外契约**、**禁止触碰**。

---

## 1. 目录结构

```
chaoxing-desktop/
├─ main.js / preload.js / main-i18n.js   # 主进程入口（Agent: main-agent，保持在根目录）
├─ core.js / delay-model.js               # 提取核心与延宕模型（Agent: core-agent）
├─ i18n.js                                # 多语言数据（Agent: i18n-agent）
├─ index.html                             # 仅做"挂载点 + script/src/link 引入"（见 §4 集成约定）
├─ config/                                # 默认配置
├─ resources/decipher/                    # decipher.py / ref_chars.json（运行时解密资源，Python 子进程可读）
├─ scripts/                               # 构建/截图/图表脚本（不参与运行时）
├─ tests/                                 # 端到端验证脚本；tests/results/ 存验证产物
├─ docs/                                  # 功能说明、合规文档、开发规范
├─ modules/                               # ===== 模块化功能区 =====
│  ├─ i18n/                               # 模块多语言包（Agent: i18n-agent，每模块一份，8 语言全覆盖）
│  │  ├─ detection.i18n.js                #   侦测面板：轴名/判定/预设/链说明
│  │  ├─ auth.i18n.js                     #   扫码登录：二维码/换码/成功弹窗
│  │  ├─ log.i18n.js                      #   运行日志：进度/保存/汇总行模板
│  │  ├─ rose.i18n.js                     #   玫瑰图：无障碍标签
│  │  ├─ catalog.i18n.js                  #   课程发现/批量提取：8 语言
│  │  └─ debug.i18n.js                    #   字体加密调试/反馈：8 语言
│  ├─ detection/                          # 侦测模块（Agent: detection-agent）
│  │  ├─ delay-model.js                   #   CDP 时间模型（源：主程序根目录副本）
│  │  ├─ markov-temporal.js               #   马尔科夫时序引擎
│  │  ├─ anti-script-detector.js          #   侦测器（CV/H/Pij/CUSUM/EWMA/评分）
│  │  └─ panel.js                         #   面板控制器 + 轴映射 + 拖拽分栏
│  ├─ auth/                                # 扫码登录模块（Agent: auth-agent）
│  │  ├─ qr-login.js                       #   主进程：CDP 抓 login 页 #quickCode → dataURL，失效自动刷新
│  │  ├─ qr-panel.js                       #   渲染层：扫码面板 + 点二维码换码 + 自动保存登录态 + 结果弹窗(用户手动关闭)
│  │  ├─ qr-panel.css                      #   面板样式（主题绿呼吸光晕 + Cookie 勾选 + 冻结提示）
│  │  └─ (同页合并扫码登录 + Cookie 记录；扫码期间二维码冻结，避免二次扫描)
│  ├─ shared/                              # 共用底层（Agent: core-agent）
│  │  └─ background-page.js                #   CDP 后台静默标签页：抓二维码/发现课程不抢前台焦点
│  │  ├─ job-control.js                    #   主进程统一任务票：暂停键 / 最小等待心跳 / 已生成即展示
│  │  ├─ meow-runtime.js                   #   渲染进程运行时协调：统一停止/进度/心跳单例
│  │  ├─ storage-policy.js                 #   存储策略：产品→独立提取文件夹（首次默认/可自定义），bin 不存产品
│  │  └─ dialog-detach.js                  #   对话框通用拖出为独立子窗口（扫码/向导/调试/设置/环境/卸载）
│  ├─ catalog/                             # 课程发现与批量提取（Agent: catalog-agent）
│  │  ├─ catalog-discovery.js              #   首页→课程栏→递归文件夹→29+ 门课程；按课扫描章节测试/作业/考试/例题
│  │  ├─ catalog-panel.js                  #   渲染层：科目多选 + 内容多选 + 一次性批量提取 + 统一展示
│  │  └─ catalog-panel.css
│  ├─ font/                                # 字体加密调试（Agent: font-agent）
│  │  └─ font-debug.js                     #   SSR 内联字体拾取 + TTF 字形 SHA256 映射解密 + 缓存兜底
│  ├─ debug/                               # 字体调试台 + 本机反馈（Agent: debug-agent）
│  │  ├─ debug-panel.js                    #   拾取/解密/一键配置 + 问题反馈（只写 bin/feedback.json，不联网）
│  │  └─ debug-panel.css
│  ├─ logs/                                # 双日志（Agent: logs-agent）
│  │  ├─ dual-log.js                       #   window.MeowLogs：左提取日志 / 右反脚本监测日志；所有测试触发侦测
│  │  └─ dual-log.css
│  ├─ rose/                               # 3D 玫瑰图控件（Agent: rose-agent）
│  │  └─ rose-chart.js                    #   WebGL raymarching 活体史莱姆 v16：黑色瞳孔+白高光(v16)+双蚊香圈晕眩/匀速回正正面(1.9rad/s)/点击跳跃(g=9.8,回弹0.36)/眼神跟随/定时眨眼/无经纬线/三层渐变/6液泡绕动/心跳涌浪/旋转扰动/无圆点触感表面
│  └─ assets/                             # 美术资产（Agent: aesthetic-agent）
│     ├─ theme/tokens.css                 #   主题令牌（--det-* 绿黑白三色）
│     ├─ animations/motion.css            #   动效八式
│     ├─ animations/pixel-cats.js         #   绿/白/黑三只黄瞳像素猫，不同速率蹦跳直到提取完成
│     ├─ animations/rose.css              #   双层软体呼吸光晕(4.2s)+心跳双峰光晕(1.08s)/拖拽反馈
│     ├─ icons/{sprite.svg,icons.js}      #   SVG 图标资产
│     └─ theme/lucian-tokens.css          #   Lucian 设计令牌（未被界面直接引用，供设计稿复用）
├─ docs/modules/                          # 各模块的详细设计文档
├─ docs/功能说明/                         # 19 份分类功能说明（软件内说明菜单读取）
└─ docs/MODULE_MAP.md                     # 本文档（docs 目录）
```

---

## 2. Agent 分工表（并行不冲突）

| Agent | 负责目录/文件 | 对外契约（不可随意改） | 禁止触碰 |
|---|---|---|---|
| **aesthetic-agent** | `modules/assets/**`（tokens/motion/rose/icons） | CSS 变量名 `--det-*`、`window.DetIcons.svg(name)` | JS 逻辑、index.html |
| **rose-agent** | `modules/rose/rose-chart.js` | `window.RoseChart.create(el,{axes,onChange,colors})` 及实例方法 `setValues/getValues/pulse/rotate/getVertexScreens/getVitals/destroy`；`canvas` 属性 | 轴的 key 语义、panel.js |
| **detection-agent** | `modules/detection/*.js`（除 delay-model.js 算法源） | `window.MarkovTemporal`、`window.AntiScriptDetector` 的导出函数签名；`panel.js` 的 `AXES` | 美术资产、玫瑰图内部 |
| **auth-agent** | `modules/auth/**`（qr-login.js / qr-panel.js / qr-panel.css） | `window.QrPanel.init/start/stop/isOpen/showSuccess/closeSuccess/simulateSuccess/getLastAuth`；IPC `qr-login-fetch`；`window.api.qrFetch/saveAuth/status` | core.js、其它模块、index.html 挂载区 |
| **core-agent** | `core.js`、`delay-model.js`、`resources/decipher/`、`config/` | `core` 的 module.exports 接口 | modules/、index.html 挂载区 |
| **main-agent** | `main.js`、`preload.js`、`main-i18n.js` | IPC channel 名、contextBridge API | 渲染层模块 |
| **i18n-agent** | `i18n.js`、`main-i18n.js`、`modules/i18n/*.i18n.js` | `window.__i18n` 接口（`t/setLang/apply/on/addPack`）、`data-i18n`/`data-i18n-tip`/`data-i18n-alt` key | 其他 |
| **integrator**（协调者） | `index.html` 的挂载点/script 区、`package.json` | 只在 §4 标注的区域增删 | 模块内部实现 |

> **关键**：每个 Agent 只改自己的"可改文件"列。index.html 由 integrator 统一维护，避免多 Agent 同时写同一文件产生冲突。

---

## 3. 模块边界与数据流

```
用户拖动玫瑰图顶点
      │ onChange(key, value)
      ▼
panel.js（防抖 140ms）
      ├─ modelParams(v)  ──► MarkovTemporal.simulateHistory()  → 行为日志
      └─ detectorParams(v) ► AntiScriptDetector.detect()      → 判定 S/verdict
                                      │
                                      ▼
                            panel.js renderResult() + rose.pulse()
                                      │
                                      ▼
                        美术资产（tokens/motion/rose CSS 动画）
```

- **单向数据流**：UI 参数 → 模型 → 检测器 → 渲染。模块之间只通过 `window.*` 命名空间通信，无跨模块 require。
- **真实模型接入**：`delay-model.js`（CommonJS）经 index.html 的 `module` 桥接挂到 `window.DelayModel`，`markov-temporal.js` 自动检测并使用它（`hasRealModel=true`）。

---

## 4. index.html 集成约定（integrator 专用）

index.html 里有 4 处与侦测模块相关的锚点，改动时保持成对：

1. **`<head>` 末尾 CSS 引入**（4 个 `<link>`）：tokens → motion → rose → panel.css，**顺序不可乱**（变量先于使用）。
2. **脚本引入区**（i18n 之后先加载 `modules/i18n/*.i18n.js` 四份模块包，再 md-view/md-render）：CommonJS 桥接 3 行 + 5 个 `<script src>`，**顺序**：delay-model → markov → detector → rose → icons → panel → auth/qr-panel。
   - 桥接模式：`var module={exports:{}}` → 每加载一个 CommonJS/UMD 就读回 `module.exports` 并重置 `module`，最后一个 `delete window.module`。
   - ⚠️ 不要用 `delete window.module` 提前删除（`var` 声明的全局属性不可删），必须在每个模块后显式 `module = { exports: {} }` 重置。
3. **tree-pane 结构**：`#treeTop`（项目树）+ `#detSplit`（拖拽条）+ `#detPane`（侦测板块）。PANES 里 tree 的 `body:()=>$('tree')` 仍指向 `#tree`，未破坏 detach/dock。
4. **初始化区**（文件末尾）：`window.DetPanel.init()` + `#detToggle` 折叠绑定，已 try/catch 包裹，失败不影响主程序。

---

## 5. 多 Agent 并行操作指南

### 场景 A：只更新审美（换肤/改动画）
- 交给 **aesthetic-agent**，只改 `modules/assets/**`。
- 约定：只改 CSS 变量值与 `@keyframes`，不改变量名与 `window.DetIcons` 的 name 集合。
- 验证：启动应用，玫瑰图呼吸/扫描/粒子动画正常，三色不变。

### 场景 B：只改检测算法（阈值/新增指标）
- 交给 **detection-agent**，改 `anti-script-detector.js` / `markov-temporal.js`。
- 约定：保持导出函数签名（`detect/detectBatch`、`simulateHistory/sweepBeta/validateTransition`）。
- 若需新增可调参数：在 `panel.js` 的 `AXES` 加一条轴（需 integrator 同步，或 detection-agent 同时拥有 panel.js 写权限）。

### 场景 C：只改玫瑰图交互（手感/轴布局）
- 交给 **rose-agent**，改 `rose-chart.js`。
- 约定：`create()` 的 opts 与实例方法签名不变；轴的 key 由 panel.js 的 AXES 决定，不在此文件硬编码业务语义。

### 场景 D：并发多 Agent
- 每个 Agent 在**自己的 workspace 副本**工作，或用 git worktree 隔离：
  ```
  git worktree add ../meow-aesthetic -b agent/aesthetic
  git worktree add ../meow-detection -b agent/detection
  ```
- 合并时按"可改文件"列做冲突检查；index.html 只在 integrator 分支合并。
- 本文档与 `docs/modules/` 下的设计文档随各自模块一起提交。

---

## 6. 回归验证清单（每次改动后跑）

- `node --check` 所有改动的 JS 文件。
- 启动 Electron（`--remote-debugging-port=9333`），CDP 连接检查：
  - `typeof window.DetPanel / MarkovTemporal / AntiScriptDetector / RoseChart / DetIcons === 'object'`
  - `window.MarkovTemporal.hasRealModel === true`
  - `#detVerdict` 有值（非"模块未加载"）、`#detKv` 有 6 项、`.det-rose-canvas` 存在且像素非全透明（3D 已渲染）
  - 自适应：把 `#treePane` 拉到 240px，玫瑰图与读数应纵向折行、`#detKv` 变 2 列、`overflowR < 0`（无遮挡）；拉宽则并排 3 列
  - 交互：拖空白 orbit 无异常；拖亮顶点改参数（`window.DetPanel.getValues()` 对应 key 变化）；鼠标移动追光像素哈希变化
  - `window.DetPanel.getValues()` 可读当前 8 个参数（v2 新增调试出口）
  - 主程序原功能（提取/项目树/MD 阅读器/日志）无回归
- `node verify-detection.js`（在 meow 目录）确认 13 项检测命题全过。

---

## 7. 版本与发布

- 打包白名单见 `package.json` 的 `build.files`，已包含 `modules/**/*`。
- 便携版同步：把 `modules/` 复制到 `学习通题目提取器/resources/app/modules/`，index.html 同步。
- 当前模块版本：detection v1.0 / rose v16（双层软体 + 黑瞳白高光 + 双蚊香圈晕眩 + 匀速回正 + 点击跳跃，已去经纬线） / assets v2.0（自适应+留白） / shared v1.2（统一停止信号 + 最小等待 + 静默后台）。产品版本 v1.1.1 beta（热修复发布，集成 v1.2.0/v1.2.1 功能）。
- 尺寸下限：窗口 `minWidth=1024 / minHeight=680`（main.js），左侧栏 splitter 下限 240px，侦测面板下限 150px。
