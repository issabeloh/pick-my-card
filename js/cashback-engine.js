/* ============================================================
 * Pick My Card — js/cashback-engine.js（載入順序第 5 支模組檔；完整順序以 index.html 的 <script> 標籤為準）
 * 改這檔前必讀 docs/project/cashback-engine.md。
 * 區塊目錄（Grep 關鍵字）：
 *  - 回饋計算總調度            → "calculateCashback"
 *  - 搜尋變體/邊界判斷          → "getAllSearchVariants" / "merchantMatchesStrict"
 *  - 搜尋三步之「算」          → "calculateHitResults"
 *  - 未達單筆門檻的活動        → "calculateUnmetSpendResults" / "attachSpendUpgrades"
 *  - 類別顯示                  → "getCategoryDisplayName"
 *  - 基礎/加碼率解析            → "resolveBaseRate" / "resolveBonusComponent"
 *  - 溢出率                    → "getOverflowRate"
 *  - 跨槽引用 rate_N            → "跨槽引用 rate_N" / "resolveCrossSlotLayers"
 *  - 率組成顯示                → "getDisplayRate" / "renderCashbackRatesIndividually"
 *  - 瀑布/疊加計算              → "calculateLayeredCashback" / "calculateStackedCashback"
 *  - 滿額送固定金額（fixed）     → "computeFixedReward" / "fixedReferenceRate"
 *  - 單筆／累計查詢模式          → "singleThresholdSkipLog"
 *  - 單卡計算引擎              → "calculateCardCashback"
 *  - 即將開始活動              → "findUpcomingActivity"
 *  - 商家付款資訊/導購連結       → "displayMerchantPaymentInfo" / "displayReferralLink" / "displayCashbackSites"
 * ============================================================ */
// Calculate cashback for all cards
async function calculateCashback() {
    console.log('🔄 calculateCashback 被調用');
    console.log('cardsData:', cardsData ? `已載入 (${cardsData.cards.length} 張卡)` : '未載入');

    const startTime = performance.now();
    // 計算耗時診斷（pmcDiag，見 index.html <head>）：只記錄、不改行為
    const diagStage = (name) => { if (window.pmcDiag) window.pmcDiag.add('計算：' + name, performance.now() - startTime); };
    if (window.pmcDiag) window.pmcDiag.add('計算開始', null);

    // Clear rate status cache at the start of each calculation
    rateStatusCache.clear();

    if (!cardsData) {
        console.error('❌ cardsData 未載入，無法計算');
        return;
    }

    // 記下這次計算用的條件，之後條件變了才提醒用戶按「計算」（js/home-ui.js「計算鈕提醒」）
    if (typeof rememberCalcConditions === 'function') rememberCalcConditions();

    // Loading overlay 延遲顯示：多數計算（包含訪客的全部案例）在 80-155ms 內完成，
    // 立刻顯示 overlay 對快搜尋只會造成閃爍、沒有實際回饋感。改成「超過 150ms 才顯示」
    // ——只有真的慢（主要是登入用戶第一次計算要序列等 Firestore getDoc）才會看到。
    // 已知限制：純 CPU 阻塞主執行緒時，這個 timer 本身也要等主執行緒讓出才會觸發，
    // overlay 可能到計算尾端才畫出來；Firestore 等待型的慢（主要場景）會正常顯示，
    // 因為 await 會讓出主執行緒，timer 能準時觸發。
    const loadingShowTimer = setTimeout(() => {
        loadingOverlay.show('正在計算回饋...');
    }, 150);
    // 桌機空狀態時推薦活動在搜尋框正下方，結果出來前先搬回原位（原因見 home-ui.js 的 placeSpotlightSection）
    if (typeof beginSpotlightCalc === 'function') beginSpotlightCalc();

    try {

    const amount = amountInput.value === '' ? 1000 : parseFloat(amountInput.value);
    const merchantValue = merchantInput.value.trim();

    // 送出這一刻以輸入框的值為準重新推導匹配，讓匹配狀態列與結果一定同步
    // （為什麼需要、以及為什麼不直接呼叫 handleMerchantInput，見 search-match.js
    //  的 syncMatchedItemToInput 註解）
    syncMatchedItemToInput();

    console.log('輸入：', { merchantValue, amount });
    console.log('currentMatchedItem:', currentMatchedItem);

    // 追蹤計算回饋事件
    if (window.logEvent && window.firebaseAnalytics) {
        window.logEvent(window.firebaseAnalytics, 'calculate_cashback', {
            merchant: merchantValue,
            amount: amount,
            has_match: currentMatchedItem ? true : false,
            amount_mode: getAmountMode(),
            surface: getAnalyticsSurface()
        });
    }

    let results;
    let isBasicCashback = false;
    let matchedButNoActivity = false;  // 匹配成功、但這次的卡片選擇下算不出任何活動
    let uniqueUpcomingResults = [];  // Define here for proper scope
    let unmetSpendResults = [];      // 未達單筆門檻的活動（另列一區，不進排名；見 calculateUnmetSpendResults）
    let singleThresholdSkipped = 0;  // 累計模式跳過的單筆門檻活動數（狀態列提示「改用單筆查」）

    // Get cards to compare (user selected or all)
    const cardsToCompare = getCardsForComparison();

    console.log(`比較 ${cardsToCompare.length} 張卡片`);
    
    if (currentMatchedItem) {
        // 「算」：用「找」那一步的完整命中清單逐名計算（calculateHitResults），進行中與即將開始一起算
        const hitResults = await calculateHitResults(currentMatchedItem, cardsToCompare, amount);
        results = hitResults.results;
        singleThresholdSkipped = hitResults.singleThresholdSkipped || 0;
        uniqueUpcomingResults = hitResults.upcoming;
        // 同卡已有符合的活動、門檻接得上的，改掛在那張結果卡上當提示；其餘留給「未達門檻」區
        unmetSpendResults = attachSpendUpgrades(results, hitResults.unmet || []);
        // 門檻低的在前（最接近用戶金額的先看到），同門檻回饋高的在前
        unmetSpendResults.sort((a, b) => a.unmetSpend - b.unmetSpend || b.cashbackAmount - a.cashbackAmount);
        diagStage('主要結果完成');

        // 走到這裡代表**匹配成功**（currentMatchedItem 有值），只是算不出任何結果——
        // 最常見的原因是有這個活動的卡不在「加入比較的卡片」裡。這跟「沒匹配到」是兩件事，
        // 訊息不能共用（2026-09-11 用戶回報：✓ 開頭卻是否定結尾，要讀完整句才懂）。
        // 這裡只記旗標，實際訊息統一延到結果與領券都定案之後才寫——那時才講得出「幾筆」。
        if (results.length === 0 && merchantValue.length > 0) {
            matchedButNoActivity = true;
            // Show basic cashback for selected cards when no special rates found
            isBasicCashback = true;

            results = cardsToCompare.map(card => buildBasicCashbackResult(card, amount));
        }
    } else {
        // No match found or no input - show basic cashback for selected cards
        isBasicCashback = true;

        results = cardsToCompare.map(card => buildBasicCashbackResult(card, amount));

        // Still search for upcoming activities even without active matches
        if (merchantValue.length > 0) {
            const upcomingResults = [];
            const searchTerm = merchantValue.toLowerCase();
            const upcomingActivities = await Promise.all(cardsToCompare.map(async card => {
                const activities = await findUpcomingActivity(card, searchTerm, amount);
                return activities.map(activity => ({
                    card: card,
                    ...activity,
                    isUpcoming: true,
                    matchedItemName: activity.matchedItem
                }));
            }));
            upcomingResults.push(...upcomingActivities.flat());

            uniqueUpcomingResults = mergeResultsByActivity(upcomingResults);
        }
    }
    
    // 一般消費排除項目（basicExclusions，2026-09-30）：走到基本回饋 fallback 時，
    // 「這張卡明文排除這個詞」的卡實際刷下去是 0，顯示基本回饋等於誤導。
    // 2026-10-11 起（站長要求）不再拿掉，改成標記 isExcluded：顯示成灰色卡片、只寫「匹配到哪個排除項目」，
    // 讓用戶看得到是什麼原因被排除、自己也能判斷。回饋金額歸 0、計算層清掉（不給計算明細鈕）。
    // 有指定通路結果時也要列（2026-10-11 站長要求）：沒有進行中活動的比較卡，命中名單就補一張灰卡。
    // 有指定活動的卡永遠不會變灰卡（活動優先）。詳見 search-match.js 同名區塊。
    // 「可能排除」（搜尋詞只是名單項目的一部分，如搜「醫院費用」← 「臺北醫學大學附設醫院費用」）：
    // 2026-10-11 站長改成同樣的灰卡，只是標示「可能屬於排除項目」（isMaybeExcluded），讓用戶自己判斷。
    // 兩種分開計數：狀態列各講各的，「全部排除」只算確定的。
    let basicExcludedCount = 0;
    let maybeExcludedCount = 0;
    if (merchantValue.length > 0) {
        // 快捷搜尋：全部關鍵詞的聯集、不受精準搜尋影響（同 handleQuickSearch）
        const exclusionTerms = getBasicExclusionSearchTerms(merchantValue, currentQuickSearchOption);
        const exactOnly = currentQuickSearchOption ? false : isExactSearchEnabled();
        const toExcluded = (base, hits, isMaybe) => ({ ...base, isBasic: true, isExcluded: true, isMaybeExcluded: isMaybe,
            excludedItems: hits, cashbackAmount: 0, rate: 0, calculationLayers: null });
        // 確定命中優先；沒有才看可能命中。都沒有回 null
        // NCCC 小額支付品牌（2026-11-13）：搜到名單上的品牌時，排除「小額支付特約商店」的卡也算命中
        // （全門市品牌＝確定、部分門市品牌＝可能）。只認用戶自己打的字，規則見 search-match.js 同名區塊
        const micropaymentBrand = findMicropaymentBrand(merchantValue, exactOnly);
        const classify = card => {
            const c = classifyBasicExclusion(card, exclusionTerms, exactOnly, micropaymentBrand);
            if (c) { if (c.isMaybe) maybeExcludedCount++; else basicExcludedCount++; }
            return c;
        };
        if (isBasicCashback) {
            results = results.map(r => {
                if (!r.isBasic) return r;
                const c = classify(r.card);
                return c ? toExcluded(r, c.hits, c.isMaybe) : r;
            });
        } else {
            const withActivity = new Set(results.map(r => r.card.id));
            cardsToCompare.forEach(card => {
                if (withActivity.has(card.id)) return;
                const c = classify(card);
                if (c) results.push(toExcluded({ card, matchedItem: null }, c.hits, c.isMaybe));
            });
        }
    }

    // Sort active results by cashback amount (highest first)；灰卡一律墊底：一般卡 → 可能排除 → 確定排除
    const greyRank = r => (r.isExcluded ? (r.isMaybeExcluded ? 1 : 2) : 0);
    results.sort((a, b) => greyRank(a) - greyRank(b) || b.cashbackAmount - a.cashbackAmount);

    // Append upcoming results after active results (if they exist)
    if (typeof uniqueUpcomingResults !== 'undefined' && uniqueUpcomingResults.length > 0) {
        // Sort upcoming results by cashback amount (highest first)
        uniqueUpcomingResults.sort((a, b) => b.cashbackAmount - a.cashbackAmount);
        // Append all upcoming results (even if card already has active result)
        results = [...results, ...uniqueUpcomingResults];
    }

    // Display results - handle multiple matched items
    let displayedMatchItem;
    if (currentMatchedItem) {
        if (Array.isArray(currentMatchedItem)) {
            displayedMatchItem = currentMatchedItem.map(item => item.originalItem).join('、');
        } else {
            displayedMatchItem = currentMatchedItem.originalItem;
        }
    } else {
        displayedMatchItem = merchantValue;
    }

    // 領券結果先算：只靠 couponCashbacks 匹配到的商家（資料裡有 49 個），
    // 訊息要講得出「下方有幾筆領券優惠」，不先算就只能說「沒有活動」而與畫面矛盾
    diagStage('領券前');
    await displayCouponCashbacks(amount, merchantValue);
    diagStage('領券完成');
    const couponCount = couponResultsContainer
        ? couponResultsContainer.querySelectorAll('.coupon-item').length : 0;

    // 沒有任何進行中活動、但下方確實有東西可看（領券優惠／即將開始的活動）時：
    // 把基本回饋那 30 幾張拿掉。留著的話真正有料的那幾筆會被推到畫面很下面，
    // 而使用者要看的就是它們；同一張卡還會「一般回饋」與「即將開始」各出現一次。
    // 2026-09-29 把原本只給領券的這條待遇擴及「即將開始」（站長裁定）——
    // findMatchingItem 不看期間，所以只存在於未開始活動裡的商家（如 CUBE 10/1 開跑的
    // 那批槽）一定走 matchedButNoActivity，這正是最需要清場的情境。
    // 兩者都不是 isBasic，所以同一行 filter 就留得下來。
    const upcomingCount = uniqueUpcomingResults.length;
    const unmetCount = unmetSpendResults.length;
    let unmetNoteShown = false;
    const couponOnly = matchedButNoActivity && couponCount > 0;
    const upcomingOnly = matchedButNoActivity && upcomingCount > 0;
    if (couponOnly || upcomingOnly) {
        results = results.filter(r => !r.isBasic || r.isExcluded);   // 清掉基本回饋，灰色排除卡留著
        isBasicCashback = false;
    }

    // 比較中的卡全被排除、而且下方沒有領券／即將開始可看 → 結果只剩灰色排除卡，狀態列講「沒有回饋」。
    // 有領券或即將開始時不能這樣講（那些確實是回饋），改走一般訊息＋補一行排除說明。
    // 「可能排除」的卡不算——它們不一定沒回饋，不能一起說「都列為排除項目」
    const allBasicExcluded = basicExcludedCount > 0 && maybeExcludedCount === 0 && couponCount === 0 && upcomingCount === 0 &&
        !results.some(r => !r.isExcluded);   // 結果全是灰卡（有指定通路結果時不算）
    // 結果全是灰卡、其中有可能排除 → 專用狀態列（showMaybeExcludedMessage）
    const allGreyWithMaybe = maybeExcludedCount > 0 && couponCount === 0 && upcomingCount === 0 &&
        results.length > 0 && !results.some(r => !r.isExcluded);

    // 匹配狀態列統一在這裡寫：幾種狀態互斥，集中一處才不會互相覆蓋。
    // ⚠️ upcomingOnly／couponOnly 要排在最前面判斷——上面剛把 isBasicCashback 設成 false，
    //    若讓「有結果」那條先接手，會說出「有 0 筆活動符合你的選項」。
    // ⚠️ upcomingOnly 又要排在 couponOnly 之前：兩者同時成立時，該講的是「沒有進行中的活動」
    //    這件事（領券的句子沒有這個前綴），而且那一句會把領券筆數一起講掉。
    if (currentMatchedItem && upcomingOnly) {
        // 匹配到的活動都還沒開始：畫面上那幾張卡全是「即將開始」，一般回饋已被收起來。
        // ⚠️ 前綴那句「目前沒有進行中的活動」不能省——不然用戶會以為那個回饋率今天就能刷。
        const parts = [];
        if (couponCount > 0) parts.push(`${couponCount} 筆領券型活動`);
        parts.push(`${upcomingCount} 檔即將開始的活動`);
        showMatchedItem(currentMatchedItem, merchantValue, cardsToCompare,
            `目前沒有進行中的活動，有 ${parts.join('、')}符合你的選項`);
    } else if (currentMatchedItem && couponOnly) {
        // 只靠 couponCashbacks 匹配到的商家（資料裡有 49 個）：一般活動是 0 筆，但下方
        // 確實列出了領券優惠。這種情況說「沒有活動」會與畫面矛盾——它有結果，只是型別不同。
        showMatchedItem(currentMatchedItem, merchantValue, cardsToCompare,
            `有 ${couponCount} 筆領券型活動符合你的選項`);
    } else if (currentMatchedItem && !isBasicCashback) {
        showMatchedItem(currentMatchedItem, merchantValue, cardsToCompare,
            `有 ${results.filter(r => !r.isExcluded).length} 筆活動符合你的選項`);
    } else if (allGreyWithMaybe) {
        showMaybeExcludedMessage(merchantValue, basicExcludedCount, maybeExcludedCount, currentMatchedItem);
    } else if (allBasicExcluded) {
        await showBasicExcludedMessage(merchantValue, basicExcludedCount, currentMatchedItem, cardsToCompare, amount);
    } else if (currentMatchedItem && matchedButNoActivity) {
        // 有未達門檻的活動時訊息不同：不是「你的卡沒有活動」，而是「這個金額還不到門檻」
        await showMatchedButNoActivityMessage(currentMatchedItem, cardsToCompare, amount, unmetCount, unmetSpendResults);
        unmetNoteShown = unmetCount > 0;
    } else if (merchantValue.length > 0) {
        showNoMatchMessage(merchantValue, cardsToCompare);
    }
    // 還有未達門檻的活動：狀態列交代一行，點了跳到那一區（上面那條已經講過就不重複）
    if (unmetCount > 0 && !unmetNoteShown) appendUnmetSpendNote(unmetCount, unmetSpendResults);
    // 累計模式：要單筆滿額才有的活動沒算進去，提示改用單筆查（2026-12-31）
    if (singleThresholdSkipped > 0) appendSingleThresholdSkipNote(singleThresholdSkipped);
    // 有灰色排除卡、但不是「全部排除」時：狀態列最後交代一行（有指定通路結果、只有即將開始／領券時也一樣）
    if (basicExcludedCount > 0 && !allBasicExcluded && !allGreyWithMaybe) {
        appendBasicExcludedNote(merchantValue, basicExcludedCount);
    }
    if (maybeExcludedCount > 0 && !allGreyWithMaybe) {
        appendBasicExcludedNote(merchantValue, maybeExcludedCount, true);
    }

    // 未達門檻區要在 displayResults 之前畫好：那支負責捲動，要知道這一區在不在、排在哪。
    // 沒有任何進行中活動、畫面上只剩一般回饋那一大串時，未達門檻區排到它前面
    // （用戶要查的就是這個商家的活動；排在三十幾張一般回饋後面等於看不到）。
    // 領券／即將開始已經清場的情況不用搬——一般回饋本來就收起來了。
    displayUnmetSpendResults(unmetSpendResults, amount, displayedMatchItem,
        matchedButNoActivity && !couponOnly && !upcomingOnly);

    displayResults(results, amount, displayedMatchItem, isBasicCashback, couponOnly || allBasicExcluded);

    // Display parking benefits - pass quick search keywords if available
    displayParkingBenefits(merchantValue, cardsToCompare, currentQuickSearchOption?.merchants);

    // Display new cardholder promos (filtered by user toggle, ownership, and merchant match)
    displayCardholderPromos(merchantValue, amount, currentQuickSearchOption?.merchants);

    // 結果分類導覽：所有區塊都畫完才知道有哪幾類
    updateResultsNav();

    const duration = performance.now() - startTime;
    diagStage('全部完成');
    if (typeof saveCalcDiagReport === 'function') saveCalcDiagReport(duration, merchantValue);
    console.log(`⏱️ calculateCashback 完成 - 耗時: ${duration.toFixed(2)}ms (${(duration / 1000).toFixed(2)}s)`);
    console.log(`📊 比較了 ${cardsToCompare.length} 張卡片，找到 ${results.length} 個結果`);

    } catch (err) {
        console.error('❌ calculateCashback 發生錯誤:', err);
    } finally {
        // 無條件清 timer + hide：若 150ms timer 還沒觸發就先 clearTimeout（overlay
        // 從未顯示過，loadingOverlay.hide() 的 shown guard 讓這是安全的 no-op）；
        // 若 timer 已經顯示了 overlay，這裡負責收尾隱藏。
        clearTimeout(loadingShowTimer);
        loadingOverlay.hide();
        if (typeof endSpotlightCalc === 'function') endSpotlightCalc();
    }
}

// 搜尋詞展開（fuzzy／統一詞別名／片語同義詞）。2026-10-17 起只是 expandSearchTerms（js/search-match.js）
// 的小寫包裝——以前兩邊各有一份幾乎一樣的程式，要靠人記得同步
function getAllSearchVariants(searchTerm) {
    return expandSearchTerms(String(searchTerm || '').toLowerCase().trim());
}

// ============================================================
// 搜尋三步之二「算」（2026-10-17 架構調整：找、算、顯示分三步）
// 輸入：findSearchHits() 的完整命中清單（每個元素至少有 originalItem）。
// **逐個名字**算每張卡（calculateCardCashback 用名字查索引），不能把所有名字丟進同一次計算：
// （當初的理由：分級卡有「cashbackRates 沒命中才看 specialItems／generalItems」的優先順序，那個順序是對
// 「每個名字」各自成立的。specialItems／generalItems 這種資料形狀已於 2026-11-17 移除——匯出端早就不產生，
// 所有通路都在 cashbackRates 裡；逐名字計算維持不變，calculateCardCashback 的介面就是一次一個名字。）
// 排序與合併照舊：每個名字的結果先依金額排一次再累加（JS sort 穩定，同分順序取決於進入順序），
// 最後 mergeResultsByActivity 把同卡同活動併成一列（matchedItems 收齊所有命中的名字）。
// 回傳 { results, upcoming }，皆已合併、未做最終排序（呼叫端照原本流程排序）。
// options.upcoming === false 時不算即將開始（商家頁生成器用不到）
// 首頁 calculateCashback 與商家頁生成器（tools/lib/merchant-cards.js）共用這一支，不要再各自抄一份
// ============================================================
async function calculateHitResults(hits, cards, amount, options = {}) {
    const list = Array.isArray(hits) ? hits : (hits ? [hits] : []);
    // 累計模式跳過的「單筆門檻」槽（見 singleThresholdSkipLog）：這一輪計算收集，狀態列用來提示「改用單筆查」
    const skipLog = new Set();
    singleThresholdSkipLog = skipLog;
    try {
        return await calculateHitResultsInner(list, cards, amount, options, skipLog);
    } finally {
        singleThresholdSkipLog = null;
    }
}

async function calculateHitResultsInner(list, cards, amount, options, skipLog) {
    const all = [];
    for (const hit of list) {
        const searchTerm = String(hit.originalItem).toLowerCase();
        const itemResults = (await Promise.all(cards.map(async card => {
            const rs = await calculateCardCashback(card, searchTerm, amount);
            return rs.map(r => ({ ...r, card, matchedItemName: r.matchedItem }));
        }))).flat().filter(r => r.cashbackAmount > 0);
        if (itemResults.length > 0) {
            itemResults.sort((a, b) => b.cashbackAmount - a.cashbackAmount);
            all.push(...itemResults);
        }
    }
    const results = combineStackedAccumulation(mergeResultsByActivity(all), amount);
    if (options.upcoming === false) return { results, upcoming: [], singleThresholdSkipped: skipLog.size };

    const upcoming = [];
    for (const hit of list) {
        const searchTerm = String(hit.originalItem).toLowerCase();
        const acts = await Promise.all(cards.map(async card => {
            const as = await findUpcomingActivity(card, searchTerm, amount);
            return as.map(a => ({ card, ...a, isUpcoming: true, matchedItemName: a.matchedItem }));
        }));
        upcoming.push(...acts.flat());
    }
    const unmet = await calculateUnmetSpendResults(list, cards, amount);
    return { results, upcoming: mergeResultsByActivity(upcoming), unmet, singleThresholdSkipped: skipLog.size };
}

// 疊加型累計活動（2026-12-31，站長問「有些每個門檻都拿、有些只拿最高門檻」）：
//   ・只拿最高門檻（級距，如帳單滿 1.5 萬回 100、滿 3 萬回 400）→ 資料用 minSpend／maxSpend 互斥寫法，同時只會中一槽，這裡不用管。
//   ・每個門檻都拿（疊加，如每滿 3 萬回 600，再加滿 6 萬加 600）→ 資料寫成兩槽、**活動名（category）寫一樣**，
//     這裡把「同卡、同活動名、同期間、都寫了 cumulative」的結果合成一張卡：回饋金額加總、計算明細兩層都列、
//     回饋率＝總回饋 ÷ 輸入金額。活動名不同就當兩個活動，各自一張卡（跟以前一樣）。
// 只動寫了 cumulative 的累計型結果；其他結果原封不動、順序不變。
function combineStackedAccumulation(results, amount) {
    const groups = new Map();
    const out = [];
    for (const r of results) {
        const g = r.matchedRateGroup;
        if (!g || !g.accumulation || !r.matchedCategory || r.isUpcoming) { out.push(r); continue; }
        const key = [r.card.id, r.matchedCategory, g.accumulation, r.periodStart || '', r.periodEnd || ''].join('\u0001');
        if (!groups.has(key)) { groups.set(key, r); out.push(r); continue; }
        const base = groups.get(key);
        const combined = {
            ...base,
            cashbackAmount: base.cashbackAmount + r.cashbackAmount,
            calculationLayers: [...(base.calculationLayers || []), ...(r.calculationLayers || [])],
            matchedItems: [...new Set([...(base.matchedItems || [base.matchedItem]), ...(r.matchedItems || [r.matchedItem])].filter(Boolean))],
            cap: Math.max(Number(base.cap) || 0, Number(r.cap) || 0) || null,
            stackedRateGroups: [...(base.stackedRateGroups || [base.matchedRateGroup]), r.matchedRateGroup]
        };
        // 門檻行顯示最低那一槽的門檻（第一個拿得到回饋的點）
        if (Number(r.matchedRateGroup.minSpend) > 0 && !(Number(base.matchedRateGroup.minSpend) > 0 && Number(base.matchedRateGroup.minSpend) <= Number(r.matchedRateGroup.minSpend))) {
            combined.matchedRateGroup = r.matchedRateGroup;
        }
        combined.rate = amount > 0 ? Math.round(combined.cashbackAmount / amount * 10000) / 100 : combined.rate;
        out[out.indexOf(base)] = combined;
        groups.set(key, combined);
    }
    return out;
}

// ============================================================
// 未達單筆門檻的活動（2026-11-14 站長要求：金額未滿 minSpend 的活動不要直接消失，另列一區供參考）
// 做法：不動 calculateCardCashback 的門檻判斷（金額未滿照樣跳過，進行中結果與排名完全不變），
// 而是對「這張卡比輸入金額高的每個 minSpend」各再算一次——金額就用門檻本身，
// 只留下「剛好在這個門檻解鎖」的槽（matchedRateGroup.minSpend === 門檻）。
// 所以回饋率、上限、計算明細都是計算引擎用門檻金額算出來的真結果，不是另外抄的一套。
// 級距活動（同一活動多個門檻）每一級都列（站長決定：全列）。
// 回傳的每筆多帶 isUnmetSpend＝true、unmetSpend＝門檻金額；同門檻內照 mergeResultsByActivity 合併。
// ============================================================
async function calculateUnmetSpendResults(hits, cards, amount) {
    const byThreshold = new Map();   // 門檻金額 → 結果清單（分開合併：合併鍵不含門檻，不同門檻不能併成一張）
    for (const card of cards) {
        const thresholds = [...new Set((card.cashbackRates || [])
            .map(g => Number(g.minSpend))
            .filter(t => t > amount))];
        if (thresholds.length === 0) continue;
        for (const hit of hits) {
            const searchTerm = String(hit.originalItem).toLowerCase();
            for (const t of thresholds) {
                const rs = await calculateCardCashback(card, searchTerm, t);
                for (const r of rs) {
                    if (!r.matchedRateGroup || Number(r.matchedRateGroup.minSpend) !== t || !(r.cashbackAmount > 0)) continue;
                    if (!byThreshold.has(t)) byThreshold.set(t, []);
                    byThreshold.get(t).push({ ...r, card, matchedItemName: r.matchedItem, isUnmetSpend: true, unmetSpend: t });
                }
            }
        }
    }
    const unmet = [];
    for (const list of byThreshold.values()) unmet.push(...mergeResultsByActivity(list));
    return unmet;
}

// 同一張卡「已經有符合的活動、再多刷一點就換到下一級」的未達門檻活動：不另開卡片，
// 改掛在那張進行中的結果卡上當一行提示（result.spendUpgrades）。
// 認定方式＝門檻數字接得上：進行中那槽的 maxSpend === 未達那槽的 minSpend（互斥槽／級距的寫法，
// 見 docs/project/cashback-engine.md 第 6 節），而且兩邊命中的是同一個商家。級距會一路接下去
// （A.max=B.min、B.max=C.min → B、C 都掛在 A 上）。不用活動類別比對：同一組互斥槽的類別名常常不同
// （中信 Uniopen「統一集團消費」／「統一集團踩點任務」）。
// 同一張卡有兩張以上接得上時，掛在類別名開頭最像的那張。回傳「沒被掛走」的未達門檻結果。
function attachSpendUpgrades(results, unmet) {
    if (!unmet || unmet.length === 0 || !results || results.length === 0) return unmet || [];
    const itemsOf = r => (r.matchedItems && r.matchedItems.length ? r.matchedItems : [r.matchedItem])
        .filter(Boolean).map(x => String(x).toLowerCase());
    const commonPrefix = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
    const anchors = new Map();   // `${cardId}|${門檻}` → 可以掛的進行中結果
    const addAnchor = (cardId, bound, r) => {
        const key = `${cardId}|${bound}`;
        if (!anchors.has(key)) anchors.set(key, []);
        if (!anchors.get(key).includes(r)) anchors.get(key).push(r);
    };
    results.forEach(r => {
        const max = Number(r.matchedRateGroup && r.matchedRateGroup.maxSpend);
        if (max > 0 && !r.isUpcoming) addAnchor(r.card.id, max, r);
    });
    const rest = [];
    [...unmet].sort((a, b) => a.unmetSpend - b.unmetSpend).forEach(u => {
        const uItems = itemsOf(u);
        const candidates = (anchors.get(`${u.card.id}|${u.unmetSpend}`) || [])
            .filter(r => itemsOf(r).some(x => uItems.includes(x)));
        if (candidates.length === 0) { rest.push(u); return; }
        const cat = String(u.matchedCategory || '');
        const target = candidates.reduce((best, r) =>
            commonPrefix(String(r.matchedCategory || ''), cat) > commonPrefix(String(best.matchedCategory || ''), cat) ? r : best);
        (target.spendUpgrades = target.spendUpgrades || []).push({
            minSpend: u.unmetSpend, rate: u.rate, cashbackAmount: u.cashbackAmount, category: u.matchedCategory || '',
            // 累計型（cumulative）的提示寫「累計滿」；fixed 寫「回 N 元」而不是 %（results-display.js）
            accumulation: (u.matchedRateGroup && u.matchedRateGroup.accumulation) || null,
            isFixed: !!(u.matchedRateGroup && u.matchedRateGroup.isFixed)
        });
        const nextBound = Number(u.matchedRateGroup && u.matchedRateGroup.maxSpend);
        if (nextBound > 0) addAnchor(u.card.id, nextBound, target);
    });
    return rest;
}

// 判斷搜尋詞是否「包含」某個項目名稱（term ⊇ item）。
// 中文允許任意 substring；英文要求詞彙邊界，避免 "singapore" 誤含 "gap"。
function termContainsItemWithBoundary(term, itemLower) {
    if (!term.includes(itemLower)) return false;
    const isChinese = /[\u4e00-\u9fa5]/.test(itemLower);
    if (isChinese) return true;
    const wordBoundaryRegex = new RegExp(
        `(^|\\s|[^a-z])${itemLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|\\s|[^a-z])`,
        'i'
    );
    return wordBoundaryRegex.test(term);
}

// 把商家名稱拆成可比對單元：主名稱（去掉括號）+ 每個括號內的別名。
// 括號是「唯一」的別名邊界（空格不算），所以雙語商家請統一寫成「中文名 (English)」。
// e.g. "酷澎 (Coupang)"      → ["酷澎", "coupang"]
//      "肯德基 (KFC)"        → ["肯德基", "kfc"]
//      "ToCoo! 日本租車網"   → ["tocoo! 日本租車網"]（無括號 → 整串當一個單元）
function getMerchantSearchUnits(merchantName) {
    const lower = String(merchantName || '').toLowerCase();
    const units = [];
    // 抓出所有括號內容（支援半形 () 與全形 （））
    const bracketRegex = /[(（]([^)）]*)[)）]/g;
    let m;
    while ((m = bracketRegex.exec(lower)) !== null) {
        const inner = m[1].trim();
        if (inner) units.push(inner);
    }
    // 去掉所有括號後的主名稱
    const main = lower.replace(/[(（][^)）]*[)）]/g, '').trim();
    if (main) units.push(main);
    return units.length > 0 ? units : [lower];
}

// B 類（補充資訊）嚴格比對：商家名稱 vs 已 fuzzy 展開的搜尋詞陣列。
// 規則：把商家拆成單元後，任一單元與任一搜尋詞 exact 或雙向 startsWith 即算命中。
// 嚴格的 startsWith（而非 includes）可避免 "日本7-ELEVEN門市" 誤匹配 "7-ELEVEN"。
// unit.startsWith(term) 額外排除「配對後緊接空白+全新英文單字」的情況，
// 避免 "Line Pay" 誤配到完全不同的產品 "Line Pay Money"（"money" 是新單字，不是同一商家的註記）。
// 雙語商家名稱請統一寫成 "中文 (English)" 括號格式（見 getMerchantSearchUnits），
// 才會被拆成獨立 unit 做 exact 比對，不會受此規則影響。
// 刻意不理精準搜尋（2026-11-02 站長裁定）：付款方式、導購、推薦連結是補充資訊，只認全等會少掉
// 家樂福→家樂福線上購物、摩斯→摩斯漢堡 這類正確結果
function merchantMatchesStrict(merchantName, searchVariants) {
    const units = getMerchantSearchUnits(merchantName);
    return units.some(unit =>
        searchVariants.some(term => {
            if (term === unit) return true;
            // 反方向也要擋「接著是另一個英文字」（2026-11-02）：以前 costco 對到「COS」、netflix 對到「NET」、
            // uber eats 對到「Uber Rider (Uber)」。pchome24h ⊇ pchome（接數字）、yahoo購物 ⊇ yahoo（接中文）照樣算
            if (term.startsWith(unit)) {
                const rest = term.slice(unit.length);
                if (/[a-z0-9]$/i.test(unit) && /^[a-z]/i.test(rest)) return false;
                return !/^\s+[a-z]/i.test(rest);
            }
            if (unit.startsWith(term)) {
                const rest = unit.slice(term.length);
                const isNewEnglishWord = /^\s+[a-z]/i.test(rest);
                return !isNewEnglishWord;
            }
            return false;
        })
    );
}

// 取得類別顯示名稱
function getCategoryDisplayName(category) {
    const categoryMap = {
        '玩數位': '切換「玩數位」方案',
        '樂饗購': '切換「樂饗購」方案',
        '趣旅行': '切換「趣旅行」方案',
        '集精選': '切換「集精選」方案',
        '來支付': '切換「來支付」方案',
        '童樂匯': CHILDREN_PLAN_CATEGORY
    };
    return categoryMap[category] || category;
}

// Base cashback rate for a domestic vs overseas transaction. Overseas falls
// back to basicCashback if the card has no dedicated overseasCashback field.
function resolveBaseRate(card, isOverseas) {
    return isOverseas ? (card.overseasCashback || card.basicCashback) : card.basicCashback;
}

// Domestic/海外 bonus component (rate + cap + display name) for a card+level.
// Priority: levelSettings first (bonus varies per level, e.g. 大戶卡),
// then top-level card fields (bonus is level-independent for all other
// cards, e.g. DBS Eco, 凱基誠品, 中信 uniopen, 滙豐 Live+, iLEO…).
// cap === null means uncapped (無上限). Shared by calculateLayeredCashback
// (Tier 3) and calculateStackedCashback (Layer 2) — same lookup either way.
function resolveBonusComponent(card, levelSettings, isOverseas) {
    if (isOverseas) {
        const rate = (levelSettings && levelSettings.overseasBonusRate) || card.overseasBonusRate || 0;
        const rawCap = (levelSettings && levelSettings.overseasBonusCap != null)
            ? levelSettings.overseasBonusCap : card.overseasBonusCap;
        return { rate, cap: (rawCap != null && rawCap > 0) ? rawCap : null, name: '國外消費加碼' };
    }
    const rate = (levelSettings && levelSettings.domesticBonusRate) || card.domesticBonusRate || 0;
    const rawCap = (levelSettings && levelSettings.domesticBonusCap != null)
        ? levelSettings.domesticBonusCap : card.domesticBonusCap;
    return { rate, cap: (rawCap != null && rawCap > 0) ? rawCap : null, name: '國內消費加碼' };
}

// Overflow rate for the simple (cap→rate_N, overflow→basic) path: basicCashback.
// Shared by calculateCardCashback's simple path and findUpcomingActivity.
// （2026-07-12 移除 meta/google 廣告 → overseasCashback 特例：所有廣告槽位
// 已改用明確的 cashbackModel（stacking），不再進簡單路徑——海外與否一律由
// cashbackModel 決定，程式不認通路名稱。）
function getOverflowRate(card) {
    return resolveBaseRate(card, false);
}

// ========== 跨槽引用 rate_N（見 docs/project/cross-slot-ref-and-minspend-spec.md）==========
// 語法：stacking（"+"）cashbackModel 字串裡的成分寫成裸 `rate_N`（無大括號），
// N＝同卡 card.cashbackRates 陣列的 1-based 槽位編號，引用「兄弟槽」。
// 與 `{rate_1}`（大括號、在 rate/cap 值欄位、hasLevels 卡讀 levelSettings）是完全
// 不同的兩套語法、不同欄位，不衝突——見 cashback-engine.md 第 6 節「命名澄清」。
const CROSS_SLOT_REF_RE = /^rate_(\d+)$/;

// 找出 cashbackModel（或其任一分隔符切出的成分）裡的 rate_N token，不管格式合不合法。
// 用於 stacking 分支之外的偵測（那些分支不支援 rate_N，只需要抓出來供 warn 用）。
function findRateNTokens(cashbackModel) {
    if (!cashbackModel) return [];
    const matches = cashbackModel.match(/rate_\d+/g);
    return matches || [];
}

// 用穩定 slot 號（Sheet 真實槽號，見 apps-script/cards-export.gs 的 rateObj.slot）
// 定位被引用槽，取代「陣列位置 cashbackRates[N-1]」——中間跳號（如 slot 1,3,5）
// 時陣列位置會漂移，slot 號不會。
// 相容：若這張卡的 cashbackRates 都沒有 `.slot` 欄（舊 cards.data 尚未重匯出），
// 退回舊的陣列位置 [N-1] 邏輯，行為不變。
function findRateGroupBySlot(card, slotNum) {
    const rates = card.cashbackRates;
    const hasSlotField = rates.some(rg => rg && rg.slot != null);
    if (hasSlotField) {
        return rates.find(rg => rg && rg.slot === slotNum) || null;
    }
    return rates[slotNum - 1] || null;
}

// 解析 stacking cashbackModel 裡的 rate_N 跨槽引用，回傳獨立 layer 陣列
// [{ rate, cap, name }]，供 calculateStackedCashback 疊加。
// 非遞迴：只讀被引用槽的原始 rate/cap 數字，不執行它自己的 cashbackModel
// ——這是避免循環引用、避免重複算 basic 的關鍵設計。
// 被引用槽若是 {...} placeholder（hasLevels 卡），用同一 levelSettings 經
// parseCashbackRate/parseCashbackCap 解析，與現有 placeholder 系統一致。
function resolveCrossSlotLayers(card, cashbackModel, levelSettings) {
    if (!card || !cashbackModel || !Array.isArray(card.cashbackRates)) return [];
    const layers = [];
    for (const rawToken of cashbackModel.split('+')) {
        const token = rawToken.trim();
        const m = token.match(CROSS_SLOT_REF_RE);
        if (!m) continue;
        const slotNum = parseInt(m[1], 10);
        const refGroup = findRateGroupBySlot(card, slotNum);
        if (!refGroup) {
            console.error(`❌ ${card.name || card.id}: cashbackModel "${cashbackModel}" 引用不存在的槽 rate_${slotNum}（該卡只有 ${card.cashbackRates.length} 槽）`);
            continue;
        }
        const refRate = parseCashbackRate(refGroup.rate, card, levelSettings);
        const refCap = parseCashbackCap(refGroup.cap, card, levelSettings);
        layers.push({ rate: refRate, cap: refCap, name: refGroup.category || `活動${slotNum}加碼` });
    }
    return layers;
}

// rate_N 僅在 stacking（"+"）分支支援；waterfall（">"）與裸 rate 分支偵測到就
// console.error 一筆並忽略該 token（不得靜默算錯）——見 spec 功能一末段。
function warnIfCrossSlotRefMisused(card, cashbackModel) {
    const tokens = findRateNTokens(cashbackModel);
    if (tokens.length === 0) return;
    console.error(`❌ ${card.name || card.id}: cashbackModel "${cashbackModel}" 在非 stacking("+") 分支使用 ${tokens.join(', ')}——跨槽引用僅 "+" 支援，已忽略該 token`);
}

// The rate to SHOW the user for a cashbackRate item. For stacking models
// ("...+...BonusRate", e.g. Sport 卡 Apple Pay) rate_N holds only the
// designated-channel rate, so the displayed rate is designated + basic + bonus
// (3%+1%+1% = 5%) — identical to what the search-result card shows (this mirrors
// calculateStackedCashback's totalRate). For every other model, or blank,
// rate_N is already a total and is shown as-is.
// 跨槽引用（裸 rate_N，見上方）也計入加總，讓排序與詳情頁顯示跟實際計算一致。
function getDisplayRate(card, rateGroup, designatedRate, levelSettings) {
    // fixed 槽的 rate 是「回多少元」不是 %：回傳「剛好達門檻時」的參考回饋率（見 fixedReferenceRate）
    if (rateGroup && rateGroup.isFixed) return fixedReferenceRate(card, rateGroup, designatedRate, levelSettings);
    const model = rateGroup && rateGroup.cashbackModel;
    if (!model || !model.includes('+')) return designatedRate;
    // 海外偵測＝字串裡有海外成分（加碼 overseasBonusRate 或基準 overseasCashback）。
    // overseasCashback 是「海外基準」token，必須也算海外訊號，否則 resolveBaseRate
    // 會退回 basicCashback（國內基準）——`rate+overseasCashback` 這種只列海外基準、
    // 沒列海外加碼的 model 就會少算（幣倍卡 slot2 曾 4%+1%=5% 而非 4%+2%=6%）。
    // ⚠️ 三處同步：getDisplayRate / rateCompositionData / 呼叫端 isOverseasModel。
    const isOverseas = model.includes('overseasBonusRate') || model.includes('overseasCashback');
    // Fix B（2026-07-16）：基本層與加碼層都只在 model 字串明確列出對應成分時才計入，
    // 不再無條件加——「寫什麼才加什麼」。基本層關鍵字＝basic 或 overseasCashback
    // （海外 model 用 basic 寬鬆指代 overseasCashback base，故兩者任一即算有列基準）。
    // 見 cashback-engine.md 第 6 節、calculateStackedCashback 的 applyBase/applyBonus gate。
    const applyBase = model.includes('basic') || model.includes('overseasCashback');
    const applyBonus = model.includes('domesticBonusRate') || model.includes('overseasBonusRate');
    const basicRate = applyBase ? resolveBaseRate(card, isOverseas) : 0;
    const { rate: bonusRateRaw } = resolveBonusComponent(card, levelSettings, isOverseas);
    const bonusRate = applyBonus ? bonusRateRaw : 0;
    const crossSlotRate = resolveCrossSlotLayers(card, model, levelSettings)
        .reduce((sum, layer) => sum + (layer.rate || 0), 0);
    return Math.round((designatedRate + basicRate + bonusRate + crossSlotRate) * 100) / 100;
}

// 詳情頁「回饋組成」：只有 stacking 模型（cashbackModel 含 '+'）需要解釋加總的來源（如 5% = 3%+1%+1%）；
// 其他模型 rate 即總率，沒有組成可看。2026-11-22 起不再有計算機圖示鈕——回饋率數字本身變成按鈕
// （renderPlanRow 產生，class calc-breakdown-btn），組成資料以 JSON 存在按鈕的 data-comp，
// 點擊由 toggleRateComposition 展開抽屜。
// 成分表（[{ name, rate, cap }]）：stacking 模型各成分的率與上限，不含金額。
// 「回饋組成」抽屜與「消費上限」顯示（resolveDisplayCap）共用同一份推導，
// 兩處不會各算各的。非 stacking 模型回空陣列（rate_N 本身即總率、無成分可拆）。
function buildRateCompositionRows(card, rateGroup, designatedRate, designatedCap, levelSettings) {
    if (rateGroup && rateGroup.isFixed) return [];   // fixed 槽：回饋是固定金額，沒有 % 組成可拆
    const model = rateGroup && rateGroup.cashbackModel;
    if (!model || !model.includes('+')) return [];
    // 海外偵測含 overseasCashback（海外基準 token）——理由與三處同步規則見 getDisplayRate。
    const isOverseas = model.includes('overseasBonusRate') || model.includes('overseasCashback');
    // Fix B（2026-07-16）：基本層與加碼層都只在 model 字串明確列出時才顯示——
    // 與 getDisplayRate、calculateStackedCashback 的 gate 一致，三處必須同步。
    const applyBase = model.includes('basic') || model.includes('overseasCashback');
    const applyBonus = model.includes('domesticBonusRate') || model.includes('overseasBonusRate');
    const basicRate = applyBase ? resolveBaseRate(card, isOverseas) : 0;
    const { rate: bonusRate, cap: bonusCap, name: bonusName } = resolveBonusComponent(card, levelSettings, isOverseas);

    const rows = [];
    // 本槽自己的成分以 category 命名（與跨槽引用行一致）；category 空才退回通用名。
    if (designatedRate > 0) rows.push({ name: (rateGroup.category || '指定通路加碼'), rate: designatedRate, cap: (designatedCap && designatedCap > 0) ? designatedCap : null });
    if (basicRate > 0) rows.push({ name: isOverseas ? '國外基本回饋' : '基本回饋', rate: basicRate, cap: null });
    if (applyBonus && bonusRate > 0) rows.push({ name: bonusName, rate: bonusRate, cap: bonusCap });
    // 跨槽引用（rate_N）：每個被引用槽是獨立一行，各自的 category + rate + cap
    resolveCrossSlotLayers(card, model, levelSettings).forEach(layer => {
        if (layer.rate > 0) rows.push({ name: layer.name, rate: layer.rate, cap: layer.cap });
    });
    return rows;
}

// 一組「層」（成分表 rows 或計算層 layers，兩者都有 .cap）裡真的會咬到的上限：
// 取最小的正值上限；全部無上限（或沒有層）回 null＝無上限。
function minPositiveCap(layers) {
    const caps = (layers || []).map(l => l && l.cap).filter(c => c != null && c > 0);
    return caps.length > 0 ? Math.min(...caps) : null;
}

// 顯示用的「消費上限」（2026-09-30）：槽位自己的 cap 為空時，不代表真的無上限——
// stacking 模型的加碼層有自己的上限（大戶卡 slot22 的 4% 海外加碼受該級別
// overseasBonusCap = 25,000 限制，計算時 calculateStackedCashback Layer 2 確實有套），
// 而骨幹槽的標準配方就是 cap 留空（cashback-engine.md 第 5 節），於是那一格一路顯示
// 「無上限」——算對、只有顯示騙人。這裡改成從成分表取實際會咬到的上限。
// ⚠️ 純顯示：計算完全不經過這裡（槽位 cap 仍只餵「指定通路加碼」層）。
function resolveDisplayCap(card, rateGroup, parsedCap, levelSettings) {
    if (parsedCap != null && parsedCap > 0) return parsedCap;
    return minPositiveCap(buildRateCompositionRows(card, rateGroup, 0, null, levelSettings));
}

// 搜尋結果卡用的同一件事：計算層（calculateStackedCashback／calculateLayeredCashback
// 產出的 layers）已經帶著每層實際套用的 cap，直接取最小正值即可，不必重推成分。
function resolveDisplayCapFromLayers(layers) {
    return minPositiveCap(layers);
}

// 回傳已 escape 的 data-comp JSON 字串；沒有組成可看（成分不到兩層）回 ''（呼叫端據此決定回饋率要不要變成按鈕）
function rateCompositionData(card, rateGroup, designatedRate, designatedCap, levelSettings) {
    const rows = buildRateCompositionRows(card, rateGroup, designatedRate, designatedCap, levelSettings);
    if (rows.length < 2) return '';

    const total = Math.round(rows.reduce((s, r) => s + r.rate, 0) * 100) / 100;
    return escapeHtml(JSON.stringify({ rows, total }));
}

// 詳情頁：逐筆整理 cashbackRates（2026-07-09 起不再按 rate+cap 合併），回饋率顯示
// getDisplayRate 加總值（stacking 模型 = 指定+基本+加碼）。
// 2026-11-17 起回傳 entry 清單、不再自己拼 HTML：每筆 entry 是「一列回饋」，
// 由呼叫端交給 planCardsHtml()（js/card-detail.js）併成「同方案一張卡」
// （標題、回饋消費上限、活動期間相同的併卡；卡片與卡內各列依回饋率由高到低）。
// options.levelName＝目前級別名稱，rate 寫 {specialRate} 之類 placeholder 的槽會標「(分級: …)」。
// 回傳 { entries, upcoming }；upcoming 為 30 天內即將開始的活動（逐筆、含 category）。
async function renderCashbackRatesIndividually(card, levelData, options = {}) {
    const { levelName = '' } = options;
    const activeRates = [];
    const upcoming = [];

    for (const rate of card.cashbackRates) {
        if (rate.hideInDisplay) continue;
        if (!isRateGroupInLevel(card, rate, levelData)) continue; // 級別專屬槽位（onlySlots）
        const status = getRateStatus(rate.periodStart, rate.periodEnd);
        if (status !== 'active' && status !== 'always' && status !== 'upcoming') continue;

        const parsedRate = await parseCashbackRate(rate.rate, card, levelData);
        // 槽位自己的 cap＝「指定通路加碼」層的上限，留空就是這一層無上限。
        // （2026-07-17 移除 capFallbackToLevel：舊 fallback 會把留空的槽顯示成級別
        // 的 cap 欄位——那是張冠李戴；需要級別 cap 的指定通路槽請明確填 {cap}。
        // 2026-09-30 起顯示改走 resolveDisplayCap：不是回頭猜，而是取計算真的套到的
        // 加碼層上限，見下一行。）
        const parsedCap = parseCashbackCap(rate.cap, card, levelData);
        // cap 留空的 stacking 槽改顯示加碼層的實際上限（見 resolveDisplayCap）；
        // parsedCap 本身不動——「回饋組成」按鈕要的是這個槽自己的指定通路上限。
        const displayCap = resolveDisplayCap(card, rate, parsedCap, levelData);
        const displayRate = getDisplayRate(card, rate, parsedRate, levelData);

        if (status === 'upcoming') {
            if (isUpcomingWithinDays(rate.periodStart, 30)) {
                upcoming.push({
                    ...fixedEntryFields(rate, parsedRate, parsedCap),
                    // 即將開始的卡原本不標門檻；只有 fixed／累計型才標（看得出是滿額型），其他維持原樣
                    minSpend: (rate.isFixed || rate.accumulation) ? rate.minSpend : undefined,
                    parsedRate: displayRate,
                    parsedCap: displayCap,
                    items: rate.items || [],
                    conditions: rate.conditions ? [{ category: rate.category || '', conditions: rate.conditions }] : [],
                    period: rate.period,
                    periodStart: rate.periodStart,
                    periodEnd: rate.periodEnd,
                    status: 'upcoming',
                    category: rate.category
                });
            }
            continue;
        }
        activeRates.push({ rate, parsedRate, parsedCap, displayCap, displayRate });
    }

    // 按顯示回饋率（加總後）由高到低排序（同分維持資料順序）
    activeRates.sort((a, b) => b.displayRate - a.displayRate);

    const entries = activeRates.map(({ rate, parsedRate, parsedCap, displayCap, displayRate }) => ({
        rate: displayRate,
        // fixed 槽：回饋率欄寫「300 元」、門檻行寫「累計滿」（fixedEntryFields，js/results-display.js）
        ...fixedEntryFields(rate, parsedRate, parsedCap),
        // 回饋率由級別決定的槽才標「(分級: …)」（見 cdRateUsesLevel／cdLevelLabel）
        levelLabel: cdRateUsesLevel(rate) ? cdLevelLabel(card, levelName) : '',
        // stacking 模型的回饋率可點開「回饋組成」，解釋加總的來源
        rateComp: rateCompositionData(card, rate, parsedRate, parsedCap, levelData),
        capText: formatRateCardCap(displayCap),
        title: rate.category,
        endingSoonEnd: rate.periodEnd,
        // 滿額門檻；maxSpend（未滿門檻）只影響匹配、不顯示標註（2026-07-17 用戶定案）
        minSpend: rate.minSpend,
        merchants: { items: rate.items },
        period: rate.period,
        conditions: rate.conditions,
        // 銀行官方登錄連結（有 registerLink 才長出來；conditions 空的組別一樣要能顯示）
        registerLink: rate.registerLink
    }));

    return { entries, upcoming };
}

/**
 * Calculate layered cashback for cards with multi-tier reward structures
 * Used for cards like DBS Eco where multiple reward rates stack with independent caps
 *
 * @param {Object} card - The card object
 * @param {Object} levelSettings - Level settings containing bonus rates and caps
 * @param {number} amount - Transaction amount
 * @param {number} displayedRate - Total displayed rate (for reference)
 * @param {number} cap - Consumption cap for the highest tier bonus
 * @param {boolean} isOverseas - Whether this is an overseas transaction
 * @returns {Object} - { cashbackAmount, layers }
 */
// Waterfall cashback for designated-channel cards that also carry a 國內/海外
// 加碼 (e.g. 永豐大戶卡 悠遊卡自動加值). The designated rate is a flat TOTAL
// within its own cap and does NOT overlap basic; only the OVERFLOW beyond that
// cap drops down to 基本 + 加碼. Driven entirely by data fields (designated
// rate/cap from the matched rateGroup, bonus rate/cap from levelSettings or the
// top-level card) — no card-specific branching.
//
//   Tier 1 指定通路 : min(amount, designatedCap) × designatedRate   (flat, no basic overlap)
//   Tier 2 基本回饋 : overflow × baseRate                            (無上限)
//   Tier 3 國內/海外加碼 : min(overflow, bonusCap) × bonusRate        (capped)
function calculateLayeredCashback(card, levelSettings, amount, displayedRate, cap, isOverseas = false) {
    const layers = [];
    let totalCashback = 0;

    // Tier 1: designated channel — flat total rate within its own cap, no basic overlap
    const designatedAmount = (cap && cap > 0) ? Math.min(amount, cap) : amount;
    const designatedCashback = Math.floor(designatedAmount * displayedRate / 100);
    layers.push({
        name: '指定通路',
        rate: displayedRate,
        applicableAmount: designatedAmount,
        cashback: designatedCashback,
        cap: (cap && cap > 0) ? cap : null
    });
    totalCashback += designatedCashback;

    const overflow = amount - designatedAmount;

    if (overflow > 0) {
        // Tier 2: base rate on the overflow (no cap).
        const baseRate = resolveBaseRate(card, isOverseas);
        const baseAmount = basicApplicableAmount(card, overflow);   // basicUnit：零頭不算
        const baseCashback = Math.floor(baseAmount * baseRate / 100);
        layers.push({
            name: '基本回饋',
            rate: baseRate,
            applicableAmount: baseAmount,
            cashback: baseCashback,
            cap: null
        });
        totalCashback += baseCashback;

        // Tier 3: 國內/海外加碼 on the overflow.
        const { rate: bonusRate, cap: bonusCap, name: bonusName } = resolveBonusComponent(card, levelSettings, isOverseas);

        if (bonusRate > 0) {
            // bonusCap null = apply to full overflow (無上限)
            const bonusApplicableAmount = bonusCap != null ? Math.min(overflow, bonusCap) : overflow;
            const bonusCashback = Math.floor(bonusApplicableAmount * bonusRate / 100);
            layers.push({
                name: bonusName,
                rate: bonusRate,
                applicableAmount: bonusApplicableAmount,
                cashback: bonusCashback,
                cap: bonusCap // null = 無上限, preserved for display
            });
            totalCashback += bonusCashback;
        }
    }

    return {
        cashbackAmount: totalCashback,
        layers: layers
    };
}

// ========== 滿額送固定金額（fixed，2026-12-31）==========
// cashbackModel 寫 fixed+cumulative（或 fixed+basic+cumulative 等），rate_N＝每次回饋的金額或點數，
// minSpend_N＝累計門檻，也是「每滿」的單位；cap_N＝最多算到多少消費（空白＝無上限）。
//   回饋＝floor(min(A, cap) ÷ minSpend) × rate_N；A < minSpend 時這一槽不匹配（進「未達門檻」區）。
// fixed 以外剩下的成分（basic、domesticBonusRate、overseasCashback、rate_N 跨槽…）照 stacking 的
// 「寫什麼才加什麼」規則加在全額上（designated 層＝0），所以 fixed+basic＝滿額回饋＋基本回饋。
function fixedComponentFlags(model) {
    const m = model || '';
    return {
        isOverseas: m.includes('overseasBonusRate') || m.includes('overseasCashback'),
        applyBase: m.includes('basic') || m.includes('overseasCashback'),
        applyBonus: m.includes('domesticBonusRate') || m.includes('overseasBonusRate')
    };
}

function computeFixedReward(rateGroup, reward, amount, cap) {
    const unit = Number(rateGroup && rateGroup.minSpend);
    const applicableAmount = (cap && cap > 0) ? Math.min(amount, cap) : amount;
    // 沒填 minSpend（匯出 QA 會擋）：當作命中就回一次，不猜單位
    const times = unit > 0 ? Math.floor(applicableAmount / unit) : (amount > 0 ? 1 : 0);
    const r = Number(reward) || 0;
    return { times, unit: unit > 0 ? unit : null, applicableAmount, cashback: times * r, reward: r };
}

// 釘選到刷卡小抄、配卡組合頁比對「活動還在不在」用的回饋率：fixed 槽的結果回饋率隨金額變
// （回饋金額 ÷ 輸入金額），存下來就對不回去，改存參考回饋率（fixedReferenceRate）；其他槽照舊用 result.rate
// card 可省略（calculateHitResults 的結果已帶 result.card；直接呼叫 calculateCardCashback 的結果沒帶，要傳）
function pinRateOf(result, card = null) {
    const c = card || (result && result.card);
    if (!result || !result.isFixed || !result.matchedRateGroup || !c) return result ? result.rate : 0;
    return fixedReferenceRate(c, result.matchedRateGroup, result.specialRate, null);
}

// 詳情頁排序、推薦活動等「沒有金額」的地方要一個數字：用「剛好達門檻」那一刻的回饋率
// （300 ÷ 5,000＝6%），再加上 model 列出的基本／加碼／跨槽成分。只是參考值，搜尋結果的
// 回饋率一律是「實際回饋金額 ÷ 輸入金額」（calculateCardCashback 的 fixed 分支）。
function fixedReferenceRate(card, rateGroup, reward, levelSettings) {
    const unit = Number(rateGroup.minSpend);
    const fixedPart = unit > 0 ? (Number(reward) || 0) / unit * 100 : 0;
    const model = rateGroup.cashbackModel || '';
    const f = fixedComponentFlags(model);
    const basicRate = f.applyBase ? resolveBaseRate(card, f.isOverseas) : 0;
    const bonusRate = f.applyBonus ? resolveBonusComponent(card, levelSettings, f.isOverseas).rate : 0;
    const crossSlotRate = resolveCrossSlotLayers(card, model, levelSettings)
        .reduce((sum, layer) => sum + (layer.rate || 0), 0);
    return Math.round((fixedPart + basicRate + bonusRate + crossSlotRate) * 100) / 100;
}

// Stacking (疊加) model: all rate components apply to the same spending amount simultaneously.
// Used when cashbackModel = "...+domesticBonusRate" or "...+overseasBonusRate".
// rate_N for a stacking item holds ONLY the designated-channel rate (e.g. Sport 卡
// Apple Pay rate_N = 3, not 5) — it does NOT include basic/bonus. The displayed
// 回饋率 (totalRate) is computed here as designated + basic + bonus for the user.
// Each component has its own cap; they are applied concurrently (not waterfall).
// extraLayers（optional）：跨槽引用 rate_N 解析出的獨立層 [{ rate, cap, name }]
// （見 resolveCrossSlotLayers）。每層都吃自己的 cap、獨立作用於全額，
// 與 Layer 1-3 完全對等地加入 totalCashback/totalRate。空陣列/未傳都安全（鐵則4：
// 用 length 判斷，不靠陣列本身的 truthiness）。
function calculateStackedCashback(card, levelSettings, amount, designatedRate, cap, isOverseas = false, extraLayers = [], applyBonus = true, applyBase = true, designatedName = '指定通路加碼') {
    const layers = [];
    let totalCashback = 0;

    const basicRate = applyBase ? resolveBaseRate(card, isOverseas) : 0;
    const { rate: bonusRate, cap: bonusCap, name: bonusName } = resolveBonusComponent(card, levelSettings, isOverseas);

    // Layer 1: base cashback on ALL spending (no cap) — gated by applyBase（Fix B）：
    // 基本層只在 model 字串列出 basic/overseasCashback 時才加（「寫什麼才加什麼」）。
    // 海外模型的 base 由 resolveBaseRate 自動給 overseasCashback。
    if (applyBase && basicRate > 0) {
        // basicUnit（卡片層，如每滿 100 元 1 點）：零頭不算，見 basicApplicableAmount（js/core-utils.js）
        const basicAmount = basicApplicableAmount(card, amount);
        const basicCashback = Math.floor(basicAmount * basicRate / 100);
        layers.push({ name: isOverseas ? '國外基本回饋' : '基本回饋', rate: basicRate, applicableAmount: basicAmount, cashback: basicCashback, cap: null });
        totalCashback += basicCashback;
    }

    // Layer 2: Bonus (domestic / overseas), within its own cap — gated by
    // applyBonus (Fix B, 2026-07-16): the card-level bonus rate only applies
    // when the cashbackModel string actually lists domesticBonusRate/
    // overseasBonusRate as a component; see cashback-engine.md 第 6 節.
    if (applyBonus && bonusRate > 0) {
        const bonusAmount = bonusCap != null ? Math.min(amount, bonusCap) : amount;
        const bonusCashback = Math.floor(bonusAmount * bonusRate / 100);
        layers.push({ name: bonusName, rate: bonusRate, applicableAmount: bonusAmount, cashback: bonusCashback, cap: bonusCap });
        totalCashback += bonusCashback;
    }

    // Layer 3: Designated channel rate (from rate_N as-is), within cashbackRate cap
    if (designatedRate > 0) {
        const designatedAmount = (cap && cap > 0) ? Math.min(amount, cap) : amount;
        const designatedCashback = Math.floor(designatedAmount * designatedRate / 100);
        layers.push({ name: designatedName || '指定通路加碼', rate: designatedRate, applicableAmount: designatedAmount, cashback: designatedCashback, cap: (cap && cap > 0) ? cap : null });
        totalCashback += designatedCashback;
    }

    // Extra layers: cross-slot rate_N references. Each is a fully independent
    // layer (own cap, applies to the full amount) — non-recursive, so this can
    // never double-count or loop (see resolveCrossSlotLayers).
    let extraRateSum = 0;
    if (extraLayers.length > 0) {
        for (const extra of extraLayers) {
            if (!extra || !(extra.rate > 0)) continue;
            const extraAmount = (extra.cap != null && extra.cap > 0) ? Math.min(amount, extra.cap) : amount;
            const extraCashback = Math.floor(extraAmount * extra.rate / 100);
            layers.push({ name: extra.name, rate: extra.rate, applicableAmount: extraAmount, cashback: extraCashback, cap: (extra.cap != null && extra.cap > 0) ? extra.cap : null });
            totalCashback += extraCashback;
            extraRateSum += extra.rate;
        }
    }

    // Displayed 回饋率 = sum of all active components (e.g. 3%+1%+1% = 5%)
    // basicRate 已在宣告時受 applyBase gate、bonusRate 在此受 applyBonus gate（Fix B）——
    // 顯示率與實際計入金額一致（金額層 Layer 1/2 各自已 gate）。
    const totalRate = designatedRate + basicRate + (applyBonus ? bonusRate : 0) + extraRateSum;

    return { cashbackAmount: totalCashback, layers, totalRate };
}

// 註：2026-07-30 移除「切換「JCB日本賞」方案」的發卡組織篩選——該活動已下架，國泰目前
// 沒有以發卡組織為條件的活動。`cubeIssuer` 僅保留為用戶資料（我的卡片一覽顯示），
// 不再參與搜尋配對；若日後又出現發卡組織限定活動，比照下方 shouldSkipBirthdayPlan() 的
// 前綴比對寫法加回，不要用 category 全等。

// 慶生月方案的類別判斷（"切換「慶生月」方案" 為前綴，資料裡帶有子類別後綴，
// 例如「切換「慶生月」方案 - 購物/體驗」「... - 美食」，所以不能用全等比對）。
const BIRTHDAY_PLAN_CATEGORY_PREFIX = '切換「慶生月」方案';
function isBirthdayPlanCategory(category) {
    return typeof category === 'string' && category.includes(BIRTHDAY_PLAN_CATEGORY_PREFIX);
}

// 慶生月活動是否該在搜尋結果中被過濾掉：
// 用戶「有設定生日月份」才篩選（只在該月份顯示）；沒設定就不篩選、一律顯示。
function shouldSkipBirthdayPlan(category) {
    if (!isBirthdayPlanCategory(category)) return false;
    if (userBirthdayMonth === null || userBirthdayMonth === undefined) return false;
    return !isBirthdayMonth;
}

// 級別專屬槽位（levelSettings 的 onlySlots／keepSlots，2026-10-07 為國泰 CUBE「固定回饋」方案新增）：
//   "固定回饋": { "onlySlots": [17, 18], "keepSlots": [14] }
// - onlySlots＝這個級別的專屬槽：選這個級別時只有 onlySlots＋keepSlots 適用；
//   專屬槽被認領後，其他（沒寫 onlySlots 的）級別就不適用它們。
// - keepSlots＝跟一般級別共用、在這個級別也照樣適用的槽（如一般回饋特列項目）；不被認領。
// 以後新增的槽沒被任何級別認領 → 自動歸一般級別，資料端不用逐槽標記。
// 搜尋配對、即將開始、詳情頁、promos 卡片特色都走這支，判斷一致才不會「詳情頁有、搜尋沒有」。
// levelData 是用戶目前級別的設定物件（null＝當成一般級別）。槽號用 .slot（Sheet 真實槽號）。
function isRateGroupInLevel(card, rateGroup, levelData) {
    if (!card || !card.hasLevels || !card.levelSettings || !rateGroup) return true;
    const slot = Number(rateGroup.slot);
    const has = list => Array.isArray(list) && list.map(Number).includes(slot);
    if (levelData && Array.isArray(levelData.onlySlots)) {
        return has(levelData.onlySlots) || has(levelData.keepSlots);
    }
    return !Object.values(card.levelSettings).some(lv => lv && has(lv.onlySlots));
}

// Calculate cashback for a specific card
// 累計模式下被跳過的「單筆門檻」槽（rateGroup 物件）。calculateHitResults 算一輪時設成 Set、算完設回 null；
// calculateCardCashback 只負責往裡面加（null 時不收集）。用 Set 收槽本身，同一槽被多個名字命中只算一次
let singleThresholdSkipLog = null;

async function calculateCardCashback(card, searchTerm, amount) {
    let allMatches = []; // Collect ALL matching activities
    let selectedLevel = null; // Track selected level for display
    const amountMode = getAmountMode();   // 'single'（預設，跟改版前完全一樣）或 'cumulative'

    // Get all possible search variants
    const searchVariants = getAllSearchVariants(searchTerm);

    // Get level settings if card has levels
    let levelData = null;
    if (card.hasLevels) {
        const defaultLevel = Object.keys(card.levelSettings)[0];
        const resolved = await resolveCardLevel(card, defaultLevel);
        levelData = resolved.data;
        selectedLevel = resolved.level; // Store selected level for display
    }

    // Check exact matches for all search variants using index
    if (card._itemsIndex) {
        const processedRateGroups = new Set();

        for (const variant of searchVariants) {
            const indexMatches = card._itemsIndex.get(variant);
            if (!indexMatches) continue;

            const cashbackMatches = indexMatches.filter(match => match.type === 'cashbackRate');

            for (const match of cashbackMatches) {
                const rateGroup = match.rateGroup;

                // Skip if already processed
                if (processedRateGroups.has(rateGroup)) continue;
                processedRateGroups.add(rateGroup);

                // Only consider active rates for cashback calculation (not upcoming)
                const rateStatus = getCachedRateStatus(rateGroup.periodStart, rateGroup.periodEnd);
                if (rateStatus !== 'active' && rateStatus !== 'always') {
                    continue;
                }

                // 慶生月方案：用戶有設定生日月份時只在該月份配對；未設定則不篩選
                if (shouldSkipBirthdayPlan(rateGroup.category)) {
                    continue;
                }

                // 童樂匯方案只對符合資格的用戶配對
                if (rateGroup.category === CHILDREN_PLAN_CATEGORY && !isChildrenEligible) {
                    continue;
                }

                // 級別專屬槽位（onlySlots）：不屬於目前級別的槽不配對
                if (!isRateGroupInLevel(card, rateGroup, levelData)) {
                    continue;
                }

                // 滿額門檻 minSpend/maxSpend：金額 < minSpend 或 amount >= maxSpend
                // 時此槽不符資格——純粹不匹配，不貢獻此活動回饋，也不退回 basic
                // （退回 basic 的邏輯已移除：用戶會用另一槽的 maxSpend 負責未滿門檻
                // 的回饋，退回 basic 會跟那槽打架、產生重複結果。見
                // docs/project/cross-slot-ref-and-minspend-spec.md 2026-07-16 更正）。
                //
                // 累計模式（首頁金額框前選「累計」，2026-12-31）：輸入的是本月在這個通路累計刷多少，
                // 看不到每一筆，所以「單筆門檻」（有 minSpend、model 沒寫期間）的槽不算，記下來讓狀態列
                // 提示「改用單筆查」；「單筆未滿」（有 maxSpend、沒寫期間）的槽當作符合、照 cap 算。
                // 有 cumulative 的槽兩種模式都跟現在一樣，門檻拿輸入金額比。都往少算的方向定。
                const isSingleThreshold = !rateGroup.accumulation;
                if (amountMode === 'cumulative' && isSingleThreshold && rateGroup.minSpend) {
                    if (singleThresholdSkipLog) singleThresholdSkipLog.add(rateGroup);
                    continue;
                }
                if (rateGroup.minSpend && amount < rateGroup.minSpend) {
                    continue;
                }
                if (rateGroup.maxSpend && amount >= rateGroup.maxSpend &&
                    !(amountMode === 'cumulative' && isSingleThreshold)) {
                    continue;
                }

                // 解析 rate 值（支援 {rate}、{specialRate} 等任意 levelSettings 欄位）
                let parsedRate = await parseCashbackRate(rateGroup.rate, card, levelData);
                let parsedCap = parseCashbackCap(rateGroup.cap, card, levelData);

                // Find the exact matched item name
                const exactMatch = rateGroup.items.find(item => item.toLowerCase() === variant);

                // 隱藏槽（hideInDisplay）與一般活動走完全相同的計算與匹配邏輯：
                // cashbackModel 空 → 預設行為；有值 → 以 model 為準（rate=0 表示
                // 「無指定通路加碼成分」，如純 basic+加碼 的一般消費槽）。
                const applicableCap = parsedCap !== null ? parsedCap : rateGroup.cap;
                console.log(`✅ ${card.name}: 匹配到 cashbackRates "${exactMatch}" (${parsedRate}%)`);

                // Add this match to allMatches array
                allMatches.push({
                    rate: parsedRate,
                    cap: applicableCap,
                    matchedItem: exactMatch,
                    matchedCategory: rateGroup.category || null,
                    matchedRateGroup: rateGroup
                });
            }
        }
    }

    // Calculate cashback for each match and return array of results
    const results = allMatches.map(match => {
        const { rate, cap, matchedItem, matchedCategory, matchedRateGroup } = match;

        let cashbackAmount = 0;
        let effectiveAmount = amount;
        let totalRate = rate;
        let calculationLayers = null;

        // Determine calculation path based on cashbackModel field and card bonus rates.
        // cashbackModel values (set per-cashbackRate item in Sheet); the name lists
        // every rate component that applies, in order of cap consumption:
        //   "rate" / "rate+basic"           → just the rate, basic on overflow, NO bonus
        //   "rate+basic+domesticBonusRate"  → stacking: designated + basic + domestic bonus
        //   "rate+basic+overseasBonusRate"  → stacking: designated + basic + overseas bonus
        //   "basic+domesticBonusRate"       → stacking, no designated (general 國內消費)
        //   "basic+overseasBonusRate"       → stacking, no designated (general 國外消費)
        //   (not set)                       → waterfall if card carries any bonus rate
        let shouldUseLayeredCalculation = false;
        let shouldUseStackedCalculation = false;
        let stackedIsOverseas = false;
        let stackedExtraLayers = []; // 跨槽引用 rate_N 解析出的獨立層（僅 stacking 分支使用）
        let stackedApplyBonus = false; // Fix B（2026-07-16）：加碼層只在 model 字串含 dbr/obr 關鍵字時才加
        let stackedApplyBase = false; // Fix B（2026-07-16）：基本層只在 model 字串含 basic/overseasCashback 時才加
        let levelSettingsForCalc = null;
        let isOverseasTransaction = false;

        // Step 1: resolve level settings for hasLevels cards (regardless of bonus)
        if (card.hasLevels && card.levelSettings) {
            const availableLevels = Object.keys(card.levelSettings);
            const levelToUse = selectedLevel || availableLevels[0];
            levelSettingsForCalc = card.levelSettings[levelToUse];
        }

        // Step 2: pick calculation model
        const cashbackModel = matchedRateGroup ? matchedRateGroup.cashbackModel : null;

        // cashbackModel grammar — the SEPARATOR alone picks stacking vs waterfall,
        // per rate_N slot, independent of every other slot on the same card:
        //   "+" → STACKING: components apply concurrently to the FULL amount,
        //         each with its own cap (calculateStackedCashback). rate_N here
        //         is the designated-only rate (does NOT include basic).
        //         e.g. "rate+basic+domesticBonusRate", "basic+overseasBonusRate"
        //   ">" → WATERFALL: rate_N is cap-limited; the overflow then earns the
        //         next component(s) (calculateLayeredCashback). rate_N here is
        //         the ALREADY-TOTALED rate (includes basic).
        //         e.g. "rate>basic>domesticBonusRate", "rate>basic>overseasBonusRate"
        //   "rate" (bare, no separator) → simple 2-tier, NEVER applies any bonus
        //         regardless of the card's own bonus fields (cap→rate_N,
        //         overflow→basicCashback only) — for channels fully excluded
        //         from the card's bonus program, e.g. 大戶卡「悠遊卡自動加值」.
        //   (blank) → legacy default: if the card carries domesticBonusRate/
        //         overseasBonusRate, behaves like an implicit domestic
        //         "rate>basic>domesticBonusRate" — kept so cards not yet
        //         tagged (DBS Eco 國內項目, 凱基誠品, …) keep working unchanged.
        //
        // Domestic vs overseas is read purely from whether an overseas keyword
        // appears in the string — the overseas BONUS token `overseasBonusRate`
        // OR the overseas BASE token `overseasCashback` — never auto-detected
        // from the search term or item name. Including overseasCashback here is
        // what lets a `rate+overseasCashback` model (overseas base, no overseas
        // bonus) resolve its base to overseasCashback instead of basicCashback.
        // ⚠️ 三處同步：getDisplayRate / rateCompositionData / 此處。
        // NOTE: the retired name "rate+basic" (used before this redesign) is NOT
        // an alias for bare "rate" — it now matches the "+" branch (stacking).
        // Rename any existing "rate+basic" data to bare "rate".
        const isOverseasModel = cashbackModel
            ? (cashbackModel.includes('overseasBonusRate') || cashbackModel.includes('overseasCashback'))
            : false;

        if (cashbackModel === 'rate') {
            // Simple path, no bonus ever — handled by the final `else` branch below.
        } else if (cashbackModel && cashbackModel.includes('+')) {
            shouldUseStackedCalculation = true;
            stackedIsOverseas = isOverseasModel;
            // 跨槽引用 rate_N（僅 stacking 分支支援）：非遞迴，只讀被引用槽的原始
            // rate/cap，不執行它自己的 cashbackModel。見 resolveCrossSlotLayers。
            stackedExtraLayers = resolveCrossSlotLayers(card, cashbackModel, levelSettingsForCalc);
            // Fix B（2026-07-16）：加碼層（Layer 2）只在 model 字串明確列出
            // domesticBonusRate/overseasBonusRate 時才加，不再無條件加卡片級
            // dbr/obr——見 docs/project/cross-slot-ref-and-minspend-spec.md 功能三。
            stackedApplyBonus = cashbackModel.includes('domesticBonusRate') || cashbackModel.includes('overseasBonusRate');
            // 基本層（Layer 1）同理：只在 model 字串明確列出 basic 或 overseasCashback 時才加。
            stackedApplyBase = cashbackModel.includes('basic') || cashbackModel.includes('overseasCashback');
        } else if (cashbackModel && cashbackModel.includes('>')) {
            shouldUseLayeredCalculation = true;
            isOverseasTransaction = isOverseasModel;
            // rate_N 跨槽引用不支援 waterfall 分支——偵測到就 warn，忽略該 token
            warnIfCrossSlotRefMisused(card, cashbackModel);
        } else if (!cashbackModel) {
            // Blank — legacy default: waterfall (domestic) if card carries bonus rates
            const effectiveDomBonus = (levelSettingsForCalc && levelSettingsForCalc.domesticBonusRate) || card.domesticBonusRate;
            const effectiveOvsBonus = (levelSettingsForCalc && levelSettingsForCalc.overseasBonusRate) || card.overseasBonusRate;

            if (effectiveDomBonus || effectiveOvsBonus) {
                shouldUseLayeredCalculation = true;
                isOverseasTransaction = false;
            }
        } else {
            // Model set but not 'rate' / '+' / '>' — falls through to the simple
            // path unchanged (existing behavior). rate_N is unsupported here too;
            // warn rather than silently mis-computing.
            warnIfCrossSlotRefMisused(card, cashbackModel);
        }

        // 註：stacking 允許 rate=0 的「無指定加碼」項目（如隱藏的一般國內消費槽，
        // model=basic+domesticBonusRate）——基本與加碼層仍會計算。
        if (matchedRateGroup && matchedRateGroup.isFixed) {
            // fixed（滿額送固定金額）：rate＝每次回多少元，見 computeFixedReward。
            // 剩下的成分（如 fixed+basic 的 basic）走 stacking、designated 層＝0，加在全額上
            const fixed = computeFixedReward(matchedRateGroup, rate, amount, cap);
            const label = accumulationLabel(matchedRateGroup);
            const unitText = fixed.unit ? `${label || '單筆'}滿 ${fixed.unit.toLocaleString()}` : '';
            const layers = [{
                name: (matchedCategory || '滿額回饋') + (unitText ? `（${unitText}）` : ''),
                // 回饋率欄：固定金額沒有 %，顯示「次數×金額」；rate 留參考率給明細排序用
                rate: amount > 0 ? Math.round(fixed.cashback / amount * 10000) / 100 : 0,
                rateLabel: `${fixed.times}×${fixed.reward.toLocaleString()}元`,
                applicableAmount: fixed.applicableAmount,
                cashback: fixed.cashback,
                cap: (cap && cap > 0) ? cap : null,
                isFixed: true
            }];
            const restModel = cashbackModel || '';
            const f = fixedComponentFlags(restModel);
            const extra = resolveCrossSlotLayers(card, restModel, levelSettingsForCalc);
            if (f.applyBase || f.applyBonus || extra.length > 0) {
                const rest = calculateStackedCashback(card, levelSettingsForCalc, amount, 0, null,
                    f.isOverseas, extra, f.applyBonus, f.applyBase);
                layers.push(...rest.layers);
            }
            cashbackAmount = layers.reduce((sum, layer) => sum + layer.cashback, 0);
            calculationLayers = layers;
            shouldUseLayeredCalculation = false;   // 空白 model 的舊預設可能設了 waterfall，fixed 槽不適用
            // 搜尋結果的回饋率＝實際回饋金額 ÷ 輸入金額（規格：回饋率只當參考，排序看金額）
            totalRate = amount > 0 ? cashbackAmount / amount * 100 : 0;
            effectiveAmount = amount;
        } else if (rate > 0 || shouldUseStackedCalculation) {
            if (shouldUseStackedCalculation) {
                // Stacking model: basic + bonus + designated all applied to same amount
                const stackedResult = calculateStackedCashback(
                    card,
                    levelSettingsForCalc,
                    amount,
                    rate,
                    cap,
                    stackedIsOverseas,
                    stackedExtraLayers,
                    stackedApplyBonus,
                    stackedApplyBase,
                    // 指定層以該槽 category 命名（顯示用，與詳情頁回饋組成一致）
                    (matchedRateGroup && matchedRateGroup.category) || '指定通路加碼'
                );
                cashbackAmount = stackedResult.cashbackAmount;
                calculationLayers = stackedResult.layers;
                totalRate = stackedResult.totalRate; // 顯示加總後的最高回饋率（如 3%+1%+1%=5%）
                effectiveAmount = amount;
            } else if (shouldUseLayeredCalculation) {
                // Waterfall: designated tier first, basic on overflow, bonus on overflow
                const layeredResult = calculateLayeredCashback(
                    card,
                    levelSettingsForCalc,
                    amount,
                    rate,
                    cap,
                    isOverseasTransaction
                );
                cashbackAmount = layeredResult.cashbackAmount;
                calculationLayers = layeredResult.layers;
                totalRate = rate; // Keep displayed total rate
                effectiveAmount = amount; // Show full amount for layered calculation
            } else {
                // Simple path: cap 內用 rate_N(已含 basic)、溢出視 cashbackModel 而定.
                // Build the breakdown layers once and derive cashbackAmount from
                // them, instead of computing each layer's cashback twice.
                const effectiveSpecialAmount = (cap && cap > 0) ? Math.min(amount, cap) : amount;
                const specialCashback = Math.floor(effectiveSpecialAmount * rate / 100);

                const layers = [
                    { name: '指定通路', rate: rate, applicableAmount: effectiveSpecialAmount, cashback: specialCashback, cap: (cap && cap > 0) ? cap : null }
                ];

                if (cap && amount > cap) {
                    const remainingAmount = amount - cap;
                    if (cashbackModel === 'rate') {
                        // Fully excluded from the card's ordinary spending program
                        // (e.g. 大戶卡「悠遊卡自動加值」) — spending beyond the cap
                        // earns nothing, shown explicitly as 0 rather than silently
                        // missing from the total.
                        // 名稱 2026-09-30 由「超過上限(不列入回饋)」縮短：同一列的
                        // 回饋率 0%／回饋金額 NT$0 已經把「不列入回饋」講完了，括號那段
                        // 只是把明細表撐寬（手機上單欄就吃掉 143px）。
                        layers.push({ name: '超過上限', rate: 0, applicableAmount: remainingAmount, cashback: 0, cap: null });
                    } else {
                        const excessRate = getOverflowRate(card);
                        const basicAmount = basicApplicableAmount(card, remainingAmount);   // basicUnit：零頭不算
                        const remainingCashback = Math.floor(basicAmount * excessRate / 100);
                        layers.push({ name: '基本回饋', rate: excessRate, applicableAmount: basicAmount, cashback: remainingCashback, cap: null });
                    }
                }

                cashbackAmount = layers.reduce((sum, layer) => sum + layer.cashback, 0);
                totalRate = Math.round(rate * 100) / 100;
                effectiveAmount = cap; // Keep this for display purposes
                calculationLayers = layers;
            }
        }

        return {
            rate: Math.round(totalRate * 100) / 100,
            specialRate: Math.round(rate * 100) / 100,
            basicRate: Math.round(card.basicCashback * 100) / 100,
            cashbackAmount: cashbackAmount,
            cap: cap,
            matchedItem: matchedItem,
            matchedCategory: matchedCategory,
            effectiveAmount: effectiveAmount,
            matchedRateGroup: matchedRateGroup,
            selectedLevel: selectedLevel, // Pass selected level to display
            periodStart: matchedRateGroup?.periodStart || null,
            periodEnd: matchedRateGroup?.periodEnd || null,
            calculationLayers: calculationLayers, // Include layer breakdown if available
            isLayeredCalculation: shouldUseLayeredCalculation,
            // 累計型（cumulative）／fixed：門檻行寫「累計滿」、詳情頁「300 元」用
            accumulation: (matchedRateGroup && matchedRateGroup.accumulation) || null,
            isFixed: !!(matchedRateGroup && matchedRateGroup.isFixed)
        };
    });

    return results;
}

// Find upcoming activities for a card (activities starting within 30 days)
async function findUpcomingActivity(card, searchTerm, amount) {
    let allMatchedActivities = [];

    // Get all possible search variants
    const searchVariants = getAllSearchVariants(searchTerm);

    // Get level settings if card has levels
    let levelData = null;
    let selectedLevel = null;
    if (card.hasLevels) {
        const availableLevels = Object.keys(card.levelSettings || {});
        const defaultLevel = availableLevels[0];
        const resolved = await resolveCardLevel(card, defaultLevel);
        levelData = resolved.data;
        selectedLevel = resolved.level;
    }

    // Check cashbackRates for upcoming activities
    if (card.cashbackRates && card.cashbackRates.length > 0) {
        for (const rateGroup of card.cashbackRates) {
            if (!rateGroup.items) continue;

            // Only consider upcoming rates
            const rateStatus = getCachedRateStatus(rateGroup.periodStart, rateGroup.periodEnd);
            if (rateStatus !== 'upcoming') {
                continue;
            }

            // Check if it's within 30 days
            if (!isUpcomingWithinDays(rateGroup.periodStart, 30)) {
                continue;
            }

            // 級別專屬槽位（onlySlots）：不屬於目前級別的槽不列入即將開始
            if (!isRateGroupInLevel(card, rateGroup, levelData)) {
                continue;
            }

            // Parse rate and cap
            const parsedRate = await parseCashbackRate(rateGroup.rate, card, levelData);
            const parsedCap = parseCashbackCap(rateGroup.cap, card, levelData);

            // Collect all items that match the search term
            const matchedItems = [];
            for (const item of rateGroup.items) {
                const itemLower = item.toLowerCase();
                for (const variant of searchVariants) {
                    if (itemLower === variant) {
                        matchedItems.push(item);
                        break; // Found match for this item, move to next item
                    }
                }
            }

            // If any items matched, add this activity
            if (matchedItems.length > 0) {
                // Calculate cashback amount
                let cashbackAmount = 0;
                let effectiveAmount = amount;

                if (rateGroup.isFixed) {
                    // fixed：即將開始的也用同一套「每滿 minSpend 回 rate 元」，回饋率給參考率
                    const fixed = computeFixedReward(rateGroup, parsedRate, amount, parsedCap);
                    allMatchedActivities.push({
                        rate: fixedReferenceRate(card, rateGroup, parsedRate, levelData),
                        cap: parsedCap,
                        cashbackAmount: fixed.cashback,
                        matchedItem: matchedItems[0],
                        matchedItems: matchedItems,
                        matchedCategory: rateGroup.category || null,
                        periodStart: rateGroup.periodStart,
                        periodEnd: rateGroup.periodEnd,
                        period: rateGroup.period,
                        matchedRateGroup: rateGroup,
                        selectedLevel: selectedLevel,
                        accumulation: rateGroup.accumulation || null,
                        isFixed: true
                    });
                    continue;
                }

                if (parsedCap && amount > parsedCap) {
                    effectiveAmount = parsedCap;
                }

                // Calculate special rate cashback
                const specialCashback = Math.floor(effectiveAmount * parsedRate / 100);

                // Calculate remaining amount cashback (if capped)
                let remainingCashback = 0;
                if (parsedCap && amount > parsedCap) {
                    const remainingAmount = amount - parsedCap;
                    const excessRate = getOverflowRate(card);
                    remainingCashback = Math.floor(basicApplicableAmount(card, remainingAmount) * excessRate / 100);
                }

                cashbackAmount = specialCashback + remainingCashback;

                allMatchedActivities.push({
                    rate: parsedRate,
                    cap: parsedCap,
                    cashbackAmount: cashbackAmount,
                    matchedItem: matchedItems[0], // First matched item for backward compatibility
                    matchedItems: matchedItems, // All matched items
                    matchedCategory: rateGroup.category || null,
                    periodStart: rateGroup.periodStart,
                    periodEnd: rateGroup.periodEnd,
                    period: rateGroup.period,
                    // 命中的槽位原件。⚠️ 2026-09-08 補上：這一支（即將開始的活動）原本把
                    // 需要的欄位一個一個抄出來，沒有帶槽位本身，於是 displayResults 面對
                    // 「即將開始」與「進行中」兩種結果時必須讀不同的欄位，才會分裂成
                    // 三個分支（見 docs/project/ui-display.md）。帶上它之後，需要槽位資料的
                    // 顯示邏輯（目前是銀行官方登錄連結）兩種結果就能共用同一條路。
                    // 純新增欄位，不影響任何既有讀取。
                    matchedRateGroup: rateGroup,
                    selectedLevel: selectedLevel,
                    accumulation: rateGroup.accumulation || null
                });
            }
        }
    }

    return allMatchedActivities;
}

// Display calculation results
// 模糊匹配商家名稱
// searchVariants：已 fuzzy 展開的搜尋詞陣列（由 displayMerchantPaymentInfo 傳入）
function findMerchantPaymentInfo(searchVariants) {
    console.log('🔍 findMerchantPaymentInfo 被調用，搜尋詞:', searchVariants);

    if (!cardsData?.merchantPayments) {
        console.log('❌ cardsData.merchantPayments 不存在');
        return null;
    }

    if (!searchVariants || searchVariants.length === 0) {
        console.log('❌ searchVariants 為空');
        return null;
    }

    // B 類嚴格比對：商家名稱拆括號 + 雙向 startsWith
    // e.g. "好市多 (Costco)" 可用「好市多」或「Costco」搜到；
    //      "日本7-ELEVEN門市" 不會誤匹配 "7-ELEVEN"
    for (const [merchantName, paymentInfo] of Object.entries(cardsData.merchantPayments)) {
        if (merchantName.startsWith('_')) continue;   // 底線開頭＝設定列（如 _default），不是商家
        if (merchantMatchesStrict(merchantName, searchVariants)) {
            console.log('✅ 匹配到:', merchantName);
            return { merchantName, ...paymentInfo };
        }
    }

    console.log('❌ 沒有匹配到任何商家');
    return null;
}

// 顯示商家付款方式資訊
// 取得或建立 merchant-info 兩欄容器（左：商家付款方式，右：導購加碼）
function getOrCreateMerchantInfoRow() {
    let row = document.getElementById('merchant-info-row');
    if (row) return row;

    row = document.createElement('div');
    row.id = 'merchant-info-row';
    row.className = 'merchant-info-row';

    const resultsSection = document.getElementById('results-section');
    const paymentDisclaimer = document.getElementById('payment-disclaimer');
    if (resultsSection && paymentDisclaimer) {
        resultsSection.insertBefore(row, paymentDisclaimer);
    }
    return row;
}

function removeMerchantInfoRowIfEmpty() {
    const row = document.getElementById('merchant-info-row');
    if (row && row.children.length === 0) {
        row.remove();
    }
}

// 小額支付提示的文字（2026-11-13）。來源順序：該商家列自己的 micropayment_note → 通用提示
// （Merchant Payments 的 _default 列，匯出成 cardsData.micropaymentDefaultNote；只給名單上的品牌用）。
// 文字裡的「{部分}」：部分門市品牌顯示「部分」兩字，其餘拿掉——「此商家{部分}門市被列為…」一份文字兩種級別共用
function getMicropaymentNoteText(merchantInfo, micropaymentBrand) {
    const own = String((merchantInfo && merchantInfo.micropayment_note) || '').trim();
    const fallback = micropaymentBrand ? String((cardsData && cardsData.micropaymentDefaultNote) || '').trim() : '';
    const text = own || fallback;
    if (!text) return '';
    return text.replace(/\{部分\}/g, micropaymentBrand && micropaymentBrand.level === 'partial' ? '部分' : '');
}

// 「?」展開的說明（2026-11-14 站長指定文字，寫死在程式；Sheets 那一格只放平常看到的那一行）。
// 資料來源那行的「截至」日期讀 MICROPAYMENT_BRANDS，名單每週更新時自動跟著變
const MICROPAYMENT_HELP_HTML = '別直接刷卡！因為多數銀行將「小額支付特約商店」排除在「一般消費」之外，會連基本回饋都拿不到。直接刷卡、用 Apple Pay、Google Pay 等感應支付，或用TWQR掃QR code支付，請款方都會是 NCCC 小額支付平台。'
    + '<br><strong>那怎麼辦？</strong>'
    + '<br>1. 改用掃碼型行動支付（如街口支付、LINE Pay），請款方會變成該行動支付，大部分情況可以拿到回饋（但如果是便利商店和超商，條件會更嚴格！）'
    + '<br>2. 在下方搜尋結果如果有看到指定此商家的回饋，可以拿到回饋';   // 寫死的常數、不含任何動態值，所以直接當 HTML 用

// 提示本體；文字來自 Sheets，一律 escapeHtml（鐵則 3）。平常只出一行字；名單上的品牌多一顆「?」，
// 按了才展開說明與資料來源（2026-11-14 站長要求：原本整段攤開太長）。開合由 displayMerchantPaymentInfo 綁的點擊處理
function renderMicropaymentNote(noteText, micropaymentBrand, hasPaymentInfo) {
    let html = `<div class="merchant-payment-note${hasPaymentInfo ? ' with-divider' : ''}">`;
    const source = (micropaymentBrand && typeof MICROPAYMENT_BRANDS !== 'undefined') ? MICROPAYMENT_BRANDS : null;
    const helpBtn = source
        ? ' <button type="button" class="promo-help-btn merchant-payment-note-help" aria-expanded="false" aria-label="小額支付說明">?</button>' : '';
    html += `<div class="merchant-payment-note-line"><span class="merchant-payment-note-text">${escapeHtml(noteText)}</span>${helpBtn}</div>`;
    if (source) {
        html += `<div class="merchant-payment-note-detail" hidden><div>${MICROPAYMENT_HELP_HTML}</div>`;
        if (sanitizeUrl(source.sourceUrl)) {
            const asOf = source.asOfLabel ? `（截至 ${escapeHtml(source.asOfLabel)}）` : '';
            html += `<div class="merchant-payment-note-source">資料來源：<a href="${escapeHtml(sanitizeUrl(source.sourceUrl))}" target="_blank" rel="noopener noreferrer" class="cashback-site-link">聯卡中心小額支付平台通路名單 ↗</a>${asOf}</div>`;
        }
        html += '</div>';
    }
    return html + '</div>';
}

function displayMerchantPaymentInfo(searchedItem) {
    // 移除舊的商家付款方式區塊（如果存在）
    const existingBlock = document.getElementById('merchant-payment-info');
    if (existingBlock) {
        existingBlock.remove();
    }

    if (!searchedItem) {
        return;
    }

    // 展開別名（e.g. "711" → ["711","7-eleven"]），讓縮寫也能匹配
    const searchTerms = getAllSearchVariants(searchedItem);

    console.log('🔍 搜尋商家付款方式，原始搜尋詞:', searchedItem);
    console.log('🔍 展開後的搜尋詞:', searchTerms);

    const merchantInfo = findMerchantPaymentInfo(searchTerms);
    // 小額支付提示（2026-11-13）：品牌在聯卡中心小額支付名單上，或這一列自己寫了 micropayment_note 時顯示。
    // 補充資訊，跟付款方式一樣不理精準搜尋
    const micropaymentBrand = findMicropaymentBrand(searchedItem, false);
    const micropaymentNote = getMicropaymentNoteText(merchantInfo, micropaymentBrand);

    if (!merchantInfo && !micropaymentNote) {
        console.log('❌ 所有搜尋詞都未匹配到商家付款方式');
        removeMerchantInfoRowIfEmpty();
        return;
    }

    // 建立商家付款方式區塊
    const infoBlock = document.createElement('div');
    infoBlock.id = 'merchant-payment-info';
    infoBlock.className = 'merchant-payment-info';

    let infoHTML = '';

    if (merchantInfo) {
        infoHTML += `<div class="merchant-payment-title">＊ ${escapeHtml(merchantInfo.merchantName)}也支援以下行動支付</div>`;

        // 計算有多少個付款方式
        const hasOnline = merchantInfo.online && merchantInfo.online.trim() !== '';
        const hasOffline = merchantInfo.offline && merchantInfo.offline.trim() !== '';
        const bothExist = hasOnline && hasOffline;

        if (hasOnline) {
            const label = bothExist ? '<span class="payment-label">線上：</span>' : '';
            infoHTML += `<div class="merchant-payment-item">${label}${escapeHtml(merchantInfo.online)}</div>`;
        }

        if (hasOffline) {
            const label = bothExist ? '<span class="payment-label">門市：</span>' : '';
            infoHTML += `<div class="merchant-payment-item">${label}${escapeHtml(merchantInfo.offline)}</div>`;
        }
    }

    if (micropaymentNote) {
        infoHTML += renderMicropaymentNote(micropaymentNote, micropaymentBrand, !!merchantInfo);
    }

    infoBlock.innerHTML = infoHTML;
    // 小額支付提示的「?」：按一下展開／收合說明
    infoBlock.addEventListener('click', e => {
        const btn = e.target.closest('.merchant-payment-note-help');
        const detail = btn && infoBlock.querySelector('.merchant-payment-note-detail');
        if (!detail) return;
        detail.hidden = !detail.hidden;
        btn.setAttribute('aria-expanded', String(!detail.hidden));
    });

    // 插入到 merchant-info-row 容器（左欄）
    const row = getOrCreateMerchantInfoRow();
    if (row) {
        // 確保 merchant-payment-info 在最前面（左欄）
        row.insertBefore(infoBlock, row.firstChild);
    }
}

// 顯示推薦連結資訊
function displayReferralLink(searchedItem) {
    // 移除舊的推薦連結區塊（如果存在）
    const existingBlock = document.getElementById('referral-link-info');
    if (existingBlock) {
        existingBlock.remove();
    }

    if (!searchedItem || !cardsData?.referralLinks) {
        return;
    }

    // 搜尋匹配的推薦連結（含 fuzzy 別名展開，e.g. "711" 也能匹配 "7-ELEVEN"）
    // B 類嚴格比對：商家拆括號 + 雙向 startsWith，避免 "日本7-ELEVEN門市" 誤匹配 "7-ELEVEN"
    const searchVariants = getAllSearchVariants(searchedItem);
    const matchedReferral = cardsData.referralLinks.find(referral =>
        referral.active && merchantMatchesStrict(referral.merchant, searchVariants)
    );

    if (!matchedReferral) {
        return;
    }

    console.log('✅ 找到推薦連結:', matchedReferral.merchant);

    // 建立推薦連結區塊
    const infoBlock = document.createElement('div');
    infoBlock.id = 'referral-link-info';
    infoBlock.className = 'referral-link-info';

    const referralUrl = sanitizeUrl(matchedReferral.url);
    infoBlock.innerHTML = `
        <div class="referral-link-content">
            <span class="referral-link-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8h14v-8M12 8v12M12 8c-1.5-4-6-3.5-5-1 .6 1.3 3 1 5 1Zm0 0c1.5-4 6-3.5 5-1-.6 1.3-3 1-5 1Z"/></svg></span>
            <span class="referral-link-text">${escapeHtml(matchedReferral.description)}</span>
            ${referralUrl ? `<a href="${escapeHtml(referralUrl)}" target="_blank" rel="sponsored noopener noreferrer" class="referral-link-button">
                前往註冊 →
            </a>` : ''}
        </div>
    `;

    // 插入到商家付款方式區塊下方、免責聲明上方
    const resultsSection = document.getElementById('results-section');
    const paymentDisclaimer = document.getElementById('payment-disclaimer');
    const merchantInfoRow = document.getElementById('merchant-info-row');

    if (resultsSection && paymentDisclaimer) {
        // 如果有 merchant-info-row，插入在它下方；否則插入在免責聲明上方
        const insertBeforeElement = merchantInfoRow ? merchantInfoRow.nextSibling : paymentDisclaimer;
        resultsSection.insertBefore(infoBlock, insertBeforeElement);
    }
}

// 顯示導購網站回饋資訊（Shopback / Line 購物）
// 建立獨立 block 放在 merchant-info-row 的右欄
function displayCashbackSites(searchedItem) {
    const existingBlock = document.getElementById('cashback-sites-info');
    if (existingBlock) {
        existingBlock.remove();
    }

    if (!searchedItem || !cardsData?.cashbackSites) {
        removeMerchantInfoRowIfEmpty();
        return;
    }

    const sites = cardsData.cashbackSites;
    const shopbackList = Array.isArray(sites.shopback) ? sites.shopback : [];
    const linebuyList = Array.isArray(sites.linebuy) ? sites.linebuy : [];

    // 展開別名（e.g. "全聯" → ["全聯","px mart"]），讓縮寫也能匹配
    const searchTerms = getAllSearchVariants(searchedItem);

    // B 類嚴格比對：商家拆括號 + 雙向 startsWith
    // e.g. "酷澎 (Coupang)" 可用「酷澎」或「Coupang」搜到；
    //      "ToCoo! 日本租車網" 不會被「日本」誤匹配
    const matchEntry = (list) =>
        list.find(entry => entry && entry.merchant && merchantMatchesStrict(entry.merchant, searchTerms)) || null;

    const shopbackMatch = matchEntry(shopbackList);
    const linebuyMatch = matchEntry(linebuyList);

    if (!shopbackMatch && !linebuyMatch) {
        removeMerchantInfoRowIfEmpty();
        return;
    }

    // 建立獨立 block（同 merchant-payment-info 灰色樣式）
    const infoBlock = document.createElement('div');
    infoBlock.id = 'cashback-sites-info';
    infoBlock.className = 'merchant-payment-info';

    // 標題顯示實際匹配到的商家名稱（粗體），而非使用者輸入
    const matchedMerchantName = (shopbackMatch || linebuyMatch).merchant;
    let html = `<div class="merchant-payment-title">＊ <strong>${escapeHtml(matchedMerchantName)}</strong> 也可透過導購網站享加碼回饋</div>`;
    const shopbackUrl = shopbackMatch ? sanitizeUrl(shopbackMatch.link) : '';
    const linebuyUrl = linebuyMatch ? sanitizeUrl(linebuyMatch.link) : '';
    if (shopbackUrl) {
        html += `<div class="merchant-payment-item"><a href="${escapeHtml(sanitizeUrl(shopbackUrl))}" target="_blank" rel="noopener noreferrer" class="cashback-site-link">Shopback ↗</a></div>`;
    }
    if (linebuyUrl) {
        html += `<div class="merchant-payment-item"><a href="${escapeHtml(sanitizeUrl(linebuyUrl))}" target="_blank" rel="noopener noreferrer" class="cashback-site-link">LINE 購物 ↗</a></div>`;
    }
    infoBlock.innerHTML = html;

    // 插入到 merchant-info-row 容器（右欄）
    const row = getOrCreateMerchantInfoRow();
    if (row) {
        row.appendChild(infoBlock);
    }
}

