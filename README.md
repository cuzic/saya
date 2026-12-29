# Saya（鞘）

中身の Chrome には手を入れず、外側だけを誂える。動画の操作などの機能は Chrome 拡張で実現し、Saya はシェルに徹する。

公式の Arm64 版 Chrome を無改造で Android 上に動かし、ネイティブ UI で囲むアプリ。

## 入れ方（リリース版）

GitHub Releases の APK（`io.github.cuzic.saya`）を入れて開くと、何をダウンロードするかの説明が出る。
「準備する」を選ぶと、アプリが Debian sid を入れ、その中で `android-build/setup.sh` を動かす。
setup.sh は、Google のリポジトリから Chrome を入れ、要らない部品を外し（`slim-rootfs.sh`）、ブリッジと拡張を置く。
Ruby Captions は、説明の画面で選んだときだけ入る。準備は 2 分ほどで終わる（Xperia 1 V、Wi-Fi）。

- APK の中身は tawc の fork（https://github.com/cuzic/tawc のブランチ `saya`）。
  `android-build/saya-assets.sh <fork>` が、setup.sh などのスクリプト、ブリッジ、拡張の CRX を fork の `app/src/main/assets/saya` に置く。
  そのあと fork で `assembleRelease` する（例: `./gradlew -PtawcAbis=arm64-v8a -PtawcXwayland=false -PtawcGraphics=libhybris,cpu assembleRelease`）。
- アプリを更新すると、`/opt/saya` が入れ直され、Chrome の次の起動で拡張も新しい版になる（`ext-sync.sh`）。
- 拡張を配る HTTP のポートは、rootfs ごとにランダムに決める（`/etc/saya/port`）。ループバックは端末の全アプリで共有だから。


| 場所 | 中身 |
|---|---|
| `extension/` | ブリッジ拡張（MV3）。アプリの命令を実行し、タブと全画面の出来事を返す |
| `bridge-host/` | Native Messaging ホスト（Rust、静的リンク）。標準入出力とアプリの Unix ソケットを素通しで中継する |
| `config/chrome-flags.conf` | 製品で Chrome を起動するときのフラグ（根拠つき） |
| `dev/testcomp/` | 試験用の画面なし Wayland コンポジタ（Smithay）。Saya のコンポジタが守る規則を実装し、制御ソケットからタッチ・キー・日本語入力・大きさを指示できる |
| `dev/` | 結合試験。ホストの testcomp に、Docker の x86 版公式 Chrome をつなぐ |

Android アプリ、tawc の fork、最小 rootfs はまだ無い（設計書の段階1〜3）。

## 通信

枠は「4 バイトの長さ（リトルエンディアン）＋ JSON」で、Native Messaging と同じ。bridge-host は中身を見ない。

- 命令 `{id, op, args}` → 応答 `{id, ok: true, result}` または `{id, ok: false, error}`
- 出来事 `{event, ...}`: `tab.updated {tab}`, `tab.activated {tabId, tab}`, `tab.removed {tabId}`, `page.fullscreen {value, tabId}`
- 命令: `tabs.list`, `tabs.create {url}`, `tabs.activate {id}`, `tabs.close {id}`, `page.open {url}`, `page.back`, `page.forward`, `page.reload`, `page.exitFullscreen`, `page.zoom {value?}`（表示倍率。サイトごとに Chrome が覚える）, `browser.quit`（窓を全部閉じて Chrome を終える）, `page.icon`（今のタブの題名・URL と、一番大きいアイコンを PNG の base64 で。ホーム画面のショートカット用）

- 拡張からアプリへの問い合わせ `{call, op, args}` → `{call, ok, result | error}`。`share.send {title?, text?, url?, files?: [{name, type, data}]}` はページの `navigator.share` から（Linux 版 Chrome に無いので `share.js` が足す。ユーザーの操作の直後だけ。別 origin の iframe からは、その iframe の `allow` に `web-share` があるときだけ（Linux 版 Chrome は permission policy の `web-share` を知らないので、iframe の `content.js` が postMessage で親のフレームの `content.js` に聞く）。files は画像・音声・動画・テキスト・PDF（type が空なら拡張子で見る）で合計 10 MiB まで、data は base64）。アプリが Android の共有シートを出す。アプリは共有シートが閉じてから、アプリが選ばれたら `true`、選ばれずに閉じたら `false` で答え、`share()` はそれぞれ解決・`AbortError` になる（許されないフレームからは `NotAllowedError`、共有中にもう一度呼べば `InvalidStateError`）。`geo.get {exact, maxAge}` はページの `navigator.geolocation` から（`geo.js` が上書きし、`content.js` が Chrome 本来の geolocation でサイトの許可を確かめてから）。アプリが Android の位置 `{latitude, longitude, accuracy, altitude?, speed?, heading?, time}` で答え、初回は Saya の位置の権限を聞く。Chrome 159 の Linux 版で Android の位置を渡す本来の道（xdg portal の Location、`LocationProviderManager` を PlatformOnly にする）は、位置を求めた時点で Chrome が落ちるので使わない。`watchPosition` は `geo.watch {exact}` で購読し（全ページで 1 つ。`exact` は誰か 1 つでも求めれば true）、アプリが位置の更新のたびに命令 `geo.position {latitude, ...}` を送る。購読するページが無くなれば `geo.unwatch`。`nfc.scan {on}`・`nfc.push {records?, overwrite, readOnly}`・`nfc.abort` はページの Web NFC（`NDEFReader`）から（Linux 版 Chrome はブラウザ側に NFC が無いので `nfc.js` が足す。トップのフレームの secure context だけ。読み取りの開始と書き込みは、サイトごとに初回だけ `content.js` が確認ダイアログでたずね、許したことを覚える）。読み取り中の文書があればアプリが Android の NFC を reader mode にし、読んだタグを命令 `nfc.reading {serialNumber, records | error}` で送る（表示中のタブにだけ渡す）。`nfc.push` は次にかざしたタグに書いてから答える。レコードは生の `{tnf, type, id, payload}`（base64）で、Web NFC の型への変換は `nfc.js`（`node dev/nfc-test.mjs` で確かめる）

Native Messaging のホスト名は `dev.saya.bridge`。ソケットのパスは、アプリが Chrome を起動するときに環境変数 `BRIDGE_SOCK` で渡す（Chrome がホストに引き継ぐ）。

## 試験

```sh
(cd bridge-host && cargo test)   # 中継の単体試験
dev/e2e.sh                       # 結合試験: 拡張＋ホスト＋タッチ・全画面・日本語入力・大きさ（Docker、公式 Chrome、kiosk）
```

`dev/e2e.sh` は `saya-dev` イメージを使う（`docker build -t saya-dev dev/`）。testcomp はホストで動き、ソケットを `dev/out/` 経由でコンテナと共有する。
拡張は製品と同じく、管理ポリシー ExtensionInstallForcelist と 127.0.0.1 の updates.xml で入れる。
拡張の署名鍵 `dev/key.pem` は git に入れない。無ければ新しく作られ、拡張 ID も変わる。
`KEEP=1` を付けると、失敗後もコンテナ `saya-e2e` と testcomp が残る。testcomp は `dev/ctl.py dev/out/ctl.sock <命令>...` で手でも操作できる。

## コンポジタが守る規則（試験で確認）

- **xdg の状態は常に全画面にし、大きさだけを変える。** ネイティブのバーを出している通常の状態でも同じ。全画面の状態を外すと、kiosk の Chrome も通常の窓に戻る。そうなると窓枠と上部のバー（高さ 87）が出て、最小幅 500 に縛られる。本家 tawc が使う最大化の状態でも、大きさには従うが上部のバーが出る。全画面の状態なら、幅 300 でも指示どおりになる。
- Chrome からの全画面・解除・最大化・大きさ変更の要求は受け付けず、configure を送り直す。kiosk の Chrome が要求するのは起動時の全画面だけで、ページの全画面では何も来ない。
- タッチした面にキーボードのフォーカスを渡す（tawc と同じ）。これでページの全画面ボタンが効く。
- 倍率は wp_fractional_scale で渡す。2.625 で devicePixelRatio 2.625、バッファは画素単位で正確になる。
- 日本語入力は text-input-v3。Chrome 159 はフラグ無しで使う。入力欄をタップすると enable、他をタップすると disable が来るので、アプリはこれでソフトキーボードを出し入れする。

## 分かったこと（試験で確認）

- タップは click（pointerType touch）、スワイプはスクロール、長押しは contextmenu、二本指はピンチ拡大になる。`--touch-events=enabled` が無いと、ページから `ontouchstart` が見えない。
- デスクトップ版 Chrome は `<meta name=viewport>` を使わない。PC 向けの固定幅のページは、`page.zoom` で縮めて見せる。
- 表示領域が縮んでも、入力中の欄を見える位置へスクロールしない。ブリッジ拡張のコンテンツスクリプトが補う。
- 起動直後に開いたページには、コンテンツスクリプトが入らない。強制導入が起動の約 1.5 秒後のためで、導入時に既存タブへ注入して補う。
- 利用者が操作していない履歴項目は、`page.back` で飛ばされる（Chrome の履歴介入）。戻り先が無いと `ok: false` が返る。

## Android（emulator）

`android-build/` に、tawc の fork（https://github.com/cuzic/tawc のブランチ `saya`。このリポジトリの隣の `saya-tawc` に置く想定）を組んで x86_64 の emulator で動かす道具がある。

```sh
docker build -t saya-android-build android-build/                 # SDK・NDK・emulator 入りのビルド環境
android-build/build-tawc.sh ../saya-tawc                         # x86_64・CPU 描画・Xwayland なしで APK を組む
```

emulator は `saya-emu` コンテナで `-no-window` で動かす（`/dev/kvm` を渡す）。rootfs は `saya-dev` イメージを `docker export` し、tawc の import 動作でカスタムディストロ `saya` として取り込む。`android-build/emu-setup.sh` が APK を入れ直し、`android-build/rootfs-setup.sh` でブリッジ一式（bridge-host、強制導入ポリシー、CRX を配る HTTP）を置いて Chrome を起動する。`android-build/emu-fs-test.sh` が本物の入力で全画面と戻る操作を確かめる。拡張を変えたら `dev/e2e.sh` で CRX を組み直し、tawc fork の `build/` に写す（準備スクリプトは毎回新しいプロファイルで Chrome を起動する）。

emulator（Android 16、1080x2340、tawc の倍率 2.0）で確かめたこと:

- Chrome は kiosk のまま、システムバーを除いた領域（CSS 540x1069）に出る。ページからはタッチだけの端末に見える（マウスもホバーも無い）。
- タップ、スワイプ、長押し、入力欄のタップでのソフトキーボード表示と文字入力が動く。
- ページの全画面ボタン → ブリッジの `page.fullscreen` → アプリが没入表示に切り替え、Chrome が画面全体（540x1170）に広がる。戻る操作で `page.exitFullscreen` が送られ、元に戻る。ページが全画面でないときの戻る操作は、Chrome にブラウザの「戻る」キーとして届く。
- 全画面に入った直後、Chrome の「Esc で終了」の案内が数秒だけ出る。ページの全画面では kiosk でも必ず出す作り（`ExclusiveAccessManager::GetExclusiveAccessExitBubbleType`）で、消すフラグは無い。数秒で消えるので、そのままにする。
- 下端に Saya のバー（戻る・進む・アドレス欄・再読み込み・タブ一覧）がある。タブ一覧では、項目のタップで切り替え、長押しで閉じる。Chrome は kiosk なので、ブラウザの UI はこれだけ。アドレス欄は、スキームのある文字列はそのまま、ホスト名らしいものには https（localhost と IP アドレスには http）を付け、それ以外は検索として開く。ページの全画面中はバーを隠す。`android-build/emu-bar-test.sh` が本物の入力で確かめる。
- 一度も操作していない履歴の項目は、Chrome の介入で「戻る」に飛ばされる（`page.back` が「Cannot find a next page in history」で失敗する）。試験ではページを一度タップしてから移動する。

## Android（実機）

Xperia 1 V（XQ-DQ44、SM8550・Adreno 740、Android 15）で確かめた。APK は `build-tawc.sh ../saya-tawc --abi=arm64-v8a --graphics=libhybris,cpu --no-xwayland` で組み、rootfs は tawc のインストーラーで Debian sid を入れ、Google Chrome（arm64 の deb）と python3 を apt で足した。bridge-host は `saya-android-build` コンテナで `aarch64-unknown-linux-musl` 向けに組む（リンカは rust-lld）。準備は emulator と同じ `rootfs-setup.sh`（`BRIDGE_HOST` と `CRX` を渡す）。

- Chrome 159 の GPU プロセスは EGL を初期化できずに終わり、ソフトウェア描画で動く（経路 A）。
- タップ、文字入力、ページの全画面（バーが隠れ、戻る操作で戻る）、アドレス欄での移動、戻る、タブ一覧が、emulator と同じく動く。画面の回転にも追従する。
- 静止したページでは CPU をほぼ使わない（Chrome 0%、tawc 0.1%）。720p30 の H.264 は落ちるフレーム無しで再生でき、Chrome が約 110%、tawc が約 13% を使う（`dev/www/play.html` が 10 秒ごとにフレーム数を HTTP のログへ送る）。
- 音: tawc fork に参照 fork の PipeWire ブリッジ（tawc-audio）を移した。rootfs に `pipewire pipewire-alsa pipewire-pulse wireplumber libpulse0` を入れると、Chrome の音が `Android audio output` を通って Android の AudioTrack（USAGE_MEDIA）で鳴る（`dev/www/sound.html` のボタンで 440Hz を鳴らす）。マイクは無い。
- 背景に回しても、Chrome はページを表示中とみなして動画を解読し続けていた（720p で約 30%、画面を消しても続く）。tawc は `suspended` を送るが、Chrome 159 はこれをページの非表示に結び付けない。そこでアプリが止まるとき（`onStop`）にブリッジの `window.visible` で窓を最小化し、戻るとき元の状態に戻す。背景では 1% 前後になり、ページは `hidden` になる（音の無い動画は Chrome が止め、戻ると再開する）。
- 画面の縁が赤紫に光るのは tawc のデバッグ機能（SHM のバッファを色で示す。debug ビルドだけ既定で有効）。設定の「Tint buffers based on type」で消える。
- Saya の Chrome が使わない部品を Linux から外す（`android-build/slim-rootfs.sh`、`rootfs-setup.sh` が呼ぶ。実機で /usr が 622 MB → 321 MB）。
  - Mesa の描画部品（mesa-libgallium、LLVM、z3 など約 210 MB）: Chrome は GPU を使えずソフトウェアで描き、libgbm しか読み込まない。libgbm1 は今の版で止める。
  - GTK 3 とその連れ（約 87 MB、32 パッケージ）: Chrome はファイル選択と印刷のときだけ GTK を読み込む。外すとファイル選択のボタンは何も出さない（Linux の中のファイルしか選べないので、もともと役に立たない）。印刷は Chrome 自身の画面で PDF に保存できる。
  - 追加の文字コード変換（libc-gconv-modules-extra の中身）: dpkg に入れさせない（libc6 がこのパッケージを求めるので、パッケージは残す）。
  - 実機で、720p30 の再生が外す前と同じだと確かめた（3 コマ落ち）。
  - X11 の部品（約 8 MB）は Chrome の本体が直接つないでいるので残す（Wayland で動いていても、無いと起動しない）。
- 横向きでは、ステータスバー・ナビゲーションバー・Saya のバーをすべて隠し、Chrome を画面全体（1280x548）に出す。端からのスワイプでシステムのバーが一時的に出る（最初のスワイプでホームに飛ばない）。Saya のバーは縦向きで出る。Android は一時的なバーの表示をアプリに知らせないので、バーをそれに合わせて出すことはできない（知らせる方式にすると、端からのスワイプがそのままホームに行く）。
- 端末がロック中やほかのアプリが前面のときに Chrome の窓ができると、Android が画面の起動を黙って止める。3 秒たっても画面ができなければ、「A window is ready」の通知を出し、タップで開く。
- `rootfs-run.sh` は、`TAWC_OP_TITLE=` を空で渡さないと、実行のたびにログ画面を前面に出す。
- Netflix: ログインして再生でき、絵も音も出る（Widevine は Chrome が自分で取ってくるものをそのまま使う）。統計表示（Ctrl+Alt+Shift+D）では AV1 の 1280x720・23.976fps、落ちたフレームは出だしの 18/1065。CPU は Chrome が約 100%、tawc が 16%、SurfaceFlinger が 17%。
- 経路 C（`--in-process-gpu`）: 参照 fork の libhybris パッチを、こちらの libhybris（tawc-13-Oct-2026-1）に合わせて当てた（`deps/libhybris` のブランチ `saya-in-process-gpu`、APK には入れていない）。rootfs の `/opt/hybris-trial` に置き、Chrome にだけ `HYBRIS_EGLPLATFORM_DIR` と `LD_LIBRARY_PATH`（`gl-shims` も含める）で渡した。GL は初期化でき `android_wlegl` のバッファも作られるが、Adreno 740 と Chrome 159 では SharedImage（BGRA_8888、DisplayRead|RasterWrite）を作れず、画面は空のまま。`--use-gl=angle --use-angle=gles` でも同じ。参照 fork の試し（Mali、Chromium 156）でも静止時の CPU が高くて見送られた道なので、ここで止める。

## 拡張の sideload（Android）

`android-build/saya-ext.sh` が、展開済みの拡張のディレクトリを CRX に詰めて rootfs の Chrome に入れる。tawc fork の中で、`rootfs-setup.sh` と同じ環境変数（`ANDROID_SERIAL`、`TAWC_INSTALL_ID` など）で動かす。

```sh
cd ../saya-tawc
../saya/android-build/saya-ext.sh add ~/src/ruby-captions/dist/extension   # 入れる・入れ直す
../saya/android-build/saya-ext.sh ls                                      # ID と版
../saya/android-build/saya-ext.sh rm <ID>
```

- Chrome 159 は `--load-extension` を受け付けないので、ブリッジと同じく強制導入のポリシー（`ExtensionInstallForcelist`）と rootfs の HTTP（`/srv/www/ext/`、`updates.xml`）で入れる。ブリッジもここに並ぶ。
- 鍵は拡張ごとに `dev/ext-keys/<name>.pem`（無ければ作る。git には入れない）。鍵が同じなら ID は変わらない。版は manifest の版に 4 桁目（詰めるたびに増える）を足すので、版を上げなくても更新として入る。
- 新しい拡張は、ポリシーを書くと Chrome がディレクトリの変化に気づいて数秒で入れる。更新は、Chrome が強制導入の拡張を数時間おきにしか確かめず、起動しても確かめないので、Chrome を止めて導入記録を消し（`forget-ext.py`。`chrome.storage` は残す）、同じ引数で起動し直して入れ直させる。消さないと前の service worker が残って古い background が動き続けるので、プロファイルの `Service Worker` も消す（サイトの service worker は次に開いたとき登録し直される）。
- kiosk の Chrome はセッションを書かず、起動し直すと新しいタブで戻る（`--restore-last-session` も `RestoreOnStartup` も効かない）。
- kiosk にはツールバーが無いので、Saya のバーのタブ一覧の「拡張…」から、拡張のポップアップや設定のページをタブで開く（ブリッジの `ext.list` と `ext.open`。一覧は `saya-ext.sh` が書く `/srv/www/ext/index.json`）。ポップアップは開いたタブ自身を「いま表示中のタブ」と取り違えるので、元のタブの ID を `?tab=` で渡す。拡張は `new URLSearchParams(location.search).get('tab')` があればそのタブを使う（Ruby Captions はそうしている）。
- rootfs の中の Chrome の DevTools（`--remote-debugging-port`）は、HTTP に応えない（未解決）。

## ほかの拡張から Saya に頼む

ブリッジの拡張（ID `oogkekedolpdokkkpfhihcdgokpkcjbg`。`dev/key.pem` で決まるので作り直さない）は、ほかの拡張からの `chrome.runtime.sendMessage(ID, {op, args})` を受ける（`onMessageExternal`。`externally_connectable` を書かないので、拡張からだけ届き、ウェブページからは届かない）。答えは `{ok, result | error}`。普通の Chrome ではブリッジがいないので、`sendMessage` が失敗する（そこで Saya の外と分かる）。

- `saya.hello` → `{saya: true, version, caps: ['display.brightness', 'audio.volume', 'display.keepOn']}`
- `display.brightness` `{value?}`: 窓だけの明るさ（`WindowManager.LayoutParams.screenBrightness`、0〜1）。システムの設定は変えず、Saya を出ると元に戻る。`value` を省くと今の値（窓で決めていなければ、システムの設定の目安）。
- `display.keepOn` `{value?}`: `true` の間は画面を消さない（窓の `FLAG_KEEP_SCREEN_ON`）。`false` で戻す。Saya を出ると元に戻る。答えは今の値（真偽値）。
- `audio.volume` `{value?}`: メディアの音量（`STREAM_MUSIC`、0〜1）。Android の音量表示は出さない（拡張が自分で出す）。答えは段階に丸めた後の値。

ブリッジは `{call, op, args}` でアプリに中継し、アプリが `{call, ok, result | error}` で答える（`SayaDevice.kt`）。`dev/probe-ext` は、入れると一通り問い合わせて、答えを rootfs の HTTP のログへ送る試し用の拡張。
