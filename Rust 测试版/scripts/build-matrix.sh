#!/usr/bin/env bash
# MEOW Beta · 多平台打包统一入口
# 用法：
#   bash scripts/build-matrix.sh native          # 构建当前宿主机平台
#   bash scripts/build-matrix.sh linux           # Docker 容器内构建 Linux 桌面 + .deb
#   bash scripts/build-matrix.sh android         # Docker 容器内构建 Android .so + Gradle APK
#   bash scripts/build-matrix.sh macos           # 仅 macOS 本机：.app / .dmg / Homebrew tarball
#   bash scripts/build-matrix.sh ios             # 仅 macOS 本机：XCFramework / IPA
#   bash scripts/build-matrix.sh all-container   # Docker 一次构建 Linux + Android
# macOS 与 iOS 不能在 Linux Docker 容器中构建（Apple EULA 与签名限制），
# 请在 Mac 本机或 GitHub Actions macos-14 runner 上执行。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
TARGET="${1:-native}"
OS="$(uname -s)"

native() {
  case "$OS" in
    MINGW*|MSYS*|CYGWIN*) cmd.exe /c "scripts\\build.bat" ;;
    Darwin)               bash scripts/build-macos.sh ;;
    Linux)                cargo build --release -p meow-shell -p meow-daemon -p meow-ffi && bash installer/linux/build-deb.sh ;;
    *)                    echo "不支持的宿主机：$OS" >&2; exit 2 ;;
  esac
}

case "$TARGET" in
  native) native ;;
  linux|android|all-container) bash scripts/build-docker.sh "$TARGET" ;;
  macos)
    [ "$OS" = Darwin ] || { echo "macOS 打包必须在 Mac 本机或 GitHub Actions macos runner 执行" >&2; exit 2; }
    bash scripts/build-macos.sh ;;
  ios)
    [ "$OS" = Darwin ] || { echo "iOS 打包必须在 Mac 本机或 GitHub Actions macos runner 执行" >&2; exit 2; }
    bash scripts/build-ios.sh ;;
  *)
    echo "未知目标：$TARGET（native / linux / android / macos / ios / all-container）" >&2
    exit 2 ;;
esac
