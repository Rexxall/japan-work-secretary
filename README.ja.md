<p align="right"><a href="README.md">English</a> · <a href="README.zh.md">中文</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-ja-dark.png">
  <img src="assets/readme/hero-ja-light.png" width="100%" alt="Japan Work Secretary：どの 7 日間でも 28 時間以内に。給与は給与明細と同じ計算で。11/23〜11/29 のタイムカードに、28 時間中 27 時間、その 7 日間の棒グラフ、「1 h left」のスタンプ。">
</picture>

<p align="center"><a href="https://community.obsidian.md/plugins/japan-work-secretary"><b>Obsidian からインストール</b></a> · <a href="https://rexxall.github.io/#japan-work-secretary">使い方を見る</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/demo-ja-dark.svg">
  <img src="assets/readme/demo-ja-light.svg" width="100%" alt="Japan Work Secretary の 3 ステップ：いちばん忙しい連続 7 日間は 27 時間で、上限は 28 時間。2 時間のシフトを足すと、保存する前に 29 時間になると警告される。1 時間にすれば、ちょうど 28 時間に収まる。">
</picture>

## 3 ステップで始める

1. 「Settings → Community plugins → Browse」で **Japan Work Secretary** をインストールして有効にし、**Japan Work Secretary: Open dashboard** を実行します。
2. **Settings → Japan Work Secretary** の一番上にある **Stores and hourly rates** で勤務先と時給を設定します。
3. カレンダーの日付をダブルクリックして、シフトを追加します。

先に試す場合は、空のダッシュボードで **Load a sample week** を押してください。

**動作環境** Obsidian <!-- DOCS-SYNC:START min -->1.13<!-- DOCS-SYNC:END --> 以降のデスクトップ版が必要です。カレンダー同期には macOS のカレンダーを使います。**費用** プラグインは無料です。AI によるシフト表の読み取りは任意で、自分の API キーを使います。料金はサービス提供元から請求されます。

## その他

<details>
<summary><b>AI エージェントから使う</b></summary>

[`skills/japan-work-secretary/`](skills/japan-work-secretary/) に、エージェントからこのプラグインを操作する手順があります。
フォルダーごと、Claude Code なら `~/.claude/skills/`、Codex なら `~/.codex/skills/` にコピーしてください。
Obsidian デスクトップ版の「設定 → 一般」でコマンドラインインターフェースを有効にしてください。

</details>

<details>
<summary><b>うまく動かないときは</b></summary>

うまく動かないときは、[AI アシスタントに貼る確認用プロンプト](docs/troubleshooting.ja.md)をどうぞ。

</details>

<details>
<summary><b>機能一覧</b></summary>

日本でのアルバイトのシフトを記録し、時間帯別の給与と、留学生の週 28 時間の上限を確認できます。

<img src="docs/screenshots/hero.jpg" width="900" alt="12 月のダッシュボード：勤務時間、給与見込み、28 時間中 27 時間の連続 7 日間、前期の同じ日数と比べた収入、シフトのカレンダー">

- **給与計算：** 勤務先ごとの早朝・日中・夕方・深夜の時給、残業、祝日手当、実際に取った休憩を反映します。
- **保存前の時間チェック：** シフトを加えると、連続 7 日間で 28 時間を超えるか表示します。学校の長期休業期間は 1 日 8 時間で確認します。
- **保管庫内での管理：** macOS のカレンダーへの同期、.ics の書き出し、メッセージや写真からのシフト読み取りに対応しています。

**シフトの追加**

<img src="docs/screenshots/quick-add.jpg" width="900" alt="シフト追加画面：上によく入るシフトのボタンが 4 つと日付欄。保存前に給与見込み、休憩の確認状態、最も勤務時間が多い連続 7 日間の合計を表示">

日付をダブルクリックするか、**Add shift** を押します。フォームの上には、よく入るシフトがボタンで並び、押すだけで勤務先・時間・休憩が入ります。開いた時点で、その曜日にいつも入っているシフトが入力済みです。日付欄でほかの日にも変えられます。保存前に、給与、休憩の確認状態、そのシフトを含む連続 7 日間の最大勤務時間を表示します。

**タイムカード表示**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/timecard-dark.jpg">
  <img src="assets/readme/timecard-light.jpg" width="600" alt="12/3〜12/9 のタイムカード：28 時間中 27:00、「残り 1:00」のスタンプ、今日はあと 1 時間入れること、この期間の 5 件のシフト、今月の ¥64,890 を勤務済みと予定分に分けた表示">
</picture>

「Settings → Japan Work Secretary → Overview look → Time card」で切り替えます。最も忙しい連続 7 日間を h:mm で 28 時間と並べ、残り時間をスタンプで示し、選んだ日にあと何時間入れるかを書きます。その期間のシフトを 1 件ずつ並べ、今月の給与は勤務済みの分とこれからの分に分けて表示します。カレンダーで日を選ぶと、その日を基準に表示が変わります。初期設定は従来のカード表示のままです。

**シフト・給与・上限**

- **月表示と週表示：** 勤務先ごとに色を分けます。繰り返しのシフトと週のテンプレートも使えます。幅 380 px 以下のサイドバーでは、シフトを勤務先の色で開始時刻だけ表示し、曜日も短く表示します。
- **適用日付きの時給表：** 昇給した日から新しい時給表を追加できます。それ以前のシフトには元の時給を使います。
- **実際に取った休憩：** 各シフトの休憩には「Not confirmed」と「Confirmed」があります。確認前は休憩を差し引かず、予定された勤務時間を 28 時間のチェックに使います。休憩を引いた時間と給与も併記します。比較には入力した予定休憩を使い、未入力なら法定の最低時間を使います。法律上、6 時間を超える労働には 45 分、8 時間を超える労働には 60 分の休憩が必要ですが、実際に休んだことの証明にはなりません（[労働基準法第 34 条](https://laws.e-gov.go.jp/law/322AC0000000049#Mp-Ch_4-At_34)）。
- **深夜は 22:00〜05:00：** 分単位で計算します。21:00〜06:00 のシフトは夕方・深夜・早朝の時給に分かれます（[第 37 条](https://laws.e-gov.go.jp/law/322AC0000000049#Mp-Ch_4-At_37-Pr_4)）。
- **残業など：** 1 日 8 時間または週 40 時間を超える残業、勤務先の日曜・祝日手当、法定休日の割増、交通費に対応します。日曜・祝日手当は各時間の暦日で判定します。法定休日の割増は曜日を指定するまで無効です。給与月の開始日は任意に設定できます。交通費は同じ勤務先につき 1 日 1 回です。月をまたぐ週も残業を計算し、40 時間を超えた分は実際に働いた月に入ります。有給休暇はその日の予定時間に基本時給を掛けて計算し、残業には数えません。勤務先の計算方法が異なる場合があります。
- **連続 7 日間の 28 時間：** 勤務時間が最も多い期間をカレンダーに表示します。学校の長期休業期間は 1 日 8 時間で確認します。学期中と長期休業が混在する週は「Needs checking」と表示し、全時間を 28 時間の判定に含めます。参照した公式ページには、このような週の数え方が書かれていないためです。
- **収入の通知ライン：** 月単位・年単位で設定します。新規インストールでは、親の扶養に入っている 19〜22 歳の学生向けに、2026 年の基準で 3 本を用意します（初期状態はすべてオフ）。健康保険の扶養（年 150 万円未満）、親の扶養控除（159 万円）、本人の所得税（178 万円）です。設定画面から国税庁と日本年金機構のページを開けます。保存済みの通知ラインは変更しません。2026 年より前の初期値のまま残っている場合は、設定に *Use current amounts* ボタンが出ます。税額の判定はしません。
- **前期との収入比較：** 期の途中は、前期の同じ日数分と比べます。

<img src="docs/screenshots/settings-limits.jpg" width="900" alt="2026 年の収入の通知ライン 3 本と公式ページへのリンク、長期休業期間の設定">

**カレンダーと給与ノート**

- **macOS カレンダーへの同期：** ⋯ メニューから実行します。スマート同期は変更のあるシフトだけを書き込みます。予定には識別用のマーカーが付き、同じ予定を更新します。削除したシフトに対応する予定も削除します。保存のたびにカレンダーへ書き込むには、**設定 → macOS Calendar → Add shifts to macOS Calendar** をオンにします。新規インストールではオフで、以前から使っている場合はオンのままです。
- **.ics の書き出し：** Google カレンダー、Outlook、スマートフォンに取り込めます。期間ごとに別のファイル（`Shifts <開始日> to <終了日>.ics`）になるので、前の書き出しを上書きしません。
- **Bases の締切表示：** エントリーシート、面接、在留カード更新などのノートを集めた Base で、ビューを「Deadlines」に切り替えます。期限切れ・今日・今週・来週・それ以降に分け、週末と日本の祝日を除いた残りの営業日数を表示します。`submitted` などのチェックボックスプロパティを選ぶと、完了したものを隠せます。Bases が無効な場合、他の機能には影響しません。
- **給与ノートの保存：** 各シフト、勤務先別の合計、残業を Markdown ノートにまとめます。給与明細との照合に使えます。保存し直すと表だけを更新し、`## Notes` の下に書いたメモは残ります。
- **他の勤務先での勤務時間の申告：** コマンド *Save hours at other workplaces for one employer* で勤務先と週または月を選ぶと、日本語の申告用シート（他の勤務先での勤務時間）を作ります。その勤務先のシフト、他の勤務先ごとの日別の勤務時間、最も多い連続 7 日間と 28 時間の比較、長期休業中に 8 時間を超えた日を載せます。給与は載せません。印刷すると A4 1 ページに収まります。保存し直しても、書き足した氏名やメモは残ります。プラグインが書いた行を手で直した場合は、番号付きの別ノートに保存します。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/bases-dark.png">
  <img src="assets/readme/bases-light.png" width="100%" alt="Bases の締切ビュー：1 日遅れの実習レポート、今夜締切のウェブテスト、休日しか残っていない日曜締切のエントリーシート、その後の締切と残りの営業日数。">
</picture>

**初回の手順**

1. **Japan Work Secretary** をインストールして有効にし、**Japan Work Secretary: Open dashboard** を実行します。
2. 空のダッシュボードで **Load a sample week** を押します。「Sample store」の架空のシフトが 5 件入り、勤務時間・給与見込み・28 時間チェックを確認できます。サンプルは同期・エクスポートの対象外です。**Remove samples** で削除できます。
3. **Settings → Japan Work Secretary** で勤務先と時給を設定し、日付をダブルクリックして実際のシフトを追加します。
4. 文章や写真のシフト表を読む場合は、**AI for reading schedules → AI service** を開き、サービスとキーを選んで **Check** を押します。

</details>

<details>
<summary><b>AI でシフト表を読む</b></summary>

<img src="docs/screenshots/read-shifts.jpg" width="900" alt="選択した文章から読み取った 3 件のシフトの確認リスト。各行に勤務時間と給与があり、1 行には休憩を引いた時間、2 行には連続 7 日間で 28 時間を超える表示">

読み取ったシフトは確認リストに表示されます。日付や時間の修正、行の選択解除ができ、28 時間を超える行も、固定シフトを含めて確認できます。同じ勤務先の登録済みシフトと時間が重なる行は、最初はチェックが外れています。どちらを残すかはご自身で選べ、シフトが自動で削除されることはありません。Save を押すまで保存されません。

- **進捗・キャンセル・再試行：** 読み取り中は処理の段階を表示します。Cancel を押すと返答を破棄します。失敗時はキーの未設定・拒否、残高不足、モデル名の誤り、応答のタイムアウトなどを表示し、Retry を選べます。キーがない場合や拒否された場合は Open settings を表示します。
- 複数の画像のうち一部だけ読み取れた場合も、成功した分は確認リストに進みます。失敗した画像は通知に表示します。

<img src="docs/screenshots/ai-settings.jpg" width="900" alt="AI service の設定：Provider は OpenAI、API キーの行に Link… と Check のボタン、Model は gpt-6-luna で、おすすめのモデルが先頭に並ぶ">

- **サービス：** OpenAI（初期設定は `gpt-6-luna`）、Anthropic、Gemini、DeepSeek、OpenRouter、Qwen、Kimi、Zhipu、SiliconFlow、Ollama、LM Studio、OpenAI 互換の任意のサーバー、この PC の Claude Code、Codex、Antigravity（agy、Gemini）から選べます。この 3 つが読めるのは文章だけです。シフト表の写真には、API のサービスと画像を読めるモデルを選んでください。
- **キーはプラグイン共通：** キーは「Settings → Keychain」から共通の名前で選びます。一度保存すれば、同じサービスを使う他のプラグインでもそのまま使えます。
- **Check：** そのキーで使えるモデルをサービスに問い合わせます（無料）。残高を返すサービスでは残高も表示します。モデルのメニューはおすすめが先頭に並びます。

</details>

<details>
<summary><b>必要なもの・データの送信先・アクセス範囲</b></summary>

| 項目 | 内容 |
|---|---|
| Obsidian | 1.13 以降のデスクトップ版です。 |
| カレンダー同期 | macOS のカレンダーを使います。.ics の書き出しは他の OS でも使えます。 |
| プラグイン | 無料、MIT ライセンスです。専用アカウントや独自サーバーはありません。 |
| AI による読み取り | 任意です。自分のキーを使い、送信量に応じてサービス提供元に支払います。シフト表の写真 1 枚で数千トークン使うことがあります。使用量はモデルや画像サイズによって変わります。他の機能は AI なしで動作します。 |

| データ | 送信先 | タイミング |
|---|---|---|
| 選択した文章・開いているノート内の画像 | 選んだ AI サービス | Read shifts from selected text または Read shifts from images in the current note を実行したときだけです。 |
| *My name on the roster* に入れた名前（設定した場合） | 選んだ AI サービス（文章・画像と一緒に） | シフト表を読むたびです。店舗全体のシフト表の写真には、設定の有無にかかわらず同僚の名前も写っています。 |
| モデル一覧の問い合わせ（対応サービスでは残高も） | AI サービス | Check を押したとき、またはモデル一覧を更新したときだけです。 |
| シフトの予定 | ローカルの macOS カレンダー（AppleScript） | 同期時です。 |
| 日本の祝日のダウンロード | `holidays-jp.github.io` | 起動後、週単位のキャッシュを更新する時期になったときです。 |
| 円から人民元への為替レートのリクエスト | `frankfurter.dev`。最新レートを取得できない場合は `exchangerate-api.com` | ダッシュボードを開いたとき、ビューごとに 1 時間に 1 回まで取得します。給料日以降は、その日のレートを取得して保存します。 |

- **API キー：** この端末の Obsidian のキーチェーンに保存します。プラグインの設定にはキー名だけを保存するため、キーは同期されません。別の端末では選び直してください。
- **シフト・勤務先・時給・設定：** 保管庫内のプラグインの `data.json` に保存します。

#### プラグインがアクセスするもの

- **実行するプログラム：** プラグインディレクトリの「Shell Execution」はこの処理を指します。macOS では `osascript` を使い、カレンダーの予定を追加・更新・削除します。動くのは、**Add shifts to macOS Calendar** がオンのときのシフトの追加・変更・削除と、⋯ メニューから同期したときだけです。AppleScript はプラグイン内で固定されており、シフト情報は引数として渡します。コマンド文字列には組み込みません。AI サービスに Claude Code、Codex、Antigravity を選んだ場合は、シフト表を読むときだけこの PC の `claude`、`codex`、`agy` を実行します。**Check** はプログラムがあるかを確かめるだけです。agy は会話を `~/.gemini/antigravity-cli` に保存します。プラグインは回答を受け取ったら、そのシフト表で作った会話だけを ID で削除します。agy の作業フォルダーはシステムの一時フォルダーにある空のフォルダー `rex-ai-kit-agy` です。これら以外のプログラムは起動しません。
- **クリップボードは書き込みのみです。** エクスポート画面の Copy はシフトの文章をコピーします。クリップボードは読みません。
- **ネットワーク通信は 3 種類です。** シフトの読み取り、Check、モデル一覧の更新のときに、設定した AI サービスに接続します。祝日は `holidays-jp.github.io`、為替レートは `frankfurter.dev` から取得し、最新レートの取得に失敗した場合は `exchangerate-api.com` を使います。利用状況の送信や独自サーバーはありません。設定の最後にある *Report a problem* と *Suggest a feature* は、ブラウザで GitHub の Issue フォームを開きます。入力済みになるのはプラグインのバージョン、Obsidian のバージョン、OS だけです。

</details>

<details>
<summary><b>手動インストールと更新</b></summary>

**Obsidian から：** Settings → Community plugins → Browse で **Japan Work Secretary** を検索します。[PKMer](https://pkmer.cn/Pkmer-Docs/00-%E5%85%B3%E4%BA%8E/pkmer%E7%A4%BE%E5%8C%BAfaq/) も公式ディレクトリに登録されたプラグインを自動で同期します。

**手動の場合：** [最新リリース](https://github.com/Rexxall/japan-work-secretary/releases/latest)から `main.js`、`manifest.json`、`styles.css` をダウンロードし、`<vault>/.obsidian/plugins/japan-work-secretary/` に置きます。Obsidian を再読み込みし、プラグインを有効にします。

**ダウンロードの検証：** 1.7.1 以降は GitHub Actions が配布ファイルをビルドし、ビルド元の署名付き証明を付けます。`gh attestation verify main.js --repo Rexxall/japan-work-secretary` で検証できます。

**1.4.x からの更新：** Gemini のキーと設定を引き継ぎます。Gemini は AI for reading schedules 内のサービスの一つになりました。1.4.0 より前に macOS キーチェーンに保存したキーは読み取らなくなりました。AI for reading schedules で選び直すか入力した後、キーチェーンアクセスでサービス名 `obsidian-japan-work-secretary` の項目を削除してください。

</details>

<details>
<summary><b>計算と同期の仕組み</b></summary>

- **28 時間チェック：** 出入国在留管理庁の留学生の資格外活動許可のページには「１週について２８時間以内（教育機関の長期休業期間にあっては、１日について８時間以内）」とあります（[出典](https://www.moj.go.jp/isa/applications/procedures/nyuukokukanri07_00003.html)、元の記録では 2026 年 11 月 2 日に確認）。週の開始日は指定されていないため、プラグインは選んだ日を含む七つの連続 7 日間を調べ、最大値を表示します。有給休暇は含めません。
- **時給表：** 勤務先ごとに `effectiveFrom` の適用日を持ちます。シフト当日までに適用された最新の表を使います。
- **カレンダー同期：** シフトの指紋には予定に表示する情報だけを含めるので、時給を変えてもカレンダーを書き直しません。AppleScript には値を引数で渡すため、勤務先名に引用符があっても扱えます。
- **AI リクエスト：** API のサービスには Obsidian の `requestUrl` で送ります。キーはヘッダーに入れ、URL には含めません。Claude Code、Codex、Antigravity は自分のログインでこの PC 上で動くため、キーは使いません。

</details>

<details>
<summary><b>制限</b></summary>

- Obsidian の言語が中国語の場合は中国語、それ以外は英語の画面になります。
- 勤務時間や収入のルールは参考情報です。学校の案内と、ダッシュボードの情報ボタンから開ける公式ページを確認してください。
- カレンダー同期は macOS のカレンダーアプリのみ対応しています。Windows と Linux ではシフトを保存するだけで、同期はしません。

</details>

<details>
<summary><b>開発と変更履歴</b></summary>

```bash
npm install
npm run build
npm test      # 連続 7 日間、長期休業、給与、同期計画、給与ノート、.ics、AI 応答、移行
```

`styles.css` は自動生成されます。`src/styles/plugin.css` を編集して `npm run styles` を実行します。

**1.9.1〜1.9.2：** 設定の最後に *Report a problem* と *Suggest a feature* を追加しました。ダークテーマでもモーダルの文字が読めるようにし、1.9.1 で抜けていた画面のスタイルを戻しました。

**1.9.0：** AI プロバイダーを 12 社内蔵しました。キーは Obsidian のキーチェーンから選び、プラグイン間で共有します。**Check** でそのキーが使えるモデルを一覧表示します。

**1.8.0：** Bases の Deadlines ビューを追加しました。週末と日本の祝日を除いた残りの営業日数を表示します。祝日データは Obsidian の起動後に更新します。

**1.7.0：** 各シフトに休憩の確認状態を追加しました。未確認の間は、休憩を引いた場合と引かない場合の時間・給与を表示します。学期中と長期休業が混在する週には Needs checking と表示します。

**1.6.0：** コミュニティディレクトリの自動審査の指摘に対応しました。moment と外部プログラムの呼び出しに型を付け、スタイルから `!important`、`all`、`:has()` を除きました。外観は同じです。

**1.5.0：** AI サービスのプリセット、モデル一覧、原因を示す接続テストを追加しました。読み取りには進捗・キャンセル・再試行があります。空のダッシュボードでサンプルの週を読み込めます。給与の数字は狭い表示でもカード内に収まります。全履歴は [CHANGELOG.md](CHANGELOG.md) を参照してください。

</details>

不具合は [Issue](https://github.com/Rexxall/japan-work-secretary/issues/new/choose) で報告できます。ビルドと保守は [CONTRIBUTING.md](.github/CONTRIBUTING.md) を参照してください。MIT ライセンスです。
