#!/usr/bin/env bash
# iOS：构建 meow-ffi XCFramework，并用 XcodeGen + xcodebuild 生成 IPA
# 前置：macOS + Xcode + Apple 开发者签名（MEOW_DEVELOPMENT_TEAM）
# 用法：MEOW_DEVELOPMENT_TEAM=XXXXXXXXXX bash scripts/build-ios.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# 同步原版 UI(127) / MD 文档(32 键) / page_lib.js 到 iOS Bundle 资源
python3 scripts/sync-mobile-assets.py

rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
for t in aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios; do
  cargo build --release -p meow-ffi --target "$t"
done

mkdir -p "$ROOT/dist"
xcodebuild -create-xcframework \
  -library "$ROOT/target/aarch64-apple-ios/release/libmeow_ffi.a" -headers "$ROOT/platforms/ios/include" \
  -library "$ROOT/target/aarch64-apple-ios-sim/release/libmeow_ffi.a" -headers "$ROOT/platforms/ios/include" \
  -library "$ROOT/target/x86_64-apple-ios/release/libmeow_ffi.a" -headers "$ROOT/platforms/ios/include" \
  -output "$ROOT/dist/MeowFFI.xcframework"
echo "OK: $ROOT/dist/MeowFFI.xcframework"

if ! command -v xcodegen >/dev/null 2>&1; then
  echo "提示：未安装 xcodegen，仅生成 XCFramework。安装后可执行：brew install xcodegen" >&2
  exit 0
fi

xcodegen generate -s "$ROOT/platforms/ios/project.yml" -p "$ROOT/platforms/ios"
xcodebuild -project "$ROOT/platforms/ios/MeowBeta.xcodeproj" \
  -scheme MeowBeta -configuration Release -sdk iphoneos \
  -archivePath "$ROOT/dist/MeowBeta.xcarchive" \
  CODE_SIGN_STYLE="${MEOW_CODE_SIGN_STYLE:-Automatic}" \
  DEVELOPMENT_TEAM="${MEOW_DEVELOPMENT_TEAM:-}" \
  archive

if [ -n "${MEOW_DEVELOPMENT_TEAM:-}" ]; then
  xcodebuild -exportArchive -archivePath "$ROOT/dist/MeowBeta.xcarchive" \
    -exportOptionsPlist "$ROOT/platforms/ios/ExportOptions.plist" \
    -exportPath "$ROOT/dist/ios"
  echo "OK: $ROOT/dist/ios/MeowBeta.ipa"
fi
