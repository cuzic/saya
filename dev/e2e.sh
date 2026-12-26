#!/bin/sh
# usage: e2e.sh [試験スクリプト（既定は dev/e2e.py）]
# Saya の結合試験。ホストで試験用コンポジタ testcomp を動かし、Docker（saya-dev）の公式 Chrome をそこへつなぐ。
# 拡張はポリシー ExtensionInstallForcelist と 127.0.0.1 の updates.xml で入れる（製品と同じ方式）。
set -eu
R=$(cd "$(dirname "$0")/.." && pwd); OUT=$R/dev/out; C=saya-e2e
HTTP=${HTTP_PORT:-8766}; export CDP_PORT=${CDP_PORT:-9231}
IMG=${IMG:-saya-dev}
HOST=dev.saya.bridge
PATH=$HOME/.cargo/bin:$PATH

mkdir -p "$OUT/www" "$OUT/xdg"; chmod 777 "$OUT/xdg"
(cd "$R/bridge-host" && cargo build -q --release --target x86_64-unknown-linux-musl)
# libxkbcommon の開発用リンク（.so）が無いホストでも組めるように、実体を指すリンクを置く
LD=$R/dev/testcomp/target/linkdir; mkdir -p "$LD"
[ -e "$LD/libxkbcommon.so" ] || ln -s "$(ldconfig -p | grep -o '/[^ ]*libxkbcommon.so.0$' | head -1)" "$LD/libxkbcommon.so"
(cd "$R/dev/testcomp" && RUSTFLAGS="-L $LD" cargo build -q)

[ -f "$R/dev/key.pem" ] || openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$R/dev/key.pem"
# 拡張 ID = 公開鍵 DER の SHA-256 先頭 32 桁を 0-f → a-p に置き換えたもの
ID=$(openssl pkey -in "$R/dev/key.pem" -pubout -outform DER 2>/dev/null | sha256sum | cut -c1-32 | tr 0-9a-f a-p)
VER=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$R/extension/manifest.json")

docker rm -f $C >/dev/null 2>&1 || true
docker run -d --rm --name $C --network host --shm-size=1g -v "$R:/work" "$IMG" sleep infinity >/dev/null
TC=
cleanup() { [ -z "$TC" ] || kill "$TC" 2>/dev/null; docker rm -f $C >/dev/null 2>&1 || true; }
[ "${KEEP:-}" ] || trap cleanup EXIT  # KEEP=1 で失敗後も調べられる
x() { docker exec "$@"; }

mkdir -p "$OUT/ext"; rm -f "$OUT/www/bridge.crx"
cp "$R"/extension/* "$OUT/ext/"
x -u "$(id -u):$(id -g)" -e HOME=/tmp $C google-chrome --no-sandbox --pack-extension=/work/dev/out/ext --pack-extension-key=/work/dev/key.pem >/dev/null 2>&1
mv "$OUT/ext.crx" "$OUT/www/bridge.crx"; cp "$R"/dev/www/*.html "$OUT/www/"
cat > "$OUT/www/updates.xml" <<X
<?xml version='1.0' encoding='UTF-8'?>
<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
  <app appid='$ID'><updatecheck codebase='http://127.0.0.1:$HTTP/bridge.crx' version='$VER'/></app>
</gupdate>
X
x $C sh -c "mkdir -p /etc/opt/chrome/policies/managed /etc/opt/chrome/native-messaging-hosts
  echo '{\"ExtensionInstallForcelist\":[\"$ID;http://127.0.0.1:$HTTP/updates.xml\"]}' > /etc/opt/chrome/policies/managed/bridge.json
  echo '{\"name\":\"$HOST\",\"description\":\"Saya bridge\",\"path\":\"/work/bridge-host/target/x86_64-unknown-linux-musl/release/bridge-host\",\"type\":\"stdio\",\"allowed_origins\":[\"chrome-extension://$ID/\"]}' > /etc/opt/chrome/native-messaging-hosts/$HOST.json"
x -d $C python3 -m http.server $HTTP -d /work/dev/out/www -b 127.0.0.1

XDG_RUNTIME_DIR=$OUT/xdg "$R/dev/testcomp/target/debug/testcomp" saya-e2e "$OUT/ctl.sock" 2>"$OUT/testcomp.log" & TC=$!
sleep 0.5
x -d -e CDP_PORT -e BRIDGE_SOCK=/work/dev/out/bridge.sock -e XDG_RUNTIME_DIR=/work/dev/out/xdg -e WAYLAND_DISPLAY=saya-e2e \
  $C /work/dev/run-chrome.sh "http://127.0.0.1:$HTTP/touch.html"
python3 "${1:-$R/dev/e2e.py}" "$OUT/bridge.sock" "$OUT/ctl.sock" "http://127.0.0.1:$HTTP" || { x $C sh -c 'grep -v dbus /tmp/chrome.log | tail -20'; exit 1; }
