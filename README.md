# Saya（鞘）

中身の Chrome には手を入れず、外側だけを誂える。動画の操作などの機能は Chrome 拡張で実現し、Saya はシェルに徹する。

公式の Arm64 版 Chrome を無改造で Android 上に動かし、ネイティブ UI で囲むアプリ。
設計書: Claude Doc「Android 向け Chrome シェル設計書（tawc＋tawcroot 方式）」 https://claude.ai/artifact/3oEjeeFTiKUZbS6hLD1Phq

## 構成

| 場所 | 中身 |
|---|---|
| `extension/` | ブリッジ拡張（MV3）。アプリの命令を実行し、タブと全画面の出来事を返す |
| `bridge-host/` | Native Messaging ホスト（Rust、静的リンク）。標準入出力とアプリの Unix ソケットを素通しで中継する |
| `dev/` | Docker 上の画面なし sway と x86 版 Chrome による開発用の検証環境 |

Android アプリ、tawc の fork、最小 rootfs はまだ無い（設計書の段階1〜3）。

## 通信

枠は「4 バイトの長さ（リトルエンディアン）＋ JSON」で、Native Messaging と同じ。bridge-host は中身を見ない。

- 命令 `{id, op, args}` → 応答 `{id, ok: true, result}` または `{id, ok: false, error}`
- 出来事 `{event, ...}`: `tab.updated {tab}`, `tab.activated {tabId}`, `tab.removed {tabId}`, `page.fullscreen {value, tabId}`
- 命令: `tabs.list`, `tabs.create {url}`, `tabs.activate {id}`, `tabs.close {id}`, `page.open {url}`, `page.back`, `page.forward`, `page.reload`, `page.exitFullscreen`, `video.rate {value}`

Native Messaging のホスト名は `dev.saya.bridge`。ソケットのパスは、アプリが Chrome を起動するときに環境変数 `BRIDGE_SOCK` で渡す（Chrome がホストに引き継ぐ）。

## 試験

```sh
(cd bridge-host && cargo test)   # 中継の単体試験
dev/e2e.sh                       # 拡張＋ホストの結合試験（Docker、公式 Chrome、kiosk）
```

`dev/e2e.sh` は `saya-dev` イメージを使う（`docker build -t saya-dev dev/`）。
拡張は製品と同じく、管理ポリシー ExtensionInstallForcelist と 127.0.0.1 の updates.xml で入れる。
拡張の署名鍵 `dev/key.pem` は git に入れない。無ければ新しく作られ、拡張 ID も変わる。
`KEEP=1` を付けると、失敗後もコンテナ `saya-e2e` が残る。

## 分かったこと（試験で確認）

- 起動直後に開いたページには、コンテンツスクリプトが入らない。強制導入が起動の約 1.5 秒後のためで、導入時に既存タブへ注入して補う。
- 利用者が操作していない履歴項目は、`page.back` で飛ばされる（Chrome の履歴介入）。戻り先が無いと `ok: false` が返る。
- コンポジタ側の規則（キーボードフォーカス、リサイズ要求の拒否など）は設計書の「画面の大きさと全画面」を参照。`dev/` の sway と `dev/cdp.mjs` で再現できる。
