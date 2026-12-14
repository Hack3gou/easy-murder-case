/**
 * @name EasyMurderCase
 * @author 3号
 * @description 荒らし対策用。右クリックからキック／BAN＋ブロック。13日の金曜日モードONでクリック一発処分＋画面効果＋音。BAN時は連投・URL誘導・画像宣伝っぽいメッセージを条件削除します。
 * @version 0.1.0
 */

"use strict";

/*
 * Easy murder case (prototype)
 *
 * 設計メモ:
 * - 入口は user-context（メンバー右クリック）と message（メッセージ右クリック）。
 *   メニューは2種類のみ: キック＋ブロック / BAN＋ブロック。通報機能はなし。
 * - 通常時は確認モーダル（殺人事件ファイル風の文言）を挟む。
 * - モードON（Friday the 13th mode）中は、メッセージ／メンバーを
 *   クリックするだけで設定したデフォルト動作（キック or BAN）＋ブロックを実行。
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
    // モードON時のクリックで実行する動作: "kick" | "ban"
    modeDefaultAction: "ban",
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
});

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

/* 実行計画。mode は "kick" | "ban"。ブロックは常時セット。 */
function buildPlan(target, settings, mode) {
    if (!target) return [];
    if (!target.guildId) return ["block"];
    const plan = [];
    if (mode === "ban" && target.channelId && spamDeletionEnabled(settings)) {
        plan.push("purge-spam");
    }
    plan.push(mode === "ban" ? "ban" : "kick");
    plan.push("block");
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
        } catch (_) {
            this.settings = { ...DEFAULT_SETTINGS };
        }
    }

    saveSettings() {
        try {
            BdApi.Data.save(PLUGIN_NAME, "settings", this.settings);
        } catch (_) {}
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
        banner.textContent =
            "🔪 EASY MURDER CASE — Friday the 13th mode ON｜クリックで処分（" +
            (this.settings.modeDefaultAction === "ban" ? "BAN" : "キック") +
            "＋ブロック）｜バナーをクリックでOFF";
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
            this.toast(
                "🔪 Easy murder case: Friday the 13th mode ON\nクリックで処分。バナーか Ctrl+Shift+M でOFF。",
                "info"
            );
        } else {
            this.hideOverlay();
            this.playSound("mode-off");
            this.toast("Easy murder case: モードOFF。事件は終わったよ。", "info");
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
            this.toast("Easy murder case: 自分自身は対象にできないよ", "error");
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
        for (const keys of candidates) {
            const mod = this.findModuleByKeys(...keys);
            const fn = mod && mod[keys[0]];
            if (typeof fn === "function") {
                await fn(target.guildId, target.userId, this.settings.reason);
                return;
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
        throw new Error("キック用の内部APIが見つかりませんでした");
    }

    async ban(target, deleteSeconds) {
        const candidates = [["banMember"], ["banGuildMember"], ["createGuildBan"]];
        for (const keys of candidates) {
            const mod = this.findModuleByKeys(...keys);
            const fn = mod && mod[keys[0]];
            if (typeof fn === "function") {
                await fn(target.guildId, target.userId, this.settings.reason);
                return;
            }
        }
        const http = this.http();
        if (http && typeof http.put === "function") {
            await http.put({
                url: `/guilds/${target.guildId}/bans/${target.userId}`,
                body: { delete_message_seconds: deleteSeconds || 0 },
                reason: this.settings.reason,
            });
            return;
        }
        throw new Error("BAN用の内部APIが見つかりませんでした");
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
        throw new Error("ブロック用の内部APIが見つかりませんでした");
    }

    /*
     * BAN前の条件削除。直近100件から条件一致だけ個別削除する。
     * 戻り値: 削除した件数。取得・削除APIがなければ例外（fail-closed）。
     */
    async purgeSpam(target) {
        const http = this.http();
        if (!http || typeof http.get !== "function" || typeof http.del !== "function") {
            throw new Error("メッセージ削除用の内部APIが見つかりませんでした");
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
            let purged = null;
            for (const step of plan) {
                try {
                    if (step === "purge-spam") {
                        purged = await this.purgeSpam(target);
                        results.push(`証拠隠滅（条件一致メッセージ削除）: ${purged}件`);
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
                    results.push(`${step}: OK`);
                } catch (error) {
                    results.push(
                        `${step}: 失敗（${error && error.message ? error.message : error}）`
                    );
                }
            }
            const failed = results.some((line) => line.includes("失敗"));
            this.toast(
                `🔪 Easy murder case: ${target.username} の事件ファイル\n${results.join("\n")}` +
                    (failed ? "" : "\n事件解決。13日の金曜日は終わったよ。"),
                failed ? "error" : "success"
            );
        } finally {
            this.executing = false;
        }
    }

    confirmAndExecute(target, mode) {
        if (!target) return;
        if (target.userId === this.currentUserId()) {
            this.toast("Easy murder case: 自分自身は対象にできないよ", "error");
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
            "purge-spam": "証拠隠滅（連投・URL誘導・画像宣伝メッセージの条件削除）",
            kick: "サーバーからキック（退会させる）",
            ban: "サーバーからBAN（再加入不可）",
            block: "ブロック",
        };
        const content = [
            `事件ファイル No.13 — 容疑者: ${target.username}（ID: ${target.userId}）`,
            "次の処分を実行するよ。取り消しはできないものもあるから確認してね。",
            ...plan.map((step) => `・${labels[step]}`),
            target.guildId
                ? `${mode === "ban" ? "BAN" : "キック"}には対応する権限がいるよ。権限がなければその項目だけ失敗する。`
                : "サーバー外なのでブロックだけだよ。",
        ];
        BdApi.UI.showConfirmationModal("🔪 Easy murder case", content, {
            confirmText: "処分する",
            cancelText: "見逃す",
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
                                id: "easy-murder-case-kick",
                                label: "🔪 Easy murder case（キック＋ブロック）",
                                color: "danger",
                                action: () => this.confirmAndExecute(target, "kick"),
                            },
                            {
                                id: "easy-murder-case-ban",
                                label: "🔪 Easy murder case（BAN＋ブロック）",
                                color: "danger",
                                action: () => this.confirmAndExecute(target, "ban"),
                            },
                            {
                                id: "easy-murder-case-mode",
                                label: this.modeOn
                                    ? "Friday the 13th mode: OFFにする"
                                    : "Friday the 13th mode: ONにする（クリック一発処分）",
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
        return BdApi.UI.buildSettingsPanel({
            settings: [
                {
                    type: "dropdown",
                    id: "modeDefaultAction",
                    name: "モードON時のクリック動作",
                    note: "Friday the 13th mode中にクリックした時の処分です。ブロックは常時セット。",
                    value: s.modeDefaultAction,
                    options: [
                        { label: "BAN＋ブロック", value: "ban" },
                        { label: "キック＋ブロック", value: "kick" },
                    ],
                },
                {
                    type: "switch",
                    id: "autoFriday13",
                    name: "13日の金曜日に自動でモードON",
                    note: "13日の金曜日になるとFriday the 13th modeが勝手にONになります。",
                    value: s.autoFriday13,
                },
                {
                    type: "switch",
                    id: "sound",
                    name: "効果音",
                    note: "モード切替時と処分時にWebAudioで音を鳴らします。",
                    value: s.sound,
                },
                {
                    type: "switch",
                    id: "effects",
                    name: "画面効果",
                    note: "モードON中の赤い縁取り・バナーと、処分時のフラッシュです。",
                    value: s.effects,
                },
                {
                    type: "switch",
                    id: "deleteDuplicates",
                    name: "BAN時: 同一内容の連投を削除",
                    note: "直近100件で同一内容がしきい値以上のものを消します。",
                    value: s.deleteDuplicates,
                },
                {
                    type: "switch",
                    id: "deleteUrls",
                    name: "BAN時: URL誘導メッセージを削除",
                    note: "URL・招待リンクを含む相手のメッセージを消します。",
                    value: s.deleteUrls,
                },
                {
                    type: "switch",
                    id: "deleteImagePromo",
                    name: "BAN時: 画像付き宣伝っぽいメッセージを削除",
                    note: "画像＋宣伝ワード／URL／本文ほぼなしのものを消します。",
                    value: s.deleteImagePromo,
                },
                {
                    type: "text",
                    id: "duplicateThreshold",
                    name: "連投のしきい値（件）",
                    note: "同一内容がこの件数以上で連投とみなします。",
                    value: String(s.duplicateThreshold),
                },
                {
                    type: "text",
                    id: "banDeleteSecondsFallback",
                    name: "BAN一括削除フォールバック（秒）",
                    note: "チャンネルが特定できない時だけ使う一括削除期間。0で削除なし、最大604800（7日）。",
                    value: String(s.banDeleteSecondsFallback),
                },
                {
                    type: "text",
                    id: "reason",
                    name: "キック／BAN理由（監査ログ）",
                    note: "サーバーの監査ログに残る理由です。",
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
                if (this.modeOn && id === "effects") this.showOverlay();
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
        isFriday13,
        spamDeletionEnabled,
        normalizeContent,
        hasUrl,
        hasImage,
        isImagePromo,
        selectSpamMessages,
    };
}
