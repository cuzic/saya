// ページの全画面の出入りをブリッジへ知らせる（kiosk では窓の状態が変わらないため）
document.addEventListener('fullscreenchange', () => chrome.runtime.sendMessage({ fs: !!document.fullscreenElement }), true);

// ソフトキーボードで表示領域が縮んだら、入力中の欄を見える位置へ動かす（デスクトップ版 Chrome はしない）
addEventListener('resize', () => {
  const e = document.activeElement;
  if (e && (e.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName))) e.scrollIntoView({ block: 'nearest' });
});
