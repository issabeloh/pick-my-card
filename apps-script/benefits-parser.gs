/**
 * 權益解析腳本（BENEFITS-AUTOMATION-PLAN.md 第二階段，MVP：新戶活動）
 *
 * 這是備份副本——實際執行的版本貼在「PMC 資料自動化」試算表的 Apps Script 專案裡
 * （擴充功能 → Apps Script → 指令碼檔案「權益解析-新戶-benefits-parser」）。兩邊改動時請記得同步。
 *
 * ⚠️ 架構（2026-07 分檔後）：本腳本住在「PMC 資料自動化」試算表（＝自動化檔），
 *   1-監控清單 / 2-變動通知 / 3-貼上原文 / 4-待審核-* 都在這本；
 *   卡片正式資料（Cards Data）在另一本「PMC 管理系統」試算表（＝資料檔），
 *   本腳本用 openById 跨檔唯讀讀取卡片 ID 清單。
 *   ⚠️ 唯一的跨檔「寫入」是 processInboxRows 的發布（2026-07-31 新增，舊名 publishChangelog）——只 append 到資料檔的
 *      「變動紀錄」新表，Cards Data 等既有卡片資料一格都不碰（規劃書 §3.3／§3.4 已批准
 *      的寫回設計，且比它更安全：寫壞了只影響那張新表，版本紀錄就是復原鍵）。
 *
 * 核心原則（規劃書三鐵則）：
 *   1. AI 只做閱讀理解，輸出被 JSON Schema 鎖死的結構化資料
 *   2. cap 公式、bonus_rate 加 % ——由程式生成，AI 不做算術
 *      （promo_id 編號 2026-08-15 移除：前端從沒讀過它，維護它純粹是白工）
 *   3. 解析結果一律寫進「4-待審核（新戶活動）」工作表，絕不直接碰正式卡片資料表
 *
 * 首次設定（只做一次）：
 *   1. 到 https://aistudio.google.com/apikey 免費申請 Gemini API 金鑰
 *   2. Apps Script → 左側齒輪「專案設定」→ 指令碼屬性 → 新增兩筆（⚠️ 值不要直接寫在程式碼裡）：
 *        GEMINI_API_KEY        = 你的 Gemini 金鑰
 *        CARDS_SPREADSHEET_ID  = 資料檔「PMC 管理系統」試算表的 ID
 *                                （從它網址 /spreadsheets/d/【這一段】/edit 複製）
 *   3. 重新整理試算表，工具列會出現「🤖 權益自動化」選單
 *
 * 使用方式（兩個入口，選單標籤已寫明吃哪個分頁、產出到哪個分頁）：
 *   A. 監控偵測到變動後 → 選單「解析新戶活動：2-變動通知 → 4-待審核」
 *      會處理「2-變動通知」中狀態=待解析 的每一列
 *   B. 手動貼文字：把官網活動文字貼進「3-貼上原文（新戶活動）」分頁 A 欄（卡片提示貼 B 欄、
 *      來源網址貼 C 欄），**一列＝一段原文，可一次貼多列**，選單 →「AI 拆新戶活動：我貼的」（舊名「解析新戶活動：3-貼上原文
 *      → 4-待審核」）——取代原本貼給 GEM 的流程。D 欄「狀態」由程式回填，清空該格可重跑該列
 *
 * 審核流程：
 *   到「4-待審核（新戶活動）」分頁逐列檢查（AI 沒把握的列 needs_review=TRUE、附上它想問的問題），
 *   確認沒問題後，把該列「id 之後的欄位」整段複製貼到正式的新戶活動工作表，
 *   再把「核准」欄改 V。之後做「一鍵套用」時就不用手動複製了。
 */

/************** 設定區 **************/
const PARSER_CONFIG = {
  inboxSheet: '2-變動通知',          // 第一階段監控的產出（讀取來源）
  reviewSheet: '4-待審核（新戶活動）',    // 解析結果（自動建立）
  inputSheet: '3-貼上原文（新戶活動）',            // 手動貼文字用（自動建立）
  cardsSheet: 'Cards Data',          // 用來動態讀取合法的 card_id 清單（在「資料檔」，跨檔讀）
  changelogSheet: '變動紀錄',         // 發布目的地（在「資料檔」，跨檔寫；沒有會自動建）
  changelogMaxChars: 60,             // 「公開摘要」上限：一句話。超過＝站長沒改寫，整列跳過
  notifyEmail: '',                   // 留空 = 寄給你自己
  // 模型備援順序（2026-10-13）：免費額度是**每個模型分開算**的（Flash 系列各 5 RPM／每天 20 次，
  // 3.x Flash Lite 各 15 RPM／每天 500 次）。前面的模型額度用完（429）、名稱不存在或已停用（404）、
  // 伺服器忙（5xx）就自動換下一個。新的 Flash 放前面（比較聰明），Flash Lite 放最後當保底（次數多但較不精準）。
  // 要換順序或模型：「專案設定 → 指令碼屬性」新增 GEMINI_MODELS，填模型 id、逗號分隔，會蓋過這裡（不用改程式）。
  // Gemma 4 不能放：每分鐘 token 上限只有 1.6 萬，我們一次 prompt 就 1～4 萬
  // 2026-10-13 站長查官方停用頁確認：
  //   ・gemini-3-flash 不存在；gemini-3.7-flash／3.5-flash 已不能選，API 會自動轉到 3.8／3.6——放了也只是重複，拿掉
  //   ・gemini-3.1-flash-lite 2027/5/7 停用（官方建議改 3.5-flash-lite），到時從清單拿掉即可
  //   ・2.5 系列只開放給用過的專案（本專案有用過），沒有停用日
  //   新模型在免費層常回 503（太忙），程式會自動換下一個
  models: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  maxTextChars: 30000,               // 送給 AI 的原文長度上限
  maxRowsPerRun: 5,                  // 入口 B 一次最多解析幾列（Apps Script 單次 6 分鐘上限；剩下的再按一次選單接著跑）
  statusCol: 4                       // 入口 B 輸入分頁的「狀態」欄＝D 欄（程式回填「已解析…」／「失敗：…」）
};

/************** 自訂選單 **************/
// 本腳本住在專用的「PMC 資料自動化」試算表，這裡沒有匯出選單，onOpen 不會相衝，可安心自帶。
// （若日後又把它和匯出程式放進同一個專案，改回：刪掉這個 onOpen、由匯出檔的 onOpen 呼叫 buildAutomationMenu_()）
function onOpen() {
  buildAutomationMenu_();
}

// 選單（2026-10-04 站長要求重寫：「每次按選單都要動用大量腦力」）
// 原則：
//   ・標籤寫「你想做什麼」，不寫「來源分頁 → 產出分頁」——產出一律是 4-待審核，寫在使用說明裡就好
//   ・日常用的放第一層、照做事順序排；一個月按不到一次的收進「其他工具」
//   ・AI 拆解的四個按鈕統一句型「AI 拆〈什麼〉：〈從哪來〉」，掃一眼就分得出來
// ⚠️ 只改標籤不改函數名——觸發器、舊筆記都還指著那些函數名。
//    分頁實際名稱在各檔設定區（MONITOR_CONFIG／PARSER_CONFIG／CARD_PARSER_CONFIG）。
function buildAutomationMenu_() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('🤖 權益自動化')
    .addItem('① 檢查監控清單的網頁有沒有改', 'checkWatchlist')            // watchlist-monitor.gs
    .addItem('② 處理變動通知（公開／封存／刪除）', 'processInboxRows')
    .addSeparator()
    .addItem('AI 拆卡片活動：打 V 的＋我貼的', 'parseCardActivities')            // card-benefits-parser.gs
    .addItem('AI 拆新戶活動：變動通知裡的', 'parseInboxNewPromos')
    .addItem('AI 拆新戶活動：我貼的', 'parsePastedText')
    .addItem('AI 拆新卡：我貼的', 'parseNewCard')                                // card-benefits-parser.gs
    .addSeparator()
    .addSubMenu(ui.createMenu('其他工具')
      .addItem('檢查監控清單有沒有填錯', 'checkWatchlistConfig')                // watchlist-monitor.gs，只讀不寫
      .addItem('檢查廣告排除（比對正式表）', 'checkAdExclusionsForAllCards')      // card-benefits-parser.gs
      .addSeparator()
      // 推薦活動月檢（highlights-check.gs，2026-12-02）：寫資料檔 Highlights 的「檢查結果／檢查日期」欄，
      // 活動全部過期的列把 active 改成 FALSE（不刪列、不改其他欄）
      .addItem('推薦活動檢查：立即跑一次', 'checkHighlights')
      .addItem('推薦活動檢查：啟用每月 1 號自動跑', 'installHighlightsMonthlyTrigger')
      .addSeparator()
      // 登錄連結四步（register-link-finder.gs）；3 與下方「一般消費排除 2」是整個自動化檔裡
      // 僅有的兩個會寫入正式 Cards Data 的動作（各自只寫 registerLink_N／basicExclusions 欄，
      // 後者打 V 只寫空白格、打「覆蓋」才換掉已有名單；都會先跳確認視窗）
      .addItem('登錄連結 1：標出要登錄的活動', 'markRegisterSlotsInDraft')
      .addItem('登錄連結 2：找連結', 'fillRegisterLinksFromSnapshots')
      .addItem('登錄連結 3：打 V 的寫回正式 Cards Data', 'applyRegisterLinksToCardsData')
      .addItem('登錄連結 4：檢查死連結', 'checkRegisterLinksAlive')
      .addSeparator()
      // 一般消費排除兩步（basic-exclusions-extractor.gs，2026-09-30）：
      // 1 只寫自動化檔的 5-待審核；2 只寫正式 Cards Data 的 basicExclusions 欄（V＝只寫空白格、覆蓋＝整格換掉）
      // 照做事順序排（2026-11-14）：第一次建名單走 1 → 2；官網改版走（補分析）→ 套用 → 2
      .addItem('一般消費排除 1：AI 從監控快照抽（第一次建名單）', 'extractBasicExclusionsFromSnapshots')
      // 官網改版流程（2026-10-13）：監控把逐項修改寫進 2-變動通知（時間不夠的標 ⏳ 待分析，先補分析）
      // → 站長刪行、在「一般消費排除確認」欄填 V → 套用到待審核 → 2 寫回
      .addItem('一般消費排除（官網改版）：補分析 ⏳ 的列', 'analyzePendingBasicExclusionChanges')
      .addItem('一般消費排除（官網改版）：確認填 V 的套用到待審核', 'applyBasicExclusionChanges')
      // 2 收兩種標記：V＝只寫正式表空白格；覆蓋＝整格換掉（官網改版的「套用」會自動標覆蓋）
      .addItem('一般消費排除 2：V／覆蓋的寫回正式 Cards Data', 'applyBasicExclusionsToCardsData')
      .addSeparator()
      .addItem('測試 AI 模型（看哪些可用）', 'testGeminiModels'))
    .addSeparator()
    .addItem('📖 使用說明', 'openSheetGuide')                                    // sheet-guide.gs
    .addToUi();
}

/************** 入口 A：解析「2-變動通知」中狀態=待解析 的列 **************/
function parseInboxNewPromos() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const inbox = ss.getSheetByName(PARSER_CONFIG.inboxSheet);
  if (!inbox) {
    SpreadsheetApp.getUi().alert('找不到「' + PARSER_CONFIG.inboxSheet + '」——先讓監控跑出結果再來解析');
    return;
  }

  const data = inbox.getDataRange().getValues();
  const headers = data[0].map(function (h) { return String(h).trim(); });
  const cStatus = headers.indexOf('狀態');
  const cCard = headers.indexOf('card_id');
  const cUrl = headers.indexOf('網址');
  const cNew = headers.indexOf('新文字');
  if (cStatus < 0 || cNew < 0) throw new Error('「' + PARSER_CONFIG.inboxSheet + '」缺少「狀態」或「新文字」欄');

  let parsed = 0, promoCount = 0, reviewCount = 0;
  const failures = [];

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][cStatus]).trim() !== '待解析') continue;

    const cardHint = cCard >= 0 ? String(data[i][cCard] || '') : '';
    const url = cUrl >= 0 ? String(data[i][cUrl] || '') : '';
    const text = String(data[i][cNew] || '').slice(0, PARSER_CONFIG.maxTextChars);

    try {
      const promos = extractNewPromos_(text, cardHint);
      writePromosToReview_(promos, PARSER_CONFIG.inboxSheet + ' 列 ' + (i + 1) + (url ? '｜' + url : ''), url);
      promoCount += promos.length;
      reviewCount += promos.filter(function (p) { return p.needs_review; }).length;
      inbox.getRange(i + 1, cStatus + 1).setValue(
        promos.length ? '已解析' : '已解析-無新戶活動');
      parsed++;
    } catch (e) {
      failures.push('列 ' + (i + 1) + '：' + e.message);
    }
  }

  const msg = '處理了「' + PARSER_CONFIG.inboxSheet + '」' + parsed + ' 列，解析出 ' + promoCount + ' 個新戶活動' +
    (reviewCount ? '（其中 ' + reviewCount + ' 個 AI 沒把握，標了 needs_review）' : '') +
    (failures.length ? '\n失敗：\n' + failures.join('\n') : '');
  notifyParseResult_(msg, promoCount);
  SpreadsheetApp.getActiveSpreadsheet().toast(msg.split('\n')[0], '解析完成', 8);
}

/************** 入口 B：解析「3-貼上原文（新戶活動）」分頁貼上的文字 **************/
// ⚠️ 2026-08-20 修正：原本只讀 A2/B2/C2——貼了兩列也只解析第一列，其餘無聲無息被忽略
//    （站長回報；跟 2026-08-05 新卡解析器修掉的是同一個坑，那時沒一起修這支）。
//    現在會掃第 2 列到最後一列，**一列＝一段原文**（A 原文、B 卡片提示選填、C 來源網址選填），
//    D 欄「狀態」記錄結果：
//      「已解析 …」→ 下次執行自動跳過（要重跑就把該格清空）
//      「失敗：…」→ 下次執行會自動重試
//    單次執行最多 PARSER_CONFIG.maxRowsPerRun 列，沒跑完的再按一次選單接著跑。
function parsePastedText() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ui = SpreadsheetApp.getUi();
  let sheet = ss.getSheetByName(PARSER_CONFIG.inputSheet);
  if (!sheet) {
    sheet = ss.insertSheet(PARSER_CONFIG.inputSheet);
    // 表頭只放短欄名（2026-10-04 站長改的）；怎麼填寫在表頭備註（📖 使用說明）。程式照欄位位置讀，欄名改了不影響
    sheet.getRange(1, 1, 1, 4).setValues([['活動原文', 'card_id', '來源網址', '狀態']]);
    sheet.setFrozenRows(1);
    ui.alert('已建立「' + PARSER_CONFIG.inputSheet + '」分頁。把活動文字貼進 A2（多段就一列一段）後再執行一次。');
    return;
  }
  ensurePastedInputStatusHeader_(sheet);

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    ui.alert('「' + PARSER_CONFIG.inputSheet + '」的 A2 是空的——先把活動原文貼進去');
    return;
  }
  const rows = sheet.getRange(2, 1, lastRow - 1, PARSER_CONFIG.statusCol).getValues();

  let doneCount = 0, skipped = 0, remaining = 0, textRows = 0;
  let promoCount = 0, reviewCount = 0;
  const results = [], failures = [];

  for (let i = 0; i < rows.length; i++) {
    const rowNum = i + 2;
    const text = String(rows[i][0] || '').slice(0, PARSER_CONFIG.maxTextChars);
    if (!text.trim()) continue;                       // 空列跳過（中間留白也不會中斷）
    textRows++;

    const status = String(rows[i][PARSER_CONFIG.statusCol - 1] || '').trim();
    if (status.indexOf('已解析') === 0) { skipped++; continue; }   // 已解析過：清空 D 欄才會重跑
    if (doneCount >= PARSER_CONFIG.maxRowsPerRun) { remaining++; continue; }

    const cardHint = String(rows[i][1] || '').trim();
    const link = String(rows[i][2] || '').trim();

    // B 欄 2026-10-04 起只放 card_id（站長定案，原本可填卡名/銀行標記）。打錯字的 id 以前會被
    // buildCardHintLine_ 當成「銀行層級提示」默默吞掉，現在直接擋下來講清楚。
    // 多卡頁仍可填多個 id（逗號分隔），但每一個都要是真的 id。
    if (cardHint) {
      const bad = unknownCardIds_(cardHint);
      if (bad === null) {
        failures.push('列' + rowNum + '：讀不到資料檔的卡片 id，無法檢查 B 欄');
        sheet.getRange(rowNum, PARSER_CONFIG.statusCol).setValue('失敗：讀不到資料檔的卡片 id');
        continue;
      }
      if (bad.length) {
        const m = 'B 欄的 card_id 不存在：' + bad.join('、') + '（打錯字？B 欄留空也可以，AI 會自己判斷）';
        sheet.getRange(rowNum, PARSER_CONFIG.statusCol).setValue('失敗：' + m);
        failures.push('列' + rowNum + '：' + m);
        continue;
      }
    }

    try {
      const promos = extractNewPromos_(text, cardHint);
      writePromosToReview_(promos, '手動貼上 列 ' + rowNum + (link ? '｜' + link : ''), link);
      const flagged = promos.filter(function (p) { return p.needs_review; }).length;
      promoCount += promos.length;
      reviewCount += flagged;

      sheet.getRange(rowNum, PARSER_CONFIG.statusCol).setValue(
        '已解析 ' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'MM/dd HH:mm') +
        '｜' + promos.length + ' 個活動' + (!promos.length && promos.noPromoReason ? '：' + promos.noPromoReason : ''));
      results.push('列' + rowNum + '：解析出 ' + promos.length + ' 個活動' +
        (flagged ? '、其中 ' + flagged + ' 個 AI 沒把握' : '') +
        (promos.length ? '' : '（AI：' + (promos.noPromoReason || '這段沒有新戶活動') + '）'));
      doneCount++;
    } catch (e) {
      sheet.getRange(rowNum, PARSER_CONFIG.statusCol).setValue('失敗：' + e.message);
      failures.push('列' + rowNum + '：' + e.message);
    }
  }

  if (!textRows) {
    ui.alert('「' + PARSER_CONFIG.inputSheet + '」的 A 欄沒有任何文字——先把活動原文貼進 A2');
    return;
  }

  let msg = '這次解析了 ' + doneCount + ' 列（共 ' + textRows + ' 列有文字），' +
    '得到 ' + promoCount + ' 個新戶活動' +
    (reviewCount ? '（其中 ' + reviewCount + ' 個 AI 沒把握，標了 needs_review）' : '') + '\n\n' +
    (results.length ? results.join('\n') + '\n\n' : '');
  if (doneCount && !promoCount) {
    msg += 'AI 判斷這些文字裡沒有新戶活動（若不對，在同列 B 欄填 card_id 再試一次）\n';
  }
  if (skipped) msg += '↷ 跳過 ' + skipped + ' 列：D 欄狀態已是「已解析」。要重跑那幾列，把 D 欄清空再按一次選單。\n';
  if (remaining) msg += '⏳ 還有 ' + remaining + ' 列沒跑（單次上限 ' + PARSER_CONFIG.maxRowsPerRun +
    ' 列，避免 Apps Script 6 分鐘逾時）——再按一次選單就會接著跑。\n';
  if (failures.length) msg += '\n❌ 失敗（D 欄已記錄，下次執行會自動重試）：\n' + failures.join('\n') + '\n';
  if (promoCount) msg += '\n請到「' + PARSER_CONFIG.reviewSheet + '」分頁審核（黃底列＝AI 沒把握）。';

  ss.toast('解析 ' + doneCount + ' 列、' + promoCount + ' 個活動' +
    (remaining ? '，還剩 ' + remaining + ' 列' : ''), '解析完成', 8);
  ui.alert(msg);
}

// 輸入分頁的「狀態」欄表頭（D 欄）。舊分頁只有 A/B/C 三欄表頭，補上這格才看得懂 D 欄在幹嘛
const PASTED_STATUS_HEADER = '狀態（程式回填，清空該格可重跑該列）';

// 舊的輸入分頁沒有 D 欄「狀態」表頭：補上（只寫表頭，資料一格不動）
function ensurePastedInputStatusHeader_(sheet) {
  const cell = sheet.getRange(1, PARSER_CONFIG.statusCol);
  if (!String(cell.getValue() || '').trim()) {
    cell.setValue(PASTED_STATUS_HEADER);
  }
}

/************** 入口 C：處理變動通知（公開／封存／刪除，2026-08-15 改版） **************/
// 一個按鈕跑完一輪。站長在「公開／封存／刪除」欄打字（2026-08-15 前這欄叫「公開」，
// 兩個名字程式都認、舊分頁下次寫入會自動改成新名），程式照著做：
//
//   公開（或 V／✓／核取方塊）→ 發布成卡片詳情頁的「近期異動」，該格改成「已發布」
//   封存                     → 整列搬到「2-封存（變動通知）」，主分頁清掉
//   刪除                     → 真的刪掉（會先跳確認，這是唯一不可逆的動作）
//   空白／其他字             → 不動它
//
// 三種可以混著打，一次按完：程式先發布（只寫格子、不動結構），再一起搬/刪
// （applyInboxRowActions_ 由下往上處理，列號才不會錯位）。
//
// ⚠️ 發布是整條流程唯一的跨檔「寫入」動作，沿用 getCardsSheet_() 那條 openById 接縫，
//    但目標是全新的「變動紀錄」表——不碰 Cards Data 任何一格。寫壞了最壞情況只影響
//    這張新表，且 Google Sheets 版本紀錄就是復原鍵（BENEFITS-AUTOMATION-PLAN.md §3.4）。
// ⚠️ 防重複發布靠把動作欄改成「已發布」：再按一次選單不會重寫同一列。
//
// 舊名 publishChangelog 的轉呼叫已於 2026-11-23 刪除（站長確認觸發條件沒有指向它，選單直接叫 processInboxRows）。
function processInboxRows() {
  const ui = SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const inbox = ss.getSheetByName(PARSER_CONFIG.inboxSheet);
  if (!inbox) {
    ui.alert('處理變動通知', '找不到「' + PARSER_CONFIG.inboxSheet + '」——先讓監控跑出結果再來處理。', ui.ButtonSet.OK);
    return;
  }

  // 舊的 12 欄分頁：自動補上表尾三欄（分頁裡的歷史內容原封不動，不用刪分頁）。
  // 接著一律回填「公開摘要／公開卡片」的空格——補表頭之前寫進來的舊列那兩格是空的，
  // 值卻早就在同一列的 AI摘要／card_id 上，沒理由叫站長一列一列複製。只填空格、
  // 不覆蓋已打的字、已發布的列不碰（backfillInboxPublishCells_，watchlist-monitor.gs）
  ensureInboxPublishColumns_(inbox);
  const backfilled = backfillInboxPublishCells_(inbox);

  const backfillNote = backfilled
    ? '\n\n（順帶回填了 ' + backfilled + ' 格空的「公開摘要／公開卡片」——那是加這三欄之前就存在的舊列，' +
      '值本來就在同一列的 AI摘要／card_id 上。摘要記得改寫成給用戶看的話再打 V。）'
    : '';

  // ⚠️ 刻意不用 getDataRange()：這張表的「舊文字」「新文字」兩欄各上限 4 萬字、
  //    「變動段落」8 千字，整張讀進來單列最壞情況約 88KB。這是只增不減的 log，
  //    幾百列之後每按一次選單就要吞進數十 MB，會愈按愈慢、最終撞上 Apps Script
  //    單次執行 6 分鐘的上限。這裡真正要用的只有四欄，逐欄讀（同 backfillInboxPublishCells_），
  //    讀取量從每列 ~88KB 降到 ~100 bytes，表長到幾千列也不會慢。
  const headers = inbox.getRange(1, 1, 1, Math.max(inbox.getLastColumn(), 1)).getValues()[0]
    .map(function (h) { return String(h).trim(); });
  const cTime = headers.indexOf('日期時間');
  const cSummary = headers.indexOf('公開摘要');
  const cCards = headers.indexOf('公開卡片');
  const cFlag = findInboxActionCol_(headers);   // watchlist-monitor.gs：新舊欄名都認
  if (cSummary < 0 || cCards < 0 || cFlag < 0) {
    ui.alert('處理變動通知',
      '「' + PARSER_CONFIG.inboxSheet + '」還沒有「公開摘要／公開卡片／' + INBOX_ACTION_HEADER + '」三欄，' +
      '而且自動補表頭沒成功（表頭跟程式預期對不上，或那幾欄已經被其他內容佔用）。\n\n' +
      '手動補即可，分頁裡的內容不用刪：在第一列任何三個空欄的表頭，' +
      '填上「公開摘要」「公開卡片」「公開／封存／刪除」（欄位擺哪、順序如何都沒關係，' +
      '程式是照第一列的欄名找欄的——但欄名要一字不差）。',
      ui.ButtonSet.OK);
    return;
  }

  // 以下 i 一律是「資料列序號」（0 = 表頭下的第一列），試算表列號 = i + 2
  const rowCount = Math.max(inbox.getLastRow() - 1, 0);
  const readCol = function (idx) {
    return (idx < 0 || rowCount === 0) ? [] : inbox.getRange(2, idx + 1, rowCount, 1).getValues();
  };
  const colTime = readCol(cTime);
  const colSummary = readCol(cSummary);
  const colCards = readCol(cCards);
  const colFlag = readCol(cFlag);
  const cell = function (col, i) { return col.length ? col[i][0] : ''; };

  // 先分類動作欄打了什麼：三種動作各自收一份，沒人打字就早退（省一次跨檔 openById）
  const marked = [];        // 要發布的（資料列序號 i）
  const archiveRows = [];   // 要封存的（試算表列號）
  const deleteRows = [];    // 要刪除的（試算表列號）
  for (let i = 0; i < rowCount; i++) {
    const v = cell(colFlag, i);
    if (isPublishMark_(v)) marked.push(i);
    else if (isArchiveMark_(v)) archiveRows.push(i + 2);        // watchlist-monitor.gs
    else if (isDeleteMark_(v)) deleteRows.push(i + 2);          // watchlist-monitor.gs
  }
  if (!marked.length && !archiveRows.length && !deleteRows.length) {
    ui.alert('處理變動通知',
      '「' + INBOX_ACTION_HEADER + '」欄沒有任何指示，所以沒東西可做。\n\n' +
      '在該列的「' + INBOX_ACTION_HEADER + '」欄打字，再按一次這個選單：\n\n' +
      '・公開（或 V／✓／打勾）→ 發布成詳情頁的「近期異動」\n' +
      '・封存 → 整列搬到「' + INBOX_ARCHIVE_SHEET + '」，主分頁清掉\n' +
      '・刪除 → 真的刪掉（會再問你一次）\n\n' +
      '三種可以混著打，一次按完。已發布過的列會顯示「已發布」。' +
      backfillNote,
      ui.ButtonSet.OK);
    return;
  }

  let idSet = null;
  if (marked.length) {
    try {
      idSet = {};
      getCardIds_().forEach(function (id) { idSet[id] = true; });
    } catch (e) {
      // 只有「發布」需要驗卡片 id；封存/刪除不該被資料檔連不上拖累，所以只放棄發布那段
      ui.alert('處理變動通知',
        '讀不到資料檔的卡片 id，無法驗證「公開卡片」，本次**不發布**任何列：\n' + e.message +
        (archiveRows.length || deleteRows.length ? '\n\n（封存／刪除不受影響，繼續執行。）' : ''),
        ui.ButtonSet.OK);
      marked.length = 0;
    }
  }

  const rows = [];          // 要寫進「變動紀錄」的列（一張卡一列）
  const publishedRows = []; // 對應的「2-變動通知」列號，寫入成功後改「已發布」
  const skipped = [];       // 驗證沒過的列，原因原樣列給站長看

  marked.forEach(function (i) {
    const rowNo = i + 2;   // +1 表頭、+1 試算表列號從 1 起算
    const summary = String(cell(colSummary, i) || '').trim();
    const ids = splitList_(cell(colCards, i));   // watchlist-monitor.gs，半形/全形逗號、頓號都吃
    const problems = [];

    if (!summary) {
      problems.push('「公開摘要」是空的');
    } else if (summary.length > PARSER_CONFIG.changelogMaxChars) {
      problems.push('「公開摘要」' + summary.length + ' 字，超過 ' +
        PARSER_CONFIG.changelogMaxChars + ' 字上限（要改寫成給用戶看的一句話）');
    }
    if (!ids.length) {
      problems.push('「公開卡片」是空的');
    } else {
      const unknown = ids.filter(function (id) { return !idSet[id]; });
      if (unknown.length) problems.push('「公開卡片」有 Cards Data 裡不存在的 id：' + unknown.join('、'));
    }

    if (problems.length) {
      skipped.push('・列 ' + rowNo + '：' + problems.join('；'));
      return;
    }

    const date = toChangelogDate_(cell(colTime, i));
    ids.forEach(function (id) { rows.push([id, date, summary, true]); });
    publishedRows.push(rowNo);
  });

  let written = 0;
  let publishAborted = '';
  if (rows.length) {
    let sheet = null;
    try {
      sheet = getChangelogSheet_();
    } catch (e) {
      // 開不了資料檔就只放棄發布——封存/刪除是本檔內的事，不該被連累
      publishAborted = '開不了資料檔的「' + PARSER_CONFIG.changelogSheet + '」表，本次沒有發布任何列：\n' + e.message;
      publishedRows.length = 0;
    }
    if (sheet) {
      // 一次寫完再回頭標記：中途失敗時「2-變動通知」那格還是 V，重按一次即可（不會半套）
      sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, 4).setValues(rows);
      SpreadsheetApp.flush();
      written = rows.length;
      publishedRows.forEach(function (rowNo) {
        inbox.getRange(rowNo, cFlag + 1).setValue('已發布');
      });
    }
  }

  // ② 剛發布完的列：問一次要不要順手收走，免得為了同幾列再跑一趟「打封存→按選單」
  if (publishedRows.length) {
    const alsoArchive = ui.alert('處理變動通知',
      '已發布 ' + publishedRows.length + ' 列。要順便把這幾列封存嗎？\n\n' +
      '（整列搬到「' + INBOX_ARCHIVE_SHEET + '」，主分頁就清乾淨了；' +
      '選「否」就留在原地標「已發布」，之後想收再打「封存」。）',
      ui.ButtonSet.YES_NO);
    if (alsoArchive === ui.Button.YES) {
      publishedRows.forEach(function (rowNo) {
        if (archiveRows.indexOf(rowNo) < 0) archiveRows.push(rowNo);
      });
    }
  }

  // ③ 刪除是唯一不可逆的動作，一定要當面問清楚——順手把前幾列的摘要列出來讓他認人
  let deleteCancelled = false;
  if (deleteRows.length) {
    const preview = deleteRows.slice(0, 5).map(function (rowNo) {
      const s = String(cell(colSummary, rowNo - 2) || '').trim();
      return '・列 ' + rowNo + '：' + (s ? s.slice(0, 40) : '（沒有公開摘要）');
    }).join('\n');
    const okDelete = ui.alert('處理變動通知 — 確認刪除',
      '要**永久刪除** ' + deleteRows.length + ' 列嗎？這個動作不可逆。\n\n' +
      preview + (deleteRows.length > 5 ? '\n…等共 ' + deleteRows.length + ' 列' : '') +
      '\n\n只是想清版面的話，選「否」再把那幾格改成「封存」——內容會留在「' +
      INBOX_ARCHIVE_SHEET + '」。\n' +
      '（真的刪錯了，Google Sheets 的「檔案 → 版本記錄」還能還原。）',
      ui.ButtonSet.YES_NO);
    if (okDelete !== ui.Button.YES) { deleteRows.length = 0; deleteCancelled = true; }
  }

  // ④ 搬與刪一起做：由下往上，列號才不會錯位（applyInboxRowActions_，watchlist-monitor.gs）
  const moved = applyInboxRowActions_(ss, inbox, headers, archiveRows, deleteRows);

  const lines = [];
  if (publishAborted) lines.push('⚠ ' + publishAborted);
  if (written) lines.push('✅ 發布 ' + written + ' 筆變動紀錄（來自 ' + publishedRows.length + ' 列）');
  if (skipped.length) lines.push('⚠ 驗證沒過、沒發布的 ' + skipped.length + ' 列（改好再按一次即可）：\n' + skipped.join('\n'));
  if (moved.archived) lines.push('📦 封存 ' + moved.archived + ' 列到「' + INBOX_ARCHIVE_SHEET + '」');
  if (moved.deleted) lines.push('🗑 刪除 ' + moved.deleted + ' 列');
  if (deleteCancelled) lines.push('（刪除已取消，那幾列原封不動）');
  if (moved.remaining) lines.push('ℹ 還有 ' + moved.remaining + ' 列沒處理完（一次的量有上限，避免執行超時）——再按一次選單即可');
  if (written) lines.push('下次在資料檔按「📥 匯出 JSON」，發布的內容才會出現在網站上。');
  if (!lines.length) lines.push('這次沒有任何列符合處理條件。');

  ui.alert('處理變動通知', lines.join('\n\n') + backfillNote, ui.ButtonSet.OK);
}

// 動作欄算不算「要公開」：公開 / V / v / 全形Ｖ / 勾號 / 核取方塊的 true 都吃；「已發布」不算。
// ⚠️「公開」這個詞是 2026-08-15 欄位改名時補上的——欄名叫「公開／封存／刪除」，
//    站長當然會直接打「公開」，只認 V 的話會整批沒反應（另外兩個動作本來就認中文字）。
function isPublishMark_(value) {
  if (value === true) return true;
  const s = String(value == null ? '' : value).trim().toUpperCase().replace(/Ｖ/g, 'V');
  return s === '公開' || s === 'V' || s === '✓' || s === '✔';
}

// 「2-變動通知」的「日期時間」→ 變動紀錄的 date（yyyy-MM-dd 台北時區）。
// 為什麼要正規化：Date 儲存格直接搬過去，匯出時容易變成 UTC 字串差一天（2026-07-12 教訓）。
// 解析不出來就退回今天——寧可日期近似，也不要寫進一列排序會亂掉的壞資料。
function toChangelogDate_(value) {
  const d = value instanceof Date ? value : new Date(value);
  const usable = d && !isNaN(d.getTime()) ? d : new Date();
  return Utilities.formatDate(usable, 'Asia/Taipei', 'yyyy-MM-dd');
}

// 跨檔開啟資料檔的「變動紀錄」表（沒有就自動建，站長不用先手動開表）
function getChangelogSheet_() {
  const cardsSheet = getCardsSheet_();          // 沿用同一條 openById 接縫與錯誤訊息
  const ss = cardsSheet.getParent();
  let sheet = ss.getSheetByName(PARSER_CONFIG.changelogSheet);
  if (!sheet) sheet = ss.insertSheet(PARSER_CONFIG.changelogSheet);
  if (sheet.getLastRow() === 0) {   // 新建的、或站長先開了張空表：補表頭，否則匯出讀不到 id 欄
    sheet.appendRow(['id', 'date', 'summary', 'active']);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// 回傳 B 欄裡「不是正式 card_id」的那些；讀不到資料檔時回 null（呼叫端決定怎麼處理）
function unknownCardIds_(raw) {
  let ids;
  try { ids = getCardIds_(); } catch (e) { return null; }
  return String(raw).split(/[,，、]/)
    .map(function (x) { return x.trim(); })
    .filter(function (x) { return x && ids.indexOf(x) < 0; });
}

/************** 卡片提示：單卡／多卡／打錯字，要給 AI 三種不同指示 **************/
// cardHint 來自「2-變動通知」的 card_id 欄（監控寫的）或手動貼上分頁的 B2，可能是：
//   ① 單一正式卡片 ID（單卡權益頁）        → 直接說「這段文字屬於這張卡」
//   ② 逗號分隔的多個正式 ID（多卡頁的 cards 欄）→ 說「這頁涵蓋這幾張，請逐則判斷」並列出來
//   ③ 不是正式 ID（站長手滑打錯、或舊表格還留著 febank-basic 這種頁級標籤）
//      → 安全網：用連字號前綴推整行卡片當候選，並要求逐則判斷、判不出來就 needs_review
// ②③ 都不能說「這段文字屬於 X」——AI 在 enum 裡找不到 X 只能硬猜一張，會把整頁活動全掛同一張卡。
function buildCardHintLine_(cardHint, cardIds) {
  const hint = String(cardHint || '').trim();
  if (!hint) return '';

  const ids = cardIds || [];
  const parts = hint.split(/[,，、]/)
    .map(function (s) { return s.trim(); })
    .filter(function (s) { return s; });
  const known = parts.filter(function (p) { return ids.indexOf(p) >= 0; });

  // ① 單一正式 ID
  if (parts.length === 1 && known.length === 1) {
    return '\n卡片提示：這段文字很可能屬於「' + known[0] + '」。';
  }

  // ② 多個正式 ID：這頁涵蓋這幾張卡
  if (parts.length > 1 && known.length === parts.length) {
    return '\n卡片提示：這一頁涵蓋以下 ' + known.length + ' 張卡：' + known.join('、') + '，' +
      '請依每個活動的內文各自判斷屬於哪一張（card_id 只從這幾張裡選），不要全部歸給同一張；' +
      '判斷不出來就 needs_review 填 true 並在 review_question 寫明。';
  }

  // ③ 有 hint 但不是正式 ID：用連字號前綴推同一行的卡片當候選（安全網）
  const candidates = [];
  const push = function (id) { if (candidates.indexOf(id) === -1) candidates.push(id); };
  parts.forEach(function (p) {
    const prefix = p.split('-')[0];
    ids.forEach(function (id) { if (id.split('-')[0] === prefix) push(id); });
  });
  known.forEach(push);
  return '\n卡片提示：這是銀行層級的頁面（來源標記「' + hint + '」，不是卡片 ID），' +
    '同一頁可能涵蓋多張卡：請依每個活動的內文各自判斷屬於哪張卡，不要全部歸給同一張；' +
    '判斷不出來就 needs_review 填 true 並在 review_question 寫明。' +
    (candidates.length ? '該行可選的卡片 ID：' + candidates.join('、') + '。' : '');
}

/************** 核心：呼叫 Gemini，回傳結構化的活動陣列 **************/
function extractNewPromos_(rawText, cardHint) {
  const cardIds = getCardIds_();

  const systemPrompt = [
    '你是台灣信用卡「新戶活動」的資料分析師。從我提供的官網文字中，找出所有與新戶/核卡相關的活動，輸出結構化 JSON。',
    '',
    '【總則】',
    'A. 只提取文字中明確寫出的資訊，絕不自行假設或腦補；找不到的欄位一律省略。',
    'B. 每個「獨立活動」（不同條件、不同期限）輸出一個物件；同一活動包含多種回饋類型時，放在同一物件的 promo_types 陣列。',
    'C. 所有文字欄位（summary、condition、notes、definition…）一律不要以句號結尾。',
    'D. 「贈品／禮品／好禮」等字樣，在我們的欄位一律稱「首刷禮」（promo_types 用「首刷禮」）；但 gift_content 照官網寫贈品的實際品名即可。',
    '',
    '【各欄位規則】',
    '1. promo_types 只能選：首刷禮（實體或虛擬禮品，如行李箱、商品卡）、回饋加碼（特定消費有額外百分比回饋）、定額點數（固定金額的點數或刷卡金）。',
    '2. new_customer_definition：官網對「新戶」的定義，照實摘錄成一句話；未明確說明則省略。',
    '3. promo_condition：把「持卡人為了拿到獎勵必須完成的任務」逐項拆解。若有兩項以上，用①②③④⑤依序編號、每項簡要說明（約25字內）；只有一項時直接寫一句、不必編號。這些任務不要再重複寫進 notes。',
    '3a. promo_condition 寫法要「精簡、把修飾語放進名詞」：把官網「新增N筆一般消費且每筆金額均滿NT$X(含)以上」濃縮成「新增N筆NT$X元(含)以上的一般消費」；不要保留「且每筆金額均滿」這種贅字。同理其他任務也用最短、資訊不漏的講法。',
    '4. new_customer_summary：一句話帶出「核卡後X天內＋（可選）最關鍵門檻＋獎勵」，詳細條件已在 promo_condition，summary 只挑最關鍵的門檻（如單筆滿多少、累積滿多少）點出即可，不要把每個條件都塞進來。結尾不加句號。',
    '4a. 原文出現「Money 101專屬連結」「Money101專屬」「M101獨家」這類字樣時：m101_exclusive 填 true，且 new_customer_summary 的最前面加上「【大師加碼】」。若該活動必須透過該連結申辦才享有，summary 用「透過本站連結申辦」的講法。範例：「【大師加碼】核卡後30天內，符合條件即享刷卡金200元」、「【大師加碼】透過本站連結申辦並刷滿NT$3,000元，享首刷禮3選1」。沒有這類字樣則 m101_exclusive 填 false、summary 不加前綴。',
    '5. 日期格式 YYYY/M/D；官網寫「即日起」則 period_start 省略。',
    '6. gift_content：僅 promo_types 含首刷禮時填，寫官網的實際品名（如「TRAVEL FOX 25吋上掀式行李箱」）。',
    '7. bonus_rate_percent、bonus_cap_amount、voucher_amount 只填官網寫的原始數字（如 7、200、500），不做任何計算或換算。',
    '8. notes 放「非任務」的重要限制，依序涵蓋：回饋結構拆解（官網標榜「最高X%」時列出所有組成）、核卡期限、不可與其他活動並行、消費排除條款（哪些交易不算一般消費）、發放規則與名額限制；不同類別之間用全形分號「；」分隔。已寫進 promo_condition 的任務不要重複。',
    '8a. notes「不要」收錄這類通用罰則／免責樣板（幾乎每張卡都一樣、對用戶無資訊量）：未完成任務即喪失資格、取消交易/退貨致不符資格、卡片非有效狀態、延滯繳款、違反約定條款、於贈禮前取消自動扣繳將喪失資格、銀行保留修改/終止活動權利等。這些一律略過，不要寫進任何欄位。',
    '9. evidence：逐字引用支撐回饋率/上限/期間的官網原文句子。',
    '10. 任何不確定之處（官網未列排除清單、文字看起來不完整、卡片對應不確定）→ needs_review 填 true，並把你想問的問題寫進 review_question。',
    '11. 文字中若沒有新戶活動，promos 回傳空陣列，並在 no_promo_reason 用一句話說明為什麼（例：「這段是一般回饋活動，不限新戶」「文字只有標題，沒有活動內容」）。',
    '',
    '【完整示範】原文：富邦 J 卡，活動期間 2026/7/1～2026/9/30，新戶核卡後30天內完成「新增3筆一般消費且每筆滿NT$1,000、設定本行帳戶自動扣繳或申請電子帳單並取消紙本、完成登錄」即贈 TRAVEL FOX 25吋上掀式行李箱；限2026/10/15前核卡；新戶定義為申辦日前6個月未持有任何富邦信用卡正卡；不可與本行其他新戶刷卡禮或其他通路辦卡平台活動並行。應輸出：',
    '  promo_types=["首刷禮"]',
    '  new_customer_definition="自申辦日起前6個月，未曾持有任何一張富邦信用卡正卡者"',
    '  new_customer_summary="核卡後30天內，符合條件即贈行李箱"',
    '  promo_condition="①新增3筆NT$1,000元(含)以上的一般消費\\n②30天內設定本行本人帳戶自動扣繳本行信用卡款 (或) 申請電子帳單，同時取消實體帳單\\n③登錄活動"',
    '  period_start="2026/7/1" period_end="2026/9/30"',
    '  gift_content="TRAVEL FOX 25吋上掀式行李箱(最新雙開款)"',
    '  notes="限於2026/10/15前核卡始符合活動資格；無法與本行其他新戶刷卡禮活動同時參與，亦不適用其他通路、辦卡平台之新戶首刷禮活動"',
    '（注意：①用精簡寫法「N筆X元(含)以上的一般消費」而非「N筆一般消費且每筆滿X」；三個任務在 promo_condition 逐點列出、notes 不再重複；notes 沒有收「喪失資格/銀行保留權利」那類樣板；所有欄位無句號；編號連續①②③）',
    buildCardHintLine_(cardHint, cardIds)
  ].join('\n');

  const schema = {
    type: 'OBJECT',
    properties: {
      promos: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            card_id: { type: 'STRING', enum: cardIds, description: '對應的卡片 ID' },
            promo_types: { type: 'ARRAY', items: { type: 'STRING', enum: ['首刷禮', '回饋加碼', '定額點數'] } },
            new_customer_definition: { type: 'STRING' },
            new_customer_summary: { type: 'STRING' },
            promo_condition: { type: 'STRING', description: '達成獎勵的任務；兩項以上用①②③編號、每項簡述，只有一項不編號' },
            period_start: { type: 'STRING', description: 'YYYY/M/D；即日起則省略' },
            period_end: { type: 'STRING', description: 'YYYY/M/D' },
            gift_content: { type: 'STRING', description: '僅 promo_types 含首刷禮時填，寫官網實際品名' },
            bonus_rate_percent: { type: 'NUMBER', description: '加碼回饋率的原始數字，如 5' },
            bonus_merchants: { type: 'ARRAY', items: { type: 'STRING' }, description: '加碼適用通路；一般消費都算（不限通路）填 *general；只加碼在本卡原本的回饋通路上填 *all_items；其餘逐一列通路名稱' },
            bonus_cap_amount: { type: 'NUMBER', description: '加碼「回饋金額」上限的原始數字，如 200。不要換算' },
            voucher_amount: { type: 'NUMBER', description: '定額點數數量，如 500' },
            voucher_usage: { type: 'STRING', description: '點數名稱，如 玉山e point' },
            notes: { type: 'STRING' },
            m101_exclusive: { type: 'BOOLEAN', description: '原文出現 Money 101專屬連結／M101獨家 等字樣時為 true' },
            evidence: { type: 'STRING' },
            confidence: { type: 'STRING', enum: ['高', '中', '低'] },
            needs_review: { type: 'BOOLEAN' },
            review_question: { type: 'STRING' }
          },
          required: ['card_id', 'promo_types', 'new_customer_summary', 'evidence', 'needs_review']
        }
      }
    },
    required: ['promos']
  };
  // 0 個活動時站長只看到「已解析｜0 個活動」，不知道是 AI 判斷沒有、還是讀錯了（2026-10-04 回報）
  schema.properties.no_promo_reason = { type: 'STRING',
    description: 'promos 是空陣列時必填：一句話說明為什麼（如「這段是一般回饋活動，不限新戶」「只有活動標題，沒有條件內容」）' };

  const result = callGemini_(systemPrompt, '以下是信用卡官網文字：\n\n' + rawText, schema);
  const promos = (result && result.promos) || [];
  promos.noPromoReason = (result && result.no_promo_reason) || '';   // 陣列上掛一個屬性，呼叫端不用改型別
  return promos;
}

/************** 呼叫 Gemini API（結構化輸出，多模型備援） **************/
// 所有 AI 功能（監控分類、權益解析、一般消費排除、登錄連結）都走這一支，所以備援只要做在這裡。
// 本次執行的狀態（哪個模型剛撞到額度、用了幾次）記在全域變數：Apps Script 每次執行都是新的環境，
// 不會跨執行殘留——明天額度重置後自然又從第一個模型開始試。
var GEMINI_COOLDOWN_ = {};   // 模型 → 撞到 429 的時間（毫秒）；60 秒內先跳過，避免每次都白打一次
var GEMINI_DEAD_ = {};       // 模型 → 404／400 不存在：這次執行不再試
var GEMINI_USAGE_ = {};      // 模型 → 成功次數（通知信最後一行會列出）
var GEMINI_FALLBACKS_ = [];  // 換過模型的紀錄（模型：原因）

function geminiModels_() {
  const own = PropertiesService.getScriptProperties().getProperty('GEMINI_MODELS');
  const list = String(own || '').split(/[,，、\s]+/).map(function (x) { return x.trim(); }).filter(function (x) { return x; });
  return list.length ? list : PARSER_CONFIG.models;
}

// 「這次執行用了哪些模型」一行字，給通知信／結果視窗用。沒呼叫過 AI 回空字串
function geminiUsageSummary_() {
  const used = Object.keys(GEMINI_USAGE_).map(function (m) { return m + ' ×' + GEMINI_USAGE_[m]; });
  if (!used.length && !GEMINI_FALLBACKS_.length) return '';
  return 'AI 模型：' + (used.join('、') || '（全部失敗）') +
    (GEMINI_FALLBACKS_.length ? '；換過模型：' + GEMINI_FALLBACKS_.slice(0, 8).join('、') : '');
}

function callGemini_(systemPrompt, userText, responseSchema) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) {
    throw new Error('尚未設定 GEMINI_API_KEY——到「專案設定 → 指令碼屬性」新增（金鑰到 https://aistudio.google.com/apikey 免費申請）');
  }

  const payload = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: userText }] }],
    systemInstruction: { parts: [{ text: systemPrompt }] },
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: responseSchema
    }
  });

  const models = geminiModels_();
  const tried = [];
  // 一次呼叫最多花 100 秒在換模型上：監控有 6 分鐘硬上限（見 watchlist-monitor.gs 的 maxRunSeconds 算法），
  // 七個模型都碰上伺服器忙時不能一路試下去把整段執行拖垮
  const startedAt = Date.now();
  for (let k = 0; k < models.length; k++) {
    const model = models[k];
    if (k > 0 && Date.now() - startedAt > 100000) { tried.push('換模型已花超過 100 秒，停止'); break; }
    if (GEMINI_DEAD_[model]) continue;
    if (GEMINI_COOLDOWN_[model] && Date.now() - GEMINI_COOLDOWN_[model] < 60000) continue;

    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + apiKey;
    let res = null, code = 0;
    // 5xx（伺服器忙）同一個模型多等一次；429／404 直接換下一個
    for (let attempt = 0; attempt < 2; attempt++) {
      res = UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', payload: payload, muteHttpExceptions: true });
      code = res.getResponseCode();
      if (code < 500) break;
      Utilities.sleep(3000);
    }

    if (code === 200) {
      const body = JSON.parse(res.getContentText());
      const part = body.candidates && body.candidates[0] &&
        body.candidates[0].content && body.candidates[0].content.parts &&
        body.candidates[0].content.parts.filter(function (p) { return p.text && !p.thought; })[0];
      if (!part) { tried.push(model + '：回應沒有內容'); GEMINI_FALLBACKS_.push(model + ' 空回應'); continue; }
      GEMINI_USAGE_[model] = (GEMINI_USAGE_[model] || 0) + 1;
      return JSON.parse(part.text);
    }

    const msg = res.getContentText().slice(0, 200);
    if (code === 429) {
      GEMINI_COOLDOWN_[model] = Date.now();
      GEMINI_FALLBACKS_.push(model + ' 額度用完');
    } else if (code === 404 || (code === 400 && /not found|not supported|is not available|unknown model/i.test(msg))) {
      GEMINI_DEAD_[model] = true;
      GEMINI_FALLBACKS_.push(model + ' 不存在');
    } else if (code >= 500) {
      // 新模型在免費層常回 503（太多人用）。重試過還是忙就同樣冷卻 60 秒，
      // 不然這次執行的每一次呼叫都要先在它身上白等一輪
      GEMINI_COOLDOWN_[model] = Date.now();
      GEMINI_FALLBACKS_.push(model + ' 伺服器忙');
    } else {
      // 其他 4xx（金鑰錯、內容格式錯）換模型也沒用，直接報錯
      throw new Error('Gemini API HTTP ' + code + '（' + model + '）：' + msg);
    }
    tried.push(model + '：HTTP ' + code);
  }
  throw new Error('所有 AI 模型都暫時不能用（' + (tried.join('；') || '全部在冷卻中') +
    '）。多半是今天的免費額度用完了，明天會自動恢復；要調整模型清單到指令碼屬性 GEMINI_MODELS');
}

// 選單「測試 AI 模型」：
//   ① 先問 Google 這把金鑰「現在有哪些 Flash 文字模型」（ListModels，不花額度）——模型 id 以這份為準，不用猜名稱
//   ② 再對目前清單的每個模型各送一次極短請求（每個用掉 1 次當天額度），看實際能不能用
function testGeminiModels() {
  const ui = SpreadsheetApp.getUi();
  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  const models = geminiModels_();

  let available = [];
  try {
    let token = '';
    for (let page = 0; page < 5; page++) {
      const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=' + apiKey +
        (token ? '&pageToken=' + encodeURIComponent(token) : ''), { muteHttpExceptions: true });
      if (res.getResponseCode() !== 200) break;
      const body = JSON.parse(res.getContentText());
      (body.models || []).forEach(function (m) {
        const id = String(m.name || '').replace(/^models\//, '');
        const canGen = (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0;
        // 只列 Flash／Flash Lite 的文字模型（排除 TTS、圖片、Live、embedding）
        if (canGen && /flash/i.test(id) && !/tts|image|live|audio|embed|transcribe/i.test(id)) available.push(id);
      });
      token = body.nextPageToken;
      if (!token) break;
    }
  } catch (e) { available = []; }

  const ans = ui.alert('測試 AI 模型',
    (available.length ? '這把金鑰目前可用的 Flash 模型 id（Google 回報，不花額度）：\n' + available.join('\n') + '\n\n' : '') +
    '接著會對目前清單的 ' + models.length + ' 個模型各送一次極短的請求（每個用掉 1 次當天額度）：\n' +
    models.join('\n') + '\n\n要繼續嗎？（按取消只看上面的清單）', ui.ButtonSet.OK_CANCEL);
  if (ans !== ui.Button.OK) return;

  const lines = models.map(function (m) {
    const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent?key=' + apiKey, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: '回答 OK' }] }] })
    });
    const code = res.getResponseCode();
    const why = code === 429 ? '，今天額度用完或太頻繁' : code === 404 ? '，名稱不存在' : code >= 500 ? '，伺服器忙，通常過一陣子就好，可以保留' : '';
    return (code === 200 ? '✅ ' : code >= 500 || code === 429 ? '⏳ ' : '❌ ') + m + (code === 200 ? '' : '（HTTP ' + code + why + '）');
  });
  ui.alert('測試 AI 模型', lines.join('\n') +
    '\n\n❌ 名稱不存在的模型要從指令碼屬性 GEMINI_MODELS 拿掉或改成上面清單裡的正確 id；⏳ 是暫時的，程式遇到會自動換下一個。' +
    '（沒設 GEMINI_MODELS 時用程式內建的清單）', ui.ButtonSet.OK);
}

/************** 程式負責的部分：公式、格式，然後寫進待審核表 **************/
// ⚠️ 這裡的欄位順序必須跟正式「新戶活動」表一致——審核完是整段複製貼過去的。
//    2026-08-15 拿掉 promo_id 之後，**正式表那欄也要刪掉**，否則貼過去會整排錯位。
function writePromosToReview_(promos, source, link) {
  if (!promos.length) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(PARSER_CONFIG.reviewSheet);
  if (!sheet) {
    sheet = ss.insertSheet(PARSER_CONFIG.reviewSheet);
    sheet.appendRow([
      '核准', '解析時間', '來源', 'AI信心', 'needs_review', 'AI想問的問題', '原文引用',
      // ↓ 從這裡開始與正式「新戶活動」表的欄位一一對應，審核後整段複製即可
      'id', 'promo_types', 'new_customer_definition', 'new_customer_summary',
      'promo_condition', 'period_start', 'period_end', 'gift_content', 'gift_image_url',
      'bonus_rate', 'bonus_merchants', 'bonus_cap', 'voucher_amount', 'voucher_usage',
      'notes', 'link', 'active', 'apply_cta_text', 'apply_cta_link', 'apply_cta_expiry'
    ]);
    sheet.setFrozenRows(1);
  } else {
    // 舊的待審核表表頭還留著 promo_id → 這支已經不寫那一格了，硬寫下去整排會左移錯位
    // （id 之後每一欄都差一格，而這張表存在的意義就是「整段複製貼到正式表」）。
    // 寧可停下來講清楚，也不要產生看起來正常、貼過去才爆的資料。
    const cur = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0]
      .map(function (h) { return String(h).trim(); });
    if (cur.indexOf('promo_id') >= 0) {
      throw new Error('「' + PARSER_CONFIG.reviewSheet + '」還有 promo_id 欄，但程式 2026-08-15 起不再產生它。' +
        '請先把該分頁的 promo_id 欄刪掉（或整個分頁刪掉讓它自動重建），' +
        '並確認正式「新戶活動」表的 promo_id 欄也刪了，再跑一次解析。');
    }
    // 同理：priority 欄 2026-11-13 刪除（全表都是 99，站長決定不用了）
    if (cur.indexOf('priority') >= 0) {
      throw new Error('「' + PARSER_CONFIG.reviewSheet + '」還有 priority 欄，但程式 2026-11-13 起不再產生它。' +
        '請先把該分頁的 priority 欄刪掉（或整個分頁刪掉讓它自動重建），' +
        '並確認正式「新戶活動」表的 priority 欄也刪了，再跑一次解析。');
    }
  }

  const nameMap = getCardNameMap_();

  const now = new Date();
  promos.forEach(function (p) {
    const bonusRate = (p.bonus_rate_percent !== undefined && p.bonus_rate_percent !== null && p.bonus_rate_percent !== 0)
      ? p.bonus_rate_percent + '%' : '';
    const bonusCap = buildCapFormula_(p.bonus_cap_amount, p.bonus_rate_percent);
    // apply_cta_text：M101 專屬活動 → 「透過連結申辦，再享專屬首刷禮」；一般活動 → 「申辦{卡名}」
    const applyCtaText = p.m101_exclusive
      ? '透過連結申辦，再享專屬首刷禮'
      : (nameMap[p.card_id] ? '申辦' + nameMap[p.card_id] : '');

    const row = [
      '',                                        // 核准（你打 V）
      now,
      source,
      p.confidence || '',
      p.needs_review ? 'TRUE' : '',
      p.review_question || '',
      p.evidence || '',
      // ↓ 與正式表一一對應
      p.card_id,                                 // id
      (p.promo_types || []).join(','),           // promo_types
      p.new_customer_definition || '',           // new_customer_definition
      p.new_customer_summary || '',              // new_customer_summary
      p.promo_condition || '',                   // promo_condition
      p.period_start || '',                      // period_start
      p.period_end || '',                        // period_end
      p.gift_content || '',                      // gift_content
      '',                                        // gift_image_url（你手動貼圖片網址）
      bonusRate,                                 // bonus_rate
      pmcUnifyList_((p.bonus_merchants || []).join(',')), // bonus_merchants（統一詞）
      bonusCap,                                  // bonus_cap
      p.voucher_amount || '',                    // voucher_amount
      p.voucher_usage || '',                     // voucher_usage
      p.notes || '',                             // notes
      p.link || link || '',                      // link
      'TRUE',                                    // active
      applyCtaText,                              // apply_cta_text（預設值，可改）
      '',                                        // apply_cta_link（你手動貼推薦連結）
      ''                                         // apply_cta_expiry（你手動填連結到期日）
    ];
    sheet.appendRow(row);
    if (p.needs_review) {
      sheet.getRange(sheet.getLastRow(), 1, 1, row.length).setBackground('#fff3cd'); // 標黃
    }
  });
}

// cap 公式：=回饋上限金額/加碼率小數（如 =200/0.07）。AI 只給兩個原始數字，公式由程式組
function buildCapFormula_(capAmount, ratePercent) {
  if (!capAmount) return '';
  if (!ratePercent) return String(capAmount);
  return '=' + capAmount + '/' + (ratePercent / 100);
}

/************** 跨檔開啟「資料檔」試算表（唯讀讀 Cards Data 用） **************/
// ==========================================
// 統一商家名（2026-10-14 站長要求）
// ==========================================
// AI 解析出來的商家清單寫進 4-／5-待審核 之前，照資料檔「統一詞」工作表換成統一寫法，
// 站長審核時看到的就已經是統一的（不然核准後會把各銀行的大小寫、空格又帶回 Cards Data）。
// 規則跟資料檔 term-unify.gs 的 termUnifyCell_ 相同（兩個專案不能共用程式，只好各放一份，改一邊要同步）：
//   ・, ， 、 換行 切成一項一項（括號裡的「、」不切），**整項**對到才換
//   ・忽略大小寫、空白、全半形、臺/台比對；「其他寫法」欄列的寫法也換
// 讀不到表（沒設 CARDS_SPREADSHEET_ID、還沒建「統一詞」）→ 照原樣寫，不擋解析流程
// 呼叫端：benefits-parser（新戶 bonus_merchants）、card-benefits-parser（新卡／活動更新 items）、
//        basic-exclusions-extractor（一般消費排除 basicExclusions）
let pmcTermMapCache_ = null;
function pmcTermKey_(s) {
  return String(s)
    .replace(/[！-～]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); })
    .replace(/臺/g, '台')
    .replace(/[\s　]/g, '')
    .toLowerCase();
}
function pmcTermMap_() {
  if (pmcTermMapCache_) return pmcTermMapCache_;
  pmcTermMapCache_ = {};
  try {
    const sheet = getCardsSheet_().getParent().getSheetByName('統一詞');
    if (!sheet) return pmcTermMapCache_;
    const data = sheet.getDataRange().getValues();
    const h = data[0].map(function (x) { return String(x).trim(); });
    const iT = h.indexOf('統一詞'), iV = h.indexOf('其他寫法');
    if (iT < 0) return pmcTermMapCache_;
    for (let r = 1; r < data.length; r++) {
      const term = String(data[r][iT] || '').trim();
      if (!term) continue;
      pmcTermMapCache_[pmcTermKey_(term)] = term;
      if (iV >= 0) String(data[r][iV] || '').split(/[,，\n]/).forEach(function (v) {
        if (v.trim()) pmcTermMapCache_[pmcTermKey_(v.trim())] = term;
      });
    }
  } catch (e) {
    Logger.log('讀「統一詞」失敗，商家名照原樣寫：' + e.message);
  }
  return pmcTermMapCache_;
}
function pmcUnifyList_(value) {
  if (value === null || value === undefined || value === '') return value;
  const text = String(value);
  const map = pmcTermMap_();
  const parts = [];
  let depth = 0, cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '（') depth++;
    else if ((ch === ')' || ch === '）') && depth > 0) depth--;
    if (depth === 0 && (ch === ',' || ch === '，' || ch === '、' || ch === '\n')) { parts.push({ raw: cur, sep: ch }); cur = ''; }
    else cur += ch;
  }
  parts.push({ raw: cur, sep: '' });
  return parts.map(function (p) {
    const core = p.raw.trim();
    const term = core ? map[pmcTermKey_(core)] : null;
    if (!term || term === core) return p.raw + p.sep;
    return p.raw.match(/^\s*/)[0] + term + p.raw.match(/\s*$/)[0] + p.sep;
  }).join('');
}

function getCardsSheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('CARDS_SPREADSHEET_ID');
  if (!id) {
    throw new Error('尚未設定 CARDS_SPREADSHEET_ID——到「專案設定 → 指令碼屬性」新增，值 = 資料檔「PMC 管理系統」試算表網址裡 /d/ 後面那段 ID');
  }
  let ss;
  try {
    ss = SpreadsheetApp.openById(id);
  } catch (e) {
    throw new Error('用 CARDS_SPREADSHEET_ID 開資料檔失敗（ID 可能貼錯，或此帳號沒有該試算表存取權）：' + e.message);
  }
  const sheet = ss.getSheetByName(PARSER_CONFIG.cardsSheet);
  if (!sheet) throw new Error('資料檔裡找不到「' + PARSER_CONFIG.cardsSheet + '」工作表');
  return sheet;
}

/************** 從 Cards Data 動態讀取合法卡片 ID（不用再手動維護對照表） **************/
function getCardIds_() {
  const sheet = getCardsSheet_();
  const data = sheet.getDataRange().getValues();
  const idCol = data[0].map(function (h) { return String(h).trim(); }).indexOf('id');
  if (idCol < 0) throw new Error(PARSER_CONFIG.cardsSheet + ' 第一列找不到 id 欄');
  const ids = [];
  for (let i = 1; i < data.length; i++) {
    const id = String(data[i][idCol] || '').trim();
    if (id) ids.push(id);
  }
  return ids;
}

// id → 卡片簡稱（name 欄），用來給 apply_cta_text 產生「申辦{卡名}」預設值
function getCardNameMap_() {
  const map = {};
  let sheet;
  try {
    sheet = getCardsSheet_();
  } catch (e) {
    return map;  // 讀不到資料檔就退回空 map（apply_cta_text 留空，不擋解析）
  }
  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(function (h) { return String(h).trim(); });
  const idCol = headers.indexOf('id');
  const nameCol = headers.indexOf('name');
  if (idCol < 0 || nameCol < 0) return map;
  for (let i = 1; i < data.length; i++) {
    const id = String(data[i][idCol] || '').trim();
    const name = String(data[i][nameCol] || '').trim();
    if (id && name) map[id] = name;
  }
  return map;
}

/************** 通知 **************/
function notifyParseResult_(message, promoCount) {
  if (!promoCount) return;
  const to = PARSER_CONFIG.notifyEmail || Session.getActiveUser().getEmail();
  MailApp.sendEmail(to,
    '【權益解析】' + promoCount + ' 個新戶活動等你審核',
    message + '\n\n請到試算表的「' + PARSER_CONFIG.reviewSheet + '」分頁審核。');
}
