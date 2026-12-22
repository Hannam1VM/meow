/* 把审美UI设计.md 转成单文件 HTML，内嵌八语实机截图（base64），便于 release 直接查看。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const md = fs.readFileSync(path.join(ROOT, 'docs', '审美UI设计.md'), 'utf8');
const out = md.replace(/!\[([^\]]*)\]\((?:docs\/)?screenshots\/([^)]+)\)/g, (m, alt, file) => {
  const b64 = fs.readFileSync(path.join(ROOT, 'docs/screenshots', file)).toString('base64');
  return `<img alt="${alt}" src="data:image/png;base64,${b64}" style="max-width:100%;border:1px solid #ddd;border-radius:4px"/>`;
});
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const lines = out.split('\n');
let html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>MEOW 审美 UI 设计指南</title>
<style>body{max-width:1080px;margin:36px auto;padding:0 24px;font-family:Georgia,"SimSun",serif;line-height:1.75;color:#222}
h1,h2,h3{border-bottom:1px solid #eee;padding-bottom:6px}table{border-collapse:collapse;width:100%;margin:16px 0}
td,th{border:1px solid #ccc;padding:8px 10px;text-align:left;vertical-align:top}blockquote{border-left:3px solid #00a873;margin:12px 0;padding:4px 16px;color:#555}
pre{background:#f7f7f7;padding:12px;overflow:auto}img{display:block;margin:6px auto}a{color:#1f5fa8}</style></head><body>`;
let i = 0;
while (i < lines.length) {
  const l = lines[i];
  if (/^### /.test(l)) { html += `<h3>${esc(l.slice(4))}</h3>`; i++; continue; }
  if (/^## /.test(l)) { html += `<h2>${esc(l.slice(3))}</h2>`; i++; continue; }
  if (/^# /.test(l)) { html += `<h1>${esc(l.slice(2))}</h1>`; i++; continue; }
  if (l.trim() === '```') { let b = '<pre>'; i++; while (i < lines.length && lines[i].trim() !== '```') { b += esc(lines[i]) + '\n'; i++; } i++; html += b + '</pre>'; continue; }
  if (/^\|/.test(l)) {
    let t = '<table>'; let first = true;
    while (i < lines.length && /^\|/.test(lines[i])) {
      const cells = lines[i].split('|').slice(1, -1).map((x) => x.trim().replace(/\*\*/g, ''));
      if (!/^\|[\s|:-]+\|$/.test(lines[i])) {
        t += '<tr>' + (first ? cells.map((c) => `<th>${c}</th>`).join('') : cells.map((c) => `<td>${c}</td>`).join('')) + '</tr>';
        first = false;
      }
      i++;
    }
    html += t + '</table>'; continue;
  }
  if (/^> /.test(l)) { html += `<blockquote>${esc(l.slice(2))}</blockquote>`; i++; continue; }
  if (/^- /.test(l)) { html += `<li>${esc(l.slice(2))}</li>`; i++; continue; }
  if (/^\d+\. /.test(l)) { html += `<li>${esc(l.replace(/^\d+\. /, ''))}</li>`; i++; continue; }
  if (l.includes('<img')) { html += `<p>${l}</p>`; i++; continue; }
  if (l.trim() === '---') { html += '<hr/>'; i++; continue; }
  if (l.trim() === '') { i++; continue; }
  html += `<p>${esc(l)}</p>`; i++;
}
html += '</body></html>';
const dest = path.join(ROOT, 'docs', '审美UI设计-含效果图.html');
fs.writeFileSync(dest, html, 'utf8');
console.log('生成:', dest, '字节=', Buffer.byteLength(html), '截图数=', (html.match(/data:image\/png/g) || []).length);
