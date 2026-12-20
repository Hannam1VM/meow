/* MEOW · 主进程文案（消息走 IPC 返回给渲染进程显示）
 * 只放 main.js 会输出给用户看的文案，避免主进程出现硬编码中文。 */
'use strict';
const DICT = {
  'zh-CN': {
    'msg.edgeReady': '调试端口已就绪，请直接在已打开的 Edge 里登录学习通。',
    'msg.edgeNotFound': '未找到 Edge 浏览器，请确认已安装 Microsoft Edge，或在「环境与部署」里指定浏览器路径。',
    'msg.edgeFail': '启动 Edge 失败：{e}', 'msg.edgeStarted': 'Edge 已启动。',
    'msg.edgeAuthRestored': '已自动恢复上次登录态（{n} 项 cookie）。', 'msg.edgeAuthHint': '请在窗口里扫码登录一次，之后会自动记住。',
    'msg.edgeNoPort': 'Edge 已启动但调试端口未就绪。若你之前开过这个专用 Edge，请关闭所有 Edge 窗口后重试。',
    'msg.noSeed': '请先在 Edge 里打开章节学习页或课程主页章节视图',
    'msg.noSeedHome': '请先在 Edge 打开课程主页（网址含 mycourse/stu 或 studentstudy）',
    'msg.loginPage': '当前是登录页，请先登录学习通', 'msg.loginNeeded': '该页面是登录页，请先登录学习通',
    'msg.cdpNoCtx': 'CDP 连接无可用 context', 'msg.saveTitle': '保存提取结果', 'msg.openMdTitle': '打开 Markdown 文件',
    'msg.pickUpdateTitle': '选择更新包', 'msg.pickBrowserTitle': '选择浏览器可执行文件',
    'msg.noNotify': '系统不支持桌面通知', 'msg.notifyTitle': 'MEOW · 提取完成',
    'msg.applyUpdateTitle': '更新已应用，请在 3 秒后自动重启', 'msg.updateMissing': '更新包不存在',
    'msg.onlyMd': '仅支持 .md / .txt 文件', 'msg.noPath': '未提供文件路径',
    'msg.clearDataTitle': '清除应用数据', 'msg.clearDataDone': '已清除应用数据（bin/ 未动）。',
    'msg.noClearData': '没有可清除的应用数据。', 'msg.clearDataFail': '清除失败：',
    'msg.deployOk': '解密环境部署完成：{n}', 'msg.deployFail': '部署失败：', 'msg.deployHint': '请在「环境与部署」里手动安装 Python 3 后重试。',
    'msg.browserSaved': '浏览器路径已保存：{p}', 'msg.browserFail': '浏览器路径不可用：{p}'
  },
  'zh-TW': {
    'msg.edgeReady': '除錯連接埠已就緒，請直接在已開啟的 Edge 裡登入學習通。',
    'msg.edgeNotFound': '未找到 Edge 瀏覽器，請確認已安裝 Microsoft Edge，或在「環境與部署」裡指定瀏覽器路徑。',
    'msg.edgeFail': '啟動 Edge 失敗：{e}', 'msg.edgeStarted': 'Edge 已啟動。',
    'msg.edgeAuthRestored': '已自動還原上次登入狀態（{n} 項 cookie）。', 'msg.edgeAuthHint': '請在視窗裡掃碼登入一次，之後會自動記住。',
    'msg.edgeNoPort': 'Edge 已啟動但除錯連接埠未就緒。若之前開過這個專用 Edge，請關閉所有 Edge 視窗後重試。',
    'msg.noSeed': '請先在 Edge 裡開啟章節學習頁或課程首頁章節檢視',
    'msg.noSeedHome': '請先在 Edge 開啟課程首頁（網址含 mycourse/stu 或 studentstudy）',
    'msg.loginPage': '目前是登入頁，請先登入學習通', 'msg.loginNeeded': '該頁面是登入頁，請先登入學習通',
    'msg.cdpNoCtx': 'CDP 連線無可用 context', 'msg.saveTitle': '儲存擷取結果', 'msg.openMdTitle': '開啟 Markdown 檔案',
    'msg.pickUpdateTitle': '選擇更新包', 'msg.pickBrowserTitle': '選擇瀏覽器執行檔',
    'msg.noNotify': '系統不支援桌面通知', 'msg.notifyTitle': 'MEOW · 擷取完成',
    'msg.applyUpdateTitle': '更新已套用，請在 3 秒後自動重新啟動', 'msg.updateMissing': '更新包不存在',
    'msg.onlyMd': '僅支援 .md / .txt 檔案', 'msg.noPath': '未提供檔案路徑',
    'msg.clearDataTitle': '清除應用程式資料', 'msg.clearDataDone': '已清除應用程式資料（bin/ 未動）。',
    'msg.noClearData': '沒有可清除的應用程式資料。', 'msg.clearDataFail': '清除失敗：',
    'msg.deployOk': '解密環境部署完成：{n}', 'msg.deployFail': '部署失敗：', 'msg.deployHint': '請在「環境與部署」裡手動安裝 Python 3 後重試。',
    'msg.browserSaved': '瀏覽器路徑已儲存：{p}', 'msg.browserFail': '瀏覽器路徑不可用：{p}'
  },
  'en': {
    'msg.edgeReady': 'Debug port ready. Log in to Chaoxing in the open Edge.',
    'msg.edgeNotFound': 'Edge not found. Install Microsoft Edge, or set a browser path in "Environment & Setup".',
    'msg.edgeFail': 'Failed to start Edge: {e}', 'msg.edgeStarted': 'Edge started. ',
    'msg.edgeAuthRestored': 'Restored previous login state ({n} cookies). ', 'msg.edgeAuthHint': 'Scan the QR code once; it will be remembered afterwards.',
    'msg.edgeNoPort': 'Edge started but debug port is not ready. If the dedicated Edge was open before, close all Edge windows and retry.',
    'msg.noSeed': 'Open a chapter study page or course chapter view in Edge first',
    'msg.noSeedHome': 'Open a course home page in Edge (URL contains mycourse/stu or studentstudy)',
    'msg.loginPage': 'This is a login page; log in to Chaoxing first', 'msg.loginNeeded': 'This page is a login page; log in first',
    'msg.cdpNoCtx': 'CDP connection has no context', 'msg.saveTitle': 'Save extraction result', 'msg.openMdTitle': 'Open Markdown file',
    'msg.pickUpdateTitle': 'Choose update package', 'msg.pickBrowserTitle': 'Choose browser executable',
    'msg.noNotify': 'Desktop notifications not supported', 'msg.notifyTitle': 'MEOW · Extraction complete',
    'msg.applyUpdateTitle': 'Update applied; the app will restart in 3 seconds', 'msg.updateMissing': 'Update package not found',
    'msg.onlyMd': 'Only .md / .txt files are supported', 'msg.noPath': 'No file path provided',
    'msg.clearDataTitle': 'Clear app data', 'msg.clearDataDone': 'App data cleared (bin/ untouched).',
    'msg.noClearData': 'No app data to clear.', 'msg.clearDataFail': 'Clear failed: ',
    'msg.deployOk': 'Decryption environment ready: {n}', 'msg.deployFail': 'Deployment failed: ', 'msg.deployHint': 'Install Python 3 manually in Environment & Setup and retry.',
    'msg.browserSaved': 'Browser path saved: {p}', 'msg.browserFail': 'Browser path unavailable: {p}'
  },
  'ja': {
    'msg.edgeReady': 'デバッグポートは準備完了です。開いている Edge で学習通にログインしてください。',
    'msg.edgeNotFound': 'Edge が見つかりません。Microsoft Edge をインストールするか、「環境とセットアップ」でブラウザのパスを指定してください。',
    'msg.edgeFail': 'Edge の起動に失敗：{e}', 'msg.edgeStarted': 'Edge を起動しました。',
    'msg.edgeAuthRestored': '前回のログイン状態を復元しました（cookie {n} 件）。', 'msg.edgeAuthHint': 'ウィンドウで一度 QR をスキャンしてください。以降は自動保存されます。',
    'msg.edgeNoPort': 'Edge は起動しましたがデバッグポートが未準備です。専用 Edge を開いたことがある場合は全ウィンドウを閉じて再試行してください。',
    'msg.noSeed': '先に Edge で章節学習ページまたはコースの章節ビューを開いてください',
    'msg.noSeedHome': '先に Edge でコース首页を開いてください（URL に mycourse/stu または studentstudy）',
    'msg.loginPage': 'ログインページです。先に学習通へログインしてください', 'msg.loginNeeded': 'このページはログインページです。先にログインしてください',
    'msg.cdpNoCtx': 'CDP 接続に context がありません', 'msg.saveTitle': '抽出結果を保存', 'msg.openMdTitle': 'Markdown ファイルを開く',
    'msg.pickUpdateTitle': '更新パッケージを選択', 'msg.pickBrowserTitle': 'ブラウザ実行ファイルを選択',
    'msg.noNotify': 'デスクトップ通知は利用できません', 'msg.notifyTitle': 'MEOW · 抽出完了',
    'msg.applyUpdateTitle': '更新を適用しました。3 秒後に再起動します', 'msg.updateMissing': '更新パッケージがありません',
    'msg.onlyMd': '.md / .txt ファイルのみ対応です', 'msg.noPath': 'ファイルパスがありません',
    'msg.clearDataTitle': 'アプリデータを消去', 'msg.clearDataDone': 'アプリデータを消去しました（bin/ はそのまま）。',
    'msg.noClearData': '消去できるアプリデータがありません。', 'msg.clearDataFail': '消去失敗：',
    'msg.deployOk': '復号環境の導入が完了しました：{n}', 'msg.deployFail': '導入失敗：', 'msg.deployHint': '「環境とセットアップ」で Python 3 を手動インストールして再試行してください。',
    'msg.browserSaved': 'ブラウザのパスを保存しました：{p}', 'msg.browserFail': 'ブラウザのパスが使用できません：{p}'
  }
};
let current = 'zh-CN';
function setLang(code) { if (DICT[code]) current = code; }
function t(key, params) {
  const s = (DICT[current] || DICT['zh-CN'])[key] || DICT['zh-CN'][key] || key;
  if (!params) return s;
  return String(s).replace(/\{(\w+)\}/g, (m, k) => (params[k] == null ? m : String(params[k])));
}
module.exports = { t, setLang };
