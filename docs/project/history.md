# 技術決策時間線（changelog）

> 只在需要「為什麼當初這樣設計」的考古時讀。日常任務讀 `docs/project/` 其他檔即可。
> 2026-07-11 之前的完整敘述見 `docs/archive/CLAUDE-2026-07-11-original.md`。
> 新條目往上加，格式：`## YYYY-MM-DD 標題` ＋ 3-6 行重點。

## 2026-12-02 推薦活動防過期：首頁自動隱藏＋每月 1 號月檢
- 背景：Highlights 是站長手寫掛名的推薦。活動過了 periodEnd 會被前端濾掉，但推薦卡照樣顯示 sheet 的 rate、沒有上限——錯誤資訊；`active` 要靠站長自己記得改
- 前端：`isSpotlightActivityGone()` 讓活動全部過期的推薦當天就不顯示（只改顯示、不動資料；推翻原本「亮點不做過期隱藏」）
- 月檢：`apps-script/highlights-check.gs`（自動化檔，每月 1 號）用網站 cards.data 找出推薦對應的活動，寫 Highlights 的 `活動截止日`（條件格式：過期紅、14 天內黃）／`檢查結果`／`檢查日期`，全部過期的列 active 改 FALSE。站長定的界線：絕不刪列、不改其他欄
- 同日拿掉第一版的官網快照關鍵字比對：實跑 7 則 ⚠️ 大多是誤報（「日本松本清」vs 官網「松本清」），站長改要「截止日寫進 sheet、快到期在 sheet 提醒」
- 同日：單卡頁 meta description 與 JSON-LD 帶 `cardUseCase`（首頁詳情頁的點評是 JS 點開才填，爬蟲讀不到）。每張卡一頁的 `/cards/<id>` 暫不做，等 Search Console 看單卡頁有沒有「卡名」搜尋曝光再決定

## 2026-11-17 移除 specialItems／generalItems 資料形狀（站長核定）
- 背景：早期分級卡有「卡片層級的通路名單 `specialItems`」（CUBE 另有 `generalItems`），級別只給一個 rate。後來所有卡改成「通路都在 cashbackRates、槽內用 placeholder」，匯出端不再輸出這兩欄，前端的分支成了約 340 行死碼
- 風險：`calculateCardCashback` 的死分支和現役分支有 60 行近乎相同的迴圈，而且已經不一致（死分支的 cap 沒經過 `parseCashbackCap`、級別解析是內聯的另一套），接手的模型很容易改錯邊
- 刪除範圍：`js/cashback-engine.js`（計算分支，含一個 `saveCardLevel` 呼叫點）、`js/data-loader.js`（索引）、`js/card-detail.js`（詳情頁分支）、`js/search-match.js`（搜尋與輸入建議）
- 保留：`specialRate`／`generalRate` 是 placeholder 名稱，跟這件事無關，CUBE 還在用
- 驗證：六支回歸全綠；`search-compare.js` 用線上資料比 1,955 個搜尋詞＋265 個畫面，改動前後零差異
- CLAUDE.md 鐵則 4 改寫成一般的陣列判斷（原本只講 specialItems）；全貌見 `docs/reviews/cleanup-audit-2026-11-17.md` B1

## 2026-11-10 首訪轉址保留來源（GA 把 Google 自然搜尋算成 Direct）＋ 商家頁標題代換字
- 症狀：GA4 自然搜尋 6→8 月 442→366，同期 Search Console 點擊翻倍
- 根因：`index.html` 首屏腳本把全新訪客 `location.replace` 到 landing，跑在 GA 載入之前；landing 收到的 referrer 是自己網域，GA4 忽略 → (direct)。轉址也丟掉整串查詢字串（utm_*／gclid）
- 修法：轉址保留查詢字串，外站 referrer 放 `pmc_ref` 帶過去；`landing.html` 交給 gtag 的 `page_referrer` 後用 `history.replaceState` 從網址拿掉。修正前的 GA 資料無法回補
- 商家頁 title/description/bodyHtml 可寫 `{年}{半年}` 與第一～三名的 `{第N名卡}{第N名回饋}`，部署時換成當下值（見 data-pipeline.md 第 11 節）
- 待部署後確認：Cloudflare 把 `/landing.html` 308 到 `/landing` 時有沒有保留查詢字串（容器連不到正式站，沒能先驗）

## 2026-10-07 品牌標誌 v1.0 全站換新
- 舊標誌（三張 45° 半透明疊層）易被讀成通用「圖層」圖示；新版前卡傾 31°＋與後方兩卡之間留間隙，表現「從牌堆抽出一張」
- 設計師只交 2000px 點陣稿＋規範 PDF：以規範的 100 單位網格重建向量，逐層與原稿擬合（IoU ≥ 0.99），寫成生成器 `tools/build-logo-assets.js`，此後所有標誌檔都由它產出
- 一併補齊：favicon.ico/SVG（分頁用小尺寸版）、manifest any/maskable 分開、副頁 apple-touch 原本是透明底 PNG（iOS 會補黑底）改為 App 圖示、header 改 SVG
- 規範與細節：ui-display.md 第 2b 節

## 2026-10-02 推薦活動卡片：到期日上卡片、主打卡程式移除
- 推翻 2026-09-03「期限不上卡片」：上限旁顯示「至 M/D」，剩 0–14 天改顯示「剩 N 天」紅徽章取代它（站長要在點進去前就看到期限）
- 資訊列改為一律單行（換行會讓同排卡片高度不一）；為此卡片加 `min-width: 0`、手機縮字，極窄螢幕只截「上限」。細節見 ui-display.md 第 4 節
- 停用中的主打卡（`.is-feature`／`.is-mini`）程式與樣式全部刪除；Highlights 的 `featured` 欄仍匯出、前端不讀

## 2026-09-21 /promos 排序改為「首刷禮 → 回饋率 → 金額」（站長定序）

起因：同一天大字從金額改成回饋率（回饋加碼），舊的「一律依最高可拿倒序」讓清單出現「2% 排在 10% 前面」
（2%×上限 100,000 與 10%×上限 20,000 都是 NT$2,000），看起來沒有規律。

- 舊規則：排序固定依「最高可拿」（`pmcPromoValue_`＝rate × cap／票面金額）倒序
- 改大字當下曾寫過一條警語「⚠️ 排序仍然依金額，別為了讓數字看起來遞減而去改排序」，
  隨即被站長定序取代；這條警語在 data-pipeline.md 9a 裡殘留到 2026-11-22 才移來這裡
- 現行規則與實作（`pmcPromoSortKey_`／`pmcCompareSortKey_`）見 `docs/project/promos.md` 第 3 節

## 2026-09-17 /promos 改版：一張卡一組 ＋ 卡片特色（站長逐輪定案）

起因：站長回報資訊層級不對——「應該馬上看到獎勵，被吸引後才看到是哪張卡送的」，
且想在活動頁直接看到卡片的常態回饋。經五輪 mockup 定案（過程與取證原放在
`docs/mockups/promos-2026-09/`，實作完成後於 2026-11-17 刪除，要考古查 git 歷史）。

- 一張卡一組、同卡多檔活動「卡疊卡」堆疊；排序固定依「最高可拿」倒序，**排序切換 UI 移除**
- 三種獎勵換算成同一單位：定額＝票面金額、加碼＝`bonus_rate × bonus_cap`、首刷禮無現金定價
- **同卡多檔活動不相加**（各有不同達成條件），排序只看單檔最大值
- 每檔活動各自保留完整詳情；卡片特色抽屜與活動堆疊互斥
- 卡片特色的內容改由**部署時**的 `tools/build-promos-features.js` 注入，
  用主站自己的 `getDisplayRate()` 算——不把那段邏輯抄進 Apps Script 變成第四份副本
- 新增選填 Sheets 欄位 `cardUseCase`（手寫一句卡片性格，沒填就不顯示；2026-09-21 由 `cardUsage` 更名）

細節見 `docs/project/promos.md` 第 2–4 節。

## 2026-09-03 手機／桌機 UI 整修：推薦活動卡片重做、首訪引導動畫、手機滿版
- 「精選活動」UI 名稱改為「**推薦活動**」；程式內部命名一律沿用 `spotlight`（id/class/函數/資料 key），刻意不改——牽動十幾個檔案卻沒有好處
- 卡片版式從 F-2（傾斜卡圖＋綠貼紙）改為**參考 LINE 購物商品卡**：卡圖方塊在上、大回饋率、通路名、上限、底部兩顆按鈕。卡圖方塊 `aspect-ratio: 8/5` ＝橫式卡圖規範，卡片高度因此固定；卡名壓在卡圖左下角省一行
- **「比較這個通路 →」改成「帶入查詢」且不再自動計算**：只帶入搜尋框、捲回上方，計算由使用者按。原本點了就算完再把人丟到結果頁，站長依 GA4（`spotlight_compare` 2026 年至今 243 次／179 人）判斷「很不直觀，會迷失」。class 名稱不動，GA4 事件才能延續比對
- **主打卡（大卡）寫好但停用**：`SPOTLIGHT_FEATURE_SLOTS = false`。`featured` 欄照常匯出、前端不用。停用原因是主打卡用完之後的頁面沒有主打位，翻頁時卡片形狀不同、看起來很亂
- **手機滿版**：body 去內距、container 去圓角陰影。⚠️ body 的灰漸層要留著——`.container` 之外的頁尾社群按鈕是白字白框，靠它撐色（改的當下就踩到這個坑）
- **首訪引導動畫**：前兩次造訪時側選單探頭露出 42% 再收回、漢堡鍵搖頭一次。探頭階段不掛遮罩、不鎖捲動、`pointer-events: none`，尊重 `prefers-reduced-motion`
- **金額千分位試做後放棄**：`type="number"` 不允許框內出現逗號，改 `type="text"` 自製格式化後出現「1500.5 → 15005」的 10 倍靜默錯誤，且每個讀值點都要記得去逗號。站長決定不值得，改回 `type="number"`；index.html 該行留註解記錄取捨，避免日後重踩

## 2026-09-02 安全標頭上線（新增 `_headers`）＋ `/terms` 獨立頁（起因：Seges Trust 檢測報告）
- 新增 repo 根目錄 `_headers`（Cloudflare Pages 讀）：X-Frame-Options、Permissions-Policy、CORP、COOP、HSTS、CSP，不用改任何 HTML。**COEP 刻意不做**——會弄壞 GA／Clarity／AdSense，本站沒有需要跨源隔離的功能
- **COOP 選 `same-origin-allow-popups` 而非 `same-origin`**：Google 登入走 signInWithPopup，是「本站開別人」；same-origin 會弄壞登入。看到報告寫 same-origin 也不要改
- **CSP 帶 `-Report-Only` 上線**：白名單漏一個就整站壞，先觀察 Console。`'unsafe-inline'` 拿不掉（無 build 步驟、內聯 script/style 遍布），但把「可載入程式的網域」鎖進清單才是主要價值。觀察期抓到兩個事前盤不出來的網域：scripts.clarity.ms（www.clarity.ms 只是 loader）、static.cloudflareinsights.com（Cloudflare 在邊緣自動注入，repo 裡搜不到）
- **HSTS 階梯式上線**：300 → 86400 → 31536000，每階觀察後才往上。**刻意不加 preload、不提交 hstspreload.org**——那份名單烤進 Chrome、移除要等數月，是唯一真正不可逆的部分（站長不排除未來轉手，保留退場路徑）
- `/terms` 獨立頁：免責聲明與資料收錄原則原本只活在首頁折疊區，檢測工具與搜尋引擎都讀不到，且與 /terms 內容重複。獨立成頁後首頁那份整塊移除（含 .disclaimer-* 樣式與 home-ui.js 開合處理），全站頁尾統一放入口
- 顏色對比（WCAG AA）站長決定**不做**：結果卡片的綠色回饋金額、徽章等 2.4–4.4:1 未達 4.5:1，做了整體調性會變沉。已出對照 mockup 後拍板維持現狀——下次掃描報告再提出時不必重新評估

## 2026-07-21 ?v= 快取版本改部署時注入（站長核准，起因 PR #337 merge 事故）
- repo 內所有本站 .css/.js 引用一律 `?v=dev` 佔位；Cloudflare Pages build command 跑 `tools/deploy-version.sh` 在部署時注入 commit hash（CF_PAGES_COMMIT_SHA）
- 動機：每個分支都 bump 時間戳 → 多分支併行必撞 merge 衝突；#337 解衝突時 `checkout --ours` 整檔蓋掉 main 改動釀 UI 事故。版本號離開版控後衝突源消失
- 舊 `./update-version.sh` 刪除；faq.html「手動 bump」規則作廢；preflight 規則 1/1b 改為「佔位純度檢查」（非 dev 值一律 ❌）；回歸腳本加訪客首屏斷言
- 對「無 build 步驟」原則（2026-07-20 判例）的關係：站長知情核准的**窄例外**——build command 只做版本字串替換，邏輯全在 repo 內的腳本，不引入組件/打包系統
- promos.html 由 Apps Script 匯出、自帶時間戳版本：不受佔位規則管（preflight 排除），部署時照樣被覆寫，匯出端不需配合
- **商家 SEO 落地頁**：不再手動加頁。蝦皮/momo 兩頁在 Search Console 蹲滿 4–6 週後，任一頁有自然流量訊號（如週曝光 >100，或任何非品牌關鍵字點擊）才值得移植 generateMerchantPageHtml_ 生成器擴大到 top-N；兩頁皆無訊號則從 sitemap 移除、收掉此方向。理由：每頁都是手抄件、加重三邊同步負擔，值不值得該由數據裁決而非猜
- **權益自動化非 MVP 項**（BENEFITS-AUTOMATION-PLAN 第 3–5 項）：比對引擎＋「一鍵套用」**預設不做**——自動寫入 Cards Data 的爆炸半徑是全站資料事故，換到的只是每週幾分鐘的搬運。重啟條件：待審核表→正式表的人工搬運連續一個月每週實測 >30 分鐘；屆時也必須先有寫入前逐格 diff 預覽。權益/領券 GEM 遷移等新戶活動這條線跑穩一個月再議
- **header 三邊手抄件**（index/faq/promos）：維持手抄，不引入 build/組件系統——「無 build 步驟」是本專案的結構性選擇，不用全局複雜度換局部方便。可接受的緩解：未來讓 preflight 機械比對三邊 header 結構
- 通則：每條判例都附**可驗證的重啟條件**——條件成立時回來重審不算「重開已裁決的品味題」（judgment.md 第 6 節），是照判準執行

## 2026-07-20 script.js 拆分為 js/ 12 模組檔（省 token＋可管理性，站長核准）
- 純前綴切割搬移、內容零改寫：12 檔依載入順序 concat 的 sha256 與原 script.js 逐位一致（8e2b2583…）後才加各檔頭註解
- 保持傳統全域 script 多標籤依序載入（defer），**禁止改 ES module**——inline onclick 依賴全域函數、type="module" 會變更時序與作用域
- 載入順序＝依賴順序：載入期跨檔依賴只有 window.toggleMerchants/toggleConditions 賦值（與定義同檔）；其餘跨檔呼叫都在事件/DOMContentLoaded 之後，DOM ready 時 12 檔已全數載入
- 消費者三頁：index.html＋merchant/*.html（`<base href="/">` 共用根目錄 js/）；update-version.sh 從此連 merchant 頁一起 bump（模組版本必須 lockstep），preflight 新增規則 1c 查覆蓋與順序一致
- 每階段（P1–P5）獨立 commit＋preflight＋regression 12/12 綠；分支 claude/script-js-modularization-czrvtu
- 原拆分計畫書 `docs/ops/script-split-plan.md`（硬約束與分階段流程）已於 2026-11-17 刪除，要考古查 git 歷史；上面幾條就是它的結論摘要（現況是 13 支，第 13 支 mappings-page 2026-09-28 新增）

## 2026-07-12 getOverflowRate 移除 meta/google 廣告寫死特例
- 舊特例：簡單路徑溢出遇 meta/google 廣告通路改用 overseasCashback（台新 Richart 除外）——用通路名稱判斷海外的 cashbackModel 前遺物
- 全部 21 個廣告槽位已改明確 stacking model（rate=0），不再進簡單路徑，特例成死碼 → 刪除，溢出一律 basicCashback
- 自此海外與否唯一由 cashbackModel 決定，前端不認任何通路名稱

## 2026-07-12 快捷搜尋移除自動計算（產品決策）
- handleQuickSearch 只填入關鍵詞，計算一律由用戶按「計算」（原自動計算有 disabled 時序問題，本來就時好時壞）
- Spotlight「比較這個通路」是唯一保留自動計算的入口（用戶拍板）：由呼叫端補金額（1000）並代按計算
- 驗證：行為探測 3 場景 PASS＋回歸 12/12 與基準逐字一致

## 2026-07-12 回歸驗證自動化（Playwright）
- tools/regression/run-regression.js：hermetic 跑 12 組搜尋（Firebase 替身、外部請求全擋、訪客模式）與 baseline.json 逐字比對
- 基準綁定 cards.version；退出碼 0/1/2；正反向＋確定性驗證通過
- regression.md 改為「腳本優先、人工備援」；builder agent 驗收條款同步更新

## 2026-07-11 隱藏活動併入一般槽位（Sheet + Apps Script）
- Sheet 的 `_hide`/`_hide_1` 專用欄位組改名為一般編號槽位（rate_20/21 一帶）＋ `hideInDisplay_N=TRUE`
- Apps Script 刪除 `['_hide','_hide_1'].forEach` 特例迴圈——隱藏活動與一般活動走同一支匯出迴圈，隱藏與否純粹是資料欄位
- 對應前端 2026-07-09 的「隱藏活動無專屬邏輯」原則，匯出端也歸一

## 2026-07-11 Fable 5 立制 session
- CLAUDE.md 改為路由版；細節抽到 docs/project/*；制度檔進 docs/ops/*；新增 tools/preflight.sh
- 新增 .claude/agents/ 自訂 subagent（scout/builder/verifier）

## 2026-07-09 詳情頁逐筆顯示 + rate=0 匯出 guard 修正
- 詳情頁不再按 rate+cap 合併活動，逐筆顯示（renderCashbackRatesIndividually）；rate_hide 覆寫移除
- 發現並修正匯出迴圈 `if (rate && items)` 把 rate=0 stacking 槽整組丟掉的 bug（見 data-pipeline.md 第 4 節）

## 2026-07-07 「我的信用卡」modal 重造 + 我的額度
- 錢包堆疊一覽 → 原位展開 → 單卡頁（唯讀個人化面板）；視覺多輪迭代定案（原文見 docs/archive/ui-display.md-2026-11-17.bak）。2026-11-17 站長裁定堆疊「只是在展示動畫」，改成摘要列＋卡片格（現行設計見 ui-display.md 第 5 節）
- 新增 creditLimit（詳情頁編輯、Firestore users/{uid}.creditLimits 同步）；卡圖規範 800×500

## 2026-07-06 全站清理（資料穩定性/安全/速度/整併）
- localStorage 安全讀取 helpers＋自我修復；級別 key 改 uid 區分；登入合併統一「靜默補位」；登出清理
- XSS 修復＋sanitizeUrl()＋firestore.rules 進 repo；cards.version 快取；正式環境 console 靜音（?debug=1）
- 整併：mergeResultsByActivity（原 4 份）、buildBasicCashbackResult（原 2 份）、extractPlaceholderField（原 3 份）、parseCashbackRate 改同步、刪 6 個死函數
- 回歸驗證：12 組搜尋前後結果完全一致

## 2026-07-01 cashbackModel 資料驅動計算模型
- 新增 cashbackModel_N 欄位；分隔符號決定引擎（+ = stacking、> = waterfall、rate = 排除型）
- 新增 calculateStackedCashback()；移除 3 處國家關鍵字清單，海外改由 overseasBonusRate 明確指定
- 空 cashbackModel = 原行為，對現有資料零影響

## 2026-05-31 詳情頁入口 + 卡片圖片資產 + Spotlight 視覺定稿
- 選卡 modals 加 ⓘ peek button；body scroll lock 改 refcount；卡圖慣例 assets/images/cards/<id>.png
- Spotlight 改全寬橫帶、固定卡高、category 紫 chip、ⓘ modal 只留「馬上辦卡」CTA

## 2026-05-27 新增精選活動（Spotlight）
- Highlights 工作表 → spotlights；輪播每頁 3 張 6 秒；ⓘ modal 顯示卡片真實活動

## 2026-01-24 停車折抵快捷搜尋修復 + ReferralLinks
- displayParkingBenefits() 加 searchKeywords 參數（否則快捷搜尋用顯示名稱匹配必失敗）

## 2026-01-01 Placeholder 擴展支援任意欄位
- parseCashbackRate 用正則匹配任意 {欄位名}；解決永豐大戶卡 NaN% 問題

## 2025-12-22 分層回饋計算 + 三項性能優化 + bug 修復
- calculateLayeredCashback（DBS Eco 三層）；搜尋索引 O(1)、日期快取、DocumentFragment（1.2-2.5s → 0.2-0.7s）
- coupon 搜尋支援；即將開始活動排序修復

## 2024-12 早期定型
- {cap} placeholder；級別回饋率移到選擇器旁；CUBE 用 specialRate；Uni Card 可折疊條件；DBS Eco 佈局；空 specialItems 修復
