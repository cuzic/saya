#!/usr/bin/env python3
"""CDP でページの式を評価する（Node の無い環境向け。dev/cdp.mjs の eval だけ）。
usage: CDP_PORT=9222 URLMATCH=touch.html cdp.py <js-expression>"""
import json, os, sys, urllib.request
import websocket  # python3-websocket

port = os.environ.get('CDP_PORT', '9222')
tabs = json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/json/list'))
t = next(t for t in tabs if t['type'] == 'page' and os.environ.get('URLMATCH', '') in t['url'])
ws = websocket.create_connection(t['webSocketDebuggerUrl'], suppress_origin=True)
ws.send(json.dumps({'id': 1, 'method': 'Runtime.evaluate', 'params': {'expression': sys.argv[1], 'returnByValue': True, 'awaitPromise': True}}))
while True:
    m = json.loads(ws.recv())
    if m.get('id') == 1: break
r = m['result']['result']
print(r.get('value') if 'value' in r else json.dumps(m['result']))
