# Cloud Functions — feedback 每日摘要＋註冊把關

本資料夾有兩個函式：
- `dailyFeedbackDigest`：意見回饋每日摘要（下面大部分章節在講它）
- `guardSignup`：註冊把關（見最後一節「註冊把關」）


使用者送出「回報問題 / 意見回饋」後，回饋只會靜靜出現在 Firestore 的 `feedback` collection。
這個函式**每天台北時間 09:00** 把上次寄出之後的新回饋整理成**一封**摘要推給站長；
**沒有新回饋就什麼都不寄**。

| 管道 | 內容 |
|---|---|
| Email（SMTP） | 每則的內容、時間、使用者（email 可點）、附圖連結；只有一則時可直接「回覆」給使用者 |
| Webhook（Discord / Slack / Telegram） | 同一份摘要的純文字版（超過約 1900 字會截斷） |

兩個管道獨立：只設定其中一個也能運作。

- 程式碼：`functions/index.js`（排程，函式名 `dailyFeedbackDigest`）＋ `functions/digest.js`（實作）
- 進度記在 Firestore `_meta/feedbackDigest`（`sentUntil`）：某天寄送失敗不前進，隔天會補寄；一封最多列 50 則
- 不需要改 `firestore.rules`：Admin SDK 不受安全規則限制（前端讀不到 `_meta`、`feedback`）
- 2026-10-01 前是 `notifyOnFeedback`（每則即時寄信），站長改成每日摘要；也避免被狂送回饋時信箱被灌爆
- 測試：`tools/feedback-digest-test.js`（Firestore 模擬器＋假寄信，用法見檔頭）

---

## 前置條件

1. **Firebase 專案要是 Blaze（從量計費）方案** — Cloud Functions 第 2 代的硬性要求。
   實際費用：一天跑一次；排程用 Cloud Scheduler（每個帳單帳戶每月 3 個排程免費），帳單基本上是 0。
   仍建議在 Google Cloud console 設一個預算警示（例如 US$1）當保險。
2. 本機安裝 Firebase CLI：`npm install -g firebase-tools`，然後 `firebase login`。

## 設定步驟

```bash
cd functions
npm install
```

### 1. 建立密鑰（Secret Manager）

**兩個密鑰都要建立**，即使只打算用其中一個管道（沒用到的填一個字元即可，
程式會判定為未設定而略過該管道）：

```bash
# Email 用：Gmail 的「應用程式密碼」（不是 Google 帳號密碼）
firebase functions:secrets:set SMTP_PASSWORD

# Webhook 用：Discord/Slack/Telegram 的推送網址
firebase functions:secrets:set NOTIFY_WEBHOOK_URL
```

- Gmail 應用程式密碼：Google 帳戶 → 安全性 → 兩步驟驗證 → 應用程式密碼，產生 16 碼。
- Discord：伺服器設定 → 整合 → Webhook → 複製 Webhook 網址。
- Slack：Incoming Webhook 網址。
- Telegram：`https://api.telegram.org/bot<TOKEN>/sendMessage?chat_id=<CHAT_ID>`
  （chat_id 放在網址的 query string，訊息內容由函式以 `text` 送出）。

### 2. 部署

```bash
firebase deploy --only functions
```

> 從舊的 `notifyOnFeedback` 改版時，CLI 會說專案裡有個函式在程式碼中找不到、問要不要刪除
> （"Would you like to proceed with deletion?"）→ 回答 **y**。刪掉它才不會繼續每則即時寄信。

第一次部署會互動詢問三個非密鑰參數（之後存在 `functions/.env.pick-my-card-28f2a`，該檔已被 gitignore）：

| 參數 | 說明 | 範例 |
|---|---|---|
| `NOTIFY_EMAIL_TO` | 收通知的信箱（留空＝關閉 email 管道） | `you@example.com` |
| `SMTP_HOST` | SMTP 主機 | `smtp.gmail.com`（預設） |
| `SMTP_PORT` | SMTP 埠（465 走 SSL） | `465`（預設） |
| `SMTP_USER` | 寄件帳號 | `you@gmail.com` |

> 部署若因區域不符失敗（錯誤訊息會指出 Firestore 資料庫所在區域），
> 改 `functions/index.js` 最上面的 `REGION` 常數再部署一次。

### 3. 驗證

不用等到隔天 09:00：
1. 到網站登入 → 頭像選單「回報問題」送一則測試訊息
2. Google Cloud console（Pick my card 專案）→ 搜尋 **Cloud Scheduler** →
   找到 `firebase-schedule-dailyFeedbackDigest-asia-east1` → 右邊 ⋮ → **強制執行（Force run）**
3. 一分鐘內應該收到一封「1 則新回饋」的信；再強制執行一次則不會再寄（已寄過）
4. 沒收到就看 log：

```bash
firebase functions:log --only dailyFeedbackDigest
```

log 會寫出每個管道是「送出成功」「因未設定而略過」還是「失敗＋原因」，以及「沒有新回饋，不寄送」。

## 常見狀況

- **email 進垃圾信件匣**：把寄件地址加入聯絡人，或改用自有網域的 SMTP。
- **Gmail 每日寄信上限**：一般帳號約 500 封/日，對回饋量而言不會碰到。
- **想改寄送時間**：改 `functions/index.js` 的 `schedule`（cron 格式，台北時區），再部署一次。

## 帳號與 Email 把關（guardSignup／guardEmails，2026-10-02 加入、10-03 改版）

實作在 `signup-guard.js`，測試 `tools/signup-guard-test.js`：
- `guardSignup`（註冊前）：拒絕新的 email／密碼註冊（新用戶改用 Email 連結或 Google）、拒絕拋棄式信箱、
  **同一個實體信箱只能有一個新帳號**（Gmail 忽略「.」與「+後綴」，正規化後雜湊存 `signupInboxes/`）
- `guardEmails`（Firebase 寄信前）：Firebase 內建的登入連結信一律擋（改由下面的 sendLoginLink 寄）；
  重設密碼信同一個信箱每天最多 3 封
- 不存原始 email／IP，只存雜湊；任何非預期錯誤一律放行
- 需要專案升級到 **Firebase Authentication with Identity Platform**（已於 2026-10-02 升級）。
  部署後到 Firebase console → Authentication → Settings → **Blocking functions** 確認
  「Before account creation」是 `guardSignup`（有「寄信前」選項的話選 `guardEmails`）

## Email 連結登入（sendLoginLink，2026-10-03）

網站「用 Email 連結登入／註冊」按鈕呼叫的函式，實作在 `login-link.js`，測試 `tools/login-link-test.js`：
- 強制 App Check（只有真網站能叫）；同一信箱每小時 3 封、每天 5 封，同一 IP 每小時 30 封
- 用 Admin SDK 產生登入連結，改成 `https://pickmycard.app/?start=1&mode=signIn&oobCode=…`，寄**中文信**
  （寄件者＝`MAIL_FROM` 參數，主旨「登入 Pick My Card」）；前端 `index.html` 完成登入
- 寄信用和每日摘要同一組 SMTP 參數

### 用 Resend 從自己的網域寄信（一次性設定）
1. Resend → Domains → Add domain：`pickmycard.app` → 照畫面把 DNS 紀錄加到 Cloudflare（Resend 有自動設定）→ 等 Verified
2. Resend → API Keys → 建立一把（權限 Sending access）並複製
3. Cloud Shell：
   ```bash
   cd ~/pick-my-card/functions
   npx firebase-tools functions:secrets:set SMTP_PASSWORD --project pick-my-card-28f2a   # 貼上 Resend API key
   grep NOTIFY_EMAIL_TO .env.pick-my-card-28f2a > /tmp/pmc-env
   printf 'SMTP_HOST=smtp.resend.com\nSMTP_PORT=465\nSMTP_USER=resend\nMAIL_FROM=noreply@pickmycard.app\n' >> /tmp/pmc-env
   mv /tmp/pmc-env .env.pick-my-card-28f2a && cat .env.pick-my-card-28f2a
   ```
4. `npx firebase-tools deploy --only functions --project pick-my-card-28f2a`
- Resend 免費方案約每天 100 封、每月 3,000 封（登入信＋每日摘要共用）
- 換寄件地址時，`js/quick-options-misc.js` 的 `LOGIN_MAIL_FROM` 要一起改（寄出後的提示會顯示它）

## 官方 Threads 最新動態（threadsFeedSync，2026-12-12）

首頁推薦活動底下的「官方 Threads 最新動態」資料來源。每天台北時間 03:23／09:23／15:23／21:23 各跑一次：

1. 用 Threads API 抓 @pickmycard_tw 最新的主貼文（不含回覆；略過轉發、略過內文含 `#站外` 的貼文），取最新 3 篇
2. 縮圖下載後縮成 144px webp，存到 Storage `public/threads/<貼文 id>.webp`（Meta 的圖片網址幾小時就過期，不能直接引用）
3. 寫 Firestore `public/threadsFeed`（前端讀這份；`firestore.rules` 的 `public/` 任何人可讀、沒有人能從前端寫）
4. 每天記一次追蹤者人數到 `public/threadsStats`（最多留 120 天），給 GA4「追蹤鈕點擊」對照趨勢
5. token 上次續期超過 7 天就自動續期（long-lived token 效期 60 天）；續期後的 token 存在 `_meta/threadsToken`（前端讀不到）
6. 抓貼文連續失敗超過 2 天 → 用上面同一組 Email／Webhook 寄提醒，之後每 7 天最多一封

- 程式碼：`functions/index.js`（排程）＋ `functions/threads-feed.js`（實作）
- 測試：`node tools/threads-sync-test.js`（假 API／假 Firestore／假 Storage，不連網、不用模擬器）
- 費用：一個月約 120 次執行、每次幾秒，遠低於免費額度；排程用掉 Cloud Scheduler 每月 3 個免費名額中的 1 個（另一個是 dailyFeedbackDigest）。前端每位捲到推薦活動的訪客讀 Firestore 1 次
- 失敗時網站停在上次成功的內容；最新一篇超過 60 天前端自動整塊隱藏

### 一次性設定：申請 Threads API token（約 30 分鐘）

> 這份步驟寫於 2026-12-12，參考 Meta 官方文件的搜尋摘要（當時的雲端環境連不到 developers.facebook.com）。
> Meta 後台常改版，**按鈕名稱對不上時以畫面為準**，卡住就把畫面截圖給 Claude。

**A. 建立 Meta App**
1. 用管理 @pickmycard_tw 的那個人的 Facebook 帳號登入 <https://developers.facebook.com/apps> → **建立應用程式（Create App）**
2. 用途（Use case）選 **存取 Threads API（Access the Threads API）**；商家資產組合可以不選
3. 建好後進 **用途（Use cases）→ 存取 Threads API → 自訂（Customize）**：
   - **權限（Permissions）**：確認有 `threads_basic`，再加上 `threads_manage_insights`（讀追蹤者人數）
   - **設定（Settings）**：記下 **Threads 應用程式編號（Threads app ID）** 和 **Threads 應用程式密鑰（Threads app secret）**。這組跟 App 本身的編號不一樣，換 token 要用這組
4. App 維持**開發模式**就好。只有 App 上有角色的帳號（下一步的測試者）會用，不需要送 Meta 審核

**B. 把 @pickmycard_tw 加成測試者**
1. App 後台 → **應用程式角色（App roles）→ 角色（Roles）→ 新增人員（Add People）→ 選 Threads 測試人員（Threads Tester）** → 輸入 `pickmycard_tw`
2. 用 @pickmycard_tw 登入 Threads（網站或 App）→ **設定 → 帳號 → 網站權限（Website permissions）→ 邀請（Invites）** → 接受
   - 沒接受的話 API 會回「The user has not accepted the invite to test the app」

**C. 產生 token**
1. 回到 **用途 → 存取 Threads API → 自訂 → 設定**，找 **使用者權杖產生器（User Token Generator）**，在 pickmycard_tw 那一列按 **產生權杖（Generate access token）**，登入授權後複製 token
   - 找不到產生器：告訴 Claude，改走 OAuth 授權網址那條路（多兩步）
2. 確認效期：把 token 貼到 <https://developers.facebook.com/tools/debug/accesstoken/>（存取權杖偵錯工具）
   - 效期約 60 天 → 已經是長效 token，跳到 D
   - 效期約 1 小時 → 一小時內在瀏覽器網址列打開下面這個網址（換成你的密鑰與 token），回應裡的 `access_token` 就是 60 天的長效 token：
     ```
     https://graph.threads.net/access_token?grant_type=th_exchange_token&client_secret=<Threads app secret>&access_token=<剛才的 token>
     ```
   - ⚠️ 這個網址含密鑰，打開後清掉瀏覽紀錄，不要貼進聊天或任何文件

**D. 存進 Secret Manager 並部署**
```bash
cd functions
npm install
firebase functions:secrets:set THREADS_ACCESS_TOKEN
firebase deploy --only functions:threadsFeedSync
```
- `secrets:set` 會叫你貼上 token（畫面不會顯示）
- 之後函式每 7 天自動續期，**不用再手動換**。只有函式停擺超過 60 天、token 過期時，才要重做 C、D（重設 secret 後函式會自動改用新的）

**E. 套用 Firestore 規則**：`firestore.rules` 新增了 `public/` 的「任何人可讀」規則，照 `FIRESTORE-RULES-README.md` 貼到 Firebase console。沒套用的話網站讀不到資料，Threads 區塊會一直藏著（不會壞掉其他功能）

**F. 驗證**
1. Google Cloud console → **Cloud Scheduler** → `firebase-schedule-threadsFeedSync-asia-east1` → ⋮ → **強制執行（Force run）**
2. Firebase console → Firestore → `public/threadsFeed` 應該出現 `posts`（3 篇）；Storage → `public/threads/` 應該有縮圖
3. 打開網站捲到推薦活動底下，應該看到「官方 Threads 最新動態」
4. 有問題看 log（log 裡的 token 一律遮成 `<token>`）：
```bash
firebase functions:log --only threadsFeedSync
```

### 不想上網站的貼文

內文加 `#站外`，函式就會跳過它（最多 6 小時後從網站消失）。⚠️ 這是靠「內文含有這幾個字」判斷：Threads 會把貼文的第一個 hashtag 變成主題標籤，如果之後發現 API 回傳的內文不含主題標籤，告訴 Claude 改判斷方式。
