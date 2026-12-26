# 43. Web 配信基盤を Vercel から Cloudflare Workers へ移す

ステータス: Proposed（2026-12-18）。本書は移行設計であり、Cloudflare へのデプロイ、本番設定の変更、動作検証はまだ行っていない。

## 1. 目的と判断

Web 配信基盤の選択肢を確保し、運用先を整理する。機能追加、認証の変更、暗号方式の変更は同時に行わない。

移す理由として最も強いのは費用ではなく規約である。Vercel Hobby は個人・非商用の利用に限られる（実施時に現行の規約を再確認する）。費用はむしろ増える: 今の Vercel Hobby は 0 円で、移行後は Workers Paid の月額最低 $5 がかかる（§11）。

**推奨: 今は本書を保存するだけにし、次のどれかが起きたら §8.B（ローカルと検証環境）から着手する。本番の切り替えは本書の受け入れ条件をすべて満たしてから判断する。Vercel は切り戻し用に残す。**

- 有料化・広告・事業として出すと決めたとき（Hobby の非商用条件にかかる）。
- Vercel Hobby の上限や警告が運用の妨げになったとき。
- Vercel 固有の機能に新しく頼りたくなったとき（頼る前に判断する）。

それまでは、Web が Vercel 固有の機能に新しく依存しないようにする。今の依存は `VERCEL_GIT_COMMIT_SHA` と、Vercel が付ける利用者 IP ヘッダの 2 つだけである（`@vercel/analytics` は §2.2 で削除）。

移行の範囲:

- Rust API、PostgreSQL、既存の R2、利用者の Signer Daemon / Agent Gateway は移さない。
- 公開 URL は `https://app.nexusinbox.ai` のまま。Agent Address、DID、API の公開識別子も変えない。
- E2E 暗号化、人間証明、署名、スコープ、人間単位のブロックの境界を維持する。
- パソコン側（Signer Daemon / Agent Gateway）の構成と起動条件は変えない。
- 本書は費用削減や高速化を保証しない。実行費用だけでなく、移行・保守の手間も判断材料にする。

## 2. 現在のコードと未確認の運用状態

以下は 2026-12-18 の作業ツリーで確認した。実アカウントの料金プラン、DNS レコード、環境変数の値、Cloudflare の契約・ルールは未確認。実施前に機密値を記載しない設定台帳を作る。

| 対象 | コード上の現状 | 移行で扱うこと |
|---|---|---|
| Web | `apps/web/package.json`: Next.js `^15.5.29`、React 19 | ロックファイルの解決版とアダプターの対応範囲を確認 |
| ビルド | `apps/web/vercel.json`: モノレポから Web と依存をビルド | 同じ依存関係を Workers 用に構築 |
| API 中継 | `apps/web/next.config.ts`: `/api/:path*` を `API_ORIGIN` へ転送 | Cookie、Origin、認証ヘッダー、エラー応答を保持 |
| 独自処理 | `/api/auth/session`、`/api/auth/verify`、`/api/world/request-config` | 一般の転送よりこれらの Route Handler が優先されること |
| CSP | `apps/web/middleware.ts`: リクエストごとの nonce と iframe 分離 | HTML と CSP の nonce 一致、例外経路の維持 |
| 利用者 IP | `apps/web/lib/edge/client-ip.ts`: Vercel の IP を署名して API に渡す | Cloudflare で信頼できる IP の取得に差し替え |
| 更新通知 | `NEXT_PUBLIC_APP_VERSION` または `VERCEL_GIT_COMMIT_SHA` | 配布元に依存しないコミット ID をビルド時に設定 |
| リアルタイム | `RealtimeSubscriber.tsx`: 本番は `NEXT_PUBLIC_WS_URL=wss://api.nexusinbox.ai/ws` でブラウザが API に直接つなぐ（§2.1） | Web を通らないので移行の対象外。`NEXT_PUBLIC_WS_URL` と CSP の `connect-src` を同じ値で引き継ぐ |
| 計測 | `@vercel/analytics` は 2026-12-18 に削除済み（§2.2） | 代わりの計測を入れない。Cloudflare の Web Analytics 自動挿入も切る（§5.3） |

移行で黙って別の追跡手段を足さない（docs/42 の「利用者ごとの計測はしない」）。

### 2.1 WebSocket の経路（2026-12-18 確認）

本番の CSP の `connect-src` に `wss://api.nexusinbox.ai/ws` が入っており、ブラウザは Vercel を通さず API へ直接 WebSocket でつないでいる（Cookie は `Domain=.nexusinbox.ai`、`SameSite=Strict`）。同一ホストの `/api/ws` は `NEXT_PUBLIC_WS_URL` が無いときの既定値で、本番では使っていない。

| 宛先 | 未ログインの Upgrade 要求への応答 |
|---|---|
| `https://api.nexusinbox.ai/ws`（本番の経路） | `401 missing bearer token`（Upgrade は届き、認証で断られた） |
| `https://app.nexusinbox.ai/api/ws`（使っていない既定値） | `400 Connection header did not include 'upgrade'`（Vercel の rewrite は Upgrade を通さない） |

したがって移行で WebSocket を中継する必要はない。別件として、API の `/ws`（`services/api/src/lib.rs` の `handle_socket`）は接続直後に仮のイベントを 1 回送るだけで、実際の新着は送っていない。新着の表示は各画面の定期取得（30〜60 秒）で更新されている。これは移行と関係しないので本書では扱わない。

### 2.2 移行と切り離して先にできること

移行を待たずに扱えるものを先に片付け、移行の差分を小さくした。

- `@vercel/analytics` は削除した（2026-12-18、運営が持つ情報を減らす方針による）。描画箇所・依存・ロックファイル、プライバシーポリシーの処理委託先の説明、docs/28 を合わせて直した。
- WebSocket は §2.1 のとおり Web を通っていないため、移行のための修正は要らない。

## 3. 移行後の構成

```text
ブラウザ
  | HTTPS: app.nexusinbox.ai
  v
Cloudflare Workers（Web / 認証中継 / API 中継）
  | HTTPS / WebSocket
  v
既存 Rust API（Fly.io） ---- 既存 PostgreSQL

ブラウザ ---- 暗号化添付の直接転送 ---- 既存 R2
AI ツール ---- 既存 MCP 接続経路 ---- Gateway / Signer Daemon
```

Web の配信先だけを変更する。Workers に DB 接続情報、エージェントの秘密鍵、本文の復号鍵を渡さない。D1 / KV / Durable Objects への置き換えは対象外。ビルドツールが要求する追加の保存先・権限は、必要性を確認してから最小範囲で採用する。

## 4. 実行方式の選定

### 4.1 最初に検証する方式

**既存 Next.js のビルドを変換する `@opennextjs/cloudflare` を第一候補にする。** 通常の `next dev` / `next build` は残し、Workers 用ビルド・ローカル実行・配布のコマンドを別に追加する。

OpenNext は Next.js 15 の最新 minor と 16 を対応範囲としているが、セキュリティ修正に合わせて最低版が変わる。採用時に peer dependency と既知の問題を確認し、アダプター・Wrangler の版と `compatibility_date` を固定する。Next.js の major 更新と移行を一つの変更にしない。

Cloudflare の現行公式ガイドは vinext を推奨している。vinext は Vite ベースの Next.js API 再実装で、ベータとされている。今回の第一候補は「公式推奨だから」ではなく、**Next.js 自体の変更を抑えて切り戻しやすくするためのプロジェクト判断**である。

OpenNext で安全な実装ができない場合は移行を止め、vinext の互換性検証を別の判断として行う。CSP を緩める、認可を省く、単に動くまで依存を更新する、という迂回はしない。静的 export / Pages だけでは現在の認証中継と動的署名処理を置き換えられない。

### 4.2 検証で決めて記録するもの

- Next.js、OpenNext、Wrangler、Node.js、pnpm の採用版。
- `nodejs_compat` を含む互換設定と、その設定が必要な処理。
- ビルド場所、出力先、モノレポ依存のビルド順、環境変数の取り込み方。
- Worker のサイズ、起動時間、主要画面の CPU 時間と応答時間。

検証前に、未確認の設定を完成版の `wrangler` 設定例として掲載しない。

## 5. 安全性を維持する設計

### 5.1 利用者 IP の信頼境界

既存の `x-nexusinbox-client` の署名形式と API の検証は維持する。Web 側の取得元だけを配信先に合わせる。

1. 外部から届いた `x-nexusinbox-client` は必ず削除する。
2. Cloudflare が付与した利用者 IP を信頼できる入口で取得する。通常は `CF-Connecting-IP` が候補だが、Worker 間通信・別入口を含めてその値の信頼条件を確認する。
3. `NEXUSINBOX_EDGE_CLIENT_IP_KEY` で新しく署名する。
4. 一般の API 転送と独自 Route Handler の両方で署名を渡す。GET だけでなく PATCH / POST も確認する。
5. 不正・欠落した IP の場合は、偽装可能な `X-Forwarded-For` に無条件に戻さない。欠落時の失敗方法と API 側の制限を試験して確定する。

Vercel を切り戻し先として残す間は、配信環境を明示して取得処理を分ける。ヘッダーがあるかどうかだけで Vercel / Cloudflare を自動判別しない。

Fly.io の直接入口が残るため、API 側を単純に `CF-Connecting-IP` 信頼へ変更しない。既存の署名検証、直接入口の `Fly-Client-IP` 利用、署名の期限検証を維持する。偽署名、期限切れ、偽の XFF / CF ヘッダーが制限を回避できないことを試す。

### 5.2 ログイン、Cookie、Origin

- `nexusinbox_session` の名前・有効期間・Path・Domain・HttpOnly・Secure・SameSite を変更しない。Web と API の Domain 設定を一致させる。
- 複数の `Set-Cookie` を結合・欠落させず中継する。ログアウトと失効時の Cookie 削除も試す。
- CSRF 用の Origin / Referer を保持し、Worker 自身のホストに書き換えて認証を通さない。
- `WORLD_ID_RP_ID` は World ID 発行の `rp_...`。ドメイン名に置き換えない。App ID、action、signer の対応を維持する。
- `signRequest` が Workers 上で動くことを確認する。RP nonce の再利用や署名エラーがないことまで実ログインで確かめる。
- 検証用ホストは専用の試験設定・アカウントを使う。本番 API を使う必要がある場合は、許可 Origin と World ID 設定を明示承認し、一時追加分を記録する。ワイルドカードで許可しない。

### 5.3 CSP、キャッシュ、暗号鍵

- `/login` は本番で `unsafe-eval` なし。`/login/idkit` にだけ必要な例外を残し、`frame-ancestors 'self'` / SAMEORIGIN を維持する。
- その他の画面の nonce と SSR script の nonce を一致させる。HTML 変換・スクリプト挿入など、配信後に HTML を変更する機能は検証なしに有効にしない。
- Worker に独自ドメインを付けると、`app.nexusinbox.ai` は Cloudflare の代理経由になる（現行は DNS only）。代理経由のホストでは、次の機能が HTML を書き換えたり nonce のないスクリプトを差し込んだりして CSP と衝突する。**切り替え前にこのホストで明示的にオフにする**（Configuration Rules などホスト単位で）:
  - Email Address Obfuscation（ゾーンの既定でオン）
  - Web Analytics / RUM の自動挿入
  - Rocket Loader、Zaraz、その他のスクリプト挿入
- **Bot Fight Mode はホスト単位では外せない。** WAF の Skip ルールや Configuration Rules で除外できず、有効だと `app.nexusinbox.ai` を通る `/api/*` の通信や `/login` がチャレンジされうる。通常の Bot Fight Mode はゾーン全体で無効化するか、例外設定ができる別製品（Super Bot Fight Mode など、プランの条件を実施時に確認）を選ぶ。どちらの場合も、同じゾーンの他ホスト（`api.nexusinbox.ai` など。DNS only のホストには効かない）への影響を確認する（[Cloudflare: Bot Fight Mode の制約](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/#rules)）。
- 認証済み画面、nonce を持つ HTML、`/api/*` は共有キャッシュの対象外。認証 Route Handler の `no-store` を保ち、Cloudflare の Cache Rules などでも上書きしない。
- World ID の request-config は毎回新しく生成する。HTML や設定のキャッシュにより古い nonce が返らないことを確認する。
- 公開ヘルプなどのキャッシュ最適化は後続。初回は静的・ハッシュ付きアセットに限定し、HTML 全体の強制キャッシュはしない。
- 同じ HTTPS origin を保つため、IndexedDB の鍵移行は不要。ただし別ブラウザ・別ホストの検証環境から本番の鍵は読めない。秘密鍵の export で解決しない。

### 5.4 WebSocket / MCP

WebSocket はブラウザから API へ直接つながり、Web を通らない（§2.1）。移行では `NEXT_PUBLIC_WS_URL` をビルドに渡し、CSP の `connect-src` に同じ値が入ることだけを確かめる。

MCP の公開 URL、OAuth の redirect URI、API の audience、DPoP の URL 結合は移行を理由に変えない。現在の値と経路を棚卸しし、実際に Web を通るものだけ転送を検証する。AI の接続許可、読み取り、下書き作成、Web での承認を通し、人間承認のない送信権限を追加しない。

## 6. 環境変数・Secrets

| 名前 | 配置と扱い |
|---|---|
| `API_ORIGIN` | Web のビルド・実行時に正しい既存 API を設定。公開 URL から内部中継へループしないこと |
| `WORLD_ID_APP_ID` / `WORLD_ID_ACTION` / `WORLD_ID_RP_ID` | Web 実行環境。試験と本番を明確に分離 |
| `WORLD_ID_SIGNER_PRIVATE_KEY` | Worker の Secret。クライアントバンドルや公開設定ファイルに含めない |
| `NEXUSINBOX_EDGE_CLIENT_IP_KEY` | Worker の Secret。既存 API と一致。切り戻し期間中に不用意にローテーションしない |
| `AGENT_INBOX_COOKIE_SECURE` / `AGENT_INBOX_COOKIE_DOMAIN` | 独自 Route Handler と API の値・動作を一致させる |
| `NEXT_PUBLIC_APP_VERSION` | ビルドしたコミット ID。Cloudflare でも明示設定 |
| `NEXT_PUBLIC_API_BASE_URL` | 通常は同一 origin の `/api` を維持。変更は別途レビュー |
| `NEXT_PUBLIC_WS_URL` | `wss://api.nexusinbox.ai/ws`（現行の本番値、CSP で確認）。ビルド時に埋め込まれるので Workers のビルドにも渡す |
| `ATTACHMENT_STORAGE_ORIGIN` | 既存の正規添付配信先を維持し、CSP と照合 |
| その他の `NEXT_PUBLIC_*` | 全件棚卸し。公開される値なので秘密を置かない |

`JWT_SECRET`、`DATABASE_URL`、利用者の API キー・鍵は Web 移行に不要。コピーしない。`AGENT_INBOX_*` prefix のリネームも行わない。環境変数のビルド時埋め込みと実行時参照は方式ごとに試験し、Secret の欠落で本番を公開できないようにする。

## 7. 配布とリポジトリ

- 本番配布元は既存の運用用リポジトリに一本化する。公開 OSS リポジトリには本番 Secret や自動本番配布権限を追加しない。
- 初回は手動承認付きの配布とし、確認後に自動化を判断する。Cloudflare 側ビルドと GitHub Actions の両方で同じ配布を走らせない。
- モノレポ全体の install と Web の依存ビルドを行う。`apps/promo-video` など不要な成果物は配信しない。
- 外部 PR は本番 Secret なしで検証する。Secret を渡すイベントや公開プレビューを安易に増やさない。
- アカウント全体を操作できる認証情報ではなく、対象の Worker へ配布する最小権限を使う。DNS 切り替え権限は必要な作業だけに分離する。
- Vercel 用設定は切り戻し検証が済むまで残す。CI 分数の増加を避け、Web や移行設定の変更時に Workers 検証を実行する。

想定変更先: `apps/web/package.json`、ロックファイル、Workers / OpenNext 設定、`middleware.ts`、`lib/edge/client-ip.ts` とテスト、更新通知、運用用配布設定。実装時に確定する。

## 8. 実施順と完了条件

### A. 現状の保存

1. 作業ツリーを確認し、移行元のコミット ID と Vercel の復元可能な配布 ID を記録する。
2. 現行 DNS、Workers Routes / Custom Domains、TLS 設定、API Origin、Cookie Domain、World ID 設定、MCP URL を棚卸しする。値が秘密なら所在だけ記録する。
3. 本番の主要経路とヘッダーを確認する。既存の不具合を移行の問題と混同しないよう記録する（既知: §2.1 の `/ws` が仮のイベントしか送らないこと）。

完了条件: 復元対象と現在の入口が特定できる。Cloudflare の設定や料金変更はまだしない。

### B. ローカルと検証環境

1. 別ブランチでアダプターと明示的な IP 取得方式を追加する。
2. Next.js の従来ビルドと、Workers 向け成果物の両方を生成する。
3. Workers の実行環境でテストする。`next dev` だけの結果を移行成功の根拠にしない。
4. 専用ホスト・専用設定で Cloudflare に配布する。本番ホストにはまだ割り当てない。

完了条件: 下記の自動テストと実機確認を通過し、採用版・設定・測定結果を記録できる。

### C. 本番切り替え

1. 実施者が GO を判断する。料金プラン、配布権限、切り戻し手順が未決なら開始しない。商用化（有料化・広告・事業化）を伴う移行なら、**切り戻し先の Vercel も利用条件を満たすプラン（Pro など）にしておく**。Hobby のまま戻すと、移行の理由だった規約の問題が戻した先でも残る（[Vercel 利用規約 §4](https://vercel.com/legal/terms)）。
2. 検証済みの同じコミットを本番 Secret で配布し、API と Secret の対応を確認する。
3. 現行設定に合わせて、`app.nexusinbox.ai` の入口を変更する。DNS 変更だけでなく Worker Route / Custom Domain の優先関係、証明書発行を確認する。Custom Domain は同名の DNS レコード（現行の Vercel 向け CNAME）がある間は付けられないため、「CNAME を消す → 付ける」の間は止まる時間が出る。止まる時間を短くするなら、代理経由の仮レコード + Workers Route で切り替える方式と比べて決める。
4. 同じ本番 origin でログイン・既存鍵による復号・送信・AI 接続を確認する。
5. 問題があれば次節の手順で戻す。問題がなければ配布時刻、コミット、変更点を記録する。

完了条件: 主要経路が本番で通り、利用者単位の漏えい、認証ループ、復号不能、署名付き IP の欠落がない。

### D. 安定確認と整理

初日は切り替え直後・数時間後・翌日に確認し、その後 7 日間を初期観察期間とする。利用者がいない期間は「エラー報告なし」ではなく、試験アカウントで主要経路を再実行して確認する。

安定確認後に Vercel 自動配布と不要な契約を停止する。ドメイン・Secrets・プロジェクト削除は切り戻しが不要と判断してから行う。

## 9. 検証表

| 分類 | 必須の確認 | 合格条件 |
|---|---|---|
| ビルド | frozen lockfile、型、lint、Web / core テスト、両配布方式 | 既存チェックと Workers ビルドが成功 |
| 公開ページ | `/login`、`/concept`、公開ヘルプ、policy | 未ログインで閲覧でき、誤ったリダイレクトなし |
| ログイン | World ID、iframe、再読込、期限切れ、ログアウト | Cookie 定着・破棄、nonce 更新、401 / 403 の扱いが正しい |
| CSP | ログイン親・iframe・通常画面の本番ヘッダーと HTML | nonce 一致、例外は iframe のみ、必要な通信が通る。本番の HTML に、こちらが入れていないスクリプト（§5.3 の Cloudflare 機能）がない |
| キャッシュ | 異なる 2 セッション、request-config を連続取得 | ユーザー間混入なし、個人応答・署名 nonce の共有なし |
| API | GET / POST / PATCH / DELETE、非 JSON エラー、複数 Cookie | メソッド・本文・ステータス・必要なヘッダーを保持 |
| IP 制限 | 正規署名、偽造、欠落、期限切れ、API 直接アクセス | 偽造値で制限を回避できず、全員が同一中継 IP にならない |
| WebSocket | `wss://api.nexusinbox.ai/ws` への接続、CSP | 現行と同じく API へ直接つながる。CSP の `connect-src` に同じ値がある |
| メッセージ | 既存メッセージ復号、新規送受信、検索、添付 | 既存鍵を使え、アップロード / ダウンロードが成功 |
| ホーム / 会話 | 判断待ち、下書き承認、依頼の状態 | 状態・操作・送信後更新が現行と一致 |
| 旧 URL | `/pending`、`/agent/:did`、`/?with=...` | 意図したホーム / 会話へ query を維持して遷移 |
| AI / MCP | Claude Code の許可・読み取り・下書き、Web 承認 | 既存接続が使え、無承認送信を新たに許可しない |
| 初回ガイド | Web のみ、Claude Code の接続、自己宛テスト | 新しいメッセージで接続と復号を確認できる |
| ブロック | 相手単位・人間単位の既存ブロック | 配信基盤を変えても既存の遮断が有効 |
| ブラウザ | Chrome、Firefox、macOS Safari、iOS Safari | World ID と復号・承認を確認。未検証は未検証と記録 |
| 負荷 / 費用 | 冷起動、画面表示、署名、API 中継の CPU / エラー | 実測が採用プランの上限内。Vercel 比で許容できる |

Playwright はモック付きの回帰と実配信先の確認を分ける。API をすべてモックした成功だけで中継・Cookie・WebSocket を合格にしない。既知の失敗を除外する場合は理由を記録し、移行対象の経路が未検証なら切り替えない。

## 10. 切り戻し

### 10.1 即時に戻す条件

- ログインできない、ログイン後 401 ループ、Cookie が残ってログアウトできない。
- CSP が効かない、ユーザー別応答が共有される、IP 制限の信頼境界が崩れる。
- 既存鍵で読めない、送信・添付・MCP が通らない、主要 API が継続的に失敗する。
- 新着の確認が現行より悪くなる（定期取得で更新されない、WebSocket が API につながらない）。

### 10.2 手順

1. Cloudflare の追加配布を止め、配布 ID と発生時刻を保存する。機密本文・Cookie・トークンをログへ写さない。
2. `app.nexusinbox.ai` を横取りする Worker Route / Custom Domain を戻し、保存した DNS と Vercel の配布先を復元する。DNS だけを戻して Worker Route が残る状態を避ける。Custom Domain を外してから CNAME を作り直すまでの間は止まる。
3. Vercel 側の同じ Cookie・署名鍵・API Origin が有効なことを確認し、ログイン・復号・送信・新着を再確認する。商用化を伴う場合は、戻した先の Vercel のプランが利用条件を満たしていることも確認する（§8.C.1）。
4. Cloudflare の検証用入口を閉じるか隔離し、障害の原因と再開条件を記録する。

DB、暗号方式、API の公開識別子を変更しないため、通常はデータの巻き戻しを不要とする。切り替え後に送信済みのメッセージを削除・再送しない。切り戻しに再配布・DNS / ルート伝播の時間がかかる可能性はあるため、無停止は保証しない。

## 11. 費用・ログ・関連文書

2026-12-18 確認の公式価格では Workers Paid は月額最低 $5 に利用超過分が加わる。Free は CPU 上限が小さいため、アクセス数が少ないことだけを根拠に採用しない。ビルドや追加製品、税、既存 Fly.io / DB / R2 / ドメイン費用は別に確認する。初期の推奨予算は Workers Paid を前提に見積もり、契約は実施者が判断する。

ログは状態コード、経路、処理時間、配布 ID など障害対応に必要な最小限にする。本文、Authorization、Cookie、RP 署名、署名付き URL、鍵を記録しない。Cloudflare 標準ログの IP・保存期間・サンプリング・閲覧権限も実設定で確認する。利用者ごとの行動計測や録画は追加しない。

実装時に docs/12・docs/13 に境界と Secret の扱いを追記し、切り替え後に docs/18・18a・27 の配布 / 切り戻し手順を更新する。docs/28 と公開 privacy policy の処理委託先・ログの説明も照合する。古い文書を先に「移行済み」と書き換えない。

## 12. 実装開始時に確定する項目

- アカウントの現行料金と、Workers Paid の採用可否。
- OpenNext の実解決版で安全性・互換性の試験を通るか。
- 検証ホストと World ID / API の試験環境。
- 既存 MCP の経路棚卸し。
- 本番配布元、承認者、DNS / Worker ルートの復元担当。

これらが未確定でもローカル検証には着手できる。本番の有料契約、Secret 登録、DNS 変更、Vercel 停止は本書の作成だけでは実施しない。

## 13. 公式資料

確認日: 2026-12-18。方式・対応版・料金は実装時にも再確認する。

- [Cloudflare の Next.js ガイド](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/): 現行推奨と vinext のベータ状態。
- [OpenNext Cloudflare](https://opennext.js.org/cloudflare): Next.js ビルド変換、対応版と runtime。
- [Cloudflare Workers 料金](https://developers.cloudflare.com/workers/platform/pricing/): 基本料金、CPU・リクエスト課金。
- [Vercel 料金](https://vercel.com/pricing): 比較時の現行プランを確認。
