## 类型

- [ ] `feature/*` → `develop`（新功能 / 迭代）
- [ ] `hotfix/*` → `main`（线上紧急修复；合并后还需补一个 → `develop` 的 PR）
- [ ] 文档 / 构建 / 测试改进

## 改了什么

<!-- 简述问题与方案，一个 PR 只做一件事 -->

## 怎么验证的

<!-- 例：node -c 通过；electron tests/verify-fixes.js 全绿；README 链接无断链 -->

## 检查清单

- [ ] 改动的 JS 已过 `node -c`
- [ ] 路径 / 链接改动已同步到 `README.md` 与 `docs/`
- [ ] 未提交 `.cx-auth.json`、`fonts/cx_*`、`.tools/`、`node_modules/`
- [ ] 提交信息符合 `feat:` / `fix:` / `docs:` / `chore:` / `refactor:` / `test:` / `build:`
- [ ] 已阅读 [开发规范](../docs/开发规范-GitFlow.md)
