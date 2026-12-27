#!/bin/sh
# Chrome 拡張を rootfs の Chrome に入れる（sideload）。tawc fork の中で（cwd は fork）動かす。
#   saya-ext.sh add <展開済みの拡張のディレクトリ>...   CRX に詰めて入れる。入れ直すと更新になる
#   saya-ext.sh rm <拡張 ID>...
#   saya-ext.sh ls
# Chrome 159 は --load-extension を受け付けないので、ブリッジと同じく、rootfs の HTTP が配る CRX を
# ポリシーで強制導入する。/srv/www/ext/<ID>.crx と <ID>.ver を置き、updates.xml とポリシーを作り直す。
# 鍵は dev/ext-keys/<manifest の name>.pem（無ければ作る）。鍵が同じなら ID も変わらない。
# 拡張の名前を変えるときは、前の名前の .pem を新しい名前に写す（さもないと ID が変わり、保存した設定も引き継げない）。
# 版は manifest の版に 4 桁目（詰めるたびに増える）を足したもの。版を上げなくても更新として入る。
# Chrome は強制導入の拡張の更新をすぐには取りに来ないので、更新のときは Chrome を起動し直して入れ直させる
# （forget-ext.py。chrome.storage は残る）。新しく入れる拡張は、ポリシーを書いた時点で数秒で入る。
# adb の接続先などは rootfs-setup.sh と同じく環境変数で決める。
set -e
SAYA=$(cd "$(dirname "$0")/.." && pwd)
R() { TAWC_OP_TITLE= scripts/rootfs-run.sh "$@"; }
PORT='$(cat /etc/saya/port 2>/dev/null || echo 8766)'  # rootfs の中で展開する（ext-sync.sh が決めたポート）
# ext の中身から updates.xml とポリシーを作り直す。Chrome はポリシーのディレクトリを見張っていて、変わると読み直す
SYNC='cd /srv/www/ext && {
  echo "<?xml version=\"1.0\" encoding=\"UTF-8\"?><gupdate xmlns=\"http://www.google.com/update2/response\" protocol=\"2.0\">"
  for v in *.ver; do [ -e "$v" ] || continue; id=${v%.ver}
    echo "<app appid=\"$id\"><updatecheck codebase=\"http://127.0.0.1:'$PORT'/ext/$id.crx\" version=\"$(cat $v)\"/></app>"; done
  echo "</gupdate>"; } > /srv/www/updates.xml.new && mv /srv/www/updates.xml.new /srv/www/updates.xml
  list=$(for v in *.ver; do [ -e "$v" ] && printf "\"%s;http://127.0.0.1:'$PORT'/updates.xml\"," "${v%.ver}"; done)
  # Saya のバーの「拡張」一覧が読む（ブリッジの ext.list）
  { printf "["; ls *.meta >/dev/null 2>&1 && cat *.meta | paste -sd, | tr -d "\n"; echo "]"; } > index.json
  rm -f /etc/opt/chrome/policies/managed/bridge.json
  echo "{\"ExtensionInstallForcelist\":[${list%,}]}" > /etc/opt/chrome/policies/managed/saya.json'

# 拡張 ID = 公開鍵 DER の SHA-256 先頭 32 桁を 0-f → a-p に置き換えたもの
ext_id() { openssl pkey -in "$1" -pubout -outform DER 2>/dev/null | sha256sum | cut -c1-32 | tr 0-9a-f a-p; }

add() {
  src=$(cd "$1" && pwd)
  name=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["name"])' "$src/manifest.json")
  key="$SAYA/dev/ext-keys/$(echo "$name" | tr -c 'A-Za-z0-9._\n-' _).pem"
  [ "$src" != "$SAYA/extension" ] || key="$SAYA/dev/key.pem"  # ブリッジは ID を変えない
  [ -f "$key" ] || { mkdir -p "$(dirname "$key")"; openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$key" 2>/dev/null; }
  id=$(ext_id "$key")
  prev=$(R "cat /srv/www/ext/$id.ver 2>/dev/null" || true)
  n=$(echo "$prev" | awk -F. 'NF==4 {print $4}')
  work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
  cp -r "$src" "$work/ext"; cp "$key" "$work/key.pem"
  ver=$(python3 - "$work/ext/manifest.json" "${n:-0}" <<'EOF'
import json, sys
p, n = sys.argv[1], int(sys.argv[2]) + 1
m = json.load(open(p))
parts = (m["version"].split(".") + ["0", "0"])[:3]
m["version"] = ".".join(parts + [str(n)])
m.pop("key", None)  # 鍵は --pack-extension-key で渡す
json.dump(m, open(p, "w"), ensure_ascii=False, indent=2)
print(m["version"])
EOF
)
  meta=$(python3 - "$work/ext/manifest.json" "$id" <<'EOF'
import json, sys
m = json.load(open(sys.argv[1]))
print(json.dumps({"id": sys.argv[2], "name": m["name"],
                  "popup": (m.get("action") or {}).get("default_popup"),
                  "options": (m.get("options_ui") or {}).get("page") or m.get("options_page")}, ensure_ascii=False))
EOF
)
  docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$work:/w" saya-dev \
    google-chrome --no-sandbox --pack-extension=/w/ext --pack-extension-key=/w/key.pem >/dev/null 2>&1
  [ -s "$work/ext.crx" ] || { echo "CRX を作れなかった: $src" >&2; exit 1; }
  R "mkdir -p /srv/www/ext && cat > /srv/www/ext/$id.crx.new && mv /srv/www/ext/$id.crx.new /srv/www/ext/$id.crx && echo $ver > /srv/www/ext/$id.ver" < "$work/ext.crx"
  printf '%s\n' "$meta" | R "cat > /srv/www/ext/$id.meta"
  rm -rf "$work"; trap - EXIT
  echo "$id $ver $name"
  [ -z "$prev" ] || updated="$updated $id"
}

# 入れ直した拡張を、動いている Chrome に入れ直させる。同じ引数で起動し直す。
# shortcut: kiosk の Chrome はセッションを書かず（--restore-last-session も RestoreOnStartup も効かない）、新しいタブで戻る
reload() {
  R "cat > /opt/saya/forget-ext.py" < "$SAYA/android-build/forget-ext.py"
  R 'p=$(pgrep -o -x chrome) || { echo "Chrome が動いていない。次の起動では古い版のまま（forget-ext.py を使う）"; exit 0; }
    set --; prof=
    for a in $(tr "\0" "\n" < /proc/$p/cmdline); do
      case "$a" in --user-data-dir=*) prof=${a#*=};; --restore-last-session|--remote-debugging-port=*) continue;; esac
      case "$a" in -*|/*) set -- "$@" "$a";; esac  # ページの URL は落とす
    done
    pkill -x chrome; while pgrep -x chrome >/dev/null; do sleep 0.2; done
    python3 /opt/saya/forget-ext.py "${prof:-$HOME/.config/google-chrome}"'"$updated"'
    setsid nohup "$@" >>/tmp/chrome.log 2>&1 </dev/null & echo "Chrome を起動し直した"'
}

case "$1" in
  add) shift; updated=; for d; do add "$d"; done; R "$SYNC"; [ -z "$updated" ] || reload ;;
  rm) shift; for id; do R "rm -f /srv/www/ext/$id.crx /srv/www/ext/$id.ver /srv/www/ext/$id.meta"; done; R "$SYNC" ;;
  sync) R "$SYNC" ;;
  ls) R 'cd /srv/www/ext 2>/dev/null && for v in *.ver; do [ -e "$v" ] && echo "${v%.ver} $(cat $v)"; done; true' ;;
  *) sed -n '2,5p' "$0" >&2; exit 2 ;;
esac
