// 拡張に組み込んだユーザースクリプト（vendor/*.user.js）に、ユーザースクリプト管理の拡張の代わりの GM_* を渡す。
// 設定はそのサイトの localStorage に置く（GM_getValue が同期なので）。メニューの項目は ⋮ のメニューが聞きに来る
// shortcut: 設定はサイトのオリジンごと（m.facebook.com と www.facebook.com で別々）、困ったら chrome.storage に移す
const GM_PREFIX = 'saya-gm:';
var GM_getValue = (key, fallback) => {
  const v = localStorage.getItem(GM_PREFIX + key);
  return v === null ? fallback : JSON.parse(v);
};
var GM_setValue = (key, value) => localStorage.setItem(GM_PREFIX + key, JSON.stringify(value));
const gmCommands = [];
// rootfs の Linux には絵文字のフォントが無いので、メニューのオンとオフの印は字で出す
const gmMark = name => name.replace(/^✅/, '●').replace(/^⬜/, '○');
var GM_registerMenuCommand = (name, fn) => { gmCommands.push([gmMark(name), fn]); return gmCommands.length - 1; };
chrome.runtime.onMessage.addListener((m, _, reply) => {
  if (m.gmMenu) reply(gmCommands.map(([name]) => name));
  if (m.gmMenuRun !== undefined) gmCommands[m.gmMenuRun]?.[1]();
});
