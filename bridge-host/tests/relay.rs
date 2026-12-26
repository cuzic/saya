use std::io::{Read, Write};
use std::os::unix::net::UnixListener;
use std::process::{Command, Stdio};
use std::time::Duration;

fn frame(json: &str) -> Vec<u8> {
    let mut v = (json.len() as u32).to_le_bytes().to_vec();
    v.extend_from_slice(json.as_bytes());
    v
}

#[test]
fn relays_both_ways_and_exits_when_chrome_closes() {
    let dir = env!("CARGO_TARGET_TMPDIR");
    let path = format!("{dir}/relay-{}.sock", std::process::id());
    let _ = std::fs::remove_file(&path);
    let listener = UnixListener::bind(&path).unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_bridge-host"))
        .env("BRIDGE_SOCK", &path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let (mut app, _) = listener.accept().unwrap();
    app.set_read_timeout(Some(Duration::from_secs(5))).unwrap();

    // Chrome -> アプリ: 改行を含まない枠でも即座に届く
    let up = frame(r#"{"event":"tab.activated","tabId":1}"#);
    child.stdin.as_mut().unwrap().write_all(&up).unwrap();
    let mut got = vec![0; up.len()];
    app.read_exact(&mut got).unwrap();
    assert_eq!(got, up);

    // アプリ -> Chrome: 64KiB を超える枠も分割されて届く
    let big = format!(r#"{{"id":1,"op":"page.open","args":{{"url":"{}"}}}}"#, "x".repeat(100_000));
    let down = frame(&big);
    app.write_all(&down).unwrap();
    let mut got = vec![0; down.len()];
    child.stdout.as_mut().unwrap().read_exact(&mut got).unwrap();
    assert_eq!(got, down);

    drop(child.stdin.take());
    assert!(child.wait().unwrap().success());
    let mut rest = Vec::new();
    assert_eq!(app.read_to_end(&mut rest).unwrap(), 0, "socket closed after host exit");
    std::fs::remove_file(&path).unwrap();
}

#[test]
fn fails_without_socket_path() {
    let st = Command::new(env!("CARGO_BIN_EXE_bridge-host"))
        .env_remove("BRIDGE_SOCK")
        .stdin(Stdio::null())
        .status()
        .unwrap();
    assert_eq!(st.code(), Some(2));
}
