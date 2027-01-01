// 「⋮」で開くメニュー（タブの一覧とアプリの機能）。kiosk の Chrome にはタブの UI が無いので、Saya がここに出す。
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
  const titles = await chrome.runtime.sendMessage({ menuTitles: tabs.map(({ url, title }) => ({ url, title })) }); // 拡張のページは拡張の名前
  document.getElementById('tabs').replaceChildren(...tabs.map((t, i) => {
    const li = row(titles[i] || t.url, () => chrome.runtime.sendMessage({ menuTab: t.id }),
      { icon: t.favIconUrl, close: async () => { await chrome.tabs.remove(t.id); showTabs(); } });
    if (t.id === origin) li.classList.add('active');
    return li;
  }), row('＋ 新しいタブ', () => run('newTab')));
}

async function showExtensions() {
  const exts = await chrome.runtime.sendMessage({ menuExtensions: true });
  const pages = exts.flatMap(e => [['popup', ''], ['options', ' の設定']]
    .filter(([key]) => e[key] && e[key] !== 'null')
    .map(([key, suffix]) => [e.name + suffix, e.id, e[key]]));
  const list = document.createElement('ul');
  list.replaceChildren(...(pages.length
    ? pages.map(([name, id, page]) => row(name, () => chrome.runtime.sendMessage({ menuExt: { id, page }, origin })))
    : [row('saya-ext.sh で入れた拡張は無い', () => {})]));
  const store = items => {
    const ul = document.createElement('ul');
    ul.replaceChildren(...items.map(([name, id]) => row(name, () => open(`https://chromewebstore.google.com/detail/${id}`))));
    return ul;
  };
  document.getElementById('items').replaceChildren(heading('拡張'), list,
    heading('AI にブラウザを操作させる'), store(AI), heading('おすすめの拡張'), store(RECOMMENDED));
}

// スマホで AI がブラウザを操作できるのは Saya の売り（Android の Chrome には拡張が無い）。どちらも各社の公式の拡張
const AI = [
  ['Claude（Anthropic。有料プラン）', 'fcoeoabgfenejglbffodgkkbkcdhcgfn'],
  ['ChatGPT（OpenAI）', 'hehggadaopoacecdllhhajmbjkdcmajg'],
];

// 押すとウェブストアのページが開き、入れるかはユーザーが決める（ポリシーで入れると外せないので）
const RECOMMENDED = [
  ['uBlock Origin Lite（広告を消す）', 'ddkjiahejlhfcafbddmgiahcphecmpfh'],
  ['SponsorBlock（YouTube の宣伝を飛ばす）', 'mnjggcdmjocbbbhaepdhchncahnbgone'],
  ['Control Panel for Twitter（X のおすすめや宣伝を消す）', 'kpmjjdhbcfebfjgdnpjagcndoelnidfj'],
  ['Video Speed Controller（動画の速さを変える）', 'nffaoalbilbmmfgbnbgppjihopabppdk'],
];

const heading = text => Object.assign(document.createElement('h2'), { textContent: text });

// 見出しごとに、何に効くかでまとめる: 見ているページ、テレビ、ファイル、Saya と Chrome そのもの
const groups = [
  ['このページ', [
    ['お気に入り…', () => run('bookmarks')],
    ['ホーム画面に追加…', () => run('pin')],
    ['アプリで開く', () => run('openInApp')],
    ['ログイン情報を入れる…', () => run('login')],
    [q.get('zoom') === '1' ? '拡大・移動を終える' : '画面を拡大・移動する', () => run('zoom')],
  ]],
  // Android の画面のキャストは置かない: Linux の画面のキャストで足りる
  ['テレビに映す', q.get('cast') === '1' ? [
    ['Linux の画面のキャストを止める', () => run('cast')],
    ['音と映像のずれ…', () => run('castSync')],
    // スマホの画面の 16:9 の枠で、テレビに映す部分を決める（字幕の位置や、小さく焼き込まれた映像に合わせて）
    ['テレビに映す範囲…', () => run('castFrame')],
  ] : [
    ['Linux の画面をキャスト…', () => run('cast')],
  ]],
  ['ファイル', [
    // kiosk には「ダウンロード」の吹き出しが無いので、一覧から開く
    ['ダウンロード', () => open('chrome://downloads')],
    ['Android のフォルダ…', () => run('folders')],
  ]],
  ['その他', [
    ['拡張…', showExtensions],
    ['起動時に開くもの…', () => run('startup')],
    // パスキーは Chrome にログインしてパスワードの同期を入れると Google パスワード マネージャーから来る
    ['Chrome にログイン（パスキー）', () => open('chrome://settings/people')],
    ['ターミナル', () => run('terminal')],
  ]],
];
document.getElementById('items').replaceChildren(...groups.flatMap(([title, items]) => {
  const ul = document.createElement('ul');
  ul.replaceChildren(...items.map(([label, f]) => row(label, f)));
  return [heading(title), ul];
}));
showTabs();

// 組み込みのユーザースクリプト（userscript.js）の設定の項目。そのページで動いていなければ答えが無い
chrome.tabs.sendMessage(origin, { gmMenu: true }).then(names => {
  if (!names?.length) return;
  const ul = document.createElement('ul');
  ul.replaceChildren(...names.map((name, i) => row(name, () => {
    chrome.tabs.sendMessage(origin, { gmMenuRun: i }); // 項目はページを読み直したり、ページに入力欄を出したりする
    chrome.runtime.sendMessage({ menuTab: origin });
  })));
  // 「このページ」の項目の後ろに置く
  document.getElementById('items').children[1].after(heading('このサイトの掃除'), ul);
}, () => {});
