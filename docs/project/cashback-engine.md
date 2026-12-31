# 回饋計算與搜尋引擎（js/ 核心邏輯）

> 改「搜尋、回饋計算、匹配邏輯」前必讀。舊的 `script.js:行號` 引用已隨 2026-07-20 拆分全部換成模組檔與函式名，文中若還有行號都只是快照——
> **一律先 Grep 關鍵字定位**（`js/` 各模組檔頂部有區塊目錄；計算在 `js/cashback-engine.js`，匹配在 `js/search-match.js`）。

## 1. Placeholder 解析系統

**支援的 Placeholder**（支援任意欄位）：
- `{rate}` / `{specialRate}` / `{cap}`：從 `levelSettings[selectedLevel]` 對應欄位解析
- 任意欄位也支援：`{rate_1}`, `{cap_1}`, `{overseasBonusRate}` 等

**解析函數**（共用 `extractPlaceholderField()` 抽取 `{欄位名}`；檔內搜尋 "Placeholder 解析"）：
- `parseCashbackRate(rate, card, levelSettings)`：解析 rate（**同步函數**；呼叫端殘留的 `await` 不影響正確性）
- `parseCashbackRateSync(rate, levelData)`：精簡版，用於排序（不需 card 物件、不顯示警告）
- `parseCashbackCap(cap, card, levelSettings)`：解析 cap（無效值回 null = 無上限）

**鐵則**：
- 必須傳正確的 `levelSettings`，否則 placeholder 解析為 0：
  ```javascript
  // ❌ 會導致 {rate} 解析為 0
  parseCashbackRate(rate, card, null)
  // ✅ 正確
  parseCashbackRate(rate, card, levelSettings)
  ```
- Placeholder 只適用於 `hasLevels=true` 的卡片；欄位名必須存在於 levelSettings
- 新增 placeholder 時：`parseCashbackRate` / `parseCashbackCap` / 同步版三處都要改，Apps Script 也要對應修改

## 2. 卡片分級系統（hasLevels）

只有一種形狀：**hasLevels + cashbackRates**（玉山 Uni Card、國泰 CUBE、永豐大戶、凱基誠品）
- 所有通路都在 `cashbackRates`；槽內用 `{rate}`/`{cap}`/`{specialRate}` 等 placeholder 取 `levelSettings` 當前級別的值
- 每個 rate 可有自己的 items 和 conditions；`category` 欄位標記條件所屬類別

> **已移除的形狀（2026-11-17）**：以前還有「hasLevels + `specialItems`」（卡片層級的通路名單，級別只給一個 rate；
> CUBE 另有 `generalItems`）。匯出端早就不產生這兩個欄位，所有卡都改用上面的形狀，前端對應的計算、索引、
> 詳情頁分支一併刪除。Sheets 若要再表達「整張卡一份通路名單」，做法是加一個 cashbackRates 槽，不是恢復這個欄位。

**鐵則——空陣列不是 falsy**（CLAUDE.md 鐵則 4）：判斷陣列欄位有沒有內容要連長度一起看。
```javascript
// ❌ 錯誤：[] 是 truthy，空名單會被當成「有」
if (card.basicExclusions)
// ✅ 正確
if (card.basicExclusions && card.basicExclusions.length > 0)
```

**級別專屬槽位 `onlySlots` / `keepSlots`**（2026-10-07，國泰 CUBE「固定回饋」方案）：levelSettings 的某級別可寫
`"onlySlots": [17, 18], "keepSlots": [14]`——選這個級別時只有 onlySlots＋keepSlots 的槽適用（其他槽在搜尋、
即將開始、詳情頁全部不出現）；onlySlots 的槽被「認領」，其他沒寫 onlySlots 的級別就不適用它們；keepSlots
是共用槽、不被認領。沒被任何級別認領的槽自動歸一般級別（新增槽不用標記）。判斷集中在
`isRateGroupInLevel()`（js/cashback-engine.js），新增任何「逐槽列出活動」的路徑都要走它，否則會出現
「詳情頁有、搜尋沒有」。槽號用 `.slot`（Sheet 真實槽號）。

## 3. 搜尋計算流程（`calculateCardCashback`，`js/cashback-engine.js`）

單一路徑（2026-11-17 起；以前「有 specialItems 的分級卡」另有一條分支，已隨該資料形狀移除）：
1. **分級卡（hasLevels）**：先用 `resolveCardLevel()` 取 levelData → 查 cashbackRates 並把 levelData 傳給解析函數
2. **一般卡（hasLevels=false）**：直接查 cashbackRates，levelData 為 null（不用 placeholder）

## 3b. 搜尋三步：找、算、顯示（2026-10-17 架構調整）

首頁搜尋、快捷搜尋、商家頁生成器都走同一條路，**三步各自獨立、後一步只吃前一步的輸出**：

1. **找**（`findSearchHits`，`js/search-match.js`）：一次找出**完整**命中清單（商家名＋匹配品質）。去重只合併「小寫後完全相同」的名字；**不可**用統一詞／別名把不同名字併成一個，也**不可**合併只差空格的名字（下一步用名字查索引，索引是小寫全等，少一個名字＝寫那個名字的卡算不到）。快捷搜尋（多關鍵詞）＝每個關鍵詞各找一次再合併
2. **算**（`calculateHitResults`，`js/cashback-engine.js`）：**逐個名字**對每張卡 `calculateCardCashback`，再 `mergeResultsByActivity`；進行中與即將開始一起算。不能把所有名字丟進同一次計算——`calculateCardCashback` 的介面是一次一個名字（當初的理由是分級卡 specialItems／generalItems 的優先順序要逐名字成立；那個資料形狀已於 2026-11-17 移除，逐名字計算維持不變）
3. **顯示**（`showMatchedItem` 等）：只負責把命中清單排成文字，怎麼縮短都不影響計算

- 以前「找」會把互為別名的名字併成一個（為了「✓ 匹配到」好看），「算」卻拿這份刪減過的名單重搜，被併掉的名字要靠別名剛好連得回去——2026-10-17 改掉。當時用線上資料 1,882 個詞比對：結果零差異，只有 10 個詞的「✓ 匹配到」／匹配項目多列出原本被藏起來的名字
- `getAllSearchVariants`（計算用）現在只是 `expandSearchTerms`（搜尋用）的小寫包裝，展開規則只有一份
- 商家頁生成器 `tools/lib/merchant-cards.js` 直接呼叫 `findSearchHits`／`calculateHitResults`，不要再在那邊抄一份流程
- 還沒併進這三步的路徑（各自直接拿詞去算，第二階段再處理）：行動支付詳情／比較（`levels-payments.js`）、配卡組合頁重算（`mappings-page.js`）；停車、付款方式、導購連結用另一套嚴格比對（`merchantMatchesStrict`）
- **改搜尋／計算邏輯前後一律跑 `node tools/regression/search-compare.js`**（加 `--ui` 連畫面一起比），看「進行中結果變了／即將開始變了」是不是 0，其餘差異逐條確認（見 docs/ops/regression.md）

## 4. findMatchingItem 搜尋範圍（`js/search-match.js`）

搜尋涵蓋：cashbackRates items、couponCashbacks merchant（逗號分隔逐一比對）、benefits merchants（停車折抵，由 displayParkingBenefits 獨立處理）。

**誤傷防範**：
- **短英數詞只認字首**（2026-10-17，`shortTermStartsWord`）：3 個字以內的純英數搜尋詞（ana、jal、gu、net）在「item 包含搜尋詞」方向要出現在字首（前面是開頭或非英文字母），搜「ana」不再誤中 jeANAsis、hANA pay；中文、數字、符號前面都算字首。4 字以上照舊任意位置（eats → UberEats）。下拉選單用同一條規則
- **2026-10-15 起 `fuzzySearchMap` 在程式裡是空的**，內容全部來自 Google Sheets「統一詞」工作表（其他寫法＋搜尋別名 → `termAliases` → `mergeDataTermAliases`）；新增別名改工作表，不要寫回程式。回歸的凍結資料 `fixture.data` 已補上同一份 termAliases
- **搜尋詞展開 `expandSearchTerms`（2026-10-30）**：①臺／台視為同一個字（原詞的全台、全臺版本都當起點）；②**同一列互相帶出**——統一詞表一列（統一詞＋其他寫法＋搜尋別名）搜任何一個都找整列（以前別名只帶出統一詞，帶不出同列其他別名）。別名寫太廣會擴散到整列（「泰航」→國泰航空、「長榮」→台糖長榮酒店），處理方式是改窄統一詞表的別名或在 SearchExclusions 排除（excludedItems 要寫資料裡的**完整名稱**），不要在程式裡特判
- 搜尋詞會經 `fuzzySearchMap` 雙向展開（含反向：所有映射到同值的 key）。**展開出的短英文別名可能子字串誤中無關 item**（例：「新加坡航空」→ 別名 `sia` → 誤中 a"sia"yo）。英文字界保護（Grep "word boundary"）只做在 `term.includes(item)` 方向，`item.includes(term)` 方向刻意不做——因為用戶手打部分字串（如 `eats`）要能命中連寫 item（如 `UberEats`）
- 個案誤傷用 `searchExclusionMap` 修（搜尋詞→排除 item 小寫全等清單）；規則可從 SearchExclusions 工作表維護（→ `docs/project/data-pipeline.md` 第 2 節第 12 項）

## 5. hideInDisplay 與 rate=0 語義

- `hideInDisplay`：標記不在詳情頁顯示的 cashbackRate（Sheet 一般編號槽位加 `hideInDisplay_N=TRUE`；舊 `_hide`/`_hide_1` 專用欄位已於 2026-07-11 併入一般槽位並刪除），主要用於國外消費／一般國內消費（避免與詳情頁其他區塊重複）。**仍然可被搜尋，計算邏輯與一般活動完全相同**
- **rate=0 是明確語義：「此活動沒有指定通路加碼成分」**。stacking 模型允許 rate=0（只算基準＋加碼成分，`if (rate > 0 || shouldUseStackedCalculation)`）；rate=0 配空 model 或 `rate`/waterfall 沒有意義（會算出 0）
- **隱藏活動標準配方**（大戶卡為例，值自動跟用戶選的級別；N 為該活動所在槽位）：
  - 一般國內消費：`rate_N=0`、`cashbackModel_N=basic+domesticBonusRate`、cap 留空、`hideInDisplay_N=TRUE`
  - 國外：`rate_N=0`、`cashbackModel_N=overseasCashback+overseasBonusRate`、cap 留空、`hideInDisplay_N=TRUE`（stacking 基準層由 `resolveBaseRate` 決定，海外模型自動用 overseasCashback；卡片沒有 overseasBonusRate 也適用——成分為 0 的層自動跳過，總率＝overseasCashback）
  - 期間限定的特別總率（如兆豐 BT21 舊 4%）不適用 0+model：維持數字總率、model 留空（走簡單路徑）
- ⚠️ Apps Script 匯出端的 rate=0 陷阱見 `docs/project/data-pipeline.md`「匯出 guard 鐵則」

## 6. cashbackModel 計算模型（資料驅動，2026-07-01 起）

資料位置：Cards Data 工作表 `cashbackModel_N` 欄位（對齊 rate_N/items_N/cap_N，N=1-17，只加用到的槽位）。
**分隔符號本身決定引擎**，每個 rate_N 槽位獨立、互不影響：

| 分隔符號 | 引擎 | `rate_N` 慣例 |
|---|---|---|
| `+`（如 `basic+domesticBonusRate`） | **stacking（疊加）**：各成分同時作用於全額，各有獨立上限 | 只填指定通路本身的加碼率（**不含 basic**） |
| `>`（如 `rate>basic>domesticBonusRate`） | **waterfall（瀑布）**：cap 用完，溢出才進下一成分 | 第一成分是**已含 basic 的總率** |
| `rate`（單一字串） | 通路**完全排除**在一般消費外：cap 內用 rate_N，**溢出算 0**（不是套 basic！）例：大戶卡「悠遊卡自動加值」 | 已含 basic 的總率 |
| （空白） | 舊預設：卡有加碼欄位 → 隱性 `rate>basic>domesticBonusRate`（只支援國內）；卡無加碼欄位 → 簡單路徑：cap 內 rate_N、溢出算 basicCashback | 已含 basic 的總率 |

**國內／海外一律由字串裡有沒有海外 token 決定**（`+`、`>` 通用），不看搜尋詞、不看 item 名稱、
不自動偵測（原本 3 處國家關鍵字清單已於 2026-07-01 移除）。海外 token 有兩個，**任一出現即算海外**
（決定基準率取 `overseasCashback` 還是 `basicCashback`、加碼取 overseas 還是 domestic 欄位）：
`overseasBonusRate`（海外**加碼**）與 `overseasCashback`（海外**基準**）。所以 `rate+overseasCashback`
（只列海外基準、沒列海外加碼）也算海外，基準取 `overseasCashback`——**2026-07-21 修正**：先前海外偵測
只認 `overseasBonusRate`，漏了 `overseasCashback`，導致這類 model 的基準錯退回 `basicCashback`
（幣倍卡 slot2 曾顯示 5% 而非 6%，見教訓記錄）。
有 `overseasBonusRate` 欄位的卡（ctbc-uniopen、ctbc-linepay-card、dbs-eco、firstbank-ileo、tbb-artfun、大戶卡）
的「國外」item 要走海外加碼**必須明確填** model（如 `rate>basic>overseasBonusRate`），留空一律當國內算。

**⚠️ 舊別名已失效，但 `rate+basic` 是合法寫法**：2026-07-05 命名規則重設計前，`rate+basic` 曾是 `rate`（排除型）的別名；現在含 `+` 一律當 stacking 解析（rate_N 與 basic 各自作用於全額，rate_N 不含 basic）。**這是合法且使用中的寫法**（2026-07-13 資料擁有者確認，全表約 37 槽），不要「清理」它。只有「2026-07-05 前以排除型意圖填寫」的舊資料才需要改成純 `rate`；判定意圖是資料擁有者的事，不是 session 可自行推斷的。

**⚠️ 填 `rate` 前必先確認**該通路真的被卡片排除在一般消費外；若只是「沒有加碼」但仍算一般消費，應留空。

**計算函數**：
- `calculateStackedCashback()`（stacking）：各成分同時作用於全額、各自上限。顯示回饋率 = rate_N＋基本＋加碼 自動加總（如 3%+1%+1%=5%）。範例 Sport 卡 Apple Pay 消費 6,000：`1%×6,000 + 1%×min(6,000,5,000) + 3%×min(6,000,10,000) = 290`，顯示 5%
  - **「寫什麼才加什麼」gate（Fix B，2026-07-16 起）**：stacking 的**基本層與加碼層都只在 `cashbackModel` 字串明確列出對應成分時才加**，不再無條件加卡片級 `basicCashback`/`domesticBonusRate`/`overseasBonusRate`：
    - 加碼層（Layer 2）：`applyBonus = model.includes('domesticBonusRate') || model.includes('overseasBonusRate')`。例：`rate+basic` 不加卡片級加碼；`basic+domesticBonusRate` 才加。
    - 基本層（Layer 1）：`applyBase = model.includes('basic') || model.includes('overseasCashback')`（海外 model 用 `basic` 寬鬆指代 overseasCashback base，故兩者任一即算有列基準）。例：`rate+basic` 加基本；`rate+domesticBonusRate`（沒寫 basic）**不加**基本。
      - **注意 `applyBase`（要不要加基準）與 `isOverseas`（基準取哪個值）是兩個 flag，兩者都必須認 `overseasCashback`**——否則 `rate+overseasCashback` 會「加了基準層、卻用國內基準值」，少算海外基準（2026-07-21 修正的 bug 就是 `isOverseas` 漏認 `overseasCashback`，見上方 token 說明與教訓記錄）。
    - 注意「單獨 `rate`」與「留空」不走 stacking、不受此 gate：單獨 `rate`＝排除型（cap 內 rate、溢出 0，不加 basic）；留空＝簡單路徑（cap 內 rate、溢出 basic）。
  - 三處實作必須一致（否則顯示與計算對不上）：`calculateStackedCashback()` 的 `applyBonus`/`applyBase` 參數（Layer 1/2 各自 `if (applyX && rate > 0)`，且 `totalRate` 顯示率同步 gate）、`getDisplayRate()`、`rateCompositionButtonHtml()` 都各自算這些 flag（含 `isOverseas`——三處的 `isOverseas = includes('overseasBonusRate') || includes('overseasCashback')` 也必須同步）。呼叫端（`calculateCardCashback()` 內）算 `stackedApplyBonus`/`stackedApplyBase`／`isOverseasModel` 傳入。跨槽引用 `rate_N` 的獨立層（extraLayers）不受此 gate 影響，一律照加（見下方「跨槽引用」節）。
  - 背景：舊版無條件加卡片級加碼，與「model 字串列出所有適用成分」的文法矛盾；ctbc-uniopen 改採明確槽＋跨槽引用後第一次觸發（slot1 `rate+basic` 被誤加 dbr）。詳見 `docs/project/cross-slot-ref-and-minspend-spec.md` 功能三。
  - **⚠️ 別再引用「線上 0 張卡受影響」這個數字**（2026-08-16 更正）：那是用舊 `cards.data`（20260713）掃出來的，當時 main 已到 20260716。**實際影響 9 槽**——uniopen 5 槽＋dbs-eco 4 槽（eco 品牌 12.5→10%、海外 7.5→5%，對照官網＝修正舊引擎灌水，已由資料擁有者確認）。改 stacking gate 這類邏輯**不是零風險改動**，影響範圍要用當下最新 `cards.data` 重掃。
- `calculateLayeredCashback()`（waterfall，`js/cashback-engine.js`）：Layer1 指定通路(cap 內) → Layer2 基本(溢出) → Layer3 加碼(溢出，加碼 cap 內)。範例 DBS Eco 精選卡友消費 NT$30,000 到日本：基本 1.2%=360＋海外加碼 1.8%=540（上限 50000）＋指定國家 3.8%×21053=800 → 總計 1,700。**waterfall 不受 Fix B 影響**——加碼一律計算，未加 gate（waterfall 的加碼本來就是 model 字串裡固定的第三段，不會有「無條件加」的歧義）
- 簡單路徑（無加碼卡的空白預設）：cap 內 rate_N、溢出 basicCashback
- 選擇邏輯（`calculateCardCashback()` 內 `const cashbackModel = matchedRateGroup ? matchedRateGroup.cashbackModel : null`）：`'rate'` → 溢出 0；含 `+` → stacking；含 `>` → waterfall；空白 → 舊預設

**共用邏輯**（2026-07-06 整併完成，改動時不要再複製一份）：
- `getOverflowRate(card)`：簡單路徑與 findUpcomingActivity 共用的溢出率＝`basicCashback`（2026-07-12 移除 `meta廣告/google廣告 → overseasCashback` 寫死特例：全部廣告槽位已改用明確 cashbackModel、走 stacking，不再進簡單路徑；海外與否一律由 cashbackModel 決定）
- `resolveBaseRate(card, isOverseas)` / `resolveBonusComponent(...)`：waterfall/stacking 共用
- 領券活動的溢出直接用 `basicCashback`（與 getOverflowRate 現值等價；不共用只是避免依賴，程式內有註解）
- 無匹配 fallback：`buildBasicCashbackResult(card, amount)`（**只算 `basicCashback`，不加 `domesticBonusRate`**——2026-10-13 站長決定；國內加碼只在 cashbackModel 明確列出的槽才算）；搜尋結果合併：`mergeResultsByActivity(resultList)`

**計算明細（回饋率按鈕，2026-11-22 起不再是計算機圖示，見 ui-display.md 1q）**：有算出金額就至少 1 層明細（`result.calculationLayers.length > 0`），回饋率永遠是可點的按鈕。明細是卡片內部抽屜（append 進 `.card-result`/`.coupon-item`），`openBreakdownBtn` 追蹤開啟狀態，`showCalcBreakdown()`（約 script.js:5249）讀 `dataset.calcLayers` 渲染。stacking/waterfall/簡單路徑都會產生 layers。

**加碼期間**（2026-11-23）：卡片層的 `domesticBonusPeriod`／`overseasBonusPeriod`（`YYYY/M/D~YYYY/M/D`）由 `applyBonusPeriods()`（`js/core-utils.js`，在 `filterExpiredRates` 裡跑，和活動過期同一個時機）處理：未開始或已過期 → 卡片層與**每個級別**的 `domesticBonusRate`／`overseasBonusRate` 一律歸零，下游（計算三種模型、`getDisplayRate`、回饋組成、詳情頁加碼卡）全部自然看到 0；期間內的記在 `card.bonusPeriods[kind]` 給詳情頁顯示「活動期間」與「即將結束」；歸零的記在 `card.endedBonuses[kind]`（搜尋結果「一般消費回饋率」卡據此不再顯示加碼條件）。沒填期間＝長期有效。**新增任何讀加碼率的地方不必自己判斷期間**；但要讀加碼的「條件」「上限」等非率欄位時，要看 `endedBonuses`。

**分層計算的觸發**（`calculateCardCashback()` 內）：卡片有 `levelSettings` 且含 `overseasBonusRate` 或 `domesticBonusRate`。

**跨槽引用 `rate_N`**（2026-07-16 起，設計決策見 `docs/project/cross-slot-ref-and-minspend-spec.md`）：
- 只在 stacking（`+`）分支有效，寫成裸 `rate_N`（無大括號），如 `rate+rate_5+rate_1+basic`。N＝同卡 `card.cashbackRates` 陣列的 1-based 槽位編號。
- 解析為讀 `card.cashbackRates[N-1]` 的原始 rate/cap，當成獨立一層加進 stacking（自己吃自己的 cap，作用於全額）——**非遞迴**，不會執行被引用槽自己的 cashbackModel，所以不會循環引用、不會重複算 basic。
- 與 `{rate_1}`（大括號、在 rate/cap **值欄位**、hasLevels 卡讀 levelSettings）是完全不同的兩套語法，不衝突。
- `waterfall`（`>`）與裸 `rate` 分支不支援，偵測到會 `console.error` 並忽略該 token（不會靜默算錯）。
- 實作：`resolveCrossSlotLayers()`、`warnIfCrossSlotRefMisused()`（`js/cashback-engine.js`）；`calculateStackedCashback()` 多一個 `extraLayers` 參數；`getDisplayRate()`/`rateCompositionButtonHtml()` 已納入加總，排序與詳情頁顯示因此跟計算一致。
- **定位方式（2026-07-16 更正）**：`rate_N` 用 Sheet 真實槽號 `.slot` 定位（`findRateGroupBySlot()`），不是陣列位置——中間跳號（如 slot 1,3,5）時陣列位置會漂移，slot 號不會。相容：若這張卡的 `cashbackRates` 都沒有 `.slot` 欄（舊 `cards.data` 尚未重匯出），退回舊的陣列位置 `[N-1]` 邏輯。匯出端見 `apps-script/cards-export.gs` 的 `rateObj.slot = j`。
- 安全網：`tools/check-cross-slot-refs.js`（`tools/preflight.sh` 會跑）掃 `cards.data` 抓引用不存在槽的 `rate_N`，擋 commit；同樣優先用 `.slot` 驗證存在，無 `.slot` 欄退回陣列長度。

**滿額/未滿門檻 `minSpend` / `maxSpend`**（同上，spec 功能二；2026-07-16 更正＋擴充）：
- `rateGroup.minSpend`：單筆消費 `< minSpend` 時該槽不符資格。`rateGroup.maxSpend`：單筆消費 `>= maxSpend` 時該槽不符資格（邊界值歸 minSpend 那槽）。
- **語義更正（2026-07-16）**：不符資格＝該槽純粹不匹配、不貢獻此活動回饋，**也不退回 `buildBasicCashbackResult`**。舊版「退回 basic」邏輯已移除——理由：用戶會用「另一個槽（填 `maxSpend`）」負責未滿門檻的回饋，退回 basic 會跟那槽打架、產生重複結果。若整張卡因此無任何槽命中，走卡片既有的 no-match 行為（不特別處理）。
- 互斥用法：高回饋槽填 `minSpend`（只在 ≥門檻匹配）、替代槽填 `maxSpend`（只在 <門檻匹配），同商家兩槽二選一命中，邊界值只有 minSpend 那槽命中。
- 實作在 `calculateCardCashback()` 命中槽後、計算前判斷（`amount < rateGroup.minSpend` 或 `amount >= rateGroup.maxSpend` → 跳過此槽，純 `continue`，不設任何 fallback 旗標）。
- 顯示：詳情頁（`renderCashbackRatesIndividually` 等）與搜尋結果卡片（`createCardResultElement`）都會標註「單筆滿 NT$X 起」/「單筆未滿 NT$X」。
- **未達 `minSpend` 的活動另外算一份給「未達門檻」區**（2026-11-14，`calculateUnmetSpendResults()`，`calculateHitResults()` 回傳多一個 `unmet`）：
  `calculateCardCashback()` 的門檻判斷**沒動**（未滿照樣跳過，進行中結果與排名不變）；另外對「這張卡比輸入金額高的每個 `minSpend`」各算一次、金額就用門檻本身，
  只留 `matchedRateGroup.minSpend === 門檻` 的結果。所以那一區的回饋率／上限／計算明細都是引擎算的真結果。同門檻內照 `mergeResultsByActivity` 合併（合併鍵不含門檻，不同門檻分開併）。
  `options.upcoming === false`（商家頁生成器）時不算。`attachSpendUpgrades()` 再把「門檻接得上」的（進行中槽 `maxSpend` === 未達槽 `minSpend`、同商家，級距一路接下去）
  改掛到進行中的結果卡上當提示。顯示規則見 `docs/project/ui-display.md` 第 1k 節

## 6b. 單筆／累計查詢模式、fixed 滿額回饋、basicUnit（2026-12-31）

規格正本：Claude Doc「PMC 單筆／累計金額查詢與滿額回饋格式規格」（站長 2026-12-31 定案 B 案）。

**資料寫法**（不加新分頁、不加新槽欄，照 rate_N 寫，只在 `cashbackModel_N` 多兩個字，用 `+` 接；站長 2026-12-31 定案只用這兩個字，每月／每季等期間寫在條件備註給人看，程式不管）：
- `cumulative`：這一槽的 `minSpend` 是**累計門檻**，門檻行寫「✔ 累計滿 NT$X」。本身不改計算。原本空白的槽只寫 `cumulative`。
- `fixed`：滿額送固定金額或點數。`rate_N`＝每次送多少（元／點），`minSpend_N`＝門檻也是「每滿」的單位，`cap_N`＝最多算到多少消費（空白＝無上限）。**一定要配 cumulative**（`fixed+cumulative`），要加基本回饋寫 `fixed+basic+cumulative`。級距用既有的 minSpend／maxSpend 互斥寫法拆兩槽。
- 曾經規劃過 `monthly`／`quarterly`／`campaign` 三種期間寫法，2026-12-31 站長認為太複雜易錯而改成單一 `cumulative`；寫舊字會被匯出 QA 擋下。
- 卡片層 `basicUnit`：基本回饋「每滿 N 元才算、零頭不算」（HAPPY GO 每 100 元 1 點填 100）。basicCashback 照填 %。

**載入時拆字串**（`normalizeAccumulationModel()`，`js/core-utils.js`，在 `filterExpiredRates` 裡跑）：把 `cumulative` 與 `fixed` 拿掉，剩下的放回 `cashbackModel`，資訊記在 `rateGroup.accumulation`（固定是 `'cumulative'`）、`rateGroup.isFixed`，原字串在 `rateGroup.cashbackModelRaw`。所以**下游讀 `cashbackModel` 的地方一律不用認新 token**（stacking／waterfall／排除型、getDisplayRate、回饋組成都照舊）。沒有新寫法的槽一個字都不動。

**fixed 計算**（`calculateCardCashback()` 的 fixed 分支＋`computeFixedReward()`）：A < minSpend 不匹配（進未達門檻區）；A ≥ minSpend → `floor(min(A, cap) ÷ minSpend) × rate_N`。剩下的成分（`basic` 等）照 stacking 的「寫什麼才加什麼」加在全額上（designated 層＝0）。搜尋結果回饋率＝回饋金額 ÷ A；沒有金額的地方（詳情頁排序、推薦活動、promos 特色）用 `fixedReferenceRate()`＝剛好達門檻時的率（300÷5,000＝6%）＋列出的成分。`buildRateCompositionRows()` 對 fixed 回空（沒有 % 組成）。

**查詢模式**（`getAmountMode()`，讀首頁 `#amount-mode`；讀不到＝單筆，所以商家頁／promos 生成器等 Node vm 工具永遠是單筆）：
| 槽 | 單筆（預設） | 累計 |
|---|---|---|
| 沒有 minSpend／maxSpend | 跟以前一樣 | 跟以前一樣（cap 拿累計金額比） |
| minSpend＋cumulative（含 fixed） | 跟以前一樣 | 跟以前一樣（門檻拿累計金額比） |
| minSpend、沒有 cumulative（單筆門檻） | 跟以前一樣 | **不算**，記進 `singleThresholdSkipLog`，狀態列「另有 N 筆活動要單筆滿額才適用，改用單筆查」 |
| maxSpend、沒有 cumulative（單筆未滿） | 跟以前一樣 | **當作符合**，照 cap 算 |

所以單筆模式除了 fixed 槽與填了 basicUnit 的卡，結果應該零差異（`tools/regression/engine-compare.js` 驗）。

**級距 vs 疊加**：只拿最高門檻的級距用 minSpend／maxSpend 互斥（同時只中一槽）；每個門檻都拿的疊加寫成兩槽、**category 寫一樣**，`combineStackedAccumulation()`（calculateHitResults 裡）把同卡同活動名同期間、都寫了 cumulative 的結果合成一張卡、金額加總、明細兩層都列。

**basicUnit** 套在所有基本回饋層：stacking Layer 1、waterfall Tier 2（溢出）、簡單路徑溢出、`buildBasicCashbackResult`、即將開始的溢出（`basicApplicableAmount()`）。只改該層的適用金額，回饋率不變。

**顯示**：結果卡不另加「累計」標籤（站長 2026-12-31：門檻行就分得出來）；門檻行「✔ 累計滿 NT$X」、未達門檻「✘ 累計滿 NT$X 才適用」（`thresholdWord()`）；計算明細 fixed 層的回饋率欄用 `layer.rateLabel`（「1×300元」）；詳情頁 fixed 槽回饋率欄寫「300 元」、可重複送寫「每滿」（`fixedEntryFields()`）。

**匯出 QA**：`pmcCashbackModelProblems_()`（`apps-script/cards-export.gs`，進 `pmcValidateCardRow_`，❌ 擋匯出）與活動快寫 `modelProblems()`（`tools/activity-writer/parser.js`）同一套規則：不認得的成分（含 `rate_11basic` 少 `+` 的提示、舊的 monthly 等字）、`>` 與 `+` 混用、cumulative 重複、fixed 沒加 cumulative／沒 minSpend／又寫 rate。**改一邊要改另一邊。**

測試：`node tools/regression/accumulation-test.js`（規格驗算表逐條）、`node tools/regression/engine-compare.js --base <ref>`（單筆模式前後零差異，Node vm、不需瀏覽器）。

## 7. 停車折抵優惠（Parking Benefits）

資料在 `cardsData.benefits` 陣列。**一張卡可有多個停車方案，ID 重複是正常的**（如 ctbc-uniopen 有家樂福、夢時代、統一時代多筆）——每筆是獨立物件，分別顯示。

欄位：`id, benefit_type:"parking", benefit_desc, merchants[], conditions, benefit_period, notes, active`。

**期限過濾（2026-09-02 新增）**：`benefit_period` 過期的權益在載入時就被 `filterExpiredRates()` 濾掉（與 cashbackRates／couponCashbacks／新戶活動同一支），四個消費端（`displayParkingBenefits`、卡片詳情頁權益區、`showMatchedItem`／`showNoMatchMessage` 兩處搜尋提示）因此一次到位、不需各自判斷。解析走 `parseBenefitPeriod()`（core-utils）：`benefit_period` 是自由格式字串，用「抓出字串裡所有日期樣式」拆 `{start, end}`——0 個日期（如「依官網公告」）→ 不設限、**永不隱藏**（自由文字不可以被當成過期）；1 個日期 → 只當結束日（現行資料全是這種）；≥2 個 → 頭尾當起訖。只濾 `expired`，`upcoming` 留著。

**比對只有一支：`findMatchingParkingBenefits(searchInput, cardsToCheck, { expandAliases })`（`js/search-match.js`，2026-11-17 由四份各抄一份的迴圈合併）**，四個呼叫端共用：`showMatchedItem`、`showNoMatchMessage`、`showMatchedButNoActivityMessage`（三者是匹配狀態列的「停車折抵優惠 (N張卡片)」連結，`expandAliases` 不開，用原始輸入比）與 `displayParkingBenefits`（下方結果區塊，`expandAliases: true`，搜尋詞過 `getAllSearchVariants` 展開別名）。**這兩種用法現行行為不同、刻意原樣保留**：搜「carrefour」下方區塊有停車、狀態列沒連結；快捷搜尋狀態列傳顯示名稱、區塊傳關鍵詞，所以「所有停車」下方 14 筆、狀態列沒連結。要不要統一是產品決定（歸站長），不要順手改成一致。差異的完整說明在函式上方註解。
- 比對：`searchTerm.includes(merchantItemLower) || merchantItemLower.includes(searchTerm)`（substring、雙向；刻意不理精準搜尋）；空輸入會比到全部，由呼叫端決定要不要擋（狀態列兩處擋，區塊不擋）

`displayParkingBenefits(merchantValue, cardsToCheck, searchKeywords = null)`（`js/results-display.js`，只負責畫區塊）：
- 快捷搜尋時 `searchKeywords` 是關鍵詞陣列（如 `["停車","嘟嘟房","台灣聯通","24TPS永固","VIVI PARK"]`），任一匹配即成功
- 一般搜尋時只用 merchantValue
- **鐵則**：快捷搜尋必須傳 `currentQuickSearchOption?.merchants` 進來，否則只會拿顯示名稱（如 "所有停車"）去比對，必定失敗：
  ```javascript
  displayParkingBenefits(merchantValue, cardsToCompare, currentQuickSearchOption?.merchants);
  ```

## 8. 性能機制（改邏輯時不要破壞）

- **Items Index**：載入時為所有卡建 Map 索引（cashbackRates 的 items；`buildCardItemsIndex()`，`js/data-loader.js`）。查找用 `card._itemsIndex.get(variant)`，O(1)。改搜尋邏輯時優先走索引，不要寫嵌套迴圈
- **Rate Status Cache**（`js/core-utils.js`）：`rateStatusCache` Map 快取活動期間狀態，`calculateCashback()` 開始時清空，用 `getCachedRateStatus()` 不要直接叫 `getRateStatus()`
- **DocumentFragment**：displayResults / displayCouponCashbacks 批量 DOM，維持單次 reflow
- 熱迴圈（每卡片/每項目路徑）不要為了 log 做額外計算（如 `.map().join()`）

## 9. 改搜尋/計算邏輯的自檢清單

- [ ] hasLevels 卡是否正確取得 levelData 並傳給解析函數？
- [ ] placeholder 是否正確解析（不是 0、不是 NaN）？
- [ ] 停車折抵的快捷搜尋是否還帶著 searchKeywords？
- [ ] 跑 `docs/ops/regression.md` 的回歸清單比對前後結果
- [ ] 動到基本回饋 fallback、搜尋詞展開（`expandSearchTerms`）或狀態列訊息 → 另跑 `tools/regression/basic-exclusions-test.js`（第 10 節）
- [ ] 跑 `bash tools/preflight.sh`

## 10. 一般消費排除項目（basicExclusions，2026-09-30）

- **語義**：`card.basicExclusions`（字串陣列，Sheets 欄位見 data-pipeline.md 第 2 節）＝這張卡刷了**完全沒有回饋**的交易類型
- **作用範圍**：基本回饋 fallback（沒匹配到、匹配到但比較中的卡沒活動）時，命中的卡標成灰卡；**有指定通路結果時**（2026-10-11 起），比較卡裡**沒有進行中活動**的那些也照名單補灰卡墊底。
  某卡對這個詞有指定活動時**永遠照常顯示活動**，名單不影響
- **比對**（`getBasicExclusionHits`，`js/search-match.js`；2026-10-11 站長逐條確認）：
  - 搜尋詞＝用戶輸入經 `expandSearchTerms()`（與 `findMatchingItem` 共用的 fuzzy／同義詞展開），**不含**匹配到的 item 名（商家匹配會補完短詞，會繞過下一條）
  - 搜尋詞**等於或包含**排除詞即命中；反方向不判排除（名單「路邊停車費」不影響搜「停車費」，停車場可能有回饋）
  - **可能排除**（2026-10-11 站長選 B，`getBasicExclusionMaybeHits`）：搜尋詞（≥2 字）被名單項目包含時，同樣變灰卡、標 `isMaybeExcluded`（只有標籤換成「可能屬於排除項目」，徽章與說明維持原字；搜「醫院費用」← 「臺北醫學大學附設醫院費用」），排在一般卡之後、確定排除之前；狀態列另起一行「另有 M 張卡可能排除「X」」；結果全是灰卡且含可能排除時用 `showMaybeExcludedMessage`；`allBasicExcluded` 不含可能排除；確定命中優先；勾精準搜尋時不算
  - 勾「精準搜尋」時只認**全等**（同一個開關、同一種嚴格度）
  - 括號內容**照樣參與比對**（2026-10-11 站長決定不忽略）：名單寫「全聯福利中心 (含PX Pay及全支付)」時，搜「全聯福利中心」只會得到「可能排除」提示
  - 少於 2 字的排除詞忽略
- **顯示**（2026-10-11 起命中的卡**不拿掉**，改標 `isExcluded`／`excludedItems`、回饋金額歸 0、墊在進行中結果最後；畫面見 ui-display.md 1j 節）：
  - 比較中的卡**全部**命中、且沒有領券／即將開始可看 → 結果只剩灰色排除卡，狀態列 `showBasicExcludedMessage` 講「沒有活動＋一般消費排除項目＋不會有任何回饋（包含基本回饋）」
  - **部分**命中 → 其餘照常顯示基本回饋、灰卡墊底，狀態列末尾補「另有 N 張卡把「X」列為一般消費排除項目，刷卡無回饋（見下方灰色卡片）」（`appendBasicExcludedNote`；文案由站長指定）
  - 有指定通路結果、或只有領券／即將開始 → 狀態列沿用原本訊息（「有 N 筆活動…」的 N 不含灰卡）＋補同一行；1e 節清場規則只收基本回饋，灰卡留著
  - `allBasicExcluded`＝結果**全是**灰卡（有指定通路結果時不算）
- **輸入時的匹配提示**（2026-10-14 站長要求，`showBasicExclusionPreview`）：打字當下除了「✓ 匹配到: 商家」，比較中的卡命中排除名單（確定＋可能，合併去重，最多列 5 個＋「等 N 項」）時再補一行「✓ 匹配到一般消費排除項目: …」；沒有商家匹配時單獨顯示這行（同綠色 matched-item）。按「計算」之後狀態列照上面原規則重寫
- **狀態列「見下方灰色卡片 ↓」**（2026-10-14）：可點，`scrollToFirstExcludedCard()` 捲到第一張灰卡並短暫標框
- **快捷搜尋（多關鍵詞）**（2026-10-14）：`getBasicExclusionSearchTerms(merchantValue, quickOption)` 用全部關鍵詞各自展開的聯集比名單、不受精準搜尋影響。關鍵詞全是排除項目（例「醫療費用」：公部門醫療服務費用、醫指付…）時沒有活動可匹配，`handleQuickSearch` 仍**保留** `currentQuickSearchOption`（以前會清掉，計算時就只剩顯示名去比名單）
- **同義詞群組**（2026-10-14，ExclusionGroups 工作表 → `cardsData.exclusionGroups`，`expandExclusionGroupTerms`）：`getBasicExclusionSearchTerms` 最後一步展開。分類型只認 name 全等；同義詞型 name 或任一寫法全等都展開成整組。不進 `findMatchingItem`。下拉選單只列 name、只出現在排除名單的寫法不單獨列；詳情頁搜尋同樣展開
- **NCCC 小額支付品牌**（2026-11-13 站長決定，`findMicropaymentBrand`／`classifyBasicExclusion`，`js/search-match.js`）：名單寫的是交易類型「小額支付特約商店」，用戶搜的是品牌名（麥當勞），字面對不上，另用品牌清單 `js/micropayment-brands.js`（生成檔，來源與更新流程見 `data/nccc/README.md`）橋接：
  - 搜尋詞命中清單上的品牌時，名單裡有含「小額支付特約商店」項目的卡也算命中：**全門市**品牌＝確定排除、**部分門市**品牌＝可能排除。之後的灰卡、計數、狀態列、排序全走上面同一套（`classify` 只多傳一個品牌）
  - 灰卡寫的是卡片名單的**原文**（小額支付特約商店），不是品牌名；有指定活動的卡照常顯示活動
  - 品牌比對比一般排除更保守：只認用戶自己打的字＋統一詞表展開（**不看**快捷選項底下的其他關鍵詞）；搜尋詞等於別名或以別名開頭才算；兩個字的別名（青山、龍角）開頭命中時後面要接空白或括號；英數結尾的別名後面不能直接接英數；精準搜尋只認全等
  - 輸入時的匹配提示（`showBasicExclusionPreview`）同樣會列出這一項
  - 清單沒載入（`MICROPAYMENT_BRANDS` 不存在）時整段不作用，行為與 2026-11-13 前相同
- **測試**：`node tools/regression/basic-exclusions-test.js`（凍結資料沒有這個欄位，所以 run-regression.js 碰不到這條路徑；這支在頁面裡臨時塞名單驗 16 項）。改這一塊必跑

## 教訓記錄

（格式：`- [YYYY-MM-DD] 症狀 → 根因 → 新規則`）
- [2026-07-21] 幣倍卡 `rate+overseasCashback`（rate=4、overseasCashback=2）顯示 4%+1%=5% 而非 4%+2%=6% → 海外偵測 `isOverseas` 只認 `overseasBonusRate`（海外加碼 token），漏認 `overseasCashback`（海外基準 token）；`applyBase` 認得它、`isOverseas` 認不得，於是加了基準層卻用國內基準 `basicCashback` → `isOverseas` 改為 `includes('overseasBonusRate') || includes('overseasCashback')`，三處同步（getDisplayRate/rateCompositionButtonHtml/呼叫端）。全表僅 5 槽受影響（幣倍卡 slot2、mega-bt21 slot4/5、dbs-aov slot1〔basic=overseas 無視覺變化〕、ubot-linebank slot2），皆為「指定海外通路＋海外基準」意圖，修正即符合資料填寫意圖
- [2026-07-13] 差點把 37 個合法 `rate+basic` stacking 槽通報為「需清理的殘留別名」 → 第 6 節舊敘述「資料裡若還有，改成純 rate」把所有 `rate+basic` 當成 2026-07-01 前的排除型別名殘留 → `rate+basic` 是合法 stacking 寫法；別名警告只適用「當初以排除型意圖填寫」的舊資料，意圖判定屬資料擁有者，session 不得自行改資料（正文已改寫）
- [2026-07-30] CUBE 慶生月方案不論月份都出現在搜尋結果（篩選完全失效） → 篩選用 `category === '切換「慶生月」方案'` 全等比對，但資料早已改成帶子類別後綴（`切換「慶生月」方案 - 購物/體驗`／`- 美食`／`- 娛樂`／`- 遊樂園`），全等永不成立 → 方案類別判斷一律用前綴/`includes` 比對（`isBirthdayPlanCategory()`）；同時改成「用戶有設定生日月份才篩選（只在該月顯示），未設定＝不篩選一律顯示」（舊行為是未設定就全部隱藏，對訪客反而少給資訊）。同款全等比對還剩 `切換「童樂匯」方案`（`切換「JCB日本賞」方案` 的發卡組織篩選已於同日移除——活動下架、國泰目前無發卡組織限定活動；`cubeIssuer` 只留作用戶資料），資料若也加後綴會同樣失效——改資料類別名前先 Grep 前端的全等比對
- [2026-08-16] 本檔與 `cross-slot-ref-and-minspend-spec.md` 都寫著 Fix B「線上 0 張卡受影響」，但 pmc-vault 補填專案 README 記錄實際影響 9 槽（uniopen 5＋dbs-eco 4，含 eco 品牌 12.5→10%） → 當初的影響掃描用舊 `cards.data`（20260713）跑，main 已到 20260716、dbs-eco 的 model 不同，回歸測試（對最新資料）才抓出來 → **任何「零影響」結論都必須標註掃描時的 `cards.version`，並在上線前用當下最新 `cards.data` 重掃**；同批更正還發現該 spec 寫「Layer 1 不 gate」但實作有 gate（`applyBase`）——**設計文件寫的是提案，行為正本永遠是程式碼與本檔第 6 節**
- [2026-09-30] 大戶卡搜「國外」顯示「回饋消費上限: 無上限」，但海外加碼 4% 實際受級別 `overseasBonusCap`=25,000 限制（金額算對、只有那一格騙人；同症狀還有 kgi-eslite、hsbc-liveplus 共 3 卡 6 槽） → 「消費上限」一路只讀槽位自己的 `cap` 欄，而骨幹槽的標準配方就是 cap 留空（第 5 節），加碼層的上限住在 `resolveBonusComponent()` 取的卡片級/級別欄位，兩者從來沒接起來（一般回饋卡那條路早就顯示加碼 cap，只有活動槽沒有，同一張卡兩處數字打架） → **顯示上限一律走 `resolveDisplayCap()`（詳情頁/Spotlight，用成分表）或 `resolveDisplayCapFromLayers()`（搜尋結果卡，用計算層）**：槽位 cap 有值照舊，留空時取「計算真的會咬到的最小正值上限」，沒有任何層有上限才是「無上限」。不要改資料去填 `{overseasBonusCap}` 補顯示——那會在該槽日後 rate>0 時變成「指定通路加碼」層的上限進入計算
- [2026-10-17] 「✓ 匹配到」只寫「動物醫院」不寫用戶打的「寵物醫院」；搜「三井」的狀態列漏列「三井 MITSUI OUTLET PARK」 → `findMatchingItem` 去重時用 fuzzySearchMap 把互為別名的名字併成一個，而這份為顯示刪減過的名單同時是計算的輸入（計算用名字查索引），被併掉的名字只能靠別名剛好連回去，是潛在漏算 → 改成「找、算、顯示分三步」（第 3b 節）：找出完整清單、逐名計算、顯示另外處理；改動前後用 `search-compare.js` 比對證明結果零差異
- [2026-09-02] 遠東樂家+卡、中信 Uniopen 已於 2026/6/30 到期的停車折抵，搜尋結果與詳情頁都還照常顯示 → `cardsData.benefits` 是全站唯一沒做期限判斷的活動類資料（cashbackRates／couponCashbacks／新戶活動都有），四個消費端各自只檢查 `active` → 新增的活動類 top-level 陣列一律在 `filterExpiredRates()` 裡加一段期限過濾，不要讓各消費端自己判斷；期限欄位是自由文字時（無日期）一律當「不設限」，不可以當成過期
