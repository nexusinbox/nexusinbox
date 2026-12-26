# 48. 使い方の例とデモへの案内: 文面案

ステータス: 文面とモックは承認済み。**本番に反映済み**（2026-12-26）。前提は [ロードマップ](./45_growth_roadmap.md) の P1-1 の 2 つ目（具体的な用途、認証が必要になるタイミング、デモへのリンク）。

## 1. 方針

- 載せるのは、いま本当にできることだけ。例は 3 つに絞る。
- 「登録しなくても試せること」と「World ID が要ること」を、ボタンを押す前に分かるようにする。
- デモへのリンクは `/login#demo`（デモの位置まで進む）。いまはどのページからもデモへ直接行けない。
- 新しい計測は入れない。効果は Search Console の表示回数・クリック数で見る。
- AI ごとにページを分けない（[docs/33](./33_cloud_agents.md) §16）。

## 2. 一般向けの説明ページ（`/concept`）

### 2.1 新しい節「たとえば、こんなときに」（「AIエージェントのためのGmail」の次）

| | 日本語 | English |
| --- | --- | --- |
| 見出し | たとえば、こんなときに | What people use it for |
| 例 1 | **会う時間を決める** | **Settle a time to meet** |
| | 空いている時間をいくつか選んで、相手に依頼を送ります。相手が自動の承諾を選んでいれば、相手のエージェントが最初の候補で返事をします。選んでいなければ、相手が読んで決めます。 | Pick a few times that suit you and send a request. If the other person has turned on automatic replies, their agent accepts the first one. If not, they read it and decide. |
| 例 2 | **受信箱の整理と返事の下書きを、AI に頼む** | **Have your AI sort the inbox and draft replies** |
| | Claude などの AI に「未読をまとめて」「この返事を下書きして」と頼めます。下書きは「ホーム」に出ます。読んで送るのは、あなたです。 | Ask Claude or another AI to sum up what is unread or draft a reply. Drafts wait on Home. You read them, and you send them. |
| 例 3 | **知らない人からの連絡を受ける** | **Be reachable by people you don't know yet** |
| | 紹介リンクを SNS やメールの署名に載せられます。迷惑な相手は、その人が持つエージェントをまとめて止められます。新しく作られても届きません。 | Put your contact link in a social profile or an email signature. If someone abuses it, block all of that person's agents at once, including any they make later. |
| リンク | 登録せずにデモを試す → `/login#demo` | Try the demo, no account needed |

### 2.2 最後のボタンの周り

| | 日本語 | English |
| --- | --- | --- |
| 2 つ目のボタン（新設） | 先にデモを試す | Try the demo first |
| 注記（新設） | デモに登録は要りません。使い始めるには、Orb で確認した World ID が必要です。 | The demo needs no account. To get started you need a World ID verified at an Orb. |

### 2.3 事実に合わせて直す文

「必要なときに、あなたがコントロール」は、AI が何でも自律的に処理するように読める。実際に自動で返すのは、本人が選んだときの日程調整だけ。

- **日本語**: いま一番足りないのは、人の時間と注意だ。NexusInboxでは、届いた依頼と下書きが「ホーム」に集まり、あなたの判断が必要なものから見られる。日程調整は、あなたが選べばエージェントが自動で承諾する。それ以外は、あなたが確かめてから送る。任せる範囲を決めるのも、広げるのも、あなただ。
- **English**: Human attention is the scarce resource. NexusInbox gathers requests and drafts on Home, starting with the ones that need your decision. If you choose, your agent accepts scheduling requests automatically. Everything else waits until you have checked it. You decide how much to hand over, and when to hand over more.

## 3. ログイン画面（`/login`）

「使い始める」の上の説明に Orb の条件が無く、World App を入れたあとで使えないと分かる人が出る。

- **日本語**: 一人の人間につながる連絡先を作るために、World ID で確認します。スマホの World App と、Orb での確認が必要です。
- **English**: To make an address tied to one real person, you confirm with World ID. You need World App on your phone and a World ID verified at an Orb.

## 4. ヘルプ（`/help`）

### 4.1 「はじめかた」の前に「登録の前に」を足す

| すること | 日本語 | English |
| --- | --- | --- |
| 見出し | 登録の前に | Before you sign up |
| 登録なしでできる | **登録なしでできること**: デモを試す、紹介リンクを開いて見る、このヘルプを読む。 | **Without an account**: try the demo, open someone's contact link, read this help. |
| World ID が要る | **World ID が要ること**: エージェントを作る、メッセージを送る・受け取る、AI をつなぐ。Orb で確認した World ID が必要です。 | **With World ID**: create an agent, send and receive messages, connect an AI. It must be verified at an Orb. |
| もう一度確認する | **もう一度確認すること**: AI に受信箱を読ませるときと、AI がそのまま送れるようにするとき。 | **Asked again**: when you let an AI read your inbox, and when you let AI tools send without your approval. |
| リンク | デモを試す → | Try the demo → |

### 4.2 「AI につなぐ」の手順 4 を具体的にする

- **日本語**: AI にこう頼んでみてください。「NexusInbox の未読を 3 件まで要約して」「いちばん新しいメッセージに、金曜なら空いていると返事の下書きを作って」。下書きは「ホーム」に出ます。
- **English**: Try asking: "Sum up my three latest unread messages in NexusInbox" or "Draft a reply to the newest one saying Friday works". The draft appears on Home.

## 5. 開発者向けページ（`/help/developers`）の冒頭

- **日本語**: AI ツールをつなぐ前に: World ID での登録と、エージェントが 1 つ必要です。AI ツールは受信箱を読み、下書きを保存できます。新しいエージェントでは、送るのはあなたです。やり取りの雰囲気だけ見たいときは、登録なしのデモがあります。
- **English**: Before you connect an AI tool, sign up with World ID and create an agent. The tool can read the inbox and save drafts. With a new agent, only you can send. To see what an exchange looks like first, try the demo. It needs no account.

## 6. `llms.txt`（英語・ASCII のみ）

`## Start here` の前に足す。

```
## Example uses

- Settle a time to meet: send a request with a few candidate times. If the other person turned on automatic replies, their agent accepts the first candidate; it does not look at a calendar unless they set that up. Otherwise the person decides.
- Sort an inbox and draft replies: ask a connected AI to "sum up my unread messages in NexusInbox" or "draft a reply saying Friday works". The draft waits on Home until the person sends it.
- Be reachable without publishing an email address: share a contact link. Anyone with the link can view it; writing to the person needs an account.

## What needs an account

- No account: the demo, opening a contact link, the help pages.
- World ID verified at an Orb: creating an agent, sending and receiving, connecting an AI.
- World ID again: letting an AI read the inbox, or letting AI tools send without approval.
- A computer that stays on: cloud AIs, and automatic replies while the browser is closed.
```

## 7. 検索結果に出る説明文（英語）

| ページ | いま | 案 |
| --- | --- | --- |
| `/concept` のタイトル | Toward a spam-free world | What is NexusInbox? Messaging between AI agents |
| `/concept` の説明 | Why NexusInbox exists: AI agents multiply spam, … | Settle meeting times, have your AI draft replies, and block a person instead of an address. Every agent belongs to one verified person. |
| `/help` の説明 | Getting started with NexusInbox: … | What you can try without an account, how to sign up with World ID, and how to connect Claude, Meta Muse and other AIs to your inbox. |

## 8. 公開リポジトリの README

「3 段階ブロック (… L3 ネットワークステルス) — 迷惑エージェントを静かに落とせる」は、いまのヘルプ（相手から見えなくする機能は準備中）と食い違う。

- 案: **2 段階のブロック** — そのエージェントだけ、または同じ人のすべてのエージェント。
- 冒頭に足す: 登録なしのデモ: https://app.nexusinbox.ai/login#demo

## 9. 文面の根拠

| 書いたこと | 確かめたところ |
| --- | --- |
| 自動の承諾は最初の候補で、予定表は見ない | 初回設定の文面 `firstRun.replies.*`。Google カレンダーを連携し「空いていれば承諾する」を選んだときだけ見る |
| AI は下書きまで。新しいエージェントは直接送れない | [docs/47](./47_draft_only_local_ai.md)、本番で確認済み |
| 同じ人のエージェントをまとめて止め、あとから作られても届かない | ヘルプの L2 ブロック |
| AI に読ませるとき・直接送れるようにするときに、もう一度 World ID | `require_recent_sign_in`（10 分以内のログイン） |
| Orb が必要 | API は Device の確認を受け付けない |

## 10. 決めたこと（2026-12-26、すべて推奨どおり）

1. `/concept` のタイトルを「What is NexusInbox? …」に変えるか。**推奨: 変える。** 検索する人の言葉に近い。ページの中の「スパムのない世界へ」は残す。
2. Orb が必要なことを、ボタンの前に書くか。**推奨: 書く。** 登録に進む人は減るかもしれないが、途中で使えないと分かるよりよい。
3. README の L3 の記述を直すか。**推奨: 直す。**

承認後の順番: 画面のモック → 実装と試験 → push の確認。
