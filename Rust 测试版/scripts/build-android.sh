#!/usr/bin/env bash
# Android 实编：Rust meow-ffi + NDK clang JNI 胶水库（三 ABI）→ Gradle APK。
# 不依赖 cargo-ndk / CMake，避免中文路径下 CMake 崩溃。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

PYTHON="${PYTHON:-python3}"
if ! command -v "$PYTHON" >/dev/null 2>&1; then PYTHON=python; fi
"$PYTHON" scripts/sync-mobile-assets.py

# 工具链探测：优先环境变量，其次 D:/meow-android-build（Windows 本机实编目录）
TOOL_ROOT="${MEOW_ANDROID_TOOL_ROOT:-/d/meow-android-build}"
winpath() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi
}
if [ -z "${MEOW_ANDROID_HOME:-}" ] && [ -d "$TOOL_ROOT/sdk" ]; then
  export ANDROID_HOME="$(winpath "$TOOL_ROOT/sdk")"
fi
export ANDROID_HOME="${ANDROID_HOME:-$(winpath "${MEOW_ANDROID_HOME:-$TOOL_ROOT/sdk}")}"
export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
if [ -z "${MEOW_ANDROID_NDK_HOME:-}" ] && [ -d "$TOOL_ROOT/android-ndk-r26d" ]; then
  export ANDROID_NDK_HOME="$(winpath "$TOOL_ROOT/android-ndk-r26d")"
fi
if [ -z "${ANDROID_NDK_HOME:-}" ]; then
  echo "ERROR: 请设置 ANDROID_NDK_HOME" >&2; exit 1
fi
if [ -d "$TOOL_ROOT/jdk-17" ]; then
  export JAVA_HOME="$(winpath "$TOOL_ROOT/jdk-17")"
fi
if [ -z "${GRADLE_USER_HOME:-}" ] && [ -d "$TOOL_ROOT/gradle-home" ]; then
  export GRADLE_USER_HOME="$(winpath "$TOOL_ROOT/gradle-home")"
fi
GRADLE_BIN="${GRADLE_BIN:-}"
if [ -z "$GRADLE_BIN" ] && [ -f "$TOOL_ROOT/gradle-8.7/bin/gradle.bat" ]; then
  GRADLE_BIN="$TOOL_ROOT/gradle-8.7/bin/gradle.bat"
fi
if [ -z "$GRADLE_BIN" ]; then GRADLE_BIN="$(command -v gradle || true)"; fi
if [ -z "$GRADLE_BIN" ]; then echo "ERROR: 未找到 Gradle" >&2; exit 1; fi

# Windows 上 cargo 默认 MSVC 与 NDK clang 冲突，使用 GNU 工具链
RUST_TOOLCHAIN="${MEOW_RUST_TOOLCHAIN:-}"
if [ -z "$RUST_TOOLCHAIN" ] && rustup toolchain list 2>/dev/null | grep -q 'stable-x86_64-pc-windows-gnu'; then
  RUST_TOOLCHAIN="+stable-x86_64-pc-windows-gnu"
fi
CARGO="cargo ${RUST_TOOLCHAIN}"
if [ -z "${CARGO_TARGET_DIR:-}" ]; then export CARGO_TARGET_DIR="$ROOT/target"; fi

NDK_BIN="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/windows-x86_64/bin"
if [ ! -d "$NDK_BIN" ]; then
  NDK_BIN="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin"
fi
CLANG="$NDK_BIN/clang.exe"
[ -f "$CLANG" ] || CLANG="$NDK_BIN/clang"
AR="$NDK_BIN/llvm-ar.exe"
[ -f "$AR" ] || AR="$NDK_BIN/llvm-ar"

export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$CLANG"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_AR="$AR"
export CARGO_TARGET_ARMV7_LINUX_ANDROIDEABI_LINKER="$CLANG"
export CARGO_TARGET_ARMV7_LINUX_ANDROIDEABI_AR="$AR"
export CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER="$CLANG"
export CARGO_TARGET_X86_64_LINUX_ANDROID_AR="$AR"

rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android

for spec in \
  "aarch64-linux-android:arm64-v8a:aarch64-linux-android24" \
  "armv7-linux-androideabi:armeabi-v7a:armv7a-linux-androideabi24" \
  "x86_64-linux-android:x86_64:x86_64-linux-android24"; do
  IFS=: read -r target abi clang_target <<< "$spec"
  export RUSTFLAGS="-Clink-arg=--target=$clang_target"
  $CARGO build --release -p meow-ffi --target "$target"
  mkdir -p "$ROOT/platforms/android/jniLibs/$abi"
  cp "$CARGO_TARGET_DIR/$target/release/libmeow_ffi.so" "$ROOT/platforms/android/jniLibs/$abi/"
  "$CLANG" --target="$clang_target" -O2 -fPIC -shared \
    -I"$ROOT/platforms/android/src/main/jni" \
    "$ROOT/platforms/android/src/main/jni/meow_jni.c" \
    -L"$ROOT/platforms/android/jniLibs/$abi" -lmeow_ffi -Wl,--no-as-needed \
    -o "$ROOT/platforms/android/jniLibs/$abi/libmeow_jni.so"
done

# Gradle 打包（默认 release，可用 MEOW_ANDROID_VARIANT=debug 切换）
VARIANT="${MEOW_ANDROID_VARIANT:-release}"
case "$VARIANT" in
  debug) TASK=assembleDebug ;;
  release) TASK=assembleRelease ;;
  *) echo "ERROR: MEOW_ANDROID_VARIANT 仅支持 debug/release" >&2; exit 1 ;;
esac
GRADLE_ARGS=("$TASK" --no-daemon --console=plain)
if [ "$VARIANT" = "release" ] && [ -n "${MEOW_STORE_FILE:-}" ]; then
  GRADLE_ARGS+=(-PMEOW_STORE_FILE="$MEOW_STORE_FILE" \
    -PMEOW_STORE_PASSWORD="$MEOW_STORE_PASSWORD" \
    -PMEOW_KEY_ALIAS="$MEOW_KEY_ALIAS" \
    -PMEOW_KEY_PASSWORD="$MEOW_KEY_PASSWORD")
fi
(cd "$ROOT/platforms/android" && "$GRADLE_BIN" "${GRADLE_ARGS[@]}")

mkdir -p "$ROOT/dist/android"
cp "$ROOT/platforms/android/build/outputs/apk/$VARIANT"/*.apk "$ROOT/dist/android/"
echo "OK: $ROOT/dist/android"
