# Homebrew formula · MEOW v1.1.4-beta (macOS arm64 / x64)
class Meow < Formula
  desc "MEOW Beta · 只读页面题目提取器（Rust 原生，复用系统浏览器）"
  homepage "https://github.com/Hannam1VM/meow"
  version "1.1.4-beta"
  license "ISC"
  on_macos do
    url "https://github.com/Hannam1VM/meow/releases/download/v1.1.4-beta/MEOW-v1.1.4-beta-macOS.tar.gz"
    depends_on "rust" => :build
  end
  def install
    bin.install "meow"
    bin.install "meow-daemon"
  end
  test do
    assert_match version.to_s, shell_output("#{bin}/meow-daemon --version 2>&1 || true")
  end
end
