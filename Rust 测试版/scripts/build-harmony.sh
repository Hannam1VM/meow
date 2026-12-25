#!/usr/bin/env bash
# HarmonyOS：使用 ohos-rs (ohrs) 生成 ArkTS 可用的 .so + index.d.ts
# 前置：DevEco Studio NEXT (5.0.3.100+)，export OHOS_NDK_HOME=<HarmonyOS SDK>/9
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cargo install ohrs --locked || true
rustup target add aarch64-unknown-linux-ohos armv7-unknown-linux-ohos x86_64-unknown-linux-ohos
cd "$ROOT/crates/meow-ohos"
ohrs build --release
echo "OK: $ROOT/crates/meow-ohos/dist"
