#!/bin/sh
# saya-emu コンテナ内: ページの全画面 → 没入表示 → 戻る、を本物の入力で確かめる
SAYA=$(cd "$(dirname "$0")/.." && pwd)
P() { CDP_PORT=9222 URLMATCH=touch.html python3 "$SAYA/dev/cdp.py" "$1"; }
S() { P 'JSON.stringify([innerWidth,innerHeight,!!document.fullscreenElement])'; }
echo "before: $(S)"
adb shell input tap 500 236; sleep 2
echo "fs:     $(S)"; adb exec-out screencap -p > /tmp/fs.png
adb shell input keyevent BACK; sleep 2
echo "back:   $(S)"; adb exec-out screencap -p > /tmp/back.png
adb shell input keyevent BACK; sleep 1
echo "back2:  $(S)"
