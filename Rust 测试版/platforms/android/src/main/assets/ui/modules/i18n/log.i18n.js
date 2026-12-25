/* MEOW · 运行日志模块语言包（log-agent 独立维护）
 * 日志面板框架文案已在核心 i18n.js；这里放日志行模板等运行时动态文案。 */
(function () {
  'use strict';
  if (!window.__i18n || !window.__i18n.addPack) return;
  var P = {
    'zh-CN': {
      'log.cap.extract': '提取', 'log.cap.detect': '反脚本监测', 'log.cap.monitor': '监测',
      'log.det.header': '【监测】',
      'log.langSwitched': '界面语言已切换为 {lang}，上方历史日志保留原语言。',
      'log.progress.template': '··· {done}/{total}  {label}',
      'log.binSummary.template': '已实时保存 {count} → {dir}（{label}）',
      'log.binPath': '提取文件夹: {path}',
      'log.summary.banner': '━━ {summary} ━━'
    },
    'zh-TW': {
      'log.cap.extract': '擷取', 'log.cap.detect': '反腳本監測', 'log.cap.monitor': '監測',
      'log.det.header': '【監測】',
      'log.langSwitched': '介面語言已切換為 {lang}，上方歷史日誌保留原語言。',
      'log.progress.template': '··· {done}/{total}  {label}',
      'log.binSummary.template': '已即時儲存 {count} → {dir}（{label}）',
      'log.binPath': '擷取資料夾: {path}',
      'log.summary.banner': '━━ {summary} ━━'
    },
    'en': {
      'log.cap.extract': 'Extract', 'log.cap.detect': 'Anti-script monitor', 'log.cap.monitor': 'Monitor',
      'log.det.header': '[Monitor]',
      'log.langSwitched': 'Interface language switched to {lang}; earlier log lines keep their original language.',
      'log.progress.template': '··· {done}/{total}  {label}',
      'log.binSummary.template': 'Saved in real time {count} → {dir} ({label})',
      'log.binPath': 'Extraction folder: {path}',
      'log.summary.banner': '━━ {summary} ━━'
    },
    'ja': {
      'log.cap.extract': '抽出', 'log.cap.detect': 'アンチスクリプト監視', 'log.cap.monitor': '監視',
      'log.det.header': '【監視】',
      'log.langSwitched': '表示言語を {lang} に切り替えました。それ以前のログは元の言語のままです。',
      'log.progress.template': '··· {done}/{total}  {label}',
      'log.binSummary.template': 'リアルタイム保存 {count} → {dir}（{label}）',
      'log.binPath': '抽出フォルダー: {path}',
      'log.summary.banner': '━━ {summary} ━━'
    },
    'ko': {
      'log.cap.extract': '추출', 'log.cap.detect': '안티스크립트 모니터', 'log.cap.monitor': '모니터',
      'log.det.header': '[모니터]',
      'log.langSwitched': '인터페이스 언어가 {lang}(으)로 변경되었습니다. 이전 로그는 원래 언어로 유지됩니다.',
      'log.progress.template': '··· {done}/{total}  {label}',
      'log.binSummary.template': '실시간 저장 {count} → {dir}({label})',
      'log.binPath': '추출 폴더: {path}',
      'log.summary.banner': '━━ {summary} ━━'
    },
    'fr': {
      'log.cap.extract': 'Extraction', 'log.cap.detect': 'Surveillance anti-script', 'log.cap.monitor': 'Surveillance',
      'log.det.header': '[Surveillance]',
      'log.langSwitched': 'Langue de l’interface passée à {lang} ; les journaux précédents conservent leur langue d’origine.',
      'log.progress.template': '··· {done}/{total}  {label}',
      'log.binSummary.template': 'Enregistré en direct {count} → {dir} ({label})',
      'log.binPath': 'Dossier d’extraction : {path}',
      'log.summary.banner': '━━ {summary} ━━'
    },
    'de': {
      'log.cap.extract': 'Extraktion', 'log.cap.detect': 'Anti-Script-Monitor', 'log.cap.monitor': 'Monitor',
      'log.det.header': '[Monitor]',
      'log.langSwitched': 'Oberflächensprache auf {lang} geändert; ältere Protokollzeilen bleiben in ihrer ursprünglichen Sprache.',
      'log.progress.template': '··· {done}/{total}  {label}',
      'log.binSummary.template': 'Live gespeichert {count} → {dir} ({label})',
      'log.binPath': 'Extraktionsordner: {path}',
      'log.summary.banner': '━━ {summary} ━━'
    },
    'es': {
      'log.cap.extract': 'Extracción', 'log.cap.detect': 'Monitor anti-script', 'log.cap.monitor': 'Monitor',
      'log.det.header': '[Monitor]',
      'log.langSwitched': 'Idioma de la interfaz cambiado a {lang}; los registros anteriores conservan su idioma de origen.',
      'log.progress.template': '··· {done}/{total}  {label}',
      'log.binSummary.template': 'Guardado en tiempo real {count} → {dir} ({label})',
      'log.binPath': 'Carpeta de extracción: {path}',
      'log.summary.banner': '━━ {summary} ━━'
    }
  };
  Object.keys(P).forEach(function (lang) { window.__i18n.addPack(lang, P[lang]); });
})();
