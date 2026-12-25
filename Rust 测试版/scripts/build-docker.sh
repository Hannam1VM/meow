#!/usr/bin/env bash
# MEOW Beta · 容器化多平台一键构建
# 用法：bash scripts/build-docker.sh [linux|android|all]
# 说明：仅支持 Linux 与 Android；macOS / iOS 请在 Mac 或 GitHub Actions macos runner 上构建。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Git Bash 下 docker.exe 需要 Windows 路径，避免 MSYS 把 /work 误解析成宿主目录
if command -v cygpath >/dev/null 2>&1; then ROOT="$(cygpath -m "$ROOT")"; fi
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL='*'
TARGET="${1:-all}"
mkdir -p "$ROOT/dist"

build_one() {
  local t="$1"
  echo "==> [docker] 构建 $t 目标镜像"
  DOCKER_BUILDKIT=1 docker build --target "$t" -t "meow-beta-$t:1.1.4-beta" -f "$ROOT/docker/Dockerfile" "$ROOT"
  echo "==> [docker] 导出 $t 成品到 $ROOT/dist"
  docker run --rm -v "$ROOT/dist:/dist" "meow-beta-$t:1.1.4-beta" \
    bash -c 'cp -r /work/dist/. /dist/ && find /dist -maxdepth 3 -type f -printf "%p %s bytes\n"'
}

case "$TARGET" in
  linux)   build_one linux ;;
  android) build_one android ;;
  all)     build_one linux; build_one android ;;
  *)       echo "未知目标：$TARGET（可用：linux / android / all）" >&2; exit 2 ;;
esac
