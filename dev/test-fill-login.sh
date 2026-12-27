#!/bin/sh
# extension/background.js の fillLogin（Android の自動入力の値をページに入れる）を、ヘッドレスの Chrome（saya-dev）で試す
set -e
SAYA=$(cd "$(dirname "$0")/.." && pwd); D=$(mktemp -d); trap 'rm -rf "$D"' EXIT
F=$(sed -n '/^function fillLogin/,/^}/p' "$SAYA/extension/background.js")
cat > "$D/t.html" <<EOF
<!doctype html><meta charset=utf-8><body>
<form><input name=userLoginId type=text autocomplete="email"><input name=password type=password><input type=hidden name=x></form>
<form id=f2><input type=text name=search><input type=text name=user><input type=password name=pw></form>
<pre id=out></pre>
<script>
$F
const seen=[]; document.addEventListener('input',e=>seen.push(e.target.name));
const r1=fillLogin('a@example.com','s3cret');
document.forms[0].remove();
const r2=fillLogin('bob','pw2');
const f2=document.getElementById('f2');
document.getElementById('out').textContent=JSON.stringify({r1,r2,seen,user:f2.user.value,search:f2.search.value,pw:f2.pw.value});
</script>
EOF
got=$(docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$D:/w" saya-dev google-chrome --headless --no-sandbox --dump-dom file:///w/t.html 2>/dev/null | sed -n 's/.*<pre id="out">\(.*\)<\/pre>.*/\1/p')
want='{"r1":{"user":true,"pass":true},"r2":{"user":true,"pass":true},"seen":["userLoginId","password","user","pw"],"user":"bob","search":"","pw":"pw2"}'
[ "$got" = "$want" ] && echo "fill-login: ok" || { echo "fill-login: got $got" >&2; exit 1; }
