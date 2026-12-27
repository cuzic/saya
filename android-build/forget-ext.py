# Chrome を止めた状態で、プロファイルから拡張の導入記録と中身だけを消す（chrome.storage の領域は残す）。
# 強制導入の拡張は次の起動ですぐ入れ直され、そのとき updates.xml の最新版になる。
# Chrome は強制導入の拡張の更新を数時間おきにしか確かめず、起動しても確かめないため、
# saya-ext.sh が更新を入れたときに使う。usage: forget-ext.py <user-data-dir> <拡張 ID>...
import json, shutil, sys

prof, exts = sys.argv[1], sys.argv[2:]
for name in ("Preferences", "Secure Preferences"):
    p = f"{prof}/Default/{name}"
    try:
        d = json.load(open(p))
    except FileNotFoundError:
        continue
    for ext in exts:
        d.get("extensions", {}).get("settings", {}).pop(ext, None)
        d.get("protection", {}).get("macs", {}).get("extensions", {}).get("settings", {}).pop(ext, None)
    json.dump(d, open(p, "w"), separators=(",", ":"))
for ext in exts:
    shutil.rmtree(f"{prof}/Default/Extensions/{ext}", ignore_errors=True)
# Chrome keeps the old service worker registration (and runs the old background script) when the
# extension comes back. It lives in one database with every site's, so all go; sites register again on their next visit.
shutil.rmtree(f"{prof}/Default/Service Worker", ignore_errors=True)
