/* MEOW Mobile v1.2 · 竖版 / 横屏独立 UI 控制器
 * 所有业务通过 shim.js 的 window.api → MeowIpcBridge → Rust meow-ffi / WebView 运行时。
 */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var state = { tab: 'home', courses: [], results: [], filter: 'all', signed: false, env: null, loggedIn: false, docKey: 'index', docQuery: '' };
  var TERMS_KEY = 'meow.termsAccepted.v1.1';

  /* 与 crates/meow-ffi/src/lib.rs MOBILE_DOC_MAP 逐项对应的 32 篇离线文档 */
  var DOCS = [
    ['index', '说明索引'], ['readme', '项目 README'], ['manual', '实机操作手册'],
    ['terms', '用户条款'], ['privacy', '隐私与免责声明'], ['security', '安全审查报告'],
    ['params', '参数说明'], ['module', '模块地图'], ['aesthetic', '审美 UI 设计'],
    ['algorithm', '算法说明（7/6 定理）'], ['flow', '业务流程与字体解密'], ['rose', '玫瑰图运动公式'],
    ['planning', '软件企划'], ['requirements', '需求分析'], ['features', '功能总览'],
    ['featLogin', '01 扫码登录'], ['featRemember', '02 记住登录'], ['featCatalog', '03 课程发现向导'],
    ['featExtract', '04 批量提取'], ['featConfig', '05 提取配置'], ['featDetect', '06 反脚本侦测面板'],
    ['featParams', '07 参数语义手册'], ['featRose', '08 玫瑰图交互'], ['featReader', '09 MD 阅读器'],
    ['featTree', '10 项目树'], ['featLogs', '11 双日志'], ['featFont', '12 字体解密与反馈'],
    ['featDetach', '13 面板拖出与停靠'], ['featTheme', '14 主题与多语言'], ['featTerms', '15 首次使用条款'],
    ['featSecurity', '16 安全与隐私'], ['featLinks', '17 模块联动关系']
  ];

  function api(method) {
    var args = Array.prototype.slice.call(arguments, 1);
    var fn = window.api && window.api[method];
    if (!fn) return Promise.resolve({ ok: false, error: 'API 不可用: ' + method });
    return Promise.resolve(fn.apply(window.api, args)).catch(function (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    });
  }
  /* 移动端专属原生方法（账密/验证码登录、凭据复用）不走桌面 shim 方法表 */
  var nativeSeq = 900000, nativePending = Object.create(null);
  var shimResolve = window.__meowResolve;
  window.__meowResolve = function (id, resp) {
    if (nativePending[id]) { var f = nativePending[id]; delete nativePending[id]; f(resp); return; }
    if (shimResolve) shimResolve(id, resp);
  };
  function native(method, args) {
    var id = nativeSeq++;
    return new Promise(function (resolve) {
      nativePending[id] = resolve;
      try { window.ipc.postMessage(JSON.stringify({ id: id, method: method, args: args || [] })); }
      catch (e) { delete nativePending[id]; resolve({ ok: false, error: String(e) }); }
    });
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function setPill(text, cls) {
    var el = $('#envPill'); if (!el) return;
    el.textContent = text; el.className = 'pill' + (cls ? ' ' + cls : '');
  }
  function progress(pct) { $$('.progress > i').forEach(function (e) { e.style.width = Math.max(0, Math.min(100, pct)) + '%'; }); }
  function tab(name) {
    state.tab = name;
    $$('.page').forEach(function (p) { p.classList.toggle('active', p.id === 'page-' + name); });
    $$('[data-tab]').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === name); });
    var c = $('#content'); if (c) c.scrollTop = 0;
  }
  function renderMd(md) {
    if (window.__mdview && typeof window.__mdview.render === 'function') {
      try { return window.__mdview.render(String(md || '')); } catch (_) {}
    }
    return '<div class="md">' + esc(md).replace(/\n/g, '<br>') + '</div>';
  }
  function showDoc(title, html) {
    $('#docTitle').textContent = title;
    $('#docBody').innerHTML = html;
    $('#docMask').classList.add('open');
  }
  function closeDoc() { $('#docMask').classList.remove('open'); }

  /* ---------- 说明文档 · 全屏 MD 阅读器（32 篇离线文档） ---------- */
  function renderReaderNav() {
    var q = String(state.docQuery || '').trim().toLowerCase();
    var list = DOCS.filter(function (d) { return !q || d[1].toLowerCase().indexOf(q) >= 0 || d[0].toLowerCase().indexOf(q) >= 0; });
    $('#readerNav').innerHTML = (list.length ? list : DOCS).map(function (d) {
      return '<button data-doc="' + d[0] + '" class="' + (d[0] === state.docKey ? 'on' : '') + '">' + esc(d[1]) + '</button>';
    }).join('');
  }
  function openReader(key) {
    state.docKey = key || 'index';
    if (window.__meowDocLoader) window.__meowDocLoader.setCurrentDoc(state.docKey);
    $('#readerMask').classList.add('open');
    $('#readerContent').innerHTML = '<p class="muted">正在加载文档…</p>';
    $('#readerTitle').textContent = (DOCS.filter(function (d) { return d[0] === state.docKey; })[0] || ['', '说明文档'])[1];
    renderReaderNav();
    return api('openDoc', state.docKey).then(function (r) {
      var md = (r && (r.viewContent || r.content)) || '';
      if (!md) {
        $('#readerContent').innerHTML = '<p class="muted">' + esc((r && r.error) || '文档加载失败，请检查应用资源。') + '</p>';
        return;
      }
      $('#readerContent').innerHTML = renderMd(md);
      $('#readerContent').scrollTop = 0;
    });
  }
  function closeReader() { $('#readerMask').classList.remove('open'); }

  /* ---------- 条款：原生签署记录为准，成功才落本地标记 ---------- */
  function checkTerms() {
    return api('termsStatus').then(function (st) {
      var accepted = !!(st && st.ok && ((st.data && st.data.accepted) || st.accepted));
      var local = false; try { local = localStorage.getItem(TERMS_KEY) === '1'; } catch (_) {}
      state.signed = accepted;
      if (accepted) {
        try { localStorage.setItem(TERMS_KEY, '1'); } catch (_) {}
        $('#termsMask').classList.remove('open');
        renderStatus();
      } else if (!local || accepted === false) {
        openTerms();
      }
    }).catch(function () { openTerms(); });
  }
  function openTerms() {
    var body = $('#termsBody'), pct = $('#termsPct'), agree = $('#termsAgree'), sig = $('#termsSign'), confirm = $('#termsConfirm');
    var readDone = false;
    function unlock() {
      if (readDone) return;
      readDone = true; agree.disabled = false; sig.disabled = false; confirm.disabled = false;
      pct.textContent = '已读完全文';
    }
    function onScroll() {
      if (readDone) return;
      var max = body.scrollHeight - body.clientHeight;
      var p = max <= 8 ? 100 : Math.min(100, Math.round(body.scrollTop / max * 100));
      pct.textContent = p + '%';
      if (p >= 96 || max <= 8) unlock();
    }
    body.onscroll = onScroll;
    agree.checked = false; agree.disabled = true; sig.value = ''; sig.disabled = true;
    confirm.disabled = true; pct.textContent = '0%'; $('#termsState').textContent = '';
    $('#termsMask').classList.add('open');
    api('openDoc', 'terms').then(function (r) {
      var md = (r && (r.viewContent || r.content)) || '';
      body.innerHTML = md ? renderMd(md) : '<p>条款加载失败，请检查应用资源。</p>';
      body.scrollTop = 0; onScroll();
    });
    confirm.onclick = function () {
      var name = String(sig.value || '').trim();
      if (!readDone) { $('#termsState').textContent = '请先把条款滚动到末尾读完'; return; }
      if (!agree.checked || !name) { $('#termsState').textContent = '请先勾选同意并填写签名'; return; }
      confirm.disabled = true; $('#termsState').textContent = '';
      api('termsSign', { signature: name, locale: 'zh-CN', readComplete: true }).then(function (r) {
        if (r && r.ok) {
          state.signed = true;
          try { localStorage.setItem(TERMS_KEY, '1'); } catch (_) {}
          $('#termsMask').classList.remove('open');
          refreshStatus();
        } else {
          $('#termsState').textContent = (r && r.error) || '签署未写入本机，请重试';
          confirm.disabled = false;
        }
      });
    };
    $('#termsCancel').onclick = function () { $('#termsMask').classList.remove('open'); };
  }

  /* ---------- 环境状态（随包预置 Python） ---------- */
  function checkEnv() {
    return api('envInfo').then(function (r) {
      var env = r && (r.data || r);
      state.env = env || {};
      var ok = !!(env && env.python && env.deps);
      var rt = String(env.runtime || 'Python 3.13');
      setPill(ok ? (rt.toLowerCase().startsWith('python') ? rt : 'Python ' + rt) : '环境未就绪', ok ? '' : 'warn');
      $('#envBar').style.width = ok ? '100%' : '38%';
      var lines = [
        'Python 运行时：' + (env.runtime || '检测中'),
        'numpy / fontTools：' + (ok ? '已内置并校验通过' : '校验中或未就绪'),
        '字体反混淆：' + (ok ? '离线可用（内置缓存映射 + 轮廓匹配）' : '不可用'),
        '部署方式：随 APK 预置，首次启动自动布置'
      ];
      if (env.numpy) lines.push('版本：numpy ' + env.numpy + ' · fontTools ' + env.fontTools + ' · 渲染 ' + (env.pillow || 'outline'));
      if (env.error) lines.push('异常：' + env.error);
      $('#envDetail').innerHTML = lines.map(function (l) { return '<div>' + esc(l) + '</div>'; }).join('');
      renderStatus();
    });
  }
  function renderStatus() {
    var env = state.env || {};
    var rows = [
      ['环境', (env.python && env.deps) ? '内置 Python 已就绪' : '环境布置中', (env.python && env.deps) ? 'ok' : 'warn'],
      ['条款', state.signed ? '已签署' : '待签署', state.signed ? 'ok' : 'warn'],
      ['登录', state.loggedIn ? '已登录学习通' : '尚未登录', state.loggedIn ? 'ok' : 'warn'],
      ['数据', '仅保存在本机', '']
    ];
    $('#statusList').innerHTML = rows.map(function (r) {
      return '<div class="row"><div class="txt"><b>' + esc(r[0]) + '</b><small>' + esc(r[1]) + '</small></div><span class="badge ' + r[2] + '">' + (r[2] === 'ok' ? '正常' : r[2] === 'warn' ? '待处理' : '本地') + '</span></div>';
    }).join('');
  }
  function refreshStatus() {
    return api('status').then(function (r) {
      var st = (r && (r.data || r)) || {};
      state.loggedIn = !!(st.loggedIn || st.ok);
      $('#heroKicker').textContent = state.loggedIn ? '已连接学习通' : '等待登录学习通';
      $('#heroSub').textContent = state.loggedIn ? '手机独立版 · 可直接发现与提取' : '支持账密 / 验证码 / 扫码登录';
      $('#btnPrimary').textContent = state.loggedIn ? '发现课程并规划提取' : '登录学习通并发现课程';
      renderStatus();
    });
  }

  /* ---------- 登录 / 课程发现 / 提取 ---------- */
  var loginMode = 'password', loginSubmitting = false;
  function setLoginMode(mode) {
    loginMode = mode;
    $$('#loginTabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.mode === mode); });
    $('#loginPwdPane').style.display = mode === 'password' ? '' : 'none';
    $('#loginCodePane').style.display = mode === 'code' ? '' : 'none';
    $('#loginQrPane').style.display = mode === 'qr' ? '' : 'none';
    $('#loginGo').textContent = mode === 'qr' ? '获取登录二维码' : '打开学习通登录页';
    $('#loginState').textContent = '';
  }
  function doLogin() {
    $('#loginState').textContent = '';
    native('savedCredentials').then(function (r) {
      var c = (r && (r.data || r)) || {};
      if (c.account) $('#loginAccount').value = c.account;
      if (c.password) $('#loginPassword').value = c.password;
      $('#loginRemember').checked = !!c.remember;
      setLoginMode('password');
      $('#loginMask').classList.add('open');
    });
  }
  function closeLogin() {
    loginSubmitting = false;
    $('#loginMask').classList.remove('open');
    native('loginClose');
  }
  function submitLogin() {
    if (loginSubmitting) return;
    var stateEl = $('#loginState');
    if (loginMode === 'qr') {
      $('#loginMask').classList.remove('open');
      $('#jobLabel').textContent = '正在获取学习通登录二维码…'; progress(15);
      return api('qrFetch', true).then(function (r) {
        if (r && r.ok && r.dataUrl) {
          progress(40);
          showDoc('扫码登录', '<p class="muted" style="margin-top:0">使用学习通 App 扫描下方二维码，登录完成后点击「已登录，继续」。</p>' +
            '<div style="text-align:center"><img src="' + esc(r.dataUrl) + '" style="max-width:240px;border-radius:12px" alt="登录二维码"></div>' +
            '<p class="muted" style="font-size:12px">若扫码不便，可回到首页点「登录学习通」改用账密或短信验证码。</p>');
          $('#docOk').onclick = function () { closeDoc(); refreshStatus().then(discover); };
        } else {
          showDoc('登录提示', '<p>' + esc((r && r.error) || '未能获取二维码，请检查网络后重试') + '</p>');
        }
      });
    }
    var account = ($('#loginAccount').value || '').trim();
    var password = $('#loginPassword').value || '';
    var remember = $('#loginRemember').checked;
    if (loginMode === 'password' && (!account || !password)) {
      stateEl.textContent = '请输入学习通账号与密码，或直接切换到「短信验证码」登录。';
      return;
    }
    loginSubmitting = true;
    $('#loginMask').classList.remove('open');
    $('#jobLabel').textContent = loginMode === 'code' ? '正在打开验证码登录页…' : '正在打开学习通登录页…';
    progress(25);
    stateEl.textContent = '';
    native('saveCredentials', [{ account: account, password: password, remember: remember }]);
    return native('loginOpen', [{
      mode: loginMode, account: account, password: password, autoSubmit: loginMode === 'password'
    }]).then(function (r) {
      loginSubmitting = false;
      if (r && r.loggedIn) {
        progress(100);
        $('#jobLabel').textContent = '登录成功，正在发现课程…';
        return refreshStatus().then(discover);
      }
      if (r && r.cancelled) {
        $('#jobLabel').textContent = '已退出登录页，可随时重新登录';
      } else if (r && r.active) {
        $('#jobLabel').textContent = '登录页已打开，请在页面内完成登录';
      } else {
        $('#jobLabel').textContent = '登录未完成';
        showDoc('登录提示', '<p>' + esc((r && r.error) || '登录未完成，请重试或改用短信验证码。') + '</p>');
      }
    }, function () { loginSubmitting = false; });
  }
  function discover() {
    $('#jobLabel').textContent = '正在发现课程与含题页面…'; progress(20);
    return api('discoverCourses').then(function (r) {
      var courses = (r && (r.courses || (r.data && r.data.courses))) || [];
      state.courses = courses;
      var pages = 0;
      courses.forEach(function (c) { pages += (c.items || []).length; });
      $('#statCourses').textContent = courses.length;
      $('#statPages').textContent = pages;
      progress(100);
      $('#jobLabel').textContent = '发现完成：' + courses.length + ' 门课程 / ' + pages + ' 个含题页面';
      renderCourses();
      if (!courses.length) {
        showDoc('发现结果', '<p>当前尚未发现含题页面。请先完成学习通登录，并确认已加入课程。</p>');
      } else {
        tab('courses');
      }
    });
  }
  function renderCourses() {
    var box = $('#courseList');
    var all = [];
    state.courses.forEach(function (c) {
      (c.items || []).forEach(function (it) {
        if (state.filter !== 'all' && (it.kind || '') !== state.filter) return;
        all.push({ course: c.name || c.id, item: it });
      });
    });
    state._flat = all;
    if (!all.length) {
      box.innerHTML = '<div class="empty"><div class="circle"><svg class="ic lg" viewBox="0 0 24 24"><path d="M4 5h16v14H4z"/></svg></div><p>该分类下暂无含题页面</p><button class="btn secondary sm" id="btnEmptyDiscover">去发现课程</button></div>';
      var b = $('#btnEmptyDiscover'); if (b) b.onclick = discover;
      $('#selSummary').textContent = '尚未发现含题页面';
      return;
    }
    box.innerHTML = all.map(function (x, i) {
      var it = x.item, u = it.url || '';
      return '<div class="card tight course"><div class="item-row">' +
        '<input type="checkbox" data-idx="' + i + '" checked>' +
        '<div class="txt"><b>' + esc(it.title || it.label || u) + '</b><small>' + esc(x.course) + '</small></div>' +
        '<span class="badge">' + esc(it.kind || 'quiz') + '</span></div></div>';
    }).join('');
    $('#selSummary').textContent = '共 ' + all.length + ' 个页面，已勾选 ' + all.length + ' 个';
  }
  function extractSelected() {
    var checks = $$('#courseList input[type=checkbox]:checked');
    if (!checks.length) { showDoc('提示', '<p>请先勾选要提取的页面。</p>'); return; }
    var picked = checks.map(function (c) { return (state._flat || [])[Number(c.dataset.idx)]; }).filter(Boolean);
    extractUrls(picked.map(function (x) { return x.item; }));
  }
  function extractUrls(items) {
    var urls = items.map(function (x) { return x.item.url || x.url; });
    if (!urls.length) return;
    $('#jobLabel').textContent = '正在提取 ' + urls.length + ' 个页面…'; progress(10);
    api('extract', urls, 9000, 'knowledge', { items: items }).then(function (r) {
      var res = (r && (r.results || (r.data && r.data.results))) || [];
      state.results = res;
      $('#statResults').textContent = res.length;
      progress(100);
      $('#jobLabel').textContent = '提取完成：' + res.length + ' 个结果';
      renderResults();
      tab('results');
      if (!res.length) showDoc('提取完成', '<p>未获取到题目，请先确认学习通登录态有效。</p>');
    });
  }
  function renderResults() {
    var box = $('#resultList');
    if (!state.results.length) {
      box.innerHTML = '<div class="empty"><div class="circle"><svg class="ic lg" viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z"/></svg></div><p>还没有提取结果</p><button class="btn secondary sm" id="btnGoCourses">前往课程</button></div>';
      var g = $('#btnGoCourses'); if (g) g.onclick = function () { tab('courses'); };
      return;
    }
    box.innerHTML = state.results.map(function (r, i) {
      var qs = r.questions || [];
      var text = qs.map(function (q, j) {
        var ans = q.answer && (q.answer.right || q.answer.answer || '');
        return (j + 1) + '. ' + (q.question || '') + (ans ? '\n答案：' + ans : '');
      }).join('\n\n');
      return '<div class="result-card"><div style="display:flex;gap:8px;align-items:center">' +
        '<div style="flex:1"><b>' + esc(r.title || r.label || '题目结果') + '</b><div class="muted" style="font-size:11px">' + esc(r.course || r.url || '') + '</div></div>' +
        '<span class="badge ok">' + (r.count || qs.length) + ' 题</span></div>' +
        '<pre>' + esc(text || '（暂无题目内容）') + '</pre></div>';
    }).join('');
  }
  function saveBatch() {
    var files = state.results.map(function (r, i) {
      var qs = r.questions || [];
      var body = '# ' + (r.title || 'MEOW 提取结果') + '\n\n来源：' + (r.url || '') + '\n\n' +
        qs.map(function (q, j) {
          var ans = q.answer && (q.answer.right || q.answer.answer || '');
          return (j + 1) + '. ' + (q.question || '') + (ans ? '\n\n正确答案：**' + ans + '**' : '');
        }).join('\n\n');
      return { name: 'MEOW-' + (i + 1) + '-' + String(r.title || '结果').replace(/[\\/:*?"<>|]/g, '_') + '.md', kind: r.kind || '课程例题', content: body };
    });
    if (!files.length) { showDoc('提示', '<p>暂无结果可保存。</p>'); return; }
    api('saveBatch', files).then(function (r) {
      var d = (r && (r.data || r)) || {};
      showDoc('保存成功', '<p>已保存 ' + files.length + ' 个 Markdown 文件到：</p><p class="mono">' + esc(d.dir || '文档/MEOW') + '</p>');
    });
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    $$('[data-tab]').forEach(function (b) { b.onclick = function () { tab(b.dataset.tab); }; });
    $$('[data-go]').forEach(function (b) { b.onclick = function () { tab(b.dataset.go); }; });
    $('#btnTheme').onclick = function () {
      var cur = document.documentElement.dataset.theme || 'light';
      var next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('meow.theme', next); } catch (_) {}
    };
    $('#btnPrimary').onclick = function () {
      if (!state.signed) { openTerms(); return; }
      if (!state.loggedIn) doLogin(); else discover();
    };
    $('#btnDiscover').onclick = function () { if (!state.signed) openTerms(); else discover(); };
    $('#btnExtractQuick').onclick = function () { tab('courses'); };
    $('#btnExtractSelected').onclick = extractSelected;
    $('#btnSelectAll').onclick = function () { $$('#courseList input[type=checkbox]').forEach(function (c) { c.checked = true; }); renderCourses(); };
    $('#btnSelectNone').onclick = function () { $$('#courseList input[type=checkbox]').forEach(function (c) { c.checked = false; }); renderCourses(); };
    $('#courseChips').onclick = function (e) {
      var b = e.target.closest('.chip'); if (!b) return;
      $$('#courseChips .chip').forEach(function (x) { x.classList.toggle('on', x === b); });
      state.filter = b.dataset.filter; renderCourses();
    };
    $('#btnSaveBatch').onclick = saveBatch;
    $('#btnOpenDir').onclick = function () { api('openBin'); };
    $('#btnEnvCheck').onclick = function () { tab('me'); checkEnv(); };
    $('#btnRecheckEnv').onclick = function () { checkEnv(); showDoc('环境检测', '<p>已重新读取内置 Python 环境状态，详情见「我的」页。</p>'); };
    $('#btnClearData').onclick = function () { api('clearAppData').then(function () { showDoc('已清空', '<p>提取目录已清空。</p>'); }); };
    $('#btnReopenTerms').onclick = openTerms;
    $('#btnOpenReader').onclick = function () { openReader('index'); };
    $('#btnDetectHelp').onclick = function () { openReader('featDetect'); };
    $('#docMenu').onclick = function (e) {
      var row = e.target.closest('[data-doc]'); if (!row) return;
      openReader(row.dataset.doc);
    };
    $('#readerNav').onclick = function (e) {
      var b = e.target.closest('button[data-doc]'); if (!b) return;
      openReader(b.dataset.doc);
    };
    if (window.__meowDocLoader) {
      window.__meowDocLoader.bindLinks($('#readerContent'), function (k) { if (k) openReader(k); });
      window.__meowDocLoader.bindLinks($('#docBody'), function (k) { if (k) openReader(k); });
    }
    $('#readerSearch').oninput = function (e) { state.docQuery = e.target.value; renderReaderNav(); };
    $('#readerBack').onclick = function () { openReader('index'); };
    $('#readerClose').onclick = closeReader;
    $('#readerDone').onclick = closeReader;
    $('#readerIndex').onclick = function () { openReader('index'); };
    $('#readerMask').onclick = function (e) { if (e.target === this) closeReader(); };
    $('#docClose').onclick = closeDoc; $('#docOk').onclick = closeDoc;
    $('#docMask').onclick = function (e) { if (e.target === this) closeDoc(); };
    $('#loginTabs').onclick = function (e) {
      var b = e.target.closest('button[data-mode]'); if (b) setLoginMode(b.dataset.mode);
    };
    $('#loginGo').onclick = submitLogin;
    $('#loginCancel').onclick = closeLogin;
    $('#loginClose').onclick = closeLogin;
    $('#loginMask').onclick = function (e) { if (e.target === this) closeLogin(); };
  }
  function boot() {
    try {
      var t = localStorage.getItem('meow.theme');
      if (t) document.documentElement.dataset.theme = t;
    } catch (_) {}
    if (window.__i18n && window.__i18n.init) window.__i18n.init();
    bind();
    try { if (window.DetPanel && window.DetPanel.init) window.DetPanel.init(); } catch (e) { console.error('[DetPanel]', e); }
    renderCourses(); renderResults(); renderStatus();
    checkEnv(); refreshStatus(); checkTerms();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
