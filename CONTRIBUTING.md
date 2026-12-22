# 参与 MEOW 开发

欢迎提交问题与改进。本项目采用**轻量 Git Flow**：只保留 `main`（稳定版）和 `develop`（集成）两条长期分支，功能从 `develop` 拉分支，热修复从 `main` 拉分支，用 **tag + GitHub Release** 代替 release 分支。

完整规范见 [docs/开发规范-GitFlow.md](docs/开发规范-GitFlow.md)，这里只列最短路径。

## 快速开始

```bash
git clone https://github.com/Hannam1VM/meow.git
cd meow
npm install
npm start                       # Electron 启动（需本机 Edge）

git checkout develop
git checkout -b feature/<主题>  # 新功能
# 或：git checkout main && git checkout -b hotfix/<问题>   # 线上紧急修复
```

## 提交前

1. 改动的 JS 过一遍 `node -c`；
2. 路径调整后跑 `tests/verify-fixes.js`（Electron 环境）：`env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe tests/verify-fixes.js`；
3. 不要提交 `.cx-auth.json`、`fonts/cx_*`、`.tools/`、`node_modules/`；
4. 提交信息用 `feat:` / `fix:` / `docs:` / `chore:` / `refactor:` / `test:` / `build:`。

## 提 PR

- 功能分支 → `develop`；热修复分支 → `main`，合并后再补一个 → `develop` 的 PR。
- 一个 PR 一件事，写清问题、改动、验证结果。
- 发布由维护者在 `main` 打 tag，不建 `release/*` 分支。

## 使用边界

MEOW 只读页面、不填写、不提交、不绕过风控；登录态与结果均留在本机。详见 [用户条款](docs/用户条款.md) 与 [隐私与免责声明](docs/隐私与免责声明.md)。
