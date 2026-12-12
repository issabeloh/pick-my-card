# 用戶資料儲存與安全慣例

> 改「localStorage、Firestore、登入登出、個人化設定、任何 innerHTML/href」前必讀。
> 這個檔案裡的規則多數是「違反＝洩漏或抹掉用戶資料」等級，不是風格建議。

## 1. localStorage 讀取一律走安全 helpers

- `readLocalJSON(key, fallback)` / `readLocalJSONArray(key, fallback)`（`js/core-utils.js`「localStorage 安全讀取 helpers」區）
- 壞資料（污染的 JSON）→ 回傳 fallback **並移除該 key**（自我修復），絕不讓 JSON.parse 拋錯中斷流程
- **禁止**在任何新程式碼直接寫 `JSON.parse(localStorage.getItem(...))`（`tools/preflight.sh` 會擋）
- 載入的卡片 ID 用 `filterKnownCardIds()` 過濾已下架卡片——**只在記憶體過濾，絕不回寫**
- **寫入端**（2026-11-23）：儲存函式裡「先寫本機快取、再寫雲端」的那一步用 `writeLocal(key, value)`（同區）。裸的 `localStorage.setItem` 在空間滿了或隱私設定擋住時會拋錯，整個函式中斷、雲端那步根本沒跑——用戶看到成功，其實哪裡都沒存。本機快取寫不進去只記 `console.error`，不擋雲端

## 2. 🔒 絕對不可以擅自改寫用戶已儲存的級別（最高等級鐵則）

用戶選過的級別（如國泰 CUBE Level 1/2/3）存在 localStorage（訪客）或 Firestore（登入者），是**用戶個人資料**。

**唯二允許呼叫 `saveCardLevel()` 覆寫的情況**：
1. 用戶「親自」在下拉選單點選新級別（level 選擇器的 `onchange` handler）
2. 大小寫／空格不同的**同一個**級別正規化（如 `level1` → `Level 1`）

**嚴禁的反模式**：「用戶存的級別在目前 levelSettings 找不到」時，用預設值**顯示**是對的（防詳情頁當機），
但**絕不可以順手把預設值 saveCardLevel() 存回去**——「找不到」常是暫時的（剛更新 cards.data 的瞬間、
匯出短暫不完整），存回去會**永久抹掉**用戶真正的選擇且無法還原。levelSettings 之後含回該級別時會自己恢復。
參考實作：`resolveCardLevel()`（`js/levels-payments.js`）——它**刻意不**呼叫 saveCardLevel。

**「防當機」與「改寫記憶」是兩件事**：防當機靠「顯示時退回預設值」，不是「把記憶改寫成預設值」。修 bug 時不要把這兩件事重新綁在一起。

## 3. 卡片級別的本機 key 有 uid 區分

- 登入者：`cardLevel_<uid>_<cardId>`；訪客：`cardLevel-<cardId>`（沿用舊 key）
- 一律透過 `cardLevelLocalKey(cardId)` 取 key
- **登入狀態下絕不讀寫訪客 key**——那可能是共用電腦上「別人」的選擇（過去曾因此跨用戶洩漏級別）

## 4. 訪客資料在登入時的處理原則（2026-11-23 起：先問一次）

- **登入時先問**（`resolveGuestDataOnLogin()`，`js/auth-user-data.js`）：這台裝置上只要有訪客資料，登入流程在任何帶入動作之前跳一次確認「這些設定是你的嗎？」，列出項目（我的信用卡 N 張、我的額度 N 張…）。
  - 「是，存進我的帳號」→ 走下面原本的帶入規則
  - 「不是，清掉」→ 先刪光訪客 key（`GUEST_EXACT_KEYS`／`GUEST_KEY_PREFIXES`／訪客筆記，與登出清理同一份清單），後面的帶入程式什麼都找不到
  - 沒有關閉鈕，一定要二選一（「關掉」不能被當成同意）；沒有訪客資料就不問
  - 為什麼（站長 2026-11-23 裁定）：以前是靜默帶入，共用電腦上前一位訪客的設定會被寫進下一位登入者的帳號，不可接受。「登入頁放清除按鈕」被否決：要登入的人不知道前一個人用過，不會想到按
  - **新增任何訪客可寫的個人 key**：加進 `GUEST_EXACT_KEYS`／`GUEST_KEY_PREFIXES`、在 `collectGuestPersonalData()` 補上給用戶看的項目名稱、在帶入函式處理帶入。守門測試：`tools/regression/guest-import-prompt-test.js`
- 同意帶入之後：**雲端有值 → 雲端為準**；**雲端沒值 → 帶入訪客值並上傳**
- 訪客 key 兩種情況都會被「消化移除」（避免留在共用電腦洩漏給下一位使用者）
- 信用卡/行動支付/我的信用卡：在各自的 load 函數內處理
- 配卡表/級別/筆記/免年費/我的額度/結帳日/CUBE 發卡組織/童樂匯權益：統一在 `absorbGuestPersonalData(userData)`
- **童樂匯權益**（2026-11-20 起訪客也存本機）：訪客 key `childrenEligible_guest`（JSON `true`/`false`，`readLocalJSON` 讀）。登入時雲端 `users/{uid}.isChildrenEligible` 有值 → 雲端為準；沒值 → 帶入訪客值。處理完移除 key（「有沒有未成年子女」不留在共用電腦）；帶入寫入失敗則保留 key 下次重試。登入狀態下不讀寫這個 key。`core-utils.js` 的初值也讀它（Firebase 逾時走訪客 UI 時才不會變回預設）
- **例外：刷卡小抄（`spendingMappings`）是合併、不是雲端為準**（2026-10-14 起訪客也能加小抄）：現讀雲端為底，補上訪客清單裡雲端沒有的「cardId × merchant」；雲端讀不到或寫入失敗 → 保留訪客 key 下次重試，絕不拿 userData 覆寫。小抄的訪客自訂名稱 `merchantAliases_guest`（雲端沒有的商家才帶入）與標題 `mappingsTitle_guest`（雲端沒設才帶入）best-effort，處理完即移除
- 高價值資料（級別、筆記、我的額度）上傳失敗時**保留 key 下次重試**；低價值資料 best-effort

## 5. 登出清理

- `clearPersonalLocalDataOnSignOut(uid)`：清所有帶 uid 的鏡像＋非 uid 區分的個人 key
- **只能在「用戶親自按登出」時呼叫**，不能放進 onAuthStateChanged 的登出分支（訪客每次開頁都會觸發該分支，會誤刪訪客資料）
- 新增帶 uid 的本機 key 時要同步加進清理清單。2026-09-28 加了配卡組合頁的 `merchantAliases_<uid>`（自訂商家名稱鏡像，正本在 Firestore `users/<uid>.merchantAliases`）、`mappingsPrefs_<uid>`（排列／字級／存圖偏好，只存本機）與 `mappingsTitle_<uid>`（小抄標題鏡像，正本在 `users/<uid>.mappingsTitle`）；2026-10-14 加了訪客 key `merchantAliases_guest`、`mappingsTitle_guest`（在非 uid 清單）；2026-11-20 加了訪客 key `childrenEligible_guest`（同在非 uid 清單）

## 6. XSS 與連結安全

- **所有動態 innerHTML 內容一律 `escapeHtml()`**；多行文字用 `escapeHtmlMultiline()`
- **例外（刻意允許 HTML）僅兩處**：公告 modal 的 `fullText`、FAQ 的 `answer`——都是管理者控制的 Google Sheets 內容，程式內有註解標明；**絕不**把用戶輸入餵進這兩個欄位
- **搜尋提示 `display_message`（2026-10-13）可含 HTML，但不是原樣放行**：`renderHintMessage()`（js/home-ui.js）沒標籤就 escape；有標籤走白名單（b/strong/i/em/u/br/a/span/small/mark/code）、屬性全丟、`<a>` 的 href 過 `sanitizeUrl()` 並強制新分頁。要開放新標籤改 `HINT_ALLOWED_TAGS`，**不要**改成直接 innerHTML
- **動態 href 一律先過 `sanitizeUrl()`**（只允許 http/https，擋 `javascript:`）
- **Firestore 安全規則唯一正確版本在 repo 的 `firestore.rules`**；改規則先改 repo 再貼 console（教學見 `FIRESTORE-RULES-README.md`）

## 7. Debug 日誌慣例

- 正式環境 `console.log`/`console.warn` 被檔案頂部閘門靜音；網址加 `?debug=1` 重新開啟
- `console.error` 永遠輸出——錯誤處理用 error，不要用 log
- 熱迴圈不要為了 log 做額外計算

## 8. Firebase 方案與用量現況（別再問用戶）

- **方案：Blaze（按量計費）**，因 `functions/` 的 Cloud Function（2026-10-01 起為 dailyFeedbackDigest）需要。Blaze 仍保有每日免費額度，超出才計費
- **用量快照（2026-09-22，用戶提供 Firebase Console 截圖）**：Firestore 讀取約 **63 次/日**（近一週峰值約 200），寫入約 **6 次/日**，Cloud Storage 佔用 **12.5MB**（用途只有意見回饋的截圖上傳，見 `js/quick-options-misc.js` 的 `uploadBytes`）
- **對照免費額度**：讀取 50,000/日、寫入 20,000/日、Storage 5GB → 目前用掉約 **0.1%**，實際帳單趨近 $0
- **2026-12-12 新增讀取來源**：首頁「官方 Threads 最新動態」每位捲到推薦活動的訪客（含未登入）讀 `public/threadsFeed` 1 次；`public/` 由 `threadsFeedSync` 寫入、任何人可讀（`firestore.rules`）。日讀取會從兩位數變成跟流量同級，仍遠低於免費額度
- **因此：禁止以「省成本」為由提案 Firestore 讀寫優化**（例如把 `cardSettings` 的一卡一筆合併成一包）。要動那塊必須有「效能/使用者體驗」的實測理由，且受第 2 節🔒鐵則約束
- **重新評估的觸發條件**：Firestore 日讀取持續 > 25,000（免費額度一半）時才值得重看；在那之前用量不是議題
- **旁證：登入用戶極少**。Firestore 只有登入用戶會觸發讀寫（`getCardLevelUncached()` 未登入直接走 localStorage 返回）。日讀取僅兩位數 ⇒ 實際使用雲端同步的人與累計用戶數不成比例
- **備份（2026-12-09 設定，`gcloud firestore databases describe --database='(default)'` 可查現況）**：
  - **Firestore 每日備份**：保留 7 天（排程 ID `a871ec81-…`，`gcloud firestore backups schedules list --database='(default)'` 可查）。資料庫在 `asia-east1`。還原會建出**新的**資料庫，不覆蓋原本那個
  - **Firestore 每週備份**：每週日，保留 14 週（官方上限）。理由：用戶約一個月才回訪一次，資料被悄悄弄壞時，7 天內的備份與 PITR 早已是壞掉後的版本；14 週給約三個月的發現時間
  - **Firestore PITR（時間點復原）**：已開，可還原到過去 7 天內任一分鐘。救「剛剛改壞」用
  - **防刪除保護**：已開（`deleteProtectionState`），整個資料庫無法被直接刪除，要先手動關掉保護
  - **Firebase Auth 帳號**：不在 Firestore 備份裡，也沒有官方排程備份 → 站長**每季手動**在 Cloud Shell 跑 `npx firebase-tools auth:export`，檔案存私人 Google Drive（Google 日曆有每季提醒）。檔案含 email 與密碼雜湊，**禁止進 GitHub**。還原舊密碼帳號需要 Firebase 後台「密碼雜湊參數」，與匯出檔存在一起
  - **刻意不備份**：Cloud Storage 的 `promo-images/`（原檔站長手上就有）、`feedback/` 截圖（回報文字已由 `dailyFeedbackDigest` 寄到 email；信裡的圖只是 Storage 連結，Storage 沒了圖就打不開，回報量少，接受）
  - **用戶資料一律不複製進 GitHub**（個資留在 git 歷史清不掉）
  - **費用**：備份不在免費額度內，按 GiB 計價；資料量只有 MB 級，實際趨近 $0
- **站長定位（2026-09-22 決策）**：本站需求本質上是**一次性查詢**（「這筆刷哪張」答完就走），**不刻意翻轉成高回訪／高登入率**。因此：不主動提案以提高登入率、回訪率、綁定用戶為目標的功能（推播、簽到、會員牆等）；「免登入、打開就用」是刻意保留的特性，不是待修的缺口。登入功能維持現狀服務少數重度用戶即可

## 教訓記錄

（格式：`- [YYYY-MM-DD] 症狀 → 根因 → 新規則`）

- [2026-08-23] iPhone「加到主畫面」的 App 登入後配卡是空的 → 該 webview 的 localStorage／登入狀態與 Safari 完全隔離，雲端讀不到時就只剩空的本地快取，而空清單的文案（「還沒有配卡記錄」）和「沒登入」「讀取失敗」長得一模一樣 → 個人資料的空狀態一律分流顯示（未登入／讀取失敗＋重試／真的沒資料），不可讓失敗偽裝成沒資料
- [2026-10-01] 9/30 Threads 爆量當天出現 US$7.41 的 Firestore 寫入費（單日 36 萬次寫入、讀取不到 1 千）→ 不是網站程式：一個 9/29 用 email 註冊的帳號用 Python 腳本每秒十幾次改寫自己的 `users` 文件（欄位 `lastThread`、時間戳 `+08:00` 微秒格式都不是前端產生的）；舊規則只檢查「本人」，不限欄位與頻率 → 規則改成 `users` 欄位白名單、`cardSettings`/`userNotes` 文件 ID 必須等於 uid＋cardId 且限定欄位、關閉訪客可寫的 `reviews`、封鎖該 uid（帳號在 console 停用、不刪）；**前端新增 users 欄位必須同步改規則白名單**，規則改動一律先跑 `tools/firestore-rules-test.js`（模擬器）。第 8 節「用量不是議題」只適用正常用量，不代表可以不防濫用。查兇手的方法：Firestore Data 頁對各 collection 依 `updatedAt` 由新到舊排序，持續跳動的那筆就是
- [2026-10-02] 同一人用 Gmail 加點的新帳號（paul732200.0@gmail.com）再跑同一支腳本，這次只寫允許的欄位（欄位白名單擋不到頻率），凌晨被新設的「每小時寫入 > 5000」警報抓到 → 規則只管「誰、寫什麼」，不管「多常寫」；App Check 當時還沒 Enforce → 每帳號寫入上限（`rateLimits`，每 10 分鐘 100 次，前端 `index.html` 的 `rlCommit` 自動帶計數）＋ App Check Enforce。比對 Gmail 變體的封鎖試過後拿掉（換新 Gmail 就繞過）。**改到這套機制：先上線網站程式、再貼規則**（前端有過渡用的不帶計數最後一試）
- [2026-10-03] 回報功能加每日額度（每帳號每天 5 則、每則 3 張、圖一律壓成 JPEG ≤2MB）：`feedbackQuota/{uid}` 預約制，回報文件 ID 與圖檔名都帶「台灣日期＋第幾則」，規則只認今天 → 不需要 Storage 跨服務讀 Firestore（`firestore.get` 在本機模擬器測不到，所以刻意不用）。踩到的坑：`setDoc` 不帶 merge 時 `increment()` 從 0 起算，計數 +1 一定要 merge
- [2026-10-02] 註冊把關：攻擊者用 email/密碼表單註冊（隨便填 Gmail 地址、不驗證），帳號免費無限開＝每個新帳號多一份寫入額度 → `functions/guardSignup`（beforeUserCreated 阻擋函式）：email 註冊同 IP 每天 10 個、拒拋棄式信箱、Google 登入不限、出錯放行。需 Identity Platform 升級。沒選用「只准驗證過 email 才能存雲端」：站上從沒寄驗證信，大量既有 email 用戶會失去雲端同步
- [2026-10-03] 改成「Email 連結登入」：新用戶不能再用 email／密碼註冊（`guardSignup` 擋 `signInMethod === 'password'`），既有密碼帳號照常登入、也可直接用連結登入同一個帳號。登入信由 `functions/sendLoginLink` 自己寄（強制 App Check＋每信箱／每 IP 限量），Firebase 內建登入連結信由 `guardEmails` 一律擋——否則任何人都能拿公開 API 對陌生人信箱狂寄。同一個實體信箱（Gmail 正規化）只能開一個新帳號（`signupInboxes/`）。前端 sendLoginLink 用動態 import 載入 functions SDK（回歸測試的替身模組才不會壞）
- [2026-10-03] 密碼登入從畫面拿掉（登入視窗只剩 Google＋Email 登入連結；`openAuthModal()` 任何模式都開成 emailLink）。**不能在 Firebase console 關掉 Email/Password**：Email 連結登入掛在同一個開關底下，關了連結登入也一起停。安全性不受影響：新的密碼註冊由 guardSignup 在伺服器端擋；既有密碼帳號理論上仍可用密碼打 API 登入，但只有知道密碼的本人做得到
- [2026-10-04] 新戶活動圖全部不顯示 → 10/1 改寫 storage.rules 時只開了 feedback/、其餘「一律拒絕」，漏了公開讀取的 `promo-images/`（站上用 `...?alt=media` 不帶 token 直接載入）；App Check 圖表上的大量「unknown origin」其實就是訪客載入新戶活動圖被拒 → 補上 promo-images 公開讀、禁止寫。**改 Storage／Firestore 規則前，先列出網站實際讀寫的所有路徑**（grep HTML／js／cards.data 裡的 firebasestorage 網址）再寫規則，且要求站長貼規則前先把 console 舊規則貼給我比對
- [2026-11-17] 清理死碼時發現 `saveCardLevel()` 的「大小寫／空格正規化」呼叫點只存在於 specialItems 計算分支 → 那條分支的資料形狀早已停用，隨分支一起刪除 → 現在程式裡沒有任何正規化存回的呼叫點；第 2 節第 2 條仍是「允許」的情況，但日後若要加回正規化，寫在 `resolveCardLevel()` 旁並沿用同樣的註解，不要散在計算路徑裡
- [2026-11-23] 訪客填的「我的額度」登入後消失 → `absorbGuestPersonalData` 帶入了級別、筆記、免年費、結帳日，唯獨漏了 `creditLimit_local_*`（額度功能 2026-07-07 才加，沒人回頭補這裡）；登出清理清單卻有它，於是訪客值先被晾著、登出時再被刪 → 補上第 4b 段。**新增任何訪客可寫的個人 key 時，三處一起改**：寫入函式、`absorbGuestPersonalData`、`clearPersonalLocalDataOnSignOut` 的清單
- [2026-11-23] 站長發現「共用電腦上，前一位訪客的額度會被寫進下一位登入者的帳號」不可接受 → 根因是 2026-07 統一規則時定的「靜默帶入、無彈窗」，同一個風險其實涵蓋全部訪客資料（級別、筆記、持有卡、刷卡小抄…），不只額度 → 改成登入時有訪客資料就先問一次（第 4 節）。判斷「要不要問用戶」時，把「這台裝置可能不只一個人用」當成預設情境
