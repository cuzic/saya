#!/bin/sh
# tawc fork の中で（cwd は fork）: rootfs にブリッジ一式を置いて Chrome を起動する。emulator と実機で共用。
# 環境変数: BRIDGE_HOST（端末の ABI の bridge-host）、CRX（dev/key.pem で署名した bridge.crx）、
#           CHROME_EXTRA（追加の起動フラグ）。adb の接続先は ANDROID_SERIAL などで決める。
# 前もって rootfs を TAWC_INSTALL_ID の id で入れ、Chrome と python3 を入れておく。
set -e
: "${BRIDGE_HOST:?}" "${CRX:?}"
export TAWC_OP_TITLE=
SAYA=$(cd "$(dirname "$0")/.." && pwd)
R() { scripts/rootfs-run.sh "$@"; }
ID=oogkekedolpdokkkpfhihcdgokpkcjbg; PORT=8766
n=0; until R true >/dev/null 2>&1; do n=$((n+1)); [ $n -lt 30 ] || exit 1; sleep 1; done
R "mkdir -p /opt/saya /etc/opt/chrome/policies/managed /etc/opt/chrome/native-messaging-hosts /srv/www"
R "cat > /opt/saya/bridge-host && chmod 755 /opt/saya/bridge-host" < "$BRIDGE_HOST"
VER=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$SAYA/extension/manifest.json")
R "mkdir -p /srv/www/ext && cat > /srv/www/ext/$ID.crx && echo $VER > /srv/www/ext/$ID.ver" < "$CRX"
sh "$SAYA/android-build/saya-ext.sh" sync  # 強制導入のポリシーと updates.xml（saya-ext.sh で入れた拡張も含める）
R "echo '{\"name\":\"dev.saya.bridge\",\"description\":\"Saya bridge\",\"path\":\"/opt/saya/bridge-host\",\"type\":\"stdio\",\"allowed_origins\":[\"chrome-extension://$ID/\"]}' > /etc/opt/chrome/native-messaging-hosts/dev.saya.bridge.json"
for f in "$SAYA"/dev/www/*.html; do R "cat > /srv/www/$(basename "$f")" < "$f"; done
R "cat > /opt/saya/cdp.py" < "$SAYA/dev/cdp.py"
R "sh -s" < "$SAYA/android-build/slim-rootfs.sh"
R "cat > /opt/saya/chrome-flags.conf" < "$SAYA/config/chrome-flags.conf"
R "cat > /opt/saya/saya-chrome && chmod 755 /opt/saya/saya-chrome" < "$SAYA/android-build/saya-chrome"
# ランチャーの「Google Chrome」を saya-chrome に向ける（/usr/local の .desktop が /usr/share のものより先に読まれる）
R "mkdir -p /usr/local/share/applications && sed 's|^Exec=/usr/bin/google-chrome-stable|Exec=/opt/saya/saya-chrome|' /usr/share/applications/google-chrome.desktop > /usr/local/share/applications/google-chrome.desktop"
R "pkill -x chrome; [ -f /tmp/http.pid ] && kill \$(cat /tmp/http.pid); setsid nohup python3 -m http.server $PORT -d /srv/www -b 127.0.0.1 >/tmp/http.log 2>&1 </dev/null & echo \$! > /tmp/http.pid; sleep 0.5; echo BRIDGE_SOCK=\$BRIDGE_SOCK"
R "setsid nohup google-chrome $(sed 's/#.*//' "$SAYA/config/chrome-flags.conf" | tr '\n' ' ') ${CHROME_EXTRA:-} --user-data-dir=/root/prof-$(date +%s) --remote-debugging-port=9222 http://127.0.0.1:$PORT/touch.html >/tmp/chrome.log 2>&1 </dev/null & sleep 1; echo chrome started"
