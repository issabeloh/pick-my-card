# 回歸驗證（改 js/ 計算/搜尋/顯示邏輯後必跑）

> 2026-07-12 起已自動化：**優先跑腳本**，人工流程只在腳本壞掉時當備援。
> 執行方法、基準過期判斷、維護規則見 `tools/regression/README.md`。

## 怎麼跑（正常情況只需要這個）

```bash
# 雲端容器已預裝 playwright，直接跑即可（2026-11-12 起測試腳本會自動改用預裝版）。
# 只有本機沒裝時才需要：npm install playwright --no-fund --no-audit --loglevel=error
node tools/regression/run-regression.js   # 差異 → exit 1 並列出哪一組哪張卡不同
```

改動前先跑一次確認綠燈 → 改動 → 再跑。預期內的結果改變：逐條確認差異報告後
`--update-baseline` 重拍，新基準連同改動一起 commit。

## 改了哪個檔／哪類功能 → 跑哪支測試（2026-11-17 整理）

`tools/` 下的測試分散在好幾處，只有前幾支在 CLAUDE.md 提到。**表裡沒列的情況＝只跑 preflight**。每支的用途與用法看它的檔頭註解。
`tools/regression/` 的瀏覽器測試（`search-compare.js` 除外，它用線上資料比前後兩版程式）都用凍結資料＋凍結時鐘；「Firebase 替身漏 export」由 `tools/lib/firebase-stub-guard.js` 在跑的當下補洞並印警告，看到警告要去替身補上有意義的實作。

| 改了什麼 | 跑什麼 | 備註 |
|---|---|---|
| `js/` 的搜尋、計算、顯示、placeholder（任何會改變搜尋結果的邏輯） | `node tools/regression/run-regression.js` ＋ `node tools/regression/search-compare.js --base <ref> --ui` | 前者逐字比凍結基準；後者比約 1,900 個詞的前後差異（見下節） |
| `js/` 的單筆／累計模式、fixed 滿額回饋、basicUnit（`calculateCardCashback`、`normalizeAccumulationModel`） | `node tools/regression/accumulation-test.js` | 零依賴（Node vm）；規格驗算表逐條。沒有瀏覽器時另用 `node tools/regression/engine-compare.js --base <ref>` 比單筆模式前後計算（只比引擎、不比畫面） |
| `js/search-match.js` 的輸入建議下拉（`setupMerchantSuggest`） | `node tools/regression/merchant-suggest-test.js` | |
| `js/search-match.js` 的一般消費排除項目（`basicExclusions`、NCCC 小額支付） | `node tools/regression/basic-exclusions-test.js` | 凍結資料沒有該欄，測試臨時塞名單 |
| 詳情頁回饋卡（`renderRateCard()`、`js/card-detail.js`、`js/results-display.js` 的「回饋卡共用片段」） | `node tools/regression/card-detail-test.js` | 基準是 `card-detail-baseline.json`，預期內改變才 `--update-baseline` |
| 配卡組合頁（`js/mappings-page.js`、`js/spending-mappings.js`、配卡載存） | `node tools/regression/mappings-page-test.js` | |
| 登入／登出／刪除帳號（`js/auth-user-data.js`）、`index.html` 的 Firebase import 清單 | `node tools/regression/delete-account-test.js`、`guest-import-prompt-test.js`（登入時訪客資料的確認對話框：選「不要」一筆都不能進帳號）（另跑 `mappings-page-test.js`） | 這兩支自帶「已登入用戶」替身；搜尋回歸是訪客，跑不到登入路徑 |
| `firestore.rules`、`storage.rules`、前端新增寫入 Firestore 的欄位 | `tools/firestore-rules-test.js`（Firestore／Storage 模擬器，需 Java）；改前端寫入包裝另跑 `tools/rate-limit-client-test.js` | 用法在各檔檔頭 |
| `functions/`（`dailyFeedbackDigest`、`sendLoginLink`、`guardSignup`／`guardEmails`） | `tools/feedback-digest-test.js`、`tools/login-link-test.js`、`tools/signup-guard-test.js` | 都用模擬器，不寄真信；用法看檔頭與 `functions/README.md` |
| `apps-script/card-editor.gs`／`CardEditor.html`、`promo-editor.gs`、`activity-writer.gs`、`cards-export.gs` 的 `runQACheck` | `node tools/apps-script-tests/card-editor-test.js`、`card-editor-ui-test.js`、`promo-editor-test.js`、`activity-writer-test.js` | 假試算表在 Node vm 裡跑；不模擬自動轉型與插列繼承格式，那部分上線後在真的表上確認 |
| `tools/activity-writer/`（`parser.js`、`app.js`、`index.html`） | `node tools/activity-writer/parser-test.js`、`ui-test.js`，再 `node tools/activity-writer/build-apps-script.js` 重生 `apps-script/ActivityWriter.html` | preflight 會檢查生成檔是不是最新 |
| `apps-script/highlights-check.gs`（推薦活動月檢） | `node tools/apps-script-tests/highlights-check-test.js` | 零依賴；第 3 段用 repo 的 cards.data 對照前端 `isSpotlightActivityGone()`／`resolveSpotlightDeadline()`，「活動還在不在」與截止日兩邊要一致 |
| `apps-script/watchlist-monitor.gs` 的 `checkWatchlist` 分段執行 | `node tools/test-watchlist-chunking.js` | 零依賴 |
| `apps-script/watchlist-monitor.gs` 的段落擷取（`section_start`／`section_end`）、PDF 偵測、同網址共用抓取、體檢的重複網址／PDF 檢查 | `node tools/test-watchlist-section.js` | 零依賴 |
| `apps-script/basic-exclusions-extractor.gs`（官網變動→逐項修改）、`watchlist-monitor.gs` 呼叫它的地方 | `node tools/test-basic-exclusions-changes.js` | 零依賴 |
| `apps-script/` 的「近期異動」資料層（`readChangelog`、`publishChangelog`、`appendToInbox_`） | `node tools/test-changelog.js` | 零依賴。⚠️ 2026-11-17 現況：29 項過、**11 項紅**——測試的假環境已補齊可以跑完，但這 11 項的預期還停在 2026-08-15「公開／封存／刪除」改版前的流程，尚未逐項判定是測試過時還是程式有問題；改這塊之前先處理 |

## 為什麼測試不讀線上 cards.data（2026-09-11 改）

**測試讀的是 `tools/regression/fixture.data`（凍結的資料副本），而且瀏覽器的時鐘被固定在
`fixture.json` 的 `frozenDate`。線上 `cards.data` 更新不會讓回歸變紅。**

改這件事的原因：基準存的是「答案」，而答案＝程式 × 資料 × 日期。線上 cards.data 一天更新
3–5 次，基準因此一天就過期——2026-09-10 那次實測 6 組紅燈，**0 組是程式問題**（4 組只是活動
條件文案改寫，2 組是兩張卡的國內加碼活動結束）。真正的程式回歸會被埋在這種噪音裡沒人看得出來。
凍結之後，紅燈＝程式行為真的變了。

⚠️ **只凍資料不凍時鐘沒有用**：`filterExpiredRates()` 與 `getRateStatus()` 都拿「今天」比對活動
期限，真實日期一天天往前走，凍結資料裡的活動照樣會到期、結果照樣漂移。所以兩個都要凍。

### 凍結資料的重拍時機

平常**不用**重拍。只有這三種情況：

1. **Apps Script 匯出格式改了**（新欄位、新的 cashbackModel 寫法）——要確認程式吃得下新格式
2. **新增了結構特殊的卡**，想讓它進入回歸覆蓋
3. **凍結資料裡的活動到期了**，那組檢查失去它守的機制（例如第 10 組的領券檔期到 2026/12/31）

```bash
node tools/regression/run-regression.js --update-fixture    # 重拍凍結資料（凍結日期設為當天）
node tools/regression/run-regression.js --update-baseline   # ⚠️ 接著一定要重拍基準
```

兩步都做完才 commit。只拍 fixture 不拍基準的話，下次比對會示警說兩者對不上。

### 想驗「線上資料有沒有把引擎弄壞」

那是**資料驗證**，不是程式回歸，用另一個模式：

```bash
node tools/regression/run-regression.js --live   # 用線上 cards.data 與真實日期跑，不比對基準
```

它只回報有沒有 console error／有沒有跑不完，不做逐字比對（線上資料天天變，逐字比對無意義）。

**基準快照**（沿革）：`20260910-140838`（2026-09-10 重拍；那一版起累積 6 組紅燈，全是資料漂移，
促成了 2026-09-11 改成凍結資料）。

**差異出現時怎麼判斷**：資料與時鐘都凍住了，所以**任何差異都是程式行為變了**——沒有「這是資料
漂移，重拍就好」這個選項。差異要嘛是你這次改動的預期結果（確認後 `--update-baseline`），
要嘛是回歸（去修）。逐條比對可以直接 diff 兩個 JSON：

```bash
python3 -c "
import json,difflib
r=json.load(open('tools/regression/last-run.json'))['checks']
b={c['id']:c for c in json.load(open('tools/regression/baseline.json'))['checks']}
for x in r:
    y=b.get(x['id'])
    if not y or json.dumps(x,sort_keys=True)==json.dumps(y,sort_keys=True): continue
    print('=== #%s %s ===' % (x['id'], x['query']))
    for l in difflib.unified_diff(json.dumps(y,ensure_ascii=False,indent=1,sort_keys=True).split(chr(10)),
                                  json.dumps(x,ensure_ascii=False,indent=1,sort_keys=True).split(chr(10)),
                                  lineterm='', n=0):
        if not l.startswith(('+++','---','@@')): print(l[:400])
"
```


## 搜尋行為前後比對（獨立一支，2026-10-17 新增）

`node tools/regression/search-compare.js`（加 `--ui` 連畫面一起比；`--base <ref>` 換基準版，預設 origin/main）。
**同一份線上資料**分別跑基準版程式與工作目錄的程式，比約 1,900 個搜尋詞（`search-terms.txt` 常用詞＋統一詞表所有詞＋資料裡所有活動商家名）與多關鍵詞快捷搜尋的：「✓ 匹配到」名單、進行中結果、即將開始、匹配項目文字；`--ui` 另外實際操作畫面比狀態列、每張結果卡全文、領券、停車、新戶活動。
跟 run-regression.js 互補：那支詞少但逐字比凍結基準；這支詞多、不存基準，專門回答「這次改動讓哪些搜尋變了」。
改搜尋／計算邏輯時必跑；「進行中結果變了／即將開始變了」不是 0 就要逐條確認，完整差異在 `search-compare-last.json`（不進版控）。

## 各組檢查的語義（腳本 CHECKS 陣列與此表同步維護）

金額統一 NT$30,000。「守的機制」欄是這組存在的理由——改腳本或換搜尋詞時不可以讓機制失去覆蓋。

| # | 搜尋詞 | 守的機制 |
|---|---|---|
| 1 | `日本` | waterfall 海外三層計算 ＋ levelSettings（DBS Eco 應出現） |
| 2 | `禾乃川` | DBS Eco 指定通路 ＋ hideInDisplay 不干擾搜尋 |
| 3 | `Apple Pay`（Sport 卡 5%） | stacking（rate+basic+domesticBonusRate）加總顯示 |
| 4 | `悠遊卡自動加值`（大戶卡） | `rate` 排除型模型：溢出算 0 不是 basic |
| 5 | `meta廣告` | rate=0 stacking 槽有被匯出＋overseasCashback 特例 |
| 6 | 快捷「所有停車」 | displayParkingBenefits 收到 searchKeywords 陣列 |
| 7 | `家樂福` | 一般回饋＋停車折抵同時出現（benefits 多筆同 ID） |
| 8 | `linepay` | Type B 分級卡（玉山 Uni Card）placeholder 解析非 0/NaN |
| 9 | `全聯福利中心` | CUBE 卡路徑 |
| 10 | `Hotels.com` | coupon 顯示＋領券溢出用 basicCashback（檔期至 2026/12/31，到期換活的） |
| 11 | 快捷「所有加油站」 | handleQuickSearch 多關鍵詞路徑 |
| 12 | `zzz測試`（不存在） | 無匹配 fallback（buildBasicCashbackResult）不噴錯 |
| 13 | `Youbike 2.0` | **只有領券型活動**：活動結果必須是 0 筆（不列基本回饋把券壓下去）＋領券 1 筆（玉山 Uni Card 的券，檔期至 2026/9/30，到期要換一張只存在於 couponCashbacks 的活商家） |

腳本另外全程收集 console error（pageerror + console.error），基準是 0 條。

**第 13 組刻意只驗「筆數」、不驗匹配狀態列的文字**：那一行的文案會被隨時調整（2026-09-11 一天內就改過兩次），把字放進基準等於每次改文案都紅一次——正是凍結資料要除掉的那種噪音。它守的是**邏輯**：「只有領券時不列基本回饋」與「領券算有結果」。這兩條壞掉時活動筆數會從 0 跳回 33，數字就抓得到。

就緒後另跑**訪客首屏斷言**（2026-07-21 加，非基準比對、失敗直接 exit 1）：
`#product-intro-section` 不得存在於 DOM（hero 已於 2026-07-20 移除）、`#merchant-input` top 必須在 0–600px。
守的機制：「HTML 與 JS 不同步」類事故（如 merge 拿錯檔案版本）——搜尋計算可能全綠但首屏已壞（PR #337 事故）。

## 刪除帳號與資料（獨立一支，2026-08-20 新增）

```bash
node tools/regression/delete-account-test.js   # 24 項，全過 → exit 0
```

`run-regression.js` 的 Firebase 替身固定回訪客（onAuthStateChanged → null），跑不到登入後的
路徑；刪除帳號是全站唯一會永久毀掉用戶資料的功能，所以另外一支自帶「已登入用戶」替身。
**改 `js/auth-user-data.js` 的「刪除帳號與全部資料」區塊後必跑。**
最重要的一組是「身分驗證失敗時一筆資料都不能刪」——刪除順序寫錯會留下沒有任何人刪得掉的
孤兒文件（Firestore 規則按 `<uid>_<cardId>` 授權，帳號一沒了就再也碰不到那些文件）。

## 我的配卡組合頁（獨立一支，2026-09-28 新增）

```bash
node tools/regression/mappings-page-test.js              # 約 116 項，全過 → exit 0
node tools/regression/mappings-page-test.js --shots DIR  # 另存各尺寸截圖到 DIR（人工目視用）
```

自帶「已登入用戶」替身，沿用凍結資料＋凍結時鐘。配對由頁面裡的 `calculateCardCashback()` 算出來（模擬釘選），
另外刻意造「過期但可延長」「回饋率已變」「卡片已無此商家」三筆。守的機制：入口與網址、回饋率／期限＝存的值、
顯示在切換鈕下方（不蓋整頁）、分類順序與顏色、等級／方案標籤、🔒 不寫級別、失效 `*`、更新期限、回饋已變確認更新、小抄標題上限、刪除全部失效、改名／重設存雲端、點卡圖開詳情、A–Z、拖曳存檔、
5 種尺寸（320／390／768／1024／1440）× 單雙欄 × 大小字的「無左右捲動、名稱不截斷、標籤換行、對齊」、存圖尺寸與全選上限、
桌布留白（不蓋時鐘與底部按鈕）、淺深色、返回與上一頁。**改 `js/mappings-page.js`、配卡相關 CSS、`spending-mappings.js` 的載存後必跑。**
Chromium 跑不到 iPhone Safari 的差異（拼音排序、分享面板、存到相簿），那部分靠實機人工驗。

## 卡片詳情頁（獨立一支，2026-10-06 新增）

```bash
node tools/regression/card-detail-test.js                   # 2 個日期 × 全部卡片，差異 → exit 1
node tools/regression/card-detail-test.js --update-baseline # 重拍基準（只在「改動前」版本跑！）
```

每張卡打開詳情頁，抓「一般回饋／指定通路回饋／即將開始／領券」四區每一張回饋卡，與 `card-detail-baseline.json` 比對。
**2026-11-17 起**（同方案一張卡，docs/project/ui-display.md 1n 節）：同方案卡（`.cd-rc`）抓**語意欄位**——標題、小標與徽章、上限、期間、註記、
每一列的回饋率／分級／子標／門檻／通路完整清單與總數／條件／登錄連結（收成幾個通路、有沒有「顯示全部」鈕取決於字型寬度，不能逐行比 innerText）；
非同方案卡（一般消費排除卡、停車、說明）仍是逐行畫面文字。另外跑一組 **390px 版面不變式**與造資料驗併卡規則（通路 ≤ 三行且非空、
同區沒有「標題＋上限＋期間」相同的兩張卡、卡與列由高到低、回饋率 24px/#111827），不比對基準檔。沿用 run-regression.js 的凍結資料、訪客替身、凍結時鐘（三者由該檔 `module.exports` 提供）。
**跑兩個日期**：fixture 的 frozenDate，加上 2026-08-25——凍結日期那天沒有 30 天內即將開始、也沒有 10 天內即將結束的活動，
不加第二個日期，「即將開始」區與兩種徽章完全測不到。抓文字／語意欄位不抓 HTML，所以標記重構只要畫面內容與順序不變就是綠燈。
**改 `renderRateCard()`、`js/results-display.js` 的「回饋卡共用片段」、或詳情頁任何一條回饋 render 路徑（含 CUBE）後必跑。**
重拍 fixture 之後，這份基準也要跟著重拍。

## 詳情頁個人設定與新戶活動票券（獨立一支，2026-11-17 新增）

```bash
node tools/regression/card-settings-promo-test.js   # 有 ❌ → exit 1
```

訪客／已登入（自帶 Firebase 替身，可讓 setDoc 失敗）兩種情況下的儲存狀態列、筆記自動儲存、額度格式、開關可用鍵盤操作、鐵則 1（存的級別找不到不寫回），以及所有新戶活動的欄位都出現在詳情頁票券裡。沿用 run-regression.js 的凍結資料與時鐘。
**改個人設定的欄位或儲存接線（js/card-detail.js「儲存狀態列」、js/spending-mappings.js 額度／免年費、js/levels-payments.js 各 save 函數）或詳情頁新戶活動（renderCardDetailPromoTickets）後必跑。**
⚠️ `run-regression.js` 不比對搜尋結果的新戶活動卡；改 `createCardholderPromoElement` 時要另外比對前後輸出（第三輪的做法：載入舊版函數，對所有活動 × 多個凍結日期比 outerHTML）。

## 「我的信用卡」單卡面板（獨立一支，2026-11-22 新增）

```bash
node tools/regression/owned-cards-panel-test.js   # 56 項，有 ❌ → exit 1
```

點卡片 → 同一個視窗直接編輯：唯一一份 `#card-personal-section` 搬進面板／搬回詳情頁、詳情頁不被彈出、樣式兩邊一致、結帳日／繳款截止日的欄位對應（`statementDate`＝結帳日、`billingDate`＝繳款日）與存取、雲端失敗紅字、鐵則 1（開面板不寫級別、改了才存一次）、筆記離開面板即存、桌機寬度；三個選卡 modal（2026-11-26 改版）：標題列的「儲存」有改動才可按、標題列固定、單欄清單列整列可點、沒有詳情鈕、已勾選排前面、「已選 N」、「外籍人士可辦」篩選（分類標籤 2026-12-13 撤掉）、× 不存、390px 版面（高 90%、第一個畫面 ≥8 張），與管理視窗同寬。Firebase 替身借 `card-settings-promo-test.js` 的 `stub`（該檔 `module.exports`，require 時不跑測試）。
**改 `js/cards-modals.js` 的單卡面板（`openOwnedCardPanel`／`ownedPanelExit`）、選卡 modal（`_renderCardSelectionModal`／`updateSelectionDirtyState`、`openManagePaymentsModal`）、`renderCardPersonalSettings`／`cdMountPersonalSection`、或結帳日存取後必跑**；改個人設定欄位時跟 `card-settings-promo-test.js` 一起跑。

## 一般消費排除項目（獨立一支，2026-09-30 新增）

```bash
node tools/regression/basic-exclusions-test.js   # 16 項，全過 → exit 0
```

凍結的 `fixture.data` 拍攝時還沒有 `basicExclusions` 欄，所以 run-regression.js 完全碰不到這條路徑（也應該如此：沒填名單時行為必須逐字不變）。
這支載入同一份凍結資料＋凍結時鐘，在頁面裡對 `cardsData.cards` 臨時塞名單，驗：沒名單不變、全部排除（無結果卡＋說明＋不出空結果框）、
部分排除（其餘照常＋補一行）、包含規則、反方向不算、單字忽略、有活動的卡不受影響。
**改基本回饋 fallback、`expandSearchTerms`、`calculateCashback` 的狀態列分支時必跑。**規則正本見 `docs/project/cashback-engine.md` 第 10 節。

## 人工備援流程（只在腳本壞掉時用）

```bash
python3 -m http.server 8000   # 開 http://localhost:8000/index.html?start&debug=1
```
逐組輸入上表搜尋詞＋NT$30,000，記錄前三名結果卡的「卡名／回饋率／回饋金額」與改動前比對；
另檢查：console 無紅字、任一分級卡詳情頁級別可切換且無 NaN。
（注意：無 `?start` 參數時全新瀏覽器會被轉址到 landing.html。）

## 教訓記錄

（格式：`- [YYYY-MM-DD] 症狀 → 根因 → 新規則`）
- [2026-11-19] 合併 main 後 card-detail-test 穩定紅 2 張卡，都是「Firebase 載入逾時」→ main 在 run-regression.js 的替身補了 setUserProperties，這支測試自己又用 replace 補一次，重複 export 讓模組語法錯誤 → 測試替身只在 run-regression.js 一處補，各支測試直接用它，不要各自 replace 加 export
- [2026-09-11] 基準每 1–2 天就要重拍一次，而每次紅燈幾乎都不是程式問題（9/10 那次 6 組紅燈，0 組是回歸）→ 基準存的是「答案」，答案＝程式 × 資料 × 日期；線上 cards.data 一天更新 3–5 次，基準的壽命因此只有一天，真正的程式回歸被埋在資料噪音裡 → **測試改讀凍結的 `tools/regression/fixture.data`、並把瀏覽器時鐘固定在 `fixture.json` 的 `frozenDate`**。只凍資料不凍時鐘沒有用（`filterExpiredRates()`／`getRateStatus()` 拿「今天」比期限，活動照樣會到期）。凍結後任何差異都代表程式行為變了，不再有「資料漂移、重拍就好」這個選項；要驗線上資料改用 `--live`（那是資料驗證，不做逐字比對）
- [2026-07-12] 快捷搜尋自動計算在測試中不觸發 → handleQuickSearch 檢查 calculateBtn.disabled 的時機早於 validateInputs()（script.js:1181 vs 1193 的時序）→ 自動化腳本比照真實用戶：點快捷按鈕後自己按計算鈕；此時序若要修屬 UX 行為變更，先問用戶
- [2026-09-08] 基準停在 20260902-155444 沒重拍，資料一路更新到 20260908-165106，12 組長期紅 2→4→5 組 → 每次改動都要靠「stash 後再跑一次比對」才知道差異是不是新的，等於這套機制暫時失效 → **基準過期就當天重拍**，不要累積；重拍前一定逐條看差異報告（本次 6 條差異全部只動到 `matched` 文字欄，回饋率／回饋金額／回饋消費上限／筆數／排序／threshold／parking／coupons 全部逐字相同，才敢重拍）
- [2026-07-12] 領券檢查用了已到期商家（台灣永生 2026/6/30 止）導致 0 券 → 檢查詞要挑檔期最長的活動並在表格註明到期日 → 到期時換商家並重拍基準
- [2026-11-16] `card-detail-test.js` 同一份程式連跑 7 次有 3 次紅，每次都是 `2026-08-25｜tbb-chaotian` 的 `[consoleErrors]`：基準有一條 `Failed to load resource: net::ERR_FAILED`、現在是空的 → 基準拍攝時剛好有一個外部資源載入失敗被記進去，這條錯誤看網路狀況時有時無，和程式無關 → 這支測試紅的時候先看差異是不是只有這一條「基準有、現在沒有」的網路錯誤；是的話重跑即可，**不要為它 --update-baseline**（重拍只會把當下的網路狀況再烤進去）。根治要讓測試忽略資源載入類的 console error，還沒做。另：收尾指令不要寫成 `node 測試 | tail -1 && git commit`——管線的結束碼是 tail 的，測試紅了照樣會 commit（這次就是這樣推上去的）
- [2026-11-17] 詳情頁改「同方案一張卡」（標題句型、分組合併、排序、註記移位、特列項目搬到一般回饋區）是**有意改變輸出**，`card-detail-test.js` 必紅 → 這次不是「改動前版本重拍」的情況：重拍基準之前寫腳本把新舊基準各自拆成「回饋率＋上限＋期間＋通路＋條件（＋登錄連結有無／門檻／徽章）」的集合，要求兩邊相等（舊基準的通路文字是截斷的，比「新清單以舊的前 N 個開頭、總數相同」），並逐類統計預期差異，確認沒有任何數值改變才重拍。重拍後基準的格式也變了（同方案卡存語意欄位），之後的差異對照舊基準要先轉換格式。凡是「有意改輸出」的改動，commit 說明裡要逐類列出差異與筆數

- [2026-11-17] `card-detail-test.js` 單獨跑偶發紅燈，`console.error: ⏱️ Firebase 載入逾時（4000ms）` 掉進某張卡的取樣視窗 → Firebase 替身缺 `setUserProperties`（index.html 起 import 它），整支 analytics 模組載入失敗、4 秒後吐逾時錯誤，測試一超過 4 秒就落進視窗 → 替身缺符號時**症狀是計時型噪音**，先看頁面載入時有沒有 "does not provide an export named" 的 pageerror；補法見上面 2026-11-19 那條（只在 run-regression.js 一處補）
