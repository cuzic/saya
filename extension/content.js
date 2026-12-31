// ページの全画面の出入りをブリッジへ知らせる（kiosk では窓の状態が変わらないため）
document.addEventListener('fullscreenchange', () => chrome.runtime.sendMessage({ fs: !!document.fullscreenElement }), true);

// ソフトキーボードで表示領域が縮んだら、入力中の欄を見える位置へ動かす（デスクトップ版 Chrome はしない）
addEventListener('resize', () => {
  const e = document.activeElement;
  if (e && (e.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName))) e.scrollIntoView({ block: 'nearest' });
});

// 入力欄の inputmode と enterkeyhint をアプリへ（Linux 版 Chrome は Wayland で伝えないので、数字の欄でも文字のキーボードになる）
// 外れたときは少し待つ: ワンタイムコードの枠を次へ移るたびにキーボードが文字へ戻らないように
let hintOff;
document.addEventListener('focusin', e => {
  clearTimeout(hintOff);
  const el = e.composedPath()[0];
  const field = el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
  chrome.runtime.sendMessage({ inputHint: field ? { mode: el.inputMode || '', enter: el.enterKeyHint || '' } : null });
}, true);
document.addEventListener('focusout', () => {
  hintOff = setTimeout(() => chrome.runtime.sendMessage({ inputHint: null }), 100);
}, true);

// share.js（MAIN world）からの共有。ユーザーの操作の直後に限る（ページが自分で事件を投げても通らない）
document.addEventListener('saya-share', async e => {
  const { id, data } = JSON.parse(e.detail);
  const reply = r => document.dispatchEvent(new CustomEvent(id, { detail: JSON.stringify(r) }));
  if (!navigator.userActivation.isActive || !await shareAllowed()) return reply({ ok: false, name: 'NotAllowedError', error: 'share is not allowed here' });
  chrome.runtime.sendMessage({ share: data }, r => reply(r?.ok && r.chosen ? { ok: true }
    : { ok: false, name: 'AbortError', error: r?.ok ? 'share canceled' : r?.error ?? chrome.runtime.lastError?.message ?? 'no answer' }));
});
// 別 origin の祖先がいれば、親の iframe の allow 属性に web-share があるときだけ（Chrome の permission policy と同じ。
// Linux 版 Chrome は web-share を知らないので、親のフレームの content.js に postMessage で聞く。
// Chrome 159 の content script には runtime.getFrameId が無く、親は送り主の窓で自分の iframe を探す）
// shortcut: asks only the direct parent, not every ancestor; ask up the chain if nested ads abuse it
const shareAllowed = () => [...location.ancestorOrigins].every(o => o === location.origin) ? true : new Promise(res => {
  const nonce = crypto.randomUUID();
  const on = e => {
    if (e.source !== parent || e.data?.sayaShareOk?.nonce !== nonce) return;
    removeEventListener('message', on); res(e.data.sayaShareOk.ok === true);
  };
  addEventListener('message', on);
  setTimeout(() => { removeEventListener('message', on); res(false); }, 1000);
  parent.postMessage({ sayaShareAsk: nonce }, location.ancestorOrigins[0]);
});
addEventListener('message', e => {
  const nonce = e.data?.sayaShareAsk;
  const f = typeof nonce === 'string' && [...document.querySelectorAll('iframe')].find(f => f.contentWindow === e.source);
  if (!f) return;
  const d = f.allow.split(';').map(x => x.trim().split(/\s+/)).find(([name]) => name === 'web-share');
  const ok = !!d && (d.length === 1 || d.includes("'src'") || d.includes('*') || d.includes(e.origin));
  e.source.postMessage({ sayaShareOk: { nonce, ok } }, e.origin);
});

// geo.js（MAIN world）からの位置の問い合わせ。許可は Chrome 本来の geolocation で確かめる（プロンプト・サイトの設定・iframe の permission policy。
// こちらは isolated world なので geo.js の上書きを通らない）。許されたら位置はアプリ（Android）から
const geoReply = (id, r) => document.dispatchEvent(new CustomEvent(id, { detail: JSON.stringify(r) }));
const geoAllowed = () => new Promise(res => navigator.geolocation.getCurrentPosition(() => res(true), err => res(err.code !== 1), { maximumAge: Infinity, timeout: 10000 }));
const geoAsk = async (id, m) => {
  if (!await geoAllowed()) return geoReply(id, { ok: false, denied: true, error: 'permission denied' });
  chrome.runtime.sendMessage(m, r => {
    if (!(r?.ok && m.geoWatch)) geoReply(id, r ?? { ok: false, error: 'no answer' }); // 購読の成功は位置が届くことで分かる
  });
};
document.addEventListener('saya-geo', e => {
  const { id, exact, maxAge } = JSON.parse(e.detail);
  geoAsk(id, { geo: { exact, maxAge } });
});
// watchPosition: 許されたら background.js が購読し、Android の位置の更新を geoPos で流してくる
document.addEventListener('saya-geo-watch', e => {
  const { id, exact } = JSON.parse(e.detail);
  geoAsk(id, { geoWatch: { id, exact } });
});
document.addEventListener('saya-geo-clear', e => chrome.runtime.sendMessage({ geoClear: e.detail }));
chrome.runtime.onMessage.addListener(m => { if (m.geoPos) geoReply(m.geoPos.id, { ok: true, result: m.geoPos.result }); });

// nfc.js（MAIN world）からの Web NFC。読み取りの開始と書き込みは、サイトごとに初回だけたずねる（ユーザーの操作の直後に限る。Chrome と同じ）。
// 答えは許したことを chrome.storage.local に覚える
const nfcReply = (id, r) => document.dispatchEvent(new CustomEvent(id, { detail: JSON.stringify(r) }));
const nfcAllowed = async () => {
  const key = `nfc ${location.origin}`;
  if ((await chrome.storage.local.get(key))[key]) return true;
  if (!navigator.userActivation.isActive) return false;
  const ok = confirm(`${location.host} が NFC のタグを読み書きしようとしています。許可しますか？`);
  if (ok) await chrome.storage.local.set({ [key]: true });
  return ok;
};
let nfcScanning = false;
document.addEventListener('saya-nfc', async e => {
  const { id, op, ...args } = JSON.parse(e.detail);
  if ((op === 'push' || op === 'scan' && args.on) && !await nfcAllowed()) {
    return nfcReply(id, { ok: false, name: 'NotAllowedError', error: 'NFC permission request denied.' });
  }
  if (op === 'scan') nfcScanning = args.on;
  chrome.runtime.sendMessage({ nfc: { op, ...args } }, r => nfcReply(id, r ?? { ok: false, error: chrome.runtime.lastError?.message ?? 'no answer' }));
});
addEventListener('pagehide', () => { if (nfcScanning) chrome.runtime.sendMessage({ nfc: { op: 'scan', on: false } }); });
chrome.runtime.onMessage.addListener(m => { if (m.nfcReading) document.dispatchEvent(new CustomEvent('saya-nfc-reading', { detail: JSON.stringify(m.nfcReading) })); });
