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
