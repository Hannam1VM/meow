'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Notification } = require('electron');
const { spawn, execFileSync } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const core = require('./core');
const qrLogin = require('./modules/auth/qr-login');
const catalogDiscovery = require('./modules/catalog/catalog-discovery');
const fontDebug = require('./modules/font/font-debug');
const jobControl = require('./modules/shared/job-control');
const storagePolicy = require('./modules/shared/storage-policy');
const I18N = require('./main-i18n');
const M = (key, params) => I18N.t(key, params);

let win = null;
let splash = null;
let isQuitting = false;
// MD 编辑器只允许写回本次会话明确打开过的文件，防止 renderer 被注入后任意写盘
const writableMdFiles = new Set();

/* ===== 全局任务原则：统一停止信号 + 最小等待心跳 + 已生成即展示 ===== */
function sendToRenderer(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}
// 最小等待原则：任何长等待都按心跳推送可见进度，用户总能看到变化（≤700ms 一次）
function startHeartbeat(label) {
  const first = Date.now();
  const timer = setInterval(() => {
    const elapsed = Date.now() - first;
    sendToRenderer('progress-heartbeat', { label: label || '', elapsed });
  }, jobControl.HEARTBEAT_MS);
  return () => clearInterval(timer);
}

// 暂停 / 停止：对任何提取入口（旧扫描、一键课程、发现规划）一致生效
ipcMain.handle('cancel-extraction', async () => jobControl.stop());
ipcMain.handle('job-status', async () => jobControl.current() || { active: false });
const APP_DIR = path.dirname(process.execPath);            // 便携版：exe 所在目录
const BIN_DIR = path.join(APP_DIR, 'bin');                  // 生成内容统一放这里，绝不覆盖项目源码
const ICON_PATH = path.join(__dirname, 'app.ico');
// 应用文件根目录：便携版是 resources/app，源码运行是 __dirname
const APP_SRC = fs.existsSync(path.join(APP_DIR, 'resources', 'app', 'main.js'))
  ? path.join(APP_DIR, 'resources', 'app')
  : __dirname;
// 更新包默认查找目录
const UPDATE_DIR = path.join(APP_DIR, 'updates');
// 登录态固定落在可写的 userData（app.asar 只读，写进去会报 ENOENT/AUTH_CHECK_FAILED）
const AUTH_FILE = path.join(app.getPath('userData'), '.cx-auth.json');
core.setAuthFile(AUTH_FILE);
const legacyAuth = path.join(APP_SRC, '.cx-auth.json');
const authMigration = core.migrateLegacyAuth([path.join(APP_DIR, '.cx-auth.json'), legacyAuth]);
if (authMigration.migrated) console.log('[MEOW] 登录态已从旧目录迁移到', AUTH_FILE);
// 用户自定义浏览器路径（配置不全的终端可手动指定，不写入源码目录）
const ENV_FILE = path.join(app.getPath('userData'), 'meow-env.json');
function readEnvCfg() { try { return JSON.parse(fs.readFileSync(ENV_FILE, 'utf8')); } catch (_) { return {}; } }
function writeEnvCfg(o) {
  try { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.writeFileSync(ENV_FILE, JSON.stringify({ ...readEnvCfg(), ...o }, null, 2)); return true; }
  catch (_) { return false; }
}
// 存储策略：产品 → 独立提取文件夹（首次安装指向默认目录，可自定义），bin 不再存产品
const storage = storagePolicy.create(app, readEnvCfg, writeEnvCfg);
const EXTRACT_DIR = storage.ensureFirstRun();
ipcMain.handle('set-language', (event, lang) => { I18N.setLang(lang); return { ok: true }; });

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
  // 最小下限 1024×680：保证侦测面板 + 阅读区都有足够呼吸空间，用户不会过头缩小
  const W = Math.max(1024, Math.min(saved && saved.width || 1320, 1920));
  const H = Math.max(680, Math.min(saved && saved.height || 860, 1200));
  win = new BrowserWindow({
    width: W,
    height: H,
    minWidth: 1024,
    minHeight: 680,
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
  const custom = readEnvCfg().browserPath;
  const candidates = [
    custom, process.env.CX_EDGE,
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Microsoft/Edge/Application/msedge.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft/Edge/Application/msedge.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  const found = candidates.find((p) => { try { return fs.existsSync(p); } catch (_) { return false; } });
  if (found) return found;
  // 注册表兜底：HKLM / HKCU App Paths（配置不全的终端常能在这里找到）
  try {
    for (const hive of ['HKLM', 'HKCU']) {
      const out = execFileSync('reg', ['query', `${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe`, '/ve'], { encoding: 'utf8', timeout: 3000, windowsHide: true });
      const m = out.match(/REG_SZ\s+(.+?)\s*$/m);
      if (m && fs.existsSync(m[1].trim())) return m[1].trim();
    }
  } catch (_) {}
  return null;
}

function portReady() {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:9222/json/version', (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

// 等待 9222 /json/list 出现指定的页面（首次启动必须等登录页真正加载出来，避免抓到空页/临时页）
async function waitForEdgePage(matchRe, timeoutMs) {
  const end = Date.now() + (timeoutMs || 8000);
  while (Date.now() < end) {
    try {
      const list = await new Promise((resolve, reject) => {
        const req = http.get('http://127.0.0.1:9222/json/list', (res) => {
          let s = ''; res.on('data', (d) => { s += d; });
          res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(e); } });
        });
        req.setTimeout(1200, () => { req.destroy(); reject(new Error('timeout')); });
        req.on('error', reject);
      });
      if (list.some((p) => p.type === 'page' && matchRe.test(p.url || ''))) return true;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

// 启动带调试端口的专用 Edge：默认无头静默（二维码直接抓进软件，无需弹窗），
// 首次启用若主配置被可见 Edge 占用导致端口不出，自动切备用配置重试；
// 需要手动在浏览器里操作时，可在设置里开启 edgeVisible 或传 opts.visible=true。
let silentEdge = null;
async function ensureEdge(opts) {
  opts = opts || {};
  const visible = opts.visible === true;
  if (await portReady()) return { ok: true, already: true, silent: false };
  const edge = findEdge();
  if (!edge) return { ok: false, message: M('msg.edgeNotFound'), code: 'edge_not_found' };
  const base = path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'cx-edge-profile');
  const profiles = visible ? [base] : [base, base + '-silent'];
  for (let i = 0; i < profiles.length; i++) {
    const profile = profiles[i];
    try { fs.mkdirSync(profile, { recursive: true }); } catch (_) {}
    const args = [
      '--remote-debugging-port=9222',
      '--remote-allow-origins=*',
      '--user-data-dir=' + profile,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=msEdgeFirstRunExperience',
    ];
    if (!visible) args.push('--headless=new', '--disable-gpu');
    args.push('https://i.chaoxing.com');
    try {
      silentEdge = spawn(edge, args, visible
        ? { detached: true, stdio: 'ignore' }
        : { detached: true, stdio: 'ignore', windowsHide: true });
      silentEdge.unref();
    } catch (e) { return { ok: false, message: M('msg.edgeFail', { e: e.message }) }; }
    for (let k = 0; k < 20; k++) {
      await new Promise((r) => setTimeout(r, 500));
      if (await portReady()) {
        const restored = await core.restoreAuth().catch(() => ({ ok: false }));
        await waitForEdgePage(/chaoxing\.com/i, 8000);
        return { ok: true, profile, restored, silent: !visible };
      }
    }
  }
  return { ok: false, message: M('msg.edgeNoPort') };
}
async function ensureSilentEdge() { return await ensureEdge({ visible: false }); }

// 登录入口：默认静默无头启动，返回后二维码已在真实登录页里加载好
ipcMain.handle('launch-edge', async (_e, opts) => {
  const gate = termsGate();
  if (gate) return gate;
  const visible = !!(opts && opts.visible === true) || readEnvCfg().edgeVisible === true;
  const r = await ensureEdge({ visible });
  if (!r.ok) return r;
  if (r.already) return { ok: true, message: M('msg.edgeReady'), silent: false };
  const restored = r.restored || { ok: false };
  const tail = restored.ok ? M('msg.edgeAuthRestored', { n: restored.cookies }) : M('msg.edgeAuthHint');
  return { ok: true, silent: r.silent, message: M('msg.edgeStarted') + tail };
});
ipcMain.handle('set-edge-visible', async (_e, visible) => ({ ok: writeEnvCfg({ edgeVisible: !!visible }), visible: !!visible }));

// 抓取学习通登录页二维码（在工具内直接扫码）；只读取页面图片，不填表单
ipcMain.handle('qr-login-fetch', async (_e, opts) => {
  try { return await qrLogin.fetchQr(opts || {}); }
  catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
});
ipcMain.handle('qr-login-release', async () => {
  try { return await qrLogin.releaseQrTab(); }
  catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
});

/* ==================== 课程发现 / 批量规划 ==================== */
ipcMain.handle('discover-courses', async () => {
  const gate = termsGate();
  if (gate) return gate;
  const ticket = jobControl.begin('discover');
  const stopHeartbeat = startHeartbeat(M('heartbeat.discover'));
  try {
    const ready = await ensureSilentEdge();
    if (!ready.ok) return { ok: false, error: ready.message || M('msg.edgeNoPort'), courses: [] };
    return await catalogDiscovery.discover({
      shouldStop: ticket.shouldStop,
      shouldStopThrow: true,
      onProgress: (done, total, label) => sendToRenderer('discover-progress', { done, total, label }),
    });
  } catch (e) { return { ok: false, error: (e && e.message) || String(e), courses: [] }; }
  finally { stopHeartbeat(); jobControl.reset(); }
});
ipcMain.handle('plan-extraction', async (_e, opts) => {
  const gate = termsGate();
  if (gate) return gate;
  const ticket = jobControl.begin('plan');
  const stopHeartbeat = startHeartbeat(M('heartbeat.plan'));
  try {
    const ready = await ensureSilentEdge();
    if (!ready.ok) return { ok: false, error: ready.message || M('msg.edgeNoPort'), items: [] };
    return await catalogDiscovery.plan(Object.assign({}, opts || {}, {
      shouldStop: ticket.shouldStop,
      shouldStopThrow: true,
      onProgress: (done, total, label) => sendToRenderer('plan-progress', { done, total, label }),
    }));
  } catch (e) { return { ok: false, error: (e && e.message) || String(e), items: [] }; }
  finally { stopHeartbeat(); jobControl.reset(); }
});

/* ==================== 字体加密调试 / 本机反馈 ==================== */
ipcMain.handle('font-inspect', async () => {
  try { return await fontDebug.inspect(); }
  catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
});
ipcMain.handle('font-decode', async (_e, text, fonts) => {
  try { return await fontDebug.decode(text, fonts); }
  catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
});
const FEEDBACK_FILE = path.join(BIN_DIR, 'feedback.json');
ipcMain.handle('feedback-list', async () => {
  try { return { ok: true, items: JSON.parse(fs.readFileSync(FEEDBACK_FILE, 'utf8')) }; }
  catch (_) { return { ok: true, items: [] }; }
});
ipcMain.handle('feedback-save', async (_e, item) => {
  try {
    fs.mkdirSync(BIN_DIR, { recursive: true });
    let items = [];
    try { items = JSON.parse(fs.readFileSync(FEEDBACK_FILE, 'utf8')); } catch (_) {}
    items.push(Object.assign({ time: new Date().toLocaleString('zh-CN', { hour12: false }) }, item || {}));
    fs.writeFileSync(FEEDBACK_FILE, JSON.stringify(items.slice(-200), null, 2), 'utf8');
    return { ok: true, path: FEEDBACK_FILE, count: items.length };
  } catch (e) { return { ok: false, error: e.message }; }
});

/* 首次使用条款签署留痕：写入 userData 的 JSONL 日志，不上传 */
const TERMS_VERSION = '1.1';
const TERMS_LOG = path.join(app.getPath('userData'), 'meow-terms-signatures.jsonl');
function readTermsRecords() {
  try {
    return fs.readFileSync(TERMS_LOG, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  } catch (_) { return []; }
}
function termsAccepted() {
  return readTermsRecords().some((r) => r && r.termsVersion === TERMS_VERSION && r.readComplete === true && r.signature);
}
ipcMain.handle('terms-status', async () => {
  const recs = readTermsRecords();
  return {
    ok: true,
    data: {
      accepted: termsAccepted(), version: TERMS_VERSION,
      count: recs.length,
      signedVersions: [...new Set(recs.map((r) => r.termsVersion).filter(Boolean))],
      log: TERMS_LOG,
    },
  };
});
// 主进程闸门：未签署当前版本条款时，不允许启动 Edge / 发现课程 / 提取
function termsGate() {
  return termsAccepted() ? null : { ok: false, code: 'TERMS_REQUIRED', message: M('msg.termsRequired') };
}
ipcMain.handle('terms-sign', async (_e, payload) => {
  try {
    const signature = String((payload && payload.signature) || '').trim().slice(0, 80);
    if (!signature) return { ok: false, error: '签名不能为空' };
    // 主进程二次把关：必须先读完全文（渲染层滚动到底）才允许留痕
    if (!payload || payload.readComplete !== true) return { ok: false, error: '请先完整阅读用户条款' };
    const rec = {
      ts: new Date().toISOString(), appVersion: app.getVersion(),
      termsVersion: TERMS_VERSION, signature, readComplete: true,
      locale: String((payload && payload.locale) || ''),
    };
    fs.mkdirSync(path.dirname(TERMS_LOG), { recursive: true });
    fs.appendFileSync(TERMS_LOG, JSON.stringify(rec) + '\n', 'utf8');
    return { ok: true, path: TERMS_LOG, version: TERMS_VERSION };
  } catch (e) { return { ok: false, error: e.message }; }
});

/* ==================== 环境与部署 ==================== */
function pyDepsOk(py) {
  return new Promise((resolve) => {
    if (!py) return resolve(false);
    let done = false;
    try {
      const c = spawn(py, ['-c', 'import numpy, PIL, fontTools; print("OK")'], { windowsHide: true });
      const timer = setTimeout(() => { if (!done) { done = true; c.kill(); resolve(false); } }, 8000);
      let out = '';
      c.stdout.on('data', (d) => { out += d.toString(); });
      c.on('error', () => { if (!done) { done = true; clearTimeout(timer); resolve(false); } });
      c.on('close', () => { if (!done) { done = true; clearTimeout(timer); resolve(/OK/.test(out)); } });
    } catch (_) { resolve(false); }
  });
}
ipcMain.handle('env-info', async () => {
  const py = core.pythonBin ? core.pythonBin() : null;
  let fontMaps = 0;
  try { fontMaps = fs.readdirSync(path.join(APP_SRC, 'fonts')).filter((f) => /\.map\.json$/i.test(f)).length; } catch (_) {}
  return {
    ok: true,
    browser: findEdge(), browserPath: (readEnvCfg().browserPath || ''), edgeVisible: readEnvCfg().edgeVisible === true,
    cdp: await portReady(), python: py, deps: await pyDepsOk(py), fontMaps,
    appDir: APP_DIR, binDir: BIN_DIR, extractDir: storage.get().dir, userData: app.getPath('userData'),
  };
});
ipcMain.handle('pick-browser', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: M('msg.pickBrowserTitle'),
    filters: [{ name: 'Browser', extensions: ['exe'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true };
  const p = res.filePaths[0];
  if (!fs.existsSync(p)) return { ok: false, message: M('msg.browserFail', { p }) };
  writeEnvCfg({ browserPath: p });
  return { ok: true, path: p, message: M('msg.browserSaved', { p }) };
});
ipcMain.handle('set-browser-path', async (event, p) => {
  if (!p || !fs.existsSync(p)) return { ok: false, message: M('msg.browserFail', { p: p || '' }) };
  writeEnvCfg({ browserPath: p });
  return { ok: true, path: p, message: M('msg.browserSaved', { p }) };
});
// 一键部署解密环境：pip 安装 numpy / Pillow / fontTools（有 Python 时）
// 失败时自动改用国内镜像重试一次；无 Python 返回可操作指引（前端提供下载入口）
function pipInstall(py, args) {
  return new Promise((resolve) => {
    let out = '';
    try {
      const c = spawn(py, args, { windowsHide: true });
      const timer = setTimeout(() => { c.kill(); resolve({ ok: false, out: out.slice(-400), timeout: true }); }, 150000);
      c.stdout.on('data', (d) => { out += d.toString(); });
      c.stderr.on('data', (d) => { out += d.toString(); });
      c.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, out: e.message }); });
      c.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, out: out.slice(-400) }); });
    } catch (e) { resolve({ ok: false, out: e.message }); }
  });
}
ipcMain.handle('deploy-decipher', async () => {
  const py = core.pythonBin ? core.pythonBin() : null;
  if (!py) return {
    ok: false, code: 'NO_PYTHON', python: '',
    message: M('msg.deployHint') + ' 打开 python.org/downloads 下载并安装 Python 3（安装时勾选 Add Python to PATH），装完点「重新检测」再一键配置。',
  };
  const pkgs = ['numpy', 'Pillow', 'fonttools'];
  let r = await pipInstall(py, ['-m', 'pip', 'install', ...pkgs]);
  if (!r.ok && !r.timeout) {
    // 网络原因导致官方源失败时，自动切清华镜像重试
    r = await pipInstall(py, ['-m', 'pip', 'install', '-i', 'https://pypi.tuna.tsinghua.edu.cn/simple', ...pkgs]);
  }
  if (r.ok) return { ok: true, python: py, message: M('msg.deployOk', { n: 'numpy / Pillow / fontTools' }) };
  return {
    ok: false, code: r.timeout ? 'PIP_TIMEOUT' : 'PIP_FAIL', python: py,
    message: M('msg.deployFail') + (r.timeout ? '安装超时，请检查网络后重试。' : (r.out || '').replace(/\s+/g, ' ').slice(-300)),
  };
});
ipcMain.handle('open-app-dir', async () => { try { await shell.openPath(APP_DIR); return { ok: true, path: APP_DIR }; } catch (e) { return { ok: false, error: e.message }; } });
ipcMain.handle('clear-app-data', async () => {
  const removed = [];
  for (const p of [AUTH_FILE, path.join(APP_SRC, '.cx-auth.json'), path.join(__dirname, '.cx-auth.json'), ENV_FILE]) {
    try { if (fs.existsSync(p)) { fs.unlinkSync(p); removed.push(p); } } catch (_) {}
  }
  return { ok: true, removed, message: removed.length ? M('msg.clearDataDone') : M('msg.noClearData') };
});
ipcMain.handle('open-uninstaller', async () => {
  // 打包版通常把卸载程序放在上级目录（NSIS 安装目录）
  const candidates = [
    path.join(APP_DIR, 'Uninstall MEOW.exe'), path.join(APP_DIR, 'uninstall.exe'),
    path.join(APP_DIR, '..', 'Uninstall MEOW.exe'), path.join(APP_DIR, '..', 'uninstall.exe'),
  ];
  const exe = candidates.find((p) => { try { return fs.existsSync(p); } catch (_) { return false; } });
  if (!exe) return { ok: false, message: 'PORTABLE' };
  try { spawn(exe, [], { detached: true, stdio: 'ignore' }).unref(); return { ok: true, path: exe }; }
  catch (e) { return { ok: false, error: e.message }; }
});

// 登录态路径自检：供验证脚本与设置页确认不落在只读 asar 内
ipcMain.handle('auth-file-info', async () => ({
  ok: true,
  data: { file: core.authFile(), exists: fs.existsSync(core.authFile()), migrated: !!(authMigration && authMigration.migrated) },
}));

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
      if (!seed) return { ok: false, error: M('msg.noSeed') };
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
      if (!seed) return { ok: false, error: M('msg.noSeed') };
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
      if (!seed) return { ok: false, error: M('msg.noSeedHome') };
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
  const gate = termsGate();
  if (gate) return gate;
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

// 批量提取；进度 + 已生成结果实时推送；暂停键对任何入口一致生效
ipcMain.handle('extract', async (event, urls, waitMs, mode, opts) => {
  const gate = termsGate();
  if (gate) return gate;
  const ticket = jobControl.begin(opts && opts.source ? opts.source : 'extract');
  const stopHeartbeat = startHeartbeat(M('heartbeat.extract'));
  try {
    if (opts && opts.source === 'catalog') {
      const ready = await ensureSilentEdge();
      if (!ready.ok) return { ok: false, error: ready.message || M('msg.edgeNoPort'), results: [], stopped: false };
    }
    // 保留计划在结果上的分类标签（章节测试 / 作业 / 考试 / 课程例题），避免结果树全部堆到默认分组
    const metaByUrl = {};
    (opts && Array.isArray(opts.items) ? opts.items : []).forEach((x) => {
      if (x && x.url) metaByUrl[x.url] = x;
    });
    const attachMeta = (r) => {
      const m = metaByUrl[r.input] || {};
      if (m.kind) r.kind = m.kind;
      if (m.title) r.label = m.title;
      if (m.course) r.course = m.course;
      return r;
    };
    // 向导来源按 payload 类型分模式：课程例题保持 'knowledge'（避免跳走已批阅例题 iframe），
    // 章节测验 / 小结 / 练习 / 作业 / 考试允许自动切换含题 tab。
    const effectiveMode = opts && opts.source === 'catalog'
      ? (url) => (metaByUrl[url] && metaByUrl[url].checkKey === 'knowledge' ? 'knowledge' : 'quiz')
      : mode;
    const results = await core.extractBatch(urls, {
      waitMs, mode: effectiveMode, acceptDialog: !!(opts && opts.acceptDialog),
      shouldStop: ticket.shouldStop,
      // 已生成的结果立即展示，不等全部完成（最小等待原则）
      onResult: (result, done, total) => sendToRenderer('result-stream', { result: attachMeta(result), done, total }),
    }, (done, total, label) => sendToRenderer('progress', { done, total, label }));
    (results || []).forEach(attachMeta);
    return { ok: true, results, stopped: !!results.stopped };
  } catch (e) { return { ok: false, error: e.message }; }
  finally { stopHeartbeat(); jobControl.reset(); }
});

// 保存结果到文件（用户选目录）
ipcMain.handle('save-file', async (event, defaultName, content) => {
  const res = await dialog.showSaveDialog(win, {
    title: M('msg.saveTitle'),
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

// 写文件到独立「提取文件夹」分类目录（产品不进 bin/，不覆盖源文件）
function writeResults(files) { return storage.writeResults(files || []); }

// 实时保存：提取完成后自动写入提取文件夹（无对话框）
ipcMain.handle('save-to-bin', async (event, files) => {
  try {
    const r = writeResults(files || []);
    return { ok: true, filePath: r.root, count: r.written.length };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 批量导出（兼容旧调用）：同样写入提取文件夹
ipcMain.handle('save-batch', async (event, files) => {
  try {
    const r = writeResults(files || []);
    return { ok: true, filePath: r.root, count: r.written.length };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 打开提取文件夹（产品目录）
ipcMain.handle('open-bin', async () => {
  try {
    const dir = storage.get().dir;
    fs.mkdirSync(dir, { recursive: true });
    await shell.openPath(dir);
    return { ok: true, filePath: dir };
  } catch (e) { return { ok: false, error: e.message }; }
});

/* ===== 提取文件夹：查看/选择/设置（首次安装默认，可自定义） ===== */
ipcMain.handle('storage-info', async () => {
  const s = storage.get();
  return { ok: true, dir: s.dir, defaultDir: s.defaultDir, isDefault: s.isDefault, binDir: BIN_DIR, appDir: APP_DIR };
});
ipcMain.handle('pick-extract-dir', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: M('msg.pickExtractDirTitle'),
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: storage.get().dir,
  });
  if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true };
  return storage.set(res.filePaths[0]);
});
ipcMain.handle('set-extract-dir', async (event, dir) => storage.set(dir));

// 外链白名单：仅允许 http/https，阻止 renderer 触发 file:// 或自定义协议处理器
ipcMain.handle('open-external', async (event, url) => {
  let u;
  try { u = new URL(String(url || '')); } catch (_) { return { ok: false, error: M('msg.invalidUrl') || 'Invalid URL' }; }
  if (!/^https?:$/i.test(u.protocol)) return { ok: false, error: M('msg.invalidUrl') || 'Invalid URL' };
  try { await shell.openExternal(u.toString()); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});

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
    if (!Notification.isSupported()) return { ok: false, error: M('msg.noNotify') };
    const title = (opts && opts.title) || M('msg.notifyTitle');
    const body = (opts && opts.body) || '';
    const n = new Notification({ title, body, silent: false, urgency: 'normal' });
    n.on('click', () => { if (win && !win.isDestroyed()) { win.show(); win.focus(); } });
    n.show();
    return { ok: true };
  } catch (e) { return { ok: false, error: e.message }; }
});

/* ==================== MD 阅读编辑器 ==================== */
// 把 md 里的相对图片内联为 data URI：安装版/便携版/阅读器浮窗都不依赖相对路径，避免"图片加载失败"。
// content 仍是原文（编辑/保存用），viewContent 仅用于预览渲染。
function inlineMdImages(md, baseDir, altDir) {
  function resolveImage(src) {
    const clean = decodeURIComponent(String(src).split(/[?#]/)[0]);
    const candidates = [path.resolve(baseDir, clean)];
    if (altDir) candidates.push(path.resolve(altDir, clean)); // 内置文档的图路径相对应用根目录
    for (const p of candidates) {
      try { if (fs.existsSync(p) && fs.statSync(p).isFile()) return p; } catch (_) {}
    }
    return null;
  }
  return String(md || '').replace(/!\[([^\]]*)\]\(([^)]+)\)/g, function (whole, alt, src) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src)) return whole;
    try {
      const p = resolveImage(src);
      if (!p) return whole;
      const ext = path.extname(p).toLowerCase();
      const mime = ext === '.png' ? 'image/png'
        : (ext === '.jpg' || ext === '.jpeg') ? 'image/jpeg'
        : ext === '.gif' ? 'image/gif' : ext === '.webp' ? 'image/webp'
        : ext === '.svg' ? 'image/svg+xml' : null;
      if (!mime) return whole;
      return '![' + alt + '](data:' + mime + ';base64,' + fs.readFileSync(p).toString('base64') + ')';
    } catch (_) { return whole; }
  }).replace(/<img\b([^>]*?)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>/gi, function (whole, pre, src, post) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src)) return whole;
    try {
      const p = resolveImage(src);
      if (!p) return whole;
      const ext = path.extname(p).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
        : ext === '.gif' ? 'image/gif' : ext === '.webp' ? 'image/webp' : ext === '.svg' ? 'image/svg+xml' : null;
      if (!mime) return whole;
      return '<img' + pre + ' src="data:' + mime + ';base64,' + fs.readFileSync(p).toString('base64') + '"' + post + '>';
    } catch (_) { return whole; }
  });
}

// 读取本地 md 文件（拖拽打开 / 打开文件）
ipcMain.handle('read-md-file', async (event, filePath) => {
  try {
    if (!filePath) return { ok: false, error: M('msg.noPath') };
    const p = path.resolve(filePath);
    if (!/\.(md|markdown|txt)$/i.test(p)) return { ok: false, error: M('msg.onlyMd') };
    const content = fs.readFileSync(p, 'utf8');
    writableMdFiles.add(p);
    return { ok: true, content, viewContent: inlineMdImages(content, path.dirname(p)), name: path.basename(p), filePath: p };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 打开内置说明文档（按 key，路径基于应用源码目录，只读）
ipcMain.handle('open-doc', async (event, key) => {
  const MAP = {
    readme: 'README.md',
    params: path.join('docs', '参数说明.md'),
    aesthetic: path.join('docs', '审美UI设计.md'),
    index: path.join('docs', '说明索引.md'),
    module: path.join('docs', 'MODULE_MAP.md'),
    algorithm: path.join('docs', '算法说明.md'),
    flow: path.join('docs', 'modules', '业务流程与字体解密.md'),
    rose: path.join('docs', 'modules', 'rose-活体运动公式.md'),
    planning: path.join('docs', '软件企划.md'),
    requirements: path.join('docs', '需求分析.md'),
    terms: path.join('docs', '用户条款.md'),
    privacy: path.join('docs', '隐私与免责声明.md'),
    security: path.join('docs', '安全审查报告.md'),
    // 分类分模块的功能说明（docs/功能说明/）
    features: path.join('docs', '功能说明', '00-功能总览.md'),
    featLogin: path.join('docs', '功能说明', '01-扫码登录.md'),
    featRemember: path.join('docs', '功能说明', '02-记住登录.md'),
    featCatalog: path.join('docs', '功能说明', '03-课程发现向导.md'),
    featExtract: path.join('docs', '功能说明', '04-批量提取.md'),
    featConfig: path.join('docs', '功能说明', '05-提取配置.md'),
    featDetect: path.join('docs', '功能说明', '06-反脚本侦测面板.md'),
    featParams: path.join('docs', '功能说明', '07-参数语义手册.md'),
    featRose: path.join('docs', '功能说明', '08-玫瑰图交互.md'),
    featReader: path.join('docs', '功能说明', '09-MD阅读器.md'),
    featTree: path.join('docs', '功能说明', '10-项目树.md'),
    featLogs: path.join('docs', '功能说明', '11-双日志.md'),
    featFont: path.join('docs', '功能说明', '12-字体解密与反馈.md'),
    featDetach: path.join('docs', '功能说明', '13-面板拖出与停靠.md'),
    featTheme: path.join('docs', '功能说明', '14-主题与多语言.md'),
    featTerms: path.join('docs', '功能说明', '15-首次使用条款.md'),
    featSecurity: path.join('docs', '功能说明', '16-安全与隐私.md'),
    featLinks: path.join('docs', '功能说明', '17-模块联动关系.md'),
    manual: path.join('docs', '功能说明', '18-实机操作手册.md'),
  };
  const rel = MAP[key];
  if (!rel) return { ok: false, error: M('msg.docMissing') || '未知文档' };
  try {
    const p = path.join(APP_SRC, rel);
    const content = fs.readFileSync(p, 'utf8');
    return { ok: true, content, viewContent: inlineMdImages(content, path.dirname(p), APP_SRC), name: path.basename(p), filePath: p };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 选择本地 md 文件
ipcMain.handle('pick-md-file', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: M('msg.openMdTitle'),
    filters: [{ name: 'Markdown / 文本', extensions: ['md', 'markdown', 'txt'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true };
  try {
    const p = path.resolve(res.filePaths[0]);
    const content = fs.readFileSync(p, 'utf8');
    writableMdFiles.add(p);
    return { ok: true, content, viewContent: inlineMdImages(content, path.dirname(p)), name: path.basename(p), filePath: p };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 保存 md 文件（编辑器改动写回）
ipcMain.handle('write-md-file', async (event, filePath, content) => {
  try {
    if (!filePath) return { ok: false, error: '未提供文件路径' };
    const p = path.resolve(filePath);
    if (!writableMdFiles.has(p)) return { ok: false, error: M('msg.docReadOnly') || '该文件不在本次会话可写白名单中' };
    if (!/\.(md|markdown|txt)$/i.test(p)) return { ok: false, error: M('msg.onlyMd') || '仅支持 md 文件' };
    fs.writeFileSync(p, content, 'utf8');
    return { ok: true, filePath: p };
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
    title: M('msg.pickUpdateTitle'),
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
    if (!pkgPath || !fs.existsSync(pkgPath)) return { ok: false, error: M('msg.updateMissing') };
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
      for (const name of fs.readdirSync(src, { withFileTypes: true })) {
        // 拒绝符号链接：避免恶意更新包把外部文件映射进应用目录
        if (name.isSymbolicLink()) continue;
        const s = path.join(src, name.name), d = path.join(dst, name.name);
        if (name.isDirectory()) copyDir(s, d);
        else if (name.isFile()) fs.copyFileSync(s, d);
      }
    };
    copyDir(root, APP_SRC);
    return { ok: true, target: APP_SRC, message: M('msg.applyUpdateTitle') };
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
