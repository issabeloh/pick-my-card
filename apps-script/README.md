# Apps Script 備份與運維紀錄

此資料夾存放 Google Sheets Apps Script 專案的程式備份副本，目前涵蓋兩個**不同**的 Sheet 專案：
**「PMC 管理系統」**（cards.data 匯出／權益監控／權益解析）與 **「PMC數據集中」**
（GA4+GSC+Clarity 分析同步，見 `pmc-analytics-sync.gs`）。
**實際執行的版本都在各自的 Google Sheets 裡**（試算表 → 擴充功能 → Apps Script），改動時兩邊請同步；
但 `deploy.json` 列的檔案在 main 變動後會由 GitHub 自動推上去（見「自動部署」一節），其餘仍是手動貼。

## 匯出主程式（`cards-export.gs`）

產出 `cards.data` / `cards.version` 並自動 commit 到 GitHub 的主程式，對應 Apps Script 專案裡
`exportToJSON()` 那支。**這是備份，改動請同步回 Google Sheets。**

- 主選單／主函數：`exportToJSON`（含 `runQACheck` 資料品質檢查）
- 2026-09-23 新增「站長推薦／行李箱專區」：New Cardholder Promos 多讀 `min_spend`、`luggage_inch`／`luggage_value`、
  `pick_*` 共六欄（說明見 `docs/project/promos.md` 第 5 節）。同專案另加
  **`promo-picks-fill.gs`**（新檔，要在 Apps Script 編輯器「＋ 檔案」貼進去）：執行
  `fillPickSuggestions()` 會把目前上榜 5 檔的自動問句／理由填進空白格。
- 2026-07-31 新增 `readChangelog()`（詳情頁「近期異動」）：讀資料檔的「變動紀錄」表，依 `id`
  分組、濾掉 `active=FALSE`、依 `date` 由新到舊取前 5 筆，掛成 `card.changelog`。
  **沒有異動的卡不塞空陣列**（省 `cards.data` 體積）；日期一律過 `formatDateToISO`。
  ⚠️ **工作表不存在時安全降級**（回空物件、不丟例外），可以先貼程式、之後再建表。
  `runQACheck` 檢查 10 會列出「變動紀錄」裡對不到 `Cards Data` 的 `id`（⚠️ 警告，不擋匯出）。
  資料怎麼進到那張表：見下方「發布變動紀錄 → 詳情頁『近期異動』」。
- 2026-07-11 修正（過期活動不隱藏事件）：
  - **資料流事實**：`periodStart_N` / `periodEnd_N` 是維護者**輸入**的日期源頭；`period_N`
    是由它們**公式組出**的顯示字串（`YYYY/M/D~YYYY/M/D`）。
  - **事故根因**：匯出用 `headers.indexOf(欄名)` 按「完全相同的字串」找欄，`periodStart_2`
    這欄整欄讀不到（標題拼字／空格／大小寫／全形字元對不上，或欄名重複時 indexOf 只抓最前面
    那欄）→ 23 張卡的第 2 槽全部缺 `periodStart`（儲存格其實有值，公式照樣組得出完整字串），
    前端過期判斷拿不到開始日，把已過期活動當成永久有效顯示。
  - **修正 1**：`resolvePeriodBounds()` 統一決定日期範圍——優先讀輸入欄，某一邊讀不到時從
    `period_N` 字串拆回來救援。套用於 `cashbackRates` / `_hide` 隱藏槽 / `couponCashbacks` 三處。
  - **修正 2**：`runQACheck` 新增檢查 8（`periodEnd_N` 有值但 `periodStart_N` 讀不到；`period_N`
    與輸入日期對不上）與檢查 9（`periodStart/End_N` 欄位標題必須成對存在；欄位標題重複），
    匯出時直接在 QA 報告報警（⚠️ 警告，不擋匯出）。
  - **修正 3**：rate／coupon 槽位上限改由 `maxSlotIndex()` 依表頭自動偵測（原本寫死 `<= 21`，
    但表已加到 `rate_22`——slot 22 整槽被靜默丟棄、永遠不會匯出）。之後加 `rate_23` 等新欄
    不用改程式。
  - 前端 `script.js` 另有 `backfillPeriodBounds()` 當防呆，兩層互不衝突。
  - 事後對照維護者提供的完整表頭確認：事故元凶是 slot 2 的 `periodStart` 欄標題誤植成
    `periodStart_1`（重複欄名，indexOf 只抓最前面那欄），已由維護者修正。其餘 381 欄無重複、
    無空格／大小寫／全形問題。
- 2026-07-12 與線上版合併：
  - **保留維護者的修改**：`_hide`／`_hide_1` 專用隱藏槽處理移除（隱藏活動改用一般槽位 21/22
    配 `hideInDisplay_N=TRUE`，走主迴圈）；槽位上限手動改的 22 由 `maxSlotIndex()` 自動偵測取代。
  - **修正 coupon 兩個舊 bug**：日期欄原本巢狀在 `if (couponCap)` 內——沒設 cap 的 coupon
    日期整組不匯出（過期領券活動不會被隱藏，實測 7 筆中招）；且日期未過 `formatDateToISO`，
    Date 儲存格會序列化成 `"2026-06-29T16:00:00.000Z"` UTC 字串（前端字串比較會提早一天判過期）。
    現統一走 `resolvePeriodBounds`。
  - 依維護者要求，拿掉「`period_N` 欄漏建」QA 通知（保留成對檢查與重複欄名檢查——那兩種是
    「整欄資料靜默消失」等級，非簡單補欄）。
  - **移除 Drive 下載區塊**（`createDownloadUrl` / `TARGET_FOLDER_ID` / HTML 下載視窗）：
    `publishToGitHub` 已自動 commit cards.data + cards.version，下載連結只是每次匯出在
    Drive 堆兩個永不清理的檔案。匯出結果改用簡單 alert 顯示統計。歷史版本備份由 GitHub
    commit 紀錄承擔（cards.data 可解 base64 還原任何一次匯出）、原始資料備份由 Google
    Sheets 版本記錄承擔。
- 2026-07-20 審計修正（⚠️ **需把整份新版 `cards-export.gs` 貼回 Sheets 才生效**，
  貼回後跑一次「📥 匯出 JSON」，確認 GitHub 上該次匯出只有 `cards.version` 那個 commit
  沒有 `[CI Skip]` 前綴、且 Cloudflare Pages 只跑了一次 build）：
  - **匯出改為單一 build**（省 Cloudflare 免費額度，見下方「免費額度」節）：
    `publishToGitHub` 除最後一個 commit 外全部加 `[CI Skip]` 前綴，`cards.version`
    移到最後、獨自觸發唯一一次 build。順帶保證「版本號前進時新資料必已就緒」。
  - **匯出擋門檻 off-by-one**：`exportToJSON` 的 ❌ 計數原本多減 1（誤以為標題列會被
    數進去），恰好只有 1 個 ❌ 時會照樣放行匯出——已移除 `- 1`。
  - **QA 檢查 6 盲區**：「rate 有值但 items 空」原本只掃槽 1–5，槽 6+ 中招時整槽
    靜默消失且無警告。改為依表頭自動偵測上限；槽 1–5 維持 ❌ 擋匯出、槽 6+ 用 ⚠️
    警告不擋（避免舊資料突然全面擋死）。

## 單卡編輯器（`card-editor.gs` ＋ `CardEditor.html`，2026-11-11 新增）

Cards Data 寬表（26 組回饋槽、20 組領券槽，五百多欄）的**另一個操作介面**：大視窗裡選一張卡，
資料由上往下逐槽位顯示，改完寫回原本那一列。**不改表結構、不碰 `exportToJSON`**。

**住哪**：「PMC 管理系統」試算表的 Apps Script 專案（跟 `cards-export.gs` 同一個專案，必須同專案——
共用驗證 `pmcValidateCardRow_` 在 `cards-export.gs`）。跟 `cards-export.gs` 一樣**手動貼**、不走自動部署（見 `deploy.json` 的 `_刻意不列`）。

### 安裝（一次性）

1. 打開「PMC 管理系統」試算表 → 上方選單「擴充功能」→「Apps Script」
2. **更新 `cards-export.gs`**：左側點開匯出主程式那個檔案，全選刪掉，貼上 repo 裡最新的
   `apps-script/cards-export.gs` 全文（這次改了選單和 QA 檢查）。如果你線上版有暫時改過
   `GITHUB_BRANCH`，貼完記得改回你要的值
3. **新增程式檔**：左側「檔案」旁的「＋」→「指令碼」→ 檔名打 `card-editor`（不用打 .gs）→
   把預設內容刪掉，貼上 `apps-script/card-editor.gs` 全文
4. **新增 HTML 檔**：「＋」→「HTML」→ 檔名打 **`CardEditor`**（大小寫要一樣，不用打 .html）→
   刪掉預設內容，貼上 `apps-script/CardEditor.html` 全文
5. 按上方磁碟片圖示（儲存專案）
6. 回到試算表，**重新整理網頁**（F5）。等幾秒，選單「🎯 卡片管理」最下面會出現「📝 單卡編輯器」
7. 第一次點會跳授權視窗（要求存取試算表、在試算表裡顯示視窗）→ 選你的帳號 →「進階」→ 前往（如有提示）→ 允許

### 使用

- 「🎯 卡片管理」→「📝 單卡編輯器」→ 跳出大視窗（2026-11-11 由側邊欄改版：側邊欄固定 300px 太窄）→ 上方下拉選卡（可先打字篩選）
  - 視窗太大超出螢幕：改 `card-editor.gs` 頂部的 `CE_DIALOG_WIDTH_`／`CE_DIALOG_HEIGHT_` 再存檔
  - **左側快捷索引**：每個有資料的槽位一行摘要，空槽位是一排小數字；點一下就跳過去（收合的會自動打開）。
    改過的槽位左邊黃線、驗證沒過的紅線
  - 上方「↪ 跳到欄位」：打欄位名（如 `items_7`、`annualFee`）按 Enter 直接跳到那一格
  - 四大區（基本資料／回饋槽位／領券槽位／級別設定）都能點標題收合；預設只展開回饋、領券。收合狀態會記住
  - 槽位內短欄位（rate、cap、日期…）並排，長欄位（items、conditions…）各佔整行
- 有資料的槽位展開、空槽位收合成一行；「＋ 新增下一個回饋槽位」會打開編號最小的空槽位。
  表上的槽位都用完時會提示你**先在表上加一組欄位**（如 `rate_27`…），編輯器不會自己改表結構
- **槽位工具列**（2026-11-15）：每個有資料的槽位上方有三顆按鈕，都只改畫面，按「💾 儲存」才寫回、照樣跑驗證
  - 「📋 複製到空槽位」：整組內容複製到編號最小的空槽位並展開，接著小修再存。公式欄不複製（會自己算）。
    槽位裡會提醒：表上沒有對應欄所以沒複製的格子、`cashbackModel` 有 `rate_N` 引用（複製後仍指向原槽位）、
    原槽位列在某級別的 `onlySlots`／`keepSlots` 而新槽位沒有（會被當成一般級別的活動，要的話自己到級別設定加）
  - 「🗑 清空這個槽位」：先跳確認，再把整個槽位（公式欄除外）清空。若別的槽位 `cashbackModel` 用 `rate_N`
    引用它、或某級別的 `onlySlots`／`keepSlots` 列了它，確認視窗會列出來——清空後那些引用會悄悄指向空槽位，要一起改
  - 「↩ 還原這個槽位」：有改過的槽位才出現，只還原這一個槽位（底部「還原」是整張卡）
  - **刻意不做「移動順序」**：槽位編號會被上面兩種引用指到，搬動會讓引用錯位；網站上活動依回饋率排序，搬了也看不出差別
- 改過的格子左邊有黃線；按「💾 儲存」才會寫回。換卡或關掉前沒存的修改會不見（換卡時會提醒）
- 🔒 唯讀欄：公式欄（`period_N`、`daysRemaining_N` 等，改它引用的開始日／結束日即可）與 `id`
- 日期請填 `2026/7/1` 這種格式

### 存檔時的保護

1. **只寫你改過的格子**，整列不重寫——公式不會被蓋掉
2. **驗證**：跟「✅ 檢查資料品質」檢查 12 同一套規則（rate 沒 items、items 沒 rate、日期格式、結束早於開始、
   有結束沒開始、數字欄填了非數字、領券缺商家或 rate、`{變數}` 對不到級別、levelSettings 壞掉…）。
   編輯器裡**任何一條都擋**，並列出是哪個槽位，點一下跳到該欄。這張卡別的槽位的舊問題也會擋，要一起修好
3. **級別名稱**：級別被改名、刪除，或第一個級別（＝網站預設級別）換人 → 跳警告視窗，按「我確定，存檔」才寫入。
   只改數值（rate、cap、level-note…）不會跳
4. **衝突**：你打開編輯器之後，若有人（或另一個分頁）在表上改了同一格，存檔會擋下並列出是哪幾格，一格都不寫
5. 文字欄填了會被試算表自動轉型的內容（例如 items 填 `7-11` 會被當成日期、填 `85` 會變數字），
   程式會在前面加 `'` 強制存成文字——儲存格看起來不變

### 上線後的自我檢查（第一次用時做一次）

挑一張卡，在一個空槽位填 `rate=1`、`items=測試`、開始日 `2026/1/1`、結束日 `2026/1/2` 存檔 →
回到表上確認那幾格有值、日期格是日期 → 再用編輯器把它們清空存檔。另外試一次「只填 rate 不填 items」
應該被擋下。（離線測試：`node tools/apps-script-tests/card-editor-test.js`；畫面的複製／清空另有 `card-editor-ui-test.js`（Playwright）。都用假試算表跑，
無法驗證真試算表的自動轉型，所以這步要在真的表上做一次）

### runQACheck 檢查 12（同次新增）

`runQACheck`（匯出前會自動跑）多了檢查 12，規則就是上面那套：
- **❌ 擋匯出**：`hasLevels` 勾了但 levelSettings 空白／JSON 寫壞／不是 `{ "級別": { … } }` 格式。
  （原本匯出遇到壞 JSON 會悄悄變成 `{}`，整組級別從網站消失、沒有任何錯誤）
- **⚠️ 只警告**：其他全部。等舊資料清完、確定不會誤擋，再考慮升成 ❌
- 與既有檢查 6（rate 沒 items）、8a（有結束沒開始，回饋槽）重複的不重列
- QA Check 工作表的「問題類型」欄會寫出槽位，例如「回饋槽位 7」

## 新戶活動編輯器（`promo-editor.gs` ＋ `PromoEditor.html`，2026-11-11 新增）

「New Cardholder Promos」一列一檔活動、同一張卡分散在好幾列（樂天 8 列）。編輯器**選一張卡就列出它所有的列**，
改完寫回原列。不改表結構、不碰 `exportToJSON`。跟單卡編輯器同一個 Apps Script 專案、同樣手動貼。

### 安裝（一次性；已裝好單卡編輯器的話）

1. 「擴充功能」→「Apps Script」
2. **再更新一次 `cards-export.gs`**（這次加了選單項目與 QA 檢查 13），貼完記得確認 `GITHUB_BRANCH`
3. **更新 `card-editor`**：貼上最新的 `apps-script/card-editor.gs`（新戶活動編輯器共用它的工具函式）
4. 「＋」→「指令碼」→ 檔名 `promo-editor` → 貼上 `apps-script/promo-editor.gs`
5. 「＋」→「HTML」→ 檔名 **`PromoEditor`** → 貼上 `apps-script/PromoEditor.html`
6. 存檔 → 回試算表 F5 → 「🎯 卡片管理」最下面出現「🎁 新戶活動編輯器」（第一次點會再要一次授權）

### 使用

- 上方選卡（清單顯示每張卡有幾檔活動，沒有活動的卡也列出來，可以從零新增）
- **申辦按鈕（卡片層級）**：整張卡共用一組，只顯示一次。改它會寫到這張卡「原本有填這欄」的每一列
  （都沒填就寫第一列）。各列填的不一樣時會列出來，按「用上面這個值統一所有列」就會在存檔時統一
- **每一檔活動一張卡片**：過期／未啟用的自動收合並標示；左側索引點一下跳過去
- `promo_types` 下方有「回饋加碼／定額回饋／首刷禮」快選，點一下加入或拿掉
- **「＋ 新增一檔活動」**：插在這張卡最後一列的下面（同卡的列保持在一起），並從上一檔
  （最後一檔啟用中的）複製 `new_customer_definition`、`promo_condition`、`link`；
  active 預設勾選。複製來的欄位下方有「↑ 從上一檔複製」提示。還沒存的新活動可以按「不要新增這檔」拿掉
- **不提供刪除**（2026-11-11 站長決定）：下架請取消勾選 active；真的要刪請到表上刪整列

### 存檔時的保護

- 只寫改過的格子；公式欄唯讀；新活動列會從上一列複製格式、勾選框與公式
- 驗證（與 QA 檢查 13 同一套）任何一條沒過就整筆不寫，並指出是哪一列／哪一檔新活動
- **這張卡的任何一列在你打開之後被改過，或多了／少了列**（例如自動化剛寫進來）→ 擋下，請重新載入。
  別張卡的列有變動、或上方插了列，不影響（會自動找回正確的列）

### 上線後的自我檢查（第一次用時做一次）

挑一張卡「＋ 新增一檔活動」，填類型、摘要、期間後存檔 → 回表上確認新列插在這張卡最後一列下面、
active 是勾選框、日期是日期 → 把那列 active 取消勾選存檔（或到表上刪掉）。
（離線測試：`node tools/apps-script-tests/promo-editor-test.js`）

### runQACheck 檢查 13（同次新增，一律 ⚠️ 不擋匯出）

- 每一列：日期格式／結束早於開始、`bonus_cap`・`voucher_amount` 不是數字（"12,000" 會被讀成 12）、
  `min_spend`・`luggage_*` 讀不出數字、`pick_rank` 不是 1–5 或 x、
  網址不是 http(s)、沒填 `promo_types` 或類型不認得（會被歸到「其他」）、啟用但沒填 `new_customer_summary`
- 跨列：同一張卡啟用中的列 `apply_cta_text`／`apply_cta_link` 不一致（匯出只取第一個）、
  啟用中的活動 `pick_rank` 1–5 重複

## 活動快寫（`activity-writer.gs` ＋ `ActivityWriter.html`，2026-11-13 新增）

貼一段活動原文 → 程式解析成各欄 → 逐格確認 → **直接寫進表**。選單「🎯 卡片管理 ▸ ✍️ 活動快寫」。
住在「PMC 管理系統」（跟兩個編輯器同一個專案，寫入就是呼叫它們的存檔函式，所以衝突偵測與存檔前檢查是同一套）。

- **`ActivityWriter.html` 是生成檔**，來源在 repo 的 `tools/activity-writer/`，不要在網頁編輯器改
- **這兩支走自動部署**（合併進 main 就更新），是「PMC 管理系統」裡唯二自動部署的檔；其他檔照舊手動貼

### 安裝（一次性，站長做）

1. 「PMC 管理系統」試算表 →「擴充功能」→「Apps Script」
2. 左側「檔案」旁的 ＋ →「指令碼」，命名 `activity-writer`；再 ＋ →「HTML」，命名 `ActivityWriter`。
   **兩個檔都不用貼內容**（留著預設的樣子就好，自動部署會填；大小寫要一樣）
3. 手動貼一次最新的 `cards-export.gs`（選單多了「✍️ 活動快寫」）與 `promo-editor.gs`（新增列時 `bonus_rate` 寫成數字）
4. 左側齒輪「專案設定」→ 複製「指令碼 ID」給 Claude，填進 `apps-script/deploy.json` 第二個專案的 `scriptId`
   （沒填之前自動部署會跳過這個專案，不影響自動化檔）
5. （要用 AI 重新解析才需要）同一頁最下面「指令碼屬性」新增 `GEMINI_API_KEY`，值跟自動化檔那把一樣
6. 合併進 main 後到 GitHub Actions 看 `apps-script-deploy` 是綠的 → 重新整理試算表 → 選單出現「✍️ 活動快寫」。
   第一次開會要求授權（多了「連到外部服務」：讀線上 cards.data 當詞庫、呼叫 Gemini）

### 使用

- 貼上原文就解析；卡片與「一般／領券／新戶」會自動判斷，可手動改
- **需要你審核**（2026-11-14）：程式沒把握的格子（黃色）和條件欄集中在最上面那一塊，每格一個勾選框。
  **寫入時只寫綠色的格子＋有勾的；沒勾的那格留空**（覆蓋既有槽時，沒勾＝那格被清空）。親手改過的格子會自動打勾；「全部勾選」一次勾完。
  率、通路（新戶另加類型與摘要）在審核區沒勾 → 擋下不寫
- **一次貼進多個活動**（2026-11-14）：原文有【活動1】【活動2】這種編號標題 → 上方出現「拆成 N 個分頁」，一頁一個活動、各自確認、各自寫入
  （左邊的原文會換成那一頁的；「回到整段」可還原）。沒有編號標題只會提示「可能有多個活動」，不自動拆——請一次貼一個
- **一般活動**：底部選要寫進哪一槽。通路跟既有槽位重疊時預設選那一槽（＝更新），否則選第一個空槽（跳過骨幹槽 14／21／22）。
  **有內容的槽要按兩次才覆蓋**。只寫 rate／cashbackModel／cap／minSpend／maxSpend／items／category／conditions／registerLink／periodStart／periodEnd
  這 11 欄；`daysRemaining_N`、`period_N` 是空的才補公式，已有內容不動
- **領券活動**（2026-11-13 加入）：寫進選定的 `couponMerchant_N` 那一組（通路、率、消費上限、條件、起訖日 6 欄），規則同上——
  同通路已有一張券時預設選那一槽、有內容要按兩次才覆蓋；`couponPeriod_N` 是空的才補公式。條件最後一句固定寫去哪領券
- **新戶活動**：插在這張卡最後一列的下面。這張卡已經有申辦按鈕（`apply_cta_*`）就不在新列重複寫——要改按鈕請用新戶活動編輯器
- 寫入被擋（格式不對、視窗開著時表被改過）會在底部顯示原因，**什麼都不會寫入**；按「重新讀表」再試
- 「複製這一列」還在，但視窗裡建議直接寫入（依欄名、不怕欄位順序變動）

### 上線後的自我檢查（第一次用時做一次）

假試算表測不到的三件事，請在真的表上各看一眼：寫進空槽後 `periodStart_N`／`periodEnd_N` 是**日期**（靠右對齊）不是文字；
補上的 `period_N` 公式顯示出期間；新戶新增的那一列 `active` 是勾選框、`bonus_rate` 是數字。

## 用詞統一（`term-unify.gs`，2026-10-14 新增）

**用途**：站長在「PMC 管理系統」的「統一詞」工作表維護商家統一寫法（品牌原大小寫、中英不空格、臺→台；欄位＝統一詞／其他寫法／搜尋別名／備註），這支把表套回試算表本身，並檢查寫法有沒有分岔。
**安裝**：貼進「PMC 管理系統」專案（不在 `deploy.json` 名單上，維持手動貼）。`cards-export.gs` 與自動化檔的 `benefits-parser.gs`（`pmcUnifyList_`，同規則各一份）也讀同一張統一詞表。

| 函數 | 做什麼 |
|---|---|
| `previewTermUnify` | 只看不改：把「會改哪些格、改前改後」寫進「用詞統一預覽」工作表 |
| `applyTermUnify` | 預覽沒問題後真的改（整項等於某個寫法才換；忽略大小寫／空白／全半形／臺台；MerchantPages 刻意不掃），改完預覽表標「已套用」 |
| `termConsistencyIssues_` | 寫法一致性檢查，`exportToJSON` 每次匯出自動跑，同一個名字有兩種以上寫法就跳提醒、不擋匯出 |

使用順序：`previewTermUnify` → 看過 → `applyTermUnify` → 再跑一次 `exportToJSON`。設計背景與為什麼要在源頭統一見 `docs/project/data-pipeline.md` 的「統一詞」（12d）。

## pmc-analytics-sync 完整同步腳本（`pmc-analytics-sync.gs`，2026-07-22 新增）

> ⚠️ **貼進 Sheets 前先確認拿對版本**（2026-09-03 實際踩到：從 `main` 取檔，貼下去等於
> 原地踏步）。**不要用行數判斷**——行數每次改動都會變。改用「搜關鍵字」：這份備份最新
> 加入的函數名（目前是 `updateUncoveredMerchants`，2026-09-08 加入）在舊版裡搜不到，
> 搜得到才是對的檔。
> 取檔一律從該次工作的分支，不是 repo 預設分支。

「PMC數據集中」試算表綁定 Apps Script 專案的**完整 Code.gs 備份**（GA4 + GSC + Clarity 每日同步），
供 Claude「行銷部門」Project 讀取 Sheet 討論 insights。**這是備份，實際執行版在該試算表的
擴充功能 → Apps Script，改動兩邊同步。** 跟 cards-export.gs 綁的「PMC 管理系統」是**不同專案**，別搞混。

> 設置背景／API token／每日額度等文字說明在 pmc-vault `projects/pmc-analytics-sync.md`
> （分工同「PMC 管理系統」：**vault 存知識、repo 存程式正本**）。
> 2026-07-22 起，舊的 `ga4-metrics-export.gs` drop-in 片段（`updateGA4Pages`）已**併入本完整檔**、
> 不再單獨保留（避免同一函數存兩處日後漂移）。

- **主流程**：`updateAllReports()`——每天**下午 5 點**（`atHour(17)`，實際落在 17:00–18:00 之間）
  由時間驅動觸發器叫醒。觸發條件是在 Apps Script「觸發條件」畫面手動建的（每天約 17:37），要改時間就去那裡改
  （2026-11-23 刪掉了會先刪光再重建觸發條件的 `createDailyTrigger`）。
  ⚠️ 2026-09-14 更正：這裡原本寫「每天 6 點」，與程式不符（`atHour(17)`）——**以程式為準**。
  **2026-07-31 起改為容錯式執行**：`syncClarityData()` 移到**最前面**（唯一「今天沒抓到就永遠
  沒有」的資料源），其餘每個報表各自包 `runStep_()` try/catch、互不拖累，最後**無論成敗一定**
  跑 `writeLastUpdated()`。舊版是一條直線，任一步 throw 就整個中止 → 當天 Clarity 永久遺失，
  且因為 log 也在最後，失敗完全靜默。更新紀錄格式改為 `✅ N 個報表全部更新成功` /
  `⚠️ N 個報表中 M 個失敗：<表名>（<錯誤>）`＋本次視窗日期＋Clarity 狀態＋歷史快照狀態。
  - 註：每個 update 函數都是「先打完 API 才 `clear()` 重寫」，所以某步失敗時該表**維持上次
    成功的內容**（不會被清空留白），表頭「本次更新」時間戳會停在上次，一眼看得出過期。
- **統計視窗標註（2026-07-31 新增）**：`GA4_頁面成效`／`GA4_流量來源`／`GSC_頁面`／`GSC_關鍵字`
  等覆寫式報表都是**滾動視窗快照**，但表上原本沒有任何時間座標。現在每張表第 1–2 列由
  `writeSnapshotSheet_()` 寫入標註（視窗類型／統計區間起訖與天數／寫入方式／資料來源／本次
  更新時間／列數上限等注意事項），**欄位標題移到第 3 列、資料從第 4 列開始、凍結前 3 列**。
  - ⚠️ **資料列從第 2 列變第 4 列**——試算表內若有圖表或 `QUERY()` 指向 `A2:D`，要改成 `A4:D`。
  - 視窗參數只有一處定義（`GA4_WINDOW_DAYS`／`GSC_WINDOW_DAYS`／`GSC_LAG_DAYS`／各表 rowLimit），
    送 API 的請求與表頭標註取自同一來源，**兩者不可能漂移**；`fetchGSCData()` 回傳
    `{ data, window }` 就是為了這件事。
  - `Clarity_每日` 與各 `*_歷史` 表**刻意不加標註**：它們是 append 表、每列自帶日期欄，時間
    座標比標註更精確，而在既有資料上方插列有搬錯資料的風險。
- **GA4**：`GA4_每日趨勢`／`GA4_流量來源`／`GA4_頁面成效`（每次 `clear()` 重寫）；全域
  `GA4_PROPERTY_ID=505426795`。`updateGA4Pages()` 用 `landingPage` 維度（非 `pagePath`，避免
  「維度指標不相容」）評估 /landing、/promos，搭配 landing.html 的 GA4 tag（property
  `G-RW8F159L52`）；指標含 Sessions、活躍／新用戶、新用戶佔比（`newUsers÷totalUsers`）、跳出率、
  互動率、平均參與時間（`userEngagementDuration÷activeUsers`）。
- **GA4 事件／申辦點擊（2026-07-31 新增）**：補上原本最大的盲區——舊版所有表只回答「有多少人
  來、從哪來、跳出多少」，完全沒有站內行為與轉換。
  - `GA4_事件成效`（`updateGA4Events`）：維度 `eventName`，含 `calculate_cashback`（核心功能
    使用量）、`view_card_detail`、`pin_card` 等；中文說明對照表在 `EVENT_LABELS`。
  - `GA4_申辦點擊` + `GA4_各卡點擊`（`updateGA4CardClicks`，**一次 API 呼叫產出兩張**）：
    維度 `customEvent:card_id` × `customEvent:card_name` × `customEvent:button_type`，
    `dimensionFilter` 只算 `button_click`。前者是卡片×按鈕明細，後者一卡一列、按鈕類型攤成欄
    （看 CTA 版位分佈）。`button_type` 取值與實際版位對照在 `BUTTON_TYPE_LABELS`。
    - **樞紐表依 `card_id` 分組而非 `card_name`**：名稱是會變動的顯示字串（呼應鐵則 6），
      card_id 才是能跟 `cards.data` 對起來的穩定識別碼；視窗中途改過名的卡用 id 分組才會
      合成一列（顯示名取該 id 底下點擊最多的寫法）而不是裂成兩列。
  - `GA4_熱門搜尋` + `GA4_搜尋落空`（`updateGA4MerchantSearches`，**一次 API 呼叫產出兩張**）：
    維度 `customEvent:merchant` × `customEvent:has_match`，只算 `calculate_cashback`
    事件——**用戶在回饋試算框實際打進去的字**。這是整個資料中心唯一的第一方需求訊號：
    GSC_關鍵字 告訴你「他們在 Google 搜什麼才找到本站」，這張告訴你「他們進來之後想問
    什麼」，兩者常常完全不同，**兩張要分開看、不要混為一談**。
    - `GA4_熱門搜尋` 依試算次數排，has_match 攤成「有對到／沒對到／未知(註冊前)」三欄；
      `GA4_搜尋落空` 只留沒對到的、依沒對到次數排＝**cards.data 的資料補齊優先順序清單**。
    - **刻意不放「搜尋用戶數」**：`totalUsers` 在 has_match 拆開後不能相加（同一人既有對到
      又有沒對到會被算兩次），與其給一個會被誤用的數字，不如只留可加總的次數。
    - 未對到率＝沒對到÷(有對到+沒對到)，不含未知；分母為 0 時**留空而非寫 0**（全是註冊前
      的舊資料，不該看起來像「都對到了」）。
  - ⚠️ **自訂參數要能用 Data API 查，必須先在 GA4「管理 → 自訂定義」註冊成自訂維度**。
    目前 4 個都已註冊（`card_id`／`card_name`／`merchant` 自 2025-11-23、`button_type`
    自 2026-06-07），所以這幾個維度都有上線至今的完整歷史。
    `has_match` 於 2026-07-31 補註冊（`calculate_cashback` 有送，`true`/`false`＝這次試算
    有沒有對到資料），驅動 `GA4_搜尋落空`。
    - ⚠️ **GA4 對註冊前的資料不回填**，所以 has_match 剛註冊那陣子，多數列會落在
      「未知(註冊前)」欄，有對到／沒對到的拆分要等新資料累積，`GA4_搜尋落空` 一開始可能是空的。
    - 還可考慮註冊 `amount`（試算金額）成**自訂指標**。
    - 沒註冊就查會回 API 錯誤，但因為有 `runStep_` 隔離，只會壞那一步、不影響其他報表。
- **GSC**：`GSC_關鍵字`／`GSC_頁面`，`GSC_SITE_URL=sc-domain:pickmycard.app`（Domain property 格式），
  資料抓到「今天−3 天」留延遲緩衝。
  - **2026-07-31 修正 off-by-one**：Search Console API 的 `startDate`/`endDate` **都是含的**，
    舊版 `setDate(-28)` 實際取到 **29 天**（多算一個星期幾，週間季節性被灌水）。已改為
    `-(GSC_WINDOW_DAYS - 1)`，現在正好 28 天＝4 個完整週。**修正後 GSC 兩張表的數字會比舊版
    略低，是修正不是退步。**
- **歷史快照累積（2026-07-31 新增）**：滾動視窗表每次都覆寫，今天蓋掉昨天 → 「關鍵字排名從
  15 爬到 8」「改版前後跳出率差多少」永遠查不到。現在每週存一份帶「快照日期＋視窗起訖」的副本
  到 `GSC_關鍵字_歷史`／`GSC_頁面_歷史`／`GA4_頁面成效_歷史`／`GA4_流量來源_歷史`／
  `GA4_申辦點擊_歷史`／`GA4_熱門搜尋_歷史`（append，永不覆蓋）。
  - **表頭一致性檢查**（`appendHistoryRows_`）：往報表加維度會讓欄數變多，而舊列是照舊表頭
    排的。沒有這個檢查，新列會從 A 欄開始塞、每欄往右錯開一格**且不會報錯**，整張歷史表靜默
    壞掉。對不上時直接 throw，每張表各自 try/catch（一張表壞不該讓其他表這週也存不成），
    訊息會寫進「更新紀錄」。**處理方式：把該張歷史表刪掉讓它以新表頭重建**，再跑
    `snapshotHistoryNow()`——歷史表是週快照，重建只損失還沒累積的那幾份，比留一張錯位的表好。
  - **為什麼每週不每天**：底下視窗本來就是 28/30 天滾動，相鄰兩天內容 96% 重疊，天天存只是把
    幾乎一樣的東西抄 365 遍還撐爆列數。快照日由 `HISTORY_SNAPSHOT_WEEKDAY`（預設 1＝週一）決定，
    同日重跑用指令碼屬性 `HISTORY_LAST_SNAPSHOT_DATE` 去重。
  - 資料來源是主流程已經抓回來的結果（各 update 函數回傳 `{ headers, values, window }`），
    **不會為了存歷史多打 API**；某步失敗時該表這週就不存，不會寫一份空的假快照。
  - 列數控制：關鍵字只存前 `HISTORY_KEYWORD_TOP_N`（200）名、其餘 `HISTORY_TOP_N`（100）。
    估算 200×8×52 ≈ 8.3 萬儲存格/年，離 1,000 萬上限很遠。
  - **`snapshotHistoryNow()`**：手動存一份（不管星期幾、不管存過沒，會重抓 API）。用途是剛上線
    時先種第一個資料點、或改版前後各留一份對照。
- **GA4 按鈕點擊逐日（2026-09-03 新增）**：`GA4_按鈕點擊`（`importGA4ButtonClicksDaily`）
  是**累積期間表**——每天由 `updateAllReports()` 重抓全區間覆寫（同 `importGA4History`），
  因此**不需要週快照**，它本身就是歷史。維度 `eventName` × `customEvent:button_type` × `date`，
  指標 `eventCount` + `totalUsers`，`dimensionFilter` 只算 `button_click`，
  回填起點 `BUTTON_CLICK_START_DATE = 2026-06-07`（＝`button_type` 的註冊日）。
  - **補的是哪個盲區**：`GA4_申辦點擊`／`GA4_各卡點擊` 是滾動 30 天、以「卡片」為主軸——
    看得出「哪張卡的哪個版位被點」，看不出「某個 CTA 版位隨時間怎麼變」。改了按鈕、上了新版位，
    效果是漲是跌，30 天快照沒有時間軸可比。
  - **為什麼是「每天重抓全區間」而不是「只抓昨天、append」**（同一天的資料抓一次就定案，
    重抓看似浪費）：① **漏一天就永久漏掉**——append 表只要排程沒觸發或跑到一半中斷，那天沒有
    第二次機會（週快照 2026-07-27／08-24 兩次就是這樣永久遺失）；重抓全區間天生自癒，今天沒跑成
    明天跑一次就全回來。② **GA4 近期數字會事後微調**（身分識別／建模、跨裝置歸戶），只抓昨天
    等於把當下那版暫時數字永久固化。③ **成本是零**——一天 1 次 `runReport`、目前約 1,500 列，
    兩年後約 4,500 列，執行時間以秒計。真的跑到有感再改成「append 昨天＋重抓最近 7 天」。
  - ⚠️ **回填起點 2026-06-07 是實測修正的**（2026-09-03）。原本設 `2026-01-01`，假設
    「註冊前那段會回 `(not set)`，至少留得住按鈕點擊總量的逐日趨勢」——**這個假設是錯的**。
    實跑後表上第一列就是 `2026/06/07`，01-01～06-06 **一列都沒有**：查詢帶了
    `customEvent:button_type` 這個維度時，GA4 對註冊日之前的事件是**不回傳**，
    不是回 `(not set)`。往前多要 158 天純粹白跑，只是把一支本來就最重的查詢
    （3 維度 × 數個月）再拉長 2.8 倍——那也是它在 `updateAllReports()` 裡吃到 502 的原因之一。
    要看「不分版位的按鈕點擊總量」逐日趨勢，該查的是**不帶** `button_type` 維度的
    `eventName=button_click`，不是這張表。
  - **502 重試**（`runReportWithOneRetry_`）：GA4 Data API 偶發 502，這支最重的查詢
    2026-09-03 首跑 `updateAllReports()` 就中了一次、單獨重跑立刻成功＝典型暫時性錯誤。
    包一次重試（間隔 3 秒）純粹是**為了不要在「更新紀錄」留一行沒必要的 ⚠️**，
    讓真正該看的失敗不被雜訊淹掉——就算重試也失敗一樣不掉資料（`runStep_` 會隔離，
    表維持上次成功內容，而這張表每天重抓全區間、隔天自己補回來）。
    **只包這一支**：其餘 7 支 GA4 查詢都輕得多、也有數月乾淨紀錄，沒理由一起改。
  - **刻意不用 `inListFilter` 只查指定的 8 個 button_type**：那樣前端日後新增按鈕類型會被
    靜默丟掉、沒人會發現。只用 `eventName=button_click` 過濾取回全部，未知類型在「按鈕位置
    說明」欄留白＝一眼看得出「有新東西要補進 `BUTTON_TYPE_LABELS`」。
  - **`orderBys` 用日期由新到舊**：`request.limit` 是從尾端截斷的，排新→舊時被截掉的是最早
    的日期；排舊→新則會是最近幾天憑空消失、而且不會有人發現。寫進表前再翻回舊→新。
  - ⚠️ **A 欄日期寫的是真正的 `Date` 物件、不是 `'YYYY/MM/DD'` 字串**（另設
    `setNumberFormat('yyyy/mm/dd')`）。兩個理由：① `GA4_每月新舊用戶` 的「申辦按鈕點擊數」
    要用 `SUMIFS` 依 `">="&月初` 這種**日期比較**彙總這張表，欄位是文字的話一筆都對不到，
    而且**不報錯、只回 0**，看起來像「那個月真的沒人點」；② 文字日期在 Google 圖表裡
    不會被當成時間軸（變成等距類別軸），逐日趨勢表最主要的用途就廢了。
  - `BUTTON_TYPE_RETIRED`（預設空）：某個 button_type 真的停用後填 `{ 類型: 'YYYY/MM' }`，
    說明欄就會加註「已停用，保留歷史」，免得看到量歸零以為追蹤壞了。
    ⚠️ **`search_result_apply` 目前還在發送中，不能標成已停用**——`js/results-display.js`
    在搜尋結果列產出的「立即申辦」pill 只有 `.promo-apply-cta-btn` 這一個 class，
    而 `js/quick-options-misc.js` 判斷鏈最後一支 `else` 就是它。
- **`GA4_每月新舊用戶` 是人工維護的表，⚠️ 程式只准 append、絕對不准覆寫**（2026-09-03 訂）：
  那張表有站長手動維護的 **`備註` 欄（當月做了什麼動作：Threads 尖峰、Landing page 上線、
  SEO 優化包……）** 與整片條件式格式，而 `writeSnapshotSheet_()` 第一件事就是 `sheet.clear()`
  ——掛上排程等於每天把備註清空一次。**這張表存在的意義就是把「當月動作」與「新舊用戶變化」
  綁在一起**，備註欄是它唯一不可再生的資料。
  - 欄位：A 月份／B 總用戶／C 新用戶／D 新用戶佔比／E 回訪用戶／F 回訪佔比／
    G 平均參與時間／H 較前月（＝平均參與時間的月增率）／I 平均每日新用戶／
    J 平均每日回訪用戶／K 備註。
  - **I／J 用試算表公式算，分母是該月的月曆天數**（站長指定「月份都以完整月計」）：
    `=IFERROR(C2/DAY(EOMONTH(IF(ISNUMBER($A2),$A2,DATEVALUE($A2&"/01")),0)),"")`，
    J 欄把 `C2` 換成 `E2`。`ISNUMBER` 那層是為了 A 欄不管存成日期或文字都算得出來。
  - ⚠️ **當月那一列在月底前一律偏低**（分子只累積到今天、分母已是整月天數）。
    月中不要拿當月去跟已完成的月比。
  - `回訪佔比`(F)＝`回訪用戶÷(新用戶+回訪用戶)`，所以 `新用戶佔比`(D) 就是 `=1-F2`。
  - `總用戶`(B)：**不等於** C+E（GA4 各維度值各自去重，同一人可能當月既算新用戶又出現在
    回訪，加起來會灌水）。2026/08 以前由站長手動補齊，之後由 `appendMonthlyUserRow()` 帶入。
  - **當月那列一律等月結後才建**（2026-09-03 訂）。這樣 I／J 的分子分母永遠同步，
    表上不會出現「還在長的半個月」，`備註` 也才寫得完整。
  - **`appendMonthlyUserRow()`：每月自動補上個月那一列**（2026-09-03 加入，掛在
    `updateAllReports()`）。全檔**唯一會寫進人工維護表的函數**，五個安全性質缺一不可：
    ① **只 append、永遠不 clear**（禁止在這裡用 `writeSnapshotSheet_`——初版就是這樣寫的，
    會把備註每天清空一次）；② **欄位用表頭文字定位、不寫死欄號**（`MONTHLY_COLS`），
    對不到或**欄名重複**就 throw，訊息直接寫進「更新紀錄」（`indexOf` 遇重複只抓最前面那個，
    `cards-export` 就是這樣掉過整組資料）；③ **先把上一列整列 `copyTo` 下來**——公式、
    數字格式、條件式格式一起帶下來，所以佔比／較前月／日均／當月申辦點擊數這些**公式欄
    自動延續，程式裡不重寫任何一條試算表公式**；④ **同月已存在就略過**（它每天跟著跑，
    沒有防重複會每天多一列）；⑤ **只補已完整結束的上一個月**，且要等到次月第
    `MONTHLY_ROW_APPEND_DAY`（預設 **2**）天——刻意不是 1 號，GA4 對最近 1–2 天的數字
    還會事後微調（同批改動實測 `GA4_按鈕點擊` 兩次執行間 155→158 列就是這回事）。
    - **API 成本一個月只花一次**：所有不花 API 的檢查都排在查詢之前，非補列日直接 return，
      平常日這一步的 `runReport` 是 **0** 次；補列當天 +2 次（新舊拆分／整月總數各一支）。
    - **補完的列備註是空的**，`writeLastUpdated()` 會把「已補 YYYY/MM 一列……⚠️ 備註欄待
      手動填寫」寫進「更新紀錄」——那是唯一的通知管道，沒看到就不會有人回去填。
    - **`總用戶` 由查詢 B（不拆維度的整月 `activeUsers`）取得**，這正是它不能用
      `新用戶＋回訪用戶` 算出來的原因：那兩個是各自去重的，相加會略為灌水。
  - **`申辦按鈕點擊數`**（K 欄，`備註` 左邊；2026-09-03 由「當月申辦按鈕點擊數」改名——
    **改欄名不影響程式**，`appendMonthlyUserRow()` 只用表頭文字定位它自己要寫的 5 個純資料欄，
    公式欄一律靠 `copyTo` 延續）：從 `GA4_按鈕點擊` 用 `SUMIFS` 彙總，
    只算 `button_type` 含 `apply` 的 6 種（`spotlight_apply`／`detail_header_apply`／
    `detail_sticky_apply`／`card_apply`／`search_result_apply`／`promos_page_apply`），
    排除 `spotlight_compare`／`spotlight_info`。`spotlight_apply` 2026-11-23 停用（按鈕已移除，歷史月份照算）；
    同日新增的 `spotlight_promo`（推薦活動 modal 的新戶膠囊，連到站內 /promos/<id>）與
    `detail_official_site`（詳情頁官網連結）都不是申辦，名稱刻意不帶 `apply`，不會被算進來。
    ```
    =IFERROR(LET(ms,IF(ISNUMBER($A2),EOMONTH($A2,-1)+1,DATEVALUE($A2&"/01")),me,EOMONTH(ms,0),
     IF(ms<DATE(2026,7,1),"—",
      SUMIFS('GA4_按鈕點擊'!$E$4:$E,'GA4_按鈕點擊'!$A$4:$A,">="&ms,
             'GA4_按鈕點擊'!$A$4:$A,"<="&me,'GA4_按鈕點擊'!$C$4:$C,"*apply*"))),"")
    ```
    - **最外層的 `IFERROR` 不是裝飾**：這欄會被預先下拉到還沒有資料的空列，
      而 `A` 空白時 `DATEVALUE("/01")` 會炸出 `#VALUE!` 塞滿整欄（I／J 一開始就有包所以沒事）。
    - `"*apply*"` 是**萬用字元比對，不是硬編清單**——前端日後新增 `xxx_apply` 會自動被納入。
    - `$4` 起算是因為 `writeSnapshotSheet_()` 的前 3 列是視窗標註與欄位標題。
    - ⚠️ **2026/07 以前一律顯示 `—`，這是刻意的**：`GA4_按鈕點擊` 的資料就是從
      2026-06-07（`button_type` 註冊日）才開始存在，更早的月份查得到的是 **0**，
      而 2026/06 只有 24 天。沒有這道閘門，表上會出現「申辦點擊從 0 暴增」的假訊號
      ——那是追蹤上線，不是成效。**2026/07 才是第一個可用的完整月。**
    - **貼上順序不能反**（2026-09-03 實際踩到）：一定是「先貼程式 → 跑
      `importGA4ButtonClicksDaily()` 讓分頁長出來 → 再貼 K 欄公式」。反過來的話
      2026/07 之後那幾列會是 `#N/A`（那張表還不存在），而 2026/07 以前的 `—`
      **照樣正常顯示**——因為 `IF` 先短路了、根本沒碰到那張表。
      所以「一片 `—` 夾幾個 `#N/A`」不是公式壞掉，是分頁還沒生出來。
      分頁補上後 K 欄會自己變成數字，不用重貼公式。
    - **驗算方式**：`=COUNTA('GA4_按鈕點擊'!A4:A)` 貼在任一空格。報錯＝分頁名稱對不上；
      回 0＝分頁在但沒資料（程式沒跑成，看「更新紀錄」）；回約 1,500＝資料正常。

- **`未覆蓋商家追蹤` 是人工維護的表，⚠️ 程式只准 upsert、絕對不准重建**（2026-09-08 新增，
  `updateUncoveredMerchants()`，掛在 `updateAllReports()`）：補的盲區是 `GA4_搜尋落空` 只有
  **滾動 30 天覆寫**——它回答得了「現在誰在問我們答不出來的東西」，回答不了「這個詞什麼時候
  第一次出現」「我們什麼時候補好的」「補完之後真的沒人再問了嗎」。那三題要**跨執行的持久
  記錄**才答得出來。
  - 欄位（站長手建）：`商家詞`／`首次出現日`／`最近出現日`／`最近視窗未對到次數`／
    `歷史最高未對到次數`／`狀態`／`覆蓋日期`／`備註`。表頭上方第 1–2 列由程式寫入標註
    （規則全寫在那兩列，讀表的人不看程式也解讀得了數字）；表頭原本在第 1 列的話，
    **第一次執行會 `insertRowsBefore` 插兩列**把它推到第 3 列——插列不覆寫，既有資料與格式
    一起往下移，之後每次執行都是 no-op。
  - ⚠️⚠️ **未對到次數是「覆寫」不是「累加」**——這是全段最容易寫錯、錯了也不會有人發現的
    一件事。來源視窗滾動 30 天，今天與昨天有 29 天重疊，同一批試算會被連續約 30 次執行各看到
    一次；任何 `舊值 + 本次值` 的寫法都會把同一批事件乘上約 30 倍，數字看起來很嚴重但完全是
    假的，而且因為它「只是偏大」不會 throw。`最近視窗未對到次數` ＝本次執行看到的值；
    歷史嚴重度看 `歷史最高未對到次數`（**取 max，同樣不是加總**）。
  - **upsert 規則**：`沒對到 > 0` 的詞，表上沒有就 append（首次＝最近＝今天、兩個次數欄都填
    本次值、狀態「未覆蓋」）；已經有就只更新 `最近出現日`／`最近視窗未對到次數`／
    `歷史最高未對到次數`。**沒出現在本次視窗的詞整列不動**（數字停在最後一次出現時，
    新鮮度看 `最近出現日`），全對到的新詞**不會**被新增進來。
  - **自動標記「待確認」（⚠️ 不是「已覆蓋」）**：本次視窗 `沒對到 = 0` 且 `有對到 > 0`，
    且該列狀態仍是「未覆蓋」、`覆蓋日期` 空白 → 改成「**待確認**」並寫上偵測到的日期，
    同時把 `最近視窗未對到次數` 歸 0（剛標記卻留著舊次數會自相矛盾）。
    `最近出現日` **刻意停在最後一次落空那天**，跟 `覆蓋日期` 並排才讀得出隔了多久。
    - **分工是「程式只寫觀察、人寫結論」**：程式驗證得了的事實只有「最近 30 天沒人以會落空的
      方式查到它」，那**不等於**我們補好了。`has_match` 是「`findMatchingItem(輸入字串)` 有沒有
      回傳東西」（`js/cashback-engine.js`），而它吃前端**「精準搜尋」勾選框**
      （`js/home-ui.js` 的 `exactOnly`）——同一個字串，勾了要完全一致才算對到、沒勾走放寬比對。
      所以「這 30 天沒落空」有三種可能：① 真的補了資料 ②【誤判】這陣子剛好只有沒勾精準搜尋的人
      查它（「全聯福利中心」勾了會落空、沒勾對到「全聯」）③【誤判】舊的落空事件滾出 30 天視窗了。
    - **「已覆蓋」只有人寫得起，程式只會讀不會寫**。查證資料真的補上後自己把狀態改成「已覆蓋」，
      程式只動狀態為「未覆蓋」的列，改完就永遠不會再被碰。確認是誤判要重新打開的話：
      狀態改回「未覆蓋」**並清掉覆蓋日期**，兩件都做才會重新納入自動判斷。
    - 只有 `有對到 > 0` 才算數：全是 has_match 註冊前的「未知」資料不能當成補好了。
    - **已標記／已覆蓋的詞再度落空時程式不會自動翻回「未覆蓋」**（狀態是人工欄），但
      `最近視窗未對到次數` 會 > 0，用它就篩得出退步的項目。
  - **人工欄保護**：`備註` 程式**永遠不寫**；站長把 `狀態` 設成「不處理」的列，
    `狀態`／`覆蓋日期`／`備註` 從此不再被程式碰，只更新日期與次數欄。
  - 其餘防呆同 `GA4_每月新舊用戶`：欄位用表頭文字定位（`UNCOVERED_COLS`）、**欄名重複就
    throw**、分頁不存在就略過。來源欄位也用表頭文字對位（`UNCOVERED_SOURCE_COLS`），
    `updateGA4MerchantSearches()` 日後加欄不會靜默錯位。
  - **API 成本：每天 1 次 `runReport`**。搜尋資料直接用 `collected.searches`（`GA4_熱門搜尋`
    那步已經抓回來的，不重複打）；額外那一次是 `uncoveredLastMissDates_()` 查落空日期用的。
    `GA4_熱門搜尋` 那步失敗時（`collected.searches === null`）**什麼都不動**、也不會寫一份空資料進去。
  - **`最近出現日` ＝ GA4 事件日期，不是程式執行日**（2026-09-11 修正）：舊版只要視窗裡還留著
    一筆舊落空就把它刷成今天，看起來像「今天還有人落空」，站長因此誤判「昨天修好的 bug 今天
    又復發」。現在由 `uncoveredLastMissDates_()`（維度 `customEvent:merchant` × `date`，
    伺服器端過濾 `eventName=calculate_cashback AND has_match=false`）取每個詞的最大日期。
    - **查不到就整欄不動**（維持上次的正確值），**不退回寫執行日**——那正是被修掉的誤導行為。
    - **`首次出現日` 維持原語義**＝這個詞第一次被本表記錄下來的**執行日**，刻意不改。
    - 刻意不在 `updateGA4MerchantSearches()` 加 `date` 維度：那支的回傳同時餵給 `GA4_熱門搜尋`、
      `GA4_搜尋落空` 與週歷史快照三處，加維度會讓列數乘上天數、撞上 `GA4_SEARCH_ROW_LIMIT`
      把熱門搜尋表截斷。
  - 空框送出（GA4 的 `(not set)`）不列入——那是沒輸入，不是覆蓋缺口。
  - **「未覆蓋」＝全站所有卡片都沒有這個項目，與用戶選了哪幾張卡無關**（站長 2026-09-14 問過）：
    `findMatchingItem()` 掃的是整個 `cardsData.cards`（`js/search-match.js`），比對範圍是每張卡的
    `cashbackRates.items`（連隱藏 rate 也算）與領券商家，
    只要**任何一張卡**對得上 `has_match` 就是 true。所以這張表上的詞是真正的資料缺口，
    不會因為用戶剛好沒勾到那張卡而被誤記。
  - **剛標成已覆蓋的詞，「最近視窗未對到次數」不會馬上歸零**：來源是滾動 30 天，補好之前那些
    落空紀錄還會留在視窗裡最多 30 天。判斷方式看 `最近出現日` 有沒有**晚於**`覆蓋日期`
    ——晚於＝補了還在落空，要回頭查；早於＝補好後沒再落空過，等數字自己滾掉即可。
  - ⚠️ **商家詞欄 append 前一定要先 `setNumberFormat('@')`**（2026-09-09 首次上線實測到的坑）：
    `setValues()` 寫字串等同「在儲存格打字」，Sheets 照樣做自動判讀——`7-11` 會變成日期
    2026/7/11、`711` 會變成數字。**變成日期就完了**：下次執行讀回來是 `Date`、跟 GA4 的字串
    對不上，那個詞會**每天被重複 append 一次**，原本那列還永遠不會更新。
    （數字沒事，`String(711)` 還是 `'711'` 對得回去。）
    - 分頁上**一眼看出中招**：商家詞靠左＝文字（正常），靠右＝被轉型了。
    - 已經被寫壞的列救不回來（`7-11` 與 `7/11` 會變成同一個日期，反推是猜的），
      程式會在「更新紀錄」點出有幾列中招，**手動刪掉那幾列**，下次執行會以純文字重建。
  - **手動跑一次用 `runUncoveredMerchantsNow()`**（編輯器上方函數選它 → Run）。
    ⚠️ **不要直接選 `updateUncoveredMerchants` 去跑**：它需要參數，而編輯器的 Run 按鈕
    傳不了參數，會拿到 `undefined` 只回一句「略過」——看起來像壞掉，其實只是沒資料。
    手動入口自己抓一次 GA4（1 次 `runReport`），會順便重寫 `GA4_熱門搜尋`／`GA4_搜尋落空`
    （本來就每天覆寫，無副作用），不跑 Clarity、不動其他分頁。
  - 每次執行的「新增 N 個／標記待確認 M 個」寫進「更新紀錄」（`writeLastUpdated()` 第 5 個參數）
    ——新詞要有人去看、標成「待確認」的列要有人回頭查證，不寫在那裡就沒有人會知道表變了。

- **Clarity**：`syncClarityData()` 寫 `Clarity_每日`（**append 累加、不覆蓋**——API 只留 1–3 天資料）。
  硬限制：每專案每天 **10 次** API 呼叫（不分來源、手動也算，超過整專案當天被鎖）。防重複用指令碼
  屬性 `CLARITY_LAST_SYNC_DATE`（**呼叫前擋、成功才記**）；token 存 `CLARITY_API_TOKEN`；401/429 在
  log 明講原因。寫入前濾 `.pages.dev`（preview 流量）＋URL 正規化聚合（次數類加總、平均類依工作
  階段數加權平均）。
- **全域共用**：`getOrCreateSheet()`、`formatDate()`；`GA4_PROPERTY_ID`、`GSC_SITE_URL`、
  `CLARITY_*` 常數。**絕不重複宣告 const**（重複宣告會讓整個專案語法錯誤停擺——舊版範本踩過）。
- **依賴**：進階服務 `AnalyticsData`（GA4，專案已加）；GSC 用執行帳號 OAuth token；Clarity 走
  `UrlFetchApp` + Bearer token。執行帳號對 GA4 property 有檢視權限（既有 GA4 報表能跑＝已具備）。

## 免費額度（2026-07-20 盤點；匯出流程設計須顧及）

| 服務 | 免費額度 | 本專案用量與注意點 |
|---|---|---|
| Cloudflare Pages | **500 builds/月**、同時 1 build | push 到 main 的**每個 commit 各觸發一次 build**。舊匯出流程一次 4+ commits＝4+ builds（每日匯出≈120+/月，一日多次匯出會逼近上限）；2026-07-20 起改單一 build。另外**日常開發 merge 到 main 也各算一次**——多個小 PR 分開 merge 比 squash 成一次更耗額度 |
| Apps Script（免費帳號） | 單次執行 6 分鐘；觸發器總計 90 分/日；UrlFetchApp 20,000 次/日；MailApp 收件人 100/日 | 匯出目前約 10 餘次 HTTP 呼叫、遠低於上限。**商家頁生成器上線後**每頁多 2 次呼叫＋生成時間，頁數多時留意 6 分鐘上限（逼近時分批或改用 git tree API 一次 commit） |
| GA4 Data API（標準資源） | 每資源每日約 20 萬 tokens／每小時約 4 萬；並行 10 個請求；**API 本身不收費，超額是被拒絕不是被計費** | `updateAllReports()` 每天呼叫 `runReport` **8 次**（2026-09-03 新增 GA4_按鈕點擊 前是 7 次；每月補列那天 +2 次＝10 次，其餘日子 `appendMonthlyUserRow()` 在打 API 前就 return），距離配額 3 個數量級以上。`GA4_按鈕點擊` 是**累積期間、每天重抓全區間**，token 成本會隨資料期間緩慢變大——但成長的是單次查詢的列數（每年約 +3,000 列），不是呼叫次數 |
| Google Sheets 本體 | 單一試算表 1,000 萬儲存格 | 目前規模（數十卡×數百欄）差 3 個數量級以上；Apps Script 內建 `SpreadsheetApp` 不消耗 Sheets API 配額，無 API 額度問題 |

## promos.html 靜態生成（新戶活動一覽頁，2026-07-15 新增）

`exportToJSON()` 現在除了 `cards.data` / `cards.version`，還會多 commit 一個 `promos.html`
（給 SEO／社群轉貼用的「新戶活動一覽」落地頁，糖果果凍風 UI）。生成邏輯與資料流細節見
`docs/project/promos.md`，這裡只記站長要做的事與程式位置。

- **函數**：`generatePromosPageHtml(exportData)`（純函數，不呼叫任何 Sheets/Apps Script API），
  在 `exportToJSON()` 內讀完 `newCardholderPromos` / `cardApplyCtas` 後呼叫，回傳的 HTML
  字串跟著 `cards.data` 一起丟進 `publishToGitHub()`。
- **⚠️ 站長需要做的一次性動作**：這次 `cards-export.gs` 新增了 `generatePromosPageHtml`
  及其小工具函數（`pmc*` 開頭，含 `PMC_SITE_URL` 等常數）、並修改了 `exportToJSON()` 與
  `publishToGitHub()` 的呼叫方式——**必須把整份新版 `cards-export.gs` 貼回 Google Sheets
  的 Apps Script 專案，否則下次匯出不會產生 / 更新 `promos.html`**（Sheets 端會繼續執行舊版
  `publishToGitHub(encoded)`，只有一個參數，不會出錯，但也不會生成新戶活動頁）。
- **同步檢查方式**：在 Sheets 的 Apps Script 編輯器貼上後，執行一次「📥 匯出 JSON」，
  完成提示的訊息框最後一行應該會多一行「promos.html 已同步更新（... 筆活動中...）」；
  GitHub repo 的 commit 紀錄裡應該看到 `promos.html` 跟 `cards.data`/`cards.version` 同一次
  commit 一起更新。
- **repo 裡的 `promos.html` 只是初版備份**：由 scratchpad 臨時 Node harness 執行
  `generatePromosPageHtml()` 餵當時的 `cards.data` 產生，之後每次 Sheets 端匯出都會覆蓋成
  最新版本——**別在 repo 手改 `promos.html` 的卡片內容**，改了下次匯出照樣會被蓋掉；要調整
  版面/樣式改 `promos.css`，要調整互動邏輯改 `promos.js`（這兩個檔案不受生成流程管，可直接
  在 repo 改動、正常走 `tools/preflight.sh` 流程即可）。

## 每月自動備份（.xlsx 寄信，2026-07-12 新增）

Google Sheet 是唯一存放「原始資料全貌」的地方（公式、欄位結構、監控清單/QA 等工作表），
cards.data 的 git 歷史只涵蓋匯出內容——這是備份鏈上唯一的 Google 帳號單點。每月自動把
整本試算表以 .xlsx 附件寄到信箱，收到後存到 Google 以外的位置即補上此缺口。

| 項目 | 內容 |
|---|---|
| 函數 | `sendBackupEmail`（寄一份）、`setupMonthlyBackupTrigger`（建立每月觸發器） |
| 選單 | 「📦 立即寄送試算表備份」「⏰ 啟用每月自動備份」 |
| 排程 | 每月 1 日 9–10 點（由 `setupMonthlyBackupTrigger` 建立；重跑會先清舊觸發器，不會重複寄） |
| 收件人 | `BACKUP_EMAIL` 常數留空 = 寄給試算表登入帳號（比照權益監控慣例） |
| 啟用步驟 | 貼上新版程式 → 選單「⏰ 啟用每月自動備份」跑一次（會要求授權寄信/觸發器權限）→ 可用「📦 立即寄送」先測試一封 |

> 註：權益解析／主要活動解析的完整說明已移至本檔後段（分檔後版本），此處舊段落已於 2026-07-17 併除。

## 「🤖 權益自動化」選單 ↔ 分頁對照表（2026-08-05 建立，自動化檔用）

**2026-10-04 選單改版**（站長：「每次按選單都要動用大量腦力」）：標籤改寫成「你想做什麼」，不寫「來源分頁 → 產出分頁」；
不常用的收進「其他工具」子選單；新增「📖 使用說明」。函數名一個都沒改（觸發器不受影響）。
給人看的流程圖：https://claude.ai/artifact/Ak6AfxZfsK1jAHN8vhDw7L（欄位速查那段由 `sheet-guide.gs` 的 `GUIDE_NOTES` 產生，兩邊同一份內容）。

分頁改成 `1~4` 編號制後，選單標籤還在用舊名（「解析輸入」「收件匣」），對不上哪個動作吃哪個分頁。
現在標籤一律是**「動作：來源分頁 → 產出分頁」**，分頁只寫編號＋簡稱（動作名已經指明新戶活動／新卡，
分頁全名的括號後綴是多餘的、也會讓選單過寬）。標籤寫在 `benefits-parser.gs` 的 `buildAutomationMenu_`。

| 選單動作（打開試算表看到的字） | 函數 | 讀哪個分頁 | 寫哪個分頁 | 程式檔 |
|---|---|---|---|---|
| ① 檢查監控清單的網頁有沒有改 | `checkWatchlist` | `1-監控清單`（`active=TRUE` 的列） | `2-變動通知`（沒有會自動建）＋寄 Email；回寫 `last_snapshot`／`last_checked` | `watchlist-monitor.gs` |
| 其他工具 ▸ 檢查監控清單有沒有填錯 | `checkWatchlistConfig` | `1-監控清單` | 不寫任何分頁，結果跳視窗 | `watchlist-monitor.gs` |
| ② 處理變動通知（公開／封存／刪除） | `processInboxRows` | `2-變動通知` 的「公開／封存／刪除」欄（照打的字分派三種動作） | 公開→**跨檔**寫資料檔的 `變動紀錄`＋回填「已發布」；封存→`2-封存（變動通知）`；刪除→整列刪掉 | `benefits-parser.gs`（搬/刪的執行在 `watchlist-monitor.gs`） |
| AI 拆新戶活動：變動通知裡的 | `parseInboxNewPromos` | `2-變動通知`（狀態＝`待解析` 的列） | `4-待審核（新戶活動）`；回寫狀態＝`已解析`／`已解析-無新戶活動` | `benefits-parser.gs` |
| AI 拆新戶活動：我貼的 | `parsePastedText` | `3-貼上原文（新戶活動）` **第 2 列起每一列＝一段原文**（A 原文／B 卡片提示／C 網址） | `4-待審核（新戶活動）`；回寫 D 欄狀態 | `benefits-parser.gs` |
| AI 拆新卡：我貼的 | `parseNewCard` | `3-貼上原文（新卡）` **第 2 列起每一列＝一張卡**（A 原文／B id 提示／C 網址／D 一般消費說明） | `4-待審核（新卡-基本）`＋`4-待審核（新卡-組別）`；回寫 E 欄狀態 | `card-benefits-parser.gs` |
| AI 拆卡片活動：打 V 的＋我貼的 | `parseCardActivities` | ①`2-變動通知`「寫入活動」欄打 V 的列（用所屬活動＋變動段落＋新文字）②`3-貼上原文（卡片活動）`第 2 列起手貼的列（A 原文／B card_id 必填／C 網址） | `4-待審核（活動更新）`（自動建）；回寫「寫入活動」格或 D 欄狀態 | `card-benefits-parser.gs` |
| 其他工具 ▸ 檢查廣告排除（比對正式表） | `checkAdExclusionsForAllCards` | **跨檔唯讀**資料檔 `Cards Data`（basicExclusions 與 items_N） | `報告-廣告排除`（整張重寫） | `card-benefits-parser.gs` |
| 其他工具 ▸ 登錄連結 1：標出要登錄的活動 | `markRegisterSlotsInDraft` | **跨檔唯讀**資料檔 `Cards Data` 的 `conditions_N` | **跨檔**寫資料檔的 `Cards Data-登錄連結草稿`（標色＋撈 conditions 內的網址；正式表完全不動） | `register-link-finder.gs` |
| 其他工具 ▸ 登錄連結 2：找連結 | `fillRegisterLinksFromSnapshots` | `1-監控清單` 的 `last_snapshot`（**只讀不寫**）＋草稿分頁裡①標黃的槽位 | 同上草稿分頁（正式 `Cards Data` 完全不動） | `register-link-finder.gs` |
| 其他工具 ▸ 登錄連結 3：打 V 的寫回正式 Cards Data | `applyRegisterLinksToCardsData` | 草稿分頁「貼回正式表」欄打 V 的那幾列 | **跨檔寫正式 `Cards Data` 的 `registerLink_N` 欄**（會動正式表的兩個選單項之一，另一個是「一般消費排除 2」；寫前跳確認視窗）＋回寫草稿的 V→「已貼上 <時間>」 | `register-link-finder.gs` |
| 其他工具 ▸ 登錄連結 4：檢查死連結 | `checkRegisterLinksAlive` | **跨檔唯讀**正式 `Cards Data` 的 `registerLink_N` | 不寫任何分頁，結果跳視窗 | `register-link-finder.gs` |
| 其他工具 ▸ 一般消費排除 1：AI 從監控快照抽（第一次建名單） | `extractBasicExclusionsFromSnapshots` | `1-監控清單` 中 `keywords` 含「一般消費／排除／不回饋…」的列的 `last_snapshot`（**只讀不寫**）；正式表已有名單的卡照樣抽、標黃提示用「覆蓋」 | `5-待審核（一般消費排除）`（自動建；一張卡一列） | `basic-exclusions-extractor.gs` |
| 其他工具 ▸ 一般消費排除（官網改版）：補分析 ⏳ 的列 | `analyzePendingBasicExclusionChanges` | `2-變動通知` 「一般消費排除修改」欄是「⏳ 待分析」的列 | 同一格換成 AI 分析結果（監控每段結尾也會自動補） | `basic-exclusions-extractor.gs` |
| 其他工具 ▸ 一般消費排除（官網改版）：確認填 V 的套用到待審核 | `applyBasicExclusionChanges` | `2-變動通知` 「一般消費排除確認」欄填 V 的列的「一般消費排除修改」欄＋正式 `Cards Data` 的現有名單（唯讀） | `5-待審核（一般消費排除）`：以正式表名單為底只做留下來的行，核准欄標「覆蓋」；變動通知那格 V→「已套用 <時間>」。全部能照做不跳視窗，有找不到／看不懂的行才跳 | `basic-exclusions-extractor.gs` |
| 其他工具 ▸ 一般消費排除 2：V／覆蓋的寫回正式 Cards Data | `applyBasicExclusionsToCardsData` | `5-待審核（一般消費排除）` 「核准」欄打 V 的列 | **跨檔寫正式 `Cards Data` 的 `basicExclusions` 欄**：打 V 只寫空白格、打「覆蓋」才換掉已有名單（寫前跳確認視窗，覆蓋會列出增減）＋回寫 V→「已寫回 <時間>」 | `basic-exclusions-extractor.gs` |
| 其他工具 ▸ 推薦活動檢查：立即跑一次 | `checkHighlights` | 網站的 `cards.data`（抓 pickmycard.app）＋**跨檔**資料檔 `Highlights`（active 的列） | **跨檔寫**資料檔 `Highlights` 的 `活動截止日`／`檢查結果`／`檢查日期`欄與條件格式，全部過期的列把 `active` 改成 FALSE；有停用才寄信；沒有每月 1 號觸發器就順便建一個 | `highlights-check.gs` |
| 📖 使用說明 | `openSheetGuide` | — | 建立／更新 `0-使用說明` 分頁（放最前面）＋各分頁表頭備註（只寫這兩樣，其他格子不動） | `sheet-guide.gs` |

所有分頁名的唯一出處（改名時要改的就是這幾行）：

| 分頁 | 定義在 |
|---|---|
| `1-監控清單` | `watchlist-monitor.gs` → `MONITOR_CONFIG.watchlistSheet` |
| `2-變動通知` | `watchlist-monitor.gs` → `MONITOR_CONFIG.inboxSheet`（＋`benefits-parser.gs` → `PARSER_CONFIG.inboxSheet`，**兩處要一致**） |
| `2-封存（變動通知）` | `watchlist-monitor.gs` → `INBOX_ARCHIVE_SHEET` |
| `3-貼上原文（新戶活動）` | `benefits-parser.gs` → `PARSER_CONFIG.inputSheet` |
| `4-待審核（新戶活動）` | `benefits-parser.gs` → `PARSER_CONFIG.reviewSheet` |
| `Cards Data-登錄連結草稿`（在資料檔） | `register-link-finder.gs` → `REGLINK_CONFIG.draftSheetName` |
| `變動紀錄`（在資料檔） | `benefits-parser.gs` → `PARSER_CONFIG.changelogSheet` |
| `3-貼上原文（新卡）` | `card-benefits-parser.gs` → `CARD_PARSER_CONFIG.inputSheet` |
| `4-待審核（新卡-基本）`／`（新卡-組別）` | `card-benefits-parser.gs` → `CARD_PARSER_CONFIG.basicReviewSheet`／`groupReviewSheet` |
| `3-貼上原文（卡片活動）` | `card-benefits-parser.gs` → `CARD_PARSER_CONFIG.activityInputSheet` |
| `4-待審核（活動更新）` | `card-benefits-parser.gs` → `CARD_PARSER_CONFIG.updateReviewSheet` |
| `報告-廣告排除` | `card-benefits-parser.gs` → `AD_CHECK_CONFIG.sheet` |
| `5-待審核（一般消費排除）` | `basic-exclusions-extractor.gs` → `BASICEX_CONFIG.reviewSheet`（`1-監控清單` 也在同一個 CONFIG 裡寫了一份） |

⚠️ **在 Google Sheets 改分頁名 ≠ 程式跟著改**：腳本一律用 `getSheetByName(CONFIG.…)` 找分頁，
名字對不上就是「找不到分頁」（有些動作會**自動建一個空的新分頁**，看起來像資料不見了）。
改名的正確順序：先改上表對應的 CONFIG 常數 → 存檔 → 再去試算表改分頁名 → 順手把 `buildAutomationMenu_`
裡的選單簡稱也改一下（那幾行是寫死的字，不會自己跟著變）。

舊名對照（文件／舊截圖裡若看到左欄，指的就是右欄）：

| 舊名 | 現行分頁 |
|---|---|
| Watchlist | `1-監控清單` |
| 情報收件匣、收件匣 | `2-變動通知` |
| 解析輸入 | `3-貼上原文（新戶活動）` |
| 待審核-新戶活動 | `4-待審核（新戶活動）` |

## 推薦活動月檢（`highlights-check.gs`，2026-12-02 新增）

**為什麼**：首頁推薦活動（Highlights）是站長手寫掛名的。活動到期、`active` 卻還是 TRUE，網站就在推拿不到的回饋。首頁到期當天會自己藏（`ui-display.md` 的 `isSpotlightActivityGone`），這支讓試算表也跟上。

**放哪裡**：自動化檔「PMC 資料自動化」（自動部署名單內）。每月 1 號 9 點由觸發器執行 `checkHighlights`；選單「其他工具 → 推薦活動檢查：立即跑一次」手動跑，跑完順便建好觸發器（已經有就不動）。

**怎麼找到推薦對應的活動**（同首頁 `findSpotlightCardActivities`）：用這列的 `card_id` 在網站目前的 `cards.data`（不是試算表還沒匯出的版本）找到卡片，再找「適用通路」含 `merchant` 的活動——先完全相同、找不到再互相包含；`merchant` 是快捷搜尋名稱（如「所有計程車」）就展開成它涵蓋的商家。忽略大小寫、空白，臺＝台。

**寫什麼**（只寫資料檔 `Highlights` 的四種格子，欄位沒有就加在最右邊）：
- `活動截止日`：對到的、還在效期內的活動裡**最早**的結束日（同首頁推薦卡顯示的期限，測試逐則對照過）。沒有結束日寫「無期限」；對不到活動留空。這欄有**條件格式**：已過期紅、14 天內到期黃，試算表每天用 `TODAY()` 自己重算，不必等下次執行。每次執行先拿掉只套在這一欄的舊規則再加回，不會越疊越多，別欄的規則不動
- `檢查結果`：⛔ 對到的活動全部已結束 → 同時把 `active` 改成 FALSE；⚠️ 卡片不存在、通路對不到、活動還沒開始（不停用：多半是名稱或資料問題）；其餘 ✅
- `檢查日期`
- 過期列的 `active`

**絕不刪列、不改其他欄**。`active=FALSE` 的列不檢查，保留上次的內容（看得到當初為什麼停用）。讀不到 `cards.data` 時整支丟錯、一格都不改。**有列被停用才寄信**，快到期只看試算表顏色（站長：「在 sheet 內提醒我就好」）。

**拿掉的東西**：第一版另外用關鍵字比對 `1-監控清單` 的官網快照，實跑 7 則 ⚠️ 大多是誤報（推薦寫「日本松本清」、官網寫「松本清」；「國外實體消費」這種分類說法官網不會出現），站長 2026-12-02 決定拿掉，改成寫截止日。

**站長怎麼處理**：⛔ 的列，更新卡片資料並匯出後把 `active` 改回 TRUE；黃色的截止日，去看銀行有沒有續辦。

**出錯時**：訊息會寫「推薦活動檢查在『某一步』這一步失敗：…」（第一次實跑只得到 Google 的 server error、看不出位置，才加了步驟標籤）。

**新增 Apps Script 檔案的教訓**：自動部署不會新建檔案，要先在線上建空檔。2026-12-02 建成 `highlights-check.gs`（多打了 `.gs`）導致對不到、整批部署停住；之後部署程式已會忽略多打的副檔名。

**測試**：`node tools/apps-script-tests/highlights-check-test.js`（判斷邏輯、寫回範圍、條件格式、跟前端對照「活動還在不在」與截止日）。

## 權益監控（第一階段，2026-07-07 上線）

整體規劃見 repo 根目錄的 `BENEFITS-AUTOMATION-PLAN.md`。

| 項目 | 內容 |
|---|---|
| 程式檔案 | Apps Script 專案內的 `權益監控.gs`（備份：`watchlist-monitor.gs`） |
| 主函數 | `checkWatchlist`（觸發器叫醒的就是它） |
| 觸發器 | 時間驅動（Time-driven）→ Week timer，每週自動執行；設定位置：Apps Script 左側鬧鐘圖示「觸發條件」。清單長到一次跑不完時會自動分段接續，見下方「分段執行與自動接續」 |
| 監控清單 | 試算表分頁 `1-監控清單`，第一列表頭必須是小寫：`card_id / bank / url / watch_type / cards / css_selector / last_snapshot / last_checked / active / fetch_via / keywords / min_diff_chars / check_days / section_start / section_end`（`cards` 為 2026-07-29、`check_days` 為 2026-07-31、`section_start`／`section_end` 為 2026-12-13 新增，沒有這些欄也照跑） |
| 偵測結果 | 自動寫入分頁 `2-變動通知`（不存在會自動建立），並寄 Email 通知 |
| 通知信箱 | `MONITOR_CONFIG.notifyEmail` 留空 = 寄給試算表登入帳號 |

### 可調整的設定（都在程式最上方的 `MONITOR_CONFIG`）

- `keywords`：全域關鍵字閘門——變動段落須含至少一個才算事件
- `minDiffChars`：30，變動總字數低於此門檻視為雜訊
- `snapshotMaxChars`：45000，快照長度上限（Sheets 單格上限 5 萬字）

### Per-row 覆蓋（2026-07-08 加入，在 `1-監控清單` 直接維護、不用改程式）

| 欄位 | 作用 | 填法 |
|---|---|---|
| `keywords` | 這一列專用關鍵字，覆蓋全域 | 逗號分隔（半形/全形逗號、頓號皆可）。公告標題頁填該行卡名，例：`永豐SPORT卡,夢行,幣倍` |
| `min_diff_chars` | 這一列專用雜訊門檻，覆蓋全域 30 | 公告標題頁填 `10`（一條新標題常見 15~30 字，30 會漏掉短標題） |
| `check_days` | 這一列**最少隔幾天才抓一次**（2026-07-31 新增） | 正整數。走 Jina 的列建議填 `7`；不急的頁可填 `14`／`30`。留空＝每次觸發器跑到都抓 |

三欄留空 = 沿用全域設定／每次都抓，舊列完全不受影響。

#### `check_days` 是省 Jina 額度用的

走 Jina 的頁**一次約 5,000 tokens**，免費額度是一次性的 1,000 萬（用完不會回補）。實測 7 列走 Jina 一輪＝33,676 tokens：

| 排程 | Jina 年用量 | 1,000 萬能撐 |
|---|---|---|
| 每天跑、全部不設 `check_days` | 約 1,230 萬 | **不到 10 個月** |
| 每天跑、Jina 那幾列填 `check_days=7` | 約 175 萬 | **約 5.7 年** |

直接抓的列（`fetch_via` 留空或 `direct`）**完全不花錢**，可以不填，除非你想少收點通知信。

- **這是「下限」不是「排程」**：實際還要等觸發器跑到。觸發器每週的話，填 3 跟填 1 沒差別；填 10 會變成每兩週才抓一次
- 跳過的列**完全不發請求**，也不動 `last_snapshot` / `last_checked`——所以下次跑到時比對的仍是最後一次成功抓取的基準，不會產生假差異
- 通知信結尾會註明「本次有 N 列未到 check_days 間隔，略過未抓」，免得你以為程式壞了
- 代價：該列的變動最晚會延遲 `check_days` 天才發現。權益頁通常沒差，但**新戶活動有時效**，那種頁不建議拉太長

### 卡片欄位語意（2026-07-29 改版：card_id 回歸「只放正式 id」）

**改版前的問題**：`card_id` 一欄兩用——既是正式卡片 id，又拿來當公告頁的頁級標籤（`febank-basic`、`kgi-basic`），只是為了讓通知信看得出是誰。但 `card_id` 的語意是「Cards Data 的正式卡片 ID」，第二階段解析靠它對資料，一欄兩用讓程式只能靠字串猜意圖。現在改由本來就存在、但一直是死欄位的 `watch_type` ＋ 新增的 `cards` 來表達。

| 欄位 | 語意 | 填法 |
|---|---|---|
| `card_id` | **只填 Cards Data 的正式卡片 id** | 單卡權益頁填正式 id；**多卡頁一律留空**（不要再填 `febank-basic` 這種標籤） |
| `watch_type` | 這一列監控的是哪種頁（**程式會讀了**） | `card`＝單卡權益頁、`bank`＝多卡公告／一般消費頁。**留空**＝依 `card_id` 有沒有填自動推斷（有＝card、沒有＝bank），不會報錯 |
| `cards` | 多卡頁涵蓋哪幾張卡（選填，新增欄） | 逗號分隔的**正式 id**（半形/全形逗號、頓號都吃），例：`febank-jaccard,febank-giftcard`。留空也能跑，只是解析階段少了卡片線索 |
| `bank` | 銀行名稱 | 維持現狀。多卡頁**一定要填**——通知信靠它認人 |
| `css_selector` | 仍是備註／預留欄，程式不會讀 | — |

- **通知信怎麼顯示**：`card_id` 有就顯示 `card_id（銀行）`；沒有就顯示「**〈銀行〉 一般消費/公告頁**」。不會再出現「(未填card_id)」這種字樣
- **`2-變動通知` 的 card_id 欄怎麼寫**：`card_id` 有就寫 `card_id`；沒有就寫 `cards` 清單（逗號分隔）；都沒有才留空。**這一欄是整條鏈的關鍵**——第二階段 `benefits-parser` 讀它當 cardHint，寫空的話解析會完全失去卡片線索
- **過渡期（還沒清空舊標籤）**：`watch_type=bank` 但 `card_id` 還留著 `febank-basic` → 通知信改顯示銀行頁講法（不再露出假 id），`2-變動通知` 仍寫入舊標籤當線索（解析端有安全網會接住，見下）
- **舊表格完全相容**：沒有 `cards` 欄、`watch_type` 全空、`card_id` 全填 → 行為與改版前一模一樣。可以先貼程式、隔幾天再整理表格（或反過來）
- 公告頁**一頁只填一列**，不要每張卡複製一列——同 URL 多列會重複抓取、同一變動寄多封通知

### 體檢填法：1-監控清單（2026-07-29 新增選單）

選單「🤖 權益自動化 → 體檢填法：1-監控清單（只讀不寫）」（函數 `checkWatchlistConfig`，在 `watchlist-monitor.gs`）。**只讀不寫**——不碰 `last_snapshot`、不寫任何分頁，結果直接跳視窗。會抓：

- `watch_type=bank` 卻還留著 `card_id`（＝改到一半，最常見）
- `watch_type=bank` 卻沒填 `bank`（多卡頁沒有 card_id，`bank` 是信裡唯一能認人的欄位；單卡列不報，免噪音）
- `card_id` 填了但不在 Cards Data（單卡列才報；多卡列併進上一條，同一件事不講兩次）
- `cards` 欄有不存在的 id
- `watch_type` 填了 `card`/`bank` 以外的值／`watch_type=card` 卻沒填 `card_id`
- 同一個 url 出現在兩列
- `active` 不是 `TRUE`/`FALSE`
- `check_days` 不是正整數；或填了 `check_days` 但表格沒有 `last_checked` 欄（算不出間隔，設定不會生效）
- `check_days` 不是正整數／填了 `check_days` 但表格沒有 `last_checked` 欄（設定不會生效）
- 網址是 `.pdf` 但 `fetch_via` 不是 `jina`
- 同一網址有好幾列在切段落（`section_start`／`section_end`），其中卻有列沒切（會把整份文件再監控一次）
- 同一網址＋同一個 `section_start` 出現兩列才算「url 重複」（2026-12-13 起；同網址不同段落是合法的）
- 沒填 url 的列
- （可選提醒）多卡頁還沒填 `cards`——不影響監控與通知，只影響解析階段的卡片線索
- （提醒）表格還沒有 `cards` 欄、或讀不到 Cards Data：不擋，其餘檢查照跑

**輸出是按類型分組的**（`【問題類型】N 列` ＋ 該類型的列號清單），不是一列一條——47 列的清單也不會被視窗長度截掉。表格改完先跑這個，比等下一次監控寄信才發現快。

### 只監控文件裡的一段：`section_start`／`section_end`（2026-12-13 新增）

**用途**：一份 PDF 塞了很多張卡的條款。實例：星展信用卡手冊 112 頁，eco 永續卡的一般消費注意事項在第 58 頁、
傳說對決在第 18 頁。整份放一列有三個問題：快照只存前 45,000 字（約前 30 多頁，第 58 頁根本進不來）；
任何一張卡改一個字都寄信；「一般消費排除 1」拿整份去抽，兩張卡的名單會混在一起（傳說對決多一條「歐洲地區實體商店」）。

**填法**：同一個網址填好幾列，一列一張卡：

| 欄 | 填什麼 |
|---|---|
| `url` | PDF 網址（同一個網址可以重複） |
| `fetch_via` | `jina`（PDF 一律；直接抓只拿得到二進位亂碼） |
| `card_id` | 這段屬於哪張卡的正式 id（例：`dbs-eco`） |
| `keywords` | `一般消費`（讓監控用逐詞比對、讓「一般消費排除 1」讀這列） |
| `section_start` | 這段開頭的一句話，照原文抄（空白有沒有都沒關係）。文件裡出現好幾次（如每頁頁首都印卡名）就用 ` >> ` 串：`星展傳說對決聯名卡 >> 基本回饋注意事項`＝先找卡名、再找它後面第一個「基本回饋注意事項」，快照從最後一個錨點開始 |
| `section_end` | 這段結束的**下一句**（不含它本身），例：下一張卡的名稱。留空＝取到文件結尾（仍受 45,000 字上限） |
| `check_days` | `30`（整本 PDF 走 Jina 一次十幾萬 token；條款半年才換一次） |

**行為**：
- 先切段落、再截 45,000 字，所以後半本的段落也取得到
- 同一輪同一個網址只抓一次，各列共用（失敗也共用，不重試）。⚠️ 只在同一段執行內共用：分段接力把兩列切到不同段時，會各抓一次
- 找不到開頭／結尾 → 當成抓取失敗：不動 `last_snapshot`、`fail_streak` +1、信裡寫出是哪一句找不到。通常是文件改版換了標題，打開原文找新句子更新那一格
- 第一次跑完打開該列 `last_snapshot` 看一眼：開頭是不是那張卡的段落、結尾有沒有收在對的地方
- `fetchDirect_` 認得 PDF（開頭 `%PDF-` 或 Content-Type 含 pdf）會丟錯，所以 `fetch_via` 忘了填時會自動改走 Jina；但會先白抓一次，體檢會提醒

測試：`node tools/test-watchlist-section.js`

### 日常操作

- **新增監控對象**：`1-監控清單` 加一列即可，不用改程式（last_snapshot 留空，首次執行會自動填基準快照且不通知）；加完跑一次「體檢填法：1-監控清單」確認欄位沒填錯
- **暫停某個網址**：該列 active 改 `FALSE`
- **改執行頻率**：Apps Script → 觸發條件 → 編輯該觸發器（頻率不影響費用，全部免費）
- **手動跑一次**：編輯器上方函數選 `checkWatchlist` → Run

### 分段執行與自動接續（2026-09-11 新增，修每週的「Exceeded maximum execution time」失敗信）

**症狀**：每週收到 Apps Script 的 `Summary of failures` 信，`checkWatchlist`、錯誤訊息
`Exceeded maximum execution time`，開始到結束剛好 6 分 00 秒。

**這不是授權/同意的問題**——觸發器有正常叫醒腳本，重新授權也不會好。那是 Apps Script
單次執行的硬上限（免費帳號 6 分鐘），**時間到直接砍掉**。監控清單一長，一列＝一次
網頁抓取（走 Jina 的頁要等真瀏覽器渲染，30~60 秒是常態）＋一次 Gemini 呼叫，
十幾列就撞得到。

**被砍掉會怎樣**：已跑過的列不受影響（快照、`last_checked`、「2-變動通知」都是逐列即時寫的），
但那一輪的 `sendDigest_` 完全不會執行 → **通知信整封消失**，而且清單後半段根本沒抓到。
也就是說：真的有變動被寫進分頁了，站長卻不會收到信。

**現在的做法**（比照 `register-link-finder.gs` 的看錶煞車，再加上自動接續）：

| 機制 | 說明 |
|---|---|
| 列數節流（主動） | `MONITOR_CONFIG.maxRowsPerRun`：單次最多實際抓幾列，0 = 不限。**達到上限不會自動接力**，剩下的留給下一次排程觸發器——這是「一週分兩天跑」用的那顆開關，見下方食譜 |
| 看錶煞車（被動） | 每一列**開跑前**先看錶，已超過 `MONITOR_CONFIG.maxRunSeconds`（210 秒）就不再開新的一列。210 的算法：單列最壞 ≈ 抓取 60 秒＋Gemini 40 秒＋重試 sleep 9 秒 ≈ 110 秒，210＋110＝320 秒 < 360 秒 |
| 自動接續 | 被**看錶煞車**停下時排一個 `MONITOR_CONFIG.resumeAfterMinutes`（2）分鐘後的**一次性**觸發器接著跑，不用人工重按。設成 0 就關掉，改回人工重跑。⚠️ 只有看錶煞車會接力：它代表「差點撞牆」，不接的話清單後半段要等整整一週；列數節流是站長刻意要分次跑，接力反而違背本意 |
| 進度游標 | 存在指令碼屬性 `WATCHLIST_RESUME_ROW`（＋時間戳 `WATCHLIST_RESUME_AT`），**逐列更新**——萬一某列離譜地慢、把 6 分鐘硬撞爆，收尾一行都不會跑，那時就只剩這個游標知道跑到哪裡 |
| 游標過期 | 看兩種停法分開算：看錶煞車 60 分鐘（分鐘級接力，窗要收緊——每週排程觸發器若撿到上一輪的舊游標，清單前半段會被**整段靜悄悄跳過**，那比超時失敗更糟）；列數節流 10 天（這個游標本來就要跨天等下次觸發器，用 60 分鐘會讓「分兩天跑」失效成每次都只跑前半段） |
| 段數上限 | **連續**被看錶煞車最多 `MONITOR_CONFIG.maxResumeChunks`（8）段。防「某一列每次都把執行撞爆 → 游標卡死 → 無限接力」把每日 90 分鐘的觸發器額度燒光；達上限會停手並寄信說明。列數節流的段**不算進去**（那是照設定正常收工） |
| 分隔線 | 「2-變動通知」的批次分隔線改成**整份清單跑完才畫**（累計寫入數存在 `WATCHLIST_ROUND_WRITES`），不會每段各畫一條 |

**信會長怎樣**：分段時每一段有變動才各寄一封，主旨帶「（第 N 段，尚餘 M 列）」，
信首多一段 `⏱` 說明還有幾列沒檢查、幾分鐘後接續。沒有任何變動的中間段**不寄信**
（否則一輪會洗進來好幾封空信）。刻意不把 alerts 累積起來最後一次寄——
指令碼屬性單值上限 9KB，摘要＋變動段落很容易撐爆，寧可多收幾封也不要弄丟通知。

**⚠️ 改這段程式時最容易踩的雷**：清除接力觸發器**只能認存下來的 `uniqueId`**
（`WATCHLIST_RESUME_TRIGGER`）。千萬不要用「handler 是 checkWatchlist 的 CLOCK 觸發器」
去掃著刪——Trigger API 無法從外觀分辨一次性與週期性觸發器，那樣會把站長手設的
**每週觸發器一起刪掉**，整套監控靜悄悄停擺，而且不會有任何錯誤信。

**還是一直分段怎麼辦**（代表清單真的變長了）：把慢的那幾列（走 Jina 的）填 `check_days`，
讓它們不必每輪都抓；或把不再需要的列 `active` 改 `FALSE`；或照下面的食譜改成分次跑。

#### 食譜：一週分兩天跑（不用一次跑完）

1. `MONITOR_CONFIG.maxRowsPerRun` 填**大約清單的一半**（清單有幾列 → 選單「體檢填法：1-監控清單」
   會告訴你，或直接看分頁列數）。抓不準就往小的填，反正沒跑完的會自己接下去。
2. 觸發器 → 編輯 → Week timer 改成**每週兩次**（例如週一、週四各一次）。
3. 沒了。第一天跑前半段、停下、進度記在指令碼屬性；第二天的觸發器自動從斷點接著跑完後半段，
   跑完狀態自動清空、下週一又從頭開始。中途要人工插隊也行——手動 Run 一次就是從斷點接著跑。

**好處不只是避開超時**：走 Jina 的頁一次約 5,000 tokens，分次跑等於把 Jina／Gemini 的用量
攤平在兩天，比較不會撞到「每分鐘額度」而出現一整批 `Jina HTTP 429`。

**要怎麼確認它真的在分段**：Apps Script 左側「執行項目」看每次執行的**時長**——
應該都遠低於 360 秒且狀態是「已完成」，不再出現 `Timed Out`。

#### 改這段程式之後要跑的驗證

```bash
node tools/test-watchlist-chunking.js   # 零依賴，不用 npm install
```

把 Apps Script 的服務全部換成假的、整份 eval 進來實跑 8 種情境（不分段基準／看錶接力／
列數節流跨三次排程／游標過期／兩道煞車誰先到／段數上限／每週觸發器沒被誤刪）。
守的三條不變式：**每列剛好抓一次**（重抓＝白燒 Jina 額度）、**一輪跑完屬性全清乾淨**、
**每週觸發器任何情況都不能被刪掉**。有紅字就 exit 1。

### ① AI 摘要變動（2026-07-17 新增，解決「diff 頭昏眼花」）

監控偵測到變動時，把「新增(＋)／消失(－)段落」丟 Gemini 判斷是否**實質回饋變動**並產一句人話摘要，直接寫進通知信與收件匣——你不用再讀原始 diff。

- **判準（寫在 `classifyDiff_` 的 prompt）**：實質＝回饋率／上限／通路增減／達成條件／活動新增下架／新戶禮／續期延縮期；非實質＝版面／文案／錯字／免責樣板／日期格式
- 不確定 → 一律當實質＋信心低（寧可誤報不漏報，原文照樣留著當後盾）
- 通知信分三區：🔴 實質回饋變動（優先看）／⚪ 其餘（通常可略）／⚪ 純版面文案（一行一筆，未寫入分頁）；標題直接寫「N 筆實質變動 / 共 M 筆」
- **摘要格式（2026-08-16 重寫，站長回報「太沒具體資訊，無法判斷是不是真的新增」）**：
  **第一行＝一句話重點，第二行起＝具體名單/條件**。prompt 規則 S0~S7（`classifyDiff_`）：
  | 規則 | 內容 |
  |---|---|
  | S1 | ⛔ 不准用「多個/若干/部分」代替實際名稱——那種摘要資訊量是零，站長還是得回官網讀一遍。最多列 10 個，超過寫「…等 N 家」 |
  | S2 | 舉不出名稱時明說「原文未列出〈X〉」並把 confidence 降到低。**絕不可以用「指定地區」這種詞代替沒讀到的內容** |
  | S3 | 權益類（貴賓室/接送/保險）要帶〈次數〉〈範圍〉〈條件〉 |
  | S4 | 新戶／門檻類要帶新戶定義、消費門檻與期限、是否需登錄 |
  | S5 | ⛔ 不要寫「其餘為文案改寫」「回饋內容未變」這種沒有變動的部分 |
  | S6/S7 | 數字寫 X→Y；不加句號 |
  ⚠️ **公開摘要預填只取摘要的第一行**（`firstLine_`）——整段塞進去一定超過「發布變動紀錄」的 60 字上限，
  每次都要重打。第一行本來就設計成能獨立成句。「AI摘要」欄仍保留完整多行（含名單）。
- `2-變動通知` 新增欄位：實質變動／AI摘要／變動類型／信心（實質列標紅、其餘標灰）
  （2026-08-20 再加一欄 `所屬活動`，見下面「所屬活動」段）
- **依賴**：同專案的 `benefits-parser.gs` 的 `callGemini_`（監控與解析在同一自動化檔專案）；沒貼或 API 失敗會**優雅退回**原本行為（照樣寄信、只是沒摘要）
- 2026-08-15 起這個分類多了一個用途：判成純版面/文案的列**直接不寫進分頁**（見上面「欄序、分隔線、瘦身」）
- ~~**一次性**：欄位變了，請把舊的「2-變動通知」分頁刪掉讓它自動重建新表頭~~（2026-08-15 起不用了：缺的表頭會自動補、欄序也不影響寫入）

### ②「所屬活動」欄：這次改的是哪一檔活動（2026-08-20 新增）

**要解決的事**：站長收到「指定行動支付回饋條件變嚴格，新增 Google Pay 交易方式限制及帳單明細須明確
顯示支付名稱」這種摘要，還得自己開官網翻半天才知道是【新申辦加碼】指定行動支付 +2% 那一檔——
銀行的卡片頁動輒七、八檔活動同時掛著（幣倍卡那頁：精選通路 +4%、新申辦加碼 +2%、新戶 20%、
薪轉戶、繳稅三重、大戶屋抽獎…），而且好幾檔都在講「行動支付」，光看摘要根本分不出改的是哪一檔。

**怎麼做**：`classifyDiff_` 的 schema 多一個 **required** 欄位 `scope`，prompt 要求 AI
**照抄官網原文的活動標題**（不准自己另外命名），並且到【新版全文】裡往上找這段字最靠近的標題；
注意事項要歸到它所屬的那一檔活動（例：「第六條 加碼回饋『指定行動支付』」→ 歸到上方那檔活動）。
三個特例：橫跨多檔 → 主要那一檔加「等」；頁尾樣板/導覽列 → `非活動區塊`；判斷不出來 → `未標明`。

**看得到的地方**：

- 通知信：活動名獨立一行放在摘要上面 —— `〔【新申辦加碼】指定行動支付 +2%〕`
- `2-變動通知`：新增 `所屬活動` 欄（放在 `實質變動` 與 `AI摘要` 之間）

**舊分頁不用刪**：`所屬活動` 已加進 `ensureInboxPublishColumns_` 的補欄清單，下次寫入會自動
補在最右邊（要挪到 `AI摘要` 左邊自己拖，欄序不影響程式）。加欄之前的舊列這格是空的——那時候
AI 沒回過這個值，**刻意不回填**（沒有可信來源，硬推等於編造）。

**`公開摘要` 不受影響**：仍只預填 `AI摘要`，不會被塞上活動名前綴——那欄有 60 字上限
（`PARSER_CONFIG.changelogMaxChars`），超過會被「發布變動紀錄」整列跳過。要讓用戶看到活動名，
自己改寫那欄時寫進去就好。

### ⚠️ 搬移過濾與抓取殘缺防呆（2026-08-16 血淚修正）

站長抽查遠東樂家+卡的一筆通知，發現摘要寫的三件事**全部不屬實**：

| 摘要寫的 | 事實 |
|---|---|
| 「生活禮遇3.5%加碼新增多個指定通路」 | 通路一個都沒變，只是母嬰百貨那組被搬到清單前面 |
| 「新戶LINE Pay 5%回饋活動下架」 | 活動還在，是整個「注意事項」區塊沒抓到 |
| 「新增2026下半年海外指定地區加碼」 | **舊版就有這句** |

**根因不是 AI 亂編，是餵給它的材料本來就是錯的**，而且是兩個獨立的洞：

1. **diff 是「切段比字串」**。商店清單沒有句號、只用「●」分隔，會落到「每 160 字沿空白硬切」那條路。
   清單一重排，**每一刀的位置全變**，於是 8 行假新增、99 行假消失。AI 看到 ＋ 行裡全是商店名，
   當然說「新增了這些通路」——它無從得知那些店舊版全都有。
2. **`classifyDiff_` 根本沒拿到舊版全文**。prompt 要它判斷新增與否，它卻只有新版全文，
   等於逼它猜。（prompt 早就有「判下架前先搜新版全文」，但反方向完全沒有防護。）

**解法一：`refineDiff_` 不比整段、改比「詞」**。每行沿 `●·、，／` 與空白切成詞，逐一去對方全文裡找：

- 一行裡**每個詞對方都有** → 純粹搬移/重切，整行丟掉
- 有任何一個詞是對方沒有的 → 保留該行，並把那些**真正的新詞**單獨挑出來
- 門檻刻意用「零新詞才丟」而不是「新詞佔比低就丟」：後者降噪一樣好（實測 ＋ 行都是 8→1），
  但長清單裡偷加一家新店只佔 1/40，會被當雜訊丟掉。取零漏判風險的那個

關鍵字閘門與 `min_diff_chars` 都改用濾過的版本 → **純粹重排版面從此不再觸發通知**。

**解法二：把舊版全文與「程式算出的新詞/消失詞」一起餵給 AI**（prompt 規則 D1~D4）。
核心規則：**要說「新增」，該詞必須出現在「真正新出現的詞」清單裡**；不在清單裡就是舊版本來就有。

**解法三：抓取殘缺防呆**。真消失佔舊全文 ≥50% 且真新增 <200 字 → 判定「只抓到摺疊/未展開的版本」
（注意事項、活動明細常放在展開區或 tab），回報錯誤並**絕不覆寫 last_snapshot**。
本案新文字是舊的 42%，剛好躲過既有的 1/3 門檻，所以需要這道比例式的新防呆。

實測（`refineDiff_` 對真實新舊文字）：＋ 行 8→1，剩下的「真正新詞」只有導覽列選單
（親子樂家禮遇、國內生活購物…），通路名與海外加碼**一個都不在清單裡**——AI 再也編不出那三句。

### 基準快照防呆（2026-07-28 新增，07-29 補反方向）

長度落差懸殊時，兩個方向處理方式**刻意不同**：

| 情況 | 判定 | 動作 |
|---|---|---|
| 舊基準 < 本次的 1/3（變長很多） | 基準本身有問題（人工貼的片段、或該列改走 Jina 格式不同） | **只重建基準、不通知**，信中列在「🔧 已重建基準快照」 |
| 本次 < 舊基準的 1/3（縮水很多，且舊基準 ≥300 字） | 這次沒抓好（渲染失敗／被擋／只回骨架） | **當錯誤回報，且不覆寫 last_snapshot**，保住好基準 |

縮水那一側之所以不能覆寫：一旦把壞快照寫回去，好的基準就沒了，下一次會再誤報一次「大量新增」。
若確認是網頁真的整頁改版，人工把該列 `last_snapshot` 清空重跑即可重建基準。

### Jina 空殼防呆（2026-07-29 新增）

Jina 偶爾會「假成功」：HTTP 200，但正文渲染失敗，整包只有標頭

```
Title: 聯邦銀行信用卡 URL Source: … Published Time: … Markdown Content: undefined
```

這串超過 100 字，會騙過長度檢查 → 被當成「整頁活動都消失」寫回快照 → 誤報下架、且毀掉基準。
現在 `fetchViaJina_` 會先剝掉 Jina 標頭、只量**內文**長度，`undefined` 或不足 100 字一律當抓取失敗（回報錯誤、不覆寫）。
遇到這個錯誤：稍後重跑通常就好；持續失敗再考慮把該列 `fetch_via` 改回 `direct`。

**2026-10-08 補兩件**（聯邦 ubot 頁反覆空殼、遠銀活動頁反覆 DNS error，站長「記憶中不是第一次」）：

- **空殼自動重抓一次**：第一次拿到空殼，改用 `X-Engine: browser`＋`X-Timeout: 30`＋`X-No-Cache` 再抓一次
  （頁面先出導覽列、內容晚點才用 JS 補上，Jina 預設抓太早）。只有空殼才重抓；HTTP 錯誤（422 等）不重抓
- **連續失敗次數 `fail_streak`**：`1-監控清單` 自動補這一欄（程式維護，不用填）。抓失敗、或抓到但被殘缺防呆擋下（「只抓到 X 字」「X% 內容消失」）都 +1；有存下快照才清空。
  通知信分兩段：**🔴 連續 3 次以上**（要處理：瀏覽器打開看頁面還在不在）與 **⚠ 偶發**（通常下次就好）。
  門檻在 `FAIL_STREAK_ALERT`

### 空白位移防呆（2026-07-30 新增）

銀行改個 HTML 標籤就會讓同一句多／少一個空格，例如國泰 CUBE 卡實際發生過的：

```
＋ …麥當勞中薯券一張 <活動詳情> *以上任務消費定義請見注意事項…
－ …麥當勞中薯券一張<活動詳情> *以上任務消費定義請見注意事項…
```

內容一字未變，卻被算成一增一減、觸發通知，AI 也只能回「純版面調整」。
`fetchDirect_` 的 `\s+ → ' '` 只能統一空白**種類**，管不到空格**有無**，所以改在比對層擋：
`diffSegments_` 用「去掉所有空白後的字串」當比對鍵，**顯示仍用原文**（信裡看到的還是實際句子）。

- 空白＋真變動混在同一次時，**真變動照樣抓到**、只有空白那幾段被丟掉
- 已知取捨：英文單字間的空白也會被忽略（`LINE Bank` 與 `LINEBank` 視為同句）；6~8 字的極短段落若空格數變了仍可能出現幽靈差異（實際頁面段落遠長於此，不處理）

### 動態網頁／擋機器人的備援抓法（2026-07-08 新增）

直接抓失敗（正文太短或 HTTP 403）時，腳本會**自動改走 Jina Reader**
（`https://r.jina.ai/<原網址>`，免費服務，會用真的瀏覽器把 JS 動態網頁渲染完再回傳純文字）。

- `1-監控清單` 新增選填欄位 `fetch_via`（加在 active 右邊，表頭小寫）：
  - 留空或 `auto`：先直接抓，失敗才走 Jina
  - `jina`：**一律走 Jina**——已知是動態網頁的銀行（cathay-cube、ubot 系列）建議填這個，
    避免「偶爾直接抓成功、偶爾走 Jina」兩種抓法的文字格式不同造成假警報
  - `direct`：一律直接抓，不用備援
- 把某列改成 `jina` 時，建議**順手清空該列的 last_snapshot**（兩種抓法的文字格式不同，
  清掉讓它重存基準快照，避免第一次跑出巨大假差異）
- **金鑰不是選配，是必需**（2026-07-30 實測修正）：未登入用的是全站共用的試用金鑰，
  監控到 45 列時一輪就出現 4 次 `Jina HTTP 429`。到 https://jina.ai/reader **登入**後
  取得自己的金鑰（`jina_` 開頭），存進「專案設定 → 指令碼屬性」`JINA_API_KEY`
  （⚠️ 不要寫在程式碼裡；`fetchViaJina_` 有讀到就自動帶 `Authorization` 標頭）。
  網頁上那個「Add API Key for Higher Rate Limit」開關只影響網頁測試工具，與本專案無關
- **免費 token 是一次性餘額，不會每月回補**（註冊當下看到 10,000,000）。要知道燒多快：
  跑一次 `checkWatchlist` 後重新整理 Jina 的 API Key & Billing 頁，看數字掉多少
  ＝一輪的成本，乘 52 就是年用量。餘額掉到剩約 100 萬再回頭處理即可
- 若沒有金鑰又一直撞 429，免費的三條路（依性價比）：只在真的需要的列填 `fetch_via=jina`
  ／把該列換成靜態的「最新消息列表頁」／替 `fetchViaJina_` 加 429 退避重試（目前未實作，
  有金鑰後每分鐘上限拉高一個量級，十幾次呼叫碰不到，故先不做）
- **Jina 也救不了的情況**：整頁都是圖片的活動頁（純文字監控看不到圖片裡的變化）——
  這種改監控該銀行的「公告/最新消息列表頁」，或用 Distill 瀏覽器擴充功能做視覺監控

### 已知問題與排錯

- 錯誤「『1-監控清單』第一列必須有 url 與 last_snapshot」→ 表頭不在第 1 列、大小寫不對、或全形字，重打表頭即可
- 錯誤「抓到的正文太短」→ 該銀行是動態網頁（JS 載入），該列 `fetch_via` 填 `jina`；仍失敗就把 url 換成銀行「公告/最新消息列表頁」（規劃書 §2.4）
- HTTP 403 → 該銀行擋非瀏覽器的請求，同上：`fetch_via` 填 `jina`
- 錯誤「Jina 回傳空殼」→ 見上一節，稍後重跑；基準未被覆寫，不用補救
- 錯誤「這次只抓到 N 字…疑似抓取失敗」→ 人工開該網址確認；真的整頁改版才清空 `last_snapshot`
- 通知信裡 ＋／－ 兩段長得幾乎一樣、只差一個空格 → 已於 2026-07-30 在比對層擋掉（見「空白位移防呆」）；若還看到，代表差的不是空白，請細看是不是數字或通路真的變了
- AI 摘要老是回「整頁改版」→ 該頁標點稀疏（表格／Notion 匯出列表）。切段已加上 160 字上限的次級切法；
  若仍整頁比對，代表該頁每次渲染順序都不同，改監控更穩定的來源頁
- 腳本執行失敗會依觸發器的 Failure notification 設定寄信通知

## 自動部署：GitHub → 「PMC 資料自動化」的 Apps Script（2026-10-04 新增）

**做什麼**：main 上的 `apps-script/*.gs`（或 `ActivityWriter.html`）一有變，GitHub Actions 就把新版推到 `deploy.json` 列的 Apps Script 專案，
不用再手動複製貼上。設定檔 `apps-script/deploy.json`、程式 `tools/apps-script-deploy/deploy.js`、
流程 `.github/workflows/apps-script-deploy.yml`。

**只部署自動化檔**：`watchlist-monitor` / `benefits-parser` / `card-benefits-parser` / `register-link-finder` / `sheet-guide` / `basic-exclusions-extractor` / `highlights-check`（2026-12-02 加；以 `deploy.json` 為準）。
**2026-11-13 起也部署「PMC 管理系統」的活動快寫兩支**（`activity-writer.gs`＋`ActivityWriter.html`，見上方「活動快寫」一節）。
**「PMC 管理系統」的其他檔（`cards-export.gs` 等）刻意不自動部署**：它產生上線資料，而且看預覽時要在線上暫時改
`GITHUB_BRANCH`，自動部署會把那個暫時改動蓋掉。維持手動貼。

### 三道保護（任何一道沒過就整批不推，一支都不改）

1. **檔名對照**：線上檔名＝repo 檔名，或以「-檔名」結尾（`權益解析-新戶-benefits-parser` → `benefits-parser.gs`）。
   對不到、對到兩個 → 停。**絕不自動新建檔案**（新建＝同一個函數定義兩次，整個專案會壞）。
   同時對得上兩個 repo 檔名時歸給較長的那個（`…-card-benefits-parser` 不會被 `benefits-parser` 認走）。
   線上檔名多打的 `.gs`／`.html` 不算（2026-12-02 起；新增檔案時打成 `highlights-check.gs` 也對得上）。對不到時錯誤訊息會列出線上沒歸屬的檔名。
2. **不蓋掉線上手改**：線上現在的內容必須是 repo 歷史裡出現過的某一版（忽略行尾空白與換行格式）。
   不是 → 代表有人直接在網頁編輯器改過 → 停（例外：剛建立、還是空白或預設樣子的檔可以直接更新）。確定不要那些手改，手動執行流程並勾 `force`。
3. **只動清單裡的檔**：線上其他檔案、`appsscript.json` 原封不動。

⚠️ **新規則**：自動化檔的程式**不要再直接在網頁編輯器改**，要改就在 repo 改（叫 Claude）。真的在網頁改了，保護 2 會擋下下一次部署，不會默默蓋掉。

### 一次性設定（站長做）

1. **打開 Apps Script API**：<https://script.google.com/home/usersettings> →「Google Apps Script API」切到開啟
2. **線上檔名照規則改**（Apps Script 編輯器左側檔案 → ⋮ → 重新命名）：
   `使用說明` → `使用說明-sheet-guide`；監控那支 → `權益監控-watchlist-monitor`；
   登錄連結那支 → `登錄連結-register-link-finder`（前綴隨你取，結尾要對）
3. **拿授權**（用 Google Cloud Shell，瀏覽器裡就能跑，不用裝東西）：
   1. 打開 <https://shell.cloud.google.com>，用同一個 Google 帳號
   2. 貼上執行：`npx @google/clasp@3.4.1 login --no-localhost`
   3. 開它給的網址 → 允許 → 照畫面指示把授權碼（或跳轉失敗頁面的整個網址）貼回 Cloud Shell
   4. 執行 `base64 -w0 ~/.clasprc.json`，把印出來的**那一整串英數字**複製起來
      （不要用 `cat` 複製 JSON：終端機會把長行折斷，2026-10-04 第一次部署就因此失敗。程式兩種都收，但 base64 怎麼折都不會壞）
4. **存進 GitHub**：repo → Settings → Secrets and variables → Actions → New repository secret，
   名稱 `CLASPRC_JSON`，值貼上一步的整段
5. **試跑**：repo → Actions → `apps-script-deploy` → Run workflow（`dry_run` 保持勾選）→ 看結果頁的表格。
   沒有 ❌ 就再跑一次、把 `dry_run` 取消勾選，就是第一次真的部署

這份授權能管理你帳號底下的 Apps Script 專案。不想用了：到 <https://myaccount.google.com/permissions> 移除 clasp，再刪掉 GitHub 的 Secret。

### 結果怎麼看

GitHub → Actions → 該次執行 → Summary 有一張表：每支是「更新／沒變，略過／⛔ 線上被手改過」。
失敗時第一行就寫原因與怎麼修（API 沒開、授權過期、檔名對不到…）。沒設定 Secret 時只會提醒、不會報錯。

## ⚠️ 兩檔架構（2026-07-17 分檔）

自動化的工作台從「PMC 管理系統」試算表**搬到獨立的「PMC 資料自動化」試算表**，兩本各司其職：

| 試算表 | 內容 | Apps Script |
|---|---|---|
| **資料檔**「PMC 管理系統」 | 卡片正式資料各分頁（Cards Data 等） | `cards-export.gs`（匯出／QA／promos.html／每月備份） |
| **自動化檔**「PMC 資料自動化」 | `1-監控清單`／`2-變動通知`／`3-貼上原文（新戶活動）`／`待審核-*` | `watchlist-monitor.gs`＋`benefits-parser.gs` |

- **為什麼分**：備份乾淨度（月備份不再打包一堆快照暫存垃圾）、安全邊界（AI 機器與正式資料物理隔離）、檔案不被大快照拖鈍。
- **唯一接縫**：解析程式要讀合法卡片 ID，用 `openById(CARDS_SPREADSHEET_ID)` 跨檔**唯讀**讀資料檔的 Cards Data，**絕不寫回卡片資料**。第三階段「一鍵寫回正式表」也走這條接縫。
  - 2026-12-02 起多一個**寫入**：推薦活動月檢（`highlights-check.gs`）寫資料檔 `Highlights` 的 `活動截止日`／`檢查結果`／`檢查日期`欄（含截止日欄的條件格式）與過期列的 `active`。不碰 `Cards Data`。
  - 2026-07-31 起這條接縫上多了一個**寫入**動作：`publishChangelog` append 到資料檔的「變動紀錄」表（見「發布變動紀錄」一節）。它只碰那張新表，`Cards Data` 等既有卡片資料仍是唯讀。
- **監控腳本不用改**：`checkWatchlist` 只碰 `1-監控清單`／`2-變動通知`，兩者都在自動化檔，`getActiveSpreadsheet()` 就對。
- **觸發器**：每週的時間驅動觸發器要建在**自動化檔**的 Apps Script（舊資料檔那邊的要刪掉）。

## 權益解析（第二階段 MVP：新戶活動，2026-07-08 建置，2026-07-17 移入自動化檔）

| 項目 | 內容 |
|---|---|
| 程式檔案 | **自動化檔**的 Apps Script 內 `權益解析-新戶.gs`（備份：`benefits-parser.gs`） |
| AI | Gemini API（免費額度），**結構化輸出**鎖死欄位格式。**多模型備援**（2026-10-13）：`callGemini_` 依 `PARSER_CONFIG.models`（或指令碼屬性 `GEMINI_MODELS`，逗號分隔）的順序呼叫，429／404／5xx 自動換下一個——免費額度每個模型分開算（3.8／3.6／2.5 Flash 各每天 20 次、3.5／3.1 Flash Lite 各 500 次；3.1 Flash Lite 2027/5/7 停用）。選單「其他工具 ▸ 測試 AI 模型」可看哪些名稱可用；監控通知信最後一行列出這次用了哪些模型。廣告排除檢查已改成比對正式表，不再用 Google 搜尋 grounding |
| 讀取來源 | ① `2-變動通知` 中狀態=`待解析` 的列（監控的產出）② `3-貼上原文（新戶活動）` 分頁手動貼文字（**第 2 列起每一列＝一段原文，可一次貼多列**） |
| 卡片 ID 來源 | 跨檔 `openById` 讀資料檔的 `Cards Data`（唯讀） |
| 產出 | `4-待審核（新戶活動）` 分頁（自動建立）——**絕不直接寫正式表** |
| 入口 | 自動化檔工具列「🤖 權益自動化」選單（打開試算表自動出現） |

### `2-變動通知` 的欄序、分隔線、瘦身（2026-08-15 改版）

**欄序是「可以自己拖的」。** 以前寫入端 `appendToInbox_` 是照位置 `appendRow`，欄位一動值就塞錯格；
現在寫入端跟讀取端一樣**照第一列的欄名對位**（`readInboxHeaders_`），你在試算表裡怎麼排都不會壞。
唯一不能動的是**欄名字串本身**——那才是程式認欄位的依據。程式沒認得的欄（你自己加的備註欄）
寫入時一律留空，不會被覆蓋。

預設欄序（`INBOX_HEADERS`，把要看要改的欄全部拉到左半邊）：

```
日期時間 | card_id | 銀行 | 實質變動 | 所屬活動 | AI摘要 | 變動類型 | 信心 |
狀態 | 公開摘要 | 公開卡片 | 公開 | 網址 | 變動段落 | 舊文字 | 新文字
```

這只是**程式自己新建分頁時**的預設順序。既有分頁要不要照這樣排、怎麼排，自己在試算表裡拖
（2026-08-15 站長裁定：不要程式代勞，原本的「整理版面」選單已移除）。
`變動段落／舊文字／新文字` 是留給程式讀的（各上限 8 千／4 萬／4 萬字），建議推到最後就不用捲過它們了。

**每輪監控結尾會畫一條粗底線**（`markInboxRoundEnd_`，開關 `MONITOR_CONFIG.drawRoundSeparator`）：
只在「本輪真的有寫入」時畫在最後一列的下緣，所以線永遠落在兩批之間，不同日期的批次一眼分得開。

**純版面/文案的變動預設不寫進來**（`MONITOR_CONFIG.skipCosmeticRows`，預設 `true`）。
判定在 `isCosmeticChange_`，條件收得很緊——四個都成立才略過：AI 有分類成功、`material=false`、
信心不是「低」、變動類型全落在「改寫搬移／其他」。⚠️ 略過的列**不留新舊全文**（快照照樣更新，
不會下次再報一次），所以通知信仍會用一行一筆列出它們；覺得這樣會漏事情就把設定改成 `false`。

### 「公開／封存／刪除」欄＝一個按鈕跑完一輪

> **欄名 2026-08-15 從「公開」改成「公開／封存／刪除」**——欄名本身就是操作說明。
> 舊分頁不用自己改：下次監控寫入或按選單時，程式會把表頭就地改成新名（**只改表頭那一格，整欄的值原封不動**）。
> 程式兩個名字都認（連半形斜線的 `公開/封存/刪除` 也認），所以貼新版程式與改表頭誰先誰後都不會壞。

一列處理完之後要它消失，不用另外找按鈕：**在這一欄打字，按一次
「🤖 權益自動化 → 處理變動通知：公開／封存／刪除」**（`processInboxRows`），程式照著做。

| 你打的字 | 程式做什麼 |
|---|---|
| `公開`（或 `V`／`v`／`✓`／核取方塊打勾） | 發布成卡片詳情頁的「近期異動」，該格改成 `已發布`。發布完會問一句「要順便封存嗎」 |
| `封存`（`存`／`X`／`不公開`／`略過` 也吃） | 整列連同新舊全文搬到 `2-封存（變動通知）`，主分頁清掉 |
| `刪除`（或 `刪`） | 真的刪掉。**會先跳確認視窗**（列出前 5 列的公開摘要讓你認人），這是唯一不可逆的動作 |
| 空白／其他字 | 不動它 |

三種可以混在同一次按完。執行順序是**先發布（只寫格子）、再一起搬與刪**——
`applyInboxRowActions_` 由下往上處理，列號才不會因為前面刪了幾列而錯位。

- **建議預設用「封存」而不是「刪除」**：那是只增不減的 log，搬走還找得回來，刪掉就沒了
  （真的刪錯，Google Sheets「檔案 → 版本記錄」還能還原）
- 三個判定互不重疊：`isPublishMark_`（benefits-parser.gs）／`isArchiveMark_`／`isDeleteMark_`（watchlist-monitor.gs）
- 發布失敗（資料檔開不了、`公開摘要` 超過 60 字…）**只影響那幾列**，封存與刪除照跑；沒發布的列原封不動，改好再按一次
- 搬完的封存分頁會照「日期時間」重排。一次最多處理 120 個連續區塊（避開 Apps Script 6 分鐘上限），有剩會叫你再按一次
- **封存分頁純粹給人考古**，程式完全不讀它——確定用不到了整張刪掉也不會壞
- 比對基準存在 `1-監控清單` 的 `last_snapshot`，跟這張表無關，搬走／刪掉都不影響監控

### `2-變動通知` 的「狀態」欄＝要不要解析的開關

狀態欄是程式判斷「這列要不要撿」的唯一依據：**只有 `待解析` 會被「解析新戶活動：2-變動通知」那個選單動作處理，填任何其他字都會被跳過。**

| 狀態值 | 誰寫的 | 意思 |
|---|---|---|
| `待解析` | 監控自動寫 | 還沒動過，下次跑解析會撿它 |
| `已解析` | 解析程式自動寫 | 解析完，結果在 `4-待審核（新戶活動）` |
| `已解析-無新戶活動` | 解析程式自動寫 | 跑過了，這段文字裡沒有新戶活動（很正常） |
| `已處理`（或任何自訂字） | **你手動填** | 你自己看信處理掉了（例如手動去 Cards Data 改期間），不要再解析 |

- **解析失敗的列狀態會留在 `待解析`**，這是刻意的——修好問題重跑就會再試一次
- ⚠️ **解析器只抓「新戶活動」**。監控偵測到的多半是權益變動（期間延長、通路增減、活動下架），跑解析會得到 `已解析-無新戶活動`。**權益變動目前仍要你自己去 Cards Data 改**（一鍵寫回正式表是第三階段）
- 這個分頁是可拋棄的 log：整個刪掉讓它自動重建即可（2026-08-15 起欄位改版不用刪了，缺的表頭會自動補、欄序也不再影響寫入）

### 發布變動紀錄 → 詳情頁「近期異動」（2026-07-31 新增）

`2-變動通知` 表尾多了三欄，讓「監控抓到的變動」能一鍵變成卡片詳情頁的「近期異動」列。

✅ **舊分頁不用刪，裡面的內容也不會動到。** 缺的表頭會加在最右邊，
`ensureInboxPublishColumns_` 會在下次監控寫入時、或你按「處理變動通知」時自動把表頭補上。
補表頭前就存在的舊列，那兩格本來是空的，但**每次按「處理變動通知」都會自動回填**
（`backfillInboxPublishCells_`）：`公開卡片` ← 同一列的 `card_id`、`公開摘要` ← 同一列的 `AI摘要`，
值本來就在那裡，不用一列一列複製。**只填空格**——你已經改寫過的摘要不會被 AI 摘要蓋掉，
`公開` 是 `已發布` 的列整列不碰。回填了幾格會寫在結果視窗裡。
⚠️ 回填進去的摘要是 **AI 的內部視角**，跟新列的預填一樣要改寫成給用戶看的話再打「公開」。
萬一自動補失敗（連「狀態」欄都找不到＝這張表根本不是監控的產出），視窗會告訴你怎麼手動補：
**在第一列任何三個空欄的表頭填上「公開摘要」「公開卡片」「公開／封存／刪除」**——擺哪、什麼順序都行
（2026-08-15 起寫入與讀取兩端都是照欄名找欄），但**欄名要一字不差**。

| 欄位 | 誰填 | 說明 |
|---|---|---|
| `公開摘要` | 監控預填＝AI摘要，**你改** | 改寫成給用戶看的一句話。AI 摘要是內部視角（「純版面調整，回饋未變」對用戶沒意義），幾乎都要改。上限 60 字，超過會被跳過 |
| `公開卡片` | 監控預填＝該列 `card_id` | 單卡通常不用動；多卡頁把不相關的卡刪掉即可 |
| `公開／封存／刪除` | **你打「公開」** | 打了才會發布（`公開`／`V`／`v`／全形Ｖ／勾號／核取方塊都吃）。發布後程式改成 `已發布`，重按選單不會重複發布。這一欄也吃「封存」「刪除」，見上面「一個按鈕跑完一輪」 |

操作只有三步：**改字 → 在「公開／封存／刪除」欄打「公開」→ 選單「🤖 權益自動化 → 處理變動通知：公開／封存／刪除」**
（函數 `processInboxRows`，在 `benefits-parser.gs`；舊名 `publishChangelog` 保留成轉呼叫）。程式會：

1. 逐列驗證：`公開摘要` 非空且 ≤60 字、`公開卡片` 的每個 id 都在 `Cards Data`
2. **任何一項不過就整列跳過**、原因列在結果視窗裡、該列不寫入也不改狀態（改好再按一次即可）
3. `公開卡片` 有 N 個 id → 在資料檔的「變動紀錄」表寫 N 列（**自動拆開，不用複製貼上**）
4. 寫入成功後把 `公開` 改成 `已發布`
5. 問一句「剛發布的這幾列要順便封存嗎」（選否就留在原地標 `已發布`）
6. 結果直接跳視窗（發布／封存／刪除各幾列、跳過哪幾列為什麼），**不寫進任何分頁**

⚠️ **這是整條流程唯一的跨檔寫入**（`openById(CARDS_SPREADSHEET_ID)` → append 到「變動紀錄」）。
目標是一張**全新的表，Cards Data 一格都不會動**——寫壞了最壞情況只影響這張表，
Google Sheets 版本紀錄就是復原鍵（規劃書 §3.3／§3.4）。「變動紀錄」表不存在時會自動建立。

**資料檔的「變動紀錄」表**（欄位：`id / date / summary / active`）：

- **保留全部歷史，不用刪列**；打錯或想撤下就把該列 `active` 改 `FALSE`
- 「最多 5 列」是匯出時取最新 5 筆實現的（`readChangelog()` 的 `CHANGELOG_MAX_PER_CARD`），不是在資料層刪
- `active` 留空視為啟用（這張表是 append-only 的 log，忘了打 TRUE 不該整批消失）
- 發布後還要在資料檔按一次「📥 匯出 JSON」才會上線

**發布本身不花任何額度**：沒有 `UrlFetchApp`、沒有 `MailApp`、沒有 Gemini 呼叫、也不 commit 到
GitHub，所以 Jina／Gemini／寄信／Cloudflare build 一格都不動（Cloudflare 的 build 只有匯出時才
產生，一次匯出＝1 build——**先發布好幾筆再一次匯出反而最省**）。唯一的成本是執行時間，而
`publishChangelog` 只讀它要用的四欄、不讀「舊文字／新文字」那兩欄各 4 萬字的大格子（見程式內
⚠️ 註解），所以 `2-變動通知` 長到幾千列也不會變慢。改這支時別為了圖方便改回 `getDataRange()`，
`tools/test-changelog.js` 有一條斷言在守這件事。

改到這條流程的程式時，先在 repo 跑 `node tools/test-changelog.js`——它用假的 `SpreadsheetApp`
把 `readChangelog` / `publishChangelog` / `appendToInbox_` 真的執行一遍，驗取 5 筆／排序／
`active=FALSE`／表不存在／多卡拆列／重複按不重寫等邊界。**綠燈不代表線上一定會動**（stub 只
做到夠這幾支用），照樣要貼回 Sheets 實測一次。

### 首次設定（只做一次，在「PMC 資料自動化」自動化檔）

1. 到 https://aistudio.google.com/apikey 免費申請 Gemini API 金鑰
2. 自動化檔 → 擴充功能 → Apps Script → 齒輪「專案設定」→ 指令碼屬性 → 新增兩筆（**絕不寫進程式碼**）：
   - `GEMINI_API_KEY` = 你的 Gemini 金鑰
   - `CARDS_SPREADSHEET_ID` = 資料檔「PMC 管理系統」網址 `/spreadsheets/d/【這段】/edit` 的 ID
3. 把 `benefits-parser.gs` 貼進新檔案「權益解析-新戶-benefits-parser」（2026-10-04 站長改名；檔名只是給人看的，改了不影響執行）、`watchlist-monitor.gs` 貼進「權益監控」
4. 重新整理自動化檔 → 工具列出現「🤖 權益自動化」選單（本檔自帶 onOpen，此處無匯出選單可撞）

### 分頁搬遷步驟（一次性）

1. 在**資料檔**逐一右鍵這 4 個分頁 → 「複製到」→ 現有試算表 →「PMC 資料自動化」：
   `1-監控清單`、`2-變動通知`、`3-貼上原文（新戶活動）`、`4-待審核（新戶活動）`
   （其中 **`1-監控清單` 一定要搬**——它有網址與基準快照；其餘 3 個腳本會自動重建，但搬過去可保留歷史）
2. 複製過去會變成「1-監控清單 的副本」等名字 → **改回原本的名字**（腳本靠分頁名字精準比對，多「的副本」會找不到）
3. 自動化檔手動跑一次 `checkWatchlist` 確認正常、跑一次解析確認能讀到卡片 ID
4. 確認無誤後：資料檔那邊**刪掉**這 4 個分頁與監控/解析程式、**刪掉舊的每週觸發器**；自動化檔**新建**每週觸發器（函數 `checkWatchlist`、Time-driven）

### 分工原則（為什麼比 GEM 準）

- **AI 只做閱讀理解**：輸出被 JSON Schema 鎖死的欄位（欄位名/型別/選項都不可能跑掉），
  每個數字必須附「原文引用」（evidence），不確定就標 `needs_review` + 想問的問題
- **程式做格式與數學**：cap 公式（`=200/0.07`）、
  bonus_rate 加 `%`、卡片 ID 清單直接從 `Cards Data` 動態讀取（不用維護對照表）

### 輸入（`3-貼上原文（新戶活動）`）：一列＝一段原文，可一次貼多列

A 欄＝活動原文；B 欄＝卡片提示（選填）；C 欄＝來源網址（選填）；D 欄＝狀態（程式回填）。

**⚠️ 2026-08-20 修正的 bug：舊版只讀 A2/B2/C2**——貼了兩列也只解析第 1 列，其餘**無聲無息被忽略**
（站長回報）。跟 2026-08-05 新卡解析器修掉的是同一個坑，當時沒一起修這支。現在會掃到最後一列。

D 欄「狀態」是「這列跑過沒」的唯一依據，語意與新卡解析器一致：

| D 欄的值 | 誰寫的 | 下次執行的行為 |
|---|---|---|
| 空白 | — | 會解析 |
| `已解析 08/20 14:30｜2 個活動` | 程式 | **跳過**（避免重按選單就重複產生待審核列）。要重跑就**把 D 欄那格清空** |
| `失敗：…` | 程式 | **自動重試**（失敗原因就寫在格子裡） |

單次執行最多 `PARSER_CONFIG.maxRowsPerRun`（預設 5）列——Apps Script 單次 6 分鐘上限，一列一次
Gemini 呼叫。沒跑完會在結果視窗說「還有 N 列沒跑」，**再按一次選單就接著跑**。
中間的空白列會跳過，不會中斷後面的列。舊分頁沒有 D 欄表頭會自動補（`ensurePastedInputStatusHeader_`，
只寫表頭那一格，資料一格不動）。

執行完跳一個視窗列出每一列的結果（第幾列、解析出幾個活動、幾個 AI 沒把握），不再只有一行 toast。

### 卡片提示 `buildCardHintLine_`（2026-07-29 擴充成三種輸入）

解析的「卡片提示」來自 `2-變動通知` 的 `card_id` 欄（監控寫的）或 `3-貼上原文` 的 B2。同一個函數要吃三種輸入，給 AI 的指示完全不同：

| 輸入 | 來源 | 給 AI 的提示 |
|---|---|---|
| 單一正式 id（`cathay-cube`） | 單卡權益頁 | 「這段文字很可能屬於〈id〉」 |
| 逗號分隔的多個正式 id（`febank-jaccard,febank-giftcard`） | 多卡頁的 `cards` 欄 | 「這一頁涵蓋以下 N 張卡：…，請依每個活動的內文各自判斷屬於哪一張，card_id 只從這幾張裡選」 |
| 不是正式 id（`febank-basic`、或打錯字） | 舊表格殘留／手滑 | **安全網**：改用「這是銀行層級的頁面」講法，用連字號前綴推整行卡片當候選列出來 |

後兩種都**不會**說「這段文字屬於 X」——AI 在 schema enum 裡找不到 X 只能硬猜一張，會把整頁活動全掛到同一張卡上。混合輸入（有正式 id、也有打錯字的）一律走第三種安全網，候選會包含推出來的同行卡片。

### 新卡基本表：期間欄位與分級卡的界線（2026-08-16）

- **補上 `overseasBonusPeriod`／`domesticBonusPeriod`**（站長回報這兩欄從來是空的）。查證結果：
  前者 AI 早就有抽（schema 的 `overseasBonusPeriod_start/end`），但基本待審核表**沒有對應欄位**，
  抽到的值只被拿去填廣告槽的期間就丟了；後者連 schema 都沒有，從沒被抽過。
  兩欄在 Cards Data 都是單欄、格式 `2026/1/1~2026/12/31`。
  **舊的基本表不用刪重建**——`ensureBasicReviewColumn_` 會自動插在各自的 `*Conditions` 右邊。
  ⚠️ 若你的 Cards Data 欄序跟這裡不同，改 `CARD_BASIC_FIELDS` 陣列即可（那張表是照位置複製的）
- **`cashbackModel` 不在基本表**：它是**槽位層級**的（Cards Data 的 `cashbackModel_N`），住在組別表
- **分級卡：程式只產最單純的一種 `levelSettings`**。全站 4 張分級卡有三種形狀（2026-08-16 盤點）：

  | 卡片 | 形狀 | 程式 |
  |---|---|---|
  | 玉山 Uni／凱基誠品 | `{rate, cap, period, level-note}` | ✅ 自動產出 |
  | 國泰 CUBE | `{specialRate, level-note}`（分級改的是指定通路的率） | ❌ 留空給人填 |
  | 永豐大戶卡 | `{rate_1, cap_1, rate_14, overseasBonusRate…}` 等多個 key（逐槽覆寫） | ❌ 留空給人填 |

  後兩種由 AI 舉手（`levels_beyond_simple=true`，prompt 規則 7a）→ `levelSettings` 留空、
  在「AI想問的問題」欄寫明要手填並指出參考寫法、各級別原文留在 `levelSettings原文引用` 欄。
  **為什麼不自動化**：分級卡數量少、形狀又雜，硬套簡單格式會產出「看起來對、算出來錯」的
  `levelSettings`（站長未必看得出來）——產錯比不產危險（站長 2026-08-16 裁定）

### 欄位規範（2026-07-09 對齊正式表更新；2026-08-15 移除 promo_id）

> ⚠️ **promo_id 已整組移除（2026-08-15，站長裁定）**。理由：前端從沒讀過它，
> 匯出端只拿它當「這列算不算活動」的開關與錨點字串，兩者都有更好的做法；
> 維護它（每新增一檔活動就要編一次號）純粹是白工。
>
> **要配合做的兩件事**（不做會錯位）：
> 1. 正式「New Cardholder Promos」表：刪掉 `promo_id` 欄
> 2. `4-待審核（新戶活動）` 分頁：刪掉 `promo_id` 欄，或整個分頁刪掉讓它自動重建
>    （沒刪的話 `writePromosToReview_` 會**直接報錯擋下來**，不會產生錯位的資料）
>
> 匯出端改用 `isPromoRow_()` 判斷一列是不是活動：**只要 `new_customer_summary`／
> `period_start`／`period_end`／`promo_types`／`bonus_*`／`voucher_*`／`gift_content`／
> `promo_condition`／`new_customer_definition` 任一欄有值就算**。刻意用「任一」而不是
> 指定某一欄必填——必填欄漏填會讓整檔活動靜默消失，跟舊的 promo_id 是同一種陷阱
> （現有 53 筆裡就有 1 筆沒有 `period_start`，改用必填制會被吃掉）。

待審核表「id」之後的欄位順序與正式新戶活動表一致：
`id / promo_types / new_customer_definition / new_customer_summary / promo_condition /
period_start / period_end / gift_content / gift_image_url / bonus_rate / bonus_merchants / bonus_cap /
voucher_amount / voucher_usage / notes / link / active / apply_cta_text / apply_cta_link / apply_cta_expiry`

- **promo_condition**（AI 填）：達成獎勵的任務，兩項以上用 ①②③ 編號逐項簡述、只有一項不編號；已寫這裡的任務不會再重複進 notes
- **new_customer_summary**（AI 填）：一句話「核卡後X天內＋最關鍵門檻＋獎勵」，細節在 promo_condition，summary 只點關鍵門檻
- **promo_types**：「贈品」一律改稱 **首刷禮**（enum 只有 首刷禮／回饋加碼／定額點數）
- **所有文字欄位不以句號結尾**（已寫進 prompt）
- **需你手動補的 4 欄**（AI 不碰，程式留空或給預設）：
  - `gift_image_url`：留空 → 你貼首刷禮的圖片網址
  - `apply_cta_text`：程式預設「申辦{卡名}」；你若透過連結有專屬首刷禮，改成「透過連結申辦，再享專屬首刷禮」
  - `apply_cta_link`：留空 → 你貼推薦連結
  - `apply_cta_expiry`：留空 → 你填連結到期日

### 審核流程

1. 收到「N 個新戶活動等你審核」的信 → 開 `4-待審核（新戶活動）`
2. 黃底列 = AI 沒把握（看「AI想問的問題」欄），對照「原文引用」欄驗證數字
3. 確認 OK 後，把該列 **id 以後的欄位**（與正式表欄位一一對應）複製貼到正式的新戶活動表，「核准」欄打 V 做記錄
4. 之後的第三階段會做「勾核准 → 一鍵寫入」，這一步手動複製就消失

## 主要活動解析（新卡權益，2026-07-17 建置）

| 項目 | 內容 |
|---|---|
| 程式檔案 | 自動化檔 Apps Script 內 `權益解析-新卡.gs`（備份：`card-benefits-parser.gs`） |
| 依賴 | 與 `benefits-parser.gs` 同專案，共用 `callGemini_` / `getCardsSheet_` / `getCardIds_` |
| 輸入 | `3-貼上原文（新卡）` 分頁，**第 2 列起每一列＝一張卡**（A 原文、B id 提示選填、C 網址選填、D 一般消費說明選填、E 狀態由程式回填） |
| 產出 | `4-待審核（新卡-基本）`（每張卡 1 列＝ Cards Data 固定欄位）＋`4-待審核（新卡-組別）`（垂直，一組一列） |

> **⚠️ 2026-08-16 組別表欄位改版**：刪掉 `cashbackModel需手填?`、新增 `回饋組成原文`。
> 理由：前者卡在 `rate`→`hideInDisplay` 這段「要整段複製到 Cards Data」的欄位正中間，每次複製都被帶過去；
> 後者刻意放在 `group_kind` 之後、`rate` 之前，同樣是為了讓複製區保持連續乾淨。
> **舊分頁請整個刪掉讓它自動重建**（那是暫存審核表，刪掉不影響正式資料）——沒刪的話
> `writeGroupReview_` 會直接報錯擋下，不會產生「看起來正常、貼到正式表才整排錯位」的資料。
| 入口 | 選單「🤖 權益自動化 → 解析新卡：3-貼上原文 → 4-待審核（基本＋組別）」 |

### 輸入（新卡解析輸入分頁）：一列＝一張卡，可一次貼多列

A 欄＝官網權益頁文字；B 欄＝id 提示（選填）；C 欄＝網址（選填）；**D 欄＝一般消費/排除說明頁文字（選填）**——用來判斷一般消費是否排除廣告（決定 rate_14 要不要建）。AI 不會自己上網查別頁，這頁的文字要你貼進 D 欄。

**⚠️ 2026-08-05 修正的 bug：舊版只讀 A2/B2/C2/D2**——貼了 3 張卡也只解析第 1 列，其餘**無聲無息被忽略**（不報錯、不提示，只有待審核表少了兩張卡才看得出來）。現在會掃到最後一列，每列各解析一張卡。

E 欄「狀態」由程式回填，是「這列跑過沒」的唯一依據：

| E 欄的值 | 誰寫的 | 下次執行的行為 |
|---|---|---|
| 空白 | — | 會解析 |
| `已解析 08/05 14:30｜fubon-jcard` | 程式 | **跳過**（避免重按選單就重複產生待審核列）。要重跑就**把 E 欄那格清空** |
| `失敗：…` | 程式 | **自動重試**（失敗原因就寫在格子裡） |

單次執行最多 `CARD_PARSER_CONFIG.maxRowsPerRun`（預設 5）列——Apps Script 單次執行 6 分鐘上限，一列一次 Gemini 呼叫。沒跑完會在結果視窗告訴你「還有 N 列沒跑」，**再按一次選單就接著跑**。要一次跑更多列就調大這個常數（自負逾時風險）。

### 基本欄位的寫法規範（2026-08-05 加進 prompt，AI 最常寫錯的三個）

這三欄的產出以前常常要人工重寫，規範已寫進 `extractCard_` 的 systemPrompt（X1/X2/X3 三條）與 schema description：

| 欄位 | 要寫什麼 | 正確範例 | ⛔ 常見錯誤（舊版真實產出） |
|---|---|---|---|
| `basicConditions` | **拿到「基本回饋」的達成條件**，通常一句話；多數卡沒有 → **留空才是對的** | `申辦電子帳單`／`綁定電子帳單 且 設定自動扣繳` | 把官網「不列入現金回饋計算」的**排除項目長清單**（全支付、預借現金、稅款、分期、eTag、繳費平台…）整段抄進來，還帶活動期間日期。那是全卡通用的排除說明，與基本回饋條件無關 |
| `annualFee` | **首年是否免年費＋正卡年費金額**，一句話；金額千分位、幣別 `NT$` | `首年免年費，正卡NT$2,000元`（卡別有差就寫卡別：`首年免年費，御璽卡NT$3,000元`） | `正卡2000元;附卡每卡1000元`——用分號列點、寫了附卡、沒寫首年免年費、沒有 NT$ 與千分位 |
| `feeWaiver` | **免年費條件**，完整一句、結尾「即免年費。」；擇一用「或」、並存用「且」 | `申請電子帳單且取消實體帳單，或年消費不限金額1次即免年費。` | `第一年免年費;每卡平均年消費6萬元以上或年刷卡達12次以上者或申辦電子帳單，免次年年費`——把 annualFee 的內容混進來、分號列點、結尾不是「即免年費。」 |

prompt 裡對 `basicConditions` 另有一條自我檢查：**超過 30 字、出現頓號長串通路名、或出現日期 → 就是抄錯了**，要刪掉重寫或留空。

`bank` 欄（2026-08-05 新增，放在 `fullName` 之後，對齊 Cards Data 欄位順序）＝發卡行**二字簡稱**，
AI 從 `BANK_SHORT_NAMES`（`card-benefits-parser.gs`，站長給的填寫範例清單：玉山／國泰／永豐／遠東／企銀／滙豐／台新／富邦／中信／星展／聯邦／兆豐／凱基／陽信／一銀／彰銀）擇一，清單外的銀行用該行慣用二字簡稱。**新增銀行時直接加進那個陣列**即可。
匯出端不用改——`cards-export.gs` 早就用 `addOptionalField(card, row, headers, 'bank')` 依表頭讀，欄位插在哪都行。
**舊的 `4-待審核（新卡-基本）` 分頁不用刪**：`ensureBasicReviewColumn_` 會在 `fullName` 右邊自動插一欄補表頭，舊列各自多一個空格、內容不動。

### items 只放實際商家名（2026-08-05 加進 prompt）

官網常寫成「**【蔬食餐廳】**仙桃素、鈺善閣．素．養生懷石、祥和蔬食料理…」這種「分類標題＋商家清單」格式，
舊版 AI 會把**分類標題**填成 items（`蔬食餐廳,電動車充/換電,共享交通,生機選品,綠色捐贈`）——
這是硬傷：使用者搜「小小樹食」永遠配不到這張卡。現在 prompt 的 Y1~Y4 要求：

- items＝把每個分類底下的**商家逐一展開**；分類名寫進 `category`
- 去掉商家名的贅字後綴：`EVALUE(華城電能)官方APP之充電費用` → `EVALUE`；`Gogoro官方APP之資費方案` → `Gogoro`
- 商家名本身的標點不拆：`鈺善閣．素．養生懷石` 是一家，不是三家
- `※`／`*` 的但書（百貨商場內不適用、排除店中店）不是商家，精簡後寫進 `conditions`

### conditions 要精簡到剩動作本身（2026-08-05 加進 prompt，第 14a 條）

拿掉主詞（「◯◯卡持卡人」）、拿掉「成功」「並」這類贅字、不照抄官網整句：

| ❌ 舊版產出 | ✅ 現在要求 |
|---|---|
| `聯邦綠卡持卡人成功申辦電子化帳單並成功申辦自動代扣繳` | `申辦電子化帳單及自動扣繳` |
| `需事先於本行官方網站完成活動登錄始得享有` | `需登錄` |

### cashbackModel 分工（最重要）

- **AI 只抽事實 + 語意旗標**：rate/items/category/條件/期間/cap 金額，`group_kind`（指定通路加碼／國外指定加碼／排除型／其他）、`is_stacked`、`structure_note`（回饋組成一句話）
- **程式產出安全模型**：排除型→`rate`；指定通路加碼→留空（cap 內 rate、溢出 basic）
- **⚠️ 跨槽疊加（`rate+rate_1+basic`）與「國外指定加碼」程式都無法從文字推導** → 標黃、model 留空、
  在「程式備註」列出候選與選用時機，人工手填
  （2026-08-16 改：國外指定加碼原本無條件填 `rate>basic>overseasBonusRate`。那字串本身合法，但**只有卡片
  自己填了 `overseasBonusRate` 才成立**。實例：熊本熊卡「日本一般消費 2.5%」被套上它，正確答案是 `rate`——
  那 2.5% 是「日本這個通路的完整率、無上限、不與別的疊」，而該卡真正的一般消費只有 0.5%。
  一個 group_kind 對應不到唯一 model，所以不再猜）
- **cap 消費上限一律程式算**：官網給消費上限→直接用；只給回饋金額上限→`÷加碼率%`；
  **級距組（有 `max_spend`）再取小值＝`max_spend − 1`**（`max_spend` 是排他的，引擎判 `amount >= maxSpend` 就不匹配）。
  例：0.5% 級距 4萬~未滿8萬、回饋上限 3,000 點 → 換算 600,000 但實際刷不到，cap 應為 79,999
- **conditions 分隔符程式正規化**：AI 常無視 prompt 用半形 `; `，寫入前一律轉全形「；」、去尾句號（`normalizeConditions_`）
- **級距組的 `max_spend` 程式自動補齊**（`fillTierMaxSpend_`）：級距的上界本來就＝下一級的下界，算得出來，
  不必靠 AI 聽話（實測教了 prompt 之後三級距還是只填中間那級）。分組依據＝相同 category ＋相同活動期間
  ＋都有 min_spend；三道保險：AI 已填的不覆蓋、category 空白不分組、同 key 少於 2 級不處理
- **⚠️ 免收國外交易服務費不算回饋**（prompt 12a）：官網常把「免收 1.5% 國外交易服務費」加進「最高享 X%」。
  那是少付一筆費用、不是回到手上的回饋，而本站對其他卡也從不扣這筆費用，算進來這張卡就會被高估。
  實例：熊本熊「最高享5%／含日本PayPay消費3.5%+免收1.5%國外交易服務費」→ rate 填 **3.5**，
  費用的事寫進 conditions。反過來「需收取 1.5%」也一樣不從 rate 扣，只寫 conditions
- **`回饋組成原文` 要的是原文**（prompt 18）：官網那句把「最高 X%」拆成各成分的話（「最高回饋含：日本一般消費2.5%
  ＋指定日本商店加碼6%＋日本實體滿額1.5%玉山e point（上限3,000點）」）**逐字照抄**，不要改寫或精簡；
  找不到拆解句才自己寫一句
- **rate 是 0／空的組別直接不輸出**（2026-08-16 站長定案）：定額型（滿 X 送固定 Y 元）、折扣型（打折/現折/OFF）、
  券類（折價券/抽獎/贈品/權益）本站的「率×金額」模型表達不了，列出來只是佔位子。
  略過幾組會寫在解析完成的視窗裡。⚠️ 只管 AI 組別；固定槽位 14/21/22 的 `rate=0` 是刻意的，不受影響

### 固定槽位 14/21/22（程式依基本欄位自動生成，不經 AI）

> **⚠️ 2026-08-16 修正**：slot 14（廣告）的 `cashbackModel` 原本**寫死**成 `overseasCashback+overseasBonusRate`，
> 但同一列的 `category` 早就會依「卡片有沒有海外回饋設定」切換。卡片沒有海外設定時，廣告消費就是一般國內消費，
> 硬填海外模型是錯的。現在 model／category／cap／期間**四者一起**切換：
> 有海外設定→`overseasCashback+overseasBonusRate`＋「國外消費特列項目」＋海外 cap/期間；
> 沒有→`basic+domesticBonusRate`＋「一般回饋特列項目」＋國內 cap、期間留空。

groups 不放「一般國內/國外/廣告」——這三種由程式生成固定模板：

| 槽位 | 生成條件 | 固定值 |
|---|---|---|
| **rate_14 廣告** | `general_excludes_ads≠是`（有排除→不建，留空；未提及→建但標黃要你確認） | rate=0、model=`overseasCashback+overseasBonusRate`、items=`meta廣告,google廣告`、cap=overseasBonusCap、category=有海外→`國外消費特列項目`／無→`一般回饋特列項目` |
| **rate_21 國內** | 有 `domesticBonusRate` | rate=0、model=`basic+domesticBonusRate`、items=`國內消費`、cap=domesticBonusCap、conditions=domesticBonusConditions、hideInDisplay=TRUE |
| **rate_22 國外** | 有國外回饋 | rate=0、model=`overseasCashback+overseasBonusRate`、items=`國外消費`、cap=overseasBonusCap、conditions=overseasBonusConditions、期間=overseasBonusPeriod、hideInDisplay=TRUE |

### 自動排除（不放進 groups）

- **領券型**（需到 App/官網領取優惠券）——只需「登錄」的仍算，會放
- **新戶/核卡限定**——那是新戶活動，另有解析器

### rate 一律「百分比數字」

所有 rate（groups、levels）填百分比數字：5% → `5`、1.5% → `1.5`、0.67% → `0.67`；**絕不**填小數比例（0.05）。
AI 也不自己把「定額回饋金額÷消費額」算成率——**定額回饋（滿X回固定Y元）** rate 留空、標 needs_review。

### 什麼算「分級卡」（避免誤判）

- `hasLevels=true` 只在「使用者可選/需達標的**方案**決定卡片全域回饋率」時（如玉山 簡單選/任意選/UP選）
- **不是分級**（`hasLevels=false`、不可寫進 levels）：單一活動的消費滿額級距（滿1.5萬/滿3萬回不同金額）、帳戶類型差異（自扣戶/一般戶）、不同通路各自的回饋率

### 分級卡

- `levelSettings` JSON **新卡會預填**（新卡沒有既存用戶偏好，預填安全；你可直接改）：AI 抽各級別 `levels`（level_name/rate/cap/期間/達成條件），程式組成 `{級別名:{rate,cap,period,"level-note"}}`。基本表 `levelSettings原文引用` 欄仍附官網原文供複核
  - ⚠️ **只對新卡預填**：改「既有卡」的級別時仍遵守「級別名稱＝識別碼」鐵則，不可亂改級別名
- `levelLabelFormat` 由 AI 依官網用詞填（如 `方案: {level}`／`分級: {level}`）

### 關鍵字對應（站長可自行維護）

`【關鍵字對應】` 從自動化檔的 **`設定-關鍵字對應` 分頁**動態載入（第一次跑解析會自動建，含種子）。
欄位：`欄位 | 看到這種字樣 | 備註`。站長直接在分頁加列，下次解析就生效——不用改程式。
種子：`basicCashback ← 基本回饋 n%`、`domesticBonusRate ← 國內加碼 n%`。

### 廣告排除：比對一般消費排除名單（2026-10-13 改版）

以前每月用 Gemini＋Google 搜尋查各銀行「一般消費是否排除廣告」；現在**以正式 Cards Data 的 `basicExclusions` 為準**（站長決定），不上網、不用 AI。

- 名單有 Google產品或服務／廣告費／Facebook／Meta／MCC 7311／Meta Ads／Facebook Ads／Meta廣告／Google廣告 任一項就算排除
  （`adExclusionFromList_`：Facebook／Meta 類＝排除 Meta 廣告、Google產品或服務＝排除 Google 廣告、廣告費／7311＝兩個都排除；Google Play 這類不算）
- AI 抽一般消費排除時照規則 8k 補「Meta廣告」「Google廣告」（原文「廣告費」再加列「廣告費」），前端搜廣告直接出灰卡
- 選單「其他工具 ▸ 檢查廣告排除（比對正式表）」：逐卡比對名單與 rate_N 廣告槽（items 含 meta廣告／google廣告），整張重寫 `報告-廣告排除`：
  排除了卻有廣告槽 → ❌ 要刪槽；只排除其中一種 → 槽的 items 只能留另一個；沒排除也沒槽 → ⚠ 搜廣告只會顯示國內基本回饋
- 新卡解析建 rate_14 時：正式表有這張卡的名單就照名單（兩種都排除不建、排除一種只放另一個），沒有名單才用 AI 的 `general_excludes_ads`
- rate_14 只留給沒排除廣告的卡：Meta／Google 廣告多半是國外交易，要用廣告槽算海外回饋率

### 審核與套用

1. 開 `4-待審核（新卡-基本）` + `4-待審核（新卡-組別）`；黃底＝AI 沒把握或 cashbackModel 需你手填。
   先看「回饋組成原文」欄（一句話講清楚這組的率怎麼來的），要驗證再看最右邊的原文引用
2. 對照 `原文引用` 欄驗證（evidence 已要求完整到不必回官網）
3. 基本表那列貼進 Cards Data 固定欄位；組別逐組把值填進 `rate_N/cashbackModel_N/cap_N/minSpend_N/maxSpend_N/items_N/category_N/conditions_N/periodStart_N/periodEnd_N/hideInDisplay_N`（N＝建議槽位；14/21/22 用固定槽號）
4. 之後照現有流程 `runQACheck → exportToJSON`，搭配 `docs/ops/regression.md` 人工回歸驗算

### conditions 欄位規則（已對齊站長慣例，2026-07-17）

- **只寫**：付款方式限定、自動扣繳/電子帳單、登錄與限量（帶日期名額）、MCC 認定、排除項目、可疊加提示、條件式增減（若非Visa則-10% 這類）
- **不寫**：單筆滿額門檻（→ `min_spend` 欄）、一般回饋上限（→ `cap`；只有「以信用額度加計NT$X萬」這種特殊定義才寫）、免責/罰則樣板
- 「認列為國內/國外通路」只在特例寫：同一通路難判國內外、且國內外回饋率不同拆成兩組時，於國外那組註明
- `min_spend`/`max_spend`：單筆消費門檻→程式填進組別表 minSpend/maxSpend 欄（對應 Cards Data `minSpend_N`）

### 待迭代（跟站長協作）

- **關鍵字對應表**：`設定-關鍵字對應` 分頁，站長持續補「看到 X 字樣＝Y 欄位高可信」的錨點


## 既有卡片的活動：3-貼上原文（卡片活動）→ 4-待審核（活動更新）（2026-10-04 改版）

為年中／年底的大批活動更新做的。新戶、新卡都有解析器，這支補上「已上線卡片的一般活動」。

**一句話**：你挑好要寫的活動、貼原文＋card_id，程式拆成 rate_N 並告訴你該放哪個槽。

### 三個 3-貼上原文分頁怎麼選

| 你手上的東西 | 貼哪 | 產出 |
|---|---|---|
| 新戶／首刷活動 | `3-貼上原文（新戶活動）` | `4-待審核（新戶活動）`（新戶活動表的列） |
| 一張**還沒上線**的卡的整頁權益 | `3-貼上原文（新卡）` | `4-待審核（新卡-基本）`＋`（新卡-組別）` |
| **已上線**卡片的一般活動（新增、改率、延期） | `3-貼上原文（卡片活動）` | `4-待審核（活動更新）` |

刻意分三張、不合成一張：三者要填的欄位不同（新卡要整頁＋一般消費頁、卡片活動必填 card_id），
產出的表也不同。合成一張要多一欄「類型」，填錯就跑錯流程，錯誤更難發現。

### 閉環

1. `2-變動通知` 讀摘要，決定哪幾列值得寫 → 那一列的 **「寫入活動」欄**：
   - 打 **V** → 這次變動提到的活動全部寫
   - 打**活動名**（如「日本加碼、超市」，簡稱或關鍵字都行）→ 只寫這幾檔（2026-10-04：一列常有好幾個變動，只想寫其中幾個）
   （欄是第一次按選單時自動補在最右邊的）

   **寫入跟公開是兩件獨立的事**：寫進卡片資料的是哪幾檔，由這格決定；公開給用戶看的是哪幾件，由「公開摘要」寫的字決定。兩者不必一樣。
2. 選單「解析卡片活動」→ 程式用該列的「所屬活動」「變動段落」鎖定是哪一檔，「新文字」查完整條件；
   「寫入活動」那格回填 `已解析｜對應既有 N、新增 N、基本欄位 N` 或 `失敗：原因`
   （有點名時後面接 `｜指定：〈原本打的字〉`，失敗要重跑不用回想）

**新戶活動**：靠 prompt 規則 H 叫 AI 別放進 groups（新卡解析同一條）。站長 2026-10-04 決定先實測，
混進來的情況多了再加程式濾網。
3. 到 `4-待審核（活動更新）` 確認，把 rate → hideInDisplay 整段貼進 Cards Data 的建議槽位，**核准欄打 V＝已貼完**
4. 回 `2-變動通知` 用「公開／封存／刪除」收尾（要讓用戶看到異動就打「公開」）

**什麼時候改用手動貼上（`3-貼上原文（卡片活動）`）**：原文不在監控頁上（如 PDF、App 公告），
或那一列的變動包含好幾檔、你只要其中一檔。A 欄貼原文、B 欄填 card_id，按同一個選單。

**卡片怎麼認**：先看「公開卡片」，不是剛好一張既有卡再看「card_id」。多卡頁（銀行公告頁）
會失敗並提示——把「公開卡片」改成要寫的那一張 id 再打 V 即可。

⚠️ **只讀不寫 Cards Data**。正式表還是你自己貼。

### 審核表每一列是什麼

| 「疑似對應槽位」寫的 | 意思 | 你要做的 |
|---|---|---|
| `對應既有 rate_7（通路重疊 3/3…）⚠️ 率變了：6% → 5%——覆蓋該槽` | 舊活動改了（黃底） | 覆蓋 rate_7 |
| `對應既有 rate_2（…）率相同——覆蓋該槽` | 通常是延期或條件小改 | 覆蓋 rate_2（主要是期間） |
| `新增——建議放 rate_9（這張卡第一個空著的槽）` | 新活動 | 貼到 rate_9 |
| `基本欄位`（藍底）`⚠️ 現值：X → 新值：Y` | 不限通路的國內/國外加碼改了 | 改 Cards Data 的那一欄（不是槽位，別整段複製） |
| `基本欄位`（灰底）`同現值，不用改` | 原文有寫，但沒變 | 不用動 |

- 對應方式：通路名重疊度（`matchExistingSlot_`），分類相同加一分決勝；比對前去掉國家前綴與「官方網站/APP」等贅詞
- **一個既有槽位只配一次**；新增組的建議槽位跳過已佔用的槽與保留槽 14/21/22，同一批不會撞號
- 讀不到 Cards Data 時降級：照樣寫出解析結果，建議槽位留空
- 審核表表頭跟程式不一致時直接停（照位置寫入，硬寫會整列錯位）→ 刪掉分頁讓它重建

### 跟新卡解析的差別

共用同一支 `extractCard_`（新卡 prompt 每修一次，這邊同時受惠），加 `{ activityOnly: true }`：

- prompt 拿掉 basic 兩段（基本資料、annualFee／feeWaiver），最前面加「只抽貼進來的活動，不要補官網其他活動」
- schema 不要 basic，改要 `bonus_updates`：一般國內/國外加碼的率、上限、條件、期間——這類活動改的是基本欄位、不佔 rate_N
- 不列「疑似消失」：輸入是你挑過的片段，沒貼到的槽位本來就不會出現

### 2026-10-04 前的舊版（已移除）

原本是「解析活動更新：2-變動通知 → 4-待審核」（`parseInboxCardGroups`），直接吃監控存的**整頁新文字**。
移除原因：站長會自己挑活動，整頁解析會把不打算寫的活動全列出來；而且整頁跟既有槽位比，
沒寫到的槽全被標「疑似消失」，誤報一堆。現在改成「打 V 的列才解析，而且只抽所屬活動那一檔」。

## 找登錄連結：`registerLink_N` 兩階段（`register-link-finder.gs`，2026-09-08 新增）

**要解決的事**：Cards Data 新增 `registerLink_N` 欄之後，沒有人要一格一格去官網翻登錄頁網址；而且「哪些活動要登錄」本身就難掃——Cards Data 的槽位太多了。

⚠️ **槽位上限自動偵測（2026-09-29）**：本檔四個迴圈（①標黃、待找清單、③貼回正式表、④查死連結）原本吃 `REGLINK_CONFIG.maxSlots = 22` 這個寫死值。站長把活動組別加到 `rate_26` 之後，slot 23–26 的登錄活動會被**靜默略過**（不標黃、不抓連結、不查死連結，且沒有任何錯誤訊息）——正是 2026-07「匯出迴圈寫死 21 吃掉 slot 22」同一種坑。現改為 `regLinkMaxSlot_(headers)` 依表頭偵測 `conditions_N`／`registerLink_N`／`rate_N` 的最大編號，之後加槽位不用再改這支。⚠️ 本檔住在「PMC 資料自動化」專案，讀不到資料檔那邊 `cards-export.gs` 的 `maxSlotIndex()`，所以是各自實作一份（邏輯相同）。

### ① 標出需登錄的活動（`markRegisterSlotsInDraft`，不呼叫 AI）

純機械、不用任何額度、幾秒跑完全部卡片。**關鍵洞察**：站長寫 `conditions_N` 時本來就會寫「需登錄」「須當月登錄活動」「需登錄且限量」，所以「這個槽位要不要登錄」根本不用問 AI——比對「登錄」兩個字就好，100% 準確且零成本。

- 判斷式 `regLinkNeedsRegister_()`：conditions 用全形分號拆成多條，**逐條**看有沒有「登錄」；`免登錄／不需登錄／無需登錄／無須登錄／毋須登錄／不用登錄` 先排除（意思剛好相反）。逐條而不是整串判斷，是為了「同一串裡 A 條寫免登錄、B 條寫需登錄」時仍然正確
- 標色：`conditions_N` 與 `registerLink_N` 兩格一起上色，方便橫向掃
  - 🟡 `#fff3cd`＝要登錄、還沒有連結（等你補）
  - 🟢 `#d4edda`＝要登錄、連結已經有了
- **順手撈出 conditions 裡本來就寫著的登錄網址**（`regLinkExtractFromConditions_`）。⚠️ 不可以「看到 https 就抓」：實測 cards.data 裡三個帶網址的 conditions，其中**兩個是永豐 DAWAY 的「指定店家清單 https://…」——那是通路清單頁、不是登錄頁**，抓了就是錯的。正確做法是逐條看：**同一條**條件裡同時有「登錄」與網址才算
- `登錄連結說明` 欄逐槽位列出**機械產生**的摘要（回饋率／上限／適用通路／分類）。這四樣 Cards Data 裡本來就有，機械讀比 AI 轉述準；官網的「活動名稱」不在 Cards Data 裡，由②的 AI 補

**實測基準（2026-09-08 的 cards.data）**：41 個槽位、17 張卡的 conditions 提到「登錄」；其中 1 個（兆豐 BT21 槽 3）的登錄網址本來就寫在 conditions 裡會被直接撈出；永豐 DAWAY 槽 6/7 的通路清單網址正確地**不**被誤判。

### ② 到官網現抓超連結（`fillRegisterLinksFromSnapshots`，呼叫 AI）

只處理①標黃的槽位（要登錄、但沒連結）。①沒標黃的槽位完全不會進 AI，省下大半的呼叫。

#### ⚠️ 為什麼不能只靠 `last_snapshot`（2026-09-08 首次實跑 3 張卡、0 個結果的原因）

**監控存的快照是純文字，超連結的網址在存進去之前就被丟掉了**：

- `watchlist-monitor.gs` 的 `fetchDirect_()` 有一行 `.replace(/<[^>]+>/g, ' ')`，把整個 `<a href="...">` 標籤剝掉，只留下錨點文字。官網寫「立即登錄」四個字掛超連結時，快照裡就只有「立即登錄」四個字
- `fetchViaJina_()` 明確送 `X-Return-Format: text`（註解寫「不要 markdown 連結雜訊」）。markdown 格式本來會保留 `[文字](網址)`，text 格式一樣只剩文字

所以快照裡**只可能有「官網把網址當成可見文字印出來」的那種網址**（少數條款頁會這樣寫，兆豐 BT21 那筆就是），絕大多數銀行的「點這裡登錄」通通抓不到。這不是 AI 不夠聰明，是資料源裡根本沒有那個網址。

**解法刻意不是去改監控**：改 `fetchDirect_` / `fetchViaJina_` 會讓每一頁的 `last_snapshot` 內容整批變樣，下一輪監控會把全部頁面都判成「大量變動」，等於製造一次全站假警報。改成這一支自己去官網**現抓一次原始 HTML**、只解析 `<a href>`（`regLinkHarvestLinks_`），完全不碰快照。

#### 流程

1. `regLinkHarvestLinks_()` 對這張卡在 `1-監控清單` 裡的每個 `url` 發一次 GET，用正則抓 `<a href>`；相對網址補成絕對網址（`regLinkResolveUrl_`）；**只留「錨點文字或前方 80 字含『登錄』」的**，最多 `maxCandidateLinks`（40）個
2. 把「候選連結清單（網址／連結文字／前方文字）」＋「①算出的待找槽位」＋「快照文字（只當上下文）」一起送給 Gemini
3. AI 的任務**不是找網址，是把清單裡的網址對應到槽位**——`register_link` 只能原封不動複製清單裡的某一個
4. 硬性檢查：回傳的網址不在候選清單裡 → 直接丟棄並在說明欄記 ⚠️

- 抓不到任何候選連結（JS 動態產生的按鈕、或該頁本來就沒有登錄入口）→ 狀態欄註明，那幾格就是人工去官網補
- **兩道煞車，先到哪個算哪個**：`maxCardsPerRun`（張數上限，2026-09-09 由 3 調成 **6**）與 `maxRunSeconds`（**240 秒**）。真正的煞車是後者——每張卡開跑前先看錶，超過就不再開新的一張
  - ⚠️ 為什麼要看錶：Apps Script 單次執行硬上限 6 分鐘，**超時是直接砍掉**，那一輪最後的 `setBackgrounds` 批次寫入與結果視窗都不會執行（已寫好的連結與狀態欄不受影響，那些是逐張即時寫的）。與其算「幾張剛好不會爆」，不如讓它自己收工
  - 因為時間煞車在，`maxCardsPerRun` 可以放心調大；調大只是讓「順的時候一次多跑幾張」
- `AI 搜尋狀態` 欄有值的卡自動跳過，再按一次選單接著跑；**結果視窗會列出這一輪處理了哪幾張卡與各自的命中數**（時間到而收工時也會講），方便逐張複核
- 快照仍然有用：它提供活動的敘述文字，讓 AI 判斷某個登錄連結屬於哪一個槽位

### ③ 把複核過的連結寫回正式 Cards Data（`applyRegisterLinksToCardsData`，2026-09-09 新增）

站長回報「自己 copy-paste 找格子很花時間、也可能出錯」。改成：在草稿的 **`貼回正式表`** 欄對複核完的那一列打 **V**（`V`／`v`／`✓`／`✔`／`TRUE`／`1` 都收），按選單 ③，程式把那一列的所有 `registerLink_N` 寫進正式表，成功後把 V 換成「已貼上 <時間>」。

**欄位位置的疑慮不存在**：三個工作欄（`貼回正式表`／`登錄連結說明`／`AI 搜尋狀態`）全部加在**最右邊**，Cards Data 原本的欄位一格都沒位移；而且程式是**靠欄名對格、靠 id 對列**，草稿與正式表的欄序、列序完全不同也不會貼錯。

**⚠️ 這是整個自動化檔唯一會寫入正式 Cards Data 的動作。** 七道防線寫死在程式裡：

1. **只寫 `registerLink_N` 欄** —— 每格寫入前過 `regLinkAssertRegisterCol_()`（欄名須符合 `/^registerLink_\d+$/`），沒有任何路徑能碰到 `rate_N`／`items_N`／`conditions_N` 或其他任何一欄
2. **靠欄名對格**，不靠位置
3. **靠 `id` 對列**，不靠列號
4. **不覆蓋既有的不同值** —— 正式表那格已有值且與草稿不同 → 跳過該格並列進「衝突」報告。**站長手改的正確網址因此不會被蓋掉**
5. **一張卡是一個整體** —— 任一格出問題（例如正式表缺該欄）就整張卡不寫，不會寫一半
6. **寫之前跳確認視窗**，列出要寫幾張卡、幾個連結、哪幾張
7. **寫成功才蓋章** —— 沒蓋到就代表沒寫成功，下次會重試；已蓋章的列不重複寫

**驗證方式**：這支在 Sheets 外沒辦法實跑，所以用假的 `SpreadsheetApp` 做了單元測試（草稿與正式表刻意用不同的欄序與列序），確認：靠 id 寫到正確的列、靠欄名寫到正確的格、值相同不重寫、衝突只跳該格而不影響同卡其他格、正式表沒有的 id 整張跳過並回報、沒打勾不寫、已蓋章不重寫、按取消時零寫入、欄名鎖擋得住 `rate_1` 這種非法目標。

### ④ 檢查登錄連結是否有死網址（`checkRegisterLinksAlive`，2026-09-10 新增）

**只讀不寫。** 讀正式 Cards Data 的所有 `registerLink_N`，去重後對每個網址發一次請求，回報死掉的。不碰任何一格資料。

**為什麼是「查死連結」而不是「用 AI 重抓比對現有值」**（2026-09-10 站長與我一起否決了後者）：

站長複核時修正過幾筆 AI 抓錯的連結，而那些正確網址是**人判斷出來的**——AI 重跑一次還是會找到同一個錯的。所以「重抓來比對」每次都會對著站長最用心修正過的那幾張卡誤報，**噪音剛好集中在最不該吵的地方**，只會增加審核工作。

真正的風險是「銀行換網址、舊的死掉」，那個不需要 AI：發個請求看回什麼碼就知道。站長手改的正確連結會回 200、完全不會被提到 → **平常零審核工作，只在真的壞掉時出聲**。

**分兩級回報，刻意寧可漏報也不假警報**：

- **❌ 確定死了**：HTTP 404／410 → 這些要去官網找新網址替換
- **❔ 無法確認**：其餘非 2xx/3xx（銀行網站擋機器人常回 403）→ 只列出來，不當成問題

先送 HEAD 省流量，遇到 405／501／403 再用 GET 確認一次（不少站不接受 HEAD）。同一個網址被多個槽位共用時只發一次請求。有 `maxRunSeconds` 時間煞車，跑不完再按一次接著跑。

**什麼時候跑**：想到就跑，沒有固定頻率。全部正常時它只會說「沒有任何確定死掉的連結」，不佔你任何時間。

### 完整作業流程（SOP，2026-09-09 定案）

每次要補登錄連結時照這個跑，不用回頭翻對話：

| # | 動作 | 在哪裡 | 會發生什麼 |
|---|---|---|---|
| 1 | 選單 **① 標出需登錄的活動（不用 AI）** | 自動化檔 | 首次執行會問你要不要建草稿分頁 → 確定。幾秒跑完全部卡片，不花任何 AI 額度 |
| 2 | 到資料檔看 **`Cards Data-登錄連結草稿`** | 資料檔 | 🟡＝要登錄但沒連結、🟢＝已有連結。右邊 `登錄連結說明` 欄逐槽位列出回饋率／上限／適用通路 |
| 3 | 選單 **其他工具 ▸ 登錄連結 2：找連結** | 自動化檔 | 一次最多 6 張卡或 240 秒（先到哪個算哪個）。重複按到出現「需要搜尋的卡片都跑完了」 |
| 4 | **複核** `登錄連結說明` 欄 | 資料檔 | ⚠️ **AI 會抓錯，這一步不能跳過**（2026-09-09 首批實測：確實有幾筆配錯，站長手動改成正確網址）。每一行都附了原文佐證，看它憑什麼把那個連結配到那個槽位；抓錯就直接在該格 `registerLink_N` 改掉。一次配了很多個連結的那張卡最值得看。判準是「這個入口點進去，使用者找不找得到這檔活動的登錄按鈕」 |
| 5 | 在 **`貼回正式表`** 欄對複核完的列打 **V** | 資料檔草稿 | `V`／`v`／`✓`／`✔`／`TRUE`／`1` 都收。**你手改過的網址會照你改的寫回去**——①②③ 三支都不會覆蓋既有的值（①②只填空格、③ 遇到不同值會跳過並回報衝突） |
| 6 | 選單 **③ 把打勾的登錄連結寫回正式 Cards Data** | 自動化檔 | 跳確認視窗 → 確定 → 寫入 → V 變成「已貼上 <時間>」 |
| 7 | 選單 **🎯 卡片管理 → 匯出** | 資料檔 | 產生新的 `cards.data` ＋ `cards.version`，推上 GitHub |
| 8 | 確認網站上看得到新的登錄連結 | 瀏覽器 | 搜一個該卡有登錄連結的通路，結果卡片與詳情頁都該出現「銀行官方登錄連結」 |

#### 日常維運：新卡或活動改動時怎麼走

**先講結論：①②③ 不是一次性的補件，是常態流程。** 因為既有的兩支解析器實務上抽不到登錄連結：

| 解析器 | 輸入是什麼 | 抽得到登錄連結嗎 |
|---|---|---|
| 解析新卡：3-貼上原文 | 站長從官網**複製貼上的文字** | ❌ 幾乎抽不到——瀏覽器複製只會帶走可見文字，`<a href>` 的網址留在原地 |
| 解析活動更新：2-變動通知 | 監控存的「新文字」（`last_snapshot` 同源） | ❌ 抽不到——`fetchDirect_` 的 `.replace(/<[^>]+>/g, ' ')` 早就把 `<a>` 標籤剝掉了 |
| **② 找登錄連結** | **到官網現抓原始 HTML，解析 `<a href>`** | ✅ 這是唯一撈得到的路徑 |

兩支解析器的 AI schema 確實有 `register_link` 欄位（2026-09-08 加的），偶爾官網把網址當可見文字印在條款裡時會抽到——但那是少數，**不能當成主要來源**。

所以日常是這樣：

- **新增一張卡**：照常走「解析新卡」→ 審核 → 貼進 Cards Data。**記得把該卡的官網頁面加進 `1-監控清單`**（本來為了監控就要加）。然後跑一次 ①② —— ① 會標出這張新卡有哪些槽位提到「登錄」，② 只會問這張卡（其他卡的 `AI 搜尋狀態` 已經有值會自動跳過），很便宜
- **既有卡改動 conditions**：如果改完之後多了「需登錄」的槽位，① 會把它標成 🟡，② 接著補連結。沒有新增登錄槽位的改動則什麼都不會發生
- **官網換了登錄網址**：目前偵測不到（③ 的「不覆蓋既有的不同值」只擋衝突、不會主動發現失效）。要重撈就把該卡的 `AI 搜尋狀態` 欄清空再跑 ②

**增量跑很便宜**：① 是純機械、幾秒跑完全部卡片；② 只處理「① 標黃且還沒有連結」的槽位，已經有連結或已搜尋過的一律跳過。所以平常就是「動過資料之後順手按一下 ①，看有沒有新的黃格子」。

⚠️ **要整批重來**（例如想用最新的官網內容重撈全部）：把草稿分頁刪掉，重按 ①。草稿是 Cards Data 的複本，刪掉不影響任何正式資料。

#### 匯出後要檢查什麼

**只要看該卡的 `registerLink_N` 那幾格填對了就好，其他欄位不用檢查。**

理由不是「相信程式」，是程式在結構上就只可能寫那些格子：③ 每一格寫入前都過
`regLinkAssertRegisterCol_()`（欄名必須符合 `/^registerLink_\d+$/`，不符就丟例外中止），
沒有任何程式路徑能碰到 `rate_N`／`items_N`／`conditions_N` 或其他欄位。

這件事在 2026-09-09 首次啟用 ③ 之後**已經用實際匯出的 `cards.data` 逐欄位比對驗證過一次**：
那一輪的差異只有 `registerLink`（③ 寫的）、`period`（站長手動補的 3 格）、
`cashbackModel`（站長替 yushan-ubear slot 9 填的 `rate+rate_2`）三類，全部對得上實際做過的事，
沒有任何意外欄位。既然行為已確認，之後每輪不用再重驗。

⚠️ 真的覺得哪裡怪怪的（例如網站上出現沒印象改過的回饋率）時，才需要回頭比對兩版
`cards.data`——那是例外處理，不是常規步驟。

### 共通的安全底線（這支會寫到資料檔，是全站資料的來源）

- **絕不寫正式 `Cards Data`**：只寫草稿分頁，每個入口都先過 `regLinkAssertDraft_()` 名稱斷言
- **`1-監控清單` 只讀不寫**，完全不碰 `last_snapshot`
- **AI 只能從「程式剛剛從官網 HTML 抓下來的候選連結清單」裡挑一個**，回了清單以外的網址一律丟棄。硬性機械檢查、不是靠 prompt 拜託——LLM 生一個「看起來很像那家銀行」的網址是這個任務最可能出的錯，錯的登錄連結會把用戶帶到 404，**比沒有連結更糟**。被擋下的會用 ⚠️ 寫進說明欄
- ②會對銀行官網發 GET（每張卡最多幾頁），這是**唯讀**行為、與監控無關，不會寫回 `last_snapshot`
- AI 回的 slot 不在①的待找清單裡 → 直接丟棄
- 只收 https（沿用 `normalizeRegisterLink_`）；App scheme、App Store 下載頁、只能在 App 內操作的活動一律不回

### 草稿分頁在哪裡

建在**資料檔**裡（跟 `Cards Data` 同一本），不是自動化檔——`sheet.copyTo(ss)` 本來就能跨檔複製，這裡是複製到來源自己那一本，連跨檔都不算；跨檔存取靠的是 `getCardsSheet_()` 的 `CARDS_SPREADSHEET_ID`，`checkAdExclusionsForAllCards` 早就在用同一條路。

⚠️ **貼回正式表時用「選擇性貼上 → 只貼值」**，否則黃綠底色會一起貼過去。

⚠️ 整批重跑：把草稿分頁刪掉再執行①（會重新複製一份最新的 Cards Data）。

## 一般消費排除項目：`basicExclusions`（`basic-exclusions-extractor.gs`，2026-09-30 新增）

**為什麼有這個**：搜尋「繳稅」「保費」這類沒有任何活動的詞時，網站原本會幫每張卡算基本回饋，
但它們多半在銀行「一般消費定義」裡被明文排除，實際刷下去是 0。Cards Data 新增 `basicExclusions` 欄
（逗號／頓號分隔）後，前端遇到命中的卡就不再顯示基本回饋（規則見 `docs/project/cashback-engine.md` 第 10 節）。

**首次設定（只做一次）**：
1. 資料檔 `Cards Data` 第一列找一個空欄，表頭打 `basicExclusions`（大小寫要一樣）
2. 把新版 `cards-export.gs` 貼回資料檔的 Apps Script（多了讀 `basicExclusions` 那幾行；沒貼回的話填了也不會匯出）
3. 自動化檔的 Apps Script：**在合併進 main 之前**，「＋ 檔案」新增指令碼、命名 `一般消費排除-basic-exclusions-extractor`，
   貼上 `basic-exclusions-extractor.gs` 全文、存檔。⚠️ 順序不能反：自動部署**絕不新建檔案**，`deploy.json` 列了它、
   線上卻找不到對應檔名時，**整批部署都會停**（連其他檔都不更新）。新增選單項的 `benefits-parser.gs` 由合併後的自動部署更新，不用手貼。
   部署完重新整理試算表

**官網變動後的更新流程（2026-10-13，日常用這條）**：流程圖見 claude.ai 上的「一般消費排除更新流程」。
1. 每週監控（`watchlist-monitor.gs`）抓到一般消費／排除頁（判斷同下面「① 抽取」：該列 `keywords` 符合 `rowKeywordRe`）有變動時，
   **當場**呼叫 `basicExAnalyzeChange_`：把變動段落＋正式表現有名單交給 Gemini，只回「改哪幾項」，寫進 `2-變動通知`
   同一列的「一般消費排除修改」欄（欄位會自動補），通知信也附一份。格式一行一個動作，「｜」後面只是原文依據：
   ```
   ▸ ubot-green, ubot-jiho
   ＋ 新增：手搖飲料店｜原文：…
   － 刪除：E政府服務平台
   ✎ 改寫：學費 → 學費、學雜費
   ```
   - 這種頁改用**逐詞比對**（`exclusionTermDiff_`）判斷有沒有變動，不看關鍵字、也不看 30 字門檻：新舊全文沿頓號、逗號、括號、空白切成詞，
     任何一個詞新增或消失就分析（純數字／日期不算）。原因：排除項目常只有 2～6 字；而且清單超過 160 字時 `diffSegments_` 會切成小段、
     不到 8 字的片段直接丟掉，實測在長清單裡加「停車場」舊做法完全抓不到。逐詞結果會附在變動段落後面（【逐詞比對】）一起給 AI
   - AI 判「無影響」且監控判純文案 → 照舊不寫分頁；有要改的項目時一定寫進分頁
   - 監控那一段時間不夠時先寫「⏳ 待分析」，該段結尾或下次監控有空檔時補，也可按選單「一般消費排除（官網改版）：補分析 ⏳ 的列」
   - **沒有 30 天門檻**：只在官網真的變動時分析，而且只提修改、不動任何名單
2. 站長在那一格刪掉不要的行、改用詞，「一般消費排除確認」欄填 V
3. 選單「一般消費排除（官網改版）：確認填 V 的套用到待審核」：以**正式表現有名單**為底，只做留下來的行（逐項比對，其他項目、順序、逗號一字不動），
   寫進 `5-待審核` 那張卡的列（同網址優先，沒有就新增一列）、核准欄標「覆蓋」、「AI想問的問題」欄記下套用了哪幾行
4. 選單「一般消費排除 2」寫回正式表：確認視窗把改寫合併顯示成「A → B」（靠第 3 步記下的「✎ 改寫」行）
- 測試：`node tools/test-basic-exclusions-changes.js`

**初次建立名單（兩步）**：
1. 選單「其他工具 ▸ 一般消費排除 1：AI 從監控快照抽（第一次建名單）」——讀監控清單裡**一般消費／排除頁**的 `last_snapshot`
   （判斷依據是該列 `keywords` 欄符合 `BASICEX_CONFIG.rowKeywordRe`；`keywords` 空白的列不處理），
   交給 Gemini 抽出排除項目，一張卡一列寫進 `5-待審核（一般消費排除）`。
   - **分段接力**（2026-10-11，第一次實跑撞到 6 分鐘上限後加的）：每段跑到 150 秒就不開新的一頁，
     1 分鐘後由時間觸發器自動接著跑（同監控），全部跑完寄一封信總結；連續 10 段還沒跑完就停手寄信說明。
     每頁寫完立刻落地，被砍也不會丟已完成的頁
   - **跳過已抽過的頁**：待審核表裡出現過的網址一律跳過，**除非**上次抽取已超過 30 天、而且監控
     （`2-變動通知` 或 `2-封存（變動通知）`）在那之後記錄過這個網址有變動——這時連正式表已有名單的卡也重抽，
     那幾列註明「比對後要換就在核准欄打『覆蓋』」並標黃。跳過是以「網址＋卡片」判斷：刪掉待審核表裡某張卡的列，下次只補抽那張；刪掉那個網址的所有列就整頁重抽
   - 正式表 `basicExclusions` 已經有值的卡**照樣抽**（2026-10-12 移除「已有名單就跳過」）：那幾列標黃並註明「要換就在核准欄打『覆蓋』」，打 V 不會蓋掉
   - **命名一致**：送給 AI 一份「既有名稱表」（正式表已填的名單＋待審核表已核准的列＋站長範例答案），要求同義逐字沿用；
     回來的結果再用 `basicExNormKey_()` 機械收斂（大小寫／全半形／空白／括號不同的寫法改成既有寫法，結尾的「等」去掉）。
     所以**先手填、先核准幾家，後面各家的命名就會越跟越齊**
   - 站長手寫的答案放在 `BASICEX_EXAMPLES` 當範例（台新 Richart、遠銀、玉山 Unicard；2026-10-11 依站長修正更新），寫法以它們為準：
     照原文用字並保留限定詞（中華電信電信費、eTag儲值）、正式機構名再補常用說法（台灣電力公司＋電費）、舉例逐一拆開列、
     地區型逐國列成「<國名>實體消費」、被例外救回的卡要拿掉、只限某支付工具的補充說明不抽（Pi 拍錢包的健保費）、
     跨行同義統一寫法（7-ELEVEN→7-11、循環息→循環利息）
   - 2026-10-12 加富邦 J 卡範例與規則（依站長在 main 上修過的名單歸納）：只是付款方式的支付工具不列（icash Pay、LINE PAY…），
     只能在被排除商家用的（PX Pay）或銀行明文整個排除的（星展的全支付）才列；「全聯實業旗下品牌通路」展開成各品牌（一律寫「全聯全電商」「全聯小時達」，不寫「全電商」「小時達」）；
     便利商店一律補四大超商；Google產品或服務／Apple媒體服務不加空格、補 Google廣告；連鎖速食店→速食店；
     項目內不可有「、」「，」（會被拆開）。玉山範例改用正式表現行名單
   - 原文排除全聯福利中心／PX Pay／PXGo!全聯線上購任一項時補「全聯小時達」「全聯全電商」；原文寫「學雜費」時列「學費、學雜費」
   - 2026-11-03 公用事業規則（8l）：原文有「公用事業費用／公共事業費用／各項事業費用（或繳款）」→ 一律補電費、水費、瓦斯費、中華電信電信費；
     名單已有「電信費」或「電信資費」時不列中華電信電信費。prompt 寫了，`basicExUtilityFix_` 在抽取結果上再補一次（同全聯的做法）
   - 2026-11-13 超商收單限制（8m）：7-11、全家只收合作銀行的信用卡，非合作銀行的卡刷不過＝沒回饋，但銀行官網原文不會寫。
     由程式補：`BASICEX_STORE_NO_ACCEPT`（超商 → 已確認刷不過的卡片 id 開頭，目前只有滙豐 `hsbc-`）。抽取寫待審核時
     `basicExStoreAcceptFix_` 把「7-11」「全家」接在名單最後；官網變動分析時 `basicExRenderChange_` 擋掉 AI 對這兩項的刪除／改寫。
     加銀行＝改那張表；銀行變成合作銀行＝從表拿掉＋到正式表手動刪（程式只補不刪）。
     合作銀行名單來源穩定後預計改成「超商 → 合作銀行」通則（不在表內的銀行一律補）
   - 2026-10-13 罰款／電信費／加值規則：①罰款類一律列「交通罰款、交通罰單、停車罰單、交通罰鍰」；只限交通的原文就只列這四個
     （不寫違規罰鍰、也不另列原文如「交通違規罰鍰」）；不限交通的泛稱再加違規罰鍰（有規費再加政府規費）；
     原文寫「政府機關罰款」再加政府罰款；其他特殊寫法（裁決所違規罰款）照原文再列一項。②原文只寫中華電信 → 中華電信電信費，不寫電信費。
     ③原文沒寫「自動」的加值 → 「X加值」「X自動加值」兩種都列。這幾個詞列在 `BASICEX_NO_UNIFY_ITEMS`，不進既有名稱表
     （起因：台新的「違規罰鍰」進了名稱表，AI 依跨行統一把凱基的「交通罰款」改寫成它）
   - 2026-10-13 再加：基金類照各家原文（玉山「基金扣繳」、聯邦「基金申購」…，不統一成「基金交易」，也列在 `BASICEX_NO_UNIFY_ITEMS`）；
     小額支付平台一律寫「小額支付特約商店」（不寫「小額支付平台」）、括號裡的例子（停車場、速食店、麥當勞）不列；商家沒被整個排除、只有在該商家用某支付工具才排除時，
     寫「<商家>綁<工具>」（例：便利商店綁iCash pay）
   - 2026-10-13 曾有一次性選單「10/13 逐項修正待審核表」（`applyBasicExclusionsFix20261013`），站長用完後已移除
   - 2026-10-13 再加：原文「數位（虛擬）貨幣」拆成「數位貨幣」「虛擬貨幣」；一律寫「PXGo! 全聯線上購」（驚嘆號後加空格）
   - 遠東範例換成站長手寫版；便利商店只出現在繳費平台列舉裡時寫「便利商店繳費繳稅」（不列四大超商）；
     公路養管費／燃料費／汽燃費一律寫「公路養管費(原燃料費)」
     原文排除政府規費、公務機關各項費用或監理資費時一律補「公路養管費(原燃料費)」（繳費平台不算）；
     「公務機關各項費用」照原文，不改寫成「公務機關繳費」
   - `keywords` 判斷多收「不列入」「非一般消費」（彰銀填「不列入現金回饋」原本被跳過）
   - ⚠️ 網站比對**不會**忽略括號內容：名單寫「全聯福利中心 (含PX Pay及全支付)」，用戶搜「全聯福利中心」只會得到「可能排除」提示、不會變灰卡
   - 項目之間一律用半形逗號 `,` 分隔
2. 逐列檢查 `basicExclusions` 那格（可以直接改），確認後在「核准」打 V → 選單「其他工具 ▸ 一般消費排除 2：V／覆蓋的寫回正式 Cards Data」。
   同一張卡多列打 V 會合併去重。**只寫正式表的 `basicExclusions` 欄**：打 V 只寫空白格，已經有值的卡
   會被略過並列出來；**要更新已有的名單，核准欄改打「覆蓋」**（確認視窗逐卡列出新增／移除的項目，正式表的
   版本紀錄可救回）。直接在正式表手改也可以。寫完記得「🎯 卡片管理 → 匯出」

**審核重點**（AI 最容易錯的地方）：
- **限定詞被拿掉**：「超商代收」變成「超商」會讓搜尋「超商」的人被告知沒回饋——前端比對規則是
  「搜尋詞**包含**排除詞就算命中」，排除詞越短，誤殺越廣
- **「但…除外」的例外**：AI 被要求把例外寫進「AI想問的問題」而不是放進名單，看到這欄有字要讀
- **只是不給加碼、仍有基本回饋**的項目不該列（這欄的語義是「完全沒有回饋」）
- 標黃的列＝AI 有疑問，或這頁沒抽到適用這張卡的條款（快照可能只抓到選單）
- 有些卡的一般消費反而**包含**保費等項目（例：「一般消費包含保費」）——這正是名單要每張卡各自維護的原因
- **一格一個「使用者會打的字」**：前端是「搜尋詞包含排除詞」才算命中，所以「TikTok 抖音」寫成一項的話，
  搜「TikTok」「抖音」都對不到；「預借現金及其手續費」搜「預借現金」也對不到——要拆成 TikTok、抖音、預借現金
- 名單只在「比較中的卡都沒有這個詞的活動」時才用得到：某張卡對排除項目有指定回饋（例：Richart 的 7-11 台新Pay 活動），
  那張卡照樣顯示活動，名單不影響

