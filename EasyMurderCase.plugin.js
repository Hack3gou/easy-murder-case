/**
 * @name EasyMurderCase
 * @author 3号
 * @description 荒らし対策用。右クリックからキック＋BAN（＋ブロック）。13日の金曜日モードONでクリック一発処分＋画面効果＋音。BAN時は連投・URL誘導・画像宣伝っぽいメッセージを条件削除します。
 * @version 0.3.0
 */

"use strict";

/*
 * Easy murder case (prototype)
 *
 * 設計メモ:
 * - 入口は user-context（メンバー右クリック）と message（メッセージ右クリック）。
 *   メニューは2種類のみ: キック＋BAN / キック＋BAN＋ブロック。通報機能はなし。
 * - 通常時は確認モーダル（殺人事件ファイル風の文言）を挟む。
 * - モードON（Friday the 13th mode）中は、メッセージ／メンバーを
 *   クリックするだけで設定したデフォルト動作（キック＋BAN or キック＋BAN＋ブロック）を実行。
 *   実行順序はキック→BAN（→ブロック）。途中で失敗しても残りは試行し、
 *   部分失敗はトーストで項目ごとに分かるようにする。サーバー外ではブロックのみ。
 *   右クリックメニューから選んだ場合も確認なしで即実行する。
 *   モードON中は赤いビネット＋バナー＋カーソル変更で一目で分かるようにし、
 *   クリック時に WebAudio で効果音を鳴らす（外部ファイルなし）。
 * - BAN時のメッセージ削除は条件付き:
 *   同一内容の連投 / URL誘導 / 画像付き宣伝っぽいものだけを、
 *   直近メッセージから選んで個別削除する（要「メッセージ管理」権限）。
 *   チャンネルが特定できない場合のみ、BANの delete_message_seconds
 *   （設定値）で一括削除にフォールバックする。
 * - キック／BAN／ブロック／削除は Discord クライアント内部の関数を探して使う。
 *   見つからない場合は実行せず、失敗として報告する（fail-closed）。
 * - 自分自身は常に対象外。Discord 内部 API は非公開で壊れる可能性がある。
 *   実クライアント未検証。
 */

const PLUGIN_NAME = "EasyMurderCase";

const DEFAULT_SETTINGS = Object.freeze({
    reason: "荒らし対策 (Easy murder case)",
    // モードON時のクリックで実行する動作: "kick-ban" | "kick-ban-block"
    modeDefaultAction: "kick-ban-block",
    autoFriday13: true,
    sound: true,
    effects: true,
    // BAN時の条件削除
    deleteDuplicates: true,
    deleteUrls: true,
    deleteImagePromo: true,
    // 同一内容が何件以上で「連投」とみなすか
    duplicateThreshold: 3,
    // チャンネル不明時のフォールバック一括削除期間（秒）。0で削除なし
    banDeleteSecondsFallback: 86400,
    // UI言語: "auto" | "ja" | "en" | "zh" | "ko"
    language: "auto",
});


/* ---- i18n: ja / en / zh (Simplified) / ko ---- */
const SUPPORTED_LOCALES = ["ja", "en", "zh", "ko"];

function normalizeLocale(raw) {
    const value = String(raw || "").toLowerCase();
    if (value.startsWith("ja")) return "ja";
    if (value.startsWith("zh")) return "zh";
    if (value.startsWith("ko")) return "ko";
    if (value.startsWith("en")) return "en";
    return null;
}

function detectLocale() {
    try {
        const docLang =
            typeof document !== "undefined" && document.documentElement
                ? document.documentElement.lang
                : null;
        const fromDoc = normalizeLocale(docLang);
        if (fromDoc) return fromDoc;
    } catch (_) {}
    try {
        const nav =
            typeof navigator !== "undefined"
                ? navigator.language || (navigator.languages && navigator.languages[0])
                : null;
        const fromNav = normalizeLocale(nav);
        if (fromNav) return fromNav;
    } catch (_) {}
    return "en";
}

function resolveLocale(setting) {
    if (setting && setting !== "auto" && SUPPORTED_LOCALES.includes(setting)) return setting;
    return detectLocale();
}

function formatString(template, vars) {
    return String(template).replace(/\{(\w+)\}/g, (_, key) =>
        vars && vars[key] != null ? String(vars[key]) : ""
    );
}

const STRINGS = {
    ja: {
        banner: "🔪 EASY MURDER CASE — Friday the 13th mode ON｜クリックで処分（{action}）｜バナーをクリックでOFF",
        kick: "キック", ban: "BAN", block: "ブロック",
        comboKickBan: "キック＋BAN", comboKickBanBlock: "キック＋BAN＋ブロック",
        modeOnToast: "🔪 Easy murder case: Friday the 13th mode ON\nクリックで処分。バナーか Ctrl+Shift+M でOFF。",
        modeOffToast: "Easy murder case: モードOFF。事件は終わったよ。",
        selfTarget: "Easy murder case: 自分自身は対象にできないよ",
        kickApiMissing: "キック用の内部APIが見つかりませんでした",
        banApiMissing: "BAN用の内部APIが見つかりませんでした",
        blockApiMissing: "ブロック用の内部APIが見つかりませんでした",
        purgeApiMissing: "メッセージ削除用の内部APIが見つかりませんでした",
        purgeResult: "証拠隠滅（条件一致メッセージ削除）: {count}件",
        stepOk: "{step}: OK",
        stepFailed: "{step}: 失敗（{error}）",
        failedMarker: "失敗",
        resultTitle: "🔪 Easy murder case: {username} の事件ファイル",
        caseClosed: "事件解決。13日の金曜日は終わったよ。",
        labelPurge: "証拠隠滅（連投・URL誘導・画像宣伝メッセージの条件削除）",
        labelKick: "サーバーからキック（退会させる）",
        labelBan: "サーバーからBAN（再加入不可）",
        labelBlock: "ブロック",
        confirmSuspect: "事件ファイル No.13 — 容疑者: {username}（ID: {userId}）",
        confirmIntro: "次の処分を実行するよ。取り消しはできないものもあるから確認してね。",
        confirmPermission: "{action}には対応する権限がいるよ。権限がなければその項目だけ失敗する。",
        confirmBlockOnly: "サーバー外なのでブロックだけだよ。",
        confirmText: "処分する", cancelText: "見逃す",
        menuKickBan: "🔪 Easy murder case（キック＋BAN）",
        menuKickBanBlock: "🔪 Easy murder case（キック＋BAN＋ブロック）",
        menuModeOff: "Friday the 13th mode: OFFにする",
        menuModeOn: "Friday the 13th mode: ONにする（クリック一発処分）",
        languageName: "言語 / Language",
        languageNote: "UIの言語です。自動はDiscordの言語設定に従います。",
        languageAuto: "自動",
        modeActionName: "モードON時のクリック動作",
        modeActionNote: "Friday the 13th mode中にクリックした時の処分です。キック→BANの順に実行します。",
        optKickBanBlock: "キック＋BAN＋ブロック", optKickBan: "キック＋BAN",
        autoFridayName: "13日の金曜日に自動でモードON",
        autoFridayNote: "13日の金曜日になるとFriday the 13th modeが勝手にONになります。",
        soundName: "効果音",
        soundNote: "モード切替時と処分時にWebAudioで音を鳴らします。",
        effectsName: "画面効果",
        effectsNote: "モードON中の赤い縁取り・バナーと、処分時のフラッシュです。",
        deleteDupName: "BAN時: 同一内容の連投を削除",
        deleteDupNote: "直近100件で同一内容がしきい値以上のものを消します。",
        deleteUrlName: "BAN時: URL誘導メッセージを削除",
        deleteUrlNote: "URL・招待リンクを含む相手のメッセージを消します。",
        deleteImgName: "BAN時: 画像付き宣伝っぽいメッセージを削除",
        deleteImgNote: "画像＋宣伝ワード／URL／本文ほぼなしのものを消します。",
        thresholdName: "連投のしきい値（件）",
        thresholdNote: "同一内容がこの件数以上で連投とみなします。",
        fallbackName: "BAN一括削除フォールバック（秒）",
        fallbackNote: "チャンネルが特定できない時だけ使う一括削除期間。0で削除なし、最大604800（7日）。",
        reasonName: "キック／BAN理由（監査ログ）",
        reasonNote: "サーバーの監査ログに残る理由です。",
    },
    en: {
        banner: "🔪 EASY MURDER CASE — Friday the 13th mode ON | Click to punish ({action}) | Click banner to turn OFF",
        kick: "Kick", ban: "BAN", block: "Block",
        comboKickBan: "Kick + BAN", comboKickBanBlock: "Kick + BAN + Block",
        modeOnToast: "🔪 Easy murder case: Friday the 13th mode ON\nClick to punish. Banner or Ctrl+Shift+M to turn OFF.",
        modeOffToast: "Easy murder case: Mode OFF. The case is closed.",
        selfTarget: "Easy murder case: You cannot target yourself",
        kickApiMissing: "Internal API for kicking was not found",
        banApiMissing: "Internal API for banning was not found",
        blockApiMissing: "Internal API for blocking was not found",
        purgeApiMissing: "Internal API for deleting messages was not found",
        purgeResult: "Evidence cleanup (matching messages deleted): {count}",
        stepOk: "{step}: OK",
        stepFailed: "{step}: Failed ({error})",
        failedMarker: "Failed",
        resultTitle: "🔪 Easy murder case: Case file for {username}",
        caseClosed: "Case solved. Friday the 13th is over.",
        labelPurge: "Evidence cleanup (delete duplicate spam / URL lures / image promos)",
        labelKick: "Kick from server",
        labelBan: "Ban from server (cannot rejoin)",
        labelBlock: "Block",
        confirmSuspect: "Case file No.13 — Suspect: {username} (ID: {userId})",
        confirmIntro: "The following will be carried out. Some actions cannot be undone, so please confirm.",
        confirmPermission: "{action} requires the corresponding permission. Without it, only that item fails.",
        confirmBlockOnly: "Outside a server, so block only.",
        confirmText: "Punish", cancelText: "Let them go",
        menuKickBan: "🔪 Easy murder case (Kick + BAN)",
        menuKickBanBlock: "🔪 Easy murder case (Kick + BAN + Block)",
        menuModeOff: "Friday the 13th mode: Turn OFF",
        menuModeOn: "Friday the 13th mode: Turn ON (one-click punish)",
        languageName: "Language / 言語",
        languageNote: "UI language. Auto follows Discord's language setting.",
        languageAuto: "Auto",
        modeActionName: "Click action while mode is ON",
        modeActionNote: "Punishment when clicking during Friday the 13th mode. Runs kick, then BAN.",
        optKickBanBlock: "Kick + BAN + Block", optKickBan: "Kick + BAN",
        autoFridayName: "Auto-enable mode on Friday the 13th",
        autoFridayNote: "Friday the 13th mode turns itself ON when the date is Friday the 13th.",
        soundName: "Sound effects",
        soundNote: "Play WebAudio sounds on mode toggle and punishment.",
        effectsName: "Screen effects",
        effectsNote: "Red vignette and banner while mode is ON, plus flash on punishment.",
        deleteDupName: "On BAN: delete duplicate spam",
        deleteDupNote: "Deletes identical messages appearing at least the threshold times in the last 100.",
        deleteUrlName: "On BAN: delete URL-lure messages",
        deleteUrlNote: "Deletes the target's messages containing URLs or invite links.",
        deleteImgName: "On BAN: delete image-promo-like messages",
        deleteImgNote: "Deletes image messages with promo words, URLs, or almost no text.",
        thresholdName: "Duplicate threshold (count)",
        thresholdNote: "Identical content at or above this count counts as spam.",
        fallbackName: "BAN bulk-delete fallback (seconds)",
        fallbackNote: "Bulk delete period used only when the channel is unknown. 0 = none, max 604800 (7 days).",
        reasonName: "Kick/BAN reason (audit log)",
        reasonNote: "Reason left in the server audit log.",
    },
    zh: {
        banner: "🔪 EASY MURDER CASE — 13号星期五模式 ON｜点击处分（{action}）｜点击横幅关闭",
        kick: "踢出", ban: "封禁", block: "拉黑",
        comboKickBan: "踢出＋封禁", comboKickBanBlock: "踢出＋封禁＋拉黑",
        modeOnToast: "🔪 Easy murder case: 13号星期五模式 ON\n点击处分。点击横幅或 Ctrl+Shift+M 关闭。",
        modeOffToast: "Easy murder case: 模式已关闭。案件结束了。",
        selfTarget: "Easy murder case: 不能以自己为目标",
        kickApiMissing: "未找到踢出用的内部 API",
        banApiMissing: "未找到封禁用内部 API",
        blockApiMissing: "未找到拉黑用的内部 API",
        purgeApiMissing: "未找到删除消息用的内部 API",
        purgeResult: "销毁证据（删除符合条件的消息）: {count} 条",
        stepOk: "{step}: OK",
        stepFailed: "{step}: 失败（{error}）",
        failedMarker: "失败",
        resultTitle: "🔪 Easy murder case: {username} 的案件档案",
        caseClosed: "案件解决。13号星期五结束了。",
        labelPurge: "销毁证据（删除刷屏・URL诱导・图片宣传消息）",
        labelKick: "从服务器踢出",
        labelBan: "从服务器封禁（无法重新加入）",
        labelBlock: "拉黑",
        confirmSuspect: "案件档案 No.13 — 嫌疑人: {username}（ID: {userId}）",
        confirmIntro: "将执行以下处分。有些无法撤销，请确认。",
        confirmPermission: "{action}需要相应权限。没有权限时仅该项失败。",
        confirmBlockOnly: "不在服务器内，因此仅拉黑。",
        confirmText: "处分", cancelText: "放过",
        menuKickBan: "🔪 Easy murder case（踢出＋封禁）",
        menuKickBanBlock: "🔪 Easy murder case（踢出＋封禁＋拉黑）",
        menuModeOff: "13号星期五模式: 关闭",
        menuModeOn: "13号星期五模式: 开启（点击一键处分）",
        languageName: "语言 / Language",
        languageNote: "界面语言。自动将跟随 Discord 的语言设置。",
        languageAuto: "自动",
        modeActionName: "模式开启时的点击动作",
        modeActionNote: "13号星期五模式中点击时的处分。按踢出→封禁的顺序执行。",
        optKickBanBlock: "踢出＋封禁＋拉黑", optKickBan: "踢出＋封禁",
        autoFridayName: "13号星期五自动开启模式",
        autoFridayNote: "到了13号星期五，13号星期五模式会自动开启。",
        soundName: "音效",
        soundNote: "模式切换和处分时用 WebAudio 播放声音。",
        effectsName: "画面效果",
        effectsNote: "模式开启时的红色边框・横幅，以及处分时的闪光。",
        deleteDupName: "封禁时: 删除相同内容刷屏",
        deleteDupNote: "删除最近100条中相同内容达到阈值的消息。",
        deleteUrlName: "封禁时: 删除 URL 诱导消息",
        deleteUrlNote: "删除对方包含 URL・邀请链接的消息。",
        deleteImgName: "封禁时: 删除疑似图片宣传消息",
        deleteImgNote: "删除图片＋宣传词／URL／几乎无正文的消息。",
        thresholdName: "刷屏阈值（条）",
        thresholdNote: "相同内容达到此条数以上视为刷屏。",
        fallbackName: "封禁批量删除回退（秒）",
        fallbackNote: "仅在无法确定频道时使用的批量删除时长。0为不删除，最大604800（7天）。",
        reasonName: "踢出／封禁理由（审计日志）",
        reasonNote: "留在服务器审计日志中的理由。",
    },
    ko: {
        banner: "🔪 EASY MURDER CASE — 13일의 금요일 모드 ON｜클릭으로 처분({action})｜배너 클릭으로 OFF",
        kick: "킥", ban: "BAN", block: "차단",
        comboKickBan: "킥+BAN", comboKickBanBlock: "킥+BAN+차단",
        modeOnToast: "🔪 Easy murder case: 13일의 금요일 모드 ON\n클릭으로 처분. 배너나 Ctrl+Shift+M으로 OFF.",
        modeOffToast: "Easy murder case: 모드 OFF. 사건은 끝났어.",
        selfTarget: "Easy murder case: 자기 자신은 대상으로 할 수 없어",
        kickApiMissing: "킥용 내부 API를 찾을 수 없었습니다",
        banApiMissing: "BAN용 내부 API를 찾을 수 없었습니다",
        blockApiMissing: "차단용 내부 API를 찾을 수 없었습니다",
        purgeApiMissing: "메시지 삭제용 내부 API를 찾을 수 없었습니다",
        purgeResult: "증거 인멸(조건 일치 메시지 삭제): {count}건",
        stepOk: "{step}: OK",
        stepFailed: "{step}: 실패({error})",
        failedMarker: "실패",
        resultTitle: "🔪 Easy murder case: {username}의 사건 파일",
        caseClosed: "사건 해결. 13일의 금요일은 끝났어.",
        labelPurge: "증거 인멸(도배・URL 유도・이미지 홍보 메시지 조건 삭제)",
        labelKick: "서버에서 킥(퇴장시키기)",
        labelBan: "서버에서 BAN(재가입 불가)",
        labelBlock: "차단",
        confirmSuspect: "사건 파일 No.13 — 용의자: {username}(ID: {userId})",
        confirmIntro: "다음 처분을 실행할게. 되돌릴 수 없는 것도 있으니 확인해줘.",
        confirmPermission: "{action}에는 해당 권한이 필요해. 권한이 없으면 그 항목만 실패해.",
        confirmBlockOnly: "서버 밖이라 차단만 할게.",
        confirmText: "처분하기", cancelText: "봐주기",
        menuKickBan: "🔪 Easy murder case(킥+BAN)",
        menuKickBanBlock: "🔪 Easy murder case(킥+BAN+차단)",
        menuModeOff: "13일의 금요일 모드: OFF로 하기",
        menuModeOn: "13일의 금요일 모드: ON으로 하기(클릭 한 번 처분)",
        languageName: "언어 / Language",
        languageNote: "UI 언어입니다. 자동은 Discord 언어 설정을 따릅니다.",
        languageAuto: "자동",
        modeActionName: "모드 ON 시 클릭 동작",
        modeActionNote: "13일의 금요일 모드 중 클릭했을 때의 처분입니다. 킥→BAN 순서로 실행합니다.",
        optKickBanBlock: "킥+BAN+차단", optKickBan: "킥+BAN",
        autoFridayName: "13일의 금요일에 자동으로 모드 ON",
        autoFridayNote: "13일의 금요일이 되면 13일의 금요일 모드가 자동으로 ON 됩니다.",
        soundName: "효과음",
        soundNote: "모드 전환 시와 처분 시 WebAudio로 소리를 냅니다.",
        effectsName: "화면 효과",
        effectsNote: "모드 ON 중 빨간 테두리・배너와 처분 시 플래시입니다.",
        deleteDupName: "BAN 시: 동일 내용 도배 삭제",
        deleteDupNote: "최근 100건에서 동일 내용이 임계값 이상인 것을 지웁니다.",
        deleteUrlName: "BAN 시: URL 유도 메시지 삭제",
        deleteUrlNote: "URL・초대 링크를 포함한 상대 메시지를 지웁니다.",
        deleteImgName: "BAN 시: 이미지 홍보 같은 메시지 삭제",
        deleteImgNote: "이미지+홍보 단어/URL/본문 거의 없음인 것을 지웁니다.",
        thresholdName: "도배 임계값(건)",
        thresholdNote: "동일 내용이 이 건수 이상이면 도배로 봅니다.",
        fallbackName: "BAN 일괄 삭제 폴백(초)",
        fallbackNote: "채널을 특정할 수 없을 때만 쓰는 일괄 삭제 기간. 0이면 삭제 없음, 최대 604800(7일).",
        reasonName: "킥/BAN 이유(감사 로그)",
        reasonNote: "서버 감사 로그에 남는 이유입니다.",
    },
};

function translate(locale, key, vars) {
    const table = STRINGS[locale] || STRINGS.en;
    return formatString(table[key] || STRINGS.en[key] || key, vars);
}

function isId(value) {
    return typeof value === "string" && /^\d{5,}$/.test(value);
}

/*
 * 右クリックメニューの props から対象を取り出す。
 * user-context: props.user / props.guildId
 * message:      props.message.author / props.channel.guild_id など
 */
function extractTarget(props) {
    if (!props || typeof props !== "object") return null;

    const message = props.message || null;
    const user = props.user || (message && message.author) || null;
    if (!user || !isId(String(user.id || ""))) return null;

    const channel = props.channel || null;
    const guildId =
        props.guildId ||
        props.guild_id ||
        (channel && (channel.guild_id || channel.guildId)) ||
        (message && (message.guild_id || message.guildId)) ||
        null;

    return {
        userId: String(user.id),
        username: user.username || user.globalName || String(user.id),
        guildId: guildId && isId(String(guildId)) ? String(guildId) : null,
        messageId: message && isId(String(message.id || "")) ? String(message.id) : null,
        channelId:
            (channel && channel.id) || (message && (message.channel_id || message.channelId)) || null,
    };
}

/*
 * React props の入れ子から対象を探す（モードON時のクリック用）。
 * message / user / author を持つオブジェクトを深さ制限付きで探索する。
 */
function findTargetInProps(root, maxDepth) {
    const limit = typeof maxDepth === "number" ? maxDepth : 6;
    const seen = new Set();
    const queue = [{ node: root, depth: 0 }];
    while (queue.length) {
        const { node, depth } = queue.shift();
        if (!node || typeof node !== "object" || seen.has(node)) continue;
        seen.add(node);
        const target = extractTarget(node);
        if (target && (node.message || node.user)) return target;
        if (depth >= limit) continue;
        for (const key of Object.keys(node)) {
            const value = node[key];
            if (value && typeof value === "object") {
                queue.push({ node: value, depth: depth + 1 });
            }
        }
    }
    return null;
}

/*
 * 処分モードを正規化する。
 * 現行: "kick-ban" | "kick-ban-block"
 * 旧設定値（v0.2.0以前）: "ban"（BAN＋ブロック）→ "kick-ban-block"、
 *                          "kick"（キック＋ブロック）→ "kick-ban"
 */
function normalizeMode(mode) {
    if (mode === "kick-ban" || mode === "kick-ban-block") return mode;
    if (mode === "kick") return "kick-ban";
    return "kick-ban-block";
}

/*
 * 実行計画。mode は "kick-ban" | "kick-ban-block"。
 * 実行順序はキック→BAN（→ブロック）。条件削除はBAN前に行う。
 * サーバー外（DM等）ではキック/BAN不可なのでブロックのみ。
 */
function buildPlan(target, settings, mode) {
    if (!target) return [];
    if (!target.guildId) return ["block"];
    const plan = [];
    if (target.channelId && spamDeletionEnabled(settings)) {
        plan.push("purge-spam");
    }
    plan.push("kick", "ban");
    if (normalizeMode(mode) === "kick-ban-block") plan.push("block");
    return plan;
}

function spamDeletionEnabled(settings) {
    return Boolean(
        settings &&
            (settings.deleteDuplicates || settings.deleteUrls || settings.deleteImagePromo)
    );
}

/* ---- BAN時の条件削除: 純粋関数群（テスト可能） ---- */

function normalizeContent(content) {
    return String(content || "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
}

const URL_PATTERN = /(https?:\/\/|www\.|discord\.gg\/|discord\.com\/invite\/)[^\s]+/i;

function hasUrl(message) {
    return URL_PATTERN.test(String((message && message.content) || ""));
}

function hasImage(message) {
    if (!message) return false;
    const attachments = message.attachments || [];
    if (
        attachments.some(
            (a) =>
                a &&
                ((a.content_type && a.content_type.startsWith("image/")) ||
                    /\.(png|jpe?g|gif|webp)(\?|$)/i.test(a.filename || a.url || ""))
        )
    ) {
        return true;
    }
    const embeds = message.embeds || [];
    return embeds.some((e) => e && (e.image || e.thumbnail || e.type === "image"));
}

const PROMO_PATTERN =
    /(無料|プレゼント|配布|稼げる|副業|投資|クリック|登録|限定|キャンペーン|free|nitro|gift|giveaway|claim|airdrop|crypto|earn|bonus)/i;

function isImagePromo(message) {
    if (!hasImage(message)) return false;
    const content = String((message && message.content) || "");
    // 画像＋宣伝ワード、または画像＋URL、または画像のみ（本文なし・極短）
    return PROMO_PATTERN.test(content) || hasUrl(message) || normalizeContent(content).length <= 2;
}

/*
 * 直近メッセージ一覧から、削除対象のメッセージIDを選ぶ。
 * - 対象ユーザーのメッセージだけ
 * - 同一内容（正規化後）が threshold 件以上 → その全部
 * - URLを含む → 対象
 * - 画像付き宣伝っぽい → 対象
 */
function selectSpamMessages(messages, targetUserId, settings) {
    if (!Array.isArray(messages) || !targetUserId) return [];
    const own = messages.filter(
        (m) => m && m.author && String(m.author.id) === String(targetUserId) && isId(String(m.id || ""))
    );
    const selected = new Set();

    if (settings.deleteDuplicates) {
        const threshold = Math.max(2, Number(settings.duplicateThreshold) || 3);
        const byContent = new Map();
        for (const m of own) {
            const key = normalizeContent(m.content);
            if (!key) continue;
            if (!byContent.has(key)) byContent.set(key, []);
            byContent.get(key).push(m);
        }
        for (const group of byContent.values()) {
            if (group.length >= threshold) {
                for (const m of group) selected.add(String(m.id));
            }
        }
    }
    if (settings.deleteUrls) {
        for (const m of own) if (hasUrl(m)) selected.add(String(m.id));
    }
    if (settings.deleteImagePromo) {
        for (const m of own) if (isImagePromo(m)) selected.add(String(m.id));
    }
    return [...selected];
}

/* ---- 本体 ---- */

function isFriday13(date) {
    const d = date || new Date();
    return d.getDay() === 5 && d.getDate() === 13;
}

class EasyMurderCase {
    constructor() {
        this.settings = { ...DEFAULT_SETTINGS };
        this.unpatches = [];
        this.modeOn = false;
        this.overlay = null;
        this.audioCtx = null;
        this.boundClick = null;
        this.boundKey = null;
        if (this.autoTimer) clearInterval(this.autoTimer);
        this.autoTimer = null;
        this.executing = false;
    }

    loadSettings() {
        try {
            const saved = BdApi.Data.load(PLUGIN_NAME, "settings");
            if (saved && typeof saved === "object") {
                this.settings = { ...DEFAULT_SETTINGS, ...saved };
            }
            if (!["auto", ...SUPPORTED_LOCALES].includes(this.settings.language)) {
                this.settings.language = "auto";
            }
            this.settings.modeDefaultAction = normalizeMode(this.settings.modeDefaultAction);
        } catch (_) {
            this.settings = { ...DEFAULT_SETTINGS };
        }
    }

    saveSettings() {
        try {
            BdApi.Data.save(PLUGIN_NAME, "settings", this.settings);
        } catch (_) {}
    }

    t(key, vars) {
        return translate(resolveLocale(this.settings.language), key, vars);
    }

    toast(message, type) {
        try {
            BdApi.UI.showToast(message, { type: type || "info" });
        } catch (_) {
            console.log(`[${PLUGIN_NAME}] ${message}`);
        }
    }

    findModuleByKeys(...keys) {
        try {
            return BdApi.Webpack.getByKeys(...keys) || null;
        } catch (_) {
            return null;
        }
    }

    findStore(name) {
        try {
            return BdApi.Webpack.getStore(name) || null;
        } catch (_) {
            return null;
        }
    }

    http() {
        return this.findModuleByKeys("get", "post", "put", "patch", "del");
    }

    currentUserId() {
        const store = this.findStore("UserStore");
        try {
            const me = store && store.getCurrentUser && store.getCurrentUser();
            return me && me.id ? String(me.id) : null;
        } catch (_) {
            return null;
        }
    }

    /* ---- 効果音（WebAudio、外部ファイルなし） ---- */

    playSound(kind) {
        if (!this.settings.sound) return;
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return;
            if (!this.audioCtx) this.audioCtx = new Ctx();
            const ctx = this.audioCtx;
            if (ctx.state === "suspended") ctx.resume();
            const now = ctx.currentTime;

            const tone = (freqFrom, freqTo, start, dur, type, gainValue) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = type;
                osc.frequency.setValueAtTime(freqFrom, now + start);
                osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqTo), now + start + dur);
                gain.gain.setValueAtTime(gainValue, now + start);
                gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
                osc.connect(gain).connect(ctx.destination);
                osc.start(now + start);
                osc.stop(now + start + dur + 0.02);
            };
            const noise = (start, dur, gainValue) => {
                const buffer = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
                const data = buffer.getChannelData(0);
                for (let i = 0; i < data.length; i++) {
                    data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
                }
                const src = ctx.createBufferSource();
                src.buffer = buffer;
                const filter = ctx.createBiquadFilter();
                filter.type = "bandpass";
                filter.frequency.setValueAtTime(4000, now + start);
                filter.frequency.exponentialRampToValueAtTime(600, now + start + dur);
                const gain = ctx.createGain();
                gain.gain.setValueAtTime(gainValue, now + start);
                gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
                src.connect(filter).connect(gain).connect(ctx.destination);
                src.start(now + start);
            };

            if (kind === "mode-on") {
                // 13日の金曜日っぽい不穏な二音（キ、キ、キ…）
                tone(1568, 1568, 0, 0.12, "sine", 0.12);
                tone(1568, 1568, 0.18, 0.12, "sine", 0.12);
                tone(1175, 1175, 0.36, 0.3, "sine", 0.12);
            } else if (kind === "mode-off") {
                tone(1175, 880, 0, 0.2, "sine", 0.08);
            } else {
                // 処分時: 斬撃ノイズ＋下降音＋重い一撃（気持ちいいやつ）
                noise(0, 0.18, 0.25);
                tone(900, 120, 0, 0.25, "sawtooth", 0.15);
                tone(140, 45, 0.08, 0.35, "sine", 0.35);
            }
        } catch (_) {}
    }

    /* ---- モードON時の画面効果 ---- */

    showOverlay() {
        this.hideOverlay();
        if (!this.settings.effects || typeof document === "undefined") return;
        const overlay = document.createElement("div");
        overlay.id = "easy-murder-case-overlay";
        overlay.style.cssText = [
            "position:fixed",
            "inset:0",
            "pointer-events:none",
            "z-index:9998",
            "box-shadow:inset 0 0 140px 40px rgba(160,0,0,0.55)",
            "border:3px solid rgba(200,0,0,0.8)",
            "box-sizing:border-box",
        ].join(";");
        const banner = document.createElement("div");
        banner.textContent = this.t("banner", {
            action: this.t(
                normalizeMode(this.settings.modeDefaultAction) === "kick-ban-block"
                    ? "comboKickBanBlock"
                    : "comboKickBan"
            ),
        });
        banner.style.cssText = [
            "position:fixed",
            "top:0",
            "left:50%",
            "transform:translateX(-50%)",
            "z-index:9999",
            "pointer-events:auto",
            "cursor:pointer",
            "background:rgba(20,0,0,0.9)",
            "color:#ffdddd",
            "border:1px solid #a00",
            "border-top:none",
            "border-radius:0 0 10px 10px",
            "padding:6px 16px",
            "font-size:13px",
            "font-weight:700",
            "letter-spacing:0.04em",
            "white-space:nowrap",
        ].join(";");
        banner.addEventListener("click", (event) => {
            event.stopPropagation();
            event.preventDefault();
            this.setMode(false);
        });
        overlay.appendChild(banner);
        document.body.appendChild(overlay);
        document.body.style.cursor = "crosshair";
        this.overlay = overlay;
    }

    hideOverlay() {
        if (this.overlay) {
            this.overlay.remove();
            this.overlay = null;
        }
        if (typeof document !== "undefined" && document.body) {
            document.body.style.cursor = "";
        }
    }

    flashEffect() {
        if (!this.settings.effects || typeof document === "undefined") return;
        const flash = document.createElement("div");
        flash.style.cssText = [
            "position:fixed",
            "inset:0",
            "pointer-events:none",
            "z-index:10000",
            "background:radial-gradient(circle, rgba(255,0,0,0) 40%, rgba(200,0,0,0.45) 100%)",
            "transition:opacity 0.45s ease-out",
            "opacity:1",
        ].join(";");
        document.body.appendChild(flash);
        requestAnimationFrame(() => {
            flash.style.opacity = "0";
            setTimeout(() => flash.remove(), 500);
        });
    }

    /* ---- モード切替 ---- */

    setMode(on) {
        this.modeOn = Boolean(on);
        if (this.modeOn) {
            this.showOverlay();
            this.playSound("mode-on");
            this.toast(this.t("modeOnToast"), "info");
        } else {
            this.hideOverlay();
            this.playSound("mode-off");
            this.toast(this.t("modeOffToast"), "info");
        }
    }

    /* クリックされたDOM要素から React props を辿って対象を探す */
    targetFromDom(event) {
        let node = event && event.target;
        while (node && node !== document.body) {
            for (const key of Object.keys(node)) {
                if (key.startsWith("__reactProps$") || key.startsWith("__reactFiber$")) {
                    const fiber = node[key];
                    const props =
                        (fiber && (fiber.memoizedProps || fiber.pendingProps)) || fiber;
                    const target = findTargetInProps(props);
                    if (target) return target;
                    // fiber の親も辿る
                    let parent = fiber && fiber.return;
                    let hops = 0;
                    while (parent && hops < 12) {
                        const found = findTargetInProps(
                            parent.memoizedProps || parent.pendingProps
                        );
                        if (found) return found;
                        parent = parent.return;
                        hops++;
                    }
                }
            }
            node = node.parentElement;
        }
        return null;
    }

    onDocumentClick(event) {
        if (!this.modeOn || this.executing) return;
        if (this.overlay && this.overlay.contains(event.target)) return;
        const target = this.targetFromDom(event);
        if (!target) return;
        if (target.userId === this.currentUserId()) {
            this.toast(this.t("selfTarget"), "error");
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        this.playSound("execute");
        this.flashEffect();
        this.execute(target, this.settings.modeDefaultAction);
    }

    /* ---- 処分アクション ---- */

    async kick(target) {
        const candidates = [
            ["kickMember"],
            ["kickGuildMember"],
            ["removeGuildMember"],
            ["removeMember"],
        ];
        let lastError = null;
        for (const keys of candidates) {
            const mod = this.findModuleByKeys(...keys);
            const fn = mod && mod[keys[0]];
            if (typeof fn === "function") {
                try {
                    await fn(target.guildId, target.userId, this.settings.reason);
                    return;
                } catch (error) {
                    lastError = error;
                }
            }
        }
        const http = this.http();
        if (http && typeof http.del === "function") {
            await http.del({
                url: `/guilds/${target.guildId}/members/${target.userId}`,
                reason: this.settings.reason,
            });
            return;
        }
        throw lastError || new Error(this.t("kickApiMissing"));
    }

    async ban(target, deleteSeconds) {
        const candidates = [["banMember"], ["banGuildMember"], ["createGuildBan"]];
        let lastError = null;
        for (const keys of candidates) {
            const mod = this.findModuleByKeys(...keys);
            const fn = mod && mod[keys[0]];
            if (typeof fn === "function") {
                try {
                    await fn(target.guildId, target.userId, this.settings.reason);
                    return;
                } catch (error) {
                    lastError = error;
                }
            }
        }
        const http = this.http();
        if (http && typeof http.put === "function") {
            // キック済み（非メンバー）でも PUT ban でBANできる
            await http.put({
                url: `/guilds/${target.guildId}/bans/${target.userId}`,
                body: { delete_message_seconds: deleteSeconds || 0 },
                reason: this.settings.reason,
            });
            return;
        }
        throw lastError || new Error(this.t("banApiMissing"));
    }

    async block(target) {
        const blockMod = this.findModuleByKeys("blockUser");
        if (blockMod && typeof blockMod.blockUser === "function") {
            await blockMod.blockUser(target.userId);
            return;
        }
        const relMod = this.findModuleByKeys("addRelationship");
        if (relMod && typeof relMod.addRelationship === "function") {
            // RelationshipTypes.BLOCKED = 2
            await relMod.addRelationship({ userId: target.userId, type: 2 });
            return;
        }
        throw new Error(this.t("blockApiMissing"));
    }

    /*
     * BAN前の条件削除。直近100件から条件一致だけ個別削除する。
     * 戻り値: 削除した件数。取得・削除APIがなければ例外（fail-closed）。
     */
    async purgeSpam(target) {
        const http = this.http();
        if (!http || typeof http.get !== "function" || typeof http.del !== "function") {
            throw new Error(this.t("purgeApiMissing"));
        }
        const response = await http.get({
            url: `/channels/${target.channelId}/messages`,
            query: { limit: 100 },
        });
        const messages = (response && (response.body || response)) || [];
        const ids = selectSpamMessages(messages, target.userId, this.settings);
        let deleted = 0;
        for (const id of ids) {
            await http.del({
                url: `/channels/${target.channelId}/messages/${id}`,
                reason: this.settings.reason,
            });
            deleted++;
        }
        return deleted;
    }

    async execute(target, mode) {
        if (this.executing) return;
        this.executing = true;
        try {
            const plan = buildPlan(target, this.settings, mode);
            const results = [];
            const stepLabels = {
                kick: this.t("kick"),
                ban: this.t("ban"),
                block: this.t("block"),
            };
            let purged = null;
            let failed = false;
            // 部分失敗でも残りのステップは試行する
            // （キック失敗→BAN試行、BAN失敗→ブロック試行）
            for (const step of plan) {
                try {
                    if (step === "purge-spam") {
                        purged = await this.purgeSpam(target);
                        results.push(this.t("purgeResult", { count: purged }));
                        continue;
                    }
                    if (step === "kick") await this.kick(target);
                    if (step === "ban") {
                        // 条件削除できた場合は一括削除しない。
                        // チャンネル不明／条件削除OFF時のみフォールバック期間を使う。
                        const deleteSeconds =
                            purged !== null
                                ? 0
                                : Math.max(
                                      0,
                                      Math.min(
                                          604800,
                                          Number(this.settings.banDeleteSecondsFallback) || 0
                                      )
                                  );
                        await this.ban(target, deleteSeconds);
                    }
                    if (step === "block") await this.block(target);
                    results.push(this.t("stepOk", { step: stepLabels[step] || step }));
                } catch (error) {
                    failed = true;
                    results.push(
                        this.t("stepFailed", {
                            step: stepLabels[step] || step,
                            error: error && error.message ? error.message : error,
                        })
                    );
                }
            }
            this.toast(
                this.t("resultTitle", { username: target.username }) +
                    "\n" +
                    results.join("\n") +
                    (failed ? "" : "\n" + this.t("caseClosed")),
                failed ? "error" : "success"
            );
        } finally {
            this.executing = false;
        }
    }

    confirmAndExecute(target, mode) {
        if (!target) return;
        if (target.userId === this.currentUserId()) {
            this.toast(this.t("selfTarget"), "error");
            return;
        }
        if (this.modeOn) {
            // モードON中は確認なしで即実行
            this.playSound("execute");
            this.flashEffect();
            this.execute(target, mode);
            return;
        }
        const plan = buildPlan(target, this.settings, mode);
        const labels = {
            "purge-spam": this.t("labelPurge"),
            kick: this.t("labelKick"),
            ban: this.t("labelBan"),
            block: this.t("labelBlock"),
        };
        const content = [
            this.t("confirmSuspect", { username: target.username, userId: target.userId }),
            this.t("confirmIntro"),
            ...plan.map((step) => `・${labels[step]}`),
            target.guildId
                ? this.t("confirmPermission", {
                      action: this.t(
                          normalizeMode(mode) === "kick-ban-block"
                              ? "comboKickBanBlock"
                              : "comboKickBan"
                      ),
                  })
                : this.t("confirmBlockOnly"),
        ];
        BdApi.UI.showConfirmationModal("🔪 Easy murder case", content, {
            confirmText: this.t("confirmText"),
            cancelText: this.t("cancelText"),
            danger: true,
            onConfirm: () => {
                this.playSound("execute");
                this.flashEffect();
                this.execute(target, mode);
            },
        });
    }

    patchMenu(navId) {
        const callback = (res, props) => {
            try {
                const target = extractTarget(props);
                if (!target) return;
                if (target.userId === this.currentUserId()) return;
                const children = res && res.props && res.props.children;
                if (!Array.isArray(children)) return;
                const items = BdApi.ContextMenu.buildMenuChildren([
                    {
                        type: "group",
                        items: [
                            {
                                id: "easy-murder-case-kick-ban",
                                label: this.t("menuKickBan"),
                                color: "danger",
                                action: () => this.confirmAndExecute(target, "kick-ban"),
                            },
                            {
                                id: "easy-murder-case-kick-ban-block",
                                label: this.t("menuKickBanBlock"),
                                color: "danger",
                                action: () =>
                                    this.confirmAndExecute(target, "kick-ban-block"),
                            },
                            {
                                id: "easy-murder-case-mode",
                                label: this.modeOn
                                    ? this.t("menuModeOff")
                                    : this.t("menuModeOn"),
                                action: () => this.setMode(!this.modeOn),
                            },
                        ],
                    },
                ]);
                children.push(...items);
            } catch (error) {
                console.warn(`[${PLUGIN_NAME}] menu patch failed`, error);
            }
        };
        const unpatch = BdApi.ContextMenu.patch(navId, callback);
        if (typeof unpatch === "function") this.unpatches.push(unpatch);
    }

    start() {
        this.loadSettings();
        this.patchMenu("user-context");
        this.patchMenu("message");
        this.boundClick = (event) => this.onDocumentClick(event);
        this.boundKey = (event) => {
            if (event.ctrlKey && event.shiftKey && (event.key === "M" || event.key === "m")) {
                event.preventDefault();
                this.setMode(!this.modeOn);
            }
        };
        document.addEventListener("click", this.boundClick, true);
        document.addEventListener("keydown", this.boundKey, true);
        this.checkAutoFriday13();
        this.autoTimer = setInterval(() => this.checkAutoFriday13(), 60000);
    }

    checkAutoFriday13() {
        if (!this.settings.autoFriday13) return;
        if (isFriday13() && !this.modeOn) this.setMode(true);
    }

    stop() {
        for (const unpatch of this.unpatches) {
            try {
                unpatch();
            } catch (_) {}
        }
        this.unpatches = [];
        if (this.boundClick) document.removeEventListener("click", this.boundClick, true);
        if (this.boundKey) document.removeEventListener("keydown", this.boundKey, true);
        this.boundClick = null;
        this.boundKey = null;
        if (this.autoTimer) clearInterval(this.autoTimer);
        this.autoTimer = null;
        this.modeOn = false;
        this.hideOverlay();
    }

    getSettingsPanel() {
        const s = this.settings;
        const t = (key) => this.t(key);
        return BdApi.UI.buildSettingsPanel({
            settings: [
                {
                    type: "dropdown",
                    id: "language",
                    name: t("languageName"),
                    note: t("languageNote"),
                    value: s.language,
                    options: [
                        { label: t("languageAuto"), value: "auto" },
                        { label: "日本語", value: "ja" },
                        { label: "English", value: "en" },
                        { label: "中文（简体）", value: "zh" },
                        { label: "한국어", value: "ko" },
                    ],
                },
                {
                    type: "dropdown",
                    id: "modeDefaultAction",
                    name: t("modeActionName"),
                    note: t("modeActionNote"),
                    value: normalizeMode(s.modeDefaultAction),
                    options: [
                        { label: t("optKickBanBlock"), value: "kick-ban-block" },
                        { label: t("optKickBan"), value: "kick-ban" },
                    ],
                },
                {
                    type: "switch",
                    id: "autoFriday13",
                    name: t("autoFridayName"),
                    note: t("autoFridayNote"),
                    value: s.autoFriday13,
                },
                {
                    type: "switch",
                    id: "sound",
                    name: t("soundName"),
                    note: t("soundNote"),
                    value: s.sound,
                },
                {
                    type: "switch",
                    id: "effects",
                    name: t("effectsName"),
                    note: t("effectsNote"),
                    value: s.effects,
                },
                {
                    type: "switch",
                    id: "deleteDuplicates",
                    name: t("deleteDupName"),
                    note: t("deleteDupNote"),
                    value: s.deleteDuplicates,
                },
                {
                    type: "switch",
                    id: "deleteUrls",
                    name: t("deleteUrlName"),
                    note: t("deleteUrlNote"),
                    value: s.deleteUrls,
                },
                {
                    type: "switch",
                    id: "deleteImagePromo",
                    name: t("deleteImgName"),
                    note: t("deleteImgNote"),
                    value: s.deleteImagePromo,
                },
                {
                    type: "text",
                    id: "duplicateThreshold",
                    name: t("thresholdName"),
                    note: t("thresholdNote"),
                    value: String(s.duplicateThreshold),
                },
                {
                    type: "text",
                    id: "banDeleteSecondsFallback",
                    name: t("fallbackName"),
                    note: t("fallbackNote"),
                    value: String(s.banDeleteSecondsFallback),
                },
                {
                    type: "text",
                    id: "reason",
                    name: t("reasonName"),
                    note: t("reasonNote"),
                    value: s.reason,
                },
            ],
            onChange: (_categoryId, id, value) => {
                if (id === "duplicateThreshold" || id === "banDeleteSecondsFallback") {
                    const num = Number(value);
                    this.settings[id] = Number.isFinite(num) && num >= 0 ? num : DEFAULT_SETTINGS[id];
                } else {
                    this.settings[id] = value;
                }
                this.saveSettings();
                if (
                    this.modeOn &&
                    (id === "effects" || id === "language" || id === "modeDefaultAction")
                )
                    this.showOverlay();
            },
        });
    }
}

module.exports = EasyMurderCase;

// Node.js 上の単体テスト用。BetterDiscord 上では使われない。
if (typeof module !== "undefined" && module.exports) {
    module.exports.__test = {
        DEFAULT_SETTINGS,
        extractTarget,
        findTargetInProps,
        buildPlan,
        normalizeMode,
        isFriday13,
        spamDeletionEnabled,
        normalizeContent,
        hasUrl,
        hasImage,
        isImagePromo,
        selectSpamMessages,
        STRINGS,
        normalizeLocale,
        resolveLocale,
        translate,
    };
}
