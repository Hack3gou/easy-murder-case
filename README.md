# Easy murder case

荒らし対策用の BetterDiscord プラグイン。13日の金曜日＋殺人事件の演出付き。
![Easy murder case](assets/easy-murder-case-icon.png)

## できること（設計）

- メンバー右クリック／メッセージ右クリックのメニューに2項目＋モード切替を追加
  - 「🔪 Easy murder case（キック＋ブロック）」
  - 「🔪 Easy murder case（BAN＋ブロック）」— 再加入不可
  - 「Friday the 13th mode: ON/OFF」— モード切替
- 通常時は「事件ファイル No.13」風の確認モーダルを挟んでから実行する
- **Friday the 13th mode（モードON）**
  - メッセージ／メンバーをクリックするだけで、設定した動作（キック or BAN）＋ブロックを即実行
  - 右クリックメニューから選んだ場合も確認なしで即実行
  - 画面に赤い縁取り（ビネット）＋上部バナーを表示し、カーソルが十字になる
  - バナーのクリック、右クリックメニュー、または `Ctrl+Shift+M` でOFF
  - 処分時に赤いフラッシュ＋WebAudioの効果音（外部ファイルなし）
- **BAN時の条件削除（証拠隠滅）**
  - 直近100件から、相手のメッセージのうち次の条件に一致するものだけ個別削除
    - 同一内容の連投（しきい値以上、デフォルト3件）
    - URL誘導（URL・招待リンク含む）
    - 画像付き宣伝っぽいもの（画像＋宣伝ワード／URL／本文ほぼなし）
  - チャンネルが特定できない場合のみ、BANの一括削除期間
    （`delete_message_seconds`、デフォルト24時間、設定可）にフォールバック
- 通報機能は入れていない
- 項目ごとに成否をトーストで報告。内部APIが見つからなければ
  その項目は実行せず失敗として出す（fail-closed）
- 自分自身は常に対象外（モードON中も）

## インストール

1. BetterDiscordを導入する
2. `EasyMurderCase.plugin.js` をBetterDiscordのプラグインフォルダに置く
3. Discordの設定 → BetterDiscord → プラグイン で有効化する

## 設定

- モードON時のクリック動作（BAN＋ブロック / キック＋ブロック）
- 効果音 ON/OFF、画面効果 ON/OFF
- 条件削除3種の ON/OFF、連投のしきい値
- BAN一括削除フォールバック期間（秒）
- キック／BAN理由（監査ログ）

## 注意

- **Discord 実クライアントでは未検証。** 内部API名、メニュー props の形、
  モードON時のクリック対象特定（React props 探索）は現行クライアントで
  当たるか分からない。テスト用サーバー＋別アカウントで先に試すこと。
- BetterDiscord 自体が Discord の規約上グレー。アカウント停止の可能性はゼロではない。
- キックには「メンバーをキック」、BANには「メンバーをBAN」、
  メッセージ削除には「メッセージの管理」権限が必要。権限がなければその項目だけ失敗する。
- モードON中はクリック一発で処分が走る。誤爆防止のため、終わったらすぐOFFにすること。
  実行中は二重実行を防ぐガードあり。
- 条件削除は誤判定があり得る（例: 画像のみの投稿は宣伝扱い）。
  気になる条件は設定でOFFにできる。
- BetterDiscord 公式一覧への申請可否・ガイドライン適合は未確認。

## テスト

```
node --check EasyMurderCase.plugin.js
node test/logic.test.js
```

条件判定・実行計画・対象抽出などの純粋関数のみテスト済み。
実クライアント動作は未検証。

## English

Easy murder case is an anti-troll BetterDiscord plugin with Friday the 13th / murder-case flavor.

- Right-click a member or message to get two actions plus a mode toggle:
  - "🔪 Easy murder case (Kick + Block)"
  - "🔪 Easy murder case (BAN + Block)" — cannot rejoin
  - "Friday the 13th mode: ON/OFF"
- Normally a "Case file No.13" confirmation modal appears before executing.
- **Friday the 13th mode (ON)**: clicking a message/member immediately applies the configured action (kick or BAN) plus block, with a red vignette, banner, crosshair cursor, flash, and WebAudio sound effects. Turn it off via the banner, the menu, or `Ctrl+Shift+M`. It also auto-enables on Friday the 13th (can be disabled in settings).
- **Conditional message deletion on BAN**: from the last 100 messages, only the target's duplicate spam, URL-lure, and image-promo-like messages are deleted individually. If the channel is unknown, it falls back to BAN bulk delete (`delete_message_seconds`, default 24 h).
- No report feature. Each step's success/failure is shown in a toast; if an internal API is missing, that step is not executed (fail-closed). You can never target yourself.

Install: put `EasyMurderCase.plugin.js` in your BetterDiscord plugins folder and enable it in Discord settings → BetterDiscord → Plugins.

Language: UI supports Japanese, English, Simplified Chinese, and Korean. By default it follows Discord's language setting; you can override it in the plugin settings.

Notes: unverified on the real Discord client; test on a test server with an alt account first. BetterDiscord is an unofficial client modification; use at your own risk. Kick/BAN/message deletion require the corresponding server permissions.
