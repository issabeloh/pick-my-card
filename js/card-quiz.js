/* ============================================================
 * Pick My Card — js/card-quiz.js（選卡問卷，2026-12-12 初版；載入順序在 mappings-page.js 之後）
 * 傳統全域 script（非 ES module），跟其他 js/ 模組一樣依 index.html 標籤順序載入。
 * 區塊目錄（Grep 關鍵字）：
 *  - 外籍可辦資料（Cards Data 兩欄）        → "cqForeigner"
 *  - 剛辦卡的級別（分級卡估算用）           → "CQ_NEWCOMER_LEVEL"
 *  - 題目定義                               → "CQ_STEPS" / "CQ_MONTHLY" / "CQ_SWITCH" / "CQ_EFFORT"
 *  - 狀態                                   → "const CQ ="
 *  - 開關與網址 /quiz                        → "openCardQuiz" / "closeCardQuiz"
 *  - 商家輸入建議（全部卡，不限比較清單）    → "cqMerchantSuggestions"
 *  - 計算推薦（用現有計算引擎）              → "cqCompute" / "cqCandidates" / "cqPickCombo"
 *  - 畫面                                   → "cqRender" / "cqRenderIntro" / "cqRenderStep" / "cqRenderResult"
 *  - 存結果（users/{uid}.cardQuiz）          → "cqSaveResult" / "cqLoadSaved" / "cqOnAuthChanged"
 *  - 結果頁的下一步                          → "cqCompareNow" / "cqTogglePin"
 *
 * 設計（站長 2026-12-12 定）：
 *  - 開始前先講要花多久、會拿到什麼；結果先給看，登入才能存
 *  - 題目不問「最近有想辦新卡嗎」（來填的人就是想看結果／補缺口／檢查自己的卡組合）
 *  - 結果頁只有一個主要動作「把這組卡放進比較」（不自動查詢，首頁有回到結果的按鈕），小抄是釘選之後才出現的次要連結
 *  - 推薦的計算完全走現有引擎（findSearchHits → calculateHitResults），不另抄一套回饋規則
 *  - 不寫任何級別（🔒 鐵則 1）：沒持有的分級卡用「剛辦卡的級別」估算，做法是複製一份卡片物件、
 *    改 id（加 __quiz）讓 getCardLevel 讀不到任何已存級別，也就不會碰到用戶的級別快取
 * ============================================================ */

// ========== 外籍可辦資料 cqForeigner ==========
// 來源：Cards Data 的 foreignerEligibility（可辦／有條件／不可辦／未確認）＋ foreignerNote（2026-12-12 起）。
// 初版資料是站長用 Gemini 查各銀行官網整理，未逐張核對。沒有這兩欄的卡不標示外籍資訊。
const CQ_FOREIGNER_STATUS = { '可辦': 'yes', '有條件': 'cond', '不可辦': 'no', '未確認': 'unknown' };
function cqForeigner(card) {
    const s = card && CQ_FOREIGNER_STATUS[String(card.foreignerEligibility || '').trim()];
    return s ? { s, note: String(card.foreignerNote || '').trim() } : null;
}
const CQ_FOREIGNER_LABEL = { yes: '外籍可辦', cond: '外籍有條件可辦', no: '外籍不可辦', unknown: '外籍可不可辦未確認' };

// ========== 剛辦卡的級別 CQ_NEWCOMER_LEVEL ==========
// 沒持有的分級卡，用「剛辦卡、不另外達成條件」的級別估算，避免拿最高級別（要資產、要任務）灌水。
// 已持有的卡照用戶自己存的級別算。改這份＝改推薦結果，站長定。
const CQ_NEWCOMER_LEVEL = {
    'cathay-cube': 'Level 1',
    'yushan-unicard': '簡單選',
    'sinopac-dawho': '大大等級',
    'kgi-eslite': '白卡'
};

// ========== 題目定義 ==========
const CQ_MONTHLY = [
    { v: 's', label: '1 萬以下', amt: 6000 },
    { v: 'm', label: '1～3 萬', amt: 20000 },
    { v: 'l', label: '3～6 萬', amt: 45000 },
    { v: 'xl', label: '6 萬以上', amt: 80000 }
];
const CQ_SWITCH = [
    { v: 'daily', label: '每天切也可以', hint: '像 CUBE、Richart 每天可以切一次權益方案' },
    { v: 'monthly', label: '一個月切一次就好', hint: '像 UniCard 每月切換權益' },
    { v: 'none', label: '不想切，選一次就不管', hint: '刷了就有，不用記今天是什麼方案' }
];
const CQ_EFFORT = [
    { v: 'zero', label: '不想登錄，刷了就有', hint: '像 Ubear 網購無腦 3%，免換點、免登錄' },
    { v: 'once', label: '登錄一次可以', hint: '活動開始時去銀行官網登錄一次' },
    { v: 'any', label: '每月登錄、達標任務都 OK', hint: '為了高回饋願意多做幾步' }
];
const CQ_FOREIGN = [
    { v: 'no', label: '本國人' },
    { v: 'yes', label: '外籍人士（持居留證）' }
];
// 快選商家：只顯示資料裡找得到的（cqQuickMerchants 會過濾）
const CQ_QUICK_MERCHANTS = ['全聯', '7-11', '全家', '蝦皮購物', 'MOMO購物網', 'Uber Eats', 'Foodpanda', '好市多', '家樂福', '星巴克', '國內餐飲', '海外'];
const CQ_MAX_MERCHANTS = 8;
const CQ_TYPICAL_TXN = 2000;          // 單筆門檻高於這個金額的活動不算（一般人單筆刷不到）
const CQ_MIN_GAIN = 30;               // 每月多不到 NT$30 的卡不推薦
const CQ_PENDING_KEY = 'cardQuizPending';
const CQ_PENDING_TTL = 30 * 60 * 1000;
// 估算時排除的方案：要符合身分條件，一般人拿不到
const CQ_SKIP_CATEGORY = /慶生月|童樂匯/;
const CQ_STEPS = ['merchants', 'monthly', 'payments', 'held', 'switching', 'effort', 'foreign'];

// ========== 狀態 ==========
function cqDefaultAnswers() {
    return { merchants: [], rememberMerchants: true, monthly: null, payments: [], held: [], noCards: false, switching: null, effort: null, foreign: null };
}
const CQ = {
    open: false,
    screen: 'intro',     // intro / step / loading / result
    step: 0,
    answers: cqDefaultAnswers(),
    result: null,
    pushed: false,
    saved: null,         // 雲端上次存的 { answers, recommended, savedAt }
    saveState: '',       // '' / saving / saved / error
    fromPending: false,
    suggest: [],
    suggestActive: -1,
    prevCompare: null    // 按「放進比較」前的比較清單，給首頁「還原比較清單」用
};

function cqEl() { return document.getElementById('card-quiz'); }
function cqLog(name, params) {
    try { if (window.logEvent && window.firebaseAnalytics) window.logEvent(window.firebaseAnalytics, name, params || {}); } catch (e) { /* ignore */ }
}
function cqPayments() {
    if (paymentsData && Array.isArray(paymentsData.payments)) return paymentsData.payments;
    return (cardsData && Array.isArray(cardsData.payments)) ? cardsData.payments : [];
}
function cqCards() { return (cardsData && Array.isArray(cardsData.cards)) ? cardsData.cards : []; }
function cqCardById(id) { return cqCards().find(c => c.id === id) || null; }
function cqMoney(n) { return 'NT$' + Math.round(n).toLocaleString('en-US'); }

// ========== 開關與網址 /quiz ==========
function openCardQuiz(options = {}) {
    const el = cqEl();
    if (!el) return;
    if (!CQ.open) {
        CQ.open = true;
        el.hidden = false;
        disableBodyScroll();
        if (!options.fromHistory && location.pathname !== '/quiz') {
            try { history.pushState({ cardQuiz: true }, '', '/quiz'); CQ.pushed = true; } catch (e) { CQ.pushed = false; }
        }
        cqLog('quiz_open', { from: options.from || (options.fromHistory ? 'url' : 'button') });
    }
    if (!options.keepScreen) {
        CQ.screen = 'intro';
        CQ.step = 0;
    }
    cqRender();
    cqLoadSaved();
}

function closeCardQuiz(options = {}) {
    const el = cqEl();
    if (!el || !CQ.open) return;
    CQ.open = false;
    el.hidden = true;
    cqRender.lastView = null;   // 下次打開從頂端開始
    enableBodyScroll();
    try { localStorage.removeItem(CQ_PENDING_KEY); } catch (e) { /* ignore */ }
    CQ.fromPending = false;
    if (!options.fromHistory && location.pathname === '/quiz') {
        if (CQ.pushed) { CQ.pushed = false; history.back(); }
        else { try { history.replaceState(null, '', '/'); } catch (e) { /* ignore */ } }
    }
}

// ========== 商家輸入建議（全部卡，不限比較清單） ==========
// 首頁的建議只列「加入比較的卡」的商家；問卷要從全部卡挑，所以自己建一份索引
let cqMerchantIndex = null;
let cqMerchantIndexSource = null;
function cqBuildMerchantIndex() {
    const seen = new Set();
    const list = [];
    const add = (name, option) => {
        const n = String(name || '').trim();
        const lower = n.toLowerCase();
        if (!n || seen.has(lower)) return;
        seen.add(lower);
        list.push({ name: n, lower, option: option || null });
    };
    (Array.isArray(quickSearchOptions) ? quickSearchOptions : []).forEach(o => { if (o && o.displayName && Array.isArray(o.merchants) && o.merchants.length > 0) add(o.displayName, o); });
    cqCards().forEach(card => (card.cashbackRates || []).forEach(g => (g.items || []).forEach(i => add(i))));
    return list;
}
function cqMerchantSuggestions(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q || !cardsData) return [];
    if (!cqMerchantIndex || cqMerchantIndexSource !== cardsData) {
        cqMerchantIndex = cqBuildMerchantIndex();
        cqMerchantIndexSource = cardsData;
    }
    const chosen = new Set(CQ.answers.merchants.map(m => m.name.toLowerCase()));
    return cqMerchantIndex
        .map((e, order) => ({ e, pos: e.lower.indexOf(q), order }))
        .filter(x => x.pos !== -1 && !chosen.has(x.e.lower))
        .sort((a, b) => (a.pos === 0 ? 0 : 1) - (b.pos === 0 ? 0 : 1) || a.e.name.length - b.e.name.length || a.order - b.order)
        .slice(0, 8)
        .map(x => x.e);
}
function cqQuickMerchants() {
    if (!cardsData) return [];
    return CQ_QUICK_MERCHANTS.filter(name => {
        const hits = findSearchHits(name);
        return hits && hits.length > 0;
    });
}
// 一個商家選項 → 要拿去計算的命中清單。
// 首頁搜尋會把「包含這個字」的項目都列出來讓用戶自己判斷（搜「7-11」也會列「日本7-11」、搜「全家」會列「鞋全家福」）；
// 問卷是自動挑卡，只算「就是這個商家」的項目，否則日本限定、限綁某支付的高回饋會把推薦帶歪。
const CQ_SCOPE_WORDS = /日本|韓國|泰國|新加坡|香港|越南|美國|歐洲|國外|海外|限綁|限定|儲值|加值/;
const CQ_OVERSEAS_QUERY = /^(海外|國外)(消費)?$/;
const CQ_OVERSEAS_GENERAL = /^(國外|海外)(一般|實體|線上)?(消費)?$/;
function cqFilterHits(query, hits) {
    const q = String(query || '').trim().toLowerCase();
    if (CQ_OVERSEAS_QUERY.test(q)) return hits.filter(h => CQ_OVERSEAS_GENERAL.test(String(h.originalItem).replace(/\s+/g, '')));
    return hits.filter(h => {
        const item = String(h.itemLower || h.originalItem || '').toLowerCase();
        if (item === q) return true;
        if (CQ_SCOPE_WORDS.test(item) && !CQ_SCOPE_WORDS.test(q)) return false;
        // 商家名開頭（全聯福利中心、蝦皮購物(台灣)）、或前面只多一個字（大全聯）；夾在中間的（鞋全家福）不算
        return item.startsWith(q) || (item.endsWith(q) && item.length <= q.length + 1) || h.isExactMatch === true;
    });
}
function cqHitsFor(m) {
    if (m.option) return findSearchHits(m.name, { quickOption: m.option }) || [];
    return cqFilterHits(m.name, findSearchHits(m.name) || []);
}
// 行動支付：只算「用這個支付付款」本身的項目（Line Pay），不算「Line Pay 韓國」這種限定地區的
function cqPaymentHits(payment) {
    const names = [payment.name].concat(Array.isArray(payment.searchTerms) ? payment.searchTerms : [])
        .map(n => String(n).replace(/\s+/g, '').toLowerCase());
    return (findSearchHits(payment.name) || []).filter(h => names.includes(String(h.originalItem).replace(/\s+/g, '').toLowerCase()));
}
function cqAddMerchant(name) {
    const n = String(name || '').trim();
    if (!n || CQ.answers.merchants.length >= CQ_MAX_MERCHANTS) return;
    if (CQ.answers.merchants.some(m => m.name.toLowerCase() === n.toLowerCase())) return;
    const option = (Array.isArray(quickSearchOptions) ? quickSearchOptions : [])
        .find(o => o && o.displayName === n && Array.isArray(o.merchants) && o.merchants.length > 1) || null;
    const entry = { name: n, option };
    if (cqHitsFor(entry).length === 0) { cqFlash('資料裡找不到「' + n + '」，換個寫法試試'); return; }
    CQ.answers.merchants.push(entry);
}

// ========== 計算推薦 ==========
function cqIsPlanCategory(cat) { return /^切換「.+」方案$/.test(String(cat || '')); }
function cqNeedsRegister(group) {
    if (!group) return false;
    if (group.registerLink) return true;
    return /登錄|任務|達標/.test(String(group.conditions || '') + String(group.category || ''));
}

// 拿去計算的卡：已持有的用原卡（用戶自己的級別），沒持有的分級卡複製一份換成剛辦卡的級別
function cqCalcCard(card, held) {
    if (held || !card.hasLevels || !card.levelSettings) return card;
    const want = CQ_NEWCOMER_LEVEL[card.id];
    if (!want || !card.levelSettings[want]) return card;
    const levelSettings = { [want]: card.levelSettings[want] };
    Object.keys(card.levelSettings).forEach(k => { if (k !== want) levelSettings[k] = card.levelSettings[k]; });
    return Object.assign({}, card, { id: card.id + '__quiz', levelSettings, _quizOf: card.id });
}

// 每個商家 × 每張卡的所有候選回饋（商家本身＋用選的行動支付付）
async function cqCandidates(cards, heldSet, amount) {
    const calcCards = cards.map(c => cqCalcCard(c, heldSet.has(c.id)));
    const payHits = [];
    (CQ.answers.payments || []).forEach(id => {
        const p = cqPayments().find(x => x.id === id);
        const hits = p ? cqPaymentHits(p) : [];
        if (hits.length > 0) payHits.push({ name: p.name, hits });
    });
    const payResults = [];
    for (const p of payHits) {
        const { results } = await calculateHitResults(p.hits, calcCards, amount, { upcoming: false });
        payResults.push(...results.map(r => ({ r, via: p.name })));
    }
    const out = new Map();   // merchantName → [{ cardId, ... }]
    for (const m of CQ.answers.merchants) {
        const hits = cqHitsFor(m);
        const { results } = hits.length > 0 ? await calculateHitResults(hits, calcCards, amount, { upcoming: false }) : { results: [] };
        // 行動支付是「同一筆消費換個付法」；海外消費不算（國內支付的回饋項目不適用國外刷卡）
        const overseas = CQ_OVERSEAS_QUERY.test(m.name) || (m.option && (m.option.merchants || []).some(x => CQ_OVERSEAS_QUERY.test(String(x))));
        const list = results.map(r => ({ r, via: null })).concat(overseas ? [] : payResults)
            .filter(({ r }) => {
                const g = r.matchedRateGroup || {};
                if (CQ_SKIP_CATEGORY.test(String(r.matchedCategory || ''))) return false;
                if (Number(g.minSpend) > CQ_TYPICAL_TXN) return false;
                return r.cashbackAmount > 0;
            })
            .map(({ r, via }) => {
                const g = r.matchedRateGroup || {};
                const realId = r.card._quizOf || r.card.id;
                return {
                    cardId: realId,
                    group: g,
                    spend: amount,
                    amount: r.cashbackAmount,
                    rate: r.rate,
                    cap: r.cap,
                    item: r.matchedItem,
                    category: r.matchedCategory || '',
                    plan: cqIsPlanCategory(r.matchedCategory) ? r.matchedCategory : null,
                    register: cqNeedsRegister(g),
                    via,
                    periodStart: r.periodStart || null,
                    periodEnd: r.periodEnd || null,
                    level: r.card._quizOf ? r.selectedLevel : null
                };
            });
        out.set(m.name, list);
    }
    return out;
}

// 基本回饋（沒命中任何活動）：排除名單裡的商家算 0
function cqBasic(card, m, amount) {
    const ex = (card.basicExclusions || []).map(x => String(x).toLowerCase());
    if (ex.length > 0) {
        const names = cqHitsFor(m).map(h => String(h.originalItem || '').toLowerCase()).concat([m.name.toLowerCase()]);
        if (names.some(n => ex.includes(n))) return 0;
    }
    return amount * (Number(card.basicCashback) || 0) / 100;
}

// 一張卡在每個商家的最佳回饋（照切換、登錄偏好篩選）。回傳 { total, perMerchant: Map, plans: Set }
function cqScoreCard(card, cand, amount) {
    const effort = CQ.answers.effort;
    const allowOf = c => c.cardId === card.id && (effort !== 'zero' || !c.register);
    const evalPlan = planFilter => {
        let total = 0;
        const per = new Map();
        CQ.answers.merchants.forEach(m => {
            const list = (cand.get(m.name) || []).filter(c => allowOf(c) && planFilter(c));
            let best = null;
            list.forEach(c => { if (!best || c.amount > best.amount) best = c; });
            const basic = cqBasic(card, m, amount);
            if (!best || best.amount < basic) best = { cardId: card.id, amount: basic, rate: Number(card.basicCashback) || 0, basic: true };
            per.set(m.name, best);
        });
        // 同一個活動被好幾個商家用到時，消費上限是共用的：合計消費超過上限，回饋按比例縮
        const groups = new Map();
        // 引擎每次回傳的活動物件不一定是同一個參考，用活動的內容當 key
        const groupKey = c => [c.cardId, c.category, c.rate, c.cap, c.periodEnd || ''].join('|');
        per.forEach(c => { if (c.group && c.cap > 0) { const k = groupKey(c); const arr = groups.get(k) || []; arr.push(c); groups.set(k, arr); } });
        groups.forEach(arr => {
            if (arr.length < 2) return;
            const spend = arr.reduce((x, c) => x + c.spend, 0);
            const cap = arr[0].cap;
            if (spend <= cap) return;
            const ratio = cap / spend;
            per.forEach((c, name) => { if (arr.includes(c)) per.set(name, Object.assign({}, c, { amount: c.amount * ratio, capShared: true })); });
        });
        per.forEach(c => { total += c.amount; });
        return { total, per };
    };
    const plans = new Set();
    CQ.answers.merchants.forEach(m => (cand.get(m.name) || []).forEach(c => { if (c.cardId === card.id && c.plan) plans.add(c.plan); }));
    // 每天切：每個商家挑最好的方案。其他：整張卡只選一個方案（加上不分方案的活動）
    if (CQ.answers.switching === 'daily' || plans.size === 0) {
        const res = evalPlan(() => true);
        const used = new Set([...res.per.values()].map(c => c.plan).filter(Boolean));
        return Object.assign(res, { plans: used });
    }
    let bestRes = null;
    [null, ...plans].forEach(p => {
        const res = evalPlan(c => !c.plan || c.plan === p);
        if (!bestRes || res.total > bestRes.total) bestRes = res;
    });
    const used = new Set([...bestRes.per.values()].map(c => c.plan).filter(Boolean));
    return Object.assign(bestRes, { plans: used });
}

// 貪婪挑組合：每次挑「加進去之後每月多最多」的卡，最多 3 張
function cqPickCombo(scores, heldIds) {
    const best = new Map();   // merchant → 目前組合的最佳 { amount, cardId, ... }
    CQ.answers.merchants.forEach(m => best.set(m.name, { amount: 0 }));
    heldIds.forEach(id => {
        const s = scores.get(id);
        if (!s) return;
        s.per.forEach((c, name) => { if (c.amount > best.get(name).amount) best.set(name, c); });
    });
    const heldTotal = [...best.values()].reduce((a, c) => a + c.amount, 0);
    const picks = [];
    for (let round = 0; round < 3; round++) {
        let top = null;
        scores.forEach((s, id) => {
            if (heldIds.has(id) || picks.some(p => p.cardId === id) || !s.eligible) return;
            let gain = 0;
            s.per.forEach((c, name) => { gain += Math.max(0, c.amount - best.get(name).amount); });
            if (!top || gain > top.gain) top = { cardId: id, gain };
        });
        if (!top || top.gain < CQ_MIN_GAIN) break;
        const s = scores.get(top.cardId);
        const wins = [];
        s.per.forEach((c, name) => { if (c.amount > best.get(name).amount) { wins.push({ merchant: name, c }); best.set(name, c); } });
        picks.push({ cardId: top.cardId, gain: top.gain, wins, plans: s.plans });
    }
    const comboTotal = [...best.values()].reduce((a, c) => a + c.amount, 0);
    return { picks, heldTotal, comboTotal };
}

async function cqCompute() {
    const a = CQ.answers;
    const monthly = (CQ_MONTHLY.find(x => x.v === a.monthly) || CQ_MONTHLY[1]).amt;
    const amount = Math.max(100, Math.round(monthly / Math.max(1, a.merchants.length)));
    const cards = cqCards();
    const heldSet = new Set(a.noCards ? [] : a.held.filter(id => cqCardById(id)));
    const cand = await cqCandidates(cards, heldSet, amount);
    const scores = new Map();
    cards.forEach(card => {
        const s = cqScoreCard(card, cand, amount);
        const f = cqForeigner(card);
        s.eligible = !(a.foreign === 'yes' && f && f.s === 'no');
        scores.set(card.id, s);
    });
    const combo = cqPickCombo(scores, heldSet);
    return Object.assign(combo, { amount, monthly, heldIds: [...heldSet], computedAt: Date.now() });
}

// ========== 畫面 ==========
function cqRender() {
    const el = cqEl();
    if (!el) return;
    // 同一個畫面重畫（例：結果頁按「加到小抄」）要留在原地；換畫面或換題才回到頂端（2026-12-13 站長）
    const oldBody = el.querySelector('.cq-body');
    const view = CQ.screen + ':' + (CQ.screen === 'step' ? CQ.step : '');
    const keepTop = oldBody && cqRender.lastView === view ? oldBody.scrollTop : 0;
    cqRender.lastView = view;
    let body = '';
    if (CQ.screen === 'intro') body = cqRenderIntro();
    else if (CQ.screen === 'step') body = cqRenderStep();
    else if (CQ.screen === 'loading') body = '<div class="cq-loading" role="status"><div class="cq-spinner" aria-hidden="true"></div><p>正在用 ' + cqCards().length + ' 張卡的資料幫你算…</p></div>';
    else if (CQ.screen === 'result') body = cqRenderResult();
    el.innerHTML = `
        <div class="cq-shell">
            <div class="cq-top">
                ${CQ.screen === 'step' ? `<div class="cq-progress" aria-hidden="true"><span style="width:${Math.round((CQ.step + 1) / CQ_STEPS.length * 100)}%"></span></div><span class="cq-count">第 ${CQ.step + 1} / ${CQ_STEPS.length} 題</span>` : '<span class="cq-brand">選卡問卷</span>'}
                <button type="button" class="cq-close" data-cq="close" aria-label="關閉問卷">×</button>
            </div>
            <div class="cq-body">${body}</div>
        </div>
        <div class="cq-flash" role="status" aria-live="polite"></div>`;
    if (CQ.screen === 'step' && CQ_STEPS[CQ.step] === 'merchants') {
        const input = el.querySelector('#cq-merchant-input');
        if (input && !CQ.fromPending) setTimeout(() => input.focus(), 50);
    }
    el.querySelector('.cq-body').scrollTop = keepTop;
}

function cqRenderIntro() {
    const loading = !cardsData;
    const saved = CQ.saved && CQ.saved.answers ? CQ.saved : null;
    const savedDate = saved && saved.savedAt ? formatQuizDate(saved.savedAt) : '';
    return `
        <div class="cq-intro">
            <h2 class="cq-title">依照你的消費習慣，推薦適合的信用卡</h2>
            <p class="cq-time">7 題・約 2 分鐘・不用登入</p>
            <div class="cq-demo" aria-label="結果頁示意：推薦哪張卡、每月多拿多少、在你常去的商家回饋多少">
                <span class="cq-demo-tag">結果長這樣</span>
                <div class="cq-demo-card">
                    <div class="cq-demo-head">
                        <span class="cq-demo-img" aria-hidden="true"></span>
                        <span class="cq-demo-name"><i class="cq-demo-n" aria-hidden="true">1</i>推薦的卡</span>
                        <span class="cq-demo-gain"><i class="cq-demo-n" aria-hidden="true">2</i>每月多 NT$ ●●●</span>
                    </div>
                    <div class="cq-demo-rows" aria-hidden="true"><i class="cq-demo-n cq-demo-n-rows">3</i>
                        <span>你常去的商家 A<b>●%</b></span>
                        <span>你常去的商家 B<b>●%</b></span>
                    </div>
                </div>
                <ol class="cq-demo-keys">
                    <li><b>1</b>推薦辦哪幾張</li>
                    <li><b>2</b>每月多拿多少</li>
                    <li><b>3</b>在哪裡回饋多少</li>
                </ol>
            </div>
            <button type="button" class="cq-primary" data-cq="start" ${loading ? 'disabled' : ''}>${loading ? '卡片資料載入中…' : '開始'}</button>
            ${saved ? `<button type="button" class="cq-secondary" data-cq="load-saved">看上次的結果${savedDate ? '（' + escapeHtml(savedDate) + '）' : ''}</button>` : ''}
        </div>`;
}
function formatQuizDate(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return (d.getMonth() + 1) + '/' + d.getDate();
}

function cqChoiceList(name, options, value) {
    return `<div class="cq-choices" role="radiogroup">${options.map(o => `
        <button type="button" class="cq-choice${value === o.v ? ' on' : ''}" role="radio" aria-checked="${value === o.v}" data-cq="pick" data-field="${name}" data-value="${escapeHtml(o.v)}">
            <span class="cq-choice-label">${escapeHtml(o.label)}</span>
            ${o.hint ? `<span class="cq-choice-hint">${escapeHtml(o.hint)}</span>` : ''}
        </button>`).join('')}</div>`;
}

function cqStepValid() {
    const a = CQ.answers;
    switch (CQ_STEPS[CQ.step]) {
        case 'merchants': return a.merchants.length > 0;
        case 'monthly': return !!a.monthly;
        case 'payments': return true;
        case 'held': return a.noCards || a.held.length > 0;
        case 'switching': return !!a.switching;
        case 'effort': return !!a.effort;
        case 'foreign': return !!a.foreign;
    }
    return true;
}

function cqRenderStep() {
    const a = CQ.answers;
    const key = CQ_STEPS[CQ.step];
    let q = '', sub = '', inner = '';
    if (key === 'merchants') {
        q = '你最常在哪裡刷卡？';
        sub = `最多 ${CQ_MAX_MERCHANTS} 個，越接近你真的常去的地方，結果越準`;
        const quick = cqQuickMerchants().filter(n => !a.merchants.some(m => m.name.toLowerCase() === n.toLowerCase()));
        inner = `
            <div class="cq-search">
                <input type="text" id="cq-merchant-input" class="cq-input" placeholder="輸入商家，例如 全聯、蝦皮、日本" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="cq-suggest" aria-expanded="false" ${a.merchants.length >= CQ_MAX_MERCHANTS ? 'disabled' : ''}>
                <ul class="cq-suggest" id="cq-suggest" role="listbox" hidden></ul>
            </div>
            ${a.merchants.length > 0 ? `<div class="cq-picked">${a.merchants.map((m, i) => `<span class="cq-tag">${escapeHtml(m.name)}<button type="button" data-cq="remove-merchant" data-index="${i}" aria-label="移除 ${escapeHtml(m.name)}">×</button></span>`).join('')}</div>` : ''}
            ${quick.length > 0 && a.merchants.length < CQ_MAX_MERCHANTS ? `<p class="cq-label">常見的</p><div class="cq-chips">${quick.map(n => `<button type="button" class="cq-chip" data-cq="add-merchant" data-name="${escapeHtml(n)}">＋ ${escapeHtml(n)}</button>`).join('')}</div>` : ''}
            <label class="cq-check"><input type="checkbox" data-cq="remember" ${a.rememberMerchants ? 'checked' : ''}> 存結果時，順便記住這些商家</label>`;
    } else if (key === 'monthly') {
        q = '你每個月大約刷多少？';
        sub = '用來估算每張卡的回饋上限夠不夠你用';
        inner = cqChoiceList('monthly', CQ_MONTHLY, a.monthly);
    } else if (key === 'payments') {
        q = '結帳時常用哪些行動支付？';
        sub = '可以不選。有些卡綁特定支付才有高回饋';
        const pays = cqPayments();
        const mine = typeof userSelectedPayments !== 'undefined' ? [...userSelectedPayments].filter(id => pays.some(p => p.id === id)) : [];
        inner = `
            ${mine.length > 0 ? `<button type="button" class="cq-fill" data-cq="fill-payments">帶入我的行動支付（${mine.length} 個）</button>` : ''}
            <div class="cq-chips">${pays.map(p => `<button type="button" class="cq-chip${a.payments.includes(p.id) ? ' on' : ''}" aria-pressed="${a.payments.includes(p.id)}" data-cq="toggle-payment" data-id="${escapeHtml(p.id)}">${escapeHtml(p.name)}</button>`).join('')}</div>`;
    } else if (key === 'held') {
        q = '你現在有哪些信用卡？';
        sub = '推薦會避開你已經有的卡，並算出加辦之後每月多多少';
        const mine = typeof myOwnedCards !== 'undefined' ? [...myOwnedCards].filter(id => cqCardById(id)) : [];
        inner = `
            ${mine.length > 0 ? `<button type="button" class="cq-fill" data-cq="fill-held">帶入我的信用卡（${mine.length} 張）</button>` : ''}
            <button type="button" class="cq-chip cq-nocard${a.noCards ? ' on' : ''}" aria-pressed="${a.noCards}" data-cq="no-cards">我還沒有這裡列的卡</button>
            <div class="cq-cardgrid">${cqCards().map(c => `
                <button type="button" class="cq-cardopt${a.held.includes(c.id) ? ' on' : ''}" aria-pressed="${a.held.includes(c.id)}" data-cq="toggle-held" data-id="${escapeHtml(c.id)}">
                    <img src="assets/images/cards/${escapeHtml(c.id)}.png" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
                    <span>${escapeHtml(c.name)}</span>
                </button>`).join('')}</div>`;
    } else if (key === 'switching') {
        q = '換權益方案，你可以接受多常？';
        sub = '有網友說「每個優惠都記不住」，所以先問清楚';
        inner = cqChoiceList('switching', CQ_SWITCH, a.switching);
    } else if (key === 'effort') {
        q = '登錄活動、達成任務，你可以接受多少？';
        sub = '有些高回饋要先去官網登錄或達標才拿得到';
        inner = cqChoiceList('effort', CQ_EFFORT, a.effort);
    } else if (key === 'foreign') {
        q = '你的身分是？';
        sub = '外籍人士有些卡不能辦或要保證人，結果會標出來';
        inner = cqChoiceList('foreign', CQ_FOREIGN, a.foreign);
    }
    const last = CQ.step === CQ_STEPS.length - 1;
    return `
        <div class="cq-step">
            <h2 class="cq-q">${escapeHtml(q)}</h2>
            <p class="cq-sub">${escapeHtml(sub)}</p>
            ${inner}
        </div>
        <div class="cq-nav">
            <button type="button" class="cq-back" data-cq="back">${CQ.step === 0 ? '回說明' : '上一題'}</button>
            <button type="button" class="cq-primary" data-cq="next" ${cqStepValid() ? '' : 'disabled'}>${last ? '看結果' : (key === 'payments' && a.payments.length === 0 ? '跳過' : '下一題')}</button>
        </div>`;
}

function cqWinLine(w, cardId) {
    const c = w.c;
    const tags = [];
    if (c.basic) tags.push('一般消費回饋');
    if (c.via) tags.push('用 ' + c.via + ' 付');
    if (c.plan) tags.push('要切到' + c.plan.replace(/^切換/, ''));
    if (c.register) tags.push('要登錄或達標');
    if (c.cap && c.cap > 0) tags.push('消費上限 ' + cqMoney(c.cap) + (c.capShared ? '（這幾個商家共用）' : ''));
    // 結果頁「加到小抄」併進同一行（2026-12-13 站長要更緊湊），不再另列一份商家清單
    const on = cardId && c.item ? cqIsPinned(cardId, c.item) : false;
    const pin = cardId && !c.basic && c.item
        ? `<button type="button" class="cq-pin${on ? ' on' : ''}" aria-pressed="${on}" data-cq="pin" data-id="${escapeHtml(cardId)}" data-merchant="${escapeHtml(w.merchant)}">${on ? '✓ 已在小抄' : '＋ 小抄'}</button>`
        : '';
    return `<li><span class="cq-win-main"><span class="cq-win-m">${escapeHtml(w.merchant)}</span><span class="cq-win-r">${escapeHtml(String(c.rate))}%</span>${pin}</span>${tags.length ? `<span class="cq-win-t">${escapeHtml(tags.join('・'))}</span>` : ''}</li>`;
}

// 只拿到一般回饋的商家併成一行（不是推薦這張卡的原因，但算在每月多拿的金額裡）
function cqBasicLine(wins) {
    if (wins.length === 0) return '';
    return `<li><span class="cq-win-main"><span class="cq-win-m">${escapeHtml(wins.map(w => w.merchant).join('、'))}</span><span class="cq-win-r">${escapeHtml(String(wins[0].c.rate))}%</span></span><span class="cq-win-t">一般消費回饋</span></li>`;
}

function cqRenderResult() {
    const r = CQ.result;
    if (!r) return '';
    const a = CQ.answers;
    const hasHeld = r.heldIds.length > 0;
    const anyPinned = r.picks.some(p => p.wins.some(w => !w.c.basic && cqIsPinned(p.cardId, w.c.item)));
    let head;
    if (r.picks.length === 0) {
        head = `<h2 class="cq-title">你現在的卡已經夠用</h2><p class="cq-sub">照你填的商家和習慣，加辦任何一張卡，每月多不到 ${cqMoney(CQ_MIN_GAIN)}。${hasHeld ? '你現在的卡每月約可回饋 ' + cqMoney(r.heldTotal) + '。' : ''}</p>`;
    } else {
        head = `<h2 class="cq-title">推薦你${hasHeld ? '加辦' : '辦'}這 ${r.picks.length} 張</h2>
            <div class="cq-sum">${hasHeld
                ? `<span>你現在的卡</span><b>${cqMoney(r.heldTotal)}</b><span class="cq-arrow">→</span><span>加上推薦</span><b class="cq-up">${cqMoney(r.comboTotal)}</b>`
                : `<span>每月約可回饋</span><b class="cq-up">${cqMoney(r.comboTotal)}</b>`}</div>
            <p class="cq-fine">以每月刷 ${cqMoney(r.monthly)}、平均分在你選的 ${a.merchants.length} 個商家估算，實際依活動條件為準。</p>`;
    }
    const saveBar = CQ.saveState === 'saved'
        ? '<div class="cq-save is-saved">已存到你的帳號，下次打開問卷可以直接看結果</div>'
        : `<div class="cq-save">${currentUser
            ? `<span>${CQ.fromPending ? '登入完成，按一下就會存好' : '把這次結果存到帳號'}</span><button type="button" class="cq-save-btn" data-cq="save" ${CQ.saveState === 'saving' ? 'disabled' : ''}>${CQ.saveState === 'saving' ? '儲存中…' : '存到我的帳號'}</button>`
            : '<span>登入就能存下這次結果</span><button type="button" class="cq-save-btn" data-cq="login-save">登入存結果</button>'}
            ${CQ.saveState === 'error' ? '<p class="cq-save-err">沒存成功，請稍後再試一次</p>' : ''}</div>`;
    const cardsHtml = r.picks.map((p, i) => {
        const card = cqCardById(p.cardId);
        if (!card) return '';
        const f = a.foreign === 'yes' ? cqForeigner(card) : null;
        const cta = cardsData && cardsData.cardApplyCtas && cardsData.cardApplyCtas[card.id];
        const applyUrl = cta && cta.link && sanitizeUrl(cta.link) ? cta.link : '';
        const switchNote = p.plans && p.plans.size > 1 ? `<p class="cq-warn">要依商家切換方案：${escapeHtml([...p.plans].map(x => x.replace(/^切換/, '')).join('、'))}（每天可切一次）</p>` : '';
        const levelWin = p.wins.find(w => w.c.level);
        const levelNote = levelWin ? `<p class="cq-fine">以剛辦卡的「${escapeHtml(levelWin.c.level)}」估算，升級可以更高。</p>` : '';
        const useCase = String(card.cardUseCase || '').trim();
        const trust = applyUrl && typeof cdApplyTrustText === 'function' ? cdApplyTrustText(applyUrl, card) : '';
        return `
        <article class="cq-card">
            <div class="cq-card-head">
                <span class="cq-rank">${i + 1}</span>
                <img class="cq-card-img" src="assets/images/cards/${escapeHtml(card.id)}.png" alt="" onerror="this.style.visibility='hidden'">
                <div class="cq-card-title">
                    <button type="button" class="cq-card-name" data-cq="detail" data-id="${escapeHtml(card.id)}">${escapeHtml(card.name)}</button>
                    <span class="cq-gain">每月多 ${cqMoney(p.gain)}</span>
                </div>
            </div>
            ${useCase ? `<p class="cq-usecase">${escapeHtml(useCase)}</p>` : ''}
            ${f ? `<p class="cq-foreign cq-f-${escapeHtml(f.s)}">${escapeHtml(CQ_FOREIGNER_LABEL[f.s] || '')}${f.note ? '：' + escapeHtml(f.note) : ''}</p>` : ''}
            <ul class="cq-wins" aria-label="在你常去的商家">${p.wins.filter(w => !w.c.basic).map(w => cqWinLine(w, card.id)).join('')}${cqBasicLine(p.wins.filter(w => w.c.basic))}</ul>
            ${switchNote}${levelNote}
            ${applyUrl ? `<a class="cq-apply" href="${escapeHtml(sanitizeUrl(applyUrl))}" target="_blank" rel="noopener sponsored" data-cq="apply" data-id="${escapeHtml(card.id)}">${escapeHtml(cta.text || '前往申辦')} ↗</a>${trust ? `<p class="cq-apply-trust">${escapeHtml(trust)}</p>` : ''}` : `<button type="button" class="cq-apply" data-cq="detail" data-id="${escapeHtml(card.id)}">看卡片詳情 ›</button>`}
        </article>`;
    }).join('');
    const compareIds = [...new Set(r.heldIds.concat(r.picks.map(p => p.cardId)))];
    const next = r.picks.length > 0 ? `
        <div class="cq-next">
            <button type="button" class="cq-primary" data-cq="compare">把這 ${compareIds.length} 張卡放進比較</button>
            <p class="cq-fine">比較清單會換成這 ${compareIds.length} 張（你的卡＋推薦的卡），回首頁自己輸入商家查。首頁會有按鈕回到這個結果，也可以還原原本的比較清單。</p>
            ${anyPinned ? '<button type="button" class="cq-link" data-cq="open-mappings">看我的刷卡小抄 ›</button>' : ''}
        </div>` : '';
    return `<div class="cq-result">${head}${saveBar}${cardsHtml}${next}<button type="button" class="cq-link cq-redo" data-cq="redo">重新填一次</button></div>`;
}

function cqTopMerchantName() {
    const plain = CQ.answers.merchants.find(m => !m.option);
    return (plain || CQ.answers.merchants[0] || { name: '' }).name;
}

function cqFlash(msg) {
    // 常在 cqRender() 之前呼叫，重畫會換掉提示框，所以等這一輪重畫完再顯示
    setTimeout(() => cqShowFlash(msg), 0);
}
function cqShowFlash(msg) {
    const box = cqEl() && cqEl().querySelector('.cq-flash');
    if (!box) return;
    box.textContent = msg;
    box.classList.add('show');
    clearTimeout(cqShowFlash.timer);
    cqShowFlash.timer = setTimeout(() => box.classList.remove('show'), 2200);
}

// ========== 商家輸入建議 UI ==========
function cqRenderSuggest(input) {
    const box = document.getElementById('cq-suggest');
    if (!box) return;
    CQ.suggest = cqMerchantSuggestions(input.value);
    CQ.suggestActive = -1;
    if (CQ.suggest.length === 0) { box.hidden = true; box.innerHTML = ''; input.setAttribute('aria-expanded', 'false'); return; }
    box.innerHTML = CQ.suggest.map((e, i) => `<li role="option" id="cq-sug-${i}" data-cq="suggest" data-index="${i}">${escapeHtml(e.name)}</li>`).join('');
    box.hidden = false;
    input.setAttribute('aria-expanded', 'true');
}
function cqSetSuggestActive(i) {
    const box = document.getElementById('cq-suggest');
    if (!box || CQ.suggest.length === 0) return;
    CQ.suggestActive = (i + CQ.suggest.length) % CQ.suggest.length;
    box.querySelectorAll('li').forEach((li, k) => li.classList.toggle('on', k === CQ.suggestActive));
}

// ========== 存結果（users/{uid}.cardQuiz） ==========
// 只存答案和推薦的卡 id，不存算出來的金額（資料會變，看上次結果時用最新資料重算）
function cqAnswersForSave() {
    const a = CQ.answers;
    return {
        merchants: a.rememberMerchants ? a.merchants.map(m => m.name) : [],
        monthly: a.monthly, payments: a.payments.slice(0, 30), held: a.noCards ? [] : a.held.slice(0, 60),
        noCards: !!a.noCards, switching: a.switching, effort: a.effort, foreign: a.foreign
    };
}
async function cqSaveResult() {
    if (!currentUser || !CQ.result || !window.db || !window.doc || !window.setDoc) return;
    CQ.saveState = 'saving';
    cqRender();
    try {
        const payload = {
            v: 1,
            savedAt: new Date().toISOString(),
            answers: cqAnswersForSave(),
            recommended: CQ.result.picks.map(p => p.cardId)
        };
        await window.setDoc(window.doc(window.db, 'users', currentUser.uid), { cardQuiz: payload, updatedAt: new Date().toISOString() }, { merge: true });
        CQ.saved = payload;
        CQ.saveState = 'saved';
        try { localStorage.removeItem(CQ_PENDING_KEY); } catch (e) { /* ignore */ }
        CQ.fromPending = false;
        cqLog('quiz_save', { recommended: payload.recommended.join(',') });
    } catch (err) {
        console.error('❌ [選卡問卷] 存結果失敗:', err);
        CQ.saveState = 'error';
    }
    if (CQ.open && CQ.screen === 'result') cqRender();
}
async function cqLoadSaved() {
    if (!currentUser || !window.db || !window.doc || !window.getDoc) { CQ.saved = null; return; }
    const uid = currentUser.uid;
    try {
        const snap = await window.getDoc(window.doc(window.db, 'users', uid));
        if (!currentUser || currentUser.uid !== uid) return;
        const data = snap && snap.exists() ? snap.data() : null;
        CQ.saved = data && data.cardQuiz && data.cardQuiz.answers ? data.cardQuiz : null;
        if (CQ.open && CQ.screen === 'intro') cqRender();
    } catch (err) {
        console.error('❌ [選卡問卷] 讀取上次結果失敗:', err);
    }
}
function cqAnswersFromSaved(s) {
    const base = cqDefaultAnswers();
    const merchants = [];
    (s.merchants || []).forEach(n => {
        const option = (Array.isArray(quickSearchOptions) ? quickSearchOptions : []).find(o => o && o.displayName === n && Array.isArray(o.merchants) && o.merchants.length > 1) || null;
        const entry = { name: String(n), option };
        if (cqHitsFor(entry).length > 0) merchants.push(entry);
    });
    return Object.assign(base, {
        merchants, rememberMerchants: true, monthly: s.monthly || null,
        payments: Array.isArray(s.payments) ? s.payments : [],
        held: Array.isArray(s.held) ? s.held.filter(id => cqCardById(id)) : [],
        noCards: !!s.noCards, switching: s.switching || null, effort: s.effort || null, foreign: s.foreign || null
    });
}
function cqFirstIncompleteStep() {
    for (let i = 0; i < CQ_STEPS.length; i++) { CQ.step = i; if (!cqStepValid()) return i; }
    return -1;
}

// 登入／登出後由 onAuthStateChanged 呼叫（js/auth-user-data.js）
function cqOnAuthChanged(user) {
    CQ.saved = null;
    CQ.saveState = '';
    if (!user) { if (CQ.open && CQ.screen === 'result') cqRender(); return; }
    // 剛按「登入存結果」：Email 連結登入會在新分頁回來，從暫存把答案帶回結果頁，讓用戶按一下存好
    const pending = readLocalJSON(CQ_PENDING_KEY, null);
    if (pending && pending.answers && Date.now() - Number(pending.t || 0) < CQ_PENDING_TTL) {
        CQ.answers = cqAnswersFromSaved(pending.answers);
        CQ.answers.rememberMerchants = pending.answers.merchants && pending.answers.merchants.length > 0;
        CQ.fromPending = true;
        cqShowResultFromAnswers();
        return;
    }
    if (pending) { try { localStorage.removeItem(CQ_PENDING_KEY); } catch (e) { /* ignore */ } }
    if (CQ.open) { if (CQ.screen === 'intro') cqLoadSaved(); else cqRender(); }
}

async function cqShowResultFromAnswers() {
    if (!cardsData) { setTimeout(cqShowResultFromAnswers, 300); return; }
    if (CQ.answers.merchants.length === 0 || cqFirstIncompleteStep() !== -1) {
        openCardQuiz({ keepScreen: true });
        CQ.screen = 'step';
        if (CQ.answers.merchants.length === 0) CQ.step = 0;
        cqRender();
        return;
    }
    openCardQuiz({ keepScreen: true, fromHistory: location.pathname === '/quiz' });
    await cqFinish();
}

async function cqFinish() {
    CQ.screen = 'loading';
    CQ.saveState = '';
    cqRender();
    try {
        CQ.result = await cqCompute();
        CQ.screen = 'result';
        cqLog('quiz_complete', { picks: CQ.result.picks.map(p => p.cardId).join(','), merchants: CQ.answers.merchants.length });
    } catch (err) {
        console.error('❌ [選卡問卷] 計算失敗:', err);
        CQ.screen = 'step';
        cqFlash('計算時出了點問題，請再試一次');
    }
    cqRender();
}

// ========== 結果頁的下一步 ==========
function cqIsPinned(cardId, item) {
    return typeof findPinnedMapping === 'function' && !!findPinnedMapping(cardId, item);
}
async function cqTogglePin(btn) {
    const r = CQ.result;
    const p = r && r.picks.find(x => x.cardId === btn.dataset.id);
    const w = p && p.wins.find(x => x.merchant === btn.dataset.merchant);
    const card = p && cqCardById(p.cardId);
    if (!w || !card || !w.c.item) return;
    btn.disabled = true;
    try {
        const existing = findPinnedMapping(card.id, w.c.item);
        if (existing) {
            await removeMapping(existing.id);
            cqFlash('已從刷卡小抄移除');
        } else {
            await addMapping(card.id, card.name, w.c.item, w.c.rate, w.c.periodEnd, w.c.periodStart);
            cqFlash('已加到刷卡小抄');
            cqLog('quiz_pin', { card_id: card.id, merchant: w.c.item });
        }
        notifyMappingsDataChanged();
    } catch (err) {
        console.error('❌ [選卡問卷] 加到小抄失敗:', err);
    }
    cqRender();
}
// 站長 2026-12-13 選 B：只把這組卡放進比較清單，不自動查詢；首頁出現「回到問卷結果」列，
// 結果留在記憶體（CQ.result），按了就打開問卷停在結果頁。原本的比較清單存在 CQ.prevCompare，可以一鍵還原。
async function cqCompareNow() {
    const r = CQ.result;
    if (!r) return;
    const ids = [...new Set(r.heldIds.concat(r.picks.map(p => p.cardId)))].filter(id => cqCardById(id));
    if (ids.length === 0) return;
    if (!CQ.prevCompare) CQ.prevCompare = [...cardsInComparison];
    cardsInComparison = new Set(ids);
    await saveCardsInComparison();
    if (typeof populateCardChips === 'function') populateCardChips();
    cqLog('quiz_compare', { cards: ids.join(',') });
    // 回首頁：把 /quiz 這一格歷史換成 /，不用 history.back（小抄頁開著時 back 會回到 /mappings 又把小抄打開）
    if (typeof MP !== 'undefined' && MP.open && typeof closeMappingsPage === 'function') closeMappingsPage({ fromHistory: true });
    closeCardQuiz({ fromHistory: true });
    CQ.pushed = false;
    try { history.replaceState(null, '', '/'); } catch (e) { /* ignore */ }
    cqShowReturnBar(ids.length);
    const input = document.getElementById('merchant-input');
    if (input) {
        input.scrollIntoView({ block: 'center', behavior: 'smooth' });
        setTimeout(() => { try { input.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 300);
    }
}

// 首頁「回到問卷結果」列：插在搜尋區最上面，只有按過「放進比較」才出現
function cqShowReturnBar(n) {
    let bar = document.getElementById('cq-return-bar');
    if (!bar) {
        const section = document.querySelector('.input-section');
        if (!section) return;
        bar = document.createElement('div');
        bar.id = 'cq-return-bar';
        bar.className = 'cq-return-bar';
        section.insertBefore(bar, section.firstChild);
        bar.addEventListener('click', ev => {
            const t = ev.target.closest('[data-cq-bar]');
            if (!t) return;
            if (t.dataset.cqBar === 'back') {
                if (!CQ.result) { bar.hidden = true; return; }
                CQ.screen = 'result';
                cqLog('quiz_return', {});
                openCardQuiz({ keepScreen: true, from: 'return-bar' });
            } else if (t.dataset.cqBar === 'restore') {
                cqRestoreCompare();
            } else if (t.dataset.cqBar === 'close') {
                bar.hidden = true;
            }
        });
    }
    bar.innerHTML = `<span class="cq-return-text">比較清單已換成問卷的 ${escapeHtml(String(n))} 張卡</span>
        <button type="button" class="cq-return-back" data-cq-bar="back">← 回到問卷結果</button>
        ${CQ.prevCompare ? '<button type="button" class="cq-return-restore" data-cq-bar="restore">還原比較清單</button>' : ''}
        <button type="button" class="cq-return-close" data-cq-bar="close" aria-label="關閉提示">×</button>`;
    bar.hidden = false;
}

async function cqRestoreCompare() {
    if (!CQ.prevCompare) return;
    cardsInComparison = new Set(CQ.prevCompare.filter(id => cqCardById(id)));
    CQ.prevCompare = null;
    await saveCardsInComparison();
    if (typeof populateCardChips === 'function') populateCardChips();
    cqLog('quiz_compare_restore', {});
    const bar = document.getElementById('cq-return-bar');
    if (bar) {
        bar.innerHTML = `<span class="cq-return-text">已還原原本的比較清單</span>
            ${CQ.result ? '<button type="button" class="cq-return-back" data-cq-bar="back">← 回到問卷結果</button>' : ''}
            <button type="button" class="cq-return-close" data-cq-bar="close" aria-label="關閉提示">×</button>`;
    }
}

// ========== 事件 ==========
function cqHandleClick(e) {
    const t = e.target.closest('[data-cq]');
    if (!t || !cqEl().contains(t)) return;
    const act = t.dataset.cq;
    const a = CQ.answers;
    switch (act) {
        case 'close': closeCardQuiz(); return;
        case 'start': CQ.answers = cqDefaultAnswers(); CQ.result = null; CQ.screen = 'step'; CQ.step = 0; cqLog('quiz_start', {}); break;
        case 'load-saved': CQ.answers = cqAnswersFromSaved(CQ.saved.answers); cqShowResultFromAnswers(); return;
        case 'back': if (CQ.step === 0) CQ.screen = 'intro'; else CQ.step--; break;
        case 'next':
            if (!cqStepValid()) return;
            if (CQ.step === CQ_STEPS.length - 1) { cqFinish(); return; }
            CQ.step++;
            break;
        case 'pick': a[t.dataset.field] = t.dataset.value; break;
        case 'add-merchant': cqAddMerchant(t.dataset.name); break;
        case 'remove-merchant': a.merchants.splice(Number(t.dataset.index), 1); break;
        case 'suggest': { const s = CQ.suggest[Number(t.dataset.index)]; if (s) cqAddMerchant(s.name); break; }
        case 'remember': a.rememberMerchants = t.checked; return;
        case 'toggle-payment': { const i = a.payments.indexOf(t.dataset.id); if (i === -1) a.payments.push(t.dataset.id); else a.payments.splice(i, 1); break; }
        case 'fill-payments': {
            const pays = cqPayments();
            a.payments = [...new Set(a.payments.concat([...userSelectedPayments].filter(id => pays.some(p => p.id === id))))];
            break;
        }
        case 'toggle-held': { const i = a.held.indexOf(t.dataset.id); if (i === -1) a.held.push(t.dataset.id); else a.held.splice(i, 1); a.noCards = false; break; }
        case 'fill-held': a.held = [...new Set(a.held.concat([...myOwnedCards].filter(id => cqCardById(id))))]; a.noCards = false; break;
        case 'no-cards': a.noCards = !a.noCards; if (a.noCards) a.held = []; break;
        case 'detail': if (typeof showCardDetail === 'function') showCardDetail(t.dataset.id); return;
        case 'apply': cqLog('quiz_apply_click', { card_id: t.dataset.id }); return;
        case 'pin': cqTogglePin(t); return;
        case 'compare': cqCompareNow(); return;
        case 'open-mappings':
            closeCardQuiz({ fromHistory: true });
            CQ.pushed = false;
            try { history.replaceState(null, '', '/'); } catch (err) { /* ignore */ }
            if (typeof openMappingsPage === 'function') openMappingsPage();
            return;
        case 'save': cqSaveResult(); return;
        case 'login-save':
            try { localStorage.setItem(CQ_PENDING_KEY, JSON.stringify({ t: Date.now(), answers: cqAnswersForSave() })); } catch (err) { /* ignore */ }
            cqLog('quiz_login_click', {});
            if (typeof openAuthModal === 'function') openAuthModal('login');
            return;
        case 'redo': CQ.screen = 'step'; CQ.step = 0; CQ.result = null; CQ.saveState = ''; break;
        default: return;
    }
    cqRender();
}

function cqBind() {
    const el = cqEl();
    if (!el) return;
    el.addEventListener('click', cqHandleClick);
    // 建議清單用 mousedown 選，避免 input blur 先把清單收掉
    el.addEventListener('mousedown', e => { if (e.target.closest('[data-cq="suggest"]')) e.preventDefault(); });
    el.addEventListener('input', e => {
        if (e.target.id === 'cq-merchant-input' && !e.isComposing) cqRenderSuggest(e.target);
    });
    el.addEventListener('compositionend', e => { if (e.target.id === 'cq-merchant-input') cqRenderSuggest(e.target); });
    el.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !e.target.closest('#cq-merchant-input')) { closeCardQuiz(); return; }
        if (e.target.id !== 'cq-merchant-input' || e.isComposing) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); cqSetSuggestActive(CQ.suggestActive + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); cqSetSuggestActive(CQ.suggestActive - 1); }
        else if (e.key === 'Escape') { const box = document.getElementById('cq-suggest'); if (box) box.hidden = true; }
        else if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            const pick = CQ.suggestActive >= 0 ? CQ.suggest[CQ.suggestActive] : CQ.suggest[0];
            cqAddMerchant(pick ? pick.name : e.target.value);
            cqRender();
        }
    });
    document.querySelectorAll('[data-open-quiz]').forEach(b => b.addEventListener('click', ev => { ev.preventDefault(); openCardQuiz({ from: b.dataset.openQuiz || 'button' }); }));
    window.addEventListener('popstate', () => {
        if (location.pathname === '/quiz') { if (!CQ.open) openCardQuiz({ fromHistory: true }); }
        else if (CQ.open) { CQ.pushed = false; closeCardQuiz({ fromHistory: true }); }
    });
    // 卡片資料晚到：說明頁的「開始」鈕要重畫成可按
    if (!cardsData) {
        const wait = setInterval(() => {
            if (!cardsData) return;
            clearInterval(wait);
            if (CQ.open && CQ.screen === 'intro') cqRender();
        }, 300);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    cqBind();
    // /?quiz=start：從 /quiz 獨立說明頁（quiz.html）按「開始做問卷」進來。說明頁已經講過會拿到什麼，
    // 所以略過說明畫面直接到第一題；先把網址換回 /，關掉問卷時才不會留著 ?quiz=start
    let fromQuizPage = false;
    try { fromQuizPage = new URLSearchParams(location.search).get('quiz') === 'start'; } catch (e) { /* ignore */ }
    if (fromQuizPage && cqEl()) {
        try { history.replaceState(null, '', '/'); } catch (e) { /* ignore */ }
        CQ.answers = cqDefaultAnswers(); CQ.result = null; CQ.screen = 'step'; CQ.step = 0;
        openCardQuiz({ keepScreen: true, from: 'quiz-page' });
        cqLog('quiz_start', { from: 'quiz-page' });
    }
});
