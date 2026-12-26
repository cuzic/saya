//! Chrome の Native Messaging（標準入出力）とアプリの Unix ソケットを、中身を見ずに中継する。
//! 枠（4 バイトの長さ + JSON）は両側で同じなので、バイト列をそのまま流す。
//! ソケットのパスは、アプリが Chrome を起動するときに環境変数 BRIDGE_SOCK で渡す。
use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::{env, io, process, thread};

fn pump(mut from: impl Read, mut to: impl Write) {
    let mut buf = [0u8; 65536];
    loop {
        match from.read(&mut buf) {
            Ok(0) => return,
            Ok(n) => {
                if to.write_all(&buf[..n]).and_then(|_| to.flush()).is_err() {
                    return;
                }
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(_) => return,
        }
    }
}

fn main() {
    let Some(path) = env::var_os("BRIDGE_SOCK") else {
        eprintln!("bridge-host: BRIDGE_SOCK is not set");
        process::exit(2);
    };
    let sock = UnixStream::connect(&path).unwrap_or_else(|e| {
        eprintln!("bridge-host: connect {path:?}: {e}");
        process::exit(1);
    });
    let up = sock.try_clone().expect("clone socket");
    // どちらかの向きが閉じたら終わる。Chrome は拡張が再接続すると新しいホストを起動する。
    thread::spawn(move || {
        pump(io::stdin().lock(), up);
        process::exit(0);
    });
    pump(sock, io::stdout().lock());
    process::exit(0);
}
