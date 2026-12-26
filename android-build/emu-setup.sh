#!/bin/sh
# saya-emu コンテナ内（cwd は tawc fork）: APK を入れ直し、rootfs にブリッジ一式を置いて Chrome を起動する
# 前もって build/ に bridge-host（x86_64 musl）と bridge.crx（dev/key.pem で署名）を置き、rootfs を id=saya で取り込んでおく
set -e
export ANDROID_SERIAL=emulator-5554 TAWC_INSTALL_ID=saya TAWC_OP_TITLE=
B=/home/cuzic/src/saya-tawc/build; R() { scripts/rootfs-run.sh "$@"; }
ID=oogkekedolpdokkkpfhihcdgokpkcjbg; PORT=8766
adb install -r -g app/build/outputs/apk/debug/app-debug.apk >/dev/null
adb shell am force-stop me.phie.tawc.dev; adb shell am start -n me.phie.tawc.dev/me.phie.tawc.MainActivity >/dev/null
n=0; until R true >/dev/null 2>&1; do n=$((n+1)); [ $n -lt 30 ] || exit 1; sleep 1; done
R "mkdir -p /opt/saya /etc/opt/chrome/policies/managed /etc/opt/chrome/native-messaging-hosts /srv/www"
R "cat > /opt/saya/bridge-host && chmod 755 /opt/saya/bridge-host" < $B/bridge-host
R "cat > /srv/www/bridge.crx" < $B/bridge.crx
R "cat > /srv/www/updates.xml" <<X
<?xml version='1.0' encoding='UTF-8'?>
<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
  <app appid='$ID'><updatecheck codebase='http://127.0.0.1:$PORT/bridge.crx' version='0.1.0'/></app>
</gupdate>
X
R "echo '{\"ExtensionInstallForcelist\":[\"$ID;http://127.0.0.1:$PORT/updates.xml\"]}' > /etc/opt/chrome/policies/managed/bridge.json"
R "echo '{\"name\":\"dev.saya.bridge\",\"description\":\"Saya bridge\",\"path\":\"/opt/saya/bridge-host\",\"type\":\"stdio\",\"allowed_origins\":[\"chrome-extension://$ID/\"]}' > /etc/opt/chrome/native-messaging-hosts/dev.saya.bridge.json"
for f in touch.html fs.html v.html wide.html; do R "cat > /srv/www/$f" < /home/cuzic/src/saya/dev/www/$f; done
R "pkill -x chrome; [ -f /tmp/http.pid ] && kill \$(cat /tmp/http.pid); setsid nohup python3 -m http.server $PORT -d /srv/www -b 127.0.0.1 >/tmp/http.log 2>&1 </dev/null & echo \$! > /tmp/http.pid; sleep 0.5; echo BRIDGE_SOCK=\$BRIDGE_SOCK"
R "setsid nohup google-chrome $(sed 's/#.*//' /home/cuzic/src/saya/config/chrome-flags.conf | tr '\n' ' ') --user-data-dir=/root/prof-$(date +%s) --remote-debugging-port=9222 http://127.0.0.1:$PORT/touch.html >/tmp/chrome.log 2>&1 </dev/null & sleep 1; echo chrome started"
sleep 10
adb forward tcp:9222 tcp:9222 >/dev/null
adb logcat -d -s saya | tail -5
