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
R "cat > /srv/www/bridge.crx" < "$CRX"
R "cat > /srv/www/updates.xml" <<X
<?xml version='1.0' encoding='UTF-8'?>
<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
  <app appid='$ID'><updatecheck codebase='http://127.0.0.1:$PORT/bridge.crx' version='0.1.0'/></app>
</gupdate>
X
R "echo '{\"ExtensionInstallForcelist\":[\"$ID;http://127.0.0.1:$PORT/updates.xml\"]}' > /etc/opt/chrome/policies/managed/bridge.json"
R "echo '{\"name\":\"dev.saya.bridge\",\"description\":\"Saya bridge\",\"path\":\"/opt/saya/bridge-host\",\"type\":\"stdio\",\"allowed_origins\":[\"chrome-extension://$ID/\"]}' > /etc/opt/chrome/native-messaging-hosts/dev.saya.bridge.json"
for f in "$SAYA"/dev/www/*.html; do R "cat > /srv/www/$(basename "$f")" < "$f"; done
R "cat > /opt/saya/cdp.py" < "$SAYA/dev/cdp.py"
R "pkill -x chrome; [ -f /tmp/http.pid ] && kill \$(cat /tmp/http.pid); setsid nohup python3 -m http.server $PORT -d /srv/www -b 127.0.0.1 >/tmp/http.log 2>&1 </dev/null & echo \$! > /tmp/http.pid; sleep 0.5; echo BRIDGE_SOCK=\$BRIDGE_SOCK"
R "setsid nohup google-chrome $(sed 's/#.*//' "$SAYA/config/chrome-flags.conf" | tr '\n' ' ') ${CHROME_EXTRA:-} --user-data-dir=/root/prof-$(date +%s) --remote-debugging-port=9222 http://127.0.0.1:$PORT/touch.html >/tmp/chrome.log 2>&1 </dev/null & sleep 1; echo chrome started"
