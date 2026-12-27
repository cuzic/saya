// 入ったら Saya Bridge に問い合わせ、答えを http://127.0.0.1:8766/log?... へ送る（http.server のログで読む）
const BRIDGE = 'oogkekedolpdokkkpfhihcdgokpkcjbg';
const ask = (op, args) => chrome.runtime.sendMessage(BRIDGE, { op, args }).catch(e => ({ ok: false, error: String(e) }));
const log = (step, r) => fetch('http://127.0.0.1:8766/log?' + new URLSearchParams({ step, r: JSON.stringify(r) })).catch(() => {});
async function probe() {
  await log('hello', await ask('saya.hello'));
  const b = await ask('display.brightness');
  await log('brightness.get', b);
  await log('brightness.set', await ask('display.brightness', { value: 0.3 }));
  await new Promise(r => setTimeout(r, 1500));
  if (b.ok) await log('brightness.restore', await ask('display.brightness', { value: b.result }));
  const v = await ask('audio.volume');
  await log('volume.get', v);
  if (v.ok) await log('volume.same', await ask('audio.volume', { value: v.result }));
  await log('bad', await ask('audio.volume', { value: 2 }));
  await log('unknown', await ask('nope'));
}
chrome.runtime.onInstalled.addListener(() => setTimeout(probe, 3000)); // ブリッジが Saya につながるのを待つ
