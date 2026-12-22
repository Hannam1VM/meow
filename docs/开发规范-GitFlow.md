# MEOW 开发规范 · 轻量 Git Flow

> 原则：**不追求完整，只保留有效约束**。不引入 `release/*` 分支，用 tag + GitHub Release 记录发布；只保留 `main` 与 `develop` 两条长期分支。

## 1 · 分支模型

| 分支 | 角色 | 来源 | 合回 | 说明 |
| --- | --- | --- | --- | --- |
| `main` | 稳定版（等同 master） | — | — | 始终可运行、可打包；只接受 `develop` 与 `hotfix/*` 的合并。 |
| `develop` | 集成开发 | `main` | `main` | 日常迭代的集成分支；所有 `feature/*` 合到这里。 |
| `feature/<主题>` | 功能迭代 | `develop` | `develop` | 一个分支只做一件事；如 `feature/quiz-payloads`。 |
| `hotfix/<问题>` | 紧急修复 | `main` | `main` **和** `develop` | 只修线上问题，不夹带新功能；合回后打补丁 tag。 |

**已废弃**：`release/*` 分支（用 tag 代替）、长期存在的个人分支。`config/settings`、`feature/i18n`、`feature/md-reader` 为历史分支，仅供追溯；新工作一律从 `develop` 拉出。

```
main ────●──────────────●──────────●───────  ← 稳定版 / 打包
          \            ↑          ↑
           ●──●──●──────┘          │  (hotfix 同时合回 develop)
            \        develop ──────┘
             ●──●──●  feature/*
```

## 2 · 日常迭代（feature）

```bash
git checkout develop && git pull
git checkout -b feature/<主题>
# 开发、自测
git add -A && git commit -m "feat: <做了什么>"
git push -u origin feature/<主题>
# 在 GitHub 提 PR：feature/<主题> → develop，检查通过后合并
git checkout develop && git pull && git branch -d feature/<主题>
```

要求：
- 一个 PR 只解决一个问题；改动尽量小，便于回滚。
- 合并前必须通过第 5 节的检查清单。
- 不直接在 `develop` 上写功能，不把未验证的提交推到 `main`。

## 3 · 热修复（hotfix）

用于线上稳定版的紧急问题（例如 `v1.1.0` 发现崩溃）。**从 `main` 拉出，不是从 `develop`**：

```bash
git checkout main && git pull
git checkout -b hotfix/<问题>
# 仅修复该问题 + 补一条回归断言
git commit -m "fix: <问题>"
git push -u origin hotfix/<问题>
# PR：hotfix/* → main；合并后立刻再提 PR：hotfix/* → develop（防止修复在下一轮丢失）
# 在 main 上打补丁 tag：git tag -a v1.1.1 -m "v1.1.1" && git push origin v1.1.1
```

热修复三条铁律：
1. 不夹带新功能、不做重构；
2. 必须双向合并（`main` + `develop`）；
3. 必须提升 PATCH 版本号并打 tag，不可复用旧 tag。

## 4 · 版本与发布（tag 代替 release 分支）

- 版本号：`MAJOR.MINOR.PATCH[-alpha|-beta]`
  - `alpha` = 先锋版（尝鲜，随附文档，可能不含安装包）；
  - `beta` = 公测版；无后缀 = 稳定版。
- 发布流程：在 `main` 上确认检查通过 → `git tag -a vX.Y.Z[-alpha|-beta] -m "<标题>"` → `git push origin vX.Y.Z...` → 在 GitHub 基于 tag 创建 Release，上传 README、说明文档包与安装包。
- **不再创建 `release/*` 分支**；tag 就是发布记录，Release 就是发布说明。
- 当前发布：`v1.1.4-alpha`（热修复），对应 `main` 的发布提交；从 `main` 拉 `hotfix/v1.1.4-alpha` 并双向合回。远端历史 Release：`v1.1.1-beta`、`v1.1.0-alpha`、`v1.1.0-beta`、`v1.0.0-beta`。

## 5 · 提交与检查规范

提交信息采用 Conventional Commits：`feat:` / `fix:` / `docs:` / `chore:` / `refactor:` / `test:` / `build:` / `perf:`，标题用中文简述，必要时正文写原因。

合并前检查清单：
- [ ] `node -c` 检查改动过的 JS（`for f in <files>; do node -c "$f"; done`）
- [ ] 修改路径后运行 `env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe verify-fixes.js`（见 `tests/`）
- [ ] README / `docs/` 中的相对链接仍有效
- [ ] 没有把 `.cx-auth.json`、`fonts/cx_*`、`.tools/`、`node_modules/` 等忽略项提交
- [ ] 新增功能同步更新 `docs/功能说明/` 与 `README.md` 入口

## 6 · 目录约定（高聚合、低耦合）

| 目录 | 放什么 | 不放什么 |
| --- | --- | --- |
| 根目录 | Electron 入口：`main.js` / `preload.js` / `index.html` 及 `package.json` | 一次性脚本、验证产物 |
| `modules/` | 按业务聚合的模块（auth / catalog / detection / font / rose / shared / i18n / logs / assets） | 跨模块通用工具（放 `shared/`） |
| `config/` | 运行默认值、语言清单 | 用户数据 |
| `resources/` | 解密器、字体缓存、MCP 辅助脚本等运行时资源 | UI 代码 |
| `scripts/` | 构建 / 生成 / 捕获类脚本 | 运行时代码 |
| `tests/` | 端到端验证脚本与结果 | 业务源码 |
| `docs/` | 功能说明、合规文档、规范、图表 | 安装包 |
| `releases/` | 安装包产物（exe/tar.gz 由 `.gitignore` 排除，只在 Release 分发） | 源码 |

跨层依赖方向：`modules/* → resources/* → config/*`；主进程通过 IPC 与渲染层通信，脚本不得反向依赖 `main.js` 的运行时状态。新增文件先问「谁用它」，再决定放哪个目录。

## 7 · 常见误区

- ❌ 从 `develop` 拉 `hotfix/*`（会把未发布功能带进稳定版）→ 必须从 `main` 拉。
- ❌ 在 `main` 直接 commit 功能 → 走 `develop`。
- ❌ 建 `release/v1.2.0` 分支 → 用 tag。
- ❌ 热修复只合 `main` → 下个版本会把修复覆盖掉，必须同时合 `develop`。
