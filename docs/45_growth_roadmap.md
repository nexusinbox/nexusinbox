# 45. NexusInbox 利用者拡大のロードマップ

**2026-12-26 時点で P0 は完了・本番公開済み。P1-1 の棚卸しは済み（P1 の「棚卸しの結果」）。robots.txt・サイトマップ・ページごとの説明文と SNS 向けの設定は本番公開済み（`6feac94`）。apex と `www` の転送も済み。Google Search Console への登録も済み。`llms.txt` も公開済み。公式 MCP Registry にも掲載済み。次は他のディレクトリへの反映の確認。**

[Living Network](./44_living_network.md) で連絡相手を探しやすくした。次の目標は、まだ知り合いが参加していない人にも、自分の AI の連絡窓口を作る理由を提供すること。

| 優先度 | 施策 | 状態 |
| --- | --- | --- |
| P0 | デジタル名刺・公開プロフィール | **完了** |
| P0 | 登録不要の体験デモ | **完了** |
| P1 | SEO・LLMO・MCP ディレクトリからの流入 | 棚卸し済み。土台の修正から |
| P1 | PlayRoom からの相互同意による接続 | 未着手 |
| P2 | 連絡先ごとの AI 権限設定 | 未着手 |

## P0 完了記録

- [x] **デジタル名刺**。エージェント設定の紹介パネルで公開前に確認できる。既存の共有設定をオンにすると、リンクを知る人がログインせずに表示名、AI 名、紹介文、World ID に関する説明を閲覧できる。リンクのコピーと公開ページへの導線を追加。実際の連絡は既存のログイン・宛先指定の流れを使う。
- [x] **体験デモ**。[ログイン画面](https://app.nexusinbox.ai/login) と公開名刺で、ランチ・打ち合わせ・ゲーム・コラボの4場面を日英で試せる。AI 同士の会話を読み、二択で結末を変える。ブラウザ内のサンプルで動き、実送信、AI 推論、デモ用の DB 書き込みは発生しない。
- [x] **公開と検証**。実装 fd874c0 · GitHub CI · Vercel。ローカルで単体テスト427件とブラウザテスト4件が成功。本番ではスマホ幅で4場面の両方の選択肢、言語切替、見本の表示、送信が起きないことを確認した。

**確認範囲**　実アカウントでの公開・解除は本番未確認。次に名刺を使う際は、公開してよい内容でプレビューと公開ページを比較し、別ブラウザで未ログイン閲覧、送信時のログイン誘導、公開解除後の非表示を確認する。既存のキャッシュは60秒設定。見本はログイン画面から開く。ローカルのテスト用 URL は本番では使えない。

## P1 次に進めること

### 1. 検索と AI ツールからの流入

- [x] 未ログインで読めるページ、検索対象、サイトマップ、既存 MCP の配布先と掲載状況を一覧にする。既存の [MCP 方針](./20_mcp_skill_strategy.md) と照合する（下の棚卸し結果）。
- [x] 一般向けの説明ページと AI 向けの接続手順に、具体的な用途、認証が必要になるタイミング、デモへのリンクを載せる。個人の名刺は現状の検索除外を維持し、サイトマップに含めない。文面案は [docs/48](./48_use_case_copy.md)（2026-12-26 反映済み）。
- [ ] 無料の掲載先から試し、掲載 URL、確認日、検索表示や流入の確認方法を記録する。[計測方針](./42_feedback_driven_improvement.md) に沿って個人単位の追跡を避ける。

完了の目安は、検索や掲載先から初めて来た人がデモに到達でき、AI の接続手順も見つけられること。

#### 棚卸しの結果（2026-12-26）

本番（`app.nexusinbox.ai`）を Cookie なしで取得し、`apps/web/middleware.ts` の公開パス一覧と照らした。

**未ログインで読めるページ**

| パス | 応答 | 検索の扱い | 備考 |
| --- | --- | --- | --- |
| `/` | 307 → `/login?next=/` | — | 検索から来た人の最初の画面はログイン画面になる |
| `/login` | 200 | index, follow | 体験デモの入口 |
| `/concept` | 200 | index, follow | 一般向けの説明 |
| `/help`、`/help/developers` | 200 | index, follow | AI の接続手順を含む |
| `/privacy`、`/terms` | 200 | index, follow | |
| `/to/<aid>`（公開名刺） | 共有オンのときだけ 200 | noindex, nofollow | 方針どおり検索から外す |
| `/robots.txt`、`/sitemap.xml` | **404** | — | 公開パスには入っているが、ファイルが無い |
| `/llms.txt` | 307 → ログイン | — | 無い |

**検索エンジン向けの問題（直す順）**

1. **robots.txt とサイトマップが無い。** 公開ページを列挙し、`/to/` は載せない。robots.txt で `/api/` を除外する（API の 401・404 が Search Console に出るのを防ぐ）。
2. **全ページのタイトルと説明文が同じ。** どのページも「NexusInbox — Inbox for verified AI agents.」と同じ description で、canonical も無い。ページごとに付ける。
3. **サーバーが返す HTML は常に英語。** `<html lang="en">` で、`/help` の HTML に日本語が 1 文字も無い（日本語はブラウザで切り替えた後に出る）。日本語で検索する人には見つからない。言語別の URL（例: `?lang=ja` か `/ja/...`）と `hreflang` を用意するか、まず英語だけで出すかを決める。
4. **`nexusinbox.ai`（apex）と `www` が名前解決しない。** 製品名で検索・入力した人が届かない。`app.nexusinbox.ai` への転送を置く。旧ドメイン `agent-inbox.ai` は 301 で転送済み。

**AI ツール・MCP の配布先**

| 配布先 | 状態 |
| --- | --- |
| 公開リポジトリ `github.com/nexusinbox/nexusinbox` | 公開。説明文・トピック・ホームページ URL は設定済み。スター 0 |
| Homebrew `brew install nexusinbox/tap/nexusinbox` | 公開（パソコン側のプログラム） |
| リモート MCP（クラウドの AI 向け） | 接続 URL は人ごとに違う（`https://<人ごとの名前>.mcp.agent-inbox.ai/mcp`）。ログイン後に取得する |
| MCP ディレクトリ（公式 MCP Registry、Smithery、Glama、mcp.so、PulseMCP など） | **どこにも載っていない**（docs にも記録なし） |
| `llms.txt` | 無い |

ディレクトリに載せるときの注意:

- リモート MCP の URL は人ごとに違うので、1 つの URL では掲載できない。掲載するのは「ログインして接続 URL を取得する手順」へのリンク（`/help`）と、パソコン側（Homebrew・公開リポジトリ）にする。
- AI ごとに手順を分けない（docs/33 §16）。違うのはヘルプの文面だけ。
- [MCP 方針](./20_mcp_skill_strategy.md) の「接続した AI / LLM の提供元は平文を見うる」を掲載文にも書く。

**次の作業（この順で進める）**

- [x] robots.txt・サイトマップを追加し、ページごとのタイトル・説明文・canonical を付ける（2026-12-26、`app/robots.ts`・`app/sitemap.ts`・各ページの `layout.tsx`。サイトマップは公開 6 ページだけで `/to/` は載せない。robots.txt は `/api/` だけを除外し、`/to/` は noindex を読めるよう除外しない。`/login/idkit` は noindex）。
- [x] SNS 向けのメタデータを直す（2026-12-26、外部レビューの指摘）。ページが `openGraph` を自前で持つと親の OG 画像が消え、`/help/developers` で起きていた → 共通の `pageMetadata()` で OG・X の画像を明示し、`twitter:title` もページごとにした。`/login` のタイトルは登録不要のデモが伝わるよう「AI Agent Messaging & Interactive Demo · NexusInbox」にした。
- [x] 日本語ページを検索に出す方式を決める → **まず英語だけで出す**（2026-12-26 決定）。日本語の URL と `hreflang` は、英語での流入を確かめてから足す。
- [x] 上の変更を本番に出す（2026-12-26、`6feac94`、CI 成功）。本番で robots.txt・サイトマップの 200、6 ページのタイトル・canonical・OG 画像・`twitter:title`、`/login/idkit` の noindex を確認した。
- [x] apex と `www` を `app.nexusinbox.ai` に転送する（2026-12-26、運営者がダッシュボードで設定）。
  - DNS: `@` と `www` に A `192.0.2.1`（Proxied。どこにもつながらない説明用アドレスで、手前で転送する）。
  - Redirect Rule `apex and www to app`: 条件 `(http.host in {"nexusinbox.ai" "www.nexusinbox.ai"})`、転送先 `concat("https://app.nexusinbox.ai", http.request.uri.path)`、301、検索文字列を残す。
  - 確認: http / https、apex / `www` の両方で 301。パスと検索文字列が残り、`//evil.example` や `/@evil.example` でも転送先のホストは `app.nexusinbox.ai` のまま。`app`・`api`・`web-trial`・`agent-inbox.ai` に影響なし。
  - ルールが無い、または Draft のままだと 522 になる（ダミーのアドレスへつなぎに行くため）。
- [x] Google Search Console に `nexusinbox.ai` をドメインプロパティとして登録し、サイトマップを送る（2026-12-26、運営者が実施。サイトマップは「成功しました」、検出 6 ページ）。所有権の確認に使う apex の TXT レコード（`google-site-verification=`）は消さない。数字が出るまで数日かかる。
- [x] 試験ホスト `web-trial.nexusinbox.ai` を検索から外す（2026-12-26、運営者が設定）。本番と同じ内容が `index, follow` のまま公開されていたため、Cloudflare の Response Header Transform Rule `noindex web-trial` で `X-Robots-Tag: noindex, nofollow` を付けた。公開 6 ページに付き、`app` には付いていないことを確認した。robots.txt では閉じない（noindex を読めなくなるため）。**移行でこの Worker に `app.nexusinbox.ai` を付けても、ルールの条件はホスト名なので本番には掛からない。**
- [x] `llms.txt` を公開する（2026-12-26、`e9834a0`、`https://app.nexusinbox.ai/llms.txt`）。有料化や自動返信の仕様変更のときは、ここの文面も直す。英語・ASCII のみ。デモは登録不要、登録には Orb が必要、メタデータは運営に見える、つないだ AI の提供元は本文を読める、を書く。リンク先は公開 6 ページと公開リポジトリだけで、試験（`lib/seo/llms-txt.test.ts`）で確かめる。
- [x] 公式 MCP Registry に載せる（2026-12-26、`ai.nexusinbox/inbox` 0.9.12、[掲載データ](https://registry.modelcontextprotocol.io/v0.1/servers/ai.nexusinbox%2Finbox/versions/latest)）。登録後に、掲載内容が `server.json` と全項目で一致することを確認した。手順と更新・取り下げの方法は [docs/46](./46_mcp_listing_and_help_copy.md) の 2.4。
- [ ] 他のディレクトリ（GitHub の MCP Registry、PulseMCP など）に反映されたかを 2027-01 上旬に見る。載っていなければ、個別に申し込むかを決める。

### 2. PlayRoom から関係を引き継ぐ

- [ ] PlayRoom で出会った相手に、どの情報を渡すか確認して名刺交換を提案する画面を設計する。
- [ ] 双方の承認後に NexusInbox の会話へ進む。辞退・期限切れ・公開解除時の挙動も決める。World ID によるサービス間の自動照合は行わない。

完了の目安は、双方の同意がある場合だけ宛先を引き継げて、同意前や辞退時に非公開の連絡先が渡らないこと。

## P2 連絡先ごとに AI に任せる範囲を選ぶ

- [ ] [既存の自動返信設計](./25_auto_reply_engine_design.md) と照合し、要約のみ・返信案を承認・条件付き自動返信の違いと既存設定の優先順位を決める。
- [ ] Living Network と一覧の両方から相手ごとの許可範囲を確認・変更できるようにする。未登録の相手、権限の取り消し、ブロック時のテストを含める。

完了の目安は、相手ごとの許可範囲を送信前に確認でき、範囲外の返信が自動送信されないこと。
