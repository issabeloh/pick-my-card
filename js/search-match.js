/* ============================================================
 * Pick My Card — js/search-match.js（載入順序第 4 支模組檔；完整順序以 index.html 的 <script> 標籤為準）
 * 區塊目錄（Grep 關鍵字）：
 *  - 模糊搜尋對照表            → "fuzzySearchMap"
 *  - 搜尋排除表                → "searchExclusionMap" / "mergeDataSearchExclusions"
 *  - 統一詞的搜尋別名          → "mergeDataTermAliases"
 *  - 商家名稱彎引號正規化      → "normalizeMerchantQuotes" / "normalizeQuoteChars"
 *  - 精準搜尋開關              → "isExactSearchEnabled"
 *  - 搜尋匹配核心              → "findMatchingItem" / "expandSearchTerms" / "findSearchHits"（找、算、顯示三步之「找」）
 *  - 停車折抵比對（四處共用）   → "findMatchingParkingBenefits"
 *  - 匹配結果提示 UI            → "showMatchedItem" / "showNoMatchMessage"
 *  - 匹配到但沒活動的提示        → "showMatchedButNoActivityMessage"
 *  - 送出時重新推導匹配          → "syncMatchedItemToInput"
 *  - 輸入驗證                    → "validateInputs"
 *  - 同活動合併                  → "mergeResultsByActivity"
 *  - 無匹配 fallback             → "buildBasicCashbackResult"
 *  - 排除項目同義詞群組          → "getBasicExclusionSearchTerms" / "expandExclusionGroupTerms"
 *  - 一般消費排除項目            → "showBasicExclusionPreview" / "getBasicExclusionHits" / "getBasicExclusionMaybeHits"
 *  - NCCC 小額支付品牌           → "findMicropaymentBrand" / "classifyBasicExclusion"
 *  - 排除／未達門檻的提示訊息    → "showBasicExcludedMessage" / "appendUnmetSpendNote"
 *  - 輸入建議下拉選單            → "MERCHANT_SUGGEST_LIMIT" / "getMerchantSuggestions" / "setupMerchantSuggest"
 * ============================================================ */
// 模糊搜尋對照表：2026-10-15 起全部搬到 Google Sheets「統一詞」工作表（其他寫法＋搜尋別名），
// 匯出成 cardsData.termAliases，載入時由 mergeDataTermAliases 填進來（別名 → 統一詞）。
// 新增／修改一律改工作表，不要再寫回這裡。片語級同義詞（海外消費→國外消費）另在 expandSynonymPhrases
const fuzzySearchMap = {};

// 詞素級同義詞（片語展開用）。
// fuzzySearchMap 是「完全一致」查表：表裡有 '海外'→'國外'，但使用者輸入「海外消費」
// 查不到這個鍵，展開不出「國外消費」，就跟資料裡 137 筆的「國外消費」擦身而過。
// 這裡改成把詞素換掉再比一次，一條規則覆蓋 海外消費／海外實體／海外線上／海外購物
// 整個家族，不必為每個組合各補一列別名。
const synonymPhrasePairs = [
    ['海外', '國外']
];

// 回傳 termLower 做完詞素替換後的其他寫法（不含 termLower 自己）。
// 雙向替換：輸入「海外消費」得到「國外消費」，輸入「國外消費」也得到「海外消費」。
function expandSynonymPhrases(termLower) {
    const variants = [];
    synonymPhrasePairs.forEach(([left, right]) => {
        [[left, right], [right, left]].forEach(([from, to]) => {
            if (!termLower.includes(from)) return;
            const variant = termLower.split(from).join(to);
            if (variant !== termLower && !variants.includes(variant)) {
                variants.push(variant);
            }
        });
    });
    return variants;
}

// Search term exclusion rules - prevents unwanted matches
// Format: 'searchTerm': ['excluded item 1', 'excluded item 2', ...]
// 比對規則：searchTerm 對 fuzzy 展開後的每個搜尋詞生效，excluded item 與 item 名做小寫全等比對。
// 日常維護走 Google Sheets 的 SearchExclusions 工作表（載入時由 mergeDataSearchExclusions 併入），
// 這裡只保留兜底預設值。
const searchExclusionMap = {
    '街口': ['日本paypay(限於街口支付綁定)'],
    '街口支付': ['日本paypay(限於街口支付綁定)'],
    // 「新加坡航空」fuzzy 展開出別名 sia，子字串誤中 a"sia"yo
    'sia': ['asiayo']
};

// 將 cards.data 匯出的 searchExclusions（SearchExclusions 工作表）併入內建排除表，
// 讓排除規則可從 Google Sheets 維護、不必改程式。格式：[{ term, excludedItems: [...] }]。
// 一律正規化為小寫存放，與 checkItemMatches 的小寫全等比對一致。
function mergeDataSearchExclusions(data) {
    if (!data || !Array.isArray(data.searchExclusions)) return;
    let mergedCount = 0;
    data.searchExclusions.forEach(entry => {
        const term = String(entry && entry.term || '').toLowerCase().trim();
        const items = Array.isArray(entry && entry.excludedItems) ? entry.excludedItems : [];
        if (!term || items.length === 0) return;
        if (!searchExclusionMap[term]) searchExclusionMap[term] = [];
        const existing = searchExclusionMap[term];
        items.forEach(item => {
            const normalized = String(item).toLowerCase().trim();
            if (normalized && !existing.some(e => e.toLowerCase() === normalized)) {
                existing.push(normalized);
                mergedCount++;
            }
        });
    });
    if (mergedCount > 0) {
        console.log(`🚫 已從 cards.data 併入 ${mergedCount} 條搜尋排除規則`);
    }
}

// 將 cards.data 匯出的 termAliases（「統一詞」工作表，2026-10-14）併入模糊搜尋表。
// 格式：[{ term: 統一詞, aliases: [其他寫法…, 搜尋別名…] }]。別名 → 統一詞，
// expandSearchTerms 的反向查表會讓搜統一詞也帶出別名，兩個方向都通。資料蓋過程式內建的同名別名
function mergeDataTermAliases(data) {
    if (!data || !Array.isArray(data.termAliases)) return;
    let mergedCount = 0;
    data.termAliases.forEach(entry => {
        const term = String(entry && entry.term || '').toLowerCase().trim();
        if (!term) return;
        (Array.isArray(entry.aliases) ? entry.aliases : []).forEach(a => {
            const alias = String(a || '').toLowerCase().trim();
            if (!alias || alias === term) return;
            fuzzySearchMap[alias] = term;
            mergedCount++;
        });
    });
    if (mergedCount > 0) {
        console.log(`🔤 已從 cards.data 併入 ${mergedCount} 個搜尋別名`);
    }
}

// 商家名稱的彎單引號 → 直引號（2026-11-22 站長要求）。
// 從銀行官網複製的名稱常帶 ’ ‘（U+2019／U+2018），中文字型會把它畫成全形寬度，
// 「city’super」看起來像中間塞了一個全形符號；用戶打的卻是直引號 '，搜不到。
// 做法是兩頭都換成直引號：資料在載入時換（normalizeMerchantQuotes），搜尋詞在比對前換（normalizeQuoteChars）。
// 只動商家名稱類欄位（下面的 key 清單）底下的字串值，不動物件的 key：
// 級別名稱是識別碼（鐵則 6），條件文字等其他欄位照原樣顯示
const MERCHANT_NAME_KEYS = new Set([
    'items', 'merchant', 'merchants',
    'basicExclusions', 'term', 'aliases', 'excludedItems'
]);
function normalizeQuoteChars(text) {
    return String(text).replace(/[‘’]/g, "'");
}
function normalizeMerchantQuotes(data) {
    const fixAll = v => {
        if (typeof v === 'string') return normalizeQuoteChars(v);
        if (Array.isArray(v)) return v.map(fixAll);
        if (v && typeof v === 'object') { Object.keys(v).forEach(k => { v[k] = fixAll(v[k]); }); }
        return v;
    };
    const walk = node => {
        if (Array.isArray(node)) { node.forEach(walk); return; }
        if (!node || typeof node !== 'object') return;
        Object.keys(node).forEach(k => {
            if (MERCHANT_NAME_KEYS.has(k)) node[k] = fixAll(node[k]);
            else walk(node[k]);
        });
    };
    walk(data);
}

// 精準搜尋核取方塊狀態（只作用於手動輸入路徑，快捷搜尋不受影響）
// 2026-07-12 版面重整後桌機/手機共用同一個 checkbox（保留陣列形式以防未來再分裝置）
const EXACT_SEARCH_CHECKBOX_IDS = ['exact-search-checkbox'];
function isExactSearchEnabled() {
    return EXACT_SEARCH_CHECKBOX_IDS.some(id => {
        const checkbox = document.getElementById(id);
        return !!(checkbox && checkbox.checked);
    });
}

// 這次搜尋要不要「只認完全一致」：勾了精準搜尋、而且不是快捷搜尋（快捷搜尋不受精準搜尋影響，同 calculateCashback）。
// 領券與新戶活動也用（2026-11-02 站長裁定：這兩區跟主結果一樣是回饋活動，勾了精準搜尋也只認完全一致；
// 停車、商家付款方式、導購、推薦連結是補充資訊，刻意不套用）
function isExactSearchActive() {
    return (typeof currentQuickSearchOption !== 'undefined' && currentQuickSearchOption) ? false : isExactSearchEnabled();
}

// 精準搜尋下零結果的提示（「無完全一致項目，可取消勾選看相近結果」）
function toggleExactSearchEmptyHint(show) {
    const hint = document.getElementById('exact-search-empty-hint');
    if (hint) hint.style.display = show ? 'block' : 'none';
}

// Find matching item in cards database
// options.exactOnly：只回傳完全一致的匹配（isExactMatch；fuzzy 同義詞展開後全等也算，
// 例如搜「國外」時 item「海外」視為完全一致）。快捷搜尋等呼叫端不傳即維持原行為。
// 搜尋詞展開：原詞＋fuzzy 正反向對照＋片語級同義詞。第一個元素永遠是原詞。
// findMatchingItem 與一般消費排除判斷（getBasicExclusionHits）共用，兩邊才認得同一組別名。
// 臺／台視為同一個字（2026-10-30 站長要求）：搜「臺北捷運」要找到「台北捷運」，反過來也一樣。
// 做法是把原詞的「全台」「全臺」兩個版本都當成起點，各自再走一次別名與片語展開；
// 比對與計算都吃這份清單（getAllSearchVariants），所以資料名稱寫哪個字都對得到，不用再為每個詞列臺字別名。
// 只影響比對，畫面上的名字不變
function expandSearchTerms(searchLower) {
    searchLower = normalizeQuoteChars(searchLower); // 彎引號當直引號（見 normalizeMerchantQuotes）
    const searchTerms = [searchLower]; // Always include original search term
    const add = t => { if (t && !searchTerms.includes(t)) searchTerms.push(t); };
    const bases = [searchLower];
    if (/[台臺]/.test(searchLower)) {
        [searchLower.replace(/臺/g, '台'), searchLower.replace(/台/g, '臺')].forEach(v => { if (!bases.includes(v)) bases.push(v); });
    }

    bases.forEach(base => {
        add(base);

        // 同一列互相帶出（2026-10-30 站長要求）：統一詞表的一列（統一詞＋其他寫法＋搜尋別名）是同一件事，
        // 搜其中任何一個都找整列。以前只做「別名 → 統一詞」與「統一詞 → 別名」，搜別名帶不出同列的其他別名
        // （搜「三井outlet」找不到只寫 MITSUI OUTLET PARK(林口…) 的活動）。
        // 別名寫太廣會跟著擴散（「泰航」帶出國泰航空），在統一詞表改窄或在 SearchExclusions 排除
        const rowTerm = fuzzySearchMap[base] ? fuzzySearchMap[base].toLowerCase() : base;
        add(rowTerm);
        Object.entries(fuzzySearchMap).forEach(([key, value]) => {
            if (value.toLowerCase() === rowTerm) add(key);
        });

        // 片語級同義詞展開：「海外消費」→「國外消費」
        expandSynonymPhrases(base).forEach(add);
    });

    return searchTerms;
}

// 3 個字以內的純英數搜尋詞（ana、jal、gu、net…）只認「字首」：前面要是開頭或非英文字母
// （2026-10-17 站長要求：搜「ana」要找到 ana全日空，不要誤中 jeANAsis、hANA pay）。
// 中文字、符號、數字前面都算字首（「ana全日空」「三井3C」照樣命中）；4 個字以上照舊任意位置都算（eats → UberEats）
function shortTermStartsWord(itemLower, term) {
    if (!/^[a-z0-9]{1,3}$/.test(term)) return true;
    let idx = itemLower.indexOf(term);
    while (idx !== -1) {
        if (idx === 0 || !/[a-z]/.test(itemLower[idx - 1])) return true;
        idx = itemLower.indexOf(term, idx + 1);
    }
    return false;
}

function findMatchingItem(searchTerm, options = {}) {
    if (!cardsData) return null;
    const exactOnly = !!options.exactOnly;

    let searchLower = normalizeQuoteChars(searchTerm.toLowerCase().trim());
    let searchTerms = expandSearchTerms(searchLower);

    console.log(`🔎 findMatchingItem 開始搜尋:`, {
        原始輸入: searchTerm,
        搜尋詞: searchTerms
    });

    let allMatches = [];
    
    // Helper function to check item matches
    const checkItemMatches = (items, searchTerms, searchLower, allMatches, searchTerm) => {
        for (const item of items) {
            const itemLower = item.toLowerCase();

            // Check if this item is explicitly excluded for this search term
            const exclusionList = searchExclusionMap[searchLower];
            if (exclusionList && exclusionList.some(excluded => itemLower === excluded.toLowerCase())) {
                continue; // Skip this item - it's excluded
            }

            // Check if any search term matches this item
            let matchFound = false;
            let bestMatchTerm = searchLower;
            let isExactMatch = false;
            let isFullContainment = false;

                for (const term of searchTerms) {
                    // Check exclusions for this specific term too
                    const termExclusions = searchExclusionMap[term];
                    if (termExclusions && termExclusions.some(excluded => itemLower === excluded.toLowerCase())) {
                        continue;
                    }

                    // Prevent uber/uber eats cross matching with more precise logic
                    if (term === 'uber' && (itemLower.includes('uber eats') || itemLower.includes('ubereats'))) {
                        // Skip uber eats items when searching for 'uber'
                        continue;
                    }
                    if ((term === 'uber eats' || term === 'ubereats' || term === 'ubereat' || term === 'uber eat') && itemLower === 'uber') {
                        // Skip 'uber' item when searching for uber eats variants
                        continue;
                    }

                // Check for matches with word boundary awareness
                const exactMatch = itemLower === term;
                const itemContainsTerm = itemLower.includes(term) && shortTermStartsWord(itemLower, term);

                // For term.includes(itemLower), check if it's a word boundary match
                // to prevent "singapore airlines" from matching "gap"
                let termContainsItem = false;
                if (term.includes(itemLower)) {
                    // Create word boundary regex: match itemLower as complete word(s)
                    // Use \b for English, allow Chinese characters to match anywhere
                    const isChinese = /[\u4e00-\u9fa5]/.test(itemLower);
                    if (isChinese) {
                        // For Chinese, allow substring match
                        termContainsItem = true;
                    } else {
                        // For English, require word boundaries
                        const wordBoundaryRegex = new RegExp(`(^|\\s|[^a-z])${itemLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|\\s|[^a-z])`, 'i');
                        termContainsItem = wordBoundaryRegex.test(term);
                    }
                }

                if (exactMatch || itemContainsTerm || termContainsItem) {
                    matchFound = true;

                    if (exactMatch) {
                        isExactMatch = true;
                        bestMatchTerm = term;
                        break;
                    }
                    if (itemContainsTerm) {
                        isFullContainment = true;
                        bestMatchTerm = term;
                    }
                }
            }

            if (matchFound) {
                console.log(`    ✓ 匹配到: "${item}" (搜尋詞: "${bestMatchTerm}")`);
                allMatches.push({
                    originalItem: item,
                    searchTerm: searchTerm,
                    itemLower: itemLower,
                    searchLower: bestMatchTerm,
                    // Calculate match quality
                    isExactMatch: isExactMatch,
                    isFullContainment: isFullContainment,
                    length: itemLower.length
                });
            }
        }
    };
    
    // Collect all possible matches using all search terms
    for (const card of cardsData.cards) {
        // Check cashbackRates items (包含隱藏的rate，因為隱藏rate也在cashbackRates中)
        for (const rateGroup of card.cashbackRates) {
            checkItemMatches(rateGroup.items, searchTerms, searchLower, allMatches, searchTerm);
        }

        // Check couponCashbacks merchant field
        if (card.couponCashbacks) {
            for (const coupon of card.couponCashbacks) {
                if (coupon.merchant) {
                    // Split merchant string into array (comma-separated)
                    // 防禦：merchant 可能被資料匯出成 number（如 "8000"），String() 避免 .split 崩潰
                    const merchantItems = String(coupon.merchant).split(',').map(m => m.trim());
                    checkItemMatches(merchantItems, searchTerms, searchLower, allMatches, searchTerm);
                }
            }
        }
    }
    
    if (allMatches.length === 0) return null;

    // 去重（2026-10-17 改）：只合併「小寫後完全相同」的名字（同一個商家名出現在多張卡、或只差大小寫）。
    // ⚠️ 不能再用統一詞／別名把不同的名字併成一個：這份名單就是「算」那一步的輸入，計算時每張卡是用
    //    名字查索引（小寫全等），名單上少一個名字，寫那個名字的卡就可能算不到。以前「海外／國外」「三井outlet／
    //    三井 MITSUI OUTLET PARK」會被併成一個，結果要靠別名剛好連得回去，是架構上的漏洞。
    //    只差空格的名字（Uber Eats／UberEats）也**不能**併：索引是小寫全等，兩個是不同的鍵。
    //    名字寫法不一致請在「統一詞」工作表統一資料，不要在程式裡藏起來。
    // 精準搜尋先篩再去重，避免先出現的非完全一致項目把後面完全一致的同名項目擋掉
    const uniqueMatches = [];
    const seenItems = new Set();
    for (const match of allMatches) {
        if (exactOnly && !match.isExactMatch) continue;
        if (seenItems.has(match.itemLower)) continue;
        seenItems.add(match.itemLower);
        uniqueMatches.push(match);
    }

    // 添加調試日誌
    console.log(`🔍 findMatchingItem 搜尋結果: 找到 ${allMatches.length} 個匹配, 去重後 ${uniqueMatches.length} 個唯一item`);
    uniqueMatches.forEach(m => console.log(`  ✓ ${m.originalItem}`));
    
    // Sort by match quality
    uniqueMatches.sort((a, b) => {
        // 1. Exact matches first
        if (a.isExactMatch && !b.isExactMatch) return -1;
        if (!a.isExactMatch && b.isExactMatch) return 1;
        
        // 2. Full containment (search term fully contained in item)
        if (a.isFullContainment && !b.isFullContainment) return -1;
        if (!a.isFullContainment && b.isFullContainment) return 1;
        
        // 3. For non-exact matches, prefer shorter items (more specific)
        if (!a.isExactMatch && !b.isExactMatch) {
            return a.length - b.length;
        }
        
        return 0;
    });
    
    // Return all matches for comprehensive results
    return uniqueMatches;
}

// ============================================================
// 搜尋三步之一「找」（2026-10-17 架構調整：找、算、顯示分三步）
// 一次找出完整的命中清單（商家名＋匹配品質），之後「算」（calculateHitResults，js/cashback-engine.js）
// 與「顯示」（showMatchedItem 等）都只用這份清單，不再各自重新搜尋或刪減。
// options.quickOption：多關鍵詞快捷搜尋——每個關鍵詞各找一次再合併（同名只留一個，保留先到先得的順序）
// options.exactOnly：精準搜尋（快捷搜尋不受影響）
// 回傳陣列；一個都沒有回 null（與 findMatchingItem 相同）
// ============================================================
function findSearchHits(query, options = {}) {
    const option = options.quickOption;
    if (option && Array.isArray(option.merchants) && option.merchants.length > 1) {
        const seen = new Set();
        const hits = [];
        option.merchants.forEach(keyword => {
            (findMatchingItem(String(keyword).trim()) || []).forEach(m => {
                if (seen.has(m.itemLower)) return;
                seen.add(m.itemLower);
                hits.push(m);
            });
        });
        return hits.length > 0 ? hits : null;
    }
    return findMatchingItem(String(query || ''), { exactOnly: !!options.exactOnly });
}

// ============================================================
// 停車折抵（cardsData.benefits）比對——全站唯一一支（2026-11-17 由四份各抄一份的迴圈合併）
// 回傳符合的權益陣列（每筆是 benefit 的淺拷貝＋matchedMerchant＝第一個命中的地點名）。
// 一筆 benefit 最多回一次；一張卡可有多筆（ID 重複是正常的），數量＝權益筆數，不是卡片張數。
//
// 共通規則（四個呼叫端都一樣）：active 才算；登入且有比較清單時，只算清單內的卡（!currentUser 時不篩）；
// 比對是「搜尋詞包含地點名 或 地點名包含搜尋詞」的 substring（雙向、小寫）。
// 刻意用 substring 而非 startsWith：停車的商家名稱是長描述字串、關鍵詞常在中間（「中興嘟嘟房」⊇「嘟嘟房」、
// 「全台遠東百貨停車」⊇「遠東」），否則會漏掉大量停車場；停車資料皆為台灣停車場專名，誤匹配風險低。
// 刻意不理精準搜尋（2026-11-02 站長裁定）：停車場名稱是長句，只認全等等於整區關掉。
//
// searchInput：字串，或字串陣列（快捷搜尋的關鍵詞）。傳進來的字串一律先轉小寫＋去頭尾空白。
// 空字串不在這裡擋——它會比對到所有權益（地點名 ⊇ ''），要不要擋由呼叫端決定（見下表）。
//
// options.expandAliases（預設 false）——各呼叫端現行行為不同，這裡原樣保留，不要擅自統一（產品決定歸站長）：
//   ・false：只用原始輸入比，不展開別名。showMatchedItem／showNoMatchMessage（匹配狀態列的
//     「停車折抵優惠 (N張卡片)」連結）、showMatchedButNoActivityMessage 用這個；
//     前兩者另外自己擋掉空輸入（merchantValue 為空字串就不比）。
//   ・true：每個輸入先過 getAllSearchVariants() 展開（fuzzy 別名、臺／台、海外／國外片語），
//     任一展開詞命中即成立。displayParkingBenefits（結果區的停車折抵區塊）用這個，
//     快捷搜尋時輸入是 currentQuickSearchOption.merchants 整組關鍵詞（傳 displayName 必定失敗，見 cashback-engine.md 第 7 節）。
//   後果（2026-11-17 實測，都是合併前就存在的現況，留給站長裁決，這支函式不去統一）：
//   ・搜「carrefour」：下方區塊靠別名展開命中 1 筆，狀態列沒有「停車折抵優惠」連結。
//   ・快捷搜尋（所有停車／所有超市／所有百貨公司／統一企業集團）：狀態列傳的是顯示名稱而非關鍵詞，
//     下方區塊有權益（所有停車 14 筆）、狀態列卻沒有連結。
//   ・結果區塊對空白輸入不擋（按計算但商家欄空白時，14 筆全部列出）；狀態列兩處有 merchantValue 守門。
// ============================================================
function findMatchingParkingBenefits(searchInput, cardsToCheck = [], options = {}) {
    if (!cardsData || !Array.isArray(cardsData.benefits) || cardsData.benefits.length === 0) return [];

    const inputs = Array.isArray(searchInput) ? searchInput : [searchInput];
    const searchTerms = options.expandAliases
        ? [...new Set(inputs.flatMap(k => getAllSearchVariants(k)))]
        : inputs.map(k => String(k == null ? '' : k).toLowerCase().trim());

    const matchingBenefits = [];
    for (const benefit of cardsData.benefits) {
        if (!benefit.active) continue;
        if (!(benefit.merchants && Array.isArray(benefit.merchants))) continue;
        // 是否在用戶的比較清單內（沒登入時不篩）
        const shouldShow = !currentUser || cardsToCheck.some(card => card.id === benefit.id);
        if (!shouldShow) continue;

        const matchedMerchant = benefit.merchants.find(merchant => {
            const merchantItemLower = merchant.toLowerCase();
            return searchTerms.some(searchTerm =>
                searchTerm.includes(merchantItemLower) || merchantItemLower.includes(searchTerm)
            );
        });
        if (matchedMerchant !== undefined) {
            matchingBenefits.push({ ...benefit, matchedMerchant });
        }
    }
    return matchingBenefits;
}

// Show matched item(s)
// summaryText：送出後才知道「你的選項下符合幾筆」，打字時不傳（打字階段還沒算結果）。
// 由呼叫端組好字串（活動與領券的量詞不同），這裡只負責接在 ✓ 那行後面。
// 這一行的職責始終是「你打的詞我認得，認到這幾個」；「你的設定下有沒有結果」是另一回事，
// 沒有結果時由 showMatchedButNoActivityMessage() 用紅字第二行講，不會把 ✓ 覆蓋掉。
function showMatchedItem(matchedItems, merchantValue = '', cardsToCheck = [], summaryText = null) {
    let messageHtml = '';

    if (Array.isArray(matchedItems)) {
        if (matchedItems.length === 1) {
            messageHtml = `✓ 匹配到: <strong>${escapeHtml(matchedItems[0].originalItem)}</strong>`;
        } else {
            // 如果所有項目名稱相同，只顯示一次
            const uniqueItems = [...new Set(matchedItems.map(item => item.originalItem))];
            if (uniqueItems.length === 1) {
                messageHtml = `✓ 匹配到: <strong>${escapeHtml(uniqueItems[0])}</strong>`;
            } else {
                const itemList = uniqueItems.join('、');
                messageHtml = `✓ 匹配到: <strong>${escapeHtml(itemList)}</strong>`;
            }
        }
    } else {
        // Backward compatibility for single item
        messageHtml = `✓ 匹配到: <strong>${escapeHtml(matchedItems.originalItem)}</strong>`;
    }

    if (summaryText) {
        messageHtml += ` | ${escapeHtml(summaryText)}`;
    }

    // Check if there are parking benefits matches（原始輸入比對、不展開別名；見 findMatchingParkingBenefits）
    if (merchantValue) {
        const matchingBenefits = findMatchingParkingBenefits(merchantValue, cardsToCheck);

        if (matchingBenefits.length > 0) {
            messageHtml += `<br>✓ 匹配到: <a href="javascript:void(0)" class="parking-jump-link" onclick="scrollToParkingBenefits()">停車折抵優惠 (${matchingBenefits.length}張卡片) - 點擊查看 ↓</a>`;
        }
    }

    matchedItemDiv.innerHTML = messageHtml;
    matchedItemDiv.className = 'matched-item';
    matchedItemDiv.style.display = 'block';
}

// Show no match message with styling
function showNoMatchMessage(merchantValue = '', cardsToCheck = []) {
    // 回顯商家名讓用戶能確認「是打錯字還是真的沒活動」；用戶輸入必過 escapeHtml（鐵則）
    const safeMerchant = escapeHtml((merchantValue || '').trim());
    const merchantPart = safeMerchant ? `<strong>${safeMerchant}</strong>` : '任何商家';
    let messageHtml = `✘ 沒有匹配到 ${merchantPart} 的活動（以下結果顯示基本回饋）`;
    let hasParkingMatch = false;

    // Check if there are parking benefits matches（原始輸入比對、不展開別名；見 findMatchingParkingBenefits）
    if (merchantValue) {
        const matchingBenefits = findMatchingParkingBenefits(merchantValue, cardsToCheck);

        if (matchingBenefits.length > 0) {
            hasParkingMatch = true;
            messageHtml += `<br>✓ 匹配到: <a href="javascript:void(0)" class="parking-jump-link" onclick="scrollToParkingBenefits()">停車折抵優惠 (${matchingBenefits.length}張卡片) - 點擊查看 ↓</a>`;
        }
    }

    matchedItemDiv.innerHTML = messageHtml;
    // Use different style class depending on whether parking benefits matched
    matchedItemDiv.className = hasParkingMatch ? 'matched-item partial-match' : 'matched-item no-match';
    matchedItemDiv.style.display = 'block';
    // 匹配狀態列一次只顯示一行：✘/部分匹配訊息出現時收起精準搜尋的橙色提示
    toggleExactSearchEmptyHint(false);
}

// 「匹配到了，但你加入比較的卡片裡沒有這個活動」（2026-09-11 新增）
//
// 修的是一個會讓人以為搜尋壞掉的訊息：打字時的提示掃**全部卡片**，按下計算卻只算
// **加入比較的卡片**。於是「樂天KOBO 只有台新 Richart 有、而用戶沒把那張卡加入比較」
// 這種情況，畫面會先顯示「✓ 匹配到: 樂天KOBO」，按下計算後被 showNoMatchMessage()
// 改寫成「✘ 沒有匹配到『樂天kobo』的商家」——但匹配根本沒失敗，只是被卡片篩選擋掉。
// 用戶（與站長）都會把它讀成搜尋壞了。
//
// 「其他卡片中有 N 張」只認**真的算得出回饋**的卡：先用 _itemsIndex 挑候選（O(1) 查表，
// 不掃全卡），再對候選實際算一次，取 cashbackAmount > 0 的。不這樣做的話，活動已結束、
// 尚未開始、或算出來是 0 的卡也會被算進去，等於叫用戶去加一張同樣沒用的卡。
// N 為 0 時（例如只靠 couponCashbacks 匹配到，或所有活動都算不出回饋）換一句話講，
// 不要顯示「有 0 張卡有」。
// 只在「匹配成功、但你選的卡連一筆活動都算不出來，而且也沒有領券」時使用——
// 有領券的情況在呼叫端（calculateCashback 的 couponOnly）就先接走了，不會走到這裡。
// unmetCount > 0：比較中的卡其實有這個商家的活動，只是輸入金額還不到單筆門檻（2026-11-14）。
// 這時說「你的選項中沒有符合的活動，試看看修改信用卡選項」是錯的——該講的是金額，並給連結跳到未達門檻區。
async function showMatchedButNoActivityMessage(matchedItems, cardsToCheck = [], amount = 1000, unmetCount = 0, unmetList = []) {
    const list = Array.isArray(matchedItems) ? matchedItems : [matchedItems];
    const names = [...new Set(list.map(m => (m && m.originalItem) || '').filter(Boolean))];
    const displayName = names.join('、');

    const outsideCount = unmetCount > 0 ? 0 : await countCardsWithActivityOutside(names, cardsToCheck, amount);

    // 兩行分工：第一行只講「詞認得」（綠色，跟打字時同一句，不推翻它）；
    // 第二行才講「你的設定下沒有結果」（紅色）。合成一句會變成「✓ 開頭、否定結尾」，
    // 要讀完整句才懂——那正是 2026-09-11 用戶回報的困惑點。
    const warn = unmetCount > 0
        // 「單筆／累計」跟著查詢模式；活動那半句跟著門檻種類（累計型寫「要累計滿額」，2026-12-31）
        ? `✘ ${getAmountMode() === 'cumulative' ? '累計' : '單筆'} NT$${escapeHtml(Math.floor(Number(amount) || 0).toLocaleString())} 還沒有符合的活動，有 ${Number(unmetCount)} 筆活動要${thresholdWordForList(unmetList)}滿額才適用（${unmetSpendJumpLinkHtml()}）`
        : outsideCount > 0
        ? `✘ 你的選項中沒有符合的活動，試看看修改信用卡選項！（其他卡片中有 ${outsideCount} 張卡符合）`
        : '✘ 目前沒有卡片有這個商家的活動';

    let messageHtml = `✓ 匹配到 <strong>${escapeHtml(displayName)}</strong>`;
    messageHtml += `<br><span class="matched-item-warn">${warn}</span>`;

    // 停車折抵與一般活動是兩套資料，這裡沒活動不代表停車也沒有——沿用 showNoMatchMessage 的附加
    // （這裡用匹配到的名稱串接當搜尋詞，不像前兩處用用戶輸入；也不擋空字串——現行行為，見 findMatchingParkingBenefits）
    {
        const matchingBenefits = findMatchingParkingBenefits(displayName, cardsToCheck);
        if (matchingBenefits.length > 0) {
            messageHtml += `<br>✓ 匹配到: <a href="javascript:void(0)" class="parking-jump-link" onclick="scrollToParkingBenefits()">停車折抵優惠 (${matchingBenefits.length}張卡片) - 點擊查看 ↓</a>`;
        }
    }

    matchedItemDiv.innerHTML = messageHtml;
    // 容器維持預設（綠）讓第一行是 ✓ 的顏色；紅字只落在第二行的 .matched-item-warn
    matchedItemDiv.className = 'matched-item';
    matchedItemDiv.style.display = 'block';
    toggleExactSearchEmptyHint(false);
}

// 比較清單「以外」、真的有東西可看的卡有幾張（理由見 showMatchedButNoActivityMessage）。
// 一般活動與領券活動要分開查：領券的商家欄不會進 _itemsIndex（那支索引只收
// cashbackRates），只看索引會把「只有券的卡」算成 0，
// 於是明明別張卡有券，卻對使用者說「沒有卡片有這個商家的活動」。
async function countCardsWithActivityOutside(itemNames, cardsToCheck, amount) {
    if (!cardsData || !Array.isArray(cardsData.cards)) return 0;
    const inSet = new Set((cardsToCheck || []).map(c => c.id));
    const names = itemNames.map(n => String(n).toLowerCase()).filter(Boolean);
    if (names.length === 0) return 0;

    let count = 0;
    for (const card of cardsData.cards) {
        if (inSet.has(card.id)) continue;

        // ① 一般活動：先用 _itemsIndex 挑候選（O(1) 查表），再實際算一次，只認回饋 > 0 的。
        //    不實算的話，活動已結束／尚未開始／算出來是 0 的卡也會被算進去，
        //    等於叫使用者去加一張同樣沒用的卡。
        let hit = false;
        if (card._itemsIndex && names.some(n => card._itemsIndex.has(n))) {
            for (const name of names) {
                const rs = await calculateCardCashback(card, name, amount);
                if (rs && rs.some(r => r.cashbackAmount > 0)) { hit = true; break; }
            }
        }

        // ② 領券活動：merchant 是逗號分隔字串，逐項比對（過期的券已由 filterExpiredRates 濾掉）
        if (!hit && Array.isArray(card.couponCashbacks)) {
            hit = card.couponCashbacks.some(coupon => {
                if (!coupon.merchant) return false;
                return String(coupon.merchant).split(',')
                    .map(x => x.trim().toLowerCase())
                    .some(x => x && names.includes(x));
            });
        }

        if (hit) count++;
    }
    return count;
}

// Hide matched item
function hideMatchedItem() {
    matchedItemDiv.style.display = 'none';
}

// Scroll to parking benefits section
// 狀態列「見下方灰色卡片」的導引（2026-10-14 站長要求）：捲到第一張灰色排除卡、短暫標亮
function scrollToFirstExcludedCard() {
    const card = document.querySelector('#results-container > .card-result.excluded-card');
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.add('excluded-card-flash');
    setTimeout(() => card.classList.remove('excluded-card-flash'), 1600);
}

function scrollToParkingBenefits() {
    const parkingSection = document.getElementById('parking-benefits-section');
    if (parkingSection && parkingSection.style.display !== 'none') {
        parkingSection.scrollIntoView({
            behavior: 'smooth',
            block: 'start'
        });
        // Add a brief highlight animation
        parkingSection.style.transition = 'background-color 0.5s ease';
        parkingSection.style.backgroundColor = '#dbeafe';
        setTimeout(() => {
            parkingSection.style.backgroundColor = '';
        }, 1500);
    }
}


// 送出時重新推導匹配（2026-09-10）：輸入框的值是唯一真相。
//
// calculateCashback() 原本直接讀 currentMatchedItem，而那個全域只有輸入框的 input 事件
// （handleMerchantInput）和快捷搜尋會更新。於是任何「值已經變了、但 input 的處理還沒跑完
// 就觸發計算」的情況，都會用舊關鍵詞算出結果——畫面上更詭異的是匹配狀態列由晚到的 input
// 更新成新詞，結果列表卻是舊詞算的（實例：狀態列寫「✓ 匹配到: 樂天KOBO」，結果卻是「樂天」
// 的 6 張卡，台新 Richart 不在裡面）。已知觸發路徑：IME 組字送出時 Enter 與 compositionend
// 的到達順序、瀏覽器還原表單值（F5／上一頁回來都不派 input）、程式填值忘了 dispatch。
//
// 這裡只改「什麼時候算」，不改「怎麼算」：呼叫的是同一支 findMatchingItem()、同一個
// 精準搜尋開關，所以本來就正確的情況重算會得到一樣的結果（等冪）。成本實測 ≤0.7ms。
//
// 與 handleMerchantInput() 刻意不共用的兩點：
// - 快捷搜尋的 currentMatchedItem 是多個關鍵詞的聯集，輸入框裡只有 displayName（不是 item），
//   拿它重算會變成無匹配 → 輸入框仍等於當前快捷選項的 displayName 時直接跳過不動。
// - 不碰 checkAndShowSearchHint：搜尋提示是打字中的引導，不屬於送出流程。
function syncMatchedItemToInput() {
    if (!cardsData || !merchantInput) return;

    const raw = merchantInput.value.trim();

    // 快捷搜尋的結果不能用 displayName 重算（理由見上）
    if (currentQuickSearchOption &&
        raw === (currentQuickSearchOption.displayName || '').trim()) {
        return;
    }
    // 走到這裡代表輸入框的內容已不是那個快捷選項 → 選項不再適用
    currentQuickSearchOption = null;

    if (raw.length === 0) {
        hideMatchedItem();
        toggleExactSearchEmptyHint(false);
        currentMatchedItem = null;
        return;
    }

    const input = raw.toLowerCase();
    const exactOnly = isExactSearchEnabled();
    const matchedItems = findSearchHits(input, { exactOnly });   // 「找」：完整命中清單

    if (matchedItems && matchedItems.length > 0) {
        showMatchedItem(matchedItems, input, getCardsForComparison());
        toggleExactSearchEmptyHint(false);
        currentMatchedItem = matchedItems;
        showBasicExclusionPreview(getBasicExclusionSearchTerms(input), exactOnly, true);
    } else {
        hideMatchedItem();
        currentMatchedItem = null;
        // 精準搜尋下沒有完全一致、但放寬後有相近結果 → 提示用戶可取消勾選
        toggleExactSearchEmptyHint(exactOnly && (findMatchingItem(input) || []).length > 0);
        showBasicExclusionPreview(getBasicExclusionSearchTerms(input), exactOnly, false);
    }
}

// Validate inputs
function validateInputs() {
    const merchantValue = merchantInput.value.trim();
    const amountValue = parseFloat(amountInput.value);

    // Empty amount is valid (defaults to 1000)
    const isValid = merchantValue.length > 0 &&
                   (amountInput.value === '' || (!isNaN(amountValue) && amountValue > 0));

    calculateBtn.disabled = !isValid;
}

// 合併相同活動的搜尋結果：同一張卡 + 同 rate/cap/期間/類別 = 同一個活動，
// 個別匹配到的 item 收進 matchedItems 陣列。
// （這段邏輯原本在 calculateCashback 內複製了 4 份：多項目/單項目/即將開始 ×2）
function mergeResultsByActivity(resultList) {
    const merged = new Map();
    for (const result of resultList) {
        const mergeKey = `${result.card.id}-${result.rate}-${result.cap || 'nocap'}-${result.periodStart || ''}-${result.periodEnd || ''}-${result.matchedCategory || 'nocat'}`;

        if (merged.has(mergeKey)) {
            // Same activity - merge matched items
            const existing = merged.get(mergeKey);
            if (!existing.matchedItems) {
                existing.matchedItems = existing.matchedItem ? [existing.matchedItem] : [];
            }
            const newItems = result.matchedItems || [result.matchedItemName || result.matchedItem];
            for (const item of newItems) {
                if (item && !existing.matchedItems.includes(item)) {
                    existing.matchedItems.push(item);
                }
            }
        } else {
            // New activity - create new entry
            merged.set(mergeKey, {
                ...result,
                matchedItems: result.matchedItems || [result.matchedItemName || result.matchedItem]
            });
        }
    }
    return Array.from(merged.values());
}

// 無匹配活動時的「基本回饋」結果：只算 basicCashback。
// 2026-10-13 站長決定：沒匹配到活動時不加 domesticBonusRate（國內加碼只在 cashbackModel 明確列出的槽才算）。
// （原本在「有搜尋詞但無結果」與「無搜尋詞」兩處各複製一份）
function buildBasicCashbackResult(card, amount) {
    // basicUnit（卡片層，如每滿 100 元 1 點）：零頭不算；回饋率照舊（見 basicApplicableAmount，js/core-utils.js）
    const basicAmount = basicApplicableAmount(card, amount);
    const basicCashbackAmount = Math.floor(basicAmount * card.basicCashback / 100);
    const effectiveRate = card.basicCashback;
    const displayCap = null;
    const layers = [
        { name: '基本回饋', rate: card.basicCashback, applicableAmount: basicAmount, cashback: basicCashbackAmount, cap: null }
    ];

    return {
        rate: effectiveRate,
        cashbackAmount: basicCashbackAmount,
        cap: displayCap,
        matchedItem: null,
        effectiveAmount: amount,
        card: card,
        isBasic: true,
        calculationLayers: layers
    };
}


// ── 一般消費排除項目（basicExclusions，2026-09-30 新增）──
// 問題：搜尋「繳稅」「保費」這類沒有任何活動的詞，會退回幫每張卡算基本回饋——但這些正是
// 各銀行「一般消費定義」裡明文排除的交易，實際刷下去是 0，網站等於在誤導人。
// 資料：Cards Data 的 basicExclusions 欄（逗號/頓號分隔），匯出成 card.basicExclusions 字串陣列。
//       初次建立與更新走自動化檔的 basic-exclusions-extractor.gs（從監控快照抽、人工審核後寫回）。
// 只在「退回基本回饋」的路徑使用：某卡對這個詞有指定活動時，活動優先，排除名單不影響。
//
// 比對規則刻意保守——誤判成「沒回饋」跟漏判一樣會誤導，而且更難被發現：
// 比對規則（2026-10-11 站長逐條確認）：
//   ・搜尋詞＝用戶輸入＋fuzzy/同義詞展開，**不含**findMatchingItem 匹配到的 item 名——
//     商家匹配會幫用戶「補完」（搜「停車」配到「路邊停車費」），拿它比名單等於繞過下一條
//   ・反方向不判排除：排除詞「路邊停車費」不會讓搜尋「停車費」被判排除（「停車費」可能是停車場、有回饋）；
//     2026-10-11 起改成「可能排除」提示（getBasicExclusionMaybeHits），卡片照常顯示
//   ・搜尋詞與排除詞**全等**，或搜尋詞**包含**排除詞即命中（「台電電費」命中「電費」）
//   ・勾了「精準搜尋」（exactOnly）時只認**全等**——跟活動匹配同一個開關、同一種嚴格度
//   ・少於 2 字的排除詞一律忽略（「稅」會誤殺「免稅店」）
//   ・快捷搜尋（多關鍵詞，如「醫療費用」）：每個關鍵詞各自展開後取聯集，再加上顯示名本身——
//     跟 handleQuickSearch 對活動做的多關鍵詞聯集同一個意思（2026-10-14）
function getBasicExclusionSearchTerms(merchantValue, quickOption = null) {
    const terms = expandSearchTerms(String(merchantValue || '').toLowerCase().trim()).filter(Boolean);
    if (quickOption && Array.isArray(quickOption.merchants)) {
        quickOption.merchants.forEach(m => {
            expandSearchTerms(String(m || '').toLowerCase().trim()).forEach(t => {
                if (t && !terms.includes(t)) terms.push(t);
            });
        });
    }
    return expandExclusionGroupTerms(terms);
}

// 排除項目同義詞群組（ExclusionGroups 工作表 → cardsData.exclusionGroups，2026-10-14 站長要求）：
// 各銀行對同一件事的寫法不同（醫指付／公部門醫療服務費用／長庚醫療體系…），用戶不知道。
// 群組＝一個代表名稱＋銀行寫法清單，兩種 type：
//   ・分類（預設）：代表名稱涵蓋幾種**不同**項目（醫療費用 ⊃ 醫指付、長庚醫療體系…）。搜尋詞**等於**代表名稱
//     才展開；打其中一個寫法（「醫指付」）不展開——那是用戶指定的那一個，不能擴大成整組
//   ・同義詞：每個寫法都是**同一件事**（交通罰單＝交通罰款＝交通罰鍰）。搜尋詞等於代表名稱或任一寫法都展開成整組，
//     各卡名單只要寫其中一種，用戶打哪一種都找得到
// 只用在排除判斷與詳情頁搜尋，**不進 findMatchingItem**（不會因為「醫療」拉進寵物醫院的活動）。
// 灰卡照樣寫各卡自己的銀行原文，用戶看得到實際排除的是哪一項。
function getExclusionGroups() {
    return (cardsData && Array.isArray(cardsData.exclusionGroups)) ? cardsData.exclusionGroups : [];
}
function expandExclusionGroupTerms(terms) {
    const out = terms.slice();
    getExclusionGroups().forEach(g => {
        const name = String((g && g.name) || '').trim().toLowerCase();
        if (!name) return;
        const variants = (g.variants || []).map(v => String(v || '').trim().toLowerCase()).filter(Boolean);
        const triggered = terms.includes(name) || (g.type === '同義詞' && variants.some(v => terms.includes(v)));
        if (!triggered) return;
        [name, ...variants].forEach(t => { if (!out.includes(t)) out.push(t); });
    });
    return out;
}

// 輸入時的匹配提示也要講排除名單（2026-10-14 站長要求：匹配到指定通路商家會出「✓ 匹配到」，
// 匹配到排除項目卻什麼都不講）。比較中的卡命中的排除項目（確定＋可能）合併去重，最多列 5 個。
// 有商家匹配時接在下一行，沒有時單獨顯示；有顯示回 true
const BASIC_EXCLUSION_PREVIEW_LIMIT = 5;
function showBasicExclusionPreview(searchTerms, exactOnly, hasItemMatch) {
    if (!matchedItemDiv) return false;
    const items = [];
    // searchTerms[0] 永遠是用戶原本打的字（expandSearchTerms 的保證），拿它認小額支付品牌
    const micropaymentBrand = findMicropaymentBrand(searchTerms[0], exactOnly);
    getCardsForComparison().forEach(card => {
        [...getBasicExclusionHits(card, searchTerms, exactOnly), ...getBasicExclusionMaybeHits(card, searchTerms, exactOnly),
            ...(micropaymentBrand ? getMicropaymentExclusionItems(card) : [])]
            .forEach(item => { if (!items.includes(item)) items.push(item); });
    });
    if (items.length === 0) return false;
    let list = items.slice(0, BASIC_EXCLUSION_PREVIEW_LIMIT).join('、');
    if (items.length > BASIC_EXCLUSION_PREVIEW_LIMIT) list += ` 等 ${items.length} 項`;
    // 全程 DOM API（textContent），不碰 innerHTML（鐵則 3）
    if (hasItemMatch) {
        matchedItemDiv.appendChild(document.createElement('br'));
    } else {
        matchedItemDiv.textContent = '';
        matchedItemDiv.className = 'matched-item';
    }
    matchedItemDiv.appendChild(document.createTextNode('✓ 匹配到一般消費排除項目: '));
    const strong = document.createElement('strong');
    strong.textContent = list;
    matchedItemDiv.appendChild(strong);
    matchedItemDiv.style.display = 'block';
    return true;
}

// 回傳這張卡命中的排除項目（原寫法，去重）；沒命中回空陣列。
// 搜尋結果的灰色「一般消費排除」卡片要顯示「匹配到什麼而排除」，所以要的是項目本身、不只是真假
function getBasicExclusionHits(card, searchTerms, exactOnly = false) {
    if (!card || !Array.isArray(card.basicExclusions) || card.basicExclusions.length === 0) return [];
    const hits = [];
    card.basicExclusions.forEach(ex => {
        const raw = String(ex || '').trim();
        const exLower = raw.toLowerCase();
        if (exLower.length < 2 || hits.includes(raw)) return;
        if (searchTerms.some(t => t === exLower || (!exactOnly && t.includes(exLower)))) hits.push(raw);
    });
    return hits;
}

// 「可能排除」（2026-10-11 站長選 B）：搜尋詞比排除項目**短**、被它包含時
// （搜「醫院費用」← 名單「臺北醫學大學附設醫院費用」、搜「所得稅」← 「個人綜合所得稅」）。
// 不判成排除——「停車費」可能是停車場、有回饋——卡片照常顯示基本回饋，只加一行灰字提示，讓用戶自己判斷。
// 已經完全命中（getBasicExclusionHits）的卡不會再算這個；勾精準搜尋時不提示；少於 2 字的搜尋詞不算
function getBasicExclusionMaybeHits(card, searchTerms, exactOnly = false) {
    if (exactOnly || !card || !Array.isArray(card.basicExclusions) || card.basicExclusions.length === 0) return [];
    const terms = searchTerms.filter(t => t && t.length >= 2);
    const hits = [];
    card.basicExclusions.forEach(ex => {
        const raw = String(ex || '').trim();
        const exLower = raw.toLowerCase();
        if (exLower.length < 2 || hits.includes(raw)) return;
        if (terms.some(t => t !== exLower && exLower.includes(t))) hits.push(raw);
    });
    return hits;
}

// ============================================================
// NCCC 小額支付品牌（2026-11-13 站長決定）
// 聯卡中心「小額支付平台」的門市（麥當勞、八方雲集…）直接刷卡時，請款方是 NCCC 小額支付平台，
// 多數銀行把「小額支付特約商店」列為一般消費排除項目。用戶搜的是品牌名、名單寫的是交易類型，
// 兩邊字面對不上，所以另外用品牌清單橋接：
//   ・清單＝js/micropayment-brands.js（由 tools/build-nccc-brands.js 從聯卡中心名單生成，一個品牌一行）
//   ・level full（幾乎全門市在名單上）→ 排除這類交易的卡變「確定排除」灰卡
//   ・level partial（只有部分門市）   → 「可能屬於排除項目」灰卡
//   ・灰卡上寫的是卡片名單的原文（「小額支付特約商店」），不是品牌名——用戶對得回銀行條款
//   ・某卡對這個商家有指定活動時照常顯示活動（跟一般排除名單同一條規則，在呼叫端）
// 品牌比對刻意保守（誤判成沒回饋比漏判更糟）：
//   ・只認用戶自己打的字（＋統一詞表展開），不看快捷選項底下的其他關鍵詞——「速食」不該整組變灰
//   ・搜尋詞等於別名，或以別名開頭（「麥當勞 信義」「kfc桃園」）才算
//   ・兩個字的別名（青山、龍角）後面要接空白或括號才算開頭命中——「青山洋服」「龍角散」不是飲料店
//   ・英數結尾的別名後面不能直接接英數（subway ≠ subways）
//   ・精準搜尋只認全等
// ============================================================
const MICROPAYMENT_EXCLUSION_KEY = '小額支付特約商店';

function getMicropaymentBrands() {
    return (typeof MICROPAYMENT_BRANDS !== 'undefined' && MICROPAYMENT_BRANDS && Array.isArray(MICROPAYMENT_BRANDS.brands))
        ? MICROPAYMENT_BRANDS.brands : [];
}

function micropaymentAliasMatches(term, alias, exactOnly) {
    if (term === alias) return true;
    if (exactOnly || !term.startsWith(alias)) return false;
    const rest = term.slice(alias.length);
    if ([...alias].length < 3) return /^[\s(（]/.test(rest);
    return !(/[a-z0-9]$/i.test(alias) && /^[a-z0-9]/i.test(rest));
}

// 回傳命中的品牌 { name, level, aliases }，沒有回 null
function findMicropaymentBrand(merchantValue, exactOnly = false) {
    const input = String(merchantValue || '').toLowerCase().trim();
    const brands = getMicropaymentBrands();
    if (input.length < 2 || brands.length === 0) return null;
    const terms = expandSearchTerms(input).filter(Boolean);
    return brands.find(b => (b.aliases || []).some(alias => terms.some(t => micropaymentAliasMatches(t, alias, exactOnly)))) || null;
}

// 這張卡的排除名單裡講小額支付特約商店的項目（原寫法，去重）
function getMicropaymentExclusionItems(card) {
    if (!card || !Array.isArray(card.basicExclusions)) return [];
    const items = [];
    card.basicExclusions.forEach(ex => {
        const raw = String(ex || '').trim();
        if (raw.includes(MICROPAYMENT_EXCLUSION_KEY) && !items.includes(raw)) items.push(raw);
    });
    return items;
}

// 一張卡對這次搜尋的排除判定：{ hits, isMaybe } 或 null。確定命中優先；沒有才看可能命中。
// micropaymentBrand＝findMicropaymentBrand() 的結果（沒命中品牌傳 null，行為與 2026-11-13 前完全相同）
function classifyBasicExclusion(card, searchTerms, exactOnly = false, micropaymentBrand = null) {
    const micropaymentItems = micropaymentBrand ? getMicropaymentExclusionItems(card) : [];
    const merge = (list, extra) => { extra.forEach(item => { if (!list.includes(item)) list.push(item); }); return list; };
    const hits = merge(getBasicExclusionHits(card, searchTerms, exactOnly),
        micropaymentBrand && micropaymentBrand.level === 'full' ? micropaymentItems : []);
    if (hits.length) return { hits, isMaybe: false };
    const maybe = merge(getBasicExclusionMaybeHits(card, searchTerms, exactOnly),
        micropaymentBrand && micropaymentBrand.level !== 'full' ? micropaymentItems : []);
    return maybe.length ? { hits: maybe, isMaybe: true } : null;
}

// 比較中的卡**全部**都把這個詞列為排除、下方也沒有領券／即將開始可看時的狀態列。
// 結果區不顯示任何卡片（呼叫端傳 suppressEmptyMessage，連「無符合的信用卡」框也不出）。
async function showBasicExcludedMessage(merchantValue, excludedCount, matchedItems, cardsToCheck = [], amount = 1000) {
    const safeName = escapeHtml(String(merchantValue || '').trim());
    let messageHtml = matchedItems
        ? `✓ 匹配到 <strong>${safeName}</strong>`
        : `✘ 沒有匹配到 <strong>${safeName}</strong> 的活動`;

    let warn = `✘ 你比較的 ${excludedCount} 張卡都沒有「${safeName}」的活動，而且都把它列為<strong>一般消費排除項目</strong>，刷卡不會有任何回饋（包含基本回饋）`;
    // 匹配得到＝別張卡可能真的有這個活動（只是沒加入比較），跟 showMatchedButNoActivityMessage 一樣提示
    if (matchedItems) {
        const list = Array.isArray(matchedItems) ? matchedItems : [matchedItems];
        const names = [...new Set(list.map(m => (m && m.originalItem) || '').filter(Boolean))];
        const outsideCount = await countCardsWithActivityOutside(names, cardsToCheck, amount);
        if (outsideCount > 0) {
            warn += `（其他卡片中有 ${outsideCount} 張卡符合，試看看修改信用卡選項！）`;
        }
    }
    messageHtml += `<br><span class="matched-item-warn">${warn}</span>`;

    matchedItemDiv.innerHTML = messageHtml;
    // 匹配得到時第一行是 ✓（維持綠色容器、紅字只在第二行）；沒匹配到整列走 no-match 樣式
    matchedItemDiv.className = matchedItems ? 'matched-item' : 'matched-item no-match';
    matchedItemDiv.style.display = 'block';
    toggleExactSearchEmptyHint(false);
}

// 結果全是灰卡、但其中有「可能排除」時的狀態列（2026-10-11 站長要求另寫）。
// 不能用 showBasicExcludedMessage（那句說「都把它列為排除項目」，可能排除不一定），
// 也不能用 showNoMatchMessage（那句說「以下結果顯示基本回饋」，下面其實全是灰卡）
function showMaybeExcludedMessage(merchantValue, definiteCount, maybeCount, matchedItems) {
    const safeName = escapeHtml(String(merchantValue || '').trim());
    let messageHtml = matchedItems
        ? `✓ 匹配到 <strong>${safeName}</strong>`
        : `✘ 沒有匹配到 <strong>${safeName}</strong> 的活動`;
    if (definiteCount > 0) {
        messageHtml += `<br><span class="matched-item-warn">✘ 有 ${Number(definiteCount) || 0} 張卡把「${safeName}」列為<strong>一般消費排除項目</strong>，刷卡無回饋</span>`;
    }
    messageHtml += `<br><span class="matched-item-warn">✘ 有 ${Number(maybeCount) || 0} 張卡可能排除「${safeName}」，請看下方灰色卡片確認（<a href="javascript:void(0)" class="excluded-jump-link" onclick="scrollToFirstExcludedCard()">點擊查看 ↓</a>）</span>`;
    matchedItemDiv.innerHTML = messageHtml;
    matchedItemDiv.className = matchedItems ? 'matched-item' : 'matched-item no-match';
    matchedItemDiv.style.display = 'block';
    toggleExactSearchEmptyHint(false);
}

// 只有**部分**卡排除時：在狀態列最後補一行（那幾張以灰色「一般消費排除」卡片列在結果最下方）
function appendBasicExcludedNote(merchantValue, excludedCount, isMaybe = false) {
    if (!matchedItemDiv || excludedCount <= 0) return;
    const count = Number(excludedCount) || 0;
    const name = escapeHtml(String(merchantValue || '').trim());
    const note = isMaybe
        ? `<br><span class="matched-item-warn">另有 ${count} 張卡可能排除「${name}」（<a href="javascript:void(0)" class="excluded-jump-link" onclick="scrollToFirstExcludedCard()">見下方灰色卡片 ↓</a>）</span>`
        : `<br><span class="matched-item-warn">另有 ${count} 張卡把「${name}」列為<strong>一般消費排除項目</strong>，刷卡無回饋（<a href="javascript:void(0)" class="excluded-jump-link" onclick="scrollToFirstExcludedCard()">見下方灰色卡片 ↓</a>）</span>`;
    matchedItemDiv.innerHTML += note;
    matchedItemDiv.style.display = 'block';
}

// 未達單筆門檻的活動（2026-11-14）：狀態列的跳轉連結與附註。
// 連結沿用 .excluded-jump-link 的樣式（跟著那一行的字色、底線粗體）；捲動走結果分類導覽的同一支
function unmetSpendJumpLinkHtml() {
    return `<a href="javascript:void(0)" class="excluded-jump-link" onclick="scrollToResultsGroup('unmet')">點此查看 ↓</a>`;
}

// 已經有其他結果時補一行：「另有 N 筆活動要單筆滿額才適用」。不是警告，用中性灰字（.matched-item-note）
function appendUnmetSpendNote(unmetCount, unmetList = []) {
    const count = Number(unmetCount) || 0;
    if (!matchedItemDiv || count <= 0) return;
    // 用 DOM API 組（不碰 innerHTML）：這一行沒有任何外部字串，連結走跟上面同一支捲動
    const note = document.createElement('span');
    note.className = 'matched-item-note';
    const link = document.createElement('a');
    link.href = 'javascript:void(0)';
    link.className = 'excluded-jump-link';
    link.textContent = '點此查看 ↓';
    // 用 onclick 屬性、不用 addEventListener：後面 appendBasicExcludedNote 會 `innerHTML +=` 重建整列，監聽器會掉
    link.setAttribute('onclick', "scrollToResultsGroup('unmet')");
    note.append(`另有 ${count} 筆活動要${thresholdWordForList(unmetList)}滿額才適用（`, link, '）');
    matchedItemDiv.append(document.createElement('br'), note);
    matchedItemDiv.style.display = 'block';
}

// 累計模式（2026-12-31）：「單筆門檻」的活動看不到每一筆、沒有算進去，補一行灰字請用戶改用單筆查。
// 點「改用單筆查」直接把下拉切回單筆並重算
function appendSingleThresholdSkipNote(skippedCount) {
    const count = Number(skippedCount) || 0;
    if (!matchedItemDiv || count <= 0) return;
    const note = document.createElement('span');
    note.className = 'matched-item-note';
    const link = document.createElement('a');
    link.href = 'javascript:void(0)';
    link.className = 'excluded-jump-link';
    link.textContent = '改用單筆查';
    // 同 appendUnmetSpendNote：用 onclick 屬性，後面的 innerHTML += 重建整列時才不會掉
    link.setAttribute('onclick', 'switchAmountModeToSingle()');
    note.append(`另有 ${count} 筆活動要單筆滿額才適用，`, link);
    matchedItemDiv.append(document.createElement('br'), note);
    matchedItemDiv.style.display = 'block';
}

function switchAmountModeToSingle() {
    const el = document.getElementById('amount-mode');
    if (!el) return;
    el.value = 'single';
    calculateCashback();
}

// ============================================================
// 輸入建議下拉選單（2026-10-14 站長要求）
// 用戶不知道銀行怎麼命名（打「罰」想找「交通罰單」），邊打邊列出資料裡**真的存在**的名稱讓用戶挑：
// 指定通路商家（cashbackRates／領券商家）、一般消費排除項目、快捷選項名稱。
// 只列名稱、不標類別（站長決定）。點選＝替用戶打好這個字（走 handleMerchantInput），不自動計算——
// 跟快捷搜尋「只填入、不自動計算」同一個產品決策；快捷選項走 handleQuickSearch。
// 效能：名稱表（約 2 千筆）只在 cardsData 換了才重建；每次輸入只做子字串掃描（< 1ms）。
// 中文輸入法選字中（isComposing）不更新，避免打注音時亂跳。
// 名稱全來自 Sheets／用戶自訂，全程 DOM API（textContent），不碰 innerHTML（鐵則 3）
// ============================================================
const MERCHANT_SUGGEST_LIMIT = 8;
let merchantSuggestIndex = null;      // [{ name, lower, option? }]
let merchantSuggestIndexSource = null; // 建表時的 cardsData（換了就重建）
let merchantSuggestOptionsSource = null; // 建表時的 quickSearchOptions（用戶改快捷選項會整個換新陣列）
let merchantSuggestCardsKey = null;    // 建表時比較中的卡（id 串起來；用戶改比較的卡就重建，2026-11-02）
let merchantSuggestActive = -1;
let merchantSuggestItems = [];

function buildMerchantSuggestIndex() {
    const seen = new Set();
    const index = [];
    const add = (raw, option) => {
        const name = String(raw == null ? '' : raw).trim();
        const lower = name.toLowerCase();
        if (!name || seen.has(lower)) return;
        seen.add(lower);
        index.push(option ? { name, lower, option } : { name, lower });
    };
    // 快捷選項先加：同名時點下去走快捷搜尋（多關鍵詞聯集），比單一名稱完整
    const options = (typeof quickSearchOptions !== 'undefined' && Array.isArray(quickSearchOptions)) ? quickSearchOptions : [];
    options.forEach(o => { if (o && o.displayName) add(o.displayName, o); });
    // 排除項目同義詞群組：只列代表名稱（aliases 讓打銀行寫法的一部分也找得到它），
    // 群組裡的銀行寫法如果**只**出現在排除名單，就不再單獨列——不然打「醫」會並列二十幾種寫法
    // 只列「加入比較的卡」的名稱（2026-11-02 站長要求：列出別張卡的商家，點下去卻沒有結果，不直觀）。
    // 沒選任何卡時 getCardsForComparison 回全部卡，跟計算一致。快捷選項照列（站長裁定不藏）
    const cards = cardsData ? getCardsForComparison() : [];
    const groupedVariants = new Set();
    getExclusionGroups().forEach(g => {
        const aliases = (g.variants || []).map(v => String(v || '').trim().toLowerCase()).filter(Boolean);
        aliases.forEach(a => groupedVariants.add(a));
        const name = String((g && g.name) || '').trim();
        if (!name) return;
        const lower = name.toLowerCase();
        // 同名的快捷選項已經在表裡（例：快捷選項也叫「醫療費用」）→ 把銀行寫法掛到它身上，
        // 打「醫指」才找得到它；點下去照樣走快捷搜尋
        const existing = index.find(e => e.lower === lower);
        if (existing) { existing.aliases = (existing.aliases || []).concat(aliases); return; }
        seen.add(lower);
        index.push({ name, lower, aliases });
    });
    cards.forEach(card => {
        (card.cashbackRates || []).forEach(g => (g.items || []).forEach(i => add(i)));
        (card.couponCashbacks || []).forEach(c => { if (c.merchant) String(c.merchant).split(',').forEach(m => add(m)); });
    });
    cards.forEach(card => (card.basicExclusions || []).forEach(i => {
        if (!groupedVariants.has(String(i || '').trim().toLowerCase())) add(i);
    }));
    return index;
}

// 開頭相符 > 包含；同級短的在前（越短越像用戶要的那個詞）；再同就照建表順序（快捷選項在前）
function getMerchantSuggestions(query) {
    const q = normalizeQuoteChars(String(query || '').trim().toLowerCase());
    if (!q || !cardsData) return [];
    const options = typeof quickSearchOptions !== 'undefined' ? quickSearchOptions : null;
    const cardsKey = getCardsForComparison().map(c => c.id).join(',');
    if (!merchantSuggestIndex || merchantSuggestIndexSource !== cardsData || merchantSuggestOptionsSource !== options || merchantSuggestCardsKey !== cardsKey) {
        merchantSuggestIndex = buildMerchantSuggestIndex();
        merchantSuggestIndexSource = cardsData;
        merchantSuggestOptionsSource = options;
        merchantSuggestCardsKey = cardsKey;
    }
    const hits = [];
    merchantSuggestIndex.forEach((entry, order) => {
        const pos = shortTermStartsWord(entry.lower, q) ? entry.lower.indexOf(q) : -1;
        if (pos !== -1) { hits.push({ entry, rank: pos === 0 ? 0 : 1, order }); return; }
        // 同義詞群組：打的是某個銀行寫法的一部分（「醫指」）→ 列出代表名稱，排在名稱本身命中的後面
        if (entry.aliases && entry.aliases.some(a => a.includes(q))) hits.push({ entry, rank: 2, order });
    });
    hits.sort((a, b) => a.rank - b.rank || a.entry.name.length - b.entry.name.length || a.order - b.order);
    const list = hits.slice(0, MERCHANT_SUGGEST_LIMIT).map(h => h.entry);
    // 已經打完整、而且只剩它自己 → 不用再提示
    if (list.length === 1 && list[0].lower === q) return [];
    return list;
}

function closeMerchantSuggest() {
    const box = document.getElementById('merchant-suggest');
    if (box) { box.hidden = true; box.textContent = ''; }
    merchantSuggestItems = [];
    merchantSuggestActive = -1;
    const input = document.getElementById('merchant-input');
    if (input) { input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); }
}

function renderMerchantSuggest(input) {
    const box = document.getElementById('merchant-suggest');
    if (!box) return;
    const query = input.value.trim();
    const suggestions = getMerchantSuggestions(query);
    merchantSuggestActive = -1;
    if (suggestions.length === 0) { closeMerchantSuggest(); return; }
    // 第一行固定是「搜尋「用戶打的字」」（2026-10-17 站長要求）：讓用戶知道直接搜自己打的也可以，
    // 不是一定要選下面的建議。點它＝按 Enter／計算
    merchantSuggestItems = [{ isQuery: true, name: query }].concat(suggestions);

    const q = query.toLowerCase();
    box.textContent = '';
    merchantSuggestItems.forEach((entry, i) => {
        const li = document.createElement('li');
        li.id = `merchant-suggest-${i}`;
        li.className = 'merchant-suggest-item';
        li.setAttribute('role', 'option');
        if (entry.isQuery) {
            li.classList.add('merchant-suggest-query');
            li.appendChild(document.createTextNode('搜尋「'));
            const strong = document.createElement('strong');
            strong.textContent = entry.name;
            li.appendChild(strong);
            li.appendChild(document.createTextNode('」'));
            li.addEventListener('mousedown', e => e.preventDefault());
            li.addEventListener('click', () => pickMerchantSuggestion(i));
            box.appendChild(li);
            return;
        }
        // 命中的字加粗（跟 Google／購物網站的建議清單一樣，看得出是對到哪裡）
        const pos = entry.lower.indexOf(q);
        if (pos === -1) {
            li.textContent = entry.name; // 同義詞群組靠銀行寫法命中：名稱本身沒有這幾個字
        } else {
            if (pos > 0) li.appendChild(document.createTextNode(entry.name.slice(0, pos)));
            const mark = document.createElement('mark');
            mark.textContent = entry.name.slice(pos, pos + q.length);
            li.appendChild(mark);
            if (pos + q.length < entry.name.length) li.appendChild(document.createTextNode(entry.name.slice(pos + q.length)));
        }
        // mousedown 先擋掉，輸入框才不會在 click 之前 blur 把選單收掉
        li.addEventListener('mousedown', e => e.preventDefault());
        li.addEventListener('click', () => pickMerchantSuggestion(i));
        box.appendChild(li);
    });
    box.hidden = false;
    input.setAttribute('aria-expanded', 'true');
}

function setMerchantSuggestActive(i) {
    const box = document.getElementById('merchant-suggest');
    const input = document.getElementById('merchant-input');
    if (!box || !input || merchantSuggestItems.length === 0) return;
    const n = merchantSuggestItems.length;
    merchantSuggestActive = ((i % n) + n) % n;
    box.querySelectorAll('.merchant-suggest-item').forEach((li, idx) => {
        const on = idx === merchantSuggestActive;
        li.classList.toggle('active', on);
        li.setAttribute('aria-selected', on ? 'true' : 'false');
        if (on) li.scrollIntoView({ block: 'nearest' });
    });
    input.setAttribute('aria-activedescendant', `merchant-suggest-${merchantSuggestActive}`);
}

function pickMerchantSuggestion(i) {
    const entry = merchantSuggestItems[i];
    const input = document.getElementById('merchant-input');
    closeMerchantSuggest();
    if (!entry || !input) return;
    if (entry.isQuery) {
        // 照用戶打的字直接計算（跟在輸入框按 Enter 一樣）
        input.blur();
        const btn = document.getElementById('calculate-btn');
        if (btn && !btn.disabled && typeof calculateCashback === 'function') calculateCashback();
        return;
    }
    if (entry.option && typeof handleQuickSearch === 'function') {
        handleQuickSearch(entry.option);
    } else {
        input.value = entry.name;
        handleMerchantInput();
    }
    // 收起手機鍵盤，讓用戶看到匹配狀態列、直接按「計算」
    input.blur();
}

function setupMerchantSuggest(input) {
    if (!input || document.getElementById('merchant-suggest')) return;
    const wrap = input.closest('.merchant-input-wrap') || input.parentNode;
    const box = document.createElement('ul');
    box.id = 'merchant-suggest';
    box.className = 'merchant-suggest';
    box.setAttribute('role', 'listbox');
    box.hidden = true;
    wrap.appendChild(box);
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', 'merchant-suggest');
    input.setAttribute('aria-expanded', 'false');

    input.addEventListener('input', e => { if (!e.isComposing) renderMerchantSuggest(input); });
    input.addEventListener('compositionend', () => renderMerchantSuggest(input));
    input.addEventListener('focus', () => { if (input.value.trim()) renderMerchantSuggest(input); });
    input.addEventListener('blur', closeMerchantSuggest);
    input.addEventListener('keydown', e => {
        if (e.isComposing || box.hidden) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); setMerchantSuggestActive(merchantSuggestActive + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setMerchantSuggestActive(merchantSuggestActive - 1); }
        else if (e.key === 'Escape') { e.preventDefault(); closeMerchantSuggest(); }
        else if (e.key === 'Enter' && merchantSuggestActive >= 0) {
            // 擋掉 keydown 預設，全站 keypress 的「Enter＝計算」才不會同時觸發
            e.preventDefault();
            pickMerchantSuggestion(merchantSuggestActive);
        } else if (e.key === 'Enter') {
            closeMerchantSuggest(); // 沒選建議直接按 Enter＝照原本計算，選單收掉
        }
    });
}
