#!/usr/bin/env bash
# macOS：构建 meow-shell (WKWebView + 内嵌原版 ui/) 与 meow-daemon，打包 .app / .dmg / Homebrew tarball
# 前置：macOS + Xcode Command Line Tools（xcode-select --install）
# 用法：bash scripts/build-macos.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ARCH="$(uname -m)"
case "$ARCH" in arm64) TAG="arm64" ;; x86_64) TAG="x64" ;; *) TAG="$ARCH" ;; esac
APP="$ROOT/dist/MEOW-Beta.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$ROOT/dist/macOS-$TAG"

cargo build --release -p meow-shell -p meow-daemon -p meow-ffi
cp target/release/MEOW-Beta "$APP/Contents/MacOS/MEOW-Beta"
cp target/release/meow-daemon "$APP/Contents/MacOS/meow-daemon"
cp target/release/libmeow_ffi.dylib "$ROOT/dist/macOS-$TAG/" 2>/dev/null || true
cp target/release/MEOW-Beta target/release/meow-daemon "$ROOT/dist/macOS-$TAG/"

# 由原版 ui/app.png 生成 app.icns（不改动原版文件）
if command -v iconutil >/dev/null 2>&1 && command -v sips >/dev/null 2>&1; then
  ICONSET="$ROOT/dist/meow.iconset"
  rm -rf "$ICONSET" && mkdir -p "$ICONSET"
  for sz in 16 32 128 256 512; do
    sips -z "$sz" "$sz" ui/app.png --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null
    sips -z $((sz*2)) $((sz*2)) ui/app.png --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/app.icns"
  rm -rf "$ICONSET"
fi

cat > "$APP/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>MEOW Beta</string>
  <key>CFBundleDisplayName</key><string>MEOW Beta</string>
  <key>CFBundleExecutable</key><string>MEOW-Beta</string>
  <key>CFBundleIdentifier</key><string>com.workbuddy.meow.beta</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.1.4</string>
  <key>CFBundleVersion</key><string>114</string>
  <key>CFBundleIconFile</key><string>app</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key><true/>
    <key>NSAllowsArbitraryLoads</key><true/>
  </dict>
</dict>
</plist>
EOF

# 若要签名：codesign --deep --force --sign "Developer ID Application: xxx" "$APP"
if command -v hdiutil >/dev/null 2>&1; then
  DMG="$ROOT/dist/MEOW-v1.1.4-beta-macOS-$TAG.dmg"
  rm -f "$DMG"
  hdiutil create -volname "MEOW Beta" -srcfolder "$APP" -ov -format UDZO "$DMG"
  echo "OK: $DMG"
fi

tar -czf "$ROOT/dist/MEOW-v1.1.4-beta-macOS.tar.gz" -C "$ROOT/dist/macOS-$TAG" .
echo "OK: $ROOT/dist/MEOW-v1.1.4-beta-macOS.tar.gz"
