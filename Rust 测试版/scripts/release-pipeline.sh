#!/usr/bin/env bash
# MEOW Beta · Windows 主控打包 → 上传 → 跨系统测试 → 最终安装包流水线
#
# 用法（在 Windows Git Bash 中，Rust 测试版 目录下）：
#   bash scripts/release-pipeline.sh                 # 本地 Windows 构建 + 清单/下载页 + 兼容检查
#   MEOW_DOCKER=1 bash scripts/release-pipeline.sh    # 同时尝试 Docker 构建 Linux / Android
#   MEOW_CI_REPO=owner/repo bash scripts/release-pipeline.sh  # 触发 GitHub Actions 出 macOS / iOS
#   MEOW_PUBLISH=github MEOW_CI_REPO=owner/repo bash scripts/release-pipeline.sh # 上传到 Releases
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
VER="1.1.4-beta"
OUT="$ROOT/releases/v$VER"

echo "=== [1/5] Windows 本地构建与单元测试 ==="
cmd.exe /c "scripts\\build.bat" || { echo "Windows 构建失败" >&2; exit 1; }

if [ "${MEOW_DOCKER:-0}" = "1" ] && command -v docker >/dev/null 2>&1; then
  echo "=== [1b/5] Docker 构建 Linux / Android（失败则跳过，不中断主流程） ==="
  bash scripts/build-docker.sh all || echo "!! Docker 构建未完成，可稍后单独执行或由 CI 补齐" >&2
fi

if [ -n "${MEOW_CI_REPO:-}" ]; then
  echo "=== [1c/5] 触发 GitHub Actions 跨平台构建（macOS / iOS / Windows / Linux / Android） ==="
  if command -v gh >/dev/null 2>&1; then
    gh workflow run build.yml --repo "$MEOW_CI_REPO" || echo "!! CI 触发失败，请检查 gh auth login" >&2
    echo "CI 产物回传：gh run download --repo $MEOW_CI_REPO --name <artifact> -D dist/ci"
  else
    echo "!! 未安装 gh CLI，跳过 CI 触发" >&2
  fi
fi

echo "=== [2/5] 汇总各系统产物，生成 manifest + SHA256SUMS + 下载页 ==="
python scripts/make-release.py --version "$VER" --out "$OUT"

echo "=== [3/5] 本机与移动端兼容性检查 ==="
python scripts/compat-check.py --out "$OUT/compat-windows.json"
python scripts/mobile-compat-check.py --json "$OUT/compat-mobile.json"
python scripts/sync-mobile-assets.py

echo "=== [4/5] 下载测试指引 ==="
cat <<EOF
  把 $OUT 上传到静态托管 / GitHub Pages / 网盘，或在本机执行：
    python scripts/publish-release.py serve --host <本机局域网IP> --port 18080
  macOS / iOS / Linux 测试机打开 http://<本机IP>:18080/ 下载对应包：
    - macOS：解压 .dmg / .app.zip → 右键打开；检查条款、登录、窗口、MD、提取
    - Linux：sudo dpkg -i *.deb；检查 WebKitGTK、窗口、MD、提取
    - iOS/Android：独立版直接打开 App 扫码登录并搜罗题目（无需 CDP/Edge/电脑）；
                   可选在设置中连接运行 MEOW 守护进程的电脑，或浏览器打开 http://<电脑IP>:17800/
  将各系统 compat-<系统>.json 与测试结果回传后，重新执行 make-release.py 汇总最终安装包。
EOF

if [ "${MEOW_PUBLISH:-}" = "github" ]; then
  echo "=== [5/5] 上传 GitHub Releases ==="
  if [ -n "${MEOW_CI_REPO:-}" ]; then
    python scripts/publish-release.py github --version "$VER" --repo "$MEOW_CI_REPO"
  else
    python scripts/publish-release.py github --version "$VER"
  fi
else
  echo "=== [5/5] 本地发布目录就绪：$OUT ==="
fi
