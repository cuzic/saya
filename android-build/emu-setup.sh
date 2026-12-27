#!/bin/sh
# saya-emu コンテナ内（cwd は tawc fork）: APK を入れ直し、rootfs-setup.sh でブリッジ一式を置いて Chrome を起動する
# 前もって build/ に bridge-host（x86_64 musl）と bridge.crx（dev/key.pem で署名）を置き、rootfs を id=saya で取り込んでおく
set -e
export ANDROID_SERIAL=emulator-5554 TAWC_INSTALL_ID=saya TAWC_OP_TITLE=
SAYA=$(cd "$(dirname "$0")/.." && pwd); B=$PWD/build; R() { scripts/rootfs-run.sh "$@"; }
ID=oogkekedolpdokkkpfhihcdgokpkcjbg; PORT=8766
adb install -r -g app/build/outputs/apk/debug/app-debug.apk >/dev/null
adb shell am force-stop me.phie.tawc.dev; adb shell am start -n me.phie.tawc.dev/me.phie.tawc.MainActivity >/dev/null
BRIDGE_HOST=$B/bridge-host CRX=$B/bridge.crx sh "$SAYA/android-build/rootfs-setup.sh"
sleep 10
adb forward tcp:9222 tcp:9222 >/dev/null
adb logcat -d -s saya | tail -5
