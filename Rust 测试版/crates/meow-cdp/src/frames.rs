//! 页面 frame 树遍历与页面级操作（对应原版 Playwright 的 page.frames() / frame.evaluate）：
//! - FrameHub：向页面 target 的任意 iframe 注入原版 pageLib 并求值（跨域 iframe 也能读取）
//! - framesQuestionCount / collectAllFrames / huntTabsForQuestions / hasQuestionPayload
//! - 字体反混淆（缓存 map + 可选 Python 实时解密）
//!
//! 章节学习页（studentstudy）的题目都在 iframe（knowledge/cards → 测验 iframe）里，
//! 只读顶层文档会得到 0 题，这正是「提取不到题目」的根因；本模块与原版 core.js 的
//! collectAllFrames / huntTabsForQuestions 行为逐项对齐。
use crate::client::CdpClient;
use crate::font::{default_font_dir, deploy_decipher_assets, FontDecipher};
use meow_core::payload_data::PAYLOAD_CLASSES;
use meow_core::protocol::{Answer, PageResult, Question};
use regex_lite::Regex;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::time::Instant;

#[derive(Debug, Clone)]
pub struct FrameInfo {
    pub id: String,
    pub parent: Option<String>,
    pub url: String,
    pub name: String,
}

/// 一个页面 target 的 CDP 连接 + 各 frame 隔离世界上下文缓存
pub struct FrameHub {
    pub cdp: CdpClient,
    ctx: HashMap<String, i64>,
}

impl FrameHub {
    pub fn new(cdp: CdpClient) -> Self {
        Self { cdp, ctx: HashMap::new() }
    }

    pub fn port(&self) -> u16 { self.cdp.port }

    /// 读取当前页面的完整 frame 树（主 frame 在首位）
    pub async fn frames(&mut self) -> Vec<FrameInfo> {
        let Ok(v) = self.cdp.call_timeout("Page.getFrameTree", json!({}), 5000).await else {
            return Vec::new();
        };
        let mut out = Vec::new();
        fn walk(node: &Value, parent: Option<String>, out: &mut Vec<FrameInfo>) {
            let Some(f) = node.get("frame") else { return };
            let id = f.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
            if id.is_empty() { return; }
            let url = f.get("url").and_then(|x| x.as_str()).unwrap_or("").to_string();
            let name = f.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string();
            out.push(FrameInfo { id: id.clone(), parent, url, name });
            if let Some(children) = node.get("childFrames").and_then(|x| x.as_array()) {
                for c in children { walk(c, Some(id.clone()), out); }
            }
        }
        if let Some(tree) = v.get("frameTree") { walk(tree, None, &mut out); }
        out
    }

    async fn world(&mut self, frame_id: &str, fresh: bool) -> Option<i64> {
        if !fresh {
            if let Some(c) = self.ctx.get(frame_id) { return Some(*c); }
        }
        let r = self.cdp.call_timeout("Page.createIsolatedWorld", json!({
            "frameId": frame_id,
            "worldName": "meow_lib",
            "grantUniveralAccess": true,
        }), 3000).await.ok()?;
        let id = r.get("executionContextId").and_then(|x| x.as_i64())?;
        self.ctx.insert(frame_id.to_string(), id);
        Some(id)
    }

    fn invalidate(&mut self, frame_id: &str) { self.ctx.remove(frame_id); }

    /// 在指定 frame 的默认主世界求值（导航/上下文失效自动重建一次）
    pub async fn eval(&mut self, frame_id: &str, expr: &str, await_promise: bool, timeout_ms: u64) -> Result<Value, String> {
        for attempt in 0..2 {
            let Some(cid) = self.world(frame_id, attempt > 0).await else { continue };
            match self.cdp.evaluate_ctx(expr, Some(cid), await_promise, timeout_ms).await {
                Ok(v) => return Ok(v),
                Err(e) => {
                    self.invalidate(frame_id);
                    if attempt == 1 { return Err(e); }
                }
            }
        }
        Err("无法创建 frame 执行上下文".into())
    }

    /// 注入原版 pageLib 并在该 frame 求值（表达式里可直接用 window.__meowPageLib）
    pub async fn eval_lib(&mut self, frame_id: &str, expr: &str, await_promise: bool, timeout_ms: u64) -> Result<Value, String> {
        let lib = meow_core::EMBEDDED_PAGE_LIB;
        for attempt in 0..2 {
            let Some(cid) = self.world(frame_id, attempt > 0).await else { continue };
            if let Err(_) = self.cdp.evaluate_ctx(lib, Some(cid), false, 4000).await {
                self.invalidate(frame_id);
                continue;
            }
            match self.cdp.evaluate_ctx(expr, Some(cid), await_promise, timeout_ms).await {
                Ok(v) => return Ok(v),
                Err(e) => {
                    self.invalidate(frame_id);
                    if attempt == 1 { return Err(e); }
                }
            }
        }
        Err("无法创建 frame 执行上下文".into())
    }

    /// 主文档默认执行上下文求值（无 contextId）
    pub async fn eval_main(&mut self, expr: &str, await_promise: bool, timeout_ms: u64) -> Result<Value, String> {
        self.cdp.evaluate_timeout(expr, await_promise, timeout_ms).await
    }
}

/* ==================== 含题 payload 规则（原版 PAYLOAD_CLASSES） ==================== */

pub fn payload_rules_json() -> Value {
    Value::Array(PAYLOAD_CLASSES.iter().map(|c| json!({
        "type": c.r#type, "label": c.label, "priority": c.priority, "pattern": c.pattern,
    })).collect())
}

fn payload_regexes() -> &'static Vec<Regex> {
    static CACHE: OnceLock<Vec<Regex>> = OnceLock::new();
    CACHE.get_or_init(|| PAYLOAD_CLASSES.iter()
        .filter(|c| !matches!(c.r#type, "activity" | "answer"))
        .filter_map(|c| Regex::new(c.pattern).ok()).collect())
}

/// 标题是否命中含题 payload（对应原版 PAYLOAD_TITLE_RE）
pub fn payload_title_match(s: &str) -> bool {
    payload_regexes().iter().any(|r| r.is_match(s))
}

/// 按 PAYLOAD_CLASSES 顺序做文本分类（对应原版 classifyPayload 的文本分支）
pub fn payload_class_of_text(text: &str) -> Option<&'static meow_core::payload::PayloadClass> {
    PAYLOAD_CLASSES.iter().find(|c| Regex::new(c.pattern).map(|r| r.is_match(text)).unwrap_or(false))
}

/* ==================== 基础计数 / 收集 ==================== */

/// 统计页面所有 frame（含 iframe）的题目数
pub async fn frames_question_count(hub: &mut FrameHub) -> u32 {
    let frames = hub.frames().await;
    let mut total = 0u32;
    for f in &frames {
        if f.url == "about:blank" { continue; }
        if let Ok(v) = hub.eval_lib(&f.id,
            "(() => { try { return window.__meowPageLib.questionNodes().length; } catch (e) { return 0; } })()",
            false, 3000).await {
            total += v.as_u64().unwrap_or(0) as u32;
        }
    }
    total
}

fn take_main_collect(v: &Value) -> Value {
    let count = v.get("count").and_then(|x| x.as_u64()).unwrap_or(0);
    if count > 0 { v.clone() } else {
        json!({
            "url": v.get("url").cloned().unwrap_or(json!("")),
            "title": v.get("title").cloned().unwrap_or(json!("")),
            "pageType": v.get("pageType").cloned().unwrap_or(json!("unknown")),
            "template": v.get("template").cloned().unwrap_or(json!("generic")),
            "count": 0, "answerCount": 0, "answerSources": [],
            "questions": [],
        })
    }
}

/// 遍历页面与所有 iframe 执行 pageLib.collect() 并合并（对应原版 collectAllFrames）
pub async fn collect_all_frames(hub: &mut FrameHub, with_decipher: bool) -> Value {
    let frames = hub.frames().await;
    let mut parts: Vec<Value> = Vec::new();
    let mut main_collect: Option<Value> = None;
    for (idx, f) in frames.iter().enumerate() {
        let is_main = idx == 0;
        if f.url == "about:blank" && !is_main { continue; }
        match hub.eval_lib(&f.id, "window.__meowPageLib.collect()", false, 10000).await {
            Ok(v) if v.is_object() => {
                let count = v.get("count").and_then(|x| x.as_u64()).unwrap_or(0);
                if count > 0 {
                    let mut part = v;
                    part["frameUrl"] = json!(f.url);
                    parts.push(part);
                } else if is_main {
                    main_collect = Some(take_main_collect(&v));
                }
            }
            _ => {}
        }
    }
    let (mut page_url, page_title) = main_url_title(hub).await;
    let mut result;
    if parts.is_empty() {
        result = main_collect.unwrap_or_else(|| json!({
            "url": page_url, "title": page_title, "pageType": "unknown", "template": "generic",
            "count": 0, "answerCount": 0, "answerSources": [], "questions": [],
        }));
        if result["url"].as_str().map(|s| s.is_empty()).unwrap_or(true) { result["url"] = json!(page_url); }
        if result["title"].as_str().map(|s| s.is_empty()).unwrap_or(true) { result["title"] = json!(page_title); }
    } else {
        parts.sort_by(|a, b| {
            b.get("count").and_then(|x| x.as_u64()).unwrap_or(0)
                .cmp(&a.get("count").and_then(|x| x.as_u64()).unwrap_or(0))
        });
        let best = parts[0].clone();
        let mut questions: Vec<Value> = Vec::new();
        let mut answer_sources: Vec<String> = Vec::new();
        let mut frames_with_questions: Vec<Value> = Vec::new();
        let mut total = 0u64;
        let mut answer_total = 0u64;
        let mut err: Option<String> = None;
        for p in &parts {
            total += p.get("count").and_then(|x| x.as_u64()).unwrap_or(0);
            answer_total += p.get("answerCount").and_then(|x| x.as_u64()).unwrap_or(0);
            frames_with_questions.push(p.get("frameUrl").cloned().unwrap_or(json!("")));
            if err.is_none() {
                if let Some(e) = p.get("error").and_then(|x| x.as_str()) {
                    if !e.is_empty() { err = Some(e.to_string()); }
                }
            }
            if let Some(arr) = p.get("answerSources").and_then(|x| x.as_array()) {
                for s in arr {
                    if let Some(s) = s.as_str() {
                        if !answer_sources.iter().any(|x| x == s) { answer_sources.push(s.to_string()); }
                    }
                }
            }
            if let Some(qs) = p.get("questions").and_then(|x| x.as_array()) {
                for q in qs { questions.push(q.clone()); }
            }
        }
        for (i, q) in questions.iter_mut().enumerate() {
            if let Some(o) = q.as_object_mut() { o.insert("index".into(), json!(i + 1)); }
        }
        let title = if page_title.is_empty() {
            best.get("title").and_then(|x| x.as_str()).unwrap_or("").to_string()
        } else { page_title.clone() };
        result = json!({
            "url": page_url,
            "title": title,
            "pageType": best.get("pageType").cloned().unwrap_or(json!("unknown")),
            "template": best.get("template").cloned().unwrap_or(json!("generic")),
            "count": total,
            "answerCount": answer_total,
            "answerSources": answer_sources,
            "error": err,
            "framesWithQuestions": frames_with_questions,
            "questions": questions,
        });
        let _ = &mut page_url;
    }
    if with_decipher {
        decipher_result(hub, &mut result).await;
    }
    // 会话/权限拦截页兜底
    if result.get("error").and_then(|x| x.as_str()).map(|s| s.is_empty()).unwrap_or(true) {
        if let Ok(v) = hub.eval_main("(() => (document.body && document.body.innerText || '').slice(0, 800))()", false, 4000).await {
            if let Some(txt) = v.as_str() {
                if let Some(pe) = permission_error_from_text(txt) {
                    result["error"] = json!(pe);
                }
            }
        }
    }
    result
}

pub async fn main_url_title(hub: &mut FrameHub) -> (String, String) {
    if let Ok(v) = hub.eval_main("({url: location.href || '', title: document.title || ''})", false, 4000).await {
        let u = v.get("url").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let t = v.get("title").and_then(|x| x.as_str()).unwrap_or("").to_string();
        if !u.is_empty() || !t.is_empty() { return (u, t); }
    }
    (String::new(), String::new())
}

/// 检测学习通「长时间没有操作 / 没有访问权限 [3003/3004]」拦截页
pub fn permission_error_from_text(text: &str) -> Option<String> {
    let t: String = text.chars().take(800).collect();
    if t.contains("长时间没有操作") || t.contains("没有此页面访问权限") || t.contains("重新进入课程") || {
        Regex::new(r"\[?3003\]?").map(|r| r.is_match(&t)).unwrap_or(false)
    } {
        return Some("NO_PERMISSION_3003（会话超时或无访问权限：请在 Edge 重新进入课程 / 重新登录后重试）".into());
    }
    if t.contains("3004") {
        return Some("NO_PERMISSION_3004（链接可能缺 enc 或已失效）".into());
    }
    None
}

/// 当前页面是否加载了真正的题目载荷（排除讨论帖/导航项误判）
pub async fn has_question_payload(hub: &mut FrameHub) -> bool {
    if frames_question_count(hub).await == 0 { return false; }
    let r = collect_all_frames(hub, false).await;
    let re = Regex::new("单选题|多选题|判断题|填空题|简答题|不定项选择题|正确答案|我的答案").unwrap();
    for q in r.get("questions").and_then(|x| x.as_array()).map(|a| a.as_slice()).unwrap_or(&[]) {
        let opts = q.get("options").and_then(|x| x.as_array()).map(|a| a.len()).unwrap_or(0);
        if opts >= 2 { return true; }
        if let Some(a) = q.get("answer") {
            let has = ["right", "mine", "analysis"].iter().any(|k| a.get(k).and_then(|x| x.as_str()).map(|s| !s.is_empty()).unwrap_or(false));
            if has { return true; }
        }
        if let Some(qt) = q.get("question").and_then(|x| x.as_str()) {
            if re.is_match(qt) { return true; }
        }
    }
    false
}

/* ==================== 章节页自动切换含题 tab ==================== */

const HUNT_COLLECT_JS: &str = r#"
const RULES = rs.map((r) => ({ type: r.type, priority: r.priority, re: new RegExp(r.pattern, 'i') }));
const txt = (e) => (e.innerText || '').replace(/\s+/g, ' ').trim();
const out = [];
const nodes = [...document.querySelectorAll('a,button,li,span,div,[role=tab],[class*=tab],[onclick]')];
for (const el of nodes) {
  const t = txt(el);
  if (!t || t.length > 24) continue;
  const hit = RULES.filter((r) => r.re.test(t)).sort((a, b) => b.priority - a.priority)[0];
  if (!hit) continue;
  if (el.children.length > 4) continue;
  const cls = typeof el.className === 'string' ? el.className : '';
  if (/disable|gray/.test(cls)) continue;
  if ([...el.children].some((ch) => txt(ch) === t)) continue;
  out.push({ text: t, type: hit.type, priority: hit.priority });
}
const seen = new Set();
return out.filter((o) => !seen.has(o.text) && seen.add(o.text)).sort((a, b) => b.priority - a.priority).slice(0, 40);
"#;

const HUNT_CLICK_JS: &str = r#"
const nodes = [...document.querySelectorAll('a,button,li,span,div,[role=tab],[class*=tab],[onclick]')];
const el = nodes.find((e) => (e.innerText || '').replace(/\s+/g, ' ').trim() === txt
  && ![e.children].some((ch) => (ch.innerText || '').replace(/\s+/g, ' ').trim() === txt));
if (!el) return false;
const a = el.closest('a') || el;
(a.click ? a : el).click();
return true;
"#;

/// 章节页自动切换 tab：从全部含题 payload 入口按优先级依次点击，直到出现真正的题目。
/// 只做点击切换 tab，不填写、不提交任何表单。
pub async fn hunt_tabs_for_questions(hub: &mut FrameHub, _wait_ms: u64) -> bool {
    let rules = payload_rules_json().to_string();
    let collect_expr = format!("(function(rs){{{}}})({})", HUNT_COLLECT_JS, rules);
    let frames = hub.frames().await;
    let mut flat: Vec<(String, String, u32, String)> = Vec::new(); // (frame_id, frame_url, priority, text)
    for f in &frames {
        if f.url == "about:blank" { continue; }
        if let Ok(v) = hub.eval(&f.id, &collect_expr, false, 5000).await {
            if let Some(arr) = v.as_array() {
                for c in arr {
                    let text = c.get("text").and_then(|x| x.as_str()).unwrap_or("").to_string();
                    if text.is_empty() { continue; }
                    let prio = c.get("priority").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
                    flat.push((f.id.clone(), f.url.clone(), prio, text));
                }
            }
        }
    }
    flat.sort_by(|a, b| b.2.cmp(&a.2));
    let mut tried: HashSet<String> = HashSet::new();
    for (fid, furl, _prio, text) in flat {
        let base = furl.split('?').next().unwrap_or("").to_string();
        let key = format!("{}|{}", text, base);
        if !tried.insert(key) { continue; }
        let click_expr = format!("(function(txt){{{}}})({})", HUNT_CLICK_JS, serde_json::to_string(&text).unwrap_or_default());
        let clicked = hub.eval(&fid, &click_expr, false, 4000).await.ok().and_then(|v| v.as_bool()).unwrap_or(false);
        if !clicked { continue; }
        tokio::time::sleep(Duration::from_millis(900)).await;
        if has_question_payload(hub).await { return true; }
    }
    false
}

/* ==================== 字体反混淆（对应原版 findCipherFonts / chooseDecipherMap） ==================== */

/// 常用汉字表（与 core.js COMMON_CJK 一致）
const COMMON_CJK: &str = "的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严龙飞系确率利息数据时间系统处理正确错误答案选下列一个可以进行因为所以如果操作系统进程内存文件设备磁盘调度算法缓冲是否";

fn is_cjk(c: char) -> bool {
    matches!(c as u32, 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF)
}

fn garbled_cjk_set(s: &str) -> Vec<char> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for c in s.chars() {
        if is_cjk(c) && seen.insert(c) { out.push(c); }
    }
    out
}

/// 粗略判断字符串是否含字体反混淆乱码：只有「非常用汉字占比显著偏高」才视为乱码，
/// 避免正常题目里偶尔出现几个生僻字就误触发字体解密（白扫一遍字体还拖慢提取）。
pub fn looks_garbled_js(s: &str) -> bool {
    if s.chars().count() < 4 { return false; }
    let cjk: Vec<char> = s.chars().filter(|c| is_cjk(*c)).collect();
    if cjk.len() < 3 { return false; }
    let mut rare = 0;
    let mut seen = HashSet::new();
    for c in &cjk {
        if !seen.insert(*c) { continue; }
        if !COMMON_CJK.contains(*c) { rare += 1; }
    }
    let unique = seen.len().max(1);
    rare >= 3 && rare * 100 >= unique * 35
}

fn readability(s: &str) -> usize {
    COMMON_CJK.chars().filter(|c| s.contains(*c)).count()
}

fn map_get(map: &Value, ch: char) -> Option<String> {
    let key = format!("{:04x}", ch as u32);
    if let Some(v) = map.get(&key).and_then(|x| x.as_str()) { return Some(v.to_string()); }
    if let Some(v) = map.get(&ch.to_string()).and_then(|x| x.as_str()) { return Some(v.to_string()); }
    None
}

fn apply_map_str(s: &str, map: &Value) -> String {
    s.chars().map(|c| map_get(map, c).and_then(|m| m.chars().next()).unwrap_or(c)).collect()
}

fn question_sample(result: &Value) -> String {
    let mut out: Vec<String> = Vec::new();
    let qs = result.get("questions").and_then(|x| x.as_array()).map(|a| a.as_slice()).unwrap_or(&[]);
    for q in qs {
        let mut push = |s: &str| { if !s.is_empty() { out.push(s.to_string()); } };
        push(q.get("question").and_then(|x| x.as_str()).unwrap_or(""));
        push(q.get("typename").and_then(|x| x.as_str()).unwrap_or(""));
        if let Some(opts) = q.get("options").and_then(|x| x.as_array()) {
            for o in opts { push(o.get("text").and_then(|x| x.as_str()).unwrap_or("")); }
        }
        if let Some(a) = q.get("answer") {
            for k in ["right", "mine", "analysis"] {
                push(a.get(k).and_then(|x| x.as_str()).unwrap_or(""));
            }
        }
    }
    out.join(" ")
}

const FONT_SCAN_JS: &str = r#"(async () => {
  let all = '';
  document.querySelectorAll('style').forEach((s) => { all += '\n' + (s.textContent || ''); });
  try {
    for (const sh of document.styleSheets) {
      let rs; try { rs = sh.cssRules; } catch (_) { continue; }
      for (const ru of rs) { try { all += '\n' + (ru.cssText || ''); } catch (_) {} }
    }
  } catch (_) {}
  const b64s = [];
  const re = /base64,\s*(AAEAAA[A-Za-z0-9+/=\s]*?)(?:['")]|;|\s*$)/gi;
  let m;
  while ((m = re.exec(all))) {
    const b64 = m[1].replace(/\s+/g, '');
    if (b64.length > 3000) b64s.push(b64);
  }
  const urls = [];
  for (const block of (all.match(/@font-face\s*\{[^}]*\}/gi) || [])) {
    const u = block.match(/url\(['"]?([^'")]+)['"]?\)/i);
    if (!u) continue;
    // 新版学习通字体 URL 不一定含 cxsecret：所有 @font-face 都尝试抓取，按大小与可解析性筛选
    if (!urls.includes(u[1])) urls.push(u[1]);
  }
  for (const u of urls) {
    try {
      const r = await fetch(u, { credentials: 'include' });
      if (!r.ok) continue;
      const buf = await r.arrayBuffer();
      let s = '';
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      const b64 = btoa(s);
      if (b64.length > 3000) b64s.push(b64);
    } catch (_) {}
  }
  return [...new Set(b64s)];
})()"#;

fn remember_font(font: &FontDecipher, b64: &str, map: &Value, chapter_id: &str) {
    use std::hash::{Hash, Hasher};
    let _ = std::fs::create_dir_all(&font.font_dir);
    let mut h = std::collections::hash_map::DefaultHasher::new();
    b64.hash(&mut h);
    let hex = format!("{:016x}", h.finish());
    let cid = if chapter_id.is_empty() { "page" } else { chapter_id };
    let ttf = font.font_dir.join(format!("cx_{}_{}.ttf", cid, &hex[..8]));
    if !ttf.exists() {
        // 极简 base64 解码写入（不引入额外依赖）
        if let Some(bytes) = base64_decode(b64) { let _ = std::fs::write(&ttf, bytes); }
    }
    let map_path = font.font_dir.join(format!("{}.map.json", ttf.to_string_lossy()));
    if !map_path.exists() {
        let _ = std::fs::write(&map_path, serde_json::to_string_pretty(map).unwrap_or_default());
    }
}

fn base64_decode(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for b in s.bytes() {
        let v = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\n' | b'\r' | b' ' | b'\t' => continue,
            _ => return None,
        } as u32;
        buf = (buf << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Some(out)
}

fn chapter_id_of(url: &str) -> String {
    Regex::new("chapterId=(\\d+)").ok()
        .and_then(|r| r.captures(url).and_then(|c| c.get(1).map(|m| m.as_str().to_string())))
        .unwrap_or_default()
}

fn make_font_decipher() -> FontDecipher {
    FontDecipher { font_dir: default_font_dir(), decipher_py: deploy_decipher_assets() }
}

/// 题目文本疑似乱码时，用页面在线字体 / 缓存字体解密并就地改写 result
pub async fn decipher_result(hub: &mut FrameHub, result: &mut Value) {
    let sample = question_sample(result);
    if !looks_garbled_js(&sample) { return; }

    // 1) 抓当前页面所有 frame 内嵌/远程字体
    let mut live: Vec<String> = Vec::new();
    let frames = hub.frames().await;
    for f in &frames {
        if f.url == "about:blank" { continue; }
        if let Ok(v) = hub.eval(&f.id, FONT_SCAN_JS, true, 9000).await {
            if let Some(arr) = v.as_array() {
                for x in arr {
                    if let Some(s) = x.as_str() {
                        if s.len() > 3000 && !live.iter().any(|b| b == s) { live.push(s.to_string()); }
                    }
                }
            }
        }
        if live.len() >= 4 { break; }
    }

    let font = Arc::new(make_font_decipher());
    let garbled = garbled_cjk_set(&sample);
    if garbled.is_empty() { return; }

    // 2) 候选映射：Python 实时动态解密当前页面字体优先（最多 3 个），缓存 map 仅离线兜底。
    //    每个人的加密字体映射都随机，固定缓存表即使覆盖率高也可能是「看似通顺的错误汉字」。
    let mut cands: Vec<(bool, Value)> = Vec::new();
    for b64 in live.iter().take(3) {
        let f = font.clone();
        let b64c = b64.clone();
        let decoded = tokio::task::spawn_blocking(move || {
            f.decipher_with_python(&json!({"font_base64": b64c}), 45_000)
        }).await.ok().flatten();
        if let Some(r) = decoded {
            if let Some(m) = r.get("map").filter(|m| m.is_object()) {
                let dynamic = r.get("source").and_then(|s| s.as_str()) == Some("outline");
                cands.push((dynamic, m.clone()));
            }
        }
    }
    for (_, m) in font.cached_maps() { cands.push((false, m)); }

    // 3) 打分：动态轮廓解密结果压倒性优先，其次覆盖的乱码字数 * 100 + 还原后可读度
    let mut best: Option<(f64, bool, Value)> = None;
    for (dynamic, map) in &cands {
        let covered = garbled.iter().filter(|ch| map_get(map, **ch).is_some()).count();
        if covered < 2 { continue; }
        let decoded = apply_map_str(&sample, map);
        let score = (if *dynamic { 100_000.0 } else { 0.0 })
            + covered as f64 * 100.0 + readability(&decoded) as f64;
        if best.as_ref().map(|b| score > b.0).unwrap_or(true) {
            best = Some((score, *dynamic, map.clone()));
        }
    }
    if let Some((_, dynamic, map)) = best {
        font.apply_map_deep(result, &map);
        let count = map.as_object().map(|o| o.len()).unwrap_or(0);
        result["deciphered"] = json!(true);
        result["decipherCount"] = json!(count);
        result["decipherFrom"] = json!(if dynamic { "live-outline" } else { "cache" });
        // 仅回写动态解密得到的映射，避免把别人的缓存表反复固化
        if dynamic {
            if let Some(b64) = live.first() {
                let cid = chapter_id_of(result.get("url").and_then(|x| x.as_str()).unwrap_or(""));
                remember_font(&font, b64, &map, &cid);
            }
        }
    } else {
        result["decipherFailed"] = json!(true);
    }
}

/* ==================== JSON → PageResult（Markdown 导出用） ==================== */

fn question_from_value(v: &Value) -> Question {
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    Question {
        index: v.get("index").and_then(|x| x.as_u64()).unwrap_or(0) as usize,
        qid: s("qid"),
        typename: s("typename"),
        r#type: s("type"),
        question: s("question"),
        options: v.get("options").and_then(|x| x.as_array()).cloned().unwrap_or_default(),
        cloze_groups: v.get("clozeGroups").and_then(|x| x.as_array()).cloned().unwrap_or_default(),
        texts: v.get("texts").and_then(|x| x.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default(),
        editor_text: v.get("editorText").and_then(|x| x.as_str()).map(String::from),
        answer: v.get("answer").and_then(|a| a.as_object().map(|m| Answer {
            right: m.get("right").and_then(|x| x.as_str()).map(String::from),
            mine: m.get("mine").and_then(|x| x.as_str()).map(String::from),
            analysis: m.get("analysis").and_then(|x| x.as_str()).map(String::from),
            score: m.get("score").and_then(|x| x.as_str()).map(String::from),
            source: m.get("source").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        })),
        needs_answer: v.get("needsAnswer").and_then(|x| x.as_bool()).unwrap_or(false),
    }
}

pub fn page_result_from_value(v: &Value) -> PageResult {
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let num = |k: &str| v.get(k).and_then(|x| x.as_u64()).unwrap_or(0) as usize;
    PageResult {
        url: s("url"),
        title: s("title"),
        page_type: s("pageType"),
        template: s("template"),
        count: num("count"),
        answer_count: num("answerCount"),
        answer_sources: v.get("answerSources").and_then(|x| x.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default(),
        error: v.get("error").and_then(|x| x.as_str()).map(String::from),
        questions: v.get("questions").and_then(|x| x.as_array())
            .map(|arr| arr.iter().map(question_from_value).collect()).unwrap_or_default(),
        kind: s("kind"),
    }
}

/// 复用全局停止信号做可中断等待（步长 200ms）
pub async fn interruptible_sleep(ms: u64, jobs: &meow_core::job_control::JobControl) -> bool {
    let deadline = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < deadline {
        if jobs.is_stopped() { return false; }
        let left = deadline.saturating_duration_since(Instant::now());
        tokio::time::sleep(left.min(Duration::from_millis(200))).await;
    }
    !jobs.is_stopped()
}

/// 纯等待（步进睡，避免一次长睡不可响应暂停）
pub async fn sleep_checked(ms: u64, jobs: &meow_core::job_control::JobControl) -> bool {
    let deadline = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < deadline {
        if jobs.is_stopped() { return false; }
        let left = deadline.saturating_duration_since(Instant::now());
        tokio::time::sleep(left.min(Duration::from_millis(150))).await;
    }
    true
}

/// RFC3986 percent-encode（用于 /json/new?<url> 与 exam refer 参数）
pub fn pct_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}
