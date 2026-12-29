# オンライン対戦の公開手順

サーバーをCloudflareに公開し、[公開ページ](https://mocyuto.github.io/tennis-game/)に「オンライン対戦」を表示する。コマンドは、リポジトリの一番上のフォルダで実行する。

## 1. Cloudflareのアカウントを作る

1. [登録ページ](https://dash.cloudflare.com/sign-up)でアカウントを作り、届いた確認メールのリンクを開く。無料プランのまま使い、支払い方法は登録しない。
2. アカウントの設定で、二段階認証を有効にする。
3. [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) を開き、「Your subdomain」を確かめる。接続先の一部として誰でも見られるため、本名やメールアドレスを含むときは「Change」で変える。公開した後に変えたときは、2と3をやり直す。

以下の `SUBDOMAIN` は、ここで確かめた名前に置き換える。

## 2. サーバーを公開する

依存パッケージを入れ、テストする。

```bash
(cd server && npm ci && npm run check && npm test)
```

Cloudflareにログインする。ブラウザが開くので、1で作ったアカウントであることを確かめて許可する。渡す権限は、サーバーの公開に使うものだけにする。権限が足りずに公開できないときは、`--scopes` から後ろを外してログインし直す。

```bash
(cd server && npx wrangler login --scopes account:read user:read workers_scripts:write)
```

公開する。終わると `https://tennis-game.SUBDOMAIN.workers.dev` の形でURLが表示される。

```bash
(cd server && npx wrangler deploy)
```

サーバーの返事を確かめる。

```bash
curl -s -o /dev/null -w '%{http_code}\n' -H 'Origin: https://mocyuto.github.io' https://tennis-game.SUBDOMAIN.workers.dev/
```

| 表示 | 意味 |
|---|---|
| 426 | 正常。ゲームのページからの接続を受け付けている |
| 403 | `server/wrangler.jsonc` の `ORIGIN` が、公開ページと違う |
| 523 | 公開した直後。1分ほど待って、もう一度試す |
| 000 | 接続先の名前が違うか、まだ使える状態になっていない。名前を確かめ、数分待ってもう一度試す |

ログアウトする。ログインの情報はファイルに残るため、使い終わるたびに消す。

```bash
(cd server && npx wrangler logout)
```

## 3. ゲームに接続先を設定する

GitHubに接続先を登録する。`https://` を `wss://` に変え、最後に `/` を付けない。公開されるファイルに入る値なので、Secretsではなく変数（Variables）を使う。

```bash
gh variable set VITE_SERVER_URL --body "wss://tennis-game.SUBDOMAIN.workers.dev"
```

ページを公開し直す。

```bash
gh workflow run deploy.yml --ref main
```

2分ほどで終わる。次のコマンドで終わったことを確かめ、開いていたページは再読み込みする。

```bash
gh run list --workflow deploy.yml --limit 1
```

## 4. 動作を確かめる

パソコンとスマホなど、2台で公開ページを開く。1台はWi-Fiを切り、別の回線にする。

- 「オンライン対戦」が表示され、合言葉をコピーして相手に送れる。
- スマホで部屋を作り、別のアプリで合言葉を送ってから戻ると、同じ合言葉で待ち続けている。離れている間に相手が参加すると、戻ったときに試合が始まる。
- 合言葉で参加し、3ゲーム先取の試合を最後まで遊べる。
- 試合の途中で片方のWi-Fiを切り替えると、つなぎ直して再開する。
- 試合の途中で片方のページを閉じると、もう片方に「相手との接続が切れました。」と出る。

## 5. サーバーを自動で公開する

`main` へのマージで、GitHub Actionsからサーバーを公開できるようにする。2でサーバーを公開した後に、一度だけ行う。

1. Cloudflareの[Account API tokens](https://dash.cloudflare.com/?to=/:account/api-tokens)でトークンを作る。権限はWorkersの `Editor` だけにし、対象は `tennis-game` だけに絞る。
2. GitHubに、`main` からだけ使える環境 `cloudflare` を作る。

```bash
gh api -X PUT 'repos/{owner}/{repo}/environments/cloudflare' -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true'
```

```bash
gh api -X POST 'repos/{owner}/{repo}/environments/cloudflare/deployment-branch-policies' -f name=main
```

3. 作った環境に、トークンと[アカウントID](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/)を登録する。値は、実行した後に聞かれたら貼り付ける。

```bash
gh secret set CLOUDFLARE_API_TOKEN --env cloudflare
```

```bash
gh secret set CLOUDFLARE_ACCOUNT_ID --env cloudflare
```

4. 公開できることを確かめる。

```bash
gh workflow run deploy-server.yml --ref main
```

```bash
gh run list --workflow deploy-server.yml --limit 1
```

## 更新するとき

`main` にマージすると、ページが自動で公開される。`server/`、`src/core/`、`src/net/`、`src/render/look.ts` のどれかを変えたときは、テストだけの変更を除き、サーバーも自動で公開される。進行中の試合は前の内容のまま続き、5分以内に終わらなければ一度切れてから、新しい内容で再開する。やり取りするデータの形を変えたときは再開できず、ページの再読み込みを案内する。

## 止めるとき

「オンライン対戦」を隠す。

```bash
gh variable delete VITE_SERVER_URL && gh workflow run deploy.yml --ref main
```

サーバーも消すときは、自動の公開を止め、5で作ったトークンをCloudflareの画面で消す。

```bash
gh workflow disable deploy-server.yml
```

2と同じようにログインしてから次を実行し、最後にログアウトする。

```bash
(cd server && npx wrangler delete)
```

もう一度公開するときは、5の前に自動の公開を有効に戻す。

```bash
gh workflow enable deploy-server.yml
```

## 無料枠

| 項目 | 1日の上限 | 試合にすると |
|---|---|---|
| リクエスト | 10万件（試合中に届く操作は20件で1件） | 合計で約9時間 |
| 部屋が動いている時間 | 13,000 GB秒 | 合計で約28時間 |

「試合にすると」は計算上の目安。上限に達すると、日本時間の午前9時まで対戦できなくなる。無料プランのままなら、料金はかからない。使った量は、CloudflareのWorkers & Pagesの画面で確かめる。
