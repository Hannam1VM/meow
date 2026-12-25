//! 与内置守护进程通信的极简 HTTP 客户端（零额外依赖）。
use meow_core::protocol::{RpcRequest, RpcResponse};
use serde_json::Value;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::time::Duration;

pub fn call(addr: &str, method: &str, params: Value) -> RpcResponse {
    let body = serde_json::to_string(&RpcRequest { method: method.into(), params, id: None }).unwrap();
    let host_port = addr.trim_start_matches("http://");
    let mut stream = match TcpStream::connect(host_port) {
        Ok(s) => s, Err(e) => return RpcResponse::fail(format!("守护进程未就绪: {e}")),
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(120)));
    let req = format!(
        "POST /api HTTP/1.1\r\nHost: {host_port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    if stream.write_all(req.as_bytes()).is_err() { return RpcResponse::fail("写入失败"); }
    let mut raw = String::new();
    if stream.read_to_string(&mut raw).is_err() { return RpcResponse::fail("读取失败"); }
    let Some((_, payload)) = raw.split_once("\r\n\r\n") else { return RpcResponse::fail("HTTP 响应异常"); };
    serde_json::from_str(payload).unwrap_or_else(|_| RpcResponse::fail("JSON 解析失败"))
}
