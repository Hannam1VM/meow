/* MEOW · 自适应文档资源加载模块（PC / Android / iOS 共用）
 *
 * 解决：Markdown 文档内的相对链接与图片沿用桌面目录（docs/功能说明/13-xxx.md），
 * 在移动端以 <base href="file:///android_asset/mobile-ui/"> 解析会报 ERR_FILE_NOT_FOUND。
 * 本模块按运行环境自动把相对路径解析到正确位置：
 *   - 移动端（Android）：图片 → file:///android_asset/docs/<相对路径>；.md 内链 → 阅读器 docKey
 *   - PC 端（HTTP 本地服务）：图片保留相对路径（主进程已内联 base64）；.md 内链 → 阅读器 docKey
 * 同时向 md-view.js 暴露 prepareMarkdown(md)，两平台共享同一套链接重写逻辑。
 */
(function () {
  'use strict';

  /* 与 crates/meow-ffi/src/lib.rs MOBILE_DOC_MAP 逐项一致 */
  var DOC_MAP = {
    readme: 'README.md', params: 'docs/参数说明.md', aesthetic: 'docs/审美UI设计.md',
    index: 'docs/说明索引.md', module: 'docs/MODULE_MAP.md', algorithm: 'docs/算法说明.md',
    flow: 'docs/modules/业务流程与字体解密.md', rose: 'docs/modules/rose-活体运动公式.md',
    planning: 'docs/软件企划.md', requirements: 'docs/需求分析.md', terms: 'docs/用户条款.md',
    privacy: 'docs/隐私与免责声明.md', security: 'docs/安全审查报告.md',
    features: 'docs/功能说明/00-功能总览.md', featLogin: 'docs/功能说明/01-扫码登录.md',
    featRemember: 'docs/功能说明/02-记住登录.md', featCatalog: 'docs/功能说明/03-课程发现向导.md',
    featExtract: 'docs/功能说明/04-批量提取.md', featConfig: 'docs/功能说明/05-提取配置.md',
    featDetect: 'docs/功能说明/06-反脚本侦测面板.md', featParams: 'docs/功能说明/07-参数语义手册.md',
    featRose: 'docs/功能说明/08-玫瑰图交互.md', featReader: 'docs/功能说明/09-MD阅读器.md',
    featTree: 'docs/功能说明/10-项目树.md', featLogs: 'docs/功能说明/11-双日志.md',
    featFont: 'docs/功能说明/12-字体解密与反馈.md', featDetach: 'docs/功能说明/13-面板拖出与停靠.md',
    featTheme: 'docs/功能说明/14-主题与多语言.md', featTerms: 'docs/功能说明/15-首次使用条款.md',
    featSecurity: 'docs/功能说明/16-安全与隐私.md', featLinks: 'docs/功能说明/17-模块联动关系.md',
    manual: 'docs/功能说明/18-实机操作手册.md'
  };
  var PATH_TO_KEY = Object.create(null);
  Object.keys(DOC_MAP).forEach(function (k) { PATH_TO_KEY[DOC_MAP[k].toLowerCase()] = k; });

  var currentDoc = 'index';
  function detectMode() {
    var href = String(location.href || '');
    if (/^file:\/\/\/android_asset\//i.test(href)) return 'android';
    if (/^file:\/\//i.test(href)) return 'file';
    return 'desktop';
  }
  function setCurrentDoc(key) { if (key) currentDoc = key; }
  function currentPath() { return DOC_MAP[currentDoc] || 'docs/说明索引.md'; }

  function decodePath(p) {
    try { return decodeURIComponent(String(p || '')); } catch (_) { return String(p || ''); }
  }
  function normalize(p) {
    var parts = decodePath(p).replace(/\\/g, '/').split('/');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i];
      if (!seg || seg === '.') continue;
      if (seg === '..') { out.pop(); continue; }
      out.push(seg);
    }
    return out.join('/');
  }
  function docKeyOfPath(p) {
    var norm = normalize(p).replace(/^docs\//, '').toLowerCase();
    if (PATH_TO_KEY[norm]) return PATH_TO_KEY[norm];
    var base = norm.split('/').pop();
    var keys = Object.keys(PATH_TO_KEY);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].split('/').pop() === base) return PATH_TO_KEY[keys[i]];
    }
    return null;
  }
  /** 将文档相对路径解析成平台可用的资源 URL；.md 内链返回 meow-doc://<key>。 */
  function resolve(raw, docKey) {
    var s = String(raw || '').trim();
    if (!s || /^(?:https?:|file:|data:|mailto:|tel:|meow-doc:|#|javascript:)/i.test(s)) return s;
    var clean = s.split('#')[0].split('?')[0];
    var anchor = s.indexOf('#') >= 0 ? s.slice(s.indexOf('#')) : '';
    if (/\.md$/i.test(clean)) {
      var key = docKeyOfPath(clean);
      return key ? 'meow-doc://' + key + anchor : s;
    }
    var base = DOC_MAP[docKey || currentDoc] || currentPath();
    var joined = /^docs\//i.test(clean) ? clean : (base.split('/').slice(0, -1).concat([clean]).join('/'));
    var norm = normalize(joined);
    var mode = detectMode();
    if (mode === 'android' || mode === 'file') {
      // APK 内 assets/docs 即桌面根布局（含 README.md + docs/ 子目录），故再前缀一层 docs/
      return 'file:///android_asset/docs/' + norm + anchor;
    }
    // PC：主进程已把相对图片内联为 data URI，未内联的按 docs/ 绝对路径交给本地服务
    return norm + anchor;
  }
  /** 渲染前重写 Markdown 里的相对图片与 .md 内链；外部链接与 data URI 原样保留。 */
  function prepareMarkdown(md, docKey) {
    var key = docKey || currentDoc;
    return String(md == null ? '' : md)
      .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, function (whole, alt, src) {
        var u = resolve(src, key);
        return u === src ? whole : '![' + alt + '](' + u + ')';
      })
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (whole, label, href) {
        var u = resolve(href, key);
        if (u === href) return whole;
        if (/^meow-doc:\/\//i.test(u)) {
          var target = u.slice(11).split('#')[0];
          return '<a href="#" data-doc="' + target + '">' + label + '</a>';
        }
        return '[' + label + '](' + u + ')';
      })
      .replace(/(<img\b[^>]*\bsrc=["'])([^"']+)(["'])/gi, function (whole, pre, src, post) {
        var u = resolve(src, key);
        return u === src ? whole : pre + u + post;
      })
      .replace(/(<a\b[^>]*\bhref=["'])([^"']+)(["'])/gi, function (whole, pre, href, post) {
        var u = resolve(href, key);
        if (u === href) return whole;
        if (/^meow-doc:\/\//i.test(u)) {
          return pre + '#" data-doc="' + u.slice(11).split('#')[0] + post;
        }
        return pre + u + post;
      });
  }
  /** 绑定阅读器容器的内链点击，跳转到对应文档；PC / 移动端统一入口。 */
  function bindLinks(container, onDocLink) {
    if (!container) return;
    container.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[data-doc]') : null;
      if (!a) return;
      e.preventDefault();
      if (typeof onDocLink === 'function') onDocLink(a.getAttribute('data-doc'));
    });
  }

  window.__meowDocLoader = {
    mode: detectMode, docMap: DOC_MAP, setCurrentDoc: setCurrentDoc,
    currentPath: currentPath, docKeyOfPath: docKeyOfPath, resolve: resolve,
    prepareMarkdown: prepareMarkdown, bindLinks: bindLinks
  };
})();
