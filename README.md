# Easy murder case

荒らし対策用の BetterDiscord プラグイン。13日の金曜日＋殺人事件の演出付き。
![Easy murder case](assets/easy-murder-case-icon.png)

## できること（設計）

- メンバー右クリック／メッセージ右クリックのメニューに2項目＋モード切替を追加
  - 「🔪 Easy murder case（キック＋BAN）」— キックしてからBAN（再加入不可）
  - 「🔪 Easy murder case（キック＋BAN＋ブロック）」— 上記＋ブロック
  - 「Friday the 13th mode: ON/OFF」— モード切替
- 通常時は「事件ファイル No.13」風の確認モーダルを挟んでから実行する
- **Friday the 13th mode（モードON）**
  - メッセージ／メンバーをクリックするだけで、設定した動作（キック＋BAN or キック＋BAN＋ブロック）を即実行
  - 右クリックメニューから選んだ場合も確認なしで即実行
  - 画面に赤い縁取り（ビネット）＋上部バナーを表示し、カーソルが十字になる
  - バナーのクリック、右クリックメニュー、または `Ctrl+Shift+M` でOFF
  - 13日の金曜日には自動でONになる（設定で無効化可）
  - 処分時に赤いフラッシュ＋WebAudioの効果音（外部ファイルなし）
- **BAN時の条件削除（証拠隠滅）**
  - 直近100件から、相手のメッセージのうち次の条件に一致するものだけ個別削除
    - 同一内容の連投（しきい値以上、デフォルト3件）
    - URL誘導（URL・招待リンク含む）
    - 画像付き宣伝っぽいもの（画像＋宣伝ワード／URL／本文ほぼなし）
  - チャンネルが特定できない場合のみ、BANの一括削除期間
    （`delete_message_seconds`、デフォルト24時間、設定可）にフォールバック
- 通報機能は入れていない
- 実行順序はキック→BAN（→ブロック）。途中で失敗しても残りは試行し、
  部分失敗は項目ごとにトーストで報告。サーバー外（DM等）ではブロックのみ。
- 内部APIが見つからなければ
  その項目は実行せず失敗として出す（fail-closed）
- 自分自身は常に対象外（モードON中も）

## インストール

1. BetterDiscordを導入する
2. `EasyMurderCase.plugin.js` をBetterDiscordのプラグインフォルダに置く
3. Discordの設定 → BetterDiscord → プラグイン で有効化する

## 設定

- モードON時のクリック動作（キック＋BAN＋ブロック / キック＋BAN）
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
- BetterDiscord 公式一覧への申請はしない方針（2026-12-14決定）。GitHub公開のみ。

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
  - "🔪 Easy murder case (Kick + BAN)" — kick, then ban (cannot rejoin)
  - "🔪 Easy murder case (Kick + BAN + Block)" — the above plus block
  - "Friday the 13th mode: ON/OFF"
- Normally a "Case file No.13" confirmation modal appears before executing.
- **Friday the 13th mode (ON)**: clicking a message/member immediately applies the configured action (Kick + BAN, or Kick + BAN + Block), with a red vignette, banner, crosshair cursor, flash, and WebAudio sound effects. Turn it off via the banner, the menu, or `Ctrl+Shift+M`. It also auto-enables on Friday the 13th (can be disabled in settings).
- **Conditional message deletion on BAN**: from the last 100 messages, only the target's duplicate spam, URL-lure, and image-promo-like messages are deleted individually. If the channel is unknown, it falls back to BAN bulk delete (`delete_message_seconds`, default 24 h).
- No report feature. Steps run in order kick → BAN (→ block); if one fails, the rest are still attempted and partial failure is shown per step in a toast. Outside a server (e.g. DMs), block only. if an internal API is missing, that step is not executed (fail-closed). You can never target yourself.

Install: put `EasyMurderCase.plugin.js` in your BetterDiscord plugins folder and enable it in Discord settings → BetterDiscord → Plugins.

Language: UI supports Japanese, English, Simplified Chinese, and Korean. By default it follows Discord's language setting; you can override it in the plugin settings.

Notes: unverified on the real Discord client; test on a test server with an alt account first. BetterDiscord is an unofficial client modification; use at your own risk. Kick/BAN/message deletion require the corresponding server permissions.

## 中文（简体）

Easy murder case 是一个防捣乱用的 BetterDiscord 插件，带有 13 号星期五＋杀人事件的演出风格。

- 右键点击成员或消息，会出现两个操作和一个模式切换：
  - 「🔪 Easy murder case（踢出＋封禁）」— 先踢出再封禁（无法重新加入）
  - 「🔪 Easy murder case（踢出＋封禁＋拉黑）」— 上述＋拉黑
  - 「Friday the 13th mode: ON/OFF」
- 通常会先显示「事件档案 No.13」风格的确认窗口，再执行操作。
- **Friday the 13th mode（开启时）**：点击消息/成员即可立即执行设定好的操作（踢出＋封禁，或踢出＋封禁＋拉黑），画面会显示红色边缘、顶部横幅、十字准星光标和闪烁，并播放 WebAudio 音效。点击横幅、右键菜单或 `Ctrl+Shift+M` 可关闭。13 号星期五时会自动开启（可在设置中关闭）。
- **封禁时的条件删除**：在最近 100 条消息中，只逐条删除目标用户的重复刷屏、URL 诱导和疑似图片广告消息。无法确定频道时，才回退到封禁批量删除（`delete_message_seconds`，默认 24 小时）。
- 没有举报功能。按踢出→封禁（→拉黑）的顺序执行；某一步失败时其余步骤仍会尝试，部分失败会逐步以通知显示。不在服务器内（如私信）时仅拉黑。找不到内部 API 时，该步不会执行（fail-closed）。自己永远不会成为目标。

安装：将 `EasyMurderCase.plugin.js` 放入 BetterDiscord 插件文件夹，在 Discord 设置 → BetterDiscord → 插件中启用。

语言：界面支持日语、英语、简体中文和韩语。默认跟随 Discord 的语言设置，也可在插件设置中手动选择。

注意：尚未在真实 Discord 客户端上验证；请先在测试服务器用小号试用。BetterDiscord 是非官方客户端修改，使用风险自负。踢出/封禁/删除消息需要相应的服务器权限。

## 한국어

Easy murder case는 13일의 금요일＋살인 사건 연출이 들어간, 어그로 대책용 BetterDiscord 플러그인입니다.

- 멤버나 메시지를 우클릭하면 두 가지 동작과 모드 전환이 나타납니다:
  - 「🔪 Easy murder case (킥＋BAN)」 — 킥한 뒤 BAN(재입장 불가)
  - 「🔪 Easy murder case (킥＋BAN＋차단)」 — 위 동작＋차단
  - 「Friday the 13th mode: ON/OFF」
- 평소에는 「사건 파일 No.13」 스타일의 확인 창을 거친 뒤 실행됩니다.
- **Friday the 13th mode (켜진 상태)**: 메시지/멤버를 클릭하면 설정한 동작(킥＋BAN, 또는 킥＋BAN＋차단)이 즉시 실행되며, 붉은 비네트, 상단 배너, 십자 커서, 플래시, WebAudio 효과음이 표시됩니다. 배너 클릭, 우클릭 메뉴, `Ctrl+Shift+M`으로 끌 수 있습니다. 13일의 금요일에는 자동으로 켜집니다(설정에서 끌 수 있음).
- **BAN 시 조건 삭제**: 최근 100개 메시지 중 대상 사용자의 중복 도배, URL 유도, 이미지 광고로 보이는 메시지만 개별 삭제합니다. 채널을 특정할 수 없을 때만 BAN 일괄 삭제(`delete_message_seconds`, 기본 24시간)로 대체합니다.
- 신고 기능은 없습니다. 킥→BAN(→차단) 순서로 실행되며, 한 단계가 실패해도 나머지는 시도하고 부분 실패는 단계별로 토스트에 표시됩니다. 서버 밖(DM 등)에서는 차단만 합니다. 내부 API를 찾지 못하면 그 단계는 실행되지 않습니다(fail-closed). 자기 자신은 절대 대상이 되지 않습니다.

설치: `EasyMurderCase.plugin.js`를 BetterDiscord 플러그인 폴더에 넣고 Discord 설정 → BetterDiscord → 플러그인에서 활성화하세요.

언어: UI는 일본어, 영어, 중국어(간체), 한국어를 지원합니다. 기본값은 Discord 언어 설정을 따르며, 플러그인 설정에서 직접 선택할 수도 있습니다.

주의: 실제 Discord 클라이언트에서는 미검증입니다. 테스트 서버와 부계정으로 먼저 시험해 보세요. BetterDiscord는 비공식 클라이언트 개조이며 사용은 자기 책임입니다. 킥/BAN/메시지 삭제에는 해당 서버 권한이 필요합니다.
