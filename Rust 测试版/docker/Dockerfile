# MEOW v1.1.4-beta · Linux / Android 多目标构建容器
#
# 重要说明：macOS 无法在 Linux Docker 容器中运行（Apple EULA 禁止非 Apple 硬件运行 macOS，
# 且容器缺少 macOS 内核与 Hypervisor.framework；Xcode 打包/签名必须在 Apple 硬件上）。
# 因此本容器负责 Linux 桌面、Linux .deb 与 Android NDK 交叉编译；
# macOS / iOS 请见 .github/workflows/build.yml 与 scripts/build-macos.sh、scripts/build-ios.sh。
# wry 0.58 / tao 0.38 及其依赖要求 rustc >= 1.92
# 可用 --build-arg RUST_IMAGE=rust:1.100-bookworm 覆盖基础镜像
ARG RUST_IMAGE=rust:1.92-bookworm
FROM ${RUST_IMAGE} AS base

ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential pkg-config ca-certificates curl wget unzip xz-utils zip \
      libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev \
      libayatana-appindicator3-dev librsvg2-dev libssl-dev \
      libx11-dev libxcb1-dev libgl1-mesa-dev \
      dpkg-dev fakeroot patchelf \
    && rm -rf /var/lib/apt/lists/*

# 沿用 rust 官方镜像默认 CARGO_HOME=/usr/local/cargo、RUSTUP_HOME=/usr/local/rustup，
# 避免覆盖后 rustup 找不到已安装的默认工具链。
ENV CARGO_TARGET_DIR=/work/target
RUN printf '[source.crates-io]\nreplace-with = "rsproxy-sparse"\n[source.rsproxy-sparse]\nregistry = "sparse+https://rsproxy.cn/index/"\n' > /usr/local/cargo/config.toml
WORKDIR /work

# ---------------------------------------------------------------------------
# Linux x64：原生 meow-shell (WebKitGTK) + meow-daemon + .deb 安装包
# ---------------------------------------------------------------------------
FROM base AS linux
COPY . /work
RUN cargo build --release -p meow-shell -p meow-daemon -p meow-ffi \
    && bash installer/linux/build-deb.sh \
    && mkdir -p /work/dist/linux-x64 \
    && cp target/release/MEOW-Beta target/release/meow-daemon target/release/libmeow_ffi.so /work/dist/linux-x64/
CMD ["bash", "-c", "ls -lh /work/dist/linux-x64 /work/dist/*.deb"]

# ---------------------------------------------------------------------------
# Android：Android NDK 交叉编译 libmeow_ffi.so（arm64-v8a / armeabi-v7a / x86_64）
# ---------------------------------------------------------------------------
FROM base AS android
ARG ANDROID_NDK_ZIP=android-ndk-r26d-linux.zip
ARG ANDROID_NDK_URL=https://dl.google.com/android/repository/${ANDROID_NDK_ZIP}
ARG ANDROID_NDK_HOME=/opt/android-ndk
ENV ANDROID_NDK_HOME=${ANDROID_NDK_HOME}
RUN curl -fsSL "${ANDROID_NDK_URL}" -o /tmp/ndk.zip \
    && unzip -q /tmp/ndk.zip -d /opt \
    && mv /opt/android-ndk-r26d "${ANDROID_NDK_HOME}" \
    && rm -f /tmp/ndk.zip \
    && rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android \
    && cargo install cargo-ndk --locked
COPY . /work
RUN bash scripts/build-android.sh
CMD ["bash", "-c", "find /work/platforms/android/jniLibs -type f -exec ls -lh {} +"]
