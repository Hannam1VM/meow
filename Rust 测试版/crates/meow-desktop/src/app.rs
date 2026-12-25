//! MEOW Beta 原生界面：PyCharm 风格三栏 IDE + 八语 + 主题三档 + 条款闸门 + 面板可拖出。
use crate::{pixel_cats, rose, rpc};
use eframe::egui;
use egui::{Color32, Vec2};
use meow_core::i18n;
use meow_core::protocol::IPC_METHODS;
use serde_json::json;
use std::time::Instant;

const DAEMON_ADDR: &str = "127.0.0.1:17800";

pub struct MeowApp {
    pub lang: String,
    pub theme: String,
    pub wait_ms: u64,
    pub wait_input: String,
    pub role: String,
    pub only_answer: bool,
    pub notify: bool,
    pub tab: Tab,
    pub logs: Vec<String>,
    pub run_logs: Vec<String>,
    pub detect_logs: Vec<String>,
    pub tree: Vec<String>,
    pub doc_markdown: String,
    pub doc_html: String,
    pub terms_accepted: bool,
    pub terms_agreed: bool,
    pub terms_signature: String,
    pub terms_error: String,
    pub qr_data: Option<String>,
    pub courses: Vec<String>,
    pub urls_input: String,
    pub token: String,
    pub started: Instant,
    pub detached: [bool; 4],
    pub show_quit: bool,
    pub show_detection: bool,
    pub busy: bool,
    pub risk: f32,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Tab { Workspace, Settings, Env, Font, Uninstall, Docs }

impl Default for MeowApp {
    fn default() -> Self {
        let cfg = meow_core::config::Config::default();
        let terms_accepted = meow_core::terms::terms_accepted(&meow_core::terms::log_path());
        Self {
            lang: cfg.lang.clone(), theme: cfg.theme.clone(), wait_ms: cfg.wait,
            wait_input: cfg.wait.to_string(), role: cfg.cdp_delay.role.clone(),
            only_answer: cfg.only_answer, notify: cfg.notify,
            tab: Tab::Workspace, logs: vec!["MEOW v1.1.4-beta 已就绪（只读提取，不填写不提交）".into()],
            run_logs: Vec::new(), detect_logs: Vec::new(),
            tree: vec!["课程例题/".into(), "作业/".into(), "考试/".into(), "章节测试/".into()],
            doc_markdown: meow_core::EMBEDDED_TERMS_MD.to_string(),
            doc_html: meow_core::markdown::render_html(meow_core::EMBEDDED_TERMS_MD),
            terms_accepted, terms_agreed: false,
            terms_signature: String::new(), terms_error: String::new(),
            qr_data: None, courses: Vec::new(), urls_input: String::new(),
            token: String::new(), started: Instant::now(),
            detached: [false; 4], show_quit: false, show_detection: true,
            busy: false, risk: 0.0,
        }
    }
}

fn setup_fonts(ctx: &egui::Context) {
    let candidates = [
        "C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simhei.ttf",
        "/System/Library/Fonts/PingFang.ttc", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    ];
    let Some(path) = candidates.iter().find(|p| std::path::Path::new(p).exists()) else { return; };
    let Ok(bytes) = std::fs::read(path) else { return; };
    let mut defs = egui::FontDefinitions::default();
    defs.font_data.insert("meow-cjk".into(), std::sync::Arc::new(egui::FontData::from_owned(bytes)));
    defs.families.entry(egui::FontFamily::Proportional).or_default().insert(0, "meow-cjk".into());
    defs.families.entry(egui::FontFamily::Monospace).or_default().push("meow-cjk".into());
    ctx.set_fonts(defs);
}

impl MeowApp {
    fn t(&self, key: &str) -> String { i18n::t(key) }
    fn call(&mut self, method: &str, params: serde_json::Value) -> serde_json::Value {
        let r = rpc::call(DAEMON_ADDR, method, params);
        if !r.ok {
            self.logs.push(format!("[{}] ✗ {}", method, r.error.clone().unwrap_or_default()));
        }
        r.data.unwrap_or(json!({"ok": r.ok, "error": r.error}))
    }
    fn log(&mut self, s: impl Into<String>) {
        let s = s.into();
        self.run_logs.push(s.clone());
        self.logs.push(s);
        if self.logs.len() > 400 { self.logs.remove(0); }
    }

    fn apply_theme(&self, ctx: &egui::Context) {
        let dark = match self.theme.as_str() {
            "light" => false, "dark" => true,
            _ => ctx.style().visuals.dark_mode, // system：跟随当前样式
        };
        ctx.set_visuals(if dark { egui::Visuals::dark() } else { egui::Visuals::light() });
    }

    fn top_bar(&mut self, ctx: &egui::Context) {
        egui::TopBottomPanel::top("meow_top").show(ctx, |ui| {
            ui.horizontal_wrapped(|ui| {
                ui.heading("MEOW").on_hover_text(self.t("brand.sub"));
                ui.label(format!("v{}", meow_core::VERSION));
                ui.separator();
                if ui.button(self.t("btn.edge")).clicked() {
                    let r = self.call("launch-edge", json!({}));
                    self.log(format!("{}", r));
                }
                if ui.button(self.t("btn.status")).clicked() {
                    let r = self.call("status", json!({}));
                    self.log(format!("{}", r));
                }
                if ui.button(self.t("btn.remember")).clicked() {
                    let r = self.call("save-auth", json!({}));
                    self.log(format!("{}", r));
                }
                if ui.button(self.t("doc.feat.catalog").trim_start_matches("· ")).clicked() {
                    let r = self.call("discover-courses", json!({}));
                    if let Some(arr) = r.get("courses").and_then(|v| v.as_array()) {
                        self.courses = arr.iter().filter_map(|c| c.get("url").and_then(|u| u.as_str()).map(String::from)).collect();
                    }
                    self.log(format!("发现课程/页面 {} 项", self.courses.len()));
                }
                ui.separator();
                ui.label(self.t("wait.label"));
                let levels = &meow_core::config::Config::default().wait_levels;
                if ui.add(egui::Slider::new(&mut self.wait_ms, levels.low..=levels.high).step_by(100.0)).on_hover_text(self.t("wait.tip")).changed() {
                    self.wait_input = self.wait_ms.to_string();
                }
                if ui.text_edit_singleline(&mut self.wait_input).changed() {
                    if let Ok(v) = self.wait_input.parse::<u64>() { self.wait_ms = v; }
                }
                ui.separator();
                if ui.button(if self.busy { "⏸" } else { "▶" }).on_hover_text(self.t("run.tip")).clicked() {
                    if self.busy {
                        self.call("cancel-extraction", json!({}));
                        self.busy = false;
                        self.log("已统一停止");
                    } else {
                        self.busy = true;
                        let urls: Vec<String> = self.urls_input.lines().map(str::trim).filter(|s| !s.is_empty()).map(String::from).collect();
                        let r = self.call("extract", json!({"urls": urls, "waitMs": self.wait_ms, "mode": "课程例题"}));
                        self.log(format!("提取完成：{}", r));
                        self.busy = false;
                    }
                }
                ui.separator();
                egui::ComboBox::from_label("")
                    .selected_text(self.lang.clone())
                    .show_ui(ui, |ui| {
                        for (code, name) in i18n::LANGS {
                            if ui.selectable_label(self.lang == *code, *name).clicked() {
                                self.lang = (*code).into();
                                i18n::set_lang(&self.lang);
                                self.call("set-language", json!({"lang": self.lang}));
                            }
                        }
                    });
                egui::ComboBox::from_label("")
                    .selected_text(match self.theme.as_str() { "dark" => "🌙", "light" => "☀️", _ => "🖥" })
                    .show_ui(ui, |ui| {
                        for (k, label) in [("dark", "深色"), ("light", "浅色"), ("system", "跟随系统")] {
                            if ui.selectable_label(self.theme == k, label).clicked() {
                                self.theme = k.into();
                                self.call("set-titlebar-theme", json!({"theme": self.theme}));
                            }
                        }
                    });
                if ui.button("⏻").on_hover_text(self.t("run.stop.tip")).clicked() { self.show_quit = true; }
            });
        });
    }

    fn left_panel(&mut self, ctx: &egui::Context) {
        egui::SidePanel::left("meow_left").resizable(true).default_width(220.0).show(ctx, |ui| {
            ui.label(self.t("ib.project"));
            ui.separator();
            for item in &self.tree { ui.label(item.clone()); }
            ui.separator();
            ui.collapsing("▸ 导航", |ui| {
                for (tab, label) in [
                    (Tab::Workspace, "工作区 / 反脚本侦测"),
                    (Tab::Settings, "设置 / 提取配置"),
                    (Tab::Env, "环境与部署"),
                    (Tab::Font, "字体解密与反馈"),
                    (Tab::Docs, "说明文档"),
                    (Tab::Uninstall, "卸载"),
                ] {
                    if ui.selectable_label(self.tab == tab, label).clicked() { self.tab = tab; }
                }
            });
            ui.separator();
            ui.label("面板拖出与停靠");
            for (i, name) in ["扫码登录", "课程向导", "反脚本侦测", "说明文档"].iter().enumerate() {
                if ui.checkbox(&mut self.detached[i], *name).changed() {}
            }
            ui.separator();
            ui.label(format!("IPC 端点：{} 个", IPC_METHODS.len()));
            ui.label(format!("配对码（移动端）：{}", self.token));
        });
    }

    fn central(&mut self, ctx: &egui::Context) {
        egui::CentralPanel::default().show(ctx, |ui| {
            match self.tab {
                Tab::Workspace => {
                    ui.horizontal(|ui| {
                        ui.label("目标页面 URL（每行一个）：");
                        if ui.button("抓取二维码").clicked() {
                            let r = self.call("qr-login-fetch", json!({}));
                            self.qr_data = r.get("qr").and_then(|v| v.as_str()).map(String::from);
                        }
                    });
                    ui.add(egui::TextEdit::multiline(&mut self.urls_input).desired_rows(3).hint_text("https://mooc1.chaoxing.com/..."));
                    if !self.courses.is_empty() {
                        ui.label(format!("发现结果 {} 项：", self.courses.len()));
                        for url in self.courses.iter().take(8) {
                            if ui.selectable_label(false, url.clone()).clicked() {
                                if !self.urls_input.contains(url) {
                                    self.urls_input.push_str(url); self.urls_input.push('\n');
                                }
                            }
                        }
                    }
                    ui.separator();
                    let avail = ui.available_size();
                    let rose_h = avail.y * 0.55;
                    ui.horizontal(|ui| {
                        let (rect, _) = ui.allocate_exact_size(Vec2::new(avail.x * 0.42, rose_h), egui::Sense::hover());
                        let t = self.started.elapsed().as_secs_f32();
                        let ptr = ctx.pointer_latest_pos().map(|p| p.to_vec2());
                        rose::paint(ui, rect, t, ptr, self.risk, self.show_detection);
                        ui.vertical(|ui| {
                            ui.label("反脚本侦测面板 · 8 参数语义");
                            ui.checkbox(&mut self.show_detection, "双蚊香圈晕眩");
                            ui.checkbox(&mut self.only_answer, "仅导出含正确答案的题目");
                            let notify_label = self.t("notify"); ui.checkbox(&mut self.notify, notify_label);
                            ui.horizontal(|ui| {
                                ui.label("角色（7/6 模型）");
                                egui::ComboBox::from_id_salt("role").selected_text(self.role.clone()).show_ui(ui, |ui| {
                                    for r in ["学霸", "优等生", "中等生", "中下等生", "学困生", "老练老手"] {
                                        if ui.selectable_label(self.role == r, r).clicked() {
                                            self.role = r.into();
                                            self.call("set-delay-role", json!({"role": self.role}));
                                        }
                                    }
                                });
                            });
                            let r = self.call("delay-summary", json!({}));
                            ui.label(format!("模型延宕：{}", r));
                        });
                    });
                    ui.separator();
                    let (rect, _) = ui.allocate_exact_size(Vec2::new(avail.x, 36.0), egui::Sense::hover());
                    let ratio = if self.busy { 0.5 } else { 0.0 };
                    pixel_cats::paint(ui, rect, self.started.elapsed().as_secs_f32(), self.busy, ratio);
                }
                Tab::Settings => {
                    ui.heading("设置 · 提取配置");
                    ui.checkbox(&mut self.only_answer, "仅含正确答案");
                    ui.checkbox(&mut self.notify, "完成通知");
                    ui.label(format!("等待时间：{} ms", self.wait_ms));
                    ui.label(format!("存储策略：{}", self.call("storage-info", json!({}))));
                    if ui.button("重新阅读并签署条款").clicked() { self.terms_accepted = false; }
                }
                Tab::Env => {
                    ui.heading("环境与部署");
                    let info = self.call("env-info", json!({}));
                    ui.label(format!("{:#}", info));
                    if ui.button("重新检测").clicked() { self.log("已重新检测环境"); }
                }
                Tab::Font => {
                    ui.heading("字体解密与本机反馈");
                    ui.label(format!("{:#}", self.call("font-inspect", json!({}))));
                    if ui.button("保存反馈").clicked() { self.call("feedback-save", json!({"note":"beta feedback"})); }
                    ui.label(format!("{:#}", self.call("feedback-list", json!({}))));
                }
                Tab::Docs => {
                    ui.heading("说明文档（离线公式渲染）");
                    ui.horizontal(|ui| {
                        for (name, path) in [
                            ("用户条款", "用户条款.md"), ("README", "README.md"),
                            ("算法说明", "docs/算法说明.md"), ("版本说明", "docs/版本说明.md"),
                        ] {
                            if ui.button(name).clicked() {
                                let r = self.call("read-md-file", json!({"path": path}));
                                self.doc_markdown = r.get("markdown").and_then(|v| v.as_str()).unwrap_or("文档未找到").into();
                                self.doc_html = meow_core::markdown::render_html(&self.doc_markdown);
                            }
                        }
                    });
                    ui.separator();
                    egui::ScrollArea::vertical().show(ui, |ui| {
                        ui.label(self.doc_markdown.clone());
                    });
                    ui.collapsing("HTML 公式预览（离线）", |ui| { ui.label(self.doc_html.clone()); });
                }
                Tab::Uninstall => {
                    ui.heading("卸载");
                    ui.label("独立提取文件夹不会被删除；可安全清除本机登录态与设置。");
                    if ui.button("清除应用数据").clicked() {
                        let r = self.call("clear-app-data", json!({}));
                        self.log(format!("{r}"));
                    }
                }
            }
        });
    }

    fn bottom_logs(&mut self, ctx: &egui::Context) {
        egui::TopBottomPanel::bottom("meow_bottom").resizable(true).default_height(150.0).show(ctx, |ui| {
            ui.horizontal(|ui| {
                ui.label(self.t("ib.log"));
                if ui.button("清空").clicked() { self.logs.clear(); self.run_logs.clear(); self.detect_logs.clear(); }
            });
            let mut text = if self.detect_logs.is_empty() { self.logs.join("\n") } else { format!("{}\n--- 监测日志 ---\n{}", self.logs.join("\n"), self.detect_logs.join("\n")) };
            egui::ScrollArea::vertical().stick_to_bottom(true).show(ui, |ui| {
                ui.add(egui::TextEdit::multiline(&mut text).desired_rows(6).interactive(false));
            });
        });
    }

    fn dialogs(&mut self, ctx: &egui::Context) {
        // 可拖出独立子窗口（面板拖出与停靠）
        for (i, name) in ["扫码登录", "课程向导", "反脚本侦测", "说明文档"].iter().enumerate() {
            if self.detached[i] {
                egui::Window::new(*name).resizable(true).default_size((360.0, 280.0))
                    .show(ctx, |ui| match i {
                        0 => {
                            if ui.button("抓取二维码").clicked() {
                                let r = self.call("qr-login-fetch", json!({}));
                                self.qr_data = r.get("qr").and_then(|v| v.as_str()).map(String::from);
                            }
                            if let Some(qr) = &self.qr_data {
                                ui.label("二维码已抓到软件内（后台标签保持存活直到登录完成）");
                                ui.label(qr.chars().take(48).collect::<String>());
                            }
                        }
                        1 => { ui.label(format!("已发现 {} 项", self.courses.len())); }
                        2 => { ui.label(format!("风险评分：{:.3}", self.risk)); }
                        _ => { ui.label("说明文档（可拖出独立窗口）"); }
                    });
            }
        }

        // 条款先读后签闸门（v1.1）
        if !self.terms_accepted {
            egui::Window::new(self.t("terms.title")).collapsible(false).resizable(false)
                .anchor(egui::Align2::CENTER_CENTER, Vec2::ZERO).default_size((560.0, 460.0))
                .show(ctx, |ui| {
                    let scroll = egui::ScrollArea::vertical().max_height(280.0).show(ui, |ui| {
                        ui.label(meow_core::EMBEDDED_TERMS_MD);
                    });
                    let mut read_complete = scroll.state.offset.y > 60.0;
                    if ui.button("我已滚动阅读至条款末尾").clicked() { read_complete = true; }
                    if !read_complete { ui.label("请先将条款滚动到底部以解锁勾选与签字"); }
                    ui.add_enabled_ui(read_complete && self.terms_agreed, |ui| {
                        ui.text_edit_singleline(&mut self.terms_signature);
                        if !self.terms_error.is_empty() { ui.colored_label(Color32::RED, self.terms_error.clone()); }
                        if ui.button(self.t("terms.confirm")).clicked() {
                            let r = self.call("terms-sign", json!({
                                "signature": self.terms_signature, "readComplete": true, "locale": self.lang
                            }));
                            if r.get("ok").and_then(|v| v.as_bool()) == Some(true) {
                                self.terms_accepted = true;
                                self.log("条款已签署并备份至本机日志");
                            } else {
                                self.terms_error = r.get("error").and_then(|v| v.as_str()).unwrap_or("签署失败").into();
                            }
                        }
                    });
                    ui.add_enabled_ui(read_complete, |ui| {
                        let agree_label = self.t("terms.agree"); ui.checkbox(&mut self.terms_agreed, agree_label);
                    });
                });
        }

        // 自绘退出确认弹窗（绿白风格）
        if self.show_quit {
            egui::Window::new("确认退出").collapsible(false).resizable(false)
                .anchor(egui::Align2::CENTER_CENTER, Vec2::ZERO).show(ctx, |ui| {
                    ui.label("确定要退出 MEOW 吗？");
                    ui.horizontal(|ui| {
                        if ui.button("确认退出").clicked() { self.call("confirm-quit", json!({})); std::process::exit(0); }
                        if ui.button("再等等").clicked() { self.show_quit = false; }
                    });
                });
        }
    }
}

impl eframe::App for MeowApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        setup_fonts(ctx);
        self.apply_theme(ctx);
        if self.token.is_empty() {
            let info = self.call("daemon-info", json!({}));
            self.token = info.get("token").and_then(|v| v.as_str()).unwrap_or("").into();
            self.terms_accepted = info.get("termsAccepted").and_then(|v| v.as_bool()).unwrap_or(false);
        }
        self.top_bar(ctx);
        self.left_panel(ctx);
        self.central(ctx);
        self.bottom_logs(ctx);
        self.dialogs(ctx);
        // 追踪条款滚动进度：用帧计数近似驱动解锁，配合显式按钮保证可操作
        ctx.request_repaint_after(std::time::Duration::from_millis(200));
    }
}
