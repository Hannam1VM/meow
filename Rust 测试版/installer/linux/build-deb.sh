#!/usr/bin/env bash
# Linux x64：构建 .deb（需 dpkg-deb），无需 Ruby fpm / 符号链接权限
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cargo build --release -p meow-desktop -p meow-daemon
STAGE="$ROOT/dist/linux-deb"
mkdir -p "$STAGE/DEBIAN" "$STAGE/usr/bin" "$STAGE/usr/share/applications"
cp "$ROOT/installer/linux/DEBIAN/control" "$STAGE/DEBIAN/"
cp "$ROOT/target/release/meow" "$STAGE/usr/bin/meow"
cp "$ROOT/target/release/meow-daemon" "$STAGE/usr/bin/meow-daemon"
cat > "$STAGE/usr/share/applications/meow.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=MEOW Beta
Comment=只读页面题目提取器
Exec=meow
Categories=Education;
Terminal=false
EOF
dpkg-deb --build "$STAGE" "$ROOT/dist/MEOW-v1.1.4-beta-Linux-x64.deb"
echo "OK: $ROOT/dist/MEOW-v1.1.4-beta-Linux-x64.deb"
