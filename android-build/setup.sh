#!/bin/sh
# rootfs の中で動かす Saya の準備。tawc の Debian の導入が、基本のパッケージのあとに呼ぶ（AptCommon）。
# 何度動かしても同じ結果になる。ファイルはアプリが /opt/saya に置く（SayaInstallProvider、アプリの更新でも置き直す）。
#  1. Google Chrome を Google の apt リポジトリから入れる（鍵はアプリに同梱。Chrome の postinst と同じ置き方にして、Signed-By がぶつからないようにする）
#  2. 使わない部品を外す（slim-rootfs.sh）
#  3. ブリッジ（Native Messaging）を登録し、ランチャーの「Google Chrome」を saya-chrome に向け、拡張を登録する
#  4. ランチャーに、よく見るサイトを並べる（saya-sites.sh）
set -e
export DEBIAN_FRONTEND=noninteractive PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
S=/opt/saya
arch=$(dpkg --print-architecture)
install -m 644 $S/google-linux-signing-key.asc /etc/apt/trusted.gpg.d/google-chrome.asc
[ -f /etc/apt/sources.list.d/google-chrome.list ] ||
  echo "deb [arch=$arch] https://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list
apt-get update
# fonts-noto-cjk: 日本語などの文字。python3: 拡張を配る HTTP（saya-chrome が起動する）と forget-ext.py。dbus-daemon: ファイル選択のポータル（saya-chrome）
apt-get install -y --no-install-recommends google-chrome-stable fonts-noto-cjk python3 dbus-daemon
sh $S/slim-rootfs.sh

mkdir -p /etc/opt/chrome/native-messaging-hosts /usr/local/share/applications
echo '{"name":"dev.saya.bridge","description":"Saya bridge","path":"/opt/saya/bridge-host","type":"stdio","allowed_origins":["chrome-extension://oogkekedolpdokkkpfhihcdgokpkcjbg/"]}' \
  > /etc/opt/chrome/native-messaging-hosts/dev.saya.bridge.json
# /usr/local の .desktop は /usr/share のものより先に読まれる
sed 's|^Exec=/usr/bin/google-chrome-stable|Exec=/opt/saya/saya-chrome|' /usr/share/applications/google-chrome.desktop \
  > /usr/local/share/applications/google-chrome.desktop
sh $S/ext-sync.sh
# ターミナルの xdg-open（URL は Saya の Chrome のタブ）も、Chrome を一度起動する前から効くように（saya-chrome も毎回張る）
for c in xdg-open xdg-email; do ln -sf $S/xdg-open /usr/local/bin/$c; done
# ランチャーに、よく見るサイトを並べる（アイコンが取れなくても準備は止めない）
sh $S/saya-sites.sh || true
echo "Saya の準備ができた"
