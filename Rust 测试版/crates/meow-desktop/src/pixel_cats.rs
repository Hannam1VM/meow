//! 三只像素猫进度条（绿 / 白 / 黑，黄瞳，不同速率蹦跳直到提取完成）。
use egui::{Color32, Pos2, Rect, Vec2};

pub fn paint(ui: &mut egui::Ui, rect: Rect, t: f32, active: bool, ratio: f32) {
    let p = ui.painter();
    let bar = rect.height() * 0.35;
    let y = rect.center().y;
    p.rect_filled(Rect::from_min_max(Pos2::new(rect.left(), y - bar / 2.0), Pos2::new(rect.right(), y + bar / 2.0)),
        4.0, Color32::from_rgb(24, 40, 32));
    let fill_x = rect.left() + rect.width() * ratio.clamp(0.0, 1.0);
    p.rect_filled(Rect::from_min_max(Pos2::new(rect.left(), y - bar / 2.0), Pos2::new(fill_x, y + bar / 2.0)),
        4.0, Color32::from_rgb(34, 197, 94));

    let cats = [
        (Color32::from_rgb(34, 197, 94), 4.2_f32),
        (Color32::from_rgb(245, 245, 245), 5.7),
        (Color32::from_rgb(15, 23, 20), 7.1),
    ];
    for (i, (color, speed)) in cats.iter().enumerate() {
        let x = rect.left() + rect.width() * (0.2 + i as f32 * 0.3);
        let hop = if active { (t * *speed + i as f32).sin().abs() * 10.0 } else { 0.0 };
        let c = Pos2::new(x, y - bar / 2.0 - 7.0 - hop);
        // 猫头 + 双耳（像素块）
        p.rect_filled(Rect::from_center_size(c, Vec2::new(14.0, 12.0)), 1.0, *color);
        p.rect_filled(Rect::from_center_size(c + Vec2::new(-5.0, -7.0), Vec2::new(4.0, 4.0)), 0.0, *color);
        p.rect_filled(Rect::from_center_size(c + Vec2::new(5.0, -7.0), Vec2::new(4.0, 4.0)), 0.0, *color);
        // 黄瞳
        let eye = Color32::from_rgb(250, 204, 21);
        p.rect_filled(Rect::from_center_size(c + Vec2::new(-3.0, 0.0), Vec2::new(2.5, 2.5)), 0.0, eye);
        p.rect_filled(Rect::from_center_size(c + Vec2::new(3.0, 0.0), Vec2::new(2.5, 2.5)), 0.0, eye);
    }
}
