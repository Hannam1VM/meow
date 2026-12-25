use std::sync::Arc;
use tokio::sync::Mutex;

#[tokio::main]
async fn main() -> std::io::Result<()> {
    if std::env::args().any(|a| a == "--version" || a == "-V") {
        println!("MEOW {} Beta (base {})", meow_core::VERSION, meow_core::BASE_VERSION);
        return Ok(());
    }
    let addr = std::env::var("MEOW_BIND").unwrap_or_else(|_| "127.0.0.1:17800".into());
    let state = Arc::new(Mutex::new(meow_daemon::DaemonState::new()));
    meow_daemon::server::serve(state, &addr).await
}
