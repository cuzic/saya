#!/bin/sh
# rootfs の中で動かす。Saya の Chrome が使わない部品を外す（何度動かしても同じ結果になる）。
#  - Mesa の描画部品（mesa-libgallium、約 210 MB。LLVM と z3 を連れてくる）: Chrome は GPU を使えずソフトウェアで描き、libgbm しか読み込まない。
#  - GTK 3 とその連れ（アイコン、画像読み込みの部品など、約 50 MB）: Chrome はファイル選択と印刷の画面のときだけ GTK を読み込む。
#    それらは Linux の中のファイルしか扱えず Saya では役に立たないので、無くす（ボタンを押しても何も出ない）。
#  - 追加の文字コード変換（libc-gconv-modules-extra の中身、約 18 MB）: Chrome は自前の ICU で変換する。
#    libc6 がこのパッケージのまったく同じ版を求めるので、パッケージは残し、dpkg に中身を入れさせない。
# 2026-12 に実機で確認（720p30 の再生は外す前と同じ）。
# 元に戻す: apt-get install mesa-libgallium=<版> libgtk-3-0t64 && apt-get purge saya-no-gallium saya-no-gtk && apt-mark unhold libgbm1
#           && rm /etc/dpkg/dpkg.cfg.d/02-saya-slim && apt-get install --reinstall libc-gconv-modules-extra
set -e
export DEBIAN_FRONTEND=noninteractive
installed() { dpkg-query -W -f='${Status}' "$1" 2>/dev/null | grep -q "ok installed"; }

# $1 名前, $2 Provides, $3 説明
shim() {
  d=$(mktemp -d); mkdir -p "$d/DEBIAN"
  printf 'Package: %s\nVersion: 1\nArchitecture: all\nMaintainer: Saya <saya@localhost>\nProvides: %s\nDescription: %s\n' "$1" "$2" "$3" > "$d/DEBIAN/control"
  chmod -R u=rwX,go=rX "$d"
  dpkg-deb --build "$d" "/tmp/$1.deb" >/dev/null && dpkg -i "/tmp/$1.deb" >/dev/null
  rm -rf "$d" "/tmp/$1.deb"
}

if installed mesa-libgallium; then
  # libgbm1 は mesa-libgallium のまったく同じ版を求める。
  # shortcut: libgbm1 はこの版で止める。Chrome がもっと新しい libgbm を求めたら、saya-no-gallium を作り直す。
  shim saya-no-gallium "mesa-libgallium (= $(dpkg-query -W -f='${Version}' mesa-libgallium))" "Stands in for mesa-libgallium (Chrome in Saya loads only libgbm)"
  apt-mark hold libgbm1 >/dev/null
  apt-get purge -y mesa-libgallium >/dev/null
fi

if installed libgtk-3-0t64; then
  # Chrome は libgtk-3-0 (>= 3.9.10) を求めるだけなので、版を止めなくてよい。
  shim saya-no-gtk "libgtk-3-0 (= 3.99)" "Stands in for GTK 3 (Chrome in Saya never shows GTK dialogs)"
  apt-get purge -y libgtk-3-0t64 >/dev/null
fi

if [ ! -f /etc/dpkg/dpkg.cfg.d/02-saya-slim ]; then
  a=$(dpkg-architecture -qDEB_HOST_MULTIARCH 2>/dev/null || gcc -dumpmachine 2>/dev/null || echo aarch64-linux-gnu)
  {
    echo "# Saya: Chrome は自前の ICU で文字コードを変換する。libc6 の 8 つだけ残す（android-build/slim-rootfs.sh）"
    echo "path-exclude=/usr/lib/*/gconv/*.so"
    echo "path-exclude=/usr/lib/*/gconv/gconv-modules.d/gconv-modules-extra.conf"
    dpkg -L libc6 | grep '/gconv/[^/]*\.so$' | sed 's/^/path-include=/'
  } > /etc/dpkg/dpkg.cfg.d/02-saya-slim
  apt-get install -y --reinstall libc-gconv-modules-extra >/dev/null
  iconvconfig 2>/dev/null || true
fi

apt-get autopurge -y >/dev/null
apt-get clean
apt-get check >/dev/null && echo "slim: done"
