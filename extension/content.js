// ページの全画面の出入りをブリッジへ知らせる（kiosk では窓の状態が変わらないため）
document.addEventListener('fullscreenchange', () => chrome.runtime.sendMessage({ fs: !!document.fullscreenElement }), true);

// ソフトキーボードで表示領域が縮んだら、入力中の欄を見える位置へ動かす（デスクトップ版 Chrome はしない）
addEventListener('resize', () => {
  const e = document.activeElement;
  if (e && (e.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName))) e.scrollIntoView({ block: 'nearest' });
});

// share.js（MAIN world）からの共有。ユーザーの操作の直後に限る（ページが自分で事件を投げても通らない）
document.addEventListener('saya-share', e => {
  if (navigator.userActivation.isActive) chrome.runtime.sendMessage({ share: JSON.parse(e.detail) });
});

// geo.js（MAIN world）からの位置の問い合わせ。許可は Chrome 本来の geolocation で確かめる（プロンプト・サイトの設定・iframe の permission policy。
// こちらは isolated world なので geo.js の上書きを通らない）。許されたら位置はアプリ（Android）から
document.addEventListener('saya-geo', async e => {
  const { id, exact, maxAge } = JSON.parse(e.detail);
  const reply = r => document.dispatchEvent(new CustomEvent(id, { detail: JSON.stringify(r) }));
  const allowed = await new Promise(res => navigator.geolocation.getCurrentPosition(() => res(true), err => res(err.code !== 1), { maximumAge: Infinity, timeout: 10000 }));
  if (!allowed) return reply({ ok: false, denied: true, error: 'permission denied' });
  chrome.runtime.sendMessage({ geo: { exact, maxAge } }, r => reply(r ?? { ok: false, error: 'no answer' }));
});
