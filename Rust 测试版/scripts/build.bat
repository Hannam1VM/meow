@echo off
chcp 65001 >nul
REM MEOW v1.1.4-beta 一键构建（Windows）
REM 若使用 GNU 工具链，CARGO_TARGET_DIR 设为纯 ASCII 路径以避开 MinGW ld 中文路径问题
set "CARGO_TARGET_DIR=%TEMP%\meow-rust-target"
set "RUSTFLAGS=-C dlltool=D:/Dev-Cpp/MinGW64/bin/dlltool.exe"
set "PATH=%USERPROFILE%\.rustup\toolchains\stable-x86_64-pc-windows-gnu\lib\rustlib\x86_64-pc-windows-gnu\bin\self-contained;%USERPROFILE%\.cargo\bin;%PATH%"

cargo +stable-x86_64-pc-windows-gnu test --workspace || exit /b 1
cargo +stable-x86_64-pc-windows-gnu build --release -p meow-shell -p meow-daemon -p meow-ffi -p meow-ohos || exit /b 1

if not exist "dist\windows-x64" mkdir "dist\windows-x64"
copy /Y "%CARGO_TARGET_DIR%\release\MEOW-Beta.exe" "dist\windows-x64\MEOW-Beta.exe" >nul
copy /Y "%CARGO_TARGET_DIR%\release\meow-daemon.exe" "dist\windows-x64\meow-daemon.exe" >nul
copy /Y "%CARGO_TARGET_DIR%\release\meow_ffi.dll" "dist\windows-x64\meow_ffi.dll" >nul
echo.
echo === 成品：dist\windows-x64 ===
dir "dist\windows-x64"
