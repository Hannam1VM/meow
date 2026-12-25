//! 行为玫瑰图 v16（黑瞳白高光 + 双蚊香圈晕眩 + 心跳/呼吸/液泡/追光/眼神跟随/眨眼/回正/跳跃）
use egui::{Color32, Pos2, Rect, Stroke, Vec2};

pub fn paint(ui: &mut egui::Ui, rect: Rect, t: f32, pointer: Option<Vec2>, risk: f32, dizzy: bool) {
    let p = ui.painter();
    let center = rect.center();
    let r = rect.width().min(rect.height()) * 0.38;
    let pulse = 1.0 + 0.04 * (t * 2.4).sin();
    let rr = r * pulse;

    // 背景液泡 / 呼吸光晕（绿白主题）
    let bg = Color32::from_rgb(16, 34, 26);
    p.circle_filled(center, rr * 1.25, bg);
    p.circle_stroke(center, rr * 1.25, Stroke::new(1.5_f32, Color32::from_rgb(52, 211, 153)));
    for i in 0..6 {
        let a = t * 0.35 + i as f32 * std::f32::consts::TAU / 6.0;
        let c = center + Vec2::new(a.cos() * rr * 1.05, a.sin() * rr * 1.05);
        p.circle_filled(c, 3.0 + (t + i as f32).sin() * 1.2, Color32::from_rgb(74, 222, 128));
    }

    // 玫瑰体（随风险评分轻微变色）
    let body = if risk > 0.6 { Color32::from_rgb(244, 114, 182) } else { Color32::from_rgb(74, 222, 128) };
    p.circle_filled(center, rr, body);
    p.circle_stroke(center, rr, Stroke::new(2.0_f32, Color32::from_rgb(220, 252, 231)));

    // 双蚊香圈晕眩
    if dizzy {
        for k in 0..2 {
            let mut prev = center;
            for i in 1..=90 {
                let th = i as f32 * 0.19 + t * 3.0 + k as f32 * std::f32::consts::PI;
                let rad = i as f32 * 0.55;
                let cur = center + Vec2::new(th.cos() * rad, th.sin() * rad);
                p.line_segment([prev, cur], Stroke::new(1.2_f32, Color32::from_rgb(250, 204, 21)));
                prev = cur;
            }
        }
    }

    // 眼神跟随 + 眨眼（v16：黑瞳 + 白高光）
    let look = pointer.unwrap_or(Vec2::ZERO) * 0.08;
    let blink = (t % 4.3) < 0.12;
    let eye_off = rr * 0.34;
    let eye_y = center.y - rr * 0.08;
    for side in [-1.0_f32, 1.0] {
        let ec = Pos2::new(center.x + side * eye_off + look.x, eye_y + look.y);
        if blink {
            p.line_segment([ec + Vec2::new(-7.0, 0.0), ec + Vec2::new(7.0, 0.0)],
                Stroke::new(2.0_f32, Color32::BLACK));
        } else {
            p.circle_filled(ec, rr * 0.16, Color32::from_rgb(255, 255, 255));
            p.circle_filled(ec + look * 0.3, rr * 0.10, Color32::BLACK);
            p.circle_filled(ec + Vec2::new(-2.5, -2.5) + look * 0.3, rr * 0.035, Color32::WHITE);
        }
    }
}
