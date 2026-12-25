#!/usr/bin/env bash
# MEOW v1.2 · Android 虚拟手机环境（WSL2 KVM + Docker）
#
# 背景：budtmo/docker-android:emulator_13.0 约 3.3GB，其 blob CDN 在部分网络下
#       被重置/限速到 4KB/s。因此本脚本改用已验证高速的 Google Android SDK 源，
#       在 WSL2 Ubuntu 中安装 Android 13 x86_64(Google Play, 含 ARM 翻译) + KVM，
#       并把本机已装好依赖的 Ubuntu 根文件系统导入为本地 Docker 基础镜像，
#       全流程不依赖 Docker Hub。
#
# 两种等价运行方式：
#   vm-start     直接在 WSL2 KVM 启动 emulator（已验证可用）
#   docker-start 以 --device /dev/kvm + 挂载本地 SDK 启动 docker-android 容器
#
# 用法：
#   bash scripts/docker-android.sh vm-start
#   bash scripts/docker-android.sh docker-build
#   bash scripts/docker-android.sh docker-start
#   bash scripts/docker-android.sh install [APK路径]
#   bash scripts/docker-android.sh probe [秒数]
#   bash scripts/docker-android.sh logs [行数]
#   bash scripts/docker-android.sh screenshot [输出.png]
#   bash scripts/docker-android.sh stop
set -euo pipefail

WSL_DISTRO="${MEOW_WSL_DISTRO:-Ubuntu-24.04}"
AVD="${MEOW_AVD:-meow_play}"
SDK="/opt/android-sdk"
ADB="$SDK/platform-tools/adb"
CONTAINER="${MEOW_ANDROID_CONTAINER:-meow-android}"
IMAGE="${MEOW_ANDROID_IMAGE:-meow/docker-android:13.0}"
BASE_IMAGE="${MEOW_BASE_IMAGE:-meow/ubuntu-base:24.04}"
PORT="${MEOW_ADB_PORT:-5554}"
GPU="${MEOW_GPU:-swiftshader_indirect}"
QA="/mnt/d/meow-android-build/qa"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PKG="com.workbuddy.meow.beta"

wsl_run() { MSYS_NO_PATHCONV=1 wsl -u root -d "$WSL_DISTRO" -- bash -c "$1"; }
wsl_script() { MSYS_NO_PATHCONV=1 wsl -u root -d "$WSL_DISTRO" -- bash -s; }

vm_start() {
  wsl_run "pgrep -f 'qemu-system-x86_64.*-avd $AVD' >/dev/null && { echo 'emulator 已运行'; exit 0; }
    nohup $SDK/emulator/emulator -avd $AVD -no-window -no-snapshot \
      -gpu $GPU -no-audio -no-boot-anim -port $PORT >/tmp/meow-emulator.log 2>&1 &"
  echo "正在启动 $AVD (KVM) ..."
  for i in $(seq 1 90); do
    st=$(wsl_run "$ADB -s emulator-$PORT shell getprop sys.boot_completed 2>/dev/null | tr -d '\r'")
    if [ "$st" = "1" ]; then echo "虚拟手机就绪：emulator-$PORT (Android 13, ${i}s)"; return 0; fi
    sleep 1
  done
  echo "启动超时，请运行 bash scripts/docker-android.sh logs"; exit 1
}

base_image_import() {
  wsl_script <<'EOF'
set -e
service docker start >/dev/null 2>&1 || true
if docker image inspect meow/ubuntu-base:24.04 >/dev/null 2>&1; then
  echo "本地基础镜像已存在：meow/ubuntu-base:24.04"
  exit 0
fi
mkdir -p /opt/meow-docker
cd /
tar --numeric-owner -cf - \
  --exclude='usr/lib/wsl' --exclude='usr/lib/modules' --exclude='usr/src' \
  bin boot etc home lib lib64 root sbin usr | pigz -1 -p 4 > /opt/meow-docker/ubuntu-base.tar.gz
docker import \
  -c 'ENV DEBIAN_FRONTEND=noninteractive' \
  -c 'ENV ANDROID_HOME=/opt/android-sdk' \
  -c 'ENV PATH=/opt/android-sdk/emulator:/opt/android-sdk/platform-tools:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' \
  /opt/meow-docker/ubuntu-base.tar.gz meow/ubuntu-base:24.04
echo "已导入本地基础镜像 meow/ubuntu-base:24.04"
EOF
}

docker_build() {
  base_image_import
  wsl_script <<EOF
set -e
mkdir -p /opt/meow-docker
cat > /opt/meow-docker/Dockerfile <<'DOCKER'
FROM ${BASE_IMAGE}
ENV ANDROID_AVD_HOME=/home/androidusr/.android/avd
ENV ANDROID_HOME=/opt/android-sdk
ENV PATH=/opt/android-sdk/emulator:/opt/android-sdk/platform-tools:\$PATH
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh && \
    mkdir -p /tmp /var/tmp /var/run /var/lock /dev/pts /dev/shm && \
    chmod 1777 /tmp /var/tmp /dev/shm
EXPOSE 5554 5555 6080
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
DOCKER
cat > /opt/meow-docker/entrypoint.sh <<'SH'
#!/usr/bin/env bash
set -e
chmod 666 /dev/kvm 2>/dev/null || true
mkdir -p /home/androidusr/.android/avd
cp -a /opt/android-sdk/avd/meow_play.avd /home/androidusr/.android/avd/
cat > /home/androidusr/.android/avd/meow_play.ini <<'INI'
avd.ini.encoding=UTF-8
path=/home/androidusr/.android/avd/meow_play.avd
target=android-33
INI
chown -R androidusr:androidusr /home/androidusr
su androidusr -c "/opt/android-sdk/emulator/emulator -avd meow_play -no-window -no-snapshot -gpu ${GPU} -no-audio -no-boot-anim -port 5554" &
# 6080 浏览器实时画面预览：无需 Xvfb/noVNC，直接取 adb screencap
python3 - <<'PY' &
import http.server, subprocess, time, os
ADB = "/opt/android-sdk/platform-tools/adb"
IMG = "/tmp/meow-screen.png"
def refresh():
    while True:
        try:
            data = subprocess.check_output([ADB, "-s", "emulator-5554", "exec-out", "screencap", "-p"], timeout=15)
            with open(IMG + ".tmp", "wb") as f: f.write(data)
            os.replace(IMG + ".tmp", IMG)
        except Exception:
            pass
        time.sleep(0.5)
import threading
threading.Thread(target=refresh, daemon=True).start()
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/screen"):
            try:
                data = open(IMG, "rb").read()
                self.send_response(200); self.send_header("Content-Type", "image/png")
                self.send_header("Cache-Control", "no-store"); self.end_headers(); self.wfile.write(data)
            except Exception:
                self.send_error(503)
        else:
            html = b"<html><body style='margin:0;background:#111;display:flex;justify-content:center'><img src='/screen' style='max-width:100vw;height:100vh'></body></html>"
            self.send_response(200); self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers(); self.wfile.write(html)
    def log_message(self, *a): pass
http.server.HTTPServer(("0.0.0.0", 6080), H).serve_forever()
PY
wait
SH
chmod +x /opt/meow-docker/entrypoint.sh
id androidusr >/dev/null 2>&1 || useradd -m -s /bin/bash androidusr
docker build -t '${IMAGE}' /opt/meow-docker
echo "已构建本地镜像 ${IMAGE}"
EOF
}

docker_start() {
  wsl_script <<EOF
set -e
service docker start >/dev/null 2>&1 || true
if ! docker image inspect '$IMAGE' >/dev/null 2>&1; then
  echo "未找到本地镜像 $IMAGE，请先运行 bash scripts/docker-android.sh docker-build"
  exit 1
fi
docker rm -f '$CONTAINER' >/dev/null 2>&1 || true
docker run -d --name '$CONTAINER' \\
  --network host \\
  --device /dev/kvm \\
  -v $SDK:/opt/android-sdk:ro \\
  '$IMAGE'
echo "docker-android 容器已启动：$CONTAINER (host 网络, ADB $PORT/5555, 浏览器预览 6080)"
EOF
}

install_apk() {
  local apk="${1:-$ROOT/dist/v1.2/meow-v1.2-android-arm64.apk}"
  local wsl_apk
  wsl_apk="$(cygpath -w "$apk" | sed 's#\\#/#g; s#^\([A-Za-z]\):#/mnt/\L\1#')"
  wsl_run "service docker start >/dev/null 2>&1 || true; docker ps --format '{{.Names}}' | grep -qx '$CONTAINER' && $ADB connect 127.0.0.1:5555 >/dev/null 2>&1 || true"
  wsl_script <<EOF
set -e
if ! $ADB -s emulator-$PORT install -r '$wsl_apk'; then
  echo '签名不一致，卸载旧包后重装…'
  $ADB -s emulator-$PORT uninstall '$PKG' || true
  $ADB -s emulator-$PORT install '$wsl_apk'
fi
$ADB -s emulator-$PORT shell am force-stop '$PKG' || true
$ADB -s emulator-$PORT logcat -c
$ADB -s emulator-$PORT shell monkey -p '$PKG' -c android.intent.category.LAUNCHER 1
echo 'APK 已安装并启动'
EOF
}

probe() {
  local secs="${1:-20}"
  wsl_script <<EOF
set -e
mkdir -p '$QA'
$ADB -s emulator-$PORT logcat -c
for i in \$(seq 1 $secs); do
  $ADB -s emulator-$PORT exec-out screencap -p > '$QA/frame-\$(printf %03d \$i).png'
  sleep 0.5
done
$ADB -s emulator-$PORT logcat -d -v threadtime > '$QA/logcat.txt'
$ADB -s emulator-$PORT shell dumpsys gfxinfo '$PKG' > '$QA/gfxinfo.txt' || true
echo "采集完成：$QA"
EOF
  echo "Windows 目录：D:/meow-android-build/qa"
}

logs() {
  local lines="${1:-150}"
  wsl_run "$ADB -s emulator-$PORT logcat -d -v threadtime -t $lines | grep -Ei 'Meow|AndroidRuntime|WebView|chromium|OpenGLRenderer|EGL|GLES|Choreographer|Skipped|ANR|FATAL' | tail -$lines"
}

screenshot() {
  local out="${1:-D:/meow-android-build/qa/screen.png}"
  wsl_run "$ADB -s emulator-$PORT exec-out screencap -p > /mnt/d/meow-android-build/qa/_tmp.png"
  cp "/d/meow-android-build/qa/_tmp.png" "$out"
  echo "已保存：$out"
}

repro() {
  # 复现路径：首页 → 条款滚动/签署 → 账密登录面板 → 学习通登录页；连续抓帧 + ANR/掉帧统计
  local out="${1:-D:/meow-android-build/qa/repro}"
  mkdir -p "$out"
  wsl_run "$ADB -s emulator-$PORT logcat -c"
  wsl_run "$ADB -s emulator-$PORT shell am force-stop '$PKG'"
  wsl_run "$ADB -s emulator-$PORT shell monkey -p '$PKG' -c android.intent.category.LAUNCHER 1" >/dev/null 2>&1
  sleep 5
  for step in 1 2 3 4; do
    wsl_run "$ADB -s emulator-$PORT shell input swipe 540 1500 540 750 300"
    sleep 0.6
  done
  wsl_run "$ADB -s emulator-$PORT shell input tap 122 1807"
  wsl_run "$ADB -s emulator-$PORT shell input tap 540 1949"
  wsl_run "$ADB -s emulator-$PORT shell input text DM"
  wsl_run "$ADB -s emulator-$PORT shell input tap 788 2167"
  sleep 2
  wsl_run "$ADB -s emulator-$PORT shell input tap 540 1091"
  sleep 2
  for i in $(seq 1 12); do
    curl -s -o "$out/frame-$(printf %03d $i).png" http://127.0.0.1:6080/screen
  done
  wsl_run "$ADB -s emulator-$PORT logcat -d -v threadtime | grep -E 'ANR in $PKG|FATAL|Choreographer: Skipped|OpenGLRenderer: Davey' | tail -30"
  echo "抓帧输出：$out"
}

stop() {
  wsl_script <<EOF
docker rm -f '$CONTAINER' >/dev/null 2>&1 || true
pkill -f 'qemu-system-x86_64.*-avd $AVD' >/dev/null 2>&1 || true
echo '虚拟手机已停止'
EOF
}

case "${1:-vm-start}" in
  vm-start) vm_start ;;
  docker-build) docker_build ;;
  docker-start) docker_start ;;
  install) install_apk "${2:-}" ;;
  probe) probe "${2:-20}" ;;
  logs) logs "${2:-150}" ;;
  screenshot) screenshot "${2:-}" ;;
  repro) repro "${2:-}" ;;
  stop) stop ;;
  *) echo "用法: $0 {vm-start|docker-build|docker-start|install|probe|logs|screenshot|repro|stop}"; exit 1 ;;
esac
