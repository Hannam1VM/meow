//! 课程发现 / 目录扫描 / 作业考试扫描 —— 与新版原版 core.js 与 catalog-discovery.js 对齐。
//!
//! 全部操作都在「后台标签页」或既有页面的 frame 上进行（CDP），不抢占用户焦点：
//! - scan_catalog / scan_knowledge：从章节页左侧目录生成全部可能含题的章节链接；
//! - scan_homework_exams：切换课程页左侧「作业 / 考试」导航读取带答案的详情链接；
//! - discover_courses：从 i.chaoxing.com/base 递归文件夹发现全部课程；
//! - plan_extraction：对选中课程执行 scan_question_payloads 汇总全部含题 payload。
use crate::browser::{cdp_http, cdp_http_get};
use crate::client::CdpClient;
use crate::frames::{
    payload_title_match, pct_encode,
    sleep_checked, FrameHub,
};
use meow_core::job_control::JobControl;
use meow_core::payload::classify;
use meow_core::payload_data::PAYLOAD_CLASSES;
use regex_lite::Regex;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

const FALLBACK_COURSE_URL: &str =
    "https://mooc2-ans.chaoxing.com/visit/interaction?s=a548613618fbf98e50ba4d24fc8a744b";

/* ==================== 基础工具 ==================== */

fn http_tabs(port: u16) -> Result<Vec<Value>, String> {
    let raw = cdp_http_get("127.0.0.1", port, "/json/list")?;
    Ok(serde_json::from_str(&raw).unwrap_or_default())
}

fn is_page(t: &Value) -> bool {
    t.get("type").and_then(|v| v.as_str()) == Some("page")
}
fn tab_url(t: &Value) -> &str {
    t.get("url").and_then(|v| v.as_str()).unwrap_or("")
}
fn tab_title(t: &Value) -> &str {
    t.get("title").and_then(|v| v.as_str()).unwrap_or("")
}

/// 列出 Edge 当前打开的学习通页面（供 GUI 勾选，免粘贴链接）
pub fn list_open_pages(port: u16) -> Vec<Value> {
    let mut out = Vec::new();
    if let Ok(tabs) = http_tabs(port) {
        for t in &tabs {
            if !is_page(t) { continue; }
            let url = tab_url(t);
            if !url.contains("chaoxing.com") { continue; }
            let title = tab_title(t);
            let index = out.len();
            out.push(json!({
                "url": url,
                "title": if title.is_empty() { "（无标题）" } else { title },
                "index": index,
            }));
        }
    }
    out
}

async fn connect_page(port: u16, url_re: &str) -> Result<(FrameHub, String), String> {
    let tabs = http_tabs(port)?;
    let re = Regex::new(url_re).map_err(|e| e.to_string())?;
    let t = tabs.iter()
        .find(|t| is_page(t) && re.is_match(tab_url(t)))
        .ok_or_else(|| "NO_SEED".to_string())?;
    let ws = t.get("webSocketDebuggerUrl").and_then(|v| v.as_str())
        .ok_or_else(|| "目标页缺少 webSocketDebuggerUrl".to_string())?;
    let mut c = CdpClient::connect(ws, None).await?;
    let _ = c.call_timeout("Page.enable", json!({}), 4000).await;
    Ok((FrameHub::new(c), tab_url(t).to_string()))
}

async fn current_url(hub: &mut FrameHub) -> String {
    hub.eval_main("location.href || ''", false, 3000).await
        .ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default()
}

/// 在后台新建标签页并连接（不激活、不抢焦点）
async fn new_tab(port: u16, url: &str) -> Result<(FrameHub, String), String> {
    let q = if url == "about:blank" { url.to_string() } else { pct_encode(url) };
    let raw = cdp_http("PUT", "127.0.0.1", port, &format!("/json/new?{q}"))?;
    let v: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    let id = v.get("id").and_then(|x| x.as_str()).ok_or("无法创建后台标签页")?.to_string();
    let ws = v.get("webSocketDebuggerUrl").and_then(|x| x.as_str()).ok_or("后台标签页缺少 webSocketDebuggerUrl")?;
    let mut c = CdpClient::connect(ws, None).await?;
    let _ = c.call_timeout("Page.enable", json!({}), 4000).await;
    let _ = c.call_timeout("Runtime.enable", json!({}), 4000).await;
    Ok((FrameHub::new(c), id))
}

fn close_tab(port: u16, id: &str) {
    if id.is_empty() { return; }
    let _ = cdp_http("GET", "127.0.0.1", port, &format!("/json/close/{id}"));
}

async fn wait_doc_ready(hub: &mut FrameHub, jobs: &JobControl, timeout_ms: u64) -> bool {
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    loop {
        if jobs.is_stopped() { return false; }
        if let Ok(v) = hub.eval_main("({href: location.href || '', ready: document.readyState || ''})", false, 3000).await {
            let href = v.get("href").and_then(|x| x.as_str()).unwrap_or("");
            let ready = v.get("ready").and_then(|x| x.as_str()).unwrap_or("");
            if href.starts_with("http") && ready != "loading" { return true; }
        }
        if Instant::now() >= deadline { return false; }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
}

fn query_params(url: &str) -> HashMap<String, String> {
    let mut m = HashMap::new();
    let q = url.split('?').nth(1).unwrap_or("");
    let q = q.split('#').next().unwrap_or("");
    for pair in q.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            m.insert(k.to_string(), v.to_string());
        }
    }
    m
}

fn set_query_param(url: &str, key: &str, val: &str) -> String {
    let (base, rest) = match url.split_once('?') { Some((b, r)) => (b, Some(r)), None => (url, None) };
    let (query, frag) = match rest {
        Some(r) => match r.split_once('#') {
            Some((q, f)) => (q.to_string(), Some(f.to_string())),
            None => (r.to_string(), None),
        },
        None => (String::new(), None),
    };
    let mut parts: Vec<String> = Vec::new();
    let mut found = false;
    for p in query.split('&').filter(|s| !s.is_empty()) {
        if let Some((k, _)) = p.split_once('=') {
            if k.eq_ignore_ascii_case(key) {
                parts.push(format!("{key}={val}"));
                found = true;
                continue;
            }
        }
        parts.push(p.to_string());
    }
    if !found { parts.push(format!("{key}={val}")); }
    let mut out = format!("{base}?{}", parts.join("&"));
    if let Some(f) = frag { out.push('#'); out.push_str(&f); }
    out
}

fn build_url(base: &str, params: &[(&str, String)]) -> String {
    let mut s = base.to_string();
    for (i, (k, v)) in params.iter().enumerate() {
        s.push(if i == 0 { '?' } else { '&' });
        s.push_str(k);
        s.push('=');
        s.push_str(v);
    }
    s
}

fn cap(url: &str, pat: &str) -> String {
    Regex::new(pat).ok()
        .and_then(|r| r.captures(url).and_then(|c| c.get(1).map(|m| m.as_str().to_string())))
        .unwrap_or_default()
}

fn norm_url(u: &str) -> String {
    let s = u.split('#').next().unwrap_or("");
    s.trim_end_matches('/').to_string()
}

fn is_login_url(u: &str) -> bool {
    u.contains("passport") || u.contains("fanyalogin") || u.to_ascii_lowercase().contains("/login")
}

fn dedupe_by_field(items: Vec<Value>, field: &str) -> Vec<Value> {
    let mut seen = HashSet::new();
    items.into_iter().filter(|x| seen.insert(x.get(field).and_then(|v| v.as_str()).unwrap_or("").to_string())).collect()
}

/* ==================== 含题标签检测 / 分类装饰 ==================== */

const LABEL_SCAN_JS: &str = r#"
const RULES = rs.map((r) => ({ ...r, re: new RegExp(r.pattern, 'i') }));
const txt = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
const NOISE = /AI生成|仅供参考|解析中|解析失败|暂无|待完成任务点|学习进度|返回课程|课程门户|章节详情|知识点[:：]|我的|全部|未开始|已完成|待批阅/;
const res = [];
for (const el of document.querySelectorAll('a,button,li,span,div,[role=tab],[class*=tab],[onclick]')) {
  const t = txt(el);
  if (!t || t.length > 14 || NOISE.test(t) || el.children.length > 4) continue;
  const hit = RULES.filter((r) => r.re.test(t)).sort((a, b) => b.priority - a.priority)[0];
  if (!hit) continue;
  if ([...el.children].some((ch) => txt(ch) === t)) continue;
  res.push({ text: t, type: hit.type, label: hit.label, priority: hit.priority });
}
return res;
"#;

async fn detect_payload_labels(hub: &mut FrameHub) -> Vec<Value> {
    let expr = format!("(function(rs){{{}}})({})", LABEL_SCAN_JS, crate::frames::payload_rules_json());
    let frames = hub.frames().await;
    let mut by_type: HashMap<String, Value> = HashMap::new();
    for f in &frames {
        if f.url == "about:blank" { continue; }
        if let Ok(v) = hub.eval(&f.id, &expr, false, 5000).await {
            if let Some(arr) = v.as_array() {
                for l in arr {
                    let t = l.get("type").and_then(|x| x.as_str()).unwrap_or("").to_string();
                    if t.is_empty() || by_type.contains_key(&t) { continue; }
                    by_type.insert(t, l.clone());
                }
            }
        }
    }
    let mut out: Vec<Value> = by_type.into_values().collect();
    out.sort_by(|a, b| {
        b.get("priority").and_then(|x| x.as_u64()).unwrap_or(0)
            .cmp(&a.get("priority").and_then(|x| x.as_u64()).unwrap_or(0))
    });
    out
}

fn chapter_tab_hint(labels: &[Value]) -> Option<Value> {
    for want in ["quiz", "summary", "practice", "example"] {
        if let Some(l) = labels.iter().find(|l| l.get("type").and_then(|v| v.as_str()) == Some(want)) {
            return Some(l.clone());
        }
    }
    None
}

fn class_by_type(t: &str) -> Option<&'static meow_core::payload::PayloadClass> {
    PAYLOAD_CLASSES.iter().find(|c| c.r#type == t)
}

/// 对应原版 scanCatalogQuizzes 里的 decorate(x)
fn decorate_item(x: &Value, hint: &Option<Value>) -> Value {
    let title = x.get("title").and_then(|v| v.as_str()).unwrap_or("");
    let own = PAYLOAD_CLASSES.iter()
        .find(|c| Regex::new(c.pattern).map(|r| r.is_match(title)).unwrap_or(false));
    let cls = own.or_else(|| hint.as_ref().and_then(|h| h.get("type").and_then(|v| v.as_str())).and_then(class_by_type));
    let (pt, pl, pg) = cls.map(|c| (c.r#type, c.label, c.group)).unwrap_or(("quiz", "章节测验", "quiz"));
    let new_title = match (own.is_some(), hint.as_ref()) {
        (false, Some(h)) => format!("{} · {}", title, h.get("label").and_then(|v| v.as_str()).unwrap_or("")),
        _ => title.to_string(),
    };
    let mut out = x.clone();
    out["title"] = json!(new_title);
    out["payloadType"] = json!(pt);
    out["payloadLabel"] = json!(pl);
    out["group"] = json!(pg);
    out
}

/* ==================== 目录读取 ==================== */

const READ_COURSES_JS: &str = r#"(() => {
  const txt = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
  const courses = [...document.querySelectorAll('#courseList .course[id^="c_"]')].map((el) => {
    const link = [...el.querySelectorAll('a[href*="stucoursemiddle"]')][0];
    const href = link ? link.href : '';
    const q = new URL(href || location.href);
    return {
      id: el.id.replace('c_', ''),
      name: txt(el.querySelector('.course-name') || el) || '未命名课程',
      clazzid: q.searchParams.get('clazzid') || (el.className.match(/stu_(\d+)/) || [])[1] || '',
      cpi: q.searchParams.get('cpi') || '',
      homeUrl: href,
    };
  }).filter((c) => c.id && c.homeUrl);
  const folders = [...document.querySelectorAll('li[id^="folder_"]')].map((el) => ({
    id: el.id.replace('folder_', ''),
    name: txt(el.querySelector('.file-name') || el.querySelector('.name-box') || el).slice(0, 40),
  })).filter((f) => f.id && f.name && !/重命名|删除/.test(f.name));
  return { courses, folders };
})()"#;

/// 读取 studentstudy 当前目录（新版 getTeacherAjax 链接），返回 [{title, chapterId, url, hasQuizLabel, tabHint}]
async fn read_studentstudy_catalog(hub: &mut FrameHub, seed_url: &str) -> Vec<Value> {
    // 章节自动切节时目录会短暂重绘：等目录节点就绪（最多 ~2.4s）
    let wait_until = Instant::now() + Duration::from_millis(2400);
    loop {
        let ok = hub.eval_main("!!document.querySelector('.posCatalog_name[onclick*=\"getTeacherAjax\"]')", false, 2000)
            .await.ok().and_then(|v| v.as_bool()).unwrap_or(false);
        if ok || Instant::now() >= wait_until { break; }
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
    let labels = detect_payload_labels(hub).await;
    let hint = chapter_tab_hint(&labels);
    let items_js = r#"(() => {
      const txt = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
      const nodes = [...document.querySelectorAll('.posCatalog_name[onclick*="getTeacherAjax"]')];
      const out = [], seen = new Set();
      for (const el of nodes) {
        const m = (el.getAttribute('onclick') || '').match(/getTeacherAjax\(\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]/);
        if (!m) continue;
        const title = txt(el).slice(0, 60);
        if (!title || seen.has(m[3])) continue;
        seen.add(m[3]);
        out.push({ title, chapterId: m[3], courseId: m[1], clazzid: m[2] });
      }
      return out;
    })()"#;
    let arr = hub.eval_main(items_js, false, 5000).await.unwrap_or(json!([]));
    let mut out = Vec::new();
    for mut it in arr.as_array().cloned().unwrap_or_default() {
        let Some(cid) = it.get("chapterId").and_then(|v| v.as_str()).map(String::from) else { continue };
        let mut url = set_query_param(seed_url, "chapterId", &cid);
        if let Some(c) = it.get("courseId").and_then(|v| v.as_str()) { if !c.is_empty() { url = set_query_param(&url, "courseId", c); } }
        if let Some(c) = it.get("clazzid").and_then(|v| v.as_str()) { if !c.is_empty() { url = set_query_param(&url, "clazzid", c); } }
        it["url"] = json!(url);
        it["hasQuizLabel"] = json!(hint.is_some());
        if let Some(h) = &hint { it["tabHint"] = h.clone(); }
        out.push(it);
    }
    out
}

const READ_TREE_JS: &str = r#"(() => {
  const txt = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
  const clean = (s) => s.slice(0, 60).replace(/\s*(已完成|未完成|待批阅|进行中|未开始)\s*$/, '').trim();
  let enc = '', cpi = '';
  try {
    const src = window.toOld ? String(window.toOld) : '';
    enc = (src.match(/var\s+enc\s*=\s*['"]([^'"]+)['"]/) || [])[1] || '';
    cpi = (src.match(/var\s+cpi\s*=\s*['"]?(\d+)/) || [])[1] || '';
  } catch (_) {}
  // 新版 mooc2-ans 目录页：toOld 不是全局函数，enc 写在目录 iframe 的内联 <script>（var enc = "..."）里
  if (!enc || !cpi) {
    for (const s of document.scripts) {
      const t = s.textContent || '';
      if (!enc) { const m = t.match(/var\s+enc\s*=\s*['"]([^'"]+)['"]/); if (m) enc = m[1]; }
      if (!cpi) { const m = t.match(/var\s+cpi\s*=\s*['"]?(\d+)/); if (m) cpi = m[1]; }
      if (enc && cpi) break;
    }
  }
  const readToOld = (e) => {
    const oc = e.getAttribute('onclick') || '';
    const m = oc.match(/toOld\(\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]/);
    if (!m) return null;
    return { title: clean(txt(e)), chapterId: m[2], courseId: m[1], clazzid: m[3] };
  };
  const readAjax = (e) => {
    const oc = e.getAttribute('onclick') || '';
    const m = oc.match(/getTeacherAjax\(\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]/);
    if (!m) return null;
    return { title: clean(txt(e)), chapterId: m[3], courseId: m[1], clazzid: m[2] };
  };
  const seen = new Set();
  const finish = (arr) => arr.filter((x) => x && x.title && x.chapterId && !seen.has(x.chapterId) && seen.add(x.chapterId));
  let nodes = [...document.querySelectorAll('div[id^="cur"][onclick*="toOld"], .chapter_item[onclick*="toOld"], .posCatalog_name[onclick*="toOld"], [onclick*="toOld"]')];
  let items = finish(nodes.map(readToOld));
  if (!items.length) {
    nodes = [...document.querySelectorAll('.posCatalog_name[onclick*="getTeacherAjax"], [onclick*="getTeacherAjax"]')];
    items = finish(nodes.map(readAjax));
  }
  return { items, enc, cpi };
})()"#;

/// 从课程主页「章节」视图（mycourse/stu）读章节目录树，返回 [{title, chapterId, url}]
async fn read_mycourse_chapter_tree(hub: &mut FrameHub, seed_url: &str) -> Vec<Value> {
    // 先切回「章节」视图：作业/考试扫描会把左侧导航切走
    let click_chapter = r#"(() => {
      const direct = document.querySelector('a[data-url*="studentcourse"], a[title="章节"]');
      if (direct) { direct.click(); return true; }
      const cands = [...document.querySelectorAll('li, a, span')].filter((e) => (e.innerText || '').replace(/\s+/g, ' ').trim() === '章节');
      const e = cands.find((x) => x.tagName === 'LI') || cands[0];
      if (!e) return false;
      (e.closest('a') || e).click();
      return true;
    })()"#;
    let _ = hub.eval_main(click_chapter, false, 3000).await;
    let q0 = query_params(seed_url);
    let frame_re = Regex::new("studentcourse|mycourse|chapter|content").unwrap();
    let mut out: Vec<Value> = Vec::new();
    // 章节 iframe 异步加载：轮询至目录出现（最多约 6s）
    for attempt in 0..10 {
        if attempt > 0 { tokio::time::sleep(Duration::from_millis(600)).await; }
        let frames = hub.frames().await;
        for f in &frames {
            if f.url == "about:blank" || !frame_re.is_match(&f.url) { continue; }
            let Ok(got) = hub.eval(&f.id, READ_TREE_JS, false, 6000).await else { continue };
            let items = got.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
            if items.is_empty() { continue; }
            let enc_s = got.get("enc").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let cpi_s = got.get("cpi").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let enc = if enc_s.is_empty() { q0.get("enc").cloned().unwrap_or_default() } else { enc_s };
            let cpi_v = if cpi_s.is_empty() { q0.get("cpi").cloned().unwrap_or_default() } else { cpi_s };
            for it in items {
                let title = it.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let cid = it.get("chapterId").and_then(|v| v.as_str()).unwrap_or("").to_string();
                if title.is_empty() || cid.is_empty() { continue; }
                let course_id = it.get("courseId").and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty()).map(String::from)
                    .or_else(|| q0.get("courseId").cloned()).unwrap_or_default();
                let clazzid = it.get("clazzid").and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty()).map(String::from)
                    .or_else(|| q0.get("clazzid").cloned()).unwrap_or_default();
                let url = build_url("https://mooc1.chaoxing.com/mycourse/studentstudy", &[
                    ("chapterId", cid.clone()),
                    ("courseId", course_id),
                    ("clazzid", clazzid),
                    ("cpi", cpi_v.clone()),
                    ("enc", enc.clone()),
                    ("mooc2", "1".into()),
                    ("hidetype", "0".into()),
                    ("fanyaVersion", "0".into()),
                ]);
                out.push(json!({"title": title, "chapterId": cid, "url": url}));
            }
            if !out.is_empty() { break; }
        }
        if !out.is_empty() { break; }
    }
    out
}

/* ==================== 扫描实现 ==================== */

async fn probe_tab_labels(port: u16, url: &str) -> Vec<Value> {
    let Ok((mut hub, id)) = new_tab(port, "about:blank").await else { return vec![] };
    let _ = hub.cdp.call_timeout("Page.navigate", json!({"url": url}), 8000).await;
    let jobs = JobControl::new();
    wait_doc_ready(&mut hub, &jobs, 20000).await;
    sleep_checked(2400, &jobs).await;
    let labels = detect_payload_labels(&mut hub).await;
    close_tab(port, &id);
    labels
}

/// 对应原版 scanCatalogQuizzes：从目录扫描所有可能含题的章节链接
pub async fn scan_catalog_quizzes(hub: &mut FrameHub, seed_url: &str, port: u16) -> Value {
    if is_login_url(seed_url) {
        return json!({"ok": false, "error": "当前是登录页，请先在 Edge 里登录学习通并打开章节页", "items": []});
    }
    let labels = detect_payload_labels(hub).await;
    let mut hint = chapter_tab_hint(&labels);

    if seed_url.contains("mycourse/stu") {
        let tree = read_mycourse_chapter_tree(hub, seed_url).await;
        if hint.is_none() && !tree.is_empty() {
            // 主页看不到章节详情 tab：静默探测首节详情页一次，识别「2 章节测验 / 单元小结 / 随堂练习」
            if let Some(u) = tree[0].get("url").and_then(|v| v.as_str()) {
                let probe = probe_tab_labels(port, u).await;
                if let Some(h) = chapter_tab_hint(&probe) { hint = Some(h); }
            }
        }
        let tab_mode = hint.is_some();
        let items: Vec<Value> = tree.into_iter()
            .filter(|x| {
                let t = x.get("title").and_then(|v| v.as_str()).unwrap_or("");
                !t.is_empty() && t.chars().count() <= 60 && (payload_title_match(t) || tab_mode)
            })
            .map(|x| decorate_item(&x, &hint))
            .collect();
        let out = dedupe_by_field(items, "chapterId");
        return json!({"ok": true, "items": out, "mode": if tab_mode { "quizTab" } else { "title" }, "labels": labels});
    }

    if !seed_url.contains("studentstudy") {
        return json!({"ok": false, "error": "请先打开一个章节学习页(studentstudy)或课程主页章节视图作为种子", "items": []});
    }
    let catalog = read_studentstudy_catalog(hub, seed_url).await;
    if !catalog.is_empty() {
        let tab_mode = catalog.iter().any(|x| x.get("hasQuizLabel").and_then(|v| v.as_bool()) == Some(true));
        let items: Vec<Value> = catalog.into_iter()
            .filter(|x| {
                let t = x.get("title").and_then(|v| v.as_str()).unwrap_or("");
                !t.is_empty() && t.chars().count() <= 60
            })
            .map(|x| decorate_item(&x, &hint))
            .filter(|x| {
                let t = x.get("title").and_then(|v| v.as_str()).unwrap_or("");
                tab_mode || payload_title_match(t)
            })
            .collect();
        return json!({"ok": true, "items": items, "mode": if tab_mode { "quizTab" } else { "title" }, "labels": labels});
    }
    json!({"ok": false, "error": "页面目录里没有找到可提取的章节（请确认已打开课程章节页）", "items": [], "labels": labels})
}

const KNOWLEDGE_SCAN_JS: &str = r#"(() => {
  const items = [];
  const EXCLUDE = /^(章节测试|章节测验|单元测试|结课考试|期末考试|综合测试|作业)$|测验$|测试$/;
  document.querySelectorAll('.posCatalog_name').forEach((el) => {
    const title = (el.innerText || '').replace(/\s+/g, ' ').trim();
    if (!title || title.length > 40 || EXCLUDE.test(title)) return;
    let chapterId = '';
    const parent = el.closest('div[id^="cur"]');
    if (parent) chapterId = parent.id.replace('cur', '');
    if (!chapterId) {
      const m = (el.getAttribute('onclick') || '').match(/getTeacherAjax\(\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]/);
      if (m) chapterId = m[3];
    }
    if (!chapterId) {
      const m2 = (el.getAttribute('onclick') || '').match(/getTeacherAjax\([^,]+,[^,]+,\s*['"]?(\d+)['"]?\s*\)/);
      if (m2) chapterId = m2[1];
    }
    if (!chapterId) return;
    items.push({ title, chapterId });
  });
  const seen = new Set();
  return items.filter((o) => !seen.has(o.chapterId) && seen.add(o.chapterId));
})()"#;

/// 对应原版 scanCatalogKnowledge：扫描目录里所有知识点（每节课例题）
pub async fn scan_catalog_knowledge(hub: &mut FrameHub, seed_url: &str) -> Value {
    if is_login_url(seed_url) {
        return json!({"ok": false, "error": "当前是登录页，请先在 Edge 里登录学习通并打开章节页", "items": []});
    }
    let exclude = Regex::new("(章节测试|章节测验|单元测试|结课考试|期末考试|综合测试|作业|习题|练习|试卷)$|(^|\\s)测验$|测试$").unwrap();
    if seed_url.contains("mycourse/stu") {
        let tree = read_mycourse_chapter_tree(hub, seed_url).await;
        let items: Vec<Value> = tree.into_iter()
            .filter(|x| {
                let t = x.get("title").and_then(|v| v.as_str()).unwrap_or("");
                !t.is_empty() && t.chars().count() <= 40 && !exclude.is_match(t)
            })
            .collect();
        let out = dedupe_by_field(items, "chapterId");
        return json!({"ok": true, "items": out});
    }
    if !seed_url.contains("studentstudy") {
        return json!({"ok": false, "error": "请先打开一个章节学习页(studentstudy)或课程主页章节视图作为种子", "items": []});
    }
    let v = hub.eval_main(KNOWLEDGE_SCAN_JS, false, 5000).await.unwrap_or(json!([]));
    let items: Vec<Value> = v.as_array().cloned().unwrap_or_default().into_iter().map(|it| {
        let cid = it.get("chapterId").and_then(|v| v.as_str()).unwrap_or("");
        let url = set_query_param(seed_url, "chapterId", cid);
        json!({"title": it.get("title").cloned().unwrap_or(json!("")), "chapterId": cid, "url": url})
    }).collect();
    json!({"ok": true, "items": items})
}

const CLICK_NAV_JS: &str = r#"
const exact = (e) => (e.innerText || '').replace(/\s+/g, ' ').trim() === lb;
const vis = (e) => e && e.offsetParent !== null;
const byTitle = [...document.querySelectorAll('a[title], li[title], span[title]')].find((e) => ((e.getAttribute('title') || '').trim() === lb) && vis(e));
if (byTitle) { (byTitle.closest('a') || byTitle).click(); return true; }
const li = [...document.querySelectorAll('li')].find((e) => exact(e) && vis(e));
if (li) { (li.querySelector('a') || li).click(); return true; }
const any = [...document.querySelectorAll('a, span.nav_content')].find((e) => exact(e) && vis(e));
if (any) { (any.closest('a') || any).click(); return true; }
return false;
"#;

const HW_READ_JS: &str = r#"(() => {
  return [...document.querySelectorAll('li[data]')].map((e) => {
    const data = e.getAttribute('data') || '';
    if (!/work\/(task|view)/.test(data)) return null;
    const label = (e.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    const noAnswer = /未开始/.test(label);
    const title = label.split(/\s*;\s*/)[0].trim()
      || (e.innerText || '').replace(/\s+/g, ' ').trim().split(/\s+(未开始|已完成|待批阅)/)[0];
    return { title, url: data, noAnswer };
  }).filter(Boolean);
})()"#;

const EXAM_READ_JS: &str = r#"(() => {
  return [...document.querySelectorAll('[onclick*="viewExamAnswer"]')].map((e) => {
    const oc = e.getAttribute('onclick') || '';
    const m = oc.match(/viewExamAnswer\(['"](\d+)['"],\s*['"](\d+)['"]\)/);
    if (!m) return null;
    const title = (e.innerText || '').replace(/\s+/g, ' ').trim().replace(/\s*(已完成|未完成|待批阅|智能分析)/g, '').trim();
    return { title, examId: m[1], answerId: m[2] };
  }).filter(Boolean);
})()"#;

const EXAM_STATUS_JS: &str = r#"(() => {
  return [...document.querySelectorAll('[onclick*="viewExamAnswer"]')].map((e) => {
    const oc = e.getAttribute('onclick') || '';
    const m = oc.match(/viewExamAnswer\(['"](\d+)['"],\s*['"](\d+)['"]\)/);
    if (!m) return null;
    const li = e.closest('li');
    const status = (li && li.innerText || e.innerText || '').replace(/\s+/g, ' ');
    return { answerId: m[2], examId: m[1], pending: /待批阅/.test(status) };
  }).filter(Boolean);
})()"#;

async fn click_nav(hub: &mut FrameHub, label: &str) -> bool {
    let expr = format!("(function(lb){{{}}})({})", CLICK_NAV_JS, serde_json::to_string(label).unwrap_or_default());
    hub.eval_main(&expr, false, 3000).await.ok().and_then(|v| v.as_bool()).unwrap_or(false)
}

async fn read_frame(hub: &mut FrameHub, url_re: &str, js: &str) -> Option<Value> {
    let re = Regex::new(url_re).ok()?;
    for attempt in 0..8 {
        if attempt > 0 { tokio::time::sleep(Duration::from_millis(500)).await; }
        let frames = hub.frames().await;
        for f in &frames {
            if f.url == "about:blank" || !re.is_match(&f.url) { continue; }
            if let Ok(v) = hub.eval(&f.id, js, false, 6000).await {
                if v.as_array().map(|a| !a.is_empty()).unwrap_or(false) { return Some(v); }
            }
        }
    }
    None
}

/// 对应原版 scanHomeworkExams：读取课程页「作业 / 考试」列表并构造带答案的详情页链接
pub async fn scan_homework_exams(hub: &mut FrameHub, seed_url: &str, wait_ms: u64) -> Value {
    if is_login_url(seed_url) {
        return json!({"ok": false, "error": "当前是登录页，请先登录学习通", "items": []});
    }
    if !seed_url.contains("mycourse/stu") && !seed_url.contains("studentstudy") {
        return json!({"ok": false, "error": "请先在 Edge 打开课程主页（网址含 mycourse/stu 或 studentstudy）", "items": []});
    }
    let wait = wait_ms.clamp(1500, 6000);
    let mut items: Vec<Value> = Vec::new();
    let course_id = cap(seed_url, "(?i)courseId=(\\d+)");
    let class_id = {
        let a = cap(seed_url, "(?i)classId=(\\d+)");
        if a.is_empty() { cap(seed_url, "(?i)clazzid=(\\d+)") } else { a }
    };
    let cpi = cap(seed_url, "(?i)cpi=(\\d+)");

    // 1) 作业：work/list 的 li[data]
    click_nav(hub, "作业").await;
    tokio::time::sleep(Duration::from_millis(wait)).await;
    let hw = read_frame(hub, "work/list", HW_READ_JS).await;
    let mut skipped_homework = 0u64;
    if let Some(arr) = hw.and_then(|v| v.as_array().cloned()) {
        let mut seen = HashSet::new();
        for h in arr {
            let no_ans = h.get("noAnswer").and_then(|v| v.as_bool()).unwrap_or(false);
            if no_ans { skipped_homework += 1; continue; }
            let url = h.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let key = {
                let w = cap(&url, "workId=(\\d+)");
                if w.is_empty() { url.clone() } else { w }
            };
            if !seen.insert(key) { continue; }
            let title = h.get("title").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or("作业");
            items.push(json!({"kind": "作业", "title": title, "url": url}));
        }
    }

    // 2) 考试：exam-list 的 viewExamAnswer(examId, answerId) → 新版必须经 mycourse/transfer 中转
    click_nav(hub, "考试").await;
    tokio::time::sleep(Duration::from_millis(wait)).await;
    let ex = read_frame(hub, "exam-list", EXAM_READ_JS).await;
    let mut skipped_exams = 0u64;
    if let Some(arr) = ex.and_then(|v| v.as_array().cloned()) {
        let status_list = read_frame(hub, "exam-list", EXAM_STATUS_JS).await
            .and_then(|v| v.as_array().cloned()).unwrap_or_default();
        let mut seen = HashSet::new();
        for e in arr {
            let exam_id = e.get("examId").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let answer_id = e.get("answerId").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if !seen.insert(answer_id.clone()) { continue; }
            let pending = status_list.iter().any(|s| {
                s.get("answerId").and_then(|v| v.as_str()) == Some(answer_id.as_str())
                    && s.get("pending").and_then(|v| v.as_bool()) == Some(true)
            });
            if pending { skipped_exams += 1; continue; }
            if course_id.is_empty() || class_id.is_empty() { continue; }
            let detail_path = format!(
                "/exam-ans/exam/test/reVersionPaperMarkContentNew?courseId={}&classId={}&p=1&id={}&ut=s&newMooc=true&qbanksystem=1{}",
                course_id, class_id, answer_id,
                if cpi.is_empty() { String::new() } else { format!("&cpi={}", cpi) }
            );
            let url = format!(
                "https://mooc1.chaoxing.com/exam-ans/mycourse/transfer?moocId={}&clazzid={}&ut=s&refer={}",
                course_id, class_id, pct_encode(&detail_path)
            );
            let title = e.get("title").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or("考试");
            items.push(json!({"kind": "考试", "title": title, "url": url, "examId": exam_id, "answerId": answer_id}));
        }
    }

    // 恢复到原 tab（作业）
    click_nav(hub, "作业").await;

    let homework = items.iter().filter(|x| x["kind"] == json!("作业")).count();
    let exams = items.iter().filter(|x| x["kind"] == json!("考试")).count();
    json!({
        "ok": true, "items": items, "homework": homework, "exams": exams,
        "skippedHomework": skipped_homework, "skippedExams": skipped_exams,
    })
}

const EMBEDDED_SCAN_JS: &str = r#"
const URL_RE = new RegExp(reSrc, 'i');
const txt = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
const res = [];
for (const el of document.querySelectorAll('a[href],a[data-url],li[data],[onclick]')) {
  const label = txt(el).slice(0, 80);
  const href = el.getAttribute('href') || '';
  const data = el.getAttribute('data') || '';
  const dataUrl = el.getAttribute('data-url') || '';
  const oc = el.getAttribute('onclick') || '';
  let raw = '';
  if (/^https?:\/\//i.test(data)) raw = data;
  else if (dataUrl) raw = dataUrl;
  else if (/^https?:\/\//i.test(href)) raw = href;
  if (!raw && oc) { const m = oc.match(/['"](https?:\/\/[^'"]+)['"]/); if (m) raw = m[1]; }
  if (!raw || !URL_RE.test(raw)) continue;
  if (/\.(mp4|pdf|png|jpg|jpeg|gif|css|js)(\?|$)/i.test(raw)) continue;
  if (/javascript:|void\(0\)/i.test(raw)) continue;
  let abs = raw;
  try { abs = new URL(raw, location.href).toString(); } catch (_) { continue; }
  res.push({ url: abs, title: label, hint: href + ' ' + oc });
}
return res;
"#;

/// 对应原版 scanEmbeddedPayloads：扫描页面及所有 iframe 内嵌的直接含题链接
pub async fn scan_embedded_payloads(hub: &mut FrameHub, seed_url: &str) -> Vec<Value> {
    let expr = format!("(function(reSrc){{{}}})({})", EMBEDDED_SCAN_JS,
        serde_json::to_string(meow_core::payload_data::PAYLOAD_URL_PATTERN).unwrap_or_default());
    let home_url = norm_url(seed_url);
    let skip_abs = Regex::new("i\\.chaoxing\\.com/base|passport|fanyalogin").unwrap();
    let skip_list = Regex::new("/work/list|exam-list|stuActiveList|topic/topicList|wrongque/page").unwrap();
    let t_re = Regex::new("[?&]t=\\d+").unwrap();
    let frames = hub.frames().await;
    let mut out: Vec<Value> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for f in &frames {
        if f.url == "about:blank" || !f.url.contains("chaoxing.com") { continue; }
        let Ok(v) = hub.eval(&f.id, &expr, false, 6000).await else { continue };
        for x in v.as_array().map(|a| a.as_slice()).unwrap_or(&[]) {
            let url = x.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if url.is_empty() { continue; }
            if skip_abs.is_match(&url) { continue; }
            if norm_url(&url) == home_url { continue; }
            if skip_list.is_match(&url) { continue; }
            let url = t_re.replace_all(&url, "").to_string();
            if !seen.insert(url.clone()) { continue; }
            let title = x.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let hint = x.get("hint").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let cls = classify(&format!("{} {}", title, hint), &url);
            let cls_title = cls.label.clone();
            let cls_type = cls.r#type.clone();
            let cls_label = cls.label.clone();
            let cls_group = cls.group.clone();
            out.push(json!({
                "title": if title.is_empty() { cls_title } else { title },
                "url": url,
                "payloadType": cls_type,
                "payloadLabel": cls_label,
                "group": cls_group,
                "source": "embedded",
            }));
            if out.len() >= 120 { return out; }
        }
    }
    out
}

fn push_scan_items(items: &mut Vec<Value>, list: &[Value], source: &str, kinds: &HashSet<String>) {
    for x in list {
        let url = x.get("url").and_then(|v| v.as_str()).unwrap_or("");
        if url.is_empty() { continue; }
        let text = x.get("payloadLabel").and_then(|v| v.as_str())
            .or_else(|| x.get("kind").and_then(|v| v.as_str()))
            .or_else(|| x.get("title").and_then(|v| v.as_str()))
            .unwrap_or("");
        let cls = classify(text, url);
        let group = x.get("group").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from).unwrap_or(cls.group);
        let check_key = match group.as_str() {
            "homework" => "homework", "exam" => "exam", "knowledge" => "knowledge", _ => "quiz",
        };
        if !kinds.contains(check_key) { continue; }
        let kind = match check_key {
            "homework" => "作业", "exam" => "考试", "knowledge" => "课程例题", _ => "章节测试",
        };
        let title = x.get("title").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
        let payload_label = x.get("payloadLabel").and_then(|v| v.as_str()).unwrap_or("");
        let payload_type = x.get("payloadType").and_then(|v| v.as_str()).unwrap_or("");
        items.push(json!({
            "title": title.unwrap_or(&cls.label),
            "url": url,
            "chapterId": x.get("chapterId").and_then(|v| v.as_str()).unwrap_or(""),
            "kind": kind,
            "label": if payload_label.is_empty() { &cls.label } else { payload_label },
            "checkKey": check_key,
            "payloadType": if payload_type.is_empty() { &cls.r#type } else { payload_type },
            "payloadLabel": if payload_label.is_empty() { &cls.label } else { payload_label },
            "group": group,
            "source": x.get("source").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or(source),
        }));
    }
}

/// 对应原版 scanQuestionPayloads：汇总课程内一切可能含题的 payload
pub async fn scan_question_payloads(hub: &mut FrameHub, seed_url: &str, kinds: &[String], wait_ms: u64, port: u16) -> Value {
    let kinds_set: HashSet<String> = if kinds.is_empty() {
        ["quiz", "homework", "exam", "knowledge"].iter().map(|s| s.to_string()).collect()
    } else { kinds.iter().cloned().collect() };
    let mut items: Vec<Value> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut stats = serde_json::Map::new();

    if kinds_set.contains("quiz") || kinds_set.contains("knowledge") {
        let quiz = scan_catalog_quizzes(hub, seed_url, port).await;
        if quiz["ok"].as_bool() == Some(true) {
            if let Some(arr) = quiz["items"].as_array() {
                push_scan_items(&mut items, arr, "catalog", &kinds_set);
                stats.insert("catalog".into(), json!(arr.len()));
                if let Some(m) = quiz.get("mode") { stats.insert("mode".into(), m.clone()); }
            }
        } else {
            errors.push(format!("目录扫描: {}", quiz["error"].as_str().unwrap_or("失败")));
        }
        let know = scan_catalog_knowledge(hub, seed_url).await;
        if know["ok"].as_bool() == Some(true) && kinds_set.contains("knowledge") {
            let mapped: Vec<Value> = know["items"].as_array().cloned().unwrap_or_default().into_iter()
                .map(|mut x| { x["group"] = json!("knowledge"); x["payloadType"] = json!("example"); x["payloadLabel"] = json!("课程例题"); x })
                .collect();
            let n = mapped.len();
            push_scan_items(&mut items, &mapped, "knowledge", &kinds_set);
            stats.insert("knowledge".into(), json!(n));
        }
    }
    if kinds_set.contains("homework") || kinds_set.contains("exam") {
        let he = scan_homework_exams(hub, seed_url, wait_ms).await;
        if he["ok"].as_bool() == Some(true) {
            if let Some(arr) = he["items"].as_array() {
                push_scan_items(&mut items, arr, "homework-exam", &kinds_set);
                stats.insert("homework".into(), he.get("homework").cloned().unwrap_or(json!(0)));
                stats.insert("exams".into(), he.get("exams").cloned().unwrap_or(json!(0)));
            }
        } else {
            errors.push(format!("作业/考试扫描: {}", he["error"].as_str().unwrap_or("失败")));
        }
    }
    let embedded = scan_embedded_payloads(hub, seed_url).await;
    let embedded_n = embedded.len();
    push_scan_items(&mut items, &embedded, "embedded", &kinds_set);
    stats.insert("embedded".into(), json!(embedded_n));

    let t_re = Regex::new("[?&]t=\\d+").unwrap();
    let mut seen = HashSet::new();
    let unique: Vec<Value> = items.into_iter().filter(|x| {
        let chapter = x.get("chapterId").and_then(|v| v.as_str()).unwrap_or("");
        let ptype = x.get("payloadType").and_then(|v| v.as_str()).unwrap_or("");
        let source = x.get("source").and_then(|v| v.as_str()).unwrap_or("");
        let key = if !chapter.is_empty() && !ptype.is_empty() && ptype != "unknown" && source == "catalog" {
            format!("{}|{}", chapter, ptype)
        } else {
            t_re.replace_all(x.get("url").and_then(|v| v.as_str()).unwrap_or(""), "").to_string()
        };
        seen.insert(key)
    }).collect();
    json!({"ok": true, "items": unique, "errors": errors, "stats": stats})
}

/* ==================== 命令入口（按已打开的种子页扫描） ==================== */

pub async fn scan_catalog(port: u16, wait_ms: u64) -> Value {
    let (mut hub, seed0) = match connect_page(port, "studentstudy|mycourse/stu").await {
        Ok(v) => v,
        Err(e) => {
            let msg = if e == "NO_SEED" { meow_core::i18n::msg("msg.noSeed", &[]) } else { e };
            return json!({"ok": false, "error": msg, "items": []});
        }
    };
    let live = current_url(&mut hub).await;
    let seed_url = if live.starts_with("http") { live } else { seed0 };
    let mut v = scan_catalog_quizzes(&mut hub, &seed_url, port).await;
    if v["items"].is_array() {
        let n = v["items"].as_array().map(|a| a.len()).unwrap_or(0);
        v["count"] = json!(n);
    }
    let _ = wait_ms;
    v
}

pub async fn scan_knowledge(port: u16) -> Value {
    let (mut hub, seed0) = match connect_page(port, "studentstudy|mycourse/stu").await {
        Ok(v) => v,
        Err(e) => {
            let msg = if e == "NO_SEED" { meow_core::i18n::msg("msg.noSeed", &[]) } else { e };
            return json!({"ok": false, "error": msg, "items": []});
        }
    };
    let live = current_url(&mut hub).await;
    let seed_url = if live.starts_with("http") { live } else { seed0 };
    let mut v = scan_catalog_knowledge(&mut hub, &seed_url).await;
    if v["items"].is_array() {
        let n = v["items"].as_array().map(|a| a.len()).unwrap_or(0);
        v["count"] = json!(n);
    }
    v
}

pub async fn scan_homework_exams_cmd(port: u16, wait_ms: u64) -> Value {
    let (mut hub, seed0) = match connect_page(port, "mycourse/stu|studentstudy").await {
        Ok(v) => v,
        Err(e) => {
            let msg = if e == "NO_SEED" { meow_core::i18n::msg("msg.noSeedHome", &[]) } else { e };
            return json!({"ok": false, "error": msg, "items": []});
        }
    };
    let live = current_url(&mut hub).await;
    let seed_url = if live.starts_with("http") { live } else { seed0 };
    scan_homework_exams(&mut hub, &seed_url, wait_ms).await
}

/* ==================== 课程发现（discover-courses） ==================== */

/// 从 i.chaoxing.com/base 进入，递归文件夹发现全部课程（对应 catalog-discovery.js discover）
pub async fn discover_courses(port: u16, jobs: &JobControl, on_progress: &mut (dyn FnMut(u64, u64, &str) + Send)) -> Value {
    if jobs.is_stopped() { return json!({"ok": false, "stopped": true, "error": "", "courses": []}); }
    let (mut hub, tab_id) = match new_tab(port, "about:blank").await {
        Ok(v) => v,
        Err(e) => return json!({"ok": false, "error": e, "courses": []}),
    };
    let result: Value = async {
        let _ = hub.cdp.call_timeout("Page.navigate", json!({"url": "https://i.chaoxing.com/base"}), 10000).await;
        wait_doc_ready(&mut hub, jobs, 30000).await;
        if jobs.is_stopped() { return json!({"ok": false, "stopped": true, "error": "", "courses": []}); }
        sleep_checked(1400, jobs).await;
        let href = current_url(&mut hub).await;
        if is_login_url(&href) {
            return json!({"ok": false, "error": "尚未登录学习通，请先扫码登录", "courses": []});
        }
        let entry_js = r#"(() => {
          const items = [...document.querySelectorAll('li [name="课程"],li [name="課程"]')];
          for (const el of items) {
            const u = el.getAttribute('dataurl') || el.dataset.url || '';
            if (/interaction|course/i.test(u)) return u;
          }
          return '';
        })()"#;
        let entry = hub.eval_main(entry_js, false, 4000).await.ok().and_then(|v| v.as_str().map(String::from))
            .filter(|s| !s.is_empty()).unwrap_or_else(|| FALLBACK_COURSE_URL.to_string());

        struct WalkItem { folder_ids: Vec<String>, path_names: Vec<String>, depth: usize }
        let mut stack = vec![WalkItem { folder_ids: vec![], path_names: vec![], depth: 0 }];
        let mut visited_folders: HashSet<String> = HashSet::new();
        let mut out: Vec<Value> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();

        while let Some(item) = stack.pop() {
            if jobs.is_stopped() { return json!({"ok": false, "stopped": true, "error": "", "courses": []}); }
            if item.depth > 4 || visited_folders.len() >= 24 { continue; }
            let path_label = if item.path_names.is_empty() { "课程首页".to_string() } else { item.path_names.join(" / ") };
            on_progress(out.len() as u64, 0, &path_label);
            let _ = hub.cdp.call_timeout("Page.navigate", json!({"url": entry}), 10000).await;
            wait_doc_ready(&mut hub, jobs, 30000).await;
            if !sleep_checked(1200, jobs).await {
                return json!({"ok": false, "stopped": true, "error": "", "courses": []});
            }
            for fid in &item.folder_ids {
                let expr = format!("(function(id){{ try {{ window.intoFolder(id); return true; }} catch (_) {{ return false; }} }})({})",
                    serde_json::to_string(fid).unwrap_or_default());
                let _ = hub.eval_main(&expr, false, 3000).await;
                if !sleep_checked(500, jobs).await {
                    return json!({"ok": false, "stopped": true, "error": "", "courses": []});
                }
            }
            let snap = hub.eval_main(READ_COURSES_JS, false, 5000).await.unwrap_or(json!({"courses": [], "folders": []}));
            for c in snap.get("courses").and_then(|v| v.as_array()).map(|a| a.as_slice()).unwrap_or(&[]) {
                let id = c.get("id").and_then(|v| v.as_str()).unwrap_or("");
                let cl = c.get("clazzid").and_then(|v| v.as_str()).unwrap_or("");
                if !seen.insert(format!("{}|{}", id, cl)) { continue; }
                let mut cc = c.clone();
                cc["folder"] = json!(item.path_names.join(" / "));
                out.push(cc);
            }
            on_progress(out.len() as u64, 0, &format!("已发现 {} 门课程", out.len()));
            if let Some(fs) = snap.get("folders").and_then(|v| v.as_array()) {
                for f in fs.iter().rev() {
                    let fid = f.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    if fid.is_empty() || visited_folders.contains(&fid) { continue; }
                    if visited_folders.len() >= 24 { break; }
                    visited_folders.insert(fid.clone());
                    let mut ids = item.folder_ids.clone();
                    ids.push(fid);
                    let mut names = item.path_names.clone();
                    names.push(f.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string());
                    stack.push(WalkItem { folder_ids: ids, path_names: names, depth: item.depth + 1 });
                }
            }
        }
        let folders: Vec<String> = {
            let mut fs: Vec<String> = Vec::new();
            for c in &out {
                if let Some(f) = c.get("folder").and_then(|v| v.as_str()) {
                    if !f.is_empty() && !fs.iter().any(|x| x == f) { fs.push(f.to_string()); }
                }
            }
            fs
        };
        json!({"ok": true, "courses": out, "folders": folders, "total": out.len(), "entry": entry})
    }.await;
    close_tab(port, &tab_id);
    result
}

/* ==================== 批量规划（plan-extraction） ==================== */

/// 对选中的课程逐门扫描所有含题 payload（对应 catalog-discovery.js plan）
pub async fn plan_extraction(port: u16, jobs: &JobControl, opts: &Value, on_progress: &mut (dyn FnMut(u64, u64, &str) + Send)) -> Value {
    let kinds: Vec<String> = opts.get("kinds").and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect::<Vec<_>>())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| vec!["quiz".into(), "homework".into(), "exam".into(), "knowledge".into()]);
    let ids: HashSet<String> = opts.get("courseIds").and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    let courses: Vec<Value> = opts.get("courses").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let selected: Vec<Value> = courses.into_iter()
        .filter(|c| ids.contains(c.get("id").and_then(|v| v.as_str()).unwrap_or(""))).collect();
    let total = selected.len();
    if total == 0 { return json!({"ok": true, "items": [], "errors": [], "total": 0}); }
    if jobs.is_stopped() { return json!({"ok": false, "stopped": true, "error": "", "items": [], "errors": []}); }
    let (mut hub, tab_id) = match new_tab(port, "about:blank").await {
        Ok(v) => v,
        Err(e) => return json!({"ok": false, "error": e, "items": [], "errors": []}),
    };
    let mut items: Vec<Value> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut i = 0usize;
    for c in &selected {
        if jobs.is_stopped() { break; }
        i += 1;
        let name = c.get("name").and_then(|v| v.as_str()).unwrap_or("");
        on_progress(i as u64, total as u64, name);
        let home_url = c.get("homeUrl").and_then(|v| v.as_str()).unwrap_or("");
        if home_url.is_empty() { continue; }
        let _ = hub.cdp.call_timeout("Page.navigate", json!({"url": home_url}), 10000).await;
        wait_doc_ready(&mut hub, jobs, 45000).await;
        if !sleep_checked(3200, jobs).await { break; }
        let seed_url = current_url(&mut hub).await;
        let scan = scan_question_payloads(&mut hub, &seed_url, &kinds, 3500, port).await;
        if scan["ok"].as_bool() == Some(true) {
            for mut x in scan["items"].as_array().cloned().unwrap_or_default() {
                x["courseId"] = c.get("id").cloned().unwrap_or(json!(""));
                x["course"] = json!(name);
                x["folder"] = c.get("folder").cloned().unwrap_or(json!(""));
                items.push(x);
            }
            if let Some(arr) = scan["errors"].as_array() {
                for e in arr {
                    if let Some(s) = e.as_str() { errors.push(format!("{}: {}", name, s)); }
                }
            }
        } else {
            errors.push(format!("{}: {}", name, scan["error"].as_str().unwrap_or("扫描失败")));
        }
    }
    close_tab(port, &tab_id);
    let mut seen = HashSet::new();
    let unique: Vec<Value> = items.into_iter()
        .filter(|x| seen.insert(x.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string()))
        .collect();
    json!({"ok": true, "items": unique, "errors": errors, "total": unique.len(), "stopped": jobs.is_stopped()})
}
