/* MEOW · 玫瑰图模块语言包（rose-agent 独立维护）
 * 控件本身无可见文字，这里提供无障碍标签与触感提示，随语言切换同步。 */
(function () {
  'use strict';
  if (!window.__i18n || !window.__i18n.addPack) return;
  var P = {
    'zh-CN': { 'rose.a11y': '三维软体参数图：拖空白处旋转，拖表面调整参数' },
    'zh-TW': { 'rose.a11y': '三維軟體參數圖：拖空白處旋轉，拖表面調整參數' },
    'en': { 'rose.a11y': '3D soft-body parameter chart: drag empty space to rotate, drag the surface to adjust' },
    'ja': { 'rose.a11y': '3D ソフトボディparam図：空白をドラッグして回転、表面をドラッグして調整' },
    'ko': { 'rose.a11y': '3D 소프트바디 매개변수 차트: 빈 곳을 드래그해 회전, 표면을 드래그해 조정' },
    'fr': { 'rose.a11y': 'Graphique de paramètres 3D en gelée : glissez le vide pour tourner, la surface pour régler' },
    'de': { 'rose.a11y': '3D-Weichkörper-Parametermodell: Leerfläche zum Drehen ziehen, Oberfläche zum Anpassen' },
    'es': { 'rose.a11y': 'Gráfico 3D de parámetros gelatinosos: arrastra el vacío para girar y la superficie para ajustar' }
  };
  Object.keys(P).forEach(function (lang) { window.__i18n.addPack(lang, P[lang]); });
})();
