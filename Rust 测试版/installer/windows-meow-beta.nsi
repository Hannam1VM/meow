; MEOW v1.1.4-beta · Windows NSIS 轻量安装脚本
; 安装/卸载程序与桌面快捷方式均使用与原版逐字节一致的 ui/app.ico
!include "MUI2.nsh"

Name "MEOW Beta"
OutFile "MEOW-v1.1.4-beta-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\MEOW"
InstallDirRegKey HKCU "Software\WorkBuddy\MEOW" "InstallDir"
RequestExecutionLevel user

Icon "..\ui\app.ico"
UninstallIcon "..\ui\app.ico"

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Section "Install"
  SetOutPath "$INSTDIR"
  File "..\dist\windows-x64\MEOW-Beta.exe"
  File "..\dist\windows-x64\meow-daemon.exe"
  File "..\dist\windows-x64\WebView2Loader.dll"
  File "..\dist\windows-x64\meow_ffi.dll"
  WriteRegStr HKCU "Software\WorkBuddy\MEOW" "InstallDir" "$INSTDIR"
  CreateShortcut "$DESKTOP\MEOW Beta.lnk" "$INSTDIR\MEOW-Beta.exe" "" "$INSTDIR\MEOW-Beta.exe" 0
  CreateShortcut "$SMPROGRAMS\MEOW Beta.lnk" "$INSTDIR\MEOW-Beta.exe" "" "$INSTDIR\MEOW-Beta.exe" 0
  WriteUninstaller "$INSTDIR\Uninstall MEOW.exe"
SectionEnd

Section "Uninstall"
  Delete "$INSTDIR\MEOW-Beta.exe"
  Delete "$INSTDIR\meow-daemon.exe"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\meow_ffi.dll"
  Delete "$INSTDIR\Uninstall MEOW.exe"
  Delete "$DESKTOP\MEOW Beta.lnk"
  Delete "$SMPROGRAMS\MEOW Beta.lnk"
  ; 保留 $INSTDIR\updates 与用户配置的提取文件夹，不删除用户数据
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\WorkBuddy\MEOW"
SectionEnd
