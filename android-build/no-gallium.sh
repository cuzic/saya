#!/bin/sh
# rootfs の中で動かす。Mesa の描画部品（mesa-libgallium、約 190 MB。LLVM と z3 を連れてくる）を外す。
# Saya の Chrome は GPU を使えず自前のソフトウェア描画で動き、libgbm しか読み込まない（2026-12 に実機で確認。720p30 でコマ落ちは変わらない）。
# libgbm1 が求める mesa-libgallium を、中身のない saya-no-gallium で満たす。
# shortcut: libgbm1 はこの版で止める。Chrome がもっと新しい libgbm を求めたら、そのとき saya-no-gallium の版を上げ直す。
# 元に戻す: apt-get install mesa-libgallium=<版> && apt-get purge saya-no-gallium && apt-mark unhold libgbm1
set -e
dpkg-query -W -f='${Status}' mesa-libgallium 2>/dev/null | grep -q "ok installed" || { echo "mesa-libgallium は入っていない"; exit 0; }
V=$(dpkg-query -W -f='${Version}' mesa-libgallium)
d=$(mktemp -d); mkdir -p "$d/DEBIAN" "$d/usr/share/doc/saya-no-gallium"
cat > "$d/DEBIAN/control" <<CTL
Package: saya-no-gallium
Version: 1
Architecture: all
Maintainer: Saya <saya@localhost>
Provides: mesa-libgallium (= $V)
Description: Stands in for mesa-libgallium
 Chrome in Saya draws in software and loads only libgbm, never the
 Gallium drivers. libgbm1 is held at the version this provides.
CTL
echo "libgbm1 is held at $V; to undo: apt-get install mesa-libgallium=$V && apt-get purge saya-no-gallium && apt-mark unhold libgbm1" > "$d/usr/share/doc/saya-no-gallium/README"
chmod -R u=rwX,go=rX "$d"
dpkg-deb --build "$d" /tmp/saya-no-gallium.deb >/dev/null
dpkg -i /tmp/saya-no-gallium.deb >/dev/null
apt-mark hold libgbm1 >/dev/null
DEBIAN_FRONTEND=noninteractive apt-get purge -y mesa-libgallium >/dev/null
DEBIAN_FRONTEND=noninteractive apt-get autopurge -y >/dev/null
rm -rf "$d" /tmp/saya-no-gallium.deb
apt-get check >/dev/null && echo "mesa-libgallium を外した"
