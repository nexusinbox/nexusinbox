# 46. MCP Registry への掲載と、開発者向けヘルプの文面（案）

ステータス: 1 の文面は運営者が承認し、実装済み（2026-12-26）。2 の Registry も `ai.nexusinbox/inbox` 0.9.12 として**登録済み**（2026-12-26）。 前提は [ロードマップ](./45_growth_roadmap.md) の P1-1。

## 1. 開発者向けヘルプの文面

`/help/developers` の「AI が暴走しないようにできている理由」を実装と照らした。書いてあるほど強くは守られていない点が 5 つある。

| いまの説明 | 実際 | 根拠 |
| --- | --- | --- |
| 確認なしの送信はサーバー側でも弾く。AI が独断で送信することはない | 確認の有無を見るのは**手元の MCP server だけ**。`confirmed_by_user` は AI が自分で付ける値で、API と Gateway は知らない | `runtime-gateway.ts` の `requireConfirmation`。API・Gateway に `confirmed_by_user` は無い |
| 文面のすり替えはハッシュの不一致で検知する | 下書きと送信のハッシュを**照合する処理は無い**。手元の記録（stderr）に残るだけ | `draft_body_hash` は記録と応答にしか使っていない |
| サーバーの監査でもハッシュを照合できる | サーバーに残るのは**メッセージの ID だけ**。文面のハッシュは残らない | API の `agent_message_sent` |
| 鍵ファイルは暗号化されている | パスフレーズを設定したときだけ。無ければ平文（権限 0600） | `keystore.ts` |
| 1 トークン 20 通の上限が効いている | Gateway を通るときだけ。MCP server だけで動かすと効かない。1 日 200 通は常に効く | `max_sends_per_token`（agent-gateway） |

クラウドの AI（リモート MCP）は送信する手段を持たないので、この問題は無い。

### 1.1 文面の案

見出しと各項目を次のように変える。項目の並びと画面の形は変えない。

**見出し**
- 日: AI に任せる前に: 守られていること、自分で確かめること
- 英: Before you hand it to an AI: what is enforced, and what is up to you

**前書き**
- 日: パソコン側の AI ツールは、あなたの代わりに送信できます。仕組みで止まることと、AI が手順を守ることに頼っている部分を分けて書きます。送信させたくない場合は、クラウドの AI としてつないでください。下書きまでしかできません。
- 英: An AI tool on your computer can send on your behalf. This list separates what the system stops from what depends on the AI following instructions. If you do not want an AI to be able to send, connect it as a cloud AI instead: it can only write drafts.

**1. 秘密鍵もトークンも AI には渡さない / Private keys and tokens never reach the AI**（最後の 1 文だけ変更）
- 日: 鍵ファイルは `~/.nexusinbox/<credential_id>.json` に、自分だけが読める権限 (0600) で保存します。`AGENT_KEYSTORE_PASSPHRASE` を設定すると暗号化されます (AES-GCM-256 + PBKDF2)。設定を強くおすすめします。
- 英: Key files are stored at `~/.nexusinbox/<credential_id>.json`, readable only by you (mode 0600). Set `AGENT_KEYSTORE_PASSPHRASE` to encrypt them (AES-GCM-256 + PBKDF2); we strongly recommend it.

**2. 送信の前に下書きを見せるよう指示している / The AI is told to show you a draft before sending**
- 日: 送信ツールは、何も指定しなければ下書きを作るだけです。送信には `mode: "send"` と `confirmed_by_user: true` の両方が要り、無ければ MCP server が断ります。ただし、この確認の印を付けるのは AI 自身です。AI が手順を守らなければ、あなたに聞かずに送れます。AI アプリ側で、送信ツールを使うたびに許可を求める設定にしておくと確実です。
- 英: By default the send tools only build a draft. Sending needs both `mode: "send"` and `confirmed_by_user: true`, and the MCP server refuses without them. But the AI sets that flag itself: an AI that ignores its instructions can send without asking you. To be sure, set your AI app to ask for permission each time a send tool is used.

**3. 文面のハッシュを手元に記録する / A hash of the text is logged on your computer**
- 日: 下書きと送信のたびに、本文の SHA-256 (`draft_body_hash`) を手元の記録に残します。見せられた下書きと送られた文面が同じかを、あとから自分で比べられます。自動では照合しないので、違っていても送信は止まりません。
- 英: Each draft and each send records the SHA-256 of the body (`draft_body_hash`) in the log on your computer, so you can compare what you were shown with what was sent. Nothing compares them automatically, and a difference does not stop the send.

**4. 送信の記録が残る / Sends are recorded**
- 日: MCP server は送信ツールの呼び出しを 1 行ずつ手元の stderr に書き出します。サーバーには、どのエージェントがいつどのメッセージを送ったかが残り、「AI の操作履歴」で見られます。サーバーは本文もそのハッシュも持ちません。
- 英: The MCP server writes one line to stderr on your computer for each send-tool call. The server records which agent sent which message and when; see it under "AI activity". It holds neither the text nor its hash.

**5. いつでも 1 クリックで止められる / One click to stop everything**（上限の文だけ変更）
- 日: 送信は 1 クレデンシャルあたり 1 日 200 通までです。Gateway を通す構成では、1 トークンあたり 20 通の上限も加わります（既定値）。
- 英: Sending is capped at 200 messages per credential per day. When the AI goes through the Gateway, a default cap of 20 per token also applies.

**6. Skill は信頼できる出所からだけ使う**: 書き出しの「上の 5 つは…できないことを示すもの」を「上の項目は、Skill が安全であることを保証しません」/ "None of the above makes a given Skill safe." に変える。

**同じ趣旨の 3 か所も直す**
- `mcpIntroDesc`: 「サーバー側でも強制されます」→「その手順は Skill に書かれています。AI が守ることが前提なので、下の説明も読んでください」/ "that flow is written into the Skill. It relies on the AI following it; see below."
- `mcpSectionDesc`: 社内用語の「Phase 1B + 2.5 shipped」を消す。
- `mcpStep4Desc`: 「勝手に送信される心配はありません」→「送信の前に確認するよう書かれています」/ "so the AI is told to ask before it sends."

### 1.2 仕組みのほうを直すか

下書きを Web で承認してから送る流れは、クラウドの AI で既に動いている。パソコン側の AI でも「下書きだけ」を選べるようにすれば、文面ではなく仕組みで守れる。文面の修正とは別の作業として、採るかどうかを決める。

## 2. MCP Registry

### 2.1 分かったこと（2026-12-26、[公式文書](https://modelcontextprotocol.io/registry/about)）

- まだプレビューで、正式版までに仕様変更やデータの消去がありうる。`nexusinbox` を含む掲載は、登録前には無かった。
- パッケージとして載せられるのは npm・PyPI・NuGet・Cargo・OCI・MCPB だけ。**Homebrew は対象外**。`@nexusinbox/mcp-server` は npm に公開していない。
- リモートの URL は `{変数}` を使える。人ごとに違う URL もこれで表せる（[remote servers](https://modelcontextprotocol.io/registry/remote-servers)）。
- 名前は、ドメインの所有を示せば `ai.nexusinbox/…` が使える。apex に TXT レコードを足す方式にする。HTTP 方式は転送を許さないので、`nexusinbox.ai` では使えない。
- 載せた版の内容は後から直せない（新しい版を出す）。取り下げはできるが、情報は完全には消えない。
- 説明文は 100 文字まで。

### 2.2 案の比較

| 案 | 手間 | 評価 |
| --- | --- | --- |
| **A. リモートだけを載せる** | 小。TXT レコードと `server.json` だけ | **推奨。** 送信できないクラウド AI 用の入口なので、安全面の説明もしやすい |
| B. npm に MCP server を公開して載せる | 大。`core`・`crypto` も公開し、保守と供給網の対策が要る | 使う人が出てから |
| C. MCPB にして GitHub Releases に置く | 中 | B と同じく後で |

A の弱点は、掲載を見てすぐには使えないこと（World ID の Orb・パソコン側のプログラム・設定をオンにする操作が先に要る）。人ごとの URL が「公開されていて使えること」という条件を満たすかは文書に明記が無く、取り下げられる可能性もある。

### 2.3 `server.json`

リポジトリの直下の [`server.json`](../server.json) に置いた。公式スキーマ 2025-12-11 で検証済み。

- 版は、配っているプログラムの版（いまは 0.9.15）に合わせる。Registry に載っているのは 0.9.12 で、0.9.13 以降での載せ直しはまだ（2027-01-02）。同じ版の内容は後から変えられないので、直すときは次の版で載せ直す。
- `connector_id` の説明には、先に要るもの（World ID の Orb、パソコンで動かすこと、「クラウドの AI」をオンにすること）を書いた。
- `repository` は公開リポジトリを指す。登録の前に、公開リポジトリにも同じ `server.json` を入れておく。

### 2.4 登録の手順

署名用の鍵は**毎回使い捨て**にする。鍵が要るのはログインの時だけなので、保管せず、終わったら鍵も TXT も消す。次に更新や取り下げをするときは、新しい鍵で同じ手順をやり直す。

1〜5 と 7 は運営者が自分のターミナルと Cloudflare で行う。秘密鍵（`key.pem`）は誰にも見せない。

1. 公式ツールを入れて、下書きを検証する。

   ```bash
   brew install mcp-publisher
   ```

   ```bash
   mcp-publisher validate ~/dev/AgentInbox-card-demo/server.json
   ```

2. 鍵を作る。macOS 標準の `openssl` は Ed25519 に対応しないので、Homebrew の OpenSSL 3 以降を使う。

   ```bash
   mkdir -m 700 ~/mcp-registry-key && (umask 077; /opt/homebrew/bin/openssl genpkey -algorithm Ed25519 -out ~/mcp-registry-key/key.pem)
   ```

3. TXT レコードの値を表示する。出るのは公開鍵だけで、見せてもよい。

   ```bash
   echo "v=MCPv1; k=ed25519; p=$(/opt/homebrew/bin/openssl pkey -in ~/mcp-registry-key/key.pem -pubout -outform DER | tail -c 32 | base64)"
   ```

4. Cloudflare → `nexusinbox.ai` → DNS → Records で、Type `TXT`・Name `@`・Content に 3 の値を足す。**`google-site-verification` の TXT は消さない。** 反映を確かめる。

   ```bash
   dig +short TXT nexusinbox.ai @1.1.1.1
   ```

5. ログインする。秘密鍵は画面に出ない。公式文書の取り出し方（`grep -A3 priv:`）は OpenSSL 4 で余分な文字が混ざるので使わない。

   ```bash
   mcp-publisher login dns --domain nexusinbox.ai --private-key "$(/opt/homebrew/bin/openssl pkey -in ~/mcp-registry-key/key.pem -outform DER | tail -c 32 | xxd -p -c 64)"
   ```

6. **ここで `server.json` を最後にもう一度確認する。** 運営者が承認してから登録する。取り消せるが、情報は完全には消えない。

   ```bash
   mcp-publisher publish ~/dev/AgentInbox-card-demo/server.json
   ```

   ```bash
   curl -s "https://registry.modelcontextprotocol.io/v0.1/servers?search=nexusinbox"
   ```

   検索に出るまで少し遅れることがある（初回は、登録の直後だけ 0 件だった）。

7. 掲載を確かめたら片付ける。Cloudflare の `v=MCPv1` の TXT だけを消し、ログイン情報と鍵を消す。

   ```bash
   mcp-publisher logout
   ```

   ```bash
   rm ~/mcp-registry-key/key.pem && rmdir ~/mcp-registry-key
   ```

8. 掲載 URL と確認日を docs/45 に記録し、他のディレクトリへの反映を見る。

取り下げるときは、2〜5 をやり直してから `mcp-publisher status --status deleted --message "理由" ai.nexusinbox/inbox 0.9.12` を実行する。
