// ページの全画面の出入りをブリッジへ知らせる（kiosk では窓の状態が変わらないため）
document.addEventListener('fullscreenchange', () => chrome.runtime.sendMessage({ fs: !!document.fullscreenElement }), true);
