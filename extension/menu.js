// 「▢」で開くメニュー（タブの一覧とアプリの機能）。kiosk の Chrome にはタブの UI が無いので、Saya がここに出す。
// ?tab= は開く前のタブ、?cast= と ?zoom= はアプリの状態（項目の文言を変える）。
// 項目を選ぶとこのタブを閉じて元のタブに戻り、アプリの機能は background がアプリへ渡す（menu.run）
const q = new URLSearchParams(location.search);
const origin = Number(q.get('tab'));
const run = item => chrome.runtime.sendMessage({ menuRun: item, origin });
const open = url => chrome.runtime.sendMessage({ menuOpen: url });

const row = (label, onClick, extra) => {
  const li = document.createElement('li');
  const b = document.createElement('button');
  if (extra?.icon) { const img = document.createElement('img'); img.src = extra.icon; img.alt = ''; b.append(img); }
  const s = document.createElement('span'); s.textContent = label; b.append(s);
  b.onclick = onClick;
  li.append(b);
  if (extra?.close) {
    const x = document.createElement('button');
    x.className = 'close'; x.textContent = '×'; x.setAttribute('aria-label', `${label} を閉じる`);
    x.onclick = extra.close;
    li.append(x);
  }
  return li;
};

async function showTabs() {
  const self = (await chrome.tabs.getCurrent()).id;
  const tabs = (await chrome.tabs.query({})).filter(t => t.id !== self);
  document.getElementById('tabs').replaceChildren(...tabs.map(t => {
    const li = row(t.title || t.url, () => chrome.runtime.sendMessage({ menuTab: t.id }),
      { icon: t.favIconUrl, close: async () => { await chrome.tabs.remove(t.id); showTabs(); } });
    if (t.id === origin) li.classList.add('active');
    return li;
  }));
}

async function showExtensions() {
  const exts = await chrome.runtime.sendMessage({ menuExtensions: true });
  const pages = exts.flatMap(e => [['popup', ''], ['options', ' の設定']]
    .filter(([key]) => e[key] && e[key] !== 'null')
    .map(([key, suffix]) => [e.name + suffix, e.id, e[key]]));
  const list = document.getElementById('items');
  if (!pages.length) return list.replaceChildren(row('saya-ext.sh で入れた拡張は無い', () => {}));
  list.replaceChildren(...pages.map(([name, id, page]) => row(name, () => chrome.runtime.sendMessage({ menuExt: { id, page }, origin }))));
}

const items = [
  ['＋ 新しいタブ', () => run('newTab')],
  ['お気に入り…', () => run('bookmarks')],
  ['ログイン情報を入れる…', () => run('login')],
  ['拡張…', showExtensions],
  ['起動時に開くもの…', () => run('startup')],
  ['ホーム画面に追加…', () => run('pin')],
  ['ターミナル', () => run('terminal')],
  ['Android のフォルダ…', () => run('folders')],
  // kiosk には「ダウンロード」の吹き出しが無いので、一覧から開く
  ['ダウンロード', () => open('chrome://downloads')],
  ['アプリで開く', () => run('openInApp')],
  // パスキーは Chrome にログインしてパスワードの同期を入れると Google パスワード マネージャーから来る
  ['Chrome にログイン（パスキー）', () => open('chrome://settings/people')],
  ['画面をキャスト（Android）…', () => run('androidCast')],
  [q.get('cast') === '1' ? 'Linux の画面のキャストを止める' : 'Linux の画面をキャスト…', () => run('cast')],
  [q.get('zoom') === '1' ? '拡大・移動を終える' : '画面を拡大・移動する', () => run('zoom')],
];
document.getElementById('items').replaceChildren(...items.map(([label, f]) => row(label, f)));
showTabs();
