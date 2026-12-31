#!/bin/sh
# ランチャー（アプリの最初の画面）に、よく見るサイトを並べる。押すと saya-chrome がそのサイトをタブで開く。
# setup.sh が導入のときに 1 回動かす（何度動かしても同じ。既に入っている rootfs では、ターミナルで sh /opt/saya/saya-sites.sh）。
# 隠したり名前を変えたりは、アプリのランチャーが自分の保存で上書きするので、動かし直しても消えない。
# アイコンは PNG しか読まれない（ランチャーの scanner）ので、Google のファビコン配信から一度だけ取る。取れなければアイコン無しで並ぶ
D=/usr/local/share/applications I=/usr/local/share/saya-sites
mkdir -p $D $I
while IFS='|' read -r id name url; do
  host=${url#https://}; host=${host%%/*}
  [ -s $I/$id.png ] || python3 - "$host" "$I/$id.png" <<'PY' || true
import sys, urllib.request
host, out = sys.argv[1], sys.argv[2]
data = urllib.request.urlopen(f"https://www.google.com/s2/favicons?domain={host}&sz=128", timeout=10).read()
if data.startswith(b"\x89PNG"):
    open(out, "wb").write(data)
PY
  printf '[Desktop Entry]\nType=Application\nName=%s\nExec=/opt/saya/saya-chrome %s\nIcon=%s\n' "$name" "$url" "$I/$id.png" > $D/saya-$id.desktop
done <<'SITES'
netflix|Netflix|https://www.netflix.com/browse
tver|TVer|https://tver.jp/
disneyplus|Disney+|https://www.disneyplus.com/
primevideo|Amazon Prime Video|https://www.amazon.co.jp/gp/video/storefront
hulu|Hulu|https://www.hulu.jp/
abema|ABEMA|https://abema.tv/
x|X (Twitter)|https://x.com/
facebook|Facebook|https://www.facebook.com/
instagram|Instagram|https://www.instagram.com/
tiktok|TikTok|https://www.tiktok.com/
SITES
