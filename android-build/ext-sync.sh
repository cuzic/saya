#!/bin/sh
# rootfs の中で動かす。アプリが /opt/saya/ext に置いた拡張（<ID>.crx、.ver、.meta）を /srv/www/ext に写し、
# updates.xml、拡張の一覧（index.json、Saya のバーの「拡張…」が読む）、強制導入のポリシーを作り直す。
# /srv/www/ext にだけある拡張（saya-ext.sh add で入れた開発中のもの）も一覧に含める。
# 版が変わった拡張は、Chrome が止まっていればプロファイルから忘れさせ、次の起動で入れ直させる
# （Chrome は強制導入の拡張の更新を何時間も取りに来ない。chrome.storage は残る）。saya-chrome が起動のたびに呼ぶ。
set -e
S=/opt/saya; W=/srv/www/ext; PROF=/root/.config/google-chrome
# 配る HTTP のポート。アプリ（rootfs）ごとに決めて覚える。ループバックは端末の全アプリで共有なので、
# 決め打ちにすると、別の Saya（開発版など）のサーバーから古い拡張を取ってきてしまう
[ -s /etc/saya/port ] || { mkdir -p /etc/saya; echo $((20000 + $(od -An -N2 -tu2 /dev/urandom) % 40000)) > /etc/saya/port; }
PORT=$(cat /etc/saya/port)
mkdir -p $W /etc/opt/chrome/policies/managed
changed=
for crx in $S/ext/*.crx; do
  [ -e "$crx" ] || continue
  id=$(basename "$crx" .crx)
  cmp -s "$S/ext/$id.ver" "$W/$id.ver" && continue
  if [ -e "$W/$id.ver" ]; then
    pgrep -x chrome >/dev/null && continue  # 動いている Chrome には入れ直させられない。次の起動で
    changed="$changed $id"
  fi
  cp "$crx" "$W/$id.crx.new" && mv "$W/$id.crx.new" "$W/$id.crx"
  cp "$S/ext/$id.meta" "$W/$id.meta"
  cp "$S/ext/$id.ver" "$W/$id.ver"
done
cd $W
{
  echo '<?xml version="1.0" encoding="UTF-8"?><gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">'
  for v in *.ver; do [ -e "$v" ] || continue; id=${v%.ver}
    echo "<app appid=\"$id\"><updatecheck codebase=\"http://127.0.0.1:$PORT/ext/$id.crx\" version=\"$(cat "$v")\"/></app>"; done
  echo '</gupdate>'
} > /srv/www/updates.xml.new && mv /srv/www/updates.xml.new /srv/www/updates.xml
{ printf '['; ls *.meta >/dev/null 2>&1 && cat *.meta | paste -sd, | tr -d '\n'; echo ']'; } > index.json
list=$(for v in *.ver; do [ -e "$v" ] && printf '"%s;http://127.0.0.1:%s/updates.xml",' "${v%.ver}" "$PORT"; done)
# Chrome はポリシーのディレクトリを見張っていて、変わると読み直す（新しい拡張は数秒で入る）
# ExtensionSettings: ブリッジのタブ（tabs.create）が file:// を開けるように（他のアプリから共有されたファイル）
# 3rdparty はブリッジ（oogk…）に一覧の URL を渡す（chrome.storage.managed）
echo "{\"ExtensionInstallForcelist\":[${list%,}],\"ExtensionSettings\":{\"oogkekedolpdokkkpfhihcdgokpkcjbg\":{\"file_url_navigation_allowed\":true}},\"3rdparty\":{\"extensions\":{\"oogkekedolpdokkkpfhihcdgokpkcjbg\":{\"index\":\"http://127.0.0.1:$PORT/ext/index.json\"}}}}" > /etc/opt/chrome/policies/managed/saya.json
# 起動したときに開くページ（持ち主の依頼で Netflix）。recommended なので、ほかのポリシーで上書きできる
mkdir -p /etc/opt/chrome/policies/recommended
echo '{"RestoreOnStartup":4,"RestoreOnStartupURLs":["https://www.netflix.com/"],"HomepageLocation":"https://www.netflix.com/"}' > /etc/opt/chrome/policies/recommended/saya.json
if [ -n "$changed" ] && [ -d "$PROF" ] && ! pgrep -x chrome >/dev/null; then
  python3 $S/forget-ext.py "$PROF" $changed
fi
