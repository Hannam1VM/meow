'use strict';
/* electron-builder afterPack 钩子：把 app.ico（README 中的美少女头像）写入 MEOW.exe 资源。
 * Windows 非管理员环境下 electron-builder 解压 winCodeSign 会因 darwin 符号链接失败，
 * 故 win.signAndEditExecutable 保持 false，改由本钩子在 NSIS/Portable 打包前用 rcedit 单独嵌入图标。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function findRcedit() {
  const base = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'electron-builder', 'Cache', 'winCodeSign');
  if (!base || !fs.existsSync(base)) return null;
  const found = [];
  for (const dir of fs.readdirSync(base)) {
    const p = path.join(base, dir, 'rcedit-x64.exe');
    if (fs.existsSync(p)) found.push({ p, m: fs.statSync(p).mtimeMs });
  }
  found.sort((a, b) => b.m - a.m);
  return found.length ? found[0].p : null;
}

module.exports = async function afterPack(context) {
  if (process.platform !== 'win32') return;
  const appOutDir = context && context.appOutDir;
  const projectDir = (context && context.packager && context.packager.appInfo && context.packager.appInfo.projectDir) || process.cwd();
  if (!appOutDir || !fs.existsSync(appOutDir)) return;
  const icon = path.join(projectDir, 'app.ico');
  const exe = fs.readdirSync(appOutDir).find((f) => /\.exe$/i.test(f) && !/^elevate/i.test(f));
  if (!exe || !fs.existsSync(icon)) return;
  const rcedit = findRcedit();
  if (!rcedit) throw new Error('rcedit-x64.exe not found under %LOCALAPPDATA%/electron-builder/Cache/winCodeSign');
  const target = path.join(appOutDir, exe);
  execFileSync(rcedit, [target, '--set-icon', icon], { stdio: 'pipe' });
  console.log('[afterPack] icon embedded:', target, '<-', icon);
};
