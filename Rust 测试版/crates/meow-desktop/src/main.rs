mod app;
mod pixel_cats;
mod rose;
mod rpc;

use std::sync::Arc;
use tokio::sync::Mutex;

fn main() -> eframe::Result<()> {
    // 内置守护进程随桌面 GUI 一起启动（单文件、无 Electron / Node 运行时）
    std::thread::spawn(|| {
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().expect("tokio");
        rt.block_on(async {
            let state = Arc::new(Mutex::new(meow_daemon::DaemonState::new()));
            let _ = meow_daemon::server::serve(state, "127.0.0.1:17800").await;
        });
    });

    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1200.0, 780.0])
            .with_min_inner_size([860.0, 560.0]),
        ..Default::default()
    };
    eframe::run_native(
        &format!("MEOW {} Beta", meow_core::VERSION),
        options,
        Box::new(|_cc| Ok(Box::<app::MeowApp>::default())),
    )
}
