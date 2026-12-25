#!/usr/bin/env bash
# MEOW v1.1.4-beta 一键构建（macOS / Linux；Windows Git Bash 亦可）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
cargo test --workspace
cargo build --release -p meow-desktop -p meow-daemon -p meow-ffi
echo "成品目录：$ROOT/target/release"
