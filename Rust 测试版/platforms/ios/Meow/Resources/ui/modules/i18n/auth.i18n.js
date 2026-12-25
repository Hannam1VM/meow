/* MEOW · 扫码登录模块语言包（auth-agent 独立维护）
 * 补齐 QR 面板在全部 8 种语言下的文案；注册进 window.__i18n，核心包未覆盖时由这里兜底。 */
(function () {
  'use strict';
  if (!window.__i18n || !window.__i18n.addPack) return;
  var P = {
    'zh-CN': {
      'qr.success.nosave': '已登录（本次未记录 Cookie）',
      'qr.remember': '记录 Cookie', 'qr.remember.d': '扫码后自动保存登录态（默认勾选）', 'qr.cookieStatus': 'Cookie 记录：已就绪', 'qr.hold': '二维码已暂停自动更换，扫码期间不会失效',
      'qr.title': '扫码登录', 'qr.tip': '用学习通 App 扫描二维码，并在手机上点「确认登录」',
      'qr.clickHint': '点二维码可立即换一张', 'qr.fetching': '正在获取二维码…', 'qr.refreshing': '正在换一张…',
      'qr.ready': '二维码已就绪', 'qr.expired': '二维码已失效', 'qr.refresh': '刷新二维码',
      'qr.openEdge': '在 Edge 中打开', 'qr.cancel': '取消', 'qr.success': '扫码成功，登录状态已保存',
      'qr.alreadyLoggedIn': '当前已登录，无需扫码', 'qr.fail': '二维码获取失败', 'qr.unknownError': '未知错误',
      'qr.saveFail': '登录态保存失败：{e}', 'qr.statusFail': '登录状态检测失败：{e}',
      'qr.success.title': '登录成功', 'qr.success.body': '登录状态已写入并自动记住，可以关闭此窗口继续提取。',
      'qr.success.detail': '已保存 {n} 项 cookie', 'qr.success.close': '知道了',
      'qr.already.title': '已登录', 'qr.already.body': '当前登录态已就绪，无需再次扫码。', 'auth.state.ok': '已检测到登录', 'auth.state.err': '检测异常', 'auth.err.value': '错误值：{v}', 'auth.err.reason': '原因：{r}'
    },
    'zh-TW': {
      'qr.success.nosave': '已登入（本次未記錄 Cookie）',
      'qr.remember': '記錄 Cookie', 'qr.remember.d': '掃碼後自動儲存登入狀態（預設勾選）', 'qr.cookieStatus': 'Cookie 記錄：已就緒', 'qr.hold': 'QR 碼已暫停自動更換，掃碼期間不會失效',
      'qr.title': '掃碼登入', 'qr.tip': '用學習通 App 掃描 QR 碼，並在手機上點「確認登入」',
      'qr.clickHint': '點 QR 碼可立即換一張', 'qr.fetching': '正在取得 QR 碼…', 'qr.refreshing': '正在換一張…',
      'qr.ready': 'QR 碼已就緒', 'qr.expired': 'QR 碼已失效', 'qr.refresh': '重新整理 QR 碼',
      'qr.openEdge': '在 Edge 中開啟', 'qr.cancel': '取消', 'qr.success': '掃碼成功，登入狀態已儲存',
      'qr.alreadyLoggedIn': '目前已登入，無需掃碼', 'qr.fail': 'QR 碼取得失敗', 'qr.unknownError': '未知錯誤',
      'qr.saveFail': '登入狀態儲存失敗：{e}', 'qr.statusFail': '登入狀態偵測失敗：{e}',
      'qr.success.title': '登入成功', 'qr.success.body': '登入狀態已寫入並自動記住，可以關閉此視窗繼續擷取。',
      'qr.success.detail': '已儲存 {n} 項 cookie', 'qr.success.close': '知道了',
      'qr.already.title': '已登录', 'qr.already.body': '当前登录态已就绪，无需再次扫码。', 'auth.state.ok': '已检测到登录', 'auth.state.err': '检测异常', 'auth.err.value': '错误值：{v}', 'auth.err.reason': '原因：{r}'
    },
    'en': {
      'qr.success.nosave': 'Signed in (cookie not saved this time)',
      'qr.remember': 'Remember cookie', 'qr.remember.d': 'Save the session automatically after scanning (on by default)', 'qr.cookieStatus': 'Cookie: ready', 'qr.hold': 'Auto-refresh paused so your scan stays valid',
      'qr.title': 'Scan to log in', 'qr.tip': 'Scan the QR code with the Chaoxing app and tap "Confirm login" on your phone',
      'qr.clickHint': 'Click the QR code to get a new one instantly', 'qr.fetching': 'Fetching QR code…', 'qr.refreshing': 'Getting a new code…',
      'qr.ready': 'QR code ready', 'qr.expired': 'QR code expired', 'qr.refresh': 'Refresh QR code',
      'qr.openEdge': 'Open in Edge', 'qr.cancel': 'Cancel', 'qr.success': 'Login successful; session saved',
      'qr.alreadyLoggedIn': 'Already logged in; no need to scan', 'qr.fail': 'Could not fetch QR code', 'qr.unknownError': 'Unknown error',
      'qr.saveFail': 'Failed to save login state: {e}', 'qr.statusFail': 'Failed to check login state: {e}',
      'qr.success.title': 'Login successful', 'qr.success.body': 'Your session has been saved and will be restored next time. You can close this window and continue extracting.',
      'qr.success.detail': '{n} cookies saved', 'qr.success.close': 'Got it',
      'qr.already.title': 'Already logged in', 'qr.already.body': 'Your session is ready; no need to scan again.', 'auth.state.ok': 'Logged in detected', 'auth.state.err': 'Detection failed', 'auth.err.value': 'Error value: {v}', 'auth.err.reason': 'Reason: {r}'
    },
    'ja': {
      'qr.success.nosave': 'ログイン済み（今回は Cookie 未保存）',
      'qr.remember': 'Cookie を保存', 'qr.remember.d': 'スキャン後にログイン状態を自動保存（既定でオン）', 'qr.cookieStatus': 'Cookie 記録：準備完了', 'qr.hold': '自動更新を一時停止しました（スキャン中はコードが変わりません）',
      'qr.title': 'QR でログイン', 'qr.tip': '学習通アプリで QR をスキャンし、スマホで「ログインを確認」をタップしてください',
      'qr.clickHint': 'QR をクリックするとすぐに新しいコードへ', 'qr.fetching': 'QR コードを取得中…', 'qr.refreshing': '新しいコードを取得中…',
      'qr.ready': 'QR コードの準備完了', 'qr.expired': 'QR コードの有効期限切れ', 'qr.refresh': 'QR を更新',
      'qr.openEdge': 'Edge で開く', 'qr.cancel': 'キャンセル', 'qr.success': 'スキャン成功、ログイン状態を保存しました',
      'qr.alreadyLoggedIn': 'すでにログイン済みです', 'qr.fail': 'QR コードの取得に失敗', 'qr.unknownError': '不明なエラー',
      'qr.saveFail': 'ログイン状態の保存に失敗：{e}', 'qr.statusFail': 'ログイン状態の確認に失敗：{e}',
      'qr.success.title': 'ログイン成功', 'qr.success.body': 'ログイン状態は保存され、次回も自動復元されます。このウィンドウを閉じて抽出を続けられます。',
      'qr.success.detail': '{n} 件の cookie を保存', 'qr.success.close': 'わかりました',
      'qr.already.title': 'ログイン済み', 'qr.already.body': '現在のログイン状態は有効です。再スキャンは不要です。', 'auth.state.ok': 'ログインを検出', 'auth.state.err': '検出失敗', 'auth.err.value': 'エラー値: {v}', 'auth.err.reason': '理由: {r}'
    },
    'ko': {
      'qr.success.nosave': '로그인됨(이번에는 Cookie 저장 안 함)',
      'qr.remember': 'Cookie 저장', 'qr.remember.d': '스캔 후 로그인 상태 자동 저장(기본 선택)', 'qr.cookieStatus': 'Cookie 기록: 준비됨', 'qr.hold': '자동 갱신이 일시정지되어 스캔 중 코드가 바뀌지 않습니다',
      'qr.title': 'QR 로 로그인', 'qr.tip': '학습통 앱으로 QR을 스캔한 뒤 휴대폰에서 "로그인 확인"을 누르세요',
      'qr.clickHint': 'QR을 클릭하면 즉시 새 코드로 교체', 'qr.fetching': 'QR 코드 가져오는 중…', 'qr.refreshing': '새 코드 가져오는 중…',
      'qr.ready': 'QR 코드 준비 완료', 'qr.expired': 'QR 코드 만료', 'qr.refresh': 'QR 새로고침',
      'qr.openEdge': 'Edge에서 열기', 'qr.cancel': '취소', 'qr.success': '스캔 성공, 로그인 상태 저장됨',
      'qr.alreadyLoggedIn': '이미 로그인되어 있습니다', 'qr.fail': 'QR 코드 가져오기 실패', 'qr.unknownError': '알 수 없는 오류',
      'qr.saveFail': '로그인 상태 저장 실패: {e}', 'qr.statusFail': '로그인 상태 확인 실패: {e}',
      'qr.success.title': '로그인 성공', 'qr.success.body': '로그인 상태가 저장되어 다음에 자동 복원됩니다. 이 창을 닫고 추출을 계속할 수 있습니다.',
      'qr.success.detail': 'cookie {n}개 저장', 'qr.success.close': '확인',
      'qr.already.title': '이미 로그인됨', 'qr.already.body': '현재 로그인 상태가 유효합니다. 다시 스캔할 필요가 없습니다.', 'auth.state.ok': '로그인 감지됨', 'auth.state.err': '감지 실패', 'auth.err.value': '오류 값: {v}', 'auth.err.reason': '이유: {r}'
    },
    'fr': {
      'qr.success.nosave': 'Connecté (cookie non enregistré cette fois)',
      'qr.remember': 'Enregistrer le cookie', 'qr.remember.d': 'Enregistrer la session après le scan (activé par défaut)', 'qr.cookieStatus': 'Cookie : prêt', 'qr.hold': 'Actualisation automatique suspendue pendant le scan',
      'qr.title': 'Connexion par QR code', 'qr.tip': 'Scannez le QR code avec l’application Chaoxing, puis appuyez sur « Confirmer la connexion » sur votre téléphone',
      'qr.clickHint': 'Cliquez sur le QR code pour en obtenir un nouveau', 'qr.fetching': 'Récupération du QR code…', 'qr.refreshing': 'Nouveau code en cours…',
      'qr.ready': 'QR code prêt', 'qr.expired': 'QR code expiré', 'qr.refresh': 'Actualiser le QR code',
      'qr.openEdge': 'Ouvrir dans Edge', 'qr.cancel': 'Annuler', 'qr.success': 'Scan réussi, session enregistrée',
      'qr.alreadyLoggedIn': 'Déjà connecté, aucun scan nécessaire', 'qr.fail': 'Échec de récupération du QR code', 'qr.unknownError': 'Erreur inconnue',
      'qr.saveFail': 'Échec de l’enregistrement de la session : {e}', 'qr.statusFail': 'Échec de la vérification de la session : {e}',
      'qr.success.title': 'Connexion réussie', 'qr.success.body': 'Votre session est enregistrée et sera restaurée automatiquement. Vous pouvez fermer cette fenêtre et continuer l’extraction.',
      'qr.success.detail': '{n} cookies enregistrés', 'qr.success.close': 'Compris',
      'qr.already.title': 'Déjà connecté', 'qr.already.body': 'Votre session est prête ; inutile de scanner à nouveau.', 'auth.state.ok': 'Connexion détectée', 'auth.state.err': 'Échec de détection', 'auth.err.value': 'Valeur d’erreur : {v}', 'auth.err.reason': 'Raison : {r}'
    },
    'de': {
      'qr.success.nosave': 'Angemeldet (Cookie diesmal nicht gespeichert)',
      'qr.remember': 'Cookie speichern', 'qr.remember.d': 'Sitzung nach dem Scan automatisch speichern (standardmäßig aktiv)', 'qr.cookieStatus': 'Cookie: bereit', 'qr.hold': 'Automatische Aktualisierung pausiert – der Code bleibt gültig',
      'qr.title': 'Per QR-Code anmelden', 'qr.tip': 'Scannen Sie den QR-Code mit der Chaoxing-App und tippen Sie auf dem Handy auf „Anmeldung bestätigen“',
      'qr.clickHint': 'Klicken Sie auf den QR-Code, um sofort einen neuen zu erhalten', 'qr.fetching': 'QR-Code wird geladen…', 'qr.refreshing': 'Neuer Code wird geladen…',
      'qr.ready': 'QR-Code bereit', 'qr.expired': 'QR-Code abgelaufen', 'qr.refresh': 'QR-Code aktualisieren',
      'qr.openEdge': 'In Edge öffnen', 'qr.cancel': 'Abbrechen', 'qr.success': 'Scan erfolgreich, Anmeldung gespeichert',
      'qr.alreadyLoggedIn': 'Bereits angemeldet, kein Scan nötig', 'qr.fail': 'QR-Code konnte nicht geladen werden', 'qr.unknownError': 'Unbekannter Fehler',
      'qr.saveFail': 'Anmeldung konnte nicht gespeichert werden: {e}', 'qr.statusFail': 'Anmeldestatus konnte nicht geprüft werden: {e}',
      'qr.success.title': 'Anmeldung erfolgreich', 'qr.success.body': 'Ihre Anmeldung wurde gespeichert und wird beim nächsten Start wiederhergestellt. Sie können dieses Fenster schließen und fortfahren.',
      'qr.success.detail': '{n} Cookies gespeichert', 'qr.success.close': 'Verstanden',
      'qr.already.title': 'Bereits angemeldet', 'qr.already.body': 'Ihre Anmeldung ist bereit; erneutes Scannen ist nicht nötig.', 'auth.state.ok': 'Anmeldung erkannt', 'auth.state.err': 'Erkennung fehlgeschlagen', 'auth.err.value': 'Fehlerwert: {v}', 'auth.err.reason': 'Grund: {r}'
    },
    'es': {
      'qr.success.nosave': 'Sesión iniciada (cookie no guardado esta vez)',
      'qr.remember': 'Guardar cookie', 'qr.remember.d': 'Guardar la sesión automáticamente tras escanear (activado por defecto)', 'qr.cookieStatus': 'Cookie: listo', 'qr.hold': 'Actualización automática pausada; tu escaneo sigue siendo válido',
      'qr.title': 'Iniciar sesión con QR', 'qr.tip': 'Escanea el código QR con la app de Chaoxing y pulsa «Confirmar inicio de sesión» en el móvil',
      'qr.clickHint': 'Haz clic en el QR para obtener otro al instante', 'qr.fetching': 'Obteniendo código QR…', 'qr.refreshing': 'Obteniendo uno nuevo…',
      'qr.ready': 'Código QR listo', 'qr.expired': 'Código QR caducado', 'qr.refresh': 'Actualizar QR',
      'qr.openEdge': 'Abrir en Edge', 'qr.cancel': 'Cancelar', 'qr.success': 'Escaneo correcto, sesión guardada',
      'qr.alreadyLoggedIn': 'Ya has iniciado sesión, no hace falta escanear', 'qr.fail': 'No se pudo obtener el QR', 'qr.unknownError': 'Error desconocido',
      'qr.saveFail': 'No se pudo guardar la sesión: {e}', 'qr.statusFail': 'No se pudo comprobar la sesión: {e}',
      'qr.success.title': 'Sesión iniciada', 'qr.success.body': 'Tu sesión se ha guardado y se restaurará automáticamente. Puedes cerrar esta ventana y seguir extrayendo.',
      'qr.success.detail': '{n} cookies guardadas', 'qr.success.close': 'Entendido',
      'qr.already.title': 'Ya has iniciado sesión', 'qr.already.body': 'Tu sesión está lista; no hace falta escanear de nuevo.', 'auth.state.ok': 'Sesión detectada', 'auth.state.err': 'Detección fallida', 'auth.err.value': 'Valor de error: {v}', 'auth.err.reason': 'Motivo: {r}'
    }
  };
  Object.keys(P).forEach(function (lang) { window.__i18n.addPack(lang, P[lang]); });
  // 静默/可见 Edge 模式开关文案（默认静默无头，二维码直接抓进软件）
  var VISIBLE = {
    'zh-CN': ['显示 Edge 窗口（关闭静默模式）', '重新阅读并签署条款'],
    'zh-TW': ['顯示 Edge 視窗（關閉靜默模式）', '重新閱讀並簽署條款'],
    'en': ['Show Edge window (disable silent mode)', 'Re-read and sign terms'],
    'ja': ['Edge ウィンドウを表示（サイレント解除）', '規約を再読して署名'],
    'ko': ['Edge 창 표시(자동 모드 해제)', '약관 다시 읽기 및 서명'],
    'fr': ['Afficher la fenêtre Edge (mode silencieux off)', 'Relire et signer les conditions'],
    'de': ['Edge-Fenster anzeigen (stiller Modus aus)', 'Bedingungen erneut lesen und unterschreiben'],
    'es': ['Mostrar ventana de Edge (desactivar modo silencioso)', 'Releer y firmar los términos'],
  };
  Object.keys(VISIBLE).forEach(function (lang) {
    window.__i18n.addPack(lang, { 'qr.edgeVisible': VISIBLE[lang][0], 'terms.reopen': VISIBLE[lang][1] });
  });
})();
