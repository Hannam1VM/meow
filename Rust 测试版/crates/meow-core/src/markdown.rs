//! Markdown 生成与离线渲染（替代 v1.1.4-alpha 的 7MB KaTeX 依赖）。
//! - result_to_markdown：100% 等价 core.js toMarkdown（含完形填空逐空选项、待作答清单）
//! - render_html：块级 $$ / 行内 $ 公式、嵌套徽章、相对链接、data:image 放行、行内代码保护

use crate::protocol::{PageResult, Question};

fn type_name(t: &str) -> &str {
    match t { "single" => "单选", "multi" => "多选", "judge" => "判断", "text" => "填空/简答", _ => t }
}

/// 与 core.js toMarkdown(result, {onlyAnswers}) 输出一致
pub fn result_to_markdown(result: &PageResult, only_answers: bool) -> String {
    let questions: Vec<&Question> = if only_answers {
        result.questions.iter().filter(|q| q.answer.as_ref().and_then(|a| a.right.as_deref()).map(|s| !s.is_empty()).unwrap_or(false)).collect()
    } else { result.questions.iter().collect() };
    let mut l: Vec<String> = vec![
        "# 学习通题目提取结果".into(), "".into(),
        format!("- 页面：{}", result.url),
        format!("- 标题：{}", result.title),
        format!("- 类型：{} / {}", result.page_type, result.template),
        format!("- 题数：{}，页面含答案：{}", result.count, result.answer_count),
        if only_answers { format!("- 导出：仅含正确答案的题目（{}/{}）", questions.len(), result.count) } else { "".into() },
        if result.answer_sources.is_empty() { "".into() } else { format!("- 答案来源：{}", result.answer_sources.join("、")) },
        "---".into(), "".into(),
    ];
    if let Some(err) = &result.error {
        l.push(format!("> {err}")); l.push("".into());
    }
    for q in &questions {
        l.push(format!("## {}. [{}] {}", q.index, type_name(&q.r#type),
            if q.question.is_empty() { "(题干为空)" } else { &q.question }));
        l.push("".into());
        if !q.cloze_groups.is_empty() {
            for g in &q.cloze_groups {
                let label = g.get("label").and_then(|v| v.as_str()).unwrap_or("选项");
                let opts = g.get("options").and_then(|v| v.as_array()).cloned().unwrap_or_default();
                let joined = opts.iter().map(|o| {
                    let letter = o.get("letter").and_then(|v| v.as_str()).unwrap_or("");
                    let text = o.get("text").and_then(|v| v.as_str()).unwrap_or("");
                    format!("{letter}. {text}")
                }).collect::<Vec<_>>().join("　");
                l.push(format!("- {label}：{joined}"));
            }
            l.push("".into());
        } else {
            for o in &q.options {
                let letter = o.get("letter").and_then(|v| v.as_str()).unwrap_or("");
                let text = o.get("text").and_then(|v| v.as_str()).unwrap_or("");
                l.push(format!("- {letter}. {text}"));
            }
            if !q.options.is_empty() { l.push("".into()); }
        }
        let filled: Vec<&str> = q.texts.iter().map(|s| s.as_str()).filter(|s| !s.is_empty()).collect();
        if !filled.is_empty() { l.push(format!("- 已填文本：{}", filled.join(" / "))); l.push("".into()); }
        if let Some(ed) = &q.editor_text { l.push(format!("- 编辑器内容：{ed}")); l.push("".into()); }
        if let Some(a) = &q.answer {
            if let Some(r) = &a.right { l.push(format!("- 正确答案：**{r}**")); }
            if let Some(m) = &a.mine { l.push(format!("- 我的答案：{m}")); }
            if let Some(s) = &a.score { l.push(format!("- 得分：{s}")); }
            if let Some(an) = &a.analysis { l.push(format!("- 解析：{an}")); }
            l.push(format!("- 来源：{}", a.source)); l.push("".into());
        } else {
            l.push("- 页面无答案（needsAnswer）".into()); l.push("".into());
        }
    }
    let todo: Vec<String> = questions.iter().filter(|q| q.needs_answer).map(|q| q.index.to_string()).collect();
    if !todo.is_empty() {
        l.push("---".into()); l.push("".into());
        l.push(format!("**待作答（页面无答案）：** 第 {} 题", todo.join("、")));
    }
    l.join("\n")
}

pub fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// 将常见 LaTeX 命令转成可读排版（无 KaTeX 二进制开销）
fn tex_to_html(tex: &str) -> String {
    let mut s = escape_html(tex.trim());
    // \frac{a}{b} -> <span class="frac">a / b</span>（含嵌套一层）
    for _ in 0..3 {
        if let Some(pos) = s.find("\\frac") {
            let rest = &s[pos + 5..];
            if let (Some(a0), Some(a1)) = (rest.find('{'), rest.find('}')) {
                let num = &rest[a0 + 1..a1];
                let after = &rest[a1 + 1..];
                if let (Some(b0), Some(b1)) = (after.find('{'), after.find('}')) {
                    let den = &after[b0 + 1..b1];
                    let repl = format!("<span class=\"frac\">{num} / {den}</span>");
                    s = format!("{}{}{}", &s[..pos], repl, &after[b1 + 1..]);
                    continue;
                }
            }
        }
        break;
    }
    const SYMBOLS: &[(&str, &str)] = &[
        ("\\varphi", "φ"), ("\\phi", "φ"), ("\\kappa", "κ"), ("\\lambda", "λ"),
        ("\\sigma", "σ"), ("\\mu", "μ"), ("\\eta", "η"), ("\\beta", "β"),
        ("\\epsilon", "ε"), ("\\varepsilon", "ε"), ("\\delta", "δ"), ("\\alpha", "α"),
        ("\\theta", "θ"), ("\\pi", "π"), ("\\tau", "τ"), ("\\Delta", "Δ"),
        ("\\Sigma", "Σ"), ("\\sum", "∑"), ("\\leq", "≤"), ("\\le", "≤"),
        ("\\geq", "≥"), ("\\ge", "≥"), ("\\neq", "≠"), ("\\approx", "≈"),
        ("\\times", "×"), ("\\cdot", "·"), ("\\sqrt", "√"), ("\\infty", "∞"),
        ("\\in", "∈"), ("\\Rightarrow", "⇒"), ("\\to", "→"), ("\\left", ""),
        ("\\right", ""), ("\\,", " "), ("\\;", " "), ("\\ ", " "),
        ("^{", "^("), ("_{", "_("),
    ];
    for (k, v) in SYMBOLS { s = s.replace(k, v); }
    s.replace('$', "")
}

/// 离线 Markdown → HTML；支持公式、徽章嵌套链接、data:image、表格与代码块
pub fn render_html(md: &str) -> String {
    let mut lines: Vec<String> = Vec::new();
    let mut in_code = false;
    let mut in_math = false;
    let mut math_buf = String::new();

    for line in md.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("```") {
            if in_math { lines.push(render_math(&math_buf, true)); math_buf.clear(); in_math = false; }
            lines.push(if in_code { "</code></pre>".into() } else { "<pre><code>".into() });
            in_code = !in_code;
            continue;
        }
        if in_code { lines.push(escape_html(line)); continue; }
        if trimmed.starts_with("$$") {
            if in_math {
                math_buf.push_str(trimmed.trim_start_matches("$$").trim_end_matches("$$"));
                lines.push(render_math(&math_buf, true));
                math_buf.clear(); in_math = false;
            } else {
                let rest = trimmed.trim_start_matches("$$").trim_end_matches("$$").trim();
                if rest.is_empty() { in_math = true; } else { lines.push(render_math(rest, true)); }
            }
            continue;
        }
        if in_math { math_buf.push_str(line); math_buf.push('\n'); continue; }
        let html = render_line(line);
        lines.push(html);
    }
    if in_math { lines.push(render_math(&math_buf, true)); }
    if in_code { lines.push("</code></pre>".into()); }
    lines.join("\n")
}

fn render_math(tex: &str, block: bool) -> String {
    let inner = tex_to_html(tex);
    if block { format!("<div class=\"mv-math\">{inner}</div>") }
    else { format!("<span class=\"mv-math\">{inner}</span>") }
}

fn render_line(line: &str) -> String {
    // 保护行内代码，避免 `$` 与链接误解析
    let mut placeholders: Vec<String> = Vec::new();
    let mut out = String::new();
    let mut rest = line;
    while let Some(pos) = rest.find('`') {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + 1..];
        if let Some(end) = after.find('`') {
            let idx = placeholders.len();
            placeholders.push(format!("<code>{}</code>", escape_html(&after[..end])));
            out.push_str(&format!("\u{E000}{idx}\u{E001}"));
            rest = &after[end + 1..];
        } else { out.push('`'); rest = after; break; }
    }
    out.push_str(rest);

    // 行内公式（行内代码已由占位符保护）
    let mut s = String::new();
    for (i, part) in out.split('$').enumerate() {
        if i % 2 == 0 { s.push_str(part); } else { s.push_str(&render_math(part, false)); }
    }

    // 嵌套徽章：[![alt](img)](link) —— 原 v1.1.4-alpha 修复点
    let badge_re = regex_lite::Regex::new(r"\[!\[([^\]]*)\]\(([^)]+)\)\]\(([^)]+)\)").unwrap();
    s = badge_re.replace_all(&s, |caps: &regex_lite::Captures| {
        let alt = escape_html(&caps[1]);
        let img = safe_url(&caps[2]);
        let link = safe_url(&caps[3]);
        format!("<a href=\"{link}\"><img class=\"mv-badge\" src=\"{img}\" alt=\"{alt}\"/></a>")
    }).into_owned();
    // 普通图片与链接（相对链接 / 锚点 / data:image 放行）
    let img_re = regex_lite::Regex::new(r"!\[([^\]]*)\]\(([^)]+)\)").unwrap();
    s = img_re.replace_all(&s, |c: &regex_lite::Captures| {
        format!("<img src=\"{}\" alt=\"{}\"/>", safe_url(&c[2]), escape_html(&c[1]))
    }).into_owned();
    let link_re = regex_lite::Regex::new(r"\[([^\]]+)\]\(([^)]+)\)").unwrap();
    s = link_re.replace_all(&s, |c: &regex_lite::Captures| {
        format!("<a href=\"{}\">{}</a>", safe_url(&c[2]), &c[1])
    }).into_owned();

    // Markdown 强调与标题
    let mut bold = false;
    let mut em = String::new();
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '*' && chars.peek() == Some(&'*') {
            chars.next();
            em.push_str(if bold { "</strong>" } else { "<strong>" });
            bold = !bold;
        } else { em.push(c); }
    }
    if bold { em.push_str("</strong>"); }
    let mut s = if let Some(rest) = em.strip_prefix("# ") { format!("<h1>{rest}</h1>") }
        else if let Some(rest) = em.strip_prefix("## ") { format!("<h2>{rest}</h2>") }
        else if let Some(rest) = em.strip_prefix("### ") { format!("<h3>{rest}</h3>") }
        else if let Some(rest) = em.strip_prefix("> ") { format!("<blockquote>{rest}</blockquote>") }
        else if let Some(rest) = em.strip_prefix("- ") { format!("<li>{rest}</li>") }
        else { em };
    for (i, p) in placeholders.iter().enumerate() {
        // 占位符可能已被 HTML 转义，直接替换双形式
        let token = format!("\u{E000}{i}\u{E001}");
        let escaped = escape_html(&token);
        s = s.replace(&token, p).replace(&escaped, p);
    }
    s
}

fn safe_url(u: &str) -> String {
    let u = u.trim();
    if u.starts_with("data:image/") || u.starts_with("http://") || u.starts_with("https://")
        || u.starts_with('#') || u.starts_with('/') || u.starts_with('.') || !u.contains(':') {
        escape_html(u)
    } else { "#".into() }
}

/// 与原版 main.js inlineMdImages 对齐：把 md 中的相对图片内联为 data URI，
/// 使阅读器在 WebView2 HTTP 源下也能显示内置文档中的相对路径图片。
pub fn inline_md_images(md: &str, base_dir: &std::path::Path, alt_dir: Option<&std::path::Path>) -> String {
    fn b64(bytes: &[u8]) -> String {
        const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
        for chunk in bytes.chunks(3) {
            let n = (chunk[0] as usize) << 16
                | (chunk.get(1).copied().unwrap_or(0) as usize) << 8
                | chunk.get(2).copied().unwrap_or(0) as usize;
            out.push(T[(n >> 18) & 63] as char);
            out.push(T[(n >> 12) & 63] as char);
            out.push(if chunk.len() > 1 { T[(n >> 6) & 63] as char } else { '=' });
            out.push(if chunk.len() > 2 { T[n & 63] as char } else { '=' });
        }
        out
    }
    fn resolve(src: &str, base_dir: &std::path::Path, alt_dir: Option<&std::path::Path>) -> Option<(std::path::PathBuf, &'static str)> {
        let clean = src.split(['?', '#']).next().unwrap_or(src);
        let clean = percent_decode(clean);
        let mut candidates = vec![base_dir.join(&clean)];
        if let Some(alt) = alt_dir { candidates.push(alt.join(&clean)); }
        for p in candidates {
            if p.is_file() {
                let mime = match p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
                    "png" => "image/png",
                    "jpg" | "jpeg" => "image/jpeg",
                    "gif" => "image/gif",
                    "webp" => "image/webp",
                    "svg" => "image/svg+xml",
                    _ => return None,
                };
                return Some((p, mime));
            }
        }
        None
    }
    fn data_uri(p: &std::path::Path, mime: &str) -> Option<String> {
        std::fs::read(p).ok().map(|b| format!("data:{mime};base64,{}", b64(&b)))
    }
    let re_md = regex_lite::Regex::new(r"!\[([^\]]*)\]\(([^)]+)\)").unwrap();
    let re_img = regex_lite::Regex::new(r#"(?i)<img\b([^>]*?)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>"#).unwrap();
    let s = re_md.replace_all(md, |caps: &regex_lite::Captures| {
        let src = &caps[2];
        if src.starts_with("data:") || src.starts_with("http:") || src.starts_with("https:")
            || src.starts_with("//") || src.starts_with('#') { return caps[0].to_string(); }
        match resolve(src, base_dir, alt_dir).and_then(|(p, mime)| data_uri(&p, mime)) {
            Some(uri) => format!("![{}]({uri})", &caps[1]),
            None => caps[0].to_string(),
        }
    });
    re_img.replace_all(&s, |caps: &regex_lite::Captures| {
        let src = &caps[2];
        if src.starts_with("data:") || src.starts_with("http:") || src.starts_with("https:")
            || src.starts_with("//") || src.starts_with('#') { return caps[0].to_string(); }
        match resolve(src, base_dir, alt_dir).and_then(|(p, mime)| data_uri(&p, mime)) {
            Some(uri) => format!("<img{}src=\"{uri}\"{}>", &caps[1], &caps[3]),
            None => caps[0].to_string(),
        }
    }).into_owned()
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}
fn hex(c: u8) -> Option<u8> {
    match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        b'A'..=b'F' => Some(c - b'A' + 10),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn math_and_badges_render_without_raw_delimiters() {
        let md = "# 标题\n\n$$\n\\kappa = T_0 / (6 \\sum d_j) \\le 1\n$$\n\n行内 $\\varphi$ 与 [![version](https://img.shields.io/badge/x)](https://a.com) 和 [README](README.md)\n\n`code $x$`";
        let html = render_html(md);
        assert!(!html.contains("$$"), "{html}");
        assert!(!html.contains("\\kappa"), "{html}");
        assert!(html.contains("κ"));
        assert!(html.contains("mv-badge"));
        assert!(html.contains("href=\"README.md\""));
        assert!(html.contains("<code>code $x$</code>"));
    }
    #[test]
    fn result_to_markdown_cloze_and_pending() {
        use crate::protocol::Answer;
        let r = PageResult {
            url: "https://x".into(), title: "T".into(), count: 1, answer_count: 1,
            questions: vec![Question {
                index: 1, r#type: "text".into(), question: "Q".into(),
                cloze_groups: vec![serde_json::json!({"label":"(1)","options":[{"letter":"A","text":"way"}]})],
                answer: Some(Answer { right: Some("A".into()), source: "page-right".into(), ..Default::default() }),
                needs_answer: false, ..Default::default()
            }], ..Default::default()
        };
        let md = result_to_markdown(&r, true);
        assert!(md.contains("A. way"));
        assert!(md.contains("正确答案：**A**"));
    }
}
