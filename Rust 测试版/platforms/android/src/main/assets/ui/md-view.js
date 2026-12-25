/* MEOW · Markdown 阅读编辑器
 * 暴露 window.__mdview = { render(md) -> HTML, escape, fileList }
 * 纯前端 Markdown 渲染：标题/列表/粗体/斜体/行内代码/代码块/引用/表格/分隔线/链接/图片，
 * 并支持离线 KaTeX 公式（$$ 块级、$ 行内）与带链接的徽章图片。 */
(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // 离线 KaTeX：公式不依赖外网，未加载时优雅降级为可读源码，不显示 $$ 分隔符
  function mathHtml(tex, display) {
    var src = String(tex || '').trim();
    if (!src) return '';
    if (window.katex && typeof window.katex.renderToString === 'function') {
      try {
        return '<span class="mv-math' + (display ? ' mv-math-block' : ' mv-math-inline') + '">' +
          window.katex.renderToString(src, {
            displayMode: !!display,
            throwOnError: false,
            strict: 'ignore',
            trust: false,
            output: 'html'
          }) + '</span>';
      } catch (_) { /* 降级 */ }
    }
    return '<code class="mv-math-fallback">' + esc(src) + '</code>';
  }

  // 在转义前抽出数学片段，避免 \frac / < / & 被 HTML 转义或行内规则破坏
  function takeMath(raw) {
    var tokens = [];
    var text = String(raw || '').replace(/(?<!\\)\$([^\$\n]+?)\$/g, function (whole, tex) {
      // 忽略空公式、纯空格与货币写法（$ 前后紧贴数字且中间无反斜杠/字母）
      if (!String(tex).trim()) return whole;
      if (/^\d+(?:\.\d+)?$/.test(tex.trim())) return whole;
      tokens.push(mathHtml(tex, false));
      return '\u0001M' + (tokens.length - 1) + '\u0001';
    });
    return { text: text, tokens: tokens };
  }
  function restoreMath(s, tokens) {
    if (!tokens || !tokens.length) return s;
    return String(s).replace(/\u0001M(\d+)\u0001/g, function (whole, i) {
      return tokens[Number(i)] != null ? tokens[Number(i)] : whole;
    });
  }
  // 行内代码优先保护，避免代码里的 $ 被当成公式
  function inlineEsc(s) {
    var code = [];
    var t = String(s == null ? '' : s).replace(/`([^`]+)`/g, function (whole, body) {
      code.push('<code>' + esc(body) + '</code>');
      return '\u0001C' + (code.length - 1) + '\u0001';
    });
    var m = takeMath(t);
    var out = inline(esc(m.text));
    out = restoreMath(out, m.tokens);
    return out.replace(/\u0001C(\d+)\u0001/g, function (whole, i) {
      return code[Number(i)] != null ? code[Number(i)] : whole;
    });
  }

  function safeUrl(u) {
    var t = String(u == null ? '' : u).trim();
    if (!t || /^(?:javascript|vbscript|data):/i.test(t)) return null;
    return t;
  }
  function imgTag(src, alt) {
    var raw = String(src == null ? '' : src).trim();
    // 主进程把文档相对图片内联为 data:image/*;base64,...，需放行；其余按安全链接校验
    var url = /^data:image\/(?:png|jpe?g|gif|webp|svg\+xml);base64,/i.test(raw) ? raw : safeUrl(raw);
    if (!url) return '';
    var badge = /img\.shields\.io/i.test(url);
    return '<img class="mv-img' + (badge ? ' mv-badge' : '') + '" src="' + url +
      '" alt="' + String(alt == null ? '' : alt) + '" loading="lazy">';
  }
  function linkTag(label, href) {
    var url = safeUrl(href);
    if (!url) return label;
    var external = /^https?:\/\//i.test(url);
    return '<a href="' + url + '"' + (external ? ' target="_blank" rel="noreferrer"' : '') + '>' + label + '</a>';
  }

  // 行内解析（在已转义文本上操作）
  function inline(s) {
    // 带链接的徽章：[![alt](img)](target) —— 先整体处理，避免残留 [ 与 ](target)
    s = s.replace(/\[!\[([^\]]*)\]\(([^)]+)\)\]\(([^)]+)\)/g, function (whole, alt, img, href) {
      var tag = imgTag(img, alt);
      return tag ? linkTag(tag, href) : whole;
    });
    s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, function (whole, alt, src) {
      return imgTag(src, alt) || whole;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (whole, label, href) {
      return linkTag(label, href);
    });
    return s;
  }

  // README 等文档含少量展示用 HTML（<p align>、<div>、<img>、<br>），
  // 只放行白名单标签并清掉事件属性/javascript:，避免预览里显示源码或注入脚本。
  var HTML_TAGS = 'p|div|span|a|img|br|picture|source|h[1-6]|ul|ol|li|table|thead|tbody|tr|td|th|b|strong|i|em|hr|center|blockquote|sup|sub';
  var HTML_START_RE = new RegExp('^\\s*</?(' + HTML_TAGS + ')(\\s|>|/)', 'i');
  var HTML_PAIR_RE = /<\/?(p|div|a|picture|ul|ol|table|blockquote|center|h[1-6])\b[^>]*>/gi;
  function sanitizeHtmlLine(s) {
    return String(s)
      .replace(/<\s*(script|iframe|object|embed|link|meta|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
      .replace(/<\s*\/?\s*(script|iframe|object|embed|link|meta|style)\b[^>]*>/gi, '')
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/javascript:/gi, '')
      // 带链接的徽章与独立图片 / 链接仍按 markdown 语法渲染
      .replace(/\[!\[([^\]]*)\]\(([^)]+)\)\]\(([^)]+)\)/g, function (whole, alt, img, href) {
        var tag = imgTag(img, alt);
        return tag ? linkTag(tag, href) : whole;
      })
      .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, function (whole, alt, src) {
        return imgTag(src, alt) || whole;
      })
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (whole, label, href) {
        return linkTag(label, href);
      });
  }
  function isTableSep(line) {
    return /^\s*\|?[\s:\-|]+\|[\s:\-|]*$/.test(line) && /-/.test(line);
  }
  function splitRow(line) {
    return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(function (c) { return c.trim(); });
  }

  function render(md) {
    // 自适应文档加载模块（PC / Android / iOS）：重写相对图片与 .md 内链，避免移动端 ERR_FILE_NOT_FOUND
    if (window.__meowDocLoader && typeof window.__meowDocLoader.prepareMarkdown === 'function') {
      md = window.__meowDocLoader.prepareMarkdown(md);
    }
    var lines = String(md || '').split(/\r?\n/);
    var out = [], i = 0, n = lines.length;
    while (i < n) {
      var line = lines[i];

      // 块级公式 $$ ... $$（单行或多行）
      if (/^\s*\$\$/.test(line)) {
        var first = line.replace(/^\s*\$\$/, '');
        if (/\$\$\s*$/.test(first) && first.indexOf('$$') >= 0) {
          out.push(mathHtml(first.replace(/\$\$\s*$/, ''), true));
          i++; continue;
        }
        var buf = first.trim() ? [first] : [];
        var startLine = line;
        i++;
        var closed = false;
        while (i < n) {
          var cur = lines[i];
          if (/\$\$\s*$/.test(cur)) {
            buf.push(cur.replace(/\$\$\s*$/, ''));
            i++; closed = true; break;
          }
          buf.push(cur);
          i++;
        }
        if (!closed) { // 没闭合时按字面输出，避免吞掉整篇文档
          out.push('<pre class="mv-code"><code>' + esc(startLine) + '</code></pre>');
          if (buf.length) out.push('<pre class="mv-code"><code>' + esc(buf.join('\n')) + '</code></pre>');
        } else {
          out.push(mathHtml(buf.join('\n'), true));
        }
        continue;
      }

      // 代码块
      var fence = line.match(/^\s*```(\w*)\s*$/);
      if (fence) {
        var lang = fence[1] || '', cb = [];
        i++;
        while (i < n && !/^\s*```\s*$/.test(lines[i])) { cb.push(esc(lines[i])); i++; }
        if (i < n) i++;
        out.push('<pre class="mv-code"' + (lang ? ' data-lang="' + esc(lang) + '"' : '') + '><code>' + cb.join('\n') + '</code></pre>');
        continue;
      }

      // HTML 展示块（README 的 align/div/img/br 等）：原样渲染但先做白名单清洗
      if (HTML_START_RE.test(line)) {
        var hb = [], depth = 0, guard = 0;
        while (i < n && guard++ < 200) {
          var hcur = lines[i];
          var hm = takeMath(hcur);
          hb.push(restoreMath(sanitizeHtmlLine(hm.text), hm.tokens));
          var pairs = hcur.match(HTML_PAIR_RE) || [];
          pairs.forEach(function (tag) {
            if (/^<\//.test(tag)) depth--; else if (!/\/>$/.test(tag)) depth++;
          });
          i++;
          if (depth <= 0) break;
          // 闭合标签缺失时遇到空行也收尾，避免吞掉后面的正文
          if (!hcur.trim() && i < n && !HTML_START_RE.test(lines[i])) break;
        }
        out.push('<div class="mv-html">' + hb.join('\n') + '</div>');
        continue;
      }

      // 标题
      var h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        var lv = h[1].length;
        out.push('<h' + lv + ' class="mv-h' + lv + '">' + inlineEsc(h[2]) + '</h' + lv + '>');
        i++; continue;
      }

      // 分隔线
      if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) { out.push('<hr class="mv-hr">'); i++; continue; }

      // 引用块
      if (/^\s*>\s?/.test(line)) {
        var qb = [];
        while (i < n && /^\s*>\s?/.test(lines[i])) { qb.push(inlineEsc(lines[i].replace(/^\s*>\s?/, ''))); i++; }
        out.push('<blockquote class="mv-quote">' + qb.join('<br>') + '</blockquote>');
        continue;
      }

      // 表格
      if (/\|/.test(line) && i + 1 < n && isTableSep(lines[i + 1])) {
        var head = splitRow(line); i += 2;
        var rows = [];
        while (i < n && /\|/.test(lines[i]) && lines[i].trim()) { rows.push(splitRow(lines[i])); i++; }
        var th = head.map(function (c) { return '<th>' + inlineEsc(c) + '</th>'; }).join('');
        var tb = rows.map(function (r) {
          return '<tr>' + head.map(function (_, k) { return '<td>' + inlineEsc(r[k] || '') + '</td>'; }).join('') + '</tr>';
        }).join('');
        out.push('<div class="mv-tablewrap"><table class="mv-table"><thead><tr>' + th + '</tr></thead><tbody>' + tb + '</tbody></table></div>');
        continue;
      }

      // 无序列表
      if (/^\s*[-*+]\s+/.test(line)) {
        var lb = [];
        while (i < n && /^\s*[-*+]\s+/.test(lines[i])) { lb.push('<li>' + inlineEsc(lines[i].replace(/^\s*[-*+]\s+/, '')) + '</li>'); i++; }
        out.push('<ul class="mv-ul">' + lb.join('') + '</ul>');
        continue;
      }

      // 有序列表
      if (/^\s*\d+\.\s+/.test(line)) {
        var ob = [];
        while (i < n && /^\s*\d+\.\s+/.test(lines[i])) { ob.push('<li>' + inlineEsc(lines[i].replace(/^\s*\d+\.\s+/, '')) + '</li>'); i++; }
        out.push('<ol class="mv-ol">' + ob.join('') + '</ol>');
        continue;
      }

      // 空行
      if (!line.trim()) { i++; continue; }

      // 普通段落：合并连续非空且非块级开头的行
      var pb = [inlineEsc(line)]; i++;
      while (i < n && lines[i].trim() && !/^(#{1,6}\s|>\s?|\s*[-*+]\s|\s*\d+\.\s|\s*```|\s*\$\$|\s*(---+|\*\*\*+|___+)\s*$)/.test(lines[i]) && !(/\|/.test(lines[i]) && i + 1 < n && isTableSep(lines[i + 1]))) {
        pb.push(inlineEsc(lines[i])); i++;
      }
      out.push('<p class="mv-p">' + pb.join('<br>') + '</p>');
    }
    return out.join('\n');
  }

  window.__mdview = { render: render, escape: esc };
})();
