/* MEOW · Markdown 阅读编辑器
 * 暴露 window.__mdview = { render(md) -> HTML, escape, fileList }
 * 纯前端 Markdown 渲染：标题/列表/粗体/斜体/行内代码/代码块/引用/表格/分隔线/链接。 */
(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // 行内解析（在已转义文本上操作）
  function inline(s) {
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
    return s;
  }

  function isTableSep(line) {
    return /^\s*\|?[\s:\-|]+\|[\s:\-|]*$/.test(line) && /-/.test(line);
  }
  function splitRow(line) {
    return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(function (c) { return c.trim(); });
  }

  function render(md) {
    var lines = String(md || '').split(/\r?\n/);
    var out = [], i = 0, n = lines.length;
    while (i < n) {
      var line = lines[i];

      // 代码块
      var fence = line.match(/^\s*```(\w*)\s*$/);
      if (fence) {
        var lang = fence[1] || '', buf = [];
        i++;
        while (i < n && !/^\s*```\s*$/.test(lines[i])) { buf.push(esc(lines[i])); i++; }
        if (i < n) i++;
        out.push('<pre class="mv-code"' + (lang ? ' data-lang="' + esc(lang) + '"' : '') + '><code>' + buf.join('\n') + '</code></pre>');
        continue;
      }

      // 标题
      var h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        var lv = h[1].length;
        out.push('<h' + lv + ' class="mv-h' + lv + '">' + inline(esc(h[2])) + '</h' + lv + '>');
        i++; continue;
      }

      // 分隔线
      if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) { out.push('<hr class="mv-hr">'); i++; continue; }

      // 引用块
      if (/^\s*>\s?/.test(line)) {
        var qb = [];
        while (i < n && /^\s*>\s?/.test(lines[i])) { qb.push(inline(esc(lines[i].replace(/^\s*>\s?/, '')))); i++; }
        out.push('<blockquote class="mv-quote">' + qb.join('<br>') + '</blockquote>');
        continue;
      }

      // 表格
      if (/\|/.test(line) && i + 1 < n && isTableSep(lines[i + 1])) {
        var head = splitRow(line); i += 2;
        var rows = [];
        while (i < n && /\|/.test(lines[i]) && lines[i].trim()) { rows.push(splitRow(lines[i])); i++; }
        var th = head.map(function (c) { return '<th>' + inline(esc(c)) + '</th>'; }).join('');
        var tb = rows.map(function (r) {
          return '<tr>' + head.map(function (_, k) { return '<td>' + inline(esc(r[k] || '')) + '</td>'; }).join('') + '</tr>';
        }).join('');
        out.push('<div class="mv-tablewrap"><table class="mv-table"><thead><tr>' + th + '</tr></thead><tbody>' + tb + '</tbody></table></div>');
        continue;
      }

      // 无序列表
      if (/^\s*[-*+]\s+/.test(line)) {
        var lb = [];
        while (i < n && /^\s*[-*+]\s+/.test(lines[i])) { lb.push('<li>' + inline(esc(lines[i].replace(/^\s*[-*+]\s+/, ''))) + '</li>'); i++; }
        out.push('<ul class="mv-ul">' + lb.join('') + '</ul>');
        continue;
      }

      // 有序列表
      if (/^\s*\d+\.\s+/.test(line)) {
        var ob = [];
        while (i < n && /^\s*\d+\.\s+/.test(lines[i])) { ob.push('<li>' + inline(esc(lines[i].replace(/^\s*\d+\.\s+/, ''))) + '</li>'); i++; }
        out.push('<ol class="mv-ol">' + ob.join('') + '</ol>');
        continue;
      }

      // 空行
      if (!line.trim()) { i++; continue; }

      // 普通段落：合并连续非空且非块级开头的行
      var pb = [inline(esc(line))]; i++;
      while (i < n && lines[i].trim() && !/^(#{1,6}\s|>\s?|\s*[-*+]\s|\s*\d+\.\s|\s*```|\s*(---+|\*\*\*+|___+)\s*$)/.test(lines[i]) && !(/\|/.test(lines[i]) && i + 1 < n && isTableSep(lines[i + 1]))) {
        pb.push(inline(esc(lines[i]))); i++;
      }
      out.push('<p class="mv-p">' + pb.join('<br>') + '</p>');
    }
    return out.join('\n');
  }

  window.__mdview = { render: render, escape: esc };
})();
