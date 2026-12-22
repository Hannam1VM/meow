/* MEOW 回归：打包后的 MEOW.exe 必须嵌入 README 中的 app.ico（美少女头像），
 * 不能退回 Electron 默认图标。用法：node tests/verify-app-icon.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'results', 'app-icon-verify.json');
const result = { ok: false, errors: [], checks: {} };
function check(name, cond, detail) {
  result.checks[name] = { ok: !!cond, detail: detail == null ? null : String(detail).slice(0, 200) };
  if (!cond) result.errors.push(name + (detail ? ': ' + detail : ''));
}
try {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  check('win-icon-configured', pkg.build && pkg.build.win && pkg.build.win.icon === 'app.ico', pkg.build && pkg.build.win && pkg.build.win.icon);
  check('afterPack-hook-configured', !!(pkg.build && pkg.build.afterPack), pkg.build && pkg.build.afterPack);

  const ico = fs.readFileSync(path.join(ROOT, 'app.ico'));
  const cnt = ico.readUInt16LE(4);
  let frame256 = null;
  for (let i = 0; i < cnt; i++) {
    const o = 6 + i * 16;
    const w = ico[o] || 256, h = ico[o + 1] || 256;
    const size = ico.readUInt32LE(o + 8), off = ico.readUInt32LE(o + 12);
    if (w === 256 && h === 256) frame256 = ico.subarray(off, off + size);
  }
  check('app-ico-has-256-frame', !!(frame256 && frame256.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'), frame256 && frame256.length);

  const exePath = path.join(ROOT, 'dist', 'win-unpacked', 'MEOW.exe');
  if (fs.existsSync(exePath)) {
    const exe = fs.readFileSync(exePath);
    check('exe-embeds-app-ico', !!(frame256 && exe.indexOf(frame256) >= 0), exe.indexOf(frame256));
  } else {
    check('exe-embeds-app-ico', false, 'dist/win-unpacked/MEOW.exe not found; run electron-builder first');
  }
  result.ok = result.errors.length === 0;
} catch (e) {
  result.errors.push('exception: ' + (e && e.stack || e));
} finally {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2), 'utf8');
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
