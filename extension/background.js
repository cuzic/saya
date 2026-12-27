// アプリからの命令を Native Messaging で受けて実行し、結果とタブの出来事を返す。
// 命令 {id, op, args} → 応答 {id, ok, result | error}。出来事 {event, ...}。
const HOST = 'dev.saya.bridge';

const activeTab = async () => {
  const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!t) throw new Error('no active tab');
  return t;
};
const inPage = async (func, args = []) =>
  (await chrome.scripting.executeScript({ target: { tabId: (await activeTab()).id }, world: 'MAIN', func, args }))[0].result;
const tabInfo = ({ id, url, title, active }) => ({ id, url, title, active });

const shown = new Map(); // 最小化する前の窓の状態
const ops = {
  'tabs.list': async () => (await chrome.tabs.query({})).map(tabInfo),
  'tabs.create': async ({ url }) => (await chrome.tabs.create({ url })).id,
  'tabs.activate': async ({ id }) => !!(await chrome.tabs.update(id, { active: true })),
  'tabs.close': async ({ id }) => { await chrome.tabs.remove(id); return true; },
  'page.open': async ({ url }) => { await chrome.tabs.update((await activeTab()).id, { url }); return true; },
  'page.back': async () => { await chrome.tabs.goBack((await activeTab()).id); return true; },
  'page.forward': async () => { await chrome.tabs.goForward((await activeTab()).id); return true; },
  'page.reload': async () => { await chrome.tabs.reload((await activeTab()).id); return true; },
  // 表示倍率。PC 向けの固定幅のページを縮めて全体を見せる。サイトごとに Chrome が覚える
  'page.zoom': async ({ value }) => {
    const { id } = await activeTab();
    if (value !== undefined) await chrome.tabs.setZoom(id, value);
    return chrome.tabs.getZoom(id);
  },
  // アプリが背景に回ったら最小化して、Chrome にページを非表示と分からせる（動画の解読や描画を止める）。
  // コンポジタの suspended を Chrome 159 は非表示に結び付けないため
  'window.visible': async ({ value }) => {
    for (const w of await chrome.windows.getAll()) {
      if (!value && w.state !== 'minimized') { shown.set(w.id, w.state); await chrome.windows.update(w.id, { state: 'minimized' }); }
      if (value && w.state === 'minimized') await chrome.windows.update(w.id, { state: shown.get(w.id) ?? 'fullscreen' });
    }
    return true;
  },
  // saya-ext.sh で入れた拡張の一覧（名前とポップアップ・設定のページ）。
  'ext.list': async () => (await fetch('http://127.0.0.1:8766/ext/index.json', { cache: 'no-store' })).json(),
  // 拡張のページを新しいタブで開く。kiosk にはツールバーが無く、ポップアップを出せないため。
  // ポップアップは自分を開いたタブを「いま表示中のタブ」で探すので、元のタブの ID を ?tab= で渡す
  'ext.open': async ({ id, page }) => {
    const { id: tab } = await activeTab();
    const url = new URL(`chrome-extension://${id}/${page}`);
    url.searchParams.set('tab', tab);
    return (await chrome.tabs.create({ url: url.href })).id;
  },
  'page.exitFullscreen': () => inPage(() => document.fullscreenElement ? document.exitFullscreen().then(() => true) : false),
};

let port;
const emit = (event, data) => port?.postMessage({ event, ...data });

function connect() {
  port = chrome.runtime.connectNative(HOST);
  port.onMessage.addListener(async m => {
    const op = ops[m.op];
    try {
      if (!op) throw new Error(`unknown op: ${m.op}`);
      port.postMessage({ id: m.id, ok: true, result: await op(m.args || {}) });
    } catch (e) {
      port.postMessage({ id: m.id, ok: false, error: String(e?.message ?? e) });
    }
  });
  // アプリが落ちたり再起動したりしても、つなぎ直す
  port.onDisconnect.addListener(() => { port = undefined; setTimeout(connect, 1000); });
}
connect();

chrome.tabs.onUpdated.addListener((id, info, t) => { if (info.status === 'complete') emit('tab.updated', { tab: tabInfo(t) }); });
chrome.tabs.onActivated.addListener(async ({ tabId }) => emit('tab.activated', { tabId, tab: tabInfo(await chrome.tabs.get(tabId)) }));
chrome.tabs.onRemoved.addListener(tabId => emit('tab.removed', { tabId }));
// kiosk では窓の状態が変わらないので、ページの全画面はコンテンツスクリプトから知る
chrome.runtime.onMessage.addListener((m, s) => { if ('fs' in m) emit('page.fullscreen', { value: m.fs, tabId: s.tab?.id }); });
// 強制導入は Chrome 起動の約 1.5 秒後なので、それより前に開いたページにはコンテンツスクリプトが無い
chrome.runtime.onInstalled.addListener(async () => {
  for (const t of await chrome.tabs.query({})) {
    chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['content.js'] }).catch(() => {});
  }
});
