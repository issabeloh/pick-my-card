/* ============================================================
 * Pick My Card — js/results-display.js（載入順序第 6 支模組檔；完整順序以 index.html 的 <script> 標籤為準）
 * 區塊目錄（Grep 關鍵字）：
 *  - 結果列表顯示              → "displayResults"
 *  - 未達單筆門檻的活動區      → "displayUnmetSpendResults" / "renderUnmetThresholdNote" / "renderSpendUpgradeNotes"
 *  - 結果分類導覽              → "updateResultsNav" / "scrollToResultsGroup"
 *  - 領券回饋計算              → "calculateCouponRate"
 *  - Placeholder 解析（必傳 levelSettings，見鐵則 5）→ "extractPlaceholderField" / "parseCashbackRate"
 *  - 領券結果顯示              → "displayCouponCashbacks"
 *  - 停車折抵顯示              → "displayParkingBenefits"
 *  - 新戶活動顯示              → "displayCardholderPromos" / "createCardholderPromoElement"
 *  - HTML 轉義與連結防護（鐵則 3）→ "escapeHtml" / "sanitizeUrl"
 *  - 詳情頁頁籤                → "setupCardDetailNav" / "renderCardDetailPromos"
 *  - 結果卡片元素              → "createCardResultElement" / "createCouponResultElement"
 *  - 回饋卡共用片段（搜尋結果＋詳情頁）→ "renderActivityInfo" / "renderUpcomingBadge" / "renderEndingSoonBadge" / "renderSpendThresholdNote"
 *  - 計算明細 popover           → "showCalcBreakdown"
 *  - 率組成展開                → "toggleRateComposition"
 * ============================================================ */
// suppressEmptyMessage：結果是空的、但畫面上別處已經有東西可看時（目前唯一情況是
// 「只有領券優惠」），不要印「無符合的信用卡」——那會與下方列出來的領券結果矛盾。
function displayResults(results, originalAmount, searchedItem, isBasicCashback = false, suppressEmptyMessage = false) {
    console.log('📊 displayResults 被調用');
    console.log('results 數量:', results.length);
    console.log('isBasicCashback:', isBasicCashback);
    // 未達門檻區平常嵌在 #results-container 裡（見下方「結果分區」）；清空前先搬出去，不然整個節點被清掉
    const thresholdSectionEl = getThresholdSectionEl();
    if (thresholdSectionEl && resultsContainer.contains(thresholdSectionEl) && resultsSection.parentNode) {
        resultsSection.parentNode.insertBefore(thresholdSectionEl, resultsSection.nextSibling);
    }
    resultsContainer.innerHTML = '';

    // Check if searchedItem is a payment method
    const paymentDisclaimer = document.getElementById('payment-disclaimer');
    const isPaymentMethod = paymentsData?.payments.some(payment =>
        payment.searchTerms.some(term =>
            searchedItem.toLowerCase().includes(term.toLowerCase()) ||
            term.toLowerCase().includes(searchedItem.toLowerCase())
        )
    );

    // Hide disclaimer if searching for payment method
    if (paymentDisclaimer) {
        paymentDisclaimer.style.display = isPaymentMethod ? 'none' : 'block';
    }
    
    if (results.length === 0) {
        // No cards have cashback for this item
        if (!suppressEmptyMessage) {
            const noResultsDiv = document.createElement('div');
            noResultsDiv.className = 'no-results';
            noResultsDiv.innerHTML = `
                <h3>無符合的信用卡</h3>
                <p>沒有任何信用卡對「${escapeHtml(searchedItem)}」提供現金回饋。</p>
            `;
            resultsContainer.appendChild(noResultsDiv);
        }
    } else {
        const maxCashback = results[0].cashbackAmount;

        // Use DocumentFragment to batch DOM operations and reduce reflows
        // 結果分區（2026-11-14 站長決定）：主結果 → 未達門檻 → 一般消費排除 → 即將開始，各有標題。
        // results 進來時已經照這個順序排好（灰卡墊底、即將開始接在最後），這裡只在每一類的第一張卡前面
        // 插一列橫跨整排的小標題。主結果那一類的標題就是結果區自己的 <h2>，不另外插。
        // 全部仍放在 #results-container 裡（回歸與商家頁生成器都讀它的直接子元素 .card-result）。
        const fragment = document.createDocumentFragment();
        const groupOf = r => (r.isExcluded ? 'excluded' : r.isUpcoming ? 'upcoming' : 'main');
        let lastGroup = 'main';
        results.forEach((result, index) => {
            const group = groupOf(result);
            if (group !== lastGroup) {
                fragment.appendChild(createResultsGroupHeading(group));
                lastGroup = group;
            }
            const cardElement = createCardResultElement(result, originalAmount, searchedItem, index === 0 && maxCashback > 0, isBasicCashback);
            fragment.appendChild(cardElement);
        });
        resultsContainer.appendChild(fragment);
    }
    // 未達門檻區嵌進來：排在主結果之後、排除卡與即將開始之前（搬到結果區前面的那種情況不動，見 displayUnmetSpendResults）
    if (thresholdSectionEl && thresholdSectionEl.style.display !== 'none' && thresholdSectionEl.dataset.placedFirst !== '1') {
        resultsContainer.insertBefore(thresholdSectionEl, resultsContainer.querySelector(':scope > .results-group-heading'));
    }

    // 顯示商家付款方式資訊 / 導購網站 / 推薦連結
    // Use actual user input, not the joined matched-item names — otherwise a search like
    // "日本" would match "7-ELEVEN" (because "日本7-ELEVEN門市" is a matched item) or
    // "ToCoo! 日本租車網" in Shopback (because "日本" appears inside the merchant name).
    const actualUserInput = merchantInput.value.trim();
    displayMerchantPaymentInfo(actualUserInput);
    displayCashbackSites(actualUserInput);
    displayReferralLink(actualUserInput);

    // 結果標題：照這一輪「真的列出來」的東西組，不再寫死（2026-09-29 站長要求）。
    // 舊寫法固定寫「一般回饋與指定通路回饋」，但有匹配時結果裡根本沒有一般回饋那幾張，
    // 只有即將開始的活動時也照喊——標題與畫面對不上。
    // ⚠️ 領券與停車折抵各有自己的 section 與 h2，不歸這條管；這裡只描述 #results-container。
    // 2026-11-14 起結果分區：<h2> 只講主結果那一類（一般回饋／指定通路回饋）；排除卡與即將開始各有自己的小標題
    // （createResultsGroupHeading）。沒有主結果時 <h2> 收起來，讓第一個小標題當開頭；
    // 整個是空的、要顯示「無符合的信用卡」時維持中性的「搜尋結果」。
    // ⚠️ 要用 :scope > h2：未達門檻區嵌在裡面時也有自己的 <h2>
    const resultsTitle = resultsSection.querySelector(':scope > h2');
    if (resultsTitle) {
        const mainResults = results.filter(r => !r.isExcluded && !r.isUpcoming);
        const mainLabel = mainResults.some(r => !r.isBasic) ? '指定通路回饋'
            : mainResults.length > 0 ? '一般回饋'
            : results.length === 0 ? '搜尋結果' : '';
        resultsTitle.textContent = mainLabel;
        resultsTitle.style.display = mainLabel ? '' : 'none';
    }

    // 一張卡都沒有、又不該顯示「無符合的信用卡」（只有領券的情況）：整個 section 收起來。
    // 留著就是一個有標題的空框，標題怎麼寫都在騙人。
    const hideEmptyResults = results.length === 0 && suppressEmptyMessage;
    resultsSection.style.display = hideEmptyResults ? 'none' : 'block';
    // 有搜尋結果時顯示「精選活動」快速跳轉浮標（結果太長時一鍵跳到最底的精選活動區）
    if (typeof updateScrollToSpotlightBtn === 'function') updateScrollToSpotlightBtn();
    // 商家落地頁的開頁自動計算：跳過這次捲動，讓頂部標題區塊與搜尋框先入眼（一次性旗標，
    // 之後用戶自己搜尋仍照常捲到結果）。
    if (window.__pmcSuppressNextScroll) {
        window.__pmcSuppressNextScroll = false;
    } else {
        // 無匹配（含僅停車匹配）時捲到 #matched-item 紅字狀態列：結果區在狀態列下方，
        // 照舊捲到結果區會把紅字推出畫面外，用戶看不到「沒匹配到、顯示的是基本回饋」。
        const statusBar = document.getElementById('matched-item');
        const showNoMatchStatus = statusBar && statusBar.style.display !== 'none' &&
            (statusBar.classList.contains('no-match') || statusBar.classList.contains('partial-match'));
        if (showNoMatchStatus) {
            // 手機：先讓聚焦中的輸入框（金額/商家）失焦收鍵盤，否則鍵盤收合造成的視窗
            // 高度變化會打斷 smooth scroll，只捲一點點就停（用戶回報）。再用 rAF 等版面
            // 回穩後把紅字捲到接近頂端（block:'start' ＋ #matched-item 的 scroll-margin-top），
            // 讓「沒匹配到」明確跳到上方、下方接著顯示基本回饋結果。block:'start' 也比
            // 'center' 更不受鍵盤造成的視窗高度變動影響。
            const active = document.activeElement;
            if (active && typeof active.blur === 'function') active.blur();
            requestAnimationFrame(() => requestAnimationFrame(() => {
                statusBar.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }));
        } else {
            // 結果區被收起來時（只有領券）不能捲它——scrollIntoView 對 display:none 是
            // no-op，用戶會留在頁面頂端看不到券。改捲下一個真的有內容的區塊。
            const couponSection = document.getElementById('coupon-results-section');
            // 未達門檻區排在結果區前面時（沒有進行中活動、只剩一般回饋），捲到它——捲結果區會直接跳過它
            const thresholdSection = getThresholdSectionEl();
            const thresholdFirst = thresholdSection && thresholdSection.style.display !== 'none' &&
                thresholdSection.dataset.placedFirst === '1';
            const scrollTarget = thresholdFirst ? thresholdSection
                : !hideEmptyResults ? resultsSection
                : (couponSection && couponSection.style.display !== 'none' ? couponSection : null);
            if (scrollTarget) scrollTarget.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }
}

// ============================================================
// 未達單筆門檻的活動區（#threshold-results-section，2026-11-14 站長要求）
// 金額未滿 minSpend 的活動以前直接不出現；現在另列一區：不進排名、不會是「最優回饋」，
// 卡片與一般結果同一支 createCardResultElement（多「未達門檻」徽章與「✘ 單筆滿 X 才適用・還差 Y」），
// 回饋金額用門檻金額試算（區塊說明那行寫「回饋以門檻金額試算」，計算明細的 Total 也是門檻金額；
// 卡片上原本另有一行「以單筆 NT$X 試算」，2026-11-16 站長要求移除——重複了）。
// placeFirst：沒有任何進行中活動、結果區只剩一般回饋時，把這一區搬到結果區前面。
// 資料來源見 js/cashback-engine.js 的 calculateUnmetSpendResults。
// ============================================================
// 這一區的節點會在結果區內外搬來搬去，displayResults 清空容器時還可能暫時離開文件——
// 第一次拿到就留著，不要每次 getElementById
let _thresholdSectionEl = null;
function getThresholdSectionEl() {
    if (!_thresholdSectionEl) _thresholdSectionEl = document.getElementById('threshold-results-section');
    return _thresholdSectionEl;
}

// 結果分區的小標題（一般消費排除項目／即將開始的活動）：橫跨整排的一列，放在該類第一張卡前面
function createResultsGroupHeading(group) {
    const el = document.createElement('div');
    el.className = 'results-group-heading';
    el.dataset.groupHeading = group;
    const h = document.createElement('h2');
    h.textContent = group === 'excluded' ? '一般消費排除項目' : '即將開始的活動';
    el.appendChild(h);
    // 排除區的說明（2026-11-15 站長要求）：原本每張灰卡都重複一次，改成整區只在小標題下寫一次
    if (group === 'excluded') {
        const note = document.createElement('div');
        note.className = 'results-group-note';
        note.textContent = '此卡的一般消費不含這個項目，刷卡無回饋';
        el.appendChild(note);
    }
    return el;
}

function displayUnmetSpendResults(unmetResults, inputAmount, searchedItem, placeFirst = false) {
    const section = getThresholdSectionEl();
    const container = section && section.querySelector('#threshold-results-container');
    if (!section || !container) return;   // 舊版 HTML（快取）沒有這一區：安靜略過
    container.innerHTML = '';
    const list = Array.isArray(unmetResults) ? unmetResults : [];
    if (list.length === 0) {
        section.style.display = 'none';
        section.dataset.placedFirst = '';
        return;
    }
    const desc = section.querySelector('#threshold-results-desc');
    if (desc) {
        // 手機版最多兩行（站長要求）：360px 寬一行約 22 個字，別再加長
        // 「單筆滿額」跟著這一區的門檻種類：全是累計型寫「累計滿額」、混在一起寫「滿額」（thresholdWordForList）
        const word = thresholdWordForList(list);
        const now = getAmountMode() === 'cumulative' ? '目前累計' : '目前';
        desc.textContent = `${word}滿額才適用（${now} NT$${Math.floor(Number(inputAmount) || 0).toLocaleString()} 未達）。回饋以門檻金額試算，不列入排名。`;
    }
    const fragment = document.createDocumentFragment();
    list.forEach(r => {
        fragment.appendChild(createCardResultElement({ ...r, inputAmount }, r.unmetSpend, searchedItem, false, false));
    });
    container.appendChild(fragment);

    // 位置：placeFirst 時搬到結果區前面；否則先停在結果區後面，displayResults 畫完卡片後會把它
    // 嵌進 #results-container（主結果之後、排除卡與即將開始之前）
    if (resultsSection && resultsSection.parentNode) {
        resultsSection.parentNode.insertBefore(section, placeFirst ? resultsSection : resultsSection.nextSibling);
    }
    section.dataset.placedFirst = placeFirst ? '1' : '';
    section.style.display = 'block';
}

// ============================================================
// 結果分類導覽（#results-nav，2026-11-14 站長要求）
// 一次搜尋可能同時有：指定通路回饋／一般回饋、一般消費排除、即將開始、未達門檻、領券、停車折抵、新戶活動。
// 有兩類以上時在結果上方出一排標籤（含筆數），點了捲到那一類；標籤列捲動時黏在畫面上緣，
// 所以看到哪一類都能直接跳去別類。**只看畫面上真的有的東西**（讀 DOM），不另外記狀態——
// 各區塊各自顯示／隱藏的規則改了，這裡不用跟著改。
// 一般消費排除與即將開始沒有自己的 section（跟主結果同一個 #results-container），捲到該類的小標題。
// ============================================================
function collectResultsGroups() {
    const shown = el => !!el && el.isConnected && el.style.display !== 'none';
    const byId = id => document.getElementById(id);
    const groups = [];
    const threshold = getThresholdSectionEl();
    const unmet = shown(threshold)
        ? { key: 'unmet', label: '未達門檻', count: threshold.querySelectorAll('.card-result').length, target: threshold } : null;
    // 搬到結果區前面時排第一個
    if (unmet && threshold.dataset.placedFirst === '1') groups.push(unmet);
    const rc = byId('results-container');
    if (shown(byId('results-section')) && rc) {
        const cards = [...rc.children].filter(el => el.classList.contains('card-result'));
        const of = g => cards.filter(c => c.dataset.group === g);
        const heading = g => rc.querySelector(`:scope > .results-group-heading[data-group-heading="${g}"]`);
        const activity = of('activity'), basic = of('basic'), excluded = of('excluded'), upcoming = of('upcoming');
        if (activity.length) groups.push({ key: 'activity', label: '指定通路回饋', count: activity.length, target: byId('results-section') });
        else if (basic.length) groups.push({ key: 'basic', label: '一般回饋', count: basic.length, target: byId('results-section') });
        if (unmet && threshold.dataset.placedFirst !== '1') groups.push(unmet);
        if (excluded.length) groups.push({ key: 'excluded', label: '一般消費排除', count: excluded.length, target: heading('excluded') || excluded[0] });
        if (upcoming.length) groups.push({ key: 'upcoming', label: '即將開始', count: upcoming.length, target: heading('upcoming') || upcoming[0] });
    } else if (unmet && threshold.dataset.placedFirst !== '1') {
        groups.push(unmet);
    }
    const coupon = byId('coupon-results-section');
    if (shown(coupon)) groups.push({ key: 'coupon', label: '領券型活動', count: coupon.querySelectorAll('.coupon-item').length, target: coupon });
    const parking = byId('parking-benefits-section');
    if (shown(parking)) groups.push({ key: 'parking', label: '停車折抵', count: parking.querySelectorAll('.parking-benefit-item').length, target: parking });
    const promos = byId('cardholder-promos-section');
    if (shown(promos)) groups.push({ key: 'promos', label: '新戶活動', count: promos.querySelectorAll('.cardholder-promo-item').length, target: promos });
    return groups.filter(g => g.count > 0);
}

function updateResultsNav() {
    const nav = document.getElementById('results-nav');
    if (!nav) return;
    const groups = collectResultsGroups();
    const show = groups.length >= 2;
    nav.style.display = show ? 'flex' : 'none';
    // 導覽列出現時，各區塊的捲動定位要讓出它的高度（CSS：.has-results-nav … scroll-margin-top）
    if (nav.parentNode && nav.parentNode.classList) nav.parentNode.classList.toggle('has-results-nav', show);
    // 標籤文字全是程式裡寫死的字與數字；仍照鐵則 3 escape
    nav.innerHTML = show ? groups.map(g =>
        `<button type="button" class="results-nav-chip" data-group="${escapeHtml(g.key)}">${escapeHtml(g.label)}<span class="results-nav-count">${Number(g.count)}</span></button>`
    ).join('') : '';
}

// 捲到某一類結果（導覽標籤與狀態列的「點此查看 ↓」共用），到了之後短暫標亮
function scrollToResultsGroup(key) {
    const group = collectResultsGroups().find(g => g.key === key);
    if (!group || !group.target) return;
    group.target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    group.target.classList.add('results-group-flash');
    setTimeout(() => group.target.classList.remove('results-group-flash'), 1600);
}

document.addEventListener('click', (e) => {
    const chip = e.target.closest && e.target.closest('.results-nav-chip');
    if (chip) scrollToResultsGroup(chip.dataset.group);
});

// 計算 coupon 的實際回饋率（支援固定+分級回饋率）
async function calculateCouponRate(coupon, card) {
    let rate = coupon.rate;

    // 如果不是 CUBE 卡，直接返回原始 rate
    if (card.id !== 'cathay-cube') {
        return typeof rate === 'number' ? rate : parseFloat(rate);
    }

    // 如果 rate 不是字串，直接返回數字（向下相容）
    if (typeof rate !== 'string') {
        return rate;
    }

    // 取得用戶的 Level 設定
    // 預設級別＝工作表第一個級別（與全站一致；站長 2026-11-10 把 CUBE 預設改為 Level 2）
    const { data: levelSettings } = await resolveCardLevel(card, Object.keys(card.levelSettings)[0]);

    // 處理純 "specialRate" 或 "generalRate" 的情況
    if (rate === 'specialRate') {
        return levelSettings.specialRate || 0;
    }
    if (rate === 'generalRate') {
        return levelSettings.generalRate || 0;
    }

    // 處理 "數字+變數" 的情況（例如 "4.5+specialRate"）
    if (rate.includes('+')) {
        const parts = rate.split('+');
        const fixedRate = parseFloat(parts[0].trim());
        const variableType = parts[1].trim();

        let variableRate = 0;
        if (variableType === 'specialRate') {
            variableRate = levelSettings.specialRate || 0;
        } else if (variableType === 'generalRate') {
            variableRate = levelSettings.generalRate || 0;
        }

        return fixedRate + variableRate;
    }

    // 如果都不是，當成固定數字處理
    return parseFloat(rate);
}

// ========== Placeholder 解析（{rate}、{cap}、{rate_1}、{overseasBonusRate} 等任意欄位）==========
// 三個 parse 函數共用這一個 placeholder 抽取邏輯（原本正則寫了 3 遍）。
// 從 "{欄位名}" 字串取出欄位名，不是 placeholder 格式則回 null。
function extractPlaceholderField(value) {
    if (typeof value !== 'string') return null;
    const m = value.match(/^\{(.+)\}$/);
    return m ? m[1] : null;
}

// 解析 cashbackRates 中的 rate 值（支援數字、{specialRate}、{rate} 等任意 placeholder）
// 註：2026-07 起改為同步函數（原本標成 async 但內部沒有任何非同步操作），
// 既有的 `await parseCashbackRate(...)` 呼叫方式仍完全相容。
function parseCashbackRate(rate, card, levelSettings) {
    // 如果是數字，直接返回
    if (typeof rate === 'number') {
        return rate;
    }

    // 處理 {placeholder} 格式（支援任意欄位名稱）
    const fieldName = extractPlaceholderField(rate);
    if (fieldName) {
        // 只有 hasLevels 的卡片才支援 placeholder
        if (card.hasLevels && levelSettings && levelSettings[fieldName] !== undefined) {
            return levelSettings[fieldName];
        }
        console.warn(`⚠️ ${card.name}: {${fieldName}} 需要 hasLevels=true 且 levelSettings 中有 ${fieldName}`);
        return 0;
    }

    // 其他情況當成數字處理
    return parseFloat(rate);
}

// 同步版本的 rate 解析（用於排序，不需要 card 物件、不顯示警告）
function parseCashbackRateSync(rate, levelData) {
    if (typeof rate === 'number') {
        return rate;
    }

    const fieldName = extractPlaceholderField(rate);
    if (fieldName) {
        return levelData?.[fieldName] || 0;
    }

    return parseFloat(rate) || 0;
}

// 解析 cashbackRates 中的 cap 值（支援數字和 {cap}、{cap_1} 等任意 placeholder）
// 與 rate 的差異：無效值回傳 null（代表無上限），不是 0
function parseCashbackCap(cap, card, levelSettings) {
    // 如果是數字，直接返回
    if (typeof cap === 'number') {
        return cap;
    }

    // 如果是 undefined 或 null，返回 null
    if (cap === undefined || cap === null) {
        return null;
    }

    // 處理 {placeholder} 格式（支援任意欄位名稱）
    const fieldName = extractPlaceholderField(cap);
    if (fieldName) {
        // 只有 hasLevels 的卡片才支援 placeholder
        if (card.hasLevels && levelSettings && levelSettings[fieldName] !== undefined) {
            return levelSettings[fieldName];
        }
        console.warn(`⚠️ ${card.name}: {${fieldName}} 需要 hasLevels=true 且 levelSettings 中有 ${fieldName}`);
        return null;
    }

    // 其他情況當成數字處理
    const parsed = parseInt(cap);
    return isNaN(parsed) ? null : parsed;
}

// 領券的一個商家名稱有沒有對到這次搜尋（2026-11-02 起跟主結果 findMatchingItem 同一套保護）：
//   ・項目包含搜尋詞：3 字以內的英數詞要在字首（shortTermStartsWord；以前搜「ana」會中 jeANAsis）
//   ・搜尋詞包含項目：英文要詞彙邊界（termContainsItemWithBoundary，避免 "singapore" 誤含 "gap"）
//   ・SearchExclusions 工作表的排除照樣生效（以前領券不吃排除）
//   ・精準搜尋時只認全等
function couponMerchantMatches(item, searchVariants, merchantValue, exactOnly) {
    const itemLower = String(item || '').toLowerCase().trim();
    if (!itemLower) return false;
    const searchLower = normalizeQuoteChars(String(merchantValue || '').toLowerCase().trim());
    const excludedFor = key => (searchExclusionMap[key] || []).some(x => String(x).toLowerCase() === itemLower);
    if (excludedFor(searchLower)) return false;
    return searchVariants.some(term => {
        if (excludedFor(term)) return false;
        if (exactOnly) return itemLower === term;
        return (itemLower.includes(term) && shortTermStartsWord(itemLower, term)) || termContainsItemWithBoundary(term, itemLower);
    });
}

// Display coupon cashback results
async function displayCouponCashbacks(amount, merchantValue) {
    couponResultsContainer.innerHTML = '';

    // Get cards to check (user selected or all)
    const cardsToCheck = getCardsForComparison();

    // Collect all coupon cashbacks that match the merchant
    const matchingCoupons = [];

    // Pre-compute search variants once (含 fuzzy 別名，e.g. "711" → ["711","7-eleven"])
    const searchVariants = getAllSearchVariants(merchantValue);
    const couponExact = isExactSearchActive();

    for (const card of cardsToCheck) {
        if (card.couponCashbacks) {
            for (const coupon of card.couponCashbacks) {
                if (!coupon.merchant) continue;
                // Split merchant string into array of individual merchants
                // 防禦：merchant 可能被資料匯出成 number（如 "8000"），String() 避免 .split 崩潰
                const merchantItems = String(coupon.merchant).split(',').map(m => m.trim());

                // Find all matching merchant items
                const matchedMerchants = merchantItems.filter(item =>
                    couponMerchantMatches(item, searchVariants, merchantValue, couponExact));

                // If any merchants matched, add this coupon
                if (matchedMerchants.length > 0) {
                    // 計算實際回饋率（支援分級）
                    const actualRate = await calculateCouponRate(coupon, card);

                    // Apply couponCap: within-cap amount uses the coupon rate,
                    // spending beyond the cap earns the card's basic cashback rate.
                    const capNum = parseFloat(coupon.cap);
                    let potentialCashback;
                    let calculationLayers = null;

                    if (capNum && capNum > 0 && amount > capNum) {
                        const withinCapAmount = capNum;
                        const overflowAmount = amount - capNum;
                        const couponCashback = Math.floor(withinCapAmount * actualRate / 100);
                        // 領券活動的溢出直接用 basicCashback（與 getOverflowRate 現值等價，
                        // 不共用只是避免對 helper 的依賴；領券商家都是國內實體/電商通路）
                        const overflowRate = card.basicCashback || 0;
                        const overflowCashback = Math.floor(overflowAmount * overflowRate / 100);
                        potentialCashback = couponCashback + overflowCashback;
                        calculationLayers = [
                            { name: '領券活動', rate: actualRate, applicableAmount: withinCapAmount, cashback: couponCashback, cap: capNum },
                            { name: '基本回饋', rate: overflowRate, applicableAmount: overflowAmount, cashback: overflowCashback, cap: null }
                        ];
                    } else {
                        potentialCashback = Math.floor(amount * actualRate / 100);
                        calculationLayers = [
                            { name: '領券活動', rate: actualRate, applicableAmount: amount, cashback: potentialCashback, cap: (capNum && capNum > 0) ? capNum : null }
                        ];
                    }

                    matchingCoupons.push({
                        ...coupon,
                        cardName: card.name,
                        cardId: card.id,
                        actualRate: actualRate, // 儲存計算後的實際回饋率
                        potentialCashback: potentialCashback,
                        calculationLayers: calculationLayers,
                        matchedMerchants: matchedMerchants // Store matched merchants
                    });
                }
            }
        }
    }
    
    // If no matching coupons, hide the section
    if (matchingCoupons.length === 0) {
        couponResultsSection.style.display = 'none';
        return;
    }
    
    // Sort by cashback rate (highest first)
    matchingCoupons.sort((a, b) => b.actualRate - a.actualRate);

    // Display coupon results using DocumentFragment
    const fragment = document.createDocumentFragment();
    matchingCoupons.forEach(coupon => {
        const couponElement = createCouponResultElement(coupon, amount);
        fragment.appendChild(couponElement);
    });
    couponResultsContainer.appendChild(fragment);

    couponResultsSection.style.display = 'block';
}

// Display parking benefits
function displayParkingBenefits(merchantValue, cardsToCheck, searchKeywords = null) {
    // Check if benefits data exists
    if (!cardsData || !cardsData.benefits || cardsData.benefits.length === 0) {
        return;
    }

    // 搜尋詞含 fuzzy 別名展開；快捷搜尋時 searchKeywords 是整組關鍵詞（比對規則與選項說明見 findMatchingParkingBenefits）
    const matchingBenefits = findMatchingParkingBenefits(
        searchKeywords || merchantValue, cardsToCheck, { expandAliases: true });

    // If no matches, hide the section
    const parkingSection = document.getElementById('parking-benefits-section');
    const parkingContainer = document.getElementById('parking-benefits-container');

    if (matchingBenefits.length === 0) {
        if (parkingSection) parkingSection.style.display = 'none';
        return;
    }

    // Display parking benefits
    if (!parkingContainer) {
        console.error('❌ parking-benefits-container 元素不存在');
        return;
    }

    parkingContainer.innerHTML = '';
    const fragment = document.createDocumentFragment();

    matchingBenefits.forEach(benefit => {
        const benefitElement = createParkingBenefitElement(benefit);
        fragment.appendChild(benefitElement);
    });

    parkingContainer.appendChild(fragment);
    if (parkingSection) parkingSection.style.display = 'block';
}

// ==========================================
// New Cardholder Promos (search results)
// ==========================================

// Toggle state shared by desktop + mobile checkboxes
let showCardholderPromos = false;

// Wire both desktop and mobile checkboxes; keep them in sync.
// Help popup is shown via CSS (:hover or :focus-within on .promo-help-wrap).
// On touch, tapping outside the wrap blurs the help button so the popup hides.
function setupCardholderPromoToggle() {
    // 2026-07-12 版面重整後桌機/手機共用同一個 checkbox（保留陣列形式與同步邏輯以防未來再分裝置）
    const ids = ['show-promos-checkbox'];
    const onChange = (e) => {
        showCardholderPromos = e.target.checked;
        // Sync the other checkbox so both stay in lockstep
        ids.forEach(id => {
            const cb = document.getElementById(id);
            if (cb && cb !== e.target) cb.checked = showCardholderPromos;
        });
        // Don't auto-recompute — toggle is part of setup, user clicks
        // "計算回饋" to apply. 已經算過時讓計算鈕閃一下提醒（js/home-ui.js「計算鈕提醒」）
        if (typeof nudgeIfCalcConditionsChanged === 'function') nudgeIfCalcConditionsChanged();
    };
    ids.forEach(id => {
        const cb = document.getElementById(id);
        if (cb) cb.addEventListener('change', onChange);
    });

    // Help: click '?' toggles a floating text panel (overlay, doesn't push layout).
    // 一次只開一個說明——開新的先收舊的；點面板外任意處也會收合
    const inlineHelpBtns = [...document.querySelectorAll('.promo-help-inline')];
    const closeAllInlineHelp = () => {
        inlineHelpBtns.forEach(btn => {
            const t = document.getElementById(btn.getAttribute('data-help-target'));
            if (t && !t.hasAttribute('hidden')) {
                t.setAttribute('hidden', '');
                btn.setAttribute('aria-expanded', 'false');
            }
        });
    };
    inlineHelpBtns.forEach(btn => {
        const targetId = btn.getAttribute('data-help-target');
        const text = targetId && document.getElementById(targetId);
        if (!text) return;
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const wasHidden = text.hasAttribute('hidden');
            closeAllInlineHelp();
            text.toggleAttribute('hidden', !wasHidden);
            btn.setAttribute('aria-expanded', String(wasHidden));
        });
    });
    if (inlineHelpBtns.length > 0) {
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.promo-help-text')) closeAllInlineHelp();
        });
    }

    // Desktop help: hover '?' shows a native popover (top-layer, escapes z-index).
    const popoverSupported = typeof HTMLElement.prototype.showPopover === 'function';
    document.querySelectorAll('.promo-help-hover').forEach(btn => {
        const popupId = btn.getAttribute('data-help-target');
        const popup = popupId && document.getElementById(popupId);
        if (!popup) return;

        const positionPopup = () => {
            const rect = btn.getBoundingClientRect();
            popup.style.position = 'fixed';
            popup.style.top = `${rect.bottom + 4}px`;
            popup.style.left = `${rect.left}px`;
            const popupRect = popup.getBoundingClientRect();
            const overflow = popupRect.right - window.innerWidth;
            if (overflow > 0) {
                popup.style.left = `${Math.max(8, rect.left - overflow - 8)}px`;
            }
        };

        const open = () => {
            if (popoverSupported && !popup.matches(':popover-open')) {
                try { popup.showPopover(); positionPopup(); } catch (e) { /* ignore */ }
            }
        };
        const close = () => {
            if (popoverSupported && popup.matches(':popover-open')) {
                try { popup.hidePopover(); } catch (e) { /* ignore */ }
            }
        };

        let leaveTimer = null;
        const cancelLeave = () => { if (leaveTimer) { clearTimeout(leaveTimer); leaveTimer = null; } };
        const scheduleHide = () => {
            cancelLeave();
            leaveTimer = setTimeout(close, 80);
        };

        btn.addEventListener('mouseenter', () => { cancelLeave(); open(); });
        btn.addEventListener('mouseleave', scheduleHide);
        popup.addEventListener('mouseenter', cancelLeave);
        popup.addEventListener('mouseleave', scheduleHide);
        popup.addEventListener('toggle', (e) => {
            if (e.newState === 'open') positionPopup();
        });
    });
}

// Parse a rate string like "5%" or "+3%" into a decimal (0.05).
// Expand a search term to include fuzzy aliases (e.g., 'linepay' ↔ 'line pay').
// 2026-11-02 起直接用主搜尋那支 expandSearchTerms（search-match.js）：以前這裡自己抄一份，
// 沒跟上臺／台視為同字、統一詞同一列互相帶出
function expandSearchTerm(term) {
    const t = String(term || '').toLowerCase().trim();
    return t ? expandSearchTerms(t) : [];
}

// Does a promo's bonus_merchants list match the current search term/keywords?
// Returns true for *all_items if the card has any cashbackRate item matching the search.
function promoMerchantsMatchSearch(promo, card, merchantValue, quickKeywords) {
    if (!promo.bonus_merchants) return false;
    const isGeneral = isGeneralSpendingMarker(promo.bonus_merchants);

    // Build the list of search terms (lowercased + fuzzy variants)
    const rawTerms = [];
    if (Array.isArray(quickKeywords) && quickKeywords.length > 0) {
        quickKeywords.forEach(k => { if (k) rawTerms.push(k); });
    } else if (merchantValue) {
        rawTerms.push(merchantValue);
    }
    if (rawTerms.length === 0) return false;
    const terms = rawTerms.flatMap(expandSearchTerm);
    if (terms.length === 0) return false;
    // *general：一般消費都算，有搜尋就符合
    if (isGeneral) return true;

    // Resolve actual merchants list (handles *all_items)
    const merchants = expandPromoMerchants(promo, card);
    if (!merchants || merchants.length === 0) return false;

    // Substring match either way (also against each merchant's fuzzy variants)；精準搜尋時只認全等（2026-11-02）
    const exactOnly = !(Array.isArray(quickKeywords) && quickKeywords.length > 0) && isExactSearchActive();
    return merchants.some(m => {
        const ml = String(m).toLowerCase();
        const mlVariants = expandSearchTerm(ml);
        return terms.some(t => mlVariants.some(mv => exactOnly ? mv === t : (mv.includes(t) || t.includes(mv))));
    });
}

// Format bonus_rate for display: handle both '10%' strings and 0.1 decimals
// (Google Sheets percentage cells come through Apps Script as decimal numbers).
// Convert a promo bonus_rate to a decimal multiplier (0.1 for 10%).
// Accepts numbers (0.1 or 10) or strings ("10%", "10", "0.1").
function promoBonusRateToDecimal(rate) {
    if (rate == null || rate === '') return null;
    let n;
    if (typeof rate === 'number') {
        n = rate;
    } else {
        const s = String(rate).trim().replace('%', '');
        n = parseFloat(s);
    }
    if (isNaN(n)) return null;
    return n < 1 ? n : n / 100;
}

// Compute bonus cashback amount for a promo given the consumption amount.
// bonus_cap is a spend cap (回饋消費上限): spend above the cap earns only the
// card's basicCashback rate, matching how regular / designated-merchant rewards
// are calculated elsewhere.
function computePromoBonusAmount(promo, card, amount) {
    const rate = promoBonusRateToDecimal(promo.bonus_rate);
    if (rate == null || rate <= 0) return null;
    const amt = Number(amount);
    if (!isFinite(amt) || amt <= 0) return null;
    const hasCap = typeof promo.bonus_cap === 'number' && !isNaN(promo.bonus_cap);
    const cap = hasCap ? Number(promo.bonus_cap) : Infinity;
    const eligibleSpend = Math.min(amt, cap);
    const excessSpend = Math.max(0, amt - cap);
    const basicRate = (card && typeof card.basicCashback === 'number') ? card.basicCashback / 100 : 0;
    const cashback = eligibleSpend * rate + excessSpend * basicRate;
    return Math.round(cashback);
}

function formatBonusRate(rate) {
    if (rate == null || rate === '') return '';
    if (typeof rate === 'number') {
        // Decimal like 0.1 → '10%'; values >=1 treated as already-percentage (10 → '10%')
        const pct = rate < 1 ? rate * 100 : rate;
        const formatted = Number.isInteger(pct) ? String(pct) : pct.toFixed(1);
        return `${formatted}%`;
    }
    const s = String(rate).trim();
    if (!s) return '';
    if (s.includes('%')) return s;
    const n = parseFloat(s);
    if (!isNaN(n)) {
        const pct = n < 1 ? n * 100 : n;
        const formatted = Number.isInteger(pct) ? String(pct) : pct.toFixed(1);
        return `${formatted}%`;
    }
    return s;
}

// Build the highlighted detail rows for a single promo.
// Each row: { label, value, extra? }. 'value' renders with .cashback-amount;
// 'extra' (e.g. voucher_usage) renders inline in default colour next to value.
function buildPromoDetailRows(promo, card, amount, bonusApplies) {
    const rows = [];

    if (promo.gift_content) {
        rows.push({ label: '首刷禮', value: promo.gift_content, multiline: true });
    }

    if (promo.voucher_amount) {
        rows.push({
            label: '定額回饋',
            value: `NT$${Math.round(Number(promo.voucher_amount)).toLocaleString()}`,
            extra: promo.voucher_usage || ''
        });
    }

    if (bonusApplies && (promo.bonus_rate != null && promo.bonus_rate !== '')) {
        rows.push({ label: '回饋率', value: formatBonusRate(promo.bonus_rate) });
    }

    return rows;
}

// Does a card match the current merchant search? (used to decide whether to
// show its promos at all). A card matches if any of its cashbackRates items
// substring-matches the search term or any quick-search keyword.
// Render new cardholder promos below the regular results.
// Filters: card in cardsInComparison, NOT in myOwnedCards, has matching active promo.
function displayCardholderPromos(merchantValue, amount, quickKeywords) {
    const section = document.getElementById('cardholder-promos-section');
    const container = document.getElementById('cardholder-promos-container');
    if (!section || !container) return;

    container.innerHTML = '';

    if (!showCardholderPromos) {
        section.style.display = 'none';
        return;
    }

    if (!cardsData || !cardsData.newCardholderPromos || cardsData.newCardholderPromos.length === 0) {
        section.style.display = 'none';
        return;
    }

    // Candidate cards: in comparison AND not owned. Whether each promo
    // shows is decided by promoMerchantsMatchSearch below.
    const candidateCards = getCardsForComparison().filter(c => !myOwnedCards.has(c.id));

    const fragment = document.createDocumentFragment();
    let renderedCount = 0;

    candidateCards.forEach(card => {
        const promos = getActiveCardholderPromos(card.id);
        if (promos.length === 0) return;

        promos.forEach(promo => {
            // Strict rule: only show a promo if its bonus_merchants matches
            // the current search (incl. fuzzy aliases and *all_items expansion).
            if (!promoMerchantsMatchSearch(promo, card, merchantValue, quickKeywords)) return;

            // Build highlight rows (gift / voucher / bonus_rate); skip if empty.
            const rows = buildPromoDetailRows(promo, card, amount, true);
            if (rows.length === 0) return;

            // Identify which merchants from bonus_merchants actually matched the search
            const rawTerms = (Array.isArray(quickKeywords) && quickKeywords.length > 0)
                ? quickKeywords
                : [merchantValue || ''];
            const expandedTerms = rawTerms.flatMap(expandSearchTerm);
            const matchedMerchants = isGeneralSpendingMarker(promo.bonus_merchants)
                ? [GENERAL_SPENDING_LABEL]
                : expandPromoMerchants(promo, card).filter(m => {
                    const ml = String(m).toLowerCase();
                    const mlVariants = expandSearchTerm(ml);
                    return expandedTerms.some(t => mlVariants.some(mv => mv.includes(t) || t.includes(mv)));
                });

            const el = createCardholderPromoElement(card, promo, rows, matchedMerchants, { amount });
            fragment.appendChild(el);
            renderedCount++;
        });
    });

    if (renderedCount === 0) {
        section.style.display = 'none';
        return;
    }

    container.appendChild(fragment);
    section.style.display = 'block';
}

// 新戶活動的期間文字（搜尋結果的 createCardholderPromoElement 與詳情頁票券共用）：
// 「開始~結束」、只有結束日＝「~結束」、都沒有＝「不限期」
function formatPromoPeriod(promo) {
    return (promo.period_start || promo.period_end)
        ? `${promo.period_start || ''}${promo.period_start && promo.period_end ? '~' : (promo.period_end ? '~' : '')}${promo.period_end || ''}`.trim()
        : '不限期';
}

// 新戶活動的時間狀態（搜尋結果的 createCardholderPromoElement 與詳情頁票券 renderPromoTicket 共用）。
// 回傳 { kind: 'upcoming' | 'ending' | '', days }：
//   upcoming＝尚未開始（days＝幾天後開始，0＝今天）；ending＝進行中且 14 天內結束（days＝剩幾天，0＝今天截止）
// promo 日期已是 ISO YYYY-MM-DD；舊格式（斜線）轉 ISO 後再比
function getPromoTimeBadge(promo) {
    const isoStart = promo.period_start
        ? (promo.period_start.includes('-') ? promo.period_start : slashDateToISO(promo.period_start))
        : '';
    const isoEnd = promo.period_end
        ? (promo.period_end.includes('-') ? promo.period_end : slashDateToISO(promo.period_end))
        : '';
    let promoStatus = getRateStatus(isoStart, isoEnd);
    // getRateStatus 對「只有開始日、沒有結束日」回 'always'，這裡補判尚未開始的情況
    if (promoStatus === 'always' && isoStart && isoStart > getTaiwanToday()) {
        promoStatus = 'upcoming';
    }
    if (promoStatus === 'upcoming' && isoStart) {
        const daysUntil = getDaysUntilStart(isoStart);
        if (daysUntil != null) return { kind: 'upcoming', days: daysUntil };
    } else if (promoStatus === 'active' && isoEnd && isEndingSoon(isoEnd, 14)) {
        const daysUntil = getDaysUntilEnd(isoEnd);
        if (daysUntil != null) return { kind: 'ending', days: daysUntil };
    }
    return { kind: '', days: null };
}

// Build the DOM element for a single cardholder promo result.
// Display order:
//   (卡名) → new_customer_summary → 重點 detail rows + 回饋消費上限(若有)
//   → 匹配項目 + 活動期間 (small, .matched-merchant style)
// Reuses .card-result / .card-details / .detail-item for visual parity.
// opts.hideCardName: omit the card name (used on the card detail page where
// the modal title already shows the card name).
function createCardholderPromoElement(card, promo, rows, matchedMerchants, opts = {}) {
    const el = document.createElement('div');
    el.className = 'card-result cardholder-promo-item fade-in';

    // First-spend gift image (detail page only): show when this is a 贈品 promo
    // and an image URL is provided in the sheet. Desktop floats it to the right;
    // mobile drops it full-width between the summary and the detail rows.
    const giftImageHtml = (opts.showExtras
        && Array.isArray(promo.promo_types) && promo.promo_types.some(t => t === '贈品' || t === '首刷禮')
        && promo.gift_image_url)
        ? `<img class="promo-gift-image" src="${escapeHtml(promo.gift_image_url)}" alt="首刷禮圖片" loading="lazy" onerror="this.style.display='none'">`
        : '';
    if (giftImageHtml) el.className += ' has-gift';

    const summary = promo.new_customer_summary || '';

    const period = formatPromoPeriod(promo);

    // Upcoming / ending-soon badges (same logic as card activities)——判斷邏輯抽成 getPromoTimeBadge()，
    // 詳情頁的票券（js/card-detail.js）共用同一份判斷；這裡的輸出文字不變
    let promoBadgeHtml = '';
    const timeBadge = getPromoTimeBadge(promo);
    if (timeBadge.kind === 'upcoming') {
        const daysText = timeBadge.days === 0 ? '今天開始' : `${timeBadge.days}天後`;
        promoBadgeHtml = ` <span class="upcoming-badge">即將開始 (${daysText})</span>`;
    } else if (timeBadge.kind === 'ending') {
        const daysText = timeBadge.days === 0 ? '今天截止' : `剩 ${timeBadge.days} 天`;
        promoBadgeHtml = ` <span class="ending-soon-badge">${daysText}</span>`;
    }

    const merchantsText = matchedMerchants && matchedMerchants.length > 0
        ? matchedMerchants.join('、')
        : '不限通路';

    const renderRow = (r) => `
        <div class="detail-item">
            <div class="detail-label">${escapeHtml(r.label)}</div>
            <div class="detail-value">
                <span class="cashback-amount">${r.multiline ? escapeHtmlMultiline(r.value) : escapeHtml(r.value)}</span>${r.extra ? ' ' + escapeHtml(r.extra) : ''}
            </div>
        </div>
    `;
    const renderPlainRow = (label, value) => `
        <div class="detail-item">
            <div class="detail-label">${escapeHtml(label)}</div>
            <div class="detail-value">${escapeHtml(value)}</div>
        </div>
    `;

    // Group rows: gift / voucher are full-width; bonus_rate pairs side-by-side
    // with the bonus_cap row when both exist.
    const bonusRateRow = rows.find(r => r.label === '回饋率');
    const fullWidthRows = rows.filter(r => r !== bonusRateRow);
    const hasCap = typeof promo.bonus_cap === 'number' && !isNaN(promo.bonus_cap);
    const capValue = hasCap ? `NT$${Math.round(Number(promo.bonus_cap)).toLocaleString()}` : '';

    // Search-result mode: compute and show the bonus cashback amount between rate and cap.
    const showAmount = !opts.showExtras && bonusRateRow;
    let amountRowHtml = '';
    if (showAmount) {
        const amt = computePromoBonusAmount(promo, card, opts.amount);
        if (amt != null) {
            amountRowHtml = `
                <div class="detail-item">
                    <div class="detail-label">回饋金額</div>
                    <div class="detail-value"><span class="cashback-amount">NT$${amt.toLocaleString()}</span></div>
                </div>`;
        }
    }

    const fullWidthHtml = fullWidthRows.map(renderRow).join('');
    let bonusGroupHtml = '';
    if (bonusRateRow && hasCap) {
        bonusGroupHtml = `<div class="promo-bonus-row">
            ${renderRow(bonusRateRow)}
            ${amountRowHtml}
            ${renderPlainRow('回饋消費上限', capValue)}
        </div>`;
    } else if (bonusRateRow) {
        bonusGroupHtml = renderRow(bonusRateRow) + amountRowHtml;
    } else if (hasCap) {
        bonusGroupHtml = renderPlainRow('回饋消費上限', capValue);
    }

    const highlightRowsHtml = fullWidthHtml + bonusGroupHtml;
    const capRowHtml = '';  // already merged into bonusGroupHtml above

    // Detail page shows extra context (notes); search results don't
    const notesHtml = (opts.showExtras && promo.notes)
        ? `<div class="matched-merchant">備註: ${escapeHtml(promo.notes)}</div>`
        : '';

    // Promo type chips — always an inline chips row under the header.
    // (右上角 corner chip 已於 2026-07-15 移除：手機上會和卡名旁的立即申辦 pill 重疊)
    let chipsHtml = '';
    if (Array.isArray(promo.promo_types) && promo.promo_types.length > 0) {
        const chips = promo.promo_types
            .map(t => `<span class="promo-type-chip promo-type-${promoTypeClass(t)}">${escapeHtml(t)}</span>`)
            .join('');
        chipsHtml = `<div class="promo-type-chips">${chips}</div>`;
    }

    // Apply CTA link (search results only) — small "立即申辦" pill next to card name
    let applyCtaBtnHtml = '';
    if (!opts.showExtras) {
        const applyCta = cardsData && cardsData.cardApplyCtas && cardsData.cardApplyCtas[card.id];
        // 鐵則 3：動態 href 先 sanitizeUrl（escapeHtml 擋不住 javascript: scheme）
        const applyLink = applyCta ? sanitizeUrl(applyCta.link) : '';
        if (applyLink) {
            applyCtaBtnHtml = `<a class="promo-apply-cta-btn" href="${escapeHtml(applyLink)}" target="_blank" rel="noopener noreferrer" data-card-id="${escapeHtml(card.id)}" data-card-name="${escapeHtml(card.name)}">立即申辦<svg class="promo-apply-cta-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 2H2a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V7"/><path d="M8 1h3v3"/><path d="M11 1 6 6"/></svg></a>`;
        }
    }

    const cardHeaderHtmlWithCta = opts.hideCardName ? '' : `
        <div class="card-header">
            <div class="card-name-with-pin">
                <h3 class="card-name"><span class="card-name-link" data-card-id="${escapeHtml(card.id)}" role="button" tabindex="0" title="查看卡片詳情">${escapeHtml(card.name)}</span></h3>
                ${applyCtaBtnHtml}
            </div>
        </div>`;

    el.innerHTML = `
        ${cardHeaderHtmlWithCta}
        ${chipsHtml}
        ${summary ? `<div class="promo-summary">${escapeHtml(summary)}</div>` : ''}
        ${giftImageHtml}
        <div class="card-details">
            ${highlightRowsHtml}
            ${capRowHtml}
        </div>
        ${promo.promo_condition ? `<div class="matched-merchant promo-condition"><div class="promo-condition-label">達成條件</div><div class="promo-condition-text">${escapeHtmlMultiline(promo.promo_condition)}</div></div>` : ''}
        <div class="matched-merchant">${renderInfoRow('匹配通路', `<strong>${escapeHtml(merchantsText)}</strong>`)}</div>
        <div class="matched-merchant">${renderInfoRow('活動期間', `${escapeHtml(period)}${promoBadgeHtml}`)}</div>
        ${notesHtml}
    `;
    return el;
}

// Map a promo type label (贈品 / 回饋加碼 / 定額回饋) to a CSS modifier
// 定額抵用＝舊標籤，資料裡可能還有殘留，兩個都收
function promoTypeClass(label) {
    if (label === '贈品' || label === '首刷禮') return 'gift';
    if (label === '回饋加碼') return 'bonus';
    if (label === '定額抵用' || label === '定額回饋') return 'voucher';
    return 'default';
}

function escapeHtml(s) {
    if (s == null) return '';
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// Like escapeHtml but preserves manual line breaks (Alt+Enter in Sheets ->
// \n) by converting them to <br>. Use for free-text fields that should keep
// their multi-line formatting (gift_content, promo_condition).
function escapeHtmlMultiline(s) {
    return escapeHtml(s).replace(/\r\n|\r|\n/g, '<br>');
}

// 外部連結防護：只允許 http/https 開頭的網址，杜絕 javascript: 等危險 scheme
// 被塞進 href（連結值來自 Google Sheets 資料，多一層保險）。不合法時回傳空字串，
// 呼叫端拿到空字串就不要渲染該連結。
function sanitizeUrl(url) {
    if (typeof url !== 'string') return '';
    const trimmed = url.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : '';
}

// 詳情頁頁籤（2026-11-17 取代原本的八顆錨點導覽 #card-detail-nav）：
//   回饋（指定通路＋即將開始＋一般回饋）／領券・停車／新戶活動／個人設定（桌機常駐左欄，不顯示這個頁籤）。
//   一次只顯示一個頁籤的內容；頁籤帶筆數（個人設定不帶）；該頁籤底下沒有任何內容就不顯示。
//
// ⚠️ 有沒有內容依各區 DOM 的狀態判斷（computed display ＋ textContent），不依賴版面尺寸——
//    沒被選中的頁籤是 display:none，量到的尺寸一律是 0。需要量尺寸的（條件列「展開」鈕）
//    在頁籤顯示出來之後才跑（selectCardDetailTab 裡的 initConditionClamps）。
// ⚠️ 要「落在某區塊」的呼叫端（側欄最近異動、embed 的 section、搜尋提示）一律走
//    cardDetailGoToSection(sectionId)：它找出「包含該區塊的頁籤」、切過去、再捲到位。
//    不要再用 section id 去找導覽鈕（那些鈕已經不存在）。
let _cardDetailHeaderObserver = null;   // 頁首／頁籤列高度 → CSS 變數（見 syncDetailBarHeights）
let _cdFabScrollHandler = null;
let _cdScrollEl = null;
let _cdActiveTab = 'rates';

const CD_TAB_SECTIONS = {
    rates: ['card-special-section', 'card-upcoming-section', 'card-basic-cashback-section', 'card-basic-exclusions-section'],
    coupon: ['card-coupon-section', 'card-benefits-section'],
    promo: ['card-promos-section'],
    set: ['card-personal-section']
};
const CD_DESKTOP_MQ = '(min-width: 1025px)';
const isCardDetailDesktop = () => window.matchMedia(CD_DESKTOP_MQ).matches;

function cdSectionHasContent(id) {
    const el = document.getElementById(id);
    if (!el) return false;
    // 搜尋時被收起的區（_searchHidden）原本是有內容的
    if (getComputedStyle(el).display === 'none' && !el._searchHidden) return false;
    return el.textContent.trim().length > 0;
}

// 各頁籤的筆數：回饋＝三區的「回饋率列數」（2026-11-17 起一張卡可有好幾列，不是卡片數）；領券・停車＝領券卡＋停車折抵項目；新戶活動＝活動卡（不含申辦 CTA 盒和外籍說明）
function cdTabCount(name) {
    const count = (sel) => document.querySelectorAll(sel).length;
    if (name === 'rates') {
        return count('#card-special-cashback .cd-rr, #card-upcoming-cashback .cd-rr, #card-basic-cashback .cd-rr');
    }
    if (name === 'coupon') {
        return count('#card-coupon-cashback .cashback-detail-item, #card-benefits-content .cashback-detail-item');
    }
    if (name === 'promo') {
        return count('#card-promos-content > *:not(.card-apply-cta):not(.cd-foreign)');
    }
    return 0;
}

// 重算每個頁籤的筆數與顯示與否（渲染完、CUBE 切級別後都要跑）。目前選中的頁籤變得沒內容就退回「回饋」
function refreshCardDetailTabs() {
    const tabsEl = document.getElementById('card-detail-tabs');
    if (!tabsEl) return;
    const tabs = Array.from(tabsEl.querySelectorAll('.cd-tab'));
    const visible = [];
    tabs.forEach(btn => {
        const name = btn.dataset.tab;
        // 個人設定本身就是窗格（沒被選中時有 hidden），不能用 computed display 判斷；它一直有內容（額度、筆記）
        const has = name === 'set' || (CD_TAB_SECTIONS[name] || []).some(cdSectionHasContent);
        btn.hidden = !has;
        const n = btn.querySelector('.cd-tab-n');
        if (n) {
            const c = has && name !== 'set' ? cdTabCount(name) : 0;
            n.textContent = c > 0 ? String(c) : '';
        }
        btn.classList.remove('cd-tab-first', 'cd-tab-last');
        // 桌機不顯示「個人設定」頁籤（CSS 隱藏），不算進首尾
        if (has && !(name === 'set' && isCardDetailDesktop())) visible.push(btn);
    });
    if (visible.length) {
        visible[0].classList.add('cd-tab-first');
        visible[visible.length - 1].classList.add('cd-tab-last');
    }
    const active = tabs.find(b => b.dataset.tab === _cdActiveTab);
    if (!active || active.hidden) selectCardDetailTab('rates', { noScroll: true });
}

// 切換頁籤：只顯示對應內容。桌機沒有「個人設定」頁籤（常駐左欄），選它等於選「回饋」
function selectCardDetailTab(name, opts = {}) {
    if (name === 'set' && isCardDetailDesktop()) name = 'rates';
    _cdActiveTab = name;
    const tabsEl = document.getElementById('card-detail-tabs');
    if (tabsEl) {
        tabsEl.querySelectorAll('.cd-tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
    }
    document.querySelectorAll('#card-detail-modal .cd-pan').forEach(p => { p.hidden = p.dataset.pan !== name; });
    // 手機「個人設定」頁籤不顯示浮動申辦膠囊（會蓋住開關與筆記輸入框）。用 class 而不是 hidden：
    // hidden 由 refreshCardDetailApply 管（持卡人／沒連結），兩者分開才不會互相蓋掉
    const fab = document.getElementById('card-detail-apply-bar');
    if (fab) fab.classList.toggle('is-off-tab', name === 'set');

    // 剛顯示出來的頁籤才量得到條件文字有沒有被截斷
    const pan = document.querySelector(`#card-detail-modal .cd-pan[data-pan="${name}"]`);
    if (pan && typeof initConditionClamps === 'function') {
        pan.querySelectorAll('[id$="-cashback"]').forEach(c => initConditionClamps(c));
        // 同方案卡：適用通路收三行、條件一行省略（這時才量得到寬度）
        if (typeof cdFitAll === 'function') pan.querySelectorAll('[id$="-cashback"], #card-promos-content').forEach(c => cdFitAll(c));
    }

    // 手機：已經捲過摘要的話，讓新頁籤的內容從頁籤列正下方開始（不留在上一個頁籤的捲動位置）
    if (!opts.noScroll && _cdScrollEl) {
        const layout = document.querySelector('#card-detail-modal .cd-layout');
        const stacked = layout && getComputedStyle(layout).display === 'contents';
        const sum = document.getElementById('card-basic-info-section');
        const limit = stacked && sum ? sum.offsetHeight : 0;
        if (_cdScrollEl.scrollTop > limit) _cdScrollEl.scrollTop = limit;
    }
}
window.selectCardDetailTab = selectCardDetailTab;

// 落在某個區塊：切到包含它的頁籤，再捲到它在頁籤列下方的位置。
// 側欄「最近異動」→ card-changelog-section（同時展開清單）；embed 的 section → card-special-section（捲到搜尋框）
function cardDetailGoToSection(sectionId) {
    const section = document.getElementById(sectionId);
    if (!section) return;
    const pane = section.closest('.cd-pan');
    const name = pane ? pane.dataset.pan : 'rates';
    const tabBtn = document.getElementById('cd-tab-' + name);
    selectCardDetailTab(tabBtn && !tabBtn.hidden ? name : 'rates', { noScroll: true });
    if (sectionId === 'card-changelog-section') {
        setCardDetailChangelogOpen(true);
        markCardDetailChangelogArrival();   // 標出點進來的那一則（固定標記，不靠動畫；見該函數）
    }

    const scroller = _cdScrollEl || document.getElementById('card-detail-scroll');
    if (!scroller || (name === 'set' && isCardDetailDesktop())) return;
    const target = sectionId === 'card-special-section' ? (document.getElementById('cd-bar') || section) : section;
    requestAnimationFrame(() => {
        if (target.getBoundingClientRect().height === 0 && target.getClientRects().length === 0) return;
        const top = document.querySelector('#card-detail-modal .cd-top');
        const bar = document.querySelector('#card-detail-modal .cd-tabsbar');
        const sticky = (top ? top.offsetHeight : 0) + (bar ? bar.offsetHeight : 0);
        const delta = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - sticky - 8;
        scroller.scrollTop = Math.max(0, scroller.scrollTop + delta);
    });
}
window.cardDetailGoToSection = cardDetailGoToSection;

function setupCardDetailNav(modalContent, opts = {}) {
    const tabsEl = document.getElementById('card-detail-tabs');
    if (!tabsEl || !modalContent) return;
    _cdScrollEl = modalContent;

    // 頁首／頁籤列的高度寫進 CSS 變數：頁籤列 sticky 的 top ＝ 頁首高度，桌機左欄 sticky 的 top ＝ 兩者相加。
    // ⚠️ 頁首高度會變（長卡名換行、卡名行數、轉向、視窗縮放），只量開啟當下一次不夠——
    //    用 ResizeObserver 持續同步（寫入前比對舊值，避免 observer 自己觸發自己；見 ui-display.md 第 11 節「量測」）
    const topBar = modalContent.querySelector('.cd-top');
    const tabsBar = modalContent.querySelector('.cd-tabsbar');
    if (_cardDetailHeaderObserver) {
        _cardDetailHeaderObserver.disconnect();
        _cardDetailHeaderObserver = null;
    }
    const syncBarHeights = () => {
        [['--pmc-detail-header-h', topBar], ['--cd-tabs-h', tabsBar]].forEach(([name, el]) => {
            if (!el) return;
            const px = el.offsetHeight + 'px';
            if (modalContent.style.getPropertyValue(name) !== px) modalContent.style.setProperty(name, px);
        });
    };
    syncBarHeights();
    if (typeof ResizeObserver === 'function') {
        _cardDetailHeaderObserver = new ResizeObserver(syncBarHeights);
        if (topBar) _cardDetailHeaderObserver.observe(topBar);
        if (tabsBar) _cardDetailHeaderObserver.observe(tabsBar);
    }

    // 手機浮動申辦膠囊：捲動超過約 150px 縮成右下角，回到頂端再展開（桌機不顯示膠囊，class 照切無妨）
    const fab = document.getElementById('card-detail-apply-bar');
    if (_cdFabScrollHandler) modalContent.removeEventListener('scroll', _cdFabScrollHandler);
    // 縮成右下角時文字整個藏起來，展開中的信任文字也一起收回（setCardDetailApplyTrustOpen，js/card-detail.js）
    _cdFabScrollHandler = () => {
        if (!fab) return;
        const min = modalContent.scrollTop > 150;
        fab.classList.toggle('is-min', min);
        if (min && fab.classList.contains('is-open') && typeof setCardDetailApplyTrustOpen === 'function') setCardDetailApplyTrustOpen(false);
    };
    modalContent.addEventListener('scroll', _cdFabScrollHandler, { passive: true });
    _cdFabScrollHandler();

    tabsEl.querySelectorAll('.cd-tab').forEach(btn => {
        btn.onclick = () => selectCardDetailTab(btn.dataset.tab);
    });

    // 視窗在桌機／手機之間切換（轉向、縮放）：「個人設定」頁籤的去留跟著變
    if (!tabsEl._cdMq) {
        tabsEl._cdMq = window.matchMedia(CD_DESKTOP_MQ);
        const onChange = () => {
            if (document.getElementById('card-detail-modal').style.display !== 'flex') return;
            refreshCardDetailTabs();
            selectCardDetailTab(_cdActiveTab, { noScroll: true });
        };
        if (tabsEl._cdMq.addEventListener) tabsEl._cdMq.addEventListener('change', onChange);
        else if (tabsEl._cdMq.addListener) tabsEl._cdMq.addListener(onChange);
    }

    if (!opts.keepTab) _cdActiveTab = 'rates';
    refreshCardDetailTabs();
    selectCardDetailTab(_cdActiveTab, { noScroll: true });
}

// 詳情頁「新戶活動」頁籤的外籍說明一行；沒有資料回 null。文字全走 textContent（沒有 innerHTML）
const CD_FOREIGNER_TEXT = {
    '可辦': { cls: 'yes', text: '外籍人士可申辦' },
    '有條件': { cls: 'cond', text: '外籍人士有條件可申辦' },
    '不可辦': { cls: 'no', text: '外籍人士目前無法申辦' },
    '未確認': { cls: 'unknown', text: '外籍人士能否申辦，官網未載明，建議先問客服' }
};
function cdForeignerLine(card) {
    const info = card && CD_FOREIGNER_TEXT[String(card.foreignerEligibility || '').trim()];
    if (!info) return null;
    const el = document.createElement('div');
    el.className = 'cd-foreign cd-foreign--' + info.cls;
    const head = document.createElement('div');
    head.className = 'cd-foreign-head';
    head.textContent = info.text;
    el.appendChild(head);
    const note = String(card.foreignerNote || '').trim();
    if (note) {
        const noteEl = document.createElement('div');
        noteEl.className = 'cd-foreign-note';
        noteEl.textContent = note;
        el.appendChild(noteEl);
    }
    const src = document.createElement('div');
    src.className = 'cd-foreign-src';
    src.textContent = '整理自各銀行官網，申辦前以銀行為準';
    el.appendChild(src);
    return el;
}

// Render new cardholder promos in the card detail modal.
// Hidden entirely (header included) when user owns this card.
function renderCardDetailPromos(card) {
    const section = document.getElementById('card-promos-section');
    const content = document.getElementById('card-promos-content');
    if (!section || !content) return;

    content.innerHTML = '';
    const footEl = document.getElementById('card-promos-foot');   // 多筆活動共用的「新戶資格」（renderCardDetailPromoTickets 寫入）
    if (footEl) footEl.innerHTML = '';
    content.classList.remove('cd-promos-multi');

    // Regulatory warning（謹慎理財、信用至上）；hidden until we
    // actually render promo cards below.
    const disclaimerEl = document.getElementById('card-promo-disclaimer');
    if (disclaimerEl) disclaimerEl.style.display = 'none';

    const promos = getActiveCardholderPromos(card.id);
    const applyCta = cardsData && cardsData.cardApplyCtas && cardsData.cardApplyCtas[card.id];
    const hasCta = !!(applyCta && (applyCta.text || applyCta.link));

    if (promos.length === 0 && !hasCta) {
        section.style.display = 'none';
        return;
    }

    // 申辦列（桌機；手機由 CSS 整個隱藏、改用浮動膠囊 .cd-fab）。2026-11-22 站長：比照手機膠囊的
    // 白底膠囊（禮物圖示＋文字＋亮黃鈕），下方一行信任文字（cdApplyTrustText，js/card-detail.js）。
    // 文字用 applyCta.text 而不是手機膠囊的「首刷禮 NT$500」——正下方的票券已經用大字寫了金額，再寫一次是重複。
    // ⚠️ 按鈕保留 card-apply-cta-btn class：GA4 button_type 'card_apply' 靠它認（js/quick-options-misc.js）
    if (hasCta) {
        const ctaEl = document.createElement('div');
        ctaEl.className = 'card-apply-cta';
        const pill = document.createElement('div');
        pill.className = 'card-apply-cta-pill';
        // 禮物圖示與手機膠囊同一組（index.html #card-detail-apply-bar 的 .cd-gift）；常數字串，沒有動態內容
        const gift = document.createElement('span');
        gift.className = 'cd-gift';
        gift.setAttribute('aria-hidden', 'true');
        gift.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8h14v-8M12 8v12M12 8c-1.5-4-6-3.5-5-1 .6 1.3 3 1 5 1Zm0 0c1.5-4 6-3.5 5-1-.6 1.3-3 1-5 1Z"/></svg>';
        pill.appendChild(gift);
        const textSpan = document.createElement('span');
        textSpan.className = 'card-apply-cta-text';
        textSpan.textContent = applyCta.text || '';
        pill.appendChild(textSpan);
        const ctaLink = sanitizeUrl(applyCta.link);
        if (ctaLink) {
            const btn = document.createElement('a');
            btn.className = 'cd-apply-btn card-apply-cta-btn';
            btn.href = ctaLink;
            btn.target = '_blank';
            btn.rel = 'noopener noreferrer';
            btn.textContent = '立即申辦';
            btn.dataset.cardId = card.id;
            btn.dataset.cardName = card.name;
            pill.appendChild(btn);
        }
        ctaEl.appendChild(pill);
        const trust = ctaLink && typeof cdApplyTrustText === 'function' ? cdApplyTrustText(ctaLink, card) : '';
        if (trust) {
            const trustEl = document.createElement('p');
            trustEl.className = 'card-apply-cta-trust';
            trustEl.textContent = trust;
            ctaEl.appendChild(trustEl);
        }
        content.appendChild(ctaEl);
    }

    // 外籍人士能不能辦（2026-12-12 站長選定位置：申辦列正下方）。資料＝Cards Data 的 foreignerEligibility＋foreignerNote；
    // 管理視窗的篩選只分可以／不可以（isForeignerApplicable，js/cards-modals.js），條件文字只在這裡寫。
    // 不是活動卡：cdTabCount 不算它；手機上申辦列隱藏後它仍顯示（只有申辦列＋這行時整區照舊隱藏，見 styles.css）
    const foreignEl = cdForeignerLine(card);
    if (foreignEl) content.appendChild(foreignEl);

    if (promos.length === 0) {
        // CTA-only case: nothing more to render but keep section visible.
        section.style.display = 'block';
        return;
    }

    // Use current amount-input value for bonus calculation; fall back to 1000.
    const amountInputEl = document.getElementById('amount-input');
    const amount = amountInputEl && amountInputEl.value !== '' ? parseFloat(amountInputEl.value) : 1000;

    // 2026-11-17 起詳情頁每筆活動畫成一張「票券」（renderCardDetailPromoTickets，js/card-detail.js），
    // 不再借用搜尋結果的活動卡（createCardholderPromoElement 只剩搜尋結果在用，輸出不變）。
    // 哪些活動會畫沿用舊規則：buildPromoDetailRows 沒有任何列（沒有首刷禮／定額回饋／回饋率）的整筆略過
    const items = [];
    promos.forEach(promo => {
        // In detail page, no merchant search context — show bonus regardless.
        const bonusApplies = !!promo.bonus_rate;

        const rows = buildPromoDetailRows(promo, card, amount, bonusApplies);
        if (rows.length === 0) return;

        // Show all bonus_merchants (or "本卡所有指定通路" for *all_items, "一般消費" for *general)
        let merchantList = [];
        if (promo.bonus_merchants) {
            if (isGeneralSpendingMarker(promo.bonus_merchants)) {
                merchantList = ['一般消費'];
            } else if (isAllItemsMarker(promo.bonus_merchants)) {
                merchantList = ['本卡所有指定通路'];
            } else {
                merchantList = expandPromoMerchants(promo, card);
            }
        }
        items.push({ promo, merchantList });
    });

    if (items.length === 0) {
        if (hasCta) {
            section.style.display = 'block';
        } else {
            section.style.display = 'none';
        }
        return;
    }

    // Promo cards exist → reveal the warning（謹慎理財、信用至上；2026-11-17 起在活動區最下面）
    if (disclaimerEl) disclaimerEl.style.display = 'block';

    renderCardDetailPromoTickets(card, items);
    section.style.display = 'block';
}

// Create parking benefit element
function createParkingBenefitElement(benefit) {
    const benefitDiv = document.createElement('div');
    benefitDiv.className = 'parking-benefit-item fade-in';

    // Find card name
    const card = cardsData.cards.find(c => c.id === benefit.id);
    const cardName = card ? card.name : benefit.id;

    benefitDiv.innerHTML = `
        <div class="parking-header">
            <div class="parking-card-name">${cardName}</div>
        </div>
        <div class="parking-benefit-highlight">
            ${benefit.benefit_desc}
        </div>
        <div class="parking-details">
            <div class="parking-detail-item">
                <span class="parking-label">地點：</span>
                <span class="parking-value parking-merchants-highlight">${benefit.merchants.join('、')}</span>
            </div>
            <div class="parking-detail-item">
                <span class="parking-label">條件：</span>
                <span class="parking-value">${benefit.conditions || '無'}</span>
            </div>
            ${benefit.benefit_period ? `
            <div class="parking-detail-item">
                <span class="parking-label">期限：</span>
                <span class="parking-value">${benefit.benefit_period}</span>
            </div>
            ` : ''}
            ${benefit.notes ? `
            <div class="parking-detail-item">
                <span class="parking-label">備註：</span>
                <span class="parking-value">${benefit.notes}</span>
            </div>
            ` : ''}
        </div>
    `;

    return benefitDiv;
}

// Create coupon result element
function createCouponResultElement(coupon, amount) {
    const couponDiv = document.createElement('div');
    couponDiv.className = 'coupon-item fade-in';

    // Handle cap display - same as regular cards
    // Check if cap exists and is a valid number
    const capText = formatCapText(coupon.cap, { unlimitedWhen: 'falsyOrNaN' });

    // Debug log to check cap value
    if (coupon.merchant.includes('星巴克')) {
        console.log('星巴克 coupon cap:', coupon.cap, 'type:', typeof coupon.cap);
    }

    if (coupon.calculationLayers) {
        couponDiv.dataset.calcLayers = JSON.stringify(coupon.calculationLayers);
        couponDiv.dataset.calcAmount = amount;
    }

    couponDiv.innerHTML = `
        <div class="coupon-header">
            <div class="card-name-with-pin">
                <div class="coupon-merchant with-thumb card-name-link" data-card-id="${escapeHtml(coupon.cardId)}" role="button" tabindex="0" title="查看卡片詳情">${renderCardThumb(coupon.cardId)}${escapeHtml(coupon.cardName)}</div>
            </div>
        </div>
        <div class="card-details">
            <div class="detail-item">
                <div class="detail-label">回饋率</div>
                <div class="detail-value rate-value">${calcRateHtml(`${coupon.actualRate}%`, !!(coupon.calculationLayers && coupon.calculationLayers.length > 0))}</div>
            </div>
            <div class="detail-item">
                <div class="detail-label">回饋金額</div>
                <div class="detail-value cashback-amount">
                    NT$${coupon.potentialCashback.toLocaleString()}
                </div>
            </div>
            <div class="detail-item">
                <div class="detail-label">回饋消費上限</div>
                <div class="detail-value">${capText}</div>
            </div>
        </div>
        ${renderActivityInfo({
            // 下方資訊區走共用的 renderActivityInfo，行序與搜尋結果卡片相同（2026-10-08 站長要求統一；
            // 以前是自己拼的「條件 → 匹配項目 → 活動期間」）。「即將結束」徽章也一併比照
            matchLabel: '匹配通路',
            matchHtml: `<strong>${escapeHtml(coupon.matchedMerchants ? coupon.matchedMerchants.join('、') : coupon.merchant)}</strong>`,
            period: coupon.period || '',
            endingSoonBadge: renderEndingSoonBadge(coupon.periodEnd),
            conditions: coupon.conditions
        })}
    `;

    return couponDiv;
}

// 結果卡卡名前的卡面縮圖（2026-11-16）：圖在 assets/images/cards/<card.id>.png，缺圖時整個移除
// （同 Spotlight／我的信用卡的做法）。alt 留空——卡名文字就在旁邊，不讓報讀軟體念兩次；
// 也因此 .card-name 的 textContent 不變。有 7 張是直式卡面，CSS 用 object-fit: contain 收在同一個框裡。
// 呼叫端要在卡名元素加 class「with-thumb」（縮圖與文字並排靠它；不用 :has() 是為了舊瀏覽器）。
function renderCardThumb(cardId) {
    if (!cardId) return '';
    return `<img class="card-thumb" src="assets/images/cards/${escapeHtml(cardId)}.png" alt="" loading="lazy" onerror="this.remove()">`;
}

// Create card result element
// ===== 回饋卡共用片段（2026-10-06）=====
// 搜尋結果卡片（createCardResultElement）與詳情頁回饋卡（planCardsHtml／renderPlanCard，js/card-detail.js）
// 長得一樣是產品要求（docs/project/ui-display.md 1h 節）。領券型卡片（createCouponResultElement）
// 的下方資訊區也走這裡的 renderActivityInfo（行動支付 2026-11-16 改成清單列 renderPaymentRow，不再走這裡）。兩邊共同的部分——徽章文字、
// 滿額門檻句、下方資訊區的行序——只寫在這裡，改一次兩邊一起變；不要在任一邊另外拼。

// 「即將開始 (N天後)」徽章（放在卡片右上 .badges-container）；沒有 periodStart 回空字串
function renderUpcomingBadge(periodStart) {
    if (!periodStart) return '';
    const daysUntil = getDaysUntilStart(periodStart);
    const daysText = daysUntil === 0 ? '今天開始' : `${daysUntil}天後`;
    return `<div class="upcoming-badge">即將開始 (${daysText})</div>`;
}

// 「即將結束 (N天後)」徽章（接在活動期間後面，開頭帶一個空格）；不到 10 天內結束回空字串
function renderEndingSoonBadge(periodEnd) {
    if (!periodEnd || !isEndingSoon(periodEnd, 10)) return '';
    const daysUntil = getDaysUntilEnd(periodEnd);
    if (daysUntil == null) return '';
    const daysText = daysUntil === 0 ? '今天' : daysUntil === 1 ? '明天' : `${daysUntil}天後`;
    return ` <span class="ending-soon-badge">即將結束 (${daysText})</span>`;
}

// 滿額門檻「✔ 單筆滿 NT$X」：重要條件，獨立一行、緊貼回饋數字下方。
// maxSpend（未滿門檻）只影響匹配、不顯示標註（2026-07-17 用戶定案）
// accumulation（monthly 等，2026-12-31）：累計型寫「✔ 每月累計滿 NT$X」。
// fixedRepeats（詳情頁的 fixed 槽，cap 空白或至少兩個門檻＝可以重複送）：寫「每滿」
function renderSpendThresholdNote(minSpend, accumulation = null, fixedRepeats = false) {
    if (!minSpend) return '';
    const word = thresholdWord(accumulation);
    return `<div class="spend-threshold-note">✔ ${escapeHtml(word)}${fixedRepeats ? '每' : ''}滿 NT$${escapeHtml(Math.floor(minSpend).toLocaleString())}</div>`;
}

// 詳情頁 entry 的 fixed 欄位（2026-12-31）：fixed 槽的回饋率欄不顯示 %，改寫「300 元」；
// 門檻行寫「✔ 每月累計滿 NT$5,000」（可重複送寫「每滿」）。rate 仍放參考回饋率，只拿來排序。
// 非 fixed 槽只帶 accumulation（累計型的門檻行寫「每月累計滿」）
function fixedEntryFields(rateGroup, parsedRate, parsedCap) {
    const out = { accumulation: (rateGroup && rateGroup.accumulation) || null };
    if (!rateGroup || !rateGroup.isFixed) return out;
    const unit = Number(rateGroup.minSpend);
    const cap = Number(parsedCap);
    out.rateText = `${Number(parsedRate || 0).toLocaleString()} 元`;
    out.fixedRepeats = unit > 0 && (!(cap > 0) || cap >= unit * 2);
    return out;
}

// 未達單筆門檻的卡片用（2026-11-14）：「✘ 單筆滿 NT$X 才適用・還差 NT$Y」。
// 刻意不沿用 .spend-threshold-note 的 class：那是「✔ 已符合」的語氣，回歸也用它擷取門檻欄
function renderUnmetThresholdNote(minSpend, inputAmount, accumulation = null) {
    if (!minSpend) return '';
    const gap = Math.ceil(Number(minSpend) - (Number(inputAmount) || 0));
    const gapText = gap > 0 ? `・還差 NT$${escapeHtml(gap.toLocaleString())}` : '';
    return `<div class="unmet-threshold-note">✘ ${escapeHtml(thresholdWord(accumulation))}滿 NT$${escapeHtml(Math.floor(minSpend).toLocaleString())} 才適用${gapText}</div>`;
}

// 進行中的結果卡：同一張卡還有「再多刷一點就換到下一級」的門檻時，每一級一行提示
// （資料由 attachSpendUpgrades 掛在 result.spendUpgrades；回饋率是引擎用門檻金額算出來的總回饋率）。
// 活動名來自 Sheets，一律 escapeHtml（鐵則 3）
function renderSpendUpgradeNotes(upgrades, amount) {
    if (!Array.isArray(upgrades) || upgrades.length === 0) return '';
    return upgrades.map(u => {
        const gap = Math.ceil(Number(u.minSpend) - (Number(amount) || 0));
        const name = u.category ? `（${escapeHtml(getCategoryDisplayName(u.category))}）` : '';
        const gapText = gap > 0 ? `・還差 NT$${escapeHtml(gap.toLocaleString())}` : '';
        // fixed 的下一級是固定金額，寫「可得 NT$N」；其他照舊寫回饋率
        const gain = u.isFixed ? `可得 NT$${escapeHtml(Number(u.cashbackAmount).toLocaleString())}` : `可享 ${escapeHtml(String(u.rate))}%`;
        return `<div class="spend-upgrade-note">↑ ${escapeHtml(thresholdWord(u.accumulation))}滿 NT$${escapeHtml(Math.floor(u.minSpend).toLocaleString())} ${gain}${name}${gapText}</div>`;
    }).join('');
}

// 資訊區的一行「標籤｜內容」（2026-11-23 2-5 文案，站長選 A 案）：標籤不帶冒號、自成一欄，
// 內容起點對齊、換行也對齊內容（CSS .info-row）。label 是寫死的字（這裡 escape），valueHtml 由呼叫端負責 escape。
function renderInfoRow(label, valueHtml) {
    return `<div class="activity-info-line info-row"><span class="info-lb">${escapeHtml(label)}</span><span class="info-val">${valueHtml}</span></div>`;
}

// 卡片下方的資訊區 .matched-merchant。行序固定：
//   活動（activityName：搜尋結果會傳；
//         詳情頁回饋卡的類別已經是卡片標題，不重複）
//   → 通路（matchLabel「匹配通路」＋呼叫端組好的 matchHtml）→ 活動期間（＋即將結束）
//   → 條件 → 銀行官方登錄連結
// activityName 是純文字，這裡負責 escape。
// conditions 可以是字串或字串陣列。collapsibleConditions＝true 時條件用可收合的
// renderConditionLine（詳情頁卡片多、條件長）；搜尋結果維持整段顯示。
// ⚠️ 條件文字照舊原樣輸出、不 escape——兩條路徑一向如此，改了可能動到 Sheets 裡刻意的格式，
//    要改請兩邊一起評估。matchHtml 由呼叫端負責 escape。
function renderActivityInfo({ activityName = '', matchLabel = '', matchHtml = '', period = '', endingSoonBadge = '', conditions = null,
                              collapsibleConditions = false, registerLink = '', extraClass = '' } = {}) {
    const lines = [];
    // 活動類別（2026-10-08 站長選定）：原本塞在匹配項目尾巴的「(類別: …)」太不顯眼，
    // 抽成資訊區第一行、內容黑色粗體——同一張卡有兩個方案（如 Richart 數趣刷／Chill刷）時靠它分辨
    if (activityName) lines.push(renderInfoRow('活動', `<span class="activity-name">${escapeHtml(activityName)}</span>`));
    // matchLabel 有給＝「標籤＋內容」一行（匹配通路）；沒給＝整行就是 matchHtml（「一般消費回饋率」「此卡無此項目回饋」）
    if (matchHtml) lines.push(matchLabel ? renderInfoRow(matchLabel, matchHtml) : `<div class="activity-info-line">${matchHtml}</div>`);
    if (period) {
        lines.push(renderInfoRow('活動期間', `${escapeHtml(period)}${endingSoonBadge}`));
    } else if (endingSoonBadge) {
        lines.push(`<div class="activity-info-line">${endingSoonBadge.trim()}</div>`);
    }
    const conditionList = (Array.isArray(conditions) ? conditions : [conditions]).filter(Boolean);
    for (const c of conditionList) {
        lines.push(collapsibleConditions ? renderConditionLine(c) : renderInfoRow('條件', c));
    }
    // 銀行官方登錄連結（renderRegisterLinkLine 自帶 sanitizeUrl，沒有連結回空字串）
    lines.push(renderRegisterLinkLine(registerLink));
    const body = lines.join('');
    return body ? `<div class="matched-merchant${extraClass ? ' ' + extraClass : ''}">${body}</div>` : '';
}

// 一般消費排除卡（2026-10-11 站長要求）：灰色、只寫「匹配到哪個排除項目」，
// 「此卡的一般消費不含這個項目，刷卡無回饋」那句 2026-11-15 移到整區小標題下方（createResultsGroupHeading），卡上不再重複，
// 回饋率／回饋金額／上限／活動期間一律不出——這張卡刷這個項目就是 0，那些欄位只會讓人以為有得算。
// 用戶靠它自己確認「是因為什麼被排除」（例：搜「台電電費」→ 排除項目「電費」）。
// 卡名與項目都來自 Sheets，一律 escapeHtml（鐵則 3）。ⓘ 詳情鈕沿用全站委派（data-card-id）
function createExcludedCardResultElement(result) {
    const cardDiv = document.createElement('div');
    // 「可能排除」（搜尋詞只是名單項目的一部分）同樣是灰卡，只有標籤換成「可能屬於排除項目」（2026-10-11 站長要求；
    //  徽章與說明刻意維持原字）
    const isMaybe = result.isMaybeExcluded === true;
    cardDiv.className = 'card-result fade-in excluded-card' + (isMaybe ? ' maybe-excluded-card' : '');
    cardDiv.dataset.group = 'excluded';
    const items = (result.excludedItems || []).map(escapeHtml).join('、');
    cardDiv.innerHTML = `
        <div class="card-header">
            <div class="card-name-with-pin">
                <div class="card-name with-thumb card-name-link" data-card-id="${escapeHtml(result.card.id)}" role="button" tabindex="0" title="查看卡片詳情">${renderCardThumb(result.card.id)}${escapeHtml(result.card.name)}</div>
            </div>
            <div class="badges-container"><div class="excluded-badge">一般消費排除</div></div>
        </div>
        <div class="excluded-card-body">
            <div class="excluded-card-match">${isMaybe ? '可能屬於排除項目' : '排除項目'}: <strong>${items}</strong></div>
        </div>
    `;
    return cardDiv;
}

function createCardResultElement(result, originalAmount, searchedItem, isBest, isBasicCashback = false) {
    if (result.isExcluded) return createExcludedCardResultElement(result);
    const cardDiv = document.createElement('div');
    const isUpcoming = result.isUpcoming === true;
    // 未達單筆門檻（2026-11-14）：呼叫端傳進來的 originalAmount 是「門檻金額」（回饋就是用它試算的），
    // 用戶實際輸入的金額在 result.inputAmount
    const isUnmetSpend = result.isUnmetSpend === true;
    cardDiv.className = `card-result fade-in ${isBest ? 'best-card' : ''} ${result.cashbackAmount === 0 ? 'no-cashback' : ''} ${isUpcoming ? 'upcoming-activity' : ''} ${isUnmetSpend ? 'unmet-spend-activity' : ''}`;
    // 結果分類導覽（updateResultsNav）靠這個分組
    cardDiv.dataset.group = isUnmetSpend ? 'unmet' : isUpcoming ? 'upcoming' : (isBasicCashback || result.isBasic) ? 'basic' : 'activity';

    // 槽位自己沒填 cap 時不代表無上限：stacking 模型的加碼層可能有自己的上限
    // （大戶卡海外 4% 加碼受該級別 overseasBonusCap 限制，計算時確實有套）。
    // 計算層已帶著每層實際套用的 cap，取真的會咬到的那個顯示——只改顯示，金額不變。
    const displayCap = result.cap || resolveDisplayCapFromLayers(result.calculationLayers);
    let capText = formatCapText(displayCap);
    // Special handling for Taishin Richart card cap display
    if (result.card.id === 'taishin-richart' && result.cap) {
        capText = formatCapText(result.cap, { suffix: '+' });
    }
    const cashbackText = result.cashbackAmount > 0 ? 
                        `NT$${result.cashbackAmount.toLocaleString()}` : 
                        '無回饋';
    
    // All rates are already totaled, simply display the rate
    let rateDisplay = result.rate > 0 ? `${result.rate}%` : '0%';

    // Generate level label if card has levels and levelLabelFormat
    // 回饋率那欄在手機只有約 100px，整句自由折行會折成「(分級: Level」＋孤零零的「1)」。
    // 以 {level} 為界切成兩段、各自不折行：放得下就一行，放不下只會在「分級:」後面整齊斷開
    let levelLabel = '';
    if (result.card.hasLevels && result.card.levelLabelFormat && result.selectedLevel) {
        const fmt = result.card.levelLabelFormat;
        const at = fmt.indexOf('{level}');
        const head = at >= 0 ? fmt.slice(0, at) : fmt;
        const tail = at >= 0 ? fmt.slice(at + '{level}'.length) : '';
        const levelPart = at >= 0 ? result.selectedLevel + tail : '';
        levelLabel = [`(${head.trimEnd()}`, `${levelPart})`]
            .map(seg => `<span class="level-label-seg">${escapeHtml(seg)}</span>`)
            .join(head.endsWith(' ') ? ' ' : '');
    }

    // 累計型活動（cashbackModel 寫 monthly／quarterly／campaign，2026-12-31）：卡片右上角徽章列標「每月累計」等，
    // 跟「最優回饋」「未達門檻」同一列；站長 2026-12-31 決定不放在回饋率旁。兩種查詢模式都標
    const accumText = accumulationLabel(result.matchedRateGroup);

    // Ending-soon badge (inline, next to period text)
    const endingSoonInlineBadge = isUpcoming ? '' : renderEndingSoonBadge(result.periodEnd);

    // 檢查是否已釘選（使用 matchedItem）
    const merchantForPin = result.matchedItems && result.matchedItems.length > 0
        ? result.matchedItems.join('、')
        : result.matchedItem;
    const pinned = merchantForPin && !isBasicCashback ? isPinned(result.card.id, merchantForPin) : false;

    // Store layers for the breakdown button
    if (result.calculationLayers) {
        cardDiv.dataset.calcLayers = JSON.stringify(result.calculationLayers);
        cardDiv.dataset.calcAmount = originalAmount;
    }

    cardDiv.innerHTML = `
        <div class="card-header">
            <div class="card-name-with-pin">
                <div class="card-name with-thumb card-name-link" data-card-id="${escapeHtml(result.card.id)}" role="button" tabindex="0" title="查看卡片詳情">${renderCardThumb(result.card.id)}${escapeHtml(result.card.name)}</div>
                ${merchantForPin && !isBasicCashback ? `
                    <button class="pin-btn ${pinned ? 'pinned' : ''}"
                            data-card-id="${result.card.id}"
                            data-card-name="${result.card.name}"
                            data-merchant="${merchantForPin}"
                            data-rate="${pinRateOf(result)}"
                            data-period-end="${result.periodEnd || ''}"
                            data-period-start="${result.periodStart || ''}"
                            title="${pinned ? '從我的刷卡小抄移除' : '把這個商家×卡片加到我的刷卡小抄'}">
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                            <path d="M3 1h10a1 1 0 0 1 1 1v13l-2-1.3L10 15l-2-1.3L6 15l-2-1.3L2 15V2a1 1 0 0 1 1-1Zm2 4v1.2h6V5H5Zm0 3v1.2h6V8H5Z"/>
                        </svg>
                    </button>
                ` : ''}
            </div>
            <div class="badges-container">
                ${isBest ? '<div class="best-badge">最優回饋</div>' : ''}
                ${isUpcoming ? renderUpcomingBadge(result.periodStart) : ''}
                ${isUnmetSpend ? '<div class="unmet-spend-badge">未達門檻</div>' : ''}
                ${accumText ? `<div class="accum-badge">${escapeHtml(accumText)}</div>` : ''}
            </div>
        </div>
        <div class="card-details">
            <div class="detail-item">
                <div class="detail-label">回饋率</div>
                <div class="detail-value rate-value">${calcRateHtml(rateDisplay, !!(result.calculationLayers && result.calculationLayers.length > 0))}${levelLabel ? `<br><small style="color: #6b7280; font-size: 12px; font-weight: normal;">${levelLabel}</small>` : ''}</div>
            </div>
            <div class="detail-item">
                <div class="detail-label">回饋金額</div>
                <div class="detail-value ${result.cashbackAmount > 0 ? 'cashback-amount' : 'no-cashback-text'}">
                    ${cashbackText}
                </div>
                ${(() => {
    // 回饋形式（現金積點、LINE POINTS…）。最普通的「現金回饋」不顯示（16 張卡都是它，標了等於沒標；
    // 站長 2026-11-23 同意），只有點數類才是用戶要注意的。詳情頁的「回饋形式」列照舊全部顯示
    const cashbackType = String(result.card.basicCashbackType || '').trim();
    if (cashbackType && cashbackType !== '現金回饋') {
        return `<div class="cashback-type-label">(${escapeHtml(cashbackType)})</div>`;
                    }
                    return '';
                })()}
            </div>
            <div class="detail-item">
                <div class="detail-label">回饋消費上限</div>
                <div class="detail-value">${capText}</div>
            </div>
        </div>
        ${(() => {
            // 下方資訊區走共用的 renderActivityInfo（行序與詳情頁回饋卡相同，見該函式）
            if (isBasicCashback && !isUpcoming) {
                return renderActivityInfo({
                    matchHtml: '一般消費回饋率',
                    // 國內加碼期間已過（或未開始）時，它的條件也不該再出現（applyBonusPeriods，core-utils.js）
                    conditions: (result.card.endedBonuses && result.card.endedBonuses.domestic)
                        ? null : result.card.domesticBonusConditions
                });
            } else if (result.matchedItem) {
                // 活動期間／條件／登錄連結／滿額門檻——一律以「命中的槽位」matchedRateGroup 為準。
                //
                // ⚠️ 2026-09-08 之前這裡是三個分支（isUpcoming ／ matchedRateGroup ／
                //    只有即將結束徽章）。那不是設計，是意外：「即將開始」的結果由
                //    findUpcomingActivity() 另外抄了一份欄位、沒帶槽位，讀不到同一個地方，
                //    顯示端只好分頭讀。代價是每加一個要顯示的欄位都得記得改三處，而漏掉的
                //    那一支不會報錯、只會靜默少一行——登錄連結上線第一天就這樣漏掉兩種情況。
                //    findUpcomingActivity() 補上 matchedRateGroup 之後三支已無存在理由，合併成一條。
                //
                // **三種活動的卡片內容完全相同，差別只在徽章**（「即將開始」在
                // .badges-container、「即將結束」是 endingSoonInlineBadge，兩者本來就與這裡無關）。
                // 不要為了「某種活動少顯示一點」再把它拆回分支。
                const group = result.matchedRateGroup;

                // 期間：優先用槽位寫好的字串；沒有字串但有起訖日就自己組
                // （原本只有「即將結束」那一支會這樣組，現在一視同仁）
                const periodStart = (group && group.periodStart) || result.periodStart || null;
                const periodEnd = (group && group.periodEnd) || result.periodEnd || null;
                let periodText = (group && group.period) || result.period || '';
                if (!periodText && periodEnd) {
                    periodText = periodStart
                        ? `${formatISODateForDisplay(periodStart)}~${formatISODateForDisplay(periodEnd)}`
                        : `~${formatISODateForDisplay(periodEnd)}`;
                }


                // Special handling for Yushan Uni card exclusions in search results
                let exclusionNote = '';
                if (result.card.id === 'yushan-unicard' &&
                    (result.matchedItem === '街口' || result.matchedItem === '全支付')) {
                    exclusionNote = ' <small style="color: #f59e0b; font-weight: 500;">(排除超商)</small>';
                }

                // If multiple items matched (e.g., multiple travel agencies), show all
                let matchedItemsText = result.matchedItem;
                if (result.matchedItems && result.matchedItems.length > 1) {
                    matchedItemsText = result.matchedItems.join('、');
                }

                // 滿額門檻：搜尋結果卡片是獨立於詳情頁的 render 路徑，門檻標註要在這裡另外補上，
                // 否則使用者在搜尋結果看不出這個活動有消費金額限制
                // （見 docs/project/cross-slot-ref-and-minspend-spec.md）
                // 未達門檻的卡：✔ 換成「✘ 單筆滿 X 才適用・還差 Y」；進行中的卡若還有接得上的下一級門檻，補提示行
                const accum = group && group.accumulation;
                const thresholdNote = isUnmetSpend
                    ? renderUnmetThresholdNote(group && group.minSpend, result.inputAmount, accum)
                    : renderSpendThresholdNote(group && group.minSpend, accum) + renderSpendUpgradeNotes(result.spendUpgrades, originalAmount);
                return thresholdNote + renderActivityInfo({
                    activityName: result.matchedCategory ? getCategoryDisplayName(result.matchedCategory) : '',
                    matchLabel: '匹配通路',
                    matchHtml: `<strong>${matchedItemsText}</strong>${exclusionNote}`,
                    period: periodText,
                    endingSoonBadge: endingSoonInlineBadge,
                    conditions: group && group.conditions,
                    registerLink: group && group.registerLink
                });
            } else {
                return renderActivityInfo({ matchHtml: '此卡無此項目回饋' });
            }
        })()}
    `;
    
    return cardDiv;
}

// 搜尋結果卡的回饋率：有計算層（試算明細可看）時，數字本身就是按鈕——灰色虛線底線，點了展開試算抽屜
// （showCalcBreakdown，經 home-ui.js 的結果區委派點擊找 .calc-breakdown-btn）。2026-11-22 取代「回饋金額」旁的
// 計算機圖示鈕；沒有計算層的結果維持純文字。字級／字重／顏色一律沿用 .rate-value 與 .rate-num，不另設。
function calcRateHtml(rateText, hasLayers) {
    const t = escapeHtml(String(rateText));
    if (!hasLayers) return `<span class="rate-num">${t}</span>`;
    return `<button type="button" class="rate-num calc-breakdown-btn" aria-expanded="false" aria-label="${t}，查看試算明細">${t}</button>`;
}

// Show a small inline breakdown popup when the user clicks "算式"
// Tracks which button currently has its breakdown open, so a second click on
// the SAME button toggles it closed, while clicking a DIFFERENT button closes
// the old one and opens the new one (instead of just closing whatever was open).
let openBreakdownBtn = null;

function closeOpenBreakdown() {
    if (openBreakdownBtn) {
        openBreakdownBtn.closest('.card-result, .coupon-item')?.querySelector('.calc-breakdown-popup')?.remove();
        openBreakdownBtn.classList.remove('active');
        openBreakdownBtn.setAttribute('aria-expanded', 'false');
        openBreakdownBtn = null;
    }
}

function showCalcBreakdown(btn, cardResult) {
    // Clicking the button whose popup is already open just closes it
    if (openBreakdownBtn === btn) {
        closeOpenBreakdown();
        return;
    }

    // Otherwise close whichever popup was open elsewhere, then open this one
    closeOpenBreakdown();

    const layers = JSON.parse(cardResult.dataset.calcLayers || '[]');
    if (!layers.length) return;

    // 5 columns with a header row: 項目 | 適用金額 | 上限 | 回饋率 | 回饋金額
    // 「上限」逐層寫出（2026-09-30）：卡片上那格「回饋消費上限」是 min() 摘要，
    // 一個數字表達不了「2% 無上限 ＋ 4% 上限 25,000」，在這裡才看得出上限是哪一層的、
    // 還有多少額度沒用到。上限欄緊接適用金額（它限制的就是那一格），綠色的回饋金額
    // 維持在最右邊當視覺錨點。欄位標題讓每一格只放值、不必重複「限」字（站長裁定）。
    // 依回饋率高→低排列（2026-07-16 站長要求；Total 列固定最後不參與排序）
    layers.sort((a, b) => (parseFloat(b.rate) || 0) - (parseFloat(a.rate) || 0));
    const rows = layers.map(layer => {
        const amtLabel = `NT$${Math.floor(layer.applicableAmount).toLocaleString()}`;
        const cashLabel = `NT$${Math.floor(layer.cashback).toLocaleString()}`;
        const hasCap = layer.cap != null && layer.cap > 0;
        // 上限欄只放數字：欄位標題已經寫著「上限」，每列不必再重複「限」字；NT$ 也省略
        // （左邊「適用金額」欄已經帶著幣別）。省下的寬度是 5 欄能在 360px 手機排下的關鍵。
        // rate=0 的層是「超過上限」那種剩餘額度桶，不是會給回饋的層——對它寫「無上限」
        // 會讀成「這段無上限地給」，正好相反，所以留白。
        const capLabel = formatCapText(layer.cap, {
            unlimitedWhen: 'nonPositive', currency: false,
            unlimitedText: parseFloat(layer.rate) > 0 ? '無上限' : ''
        });
        // 封頂＝適用金額被上限夾住。原本在回饋金額後面掛紅字「（封頂）」，有了上限欄
        // 之後那是同一件事講兩遍（適用金額會等於上限），而 5 欄在 360px 手機上寬度吃緊——
        // 改成上限欄轉紅表示，省下約 60px。
        const isCapped = hasCap && layer.applicableAmount >= layer.cap;
        return `<tr>
            <td class="bd-name">${escapeHtml(String(layer.name))}</td>
            <td class="bd-amt">${amtLabel}</td>
            <td class="bd-cap${isCapped ? ' bd-cap-hit' : ''}">${capLabel}</td>
            <td class="bd-rate">${layer.rateLabel ? escapeHtml(String(layer.rateLabel)) : `${layer.rate}%`}</td>
            <td class="bd-cash">${cashLabel}</td>
        </tr>`;
    }).join('');

    // Total row: sum cashback across layers; total spending = actual amount
    // entered (NOT sum of applicable amounts, which overlaps for bonus/stacking).
    const totalCash = layers.reduce((s, l) => s + Math.floor(l.cashback), 0);
    const totalAmount = parseInt(cardResult.dataset.calcAmount, 10) || 0;
    const totalRow = `<tr class="bd-total">
        <td class="bd-name">Total</td>
        <td class="bd-amt">NT$${totalAmount.toLocaleString()}</td>
        <td class="bd-cap"></td>
        <td class="bd-rate"></td>
        <td class="bd-cash">NT$${totalCash.toLocaleString()}</td>
    </tr>`;

    // 欄位標題（2026-09-30）：有了標題，值欄就只放值——上限欄不必每列寫「限」、
    // 適用金額也不會被誤讀成「這層的上限」。用 <thead> 讓它天生就是標題列。
    const headRow = `<tr>
        <th class="bd-name">項目</th>
        <th class="bd-amt">適用金額</th>
        <th class="bd-cap">上限</th>
        <th class="bd-rate">回饋率</th>
        <th class="bd-cash">回饋金額</th>
    </tr>`;

    const popup = document.createElement('div');
    popup.className = 'calc-breakdown-popup';
    popup.innerHTML = `<table class="breakdown-table"><thead>${headRow}</thead><tbody>${rows}${totalRow}</tbody></table>`;

    // Append INSIDE the card/coupon box (not as a grid sibling) so it's visually
    // anchored to its own result — doesn't shift other grid items around, and
    // reads clearly as "this card's breakdown" instead of a floating panel.
    cardResult.appendChild(popup);
    btn.classList.add('active');
    btn.setAttribute('aria-expanded', 'true');
    openBreakdownBtn = btn;
    popup.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
// Close breakdown popup when clicking outside
document.addEventListener('click', (e) => {
    if (!e.target.closest('.calc-breakdown-popup') && !e.target.closest('.calc-breakdown-btn')) {
        closeOpenBreakdown();
    }
}, true);

// 鍵盤：回饋率按鈕按 Enter 要能開抽屜——2026-11-23 起由 js/home-ui.js 的全站「Enter＝計算」監聽統一處理
// （焦點在按鈕等可操作元素上時不計算），這裡不需要再另外攔。

// 詳情頁「回饋組成」抽屜：展開/收合各成分的回饋率與上限（不含金額，
// 與搜尋結果的計算明細不同——那個要有消費金額才算得出來）。
// 一次只開一個；資料來自按鈕的 data-comp（renderPlanRow 的回饋率按鈕帶著，由 rateCompositionData 產生）。
function toggleRateComposition(btn) {
    const item = btn.closest('.cashback-detail-item');
    if (!item) return;
    const wasOpen = !!item.querySelector('.calc-breakdown-popup');

    // 先關掉所有開著的組成抽屜（含自己）
    document.querySelectorAll('.cashback-detail-item .calc-breakdown-popup').forEach(p => p.remove());
    document.querySelectorAll('.cashback-detail-item .calc-breakdown-btn.active').forEach(b => { b.classList.remove('active'); b.setAttribute('aria-expanded', 'false'); });
    if (wasOpen) return; // 點的是已開啟的按鈕 → 收合即可

    let comp;
    try { comp = JSON.parse(btn.dataset.comp || '{}'); } catch (e) { return; }
    if (!comp.rows || !comp.rows.length) return;

    // 依回饋率高→低排列（2026-07-16 站長要求；合計列固定最後不參與排序）
    comp.rows.sort((a, b) => (parseFloat(b.rate) || 0) - (parseFloat(a.rate) || 0));
    const rows = comp.rows.map(r => `<tr>
        <td class="bd-name">${escapeHtml(String(r.name))}</td>
        <td class="bd-rate">${r.rate}%</td>
        <td class="bd-amt">${formatCapText(r.cap, { prefix: '上限 ' })}</td>
    </tr>`).join('');
    const totalRow = `<tr class="bd-total"><td class="bd-name">合計</td><td class="bd-rate">${comp.total}%</td><td class="bd-amt"></td></tr>`;

    const popup = document.createElement('div');
    popup.className = 'calc-breakdown-popup';
    popup.innerHTML = `<table class="breakdown-table"><tbody>${rows}${totalRow}</tbody></table>`;
    // 同方案卡（.cd-rc）：面板掛在這一列（.cd-rr，grid 跨滿兩欄）下方，不是整張卡的底部。
    // 舊樣式的 .rate-card（一般消費排除卡）放進 .rate-card-body（卡片是「標題列｜其餘」兩列的 subgrid，
    // 直接掛在卡片底下會變成第三個格子）
    (btn.closest('.cd-rr') || item.querySelector('.rate-card-body') || item).appendChild(popup);
    btn.classList.add('active');
    btn.setAttribute('aria-expanded', 'true');
}

// Format currency

// Authentication setup
//
// Firebase 是從 gstatic 載入的外部模組，在公司網路/擋廣告環境可能永遠載不到。
// 過去的寫法是無限 100ms 輪詢直到 Firebase 就緒才綁定任何 UI 事件——
// Firebase 載不到＝整站卡在 boot loader，訪客連「計算」按鈕都按不到。
// 現在拆成兩條路：
//   - firebaseReadyHandled 之前（最多等 FIREBASE_FALLBACK_MS）：持續輪詢等 Firebase。
//   - 逾時仍未就緒：ensureGuestUIBound() 立即以訪客模式綁定 UI（不重複，見下方 guard），
//     輪詢繼續在背景跑；Firebase 之後就緒時只補跑 ensureAuthSubscribed()，不重新綁定事件。
const FIREBASE_FALLBACK_MS = 4000;

