/* ============================================================
 * MEOW · 扫码登录面板（qr-panel.js）
 * 打开 Edge 登录页后把二维码显示在工具内；点二维码可立即换一张；
 * 每 4s 跟随二维码自动刷新，每 1.5s 检查登录态。
 * 手机确认后自动保存登录态，弹出结果弹窗（由用户手动关闭）。
 * 暴露：window.QrPanel = { init, start, stop, isOpen, showSuccess, closeSuccess }
 * Agent 归属：auth-agent
 * ============================================================ */
(function () {
  'use strict';

  var overlay, img, state, cover, clickHint, successOverlay, successDetail;
  var timerQr = null, timerStatus = null, busy = false, doneCb = null, lastUuid = '';
  var pendingForce = false, spinTimer = null, lastSuccessInfo = null, lastAuth = null;
  var hold, remember, cookieState;
  // 二维码一旦显示就冻结自动更换：避免用户手机扫描过程中图片被 4s 轮询换掉，
  // 导致「要扫两次 / 刷新后再扫一次」。只有过期或用户主动点击才换码。
  var frozen = false;

  function el(id) { return document.getElementById(id); }
  function T(k, p) { try { return window.__i18n ? window.__i18n.t(k, p) : k; } catch (_) { return k; } }
  var apiOverride = null;
  function A() { return apiOverride || window.api || {}; }
  function setState(text, kind) {
    if (!state) return;
    state.textContent = text;
    state.className = 'qr-state' + (kind ? ' ' + kind : '');
  }
  function isOpen() { return !!(overlay && overlay.classList.contains('open')); }
  function open() { if (overlay) overlay.classList.add('open'); }

  function stop() {
    if (timerQr) { clearInterval(timerQr); timerQr = null; }
    if (timerStatus) { clearInterval(timerStatus); timerStatus = null; }
    busy = false; doneCb = null; pendingForce = false; frozen = false;
    if (spinTimer) { clearTimeout(spinTimer); spinTimer = null; }
    if (img) img.classList.remove('spin');
    if (hold) hold.textContent = '';
    if (overlay) overlay.classList.remove('open');
    // 释放承载二维码的后台标签（登录成功后页面已跳转，不影响登录态）
    if (A().releaseQrTab) { try { A().releaseQrTab(); } catch (_) {} }
  }

  function showSuccess(info) {
    if (!successOverlay) return;
    info = info || {};
    lastSuccessInfo = info;
    var titleEl = el('qrSuccessTitle'), bodyEl = el('qrSuccessBody');
    if (titleEl) titleEl.textContent = info.title || T(info.titleKey || 'qr.success.title');
    if (bodyEl) bodyEl.textContent = info.body || T(info.bodyKey || 'qr.success.body');
    if (successDetail) {
      successDetail.textContent = info.error
        ? T('qr.saveFail', { e: info.error })
        : info.already ? T('qr.alreadyLoggedIn')
        : info.skipped ? T('qr.success.nosave')
        : (info.n != null ? T('qr.success.detail', { n: info.n }) : '');
      successDetail.style.color = info.error ? 'var(--red)' : '';
    }
    successOverlay.classList.add('open');
  }
  function closeSuccess() { if (successOverlay) successOverlay.classList.remove('open'); }

  // 扫码成功：先把登录态落盘（这才是「上传」到软件的部分），再弹窗，等用户自己关。
  function persistAndNotify(msg, cb, info) {
    var n = null, err = null, status = null;
    var api = A();
    var wantSave = !!(remember && remember.checked); // Cookie 记录同一页面勾选，默认开
    lastAuth = { called: wantSave && !!api.saveAuth, n: null, error: null, skipped: !wantSave };
    function done() {
      var ok = wantSave ? n != null : true;
      lastAuth = { called: wantSave && !!api.saveAuth, n: n, error: err, status: status, skipped: !wantSave };
      showSuccess({ n: n, error: err, status: status, skipped: !wantSave, already: !!(info && info.already) });
      var finalMsg = !wantSave ? T('qr.success.nosave')
        : ok ? T('qr.success') : T('qr.saveFail', { e: err || T('qr.unknownError') });
      try { if (cb) cb(finalMsg, ok ? 'ok' : 'err', { n: n, status: status, error: err, already: !!(info && info.already) }); } catch (_) {}
    }
    function checkStatus() {
      if (!api.status) return Promise.resolve();
      return api.status().then(function (s) { if (s && s.ok) status = s.data; }).catch(function () {});
    }
    var p = (wantSave && api.saveAuth)
      ? api.saveAuth().then(function (r) {
          if (r && r.ok && r.data && r.data.ok) n = r.data.cookies;
          else err = (r && r.error) || T('qr.unknownError');
        }).catch(function (e) { err = (e && e.message) || String(e); })
      : Promise.resolve();
    p.then(checkStatus).then(done).catch(function (e) {
      err = (e && e.message) || String(e);
      done();
    });
  }

  function finish(msg, info) {
    setState(msg, 'ok');
    var cb = doneCb;
    stop();
    persistAndNotify(msg, cb, info);
  }

  function pollQr(force, manual) {
    if (!isOpen()) return;
    // 自动轮询期间不换码：手机扫码需要几秒，中途换图会导致二次扫描。
    if (!force && !manual && frozen) return;
    if (busy || !A().qrFetch) {
      if (manual && busy) pendingForce = true;
      return;
    }
    busy = true;
    if (manual) { frozen = false; if (hold) hold.textContent = ''; }
    if (manual && img) {
      img.classList.remove('spin');
      void img.offsetWidth; // 重启动画
      img.classList.add('spin');
      if (spinTimer) clearTimeout(spinTimer);
      spinTimer = setTimeout(function () { if (img) img.classList.remove('spin'); }, 600);
      setState(T('qr.refreshing'));
    }
    var p = force ? { forceRefresh: true } : {};
    A().qrFetch(p).then(function (r) {
      busy = false;
      if (!isOpen()) return;
      if (r && r.ok && r.dataUrl) {
        if (force || r.uuid !== lastUuid || !img.getAttribute('src')) {
          img.src = r.dataUrl;
          lastUuid = r.uuid || '';
        }
        if (cover) cover.hidden = !r.expired;
        frozen = !r.expired; // 显示后冻结，直到过期/手动换码
        if (hold) hold.textContent = frozen ? T('qr.hold') : '';
        if (cookieState && remember && remember.checked && !lastAuth) cookieState.textContent = T('qr.cookieStatus');
        setState(T('qr.ready'), 'ok');
      } else if (r && r.loggedIn) {
        finish(T('qr.alreadyLoggedIn'), { already: true });
        return;
      } else {
        setState(T('qr.fail') + '：' + ((r && r.error) || T('qr.unknownError')), 'err');
      }
      flushPending();
    }).catch(function (e) {
      busy = false;
      if (isOpen()) {
        setState(T('qr.fail') + '：' + ((e && e.message) || e), 'err');
        flushPending();
      }
    });
  }
  function flushPending() {
    if (!pendingForce || !isOpen()) return;
    pendingForce = false;
    setTimeout(function () { pollQr(true, true); }, 0);
  }

  function pollStatus() {
    if (!isOpen() || !A().status) return;
    A().status().then(function (r) {
      if (!isOpen()) return;
      var d = r && r.data;
      // 必须真的离开登录页才算成功，避免登录页里的 .header 之类元素误判
      if (r && r.ok && d && d.loggedIn && !/passport|login/i.test(d.url || '')) finish(T('qr.success'));
    }).catch(function () {});
  }

  function start(opts) {
    opts = opts || {};
    doneCb = opts.onDone || null;
    if (!overlay) return;
    closeSuccess();
    open();
    lastUuid = ''; lastAuth = null; frozen = false;
    if (hold) hold.textContent = '';
    if (cookieState && remember && remember.checked) cookieState.textContent = T('qr.cookieStatus');
    if (cover) cover.hidden = true;
    setState(T('qr.fetching'));
    pollQr(false);
    pollStatus();
    if (timerQr) clearInterval(timerQr);
    if (timerStatus) clearInterval(timerStatus);
    timerQr = setInterval(function () { pollQr(false); }, 4000);
    timerStatus = setInterval(pollStatus, 1000);
  }

  function init() {
    overlay = el('qrOverlay');
    if (!overlay) return;
    img = el('qrImg'); state = el('qrState'); cover = el('qrCover'); clickHint = el('qrClickHint');
    hold = el('qrHold'); remember = el('qrRemember'); cookieState = el('qrCookieState');
    var edgeVisible = el('qrEdgeVisible');
    if (edgeVisible) {
      if (A().envInfo) A().envInfo().then(function (env) { edgeVisible.checked = !!(env && env.edgeVisible); }).catch(function () {});
      edgeVisible.onchange = function () {
        if (A().setEdgeVisible) A().setEdgeVisible(edgeVisible.checked).catch(function () {});
      };
    }
    successOverlay = el('qrSuccessOverlay'); successDetail = el('qrSuccessDetail');
    var close = el('qrClose'), cancel = el('qrCancel'), refresh = el('qrRefresh'), openEdge = el('qrOpenEdge');
    if (close) close.onclick = stop;
    if (cancel) cancel.onclick = stop;
    if (refresh) refresh.onclick = function (e) { e.stopPropagation(); pollQr(true, true); };
    // 点二维码本身就换一张：鼠标、触摸、键盘都能触发
    if (img) {
      img.onclick = function () { pollQr(true, true); };
      img.onkeydown = function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pollQr(true, true); }
      };
    }
    if (clickHint) clickHint.onclick = function () { pollQr(true, true); };
    if (cover) cover.addEventListener('click', function () { pollQr(true, true); });
    if (openEdge) openEdge.onclick = function () {
      try { A().openExternal('https://i.chaoxing.com'); } catch (_) {}
    };
    overlay.addEventListener('click', function (e) { if (e.target === overlay) stop(); });
    var successClose = el('qrSuccessClose');
    if (successClose) successClose.onclick = closeSuccess;
    if (successOverlay) successOverlay.addEventListener('click', function (e) {
      if (e.target === successOverlay) closeSuccess();
    });
    if (window.__i18n && window.__i18n.on) window.__i18n.on(function () {
      if (successOverlay && successOverlay.classList.contains('open') && lastSuccessInfo) showSuccess(lastSuccessInfo);
    });
  }

  // 自检入口：模拟一次扫码成功，走同一条「保存登录态 → 弹窗」链路，供自动化验证/演示使用
  function simulateSuccess(opts) {
    if (!overlay) init();
    open();
    finish(T('qr.success'), opts || {});
  }
  function getLastAuth() { return lastAuth; }

  window.QrPanel = {
    init: init, start: start, stop: stop, isOpen: isOpen,
    showSuccess: showSuccess, closeSuccess: closeSuccess,
    simulateSuccess: simulateSuccess, getLastAuth: getLastAuth,
    setApiForTest: function (o) { apiOverride = o; },
  };
})();
