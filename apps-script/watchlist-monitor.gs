/**
 * 權益監控腳本（BENEFITS-AUTOMATION-PLAN.md 第一階段）
 *
 * 這是備份副本——實際執行的版本貼在 Google Sheets 的 Apps Script 專案裡
 * （擴充功能 → Apps Script → 新增指令碼檔案「權益監控」）。
 * 兩邊改動時請記得同步。
 *
 * 需要的工作表：
 *   1-監控清單 —— 第一列表頭至少要有：url、last_snapshot
 *                建議完整表頭：card_id | bank | url | watch_type | cards | css_selector
 *                             | last_snapshot | last_checked | active | fetch_via
 *                             | keywords | min_diff_chars | check_days
 *                             | section_start | section_end
 *   2-變動通知 —— 不用自己建，腳本會自動建立
 *                （2026-07-31 起多三欄「公開摘要／公開卡片／公開」，給選單
 *                 「發布變動紀錄」用。**舊分頁不用刪**：缺的表頭會由
 *                 ensureInboxPublishColumns_ 自動補在最右邊、舊內容原封不動）
 *                （2026-08-20 再多一欄「所屬活動」＝這次變動是哪一檔活動底下的，同樣由
 *                 ensureInboxPublishColumns_ 自動補；舊列留空，那時 AI 沒回過這個值）
 *                2026-08-15 起：欄序可以自己拖（程式照第一列的**欄名**對位，見 INBOX_HEADERS），
 *                每輪監控結尾會畫一條分隔線，純版面/文案的變動預設不寫進來（skipCosmeticRows）。
 *                分頁太長就在「公開」欄打「封存」或「刪除」，按選單「處理變動通知」一次收掉
 *
 * fetch_via 欄（選填，2026-07-08 新增，處理動態網頁/擋機器人）：
 *   留空或 auto —— 先直接抓，失敗才走 Jina Reader 備援
 *   jina        —— 一律走 Jina Reader（已知是動態網頁的銀行填這個，避免直接抓
 *                  「偶爾成功、偶爾失敗」造成新舊快照格式不同的假警報）
 *   direct      —— 一律直接抓，不用備援
 *
 * keywords / min_diff_chars 欄（選填，2026-07-08 新增，留空 = 用全域 MONITOR_CONFIG）：
 *   keywords       —— 這一列專用關鍵字，逗號分隔（半形/全形逗號、頓號都可）。
 *                     公告標題頁建議填該行的卡片名稱，例：永豐SPORT卡,夢行,幣倍
 *   min_diff_chars —— 這一列專用雜訊門檻。公告標題頁建議填 10
 *                     （一條新標題常見 15~30 字，全域預設 30 會漏掉短標題）
 *
 * check_days 欄（選填，2026-07-31 新增，留空 = 每次觸發器跑到都抓）：
 *   這一列「最少隔幾天才抓一次」。距上次 last_checked 未滿這個天數就整列跳過，
 *   完全不發請求、也不動 last_snapshot / last_checked。
 *   為什麼要有：走 Jina 的頁一次約 5,000 tokens，免費額度是一次性的 1,000 萬。
 *   每天跑 7 列 Jina 約 10 個月燒光；那幾列填 7 就能拉到 5 年以上，而動態頁
 *   本來就不會天天改，靈敏度幾乎沒損失。直接抓的列不花錢，可以不填。
 *   ⚠️ 這是「下限」不是「排程」——實際還要等觸發器跑到。觸發器若是每週，
 *      填 3 跟填 1 沒差別；填 10 則會變成每兩週才抓一次。
 * section_start / section_end 欄（選填，2026-12-13 新增，留空 = 整頁）：
 *   只監控文件裡的「一段」。給「一份 PDF 塞了很多張卡」這種來源用（例：星展信用卡手冊 112 頁，
 *   快照上限 45,000 字只裝得下前 30 多頁，後面的卡根本監控不到；而且任何一張卡改字都會寄信）。
 *   section_start —— 這段開頭的一句話（照文件原文抄，空白有沒有都沒關係）。
 *                    文件裡出現好幾次的話，用「 >> 」串起來逐段縮小範圍：
 *                    例「星展傳說對決聯名卡 >> 基本回饋注意事項」＝先找卡名，再找它後面第一個「基本回饋注意事項」
 *   section_end   —— 這段結束的下一句（不含它本身）。留空＝取到文件結尾（仍受 45,000 字上限）
 *   找不到開頭或結尾 → 當成抓取失敗（記 fail_streak、不動 last_snapshot），信裡會說是哪一句找不到。
 *   同一網址可以填好幾列（各取不同段），同一輪只會抓一次，各列共用（省 Jina 額度）。
 *   PDF 一律填 fetch_via=jina（直接抓只會拿到二進位亂碼；fetchDirect_ 認得 PDF，會丟錯改走 Jina）。
 *
 * 卡片欄位語意（2026-07-29 改版；css_selector 仍只是備註欄，程式不會讀）：
 *   card_id    —— **只填 Cards Data 的正式卡片 id**（第二階段解析靠它對資料）。
 *                 多卡頁（公告頁／一般消費頁）**留空**，不要填 febank-basic 這種頁級標籤
 *   watch_type —— card＝單卡權益頁；bank＝多卡公告／一般消費頁。
 *                 留空會依 card_id 有沒有填自動推斷（有＝card、沒有＝bank），不會報錯
 *   cards      —— 選填。多卡頁涵蓋哪幾張卡的**正式 id**，逗號分隔
 *                 （半形/全形逗號、頓號都吃）。這一欄會寫進「2-變動通知」的 card_id 欄，
 *                 讓第二階段解析知道候選卡片有哪幾張
 *   bank       —— 銀行名稱，通知信與 AI 分類都會用到；多卡頁一定要填（信裡靠它認人）
 *
 * 舊表格相容：沒有 cards 欄、watch_type 全空、card_id 全填 → 行為與改版前完全相同。
 *
 * 使用方式：
 *   1. 在「1-監控清單」填入要監控的網址（active 填 TRUE）
 *   2. 手動執行一次 checkWatchlist（第一次只存基準快照，不會通知）
 *   3. 設定時間驅動觸發器：函數選 checkWatchlist、事件來源選 Time-driven
 *   4. 表格改完可用選單「🤖 權益自動化 → 體檢填法：1-監控清單」機械檢查有沒有填錯
 */

/************** 設定區（可自行調整） **************/
const MONITOR_CONFIG = {
  watchlistSheet: '1-監控清單',
  inboxSheet: '2-變動通知',
  notifyEmail: '',   // 留空 = 寄給你自己（試算表登入帳號）
  // 關鍵字閘門：變動段落至少要含一個才算事件
  keywords: ['回饋', '加碼', '%', '％', '權益', '活動', '調整', '終止', '停止', '新戶', '上限', '登錄', '延長', '生效'],
  minDiffChars: 30,        // 變動總字數少於這個門檻視為雜訊
  // 抓取殘缺的訊號詞防呆（2026-11-03，見 checkWatchlist 裡 countBenefitSignals_ 那段）：
  // 舊基準至少有 signalMinOld 個回饋訊號詞，這次卻不到舊的 signalMinRatio 倍 → 當成沒抓到正文
  signalMinOld: 8,
  signalMinRatio: 0.25,
  snapshotMaxChars: 45000, // 快照長度上限（Sheets 一格上限 5 萬字，留餘裕）
  // 動態網頁/擋機器人的備援：直接抓失敗時改走 Jina Reader（免費的「網頁轉純文字」服務，
  // 會用真的瀏覽器幫你渲染 JS 動態網頁）。不需申請就能用（每分鐘額度較低）；
  // 用量大再到 https://jina.ai/reader 免費申請金鑰，存進「專案設定 → 指令碼屬性」JINA_API_KEY
  jinaFallback: true,

  // 純版面/文案變動不寫進「2-變動通知」（2026-08-15 新增，站長要求）。
  // 只有 AI 明確判 material=false、信心不是「低」、且變動類型全落在「改寫搬移/其他」
  // 才會略過（判斷在 isCosmeticChange_）——條件刻意收得緊，寧可多留幾列也不要丟掉真的變動。
  // ⚠️ 略過的列**不會**留下新舊全文（快照照樣更新，下次不會再報一次），
  //    所以通知信仍會一行一筆列出來，讓站長至少看得到「有這件事、我沒收進表」。
  //    覺得漏了東西 → 改成 false，全部照舊寫進分頁。
  skipCosmeticRows: true,

  // 每輪監控寫完後，在最後一列下面畫一條粗底線，讓不同日期的批次一眼分得開（markInboxRoundEnd_）
  drawRoundSeparator: true,

  /***** 分段執行（2026-09-11 新增，修「Exceeded maximum execution time」每週失敗信） *****/
  // ⚠️ Apps Script 單次執行硬上限 6 分鐘，**超時是直接砍掉**：那一輪的 sendDigest_ 與
  //    markInboxRoundEnd_ 完全不會執行——已寫進「2-變動通知」的列還在（那是逐列即時寫的），
  //    但「這輪偵測到什麼」的通知信整封消失，而且清單後半段根本沒抓到。
  //    這不是授權/同意的問題，重新授權不會好；唯一的解是不要讓單次執行跑超過 6 分鐘。
  //
  // 所以每一列開跑前先看錶（比照 register-link-finder.gs 的 REGLINK_CONFIG.maxRunSeconds）：
  // 已經超過 maxRunSeconds 就不再開新的一列，把剩下的排給下一段自動接續。
  // 210 的算法：單列最壞情況 ≈ UrlFetchApp 60 秒（Jina 渲染慢）＋ Gemini 40 秒
  // ＋ callGemini_ 重試 sleep 9 秒 ≈ 110 秒，210 + 110 = 320 秒，離 360 秒還有餘裕。
  maxRunSeconds: 210,
  // 沒跑完時，自動排一個「N 分鐘後執行一次」的觸發器接著跑（0 = 關掉自動接續，改回人工重跑）
  resumeAfterMinutes: 2,
  // 同一輪最多接力幾段（防呆）：若有某一列每次都把執行撞爆，游標會永遠卡在那裡無限接力，
  // 把每日 90 分鐘的觸發器額度燒光。達到上限就停手並寄信說明，等下次排程觸發器。
  maxResumeChunks: 8,

  // 單次執行最多實際抓幾列（0 = 不限，只靠上面的看錶煞車）。
  // ⚠️ 這跟 maxRunSeconds 是**兩種不同的停法**，差別在「剩下的什麼時候跑」：
  //   ・maxRunSeconds（被動煞車，快撞到 6 分鐘）→ 兩分鐘後自動接力，因為不接的話
  //     清單後半段要等下一次排程觸發器，等於整整一週沒監控
  //   ・maxRowsPerRun（主動節流，站長刻意要分次跑）→ **不自動接力**，剩下的留給
  //     下一次排程觸發器。想「一週分兩天跑」就是用這個：觸發器改成每週兩次，
  //     這裡填大約清單的一半，第一天跑前半、第二天接著跑後半，游標會自己記住進度
  // 兩者同時生效，先到哪個算哪個（列數先到＝主動節流，時間先到＝被動煞車）。
  maxRowsPerRun: 26
};

/************** 分段執行用的指令碼屬性 key **************/
// 游標＝「下一段要從 data 的第幾個 index 接著跑」。全部集中在這裡，方便一眼看完要清哪些。
const WATCHLIST_CURSOR_KEY = 'WATCHLIST_RESUME_ROW';      // 下一段的起始 index（1 = 從頭）
const WATCHLIST_CURSOR_AT_KEY = 'WATCHLIST_RESUME_AT';    // 游標寫下的時間（毫秒），用來判斷過期
const WATCHLIST_CHUNK_KEY = 'WATCHLIST_RESUME_CHUNK';     // 這一輪已經跑到第幾段
const WATCHLIST_WRITES_KEY = 'WATCHLIST_ROUND_WRITES';    // 這一輪累計寫進分頁幾列（決定要不要畫分隔線）
const WATCHLIST_TRIGGER_KEY = 'WATCHLIST_RESUME_TRIGGER'; // 接力觸發器的 uniqueId
const WATCHLIST_MODE_KEY = 'WATCHLIST_RESUME_MODE';       // 上一段為什麼停：'clock'（看錶煞車）或 'cap'（列數節流）
const WATCHLIST_CLOCK_CHUNK_KEY = 'WATCHLIST_CLOCK_CHUNKS'; // 連續幾段是被看錶煞車停的（只有這個算進 maxResumeChunks）

// 游標多久算過期。⚠️ 兩種停法的有效期完全不同，混用會出事：
//   ・'clock'（兩分鐘後自動接力）→ 60 分鐘。排程觸發器（每週）叫醒時若還撿著上一輪的
//     舊游標，清單前半段會被**整段靜悄悄跳過**，那比超時失敗更糟，所以窗要收緊。
//   ・'cap'（刻意留給下次排程觸發器）→ 10 天。這個游標本來就是要跨天存活的，
//     用 60 分鐘的窗會讓它在下次觸發器來之前就過期，「分兩天跑」直接失效變成每次都跑前半段。
//     10 天＝比「每週一次」的間隔多一點餘裕，又短到不會讓停用兩週後的游標復活。
const WATCHLIST_CURSOR_TTL_MINUTES = 60;
const WATCHLIST_CAP_CURSOR_TTL_MINUTES = 10 * 24 * 60;

/************** 「2-變動通知」欄位順序（2026-08-15 改版） **************/
// 站長每天要動的欄（狀態／公開摘要／公開卡片／公開）以前排在「變動段落／舊文字／新文字」
// 這三根巨無霸文字欄後面，每次都要往右捲一大段才看得到。改成「人要看的全部擠在左半邊、
// 機器留存的三欄一律放最後」。
//
// ⚠️ 欄序現在是「可以改的」：寫入端 appendToInbox_ 改成**照表頭名字**對位（不再照位置
//    appendRow），讀取端（benefits-parser.gs）本來就是 headers.indexOf。所以你在試算表裡
//    自己拖動欄位不會弄壞任何東西，這份清單只是「程式新建分頁時」的預設順序而已。
//    唯一不能改的是**表頭字串本身**——那才是程式認欄位的依據。
// 動作欄：2026-08-15 從「公開」改名成「公開／封存／刪除」——欄名本身就是操作說明，
// 站長不用記得可以打哪些字。舊名與半形斜線寫法都照認（下方 ALIASES），
// 舊分頁也不用自己改：ensureInboxPublishColumns_ 下次寫入時會就地把表頭改成新名。
const INBOX_ACTION_HEADER = '公開／封存／刪除';
const INBOX_ACTION_ALIASES = [INBOX_ACTION_HEADER, '公開/封存/刪除', '公開'];

// 找動作欄在第幾欄（0-based，找不到回 -1）。⚠️ 一律用這個，不要自己 indexOf('公開')——
// 那樣舊名改新名之後就找不到欄了。注意是**完全比對**，不會誤中「公開摘要」「公開卡片」。
function findInboxActionCol_(headers) {
  for (let i = 0; i < INBOX_ACTION_ALIASES.length; i++) {
    const idx = headers.indexOf(INBOX_ACTION_ALIASES[i]);
    if (idx >= 0) return idx;
  }
  return -1;
}

const INBOX_HEADERS = [
  '日期時間', 'card_id', '銀行',
  '實質變動', '所屬活動', 'AI摘要', '變動類型', '信心',
  '狀態', '公開摘要', '公開卡片', INBOX_ACTION_HEADER,
  '網址', '變動段落', '舊文字', '新文字'
];

// 新建分頁時套的欄寬（沒列到的欄不動）。巨無霸文字欄給窄寬度，反正是給程式讀的
const INBOX_COL_WIDTHS = {
  '日期時間': 140, 'card_id': 150, '銀行': 90,
  '實質變動': 70, '所屬活動': 220, 'AI摘要': 320, '變動類型': 110, '信心': 50,
  '狀態': 90, '公開摘要': 320, '公開卡片': 150,
  [INBOX_ACTION_HEADER]: 140,   // 欄名變長了，給得下八個字的寬度
  '網址': 200, '變動段落': 110, '舊文字': 110, '新文字': 110
};

/************** 主函數：觸發器要叫醒的就是它 **************/
function checkWatchlist() {
  const props = PropertiesService.getScriptProperties();
  // 先清掉上一段留下的一次性接力觸發器。一次性觸發器**燒完不會自己消失**，會一直佔著
  // 專案上限 20 個的名額。清除只認存下來的 uniqueId ——絕不能用「handler 是 checkWatchlist
  // 的 CLOCK 觸發器」去掃，那樣會把站長手設的每週觸發器一起刪掉，整套監控就靜悄悄停擺了
  // （Trigger API 無法從外觀分辨一次性與週期性觸發器，只有 uniqueId 靠得住）。
  clearResumeTrigger_(props);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(MONITOR_CONFIG.watchlistSheet);
  if (!sheet) throw new Error('找不到工作表：' + MONITOR_CONFIG.watchlistSheet);

  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(function (h) { return String(h).trim(); });
  const col = function (name) { return headers.indexOf(name); };

  const cUrl = col('url');
  const cSnap = col('last_snapshot');
  const cChecked = col('last_checked');
  const cActive = col('active');
  const cCard = col('card_id');
  const cBank = col('bank');
  const cType = col('watch_type');
  const cCards = col('cards');      // 新欄位，舊表格沒有時是 -1，下面一律走安全降級
  const cVia = col('fetch_via');
  const cKeywords = col('keywords');
  const cMinDiff = col('min_diff_chars');
  const cMinDays = col('check_days');   // 選填新欄，舊表格沒有時是 -1，下面安全降級成「每次都跑」
  const cSecStart = col('section_start');   // 選填（2026-12-13），沒有這欄＝整頁
  const cSecEnd = col('section_end');
  if (cUrl < 0 || cSnap < 0) {
    throw new Error('「' + MONITOR_CONFIG.watchlistSheet + '」第一列必須有 url 與 last_snapshot 這兩個表頭（小寫）');
  }

  const alerts = [];
  const errors = [];
  const rebaselined = [];   // 基準快照落差懸殊、本次只重建不通知的列
  let skipped = 0;          // 未到 check_days 間隔、本次略過的列數
  let inboxWrites = 0;      // 本段真的寫進「2-變動通知」的列數（決定要不要畫批次分隔線）
  const now = new Date();

  // 這一段從哪一列接著跑（游標過期或超出範圍就從頭）。第 0 列是表頭，所以最小值是 1。
  const startIndex = readResumeCursor_(props, data.length);
  const chunkNo = startIndex > 1 ? (Number(props.getProperty(WATCHLIST_CHUNK_KEY)) || 1) + 1 : 1;
  const startedAt = Date.now();
  let stopReason = '';   // ''＝跑完；'clock'＝看錶煞車（要自動接力）；'cap'＝列數節流（留給下次排程）
  let remaining = 0;     // 這一段沒跑到的列數（只用於信件說明）
  let processed = 0;     // 這一段真的抓了幾列（不含 check_days／active=FALSE 跳過的）
  // 同一輪同一網址只抓一次（2026-12-13）：一份 PDF 拆成好幾列各取一段時，
  // 不快取就是每列各抓一次整本（112 頁走 Jina 一次就十幾萬 token）。失敗也記下來，第二列不再重試。
  const fetchCache = {};

  for (let i = startIndex; i < data.length; i++) {
    const row = data[i];
    const url = String(row[cUrl] || '').trim();
    if (!url) continue;
    if (cActive >= 0 && String(row[cActive]).toUpperCase() === 'FALSE') continue;

    // check_days：這一列最少隔幾天才抓一次（留空／0／非數字＝每次都跑）。
    // 主要是省 Jina token——走 Jina 的頁一次約 5,000 tokens，而那種動態頁本來就不會天天改。
    // 刻意放在抓取之前：跳過的列完全不發請求，也不動 last_snapshot / last_checked。
    // 沒有 check_days 欄或沒有 last_checked 欄時一律照跑（算不出間隔就不該擋）。
    if (cMinDays >= 0 && cChecked >= 0) {
      const minDays = Number(row[cMinDays]);
      const lastAt = row[cChecked] instanceof Date ? row[cChecked] : new Date(row[cChecked]);
      if (minDays > 0 && lastAt && !isNaN(lastAt.getTime())) {
        const ageDays = (now.getTime() - lastAt.getTime()) / 86400000;
        if (ageDays < minDays) { skipped++; continue; }
      }
    }

    // 兩道煞車，都必須在「這一列真的開跑之前」判斷——這一列會發網路請求
    // （Jina 渲染可能 30~60 秒）又可能呼叫 Gemini，真的開下去就收不回來了。
    // 刻意放在 check_days 那些零成本的跳過之後——被跳過的列不花時間，不該讓它們提早觸發煞車。
    //   ① 列數節流（maxRowsPerRun）：站長刻意要分次跑，剩下的留給下次排程觸發器
    //   ② 看錶煞車（maxRunSeconds）：快撞到 6 分鐘上限，剩下的兩分鐘後自動接力
    // 先判列數：兩個都成立時，「是我叫它停的」比「差點撞牆」更貼近事實，接力策略也不同。
    if (MONITOR_CONFIG.maxRowsPerRun && processed >= MONITOR_CONFIG.maxRowsPerRun) {
      stopReason = 'cap';
    } else if ((Date.now() - startedAt) / 1000 > MONITOR_CONFIG.maxRunSeconds) {
      stopReason = 'clock';
    }
    if (stopReason) {
      // remaining 是上限值（含空白列與 active=FALSE 的列），只用來在信裡給個量感
      remaining = data.length - i;
      // 游標一定要在這裡再寫一次指向 i。下面那個「逐列寫」寫的是**正在跑的那一列**，
      // 等這一列跑完、迴圈走到 i+1 才撞到煞車時，游標還停在 i-1 ——不補這一筆，
      // 下一段就會把最後那一列整個重抓一次（白燒一次 Jina 額度）。
      props.setProperty(WATCHLIST_CURSOR_KEY, String(i));
      props.setProperty(WATCHLIST_CURSOR_AT_KEY, String(Date.now()));
      break;
    }
    processed++;
    // 游標逐列更新（不是只在 break 時寫一次）：萬一某列離譜地慢、把 6 分鐘硬撞爆，
    // 執行會被直接砍掉、下面的收尾一行都不會跑，這時就只剩這個游標知道跑到哪裡了。
    // 一次 setProperty 約數十毫秒，相對於一列的網路往返可以忽略。
    props.setProperty(WATCHLIST_CURSOR_KEY, String(i));
    props.setProperty(WATCHLIST_CURSOR_AT_KEY, String(Date.now()));

    const fetchVia = cVia >= 0 ? String(row[cVia] || '').trim().toLowerCase() : '';

    // 卡片欄位：card_id 只認正式 id、多卡頁靠 cards 欄列出候選（欄位不存在就是空的，不報錯）
    const cardId = cCard >= 0 ? String(row[cCard] || '').trim() : '';
    const bank = cBank >= 0 ? String(row[cBank] || '').trim() : '';
    const cardList = cCards >= 0 ? splitList_(row[cCards]) : [];
    // watch_type=bank ＝站長明講「這是多卡頁」：即使 card_id 還留著舊的頁級標籤，
    // 也不要拿它當卡片用（信裡顯示銀行頁講法、下游 card_id 優先用 cards 清單）
    const isBankPage = resolveWatchType_(cType >= 0 ? row[cType] : '', cardId) === 'bank';
    // 通知信／錯誤訊息的顯示名稱；「2-變動通知」的 card_id 欄則要寫下游解析用得到的 id
    const label = buildRowLabel_(isBankPage ? '' : cardId, bank);
    const inboxCardId = isBankPage ? (cardList.join(',') || cardId) : (cardId || cardList.join(','));

    let text;
    try {
      const cacheKey = fetchVia + '|' + url;
      if (!fetchCache[cacheKey]) {
        try {
          fetchCache[cacheKey] = { text: fetchPageText_(url, fetchVia) };
        } catch (fe) {
          fetchCache[cacheKey] = { error: fe };
        }
      }
      if (fetchCache[cacheKey].error) throw fetchCache[cacheKey].error;
      text = fetchCache[cacheKey].text;
      // 只取其中一段（section_start/section_end）要在截 45,000 字**之前**做，不然後半本的段落永遠截不到
      const secStart = cSecStart >= 0 ? String(row[cSecStart] || '').trim() : '';
      const secEnd = cSecEnd >= 0 ? String(row[cSecEnd] || '').trim() : '';
      if (secStart || secEnd) text = extractSection_(text, secStart, secEnd);
      text = text.slice(0, MONITOR_CONFIG.snapshotMaxChars);
    } catch (e) {
      // 連續失敗次數（2026-10-08）：偶爾一次是對方網站抖動，連續好幾次才是真的壞了。
      // 記在 fail_streak 欄，信裡分開列，站長才知道哪些要處理、哪些不用理
      const streak = bumpFailStreak_(sheet, headers, i + 1, row);
      errors.push({ text: label + ' ' + url + '：' + e.message, streak: streak });
      continue;
    }

    let oldText = String(row[cSnap] || '');
    // 舊版程式可能把防機器人驗證頁存成了基準（2026-11-03 前沒有偵測）——那不是基準，當成空的重建
    if (botWallMatch_(oldText)) oldText = '';

    if (!oldText) {
      // 第一次抓這個網址：只存基準快照，不通知
      sheet.getRange(i + 1, cSnap + 1).setValue(text);
      // 基準本身就殘缺的話（只抓到導覽列/頁尾），之後每次比對都沒意義——信裡提醒一聲。
      // 照樣存（不存就永遠卡住）；下次抓到完整正文時會走「舊基準不到 1/3」那條自動重建。
      if (countBenefitSignals_(text) === 0) {
        errors.push(label + ' ' + url + '：剛建立的基準快照裡完全沒有「回饋/加碼/%」等字詞，' +
          '疑似只抓到導覽列／頁尾。請人工檢查該列 last_snapshot；抓不到正文可把 fetch_via 改成 jina 再清空重跑');
      }
      resetFailStreak_(sheet, headers, i + 1, row);   // 有存下快照＝這列這次算成功
      if (cChecked >= 0) sheet.getRange(i + 1, cChecked + 1).setValue(now);
      continue;
    }

    // 基準快照與本次落差懸殊（舊的不到新的 1/3）＝ 基準本身有問題，不是網頁真的改了。
    // 常見成因：last_snapshot 是人工貼的片段、或該列從直接抓改走 Jina。
    // 這種情況整頁都會被算成「新增」，AI 一定誤判成大量新活動 → 只重建基準、不通知。
    if (oldText.length * 3 < text.length) {
      sheet.getRange(i + 1, cSnap + 1).setValue(text);
      resetFailStreak_(sheet, headers, i + 1, row);   // 有存下快照＝這列這次算成功
      if (cChecked >= 0) sheet.getRange(i + 1, cChecked + 1).setValue(now);
      rebaselined.push(label + ' ' + url +
        '（舊基準 ' + oldText.length + ' 字 → 本次 ' + text.length + ' 字）');
      continue;
    }

    // 反方向的落差（本次不到舊基準的 1/3）＝ 這次多半沒抓好（渲染失敗、被擋、只回骨架），
    // 不是整頁活動真的下架。這種要當成錯誤回報，而且**絕對不能覆寫 last_snapshot**——
    // 一旦覆寫，好的基準就沒了，下一次會再誤報一次「大量新增」。
    // 若確認是網頁真的整頁改版，人工把該列 last_snapshot 清空即可重建基準。
    if (oldText.length >= 300 && text.length * 3 < oldText.length) {
      // 抓到了但內容殘缺，一樣算失敗——遠銀樂家+卡頁 10/18、10/22 連續撞這條，
      // 不計次的話信裡永遠只是「偶發」，看不出它已經壞好幾週了
      errors.push({ streak: bumpFailStreak_(sheet, headers, i + 1, row), text: label + ' ' + url +
        '：這次只抓到 ' + text.length + ' 字（舊基準 ' + oldText.length +
        ' 字），疑似抓取失敗，已略過並保留原基準。請人工開網頁確認；' +
        '若確實整頁改版，請把該列 last_snapshot 清空後重跑' });
      if (cChecked >= 0) sheet.getRange(i + 1, cChecked + 1).setValue(now);
      continue;
    }

    // 抓取殘缺防呆・訊號詞版（2026-11-03 新增）：
    // 實例：臺灣企銀藝FUN卡官網改版，這次只抓到新版的導覽列＋頁尾，整個正文（指定通路、
    // 6,000 元門檻、注意事項）都沒抓到。上面「字數 1/3」與下面「消失 ≥50% 且新增 <200 字」兩道
    // 都被騙過——新版導覽列變長，字數沒掉那麼多、「新增」也超過 200 字。AI 就把它寫成「移除門檻條件」。
    // 字數會被頁首頁尾灌水，但導覽列幾乎不會有「回饋/加碼/%」這些詞，所以改數訊號詞：
    // 舊版有一定數量、這次卻掉到不到 1/4 → 視為沒抓到正文。處理方式同上：回報錯誤、絕不覆寫基準。
    const oldSignals = countBenefitSignals_(oldText);
    const newSignals = countBenefitSignals_(text);
    if (oldSignals >= MONITOR_CONFIG.signalMinOld &&
        newSignals < oldSignals * MONITOR_CONFIG.signalMinRatio) {
      errors.push({ streak: bumpFailStreak_(sheet, headers, i + 1, row), text: label + ' ' + url +
        '：回饋相關字詞（回饋/加碼/上限/登錄/刷卡金/%）舊基準有 ' + oldSignals + ' 個，這次只剩 ' +
        newSignals + ' 個，疑似只抓到導覽列／頁尾、沒抓到正文（網站改版或分頁內容要靠 JS 載入）。' +
        '已略過並保留原基準，不會誤報成條件移除。請人工開網頁確認；抓不到可把該列 fetch_via 改成 jina。' +
        '若確認銀行真的大幅刪減內容，把該列 last_snapshot 清空後重跑即可' });
      if (cChecked >= 0) sheet.getRange(i + 1, cChecked + 1).setValue(now);
      continue;
    }

    // 這一列專用的關鍵字與雜訊門檻：欄位有填就覆蓋全域設定，留空用 MONITOR_CONFIG
    let rowKeywords = MONITOR_CONFIG.keywords;
    if (cKeywords >= 0) {
      const own = String(row[cKeywords] || '')
        .split(/[,，、]/)
        .map(function (s) { return s.trim(); })
        .filter(function (s) { return s; });
      if (own.length) rowKeywords = own;
    }
    let rowMinDiff = MONITOR_CONFIG.minDiffChars;
    if (cMinDiff >= 0) {
      const n = Number(row[cMinDiff]);
      if (n > 0) rowMinDiff = n;
    }

    // 先濾掉「只是搬移/重新分段」的假差異（refineDiff_ 的註解有完整來由），
    // 關鍵字閘門與雜訊門檻都改用濾過的版本——純粹重排版面從此不會再觸發通知
    const refined = refineDiff_(diffSegments_(oldText, text), oldText, text);
    const changedText = refined.lines.join('\n');

    // 抓取殘缺防呆（2026-08-16 新增，同一次血淚修正）：
    // 舊基準的一大半內容消失、卻幾乎沒有新內容 → 這通常不是銀行砍了半頁，
    // 是這次只抓到「摺疊起來」的版本（注意事項/活動明細常放在展開區或 tab 裡）。
    // 實例：遠東樂家+卡新文字只有舊的 42%（躲過上面 1/3 的門檻），整個「注意事項」
    // 區塊沒抓到，AI 就把它讀成「新戶LINE Pay 活動下架」。
    // 處理方式比照上面那個反方向落差：回報錯誤、**絕不覆寫 last_snapshot**——
    // 一旦把殘缺快照存成基準，好的基準就沒了，下次還會再誤報一次「大量新增」。
    if (refined.removedRatio >= 0.5 && refined.addedChars < 200) {
      errors.push({ streak: bumpFailStreak_(sheet, headers, i + 1, row), text: label + ' ' + url +
        '：舊基準有 ' + Math.round(refined.removedRatio * 100) + '% 的內容在這次抓取中消失，' +
        '而新增內容只有 ' + refined.addedChars + ' 字，疑似只抓到摺疊/未展開的版本（常見於注意事項、活動明細放在展開區）。' +
        '已略過並保留原基準，不會誤報成活動下架。請人工開網頁確認；' +
        '若確認銀行真的砍掉這些內容，把該列 last_snapshot 清空後重跑即可' });
      if (cChecked >= 0) sheet.getRange(i + 1, cChecked + 1).setValue(now);
      continue;
    }

    const hasKeyword = rowKeywords.some(function (k) {
      return changedText.indexOf(k) !== -1;
    });
    // 一般消費／排除頁（2026-10-13）改用「逐詞比對」判斷有沒有變動，不看關鍵字也不看 30 字門檻：
    //   ・排除項目常常只有 2～6 個字（停車場、手搖飲料店），30 字門檻擋得掉
    //   ・名單是一長串頓號列舉，diffSegments_ 會把它切成一小段一小段，不到 8 字的片段直接丟掉
    //     ——在長清單裡加一項「手搖飲料店、」根本不會出現在變動段落裡
    //   ・新增那一項的句子通常不含「一般消費」「不回饋」這種列關鍵字
    // 所以把新舊全文都切成詞，任何一個詞「新增或消失」就算變動，交給一般消費排除分析判斷有沒有影響。
    // 判斷是不是這種頁的規則在 basic-exclusions-extractor.gs（看 keywords 欄）
    const isExclusionRow = typeof basicExIsExclusionRow_ === 'function' && cKeywords >= 0 &&
      basicExIsExclusionRow_(row[cKeywords]);
    const termDiff = isExclusionRow ? exclusionTermDiff_(oldText, text) : null;
    const exclusionChanged = !!(termDiff && termDiff.lines.length);
    // 給 AI 與寫進分頁的變動段落：一般消費頁多附一段逐詞比對，短項目才看得到
    const diffForRow = exclusionChanged
      ? (changedText ? changedText + '\n' : '') + '【逐詞比對】\n' + termDiff.lines.join('\n')
      : changedText;

    if ((changedText.length >= rowMinDiff && hasKeyword) || exclusionChanged) {
      // ① AI 判斷是否實質回饋變動 + 產一句人話摘要（失敗回 null，不擋監控）
      //    連同「真正的新詞/消失詞」一起給——那是程式用字串比對算出來的事實，
      //    比讓 AI 自己從一堆切片裡猜可靠得多（見 refineDiff_）
      const cls = classifyDiff_(diffForRow, text, inboxCardId, bank, oldText, refined);
      // ①b 一般消費排除頁：當場分析這次變動要改名單的哪幾項，寫進同一列「一般消費排除修改」欄。
      //     時間不夠（快撞 6 分鐘上限）就先標「待分析」，這一段結尾或下次監控有空檔時補
      //     （basicExAnalyzePendingChanges_；選單也能手動補）
      let exclusion = '';
      if (isExclusionRow && typeof basicExAnalyzeChangeSafe_ === 'function') {
        exclusion = (Date.now() - startedAt) / 1000 < MONITOR_CONFIG.maxRunSeconds + 60
          ? basicExAnalyzeChangeSafe_(bank, inboxCardId, diffForRow)
          : BASICEX_CHANGE_PENDING;
      }
      const exclusionMatters = exclusion && exclusion.indexOf('無影響') !== 0;
      // ② 純版面/文案的列不進分頁（分頁只留站長真的要處理的東西），但信裡照樣列一行。
      //    一般消費排除有要改的項目時一定寫進分頁——站長要在那一列刪行、填 V
      const cosmetic = MONITOR_CONFIG.skipCosmeticRows && isCosmeticChange_(cls) && !exclusionMatters;
      if (!cosmetic) {
        appendToInbox_(ss, {
          time: now,
          cardId: inboxCardId,   // 單卡＝card_id；多卡頁＝cards 清單，下游解析靠這一欄當卡片線索
          bank: bank,
          url: url,
          diffText: diffForRow,
          oldText: oldText,
          newText: text,
          cls: cls,
          exclusion: exclusion
        });
        inboxWrites++;
      }
      alerts.push({
        cardId: inboxCardId,
        label: label,
        bank: (!isBankPage && cardId) ? bank : '',   // 多卡頁的 label 已含銀行名，不再重複掛括號
        url: url,
        diffText: diffForRow.slice(0, 300),
        cls: cls,
        exclusion: exclusion,
        cosmetic: cosmetic   // true＝只在信裡出現，沒寫進「2-變動通知」
      });
    }

    // 不論是不是事件，都把快照更新成最新版
    sheet.getRange(i + 1, cSnap + 1).setValue(text);
    resetFailStreak_(sheet, headers, i + 1, row);   // 有存下快照＝這列這次算成功
    if (cChecked >= 0) sheet.getRange(i + 1, cChecked + 1).setValue(now);
  }

  // 這一段還有空檔就補分析之前標「待分析」的一般消費排除列（時間不夠時寫的，見上面 ①b）
  if (typeof basicExAnalyzePendingChanges_ === 'function') {
    try { basicExAnalyzePendingChanges_(ss, startedAt, MONITOR_CONFIG.maxRunSeconds); }
    catch (e) { errors.push('一般消費排除補分析失敗：' + e.message); }
  }

  // 分隔線代表「一輪監控到此結束」，所以要等整份清單真的跑完才畫，不能每一段各畫一條。
  // 累計寫入數存在指令碼屬性裡，因為前面幾段的 inboxWrites 早就隨執行結束消失了。
  const roundWrites = (Number(props.getProperty(WATCHLIST_WRITES_KEY)) || 0) + inboxWrites;

  let resume = null;
  if (stopReason) {
    // 還有列沒跑：把進度存好（游標已在迴圈裡寫過了），再依停止原因決定剩下的什麼時候跑
    props.setProperty(WATCHLIST_CHUNK_KEY, String(chunkNo));
    props.setProperty(WATCHLIST_WRITES_KEY, String(roundWrites));
    props.setProperty(WATCHLIST_MODE_KEY, stopReason);
    if (stopReason === 'cap') {
      // 主動節流：**不排接力**，剩下的留給下一次排程觸發器（這才是「一週分兩天跑」）。
      // 連續看錶段數歸零——這一段是照設定正常收工的，不該算進無限接力的防呆計數。
      props.deleteProperty(WATCHLIST_CLOCK_CHUNK_KEY);
      resume = { mode: 'cap', chunk: chunkNo, remaining: remaining, rows: processed };
    } else {
      resume = scheduleWatchlistResume_(props, chunkNo, remaining, processed);
    }
  } else {
    // 整份清單跑完了：畫分隔線、清掉所有分段狀態，下次排程觸發器就是乾淨的從頭跑
    if (roundWrites && MONITOR_CONFIG.drawRoundSeparator) markInboxRoundEnd_(ss);
    clearResumeState_(props);
  }

  // 分段之後「有東西才寄」，每一段各寄一封（信裡會標第幾段與還剩幾列）。
  // 刻意不把 alerts 累積到指令碼屬性再一次寄：單一屬性值上限 9KB，摘要＋變動段落很容易撐爆，
  // 寧可多收幾封信也不要弄丟通知。
  // 只是「這段跑完、兩分鐘後接續」而沒有任何變動 → 不寄（否則一輪會洗進來好幾封空信）；
  // 但接力被喊停（resume.stopped）一定要寄，那是站長需要動手處理的狀況。
  if (alerts.length || errors.length || rebaselined.length || (resume && resume.stopped)) {
    sendDigest_(alerts, errors, rebaselined, skipped, resume);
  }
}

/************** 分段執行的工具函數（2026-09-11） **************/

// 這一段要從 data 的第幾個 index 開始。回傳 1 ＝從頭跑。
// 過期判定是關鍵：每週排程觸發器叫醒時，若還撿著上一輪的舊游標，清單前半段會被整段跳過
// 而且完全沒有跡象——那比超時失敗更糟（會靜悄悄地漏掉變動）。
function readResumeCursor_(props, dataLength) {
  const raw = Number(props.getProperty(WATCHLIST_CURSOR_KEY));
  if (!raw || raw < 1 || raw >= dataLength) return 1;
  const at = Number(props.getProperty(WATCHLIST_CURSOR_AT_KEY));
  if (!at) return 1;
  // 有效期看上一段是怎麼停的：看錶煞車是分鐘級的接力（60 分鐘），
  // 列數節流本來就是要跨天等下次排程觸發器（10 天）。詳見常數上方的註解。
  const ttl = props.getProperty(WATCHLIST_MODE_KEY) === 'cap'
    ? WATCHLIST_CAP_CURSOR_TTL_MINUTES
    : WATCHLIST_CURSOR_TTL_MINUTES;
  if ((Date.now() - at) / 60000 > ttl) return 1;   // 太舊＝不是接續，是新的一輪
  return raw;
}

// 排一個「N 分鐘後跑一次 checkWatchlist」的一次性觸發器，並把 uniqueId 存起來給下一段清除。
// 回傳給 sendDigest_ 用的說明物件；達到段數上限或設定關閉時回傳 stopped 說明（不排接力）。
function scheduleWatchlistResume_(props, chunkNo, remaining, rows) {
  const base = { mode: 'clock', remaining: remaining, chunk: chunkNo, rows: rows };
  if (!MONITOR_CONFIG.resumeAfterMinutes) {
    base.stopped = '自動接續已關閉（resumeAfterMinutes = 0），剩下的要人工再 Run 一次';
    return base;
  }
  // 只有「被看錶煞車停的」才算進防呆計數——列數節流是照設定正常收工，不該把額度算到它頭上
  const clockChunks = (Number(props.getProperty(WATCHLIST_CLOCK_CHUNK_KEY)) || 0) + 1;
  props.setProperty(WATCHLIST_CLOCK_CHUNK_KEY, String(clockChunks));
  if (clockChunks >= MONITOR_CONFIG.maxResumeChunks) {
    // 防無限接力：正常清單不該需要這麼多段，走到這裡通常代表有一列每次都把執行撞爆。
    // 停手並把狀態清乾淨，下次排程觸發器從頭開始，不要讓它繼續燒每日 90 分鐘的額度。
    clearResumeState_(props);
    base.stopped = '已連續 ' + MONITOR_CONFIG.maxResumeChunks + ' 段被 6 分鐘上限煞車，停止自動接續。' +
                   '請檢查是不是有某一列特別慢（Jina 渲染逾時的頁最常見），' +
                   '或把該列的 check_days 調大／active 改 FALSE；' +
                   '也可以設 MONITOR_CONFIG.maxRowsPerRun 改成分次跑';
    return base;
  }
  const trigger = ScriptApp.newTrigger('checkWatchlist')
    .timeBased()
    .after(MONITOR_CONFIG.resumeAfterMinutes * 60 * 1000)
    .create();
  props.setProperty(WATCHLIST_TRIGGER_KEY, trigger.getUniqueId());
  base.minutes = MONITOR_CONFIG.resumeAfterMinutes;
  return base;
}

// 刪掉存下來的那一個接力觸發器。⚠️ 只認 uniqueId，不做任何模糊比對——理由見 checkWatchlist 開頭。
function clearResumeTrigger_(props) {
  const id = props.getProperty(WATCHLIST_TRIGGER_KEY);
  if (!id) return;
  const all = ScriptApp.getProjectTriggers();
  for (let i = 0; i < all.length; i++) {
    if (all[i].getUniqueId() === id) { ScriptApp.deleteTrigger(all[i]); break; }
  }
  props.deleteProperty(WATCHLIST_TRIGGER_KEY);
}

// 一輪跑完（或放棄接力）時把分段狀態全部清掉
function clearResumeState_(props) {
  props.deleteProperty(WATCHLIST_CURSOR_KEY);
  props.deleteProperty(WATCHLIST_CURSOR_AT_KEY);
  props.deleteProperty(WATCHLIST_CHUNK_KEY);
  props.deleteProperty(WATCHLIST_WRITES_KEY);
  props.deleteProperty(WATCHLIST_MODE_KEY);
  props.deleteProperty(WATCHLIST_CLOCK_CHUNK_KEY);
}

// 多行字串的第一行（去頭尾空白）。摘要的第一行是刻意設計成「能獨立成句的重點」，
// 公開摘要預填、信件標題這類「只放得下一句」的地方都用它。
function firstLine_(s) {
  return String(s == null ? '' : s).split('\n')[0].trim();
}

/************** 純版面/文案變動的判定（決定要不要寫進分頁） **************/
// 站長的原話：「摘要是『純版面/文案調整或改寫，回饋未變』的，能不能直接不列出給我」。
// 這種列他不會處理、卻會一直把分頁撐長，所以直接不寫。
//
// 判定刻意保守——只要有一點點「可能是實質變動」的跡象就留著寫進分頁：
//   ・AI 沒分類成功（cls 是 null）→ 一律寫（沒人判讀過的東西不能丟）
//   ・material=true → 一律寫
//   ・信心「低」→ 一律寫（prompt 明講「不確定就填低」，那是 AI 自己舉手說沒把握）
//   ・變動類型只要出現「改寫搬移／其他」以外的任何一個（回饋率、上限、通路、條件、期間、
//     新增活動、活動下架、新戶禮）→ 一律寫。material 與 change_types 打架時以 change_types 為準
// 剩下的（material=false ＋ 信心高/中 ＋ 類型全是改寫搬移/其他）才算純版面。
function isCosmeticChange_(cls) {
  if (!cls) return false;
  if (cls.material) return false;
  if (String(cls.confidence || '').trim() === '低') return false;
  const harmless = ['改寫搬移', '其他'];
  const types = cls.change_types || [];
  for (let i = 0; i < types.length; i++) {
    if (harmless.indexOf(String(types[i]).trim()) < 0) return false;
  }
  return true;
}

/************** 每輪監控結尾畫一條分隔線 **************/
// 為什麼要有：分頁是只增不減的 log，每輪寫進去幾列後，下一輪又接著寫，
// 日期時間欄要一格一格對才知道哪幾列是同一批。最後一列補一條粗底線＝天然的批次分隔。
// 只畫底線、不動任何值；下一輪寫進來的新列在線的下面，所以線永遠落在兩批之間。
function markInboxRoundEnd_(ss) {
  try {
    const sheet = ss.getSheetByName(MONITOR_CONFIG.inboxSheet);
    if (!sheet) return;
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return;   // 只有表頭
    sheet.getRange(lastRow, 1, 1, Math.max(sheet.getLastColumn(), 1))
      .setBorder(null, null, true, null, null, null,
        '#5f6368', SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
  } catch (e) {
    // 畫線失敗不該讓整輪監控算失敗——資料早就寫進去了，少一條線而已
    console.error('markInboxRoundEnd_ 失敗：' + e.message);
  }
}

/************** 欄位小工具（cards / watch_type / 顯示名稱） **************/
// 逗號分隔清單 → 陣列。半形逗號、全形逗號、頓號都吃；空值回空陣列（欄位不存在時也走這裡）
function splitList_(raw) {
  return String(raw || '')
    .split(/[,，、]/)
    .map(function (s) { return s.trim(); })
    .filter(function (s) { return s; });
}

// watch_type：card＝單卡權益頁、bank＝多卡公告／一般消費頁。
// 留空或填了看不懂的值 → 依 card_id 有沒有填自動推斷，不報錯（表格還沒整理好也要能跑）
function resolveWatchType_(raw, cardId) {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'card' || v === 'bank') return v;
  return cardId ? 'card' : 'bank';
}

// 通知信／錯誤訊息裡這一列叫什麼：有 card_id 就用 card_id，
// 沒有就用「<銀行> 一般消費/公告頁」——多卡頁本來就不該有 card_id，不是缺漏
function buildRowLabel_(cardId, bank) {
  if (cardId) return cardId;
  if (bank) return bank + ' 一般消費/公告頁';
  return '一般消費/公告頁';
}

/************** 抓網頁 → 只留人看得到的正文 **************/
// fetchVia：''/'auto' = 先直接抓、失敗走 Jina 備援；'jina' = 一律走 Jina；'direct' = 只直接抓
function fetchPageText_(url, fetchVia) {
  if (fetchVia === 'jina') return fetchViaJina_(url);
  try {
    return fetchDirect_(url);
  } catch (e) {
    if (fetchVia === 'direct' || !MONITOR_CONFIG.jinaFallback) throw e;
    try {
      return fetchViaJina_(url);
    } catch (e2) {
      throw new Error('直接抓失敗（' + e.message + '），Jina 備援也失敗（' + e2.message +
        '）。若持續失敗，建議改監控該銀行的公告列表頁');
    }
  }
}

function fetchDirect_(url) {
  const res = UrlFetchApp.fetch(url, {
    muteHttpExceptions: true,
    followRedirects: true,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
    }
  });
  const code = res.getResponseCode();
  if (code >= 400) throw new Error('HTTP ' + code);

  let html = res.getContentText();
  // PDF（2026-12-13）：直接抓只會拿到壓縮過的二進位亂碼，而且亂碼又長又不像驗證頁，
  // 會被當成正常內容存成 last_snapshot、之後每次改版都寄一大片看不懂的差異。
  // 丟錯 → fetch_via 留空時自動改走 Jina（Jina 會把 PDF 轉成文字）
  if (isPdfResponse_(res, html)) {
    throw new Error('這是 PDF 檔，直接抓只會拿到亂碼，該列 fetch_via 請填 jina');
  }
  html = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#?\w+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (html.length < 100) {
    throw new Error('抓到的正文太短（' + html.length + ' 字），可能是動態網頁或被擋');
  }
  const wall = botWallMatch_(html);
  if (wall) {
    // 丟錯才會走 Jina 備援（fetch_via 留空/auto 時）；也確保驗證碼頁永遠不會被存成 last_snapshot
    throw new Error('被網站的防機器人機制擋下，回的是驗證頁（「' + wall + '」）');
  }
  return html;
}

function isPdfResponse_(res, body) {
  if (/^\s*%PDF-/.test(String(body || '').slice(0, 20))) return true;
  try {
    const h = typeof res.getHeaders === 'function' ? (res.getHeaders() || {}) : {};
    return /pdf/i.test(String(h['Content-Type'] || h['content-type'] || ''));
  } catch (e) {
    return false;
  }
}

/************** 只取文件裡的一段（section_start / section_end，2026-12-13） **************/
// 用途：一份 PDF／一個頁面塞了很多張卡的條款，一列只想盯其中一張卡的那段。
// 比對時忽略空白：PDF 轉文字常在字與字之間插空白或斷行（「注意事 項」），照原文抄的句子也要對得上。
// 找不到就丟錯——當成抓取失敗處理（不覆寫 last_snapshot），不要默默退回整份文件：
// 那會把整本存成基準，下次找到段落時又變成「大量內容消失」。
function extractSection_(text, startRaw, endRaw) {
  const src = String(text || '');
  let from = 0;
  let startAt = 0;
  if (startRaw) {
    const anchors = String(startRaw).split(/\s*>>\s*/).map(function (s) { return s.trim(); })
      .filter(function (s) { return s; });
    for (let k = 0; k < anchors.length; k++) {
      const m = findLoose_(src, anchors[k], from);
      if (!m) {
        throw new Error('section_start 找不到「' + anchors[k] + '」' +
          (k > 0 ? '（在「' + anchors[k - 1] + '」之後）' : '') +
          '：文件可能改版換了標題，打開原文找新的句子更新 section_start');
      }
      startAt = m.index;
      from = m.index + m.length;
    }
  }
  let endAt = src.length;
  if (endRaw) {
    const m = findLoose_(src, endRaw, from);
    if (!m) {
      throw new Error('section_end 找不到「' + endRaw + '」（在段落開頭之後）' +
        '：文件可能改版換了下一段的標題，打開原文找新的句子更新 section_end');
    }
    endAt = m.index;
  }
  return src.slice(startAt, endAt).trim();
}

// 在 text 的 from 之後找 needle，needle 與 text 的空白都不算。回傳 { index, length }（原文位置）或 null
function findLoose_(text, needle, from) {
  const chars = Array.from(String(needle || '').replace(/\s+/g, ''));
  if (!chars.length) return null;
  const re = new RegExp(chars.map(function (c) {
    return c.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
  }).join('\\s*'), 'g');
  re.lastIndex = from || 0;
  const m = re.exec(text);
  return m ? { index: m.index, length: m[0].length } : null;
}

/************** 防機器人驗證頁偵測（2026-11-03） **************/
// 實例：臺灣企銀官網改版後，直接抓拿到 F5 防火牆的驗證碼頁——HTTP 200、長度過 100 字，
// 舊程式把它當正常內容存成 last_snapshot，而且因為「沒失敗」根本不會改走 Jina 備援。
// 驗證頁的特徵句很固定，認得出來就當成抓取失敗處理。
// 只比對頁面**前 600 字**：真的權益頁正文不會一開頭就講驗證碼，避免正文裡碰巧出現「Access Denied」誤判。
// 遇到新的驗證頁樣式，把特徵句加進這個清單即可。
const BOT_WALL_PATTERNS = [
  /testing whether you are a human/i,          // F5 BIG-IP ASM（臺灣企銀）
  /What code is in the image/i,                // F5 驗證碼
  /Your support ID is/i,                       // F5 / Imperva 拒絕頁
  /Request Rejected/i,                         // F5 拒絕頁
  /Just a moment\.\.\./i,                       // Cloudflare 驗證
  /Attention Required!? \| Cloudflare/i,        // Cloudflare 封鎖
  /Checking your browser before accessing/i,   // Cloudflare 舊版
  /Incapsula incident ID/i,                    // Imperva
  /請(完成|進行)(安全|人機)驗證|驗證您是真人|您的請求已被拒絕/
];
function botWallMatch_(text) {
  const head = String(text || '').slice(0, 600);
  for (let i = 0; i < BOT_WALL_PATTERNS.length; i++) {
    const m = head.match(BOT_WALL_PATTERNS[i]);
    if (m) return m[0];
  }
  return '';
}

/************** 連續抓取失敗次數（1-監控清單 的 fail_streak 欄，程式自己維護） **************/
const FAIL_STREAK_HEADER = 'fail_streak';
const FAIL_STREAK_ALERT = 3;   // 連續失敗幾次以上算「持續失敗」，信裡要站長處理

// 回傳這次之後的連續失敗次數。欄不存在就補在最右邊（照欄名找欄，加欄不影響其他欄）
function bumpFailStreak_(sheet, headers, rowNo, row) {
  let c = headers.indexOf(FAIL_STREAK_HEADER);
  if (c < 0) {
    c = headers.length;
    sheet.getRange(1, c + 1).setValue(FAIL_STREAK_HEADER);
    headers.push(FAIL_STREAK_HEADER);
  }
  const n = (parseInt(row[c], 10) || 0) + 1;
  sheet.getRange(rowNo, c + 1).setValue(n);
  return n;
}

function resetFailStreak_(sheet, headers, rowNo, row) {
  const c = headers.indexOf(FAIL_STREAK_HEADER);
  if (c >= 0 && row[c] !== '' && row[c] != null) sheet.getRange(rowNo, c + 1).setValue('');
}

/************** 備援：透過 Jina Reader 抓（處理 JS 動態網頁與部分擋機器人的站） **************/
// 原理：把網址接在 https://r.jina.ai/ 後面，Jina 會用真的瀏覽器開這一頁、等 JS 跑完，
// 回傳純文字。免申請可直接用；有金鑰（指令碼屬性 JINA_API_KEY）額度更高。
// ⚠️ 2026-10-08：聯邦（ubot）幾頁反覆回空殼——頁面先出導覽列、內容晚一步才用 JS 補上，
//    Jina 預設抓得太早。第一次拿到空殼時，改用「真瀏覽器、等頁面載完（最多 30 秒）、不吃快取」
//    再抓一次；第二次還是空殼才算失敗。只有空殼時才多花這一次 Jina 額度。
function fetchViaJina_(url) {
  try {
    return fetchViaJinaOnce_(url, false);
  } catch (e) {
    // 空殼或防機器人頁都值得用「真瀏覽器、等載完、不吃快取」再試一次（後者有時是 Jina 快取到的舊驗證頁）
    if (!/空殼|防機器人/.test(e.message)) throw e;
    return fetchViaJinaOnce_(url, true);
  }
}

function fetchViaJinaOnce_(url, slow) {
  const headers = { 'X-Return-Format': 'text' };  // 只要純文字，不要 markdown 連結雜訊
  if (slow) {
    headers['X-Engine'] = 'browser';
    headers['X-Timeout'] = '30';
    headers['X-No-Cache'] = 'true';
  }
  const key = PropertiesService.getScriptProperties().getProperty('JINA_API_KEY');
  if (key) headers['Authorization'] = 'Bearer ' + key;

  const res = UrlFetchApp.fetch('https://r.jina.ai/' + url, {
    muteHttpExceptions: true,
    headers: headers
  });
  const code = res.getResponseCode();
  if (code >= 400) throw new Error('Jina HTTP ' + code);

  const text = res.getContentText().replace(/\s+/g, ' ').trim();

  // Jina 有一種「假成功」：HTTP 200，但正文渲染失敗，只回一段標頭
  //   Title: … URL Source: … Published Time: … Markdown Content: undefined
  // 這串超過 100 字，會騙過長度檢查、被當成「整頁活動都消失」寫回 last_snapshot，
  // 下一次再變成「大量新增」。所以要先剝掉標頭、只看真正的內文長度。
  const body = jinaBodyOnly_(text);
  if (body === 'undefined' || body.length < 100) {
    throw new Error('Jina 回傳空殼（內文只有 ' + body.length + ' 字：「' +
      body.slice(0, 40) + '」）' + (slow ? '，等 30 秒重抓也一樣' : '') +
      '，這一頁渲染失敗。請稍後重跑，或把該列 fetch_via 改回 direct');
  }
  const wall = botWallMatch_(body);
  if (wall) {
    throw new Error('Jina 也被網站的防機器人機制擋下（「' + wall + '」）' +
      (slow ? '，用真瀏覽器重抓也一樣' : '') + '。這家銀行擋自動抓取，見通知信建議');
  }
  return text;
}

// 剝掉 Jina Reader 的固定標頭（Title / URL Source / Published Time / Markdown Content:），只留內文
function jinaBodyOnly_(text) {
  const m = text.match(/Markdown Content:\s*([\s\S]*)$/);
  if (m) return m[1].trim();
  return text.replace(/^Title:\s*[\s\S]*?URL Source:\s*\S+\s*/, '').trim();
}

/************** 回饋訊號詞計數（抓取殘缺防呆用，2026-11-03） **************/
// 權益頁正文一定滿是這些詞；導覽列、頁尾、客服電話幾乎一個都沒有。
// 所以「訊號詞數量驟降」比「字數驟降」更能分辨「沒抓到正文」——字數會被改版後變長的頁首頁尾灌水。
function countBenefitSignals_(text) {
  const m = String(text || '').match(/回饋|加碼|上限|登錄|刷卡金|[%％]/g);
  return m ? m.length : 0;
}

/************** 比對新舊：回傳「新增的句子」與「消失的句子」 **************/
function diffSegments_(oldText, newText) {
  const MAX_SEG = 160;
  const split = function (t) {
    const out = [];
    t.split(/(?<=[。！？!?；;])|\n/).forEach(function (s) {
      s = s.trim();
      if (!s) return;
      if (s.length <= MAX_SEG) {
        if (s.length >= 8) out.push(s);
        return;
      }
      // 標點稀疏的頁面（表格、Notion 匯出的活動列表）整頁只有寥寥幾個句號，
      // 不再切的話全頁會變成一個大段落 → 動一個字就整頁算「換掉」，AI 只能回「整頁改版」。
      // 先用次級標點切，還是太長就沿空白切成小塊，讓變動能定位到局部。
      s.split(/(?<=[，,、：:）)】」])/).forEach(function (p) {
        p = p.trim();
        while (p.length > MAX_SEG) {
          let cut = p.lastIndexOf(' ', MAX_SEG);
          if (cut < 40) cut = MAX_SEG;
          const head = p.slice(0, cut).trim();
          if (head.length >= 8) out.push(head);
          p = p.slice(cut).trim();
        }
        if (p.length >= 8) out.push(p);
      });
    });
    return out;
  };
  // 比對用的鍵：把空白全部拿掉。銀行改個 HTML 標籤就會讓同一句多／少一個空格
  // （實例：「中薯券一張 <活動詳情>」→「中薯券一張<活動詳情>」），內容一字未變卻被
  // 算成一增一減、觸發通知，AI 只能回「純版面調整」。fetchDirect_ 的 \s+→' ' 只能
  // 統一空白「種類」，管不到空格「有無」，所以要在比對層擋掉這一類雜訊。
  // 顯示仍用原文（Map 存 鍵→第一次出現的原文），信裡看到的還是實際句子。
  // 兩個已知取捨：① 英文單字間的空白也會被忽略（LINE Bank／LINEBank 視為同句）；
  // ② 上面 8 字門檻量的是含空白長度，所以 6~8 字的極短段落若空格數變了仍可能出現幽靈差異
  //    ——實際頁面的段落遠長於 8 字，不為這個角落改動上面那段切法。
  const indexByKey = function (segs) {
    const map = new Map();
    segs.forEach(function (s) {
      const k = s.replace(/\s+/g, '');
      if (!map.has(k)) map.set(k, s);
    });
    return map;
  };
  const oldMap = indexByKey(split(oldText));
  const newMap = indexByKey(split(newText));

  const added = [];
  newMap.forEach(function (s, k) { if (!oldMap.has(k)) added.push('＋ ' + s); });
  const removed = [];
  oldMap.forEach(function (s, k) { if (!newMap.has(k)) removed.push('－ ' + s); });

  return { added: added, removed: removed };
}

/************** 一般消費／排除頁專用：逐詞比對（2026-10-13） **************/
// 把新舊全文沿頓號、逗號、括號、句號、空白切成詞，回傳「新增的詞／消失的詞」。
// 跟 diffSegments_ 不同：不管順序與分段，只要名單上多一項或少一項（哪怕只有 2 個字）就抓得到；
// 純粹搬移、重排不會產生差異。純數字／日期（更新時間、瀏覽次數）不算，避免每週假警報。
function exclusionTermDiff_(oldText, newText) {
  const SPLIT = /[●·・、，,；;：:／/｜|。！？!?\n\r（）()「」『』【】\[\]<>《》"“”']|\s+/;
  const NOISE = /^[\d０-９\s\/\-:.．年月日時分秒%％~～]+$/;
  const units = function (t) {
    const set = {};
    String(t || '').split(SPLIT).forEach(function (u) {
      u = u.trim();
      if (u.length >= 2 && u.length <= 40 && !NOISE.test(u)) set[u] = true;
    });
    return set;
  };
  const a = units(oldText), b = units(newText);
  const added = Object.keys(b).filter(function (u) { return !a[u]; });
  const removed = Object.keys(a).filter(function (u) { return !b[u]; });
  const lines = added.slice(0, 60).map(function (u) { return '＋ 詞：' + u; })
    .concat(removed.slice(0, 60).map(function (u) { return '－ 詞：' + u; }));
  return { added: added, removed: removed, lines: lines };
}

/************** 濾掉「只是搬移／重新分段」的假差異（2026-08-16 血淚修正） **************/
// 【為什麼要有這一層】2026-08-16 站長抽查遠東樂家+卡，發現摘要寫的三件事全部不屬實：
// 「新增多個指定通路」（通路一個都沒變）、「新戶LINE Pay 5%下架」（活動還在）、
// 「新增海外指定地區加碼」（舊版就有）。追下去才發現不是 AI 亂編，是**餵給它的材料本來就是錯的**：
//
//   上面 diffSegments_ 是「切段 → 比對整段字串」。商店清單那種沒有句號、只用「●」分隔的長列表，
//   會落到「每 160 字沿空白硬切」那條路。銀行把母嬰百貨那組搬到清單前面之後，**每一刀的位置全變了**，
//   於是每個切片都成了「舊版沒有的新字串」→ 8 行假新增、99 行假消失。
//   AI 看到一堆 ＋ 行裡有商店名，當然會說「新增了這些通路」——它無從得知這些店舊版全都有。
//
// 【解法】不比整段，比「詞」。把每一行沿 ●、·、、、，、／、空白 切成詞，逐一去對方全文裡找：
//   ・一行裡**每個詞對方都有** → 純粹是搬移/重切，整行丟掉
//   ・有任何一個詞是對方沒有的 → 保留該行，並把那些「真正的新詞」單獨挑出來給 AI
//
// 【為什麼門檻是「零新詞才丟」而不是「新詞佔比低就丟」】
//   後者看起來更能降噪，但有漏判風險：長清單裡偷加一家新店，新詞佔比只有 1/40，會被當成雜訊丟掉。
//   實測（遠東樂家+卡真實案例）兩者的降噪效果一樣（＋ 行 8→1），所以取零風險的那個。
//   已用「在長清單裡塞一家假店」驗證過保守版仍抓得到。
function refineDiff_(diff, oldText, newText) {
  const key = function (s) { return String(s || '').replace(/\s+/g, ''); };
  const oldKey = key(oldText), newKey = key(newText);
  // 詞的切法：商店清單就是靠這些符號排版的；長度 <2 的碎片（單字、標點）不算詞
  const unitsOf = function (line) {
    return line.replace(/^[＋－]\s*/, '')
      .split(/[●·・、，,；;：:／/｜|]|\s{1,}/)
      .map(key)
      .filter(function (u) { return u.length >= 2; });
  };

  const sift = function (lines, otherKey) {
    const kept = [], novel = [];
    lines.forEach(function (line) {
      const us = unitsOf(line);
      if (!us.length) return;                       // 切不出詞（純標點）→ 沒有資訊量
      const fresh = us.filter(function (u) { return otherKey.indexOf(u) === -1; });
      if (!fresh.length) return;                    // 每個詞對方都有 → 只是搬移
      kept.push(line);
      fresh.forEach(function (u) { if (novel.indexOf(u) === -1) novel.push(u); });
    });
    return { lines: kept, novel: novel, chars: kept.reduce(function (a, l) { return a + key(l).length; }, 0) };
  };

  const a = sift(diff.added, oldKey);
  const r = sift(diff.removed, newKey);
  return {
    lines: a.lines.concat(r.lines),
    addedNovel: a.novel, removedNovel: r.novel,
    addedChars: a.chars, removedChars: r.chars,
    // 消失量佔舊全文的比例——用來判斷「這次是不是根本沒抓完整」
    removedRatio: oldKey.length ? (r.chars / oldKey.length) : 0
  };
}

/************** ① AI 分類：這次變動是不是「實質回饋變動」＋一句人話摘要 **************/
// 依賴同專案 benefits-parser.gs 的 callGemini_；沒貼或 API 失敗都回 null（不擋監控，照樣寄信）
// ⚠️ 2026-08-16 起多收兩個參數：oldFullText 與 refined（refineDiff_ 的產出）。
//    在那之前 AI **物理上沒辦法**驗證「這個＋段落是不是舊版本來就有」——它只拿得到新版全文，
//    prompt 卻要求它判斷新增與否，等於逼它猜。遠東樂家+卡那次三個誤判全出在這裡。
function classifyDiff_(changedText, newFullText, cardId, bank, oldFullText, refined) {
  if (typeof callGemini_ !== 'function') return null;
  try {
    const sys = [
      '你是台灣信用卡權益監控助手。我給你某張卡官網頁面「這次偵測到的新增(＋)與消失(－)段落」以及「新版全文」，你判斷是否為「實質回饋變動」並用一句人話摘要。',
      '【實質回饋變動 material=true】會改變持卡人實際能拿多少：回饋率、回饋上限、加碼通路增減、達成條件(登錄/自動扣繳/門檻金額)、活動新增或到期下架、新戶首刷禮、續期/延期/縮期。',
      '【非實質 material=false】純版面/文案/錯字/免責法律樣板/導覽列/日期格式/同段落改寫或搬移，不影響回饋。',
      '⚠️ 判斷「活動下架」要非常謹慎：－(消失)的段落常常只是「改寫、搬移、重新排版」，不代表活動取消。判「下架/改版」前，先在下方【新版全文】搜尋該回饋是否還在——若還找得到（只是換句話說或移到別處），就【不是下架】，可能只是改寫(material 依實際回饋數字有無變化而定)。',
      '⚠️ 反過來也要抓「真的新增」：若＋段落裡有「舊版完全沒有的全新卡片/銀行/活動/回饋率」（不是把舊內容換句話說），那就是實質新增 material=true、change_types 含「新增活動」——不要因為頁面同時有大量改版雜訊，就把夾在裡面的真新增一起當成改寫漏掉。整頁重排的聚合頁（如多家卡片列表）尤其要留意有沒有多出新的一批。',
      '',
      '【⚠️ 判新增/下架之前，先看「程式算出來的新詞/消失詞」】',
      'D1. 下面會給你兩份清單，那是**程式用字串比對算出來的事實**，不是推測：',
      '    「真正新出現的詞」＝在舊版全文裡完全找不到的詞；「真正消失的詞」＝在新版全文裡完全找不到的詞。',
      'D2. ⛔【最常見的誤判】＋段落裡出現商店名/活動名，**不等於**它是新增的。',
      '    網頁把清單重新排序或換個分段方式，就會讓整段變成「＋」，但那些店舊版全都有。',
      '    ✅ 正確做法：某個東西要說「新增」，它**必須出現在「真正新出現的詞」清單裡**；不在清單裡就是舊版本來就有，不要說新增。',
      '    同理，要說「下架/取消」，該活動的關鍵詞必須出現在「真正消失的詞」清單裡。',
      'D3. 兩份清單都空 → 這次只是排版變動，material=false。',
      'D4. 若「真正消失的詞」多到像是整個區塊不見（例如整段注意事項、整組活動說明），',
      '    但新版全文裡看不出對應的新內容 → 那多半是**這次沒抓到完整頁面**（摺疊區/tab 沒展開），',
      '    不是活動下架。這種請在 summary 明說「疑似頁面未完整抓取」、material=false、confidence=低。',
      '',
      '【summary 怎麼寫】（2026-08-16 站長回報「太沒具體資訊，無法判斷是不是真的新增」後重寫）',
      'S0. 格式：**第一行一句話講重點，第二行起列具體內容**。程式會拿第一行去預填「公開摘要」，所以第一行要能獨立成句。',
      'S1. ⛔【最重要：不准用模糊量詞代替內容】「新增多個指定通路」「新增指定地區加碼」這種寫法資訊量是零——',
      '    站長看了還是得自己回官網讀一遍，等於這個摘要沒作用。寫下「多個/若干/部分/一些/幾家」之前先問自己「是哪些？」，',
      '    然後把**實際名稱**寫出來。最多列 10 個，超過就寫「…等 N 家」。地區、通路、卡別、商店名一律適用。',
      '    ❌ 生活禮遇3.5%加碼回饋新增多個指定通路',
      '    ✅ 生活禮遇 3.5% 加碼（每期每戶上限 200 元）新增 12 家指定商店',
      '       新增：卡多摩嬰童館、宜兒樂婦嬰用品、營養銀行、麗兒采家、IKEA、環球購物中心、秀泰生活、故宮博物院(南北院)、躍獅連鎖藥局、媽咪樂居家服務、潔客幫、台灣蔦屋',
      'S2. 【原文沒寫就明說沒寫】舉不出具體名稱時，寫「原文未列出〈X〉」並把 confidence 降到「低」。',
      '    ⛔ 絕不可以用「指定地區」「指定通路」這種詞，去代替你其實沒在原文讀到的內容——那會讓站長以為你查證過。',
      '    ❌ 新增2026下半年海外指定地區加碼滿額活動最高3.5%回饋',
      '    ✅ 新增 2026 下半年國外加碼滿額活動，最高 3.5%（原文未列出適用地區與門檻，需回官網確認）',
      'S3. 【權益類要講清楚「是什麼權益」】機場貴賓室／接送／保險／禮遇這類，只寫「新增某某權益」等於沒寫。',
      '    要帶出：〈次數或額度〉〈適用範圍〉〈達成條件〉——照原文實際內容填，原文沒有的就依 S2 明說。',
      '    ❌ 新增明確的機場貴賓室服務權益',
      '    ✅ 新增機場貴賓室權益：〈每年 N 次〉〈適用哪些機場/貴賓室〉，〈需達成什麼條件〉',
      'S4. 【新戶／門檻類活動一定要帶條件】新戶活動幾乎都有條件，只寫獎勵金額就是講一半。',
      '    要帶出：新戶定義、消費門檻與期限、需不需要登錄或線上申辦。',
      '    ❌ 遠東商銀樂家+卡、快樂卡、樂行卡、我的卡等新增新戶大禮包350元刷卡金',
      '    ✅ 樂家+卡、快樂卡、樂行卡、我的卡新增新戶大禮包 350 元刷卡金',
      '       條件：〈新戶定義〉、〈核卡後多久內消費滿多少〉、〈是否需線上申辦/登錄〉',
      'S5. ⛔【不要寫「沒有變的部分」】摘要只講變了什麼。「其餘為文案改寫」「回饋內容未變」這類句子一律刪掉，',
      '    它們佔位置又不幫助判斷（material=false 的那一句除外，見 S6）。',
      '    ❌ 新增機場貴賓室權益，其餘機場接送與尊寵禮遇為文案改寫或拆分，回饋內容未變',
      '    ✅ 新增機場貴賓室權益：〈內容〉',
      'S6. 有數字一律寫「X→Y」（如 上限 300→500）。material=false 就只寫「純版面/文案調整或改寫，回饋未變」一句，不必列細節。',
      'S7. 結尾不加句號。',
      // scope＝「這段字是哪一檔活動底下的」。沒有它，站長收到「指定行動支付回饋條件變嚴格」
      // 這種摘要，還得自己開官網翻是哪一檔活動——2026-08-20 站長回報後補的欄位。
      'scope：這次變動位於頁面上的哪一檔活動／哪個區塊。**照抄官網原文的標題**（如「【新申辦加碼】指定行動支付 +2%」「新戶指定行動支付最高享20%現金回饋」「基本回饋」），不要自己另外命名。',
      'scope 找法：在【新版全文】裡往上找這段字最靠近的活動標題；同一頁通常有好幾檔活動與注意事項，注意事項要歸到它所屬的那一檔活動（如「第六條 加碼回饋『指定行動支付』」屬於上方那檔活動的注意事項，就寫那檔活動的標題）。',
      'scope 特例：變動橫跨多檔活動 → 寫主要那一檔再加「等」；頁尾樣板/導覽列/年費說明這類不屬於任何活動 → 寫「非活動區塊」；真的判斷不出來 → 寫「未標明」。scope 結尾不加句號，不要重複寫進 summary。',
      '不確定 → material=true、confidence=低（寧可誤報不漏報）。',
      cardId ? ('卡片：' + cardId + (bank ? '（' + bank + '）' : '')) : ''
    ].join('\n');
    const schema = {
      type: 'OBJECT',
      properties: {
        material: { type: 'BOOLEAN' },
        scope: { type: 'STRING' },
        summary: { type: 'STRING', description: '第一行＝一句話重點（會被拿去預填公開摘要）；第二行起＝具體名單/條件。禁止用「多個/若干/部分」代替實際名稱，見 S1~S5' },
        change_types: { type: 'ARRAY', items: { type: 'STRING', enum: ['回饋率', '上限', '通路', '條件', '期間', '新增活動', '活動下架', '新戶禮', '改寫搬移', '其他'] } },
        confidence: { type: 'STRING', enum: ['高', '中', '低'] }
      },
      required: ['material', 'scope', 'summary', 'confidence']
    };
    const novelList = function (arr, label) {
      const a = (arr || []).slice(0, 120);
      if (!a.length) return '【' + label + '】（一個都沒有——代表這個方向沒有真正的內容變動）';
      return '【' + label + '】共 ' + (arr || []).length + ' 個：' + a.join('、');
    };
    const userText = '【這次的變動段落（＋新增／－消失）】\n' + changedText.slice(0, 10000) +
      '\n\n' + novelList(refined && refined.addedNovel, '真正新出現的詞（舊版全文裡找不到）') +
      '\n\n' + novelList(refined && refined.removedNovel, '真正消失的詞（新版全文裡找不到）') +
      '\n\n【新版全文（用來核對「消失」的內容是否真的不見了）】\n' + String(newFullText || '').slice(0, 16000) +
      '\n\n【舊版全文（用來核對「新增」的內容是不是本來就有）】\n' + String(oldFullText || '').slice(0, 16000);
    return callGemini_(sys, userText, schema);
  } catch (e) {
    return null;
  }
}

/************** 寫進「2-變動通知」（沒有就自動建） **************/
// 2026-07-31 在表尾加了「公開摘要／公開卡片／公開」三欄（詳情頁「近期異動」用）。
//    三欄都在寫入這一刻就填得出來（值都已經在手上），不需要任何跨檔查詢：
//      公開摘要 —— 預填 AI 摘要，站長改寫成給用戶看的一句話（AI 摘要是內部視角，通常要改）
//      公開卡片 —— 預填 info.cardId（單卡＝card_id；多卡頁＝cards 清單，逗號分隔）
//      公開     —— 留空，站長打 V 才會被「發布變動紀錄」選單撿走（發布後程式改成「已發布」）
//
// ⚠️ 2026-08-15 起這裡**照表頭名字**對位，不再照位置 appendRow。
//    差別很重要：以前欄序是硬約定（第 12 欄一定要是「狀態」），站長在試算表裡拖一下欄位
//    就會讓監控把值寫錯格；現在是先讀第一列表頭，再把值對到同名欄，欄序隨便排都對。
//    表頭沒認得的欄（站長自己加的）一律寫空字串，不會覆蓋到別人的公式或內容。
function appendToInbox_(ss, info) {
  let sheet = ss.getSheetByName(MONITOR_CONFIG.inboxSheet);
  if (!sheet) {
    sheet = ss.insertSheet(MONITOR_CONFIG.inboxSheet);
    sheet.appendRow(INBOX_HEADERS.slice());
    sheet.setFrozenRows(1);
    applyInboxLayout_(sheet);
  } else if (ensureInboxPublishColumns_(sheet)) {
    // 舊的 12 欄分頁：自動補表尾三欄（不用刪分頁重建），並把舊列的兩格一次回填好
    backfillInboxPublishCells_(sheet);
  }

  const c = info.cls;
  const byHeader = {
    '日期時間': info.time,
    'card_id': info.cardId,
    '銀行': info.bank,
    '網址': info.url,
    '實質變動': c ? (c.material ? '是' : '否') : '',
    '所屬活動': c ? (c.scope || '') : '',   // 這段變動屬於哪一檔活動（AI 照抄官網標題）
    'AI摘要': c ? (c.summary || '') : '',
    '變動類型': c && c.change_types ? c.change_types.join(',') : '',
    '信心': c ? (c.confidence || '') : '',
    '變動段落': (info.diffText || '').slice(0, 8000),
    '舊文字': info.oldText.slice(0, 40000),
    '新文字': info.newText.slice(0, 40000),
    '狀態': '待解析',
    // 公開摘要只取 AI 摘要的**第一行**：2026-08-16 起摘要改成「第一行重點＋第二行起具體名單」，
    // 整段塞進來一定超過「發布變動紀錄」的 60 字上限，等於每次都要重打。第一行本來就設計成能獨立成句。
    '公開摘要': c ? firstLine_(c.summary) : '',
    '公開卡片': info.cardId,                  // 已算好的 inboxCardId，不用再推導
    // 動作欄留空＝還沒決定／還沒處理。新舊欄名都給值，分頁還沒改名也不會漏
    [INBOX_ACTION_HEADER]: '',
    '公開': ''
  };
  // 一般消費排除頁的逐項修改（2026-10-13）。欄名定義在 basic-exclusions-extractor.gs
  if (typeof BASICEX_CHANGE_COL !== 'undefined') {
    byHeader[BASICEX_CHANGE_COL] = info.exclusion || '';
    byHeader[BASICEX_CHANGE_OK_COL] = '';
  }

  const headers = readInboxHeaders_(sheet);
  const row = headers.map(function (h) {
    return Object.prototype.hasOwnProperty.call(byHeader, h) ? byHeader[h] : '';
  });
  sheet.appendRow(row);

  // 實質變動標紅、其餘標灰，一眼可分
  const cMaterial = headers.indexOf('實質變動');
  if (c && cMaterial >= 0) {
    sheet.getRange(sheet.getLastRow(), cMaterial + 1)
      .setBackground(c.material ? '#f8d7da' : '#e9ecef');
  }
}

// 第一列表頭（去空白）。整份檔案認欄位都走這裡，欄序才會是「可以改的」
function readInboxHeaders_(sheet) {
  const cols = Math.max(sheet.getLastColumn(), 1);
  return sheet.getRange(1, 1, 1, cols).getValues()[0]
    .map(function (h) { return String(h).trim(); });
}

// 舊的「2-變動通知」分頁自動補上缺的表頭，並把舊的「公開」欄就地改名成「公開／封存／刪除」。
// 為什麼要自動做：那個分頁裡有站長還要用的歷史內容，不該為了改個表頭叫人整個刪掉重建。
// 缺的表頭一律**接在現有欄位的最右邊**（不插欄，免得把站長的內容擠位移）；
// 位置無所謂，寫入與讀取兩端現在都是照欄名找欄。
// 兩道保險，不過就什麼都不寫（寧可讓站長手動補，也不要覆蓋掉他的東西）：
//   1. 三欄都在、名字也是新的 → 不用動
//   2. 連「狀態」欄都找不到 → 這張表根本不是監控的產出，不亂寫
// 回傳 true = 這次真的動了表頭（呼叫端據此決定要不要順手回填舊列）
function ensureInboxPublishColumns_(sheet) {
  let headers = readInboxHeaders_(sheet);
  if (headers.indexOf('狀態') < 0) return false;

  // ① 舊名 →新名就地改（只改表頭那一格，整欄的值原封不動）
  let renamed = false;
  if (headers.indexOf(INBOX_ACTION_HEADER) < 0) {
    const oldIdx = findInboxActionCol_(headers);
    if (oldIdx >= 0) {
      sheet.getRange(1, oldIdx + 1).setValue(INBOX_ACTION_HEADER);
      headers = readInboxHeaders_(sheet);
      renamed = true;
    }
  }

  // ② 缺的表頭補在最右邊
  // 「所屬活動」是 2026-08-20 加的（AI 標出這段變動屬於哪一檔活動），跟三個發布欄同一條
  // 補欄路徑：缺了就接在最右邊，舊列留空（那是加欄前的紀錄，AI 沒回過這個值，補不出來）。
  const wanted = ['所屬活動', '公開摘要', '公開卡片', INBOX_ACTION_HEADER];
  // 2026-10-13：一般消費排除的「修改／確認」兩欄，同一條補欄路徑（舊列留空）
  if (typeof BASICEX_CHANGE_COL !== 'undefined') wanted.push(BASICEX_CHANGE_COL, BASICEX_CHANGE_OK_COL);
  const missing = wanted.filter(function (h) { return headers.indexOf(h) < 0; });
  if (!missing.length) return renamed;

  // 從最後一個有表頭的欄之後接上去（getLastColumn 可能含站長留白的欄，取表頭實際邊界）
  let end = 0;
  headers.forEach(function (h, i) { if (h) end = i + 1; });
  const need = end + missing.length;
  if (sheet.getMaxColumns() < need) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), need - sheet.getMaxColumns());
  }
  sheet.getRange(1, end + 1, 1, missing.length).setValues([missing]);
  // 只補了一般消費排除那兩欄時不算「動了發布欄」：呼叫端會據此回填舊列的公開摘要，
  // 不該因為加了無關的欄就把站長刻意清空的公開摘要又填回去
  const publishCols = ['所屬活動', '公開摘要', '公開卡片', INBOX_ACTION_HEADER];
  return renamed || missing.some(function (h) { return publishCols.indexOf(h) >= 0; });
}

// 補表頭之前就寫進去的舊列，「公開摘要／公開卡片」是空的（那時候還沒這三欄）。
// 兩個值在同一列上本來就有——`AI摘要` 與 `card_id`——直接回填，站長不用一列一列複製。
// 回傳實際填了幾格。
//
// 只填空格，不覆蓋任何已有內容；「公開」＝已發布的列整列不碰（那是已完成的紀錄）。
// ⚠️ 刻意不讀 getDataRange()：這張表有「舊文字／新文字」兩欄各上限 4 萬字，整張讀進來
//    又慢又吃記憶體。改成只讀真正要用的那幾欄（各一次 getValues），寫入也只寫兩欄一次。
function backfillInboxPublishCells_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
    .map(function (h) { return String(h).trim(); });
  const cCard = headers.indexOf('card_id');
  const cAi = headers.indexOf('AI摘要');
  const cSummary = headers.indexOf('公開摘要');
  const cCards = headers.indexOf('公開卡片');
  const cFlag = findInboxActionCol_(headers);
  if (cSummary < 0 || cCards < 0 || cFlag < 0) return 0;
  if (cCard < 0 && cAi < 0) return 0;

  const n = lastRow - 1;
  const readCol = function (idx) {
    return idx < 0 ? null : sheet.getRange(2, idx + 1, n, 1).getValues();
  };
  const srcCard = readCol(cCard);
  const srcAi = readCol(cAi);
  const flags = readCol(cFlag);
  const curSummary = readCol(cSummary);
  const curCards = readCol(cCards);

  let filled = 0;
  let summaryDirty = false, cardsDirty = false;
  for (let i = 0; i < n; i++) {
    if (String(flags[i][0]).trim() === '已發布') continue;   // 已完成的紀錄不碰
    if (srcAi && !String(curSummary[i][0]).trim()) {
      const ai = String(srcAi[i][0] || '').trim();
      if (ai) { curSummary[i][0] = ai; summaryDirty = true; filled++; }
    }
    if (srcCard && !String(curCards[i][0]).trim()) {
      const id = String(srcCard[i][0] || '').trim();
      if (id) { curCards[i][0] = id; cardsDirty = true; filled++; }
    }
  }
  if (summaryDirty) sheet.getRange(2, cSummary + 1, n, 1).setValues(curSummary);
  if (cardsDirty) sheet.getRange(2, cCards + 1, n, 1).setValues(curCards);
  return filled;
}

// 把 sheet 的欄位搬成 order 指定的順序（order 裡沒有的欄自動被擠到右邊，不刪不動值）。
// ⚠️ 2026-08-15：原本有個「整理版面」選單會拿它重排「2-變動通知」，站長說欄位他自己搬，
//    選單已移除。這裡保留是因為**封存分頁必須跟主分頁欄序一致**（copyTo 照位置貼），
//    getInboxArchiveSheet_ 每次搬列前都要靠它對齊——別看沒有選單就把它一起刪了。
// 由左往右一欄一欄就位：走到第 t 欄時，左邊 t-1 欄都已經是對的，要的那欄必定在右邊，
// 所以永遠是「往左搬」——moveColumns 的 destinationIndex 直接給目標欄號就對
// （往右搬才要 +1，這裡刻意避開那個坑）。
function reorderColumnsByHeaders_(sheet, order) {
  let moved = 0;
  for (let t = 0; t < order.length; t++) {
    const cur = readInboxHeaders_(sheet);
    const from = cur.indexOf(order[t]) + 1;   // 1-based；找不到回 0
    if (from <= 0 || from === t + 1) continue;
    sheet.moveColumns(sheet.getRange(1, from, sheet.getMaxRows(), 1), t + 1);
    moved++;
  }
  return moved;
}

// 欄寬、凍結表頭、表頭樣式，以及全表 CLIP（不然 4 萬字的「新文字」會整片溢出到右邊的欄）。
// ⚠️ 只在**程式自己新建**分頁時套（主分頁第一次自動建、封存分頁第一次自動建）——
//    絕不套在站長已經在用的分頁上，他的欄寬與排版是他的事。
function applyInboxLayout_(sheet) {
  const headers = readInboxHeaders_(sheet);
  headers.forEach(function (h, i) {
    if (INBOX_COL_WIDTHS[h]) sheet.setColumnWidth(i + 1, INBOX_COL_WIDTHS[h]);
  });
  if (sheet.getFrozenRows() < 1) sheet.setFrozenRows(1);
  const cols = Math.max(sheet.getLastColumn(), 1);
  sheet.getRange(1, 1, 1, cols).setFontWeight('bold').setBackground('#f1f3f4');
  sheet.getRange(1, 1, sheet.getMaxRows(), cols)
    .setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
}

/************** 「公開」欄的三個動作：公開／封存／刪除（2026-08-15 改版） **************/
// 站長要的是「一個按鈕跑完一輪」：在「公開」欄打字，按選單，程式照著做。
//   公開 → 發布成詳情頁的「近期異動」（benefits-parser.gs 的 processInboxRows）
//   封存 → 整列搬到「2-封存（變動通知）」，主分頁清掉
//   刪除 → 真的刪掉（會先跳確認）
// 三個動作的判定函數放在這裡，執行搬/刪的 applyInboxRowActions_ 也在這裡；
// orchestrator（讀欄位、驗證、跳視窗）在 benefits-parser.gs，因為發布邏輯本來就在那邊。
//
// ⚠️ 封存不影響監控：比對基準存在「1-監控清單」的 last_snapshot，跟這張表無關。
const INBOX_ARCHIVE_SHEET = '2-封存（變動通知）';
const INBOX_ACTION_MAX_BLOCKS = 120;   // 一次最多處理幾個連續區塊，避免撞 Apps Script 6 分鐘上限

// 「封存」：搬走但留著。X 是舊講法（2026-08-15 早上版本用過），一併認，免得站長打了沒反應
function isArchiveMark_(value) {
  const s = String(value == null ? '' : value).trim().toUpperCase().replace(/Ｘ/g, 'X');
  return s === '封存' || s === '存' || s === 'X' || s === '✗' || s === '✘' ||
         s === '不公開' || s === '略過';
}

// 「刪除」：真的刪掉。刻意只認完整字樣＋「刪」，不認單一英文字母（怕手滑）
function isDeleteMark_(value) {
  const s = String(value == null ? '' : value).trim();
  return s === '刪除' || s === '刪' || s === '删除' || s === '删';
}

// 把標好的列一次處理掉：archiveRows 搬到封存分頁再刪、deleteRows 直接刪。
// 兩件事一起做是為了列號安全——分兩次跑的話，第一次刪完第二次的列號就全錯位了。
// 做法：合成一張「列號 → 動作」表，切成「連續且同動作」的區塊，**由下往上**逐塊處理，
// 上面區塊的列號才不會被下面的刪除推移。
// 回傳 { archived, deleted, remaining }：remaining > 0 代表超過區塊上限、這次沒做完。
function applyInboxRowActions_(ss, sheet, headers, archiveRows, deleteRows) {
  const action = {};
  (archiveRows || []).forEach(function (r) { action[r] = 'archive'; });
  (deleteRows || []).forEach(function (r) { action[r] = 'delete'; });   // 同列不會兩種動作（「公開」欄只有一個值）
  const all = Object.keys(action).map(Number).sort(function (a, b) { return a - b; });
  if (!all.length) return { archived: 0, deleted: 0, remaining: 0 };

  // 連續**且同動作**才併成一塊
  const blocks = [];
  all.forEach(function (r) {
    const last = blocks[blocks.length - 1];
    if (last && last.start + last.count === r && last.action === action[r]) last.count++;
    else blocks.push({ start: r, count: 1, action: action[r] });
  });

  const doing = blocks.slice(0, INBOX_ACTION_MAX_BLOCKS);   // 超量時先做上面（比較舊）的
  const done = doing.reduce(function (s, b) { return s + b.count; }, 0);

  const needArchive = doing.some(function (b) { return b.action === 'archive'; });
  const archive = needArchive ? getInboxArchiveSheet_(ss, headers) : null;
  const width = Math.max(sheet.getLastColumn(), 1);

  let archived = 0, deleted = 0;
  for (let b = doing.length - 1; b >= 0; b--) {
    const blk = doing[b];
    if (blk.action === 'archive') {
      // copyTo 是照位置貼的，所以 getInboxArchiveSheet_ 已經先把封存表的欄序對齊過
      sheet.getRange(blk.start, 1, blk.count, width)
        .copyTo(archive.getRange(archive.getLastRow() + 1, 1, blk.count, width));
      archived += blk.count;
    } else {
      deleted += blk.count;
    }
    sheet.deleteRows(blk.start, blk.count);
  }
  SpreadsheetApp.flush();

  // 由下往上搬會讓封存表裡的批次順序顛倒，照「日期時間」排回來
  const cTime = headers.indexOf('日期時間');
  if (archive && cTime >= 0 && archive.getLastRow() > 2) {
    archive.getRange(2, 1, archive.getLastRow() - 1, Math.max(archive.getLastColumn(), 1))
      .sort({ column: cTime + 1, ascending: true });
  }

  return { archived: archived, deleted: deleted, remaining: all.length - done };
}

// 封存分頁（沒有就建）。⚠️ 欄序必須跟主分頁一模一樣——copyTo 是照位置貼的，
// 對不齊就會把「新文字」貼到「公開摘要」那一欄。所以每次都先對齊表頭再搬。
function getInboxArchiveSheet_(ss, headers) {
  let archive = ss.getSheetByName(INBOX_ARCHIVE_SHEET);
  if (!archive) {
    archive = ss.insertSheet(INBOX_ARCHIVE_SHEET);
    archive.getRange(1, 1, 1, headers.length).setValues([headers]);
    archive.setFrozenRows(1);
    applyInboxLayout_(archive);
    return archive;
  }
  const cur = readInboxHeaders_(archive);
  const missing = headers.filter(function (h) { return h && cur.indexOf(h) < 0; });
  if (missing.length) {
    let end = 0;
    cur.forEach(function (h, i) { if (h) end = i + 1; });
    if (archive.getMaxColumns() < end + missing.length) {
      archive.insertColumnsAfter(archive.getMaxColumns(), end + missing.length - archive.getMaxColumns());
    }
    archive.getRange(1, end + 1, 1, missing.length).setValues([missing]);
  }
  reorderColumnsByHeaders_(archive, headers.filter(function (h) { return h; }));
  return archive;
}

/************** 寄彙總通知信 **************/
function sendDigest_(alerts, errors, rebaselined, skipped, resume) {
  const to = MONITOR_CONFIG.notifyEmail || Session.getActiveUser().getEmail();
  let body = '';

  // 分段執行說明擺最前面：這封信只涵蓋這一段跑到的列，不講清楚會讓人以為整份清單只有這些變動
  if (resume) {
    const why = resume.mode === 'cap'
      ? '本次到達單次上限 ' + MONITOR_CONFIG.maxRowsPerRun + ' 列（MONITOR_CONFIG.maxRowsPerRun，刻意分次跑）'
      : '本輪清單一次跑不完（快撞到單次執行 6 分鐘上限）';
    const next = resume.stopped
      ? '⚠ ' + resume.stopped
      : (resume.mode === 'cap'
          ? '剩下的會在**下一次排程觸發器**接著跑，不用做任何事（進度已記住，不會從頭來）。'
          : '約 ' + resume.minutes + ' 分鐘後會自動接續，跑完會再寄一封。');
    body += '⏱ ' + why + '，這封信只涵蓋第 ' + resume.chunk + ' 段（實抓 ' + resume.rows + ' 列）。\n' +
            '   還有最多 ' + resume.remaining + ' 列未檢查；' + next + '\n' +
            '   （已跑過的列都已即時寫入快照與「' + MONITOR_CONFIG.inboxSheet + '」，不會重複檢查）\n\n';
  }

  if (alerts.length) {
    const material = alerts.filter(function (a) { return a.cls && a.cls.material; });
    const minor = alerts.filter(function (a) { return !(a.cls && a.cls.material); });
    const anyClassified = alerts.some(function (a) { return a.cls; });

    body += '偵測到 ' + alerts.length + ' 個網頁變動' +
            (anyClassified ? '（🔴 實質 ' + material.length + '、⚪ 其餘 ' + minor.length + '）' : '') + '：\n\n';

    const render = function (a) {
      // 顯示名稱走 label：單卡＝card_id，多卡頁＝「<銀行> 一般消費/公告頁」
      let s = '■ ' + (a.label || a.cardId || '一般消費/公告頁') + (a.bank ? '（' + a.bank + '）' : '');
      if (a.cls) {
        s += ' ｜信心' + (a.cls.confidence || '') +
             (a.cls.change_types && a.cls.change_types.length ? ' ｜' + a.cls.change_types.join('、') : '') + '\n';
        // 活動名稱獨立一行放在摘要上面：一頁常有好幾檔活動，只看摘要會不知道改的是哪一檔
        // （站長 2026-08-20 回報：收到「指定行動支付回饋條件變嚴格」還得自己開官網查是哪檔）
        if (a.cls.scope) s += '   〔' + a.cls.scope + '〕\n';
        // 摘要現在可能多行（第一行重點、第二行起具體名單），每一行都要縮排才對得齊
        s += String(a.cls.summary || '').split('\n')
          .map(function (line) { return '   ' + line; }).join('\n') + '\n';
      } else {
        s += '\n   （AI 未分類，原始變動段落）\n   ' + (a.diffText || '') + '\n';
      }
      // 一般消費排除頁：附上 AI 分析的逐項修改，站長看信就能判斷要不要更新
      if (a.exclusion) {
        const ex = String(a.exclusion).split('\n');
        s += '   【一般消費排除修改】\n' + ex.slice(0, 15).map(function (line) { return '     ' + line; }).join('\n') + '\n' +
             (ex.length > 15 ? '     …（其餘 ' + (ex.length - 15) + ' 行看試算表）\n' : '') +
             (a.exclusion.indexOf('無影響') === 0 ? '' : '     → 要更新：到「' + MONITOR_CONFIG.inboxSheet + '」那一列刪掉不要的行、「一般消費排除確認」欄填 V\n');
      }
      s += '   ' + a.url + '\n\n';
      return s;
    };

    // 純版面/文案的列沒寫進分頁（MONITOR_CONFIG.skipCosmeticRows），信裡改成一行一筆帶過：
    // 分頁保持乾淨，但站長還是看得到「有這件事」，覺得漏了就把設定關掉
    const kept = minor.filter(function (a) { return !a.cosmetic; });
    const cosmetic = minor.filter(function (a) { return a.cosmetic; });

    if (material.length) { body += '─── 🔴 實質回饋變動（優先看）───\n'; material.forEach(function (a) { body += render(a); }); }
    if (kept.length) { body += '─── ⚪ 其餘變動（版面/文案等，通常可略）───\n'; kept.forEach(function (a) { body += render(a); }); }
    if (cosmetic.length) {
      body += '─── ⚪ 純版面/文案（' + cosmetic.length + ' 筆，已略過未寫入分頁）───\n';
      cosmetic.forEach(function (a) {
        body += '・' + (a.label || a.cardId || '一般消費/公告頁') +
                '：' + (a.cls && a.cls.scope ? '〔' + a.cls.scope + '〕' : '') +
                ((a.cls && a.cls.summary) || '') + '\n  ' + a.url + '\n';
      });
      body += '（AI 判定非實質變動、信心不低、且變動類型只有改寫搬移/其他，才會落到這一段；\n' +
              ' 覺得這樣會漏事情，把 MONITOR_CONFIG.skipCosmeticRows 改成 false 就會全部寫進分頁）\n\n';
    }
    if (material.length || kept.length) {
      body += '完整新舊內容請看試算表的「' + MONITOR_CONFIG.inboxSheet + '」分頁。\n\n';
    }
  }
  if (rebaselined && rebaselined.length) {
    body += '─── 🔧 已重建基準快照（本次不判讀變動）───\n' +
            '這些列的舊基準與本次抓到的長度落差懸殊，代表舊基準本身有問題\n' +
            '（常見：last_snapshot 是人工貼的片段，或該列從直接抓改走 Jina），\n' +
            '整頁會被誤算成「大量新增」。本次已重建基準，下次起即可正常比對：\n' +
            rebaselined.join('\n') + '\n\n';
  }
  if (errors.length) {
    // 錯誤有兩種形狀：抓取失敗是 {text, streak}（帶連續失敗次數），其他（基準防呆等）是字串
    const norm = errors.map(function (e) { return typeof e === 'string' ? { text: e, streak: 0 } : e; });
    const stuck = norm.filter(function (e) { return e.streak >= FAIL_STREAK_ALERT; });
    const blip = norm.filter(function (e) { return e.streak < FAIL_STREAK_ALERT; });
    if (stuck.length) {
      body += '🔴 持續抓不到（連續 ' + FAIL_STREAK_ALERT + ' 次以上，要處理）：\n' +
              stuck.map(function (e) { return '・［連續 ' + e.streak + ' 次］' + e.text; }).join('\n') + '\n\n' +
              '怎麼處理：用瀏覽器打開那個網址——\n' +
              '  ・頁面不見了／活動結束 → 該列 active 改 FALSE（或刪掉那列）\n' +
              '  ・瀏覽器看得到、程式抓不到 → 把 url 換成該銀行的公告／最新消息列表頁\n' +
              '恢復正常後，該列的 fail_streak 會自動清空。\n\n';
    }
    if (blip.length) {
      body += '⚠ 這次抓取失敗（偶發，通常下次就好，不用處理）：\n' +
              blip.map(function (e) { return e.streak ? '・［第 ' + e.streak + ' 次］' + e.text : '・' + e.text; }).join('\n') + '\n\n';
    }
  }

  if (skipped) {
    body += '（本次有 ' + skipped + ' 列未到 check_days 設定的間隔天數，略過未抓——這是刻意的，' +
            '用來省 Jina 額度。想改回每次都抓就把該列 check_days 清空。）\n';
  }

  // 這次用了哪些 AI 模型、有沒有因為額度換過（2026-10-13 多模型備援；定義在 benefits-parser.gs）
  if (typeof geminiUsageSummary_ === 'function') {
    const usage = geminiUsageSummary_();
    if (usage) body += '\n' + usage + '\n';
  }

  const materialCount = alerts.filter(function (a) { return a.cls && a.cls.material; }).length;
  let subject = '【信用卡權益監控】';
  if (alerts.length) {
    subject += materialCount + ' 筆實質變動 / 共 ' + alerts.length + ' 筆';
  } else if (errors.length || (rebaselined && rebaselined.length)) {
    subject += '抓取異常通知';
  } else {
    subject += '分段執行中斷';   // 只有接力被喊停才會走到這裡（見 checkWatchlist 的寄信條件）
  }
  if (resume) subject += '（第 ' + resume.chunk + ' 段，尚餘 ' + resume.remaining + ' 列）';
  MailApp.sendEmail(to, subject, body);
}

/************** 選單：檢查監控清單（2026-07-29 新增） **************/
// 一鍵機械檢查表格填法，只讀不寫——不碰 last_snapshot、不寫任何分頁，結果直接跳視窗。
// 掛在 benefits-parser.gs 的 buildAutomationMenu_（選單「體檢填法：1-監控清單」）。
function checkWatchlistConfig() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(MONITOR_CONFIG.watchlistSheet);
  const ui = SpreadsheetApp.getUi();
  if (!sheet) {
    ui.alert('檢查監控清單', '找不到工作表：' + MONITOR_CONFIG.watchlistSheet, ui.ButtonSet.OK);
    return;
  }

  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(function (h) { return String(h).trim(); });
  const col = function (name) { return headers.indexOf(name); };
  const cUrl = col('url');
  const cCard = col('card_id');
  const cType = col('watch_type');
  const cCards = col('cards');
  const cActive = col('active');
  const cBank = col('bank');
  const cMinDays = col('check_days');
  const cChecked = col('last_checked');   // check_days 要靠它算間隔，沒有這欄設定會失效
  const cVia = col('fetch_via');
  const cSecStart = col('section_start');
  const cSecEnd = col('section_end');

  // 問題分組收集，最後才排版——同一件事只講一次，訊息按類型聚合（47 列的清單也不會爆版）
  const notes = [];              // 提醒等級，不算問題
  const g = {
    bankKeepsCardId: [],         // watch_type=bank 但 card_id 還沒清空
    unknownCardId: [],           // card_id 不在 Cards Data（單卡列才報，多卡列併進上一組）
    bankNoBank: [],              // 多卡頁但 bank 欄空著（通知信會認不出是誰）
    bankNoCards: [],             // 多卡頁但 cards 欄空著
    badWatchType: [],
    cardNoCardId: [],
    unknownCards: [],
    dupUrl: [],
    badActive: [],
    badCheckDays: [],            // check_days 不是正數
    checkDaysNoLastChecked: [],  // 有 check_days 但表格沒有 last_checked 欄 → 設定無效
    pdfNotJina: [],              // 網址是 .pdf 但 fetch_via 不是 jina
    sameUrlNoSection: [],        // 同一網址多列，卻有列沒填 section_start（會整份重複監控）
    noUrl: []
  };

  if (cUrl < 0) notes.push('⚠ 表頭缺少 url 欄——監控根本跑不起來，先補表頭');
  if (cCards < 0) notes.push('ℹ 還沒有 cards 欄：多卡頁的候選卡片傳不到解析階段。建議插一欄，第 1 列打小寫 cards');

  // Cards Data 讀不到就跳過「id 存不存在」這類檢查，其餘照驗
  let cardIds = null;
  try {
    if (typeof getCardIds_ === 'function') cardIds = getCardIds_();
  } catch (e) {
    notes.push('ℹ 讀不到 Cards Data，這次略過「id 是否存在」的檢查：' + e.message);
  }

  const seenUrl = {};
  const seenUrlRows = {};   // 網址 → 出現的列（不分段落），用來抓「同網址多列卻有列沒切段落」
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const rowNo = i + 1;
    const url = cUrl >= 0 ? String(row[cUrl] || '').trim() : '';
    const blankRow = row.every(function (v) { return !String(v == null ? '' : v).trim(); });
    if (!url && blankRow) continue;   // 整列空白＝略過

    if (!url) {
      g.noUrl.push(rowNo);
      continue;
    }
    // 同一網址填好幾列、各取不同段（section_start 不同）是合法的（2026-12-13），
    // 所以重複的判斷鍵是「網址＋段落開頭」；開頭寫法只差空白也算同一段
    const secStart = cSecStart >= 0 ? String(row[cSecStart] || '').replace(/\s+/g, '') : '';
    const secEnd = cSecEnd >= 0 ? String(row[cSecEnd] || '').trim() : '';
    const urlKey = url.toLowerCase() + '|' + secStart;
    if (seenUrl[urlKey]) {
      g.dupUrl.push({ row: rowNo, first: seenUrl[urlKey], url: url + (secStart ? '（section_start 也相同）' : '') });
    } else {
      seenUrl[urlKey] = rowNo;
    }
    const plainKey = url.toLowerCase();
    (seenUrlRows[plainKey] = seenUrlRows[plainKey] || []).push({ row: rowNo, hasSection: !!(secStart || secEnd) });
    const via = cVia >= 0 ? String(row[cVia] || '').trim().toLowerCase() : '';
    if (/\.pdf(?:[?#]|$)/i.test(url) && via !== 'jina') g.pdfNotJina.push({ row: rowNo, via: via || '留空' });

    const cardId = cCard >= 0 ? String(row[cCard] || '').trim() : '';
    const cardsRaw = cCards >= 0 ? splitList_(row[cCards]) : [];
    const rawType = cType >= 0 ? String(row[cType] || '').trim() : '';
    const type = rawType.toLowerCase();
    const knownType = (type === 'card' || type === 'bank');
    if (rawType && !knownType) g.badWatchType.push({ row: rowNo, raw: rawType });

    if (type === 'bank') {
      // 多卡頁：card_id 本來就該是空的。還留著＝步驟 3 只做一半，
      // 這時「card_id 不在 Cards Data」是同一件事，不要再報一次
      if (cardId) g.bankKeepsCardId.push({ row: rowNo, cardId: cardId, hasCards: cardsRaw.length > 0 });
      else if (cCards >= 0 && !cardsRaw.length) g.bankNoCards.push(rowNo);
      // 多卡頁沒有 card_id，bank 就是通知信裡唯一能認人的欄位，空著等於信裡沒署名
      if (cBank >= 0 && !String(row[cBank] || '').trim()) g.bankNoBank.push(rowNo);
    } else {
      if (type === 'card' && !cardId) g.cardNoCardId.push(rowNo);
      if (cardId && cardIds && cardIds.indexOf(cardId) < 0) g.unknownCardId.push({ row: rowNo, cardId: cardId });
    }

    if (cardIds) {
      cardsRaw.forEach(function (id) {
        if (cardIds.indexOf(id) < 0) g.unknownCards.push({ row: rowNo, id: id });
      });
    }

    if (cActive >= 0) {
      const active = String(row[cActive] || '').trim().toUpperCase();
      if (active && active !== 'TRUE' && active !== 'FALSE') {
        g.badActive.push({ row: rowNo, raw: String(row[cActive]).trim() });
      }
    }

    if (cMinDays >= 0) {
      const raw = String(row[cMinDays] || '').trim();
      if (raw) {
        const n = Number(raw);
        if (!(n > 0) || n !== Math.floor(n)) g.badCheckDays.push({ row: rowNo, raw: raw });
        else if (cChecked < 0) g.checkDaysNoLastChecked.push(rowNo);
      }
    }
  }

  Object.keys(seenUrlRows).forEach(function (k) {
    const list = seenUrlRows[k];
    if (list.length < 2 || !list.some(function (x) { return x.hasSection; })) return;
    list.forEach(function (x) { if (!x.hasSection) g.sameUrlNoSection.push(x.row); });
  });

  const rows = Math.max(0, data.length - 1);
  const blocks = [];
  // 「該修的問題」與「可選提醒」分開算——bankNoCards 不擋監控也不影響通知信，
  // 混進問題總數會讓人以為有 17 件事要做，其實只有 1 件
  const total = g.bankKeepsCardId.length + g.unknownCardId.length +
    g.bankNoBank.length + g.badWatchType.length + g.cardNoCardId.length + g.unknownCards.length +
    g.dupUrl.length + g.badActive.length + g.badCheckDays.length +
    g.checkDaysNoLastChecked.length + g.noUrl.length + g.pdfNotJina.length + g.sameUrlNoSection.length;
  const optional = g.bankNoCards.length;

  const block = function (title, lines) {
    if (lines.length) blocks.push('【' + title + '】' + lines.length + ' 列\n' + lines.join('\n'));
  };

  block('watch_type=bank 但 card_id 還沒清空 → 把這幾列的 card_id 整格刪掉，改填 cards 欄',
    g.bankKeepsCardId.map(function (x) {
      return '  第 ' + x.row + ' 列：card_id=' + x.cardId + (x.hasCards ? '（cards 已填好）' : '（cards 也還沒填）');
    }));
  block('多卡頁（watch_type=bank）沒填 bank → 通知信只會顯示「一般消費/公告頁」，認不出是哪家，請補銀行名',
    g.bankNoBank.map(function (r) { return '  第 ' + r + ' 列'; }));
  block('card_id 不在 Cards Data → 單卡頁請改成正式 id；若其實是多卡頁，watch_type 填 bank 並清空 card_id',
    g.unknownCardId.map(function (x) { return '  第 ' + x.row + ' 列：' + x.cardId; }));
  block('cards 欄的 id 不在 Cards Data → 打錯字，或該卡還沒建',
    g.unknownCards.map(function (x) { return '  第 ' + x.row + ' 列：' + x.id; }));
  block('watch_type 值不合法（只能 card / bank，留空＝自動推斷）',
    g.badWatchType.map(function (x) { return '  第 ' + x.row + ' 列：' + x.raw; }));
  block('watch_type=card 卻沒填 card_id',
    g.cardNoCardId.map(function (r) { return '  第 ' + r + ' 列'; }));
  block('url 重複 → 同一頁會抓兩次、同一變動寄兩封信，刪掉其中一列',
    g.dupUrl.map(function (x) { return '  第 ' + x.row + ' 列 ＝ 第 ' + x.first + ' 列：' + x.url; }));
  block('active 不是 TRUE/FALSE（只有 FALSE 會停用，其餘一律照抓）',
    g.badActive.map(function (x) { return '  第 ' + x.row + ' 列：' + x.raw; }));
  block('check_days 必須是正整數（留空＝每次都抓）',
    g.badCheckDays.map(function (x) { return '  第 ' + x.row + ' 列：' + x.raw; }));
  block('填了 check_days 但表格沒有 last_checked 欄 → 算不出間隔，這個設定不會生效',
    g.checkDaysNoLastChecked.map(function (r) { return '  第 ' + r + ' 列'; }));
  block('網址是 PDF 但 fetch_via 不是 jina → 填 jina（直接抓只拿得到亂碼；留空會先白抓一次才改走 jina，direct 則永遠失敗）',
    g.pdfNotJina.map(function (x) { return '  第 ' + x.row + ' 列：fetch_via=' + x.via; }));
  block('同一網址有好幾列在切段落（section_start/section_end），這幾列卻沒切 → 會把整份文件再監控一次，補上 section_start 或刪掉',
    g.sameUrlNoSection.map(function (r) { return '  第 ' + r + ' 列'; }));
  block('沒填 url，這一列不會被監控',
    g.noUrl.map(function (r) { return '  第 ' + r + ' 列'; }));
  // 這一組不擋監控，只影響解析階段的卡片線索，放最後、也不計入問題數
  block('可選提醒：多卡頁還沒填 cards → 監控與通知都正常，只是解析階段少了卡片線索',
    g.bankNoCards.map(function (r) { return '  第 ' + r + ' 列'; }));

  if (!total && !optional && !notes.length) {
    ui.alert('檢查監控清單', '✅ ' + rows + ' 列都沒問題', ui.ButtonSet.OK);
    return;
  }

  let msg = '檢查了 ' + rows + ' 列，' +
    (total ? '找到 ' + total + ' 個要修的問題' : '沒有要修的問題 ✅') +
    (optional ? '（另有 ' + optional + ' 條可選提醒，不影響監控與通知）' : '') + '\n';
  if (notes.length) msg += '\n' + notes.join('\n') + '\n';
  if (blocks.length) msg += '\n' + blocks.join('\n\n');
  if (msg.length > 8000) msg = msg.slice(0, 8000) + '\n…（訊息過長已截斷，修完上面幾組再跑一次）';
  ui.alert('檢查監控清單', msg, ui.ButtonSet.OK);
}

