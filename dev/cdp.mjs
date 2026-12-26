// usage: node cdp.mjs <cmd> [arg]   cmd: eval <js> | gesture <js> | bounds | setbounds <json> | url <url>
// ブラウザ全体の WebSocket に繋ぎ、最初のページに対して操作する
const port = process.env.CDP_PORT || 9230;
const [cmd, arg] = process.argv.slice(2);
const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const ws = new WebSocket(v.webSocketDebuggerUrl);
let n = 0; const pend = {};
const send = (method, params = {}, sessionId) => new Promise(r => { const id = ++n; pend[id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
ws.onmessage = e => { const m = JSON.parse(e.data); if (pend[m.id]) pend[m.id](m); };
await new Promise(r => ws.onopen = r);
const t = (await send('Target.getTargets')).result.targetInfos.find(t => t.type === 'page' && t.url.includes(process.env.URLMATCH || ''));
const { sessionId } = (await send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).result;
const ev = async (expression, userGesture = false) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture }, sessionId); return r.result.result?.value ?? JSON.stringify(r.result.exceptionDetails?.exception?.description || r.result); };
const win = (await send('Browser.getWindowForTarget', { targetId: t.targetId })).result;
let out;
if (process.env.FOCUS) await send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId);
if (cmd === 'click') { const [x, y] = arg.split(',').map(Number); for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, sessionId); out = 'clicked'; }
if (cmd === 'eval') out = await ev(arg);
else if (cmd === 'gesture') out = await ev(arg, true);
else if (cmd === 'bounds') out = JSON.stringify({ win: win.bounds, page: JSON.parse(await ev('JSON.stringify({iw:innerWidth,ih:innerHeight,sw:screen.width,sh:screen.height,fs:!!document.fullscreenElement})')) });
else if (cmd === 'setbounds') out = JSON.stringify(await send('Browser.setWindowBounds', { windowId: win.windowId, bounds: JSON.parse(arg) }));
else if (cmd === 'url') out = JSON.stringify(await send('Page.navigate', { url: arg }, sessionId));
if (cmd === 'fsround') { out = await ev('document.documentElement.requestFullscreen().then(()=>"ok",e=>"ERR "+e.message)', true); console.log('request:', out); await new Promise(r => setTimeout(r, 1500)); console.log('during:', JSON.stringify((await send('Browser.getWindowBounds', { windowId: win.windowId })).result.bounds), await ev('JSON.stringify({iw:innerWidth,ih:innerHeight,fs:!!document.fullscreenElement})')); if (process.env.HOLD) await new Promise(r => setTimeout(r, +process.env.HOLD)); out = 'exit: ' + await ev('document.exitFullscreen().then(()=>"ok",e=>"ERR "+e.message)'); await new Promise(r => setTimeout(r, 1500)); out += ' after: ' + JSON.stringify((await send('Browser.getWindowBounds', { windowId: win.windowId })).result.bounds); }
console.log(out);
process.exit(0);
