#!/bin/sh
# saya-emu コンテナ内（cwd は tawc fork）: 下端のバーを本物の入力で操作する。emu-setup.sh の直後に流す
export ANDROID_SERIAL=emulator-5554
U() { python3 -c "
import json,urllib.request
print(' | '.join(t['url'] for t in json.load(urllib.request.urlopen('http://127.0.0.1:9222/json/list')) if t['type']=='page'))"; }
F() { adb shell uiautomator dump /sdcard/ui.xml >/dev/null; adb shell cat /sdcard/ui.xml | grep -oE 'class="android.widget.EditText"[^>]*' | grep -oE 'text="[^"]*"' | head -1; adb shell cat /sdcard/ui.xml | grep -oE 'text="[^"]*"' | head -1; }
adb forward tcp:9222 tcp:9222 >/dev/null
echo "start:  $(U)"
adb shell input tap 200 236; sleep 1  # 履歴の介入で飛ばされないよう、ページを一度操作しておく
adb shell input tap 540 2202; sleep 1
echo "ime: $(adb shell dumpsys input_method | grep -m1 -oE 'mInputShown=(true|false)')"
adb shell input text '127.0.0.1:8766/fs.html'; adb shell input keyevent ENTER; sleep 3
echo "typed:  $(U)  ime=$(adb shell dumpsys input_method | grep -m1 -oE 'mInputShown=(true|false)')"
adb shell uiautomator dump /sdcard/ui.xml >/dev/null; echo "field: $(adb shell cat /sdcard/ui.xml | grep -oE 'text="[^"]*127[^"]*"' | head -1)"
adb shell input tap 70 2202; sleep 3
echo "back:   $(U)"
adb shell input tap 190 2202; sleep 3
echo "fwd:    $(U)"
adb shell input tap 1008 2202; sleep 2
adb exec-out screencap -p > /tmp/tabs.png
adb shell uiautomator dump /sdcard/ui.xml >/dev/null; echo "dialog: $(adb shell cat /sdcard/ui.xml | grep -oE 'text="[^"]+"' | tr '\n' ' ')"
adb shell input tap 884 1412; sleep 1  # タブ一覧を「閉じる」
tapText() {  # ダイアログ内で、文字列を含む項目の左上を少しずらしてタップする
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null
  b=$(adb shell cat /sdcard/ui.xml | tr '>' '\n' | grep -F "$1" | grep -oE 'bounds="\[[0-9]+,[0-9]+\]' | head -1 | grep -oE '[0-9]+,[0-9]+')
  [ -n "$b" ] || { echo "not found: $1"; return 1; }
  adb shell input tap $((${b%,*}+20)) $((${b#*,}+20)); }
adb shell input tap 1008 2202; sleep 2; tapText '＋ 新しいタブ'; sleep 1
echo "new tab: $(U)  ime=$(adb shell dumpsys input_method | grep -m1 -oE 'mInputShown=(true|false)')"
adb shell input text '127.0.0.1:8766/touch.html'; adb shell input keyevent ENTER; sleep 3
echo "opened:  $(U)"
adb shell input tap 1008 2202; sleep 2; tapText '127.0.0.1:8766/fs.html'; sleep 2
adb shell uiautomator dump /sdcard/ui.xml >/dev/null; echo "after switch field: $(adb shell cat /sdcard/ui.xml | grep -oE 'text="http[^"]*"' | head -1)"
adb shell input tap 1008 2202; sleep 2; tapText 'touch'; sleep 2
adb shell input tap 500 236; sleep 2
adb shell uiautomator dump /sdcard/ui.xml >/dev/null; echo "fullscreen: bar visible? $(adb shell cat /sdcard/ui.xml | grep -c 'content-desc="戻る"')"
adb shell input keyevent BACK; sleep 2
adb shell uiautomator dump /sdcard/ui.xml >/dev/null; echo "after back: bar visible? $(adb shell cat /sdcard/ui.xml | grep -c 'content-desc="戻る"')"
adb shell input keyevent BACK; sleep 1  # 全画面の確認で開いたままの状態を戻す
n0=$(U | tr '|' '\n' | grep -c http)
adb shell input tap 1008 2202; sleep 2
b=$(adb shell uiautomator dump /sdcard/ui.xml >/dev/null; adb shell cat /sdcard/ui.xml | tr '>' '\n' | grep -F 'fs.html' | grep -oE 'bounds="\[[0-9]+,[0-9]+\]' | head -1 | grep -oE '[0-9]+,[0-9]+')
adb shell input swipe $((${b%,*}+20)) $((${b#*,}+20)) $((${b%,*}+20)) $((${b#*,}+20)) 1000; sleep 2
echo "close:  tabs $n0 -> $(U | tr '|' '\n' | grep -c http)  ($(U))"
