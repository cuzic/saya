#!/bin/sh
# アプリに同梱する Saya の部品を、tawc fork の app/src/main/assets/saya/ に作る（SayaInstallProvider が rootfs の /opt/saya に置く）。
# usage: saya-assets.sh <tawc-fork-dir> [Ruby Captions の展開済みの拡張のディレクトリ]
#   拡張は CRX に詰める。版は manifest の版の 3 桁に、そのリポジトリのコミット数を 4 桁目として足す（作り直すたびに上がり、更新として入る）。
#   鍵: ブリッジは dev/key.pem、ほかは dev/ext-keys/<manifest の name>.pem（ID を変えないため。無ければ止まる）。
#   Ruby Captions は選べる拡張（optional）。アプリは、初回の画面で選ばれたときだけ置く。
set -e
SAYA=$(cd "$(dirname "$0")/.." && pwd)
T=$(cd "$1" && pwd); RC=${2:-$HOME/src/ruby-captions/dist/extension}
OUT=$T/app/src/main/assets/saya
BH=$SAYA/bridge-host/target/aarch64-unknown-linux-musl/release/bridge-host
[ -x "$BH" ] || { echo "bridge-host（aarch64-unknown-linux-musl）が無い。README の手順で組む" >&2; exit 1; }
rm -rf "$OUT"; mkdir -p "$OUT/ext"
cp "$SAYA/android-build/setup.sh" "$SAYA/android-build/ext-sync.sh" "$SAYA/android-build/slim-rootfs.sh" \
   "$SAYA/android-build/saya-chrome" "$SAYA/android-build/saya-sites.sh" "$SAYA/android-build/forget-ext.py" "$SAYA/android-build/xdg-open" \
   "$SAYA/android-build/google-linux-signing-key.asc" "$SAYA/config/chrome-flags.conf" "$SAYA/config/dbus.conf" "$BH" "$OUT/"

ext_id() { openssl pkey -in "$1" -pubout -outform DER 2>/dev/null | sha256sum | cut -c1-32 | tr 0-9a-f a-p; }
# $1 拡張のディレクトリ, $2 鍵, $3 optional なら 1
pack() {
  [ -f "$2" ] || { echo "鍵が無い: $2" >&2; exit 1; }
  id=$(ext_id "$2"); n=$(git -C "$1" rev-list --count HEAD)
  work=$(mktemp -d)
  cp -rL "$1" "$work/ext"; cp "$2" "$work/key.pem"
  python3 - "$work/ext/manifest.json" "$n" "$id" "$3" "$OUT/ext" <<'PY'
import json, sys
p, n, id, optional, out = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == "1", sys.argv[5]
m = json.load(open(p))
m["version"] = ".".join((m["version"].split(".") + ["0", "0"])[:3] + [n])
m.pop("key", None)
json.dump(m, open(p, "w"), ensure_ascii=False, indent=2)
open(f"{out}/{id}.ver", "w").write(m["version"] + "\n")
open(f"{out}/{id}.meta", "w").write(json.dumps({"id": id, "name": m["name"], "optional": optional,
    "popup": (m.get("action") or {}).get("default_popup"),
    "options": (m.get("options_ui") or {}).get("page") or m.get("options_page")}, ensure_ascii=False) + "\n")
PY
  docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$work:/w" saya-dev \
    google-chrome --no-sandbox --pack-extension=/w/ext --pack-extension-key=/w/key.pem >/dev/null 2>&1
  [ -s "$work/ext.crx" ] || { echo "CRX を作れなかった: $1" >&2; exit 1; }
  cp "$work/ext.crx" "$OUT/ext/$id.crx"; rm -rf "$work"
  echo "$id $(cat "$OUT/ext/$id.ver")"
}
pack "$SAYA/extension" "$SAYA/dev/key.pem" 0
name=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["name"])' "$RC/manifest.json")
pack "$RC" "$SAYA/dev/ext-keys/$(echo "$name" | tr -c 'A-Za-z0-9._\n-' _).pem" 1
