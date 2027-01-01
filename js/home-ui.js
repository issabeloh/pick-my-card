/* ============================================================
 * Pick My Card — js/home-ui.js（載入順序第 3 支模組檔；完整順序以 index.html 的 <script> 標籤為準）
 * 區塊目錄（Grep 關鍵字）：
 *  - 本週亮點活動 Spotlight      → "spotlightItems" / "renderSpotlights"
 *  - 亮點期限自動匹配真實活動    → "resolveSpotlightDeadline"
 *  - 活動過期的亮點自動隱藏      → "isSpotlightActivityGone"
 *  - 禮物圖 lightbox／回頂鈕     → "setupGiftImageLightbox" / "setupBackToTopButton"
 *  - 桌機空狀態：推薦活動放搜尋框正下方 → "placeSpotlightSection" / "setupSpotlightPlacement"
 *  - 亮點詳情 modal              → "findSpotlightCardActivities" / "openSpotlightModal"
 *  - 計算鈕提醒 calc-nudge       → "nudgeCalculateBtn" / "nudgeIfCalcConditionsChanged"
 *  - 商家亮點比較                → "compareSpotlightMerchant"
 *  - 首次引導（分流 B 組的逐步導覽；側欄「重看網站使用導覽」可手動重跑） → "ONBOARD_STEPS" / "beginOnboardTour" / "replayOnboardTour" / "首次引導"
 *  - 錯誤訊息                    → "showErrorMessage"
 *  - 主要 DOM 元素參照           → "merchantInput" / "calculateBtn"
 *  - 公告列＋公告 modal          → "initializeAnnouncements" / "setupAnnouncementBar" / "displayAnnouncement"
 *  - 主初始化（DOMContentLoaded） → "DOMContentLoaded"
 *  - 圖片 lazy loading           → "initializeLazyLoading"
 *  - 卡片/支付 chips             → "populateCardChips" / "populatePaymentChips"
 *  - 全站事件綁定                → "setupEventListeners"
 *  - 搜尋提示                    → "checkAndShowSearchHint" / "handleMerchantInput"
 * ============================================================ */
// ============ 本週亮點活動 (Spotlight) ============
// Editorial highlights from cardsData.spotlights（排序：order 1–3 置頂、其餘隨機，見 orderSpotlights）. Shows 3 per page in a
// manual carousel (arrows / dots / swipe, no auto-rotate); 2026-08-16 起不再
// 截斷筆數（原 SPOTLIGHT_MAX = 12），資料端有幾則 active 就顯示幾則，
// 頁數／圓點跟著長度自動增加。
let spotlightItems = [];
let spotlightPage = 0;
// ============ 版位配置與分頁 ============
// 主打卡版位（.is-feature 大卡／.is-mini 小格）2026-09-03 停用、2026-10-02 程式全部移除，
// 每頁一律是同樣直式卡。Highlights 工作表的 featured 欄若還在，前端不讀。
//
// 每頁筆數＝欄數 x 列數，一定填滿、不留落單的半排。
// 斷點（768 / 1024）必須與 styles.css 的 .spotlight-track 一致。
function spotlightLayout() {
    const w = window.innerWidth;
    if (w <= 768)  return { key: 'mobile',  perPage: 4 };  // 2 欄 x 2 列
    if (w <= 1024) return { key: 'tablet',  perPage: 3 };  // 3 欄 x 1 列
    return                { key: 'desktop', perPage: 4 };  // 4 欄 x 1 列
}

// 每頁的內容：spotlightItems 的切片
let spotlightPages = [];
let spotlightLastLayout = spotlightLayout().key;

function buildSpotlightPages() {
    const { perPage } = spotlightLayout();
    const pages = [];
    for (let i = 0; i < spotlightItems.length; i += perPage) {
        pages.push(spotlightItems.slice(i, i + perPage));
    }
    return pages;
}

function spotlightTotalPages() {
    return spotlightPages.length;
}

// 亮點卡「剩 N 天」的 N 把今天算進去：到期日當天＝1、已過期＝0 或負數。
// （比 getDaysUntilEnd 的「當天＝0」多 1，是亮點卡一直以來的算法，刻意保留。）
// 今天＝台灣的今天，走 core-utils 的 taiwanDaysUntil，不看裝置時區。
function getSpotlightDaysLeft(deadline) {
    const days = taiwanDaysUntil(deadline);
    return days === null ? null : days + 1;
}

// 亮點卡的期限：一律用「這張卡在這個通路的真實活動期限」（Highlights 工作表的
// deadline 欄 2026-09-30 已刪除，對不到活動就不顯示期限）。當初改掉的理由：sheet 的 deadline 是人工填的、會跟活動脫節——2026-09-02
// 實測 20 則裡有 4 則對不上（陽信 JCB 晶緻卡日本 7-ELEVEN sheet 寫 2026/12/31、
// 真實活動 2026/9/30 就結束；玉山 Ubear Gemini sheet 寫 2026/8/31 但活動其實已
// 展延到 2027/2/28，卡片上顯示一個過去的日期）。
//
// ⚠️ 一張卡對同一通路可能命中多個活動（如中信統一openpossible 的夢時代有 4 組、
// 玉山熊本熊卡的日本松本清有 4 組）。這裡取「最早到期」的那一個：亮點宣稱的
// 回饋率常是多組疊加出來的（松本清 8.5% ＝ 6% 指定日本商店 ＋ 滿額加碼），
// 最早到期的那組一過期，亮點宣稱的數字就不成立了；取最晚會讓卡片顯示一個
// 其實已經拿不到的期限——寧可保守。
//
// 過期活動在載入時就被 filterExpiredRates 濾掉、不會進 _itemsIndex，
// 所以這裡拿到的活動都還在有效期內。
function resolveSpotlightDeadline(item) {
    const fallback = '';
    if (!item || !item.card_id || !item.merchant) return fallback;

    const card = ((cardsData && cardsData.cards) || []).find(c => c.id === item.card_id);
    if (!card) return fallback;

    const ends = findSpotlightCardActivities(card, item.merchant)
        .map(group => group.periodEnd)
        .filter(Boolean)
        // periodEnd 可能是 ISO 或台式斜線，統一轉 ISO 後字典序 = 日期序
        .map(end => (end.includes('-') ? end : slashDateToISO(end)))
        .filter(Boolean);
    if (ends.length === 0) return fallback; // 沒對到活動、或活動沒寫結束日 → 不顯示期限

    // 顯示格式沿用 sheet 的 YYYY/MM/DD
    return ends.sort()[0].replace(/-/g, '/');
}

// 推薦活動指到的活動已經不在效期內 → 不顯示這則（2026-12-02 站長同意）。
// 為什麼：活動過了 periodEnd，filterExpiredRates 載入時就濾掉它，但推薦卡原本照樣顯示
// sheet 的 rate、沒有上限——對用戶是錯誤資訊。Highlights 的 active 欄要等每月 1 號的檢查
// （apps-script/highlights-check.gs）或站長手動改，這裡讓網站在活動結束當天就自己藏起來，不動任何資料。
// 只在「這張卡找得到、索引已建好、該通路一個活動都對不到」時才藏；rate 對不到但活動還在的情況照舊顯示，
// 由 preflight（tools/check-spotlights.js）與每月檢查提醒。
function isSpotlightActivityGone(item) {
    if (!item || !item.card_id || !item.merchant) return false;
    const card = ((cardsData && cardsData.cards) || []).find(c => c.id === item.card_id);
    if (!card || !card._itemsIndex) return false;
    if (findSpotlightCardActivities(card, item.merchant).length > 0) return false;
    console.error(`推薦活動「${item.merchant}」(${item.card_id}) 對不到任何效期內的活動，這則不顯示（請到 Highlights 工作表停用或更新）`);
    return true;
}

// ============ 排序：置頂＋隨機（2026-11-24 站長要求）============
// Highlights 的 order 是選填的「置頂」：填 1–3 的照號碼排最前面（同號依試算表列順序），
// 其餘（空白、0、其他數字）每次開頁隨機排，讓常回來的用戶每次看到不同的活動。
// 都不填＝全部隨機。規則與 tools/check-spotlights.js、cards-export.gs 的
// validateSpotlightOrder_ 一致，改一邊記得改另一邊。
const SPOTLIGHT_PIN_MAX = 3;

// 每則活動的隨機排序鍵整個頁面只抽一次：showToolSections()（登入／登出時）會再呼叫
// renderSpotlights()，每次重洗的話，用戶正在看的輪播會突然整個換掉。
const spotlightShuffleKeys = new Map();

function spotlightPinRank(item) {
    const n = Number(item.order);
    return (Number.isInteger(n) && n >= 1 && n <= SPOTLIGHT_PIN_MAX) ? n : 0;
}

function spotlightShuffleKey(item) {
    const id = `${item.card_id}|${item.merchant}|${item.rate}`;
    if (!spotlightShuffleKeys.has(id)) spotlightShuffleKeys.set(id, Math.random());
    return spotlightShuffleKeys.get(id);
}

// 依隨機鍵排序＝均勻洗牌；Array.prototype.sort 是穩定排序，置頂同號維持試算表列順序
function orderSpotlights(items) {
    const pinned = items.filter(s => spotlightPinRank(s) > 0)
        .sort((a, b) => spotlightPinRank(a) - spotlightPinRank(b));
    const rest = items.filter(s => spotlightPinRank(s) === 0)
        .sort((a, b) => spotlightShuffleKey(a) - spotlightShuffleKey(b));
    return pinned.concat(rest);
}

function renderSpotlights() {
    const section = document.getElementById('spotlight-section');
    const track = document.getElementById('spotlight-track');
    if (!section || !track) return;

    const all = (cardsData && Array.isArray(cardsData.spotlights)) ? cardsData.spotlights : [];
    spotlightItems = all
        .filter(s => s && s.active !== false && s.active !== 'FALSE')
        .filter(s => !isSpotlightActivityGone(s));
    spotlightItems = orderSpotlights(spotlightItems);

    // 期限、選中的活動在建清單時算一次就好（卡片版式與 modal 共用，翻頁重繪不必重算）
    spotlightItems.forEach(item => {
        item._resolvedDeadline = resolveSpotlightDeadline(item);
        const card = ((cardsData && cardsData.cards) || []).find(c => c.id === item.card_id);
        item._pick = resolveSpotlightPick(item, card);
        if (card && !item._pick) {
            // sheet 的 rate 對不到任何「活動 × 級別」：多半是銀行改了回饋率、卡片資料已更新，
            // 推薦活動卻沒跟著改。卡片照樣顯示 sheet rate（不顯示上限）；preflight 也會警告
            console.error(`推薦活動「${item.merchant}」(${item.card_id}) 的 rate ${item.rate}% 對不到卡片資料裡的任何活動／級別`);
        }
    });

    if (spotlightItems.length === 0) {
        section.style.display = 'none';
        return;
    }

    section.style.display = 'block';

    spotlightPage = 0;
    spotlightPages = buildSpotlightPages();
    buildSpotlightDots();
    renderSpotlightPage();
    setupSpotlightResizeReflow();

    const multiPage = spotlightTotalPages() > 1;
    const dots = document.getElementById('spotlight-dots');
    updateSpotlightNav();
    if (dots) dots.style.display = multiPage ? 'flex' : 'none';
}

function renderSpotlightPage() {
    const track = document.getElementById('spotlight-track');
    if (!track) return;
    const page = spotlightPages[spotlightPage];
    if (!page) return;

    // index 要用原始 spotlightItems 的位置，活動詳情 modal 才對得上
    const frag = document.createDocumentFragment();
    page.forEach(item => frag.appendChild(buildSpotlightCard(item, spotlightItems.indexOf(item))));

    track.classList.remove('spotlight-fade-in');
    track.innerHTML = '';
    track.appendChild(frag);
    void track.offsetWidth; // restart fade animation
    track.classList.add('spotlight-fade-in');

    updateSpotlightDots();
    updateSpotlightNav();
}

// 有多頁就兩顆箭頭都顯示。2026-08-15 起第一頁也給「上一組」——輪播本來就是循環的
// （goToSpotlightPage 用 modulo 收尾，第一頁按上一組會跳到最後一頁），
// 原本在第一頁把它藏起來，反而讓按鈕列忽有忽無、位置還會左右跳。
function updateSpotlightNav() {
    const multiPage = spotlightTotalPages() > 1;
    const prevBtn = document.getElementById('spotlight-prev-btn');
    const nextBtn = document.getElementById('spotlight-next-btn');
    if (nextBtn) nextBtn.style.display = multiPage ? 'inline-flex' : 'none';
    if (prevBtn) prevBtn.style.display = multiPage ? 'inline-flex' : 'none';
}

// description 開頭的「XX！」＝活動類型標籤（全卡唯一帶分類色的元素）。
// 對不到表列類型就不顯示標籤、description 全文照常顯示，資料端不需配合改
const SPOTLIGHT_HYPE_TYPES = {
    '全場最高': 'hype-top',
    '壓倒性神卡': 'hype-god',
    '獨家回饋': 'hype-excl',
    '無腦刷': 'hype-easy'
};

function parseSpotlightHype(description) {
    const m = /^(.+?)[！!]/.exec(description || '');
    if (m && SPOTLIGHT_HYPE_TYPES[m[1]]) {
        return {
            label: m[1],
            cssClass: SPOTLIGHT_HYPE_TYPES[m[1]],
            rest: description.slice(m[0].length).trim()
        };
    }
    return null;
}

function buildSpotlightCard(item, index) {
    const card = document.createElement('div');
    card.className = 'spotlight-card';

    const rate = (item.rate !== undefined && item.rate !== '') ? `${item.rate}%` : '';
    const cardName = getSpotlightCardName(item);
    // 上限由選中的活動推導（resolveSpotlightPick）；對不到活動就不顯示。不標「／月」：
    // 卡片資料只存金額、沒有上限週期（站長 2026-09-30 決定不加單位）
    const capText = item._pick ? formatSpotlightCap(item._pick.cap) : '';
    // 期限以真實活動為準（resolveSpotlightDeadline），renderSpotlights 已先算好
    const deadline = item._resolvedDeadline || '';
    const daysLeft = getSpotlightDaysLeft(deadline);
    const daysBadge = (daysLeft !== null && daysLeft >= 0 && daysLeft <= 14)
        ? `<span class="spotlight-days-badge">剩 ${daysLeft} 天</span>` : '';
    // 卡片上只放短格式「至 M/D」（deadline 是 YYYY/MM/DD，不補零：10/31、2/28）。
    // 「剩 N 天」出現時取代它——講的是同一件事，紅徽章更醒目，資訊列也才放得下
    const endShort = (!daysBadge && /^\d{4}\/\d{2}\/\d{2}$/.test(deadline))
        ? deadline.slice(5).replace(/^0/, '').replace(/\/0/, '/') : '';

    const hype = parseSpotlightHype(item.description);
    const hypeTag = hype
        ? `<span class="spotlight-hype-tag ${hype.cssClass}">${escapeHtml(hype.label)}</span>` : '';

    // 手機／平板（版式 C，參考 LINE 購物商品卡）：卡圖方塊在上（卡名壓在圖片左下角，
    // 省掉一整行高度）→ 大回饋率 → 商家 → 上限一行 → 底部兩顆按鈕。
    // 到期日以短格式「至 M/D」放在上限旁（2026-10-02 起；之前只在 modal），
    // 完整「活動期間／活動期限」仍在活動詳情 modal（buildSpotlightModalBody）。
    // 剩 0–14 天時改顯示「剩 N 天」紅徽章、取代「至 M/D」。資訊列不換行（換行會讓同排卡片高度不一）。
    card.innerHTML = `
        <div class="spotlight-ccwrap">
            <img class="spotlight-ccimg" src="assets/images/cards/${escapeHtml(item.card_id || '')}.png" alt="${escapeHtml(cardName)}" loading="lazy" onerror="this.style.display='none';this.parentElement.classList.add('noimg')">
            ${cardName ? `<span class="spotlight-cardname">${escapeHtml(cardName)}</span>` : ''}
        </div>
        <div class="spotlight-rate-row">
            ${rate ? `<span class="spotlight-rate-num">${escapeHtml(rate)}</span>` : ''}
            ${hypeTag}
        </div>
        <div class="spotlight-merchant">${escapeHtml(item.merchant || '')}</div>
        <div class="spotlight-info-row">
            ${capText ? `<span class="spotlight-cap">上限 <b>${escapeHtml(capText)}</b></span>` : ''}
            ${endShort ? `<span class="spotlight-end">至 <b>${escapeHtml(endShort)}</b></span>` : ''}
            ${daysBadge}
        </div>
        <div class="spotlight-card-actions">
            <button type="button" class="spotlight-compare-btn" data-card-id="${escapeHtml(item.card_id || '')}" data-card-name="${escapeHtml(cardName)}" data-merchant="${escapeHtml(item.merchant || '')}">帶入查詢</button>
            <button type="button" class="spotlight-info-btn" aria-label="活動詳情" data-card-id="${escapeHtml(item.card_id || '')}" data-card-name="${escapeHtml(cardName)}" data-merchant="${escapeHtml(item.merchant || '')}">ⓘ</button>
        </div>
    `;

    card.querySelector('.spotlight-compare-btn').addEventListener('click', () => compareSpotlightMerchant(item.merchant, { fillOnly: true }));
    card.querySelector('.spotlight-info-btn').addEventListener('click', () => openSpotlightModal(index));
    return card;
}

// 轉向／改變視窗寬度跨過 768px 時，每頁筆數會從 3 變 4（或反過來），
// 分頁數與圓點必須重算，否則會出現空白頁或有幾則永遠顯示不到。
// 只在筆數真的改變時才重繪，一般的捲動列縮放不會觸發。
let spotlightResizeBound = false;
function setupSpotlightResizeReflow() {
    if (spotlightResizeBound) return;
    spotlightResizeBound = true;
    window.addEventListener('resize', () => {
        const key = spotlightLayout().key;
        if (key === spotlightLastLayout) return;
        spotlightLastLayout = key;
        spotlightPage = 0;
        spotlightPages = buildSpotlightPages();
        buildSpotlightDots();
        renderSpotlightPage();   // 內含 updateSpotlightDots / updateSpotlightNav
        const dots = document.getElementById('spotlight-dots');
        if (dots) dots.style.display = spotlightTotalPages() > 1 ? 'flex' : 'none';
    });
}

function buildSpotlightDots() {
    const dots = document.getElementById('spotlight-dots');
    if (!dots) return;
    const total = spotlightTotalPages();
    dots.innerHTML = '';
    for (let i = 0; i < total; i++) {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'spotlight-dot';
        dot.setAttribute('aria-label', `第 ${i + 1} 組`);
        dot.addEventListener('click', () => goToSpotlightPage(i));
        dots.appendChild(dot);
    }
}

function updateSpotlightDots() {
    const dots = document.getElementById('spotlight-dots');
    if (!dots) return;
    Array.from(dots.children).forEach((d, i) => d.classList.toggle('active', i === spotlightPage));
}

function goToSpotlightPage(page) {
    const total = spotlightTotalPages();
    if (total === 0) return;
    spotlightPage = ((page % total) + total) % total;
    renderSpotlightPage();
}

function nextSpotlightPage() {
    goToSpotlightPage(spotlightPage + 1);
}

function prevSpotlightPage() {
    goToSpotlightPage(spotlightPage - 1);
}

function setupSpotlightControls() {
    const nextBtn = document.getElementById('spotlight-next-btn');
    if (nextBtn) nextBtn.addEventListener('click', () => nextSpotlightPage());

    const prevBtn = document.getElementById('spotlight-prev-btn');
    if (prevBtn) prevBtn.addEventListener('click', () => prevSpotlightPage());

    const track = document.getElementById('spotlight-track');
    if (track) {
        setupSpotlightSwipe(track);
    }
}

// 手機版左右滑動翻頁：橫向滑動距離夠大、且明顯比縱向大（避免攔截正常上下捲動）才換頁。
function setupSpotlightSwipe(track) {
    const SWIPE_THRESHOLD = 45;   // 觸發翻頁的最小橫向位移(px)
    let startX = 0, startY = 0, tracking = false;

    track.addEventListener('touchstart', (e) => {
        if (spotlightTotalPages() <= 1 || e.touches.length !== 1) { tracking = false; return; }
        const t = e.touches[0];
        startX = t.clientX;
        startY = t.clientY;
        tracking = true;
    }, { passive: true });

    track.addEventListener('touchend', (e) => {
        if (!tracking) return;
        tracking = false;
        const t = (e.changedTouches && e.changedTouches[0]) || null;
        if (!t) return;
        const dx = t.clientX - startX;
        const dy = t.clientY - startY;
        if (Math.abs(dx) > SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
            if (dx < 0) nextSpotlightPage(); // 左滑 → 下一組
            else prevSpotlightPage();        // 右滑 → 上一組
        }
    }, { passive: true });

    track.addEventListener('touchcancel', () => {
        tracking = false;
    }, { passive: true });
}

// Click-to-enlarge: open any .promo-gift-image (or .image-zoomable) in a
// fullscreen lightbox. Uses event delegation so dynamically-rendered promo
// cards work without re-binding.
function setupGiftImageLightbox() {
    const lightbox = document.getElementById('image-lightbox');
    const lightboxImg = document.getElementById('image-lightbox-img');
    if (!lightbox || !lightboxImg) return;

    document.addEventListener('click', (e) => {
        const img = e.target.closest('.promo-gift-image');
        if (!img || !img.src) return;
        lightboxImg.src = img.src;
        lightbox.style.display = 'flex';
        disableBodyScroll();
    });

    const close = () => {
        lightbox.style.display = 'none';
        lightboxImg.src = '';
        enableBodyScroll();
    };
    lightbox.addEventListener('click', close);
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && lightbox.style.display === 'flex') close();
    });
}

// Mobile back-to-top floating button: appears (above the feedback button)
// once the page is scrolled down, smooth-scrolls to the top on click.
function setupBackToTopButton() {
    const btn = document.getElementById('back-to-top-btn');
    if (!btn) return;

    const toggle = () => {
        const scrolled = (window.pageYOffset || document.documentElement.scrollTop) > 300;
        btn.classList.toggle('is-visible', scrolled);
    };

    let ticking = false;
    window.addEventListener('scroll', () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => { toggle(); ticking = false; });
    }, { passive: true });

    btn.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    toggle();
}

// 精選活動快速跳轉浮標：搜尋結果有時很長，這顆讓用戶一鍵跳到最底的精選活動區。
// 顯示條件＝有搜尋結果（#results-section 顯示中）且精選活動區本身有顯示（有資料）。
// 由 displayResults()（結果出現）與 hideToolSections()（結果收起）呼叫更新。
function updateScrollToSpotlightBtn() {
    const btn = document.getElementById('scroll-to-spotlight-btn');
    if (!btn) return;
    const results = document.getElementById('results-section');
    const spotlight = document.getElementById('spotlight-section');
    const resultsVisible = !!results && results.style.display !== 'none';
    const spotlightVisible = !!spotlight && spotlight.style.display !== 'none';
    btn.classList.toggle('is-visible', resultsVisible && spotlightVisible);
}

// ===== 桌機空狀態：推薦活動放在搜尋框正下方（2026-11-16）=====
// 桌機兩欄版面還沒有搜尋結果時，搜尋框底下有一整片空白，而推薦活動排在整個兩欄版面的下方（首屏外）。
// 這裡把 #spotlight-section 搬進主欄的 #spotlight-empty-slot；一有結果就搬回原位（#view-search-extras 的第一個，
// 跨兩欄的全寬橫帶，ui-display.md 第 4 節）。手機與平板（≤1024px）不搬——單欄時它本來就緊接在搜尋區下面。
// 搬的是同一個節點，上面綁的事件、輪播狀態都跟著走。
//
// 「計算中」為什麼要另外記：displayResults() 讓結果區出現後，同一個同步流程裡就呼叫 scrollIntoView 捲過去。
// 如果等 MutationObserver（微任務）才把推薦活動搬走，結果區會在捲動目標算好之後往上跳一截、捲過頭。
// 所以按下計算的當下就先搬回原位（beginSpotlightCalc，同步），計算結束再照畫面上有沒有結果決定（endSpotlightCalc）。
let spotlightCalcInFlight = false;
const SPOTLIGHT_IN_MAIN_MQ = '(min-width: 1025px)';

function hasVisibleSearchResults() {
    return [...document.querySelectorAll('#view-search > section:not(.input-section)')]
        .some(el => el.style.display !== 'none');
}

function placeSpotlightSection() {
    const section = document.getElementById('spotlight-section');
    const slot = document.getElementById('spotlight-empty-slot');
    const home = document.getElementById('view-search-extras');
    if (!section || !slot || !home) return;
    const wantInMain = !spotlightCalcInFlight
        && window.matchMedia(SPOTLIGHT_IN_MAIN_MQ).matches
        && !hasVisibleSearchResults();
    if (wantInMain === (section.parentNode === slot)) return;
    if (wantInMain) slot.appendChild(section);
    else home.insertBefore(section, home.firstChild);
    section.classList.toggle('in-main', wantInMain);
}

function beginSpotlightCalc() { spotlightCalcInFlight = true; placeSpotlightSection(); }
function endSpotlightCalc() { spotlightCalcInFlight = false; placeSpotlightSection(); }

function setupSpotlightPlacement() {
    // 結果區塊收起來時（清空、登出、切換條件）沒有單一的呼叫點，直接盯各區塊的 style
    const observer = new MutationObserver(placeSpotlightSection);
    document.querySelectorAll('#view-search > section:not(.input-section)')
        .forEach(el => observer.observe(el, { attributes: true, attributeFilter: ['style'] }));
    const mq = window.matchMedia(SPOTLIGHT_IN_MAIN_MQ);
    if (mq.addEventListener) mq.addEventListener('change', placeSpotlightSection);
    else if (mq.addListener) mq.addListener(placeSpotlightSection);   // 舊版 Safari
    placeSpotlightSection();
}

function setupScrollToSpotlightButton() {
    const btn = document.getElementById('scroll-to-spotlight-btn');
    if (!btn) return;
    btn.addEventListener('click', () => {
        const spotlight = document.getElementById('spotlight-section');
        if (spotlight) spotlight.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
}

// Find the actual cashbackRate activities in a card that cover the spotlight's
// merchant, by looking up the card's prebuilt items index. Keywords come from a
// matching quick-search option (so "所有加油站" expands to 中油/台塑/…) or from
// the merchant itself.
function findSpotlightCardActivities(card, merchant) {
    if (!card || !card._itemsIndex || !merchant) return [];

    let keywords;
    const options = (cardsData && cardsData.quickSearchOptions) || [];
    const normalized = merchant.trim().toLowerCase();
    const opt = options.find(o => o.displayName && o.displayName.trim().toLowerCase() === normalized);
    if (opt && Array.isArray(opt.merchants)) {
        keywords = opt.merchants.slice();
    } else {
        keywords = [merchant.trim()];
    }
    const variants = [...new Set(keywords.flatMap(k => getAllSearchVariants(k)))].filter(v => v && v.length >= 2);
    if (variants.length === 0) return [];

    const collect = (predicate) => {
        const seen = new Set();
        const out = [];
        for (const [itemLower, entries] of card._itemsIndex.entries()) {
            if (!predicate(itemLower)) continue;
            entries.forEach(e => {
                if (e.type === 'cashbackRate' && e.rateGroup && !seen.has(e.rateGroup)) {
                    seen.add(e.rateGroup);
                    out.push(e.rateGroup);
                }
            });
        }
        return out;
    };

    let groups = collect(itemLower => variants.includes(itemLower));
    if (groups.length === 0) {
        groups = collect(itemLower => variants.some(v => itemLower.includes(v) || v.includes(itemLower)));
    }
    return groups;
}

// 推薦活動的「選擇器」（2026-09-30）：Highlights 的 rate 是站長的編輯選擇，同時決定
// 「推哪個活動」與「推哪個級別」——分級卡有時推中間級別、有時推最高級別（玉山 Uni
// 支付寶 4.5% ＝ UP選；CUBE 迪士尼飯店 3.3% ＝ Level 3），同一通路也可能有多個活動
// （中信 uniopen 夢時代 3%/7%/11%/7%）。所以不能預設取第一個級別或最高回饋，
// 而是把「活動 × 級別」逐一試算，取回饋率等於 sheet rate 的組合；多個組合都相等時
// 取上限最大的（夢時代兩個 7% 取 NT$12,500 那組，與站長原本 sheet 填的一致）。
// 上限（cap）由選中的組合推導——Highlights 的 cap/deadline 欄已刪除，不再手填。
// 回傳 { group, levelName, levelData, rate, cap }（cap: null＝無上限），對不到回傳 null。
// ⚠️ tools/check-spotlights.js 也呼叫這支（preflight 警告），改規則兩邊自動一致。
function resolveSpotlightPick(item, card, activities) {
    const target = parseFloat(item && item.rate);
    if (!card || isNaN(target)) return null;
    const acts = activities || findSpotlightCardActivities(card, item.merchant);
    const levelNames = (card.hasLevels && card.levelSettings) ? Object.keys(card.levelSettings) : [null];
    let best = null;
    acts.forEach(group => levelNames.forEach(levelName => {
        const levelData = levelName ? (card.levelSettings[levelName] || null) : null;
        const rate = parseFloat(getDisplayRate(card, group, parseCashbackRateSync(group.rate, levelData), levelData));
        if (isNaN(rate) || Math.abs(rate - target) > 1e-6) return;
        const cap = resolveDisplayCap(card, group, parseCashbackCap(group.cap, card, levelData), levelData);
        const capRank = (cap === null || cap === undefined || isNaN(cap)) ? Infinity : cap;
        if (!best || capRank > best.capRank) {
            best = { group, levelName, levelData, rate, cap: capRank === Infinity ? null : cap, capRank };
        }
    }));
    return best;
}

// 卡名一律取卡片資料（Highlights 的 card_name 欄只給站長自己看，前端不依賴它）
function getSpotlightCardName(item) {
    const card = ((cardsData && cardsData.cards) || []).find(c => c.id === item.card_id);
    return (card && card.name) || item.card_name || '';
}

function formatSpotlightCap(cap) {
    // 與詳情頁不同：cap=0 或 '' 這裡會顯示「NT$0」（沿用舊行為；見 formatCapText 的 unlimitedWhen 說明）
    return formatCapText(cap, { unlimitedWhen: 'nullishOrNaN' });
}

// 卡片詳情 ⓘ 按鈕：置於 modal header 標題（卡名）下方（openSpotlightModal 動態插入 header），
// 卡名只在 header 標題顯示、body 不重複。
// 2026-11-23 拿掉原本並排的「立即申辦」（GA4 spotlight_apply）：06/07～11/21 共 168 天只有 15 次點擊，
// 10 月起佔全站申辦點擊 2%（89 次裡 2 次），而打開 modal 的「詳情」同期有 158 次。
// 申辦入口改由 modal 最下面的新戶膠囊（→ /promos/<id>）與 ⓘ 卡片詳情頁的兩顆申辦鈕承接。
// 2026-11-24 站長：ⓘ「卡片詳情」改成文字連結「看完整回饋與權益」。href 是可分享的深連結 /?start&card=<id>
// （新分頁開、複製連結都對），站內一般點擊攔下來直接 showCardDetail，不重新載入（openSpotlightModal 綁）。
// 同日改版（選項 C）：標題下方一列卡片＝卡圖（缺圖自動隱藏）＋卡名＋這個連結
function buildSpotlightModalActions(item, card) {
    if (!card) return '';
    return `<img class="sp-thumb" src="assets/images/cards/${encodeURIComponent(card.id)}.png" alt="" onerror="this.hidden=true">` +
        `<span class="sp-card-nm">${escapeHtml(getSpotlightCardName(item) || card.name || '')}</span>` +
        `<a class="spotlight-carddetail-btn" href="/?start&amp;card=${encodeURIComponent(card.id)}" data-card-id="${escapeHtml(card.id)}">看完整回饋與權益${SP_CHEV_R}</a>`;
}

const SP_CHEV_R = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>';
const SP_CHEV_D = '<svg class="sp-chev" width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';
// 推薦活動 modal 的清單列（標籤左、值右，細線分隔；同個人設定的「設定清單」語言）。valueHtml 由呼叫端 escape
function spRow(label, valueHtml, extraClass) {
    return `<div class="sp-row"><span class="sp-k">${label}</span><div class="sp-v${extraClass ? ' ' + extraClass : ''}">${valueHtml}</div></div>`;
}
// 會很長的值（適用通路 3 行、條件 2 行）：先收合，溢出才出現「展開」膠囊（setupSpotlightActItemsToggle 量）
function spClamp(textHtml, lines) {
    return `<div class="sp-clamp clamped" data-lines="${lines}">${textHtml}</div>` +
        `<button type="button" class="sp-more" aria-expanded="false" hidden><span class="sp-more-t">展開</span>${SP_CHEV_D}</button>`;
}

// 推薦活動 modal 最下面一行「新戶」連到這張卡的新戶活動單卡頁 /promos/<id>（2026-11-22 站長選 R4 樣式、R1 位置）。
// 只在：這張卡有進行中的新戶活動（過期的載入時已濾掉）、id 合法（＝單卡頁存在，規則同 cards-export.gs 的
// pmcCardPagePath_）、不是「已登入且持有這張卡」（持卡人不是新戶；訪客的勾選不算，2026-11-24）時出現。
// 文字規則同詳情頁申辦膠囊（setupCardDetailApply）：「{類型} NT$金額／回饋率」，首刷禮多選一加「N 選 1」。
// GA4：click 落入 js/quick-options-misc.js 的 button_click delegation，button_type = spotlight_promo
// （2026-11-23 起；data-card-name／data-merchant 跟其他按鈕帶同一組參數，GA4_各卡點擊 才分得出卡與通路）。
function buildSpotlightPromoLink(card, item) {
    if (!card || !/^[a-z0-9][a-z0-9-]*$/.test(card.id || '')) return '';
    if (hidesNewCustomerPromoFor(card.id)) return '';   // 只有登入的持卡人才藏（訪客的勾選不算，見 js/core-utils.js）
    const promos = getActiveCardholderPromos(card.id).filter(p => Array.isArray(p.promo_types) && p.promo_types[0]);
    if (!promos.length) return '';
    const promo = promos[0];
    const type = String(promo.promo_types[0]);
    let emphasis = '';
    if (promo.voucher_amount) emphasis = `NT$${Math.round(Number(promo.voucher_amount)).toLocaleString()}`;
    else if (promo.bonus_rate != null && promo.bonus_rate !== '') emphasis = formatBonusRate(promo.bonus_rate);
    else {
        const opts = String(promo.gift_content || '').split(/\n|[①②③④⑤⑥⑦⑧⑨]/).map(x => x.trim()).filter(Boolean);
        if (opts.length > 1) emphasis = `${opts.length} 選 1`;
    }
    // 第二行：「新戶活動」或「共 N 檔新戶活動」＋最快截止
    let sub = promos.length > 1 ? `共 ${promos.length} 檔新戶活動` : '新戶活動';
    const ends = promos.map(p => (p.period_end ? String(p.period_end).replace(/\//g, '-') : '')).filter(Boolean).sort();
    if (ends.length) {
        const parts = ends[0].split('-');
        if (parts[1] && parts[2]) sub += `・至 ${Number(parts[1])}/${Number(parts[2])}`;
    }
    // 外觀比照詳情頁手機申辦膠囊 .cd-fab（站長 2026-11-22）：白底黃框膠囊、黃色禮物圓圈、右邊黃色按鈕。
    // 整顆是一個連結；它不浮動，固定在 modal 內文最下面
    return `<a class="spotlight-promo-link" href="/promos/${escapeHtml(card.id)}" data-card-id="${escapeHtml(card.id)}" ` +
        `data-card-name="${escapeHtml(card.name || '')}" data-merchant="${escapeHtml((item && item.merchant) || '')}">` +
        `<span class="cd-gift" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8h14v-8M12 8v12M12 8c-1.5-4-6-3.5-5-1 .6 1.3 3 1 5 1Zm0 0c1.5-4 6-3.5 5-1-.6 1.3-3 1-5 1Z"/></svg></span>` +
        `<span class="spotlight-promo-text"><span class="spotlight-promo-main">${escapeHtml(type)}${emphasis ? ` <b>${escapeHtml(emphasis)}</b>` : ''}</span>` +
        `<span class="spotlight-promo-sub">${escapeHtml(sub)}</span></span>` +
        `<span class="cd-apply-btn spotlight-promo-btn">看活動</span></a>`;
}

function buildSpotlightModalBody(item, card) {
    const activities = card ? findSpotlightCardActivities(card, item.merchant) : [];

    // Highlights 編輯文字（含「壓倒性神卡！」等前綴）2026-11-24 起是 modal 標題（openSpotlightModal），內文不重複

    // Fallback to the editorial Highlights data when the card/activity can't be resolved.
    if (activities.length === 0) {
        const rate = (item.rate !== undefined && item.rate !== '') ? `${item.rate}%` : '';
        // 走到這裡代表沒對到真實活動，期限也就無從得知（_resolvedDeadline 為空）
        const deadline = item._resolvedDeadline || '';
        const daysLeft = getSpotlightDaysLeft(deadline);
        const daysBadge = (daysLeft !== null && daysLeft >= 0 && daysLeft <= 14)
            ? `<span class="spotlight-days-badge">剩 ${daysLeft} 天</span>` : '';
        return `<div class="spotlight-activity">` +
            (rate ? `<div class="sp-rate"><span class="sp-rate-num">${escapeHtml(rate)}</span><span class="sp-rate-lb">回饋</span></div>` : '') +
            (deadline ? spRow('活動期限', `${escapeHtml(deadline)} ${daysBadge}`) : '') +
            `</div>`;
    }

    // 分級卡：推薦活動是編輯挑的某個級別（如「用UP選方案刷」），不能一律拿第一個級別解析
    // ——玉山 Uni 卡支付寶曾因此顯示簡單選的 3%，卡片上寫的卻是 UP選的 4.5%。
    // 用 resolveSpotlightPick 選出的級別解析「所有」活動（同一張卡的其他活動也照同一個
    // 級別顯示才一致）；對不到才退回第一個級別。選中的活動排第一個，與小卡的數字對應。
    const pick = resolveSpotlightPick(item, card, activities);
    const levelNames = (card.hasLevels && card.levelSettings) ? Object.keys(card.levelSettings) : [];
    const levelName = pick ? pick.levelName : (levelNames[0] || null);
    const levelData = levelName ? (card.levelSettings[levelName] || null) : null;
    const ordered = pick ? [pick.group, ...activities.filter(g => g !== pick.group)] : activities;

    const blocks = ordered.map(group => {
        const parsedRate = parseCashbackRateSync(group.rate, levelData);
        // For stacking models (rate+basic+…) rate_N holds only the designated-channel
        // rate, so show the summed total (designated + basic + bonus) — same number the
        // search-result card shows. Non-stacking models return the parsed rate as-is.
        const rateNum = getDisplayRate(card, group, parsedRate, levelData);
        // 回饋率只在活動內容真的隨級別變動（含 placeholder）時才標級別名，免得固定費率的活動也掛上級別
        const levelTag = (levelName && /\{[^}]+\}/.test(`${group.rate}${group.cap}`))
            ? ` <span class="spotlight-rate-category">(${escapeHtml(levelName)})</span>` : '';
        // cap 留空的 stacking 槽顯示加碼層的實際上限（見 resolveDisplayCap）——
        // 與搜尋結果卡、詳情頁同一套推導，Spotlight 不自成一格
        const capNum = resolveDisplayCap(card, group, parseCashbackCap(group.cap, card, levelData), levelData);
        const capText = formatSpotlightCap(capNum);
        const period = group.period || ((group.periodStart && group.periodEnd) ? `${group.periodStart}~${group.periodEnd}` : '');
        const items = Array.isArray(group.items) ? group.items : [];
        // 回饋率列：比照卡片詳情頁 .cashback-rate（綠色回饋率＋黑字「回饋」）；
        // category 改為低調的灰字註記（不用藍膠囊，避免被誤認成可點按鈕）
        const categoryLabel = group.category
            ? ` <span class="spotlight-rate-category">${escapeHtml(getCategoryDisplayName(group.category))}</span>`
            : '';
        // 2026-11-24 改版（選項 C）：回饋率黑色大字（不加虛線底線——這裡沒有試算可點，虛線在網站上代表「可點」），
        // 下面一列一項：適用通路（3 行收合）、回饋上限、活動期間、條件（2 行收合）
        const rateLine = rateNum
            ? `<div class="sp-rate"><span class="sp-rate-num">${escapeHtml(rateNum + '%')}</span><span class="sp-rate-lb">回饋${levelTag}${categoryLabel}</span></div>`
            : (categoryLabel ? `<div class="sp-rate"><span class="sp-rate-lb">${categoryLabel}</span></div>` : '');
        return `<div class="spotlight-activity">${rateLine}` +
            (items.length ? spRow('適用通路', spClamp(items.map(escapeHtml).join('、'), 3), 'is-ch') : '') +
            spRow('回饋上限', capText) +
            (period ? spRow('活動期間', escapeHtml(period)) : '') +
            (group.conditions ? spRow('條件', spClamp(escapeHtml(group.conditions), 2)) : '') +
            `</div>`;
    }).join('');

    return blocks;
}

// 收合的值（適用通路 3 行、條件 2 行，-webkit-line-clamp）真的溢出才顯示「展開」膠囊；點擊切換展開／收起。
// 要在 modal 顯示後才量得到（openSpotlightModal 結尾呼叫）
function setupSpotlightActItemsToggle(container) {
    if (!container) return;
    container.querySelectorAll('.sp-clamp').forEach(values => {
        const toggle = values.nextElementSibling;
        if (!toggle || !toggle.classList.contains('sp-more')) return;
        if (values.scrollHeight - values.clientHeight > 2) {
            toggle.hidden = false;
            toggle.addEventListener('click', () => {
                const expanded = values.classList.toggle('expanded');
                values.classList.toggle('clamped', !expanded);
                toggle.setAttribute('aria-expanded', String(expanded));
                toggle.querySelector('.sp-more-t').textContent = expanded ? '收起' : '展開';
            });
        }
    });
}

function openSpotlightModal(index) {
    const item = spotlightItems[index];
    if (!item) return;
    const modal = document.getElementById('spotlight-modal');
    const titleEl = document.getElementById('spotlight-modal-title');
    const bodyEl = document.getElementById('spotlight-modal-body');
    if (!modal || !bodyEl) return;

    const card = ((cardsData && cardsData.cards) || []).find(c => c.id === item.card_id);

    // Modal 標題＝編輯寫的那句話（2026-11-24 改版；之前是卡名，卡名現在在下面的卡片列）。
    // 沒寫就退回「{通路} 刷 {卡名}」
    const cardName = getSpotlightCardName(item) || (card && card.name) || '';
    if (titleEl) {
        titleEl.textContent = item.description ||
            ((item.merchant && cardName) ? `${item.merchant} 刷 ${cardName}` : (cardName || item.merchant || '活動詳情'));
    }

    // 卡片列（卡圖＋卡名＋「看完整回饋與權益」）：index.html 的 #spotlight-modal-actions
    const actionsEl = document.getElementById('spotlight-modal-actions');
    if (actionsEl) actionsEl.innerHTML = buildSpotlightModalActions(item, card);

    bodyEl.innerHTML = buildSpotlightModalBody(item, card) + buildSpotlightPromoLink(card, item);

    // 「看完整回饋與權益」→ 開啟卡片詳情頁（疊在本 modal 之上），不跳轉網址；
    // Ctrl／Cmd／Shift／中鍵點擊照瀏覽器原本的行為（新分頁開深連結）
    const cardDetailBtn = (actionsEl || bodyEl).querySelector('.spotlight-carddetail-btn');
    if (cardDetailBtn) {
        cardDetailBtn.addEventListener('click', (e) => {
            if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            showCardDetail(cardDetailBtn.dataset.cardId);
        });
    }

    modal.style.display = 'flex';
    disableBodyScroll();

    // 適用通路收合/展開：需在 modal 顯示後量測行高才準
    setupSpotlightActItemsToggle(bodyEl);

    const modalContent = modal.querySelector('.modal-content');
    if (modalContent) modalContent.scrollTop = 0;

    const closeBtn = document.getElementById('spotlight-modal-close');
    if (closeBtn) closeBtn.onclick = closeSpotlightModal;
    modal.onclick = (e) => { if (e.target === modal) closeSpotlightModal(); };
}

function closeSpotlightModal() {
    const modal = document.getElementById('spotlight-modal');
    if (modal) modal.style.display = 'none';
    enableBodyScroll();
}

// Auto-fill the merchant search and run the comparison. If the merchant matches
// a quick-search option's displayName (e.g. 所有加油站), trigger that multi-keyword
// search; otherwise do a plain single-merchant search.
// ===== 計算鈕提醒（calc-nudge）=====
// 讓「計算回饋」閃一下，指出下一步在哪（動畫本身尊重 prefers-reduced-motion，見 styles.css）。
// 用在兩個地方：推薦活動「帶入查詢」之後；以及「條件已變更」——算過一次之後，商家、金額、
// 精準搜尋、新戶活動、快捷搜尋任一改了，畫面上的結果就是舊條件算的（站長 2026-10-08 定案：
// 一律按「計算」才更新、不自動重算，所以用閃一下提醒）。
function nudgeCalculateBtn() {
    const calcBtn = document.getElementById('calculate-btn');
    if (!calcBtn || calcBtn.disabled) return;
    calcBtn.classList.remove('calc-nudge');
    void calcBtn.offsetWidth; // 重新觸發動畫（連續修改時從頭再閃）
    calcBtn.classList.add('calc-nudge');
    clearTimeout(nudgeCalculateBtn._timer);
    nudgeCalculateBtn._timer = setTimeout(() => calcBtn.classList.remove('calc-nudge'), 1600);
}

// 上一次計算時的條件快照；null＝還沒算過（還沒有結果，不需要提醒）。
// 精準搜尋只在非快捷搜尋時影響結果（見 isTypingHelperQuickOption 的說明），快捷搜尋時不列入；
// 金額空白＝預設 1000，兩者視為相同
let lastCalcConditions = null;
function currentCalcConditions() {
    const merchantEl = document.getElementById('merchant-input');
    const amountEl = document.getElementById('amount-input');
    return JSON.stringify([
        merchantEl ? merchantEl.value.trim().toLowerCase() : '',
        amountEl ? (amountEl.value.trim() || '1000') : '1000',
        getAmountMode(),   // 單筆／累計（js/core-utils.js）：換模式結果會變，要提醒重算
        currentQuickSearchOption ? null : isExactSearchEnabled(),
        typeof showCardholderPromos !== 'undefined' ? showCardholderPromos : false
    ]);
}
// calculateCashback() 開頭呼叫：記下這次用的條件，並停掉進行中的提醒（已經在算了）
function rememberCalcConditions() {
    lastCalcConditions = currentCalcConditions();
    const calcBtn = document.getElementById('calculate-btn');
    if (calcBtn) calcBtn.classList.remove('calc-nudge');
    onboardTourOnCalc();   // 首次引導：算過一次就不再出現；導覽停在「按計算」那一步時接著講結果
}
// 各條件的變更處呼叫：算過、而且條件跟上次不同才閃；改回跟上次一樣就停（逐字打回原商家時，
// 打到一半的字會先觸發閃動，打完那一下要收掉）
function nudgeIfCalcConditionsChanged() {
    if (lastCalcConditions === null) return;
    if (currentCalcConditions() === lastCalcConditions) {
        const calcBtn = document.getElementById('calculate-btn');
        if (calcBtn) calcBtn.classList.remove('calc-nudge');
        return;
    }
    nudgeCalculateBtn();
}

function compareSpotlightMerchant(merchant, opts) {
    if (!merchant) return;
    opts = opts || {};
    const merchantInputEl = document.getElementById('merchant-input');
    const amountInput = document.getElementById('amount-input');

    const options = (cardsData && cardsData.quickSearchOptions) ? cardsData.quickSearchOptions : [];
    const normalized = merchant.trim().toLowerCase();
    const matchedOption = options.find(o => o.displayName && o.displayName.trim().toLowerCase() === normalized);

    if (matchedOption) {
        // handleQuickSearch 只填入關鍵詞（不自動計算）；其結尾的 validateInputs()
        // 已依「商家非空」啟用計算鈕
        handleQuickSearch(matchedOption);
    } else if (merchantInputEl) {
        merchantInputEl.value = merchant;
        handleMerchantInput();
    }
    if (amountInput && !amountInput.value) amountInput.value = '1000';

    // fillOnly（推薦活動的「帶入查詢」鈕）：只帶入條件、捲回搜尋框，計算交給使用者。
    // 直接算完再把人丟到結果頁，使用者不知道自己按了什麼、也不知道條件是什麼，
    // 反而更難操作（2026-09-03 站長依 GA4 使用情況決定改成兩段式）。
    if (opts.fillOnly) {
        const box = document.querySelector('.merchant-search-box') || merchantInputEl;
        if (box) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
        // 不 focus 輸入框：手機上會彈出鍵盤蓋住「計算回饋」。改成讓計算鈕閃一下，
        // 指出下一步在哪（動畫本身尊重 prefers-reduced-motion，見 styles.css）。
        nudgeCalculateBtn();
        return;
    }

    // 其餘呼叫端（商家落地頁 ?merchant= 深連結）維持「開頁就算好」
    const calcBtn = document.getElementById('calculate-btn');
    if (calcBtn && !calcBtn.disabled) calcBtn.click();

    // 商家落地頁（noScroll）不自動捲到結果，讓頂部標題區塊與搜尋框先入眼。
    if (opts.noScroll) return;
    setTimeout(() => {
        const results = document.getElementById('results-section');
        const target = (results && results.style.display !== 'none') ? results : merchantInputEl;
        if (target) target.scrollIntoView({ behavior: 'smooth', block: results === target ? 'start' : 'center' });
    }, 200);
}

// ============ 首次引導（2026-11-16，分流測試 B 組；設計見 docs/project/ui-refresh-diagnosis.md 5.5、5.6）============
// 背景暗化、一次只打亮一樣東西的逐步導覽。第一版是在搜尋框上方加一塊說明＋範例鈕，站長看完否決
// （畫面更亂、點範例直接跳到結果不知道發生什麼事），所以改成帶著用戶把「選商家 → 按計算 → 看結果」親手走一遍。
// 要不要跑由 index.html <head> 的首屏路由 script 決定（html.pmc-onboard）；樣式在 styles.css「首次引導」。
// 分流測試 2026-12-23 已定案（PMC_AB_TOOL_SHARE = 1），步驟與文案可以改；改了之後看 GA onboard_dismiss 的 onboard_step 比前後流失。
//  - 第 2 步用戶按的是真的「計算回饋」鈕；那一次 calculate_cashback 的 surface 是 onboard_example
//    （getAnalyticsSurface 讀 window.pmcOnboardCalc），看分流結果時要排除，不然 B 組的試算率是被導覽墊高的。
//  - 算過任何一次、按「跳過」、或走完，都記 pmc_onboard_done：下次來不再出現。
const ONBOARD_EXAMPLES = ['蝦皮', '中華航空', 'Apple Pay'];
const ONBOARD_STEPS = [
    {
        id: 'pick',
        target: () => document.querySelector('.merchant-search-box'),
        // 2027-01-01 站長要求：不打亮輸入框（打亮時有人以為要在框裡打字，但這步框裡點不到），
        // 說明框仍照輸入框的位置擺在它下面；範例鈕閃動吸引點擊（styles.css .tour-example）。
        // 點了範例之後才打亮輸入框（pickOnboardExample 設 tour.revealHole），讓用戶看得到字被自動打進去（站長 2027-01-01 要求）
        noHole: true,
        title: '輸入想查詢的商家',
        // 換行靠 .tour-text 的 white-space: pre-line（2026-12-31 站長改文案）
        text: '想知道刷哪張卡回饋最高？\n點選一個商家或行動支付試看看 ↓',
        examples: true
    },
    {
        id: 'calc',
        target: () => document.getElementById('calculate-btn'),
        interactive: true,   // 這一步要用戶親手按打亮的按鈕
        // 2027-01-01 站長要求：洞的白框閃動＋說明框和按鈕之間加箭頭（有人沒看到要按計算鈕，去按了「上一步」）；
        // 這步沒有「下一步」，「上一步」改成跟「跳過」並排的灰色小字（showOnboardStep），不要在右下角搶眼
        pulse: true,
        arrow: true,
        title: '按「計算回饋」',
        text: '消費金額預設輸入 NT$1,000，將用來試算回饋金額。'   // 2026-12-31 站長改文案
    },
    {
        id: 'result',
        target: () => document.querySelector('#results-container > .card-result'),
        title: '回饋最高的卡排在最前面',
        text: '依照試算的回饋金額排列，越往下滑回饋金額越低。',
        next: '下一步'
    },
    {
        // 2026-12-23 加（分流測試結束後才能動導覽，見 ui-refresh-diagnosis.md 待辦）：回饋率數字本身是按鈕（ui-display.md 1q）。
        // 2026-12-31 站長要求「展示點開的樣子」：進這步時替用戶打開試算抽屜（showCalcBreakdown），打亮整張卡（回饋率＋抽屜），
        // 離開這步（下一步／上一步／跳過）時收起來。抽屜是卡片內的區塊，不是浮層，不會跟暗化層打架。
        // 結果卡都沒有可點的回饋率時這步自動跳過
        id: 'rate',
        target: () => {
            const btn = document.querySelector('#results-container > .card-result .rate-num.calc-breakdown-btn');
            return btn ? btn.closest('.card-result') : null;
        },
        onEnter: (el) => {
            const btn = el.querySelector('.rate-num.calc-breakdown-btn');
            if (btn && !btn.classList.contains('active') && typeof showCalcBreakdown === 'function') showCalcBreakdown(btn, el);
        },
        onLeave: () => { if (typeof closeOpenBreakdown === 'function') closeOpenBreakdown(); },
        // 手機上整張卡＋抽屜常比視窗高，說明框找不到卡外的位置就會貼在視窗底部、蓋住展開的試算（站長 2027-01-01 回報）。
        // keepVisible：說明框找位置時避開這些（第一個最優先）；scrollTo：自己捲，讓回饋率到抽屜底這一段盡量都在畫面裡
        keepVisible: (el) => [el.querySelector('.calc-breakdown-popup'), el.querySelector('.rate-num.calc-breakdown-btn')],
        scrollTo: (el) => {
            const popup = el.querySelector('.calc-breakdown-popup');
            const btn = el.querySelector('.rate-num.calc-breakdown-btn');
            if (!popup || !btn) return false;
            const top = btn.getBoundingClientRect().top, bottom = popup.getBoundingClientRect().bottom;
            const vh = window.innerHeight, span = bottom - top;
            // 放得下就讓這一段置中（上下留給說明框）；放不下就讓抽屜底貼齊視窗底，抽屜一定看得到
            const want = span <= vh - 90 ? Math.max(70, (vh - span) / 2) : vh - 12 - span;
            window.scrollTo({ top: window.scrollY + top - want, behavior: 'smooth' });
            return true;
        },
        title: '點回饋率，看怎麼算出來的',
        text: '回饋率下面有虛線的都可以點。點開就像這樣，列出每一層回饋的適用金額、上限和回饋金額。',
        next: '下一步'
    },
    {
        id: 'cards',
        // 桌機側欄常駐 → 打亮選卡區；手機／平板側欄收在抽屜裡 → 打亮漢堡鈕
        target: () => {
            const chips = document.getElementById('supported-cards');
            const sidebar = document.getElementById('sidebar');
            if (chips && chips.offsetParent && sidebar && getComputedStyle(sidebar).position !== 'fixed') return chips;
            const toggle = document.getElementById('sidebar-toggle-btn');
            return toggle && toggle.offsetParent ? toggle : null;
        },
        title: '只比較你有的卡',
        text: (tour, el) => el && el.id === 'sidebar-toggle-btn'
            ? '目前正在比較站內的所有信用卡。點擊左上角的選單，可以篩選你持有的卡片，只看到與你相關的結果。'
            // 桌機沒有左上角選單（側欄常駐），同一句話改指打亮的選卡區
            : '目前正在比較站內的所有信用卡。在這裡可以篩選你持有的卡片，只看到與你相關的結果。',
        next: '開始使用'
    }
];
let onboardTour = null;   // 導覽進行中才有值：{ index, example, dim, hole, block, arrow, panel, target, raf, lastBox }

function logOnboardEvent(name, params) {
    if (window.logEvent && window.firebaseAnalytics) window.logEvent(window.firebaseAnalytics, name, params || {});
}
function markOnboardDone() {
    if (!document.documentElement.classList.contains('pmc-onboard')) return;
    try {
        localStorage.setItem('pmc_onboard_done', '1');
    } catch (e) {
        // 存不了就只是下次還會再看到一次導覽
    }
}
// 等工具畫面真的出來（卡片資料載完、開場 loader 收掉）才開始；等太久就放棄，把收起來的快捷選項還回去
function startOnboardTourWhenReady() {
    if (!document.documentElement.classList.contains('pmc-onboard')) return;
    let waited = 0;
    const timer = setInterval(() => {
        waited += 200;
        const section = document.querySelector('.input-section');
        const loader = document.getElementById('pmc-boot-loader');
        const ready = cardsData && section && section.offsetParent &&
            (!loader || getComputedStyle(loader).display === 'none' || getComputedStyle(loader).visibility === 'hidden' || getComputedStyle(loader).opacity === '0');
        if (ready) {
            clearInterval(timer);
            beginOnboardTour();
        } else if (waited >= 15000) {
            clearInterval(timer);
            document.documentElement.classList.remove('pmc-onboard');
        }
    }, 200);
}
function beginOnboardTour() {
    if (onboardTour) return;
    const dim = document.createElement('div');
    dim.className = 'tour-dim';
    const hole = document.createElement('div');
    hole.className = 'tour-hole';
    const block = document.createElement('div');
    block.className = 'tour-block';
    // 說明框指向目標的箭頭（有 arrow 的步驟才顯示；方向由 positionOnboardTour 依說明框在上或下決定）
    const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    arrow.setAttribute('class', 'tour-arrow');
    arrow.setAttribute('viewBox', '0 0 30 34');
    arrow.setAttribute('aria-hidden', 'true');
    const arrowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    arrowPath.setAttribute('d', 'M15 31V4M5 13l10-10 10 10');
    arrow.appendChild(arrowPath);
    const panel = document.createElement('div');
    panel.className = 'tour-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '使用說明');
    document.body.append(dim, hole, block, arrow, panel);
    onboardTour = { index: -1, example: '', dim, hole, block, arrow, panel, target: null, raf: 0, lastBox: '' };
    document.addEventListener('keydown', onboardTourKeydown);
    logOnboardEvent('onboard_start');
    showOnboardStep(0);
    requestAnimationFrame(() => dim.classList.add('on'));
    const follow = () => {
        if (!onboardTour) return;
        positionOnboardTour();
        onboardTour.raf = requestAnimationFrame(follow);
    };
    onboardTour.raf = requestAnimationFrame(follow);
}
function setOnboardGearHint(on) {
    const gear = document.getElementById('manage-cards-btn');
    if (gear) gear.classList.toggle('tour-gear-hint', !!on);
}
function onboardTourKeydown(e) {
    if (e.key === 'Escape') endOnboardTour('skip');
}
function showOnboardStep(index, dir) {
    const tour = onboardTour;
    if (!tour) return;
    dir = dir === -1 ? -1 : 1;
    // 找不到目標的步驟直接跳過（例如某個寬度下沒有漢堡鈕也沒有常駐側欄）；往回走時同樣往回跳
    while (index >= 0 && index < ONBOARD_STEPS.length && !ONBOARD_STEPS[index].target()) index += dir;
    if (index < 0) return;
    // 離開上一步：有 onLeave 的步驟（第 4 步收起試算抽屜）在這裡收尾
    const prevStep = tour.index >= 0 ? ONBOARD_STEPS[tour.index] : null;
    if (prevStep && prevStep.onLeave && tour.index !== index) prevStep.onLeave();
    if (index >= ONBOARD_STEPS.length) { endOnboardTour('complete'); return; }
    if (index === 0) tour.example = '';   // 回到第 1 步：範例可以重選
    const step = ONBOARD_STEPS[index];
    const el = step.target();
    tour.index = index;
    tour.target = el;
    tour.lastBox = '';
    window.pmcOnboardCalc = step.id === 'calc';
    // 第 4 步打亮的是側欄選卡區時（桌機），齒輪鈕跟著閃深藍，提示「篩選持有的卡」要按它（2026-12-23 站長要求）
    setOnboardGearHint(step.id === 'cards' && el && el.id === 'supported-cards');
    if (step.onEnter) step.onEnter(el);
    tour.hole.classList.toggle('pulse', !!step.pulse);
    tour.revealHole = false;
    tour.hole.style.visibility = step.noHole ? 'hidden' : '';
    tour.arrow.classList.remove('on', 'down');

    // 說明框內容一律用 createElement／textContent 組（沒有 innerHTML）
    const panel = tour.panel;
    panel.classList.remove('on');
    panel.textContent = '';
    const stepLabel = document.createElement('p');
    stepLabel.className = 'tour-step';
    stepLabel.textContent = `${index + 1} / ${ONBOARD_STEPS.length}`;
    const title = document.createElement('h2');
    title.className = 'tour-title';
    title.textContent = step.title;
    const text = document.createElement('p');
    text.className = 'tour-text';
    text.textContent = typeof step.text === 'function' ? step.text(tour, el) : step.text;
    panel.append(stepLabel, title, text);
    if (step.examples) {
        const list = document.createElement('div');
        list.className = 'tour-examples';
        ONBOARD_EXAMPLES.forEach(term => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'tour-example';
            btn.textContent = term;
            btn.addEventListener('click', () => pickOnboardExample(term));
            list.appendChild(btn);
        });
        panel.appendChild(list);
    }
    const foot = document.createElement('div');
    foot.className = 'tour-foot';
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'tour-skip';
    skip.textContent = index === ONBOARD_STEPS.length - 1 ? '關閉' : '跳過';
    skip.addEventListener('click', () => endOnboardTour('skip'));
    foot.appendChild(skip);
    // 第 1 步原本有「看完整介紹 ↗」（開 /landing）——2026-12-31 站長拿掉（GA 事件 onboard_intro_click 也一起停）
    if (index > 0) {
        const back = document.createElement('button');
        back.type = 'button';
        // 沒有「下一步」的步驟（第 2 步）：「上一步」是灰色小字、緊跟在「跳過」旁邊（2027-01-01 站長要求）
        back.className = step.next ? 'tour-back' : 'tour-back tour-back-quiet';
        back.textContent = '上一步';
        back.addEventListener('click', () => showOnboardStep(index - 1, -1));
        foot.appendChild(back);
    }
    if (step.next) {
        const next = document.createElement('button');
        next.type = 'button';
        next.className = 'tour-next';
        next.textContent = step.next;
        next.addEventListener('click', () => showOnboardStep(index + 1));
        foot.appendChild(next);
    }
    panel.appendChild(foot);

    // 目標不在畫面裡就先捲過去（第 3 步的結果卡、第 4 步回到頁首）
    const r = el.getBoundingClientRect();
    if (step.scrollTo && step.scrollTo(el)) {
        // 這一步自己捲過了
    } else if (r.top < 70 || r.bottom > window.innerHeight - 20) {
        el.scrollIntoView({ behavior: 'smooth', block: r.height > window.innerHeight * 0.6 ? 'start' : 'center' });
    }
    requestAnimationFrame(() => {
        if (!onboardTour) return;
        tour.hole.classList.add('on');
        panel.classList.add('on');
    });
}
// 暗化層的形狀：整片（比視窗四邊各多出 ONBOARD_DIM_BLEED）挖掉一個圓角矩形。
// 外框順時針、洞逆時針，預設的 nonzero 規則就會挖空，不必用 evenodd 參數（舊版 Safari 不一定認）。
// 座標要加上 BLEED，因為暗化層的左上角在視窗外（styles.css .tour-dim 的 inset 要跟這個數字一致）。
const ONBOARD_DIM_BLEED = 400;
function onboardDimPath(x, y, w, h) {
    const B = ONBOARD_DIM_BLEED;
    const W = window.innerWidth + B * 2, H = window.innerHeight + B * 2;
    let d = `M0 0H${W}V${H}H0Z`;
    if (w > 0 && h > 0) {
        const r = Math.min(14, w / 2, h / 2);
        const x0 = x + B, y0 = y + B, x1 = x0 + w, y1 = y0 + h;
        d += `M${x0} ${y0 + r}V${y1 - r}A${r} ${r} 0 0 0 ${x0 + r} ${y1}H${x1 - r}A${r} ${r} 0 0 0 ${x1} ${y1 - r}` +
             `V${y0 + r}A${r} ${r} 0 0 0 ${x1 - r} ${y0}H${x0 + r}A${r} ${r} 0 0 0 ${x0} ${y0 + r}Z`;
    }
    return `path("${d}")`;
}
// 每個畫格跟著目標的位置走（捲動、縮放、結果載入造成的位移都不用另外處理）；位置沒變就不動 DOM
function positionOnboardTour() {
    const tour = onboardTour;
    if (!tour || !tour.target) return;
    const step = ONBOARD_STEPS[tour.index];
    const vw = window.innerWidth, vh = window.innerHeight;
    const r = tour.target.getBoundingClientRect();
    const pad = 6;
    // 洞不超出視窗（側欄選卡區可能比視窗高）
    const top = Math.max(8, r.top - pad), left = Math.max(8, r.left - pad);
    const right = Math.min(vw - 8, r.right + pad), bottom = Math.min(vh - 8, r.bottom + pad);
    const pw = tour.panel.offsetWidth, ph = tour.panel.offsetHeight;
    const key = [top, left, right, bottom, pw, ph, vw, vh].map(Math.round).join(',');
    if (key === tour.lastBox) return;
    tour.lastBox = key;

    const w = Math.max(0, right - left), h = Math.max(0, bottom - top);
    Object.assign(tour.hole.style, { top: top + 'px', left: left + 'px', width: w + 'px', height: h + 'px' });
    // noHole 的步驟整片暗化（不挖洞），但說明框照樣用目標的位置來擺；第 1 步點了範例後 revealHole 才挖洞
    tour.dim.style.clipPath = (step.noHole && !tour.revealHole) ? onboardDimPath(0, 0, 0, 0) : onboardDimPath(left, top, w, h);
    // 要親手按的步驟：拿掉擋在洞上面的那一層（洞以外仍被暗化層擋住）
    tour.block.style.display = step.interactive ? 'none' : '';

    // 說明框：依序試下方、上方、右側、左側，都放不下就貼在視窗底部
    const gap = step.arrow ? 46 : 14;   // 有箭頭的步驟多留空間放箭頭（箭頭高 30）
    const clampX = (x) => Math.min(Math.max(12, x), vw - pw - 12);
    const clampY = (y) => Math.min(Math.max(12, y), vh - ph - 12);
    const alignX = w > pw ? left : left + w / 2 - pw / 2;
    // 又高又窄的目標（桌機側欄的選卡區）先試右側：放下方會壓到旁邊不相干的內容
    const tall = h > vh * 0.5 && right + gap + pw <= vw - 12;
    let px, py;
    if (tall) { px = right + gap; py = clampY(top); }
    else if (bottom + gap + ph <= vh - 12) { px = clampX(alignX); py = bottom + gap; }
    else if (top - gap - ph >= 12) { px = clampX(alignX); py = top - gap - ph; }
    else if (right + gap + pw <= vw - 12) { px = right + gap; py = clampY(top); }
    else if (left - gap - pw >= 12) { px = left - gap - pw; py = clampY(top); }
    else if (step.keepVisible) {
        // 目標太大、卡外放不下：在目標上面找一個不蓋住 keepVisible 的高度（第 4 步＝試算抽屜、回饋率）
        const rects = step.keepVisible(tour.target).filter(Boolean)
            .map(e => e.getBoundingClientRect()).filter(b => b.height > 0);
        const fits = (y) => y >= 12 && y + ph <= vh - 12;
        const clear = (y, list) => list.every(b => y + ph <= b.top - 4 || y >= b.bottom + 4);
        const cands = [];
        rects.forEach(b => cands.push(b.bottom + gap, b.top - gap - ph));
        cands.push(12, vh - ph - 12);
        let pick = cands.find(y => fits(y) && clear(y, rects));
        if (pick === undefined) pick = cands.find(y => fits(y) && clear(y, rects.slice(0, 1)));   // 至少不蓋抽屜
        px = clampX(vw / 2 - pw / 2);
        py = pick === undefined ? vh - ph - 12 : pick;
    }
    else { px = clampX(vw / 2 - pw / 2); py = vh - ph - 12; }
    tour.panel.style.left = px + 'px';
    tour.panel.style.top = py + 'px';

    // 箭頭：說明框在目標下方 → 朝上；在上方 → 朝下；放在側邊或貼底時不顯示
    const arrow = tour.arrow;
    const below = py >= bottom + gap - 1, above = py + ph <= top - gap + 1;
    const sideways = px >= right + gap - 1 || px + pw <= left - gap + 1;
    if (step.arrow && !sideways && (below || above)) {
        const ax = Math.min(Math.max(left + w / 2, px + 24), px + pw - 24) - 15;
        arrow.style.left = ax + 'px';
        arrow.style.top = (below ? bottom + 8 : top - 8 - 34) + 'px';
        arrow.classList.toggle('down', above);
        arrow.classList.add('on');
    } else {
        arrow.classList.remove('on');
    }
}
// 第 1 步選了範例：把字一個一個打進搜尋框（讓人看得出「是這裡被填了」），再走站上原本的帶入流程
function pickOnboardExample(term) {
    const tour = onboardTour;
    if (!tour || tour.example) return;
    tour.example = term;
    tour.panel.querySelectorAll('.tour-example').forEach(b => { b.disabled = true; });
    // 打亮輸入框，讓用戶看到字被打進去（第 1 步平常不打亮，見 ONBOARD_STEPS 的 noHole）
    tour.revealHole = true;
    tour.hole.style.visibility = '';
    tour.lastBox = '';
    logOnboardEvent('onboard_example_click', { example: term });
    const input = document.getElementById('merchant-input');
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finish = () => {
        if (!onboardTour) return;
        compareSpotlightMerchant(term, { fillOnly: true });   // 只帶入、不計算；計算留給第 2 步讓用戶自己按
        if (input) input.blur();                             // 手機不要彈鍵盤
        setTimeout(() => showOnboardStep(1), reduceMotion ? 0 : 450);
    };
    if (!input || reduceMotion) { finish(); return; }
    const chars = Array.from(term);
    let i = 0;
    const typer = setInterval(() => {
        if (!onboardTour) { clearInterval(typer); return; }
        i++;
        input.value = chars.slice(0, i).join('');
        if (i >= chars.length) { clearInterval(typer); finish(); }
    }, Math.max(40, Math.round(480 / chars.length)));
}
// calculateCashback() 一開始會呼叫（經 rememberCalcConditions）：導覽停在第 2 步時，等結果卡出來再進第 3 步
function onboardTourOnCalc() {
    markOnboardDone();   // 算過一次，下次來就不再出現
    const tour = onboardTour;
    if (!tour || ONBOARD_STEPS[tour.index].id !== 'calc') return;
    tour.target = null;                 // 計算期間先全暗
    tour.hole.classList.remove('on');
    tour.arrow.classList.remove('on');
    tour.panel.classList.remove('on');
    tour.dim.style.clipPath = onboardDimPath(0, 0, 0, 0);
    tour.block.style.display = '';
    // 舊的結果卡會被整批換掉，所以等「這次計算」的卡：先記下現在的第一張，換成別的節點才算數
    const before = document.querySelector('#results-container > .card-result');
    let waited = 0;
    const timer = setInterval(() => {
        waited += 100;
        if (!onboardTour) { clearInterval(timer); return; }
        const card = document.querySelector('#results-container > .card-result');
        if (card && card !== before && card.offsetParent) {
            clearInterval(timer);
            // 站上自己會把結果區捲到畫面上方，等它捲完再打亮
            setTimeout(() => showOnboardStep(tour.index + 1), 500);
        } else if (waited >= 8000) {
            clearInterval(timer);
            endOnboardTour('complete');   // 沒有結果卡可以講解：安靜收掉
        }
    }, 100);
}
function endOnboardTour(reason) {
    const tour = onboardTour;
    if (!tour) return;
    logOnboardEvent(reason === 'skip' ? 'onboard_dismiss' : 'onboard_complete', { onboard_step: ONBOARD_STEPS[Math.max(0, tour.index)].id });
    const curStep = tour.index >= 0 ? ONBOARD_STEPS[tour.index] : null;
    if (curStep && curStep.onLeave) curStep.onLeave();
    cancelAnimationFrame(tour.raf);
    document.removeEventListener('keydown', onboardTourKeydown);
    tour.dim.remove();
    tour.hole.remove();
    tour.block.remove();
    tour.arrow.remove();
    tour.panel.remove();
    onboardTour = null;
    window.pmcOnboardCalc = false;
    setOnboardGearHint(false);
    markOnboardDone();
    // 導覽期間藏起來的 Search Hint（範例商家帶出來的）直接清掉，不要在導覽結束那一刻突然冒出來
    if (typeof clearSearchHints === 'function') clearSearchHints();
    document.documentElement.classList.remove('pmc-onboard');
}
// 重看網站使用導覽（2026-12-23）：側欄按鈕手動重跑同一套首次引導，誰都可以按（不限分組、商家頁也可以）。
// 先收掉手機側欄抽屜、切回查詢回饋畫面，再加上 html.pmc-onboard 交給 startOnboardTourWhenReady() 照常跑。
// 這次按「計算回饋」的 surface 一樣是 onboard_example；結束時 markOnboardDone() 照常記，不影響之後的自動判斷。
function replayOnboardTour() {
    if (onboardTour) return;
    if (typeof window.closeSidebarDrawer === 'function') window.closeSidebarDrawer();
    if (typeof closeMappingsPage === 'function') closeMappingsPage();
    document.documentElement.classList.add('pmc-onboard');
    logOnboardEvent('onboard_replay');
    startOnboardTourWhenReady();
}
function bindOnboardReplayButton() {
    // 手機側選單的卡片（#replay-onboard-btn）；人像下拉的「重看使用導覽」由 auth-user-data.js menuActions 綁
    document.querySelectorAll('[data-onboard-replay]').forEach(btn => btn.addEventListener('click', replayOnboardTour));
}
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startOnboardTourWhenReady);
    document.addEventListener('DOMContentLoaded', bindOnboardReplayButton);
} else {
    startOnboardTourWhenReady();
    bindOnboardReplayButton();
}

// Show error message to user
function showErrorMessage(message) {
    const container = document.querySelector('.container');
    if (container) {
        const errorDiv = document.createElement('div');
        errorDiv.style.cssText = `
            background: #fee2e2;
            border: 1px solid #fca5a5;
            color: #dc2626;
            padding: 16px;
            margin: 16px;
            border-radius: 8px;
            text-align: center;
            font-weight: 500;
        `;
        errorDiv.textContent = `⚠️ ${message}`;
        container.insertBefore(errorDiv, container.firstChild);
    }
}

let currentMatchedItem = null;
let currentQuickSearchOption = null; // Store current quick search option for parking benefits

// DOM elements
const merchantInput = document.getElementById('merchant-input');
const amountInput = document.getElementById('amount-input');
const calculateBtn = document.getElementById('calculate-btn');
const resultsSection = document.getElementById('results-section');
const resultsContainer = document.getElementById('results-container');
const couponResultsSection = document.getElementById('coupon-results-section');
const couponResultsContainer = document.getElementById('coupon-results-container');
const matchedItemDiv = document.getElementById('matched-item');

// ==========================================
// Announcement Bar System
// ==========================================

let announcements = [];
let currentAnnouncementIndex = 0;
let announcementInterval = null;
let isAnnouncementPaused = false;

// Initialize announcements from cardsData
function initializeAnnouncements() {
    if (cardsData && cardsData.announcements && cardsData.announcements.length > 0) {
        announcements = cardsData.announcements.slice(0, 5); // 限制最多 5 則
        setupAnnouncementBar();
        startAnnouncementRotation();
    }
}

// Setup announcement bar UI and event listeners
function setupAnnouncementBar() {
    const announcementBar = document.getElementById('announcement-bar');
    const announcementText = document.getElementById('announcement-text');
    const prevBtn = document.getElementById('announcement-prev');
    const nextBtn = document.getElementById('announcement-next');
    const closeBtn = document.getElementById('announcement-close');

    if (!announcementBar || !announcementText) return;

    // Show announcement bar
    announcementBar.style.display = 'block';

    // Display first announcement
    displayAnnouncement(0);

    // Event listeners
    if (prevBtn) {
        prevBtn.addEventListener('click', () => {
            showPreviousAnnouncement();
        });
    }

    if (nextBtn) {
        nextBtn.addEventListener('click', () => {
            showNextAnnouncement();
        });
    }

    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            closeAnnouncementBar();
        });
    }

    // Pause on hover, resume on mouse leave
    announcementBar.addEventListener('mouseenter', () => {
        pauseAnnouncementRotation();
    });

    announcementBar.addEventListener('mouseleave', () => {
        resumeAnnouncementRotation();
    });

    // 手機版（方案 B）：圓點指示＋左右滑動換則。桌機以 CSS 隱藏圓點、保留箭頭。
    buildAnnouncementDots();

    // 滑動手勢：水平位移 >40px 且大於垂直位移才算滑動（避免吃掉頁面捲動與點擊）。
    // passive:true——不呼叫 preventDefault，捲動效能不受影響；真的滑動時瀏覽器
    // 自己就不會觸發 click，開公告 modal 的點擊行為不衝突。
    let touchStartX = 0;
    let touchStartY = 0;
    announcementBar.addEventListener('touchstart', (e) => {
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
    }, { passive: true });
    announcementBar.addEventListener('touchend', (e) => {
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
            if (dx < 0) showNextAnnouncement();
            else showPreviousAnnouncement();
        }
    }, { passive: true });

    // Click on text or date badge to show modal
    announcementText.addEventListener('click', (e) => {
        e.preventDefault();
        showAnnouncementModal(currentAnnouncementIndex);
    });

    const announcementDate = document.getElementById('announcement-date');
    if (announcementDate) {
        announcementDate.addEventListener('click', () => {
            showAnnouncementModal(currentAnnouncementIndex);
        });
    }
}

// Show announcement modal with full content
function showAnnouncementModal(index) {
    const announcement = announcements[index];
    if (!announcement) return;

    const modal = document.getElementById('announcement-modal');
    const modalBody = document.getElementById('announcement-modal-body');
    const modalLink = document.getElementById('announcement-modal-link');
    const modalCloseX = document.getElementById('announcement-modal-close');

    if (!modal || !modalBody) return;

    // Get fullText and display with HTML support.
    // ⚠️ 這裡是「刻意」允許 HTML 的：fullText 來自 Google Sheets 的公告工作表，
    // 屬於管理者（你本人）控制的內容，可以放 <b>、<a> 等排版。
    // 千萬不要把任何「使用者輸入」餵進這個欄位。
    const fullText = announcement.fullText || announcement.text;

    // Clear and update modal content
    modalBody.innerHTML = '';
    modalBody.style.color = '#374151';
    modalBody.style.fontSize = '0.95rem';
    modalBody.innerHTML = fullText;
    // 站外連結一律開新分頁（全站連結規則 2026-11-29；↗ 由 CSS 補）。fullText 是 Sheets 寫的 HTML，只補屬性不動內容
    modalBody.querySelectorAll('a[href^="http"]').forEach(a => {
        if (/(^|\.)pickmycard\.app$/.test(a.hostname)) return;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
    });

    // Show/hide link button（僅接受 http/https 連結）
    const safeLink = sanitizeUrl(announcement.link);
    if (safeLink) {
        modalLink.href = safeLink;
        modalLink.style.display = 'inline-block';
    } else {
        modalLink.style.display = 'none';
    }

    // Show modal
    modal.style.display = 'flex';

    // Close handlers
    const closeModal = () => {
        modal.style.display = 'none';
    };

    if (modalCloseX) modalCloseX.onclick = closeModal;
    modal.onclick = (e) => {
        if (e.target === modal) closeModal();
    };
}

// 手機版圓點指示：一則一顆，點擊可直接跳到該則（點擊區用 padding 撐到 ~20px）
function buildAnnouncementDots() {
    const dots = document.getElementById('announcement-dots');
    if (!dots) return;
    dots.innerHTML = '';
    if (announcements.length <= 1) return;
    announcements.forEach((_, i) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'announcement-dot';
        dot.setAttribute('aria-label', `第 ${i + 1} 則公告`);
        dot.addEventListener('click', () => displayAnnouncement(i));
        dots.appendChild(dot);
    });
    updateAnnouncementDots(0);
}

function updateAnnouncementDots(index) {
    const dots = document.getElementById('announcement-dots');
    if (!dots) return;
    Array.from(dots.children).forEach((d, i) => d.classList.toggle('active', i === index));
}

// Display announcement by index
// ⚠️ announcement-text 只能用 textContent 放純文字，不能塞任何行內元素（含日期）：
//    iOS Safari 對「line-clamp 元素內含 inline-block ＋ opacity 淡入淡出」會停止重繪
//    文字圖層，畫面卡在上一則變疊字亂碼。日期放在獨立的 #announcement-date badge。
function displayAnnouncement(index) {
    const announcementText = document.getElementById('announcement-text');
    const announcementDate = document.getElementById('announcement-date');
    const announcementIndicator = document.getElementById('announcement-indicator');

    if (!announcementText || !announcements[index]) return;

    const announcement = announcements[index];

    // Fade out
    announcementText.classList.add('fade-out');
    if (announcementDate) announcementDate.classList.add('fade-out');

    setTimeout(() => {
        // Update date badge (sibling element, see warning above)
        if (announcementDate) {
            if (announcement.date) {
                announcementDate.textContent = announcement.date;
                announcementDate.style.display = '';
            } else {
                announcementDate.style.display = 'none';
            }
        }

        // Update text (plain text only, see warning above)
        announcementText.textContent = announcement.text;

        // Always set as clickable (opens modal)
        announcementText.href = '#';
        announcementText.style.cursor = 'pointer';

        // Update indicator
        if (announcementIndicator && announcements.length > 1) {
            announcementIndicator.textContent = `${index + 1}/${announcements.length}`;
        }
        updateAnnouncementDots(index);

        // Fade in
        announcementText.classList.remove('fade-out');
        announcementText.classList.add('fade-in');
        if (announcementDate) {
            announcementDate.classList.remove('fade-out');
            announcementDate.classList.add('fade-in');
        }
    }, 150);

    currentAnnouncementIndex = index;
}

// Show next announcement
function showNextAnnouncement() {
    const nextIndex = (currentAnnouncementIndex + 1) % announcements.length;
    displayAnnouncement(nextIndex);
    resetAnnouncementRotation();
}

// Show previous announcement
function showPreviousAnnouncement() {
    const prevIndex = (currentAnnouncementIndex - 1 + announcements.length) % announcements.length;
    displayAnnouncement(prevIndex);
    resetAnnouncementRotation();
}

// 2026-07-20 取消自動輪播：輪播讓用戶多半只看到隨機一則（觸控裝置無 hover 暫停，
// 閱讀中途被換掉更傷）。公告固定顯示第一則（最新），由用戶用左右箭頭手動切換，
// n/N 位置指示（#announcement-indicator）提示還有其他則。函式保留為 no-op，
// 呼叫端（初始化與 resetAnnouncementRotation）不用改。
function startAnnouncementRotation() {
}

// Pause rotation
function pauseAnnouncementRotation() {
    isAnnouncementPaused = true;
}

// Resume rotation
function resumeAnnouncementRotation() {
    isAnnouncementPaused = false;
}

// Toggle pause state
// Reset rotation timer
function resetAnnouncementRotation() {
    if (announcementInterval) {
        clearInterval(announcementInterval);
        startAnnouncementRotation();
    }
}

// Close announcement bar
function closeAnnouncementBar() {
    const announcementBar = document.getElementById('announcement-bar');
    if (announcementBar) {
        announcementBar.style.display = 'none';
    }
    if (announcementInterval) {
        clearInterval(announcementInterval);
    }
}

// Initialize the application
document.addEventListener('DOMContentLoaded', async () => {
    console.log('🚀 應用程式初始化開始...', new Date().toISOString());

    // Load cards data first
    const dataLoaded = await loadCardsData();
    if (!dataLoaded) {
        // If data loading fails, disable the app
        console.error('❌ 資料載入失敗，停用應用程式');
        // 錯誤訊息已顯示在頁首；收掉「正在載入」，不然它會永遠轉下去
        document.documentElement.classList.remove('pmc-returning-user');
        if (calculateBtn) calculateBtn.disabled = true;
        return;
    }

    // Initialize payments data
    console.log('📱 初始化行動支付資料...');
    initializePaymentsData();

    // Initialize quick search options (async)
    await initializeQuickSearchOptions();

    // Initialize announcements
    initializeAnnouncements();

    console.log('🎨 填充卡片和支付選項...');
    populateCardChips();
    renderSidebarChangelog();   // 側選單「最近異動」（cards-modals.js）：跨卡最新 5 筆
    populatePaymentChips();
    renderQuickSearchButtons();

    console.log('🔧 設定事件監聽器...');
    setupEventListeners();
    setupAuthentication();

    // Initialize lazy loading for videos and images
    initializeLazyLoading();

    // 深連結：?card=<卡片id> 直接開卡片詳情 modal（新戶活動一覽頁 ⓘ 的入口，
    // 2026-07-16）。搭配 ?start 繞過 landing 首訪轉址；無效 id 靜默忽略。
    const deepLinkCardId = new URLSearchParams(location.search).get('card');
    if (deepLinkCardId && cardsData && cardsData.cards.some(c => c.id === deepLinkCardId)) {
        showCardDetail(deepLinkCardId);
    }

    // 深連結：商家落地頁（/merchant/<商家>）注入的 window.__PMC_MERCHANT__，或 ?merchant=<商家>
    // → 開頁自動填入商家並即時計算（沿用 compareSpotlightMerchant，快捷/模糊查詢一併處理）。
    // 讓從 Google 落地商家頁的用戶開頁即見即時結果（見 merchant/ 靜態頁生成，data-pipeline.md）。
    const deepLinkMerchant = (typeof window !== 'undefined' && window.__PMC_MERCHANT__) ||
        new URLSearchParams(location.search).get('merchant');
    if (deepLinkMerchant && typeof compareSpotlightMerchant === 'function') {
        // 商家落地頁：直接顯示搜尋框等工具區塊，不依賴 Firebase 驗證流程或 _authUIRefs
        // 是否就緒（setupAuthentication 可能非同步、晚於此處才填好 _authUIRefs）——
        // 落地用戶要能改搜其他商家、非唯讀。再自動搜尋本頁商家並即時計算（不自動捲動，
        // 讓頂部標題與搜尋框先入眼）。
        appStarted = true;
        // 工具區要直接顯示，boot loader 一起收掉（它佔在頁籤下方，不收會把搜尋框往下推）
        document.documentElement.classList.remove('pmc-returning-user');
        const inputSection = document.querySelector('.input-section');
        if (inputSection) inputSection.style.display = 'block';
        const supportedCards = document.querySelector('.supported-cards');
        if (supportedCards) supportedCards.style.display = 'block';
        if (_authUIRefs && typeof _authUIRefs.showToolSections === 'function') {
            _authUIRefs.showToolSections();
        }
        window.__pmcSuppressNextScroll = true; // 開頁自動計算不捲動（displayResults 讀取後清除）
        compareSpotlightMerchant(String(deepLinkMerchant), { noScroll: true });
    }

    // Embed 模式（新戶活動頁 iframe，2026-07-16）：告知父頁（promos.js）已就緒可以開卡，
    // 並監聽父頁的換卡指令。origin 檢查兩端都做（promos.js 送 postMessage 時也會檢查
    // event.origin）；非 embed 模式完全不掛這個 listener、不送任何 postMessage。
    if (isEmbedMode) {
        window.addEventListener('message', (event) => {
            if (event.origin !== location.origin) return;
            const data = event.data;
            if (!data || data.type !== 'pmc-open-card') return;
            const cardId = data.cardId;
            if (cardId && cardsData && cardsData.cards.some(c => c.id === cardId)) {
                // data.section（2026-09-17）：新戶活動頁的「查看全部 ›」要求開完詳情直接落在指定區塊
                // （目前只用 card-special-section＝指定通路回饋）。2026-11-17 詳情頁改頁籤後，
                // 一律走 cardDetailGoToSection()：它切到「包含該區塊的頁籤」再捲到位。
                // 要等 showCardDetail（async）把內容畫完才找得到區塊與頁籤，所以接在它的 promise 後面。
                const opened = showCardDetail(cardId);
                if (data.section) {
                    Promise.resolve(opened).then(() => {
                        requestAnimationFrame(() => {
                            if (typeof cardDetailGoToSection === 'function') cardDetailGoToSection(data.section);
                        });
                    });
                }
            }
        });
        try {
            parent.postMessage({ type: 'pmc-embed-ready' }, location.origin);
        } catch (e) {
            console.error('❌ pmc-embed-ready postMessage 失敗:', e);
        }
    }

    console.log('✅ 應用程式初始化完成！');
});

// Lazy loading for videos and images using Intersection Observer
function initializeLazyLoading() {
    // Intersection Observer options
    const observerOptions = {
        root: null,
        rootMargin: '50px', // Start loading 50px before entering viewport
        threshold: 0.1
    };

    // Callback for when elements enter viewport
    const observerCallback = (entries, observer) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                const element = entry.target;

                if (element.tagName === 'VIDEO') {
                    // Load and play video
                    const videoSrc = element.getAttribute('data-src');
                    if (videoSrc && !element.src) {
                        const source = document.createElement('source');
                        source.src = videoSrc;
                        source.type = 'video/mp4';
                        element.appendChild(source);
                        element.load();

                        // Play video when loaded
                        element.addEventListener('loadeddata', () => {
                            element.play().catch(err => {
                                console.log('Video autoplay failed:', err);
                            });
                        });
                    }
                } else if (element.tagName === 'IMG') {
                    // Load image (supports both direct img and picture > img)
                    const picture = element.parentElement;

                    // Load picture source if exists
                    if (picture && picture.tagName === 'PICTURE') {
                        const sources = picture.querySelectorAll('source[data-srcset]');
                        sources.forEach(source => {
                            const srcset = source.getAttribute('data-srcset');
                            if (srcset) {
                                source.srcset = srcset;
                                source.removeAttribute('data-srcset');
                            }
                        });
                    }

                    // Load img src
                    const imageSrc = element.getAttribute('data-src');
                    if (imageSrc && !element.src) {
                        element.src = imageSrc;
                        element.onload = () => {
                            element.classList.add('loaded');
                        };
                    }
                }

                // Stop observing this element
                observer.unobserve(element);
            }
        });
    };

    // Create observer
    const observer = new IntersectionObserver(observerCallback, observerOptions);

    // Observe all lazy videos and images
    document.querySelectorAll('.lazy-video').forEach(video => {
        observer.observe(video);
    });

    document.querySelectorAll('.lazy-image').forEach(img => {
        observer.observe(img);
    });
}

// Populate card chips in header
function populateCardChips() {
    const cardChipsContainer = document.getElementById('card-chips');
    if (!cardChipsContainer) return;

    // Clear existing chips
    cardChipsContainer.innerHTML = '';

    // Show cards based on user selection or all cards if not logged in
    const cardsToShow = getCardsForComparison();

    cardsToShow.forEach(card => {
        const chip = document.createElement('div');
        chip.className = 'card-chip chip-clickable';

        // 左右分割：左半銀行、右半卡名，讓用戶先掃銀行再找卡（2026-07-28）
        const bank = getCardBankName(card);
        if (bank) {
            chip.classList.add('card-chip-split');
            const edgeEl = document.createElement('i');
            edgeEl.className = 'card-chip-edge';
            applyBankChipEdge(edgeEl, bank);    // 主色／副色（BankColors 工作表），查不到就整條不上色
            const bankEl = document.createElement('span');
            bankEl.className = 'card-chip-bank';
            bankEl.textContent = bank;
            const nameEl = document.createElement('span');
            nameEl.className = 'card-chip-name';
            nameEl.textContent = stripBankPrefix(card.name, bank);
            chip.appendChild(edgeEl);
            chip.appendChild(bankEl);
            chip.appendChild(nameEl);
        } else {
            // 未收錄的發卡行（新卡）→ 退回單一膠囊顯示完整卡名，不會壞掉
            chip.textContent = card.name;
        }

        chip.addEventListener('click', () => {
            if (window.closeSidebarDrawer) window.closeSidebarDrawer();
            showCardDetail(card.id);
        });
        cardChipsContainer.appendChild(chip);
    });

    updateCardChipsCount(cardsToShow.length);
}

// 側欄膠囊左緣的銀行雙色帶（2026-09-08 建立為左半色塊，2026-09-09 改成左緣色帶）。
//
// 上半＝主色、下半＝副色，兩色都用原色不淡化。站長從五種「小面積二色」mockup 選定這版：
// 顏色貼在膠囊起點、不切斷任何文字（前一版把色帶插在銀行名與卡名中間，33 顆一起看就是
// 33 道斷點）。膠囊本體因此整顆維持中性 #f9fafb ＋ 黑字，色帶是唯一的顏色。
//
// 資料驅動：色碼唯一來源是 Google Sheets 的「BankColors」工作表，匯出成 cards.data 的
// bankColors（主色 color 欄）與 bankAccentColors（副色 accent 欄）。
// **銀行改 CI 只要改 Sheets 一格、不必動程式**，新增發卡行也一樣。
//
// ⚠️ 查不到主色 → 整條不上色，維持 CSS 的中性灰。這是刻意的：沒顏色比錯顏色好，
//    也讓這功能可以慢慢補齊。查不到副色 → 上下同色的單色帶（那家 CI 本來就只有一支色）。
// ⚠️ 白色副色（玉山／遠東／滙豐／台新／永豐）在淺色膠囊上會消失，靠 CSS 那圈 inset 細邊
//    才讀得出來是「白」而不是「膠囊破了個洞」——站長 2026-09-09 裁定就這樣、不替那五家
//    另指定第二色。要動 .card-chip-edge 的 box-shadow 前先想清楚這條。
function applyBankChipEdge(el, bank) {
    const main = bankChipColor('bankColors', bank);
    if (!main) return;
    const accent = bankChipColor('bankAccentColors', bank) || main;
    el.style.background = `linear-gradient(to bottom, ${main} 0 50%, ${accent} 50% 100%)`;
}

function bankChipColor(key, bank) {
    const table = cardsData && cardsData[key];
    return validHex(table && table[bank]);
}

// 只放行格式正確的色碼（#RGB / #RRGGBB）。匯出端也擋一次，這裡是第二道——
// 壞值進了 linear-gradient 會被 CSS 當成無效宣告整條丟掉，變成「某一家的色帶莫名其妙
// 不見了」，比直接退回中性灰難查得多。
function validHex(hex) {
    return parseHexColor(hex) ? String(hex).trim() : '';
}

// '#abc' / '#aabbcc' → [r, g, b]；其他一律回 null（呼叫端就當作沒有色碼）
function parseHexColor(hex) {
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    let h = m[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// 發卡行來源，依序：
//   1. 卡片資料的 bank 欄位（Google Sheets 的 bank 欄，唯一權威來源）
//   2. 下面的 id 前綴對照表（尚未在 Sheets 建 bank 欄時的相容退路）
//   3. 都沒有 → 回傳空字串，膠囊退回「單一膠囊＋完整卡名」，不會壞掉
// 想改銀行顯示字樣（例如「第一銀行」改成「一銀」）只要改 Sheets 的 bank 欄，
// 前端不必動；tools/check-card-banks.js 會在 preflight 檢查有沒有卡對不到銀行。
function getCardBankName(card) {
    if (!card) return '';
    const fromData = typeof card.bank === 'string' ? card.bank.trim() : '';
    if (fromData) return fromData;
    const prefix = String(card.id || '').split('-')[0];
    return CARD_BANK_BY_ID_PREFIX[prefix] || '';
}

// 【相容退路】卡片 id 前綴 → 發卡行顯示名稱。id 前綴本來就是依發卡行命名，
// 一個前綴固定對應一家銀行，所以在 Sheets 還沒建 bank 欄前也能正確顯示。
// 顯示名稱盡量與卡名開頭一致（如 tbb 用「企銀」對上「企銀朝天宮卡」），
// stripBankPrefix() 才能把重複的銀行字樣去掉。
const CARD_BANK_BY_ID_PREFIX = {
    cathay: '國泰',
    ctbc: '中信',
    dbs: '星展',
    febank: '遠東',
    firstbank: '第一銀行',
    fubon: '富邦',
    hsbc: '滙豐',
    kgi: '凱基',
    mega: '兆豐',
    sinopac: '永豐',
    sunny: '陽信',
    taishin: '台新',
    tbb: '企銀',
    ubot: '聯邦',
    yushan: '玉山'
};

// 卡名開頭若已是銀行字樣就去掉，避免膠囊左右兩半重複（「玉山｜玉山 Uni 卡」）。
// 對不上的（如 iLEO 信用卡、藝FUN悠遊御璽卡）原樣保留。
function stripBankPrefix(name, bank) {
    const full = String(name || '');
    if (!bank || !full.startsWith(bank)) return full;
    const rest = full.slice(bank.length).trim();
    return rest || full;
}

// 卡片清單上方的灰字統計「已選取 xx/nn 張信用卡」（在「加入比較的卡片：」之下、
// 卡片膠囊之上）。nn＝全站收錄張數、xx＝目前加入比較的張數（未選取時
// getCardsForComparison 回傳全部，兩者相等）。
// 元素動態建立，index 與 merchant 落地頁都不必改 HTML。
function updateCardChipsCount(selectedCount) {
    // 手機版限定的「正在比較 N 張信用卡」提示（index.html 的 #mobile-comparison-hint）。
    // 放在 card-chips 的 guard 之前：手機側欄是抽屜，這行提示不該依賴膠囊容器存在與否。
    const mobileCount = document.getElementById('mobile-comparison-count');
    if (mobileCount) mobileCount.textContent = String(selectedCount);

    const cardChipsContainer = document.getElementById('card-chips');
    if (!cardChipsContainer || !cardChipsContainer.parentNode) return;

    let note = document.getElementById('card-chips-count');
    if (!note) {
        note = document.createElement('div');
        note.id = 'card-chips-count';
        note.className = 'card-chips-count';
        cardChipsContainer.parentNode.insertBefore(note, cardChipsContainer);
    }

    const total = (cardsData && Array.isArray(cardsData.cards)) ? cardsData.cards.length : 0;
    note.textContent = `已選取 ${selectedCount}/${total} 張信用卡`;
}

// Populate payment chips in header
function populatePaymentChips() {
    const paymentChipsContainer = document.getElementById('payment-chips');
    if (!paymentChipsContainer) return;

    // Clear existing chips
    paymentChipsContainer.innerHTML = '';

    // Show payments based on user selection (both logged in and not logged in use userSelectedPayments)
    const paymentsToShow = paymentsData.payments.filter(payment => userSelectedPayments.has(payment.id));

    if (paymentsToShow.length === 0) {
        const emptyMsg = document.createElement('div');
        emptyMsg.style.color = '#9ca3af';
        emptyMsg.style.fontSize = '0.875rem';
        emptyMsg.textContent = '未選取行動支付，請點擊上方齒輪選取';
        paymentChipsContainer.appendChild(emptyMsg);
        return;
    }

    paymentsToShow.forEach(payment => {
        const chip = document.createElement('div');
        chip.className = 'payment-chip';
        chip.textContent = payment.name;
        chip.addEventListener('click', () => {
            if (window.closeSidebarDrawer) window.closeSidebarDrawer();
            showPaymentDetail(payment.id);
        });
        paymentChipsContainer.appendChild(chip);
    });
}

// 為搜尋框加上框內右側的清除 ✕（有輸入才顯示）。做法是把輸入框包進一層
// 相對定位的 .input-clear-wrap，✕ 絕對定位在其中；清除後補送一個 input 事件，
// 讓各搜尋框既有的即時過濾邏輯（含 HTML 上的 oninput）照常被觸發。
function attachInputClearButton(input) {
    if (!input || input.dataset.clearBtnReady === '1') return;

    const wrap = document.createElement('span');
    wrap.className = 'input-clear-wrap';
    if (input.id) wrap.dataset.for = input.id;
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'input-clear-btn';
    btn.setAttribute('aria-label', '清除輸入');
    btn.textContent = '✕';
    wrap.appendChild(btn);

    const sync = () => { btn.hidden = !input.value; };
    input.addEventListener('input', sync);
    btn.addEventListener('click', () => {
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        sync();
        input.focus();
    });
    sync();

    input.dataset.clearBtnReady = '1';
}

// 全站搜尋框的清除鈕（#merchant-input 另有自己的 .merchant-clear-btn、
// 新戶活動頁 promos 也已內建，故不在此列）
function setupSearchClearButtons() {
    [
        'search-cards-input',      // 管理卡片
        'search-owned-cards-input',// 我的信用卡
        'search-payments-input',   // 行動支付
        'cashback-search-input'    // 卡片詳情頁：所有回饋區上方的搜尋框
        // 我的刷卡小抄頁的搜尋框是 type=search（瀏覽器自帶清除鈕），不在此列
    ].forEach(id => attachInputClearButton(document.getElementById(id)));
}

// Setup event listeners
// 搜尋結果裡「打開卡片詳情」的觸發元素：卡名連結（2026-12-02 起四種結果卡都用這個）＋舊的 ⓘ 詳情鈕（保險，現在結果卡已不產生）
const RESULT_DETAIL_TRIGGER = '.card-name-link, .card-detail-peek-btn';

function setupEventListeners() {
    setupSearchClearButtons();

    // Input guide toggle
    const toggleGuideBtn = document.getElementById('toggle-input-guide');
    const inputGuide = document.getElementById('input-guide');

    if (toggleGuideBtn && inputGuide) {
        toggleGuideBtn.addEventListener('click', (e) => {
            e.preventDefault();
            const isVisible = inputGuide.style.display !== 'none';
            inputGuide.style.display = isVisible ? 'none' : 'block';
        });
    }

    // （2026-09-02 移除）首頁「使用須知與免責聲明」折疊區的開合處理：
    // 那塊內容與 /terms 完全重複，已從 index.html 整塊移除，改用頁尾連結導向 /terms。

    // Merchant input with real-time matching
    merchantInput.addEventListener('input', handleMerchantInput);
    // 邊打邊列出資料裡有的名稱（search-match.js「輸入建議下拉選單」）
    setupMerchantSuggest(merchantInput);

    // 一鍵清除輸入的 ✕：有內容才顯示；清除後回到未輸入狀態並保持焦點
    const merchantClearBtn = document.getElementById('merchant-clear-btn');
    if (merchantClearBtn) {
        merchantClearBtn.addEventListener('click', () => {
            merchantInput.value = '';
            handleMerchantInput(); // 收掉匹配狀態列/搜尋提示，並更新 ✕ 顯示
            merchantInput.focus();
        });
    }

    // 精準搜尋開關：切換時重跑手動輸入的匹配。桌機/手機兩個 checkbox 保持同步
    // （比照 setupCardholderPromoToggle）。快捷搜尋不受精準搜尋影響
    // （currentQuickSearchOption 存在時不動它的結果）。
    const onExactSearchChange = (e) => {
        EXACT_SEARCH_CHECKBOX_IDS.forEach(id => {
            const cb = document.getElementById(id);
            if (cb && cb !== e.target) cb.checked = e.target.checked;
        });
        if (currentQuickSearchOption) return;
        if (merchantInput.value.trim()) {
            handleMerchantInput(); // 結尾會判斷要不要提醒按計算
        } else {
            toggleExactSearchEmptyHint(false);
        }
    };
    EXACT_SEARCH_CHECKBOX_IDS.forEach(id => {
        const cb = document.getElementById(id);
        if (cb) cb.addEventListener('change', onExactSearchChange);
    });

    // Spotlight carousel controls (next button + hover pause)
    setupSpotlightControls();

    // Click-to-enlarge for the first-spend gift image + mobile back-to-top button
    setupGiftImageLightbox();
    setupBackToTopButton();
    setupScrollToSpotlightButton();
    setupSpotlightPlacement();

    // Amount input: clear default on focus, restore on blur if empty
    amountInput.addEventListener('focus', () => {
        if (amountInput.value === '1000' && amountInput.dataset.userModified !== 'true') {
            amountInput.value = '';
            validateInputs();
        }
    });
    amountInput.addEventListener('blur', () => {
        if (amountInput.value === '') {
            amountInput.value = '1000';
            delete amountInput.dataset.userModified;
            validateInputs();
        }
    });
    amountInput.addEventListener('input', () => {
        amountInput.dataset.userModified = 'true';
        validateInputs();
        nudgeIfCalcConditionsChanged();
    });

    // 單筆／累計下拉：換了模式就跟改金額一樣提醒重算（不自動算，跟其他條件一致）
    const amountModeEl = document.getElementById('amount-mode');
    if (amountModeEl) {
        amountModeEl.addEventListener('change', () => {
            nudgeIfCalcConditionsChanged();
            if (window.logEvent && window.firebaseAnalytics) {
                window.logEvent(window.firebaseAnalytics, 'amount_mode_change', { mode: amountModeEl.value, surface: getAnalyticsSurface() });
            }
        });
    }

    // Calculate button
    calculateBtn.addEventListener('click', () => {
        calculateCashback();
    });
    
    // Enter key support (disabled when any modal is open)
    // 焦點在按鈕／連結／下拉／多行文字框等可操作元素上時，Enter 是在操作那個元素（例：鍵盤使用者在結果卡上
    // 按「加到小抄」「詳情」或回饋率），不要再觸發計算——否則會重算、重畫結果區，剛按的東西像沒反應（2026-11-23）。
    // 在輸入框（商家、金額）裡按 Enter 照舊計算。
    const ENTER_OWN_ACTION = 'button, a[href], select, textarea, summary, [role="button"], [role="switch"], [role="tab"], [contenteditable="true"]';
    document.addEventListener('keypress', (e) => {
        if (e.key === 'Enter' && e.target && e.target.closest && e.target.closest(ENTER_OWN_ACTION)) return;
        if (e.key === 'Enter' && !calculateBtn.disabled) {
            const anyModalOpen = document.querySelector('[id$="-modal"][style*="display: flex"], [id$="-modal"][style*="display:flex"]');
            if (anyModalOpen) return;
            calculateCashback();
        }
    });

    // Prevent Enter in the cashback search input from bubbling to the global handler
    const cashbackSearchInputEl = document.getElementById('cashback-search-input');
    if (cashbackSearchInputEl) {
        cashbackSearchInputEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
            }
        });
    }

    // Manage payments button (gear icon inside my-payments modal)
    const managePaymentsBtn = document.getElementById('manage-payments-btn');
    if (managePaymentsBtn) {
        managePaymentsBtn.addEventListener('click', () => {
            openManagePaymentsModal();
        });
    }

    // Manage quick options button
    const manageQuickOptionsBtn = document.getElementById('manage-quick-options-btn');
    if (manageQuickOptionsBtn) {
        manageQuickOptionsBtn.addEventListener('click', () => {
            closeQuickSearchDropdown();
            openManageQuickOptionsModal();
        });
    }

    // Compare payments button
    const comparePaymentsBtn = document.getElementById('compare-payments-btn');
    if (comparePaymentsBtn) {
        comparePaymentsBtn.addEventListener('click', () => {
            showComparePaymentsModal();
        });
    }

    // 釘選按鈕事件委託
    // 「未達門檻」區的卡片是同一種結果卡（createCardResultElement），按鈕行為要一樣，兩個容器掛同一支
    const resultsContainer = document.getElementById('results-container');
    const thresholdResultsContainer = document.getElementById('threshold-results-container');
    // 搜尋結果點卡名進詳情頁（2026-12-02）：卡名 .card-name-link 是 role=button 的 div/span，
    // 鍵盤的 Enter／空白鍵要自己接（全站 Enter＝計算在 role=button 上會讓路，見 ui-display.md 1q）
    [resultsContainer, thresholdResultsContainer,
     document.getElementById('cardholder-promos-container'),
     document.getElementById('coupon-results-container')].filter(Boolean).forEach(container => {
        container.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            if (e._pmcNameKeyHandled) return;   // 巢狀容器只處理一次
            const nameLink = e.target.closest('.card-name-link');
            if (!nameLink || nameLink !== e.target) return;
            e._pmcNameKeyHandled = true;
            e.preventDefault();
            showCardDetail(nameLink.dataset.cardId);
        });
    });
    [resultsContainer, thresholdResultsContainer].filter(Boolean).forEach(container => {
        container.addEventListener('click', async (e) => {
            // 未達門檻區嵌在 #results-container 裡時，同一個點擊會冒泡經過兩個容器——只處理一次
            if (e._pmcResultClickHandled) return;
            e._pmcResultClickHandled = true;
            const peekBtn = e.target.closest(RESULT_DETAIL_TRIGGER);
            if (peekBtn) {
                e.preventDefault();
                e.stopPropagation();
                showCardDetail(peekBtn.dataset.cardId);
                return;
            }
            const breakdownBtn = e.target.closest('.calc-breakdown-btn');
            if (breakdownBtn) {
                e.preventDefault();
                e.stopPropagation();
                const cardResult = breakdownBtn.closest('.card-result');
                showCalcBreakdown(breakdownBtn, cardResult);
                return;
            }
            const pinBtn = e.target.closest('.pin-btn');
            if (pinBtn) {
                e.preventDefault();
                const cardId = pinBtn.dataset.cardId;
                const cardName = pinBtn.dataset.cardName;
                const merchant = pinBtn.dataset.merchant;
                const rate = parseFloat(pinBtn.dataset.rate);
                const periodEnd = pinBtn.dataset.periodEnd || null;
                const periodStart = pinBtn.dataset.periodStart || null;

                await togglePin(pinBtn, cardId, cardName, merchant, rate, periodEnd, periodStart);
            }
        });
    });

    // 領券活動卡片的計算明細按鈕
    const couponResultsContainerEl = document.getElementById('coupon-results-container');
    if (couponResultsContainerEl) {
        couponResultsContainerEl.addEventListener('click', (e) => {
            const breakdownBtn = e.target.closest('.calc-breakdown-btn');
            if (breakdownBtn) {
                e.preventDefault();
                e.stopPropagation();
                const couponResult = breakdownBtn.closest('.coupon-item');
                showCalcBreakdown(breakdownBtn, couponResult);
            }
        });
    }

    // 新戶活動卡片的 ⓘ 詳情按鈕（搜尋結果）
    const cardholderPromosContainer = document.getElementById('cardholder-promos-container');
    if (cardholderPromosContainer) {
        cardholderPromosContainer.addEventListener('click', (e) => {
            const peekBtn = e.target.closest(RESULT_DETAIL_TRIGGER);
            if (peekBtn) {
                e.preventDefault();
                e.stopPropagation();
                showCardDetail(peekBtn.dataset.cardId);
            }
        });
    }

    // 領券型活動卡片的 ⓘ 詳情按鈕（搜尋結果）
    if (couponResultsContainer) {
        couponResultsContainer.addEventListener('click', (e) => {
            const peekBtn = e.target.closest(RESULT_DETAIL_TRIGGER);
            if (peekBtn) {
                e.preventDefault();
                e.stopPropagation();
                showCardDetail(peekBtn.dataset.cardId);
            }
        });
    }
}

// 使用者手動關閉搜尋提示後記住該關鍵詞，避免同一詞重複彈出（手機版提示是
// 浮層、蓋在下方勾選/按鈕上，給關閉鈕才不會擋到操作）。清空輸入時歸零。
let dismissedHintTerm = null;

// 搜尋提示文案（display_message）的顯示（2026-10-13 站長要求兼容 HTML）：
// 沒有任何 HTML 標籤 → 跟以前一樣當純文字 escape；有標籤 → 走白名單淨化後才放進 innerHTML。
// 跟公告 fullText 不同，這裡**不是**原樣放行：只留下列格式標籤，其他標籤拆掉留文字、所有屬性都丟掉，
// <a> 只保留過 sanitizeUrl() 的 href（只准 http/https）並強制開新分頁。所以就算表格被貼進 <script>、
// onclick、javascript: 也不會執行（鐵則 3 精神：動態內容不可未經處理進 innerHTML）
const HINT_ALLOWED_TAGS = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'BR', 'A', 'SPAN', 'SMALL', 'MARK', 'CODE']);
function renderHintMessage(message) {
    // 判斷「有 HTML」要看到結尾標籤 </x> 或 <br>：只看 <字母…> 會把「a<b 與 5>3」這種純文字誤判成標籤
    if (!/<\/[a-z][a-z0-9]*\s*>|<br\s*\/?>/i.test(message)) return escapeHtml(message);
    const tpl = document.createElement('template');
    tpl.innerHTML = message;   // template 內容是惰性的：不載圖、不跑 script、不觸發事件
    const clean = (node) => {
        const out = document.createDocumentFragment();
        node.childNodes.forEach(child => {
            if (child.nodeType === Node.TEXT_NODE) {
                out.appendChild(document.createTextNode(child.textContent));
            } else if (child.nodeType === Node.ELEMENT_NODE) {
                const tag = child.tagName;
                if (tag === 'SCRIPT' || tag === 'STYLE') return;   // 連內容一起丟
                if (!HINT_ALLOWED_TAGS.has(tag)) { out.appendChild(clean(child)); return; }   // 拆標籤留文字
                const el = document.createElement(tag.toLowerCase());
                if (tag === 'A') {
                    const href = sanitizeUrl(child.getAttribute('href') || '');
                    if (!href) { out.appendChild(clean(child)); return; }
                    el.setAttribute('href', href);
                    el.setAttribute('target', '_blank');
                    el.setAttribute('rel', 'noopener noreferrer');
                }
                el.appendChild(clean(child));
                out.appendChild(el);
            }
        });
        return out;
    };
    const wrap = document.createElement('div');
    wrap.appendChild(clean(tpl.content));
    return wrap.innerHTML;
}

// Check and show search hints
function checkAndShowSearchHint(searchTerm) {
    const searchHintsContainer = document.getElementById('search-hints-container');

    // 清空之前的提示
    if (searchHintsContainer) {
        searchHintsContainer.innerHTML = '';
    }

    if (!searchTerm || searchTerm.length < 2) {
        if (!searchTerm) dismissedHintTerm = null; // 清空輸入 → 重置關閉狀態
        return;
    }

    const key = searchTerm.toLowerCase();
    if (key === dismissedHintTerm) {
        return; // 此關鍵詞的提示已被使用者關閉
    }

    const hint = cardsData.searchHints?.[key];
    const suggestions = (hint && Array.isArray(hint.suggestions)) ? hint.suggestions.filter(Boolean) : [];
    // 沒填 suggestions 也要顯示 display_message（2026-10-08 站長要求：有些提示只是要講一句話）。
    // 文案一定是編輯寫的：Apps Script 對啟用的列要求 display_message 必填，空白的列根本不匯出
    // （以前會補預設句「💡 建議也搜尋：」，前端得猜那句是不是系統補的，已拿掉）
    const message = hint && hint.message ? String(hint.message).trim() : '';

    if (message || suggestions.length > 0) {
        const hintDiv = document.createElement('div');
        hintDiv.className = 'search-hint' + (suggestions.length === 0 ? ' search-hint-message-only' : '');
        // 關閉鈕（手機版浮層蓋在勾選/計算鈕上時，讓使用者能收起提示）
        // 鐵則 3：文案走 renderHintMessage（純文字 escape／有標籤走白名單淨化）、建議詞 escape；
        // 建議詞走 data 屬性，含單引號（如 Tomod's）也不會弄壞 onclick
        hintDiv.innerHTML = `
            <button type="button" class="search-hint-close" aria-label="關閉提示" onclick="dismissSearchHint()">✕</button>
            <span class="hint-message">${renderHintMessage(message)}</span>
            ${suggestions.length > 0 ? `<div class="hint-suggestions">
                ${suggestions.map(s =>
                    `<button class="hint-button" data-suggestion="${escapeHtml(s)}" onclick="searchFromHint(this.dataset.suggestion)">${escapeHtml(s)}</button>`
                ).join('')}
            </div>` : ''}
        `;
        searchHintsContainer.appendChild(hintDiv);
    }
}

// 關閉目前的搜尋提示，並記住關鍵詞，避免同詞再次彈出
function dismissSearchHint() {
    const merchantInput = document.getElementById('merchant-input');
    dismissedHintTerm = merchantInput ? (merchantInput.value || '').trim().toLowerCase() : null;
    clearSearchHints();
}

// 收掉畫面上的搜尋提示（不記住關鍵詞）。「一次比多家」型快捷搜尋換掉輸入框內容時用：
// 那條路不走 handleMerchantInput，舊詞的提示不收會留著誤導（2026-10-08 站長回報）
function clearSearchHints() {
    const searchHintsContainer = document.getElementById('search-hints-container');
    if (searchHintsContainer) {
        searchHintsContainer.innerHTML = '';
    }
}

// Search from hint button
function searchFromHint(suggestion) {
    const merchantInput = document.getElementById('merchant-input');
    if (merchantInput) {
        dismissedHintTerm = null; // 使用者採用建議，換新關鍵詞
        merchantInput.value = suggestion;
        // 觸發 input 事件來更新匹配狀態
        merchantInput.dispatchEvent(new Event('input'));
        // 自動計算回饋
        calculateCashback();
    }
}

// Handle merchant input changes
// 依輸入框是否有內容切換清除 ✕ 的顯示（手動輸入與程式填值都要呼叫）
function updateMerchantClearBtn() {
    const btn = document.getElementById('merchant-clear-btn');
    if (btn) btn.hidden = merchantInput.value.length === 0;
}

function handleMerchantInput() {
    const input = merchantInput.value.trim().toLowerCase();
    updateMerchantClearBtn();

    console.log('🔍 handleMerchantInput:', input);

    // Clear quick search option when user manually types
    currentQuickSearchOption = null;

    // 🔥 新增：檢查並顯示搜尋提示
    checkAndShowSearchHint(input);

    if (input.length === 0) {
        hideMatchedItem();
        toggleExactSearchEmptyHint(false);
        currentMatchedItem = null;
        validateInputs();
        return;
    }

    // Find matching items (now returns array)
    const exactOnly = isExactSearchEnabled();
    const matchedItems = findSearchHits(input, { exactOnly });   // 「找」：完整命中清單

    console.log('  findMatchingItem 結果:', matchedItems ? matchedItems.length : 0);

    if (matchedItems && matchedItems.length > 0) {
        // Get cards to compare for parking benefits check
        const cardsToCompare = getCardsForComparison();
        showMatchedItem(matchedItems, input, cardsToCompare);
        toggleExactSearchEmptyHint(false);
        currentMatchedItem = matchedItems; // Now stores array of matches
        console.log('  ✅ 設定 currentMatchedItem:', currentMatchedItem.length);
        showBasicExclusionPreview(getBasicExclusionSearchTerms(input), exactOnly, true);
    } else {
        hideMatchedItem();
        currentMatchedItem = null;
        // 精準搜尋下沒有完全一致、但放寬後有相近結果 → 提示用戶可取消勾選
        const relaxedWouldMatch = exactOnly &&
            (findMatchingItem(input) || []).length > 0;
        toggleExactSearchEmptyHint(relaxedWouldMatch);
        console.log('  ❌ 無匹配，清除 currentMatchedItem');
        // 沒有指定通路商家，但命中排除名單：一樣出「✓ 匹配到」（2026-10-14）
        showBasicExclusionPreview(getBasicExclusionSearchTerms(input), exactOnly, false);
    }

    validateInputs();
    nudgeIfCalcConditionsChanged();
}

