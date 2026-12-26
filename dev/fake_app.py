#!/usr/bin/env python3
"""Android アプリの代役。ソケットで bridge-host を待ち、命令を送って結果と出来事を検査する。
usage: fake_app.py <socket> <base-url>   （ページ操作のクリックは CDP 経由で cdp.mjs に頼む）"""
import json, os, queue, socket, struct, subprocess, sys, threading, time

sock_path, base = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))
if os.path.exists(sock_path): os.unlink(sock_path)
srv = socket.socket(socket.AF_UNIX); srv.bind(sock_path); os.chmod(sock_path, 0o666); srv.listen(1)
srv.settimeout(30)
t0 = time.time(); c, _ = srv.accept(); print(f'connected after {time.time()-t0:.1f}s', flush=True)

def recv_exact(n):
    b = b''
    while len(b) < n:
        x = c.recv(n - len(b))
        if not x: raise EOFError
        b += x
    return b

replies, events = {}, queue.Queue()
def reader():
    while True:
        m = json.loads(recv_exact(struct.unpack('<I', recv_exact(4))[0]))
        if 'event' in m: events.put(m)
        else: replies[m['id']].put(m)
threading.Thread(target=reader, daemon=True).start()

n = 0
def call(op, **args):
    global n; n += 1; q = replies[n] = queue.Queue()
    b = json.dumps({'id': n, 'op': op, 'args': args}).encode()
    t = time.perf_counter(); c.sendall(struct.pack('<I', len(b)) + b)
    m = q.get(timeout=10); del replies[n]
    print(f'{op:20} {(time.perf_counter()-t)*1000:6.1f} ms  {json.dumps(m, ensure_ascii=False)[:120]}', flush=True)
    return m

def wait_event(pred, what, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        try: m = events.get(timeout=end - time.time())
        except queue.Empty: break
        if pred(m): print(f'EVENT {json.dumps(m, ensure_ascii=False)[:120]}', flush=True); return m
    raise AssertionError(f'no event: {what}')

def ok(m):
    assert m['ok'], m
    return m['result']

def cdp(page, *a):
    return subprocess.run(['node', f'{here}/cdp.mjs', *a], env={**os.environ, 'URLMATCH': page},
                          capture_output=True, text=True, timeout=20, check=True).stdout.strip()

loaded = lambda frag: (lambda m: m['event'] == 'tab.updated' and frag in m['tab']['url'])

assert isinstance(ok(call('tabs.list')), list)
tid = ok(call('tabs.create', url=f'{base}/v.html'))
wait_event(loaded('v.html'), 'v.html loaded')
assert ok(call('video.rate', value=1.5)) == [1.5]
# 操作されていない履歴は戻るときに飛ばされる（Chrome の履歴介入）ので、一度クリックしておく
cdp('v.html', 'click', '300,300')
ok(call('page.open', url=f'{base}/fs.html')); wait_event(loaded('fs.html'), 'fs.html loaded')
ok(call('page.back')); wait_event(loaded('v.html'), 'back to v.html')
ok(call('page.forward')); wait_event(loaded('fs.html'), 'forward to fs.html')
m = call('no.such.op'); assert not m['ok'] and 'unknown op' in m['error'], m

ok(call('tabs.close', id=tid)); wait_event(lambda m: m['event'] == 'tab.removed' and m['tabId'] == tid, 'tab removed')

# 最初のタブ（fs.html）に戻ったところで、ページの全画面ボタン → 没入の知らせ → 戻る操作で解除
print('click:', cdp('fs.html', 'click', '100,50'))
wait_event(lambda m: m['event'] == 'page.fullscreen' and m['value'] is True, 'fullscreen on')
assert ok(call('page.exitFullscreen')) is True
wait_event(lambda m: m['event'] == 'page.fullscreen' and m['value'] is False, 'fullscreen off')
assert ok(call('page.exitFullscreen')) is False

print('PASS')
