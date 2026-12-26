#!/bin/sh
# ブリッジ拡張と bridge-host の結合試験。Docker（tawc-shell-dev イメージ）の画面なし sway で公式 Chrome を動かす。
# 拡張はポリシー ExtensionInstallForcelist と 127.0.0.1 の updates.xml で入れる（製品と同じ方式）。
set -eu
R=$(cd "$(dirname "$0")/.." && pwd); OUT=$R/dev/out; C=tsh-e2e
HTTP=${HTTP_PORT:-8766}; export CDP_PORT=${CDP_PORT:-9231}
IMG=${IMG:-tawc-shell-dev}
HOST=dev.tawcshell.bridge

rm -rf "$OUT"; mkdir -p "$OUT/www"
(cd "$R/bridge-host" && cargo build -q --release --target x86_64-unknown-linux-musl)
[ -f "$R/dev/key.pem" ] || openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$R/dev/key.pem"
# 拡張 ID = 公開鍵 DER の SHA-256 先頭 32 桁を 0-f → a-p に置き換えたもの
ID=$(openssl pkey -in "$R/dev/key.pem" -pubout -outform DER 2>/dev/null | sha256sum | cut -c1-32 | tr 0-9a-f a-p)
VER=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$R/extension/manifest.json")

docker rm -f $C >/dev/null 2>&1 || true
docker run -d --rm --name $C --network host --shm-size=1g -v "$R:/work" "$IMG" sleep infinity >/dev/null
[ "${KEEP:-}" ] || trap 'docker rm -f $C >/dev/null 2>&1 || true' EXIT  # KEEP=1 で失敗後も調べられる
x() { docker exec "$@"; }

cp -r "$R/extension" "$OUT/ext"
x $C google-chrome --no-sandbox --pack-extension=/work/dev/out/ext --pack-extension-key=/work/dev/key.pem >/dev/null 2>&1
mv "$OUT/ext.crx" "$OUT/www/bridge.crx"; cp "$R"/dev/www/*.html "$OUT/www/"
cat > "$OUT/www/updates.xml" <<X
<?xml version='1.0' encoding='UTF-8'?>
<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
  <app appid='$ID'><updatecheck codebase='http://127.0.0.1:$HTTP/bridge.crx' version='$VER'/></app>
</gupdate>
X
x $C sh -c "mkdir -p /etc/opt/chrome/policies/managed /etc/opt/chrome/native-messaging-hosts
  echo '{\"ExtensionInstallForcelist\":[\"$ID;http://127.0.0.1:$HTTP/updates.xml\"]}' > /etc/opt/chrome/policies/managed/bridge.json
  echo '{\"name\":\"$HOST\",\"description\":\"shell bridge\",\"path\":\"/work/bridge-host/target/x86_64-unknown-linux-musl/release/bridge-host\",\"type\":\"stdio\",\"allowed_origins\":[\"chrome-extension://$ID/\"]}' > /etc/opt/chrome/native-messaging-hosts/$HOST.json"

x -d $C /work/dev/run-sway.sh
x -d $C python3 -m http.server $HTTP -d /work/dev/out/www -b 127.0.0.1
sleep 1
# キーボードを押さえ続けて Chrome にフォーカスを渡す（無いとページの全画面が拒否される）
x -d $C sh -c 'XDG_RUNTIME_DIR=/tmp/xdg WAYLAND_DISPLAY=wayland-1 wtype -s 120000 -k Shift_L'
x -d -e CDP_PORT -e BRIDGE_SOCK=/work/dev/out/bridge.sock $C /work/dev/run-chrome.sh --test-type --kiosk "http://127.0.0.1:$HTTP/fs.html"
python3 "$R/dev/fake_app.py" "$OUT/bridge.sock" "http://127.0.0.1:$HTTP" || { x $C tail -20 /tmp/chrome.log; exit 1; }
