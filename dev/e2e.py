#!/usr/bin/env python3
"""Saya の結合試験。Android アプリの代役として、ブリッジ（Unix ソケット）と試験用コンポジタ testcomp（制御ソケット）を操り、
本物の Chrome の反応を確かめる。ページの中の状態は CDP（開発時だけ）で読む。
usage: e2e.py <bridge-socket> <testcomp-control-socket> <base-url>"""
import json, os, queue, socket, struct, subprocess, sys, threading, time

bridge_path, ctl_path, base = sys.argv[1:4]
here = os.path.dirname(os.path.abspath(__file__))

# --- コンポジタ（アプリの表示部分の代役）
ctl_sock = socket.socket(socket.AF_UNIX); ctl_sock.connect(ctl_path); ctl_file = ctl_sock.makefile()
def ctl(*cmds):
    out = []
    for c in cmds:
        ctl_sock.sendall((c + '\n').encode()); r = ctl_file.readline().strip()
        assert not r.startswith('error'), f'{c}: {r}'
        out.append(r)
    return out[-1]
def requests(): return [r for r in ctl('requests').split(',') if r]

# --- ページの中を読む（CDP）
def page(expr, match='touch.html'):
    r = subprocess.run(['node', f'{here}/cdp.mjs', 'eval', expr], env={**os.environ, 'URLMATCH': match},
                       capture_output=True, text=True, timeout=20, check=True).stdout.strip()
    return json.loads(r) if r[:1] in '[{' else r
def until(f, what, timeout=5):
    end = time.time() + timeout
    while True:
        v = f()
        if v: return v
        if time.time() > end: raise AssertionError(f'timeout: {what} (last={v!r})')
        time.sleep(0.2)
def log(): return page('JSON.stringify(L.splice(0))')

# --- ブリッジ
if os.path.exists(bridge_path): os.unlink(bridge_path)
srv = socket.socket(socket.AF_UNIX); srv.bind(bridge_path); os.chmod(bridge_path, 0o666); srv.listen(1); srv.settimeout(30)
t0 = time.time(); c, _ = srv.accept(); print(f'bridge connected after {time.time()-t0:.1f}s', flush=True)
def recv_exact(n):
    b = b''
    while len(b) < n:
        x = c.recv(n - len(b))
        if not x: raise EOFError
        b += x
    return b
replies, events, calls = {}, queue.Queue(), queue.Queue()
def send(m):
    b = json.dumps(m).encode(); c.sendall(struct.pack('<I', len(b)) + b)
def reader():
    while True:
        m = json.loads(recv_exact(struct.unpack('<I', recv_exact(4))[0]))
        if 'event' in m: events.put(m)
        elif 'call' in m: calls.put(m); send({'call': m['call'], 'ok': True, 'result': True})  # 拡張からアプリへの問い合わせ
        else: replies[m['id']].put(m)
threading.Thread(target=reader, daemon=True).start()
n = 0
def call(op, **args):
    global n; n += 1; q = replies[n] = queue.Queue()
    t = time.perf_counter(); send({'id': n, 'op': op, 'args': args})
    m = q.get(timeout=10); del replies[n]
    print(f'  {op:20} {(time.perf_counter()-t)*1000:6.1f} ms  {json.dumps(m, ensure_ascii=False)[:100]}', flush=True)
    return m
def ok(m):
    assert m['ok'], m
    return m['result']
def wait_event(pred, what, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        try: m = events.get(timeout=end - time.time())
        except queue.Empty: break
        if pred(m): return m
    raise AssertionError(f'no event: {what}')
loaded = lambda frag: (lambda m: m['event'] == 'tab.updated' and frag in m['tab']['url'])
def step(name): print(f'- {name}', flush=True)

W, H, BAR = 412, 892, 72          # 縦持ちの表示領域（論理ピクセル）と、ネイティブのバーの高さ
ctl('scale 2.625', f'size {W} {H - BAR}')
assert requests() == ['fullscreen'], 'kiosk の起動時の全画面要求だけが来る'

step('大きさと倍率はコンポジタに従う')
until(lambda: page('JSON.stringify([innerWidth,innerHeight,devicePixelRatio])') == [W, H - BAR, 2.625], 'size')
assert page('JSON.stringify(["ontouchstart" in window, matchMedia("(pointer:coarse)").matches, innerWidth-document.documentElement.clientWidth])') == [True, True, 0]
ctl(f'size {H - BAR} {W}'); until(lambda: page('JSON.stringify([innerWidth,innerHeight])') == [H - BAR, W], 'rotate')
ctl(f'size {W} {H - BAR}'); until(lambda: page('innerWidth') == str(W), 'rotate back')

step('タップ・スワイプ・長押し')
log(); ctl('tap 100 50'); until(lambda: 'click:touch:b' in log(), 'tap → click')
ctl('down 0 200 700', 'move 0 200 600', 'move 0 200 500', 'move 0 200 400', 'move 0 200 300', 'up 0')
until(lambda: float(page('scrollY')) > 100, 'swipe → scroll'); page('scrollTo(0,0),1')
log(); ctl('down 0 150 400'); time.sleep(1.2); ctl('up 0')
until(lambda: any(s.startswith('contextmenu:touch') for s in log()), 'long press → contextmenu')
ctl('key 1')  # 開いたメニューを閉じる

step('日本語入力（text-input-v3）')
ctl('tap 100 130'); until(lambda: 'ime_on' in requests(), 'ime on')
ctl('preedit にほん', 'preedit 日本', 'commit 日本語')
until(lambda: page('i.value') == '日本語', 'commit')
ctl('tap 300 600'); until(lambda: 'ime_off' in requests(), 'ime off')

step('キーボードで縮んでも入力中の欄が見える')
ctl(f'size {W} {H}'); until(lambda: page('innerHeight') == str(H), 'full height')
ctl('tap 100 810'); until(lambda: page('document.activeElement.id') == 'j', 'focus j')
ctl(f'size {W} 500')
until(lambda: page('j.getBoundingClientRect().bottom <= innerHeight + 1 && innerHeight == 500') == 'true', 'scroll into view')
ctl(f'size {W} {H - BAR}', 'tap 300 300'); page('scrollTo(0,0),1')

step('ページの全画面 → 没入 → 戻る操作で解除')
ctl('tap 250 50')
assert wait_event(lambda m: m['event'] == 'page.fullscreen', 'fs on')['value'] is True
ctl(f'size {W} {H}')  # アプリはバーを隠し、表示領域を画面全体にする
until(lambda: page('JSON.stringify([innerHeight,!!document.fullscreenElement])') == [H, True], 'immersive')
ctl(f'size {H} {W}'); until(lambda: page('JSON.stringify([innerWidth,!!document.fullscreenElement])') == [H, True], 'immersive rotate')
assert ok(call('page.exitFullscreen')) is True
assert wait_event(lambda m: m['event'] == 'page.fullscreen', 'fs off')['value'] is False
ctl(f'size {W} {H - BAR}'); until(lambda: page('JSON.stringify([innerWidth,innerHeight])') == [W, H - BAR], 'bars back')
assert ok(call('page.exitFullscreen')) is False

step('タブとページ移動')
assert isinstance(ok(call('tabs.list')), list)
tid = ok(call('tabs.create', url=f'{base}/v.html')); wait_event(loaded('v.html'), 'v.html')
# 操作されていない履歴は戻るときに飛ばされる（Chrome の履歴介入）ので、一度タップしておく
until(lambda: (ctl('tap 300 400'), page('navigator.userActivation.hasBeenActive', 'v.html'))[1] == 'true', 'user activation')
ok(call('page.open', url=f'{base}/fs.html')); wait_event(loaded('fs.html'), 'fs.html')
ok(call('page.back')); wait_event(loaded('v.html'), 'back')
ok(call('page.forward')); wait_event(loaded('fs.html'), 'forward')
m = call('no.such.op'); assert not m['ok'] and 'unknown op' in m['error'], m

step('PC 向けの固定幅のページを縮めて見せる')
ok(call('page.open', url=f'{base}/wide.html')); wait_event(loaded('wide.html'), 'wide.html')
assert ok(call('page.zoom', value=W / 980)) == W / 980
until(lambda: abs(int(page('innerWidth', 'wide.html')) - 980) <= 2, 'zoomed out')
assert ok(call('page.zoom', value=1)) == 1
ok(call('tabs.close', id=tid)); wait_event(lambda m: m['event'] == 'tab.removed' and m['tabId'] == tid, 'tab removed')

step('ピンチで拡大')
ctl('down 0 200 400', 'down 1 220 420', 'move 0 150 350', 'move 1 270 470', 'move 0 100 300', 'move 1 320 520', 'up 0', 'up 1')
until(lambda: float(page('visualViewport.scale')) > 1.5, 'pinch zoom')

step('「⋮」のメニュー（拡張のタブ）')
active = lambda: next(t for t in ok(call('tabs.list')) if t['active'])
start = active()
assert ok(call('menu.show', cast=False, zoom=True)) is True
until(lambda: any('menu.html' in t['url'] for t in ok(call('tabs.list'))), 'menu.html')
time.sleep(1.5)  # 読み込みと最初の描画（メニューのタブの出来事はアプリに来ない）
# 強制導入した拡張のページは CDP から見えないので、本物のタップで押す（見出し 37 px、行 53 px。タブは 1 つ）
# タブ（1 つと「新しいタブ」）、このページ 5、テレビに映す 1（キャストしていない）、ファイル 2、その他の 4 番目が「ターミナル」
ctl(f'tap 100 {37 + 53 * 2 + 37 + 53 * 5 + 37 + 53 + 37 + 53 * 2 + 37 + 53 * 3 + 26}')
m = calls.get(timeout=5); assert m['op'] == 'menu.run' and m['args'] == {'item': 'terminal', 'url': start['url'], 'title': start['title']}, m
tabs = ok(call('tabs.list'))
assert not any('menu.html' in t['url'] for t in tabs) and active()['id'] == start['id'], tabs
assert ok(call('menu.show')) is True; until(lambda: any('menu.html' in t['url'] for t in ok(call('tabs.list'))), 'menu again')
assert ok(call('menu.show')) is False, 'もう一度押すと閉じる'
until(lambda: not any('menu.html' in t['url'] for t in ok(call('tabs.list'))), 'menu closed')

bad = [r for r in requests() if r not in ('ime_on', 'ime_off')]
assert not bad, f'Chrome がコンポジタに要求した: {bad}'
print('PASS')
