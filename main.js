'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Notification } = require('electron');
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const core = require('./core');

let win = null;
let splash = null;
let isQuitting = false;
const APP_DIR = path.dirname(process.execPath);            // 便携版：exe 所在目录
const BIN_DIR = path.join(APP_DIR, 'bin');                  // 生成内容统一放这里，绝不覆盖项目源码
const ICON_PATH = path.join(__dirname, 'app.ico');
// 应用文件根目录：便携版是 resources/app，源码运行是 __dirname
const APP_SRC = fs.existsSync(path.join(APP_DIR, 'resources', 'app', 'main.js'))
  ? path.join(APP_DIR, 'resources', 'app')
  : __dirname;
// 更新包默认查找目录
const UPDATE_DIR = path.join(APP_DIR, 'updates');

function createSplash() {
  splash = new BrowserWindow({
    width: 360, height: 300, frame: false, resizable: false,
    transparent: false, alwaysOnTop: true, center: true,
    icon: ICON_PATH, backgroundColor: '#101010',
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  splash.setMenuBarVisibility(false);
  splash.loadFile(path.join(__dirname, 'splash.html'));
}

function createWindow() {
  // 默认尺寸控制在能让功能页面完整展示的大小；记录上次窗口尺寸
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'meow-win.json'), 'utf8')); } catch (_) {}
  const W = Math.max(960, Math.min(saved && saved.width || 1320, 1920));
  const H = Math.max(640, Math.min(saved && saved.height || 860, 1200));
  win = new BrowserWindow({
    width: W,
    height: H,
    minWidth: 960,
    minHeight: 640,
    show: false,                       // 先隐藏，等加载页展示完再显示，避免闪白/空窗
    title: 'MEOW · 学习通提取器',
    icon: ICON_PATH,
    backgroundColor: '#101010',
    // 无系统标题栏：窗口按钮改为工具栏内自绘的细线图标，与 IDE 风格统一，避免遮挡下方按钮
    titleBarStyle: 'hidden',
    titleBarOverlay: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false,
    },
  });
  win.setMenuBarVisibility(false);
  // 隐藏系统窗口按钮（原按钮浮在工具栏上方会遮挡下方配置行），改由工具栏内自绘细线按钮，保留原生边框可缩放
  try { if (win.setWindowButtonVisibility) win.setWindowButtonVisibility(false); } catch (_) {}
  win.loadFile(path.join(__dirname, 'index.html'));

  // 记住窗口尺寸，供下次打开时完整展示功能页
  const saveWin = () => {
    try {
      if (!win || win.isDestroyed() || win.isMinimized()) return;
      const s = win.getBounds();
      fs.mkdirSync(app.getPath('userData'), { recursive: true });
      fs.writeFileSync(path.join(app.getPath('userData'), 'meow-win.json'), JSON.stringify({ width: s.width, height: s.height }));
    } catch (_) {}
  };
  win.on('resize', saveWin);
  // 原生标题栏点击拖拽 md 文件到窗口：交给渲染进程处理路径
  win.webContents.on('did-attach-webview', () => {});

  win.once('ready-to-show', () => {
    // 加载页至少停留 900ms，让启动动画完整展示，再切到主界面
    setTimeout(() => {
      if (splash && !splash.isDestroyed()) { splash.close(); splash = null; }
      if (win && !win.isDestroyed()) { win.show(); win.focus(); }
    }, 900);
  });

  // 退出确认：交给渲染进程显示自绘弹窗（纯绿白审美，与系统蓝色弹窗区分）
  win.on('close', (e) => {
    if (isQuitting || !win || win.isDestroyed()) return;
    e.preventDefault();
    // 若窗口被最小化，先恢复再弹，保证弹窗可见
    if (win.isMinimized()) win.restore();
    win.webContents.send('ask-exit');
  });
}

app.whenReady().then(() => {
  createSplash();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().filter((w) => w !== splash).length === 0) createWindow();
  });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

function findEdge() {
  const candidates = [
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Microsoft/Edge/Application/msedge.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft/Edge/Application/msedge.exe'),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

function portReady() {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:9222/json/version', (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

// 直接启动带调试端口的 Edge（不再依赖 .bat，避免 shell.openPath 对批处理不可靠）
ipcMain.handle('launch-edge', async () => {
  if (await portReady()) return { ok: true, message: '调试端口已就绪，请直接在已打开的 Edge 里登录学习通。' };
  const edge = findEdge();
  if (!edge) return { ok: false, message: '未找到 Edge 浏览器，请确认已安装 Microsoft Edge。' };
  const profile = path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'cx-edge-profile');
  try { fs.mkdirSync(profile, { recursive: true }); } catch (_) {}
  try {
    const child = spawn(edge, [
      '--remote-debugging-port=9222',
      '--user-data-dir=' + profile,
      '--no-first-run',
      '--no-default-browser-check',
      'https://i.chaoxing.com',
    ], { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (e) { return { ok: false, message: '启动 Edge 失败：' + e.message }; }
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await portReady()) {
      const restored = await core.restoreAuth();
      const tail = restored.ok ? `已自动恢复上次登录态（${restored.cookies} 项 cookie）。` : '请在窗口里扫码登录一次，之后会自动记住。';
      return { ok: true, message: 'Edge 已启动。' + tail };
    }
  }
  return { ok: false, message: 'Edge 已启动但调试端口未就绪。若你之前开过这个专用 Edge，请关闭所有 Edge 窗口后重试。' };
});

// 手动保存/恢复登录态
ipcMain.handle('save-auth', async () => {
  try { return { ok: true, data: await core.saveAuth() }; }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('restore-auth', async () => {
  try { return { ok: true, data: await core.restoreAuth() }; }
  catch (e) { return { ok: false, error: e.message }; }
});

// 状态检测
ipcMain.handle('status', async () => {
  try { return { ok: true, data: await core.checkStatus() }; }
  catch (e) { return { ok: false, error: e.message }; }
});

// 扫描当前章节页左侧目录里的所有测验/考试链接
ipcMain.handle('scan-catalog', async () => {
  try {
    const { browser, ctx } = await core.connect();
    try {
      const seed = ctx.pages().find((p) => /studentstudy|mycourse\/stu/.test(p.url()));
      if (!seed) return { ok: false, error: '请先在 Edge 里打开章节学习页或课程主页章节视图' };
      const off = core.silenceDialogs(seed);
      const r = await core.scanCatalogQuizzes(seed);
      off();
      return r;
    } finally { await browser.close().catch(() => {}); }
  } catch (e) { return { ok: false, error: e.message }; }
});

// 扫描目录里所有知识点（每节课例题，带已批阅答案）
ipcMain.handle('scan-knowledge', async () => {
  try {
    const { browser, ctx } = await core.connect();
    try {
      const seed = ctx.pages().find((p) => /studentstudy|mycourse\/stu/.test(p.url()));
      if (!seed) return { ok: false, error: '请先在 Edge 里打开章节学习页或课程主页章节视图' };
      const off = core.silenceDialogs(seed);
      const r = await core.scanCatalogKnowledge(seed);
      off();
      return r;
    } finally { await browser.close().catch(() => {}); }
  } catch (e) { return { ok: false, error: e.message }; }
});

// 扫描课程主页里的作业/考试列表（已批阅，带正确答案）
ipcMain.handle('scan-homework-exams', async () => {
  try {
    const { browser, ctx } = await core.connect();
    try {
      const seed = ctx.pages().find((p) => /mycourse\/stu|studentstudy/.test(p.url()));
      if (!seed) return { ok: false, error: '请先在 Edge 打开课程主页（网址含 mycourse/stu 或 studentstudy）' };
      const off = core.silenceDialogs(seed);
      const r = await core.scanHomeworkExams(seed);
      off();
      return r;
    } finally { await browser.close().catch(() => {}); }
  } catch (e) { return { ok: false, error: e.message }; }
});

// 列出 Edge 当前打开的学习通页面（免粘贴链接）
ipcMain.handle('list-pages', async () => {
  try { return { ok: true, pages: await core.listOpenPages() }; }
  catch (e) { return { ok: false, error: e.message }; }
});

// 直接读取已打开页面（不重新加载，最省事）
ipcMain.handle('extract-open', async (event, pages, waitMs) => {
  try {
    const results = await core.extractOpenPages(pages, waitMs, (done, total, label) => {
      if (win && !win.isDestroyed()) win.webContents.send('progress', { done, total, label });
    });
    return { ok: true, results };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 标题栏主题跟随（深色/浅色），保持系统窗口按钮与整体风格一致
ipcMain.handle('set-titlebar-theme', (event, theme) => {
  try {
    if (!win || win.isDestroyed()) return { ok: false };
    const dark = theme !== 'light';
    win.setTitleBarOverlay({
      color: dark ? '#101010' : '#f7f8fa',
      symbolColor: dark ? '#c9c9c9' : '#3a4149',
      height: 34,
    });
    return { ok: true };
  } catch (_) { return { ok: false }; }
});

// 批量提取；进度通过 webContents 推送
ipcMain.handle('extract', async (event, urls, waitMs, mode, opts) => {
  try {
    const results = await core.extractBatch(urls, { waitMs, mode, acceptDialog: !!(opts && opts.acceptDialog) }, (done, total, label) => {
      if (win && !win.isDestroyed()) win.webContents.send('progress', { done, total, label });
    });
    return { ok: true, results };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 保存结果到文件（用户选目录）
ipcMain.handle('save-file', async (event, defaultName, content) => {
  const res = await dialog.showSaveDialog(win, {
    title: '保存提取结果',
    defaultPath: path.join(app.getPath('documents'), defaultName),
    filters: [
      { name: 'Markdown', extensions: ['md'] },
      { name: 'JSON', extensions: ['json'] },
      { name: '文本', extensions: ['txt'] },
    ],
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try { fs.writeFileSync(res.filePath, content, 'utf8'); return { ok: true, filePath: res.filePath }; }
  catch (e) { return { ok: false, error: e.message }; }
});

// 写文件到 bin/ 分类目录（生成内容单独存放，绝不覆盖原项目文件）
function writeFilesToBin(files) {
  const written = [];
  const groups = { '课程例题': '课程例题', '作业': '作业', '考试': '考试' };
  files.forEach((f, i) => {
    const sub = groups[f.kind] || '其他';
    const dir = path.join(BIN_DIR, sub);
    fs.mkdirSync(dir, { recursive: true });
    let safe = String(f.name || '').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!safe) safe = `结果_${String(i + 1).padStart(2, '0')}`;
    if (!/\.md$/i.test(safe)) safe += '.md';
    const p = path.join(dir, `${String(i + 1).padStart(2, '0')}_${safe}`);
    fs.writeFileSync(p, f.content || '', 'utf8');
    written.push(p);
  });
  return written;
}

// 实时保存：提取完成后自动写入 bin（无对话框）
ipcMain.handle('save-to-bin', async (event, files) => {
  try {
    const written = writeFilesToBin(files || []);
    return { ok: true, filePath: BIN_DIR, count: written.length };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 批量导出（兼容旧调用）：同样写入 bin
ipcMain.handle('save-batch', async (event, files) => {
  try {
    const written = writeFilesToBin(files || []);
    return { ok: true, filePath: BIN_DIR, count: written.length };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 打开 bin 目录（在资源管理器中查看生成内容）
ipcMain.handle('open-bin', async () => {
  try {
    fs.mkdirSync(BIN_DIR, { recursive: true });
    await shell.openPath(BIN_DIR);
    return { ok: true, filePath: BIN_DIR };
  } catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('open-external', async (event, url) => { await shell.openExternal(url); });

// 后台运行：最小化窗口（提取在主进程异步进行，不阻塞）
ipcMain.handle('window-minimize', async () => {
  if (win && !win.isDestroyed()) win.minimize();
  return { ok: true };
});

// 自绘窗口按钮：最大化 / 还原
ipcMain.handle('window-maximize', async () => {
  if (!win || win.isDestroyed()) return { ok: false, maximized: false };
  if (win.isMaximized()) win.restore(); else win.maximize();
  return { ok: true, maximized: win.isMaximized() };
});

// 自绘窗口按钮：请求关闭（走应用内退出确认弹窗）
ipcMain.handle('window-request-close', async () => {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.webContents.send('ask-exit');
  }
  return { ok: true };
});

// 用户确认退出：标记后真正关闭窗口（此时 close 事件会放行）
ipcMain.on('confirm-quit', () => {
  isQuitting = true;
  if (win && !win.isDestroyed()) win.close();
});

// 桌面通知：提取完成后在右下角弹出（点击可恢复窗口）
ipcMain.handle('notify', async (event, opts) => {
  try {
    if (!Notification.isSupported()) return { ok: false, error: '系统不支持桌面通知' };
    const title = (opts && opts.title) || 'MEOW · 提取完成';
    const body = (opts && opts.body) || '';
    const n = new Notification({ title, body, silent: false, urgency: 'normal' });
    n.on('click', () => { if (win && !win.isDestroyed()) { win.show(); win.focus(); } });
    n.show();
    return { ok: true };
  } catch (e) { return { ok: false, error: e.message }; }
});

/* ==================== MD 阅读编辑器 ==================== */
// 读取本地 md 文件（拖拽打开 / 打开文件）
ipcMain.handle('read-md-file', async (event, filePath) => {
  try {
    if (!filePath) return { ok: false, error: '未提供文件路径' };
    const p = path.resolve(filePath);
    if (!/\.(md|markdown|txt)$/i.test(p)) return { ok: false, error: '仅支持 .md / .txt 文件' };
    const content = fs.readFileSync(p, 'utf8');
    return { ok: true, content, name: path.basename(p), filePath: p };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 选择本地 md 文件
ipcMain.handle('pick-md-file', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: '打开 Markdown 文件',
    filters: [{ name: 'Markdown / 文本', extensions: ['md', 'markdown', 'txt'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true };
  try {
    const p = res.filePaths[0];
    return { ok: true, content: fs.readFileSync(p, 'utf8'), name: path.basename(p), filePath: p };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 保存 md 文件（编辑器改动写回）
ipcMain.handle('write-md-file', async (event, filePath, content) => {
  try {
    if (!filePath) return { ok: false, error: '未提供文件路径' };
    fs.writeFileSync(filePath, content, 'utf8');
    return { ok: true, filePath };
  } catch (e) { return { ok: false, error: e.message }; }
});

/* ==================== 软件更新模块 ==================== */
// 列出 updates 目录里的更新包 + 当前版本
ipcMain.handle('update-info', async () => {
  let pkgs = [];
  try {
    fs.mkdirSync(UPDATE_DIR, { recursive: true });
    pkgs = fs.readdirSync(UPDATE_DIR)
      .filter((f) => /\.(zip|tar\.gz)$/i.test(f))
      .map((f) => {
        const st = fs.statSync(path.join(UPDATE_DIR, f));
        return { name: f, path: path.join(UPDATE_DIR, f), size: st.size, mtime: st.mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch (_) {}
  let pkgVersion = null;
  if (pkgs.length) {
    try {
      // 支持同名 .json manifest 或从 zip 里读取（简单：优先同目录 manifest.json）
      const mf = path.join(UPDATE_DIR, 'manifest.json');
      if (fs.existsSync(mf)) pkgVersion = JSON.parse(fs.readFileSync(mf, 'utf8')).version || null;
    } catch (_) {}
  }
  return {
    ok: true,
    currentVersion: app.getVersion(),
    updateDir: UPDATE_DIR,
    packages: pkgs,
    packageVersion: pkgVersion,
  };
});

// 选择更新包文件
ipcMain.handle('pick-update-package', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: '选择更新包',
    filters: [{ name: '更新包', extensions: ['zip', 'tar.gz', 'gz'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true };
  const p = res.filePaths[0];
  try { fs.mkdirSync(UPDATE_DIR, { recursive: true }); } catch (_) {}
  return { ok: true, path: p, name: path.basename(p) };
});

// 应用更新包：解压覆盖到 APP_SRC，然后重启
ipcMain.handle('apply-update', async (event, pkgPath) => {
  try {
    if (!pkgPath || !fs.existsSync(pkgPath)) return { ok: false, error: '更新包不存在' };
    const tmp = path.join(os.tmpdir(), 'meow-update-' + Date.now());
    fs.mkdirSync(tmp, { recursive: true });

    // 用系统 tar 解压（Windows 10+ 自带 bsdtar，支持 zip 和 tar.gz）
    await new Promise((resolve, reject) => {
      const child = spawn('tar', ['-xf', pkgPath, '-C', tmp], { windowsHide: true });
      let err = '';
      child.stderr.on('data', (d) => { err += d.toString(); });
      child.on('error', (e) => reject(e));
      child.on('close', (code) => code === 0 ? resolve() : reject(new Error(err || ('tar 退出码 ' + code))));
    });

    // 更新包内的文件可能直接平铺，也可能包一层 app/；找到实际内容根
    let root = tmp;
    const entries = fs.readdirSync(tmp);
    if (entries.length === 1 && (entries[0] === 'app' || entries[0] === 'resources') && fs.statSync(path.join(tmp, entries[0])).isDirectory()) {
      root = path.join(tmp, entries[0]);
      if (path.basename(root) === 'resources' && fs.existsSync(path.join(root, 'app'))) root = path.join(root, 'app');
    }

    // 复制文件到应用源码目录（保留目录结构，不删除用户 bin/ 数据）
    const copyDir = (src, dst) => {
      fs.mkdirSync(dst, { recursive: true });
      for (const name of fs.readdirSync(src)) {
        const s = path.join(src, name), d = path.join(dst, name);
        const st = fs.statSync(s);
        if (st.isDirectory()) copyDir(s, d);
        else fs.copyFileSync(s, d);
      }
    };
    copyDir(root, APP_SRC);
    return { ok: true, target: APP_SRC, message: '更新已应用，请在 3 秒后自动重启' };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 重启应用
ipcMain.handle('restart-app', async () => {
  isQuitting = true;
  setTimeout(() => {
    app.relaunch({ args: process.argv.slice(1).concat(['--relaunch']) });
    app.exit(0);
  }, 400);
  return { ok: true };
});

// 打开更新目录
ipcMain.handle('open-update-dir', async () => {
  try {
    fs.mkdirSync(UPDATE_DIR, { recursive: true });
    await shell.openPath(UPDATE_DIR);
    return { ok: true, filePath: UPDATE_DIR };
  } catch (e) { return { ok: false, error: e.message }; }
});
