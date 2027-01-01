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
// タブの名前。<title> の無い拡張のページ（Chrome は URL を名前にする）は、拡張の一覧の名前（設定ページなら「〜 の設定」）
let extList; // ext.list の答え。取れなければ次に取り直す
const tabTitle = async ({ url = '', title = '' }) => {
  const m = url.match(/^chrome-extension:\/\/([a-p]{32})\/([^?#]*)/);
  if (!m || (title && !url.includes(title) && !title.includes(m[1]))) return title;
  extList ??= ops['ext.list']().catch(e => { extList = undefined; throw e; });
  const e = (await extList.catch(() => [])).find(e => e.id === m[1]);
  return e ? e.name + (e.options === m[2] ? ' の設定' : '') : title;
};
const tabInfo = async t => ({ id: t.id, url: t.url, title: await tabTitle(t), active: t.active });

const shown = new Map(); // 最小化する前の窓の状態
const ops = {
  'tabs.list': async () => Promise.all((await chrome.tabs.query({})).map(tabInfo)),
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
  // Saya が配る拡張の一覧（名前とポップアップ・設定のページ）。配るサーバーのポートは Saya ごとに違うので、
  // URL はポリシーが渡す（ext-sync.sh。chrome.storage.managed）。無ければ開発の rootfs-setup.sh の決め打ち
  'ext.list': async () => {
    const { index = 'http://127.0.0.1:8766/ext/index.json' } = await chrome.storage.managed.get('index');
    return (await fetch(index, { cache: 'no-store' })).json();
  },
  // 拡張のページを新しいタブで開く。kiosk にはツールバーが無く、ポップアップを出せないため。
  // ポップアップは自分を開いたタブを「いま表示中のタブ」で探すので、元のタブの ID を ?tab= で渡す
  'ext.open': async ({ id, page }) => {
    const { id: tab } = await activeTab();
    const url = new URL(`chrome-extension://${id}/${page}`);
    url.searchParams.set('tab', tab);
    return (await chrome.tabs.create({ url: url.href })).id;
  },
  // 窓を全部閉じて Chrome を終える（アプリが開き直す。フォルダのつなぎを変えたとき）
  'browser.quit': async () => { for (const w of await chrome.windows.getAll()) await chrome.windows.remove(w.id); return true; },
  // ホーム画面のショートカット用に、今のタブの題名・URL と一番大きいアイコン（PNG を base64、無ければ null）
  'page.icon': async () => {
    const tab = await activeTab();
    let found = [];
    try {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageIcons });
      found = result.icons;
      if (result.manifest) {
        const m = await (await fetch(result.manifest)).json();
        for (const i of m.icons ?? []) found.push({ href: new URL(i.src, result.manifest).href, size: parseInt(i.sizes) || 0 });
      }
    } catch {} // chrome:// などスクリプトを入れられないページ。Chrome の覚えているアイコンだけにする
    if (tab.favIconUrl) found.push({ href: tab.favIconUrl, size: 1 });
    found.sort((a, b) => b.size - a.size);
    for (const { href } of found) {
      try {
        const img = await createImageBitmap(await (await fetch(href)).blob()); // SVG は読めないので次へ
        const n = Math.min(256, Math.max(img.width, img.height));
        const c = new OffscreenCanvas(n, n);
        c.getContext('2d').drawImage(img, 0, 0, n, n);
        const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
        return { title: tab.title, url: tab.url, icon: btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')) };
      } catch {}
    }
    return { title: tab.title, url: tab.url, icon: null };
  },
  // Android の自動入力で得たログイン情報を、今のページの入力欄に入れる（SayaLogin）。
  // ダイアログを開いた後に別のサイトへ移っていたら入れない
  'page.fillLogin': async ({ host, username, password }) => {
    const tab = await activeTab();
    if (new URL(tab.url).host !== host) throw new Error(`ページが ${host} ではなくなった`);
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fillLogin, args: [username, password] });
    if (!result.user && !result.pass) throw new Error('ログインの入力欄が見つからない');
    return result;
  },
  // 「⋮」のメニュー（menu.html）を開く。開いていれば閉じる。args はアプリの状態（cast, zoom）
  'menu.show': async ({ cast, zoom }) => {
    if (await closeMenu()) return false;
    const { id: tab } = await activeTab();
    const url = new URL(chrome.runtime.getURL('menu.html'));
    url.search = new URLSearchParams({ tab, cast: cast ? 1 : 0, zoom: zoom ? 1 : 0 });
    await chrome.tabs.create({ url: url.href, openerTabId: tab });
    return true;
  },
  'page.exitFullscreen': () => inPage(() => document.fullscreenElement ? document.exitFullscreen().then(() => true) : false),
};

// ページの中で動く。見えている入力欄に、React などのフォームも気付くように値を入れる
// ページの中で動く：アイコンの候補（大きさは sizes から。apple-touch-icon は 180 とみなす）と manifest の URL
function pageIcons() {
  const icons = [...document.querySelectorAll('link[rel~="icon"], link[rel^="apple-touch-icon"]')].map(l => ({
    href: l.href,
    size: parseInt(l.sizes?.value) || (l.rel.startsWith('apple') ? 180 : 16),
  }));
  return { icons, manifest: document.querySelector('link[rel="manifest"]')?.href ?? null };
}

function fillLogin(username, password) {
  const shown = el => el.offsetParent !== null && !el.disabled && !el.readOnly;
  const inputs = [...document.querySelectorAll('input')].filter(shown);
  const pass = inputs.find(el => el.type === 'password');
  const user = inputs.find(el => /username|email/.test(el.autocomplete) || el.type === 'email') ??
    inputs.slice(0, pass ? inputs.indexOf(pass) : inputs.length).reverse().find(el => ['text', 'tel', ''].includes(el.type));
  const set = (el, value) => {
    if (!el || !value) return false;
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  return { user: set(user, username), pass: set(pass, password) };
}

let port;
const emit = (event, data) => port?.postMessage({ event, ...data });

// 拡張からアプリへの問い合わせ。{call, op, args} を送り、アプリが {call, ok, result | error} で答える
const calls = new Map();
let nextCall = 0;
const callApp = (op, args, wait = 5000) => new Promise((resolve, reject) => {
  if (!port) return reject(new Error('Saya app not connected'));
  const call = ++nextCall;
  const timer = setTimeout(() => { calls.delete(call); reject(new Error(`${op}: no answer`)); }, wait);
  calls.set(call, m => {
    calls.delete(call); clearTimeout(timer);
    m.ok ? resolve(m.result) : reject(new Error(m.error));
  });
  port.postMessage({ call, op, args });
});

// watchPosition の購読者。documentId で送るので、ページが移ればそこへは届かず、送れなかった所は外す
const watchers = new Map(); // `${documentId} ${id}` → {tabId, documentId, id, exact}
const rewatch = () => watchers.size
  ? callApp('geo.watch', { exact: [...watchers.values()].some(w => w.exact) })
  : callApp('geo.unwatch').catch(() => {});
// Web NFC の読み取り中の文書（下の nfc の処理）
const nfcScanners = new Map(); // documentId → {tabId, documentId}
const rescan = () => callApp('nfc.scan', { on: nfcScanners.size > 0 });
const unwatch = key => { if (watchers.delete(key) && !watchers.size) rewatch(); };
ops['geo.position'] = async result => {
  if (!watchers.size) rewatch(); // 答えが待ちきれずに外した購読（許可のダイアログが長いときなど）を止める
  for (const [key, { tabId, documentId, id }] of watchers) {
    chrome.tabs.sendMessage(tabId, { geoPos: { id, result } }, { documentId }).catch(() => unwatch(key));
  }
  return true;
};

function connect() {
  port = chrome.runtime.connectNative(HOST);
  port.onMessage.addListener(async m => {
    if ('call' in m) return calls.get(m.call)?.(m); // アプリからの答え（callApp）
    const op = ops[m.op];
    try {
      if (!op) throw new Error(`unknown op: ${m.op}`);
      port.postMessage({ id: m.id, ok: true, result: await op(m.args || {}) });
    } catch (e) {
      port.postMessage({ id: m.id, ok: false, error: String(e?.message ?? e) });
    }
  });
  if (watchers.size) rewatch().catch(e => console.warn('geo.watch', e)); // アプリ側の購読はつながりと共に消える
  if (nfcScanners.size) rescan().catch(e => console.warn('nfc.scan', e)); // reader mode も同じ
  // アプリが落ちたり再起動したりしても、つなぎ直す
  port.onDisconnect.addListener(() => { port = undefined; setTimeout(connect, 1000); });
}
connect();

// メニューのタブはアプリに知らせない（アドレス欄と、アプリの機能が使う今のタブの URL はメニューを開く前のまま）
const isMenu = t => t.url?.startsWith(chrome.runtime.getURL('menu.html'));
chrome.tabs.onUpdated.addListener(async (id, info, t) => { if (info.status === 'complete' && !isMenu(t)) emit('tab.updated', { tab: await tabInfo(t) }); });
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const t = await chrome.tabs.get(tabId);
  if (!isMenu(t)) emit('tab.activated', { tabId, tab: await tabInfo(t) });
});
chrome.tabs.onRemoved.addListener(tabId => emit('tab.removed', { tabId }));
// kiosk では窓の状態が変わらないので、ページの全画面はコンテンツスクリプトから知る
chrome.runtime.onMessage.addListener((m, s) => { if ('fs' in m) emit('page.fullscreen', { value: m.fs, tabId: s.tab?.id }); });
// 入力欄のヒント（content.js）。消すのは出したフレームだけ: iframe の欄から外へ移ると、外の focusin が先に着く
let hintFrom = '';
chrome.runtime.onMessage.addListener((m, s) => {
  if (!('inputHint' in m)) return;
  const from = `${s.tab?.id} ${s.frameId}`;
  if (!m.inputHint && from !== hintFrom) return;
  hintFrom = m.inputHint ? from : '';
  emit('input.hint', m.inputHint ?? {});
});
// ページの navigator.share（share.js → content.js）。アプリが Android の共有シートを出す
// 答えはアプリが共有シートを閉じてから（選ばれたら true）。async にしない: Promise を返すと、ほかの問い合わせ（geo）の答えとして先に返ってしまう
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (!m.share) return;
  callApp('share.send', m.share, 10 * 60_000).then(chosen => reply({ ok: true, chosen }), e => reply({ ok: false, error: String(e?.message ?? e) }));
  return true;
});
// ページの navigator.geolocation（geo.js → content.js が Chrome の許可を確かめてから）。アプリが Android の位置で答える
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (!m.geo) return;
  callApp('geo.get', m.geo).then(result => reply({ ok: true, result }), e => reply({ ok: false, denied: e.message === 'denied', error: e.message }));
  return true;
});
// watchPosition（geo.js → content.js が許可を確かめてから）。アプリが Android の位置の更新を geo.position で流す
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (m.geoClear) return void unwatch(`${s.documentId} ${m.geoClear}`);
  if (!m.geoWatch || s.tab?.id === undefined) return;
  const key = `${s.documentId} ${m.geoWatch.id}`;
  watchers.set(key, { tabId: s.tab.id, documentId: s.documentId, id: m.geoWatch.id, exact: m.geoWatch.exact });
  rewatch().then(() => reply({ ok: true }), e => {
    unwatch(key);
    reply({ ok: false, denied: e.message === 'denied', error: e.message });
  });
  return true;
});
chrome.tabs.onRemoved.addListener(tabId => {
  for (const [k, w] of watchers) if (w.tabId === tabId) unwatch(k);
  for (const [k, w] of nfcScanners) if (w.tabId === tabId) { nfcScanners.delete(k); rescan().catch(() => {}); }
});
// Web NFC（nfc.js → content.js が許可を確かめてから）。読み取り中の文書があれば、アプリが Android の NFC を reader mode にする。
// 読んだタグはアプリが nfc.reading で送り、表示中のタブの文書にだけ渡す（Chrome も見えているページだけ）
const NFC_ERRORS = { unsupported: 'NotSupportedError', off: 'NotReadableError', aborted: 'AbortError', exists: 'NotAllowedError' };
ops['nfc.reading'] = async reading => {
  const tab = await activeTab().catch(() => null);
  for (const [key, w] of nfcScanners) {
    if (w.tabId !== tab?.id) continue;
    chrome.tabs.sendMessage(w.tabId, { nfcReading: reading }, { documentId: w.documentId })
      .catch(() => { nfcScanners.delete(key); rescan().catch(() => {}); });
  }
  return true;
};
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (!m.nfc || s.tab?.id === undefined) return;
  const { op, ...args } = m.nfc;
  if (op === 'scan') args.on ? nfcScanners.set(s.documentId, { tabId: s.tab.id, documentId: s.documentId }) : nfcScanners.delete(s.documentId);
  const call = op === 'scan' ? rescan() : callApp(`nfc.${op}`, args, op === 'push' ? 60 * 60_000 : 5000);
  call.then(result => reply({ ok: true, result }), e => {
    if (op === 'scan' && args.on) { nfcScanners.delete(s.documentId); rescan().catch(() => {}); }
    reply({ ok: false, name: NFC_ERRORS[e.message] ?? 'NetworkError', error: e.message });
  });
  return true;
});
// メニュー（menu.js）の選択。メニューのタブを閉じて元のタブ（または選んだタブ）に戻ってから行う。
// アプリの機能（menu.run）は今のタブの URL を使うものがあるので、戻った後でアプリへ渡す
const MENU = chrome.runtime.getURL('menu.html');
const closeMenu = async () => {
  const menus = (await chrome.tabs.query({})).filter(t => isMenu(t) || t.pendingUrl?.startsWith(MENU));
  if (menus.length) await chrome.tabs.remove(menus.map(t => t.id));
  return menus.length > 0;
};
const leaveMenu = async tab => {
  await closeMenu();
  if (tab) await chrome.tabs.update(tab, { active: true }).catch(() => {}); // 元のタブが閉じられていたら、Chrome が選んだタブのまま
};
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (!s.url?.startsWith(MENU)) return;
  if (m.menuExtensions) { ops['ext.list']().then(reply, () => reply([])); return true; }
  if (m.menuTitles) { Promise.all(m.menuTitles.map(tabTitle)).then(reply); return true; }
  (async () => {
    if (m.menuTab) return leaveMenu(m.menuTab);
    await leaveMenu(m.origin);
    const tab = await activeTab().catch(() => ({}));
    if (m.menuOpen) await chrome.tabs.create({ url: m.menuOpen });
    if (m.menuExt) await ops['ext.open'](m.menuExt);
    if (m.menuRun) await callApp('menu.run', { item: m.menuRun, url: tab.url ?? '', title: await tabTitle(tab) });
  })().catch(e => console.warn('menu', e));
});
// 強制導入は Chrome 起動の約 1.5 秒後なので、それより前に開いたページにはコンテンツスクリプトが無い
chrome.runtime.onInstalled.addListener(async () => {
  for (const t of await chrome.tabs.query({})) {
    chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['content.js'] }).catch(() => {});
    chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['share.js', 'geo.js', 'nfc.js'], world: 'MAIN' }).catch(() => {});
  }
});

// ほかの拡張からの問い合わせ（manifest に externally_connectable を書かないので、拡張からだけ届き、ウェブページからは届かない）。
// {op, args} → {ok, result | error}。saya.hello で Saya の中かどうかと、使える命令を答える
const APP_OPS = ['display.brightness', 'audio.volume', 'display.keepOn']; // value を渡すと変え、省くと今の値。答えは今の値
const BOOL_OPS = ['display.keepOn']; // value は true か false（ほかは 0〜1 の数）
chrome.runtime.onMessageExternal.addListener((m, sender, reply) => {
  (async () => {
    if (m?.op === 'saya.hello') return { saya: true, version: chrome.runtime.getManifest().version, caps: APP_OPS };
    if (!APP_OPS.includes(m?.op)) throw new Error(`unknown op: ${m?.op}`);
    const value = m.args?.value;
    if (BOOL_OPS.includes(m.op)) {
      if (value !== undefined && typeof value !== 'boolean') throw new Error('value must be true or false');
    } else if (value !== undefined && !(typeof value === 'number' && value >= 0 && value <= 1)) throw new Error('value must be a number in 0..1');
    return callApp(m.op, value === undefined ? {} : { value });
  })().then(result => reply({ ok: true, result }), e => reply({ ok: false, error: String(e?.message ?? e) }));
  return true;
});
