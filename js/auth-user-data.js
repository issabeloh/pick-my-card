/* ============================================================
 * Pick My Card — js/auth-user-data.js（載入順序第 7 支模組檔；完整順序以 index.html 的 <script> 標籤為準）
 * 改這檔前必讀 docs/project/storage-and-security.md（登出清理鐵則 9）。
 * 區塊目錄（Grep 關鍵字）：
 *  - 認證入口/訪客 UI            → "setupAuthentication" / "ensureGuestUIBound"
 *  - 頭像下拉                    → "setupAvatarDropdown"
 *  - 登出個資清理（鐵則 9）      → "clearPersonalLocalDataOnSignOut"
 *  - Firebase 認證訂閱           → "ensureAuthSubscribed" / "onAuthStateChanged"
 *  - 用戶資料載入                → "loadUserData"
 *  - 登入時先問訪客資料（共用電腦防線） → "resolveGuestDataOnLogin" / "collectGuestPersonalData" / "askGuestDataImport"
 *  - 訪客資料吸收                → "absorbGuestPersonalData"
 *  - 比較卡/持有卡載存           → "loadCardsInComparison" / "loadMyOwnedCards"
 *  - 管理比較卡 modal            → "setupManageCardsModal"
 *  - 刪除帳號與全部資料          → "openDeleteAccountModal" / "deleteAccountAndAllData"
 * ============================================================ */
function setupAuthentication() {
    let firebaseReadyHandled = false;

    const onFirebaseReady = () => {
        if (firebaseReadyHandled) return;
        firebaseReadyHandled = true;
        if (window.pmcDiag) window.pmcDiag.add('Firebase 就緒', null);
        auth = window.firebaseAuth;
        db = window.db;
        initializeAuthListeners();
    };

    // Wait for Firebase to load
    const checkFirebaseReady = () => {
        if (firebaseReadyHandled) return; // already handled via fallback+late-arrival path
        if (typeof window.firebaseAuth !== 'undefined' && typeof window.db !== 'undefined') {
            onFirebaseReady();
        } else {
            setTimeout(checkFirebaseReady, 100);
        }
    };
    checkFirebaseReady();

    // Fallback: Firebase 逾時未就緒 → 先以訪客模式初始化 UI，避免整站卡死。
    // 輪詢（checkFirebaseReady 的 setTimeout 鏈）仍在跑，Firebase 之後到位時
    // onFirebaseReady 會補做 auth 訂閱與登入態更新。
    setTimeout(() => {
        if (firebaseReadyHandled) return;
        console.error('⏱️ Firebase 載入逾時（' + FIREBASE_FALLBACK_MS + 'ms），以訪客模式初始化 UI，持續等待 SDK...');
        startGuestFallbackUI();
    }, FIREBASE_FALLBACK_MS);
}

// 逾時 fallback 共用：先以訪客模式顯示工具區（showToolSections 會一併清掉 boot loader），
// 之後 onAuthStateChanged 真的觸發時照常切成登入／訪客狀態。
// hero 已移除（2026-07-20）：逾時 fallback 必須自己顯示工具區，否則
// onAuthStateChanged 永遠不觸發時，頁面會停在 boot loader。
function startGuestFallbackUI() {
    ensureGuestUIBound();
    appStarted = true;
    if (_authUIRefs) {
        _authUIRefs.setGuestAvatarState();
        _authUIRefs.showToolSections();
    }
    setGuestDropdownVisibility();
}

// Setup avatar dropdown menu (toggle, close on outside click, menu actions)
// Show/hide guest-only dropdown items depending on whether the app has started.
// Called on init and whenever appStarted flips to true.
function setGuestDropdownVisibility() {
    if (currentUser) return; // logged-in users always see full menu
    const ids = ['avatar-manage-cards', 'avatar-manage-payments', 'avatar-my-mappings', 'avatar-feedback'];
    const divider = document.querySelector('.avatar-dropdown-divider');
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = appStarted ? '' : 'none';
    });
    if (divider) divider.style.display = appStarted ? '' : 'none';
}

function setupAvatarDropdown() {
    const avatarBtn = document.getElementById('avatar-btn');
    const avatarDropdown = document.getElementById('avatar-dropdown');
    if (!avatarBtn || !avatarDropdown) return;

    const closeDropdown = () => avatarDropdown.classList.remove('open');

    avatarBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        avatarDropdown.classList.toggle('open');
    });

    document.addEventListener('click', (e) => {
        if (!avatarDropdown.contains(e.target) && !avatarBtn.contains(e.target)) closeDropdown();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeDropdown();
    });

    // Menu item actions — map element IDs to handler functions
    const menuActions = {
        'avatar-manage-cards': () => openMyOwnedCardsModal(),
        'avatar-manage-payments': () => openMyPaymentsModal(),
        'avatar-my-mappings': () => openMappingsPage(),
        'avatar-feedback': () => openFeedbackModal(),
        'avatar-delete-account': () => openDeleteAccountModal(),
        'avatar-sign-out': async () => {
            if (currentUser) {
                // 先清本機個人資料再登出：順序固定，避免與 onAuthStateChanged
                // 的訪客資料重載互相競速。Firestore 是雲端事實來源，本機鏡像
                // 清掉後下次登入會自動重建。
                clearPersonalLocalDataOnSignOut(currentUser.uid);
                try { await window.signOut(auth); }
                catch (error) { console.error('Sign out failed:', error); }
            } else {
                openAuthModal('login');
            }
        }
    };

    for (const [id, action] of Object.entries(menuActions)) {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener('click', (e) => {
                e.preventDefault();
                closeDropdown();
                action();
            });
        }
    }
}

// ========== 訪客的個人資料 key（登出清理與「登入時先問」共用同一份清單） ==========
// 非 uid 區分的個人 key＝訪客（未登入）時寫下的資料。新增任何訪客可寫的個人 key 時，加在這裡，
// 並在 absorbGuestPersonalData（或對應的 load 函數）處理帶入、在 collectGuestPersonalData 補上給用戶看的說明。
const GUEST_EXACT_KEYS = [
    'spendingMappings', 'cubeIssuer', 'userQuickSearchPrefs', 'mappingsPrefs_guest',
    'merchantAliases_guest', 'mappingsTitle_guest',
    'cardsInComparison_guest', 'myOwnedCards_guest', 'selectedPayments_guest', 'childrenEligible_guest'
];
const GUEST_KEY_PREFIXES = ['cardLevel-', 'feeWaiver_local_', 'billingDates_local_', 'creditLimit_local_'];

function listLocalStorageKeys() {
    const keys = [];
    try {
        for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
    } catch (e) { /* 讀不到 localStorage＝沒有訪客資料 */ }
    return keys;
}

// 這個 key 是不是訪客的個人資料。訪客筆記 key 是 notes_<cardId>，用已知卡片 ID 跟 notes_<uid>_<cardId> 區分
function isGuestPersonalKey(key, knownCardIds) {
    return GUEST_EXACT_KEYS.includes(key) ||
        GUEST_KEY_PREFIXES.some(p => key.startsWith(p)) ||
        (key.startsWith('notes_') && knownCardIds.has(key.slice('notes_'.length)));
}

// 登出時清理本機的個人資料：所有帶 uid 的鏡像 + 未帶 uid 區分的個人 key，
// 防止共用電腦上洩漏給下一位使用者。
// ⚠️ 只能在「用戶親自按登出」時呼叫 —— 不能放進 onAuthStateChanged 的登出分支，
// 那個分支在純訪客每次開頁時也會觸發，會誤刪訪客自己的資料。
function clearPersonalLocalDataOnSignOut(uid) {
    let allKeys = [];
    try {
        for (let i = 0; i < localStorage.length; i++) allKeys.push(localStorage.key(i));
    } catch (e) { return; }

    const uidExact = uid ? [
        `cardsInComparison_${uid}`, `selectedCards_${uid}`, `myOwnedCards_${uid}`,
        `selectedPayments_${uid}`, `spendingMappings_${uid}`,
        `merchantAliases_${uid}`, `mappingsPrefs_${uid}`, `mappingsTitle_${uid}`
    ] : [];
    const uidPrefixes = uid ? [
        `feeWaiver_${uid}_`, `billingDates_${uid}_`, `notes_${uid}_`, `cardLevel_${uid}_`,
        `creditLimit_${uid}_`
    ] : [];
    // 非 uid 區分的個人 key（GUEST_EXACT_KEYS／GUEST_KEY_PREFIXES；訪客資料多半已在登入時
    // 被帶入或清掉，這裡清掉的是殘留值）
    const knownCardIds = new Set(((cardsData && cardsData.cards) || []).map(c => c.id));

    for (const key of allKeys) {
        const isPersonal =
            uidExact.includes(key) ||
            uidPrefixes.some(p => key.startsWith(p)) ||
            isGuestPersonalKey(key, knownCardIds);
        if (isPersonal) {
            try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
        }
    }
    // 選卡問卷「登入存結果」的暫存（js/card-quiz.js，30 分鐘有效）：不是訪客資料、不走登入帶入，登出時直接清
    try { localStorage.removeItem('cardQuizPending'); } catch (e) { /* ignore */ }
    console.log('🧹 已清理本機個人資料（登出）');
}

// UI 綁定與 auth 訂閱拆開兩個 guard：Firebase 逾時 fallback 時只需要 ensureGuestUIBound()
// 就能讓網站可互動；Firebase 之後就緒時只補跑 ensureAuthSubscribed()，不重新綁定任何
// 事件監聽器（重複綁定會讓按鈕點擊、document click 等監聽器疊加觸發）。
let _guestUIBound = false;
let _authStateSubscribed = false;
let _authStateResolved = false; // onAuthStateChanged 是否已至少觸發一次（auth 判定逾時 fallback 用）
// ensureGuestUIBound() 內定義的 closures，ensureAuthSubscribed() 的 onAuthStateChanged
// callback 需要用到同一份（避免兩份 showToolSections/setGuestAvatarState 各自為政）。
let _authUIRefs = null;

// 綁定「訪客也能用」的 UI：avatar 狀態、工具區顯示/隱藏、各種 modal、「開始使用」按鈕。
// 刻意不依賴 auth/db 是否就緒——Firebase 逾時時這是唯一會跑到的初始化路徑。
function ensureGuestUIBound() {
    if (_guestUIBound) return;
    _guestUIBound = true;

    // 這裡刻意「不」清 boot loader（2026-10-13）：Firebase 正常就緒時也會先跑到這裡，
    // 但 onAuthStateChanged 還要等 Firebase 線上驗證帳號（可能好幾秒），在這裡就清掉
    // 會讓 loader 消失、工具區還沒出來，用戶看到一片空白。boot loader 一律由
    // showToolSections()（含兩條逾時 fallback）或 onAuthStateChanged 清除。
    // 見 index.html #pmc-boot-loader / html.pmc-returning-user 的說明。

    const signInBtn = document.getElementById('sign-in-btn');
    const userPhoto = document.getElementById('user-photo');
    const userName = document.getElementById('user-name');
    const avatarBtn = document.getElementById('avatar-btn');
    const guestAvatarIcon = document.getElementById('guest-avatar-icon');
    const signOutLabel = document.getElementById('sign-out-label');

    // Sign in button (now hidden, kept for fallback)
    if (signInBtn) signInBtn.addEventListener('click', () => openAuthModal('login'));

    function setGuestAvatarState() {
        if (avatarBtn) avatarBtn.classList.add('guest-mode');
        if (guestAvatarIcon) guestAvatarIcon.style.display = '';
        if (userPhoto) { userPhoto.src = ''; userPhoto.style.display = 'none'; }
        if (userName) userName.textContent = '';
        if (signOutLabel) signOutLabel.textContent = '註冊／登入';
        const signOutItem = document.getElementById('avatar-sign-out');
        if (signOutItem) {
            signOutItem.classList.remove('avatar-dropdown-logout');
            signOutItem.classList.add('avatar-dropdown-signin');
        }
        // 刪除帳號入口對訪客永遠不顯示（沒有帳號可刪），不受 appStarted 影響，
        // 所以不放進 setGuestDropdownVisibility() 的清單裡。
        ['avatar-delete-account', 'avatar-delete-divider'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.style.display = 'none';
        });
        setGuestDropdownVisibility();
    }

    function setLoggedInAvatarState(user) {
        if (avatarBtn) avatarBtn.classList.remove('guest-mode');
        if (guestAvatarIcon) guestAvatarIcon.style.display = 'none';
        if (user.photoURL) {
            userPhoto.src = user.photoURL;
            userPhoto.style.display = 'block';
        } else {
            userPhoto.style.display = 'none';
        }
        if (userName) userName.textContent = user.displayName || user.email;
        if (signOutLabel) signOutLabel.textContent = '登出';
        const signOutItem = document.getElementById('avatar-sign-out');
        if (signOutItem) {
            signOutItem.classList.add('avatar-dropdown-logout');
            signOutItem.classList.remove('avatar-dropdown-signin');
        }
        // Always show all menu items for logged-in users
        // （'avatar-delete-account'/'avatar-delete-divider' 也在這裡才打開——
        //   只有登入者才有帳號可刪。）
        const ids = ['avatar-manage-cards', 'avatar-manage-payments', 'avatar-my-mappings', 'avatar-feedback',
                     'avatar-delete-account', 'avatar-delete-divider'];
        const divider = document.querySelector('.avatar-dropdown-divider');
        ids.forEach(id => {
            const el = document.getElementById(id);
            if (el) el.style.display = '';
        });
        if (divider) divider.style.display = '';
    }

    // Initialize as guest state on page load
    setGuestAvatarState();

    // Setup avatar dropdown menu
    setupAvatarDropdown();
    setupDeleteAccountModal();
    
    // Cache shared DOM references for show/hide
    const toolElements = {
        inputSection: document.querySelector('.input-section'),
        supportedCards: document.querySelector('.supported-cards'),
        sidebar: document.getElementById('sidebar'),
        appLayout: document.querySelector('.app-layout'),
        sidebarToggleBtn: document.getElementById('sidebar-toggle-btn'),
        announcementBar: document.getElementById('announcement-bar'),
        resultsSection: document.querySelector('.results-section'),
        couponResultsSection: document.querySelector('.coupon-results-section'),
        spotlightSection: document.getElementById('spotlight-section'),
        financeWarningRow: document.getElementById('finance-warning-row'),
    };

    function showToolSections() {
        const t = toolElements;
        // 工具區出來了，boot loader 就該收掉（它現在是頁籤下方的一般區塊，不收會把工具區往下推）
        document.documentElement.classList.remove('pmc-returning-user');
        if (t.inputSection) t.inputSection.style.display = 'block';
        if (t.supportedCards) t.supportedCards.style.display = 'block';
        renderSpotlights();
        if (t.financeWarningRow) t.financeWarningRow.style.display = 'block';
        if (t.sidebar) t.sidebar.style.display = '';
        if (t.appLayout) t.appLayout.classList.remove('no-sidebar');
        if (t.sidebarToggleBtn) t.sidebarToggleBtn.style.display = '';
        if (t.announcementBar && announcements && announcements.length > 0) {
            t.announcementBar.style.display = 'block';
        }
    }

    function hideToolSections() {
        const t = toolElements;
        if (t.inputSection) t.inputSection.style.display = 'none';
        if (t.supportedCards) t.supportedCards.style.display = 'none';

        // Mobile: keep sidebar as drawer; Desktop: hide from grid
        if (t.sidebar) {
            t.sidebar.style.display = window.innerWidth <= 768 ? '' : 'none';
        }
        if (t.appLayout) t.appLayout.classList.add('no-sidebar');
        if (t.sidebarToggleBtn) t.sidebarToggleBtn.style.display = '';
        if (t.announcementBar) t.announcementBar.style.display = 'none';
        if (t.resultsSection) t.resultsSection.style.display = 'none';
        if (t.couponResultsSection) t.couponResultsSection.style.display = 'none';
        // 未達門檻區與結果分類導覽跟著結果一起收
        const thresholdSection = typeof getThresholdSectionEl === 'function' ? getThresholdSectionEl() : null;
        if (thresholdSection) thresholdSection.style.display = 'none';
        if (typeof updateResultsNav === 'function') updateResultsNav();
        if (t.spotlightSection) t.spotlightSection.style.display = 'none';
        if (t.financeWarningRow) t.financeWarningRow.style.display = 'none';
        // 結果收起 → 收起「精選活動」快速跳轉浮標
        if (typeof updateScrollToSpotlightBtn === 'function') updateScrollToSpotlightBtn();
    }

    // 分享給 ensureAuthSubscribed() 的 onAuthStateChanged callback用，避免兩份
    // showToolSections/setGuestAvatarState/setLoggedInAvatarState 各自為政。
    _authUIRefs = { setGuestAvatarState, setLoggedInAvatarState, showToolSections, hideToolSections };

    // Setup manage cards modal
    setupManageCardsModal();

    // Setup my-owned-cards modal
    setupMyOwnedCardsModal();

    // Setup new cardholder promos toggle (search results section)
    setupCardholderPromoToggle();

    // Setup sidebar drawer for mobile
    setupSidebarDrawer();
}

// 訂閱 Firebase auth 狀態變化。只在 auth 真的就緒時呼叫；用 _authStateSubscribed
// guard 避免 Firebase 逾時 fallback 之後晚到時重複訂閱（onAuthStateChanged 訂閱兩次
// 會讓登入/登出流程跑兩遍，造成 loadUserData 等重複呼叫）。
function ensureAuthSubscribed() {
    if (_authStateSubscribed) return;
    if (!auth) {
        console.error('❌ ensureAuthSubscribed() 在 auth 就緒前被呼叫，略過訂閱');
        return;
    }
    if (!_authUIRefs) {
        console.error('❌ ensureAuthSubscribed() 在 ensureGuestUIBound() 之前被呼叫，略過訂閱');
        return;
    }
    _authStateSubscribed = true;

    const { setGuestAvatarState, setLoggedInAvatarState, showToolSections } = _authUIRefs;

    // Listen for authentication state changes
    window.onAuthStateChanged(auth, async (user) => {
        if (window.pmcDiag) window.pmcDiag.add('登入狀態判定', null, user ? '已登入' : '訪客');
        _authStateResolved = true;
        // Card levels are user-scoped; drop cached values when the user changes.
        clearCardLevelCache();

        // Update the pre-paint auth hint so the next visit skips the boot loader delay
        // (or correctly shows it if the user signed out / token expired).
        try {
            if (user) {
                localStorage.setItem('pmc_known_logged_in', '1');
            } else {
                localStorage.removeItem('pmc_known_logged_in');
            }
        } catch (e) { /* localStorage disabled — silently ignore */ }
        document.documentElement.classList.remove('pmc-returning-user');

        if (user) {
            // User is signed in
            console.log('User signed in:', user);
            currentUser = user;
            setLoggedInAvatarState(user);

            appStarted = true;
            showToolSections();

            // Show manage cards button
            document.getElementById('manage-cards-btn').style.display = 'block';

            // App Check 要在第一個 Firestore 請求前就緒（Enforce 後沒有 token 的請求會被擋）。
            // 非正式網域時立即回傳 false；失敗只記錄、不擋登入流程（見 index.html 的 ensureAppCheck）。
            if (typeof window.ensureAppCheck === 'function') await window.ensureAppCheck();

            // ✨ Load ALL user data in ONE Firestore call (optimized!)
            const userData = await loadUserData();

            // 這台裝置上有訪客資料 → 先問要不要帶進帳號（共用電腦防線，見 resolveGuestDataOnLogin）。
            // 一定要在下面任何帶入動作（cubeIssuer、各 load 函數、absorbGuestPersonalData）之前
            await resolveGuestDataOnLogin();

            // Load birthday month and pre-compute flag (O(1) for all subsequent searches)
            userBirthdayMonth = (userData && userData.birthdayMonth != null) ? userData.birthdayMonth : null;
            isBirthdayMonth = userBirthdayMonth !== null && userBirthdayMonth === getTaiwanMonth();

            // Load children eligibility flag (defaults to true if not set)
            isChildrenEligible = (userData && userData.isChildrenEligible != null) ? userData.isChildrenEligible : true;

            // Load CUBE card issuer (defaults to Visa, fall back to localStorage if Firestore not set)
            if (userData && userData.cubeIssuer) {
                cubeIssuer = userData.cubeIssuer;
                try { localStorage.setItem('cubeIssuer', cubeIssuer); } catch (e) {}
            }

            // Load user's selected cards and payments using unified data.
            // 訪客資料的處理原則：登入時已先問過用戶（resolveGuestDataOnLogin）；選「不是，清掉」的話
            // 訪客 key 已清掉，下面什麼都帶不進去。選「是，存進我的帳號」才會走到：雲端有值 → 雲端為準；
            // 雲端沒值 → 帶入訪客值並上傳；訪客 key 兩種情況都會被消化移除。
            await loadCardsInComparison(userData);
            await loadMyOwnedCards(userData);
            if (typeof refreshCardDetailApply === 'function') refreshCardDetailApply();   // 詳情頁開著時，持卡人要收起申辦鈕
            await loadUserPayments(userData);
            await absorbGuestPersonalData(userData);
            await loadSpendingMappings();
            loadMerchantAliases(userData);   // 配卡組合的自訂商家名稱（js/mappings-page.js）

            // Load user's quick search options (new prefs format with auto-migration)
            await initializeQuickSearchOptions(userData);
            renderQuickSearchButtons();

            // Update chips display
            populateCardChips();
            populatePaymentChips();

        } else {
            // User is signed out — guest mode
            console.log('User signed out');
            currentUser = null;
            appStarted = false;
            cardsInComparison.clear();
            myOwnedCards.clear();
            // Load guest data from localStorage
            await loadCardsInComparison();
            await loadMyOwnedCards();
            if (typeof refreshCardDetailApply === 'function') refreshCardDetailApply();
            userSelectedPayments.clear();
            await loadUserPayments();  // loads guest payments from localStorage
            await loadSpendingMappings();
            userBirthdayMonth = null;
            isBirthdayMonth = false;
            isChildrenEligible = readLocalJSON('childrenEligible_guest', true) !== false;
            cubeIssuer = (typeof localStorage !== 'undefined' && localStorage.getItem('cubeIssuer')) || 'Visa';
            setGuestAvatarState();

            // Load guest quick search prefs from localStorage (or defaults)
            await initializeQuickSearchOptions();
            renderQuickSearchButtons();

            // hero（product-intro）已從 DOM 移除（2026-07-20）：landing 接手行銷/上手敘事。
            // 首屏路由（index.html pre-paint）已把全新訪客導去 landing，因此能走到
            // 這裡的登出使用者都是「從 landing 來」或「用過工具的舊用戶」——直接進工具。
            appStarted = true;
            setGuestDropdownVisibility();
            showToolSections();

            // Show manage cards button even when not logged in (read-only mode)
            document.getElementById('manage-cards-btn').style.display = 'block';

            // Show all cards and payments when signed out
            populateCardChips();
            populatePaymentChips();
        }

        // 首頁「我的刷卡小抄」切換鈕（登入與否都顯示）＋網址是 /mappings 時開頁（js/mappings-page.js）
        if (typeof refreshMappingsEntry === 'function') refreshMappingsEntry();

        // 選卡問卷（js/card-quiz.js）：剛按「登入存結果」回來時把結果帶回來，讓用戶自己按存（不自動存）
        if (typeof cqOnAuthChanged === 'function') cqOnAuthChanged(user);

        // 登入成功後預熱級別快取（見 warmCardLevelCache 定義處的說明），
        // fire-and-forget——不擋 onAuthStateChanged 流程。
        if (user) {
            warmCardLevelCache();
        }
    });
}

// Firebase 就緒後才呼叫：先確保訪客 UI 已綁定（fallback 逾時可能已經跑過，
// 這裡的 ensureGuestUIBound() 是 no-op），再訂閱 auth 狀態。
function initializeAuthListeners() {
    ensureGuestUIBound();
    ensureAuthSubscribed();

    // auth 判定逾時 fallback（2026-10-13）：boot loader 現在留到 auth 判定完成才收，
    // 萬一 SDK 到了、onAuthStateChanged 卻遲遲不觸發（網路很差），最多等
    // FIREBASE_FALLBACK_MS 就先以訪客模式顯示工具區，不讓 loader 永遠轉。
    // 刻意不依「上次是登入的」提示先當登入用戶顯示（站長裁定）。
    setTimeout(() => {
        if (_authStateResolved || appStarted) return;
        console.error('⏱️ 登入狀態判定逾時（' + FIREBASE_FALLBACK_MS + 'ms），先以訪客模式顯示工具區，持續等待...');
        startGuestFallbackUI();
    }, FIREBASE_FALLBACK_MS);
}

// ✨ Unified user data loader - loads ALL user data in ONE Firestore call
async function loadUserData() {
    if (!currentUser || !window.db || !window.doc || !window.getDoc) {
        return null;
    }

    try {
        const docRef = window.doc(window.db, 'users', currentUser.uid);
        const docSnap = await window.getDoc(docRef);

        if (docSnap.exists()) {
            const userData = docSnap.data();
            console.log('✅ Loaded all user data from Firestore in ONE call:', Object.keys(userData));
            return userData;
        }
    } catch (error) {
        console.error('❌ Error loading user data:', error);
    }

    return null;
}

// ========== 登入時先問：這台裝置上的訪客資料要不要帶進帳號（2026-11-23） ==========
// 以前是靜默帶入：共用電腦上，前一位訪客留下的額度、級別、刷卡小抄會被寫進下一位登入者的帳號，
// 站長認定不可接受。現在登入時只要這台裝置上有訪客資料，就先跳一次確認：
//   「是，存進我的帳號」→ 照舊走各 load 函數與 absorbGuestPersonalData 的帶入規則（雲端有值仍以雲端為準）
//   「不是，清掉」→ 先把訪客 key 全刪，後面的帶入程式自然什麼都找不到
// 沒有訪客資料就不問（大部分登入都是這樣）。對話框沒有關閉鈕，一定要二選一，免得「關掉」被誤當成同意。

// 掃這台裝置上的訪客資料。回傳 { keys: 要清掉的 key, parts: 給用戶看的項目（如「我的信用卡 3 張」） }。
// parts 只算「真的有內容」的；keys 則包含空值與偏好設定，選「清掉」時一起刪乾淨。
function collectGuestPersonalData() {
    const allKeys = listLocalStorageKeys();
    const knownCardIds = new Set(((cardsData && cardsData.cards) || []).map(c => c.id));
    const keys = allKeys.filter(k => isGuestPersonalKey(k, knownCardIds));
    const raw = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
    const arrLen = k => keys.includes(k) ? readLocalJSONArray(k, []).length : 0;
    const perCard = (prefix, hasValue) => keys.filter(k => k.startsWith(prefix) &&
        knownCardIds.has(k.slice(prefix.length)) && hasValue(k)).length;

    const parts = [];
    const add = (n, text) => { if (n > 0) parts.push(text.replace('{n}', n)); };
    add(arrLen('myOwnedCards_guest'), '我的信用卡 {n} 張');
    add(arrLen('cardsInComparison_guest'), '比較清單 {n} 張卡');
    add(arrLen('selectedPayments_guest'), '行動支付 {n} 種');
    const mappings = arrLen('spendingMappings');
    add(mappings, '刷卡小抄 {n} 筆');
    if (!mappings && (keys.includes('merchantAliases_guest') || keys.includes('mappingsTitle_guest'))) parts.push('刷卡小抄的名稱設定');
    add(perCard('cardLevel-', k => !!raw(k)), '卡片級別 {n} 張');
    add(keys.filter(k => k.startsWith('notes_') && !!raw(k)).length, '筆記 {n} 張卡');
    add(perCard('feeWaiver_local_', k => raw(k) === 'true'), '免年費 {n} 張');
    add(perCard('creditLimit_local_', k => parseCreditLimit(raw(k)) !== null), '我的額度 {n} 張');
    add(perCard('billingDates_local_', k => { const d = readLocalJSON(k, null); return !!(d && (d.billingDate || d.statementDate)); }), '結帳日 {n} 張');
    if (keys.includes('childrenEligible_guest')) parts.push('童樂匯設定');
    if (keys.includes('cubeIssuer') && raw('cubeIssuer') && raw('cubeIssuer') !== 'Visa') parts.push('CUBE 發卡組織');
    return { keys, parts };
}

function discardGuestPersonalData(keys) {
    keys.forEach(k => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } });
    console.log('🧹 用戶選擇不帶入，已清掉這台裝置上的訪客資料:', keys.length, '個 key');
}

// 顯示確認對話框，回傳 Promise<'import'|'discard'>。DOM 動態建立（不改 index.html，商家頁不必重生）
function askGuestDataImport(parts) {
    return new Promise(resolve => {
        const wrap = document.createElement('div');
        wrap.className = 'modal gi-modal';
        wrap.id = 'guest-import-modal';
        wrap.setAttribute('role', 'dialog');
        wrap.setAttribute('aria-modal', 'true');
        wrap.setAttribute('aria-labelledby', 'gi-title');
        wrap.innerHTML =
            '<div class="gi-box">' +
                '<div class="gi-title" id="gi-title">這些設定是你的嗎？</div>' +
                '<p class="gi-lead">這台裝置上有未登入時留下的設定：</p>' +
                '<p class="gi-items">' + escapeHtml(parts.join('、')) + '</p>' +
                '<div class="gi-actions">' +
                    '<button type="button" class="gi-btn gi-btn-primary" id="gi-import">是，存進我的帳號</button>' +
                    '<button type="button" class="gi-btn" id="gi-discard">不是，清掉</button>' +
                '</div>' +
            '</div>';
        document.body.appendChild(wrap);
        if (typeof disableBodyScroll === 'function') disableBodyScroll();
        const done = choice => {
            wrap.remove();
            if (typeof enableBodyScroll === 'function') enableBodyScroll();
            if (window.logEvent && window.firebaseAnalytics) {
                window.logEvent(window.firebaseAnalytics, 'guest_data_prompt', { choice, items: parts.length });
            }
            resolve(choice);
        };
        wrap.querySelector('#gi-import').onclick = () => done('import');
        wrap.querySelector('#gi-discard').onclick = () => done('discard');
        wrap.querySelector('#gi-import').focus();
    });
}

// 登入流程呼叫：有訪客資料就問，選「不要」就先清掉。回傳用戶的選擇（沒問就是 'none'）
async function resolveGuestDataOnLogin() {
    const { keys, parts } = collectGuestPersonalData();
    if (parts.length === 0) {
        // 只剩空值或偏好設定（沒有用戶看得懂的內容）：不打擾，照舊交給後面的流程消化
        return 'none';
    }
    const choice = await askGuestDataImport(parts);
    if (choice === 'discard') discardGuestPersonalData(keys);
    return choice;
}

// 登入時消化「訪客期間留下的其餘個人資料」：消費配卡表、卡片級別、筆記、
// 免年費、我的額度、結帳日、CUBE 發卡組織。（信用卡/行動支付在各自的 load 函數內處理。）
// 原則：登入時已先問過用戶要不要帶入（resolveGuestDataOnLogin）；同意後才走到這裡：
// 雲端有值 → 雲端為準；雲端沒值 → 帶入訪客值並上傳。
// 訪客 key 處理完即移除，避免留在共用電腦上被下一位使用者「繼承」——
// 這正是過去卡片級別跨用戶洩漏的根源。
// 高價值資料（級別、筆記）在上傳失敗時保留 key，下次登入重試。
async function absorbGuestPersonalData(userData) {
    if (!currentUser || !window.db || !window.doc) return;
    const canWrite = !!window.setDoc;
    const canRead = !!window.getDoc;

    // 先收集所有 key 再處理，避免邊迭代邊刪除
    let allKeys = [];
    try {
        for (let i = 0; i < localStorage.length; i++) allKeys.push(localStorage.key(i));
    } catch (e) { return; }

    const knownCardIds = new Set(((cardsData && cardsData.cards) || []).map(c => c.id));

    // 1. 刷卡小抄（訪客 key: spendingMappings）——2026-10-14 起訪客也能加小抄，登入時「合併」而不是雲端有值就丟掉：
    //    以雲端（現讀）為底，補上訪客清單裡雲端沒有的「卡片 × 商家」。訪客清單是用戶親手加的 → 高價值，
    //    雲端讀不到或寫入失敗都保留 key，下次登入重試（絕不拿可能過期的 userData 覆寫雲端）。
    if (allKeys.includes('spendingMappings')) {
        const guestMappings = readLocalJSONArray('spendingMappings');
        if (guestMappings.length === 0) {
            localStorage.removeItem('spendingMappings');
        } else if (canRead && canWrite) {
            try {
                const snap = await window.getDoc(window.doc(window.db, 'users', currentUser.uid));
                const cloud = (snap.exists() && Array.isArray(snap.data().spendingMappings)) ? snap.data().spendingMappings : [];
                const has = new Set(cloud.map(m => `${m.cardId}\u0000${m.merchant}`));
                const extra = guestMappings.filter(m => m && m.cardId && m.merchant && !has.has(`${m.cardId}\u0000${m.merchant}`));
                if (extra.length) {
                    await window.setDoc(window.doc(window.db, 'users', currentUser.uid), {
                        spendingMappings: cloud.concat(extra),
                        updatedAt: new Date().toISOString()
                    }, { merge: true });
                    console.log('🔀 已把訪客的刷卡小抄併入帳號:', extra.length, '筆');
                }
                localStorage.removeItem('spendingMappings');
            } catch (e) { console.error('併入訪客刷卡小抄失敗（保留本機，下次登入重試）:', e); }
        }
    }

    // 1b. 刷卡小抄的自訂商家名稱／標題（訪客 key: merchantAliases_guest、mappingsTitle_guest）
    //     雲端沒有的商家名稱才帶入；標題只在雲端沒設定時帶入。best-effort，處理完即移除。
    if (canWrite && userData && (allKeys.includes('merchantAliases_guest') || allKeys.includes('mappingsTitle_guest'))) {
        const guestAliases = readLocalJSON('merchantAliases_guest', {});
        let guestTitle = '';
        try { guestTitle = (localStorage.getItem('mappingsTitle_guest') || '').trim(); } catch (e) { /* ignore */ }
        const cloudAliases = (userData && userData.merchantAliases && typeof userData.merchantAliases === 'object') ? userData.merchantAliases : {};
        const patch = {};
        const addAliases = {};
        if (guestAliases && typeof guestAliases === 'object' && !Array.isArray(guestAliases)) {
            Object.keys(guestAliases).forEach(k => {
                const v = guestAliases[k];
                if (typeof v === 'string' && v.trim() && !(k in cloudAliases)) addAliases[k] = v.trim().slice(0, 20);
            });
        }
        if (Object.keys(addAliases).length) patch.merchantAliases = addAliases;
        if (guestTitle && !(userData && typeof userData.mappingsTitle === 'string' && userData.mappingsTitle.trim())) patch.mappingsTitle = guestTitle;
        try {
            if (Object.keys(patch).length) {
                await window.setDoc(window.doc(window.db, 'users', currentUser.uid), { ...patch, updatedAt: new Date().toISOString() }, { merge: true });
                if (userData) {
                    if (patch.merchantAliases) userData.merchantAliases = { ...cloudAliases, ...patch.merchantAliases };
                    if (patch.mappingsTitle) userData.mappingsTitle = patch.mappingsTitle;
                }
            }
        } catch (e) { console.error('帶入訪客小抄名稱／標題失敗:', e); }
        try { localStorage.removeItem('merchantAliases_guest'); localStorage.removeItem('mappingsTitle_guest'); } catch (e) { /* ignore */ }
    }

    // 2. 卡片級別（訪客 key: cardLevel-<cardId>；登入後鏡像是 cardLevel_<uid>_<cardId>）
    //    只有雲端「沒有」這張卡的級別時才帶入 —— 絕不覆蓋用戶已儲存的選擇。
    for (const key of allKeys.filter(k => k.startsWith('cardLevel-'))) {
        const cardId = key.slice('cardLevel-'.length);
        let guestLevel = null;
        try { guestLevel = localStorage.getItem(key); } catch (e) { continue; }
        if (!guestLevel || !knownCardIds.has(cardId)) {
            try { localStorage.removeItem(key); } catch (e) {}
            continue;
        }
        if (!canRead || !canWrite) continue;
        try {
            const snap = await window.getDoc(window.doc(window.db, 'cardSettings', `${currentUser.uid}_${cardId}`));
            if (!snap.exists()) {
                await saveCardLevel(cardId, guestLevel);
                console.log(`🔀 雲端無級別，帶入訪客選擇 ${cardId}: ${guestLevel}`);
            }
            localStorage.removeItem(key); // 成功處理（帶入或雲端已有）才移除
        } catch (e) {
            console.error('帶入訪客級別失敗（保留待下次重試）:', cardId, e);
        }
    }

    // 3. 筆記（訪客 key: notes_<cardId>；用 knownCardIds 區分 notes_<uid>_<cardId> 鏡像）
    for (const key of allKeys.filter(k => k.startsWith('notes_'))) {
        const cardId = key.slice('notes_'.length);
        if (!knownCardIds.has(cardId)) continue; // 不是訪客筆記 key
        let guestNotes = null;
        try { guestNotes = localStorage.getItem(key); } catch (e) { continue; }
        if (!guestNotes) {
            try { localStorage.removeItem(key); } catch (e) {}
            continue;
        }
        if (!canRead || !canWrite) continue;
        try {
            const ref = window.doc(window.db, 'userNotes', `${currentUser.uid}_${cardId}`);
            const snap = await window.getDoc(ref);
            if (!snap.exists() || !snap.data().notes) {
                await window.setDoc(ref, { notes: guestNotes, updatedAt: new Date(), cardId: cardId });
                console.log(`🔀 雲端無筆記，帶入訪客筆記 ${cardId}`);
            }
            localStorage.removeItem(key);
        } catch (e) {
            console.error('帶入訪客筆記失敗（保留待下次重試）:', cardId, e);
        }
    }

    // 4. 免年費（訪客 key: feeWaiver_local_<cardId>；雲端是 users 文件的 feeWaiverStatus map）
    const cloudFeeWaiver = (userData && userData.feeWaiverStatus) || {};
    const feeWaiverUpdates = {};
    for (const key of allKeys.filter(k => k.startsWith('feeWaiver_local_'))) {
        const cardId = key.slice('feeWaiver_local_'.length);
        let val = null;
        try { val = localStorage.getItem(key); localStorage.removeItem(key); } catch (e) { continue; }
        if (knownCardIds.has(cardId) && val === 'true' && !(cardId in cloudFeeWaiver)) {
            feeWaiverUpdates[cardId] = true;
        }
    }
    if (Object.keys(feeWaiverUpdates).length > 0 && canWrite) {
        try {
            await window.setDoc(window.doc(window.db, 'users', currentUser.uid), {
                feeWaiverStatus: { ...cloudFeeWaiver, ...feeWaiverUpdates },
                updatedAt: new Date().toISOString()
            }, { merge: true });
            console.log('🔀 帶入訪客的免年費設定:', Object.keys(feeWaiverUpdates));
        } catch (e) { console.error('帶入訪客免年費失敗:', e); }
    }

    // 4b. 我的額度（訪客 key: creditLimit_local_<cardId>；雲端是 users 文件的 creditLimits map）
    //     2026-11-23 補：以前漏了這段，訪客填的額度登入後消失，登出時再被清理清單刪掉。
    //     雲端這張卡有額度 → 雲端為準；沒有 → 帶入訪客值。額度是用戶親手打的數字，比照級別／筆記
    //     算高價值：寫入失敗保留訪客 key，下次登入重試（其餘情況處理完即移除）。
    const cloudLimits = (userData && userData.creditLimits && typeof userData.creditLimits === 'object') ? userData.creditLimits : {};
    const limitUpdates = {};
    const limitKeys = [];
    for (const key of allKeys.filter(k => k.startsWith('creditLimit_local_'))) {
        const cardId = key.slice('creditLimit_local_'.length);
        let amount = null;
        try { amount = parseCreditLimit(localStorage.getItem(key)); } catch (e) { continue; }
        if (amount !== null && knownCardIds.has(cardId) && parseCreditLimit(cloudLimits[cardId]) === null) {
            limitUpdates[cardId] = amount;
            limitKeys.push(key);   // 要上傳的先留著，寫入成功才移除
        } else {
            try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
        }
    }
    if (Object.keys(limitUpdates).length > 0 && canWrite) {
        try {
            // 只寫要補的那幾張卡：setDoc merge 會逐鍵合併 map，雲端其他卡的額度一格都不碰
            // （不拿登入當下的 userData 快照整包覆寫，免得蓋掉別台裝置剛改的值）
            await window.setDoc(window.doc(window.db, 'users', currentUser.uid), {
                creditLimits: limitUpdates,
                updatedAt: new Date().toISOString()
            }, { merge: true });
            if (userData) userData.creditLimits = { ...cloudLimits, ...limitUpdates };
            limitKeys.forEach(k => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } });
            console.log('🔀 帶入訪客的我的額度:', Object.keys(limitUpdates));
        } catch (e) { console.error('帶入訪客我的額度失敗（保留本機，下次登入重試）:', e); }
    }

    // 5. 結帳日期（訪客 key: billingDates_local_<cardId>；雲端是 users 文件的 billingDates map）
    const cloudBillingDates = (userData && userData.billingDates) || {};
    const billingUpdates = {};
    for (const key of allKeys.filter(k => k.startsWith('billingDates_local_'))) {
        const cardId = key.slice('billingDates_local_'.length);
        const dates = readLocalJSON(key, null);
        try { localStorage.removeItem(key); } catch (e) {}
        if (knownCardIds.has(cardId) && dates && typeof dates === 'object' && !(cardId in cloudBillingDates)) {
            billingUpdates[cardId] = {
                billingDate: typeof dates.billingDate === 'string' ? dates.billingDate : '',
                statementDate: typeof dates.statementDate === 'string' ? dates.statementDate : ''
            };
        }
    }
    if (Object.keys(billingUpdates).length > 0 && canWrite) {
        try {
            await window.setDoc(window.doc(window.db, 'users', currentUser.uid), {
                billingDates: { ...cloudBillingDates, ...billingUpdates },
                updatedAt: new Date().toISOString()
            }, { merge: true });
            console.log('🔀 帶入訪客的結帳日期設定:', Object.keys(billingUpdates));
        } catch (e) { console.error('帶入訪客結帳日期失敗:', e); }
    }

    // 6. CUBE 發卡組織：雲端沒有且訪客改過（非預設 Visa）→ 帶入
    if (!(userData && userData.cubeIssuer)) {
        let localIssuer = null;
        try { localIssuer = localStorage.getItem('cubeIssuer'); } catch (e) {}
        if (localIssuer && localIssuer !== 'Visa') {
            await saveCubeIssuer(localIssuer);
            console.log('🔀 雲端無 CUBE 發卡組織設定，帶入訪客選擇:', localIssuer);
        }
    }

    // 7. 「童樂匯」權益（訪客 key childrenEligible_guest，2026-11-20 起）：雲端有值 → 雲端為準、丟掉訪客值；
    //    雲端沒值 → 帶入訪客值。處理完就移除訪客 key（共用電腦上不留「有沒有未成年子女」）；
    //    帶入失敗時保留 key，下次登入再試
    if (allKeys.includes('childrenEligible_guest')) {
        const guestKids = readLocalJSON('childrenEligible_guest', null);
        let done = true;
        if (typeof guestKids === 'boolean' && !(userData && userData.isChildrenEligible != null)) {
            const r = await saveChildrenEligible(guestKids);
            done = !!(r && r.ok);
            if (done) console.log('🔀 雲端無童樂匯設定，帶入訪客選擇:', guestKids);
        }
        if (done) { try { localStorage.removeItem('childrenEligible_guest'); } catch (e) {} }
    }
}

// Load user's cards-in-comparison from Firestore (with localStorage fallback)
// Reads new field `cardsInComparison` first; falls back to legacy `selectedCards` for migration.
// Guests load from localStorage `cardsInComparison_guest`; default is all cards.
// Accepts optional userData parameter to avoid redundant Firestore calls.
async function loadCardsInComparison(userData = null) {
    if (!currentUser) {
        // Guest: load from localStorage; default to all cards if nothing saved
        const saved = readLocalJSON('cardsInComparison_guest', null);
        if (Array.isArray(saved)) {
            cardsInComparison = new Set(filterKnownCardIds(saved));
            console.log('📦 Loaded cards-in-comparison from guest localStorage:', Array.from(cardsInComparison));
        } else {
            cardsInComparison = new Set(cardsData.cards.map(card => card.id));
            console.log('🆕 Guest with no saved comparison, defaulting to all cards');
        }
        return;
    }

    const newKey = `cardsInComparison_${currentUser.uid}`;
    const legacyKey = `selectedCards_${currentUser.uid}`;

    try {
        // Use provided userData if available (from unified load)
        let cloudCards = null;
        if (userData) {
            cloudCards = userData.cardsInComparison || userData.selectedCards || null;
        } else if (window.db && window.doc && window.getDoc) {
            // Fallback: Try to load from Firestore if userData not provided
            const docRef = window.doc(window.db, 'users', currentUser.uid);
            const docSnap = await window.getDoc(docRef);
            if (docSnap.exists()) {
                const data = docSnap.data();
                cloudCards = data.cardsInComparison || data.selectedCards || null;
            }
        }

        if (Array.isArray(cloudCards)) {
            // 雲端有設定 → 雲端為準；移除訪客殘留 key，避免留給下一位使用者
            cardsInComparison = new Set(filterKnownCardIds(cloudCards));
            console.log('✅ Loaded cards-in-comparison from cloud:', Array.from(cardsInComparison));
            localStorage.setItem(newKey, JSON.stringify(cloudCards));
            localStorage.removeItem('cardsInComparison_guest');
            return;
        }

        // 雲端沒有設定：若訪客期間有儲存過選擇 → 帶入並上傳（用戶已在登入時同意，見 resolveGuestDataOnLogin）
        const guestCards = readLocalJSON('cardsInComparison_guest', null);
        if (guestCards !== null) localStorage.removeItem('cardsInComparison_guest');
        if (Array.isArray(guestCards) && guestCards.length > 0) {
            cardsInComparison = new Set(filterKnownCardIds(guestCards));
            console.log('🔀 雲端無設定，帶入訪客的加入比較卡片:', Array.from(cardsInComparison));
            await saveCardsInComparison();
            return;
        }

        // Fallback to localStorage (try new key first, then legacy)
        const savedCards = readLocalJSON(newKey, null) || readLocalJSON(legacyKey, null);

        if (Array.isArray(savedCards)) {
            cardsInComparison = new Set(filterKnownCardIds(savedCards));
            console.log('📦 Loaded cards-in-comparison from localStorage (fallback):', Array.from(cardsInComparison));
        } else {
            // First time user - select all cards by default
            console.log('🆕 First time user, selecting all cards');
            cardsInComparison = new Set(cardsData.cards.map(card => card.id));
            saveCardsInComparison();
        }
    } catch (error) {
        console.error('❌ Error loading cards-in-comparison:', error);
        // Default to all cards if error
        cardsInComparison = new Set(cardsData.cards.map(card => card.id));
    }
}

// Load my-owned-cards from Firestore (logged in) or localStorage (guest).
// Default for everyone is empty Set.
async function loadMyOwnedCards(userData = null) {
    if (!currentUser) {
        // Guest: load from localStorage
        const saved = readLocalJSON('myOwnedCards_guest', null);
        myOwnedCards = Array.isArray(saved) ? new Set(filterKnownCardIds(saved)) : new Set();
        console.log('📦 Loaded myOwnedCards (guest):', Array.from(myOwnedCards));
        return;
    }

    const userKey = `myOwnedCards_${currentUser.uid}`;
    try {
        let cloudOwned = null;
        if (userData && Array.isArray(userData.myOwnedCards)) {
            cloudOwned = userData.myOwnedCards;
        } else if (!userData && window.db && window.doc && window.getDoc) {
            const docRef = window.doc(window.db, 'users', currentUser.uid);
            const docSnap = await window.getDoc(docRef);
            if (docSnap.exists() && Array.isArray(docSnap.data().myOwnedCards)) {
                cloudOwned = docSnap.data().myOwnedCards;
            }
        }

        if (cloudOwned !== null) {
            // 雲端有設定 → 雲端為準；移除訪客殘留 key
            myOwnedCards = new Set(filterKnownCardIds(cloudOwned));
            console.log('✅ Loaded myOwnedCards from cloud:', Array.from(myOwnedCards));
            localStorage.setItem(userKey, JSON.stringify(cloudOwned));
            localStorage.removeItem('myOwnedCards_guest');
            return;
        }

        // 雲端沒有設定：若訪客期間有儲存過 → 帶入並上傳（用戶已在登入時同意，見 resolveGuestDataOnLogin）
        const guestCards = readLocalJSON('myOwnedCards_guest', null);
        if (guestCards !== null) localStorage.removeItem('myOwnedCards_guest');
        if (Array.isArray(guestCards) && guestCards.length > 0) {
            myOwnedCards = new Set(filterKnownCardIds(guestCards));
            console.log('🔀 雲端無設定，帶入訪客的我的信用卡:', Array.from(myOwnedCards));
            await saveMyOwnedCards();
            return;
        }

        myOwnedCards = new Set();
        localStorage.setItem(userKey, JSON.stringify([]));
    } catch (error) {
        console.error('❌ Error loading myOwnedCards:', error);
        // Fallback to user-specific localStorage
        const saved = readLocalJSON(userKey, null);
        myOwnedCards = Array.isArray(saved) ? new Set(filterKnownCardIds(saved)) : new Set();
    }
}

// Save my-owned-cards to localStorage (always) and Firestore (if logged in).
// 打開「🐛 回報問題 / 意見回饋」表單（頭像選單、刷卡小抄頁的「回報給我們」共用）
function openFeedbackModal() {
    const modal = document.getElementById('feedback-modal');
    if (modal) { modal.style.display = 'flex'; disableBodyScroll(); }
}

async function saveMyOwnedCards() {
    const cardsArray = Array.from(myOwnedCards);
    notifyMappingsDataChanged();   // 刷卡小抄底部「持有信用卡／額度合計」跟著更新

    if (!currentUser) {
        try {
            localStorage.setItem('myOwnedCards_guest', JSON.stringify(cardsArray));
            console.log('✅ Saved myOwnedCards to guest localStorage:', cardsArray);
        } catch (e) {
            console.error('Error saving guest myOwnedCards:', e);
        }
        return;
    }

    try {
        const userKey = `myOwnedCards_${currentUser.uid}`;
        localStorage.setItem(userKey, JSON.stringify(cardsArray));

        if (window.db && window.doc && window.setDoc) {
            const docRef = window.doc(window.db, 'users', currentUser.uid);
            await window.setDoc(docRef, {
                myOwnedCards: cardsArray,
                updatedAt: new Date().toISOString()
            }, { merge: true });
            console.log('☁️ Synced myOwnedCards to Firestore:', cardsArray);
        }
    } catch (error) {
        console.error('Error saving myOwnedCards:', error);
    }
}

// Save cards-in-comparison to localStorage (always) and Firestore (if logged in)
async function saveCardsInComparison() {
    const cardsArray = Array.from(cardsInComparison);

    if (!currentUser) {
        try {
            localStorage.setItem('cardsInComparison_guest', JSON.stringify(cardsArray));
            console.log('✅ Saved cards-in-comparison to guest localStorage:', cardsArray);
        } catch (e) {
            console.error('Error saving guest cards-in-comparison:', e);
        }
        return;
    }

    try {
        // Save to localStorage as backup
        const storageKey = `cardsInComparison_${currentUser.uid}`;
        localStorage.setItem(storageKey, JSON.stringify(cardsArray));
        console.log('✅ Saved cards-in-comparison to localStorage:', cardsArray);

        // Save to Firestore for cross-device sync
        if (window.db && window.doc && window.setDoc) {
            const docRef = window.doc(window.db, 'users', currentUser.uid);
            await window.setDoc(docRef, {
                cardsInComparison: cardsArray,
                updatedAt: new Date().toISOString()
            }, { merge: true });
            console.log('☁️ Synced cards-in-comparison to Firestore:', cardsArray);
        }
    } catch (error) {
        console.error('Error saving cards-in-comparison:', error);
        // Don't throw error - at least localStorage is saved
    }
}

// Setup manage cards modal
function setupManageCardsModal() {
    const manageBtn = document.getElementById('manage-cards-btn');
    const modal = document.getElementById('manage-cards-modal');
    const closeBtn = document.getElementById('close-modal');
    const saveBtn = document.getElementById('save-cards-btn');
    
    // Open modal
    manageBtn.addEventListener('click', () => {
        openManageCardsModal();
    });
    
    // Close modal function
    const closeModal = () => {
        modal.style.display = 'none';
        enableBodyScroll();
    };
    
    closeBtn.addEventListener('click', closeModal);   // × 就是取消：不存直接關
    
    // Close on backdrop click
    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeModal();
    });
    
    // Save cards（2026-11-26 起「儲存」在頂端標題列，有改動才可按）
    const doSaveCards = async () => {
        const checkboxes = document.querySelectorAll('#cards-selection input[type="checkbox"]');
        const newSelection = new Set();

        checkboxes.forEach(checkbox => {
            if (checkbox.checked) {
                newSelection.add(checkbox.value);
            }
        });

        // Validate at least one card is selected
        if (newSelection.size === 0) {
            alert('請至少選擇一張信用卡');
            return;
        }

        // Update and save
        cardsInComparison = newSelection;
        await saveCardsInComparison();

        // Update UI immediately
        populateCardChips();

        // Close modal
        closeModal();
    };
    saveBtn.addEventListener('click', doSaveCards);
    
    // Toggle all cards button
    const toggleAllBtn = document.getElementById('toggle-all-cards');
    toggleAllBtn.addEventListener('click', () => {
        const checkboxes = document.querySelectorAll('#cards-selection input[type="checkbox"]');
        const allChecked = Array.from(checkboxes).every(cb => cb.checked);

        if (allChecked) {
            // Uncheck all
            checkboxes.forEach(checkbox => {
                checkbox.checked = false;
                checkbox.parentElement.classList.remove('selected');
            });
            toggleAllBtn.textContent = '全選';
        } else {
            // Check all
            checkboxes.forEach(checkbox => {
                checkbox.checked = true;
                checkbox.parentElement.classList.add('selected');
            });
            toggleAllBtn.textContent = '全不選';
        }
        updateSelectionDirtyState('cards-selection');
    });

    // "套用我的信用卡" toggle: add all myOwnedCards to current selection,
    // or remove them if all are already selected. Does not affect other cards.
    const applyOwnedBtn = document.getElementById('apply-owned-cards-btn');
    if (applyOwnedBtn) {
        applyOwnedBtn.addEventListener('click', () => {
            if (myOwnedCards.size === 0) return;
            const checkboxes = Array.from(document.querySelectorAll('#cards-selection input[type="checkbox"]'));
            const ownedCheckboxes = checkboxes.filter(cb => myOwnedCards.has(cb.value));
            const allOwnedChecked = ownedCheckboxes.length > 0 && ownedCheckboxes.every(cb => cb.checked);
            ownedCheckboxes.forEach(cb => {
                cb.checked = !allOwnedChecked;
                cb.parentElement.classList.toggle('selected', !allOwnedChecked);
            });
            updateSelectionDirtyState('cards-selection');
        });
    }
}


// ============================================================
// 刪除帳號與全部資料（2026-08-20 新增）
//
// 為什麼存在：隱私權政策第 8.1 節向用戶承諾「不必寄信、不必等回覆」的自助刪除
// 途徑（個資法第 3 條的刪除權）。UI 入口是頭像下拉的「刪除帳號與資料」。
//
// 改這段之前先讀懂三件事：
//  1. 【順序不可調換】重新驗證身分 → 刪雲端資料 → 刪 Auth 帳號 → 清本機。
//     先刪帳號的話，firestore.rules 會立刻擋掉後續刪除（規則要求
//     request.auth.uid 與文件相符），那些資料會變成「沒有任何人刪得掉」的孤兒。
//  2. 【失敗就中止】雲端刪除只要有一筆失敗就拋錯、絕不往下刪帳號。寧可讓用戶
//     原樣重試，也不要留下刪不掉的殘骸。users/{uid} 主文件永遠最後刪。
//  3. 【只能由用戶親自點擊觸發】這是全站唯一允許刪除用戶資料的路徑。不可以放進
//     任何自動流程、錯誤處理或 onAuthStateChanged 分支（同鐵則 9 的精神）。
// ============================================================

const DELETE_CONFIRM_PHRASE = '刪除我的帳號';

function openDeleteAccountModal() {
    const modal = document.getElementById('delete-account-modal');
    if (!modal) return;
    if (!currentUser) { openAuthModal('login'); return; }

    const emailEl = document.getElementById('da-user-email');
    if (emailEl) emailEl.textContent = currentUser.email || currentUser.displayName || '目前登入的帳號';

    // 重新驗證的方式跟登入方式走：密碼帳號要當場輸入密碼，Google 帳號則跳 popup。
    const usesPassword = (currentUser.providerData || []).some(p => p && p.providerId === 'password');
    const pwdGroup = document.getElementById('da-password-group');
    const pwdInput = document.getElementById('da-password');
    const hint = document.getElementById('da-reauth-hint');
    if (pwdGroup) pwdGroup.style.display = usesPassword ? '' : 'none';
    if (pwdInput) pwdInput.value = '';
    if (hint) hint.textContent = usesPassword ? '' : '按下刪除後會跳出 Google 視窗請你重新登入一次，用來確認是本人操作。';

    const confirmInput = document.getElementById('da-confirm-text');
    if (confirmInput) confirmInput.value = '';
    setDeleteAccountStatus('', '');
    updateDeleteAccountButtonState();

    const cancelBtn = document.getElementById('cancel-delete-account-btn');
    if (cancelBtn) cancelBtn.disabled = false;

    modal.style.display = 'flex';
    disableBodyScroll();
}

function closeDeleteAccountModal() {
    const modal = document.getElementById('delete-account-modal');
    if (!modal) return;
    modal.style.display = 'none';
    enableBodyScroll();
    // 密碼不留在 DOM 裡
    const pwdInput = document.getElementById('da-password');
    if (pwdInput) pwdInput.value = '';
}

// 狀態列一律用 textContent（不是 innerHTML）：這裡會顯示 Firebase 回傳的錯誤訊息，
// 是外部字串，走 textContent 就沒有 XSS 面。
function setDeleteAccountStatus(kind, text) {
    const el = document.getElementById('da-status');
    if (!el) return;
    el.className = 'da-status' + (kind ? ' ' + kind : '');
    el.textContent = text || '';
}

// 兩個條件都滿足才解鎖刪除鈕：確認文字逐字相符 ＋（密碼帳號）密碼已填。
function updateDeleteAccountButtonState() {
    const btn = document.getElementById('confirm-delete-account-btn');
    if (!btn) return;
    const confirmInput = document.getElementById('da-confirm-text');
    const phraseOk = !!confirmInput && confirmInput.value.trim() === DELETE_CONFIRM_PHRASE;

    const pwdGroup = document.getElementById('da-password-group');
    const pwdInput = document.getElementById('da-password');
    const needsPwd = !!pwdGroup && pwdGroup.style.display !== 'none';
    const pwdOk = !needsPwd || (!!pwdInput && pwdInput.value.length > 0);

    btn.disabled = !(phraseOk && pwdOk);
}

function setupDeleteAccountModal() {
    const modal = document.getElementById('delete-account-modal');
    if (!modal) return;

    const closeBtn = document.getElementById('close-delete-account-modal');
    const cancelBtn = document.getElementById('cancel-delete-account-btn');
    const confirmBtn = document.getElementById('confirm-delete-account-btn');
    const confirmInput = document.getElementById('da-confirm-text');
    const pwdInput = document.getElementById('da-password');

    if (closeBtn) closeBtn.addEventListener('click', closeDeleteAccountModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closeDeleteAccountModal);
    if (confirmInput) confirmInput.addEventListener('input', updateDeleteAccountButtonState);
    if (pwdInput) pwdInput.addEventListener('input', updateDeleteAccountButtonState);
    if (confirmBtn) confirmBtn.addEventListener('click', deleteAccountAndAllData);

    // #da-form 存在的理由是「讓密碼欄有 <form> 擁有者」（見 index.html 該處註解），
    // 它沒有 action、也沒有 submit 鈕，任何送出都只會讓頁面重載、把 modal 狀態洗掉。
    // 隱含送出理論上被「表單內有兩個輸入欄」擋住，但這裡再擋一次，免得日後有人
    // 增減欄位就靜默退化成重新整理。
    const daForm = document.getElementById('da-form');
    if (daForm) daForm.addEventListener('submit', (e) => e.preventDefault());

    // 點背景關閉（與站內其他 modal 一致）；刪除進行中（取消鈕已 disabled）不讓關。
    modal.addEventListener('click', (e) => {
        if (e.target !== modal) return;
        if (cancelBtn && cancelBtn.disabled) return;
        closeDeleteAccountModal();
    });
}

// 重新驗證身分：Firebase 對 deleteUser() 要求近期登入憑證，同時這也是防止他人
// 在你未登出的裝置上惡意刪除帳號的關卡。驗證失敗一律往外拋，由呼叫端中止流程。
async function reauthenticateForDeletion(user) {
    const providers = (user.providerData || []).map(p => p && p.providerId);

    if (providers.includes('password')) {
        const pwdInput = document.getElementById('da-password');
        const password = (pwdInput && pwdInput.value) || '';
        if (!password) {
            const err = new Error('need-password');
            err.code = 'pmc/need-password';
            throw err;
        }
        if (!window.EmailAuthProvider || !window.reauthenticateWithCredential) {
            const err = new Error('firebase-not-ready');
            err.code = 'pmc/not-ready';
            throw err;
        }
        const credential = window.EmailAuthProvider.credential(user.email, password);
        await window.reauthenticateWithCredential(user, credential);
        return;
    }

    if (providers.includes('google.com')) {
        if (!window.reauthenticateWithPopup || !window.googleProvider) {
            const err = new Error('firebase-not-ready');
            err.code = 'pmc/not-ready';
            throw err;
        }
        await window.reauthenticateWithPopup(user, window.googleProvider);
        return;
    }

    // 未知登入方式：不擋，讓 deleteUser() 自己決定要不要求近期登入
    // （真的需要時會回 auth/requires-recent-login，錯誤訊息會告訴用戶重新登入）。
}

// 刪掉這個 uid 在 Firestore 的所有文件。
//
// 卡片級別（cardSettings）與筆記（userNotes）是「每張卡一份文件」、文件 ID 為
// `<uid>_<cardId>`。firestore.rules 是按文件 ID 比對授權的，沒辦法用 collection
// 查詢列出自己的文件，所以只能拿目前的卡片清單逐一刪。刪一個不存在的文件在
// Firestore 不算錯誤，因此不需要先查存在與否。
//
// 已知限制：如果某張卡已從 cards.data 下架，該卡留下的級別/筆記文件會刪不到。
// 隱私權政策裡留了來信管道，這種殘留由人工清除。
async function deleteAllCloudUserData(uid) {
    const cardIds = ((cardsData && cardsData.cards) || []).map(c => c && c.id).filter(Boolean);

    const refs = [];
    for (const cardId of cardIds) {
        refs.push(window.doc(window.db, 'cardSettings', `${uid}_${cardId}`));
        refs.push(window.doc(window.db, 'userNotes', `${uid}_${cardId}`));
    }

    // 分批送，避免一次開太多連線；任何一批有失敗就整個中止（見本區塊開頭第 2 點）。
    const CHUNK = 20;
    for (let i = 0; i < refs.length; i += CHUNK) {
        const results = await Promise.allSettled(refs.slice(i, i + CHUNK).map(ref => window.deleteDoc(ref)));
        const failed = results.find(r => r.status === 'rejected');
        if (failed) throw failed.reason;
    }

    // 主設定文件最後刪：前面任何一步失敗都已經拋出，帳號不會被刪，用戶可原樣重試。
    await window.deleteDoc(window.doc(window.db, 'users', uid));
}

function describeDeleteAccountError(error) {
    const code = (error && error.code) || '';
    switch (code) {
        case 'pmc/need-password':
            return '請先輸入密碼再按刪除。';
        case 'pmc/not-ready':
            return '功能尚未就緒（Firebase 還沒載入完成），請重新整理頁面後再試。';
        case 'auth/wrong-password':
        case 'auth/invalid-credential':
            return '密碼不正確，請重新輸入。';
        case 'auth/user-mismatch':
            return '你在 Google 視窗選到的是另一個帳號，請選擇目前登入的帳號。';
        case 'auth/popup-closed-by-user':
        case 'auth/cancelled-popup-request':
            return '已取消——身分驗證視窗被關閉，沒有刪除任何資料。';
        case 'auth/popup-blocked':
            return '瀏覽器擋掉了驗證視窗，請允許本站的彈出視窗後再試。';
        case 'auth/too-many-requests':
            return '嘗試次數過多，請稍等幾分鐘後再試。';
        case 'auth/requires-recent-login':
            return '登入憑證已過期，請登出後重新登入，再執行刪除。';
        case 'auth/network-request-failed':
            return '網路連線失敗，沒有刪除任何資料，請確認網路後重試。';
        case 'permission-denied':
            return '權限不足，沒有刪除任何資料。請登出後重新登入再試一次。';
        default:
            return '刪除失敗' + (code ? `（${code}）` : '') + '，沒有刪除完成。請稍後再試，或來信 support@pickmycard.app。';
    }
}

async function deleteAccountAndAllData() {
    const confirmBtn = document.getElementById('confirm-delete-account-btn');
    const cancelBtn = document.getElementById('cancel-delete-account-btn');
    const closeBtn = document.getElementById('close-delete-account-modal');

    const user = (auth && auth.currentUser) || null;
    if (!user) {
        setDeleteAccountStatus('error', '登入狀態已失效，請重新登入後再試。');
        return;
    }
    if (!window.deleteUser || !window.deleteDoc || !window.doc || !window.db) {
        setDeleteAccountStatus('error', '功能尚未就緒（Firebase 還沒載入完成），請重新整理頁面後再試。');
        return;
    }
    // 沒有卡片清單就刪不乾淨級別與筆記（見 deleteAllCloudUserData 的說明），
    // 這種情況下寧可不動手，也不要刪一半留下孤兒文件。
    if (!cardsData || !cardsData.cards || cardsData.cards.length === 0) {
        setDeleteAccountStatus('error', '卡片資料還沒載入完成，請等幾秒後再試（需要卡片清單才能把你的級別與筆記刪乾淨）。');
        return;
    }

    const uid = user.uid;
    if (confirmBtn) confirmBtn.disabled = true;
    if (cancelBtn) cancelBtn.disabled = true;
    if (closeBtn) closeBtn.disabled = true;

    try {
        setDeleteAccountStatus('loading', '正在確認身分…');
        await reauthenticateForDeletion(user);

        setDeleteAccountStatus('loading', '正在刪除雲端資料…');
        await deleteAllCloudUserData(uid);

        setDeleteAccountStatus('loading', '正在刪除帳號…');
        await window.deleteUser(user);

        // 帳號已經不存在，本機鏡像沒有留下的理由——沿用登出那份清單（鐵則 9 的
        // 「用戶親自觸發」條件在這裡同樣成立，而且更強）。
        clearPersonalLocalDataOnSignOut(uid);

        setDeleteAccountStatus('success', '✅ 已刪除你的帳號與全部資料。即將重新整理頁面…');
        setTimeout(() => window.location.reload(), 2000);
    } catch (error) {
        console.error('Delete account failed:', error);
        setDeleteAccountStatus('error', describeDeleteAccountError(error));
        if (cancelBtn) cancelBtn.disabled = false;
        if (closeBtn) closeBtn.disabled = false;
        updateDeleteAccountButtonState();
    }
}
