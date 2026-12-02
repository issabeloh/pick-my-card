/* ==========================================================================
   promos.js — 新戶活動一覽頁的互動邏輯（小而美，無框架，不 fetch cards.data，
   頁面本身就是資料——所有活動內容已由 apps-script/cards-export.gs 的
   generatePromosPageHtml() 靜態生成進 HTML）。

   職責：
   1. 依每檔活動的 data-period-end 即時重算「最後 N 天」徽章（靜態生成的天數會過時）
   2. 隱藏已過期活動（逐檔；整組都過期才藏整張卡）
   3. 活動類型篩選 chips
   4. 活動詳情展開／收合（一張卡一組、組內一次只開一檔）
   5. 卡片特色抽屜（與活動堆疊互斥）＋「查看全部 ›」開內嵌詳情並捲到指定通路回饋
   6. 「立即申辦」點擊送 GA4 button_click 事件；另有 promos_detail_open／promos_feat_open／
      promos_filter／promos_search／promos_trust_open（2026-11-16，一律走 track()）
   7. 活動宣傳圖縮圖點擊 → lightbox 放大原圖（2026-07-15 新增）
   8. 備註／適用通路客戶端量測：scrollHeight 超過 N 行高才收合＋加「展開 ▾」
      toggle。⚠️ 2026-09-17 起詳情預設收合，量測改到「展開之後」才做——
      display:none 時 scrollHeight 恆為 0
   9. 「隱藏我持有的卡片」篩選：唯讀讀取主站 localStorage 的 myOwnedCards_*，
      不寫入/刪除任何 key（2026-07-16 第四輪新增）
  10. 收藏（2026-11-18）：卡名旁愛心＋底部口袋名單＋「看我的收藏」（只看收藏的卡）。
      存在這台裝置的 localStorage（pmcPromoFavorites），清單頁與單卡頁共用
  11. 單卡頁 /promos/<id>（2026-11-18）：沒注入卡片特色就藏那一節、活動部署後才到期就顯示「已結束」

   ⚠️ 排序切換已於 2026-09-17 移除（站長裁定）：清單固定依「最高可拿」倒序。
   ========================================================================== */

(function () {
  'use strict';

  // GA4 事件（2026-11-16）：原本整頁只記「立即申辦」點擊，看不出用戶卡在哪一步。
  // 補上展開詳情、卡片特色、篩選、搜尋（含找不到結果的字）、打開安心說明。
  // 一律走這支：Analytics 沒載到或被擋時安靜跳過，絕不影響頁面操作。
  function track(name, params) {
    try {
      if (window.firebaseAnalytics && typeof window.logEvent === 'function') {
        window.logEvent(window.firebaseAnalytics, name, params || {});
      }
    } catch (err) {
      console.error('❌ promos.js GA4 logEvent failed:', err);
    }
  }

  // 與 apps-script/cards-export.gs 的 pmcTodayISO_() 同一套算法：先轉 UTC 再
  // 固定加 8 小時換算台北時間，不論使用者裝置時區為何都得到一致的「今天」。
  function todayISO() {
    var now = new Date();
    var utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
    var taipei = new Date(utcMs + 8 * 3600000);
    var y = taipei.getUTCFullYear();
    var m = String(taipei.getUTCMonth() + 1).padStart(2, '0');
    var d = String(taipei.getUTCDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  // 容忍 ISO "2026-07-01" 與台式 "2026/7/1"（不一定補零）——data-period-end 屬性
  // 由生成器輸出，理論上一律 ISO，但這裡仍照專案慣例雙格式容忍，不假設只有一種
  // （見 docs/project/data-pipeline.md 第 8 節：日期欄位雙格式陷阱）。
  function parseLocalDate(dateStr) {
    if (!dateStr) return null;
    var s = String(dateStr).trim();
    if (!s) return null;
    var parts;
    if (s.indexOf('-') !== -1) {
      parts = s.split('-').map(Number);
    } else if (s.indexOf('/') !== -1) {
      parts = s.split('/').map(Number);
    } else {
      return null;
    }
    if (parts.length !== 3 || parts.some(function (n) { return isNaN(n); })) return null;
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function daysBetween(fromISO, toDateStr) {
    var from = parseLocalDate(fromISO);
    var to = parseLocalDate(toDateStr);
    if (!from || !to) return null;
    // 兩邊都是「某一天的本地午夜」，相減理論上是整數天；用 round 是為了吸收日光節約造成的 ±1 小時
    // （海外裝置跨過換日光節約的那一天時，ceil 會多算一天）。台灣沒有日光節約，結果不變。
    return Math.round((to - from) / 86400000);
  }

  // 「最後 N 天」徽章：0 天顯示「今天截止」、1-14 天顯示「最後 N 天」，其餘隱藏；
  // 文案與主站搜尋結果一致（js/core-utils.js 的 isEndingSoon / getDaysUntilEnd 語義）。
  // 順便隱藏已過期活動（data-expired 標記，篩選/排序都不會再讓它重新出現）。
  // 「最後 N 天」徽章與過期隱藏：2026-09-17 改版後改成**逐檔活動**判斷——一張卡
  // 可能有 4 檔活動、到期日各不相同（中信 uniopen 就是），掛在卡片上會算錯。
  // 整組活動都過期時，才把整張卡標記成過期（篩選/搜尋都不會再讓它重新出現）。
  function refreshBadgesAndExpiry() {
    var today = todayISO();
    document.querySelectorAll('.promo-card').forEach(function (card) {
      var acts = card.querySelectorAll('.promo-act');
      if (!acts.length) return;
      var aliveCount = 0;
      acts.forEach(function (act) {
        var endIso = act.getAttribute('data-period-end');
        var badge = act.querySelector('.promo-ending-badge');
        if (!endIso) { aliveCount++; if (badge) badge.hidden = true; return; }
        var diff = daysBetween(today, endIso);
        if (diff === null) { aliveCount++; if (badge) badge.hidden = true; return; }
        if (diff < 0) { act.hidden = true; return; }   // 這一檔過期 → 只藏這一檔
        aliveCount++;
        if (!badge) return;
        if (diff === 0) { badge.textContent = '今天截止！'; badge.hidden = false; }
        else if (diff <= 14) { badge.textContent = '最後 ' + diff + ' 天'; badge.hidden = false; }
        else { badge.hidden = true; }
      });
      if (aliveCount === 0) {
        card.hidden = true;
        card.setAttribute('data-expired', '1');
      }
    });
    refreshSectionBadges(today);
    refreshEndingChip();
  }

  // 站長推薦／行李箱專區（2026-09-23）：一格一檔活動，規則同上——過期藏起來、14 天內掛徽章。
  // 整區都過期時連標題一起藏；行李箱剩不到 2 檔就不成比較，也整區藏。
  function refreshSectionBadges(today) {
    [['.pmc-picks', '.pmc-pick', 1], ['.pmc-luggage', '.pmc-lg', 2]].forEach(function (def) {
      var section = document.querySelector(def[0]);
      if (!section) return;
      var alive = 0;
      section.querySelectorAll(def[1]).forEach(function (item) {
        var endIso = item.getAttribute('data-period-end');
        var badge = item.querySelector('.promo-ending-badge');
        var diff = endIso ? daysBetween(today, endIso) : null;
        if (diff !== null && diff < 0) { item.hidden = true; return; }
        alive++;
        if (!badge) return;
        if (diff === 0) { badge.textContent = '今天截止！'; badge.hidden = false; }
        else if (diff !== null && diff <= 14) { badge.textContent = '最後 ' + diff + ' 天'; badge.hidden = false; }
        else { badge.hidden = true; }
      });
      section.hidden = alive < def[2];
      // 標題的「Top N」是生成當下的張數；之後有一檔過期被藏起來，標題要跟著改成實際張數
      // （站長 2026-10-04：寫 Top 5 卻只看到 4 張）。下次匯出時生成器會從未過期的活動重新選滿。
      var title = section.querySelector('#pmc-picks-title');
      if (title) title.textContent = '站長推薦 Top ' + alive;
      // 索引列的對應連結跟著整區顯示／隱藏
      var jump = document.querySelector('.pmc-jump a[data-jump="' + section.id + '"]');
      if (jump) jump.hidden = section.hidden;
    });
    setupPicksDots();
    setupJumpSpy();
  }

  // 分頁列的「目前在哪一區」（站長 2026-09-23：要看得出選取了哪個）。
  // 規則：分頁列底下那條線以上、最後一個已經捲過的區塊就是目前的區塊；還沒捲到第一區時標第一個。
  // 用 scroll 事件（passive）＋ requestAnimationFrame 節流，區塊只有三個，量位置很便宜。
  var jumpSpyBound = false;
  function setupJumpSpy() {
    var nav = document.querySelector('.pmc-jump');
    if (!nav) return;
    var links = Array.prototype.filter.call(nav.querySelectorAll('a'), function (a) { return !a.hidden; });
    var targets = links.map(function (a) { return document.getElementById(a.getAttribute('href').slice(1)); });
    var ticking = false;
    function mark(i) {
      links.forEach(function (a, j) { a.setAttribute('aria-current', j === i ? 'true' : 'false'); });
    }
    function update() {
      ticking = false;
      var line = nav.getBoundingClientRect().bottom + 24;   // 要大於 scroll-margin-top 與分頁列高度的差，點分頁跳過去時才會算到該區
      var current = 0;
      targets.forEach(function (t, i) {
        if (t && t.getBoundingClientRect().top <= line) current = i;
      });
      // 已經捲到底：最後一區（依卡片找）比畫面矮，頂端永遠碰不到分頁列，到底了就標它
      var doc = document.documentElement;
      var last = targets[targets.length - 1];
      if (last && window.innerHeight + window.scrollY >= doc.scrollHeight - 2 &&
          last.getBoundingClientRect().top < window.innerHeight) current = targets.length - 1;
      mark(current);
    }
    update();
    if (jumpSpyBound) return;
    jumpSpyBound = true;
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; requestAnimationFrame(update); }
    }, { passive: true });
    // 點了馬上標起來，不用等捲動動畫結束
    nav.addEventListener('click', function (e) {
      var a = e.target.closest('a');
      if (a) mark(links.indexOf(a));
    });
  }

  // 行李箱專區「活動詳情 ↓」→ 跳到下方清單裡那一檔活動（站長 2026-09-24）。
  // 1. 先清掉所有篩選（類型、搜尋、隱藏持有卡），不然目標卡可能正被藏著；有清掉東西才跳提示
  // 2. 展開那一檔的詳情（附屬列預設收合，只跳到卡片會看不到行李箱那檔的條件）
  // 3. 捲過去（錨點的 scroll-margin 會讓出貼頂分頁列），亮一下底色讓人知道看哪裡
  // 用 pushState 記進瀏覽器紀錄：按瀏覽器／手機的「上一頁」就回到行李箱專區。
  // 回傳清掉了什麼：{ owned: 取消了「隱藏我持有的卡片」, other: 清了類型或搜尋 }
  function clearAllFilters() {
    var r = { owned: false, other: false };
    if (filterState.typeFilter !== 'all') {
      var allChip = document.querySelector('.promo-chip[data-filter="all"]');
      if (allChip) { allChip.click(); r.other = true; }
    }
    var input = document.getElementById('promos-search-input');
    if (input && input.value) {
      input.value = '';
      input.dispatchEvent(new Event('input'));
      r.other = true;
    }
    var owned = document.getElementById('promos-hide-owned-checkbox');
    if (owned && owned.checked) {
      owned.checked = false;
      owned.dispatchEvent(new Event('change'));
      r.owned = true;
    }
    if (filterState.favOnly) {
      setFavOnly(false);
      r.other = true;
    }
    return r;
  }

  var toastEl = null, toastTimer = null;
  function showToast(text) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'pmc-toast';
      toastEl.setAttribute('role', 'status');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-show'); }, 1600);
  }

  // 捲動途中，上方延遲載入（loading="lazy"）的卡圖會陸續載入、把版面往下推，
  // 平滑捲動停下來時目標可能已經偏到分頁列底下。停下後檢查幾次，偏了就直接校正。
  function alignAfterScroll(target) {
    var tries = 0;
    (function check() {
      setTimeout(function () {
        var nav = document.querySelector('.pmc-jump');
        var want = (nav ? nav.getBoundingClientRect().bottom : 0) + 14;
        var off = target.getBoundingClientRect().top - want;
        if (Math.abs(off) > 6) window.scrollBy(0, off);
        if (++tries < 3) check();
      }, tries === 0 ? 650 : 350);
    })();
  }

  // 行李箱專區與站長推薦（2026-10-04 起）共用：兩區的「活動詳情 ↓」都是 .pmc-lg-jump
  function setupLuggageJump() {
    document.addEventListener('click', function (e) {
      var link = e.target.closest('.pmc-lg-jump');
      if (!link) return;
      var cardId = (link.getAttribute('href') || '').slice(1);
      var card = document.getElementById(cardId);
      if (!card) return;                       // 找不到就讓瀏覽器照一般錨點處理
      e.preventDefault();
      // 提示文字（站長 2026-09-24）：取消了持有卡隱藏就明講；只清了類型／搜尋則用通用句
      var cleared = clearAllFilters();
      if (cleared.owned) showToast('已取消隱藏您持有的卡片');
      else if (cleared.other) showToast('已清除篩選');
      var actId = link.getAttribute('data-jump-act') || '';
      var row = actId ? card.querySelector('[aria-controls="' + actId + '-detail"]') : null;
      if (row && row.getAttribute('aria-expanded') !== 'true') row.click();
      // 捲到卡片頂端（卡名那一段，站長 2026-09-24），不是直接跳到活動本體——
      // 先看到是哪張卡，再用粗框閃兩下標出是卡裡的哪一檔
      var act = (row && row.closest('.promo-act')) || card;
      // 主活動：框住整個 .promo-card-main（站長 2026-09-24：框要跟那一區一樣大）；
      // 附屬列：框住那一列本身（它本來就是滿版的一條）
      if (act.classList && act.classList.contains('is-main')) act = act.closest('.promo-card-main') || act;
      if (history.pushState) history.pushState(null, '', '#' + cardId);
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      alignAfterScroll(card);
      act.classList.remove('pmc-flash');
      void act.offsetWidth;                    // 重新觸發動畫
      act.classList.add('pmc-flash');
      setTimeout(function () { act.classList.remove('pmc-flash'); }, 2600);
    });
  }

  // 站長推薦手機橫滑的分頁點（站長 2026-09-23：mockup 有、上線版沒有）。
  // 只有真的能橫滑（內容比容器寬）才顯示；點數＝可見的推薦張數，滑動時更新目前位置，
  // 點某一顆就滑到那一張。視窗寬度改變（轉向）時重算。
  var picksDotsBound = false;
  function setupPicksDots() {
    var row = document.querySelector('.pmc-picks-row');
    var dots = document.querySelector('.pmc-dots');
    if (!row || !dots) return;
    function visibleItems() {
      return Array.prototype.filter.call(row.querySelectorAll('.pmc-pick'), function (el) { return !el.hidden; });
    }
    function render() {
      var items = visibleItems();
      var scrollable = row.scrollWidth > row.clientWidth + 2;
      dots.hidden = !scrollable || items.length < 2;
      if (dots.hidden) return;
      if (dots.children.length !== items.length) {
        dots.innerHTML = '';
        items.forEach(function (item, i) {
          var b = document.createElement('button');
          b.type = 'button';
          b.setAttribute('aria-label', '第 ' + (i + 1) + ' 張推薦');
          b.addEventListener('click', function () {
            row.scrollTo({ left: item.offsetLeft - row.offsetLeft, behavior: 'smooth' });
          });
          dots.appendChild(b);
        });
      }
      update();
    }
    function update() {
      var items = visibleItems();
      var left = row.scrollLeft;
      var current = 0, best = Infinity;
      items.forEach(function (item, i) {
        var d = Math.abs(item.offsetLeft - row.offsetLeft - left);
        if (d < best) { best = d; current = i; }
      });
      // 滑到底時最後一張可能對不齊左緣，直接算最後一張
      if (left + row.clientWidth >= row.scrollWidth - 2) current = items.length - 1;
      Array.prototype.forEach.call(dots.children, function (b, i) {
        b.setAttribute('aria-current', i === current ? 'true' : 'false');
      });
    }
    render();
    if (picksDotsBound) return;
    picksDotsBound = true;
    row.addEventListener('scroll', function () { if (!dots.hidden) update(); }, { passive: true });
    window.addEventListener('resize', render);
  }

  // 「即將結束」篩選（2026-09-20 站長需求）：只要這張卡還有任何一檔活動掛著
  // 「最後 N 天／今天截止！」徽章，就算即將結束。**數量只能在這裡算**——徽章是拿
  // 「今天」逐檔比出來的，靜態生成當下寫死的數字隔天就錯（一次匯出可能掛好幾週）。
  // 生成器只輸出一顆 hidden 的骨架 chip，數字與顯示與否都由這裡決定。
  function refreshEndingChip() {
    var count = 0;
    document.querySelectorAll('.promo-card').forEach(function (card) {
      if (card.getAttribute('data-expired') === '1') { card.removeAttribute('data-has-ending'); return; }
      var has = false;
      card.querySelectorAll('.promo-act').forEach(function (act) {
        if (act.hidden) return;
        var badge = act.querySelector('.promo-ending-badge');
        if (badge && !badge.hidden) has = true;
      });
      if (has) { card.setAttribute('data-has-ending', '1'); count++; }
      else card.removeAttribute('data-has-ending');
    });
    var chip = document.getElementById('promos-chip-ending');
    if (!chip) return;
    var countEl = document.getElementById('promos-chip-ending-count');
    if (countEl) countEl.textContent = String(count);
    chip.hidden = count === 0;
    // 一張都沒有時把 chip 藏起來；若當下正停在這個篩選上，退回「全部」，
    // 否則使用者會看到空清單卻找不到是哪個篩選造成的。
    if (count === 0 && filterState.typeFilter === 'ending') {
      var allChip = document.querySelector('.promo-chip[data-filter="all"]');
      if (allChip) allChip.click();
    }
  }

  // 篩選狀態：類型 chips（typeFilter）與「隱藏我持有的卡片」（hideOwned）疊加
  // 運作，統一由 refreshVisibility() 依兩個條件重算每張卡的 hidden，取代原本
  // 只看類型的 applyFilter()（2026-07-16 第四輪站長回饋新增持有卡篩選）。
  var filterState = { typeFilter: 'all', hideOwned: false, searchQuery: '', favOnly: false };
  var ownedCardIds = null; // 讀到的持有卡 id 清單（Array），沒有持有資料時維持 null

  function setupFilters() {
    var chipsContainer = document.getElementById('promos-filter-chips');
    if (!chipsContainer) return;
    chipsContainer.addEventListener('click', function (e) {
      var btn = e.target.closest('.promo-chip');
      if (!btn || !chipsContainer.contains(btn)) return;
      Array.prototype.forEach.call(chipsContainer.querySelectorAll('.promo-chip'), function (b) {
        b.classList.toggle('is-active', b === btn);
      });
      filterState.typeFilter = btn.getAttribute('data-filter') || 'all';
      refreshVisibility();
      track('promos_filter', { filter: filterState.typeFilter });
    });
  }

  // 卡片名稱＋適用通路搜尋（2026-07-22 起卡名，2026-08-18 加通路）：即時 substring
  // 比對 data-card-name 與該卡的「適用通路」文字，疊加在類型/
  // 持有卡篩選之上（統一由 refreshVisibility 依三個條件重算每張卡的 hidden）。
  // 比對前一律 toLowerCase + trim——卡名多為中文，但 Richart／iLEO／Ubear 等
  // 拉丁字要大小寫不敏感。純前端過濾，不 fetch。清除 ✕ 鈕有輸入才顯示，樣式與
  // 主站 #merchant-input 的清除鈕一致。狀態不記憶——重整回到未搜尋（跟類型/排序
  // toggle 同哲學）。
  function setupSearch() {
    var input = document.getElementById('promos-search-input');
    var clearBtn = document.getElementById('promos-search-clear-btn');
    if (!input) return;
    var trackTimer = null;
    function apply() {
      filterState.searchQuery = input.value.trim().toLowerCase();
      if (clearBtn) clearBtn.hidden = !input.value;
      refreshVisibility();
      // 停手 1.2 秒才記一次，免得每個字都送；results＝0 的字就是「用戶想找但這頁找不到」的清單
      clearTimeout(trackTimer);
      var term = filterState.searchQuery;
      if (!term) return;
      trackTimer = setTimeout(function () {
        if (filterState.searchQuery !== term) return;
        track('promos_search', {
          search_term: term.slice(0, 40),
          results: document.querySelectorAll('.promo-card:not([hidden])').length
        });
      }, 1200);
    }
    input.addEventListener('input', apply);
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        input.value = '';
        input.focus();
        apply();
      });
    }
  }

  // 「適用通路」（bonus_merchants）也要能搜到，例如輸入「line pay」要找出所有
  // 加碼通路含 LINE Pay 的活動。刻意直接讀已經渲染在卡片裡的 .promo-merchants-value
  // ——不請生成器另外多輸出一份 data-bonus-merchants：同一份資料兩個來源遲早分岔，
  // 而且這樣現有的 promos.html 不用重新匯出就生效。
  // 只有回饋加碼型活動會有這個節點（生成器僅在 bonus_merchants 非空時輸出），
  // 正好就是需要被通路搜到的那些；沒有的卡回傳空字串、永遠比不中。
  // 每張卡只讀一次就快取在元素上——每按一個鍵都會重算全部卡片，不快取等於每次
  // 都對整份 DOM 取一次 textContent。
  // 一張卡可能有好幾檔回饋加碼，每檔各自一份 .promo-merchants-value——全部串起來
  // （2026-10-04 前只讀第一檔，第 2 檔以後的通路搜不到）。
  function promoMerchantsText(card) {
    if (card.__pmcMerchantsText === undefined) {
      card.__pmcMerchantsText = Array.prototype.map.call(
        card.querySelectorAll('.promo-merchants-value'),
        function (el) { return (el.textContent || '').toLowerCase(); }).join('\n');
    }
    return card.__pmcMerchantsText;
  }

  // 獎勵與活動摘要也要搜得到（2026-11-16）：用戶記得的常常是「行李箱」「氣炸鍋」
  // 「LINE Points」這種獎品，不是卡名——原本搜這些全部 0 筆。這幾段文字本來就顯示在
  // 卡片上（不在收合的詳情裡），所以命中只需要標色，不必代為展開。同樣讀已渲染的文字、
  // 每張卡快取一次，理由同 promoMerchantsText。
  var REWARD_TEXT_SELECTOR = '.promo-act-reward, .promo-act-summary, .promo-sub-amt, .promo-sub-title';
  function promoRewardText(card) {
    if (card.__pmcRewardText === undefined) {
      card.__pmcRewardText = Array.prototype.map.call(
        card.querySelectorAll(REWARD_TEXT_SELECTOR),
        function (el) { return (el.textContent || '').toLowerCase(); }).join('\n');
    }
    return card.__pmcRewardText;
  }

  // ---- 搜尋命中字詞 highlight（站長 2026-10-04，比照主站卡片詳情頁的搜尋標記）----
  // 標卡名與「適用通路」。適用通路收在活動詳情裡（預設收合），命中了用戶卻看不到，
  // 所以會代為展開命中的那一檔（以及被收成 3 行的通路清單），並記住是搜尋展開的：
  // 換字或清空搜尋時收回；用戶自己點開的不動。全程 DOM API，不碰 innerHTML。
  var searchOpenedRows = [];
  var searchOpenedClamps = [];

  function clearSearchMarks() {
    document.querySelectorAll('mark.promos-search-hl').forEach(function (m) {
      var parent = m.parentNode;
      parent.replaceChild(document.createTextNode(m.textContent), m);
      parent.normalize();   // 合併相鄰文字節點，下一次比對才不會被切斷
    });
  }

  function markSearchTerm(root, term) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var targets = [];
    var node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue && node.nodeValue.toLowerCase().indexOf(term) !== -1) targets.push(node);
    }
    targets.forEach(function (textNode) {
      var text = textNode.nodeValue;
      var lower = text.toLowerCase();
      var frag = document.createDocumentFragment();
      var from = 0;
      var idx = lower.indexOf(term);
      while (idx !== -1) {
        if (idx > from) frag.appendChild(document.createTextNode(text.slice(from, idx)));
        var mark = document.createElement('mark');
        mark.className = 'promos-search-hl';
        mark.textContent = text.slice(idx, idx + term.length);   // 保留原始大小寫
        frag.appendChild(mark);
        from = idx + term.length;
        idx = lower.indexOf(term, from);
      }
      if (from < text.length) frag.appendChild(document.createTextNode(text.slice(from)));
      textNode.parentNode.replaceChild(frag, textNode);
    });
  }

  function syncSearchHighlights(term) {
    clearSearchMarks();
    searchOpenedClamps.forEach(function (btn) {
      if (btn.getAttribute('aria-expanded') === 'true') btn.click();
    });
    searchOpenedClamps = [];
    searchOpenedRows.forEach(function (row) {
      if (row.__pmcSearchOpened && row.getAttribute('aria-expanded') === 'true') row.click();
      row.__pmcSearchOpened = false;
    });
    searchOpenedRows = [];
    if (!term) return;

    document.querySelectorAll('.promo-card:not([hidden])').forEach(function (card) {
      var name = card.querySelector('.promo-card-name');
      if (name) markSearchTerm(name, term);
      // 獎勵與摘要：已過期被藏起來的那幾檔不標
      Array.prototype.forEach.call(card.querySelectorAll(REWARD_TEXT_SELECTOR), function (el) {
        var act = el.closest('.promo-act');
        if (!act || !act.hidden) markSearchTerm(el, term);
      });
      var hits = Array.prototype.filter.call(card.querySelectorAll('.promo-merchants-value'), function (v) {
        var act = v.closest('.promo-act');
        return (!act || !act.hidden) && (v.textContent || '').toLowerCase().indexOf(term) !== -1;
      });
      if (!hits.length) return;
      // 用戶自己已經展開某一檔時不搶（一張卡同時只開一檔）
      if (!card.querySelector('.promo-act-row[aria-expanded="true"]')) {
        var row = hits[0].closest('.promo-act') && hits[0].closest('.promo-act').querySelector('.promo-act-row');
        if (row) {
          row.click();                    // 走 setupActToggle 原本的展開流程（含 3 行收合的量測）
          row.__pmcSearchOpened = true;
          searchOpenedRows.push(row);
        }
      }
      hits.forEach(function (v) {
        markSearchTerm(v, term);
        // 命中處可能在 3 行收合以下：代按「展開」
        var toggle = v.nextElementSibling;
        if (v.classList.contains('is-clamped') && toggle && toggle.classList.contains('promo-notes-toggle')) {
          toggle.click();
          searchOpenedClamps.push(toggle);
        }
      });
    });
  }

  function refreshVisibility() {
    var cards = document.querySelectorAll('.promo-card');
    var anyVisible = false;
    cards.forEach(function (card) {
      if (card.getAttribute('data-expired') === '1') {
        card.hidden = true; // 過期卡永遠不重新顯示
        return;
      }
      var typeMatch;
      if (filterState.typeFilter === 'all') {
        typeMatch = true;
      } else if (filterState.typeFilter === 'ending') {
        // 「即將結束」不是 promo_types 的一種，是由徽章推出來的狀態
        // （data-has-ending 由 refreshEndingChip() 每次重算徽章時寫上）
        typeMatch = card.getAttribute('data-has-ending') === '1';
      } else {
        typeMatch = (card.getAttribute('data-type-buckets') || '').split(' ')
          .indexOf(filterState.typeFilter) !== -1;
      }
      var ownedMatch = true;
      if (filterState.hideOwned && ownedCardIds) {
        var cardId = card.getAttribute('data-card-id') || '';
        ownedMatch = ownedCardIds.indexOf(cardId) === -1;
      }
      var searchMatch = true;
      if (filterState.searchQuery) {
        var cardName = (card.getAttribute('data-card-name') || '').toLowerCase();
        searchMatch = cardName.indexOf(filterState.searchQuery) !== -1 ||
          promoMerchantsText(card).indexOf(filterState.searchQuery) !== -1 ||
          promoRewardText(card).indexOf(filterState.searchQuery) !== -1;
      }
      var favMatch = !filterState.favOnly || favIds.indexOf(card.getAttribute('data-card-id') || '') !== -1;
      var show = typeMatch && ownedMatch && searchMatch && favMatch;
      card.hidden = !show;
      if (show) anyVisible = true;
    });
    var emptyState = document.getElementById('promos-empty-state');
    if (emptyState) emptyState.hidden = anyVisible;
    // 篩選／搜尋任何一個變了，可見的卡就變了——標記與代為展開都跟著重算
    syncSearchHighlights(filterState.searchQuery);
  }

  // 安全解析 localStorage 的 myOwnedCards_*（訪客 key「myOwnedCards_guest」＋
  // 所有登入者本機鏡像「myOwnedCards_<uid>」的聯集）。純讀取、絕不寫入/刪除任何
  // localStorage key（唯讀鐵則，見 CLAUDE.md 鐵則 2 精神／docs/project/
  // storage-and-security.md 第 1 節）；這頁不載入 js/ 模組，沒有共用的
  // readLocalJSON() 可用，因此自己寫一個容錯的小函數：壞資料一律 try/catch
  // 吞掉、回空陣列，絕不讓 JSON.parse 拋錯中斷頁面其餘互動。
  function readOwnedCardIdsSafe() {
    var ids = [];
    var keys = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('myOwnedCards_') === 0) keys.push(k);
      }
    } catch (err) {
      console.error('❌ promos.js 掃描 localStorage keys 失敗:', err);
      return [];
    }
    keys.forEach(function (key) {
      try {
        var raw = localStorage.getItem(key);
        if (!raw) return;
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach(function (id) {
            if (typeof id === 'string' && id) ids.push(id);
          });
        }
      } catch (err) {
        console.error('❌ promos.js 解析 ' + key + ' 失敗:', err);
      }
    });
    // 去重
    var seen = {};
    var result = [];
    ids.forEach(function (id) {
      if (seen[id]) return;
      seen[id] = true;
      result.push(id);
    });
    return result;
  }

  // 「隱藏我持有的卡片」篩選：generatePromosPageHtml() 生成當下不知道訪客/用戶
  // 持有哪些卡，.promos-control-group#promos-owned-filter-group 一律先 hidden，
  // 這裡偵測到有持有資料才拿掉 hidden；完全沒讀到任何持有資料（訪客也沒存過、
  // 也沒有任何 uid 鏡像）時整組維持隱藏，不顯示空的篩選項。狀態不記憶——
  // 重整頁面回到未勾選，跟主站精準搜尋 toggle 同哲學。
  function setupOwnedFilter() {
    var group = document.getElementById('promos-owned-filter-group');
    var checkbox = document.getElementById('promos-hide-owned-checkbox');
    if (!group || !checkbox) return;
    var ids = readOwnedCardIdsSafe();
    if (!ids.length) return;
    ownedCardIds = ids;
    group.hidden = false;
    checkbox.addEventListener('change', function () {
      filterState.hideOwned = checkbox.checked;
      refreshVisibility();
    });
    setupOwnedHelp();
  }

  // 「?」浮出說明（2026-07-16 站長回饋）：點擊浮出、不推開版面；
  // 張數＝用戶在「我的信用卡」勾選的張數（ownedCardIds 已去重），
  // 不是頁面上實際被藏的活動卡數（2026-07-16 站長二次指示）。
  function setupOwnedHelp() {
    var btn = document.getElementById('promos-owned-help-btn');
    var pop = document.getElementById('promos-owned-help-pop');
    var countEl = document.getElementById('promos-owned-help-count');
    if (!btn || !pop || !countEl) return;
    countEl.textContent = String(ownedCardIds.length);
    function close() {
      pop.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    }
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = pop.hidden;
      pop.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.addEventListener('click', function (e) {
      if (!pop.hidden && !pop.contains(e.target) && e.target !== btn) close();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close();
    });
  }

  // 活動詳情展開／收合（2026-09-17 改版）。
  // 一張卡一組、組內可能有多檔活動，每一檔都有自己的詳情（適用通路／達成條件／
  // 活動期間／新戶定義／備註）——同一張卡的多檔活動條件各不相同，所以詳情掛在
  // 「活動」身上而不是「卡片」身上。
  // 同一組內一次只開一個：開另一檔會先把前一檔收起來，避免整組被撐到看不完。
  // 桌機手機一致（不再像舊版那樣桌機強制全展開——那會讓 23 組卡片的頁面長到失控）。
  function closeActsIn(card) {
    card.querySelectorAll('.promo-act-row[aria-expanded="true"]').forEach(function (row) {
      row.setAttribute('aria-expanded', 'false');
      var detail = document.getElementById(row.getAttribute('aria-controls') || '');
      if (detail) detail.hidden = true;
    });
  }

  function setupActToggle() {
    document.addEventListener('click', function (e) {
      // 活動宣傳圖縮圖在 row 內，點它是要看大圖、不是展開詳情（見 setupGiftLightbox）。
      // 附屬列的小獎品圖（.promo-sub-thumb--gift）同理。
      if (e.target.closest('.promo-act-thumb--gift, .promo-sub-thumb--gift')) return;
      // 活動文字裡可點的「一般消費」（setupGeneralSpend）是開清單，不是展開詳情
      if (e.target.closest('.pmc-gs-term')) return;
      var row = e.target.closest('.promo-act-row');
      if (!row) return;
      var card = row.closest('.promo-card');
      if (!card) return;
      // 用戶親手點的列，之後換搜尋字也不要替他收回
      if (e.isTrusted) row.__pmcSearchOpened = false;
      var wasOpen = row.getAttribute('aria-expanded') === 'true';
      closeActsIn(card);
      setFeatOpen(card, false);
      if (wasOpen) return;
      // 狀態一律掛在 row 的 aria-expanded 上（CSS 也是用它選），不另外掛 class
      row.setAttribute('aria-expanded', 'true');
      var detail = document.getElementById(row.getAttribute('aria-controls') || '');
      if (!detail) return;
      detail.hidden = false;
      // ⚠️ 收合時 display:none，scrollHeight 恆為 0——量測一定要等展開之後才做，
      // 否則備註／適用通路會全部被判定成「不需要收合」（2026-09-17 實測踩到）。
      clampWithin(detail);
      // 只記用戶親手點的；搜尋命中、「活動詳情 ↓」跳轉代為展開的不算
      if (e.isTrusted) {
        track('promos_detail_open', {
          card_id: card.getAttribute('data-card-id') || '',
          act_id: (row.getAttribute('aria-controls') || '').replace(/-detail$/, '')
        });
      }
    });
  }

  // 卡片特色（2026-09-17 做成抽屜，2026-09-20 起一律改 modal）。
  // 特色內容由部署時的 tools/build-promos-features.js 注入；
  // 沒跑生成器時容器是空的，這裡直接把按鈕藏起來，頁面其餘部分照常可用。
  // 手機與桌機都走 modal，版面在展開前後完全不動，所以不需要任何狀態 class。
  // 一律用 modal 呈現（2026-09-18 桌機先改，2026-09-20 站長要求手機也跟進）——
  // 特色有 5~7 列＋國內外基準列，就地展開會把整組卡片撐掉一整屏、下面的卡全被推走，
  // 手機上尤其嚴重（一展開就看不到自己原本在看哪張卡）。抽屜容器 .promo-card-feat
  // 保留著當內容來源與退路，但永遠不再展開。
  var featModal = null;
  var featModalBody = null;
  var featModalFoot = null;
  var featModalTitle = null;
  var featModalBtn = null;   // 開啟這個 modal 的「卡片特色」按鈕，關閉時要還原 aria/焦點

  function ensureFeatModal() {
    if (featModal) return;
    featModal = document.createElement('div');
    featModal.className = 'promo-feat-modal';
    featModal.setAttribute('role', 'dialog');
    featModal.setAttribute('aria-modal', 'true');
    featModal.setAttribute('aria-label', '卡片特色');
    featModal.innerHTML =
      '<div class="promo-feat-modal-inner">' +
      '<div class="promo-feat-modal-head">' +
      '<span class="promo-feat-modal-heading">' +
      '<span class="promo-feat-modal-kicker">卡片特色</span>' +
      '<b class="promo-feat-modal-title"></b>' +
      '</span>' +
      '<button type="button" class="promo-feat-modal-close" aria-label="關閉卡片特色">&times;</button>' +
      '</div>' +
      '<div class="promo-feat-modal-body"></div>' +
      '<div class="promo-feat-modal-foot" hidden></div>' +
      '</div>';
    document.body.appendChild(featModal);
    featModalBody = featModal.querySelector('.promo-feat-modal-body');
    featModalFoot = featModal.querySelector('.promo-feat-modal-foot');
    featModalTitle = featModal.querySelector('.promo-feat-modal-title');
    featModal.addEventListener('click', function (e) {
      // 點「查看全部」也要關：它接著會開卡片詳情 overlay（setupCardDetailOverlay 的
      // document 委派會收到同一次點擊），兩層遮罩疊著會看不懂。這時焦點交給 overlay，
      // 不要搶回按鈕。
      if (e.target.closest('.promo-feat-all')) { closeFeatModal(false); return; }
      if (e.target === featModal || e.target.closest('.promo-feat-modal-close')) closeFeatModal(true);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeFeatModal(true);
    });
  }

  function openFeatModal(card, btn) {
    var drawer = card.querySelector('.promo-card-feat');
    if (!drawer || !drawer.innerHTML.trim()) return false;
    ensureFeatModal();
    featModalTitle.textContent = card.getAttribute('data-card-name') || '卡片特色';
    // 內容是部署時由 tools/build-promos-features.js 注入的靜態片段：沒有 id、也沒有
    // 綁在節點上的事件（「查看全部」走 document 委派），所以複製 HTML 就夠，
    // 不必把節點搬進搬出——搬動會讓收合狀態與 DOM 順序變得難以推理。
    featModalBody.innerHTML = drawer.innerHTML;
    // 「看完整回饋與權益」（原「查看卡片詳情」）從內容區搬到 footer 當 CTA（站長 2026-09-21）。
    // 搬的是節點本身，所以 setupCardDetailOverlay 的 document 委派照常收得到點擊。
    var all = featModalBody.querySelector('.promo-feat-all');
    featModalFoot.innerHTML = '';
    featModalFoot.hidden = !all;
    if (all) featModalFoot.appendChild(all);
    // 連結搬走後，抬頭那一列可能只剩被 CSS 藏起來的 <b>（沒有級別標籤時就整列空了），
    // 留著會多出一段空白邊距。⚠️ .promo-feat-head 有 display:flex，author display 會蓋掉
    // [hidden] 的預設值——CSS 另外補了 .promo-feat-head[hidden]{display:none}。
    var head = featModalBody.querySelector('.promo-feat-head');
    if (head && !head.querySelector('.promo-feat-level')) head.hidden = true;
    featModal.classList.add('is-open');
    featModalBtn = btn || null;
    featModal.querySelector('.promo-feat-modal-close').focus();
    return true;
  }

  function closeFeatModal(restoreFocus) {
    if (!featModal || !featModal.classList.contains('is-open')) return;
    featModal.classList.remove('is-open');
    featModalBody.innerHTML = '';
    if (featModalFoot) { featModalFoot.innerHTML = ''; featModalFoot.hidden = true; }
    if (featModalBtn) {
      featModalBtn.setAttribute('aria-expanded', 'false');
      if (restoreFocus) featModalBtn.focus();
      featModalBtn = null;
    }
  }

  // btnOverride：行李箱專區的「卡片特色」鈕不在卡片裡，借用清單那張卡的內容，
  // aria-expanded／焦點要還給被點的那顆，不是清單裡那顆（站長 2026-09-23）。
  function setFeatOpen(card, open, btnOverride) {
    var btn = btnOverride || card.querySelector('.promo-feat-btn');
    var drawer = card.querySelector('.promo-card-feat');
    if (!btn || !drawer) return;
    if (open) {
      if (!openFeatModal(card, btn)) return;
      track('promos_feat_open', { card_id: card.getAttribute('data-card-id') || '' });
    }
    else closeFeatModal(false);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    drawer.hidden = true;              // 抽屜永遠收著，內容一律由 modal 呈現
  }

  // 行李箱專區的按鈕帶 data-feat-card＝卡片 id，對應清單裡同一張卡（內容只注入在那裡）
  function featCardFor(btn) {
    var id = btn.getAttribute('data-feat-card');
    if (!id) return btn.closest('.promo-card');
    var cards = document.querySelectorAll('.promo-card');
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].getAttribute('data-card-id') === id) return cards[i];
    }
    return null;
  }

  function setupFeatToggle() {
    document.querySelectorAll('.promo-feat-btn').forEach(function (btn) {
      var card = featCardFor(btn);
      var drawer = card && card.querySelector('.promo-card-feat');
      if (!drawer || !drawer.innerHTML.trim()) btn.hidden = true;
    });
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('.promo-feat-btn');
      if (!btn) return;
      var card = featCardFor(btn);
      if (!card) return;
      setFeatOpen(card, btn.getAttribute('aria-expanded') !== 'true', btn);
    });
  }

  // 信任列是一個連到 FAQ「安全」分類的連結（另開分頁）；這裡只記「有人點了」。
  function setupTrustTracking() {
    var trust = document.getElementById('trust');
    if (!trust) return;   // 舊版 HTML（Sheets 還沒貼新版生成器）沒有這一塊
    trust.addEventListener('click', function () { track('promos_trust_open', {}); });
  }

  // 「立即申辦」點擊 → GA4 button_click（promos.html 內嵌的精簡版 Firebase
  // Analytics 初始化會設定 window.firebaseAnalytics / window.logEvent；
  // 若載入失敗或被封鎖，安靜跳過，不擋使用者點擊申辦連結）。
  function setupApplyTracking() {
    document.addEventListener('click', function (e) {
      var link = e.target.closest('.promo-apply-btn[data-ga-track]');
      if (!link) return;
      try {
        if (window.firebaseAnalytics && typeof window.logEvent === 'function') {
          window.logEvent(window.firebaseAnalytics, 'button_click', {
            button_type: 'promos_page_apply',
            card_id: link.getAttribute('data-card-id') || '',
            card_name: link.getAttribute('data-card-name') || '',
            surface: 'promos_page',
            // 站長推薦／行李箱專區的按鈕帶 data-ga-section（picks／luggage），清單的按鈕是 list
            section: link.getAttribute('data-ga-section') || 'list'
          });
        }
      } catch (err) {
        console.error('❌ promos.js GA4 logEvent failed:', err);
      }
    });
  }

  // 外部連結防護：只允許 http/https 開頭，語義同 apps-script/cards-export.gs 的
  // pmcSanitizeUrl_（縮圖 src 已在生成器端過濾過，這裡是多一層保險，不假設
  // data-full-src 屬性值一定乾淨）。
  function sanitizeImgUrl(url) {
    if (typeof url !== 'string') return '';
    var trimmed = url.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : '';
  }

  // 活動宣傳圖 lightbox：點縮圖（.promo-act-thumb--gift）開全螢幕深色遮罩置中
  // 看原圖，點遮罩／關閉鈕／Esc 都會關閉。lightbox 元素懶建立（第一次點擊才塞進 DOM）。
  function setupGiftLightbox() {
    var lightbox = null;
    var imgEl = null;
    var lastFocused = null;

    function ensureLightbox() {
      if (lightbox) return;
      lightbox = document.createElement('div');
      lightbox.className = 'promo-lightbox';
      lightbox.setAttribute('role', 'dialog');
      lightbox.setAttribute('aria-modal', 'true');
      lightbox.setAttribute('aria-label', '活動宣傳圖放大檢視');
      lightbox.innerHTML =
        '<button type="button" class="promo-lightbox-close" aria-label="關閉放大圖">&times;</button>' +
        '<img class="promo-lightbox-img" src="" alt="">';
      document.body.appendChild(lightbox);
      imgEl = lightbox.querySelector('.promo-lightbox-img');
      lightbox.addEventListener('click', function (e) {
        if (e.target === lightbox || e.target.closest('.promo-lightbox-close')) {
          closeLightbox();
        }
      });
    }

    function openLightbox(src, alt) {
      var safeSrc = sanitizeImgUrl(src);
      if (!safeSrc) return;
      ensureLightbox();
      imgEl.src = safeSrc;
      imgEl.alt = alt || '';
      lightbox.classList.add('is-open');
      lastFocused = document.activeElement;
      lightbox.querySelector('.promo-lightbox-close').focus();
    }

    function closeLightbox() {
      if (!lightbox || !lightbox.classList.contains('is-open')) return;
      lightbox.classList.remove('is-open');
      imgEl.src = '';
      if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
    }

    // 縮圖在 .promo-act-row（<button>）內部，點它會冒泡成「展開活動詳情」——
    // setupActToggle 開頭已經先排除 .promo-act-thumb--gift，這裡再 stopPropagation
    // 當第二層保險。只有活動宣傳圖（獎品）可放大；退回卡片圖的縮圖不進 lightbox。
    // 附屬列右側的小圖（.promo-sub-thumb--gift，42px）走同一條路。
    document.addEventListener('click', function (e) {
      // 行李箱專區的贈品圖（.pmc-lg-thumb，2026-09-23）也走同一個 lightbox
      var thumb = e.target.closest('.promo-act-thumb--gift, .promo-sub-thumb--gift, .pmc-lg-thumb');
      if (!thumb) return;
      var img = thumb.querySelector('img');
      if (!img) return;
      e.preventDefault();
      e.stopPropagation();
      openLightbox(img.getAttribute('src'), img.getAttribute('alt'));
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' || e.key === 'Esc') closeLightbox();
    });
  }

  // 通用「超過 N 行才收合＋展開 toggle」機制：先讓內容完整渲染，量測
  // scrollHeight 是否超過 N 行高，超過才套 .is-clamped（CSS line-clamp:N）＋
  // 補一個「展開 ▾」toggle 按鈕；N 行內完全不加任何 toggle。呼叫端 CSS 的
  // line-height 要用固定數值（不是 normal），getComputedStyle 才能量到穩定的
  // px 值——見 promos.css .promo-notes-text／.promo-merchants-value。
  // 2026-07-16 第五輪新增「適用通路」3 行收合，跟備註 2 行收合共用同一套邏輯
  // （原本各自一份函數，抽成通用版避免兩份幾乎一樣的程式碼分岔）。
  function setupLineClamp(selector, maxLines, toggleClassName, root) {
    var blocks = (root || document).querySelectorAll(selector);
    blocks.forEach(function (el) {
      var lineHeight = parseFloat(window.getComputedStyle(el).lineHeight);
      if (!lineHeight || isNaN(lineHeight)) return; // 量不到就保留完整顯示，不冒然收合
      var maxHeight = lineHeight * maxLines;
      var fullHeight = el.scrollHeight;
      if (fullHeight <= maxHeight + 1) return; // N 行內，不加 toggle
      el.classList.add('is-clamped');
      var toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = toggleClassName;
      toggle.textContent = '展開 ▾';
      toggle.setAttribute('aria-expanded', 'false');
      // 插在量測目標之後（afterend）：備註量測目標是 <div>，適用通路量測目標是
      // <dl><dd> 內的 <span>（見 apps-script/cards-export.gs 的 clampClass 註解），
      // 兩種情況 afterend 插入點都還是合法的 flow/phrasing content，不會破壞
      // <dl> 只能有 dt/dd 子元素的內容模型。
      el.insertAdjacentElement('afterend', toggle);
      toggle.addEventListener('click', function () {
        var stillClamped = el.classList.toggle('is-clamped');
        var isOpen = !stillClamped;
        toggle.textContent = isOpen ? '收合 ▴' : '展開 ▾';
        toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });
    });
  }

  // 2026-09-17：活動詳情預設收合（display:none），量測必須改成「展開之後才做」，
  // 而且同一個區塊只量一次（用 data-clamped 記號防重複插入 toggle 按鈕）。
  function clampWithin(root) {
    if (!root || root.dataset.clamped === '1') return;
    root.dataset.clamped = '1';
    setupLineClamp('.promo-notes-text', 2, 'promo-notes-toggle', root);
    setupLineClamp('.promo-merchants-value', 3, 'promo-notes-toggle', root);
  }

  // 光影效果試用（TRIAL，站長選定後移除——對應 promos.css 底部試用區塊）：
  // ?shine=once|auto|glow 在 <body> 設 data-shine，讓三種效果可在真機上切換比較。
  function setupShineTrial() {
    var v = new URLSearchParams(location.search).get('shine');
    if (v === 'once' || v === 'auto' || v === 'glow') document.body.dataset.shine = v;
  }

  // ------------------------------------------------------------------
  // 手機漢堡側選單開合（2026-07-16 header 一致化改版）。header 右側原本試過
  // 頭像＋dropdown，站長二輪回饋裁定「副頁頭像做不到主站完整功能，意義不大」，
  // 已退回「返回首頁」鈕（純 <a> 連結，不需要 JS 狀態切換，見 cards-export.gs
  // 的 pmcPageTemplate_）。
  // ------------------------------------------------------------------

  // 手機漢堡側選單開合：比照 js/cards-modals.js 的 setupSidebarDrawer()。
  // promos.js 獨立載入、不共用 js/core-utils.js 的 disableBodyScroll/enableBodyScroll
  // （那組有 refcount 是為了主站多層 modal 疊加），這裡頁面單純，簡化成直接
  // 鎖/解鎖 body 捲動。
  function setupSidebarDrawer() {
    var sidebar = document.getElementById('promos-sidebar');
    var overlay = document.getElementById('promos-sidebar-overlay');
    var toggleBtn = document.getElementById('promos-sidebar-toggle-btn');
    var closeBtn = document.getElementById('promos-sidebar-close-btn');
    if (!sidebar || !overlay || !toggleBtn || !closeBtn) return;

    function openDrawer() {
      sidebar.classList.add('open');
      overlay.classList.add('active');
      document.body.style.overflow = 'hidden';
    }

    function closeDrawer() {
      sidebar.classList.remove('open');
      overlay.classList.remove('active');
      document.body.style.overflow = '';
    }

    toggleBtn.addEventListener('click', openDrawer);
    closeBtn.addEventListener('click', closeDrawer);
    overlay.addEventListener('click', closeDrawer);

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && sidebar.classList.contains('open')) closeDrawer();
    });
  }

  // 回到頂部浮標（2026-07-16 新增；2026-11-30 起桌機也顯示）：比照 js/home-ui.js 的 setupBackToTopButton()
  // ——捲動超過 300px 才顯示，點擊平滑捲回頂部。
  function setupBackToTopButton() {
    var btn = document.getElementById('promos-back-to-top-btn');
    if (!btn) return;

    var toggle = function () {
      var scrolled = (window.pageYOffset || document.documentElement.scrollTop) > 300;
      btn.classList.toggle('is-visible', scrolled);
    };

    var ticking = false;
    window.addEventListener('scroll', function () {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(function () { toggle(); ticking = false; });
    }, { passive: true });

    btn.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    toggle();
  }

  // 卡片詳情內嵌彈窗（2026-07-16，站長核准「方案 A」）：點 ⓘ 不再開新分頁，改在頁內
  // 用一個常駐、只建立一次的 iframe 載入主站 /?start&embed=1，postMessage 換卡讓第二
  // 張以後的卡「秒開」。協定（origin 兩端都檢查，只信 location.origin）：
  //   iframe → 父頁：{type:'pmc-embed-ready'}（初始化完成）、
  //            {type:'pmc-detail-closed'}（modal 被關閉，兩條關閉路徑共用同一個
  //            closeModal，見 js/card-detail.js showCardDetail）
  //   父頁 → iframe：{type:'pmc-open-card', cardId}（開/換卡）
  // 逾時 fallback：首次點擊後 8 秒內沒收到 ready，視為 iframe 內嵌不可行（例如
  // 主站 js/ 模組初始化卡住），放棄攔截、改用原本 <a> 的 href 開新分頁（target="_blank"
  // 已內建在生成的 HTML 裡），並記下「已放棄」——之後的點擊完全不再攔截、直接讓瀏覽器
  // 原生開新分頁，不會每次都空等 8 秒。
  function setupCardDetailOverlay() {
    var READY_TIMEOUT_MS = 8000;
    var overlay = null;
    var iframeEl = null;
    var spinnerEl = null;
    var iframeReady = false;
    var iframeGaveUp = false;
    var readyTimer = null;
    var pendingSection = '';
    var pendingCardId = null; // ready 之前點擊時先記住，ready 到達後補送
    var scrollLocked = false;
    var scrollLockY = 0;

    // 鎖父頁捲動：這裡只管 promos.html 自己這個 document，跟 iframe 內主站自己的
    // body scroll lock（disableBodyScroll/enableBodyScroll，refcount）完全獨立，
    // 兩個 document 互不知道對方存在，不會互相干擾也不用互相通知。
    function lockScroll() {
      if (scrollLocked) return;
      scrollLocked = true;
      scrollLockY = window.scrollY || window.pageYOffset || 0;
      document.body.style.position = 'fixed';
      document.body.style.top = '-' + scrollLockY + 'px';
      document.body.style.left = '0';
      document.body.style.right = '0';
      document.body.style.width = '100%';
    }

    function unlockScroll() {
      if (!scrollLocked) return;
      scrollLocked = false;
      document.body.style.position = '';
      document.body.style.top = '';
      document.body.style.left = '';
      document.body.style.right = '';
      document.body.style.width = '';
      window.scrollTo(0, scrollLockY);
    }

    function ensureOverlay() {
      if (overlay) return;
      overlay = document.createElement('div');
      overlay.className = 'promo-detail-overlay';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-label', '卡片詳情');
      overlay.innerHTML =
        '<div class="promo-detail-overlay-inner">' +
        '<div class="promo-detail-spinner" aria-hidden="true"></div>' +
        '<iframe class="promo-detail-iframe" title="卡片詳情" src="/?start&embed=1"></iframe>' +
        '</div>';
      document.body.appendChild(overlay);
      iframeEl = overlay.querySelector('.promo-detail-iframe');
      spinnerEl = overlay.querySelector('.promo-detail-spinner');
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) hideOverlay();
      });
      readyTimer = window.setTimeout(function () {
        if (iframeReady) return;
        iframeGaveUp = true;
        console.error('❌ promos.js 卡片詳情 iframe 逾時（' + READY_TIMEOUT_MS + 'ms）未就緒，改開新分頁');
        var fallbackCardId = pendingCardId;
        pendingCardId = null;
        hideOverlay();
        if (fallbackCardId) openInNewTab(fallbackCardId);
      }, READY_TIMEOUT_MS);
    }

    function showOverlay() {
      ensureOverlay();
      overlay.classList.add('is-open');
      if (spinnerEl) spinnerEl.hidden = iframeReady;
      lockScroll();
    }

    function hideOverlay() {
      if (!overlay) return;
      overlay.classList.remove('is-open');
      unlockScroll();
    }

    function openInNewTab(cardId) {
      window.open('/?start&card=' + encodeURIComponent(cardId), '_blank', 'noopener,noreferrer');
    }

    function requestCard(cardId, section) {
      if (!iframeEl || !iframeEl.contentWindow) return;
      try {
        iframeEl.contentWindow.postMessage(
          { type: 'pmc-open-card', cardId: cardId, section: section || '' }, location.origin);
      } catch (err) {
        console.error('❌ promos.js postMessage pmc-open-card 失敗:', err);
      }
    }

    window.addEventListener('message', function (event) {
      if (event.origin !== location.origin) return;
      var data = event.data;
      if (!data || !data.type) return;
      if (data.type === 'pmc-embed-ready') {
        iframeReady = true;
        if (readyTimer) {
          window.clearTimeout(readyTimer);
          readyTimer = null;
        }
        if (spinnerEl) spinnerEl.hidden = true;
        if (pendingCardId) {
          requestCard(pendingCardId, pendingSection);
          pendingCardId = null;
          pendingSection = '';
        }
      } else if (data.type === 'pmc-detail-closed') {
        hideOverlay();
      }
    });

    // Esc 在父頁也能關（iframe 內 modal 本身沒有 Esc 監聽，這裡是唯一的鍵盤關閉路徑）。
    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Escape' || e.key === 'Esc') && overlay && overlay.classList.contains('is-open')) {
        hideOverlay();
      }
    });

    // 入口：卡片特色區右上角的「查看全部 ›」（2026-09-17 起取代舊的卡名旁 ⓘ 鈕）。
    // data-section 讓詳情開啟後直接捲到「指定通路回饋」那一段，不用使用者自己找。
    document.addEventListener('click', function (e) {
      var link = e.target.closest('.promo-feat-all');
      if (!link) return;
      var cardId = link.getAttribute('data-card-id');
      if (!cardId || iframeGaveUp) return; // 沒有 id，或已逾時放棄 → 放行原生 <a> 行為
      e.preventDefault();
      showOverlay();
      var section = link.getAttribute('data-section') || '';
      if (iframeReady) {
        requestCard(cardId, section);
      } else {
        pendingCardId = cardId;
        pendingSection = section;
      }
    });
  }

  // ---------- 收藏（2026-11-18，站長同意 mockup F）----------
  // 卡名旁一顆愛心；收藏了任何一張，底部就出現「口袋名單」：卡圖＋「已收藏 N 張」＋「看我的收藏」。
  // 「看我的收藏」＝清單只留收藏的卡，不另做比較表（站長 2026-11-19 從「並排比較」改名：手機上是上下排，不是並排）。
  // 存在這台裝置（localStorage），不登入、不同步——口袋名單上那行小字就是在講這件事。
  // ⚠️ 這頁不載入 js/，沒有 readLocalJSON() 可用：讀寫一律 try/catch，壞資料當成沒收藏
  //    （同 readOwnedCardIdsSafe 的作法；CLAUDE.md 鐵則 2 的精神）。只動自己這一個 key。
  var FAV_KEY = 'pmcPromoFavorites';
  var FAV_MAX = 50;
  var FAV_ID_RE = /^[a-z0-9][a-z0-9-]*$/;
  var favIds = [];
  var favBar = null;
  var isCardPage = false;

  function readFavIds() {
    try {
      var raw = localStorage.getItem(FAV_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      var seen = {};
      return parsed.filter(function (id) {
        if (typeof id !== 'string' || !FAV_ID_RE.test(id) || seen[id]) return false;
        seen[id] = true;
        return true;
      }).slice(0, FAV_MAX);
    } catch (err) {
      console.error('❌ promos.js 讀取收藏失敗:', err);
      return [];
    }
  }
  function writeFavIds() {
    try { localStorage.setItem(FAV_KEY, JSON.stringify(favIds.slice(0, FAV_MAX))); }
    catch (err) { console.error('❌ promos.js 儲存收藏失敗:', err); }
  }

  var HEART_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 20s-7-4.4-7-9.6A4 4 0 0112 8a4 4 0 017 2.4C19 15.6 12 20 12 20z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  function favButton(cardId, cardName) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pmc-fav-btn';
    btn.setAttribute('data-fav-card', cardId);
    btn.setAttribute('data-card-name', cardName || '');
    btn.innerHTML = HEART_SVG;
    return btn;
  }
  function syncFavButtons() {
    document.querySelectorAll('.pmc-fav-btn').forEach(function (btn) {
      var on = favIds.indexOf(btn.getAttribute('data-fav-card')) !== -1;
      var name = btn.getAttribute('data-card-name') || '這張卡';
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.setAttribute('aria-label', (on ? '取消收藏 ' : '收藏 ') + name);
      btn.title = on ? '取消收藏' : '收藏這張卡';
    });
  }

  function ensureFavBar() {
    if (favBar) return favBar;
    favBar = document.createElement('div');
    favBar.className = 'pmc-fav-bar';
    favBar.id = 'pmc-fav-bar';
    favBar.setAttribute('role', 'region');
    favBar.setAttribute('aria-label', '收藏的卡片');
    favBar.hidden = true;
    // 單卡頁沒有清單可篩，按鈕改成連回清單頁並直接進入「看我的收藏」（/promos?fav=1）
    favBar.innerHTML = '<span class="pmc-fav-bar-imgs" aria-hidden="true"></span>' +
      '<span class="pmc-fav-bar-text"><b></b><small></small></span>' +
      (isCardPage
        ? '<a class="pmc-fav-bar-go" href="/promos?fav=1">看我的收藏</a>'
        : '<button type="button" class="pmc-fav-bar-go">看我的收藏</button>');
    document.body.appendChild(favBar);
    var go = favBar.querySelector('.pmc-fav-bar-go');
    go.addEventListener('click', function () {
      track('promos_fav_compare', { count: favIds.length, on: isCardPage ? 1 : (filterState.favOnly ? 0 : 1) });
      if (isCardPage) return;               // 連結照常前往
      setFavOnly(!filterState.favOnly);
      var head = document.getElementById('all-promos');
      if (head) { head.scrollIntoView({ behavior: 'smooth', block: 'start' }); alignAfterScroll(head); }
    });
    return favBar;
  }

  function renderFavBar() {
    var bar = ensureFavBar();
    var n = favIds.length;
    bar.hidden = n === 0;
    document.body.classList.toggle('has-fav-bar', n > 0);
    if (!n) return;
    var imgs = bar.querySelector('.pmc-fav-bar-imgs');
    imgs.innerHTML = '';
    favIds.slice(0, 3).forEach(function (id) {
      var img = document.createElement('img');
      img.src = '/assets/images/cards/' + encodeURIComponent(id) + '.png';
      img.alt = '';
      img.onerror = function () { img.remove(); };
      imgs.appendChild(img);
    });
    var title = bar.querySelector('.pmc-fav-bar-text b');
    var sub = bar.querySelector('.pmc-fav-bar-text small');
    var go = bar.querySelector('.pmc-fav-bar-go');
    if (filterState.favOnly) {
      title.textContent = '只顯示收藏的 ' + n + ' 張';
      sub.textContent = '點愛心可以取消收藏';
      go.textContent = '看全部活動';
      go.setAttribute('aria-pressed', 'true');
    } else {
      title.textContent = '已收藏 ' + n + ' 張';
      sub.textContent = '存在這台裝置，下次來還在';
      go.textContent = '看我的收藏';
      if (!isCardPage) go.setAttribute('aria-pressed', 'false');
    }
  }

  function setFavOnly(on) {
    filterState.favOnly = !!on && favIds.length > 0;
    if (filterState.favOnly) {
      // 進入比較時把其他篩選清掉，收藏的卡才會全部出現（clearAllFilters 會呼叫回來，先設好狀態避免遞迴）
      var keep = filterState.favOnly;
      filterState.favOnly = false;
      clearAllFilters();
      filterState.favOnly = keep;
    }
    // 只看收藏＝整頁只剩收藏的卡（站長 2026-11-22）：頁內索引列、站長推薦、行李箱專區、搜尋列、
    // 篩選列都由 promos.css 的 body.is-fav-only 藏起來；清單標題改成「我的收藏」。
    // 要回去就按口袋名單上的「看全部活動」——頁面上沒有其他出口，所以口袋名單永遠在。
    document.body.classList.toggle('is-fav-only', filterState.favOnly);
    var listTitle = document.querySelector('#all-promos h2');
    if (listTitle) {
      if (!listTitle.hasAttribute('data-default-title')) listTitle.setAttribute('data-default-title', listTitle.textContent);
      listTitle.textContent = filterState.favOnly ? '我的收藏' : listTitle.getAttribute('data-default-title');
    }
    refreshVisibility();
    renderFavBar();
  }

  function toggleFav(cardId, name) {
    var i = favIds.indexOf(cardId);
    var adding = i === -1;
    if (adding) favIds.unshift(cardId); else favIds.splice(i, 1);
    favIds = favIds.slice(0, FAV_MAX);
    writeFavIds();
    syncFavButtons();
    showToast(adding ? '已收藏' : '已取消收藏');
    track('promos_fav', { card_id: cardId, action: adding ? 'add' : 'remove', page: isCardPage ? 'card' : 'list' });
    if (filterState.favOnly && !favIds.length) setFavOnly(false);
    else if (filterState.favOnly) refreshVisibility();
    renderFavBar();
  }

  function setupFavorites() {
    isCardPage = !!document.querySelector('.pmc-cp');
    favIds = readFavIds();
    if (!isCardPage) {
      // 清單頁：每張卡的身分區塊放一顆愛心。單卡頁的活動卡（promo-card--page）沒有身分區塊，愛心在頁首
      var present = {};
      document.querySelectorAll('.promo-card').forEach(function (card) {
        var id = card.getAttribute('data-card-id') || '';
        var slot = card.querySelector('.promo-rail-id');
        if (!FAV_ID_RE.test(id) || !slot) return;
        if (card.getAttribute('data-expired') !== '1') present[id] = true;
        slot.appendChild(favButton(id, card.getAttribute('data-card-name')));
      });
      // 活動下架（卡片不在清單上）的收藏順手清掉：口袋名單只放比得到的卡
      if (Object.keys(present).length) {
        var kept = favIds.filter(function (id) { return present[id]; });
        if (kept.length !== favIds.length) { favIds = kept; writeFavIds(); }
      }
    } else {
      document.querySelectorAll('.pmc-fav-slot').forEach(function (slot) {
        var id = slot.getAttribute('data-card-id') || '';
        if (FAV_ID_RE.test(id)) slot.appendChild(favButton(id, slot.getAttribute('data-card-name')));
      });
    }
    syncFavButtons();
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('.pmc-fav-btn');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      toggleFav(btn.getAttribute('data-fav-card'), btn.getAttribute('data-card-name'));
    });
    renderFavBar();
    // 單卡頁的「看我的收藏」帶 ?fav=1 過來：直接進入只看收藏
    if (!isCardPage && favIds.length) {
      var params = null;
      try { params = new URLSearchParams(location.search); } catch (err) { params = null; }
      if (params && params.get('fav') === '1') setFavOnly(true);
    }
  }

  // ---------- 單卡頁 /promos/<id>（2026-11-18）----------
  // 「查看卡片詳情」→ 卡片特色框框最下方的「看完整回饋與權益 ›」按鈕（站長 2026-11-23 選 mockup A2）。
  // 用意：單卡頁講新戶活動，詳情頁講平常刷卡的回饋與權益——按鈕要讓人看出是「去另一個地方看完整的」。
  // 跟清單頁 modal 同一招：搬**節點本身**（setupCardDetailOverlay 的 document 委派才收得到點擊），
  // 按鈕文字與箭頭由注入器 tools/build-promos-features.js 輸出（清單頁 modal 同一份），這裡只搬位置。
  function moveCardPageDetailLink(feat) {
    var all = feat.querySelector('.promo-feat-all');
    if (!all) return;
    var foot = document.createElement('div');
    foot.className = 'pmc-cp-feat-foot';
    foot.appendChild(all);
    feat.appendChild(foot);
    // 抬頭剩下的 <b> 在單卡頁被 CSS 藏起來；沒有級別標籤時整列空了，藏掉免得多一段空白
    // （.promo-feat-head 是 display:flex，CSS 已補 .promo-feat-head[hidden]{display:none}）
    var head = feat.querySelector('.promo-feat-head');
    if (head && !head.querySelector('.promo-feat-level')) head.hidden = true;
  }

  function setupCardPage() {
    if (!document.querySelector('.pmc-cp')) return;
    // 卡片特色要等部署時注入；沒注入（本機、或注入器沒跑）就整節藏起來，不留空標題
    var featSec = document.getElementById('pmc-cp-feat-sec');
    var feat = featSec && featSec.querySelector('.promo-card-feat');
    if (featSec && (!feat || !feat.innerHTML.trim())) featSec.hidden = true;
    else if (feat) moveCardPageDetailLink(feat);
    // 部署之後活動才到期：refreshBadgesAndExpiry 會把整張卡藏起來，這裡補一句話
    var card = document.querySelector('.pmc-cp .promo-card');
    var ended = document.getElementById('pmc-cp-ended');
    if (card && ended && card.getAttribute('data-expired') === '1') ended.hidden = false;
  }

  // ---------- 一般消費定義（2026-11-30，站長選 E3）----------
  // 很多新戶活動用「一般消費」定門檻，但哪些不算一般消費（超商、儲值、繳稅…）只寫在主站詳情頁。
  // 這裡把活動文字（摘要、附屬列、展開後的詳情）裡的「一般消費」四個字變成可點，
  // 打開那張卡的排除清單：上面「查查看」、下面分類列出。
  // ⚠️ 清單是**卡片層級**（cards.data 的 basicExclusions），不是每檔活動自己的辦法——
  //    所以查不到時只說「清單上沒有」，用中性灰、不用綠色打勾，並提醒以活動辦法為準（站長 2026-11-30）。
  //    不顯示任何「共 N 項」（站長：不重要）。
  // 資料由 tools/build-promos-features.js 部署時注入（#pmc-genspend）；沒注入就什麼都不做。
  // ⚠️ 摘要在 <button class="promo-act-row"> 裡面，裡面的字不能再當按鈕（巢狀互動元素）：
  //    那裡的「一般消費」只吃滑鼠／觸控點擊，鍵盤使用者走展開後詳情裡的同一個詞（有 role=button）。
  var GS_TERM = '一般消費';
  var GS_SKIP = '.promo-act-reward, .promo-act-badges, .pmc-gs-term, .promo-type-badge';
  var GS_COLLAPSE_OVER = 20;   // 一類超過這麼多項才先收起來（歐洲 28～31 國實體消費那種）；上面有查查看，不必全攤開
  var GS_COLLAPSE_SHOW = 12;
  // 分類是依關鍵字自動分的，比對順序就是優先順序（「電子支付儲值金」要先進儲值、「繳納各項監理資費」要先進繳稅）。
  // 對不到的進「其他」。2026-11-30 用當時 30 張卡的清單調過：「其他」最多剩個位數。
  // 新增常見排除項時，先看它落在哪一類合不合理。
  var GS_CATS = [
    { name: '儲值・電子支付', re: /儲值|加值|電子支付|eTag|悠遊|一卡通|icash|電子票證|全支付|歐付寶|TWQR/i },
    { name: '超商・量販', re: /全聯|PX ?Pay|PXGo|便利商店|超商|7-11|7-ELEVEN|全家|萊爾富|小額支付|大潤發|好市多|Costco|家樂福/i },
    { name: '保費', re: /保費|保單|人壽|保險/ },
    { name: '繳稅・規費・罰款', re: /稅|規費|罰|監理|政府|公務機關|公部門|繳費平|養管|i繳費|標號|選號|換照/ },
    { name: '學費・醫療', re: /學費|學雜費|醫療|醫指付|醫院|診所|掛號/ },
    { name: '數位訂閱・App', re: /Apple|iTunes|iCloud|App Store|Game Center|Google|YouTube|Spotify|TikTok|抖音|影音服務/i },
    { name: '水電電信・生活繳費', re: /電費|水費|瓦斯|電力|自來水|電信|有線電視|網路通訊|停車|管理費|公用事業|公共事業|事業單位|國營事業|e-Bill|繳費|繳納|保全/i },
    { name: '投資・匯兌・博弈', re: /基金|證券|投資|匯兌|換匯|匯轉|Wise|Revolut|eToro|MCO|旅行支票|貨幣|Binance|幣安|股票|黃金|賭|籌碼|博奕|博弈/i },
    { name: '銀行費用・借貸', re: /預借現金|提領現金|分批取|代償|利息|延滯息|違約金|年費|手續費|分期|輕鬆分|代收|貸款|替代卡|帳務/ },
    { name: '退款・爭議・異常交易', re: /退貨|退費|退款|爭議|取消交易|非持卡人|遺失|被竊|偽卡|風險性交易|紅利點數抵扣/ },
    { name: '捐款・會費', re: /捐款|公益|慈善|賑災|會費/ },
    { name: '海外實體消費', re: /實體消費|實體商店/ }
  ];

  var gsData = null;
  var gsModal = null;
  var gsCardId = '';
  var gsExpanded = {};
  var gsLastFocus = null;

  function gsEsc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function gsNorm(s) {
    return String(s || '').toLowerCase().replace(/[\s　]+/g, '');
  }

  function readGenSpendData() {
    var el = document.getElementById('pmc-genspend');
    if (!el) return null;
    try {
      var d = JSON.parse(el.textContent || '{}');
      return d && typeof d === 'object' ? d : null;
    } catch (err) {
      console.error('❌ promos.js 一般消費定義資料解析失敗:', err);
      return null;
    }
  }

  function makeGsTerm(cardId, inButton) {
    var s = document.createElement('span');
    s.className = 'pmc-gs-term';
    s.setAttribute('data-gs-card', cardId);
    s.textContent = GS_TERM;
    if (!inButton) {
      s.setAttribute('role', 'button');
      s.setAttribute('aria-haspopup', 'dialog');
      s.tabIndex = 0;
    }
    return s;
  }

  function wrapGsTerms(root, cardId) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var targets = [];
    var node;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue || node.nodeValue.indexOf(GS_TERM) === -1) continue;
      var parent = node.parentElement;
      if (!parent || parent.closest(GS_SKIP)) continue;
      targets.push(node);
    }
    targets.forEach(function (textNode) {
      var inButton = !!textNode.parentElement.closest('button');
      var parts = textNode.nodeValue.split(GS_TERM);
      var frag = document.createDocumentFragment();
      parts.forEach(function (part, i) {
        if (i > 0) frag.appendChild(makeGsTerm(cardId, inButton));
        if (part) frag.appendChild(document.createTextNode(part));
      });
      textNode.parentNode.replaceChild(frag, textNode);
    });
  }

  function gsGroups(items) {
    var groups = GS_CATS.map(function (c) { return { name: c.name, items: [] }; });
    var other = { name: '其他', items: [] };
    items.forEach(function (it) {
      for (var i = 0; i < GS_CATS.length; i++) {
        if (GS_CATS[i].re.test(it)) { groups[i].items.push(it); return; }
      }
      other.items.push(it);
    });
    groups.push(other);
    return groups.filter(function (g) { return g.items.length > 0; });
  }

  function gsHits(items, q) {
    var n = gsNorm(q);
    if (!n) return [];
    return items.filter(function (it) {
      var m = gsNorm(it);
      return m.indexOf(n) !== -1 || (m.length >= 2 && n.indexOf(m) !== -1);
    });
  }

  function ensureGsModal() {
    if (gsModal) return;
    gsModal = document.createElement('div');
    gsModal.className = 'pmc-gs-modal';
    gsModal.setAttribute('role', 'dialog');
    gsModal.setAttribute('aria-modal', 'true');
    gsModal.setAttribute('aria-labelledby', 'pmc-gs-card pmc-gs-title');
    gsModal.innerHTML =
      '<div class="pmc-gs-panel">' +
      '<div class="pmc-gs-head">' +
      // 卡圖＋卡名讓人一眼認出是哪張卡（站長 2026-12-01）。卡名刻意用黑灰、不用藍：
      // 藍色是頁尾「看完整卡片詳情」連結的顏色，會被誤會成可以點
      '<div class="pmc-gs-head-top"><span class="pmc-gs-thumb" hidden><img alt=""></span>' +
      '<div class="pmc-gs-heading"><p class="pmc-gs-card" id="pmc-gs-card"></p>' +
      '<h2 class="pmc-gs-title" id="pmc-gs-title">一般消費排除項目</h2>' +
      '<p class="pmc-gs-sub"></p></div>' +
      '<button type="button" class="pmc-gs-close" aria-label="關閉一般消費定義">&times;</button></div>' +
      '<label class="pmc-gs-search"><span class="pmc-gs-sr">查查看是不是一般消費</span>' +
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5" stroke-linecap="round"/></svg>' +
      '<input type="search" class="pmc-gs-input" placeholder="查查看：輸入店家或項目" autocomplete="off" enterkeyhint="search"></label>' +
      '<div class="pmc-gs-result" role="status" aria-live="polite" hidden></div>' +
      '</div>' +
      '<div class="pmc-gs-body"></div>' +
      '<div class="pmc-gs-foot"><p class="pmc-gs-note"></p>' +
      '<a class="promo-feat-all pmc-gs-detail" href="/">看完整卡片詳情 ›</a></div>' +
      '</div>';
    document.body.appendChild(gsModal);
    var input = gsModal.querySelector('.pmc-gs-input');
    input.addEventListener('input', function () { renderGs(input.value); });
    // 送出（Enter／離開欄位）才記一次，不是每打一個字就記
    input.addEventListener('change', function () {
      var q = input.value.trim();
      if (!q) return;
      track('promos_genspend_search', {
        card_id: gsCardId,
        search_term: q.slice(0, 40),
        excluded: gsHits(gsData[gsCardId] || [], q).length ? 1 : 0
      });
    });
    gsModal.addEventListener('click', function (e) {
      var more = e.target.closest('.pmc-gs-more');
      if (more) {
        gsExpanded[more.getAttribute('data-gs-cat')] = true;
        renderGs(input.value);
        return;
      }
      // 「看完整卡片詳情」：setupCardDetailOverlay 的 document 委派會接手開內嵌詳情，這裡只負責先關掉自己
      if (e.target.closest('.pmc-gs-detail')) { closeGsModal(false); return; }
      if (e.target === gsModal || e.target.closest('.pmc-gs-close')) closeGsModal(true);
    });
  }

  function renderGs(q) {
    var items = (gsData && gsData[gsCardId]) || [];
    var hits = gsHits(items, q);
    var groups = gsGroups(items);
    var hitSet = {};
    hits.forEach(function (h) { hitSet[h] = true; });
    var hasHit = function (g) { return g.items.some(function (it) { return hitSet[it]; }); };
    // 有命中的類別排到最上面，不用往下捲找
    if (hits.length) groups = groups.filter(hasHit).concat(groups.filter(function (g) { return !hasHit(g); }));

    var result = gsModal.querySelector('.pmc-gs-result');
    var trimmed = String(q || '').trim();
    if (!trimmed) {
      result.hidden = true;
      result.innerHTML = '';
    } else if (hits.length) {
      result.hidden = false;
      result.className = 'pmc-gs-result is-out';
      result.innerHTML = '<b>「' + gsEsc(trimmed) + '」不算一般消費</b>' +
        '<small>清單上有：' + gsEsc(hits.slice(0, 5).join('、')) + (hits.length > 5 ? '…' : '') + '</small>';
    } else {
      result.hidden = false;
      result.className = 'pmc-gs-result is-none';
      result.innerHTML = '<b>清單上沒有「' + gsEsc(trimmed) + '」</b>' +
        '<small>通常算一般消費，但個別活動可能另有排除，以活動辦法為準。</small>';
    }

    gsModal.querySelector('.pmc-gs-body').innerHTML = groups.map(function (g) {
      var collapse = g.items.length > GS_COLLAPSE_OVER && !gsExpanded[g.name] && !hasHit(g);
      var shown = collapse ? g.items.slice(0, GS_COLLAPSE_SHOW) : g.items;
      return '<section class="pmc-gs-cat"><h3>' + gsEsc(g.name) + '</h3><div class="pmc-gs-chips">' +
        shown.map(function (it) {
          return '<span class="pmc-gs-chip' + (hitSet[it] ? ' is-hit' : '') + '">' + gsEsc(it) + '</span>';
        }).join('') +
        (collapse ? '<button type="button" class="pmc-gs-more" data-gs-cat="' + gsEsc(g.name) + '">…展開全部</button>' : '') +
        '</div></section>';
    }).join('');
  }

  function openGsModal(cardId, trigger) {
    if (!gsData || !gsData[cardId]) return;
    ensureGsModal();
    gsCardId = cardId;
    gsExpanded = {};
    var card = document.querySelector('.promo-card[data-card-id="' + cardId + '"]');
    var name = (card && card.getAttribute('data-card-name')) || '';
    var cardEl = gsModal.querySelector('.pmc-gs-card');
    cardEl.textContent = name;
    cardEl.hidden = !name;
    // 卡圖：缺圖就整格收起來（跟其他卡圖一樣缺圖自動隱藏）；視窗重複使用，每次開都重設
    var thumb = gsModal.querySelector('.pmc-gs-thumb');
    var thumbImg = thumb.querySelector('img');
    thumb.hidden = true;
    thumbImg.onload = function () { thumb.hidden = false; };
    thumbImg.onerror = function () { thumb.hidden = true; };
    thumbImg.src = '/assets/images/cards/' + encodeURIComponent(cardId) + '.png';
    gsModal.querySelector('.pmc-gs-sub').textContent = '刷以下項目，沒有基本回饋';
    // 文案站長 2026-11-30 定稿
    gsModal.querySelector('.pmc-gs-note').textContent = '列入此清單的項目，仍然有可能被列入信用卡指定回饋通路。';
    var link = gsModal.querySelector('.pmc-gs-detail');
    link.setAttribute('href', '/?start&card=' + encodeURIComponent(cardId));
    link.setAttribute('data-card-id', cardId);
    var input = gsModal.querySelector('.pmc-gs-input');
    input.value = '';
    renderGs('');
    gsModal.querySelector('.pmc-gs-body').scrollTop = 0;
    gsModal.classList.add('is-open');
    gsLastFocus = trigger && trigger.tabIndex >= 0 ? trigger : document.activeElement;
    // 焦點給關閉鈕而不是搜尋框：手機一開就跳鍵盤會把清單整個蓋掉
    gsModal.querySelector('.pmc-gs-close').focus();
    track('promos_genspend_open', { card_id: cardId });
  }

  function closeGsModal(restoreFocus) {
    if (!gsModal || !gsModal.classList.contains('is-open')) return;
    gsModal.classList.remove('is-open');
    if (restoreFocus && gsLastFocus && typeof gsLastFocus.focus === 'function') gsLastFocus.focus();
    gsLastFocus = null;
  }

  function setupGeneralSpend() {
    gsData = readGenSpendData();
    if (!gsData) return;
    document.querySelectorAll('.promo-card[data-card-id]').forEach(function (card) {
      var id = card.getAttribute('data-card-id');
      if (!gsData[id] || !gsData[id].length) return;
      card.querySelectorAll('.promo-act').forEach(function (act) { wrapGsTerms(act, id); });
    });
    document.addEventListener('click', function (e) {
      var term = e.target.closest('.pmc-gs-term');
      if (!term) return;
      e.preventDefault();
      e.stopPropagation();
      openGsModal(term.getAttribute('data-gs-card'), term);
    });
    document.addEventListener('keydown', function (e) {
      var t = e.target;
      if ((e.key === 'Enter' || e.key === ' ') && t && t.classList && t.classList.contains('pmc-gs-term')) {
        e.preventDefault();
        openGsModal(t.getAttribute('data-gs-card'), t);
        return;
      }
      if (e.key === 'Escape' || e.key === 'Esc') closeGsModal(true);
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    setupSidebarDrawer();
    setupBackToTopButton();
    refreshBadgesAndExpiry();
    setupFilters();
    setupSearch();
    setupOwnedFilter();
    setupActToggle();
    setupFeatToggle();
    setupLuggageJump();
    setupApplyTracking();
    setupTrustTracking();
    setupGiftLightbox();
    setupShineTrial();
    setupCardDetailOverlay();
    setupCardPage();
    setupFavorites();
    setupCardIndexTracking();
    setupGeneralSpend();
  });

  // 依卡片找（2026-11-22）：內容由 tools/build-promos-card-index.js 部署時注入，沒注入就沒有這區、這裡什麼都不做。
  // 只記點了哪張卡（看「從卡名進單卡頁」這條路有沒有人走），連結照常前往。
  function setupCardIndexTracking() {
    var box = document.querySelector('.pmc-cardindex');
    if (!box) return;
    box.addEventListener('click', function (e) {
      var a = e.target.closest('a[data-ci-card]');
      if (a) track('promos_card_index', { card_id: a.getAttribute('data-ci-card') });
    });
  }
})();
