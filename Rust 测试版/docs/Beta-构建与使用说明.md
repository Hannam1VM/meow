# MEOW v1.1.4-beta 构建与使用说明

## 一、Windows 本机已验证构建

```bat
cd "Rust 测试版"
scripts\build.bat
```

脚本会依次执行 `cargo test --workspace` 与 release 构建，并把成品复制到 `dist/windows-x64/`。
本机验证环境：`rustc 1.100.1 (stable-x86_64-pc-windows-gnu)` + MinGW `dlltool.exe`（`D:/Dev-Cpp/MinGW64/bin/dlltool.exe`）。

> 坑位说明：中文目录名 `Rust 测试版` 会让 MinGW `ld.exe` 在处理绝对路径时乱码，
> 因此 Windows GNU 构建把 `CARGO_TARGET_DIR` 指向 `%TEMP%\meow-rust-target`（纯 ASCII），
> 并设置 `RUSTFLAGS=-C dlltool=D:/Dev-Cpp/MinGW64/bin/dlltool.exe`。
> 同理 `crates/meow-shell/build.rs` 与 `crates/meow-daemon/build.rs` 会先把原版 `ui/app.ico`
> 复制到 ASCII `OUT_DIR` 再用 `windres` 编译图标资源，把 7 个尺寸逐字节嵌入 exe 的 `RT_ICON`/`RT_GROUP_ICON`，
> 使资源管理器/任务栏图标与原版完全一致；可用 `MEOW_WINDRES` 覆盖 `windres` 路径。
> 使用 MSVC 工具链（安装了 Visual Studio C++ Build Tools）时无此限制。

## 二、其他平台构建

```bash
# macOS / Linux 桌面端（wry 使用系统 WebKit）
scripts/build.sh
cargo build --release -p meow-shell -p meow-daemon

# Linux .deb
bash installer/linux/build-deb.sh

# Windows NSIS 安装器（需 makensis）
makensis installer/windows-meow-beta.nsi

# iOS XCFramework（需 Xcode）
bash scripts/build-ios.sh

# Android .so（需 Android NDK + cargo-ndk）
bash scripts/build-android.sh

# HarmonyOS .so + index.d.ts（需 DevEco NDK + ohrs）
bash scripts/build-harmony.sh
```

## 三、运行

### 桌面端

```bat
dist\windows-x64\MEOW-Beta.exe
```

首次启动显示条款 v1.1 → 滚动到底 → 勾选同意 → 输入签名 → 签字并继续。
桌面壳通过系统 WebView2 加载内嵌原版前端（`http://127.0.0.1:17800/ui/index.html`），
守护进程随 GUI 自动启动，终端/日志显示 8 位移动端配对码；旧版 Electron `localStorage` 布局设置会自动迁移。

> 若目标 Windows 未安装 WebView2 Evergreen Runtime，需先从 Microsoft 官网安装；
> 受限沙箱下渲染进程可能需要 `--no-sandbox --disable-gpu-sandbox`，程序仅在检测到沙箱环境变量时自动附加，普通用户环境保持默认 GPU 行为。

### 独立守护进程（服务器 / 移动端接入）

```bat
set MEOW_BIND=0.0.0.0:17800
dist\windows-x64\meow-daemon.exe
```

- 手机/平板浏览器打开 `http://<电脑IP>:17800/`，输入配对码即可使用轻量 Web 控制台。
- 原生客户端见 `platforms/ios`、`platforms/android`、`platforms/harmonyos`。
- 健康检查：`GET /health`；统一 JSON 调用：`POST /api` `{"method":"...","params":{}}`；进度流：`GET /api/events`（SSE）；静态前端：`GET /ui/...`。

### 常用接口示例

```bash
curl -X POST http://127.0.0.1:17800/api -H "Content-Type: application/json" \
  -d '{"method":"terms-status","params":{}}'

curl -X POST http://127.0.0.1:17800/api -H "Content-Type: application/json" \
  -d '{"method":"env-info","params":{}}'
```

## 四、相似度验收（98% 标准）

```bash
python scripts/capture-compare.py --wait 6.0
python scripts/parity-check.py \
  --orig-shot docs/compare/orig.png \
  --beta-shot docs/compare/beta.png \
  --json docs/compare/parity-result.json
```

最终结果：审美资产 **100.00%**、UI **98.48%**（视觉 **98.10%**）、架构模式 **100.00%**，三维度全部 ≥ 98%。
详见 [相似度对比报告](相似度对比报告.md)。

实机功能回归（真实点击原版按钮 + Win32 窗口状态 + 卸载/更新链路）：

```bash
python scripts/functional-verify.py --wait 3.0
# 14/14 PASS
```

绿色版无 `Uninstall MEOW.exe`，`openUninstaller` 返回 `PORTABLE` 与原版一致；
使用 `makensis installer/windows-meow-beta.nsi` 生成的安装版会写入卸载程序（同样使用原版 `app.ico`），
「清除登录态与设置」由 `clearAppData` 处理且不动提取结果；「下载 Python / Edge」与更新包选择分别走 `open-external` 与原生文件对话框。

## 五、Beta 已知限制（如实说明）

1. **平台成品**：本机仅实际编译并冒烟测试了 Windows x64 成品；macOS / Linux / iOS / Android / HarmonyOS 已提供完整源码、桥接与构建脚本，需在对应 SDK 环境交叉编译生成安装包。
2. **系统 WebView2 运行时**：Windows 桌面壳不捆绑 Electron/Chromium，依赖系统 WebView2 Runtime（Win10/11 通常已预装）。
3. **跨引擎亚像素与登录态差异**：原版 Electron Chromium 138 与系统 WebView2 Chromium 159 的字体抗锯齿/动画相位存在固有亚像素差异；此外在 Edge 只停留在登录页时，原版会因残留 Cookie 误报「已登录」，Beta 按用户要求改为必须到达学习通页面才显示已登录，因而该状态胶囊在对比截图中不同。三维度与视觉子项均 ≥ 98%（最低 98.48%，视觉 98.10%）。
4. **字体解密**：默认依赖原版 `fonts/*.map.json` 缓存映射；首次遇到全新自定义字体且本机无 Python decipher 环境时，该题目可能仍显示乱码，需补齐映射或安装原版 Python 解密器（已保留可选 Rust→Python 桥接）。
5. **移动端依赖守护进程**：iOS / Android / HarmonyOS 无法直接接管桌面浏览器 CDP，必须先在一台桌面/服务器设备上运行 `meow-daemon`。
6. **局域网安全**：默认 HTTP + 8 位配对码，仅建议家庭局域网或 Tailscale 使用；公网部署请加 TLS 反代与更强鉴权。

## 六、测试与验证

```bat
cargo test --workspace
```

已通过 **31 / 31** 项单元测试，重点包括：
- 7/6 离线定理精确性（`Σδ = T0/6`）
- 角色耗时梯度单调（学霸 < 中等生 < 学困生）
- 实时不变量（`spent ≤ actual/6` 恒成立，55 步验证）
- 条款 v1.1 闸门与签名日志
- 八语 357 键完整性
- 9 类 payload 分类与用户信息脱敏存储
- 全量 IPC 方法映射、C ABI 与鸿蒙桥接
- 更新包列出/解压覆盖、绿色版卸载 `PORTABLE` 与清除应用数据
