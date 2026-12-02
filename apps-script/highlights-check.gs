/**
 * 推薦活動（Highlights）每月檢查 — highlights-check.gs（2026-12-02 新增）
 *
 * 為什麼存在：首頁的推薦活動是站長手寫、掛名推薦的。銀行提早下架或活動到期、
 * Highlights 的 active 卻還是 TRUE，網站就在推一個拿不到的回饋。這支每月 1 號跑一次：
 *
 *   ① 資料層（確定的）：用「網站目前的 cards.data」找這張卡在這個通路的活動，看還在不在效期內。
 *      所有對到的活動都已結束 → active 改成 FALSE（⛔）。還沒開始、對不到通路 → ⚠️。30 天內到期 → ℹ️。
 *   ② 官網層（提示用）：讀「1-監控清單」的 last_snapshot（權益監控每週抓的官網文字，這裡不另外抓），
 *      用關鍵字比對通路名稱與回饋率還在不在頁面上。找不到只標 ⚠️／ℹ️，不停用。
 *
 * 寫入範圍（站長 2026-12-02 定的界線）：
 *   ・只寫資料檔「PMC 管理系統」的 Highlights 工作表，只動三種格子：
 *     `檢查結果`、`檢查日期`（沒有這兩欄會自動加在最右邊）與「已過期列」的 `active`。
 *   ・**絕不刪列、不改其他欄位**。active=FALSE 的列不檢查，檢查結果保留上次的內容（看得到當初為什麼停用）。
 *   ・站長更新活動後把 active 改回 TRUE 就恢復；不想等下個月可以從選單手動跑一次。
 *
 * 沿用的接縫：getCardsSheet_()（benefits-parser.gs，openById 資料檔），
 * 通知信收件人同權益監控（MONITOR_CONFIG.notifyEmail 留空＝寄給自己）。
 *
 * 安裝：選單「🤖 權益自動化 → 其他工具 → 推薦活動檢查：立即跑一次」，跑完會順便設好每月 1 號的排程。
 * 離線測試：node tools/apps-script-tests/highlights-check-test.js
 */

const HL_CHECK_CONFIG = {
  dataUrl: 'https://pickmycard.app/cards.data', // 比對「網站目前的資料」，不是試算表還沒匯出的版本
  highlightsSheet: 'Highlights',                // 在資料檔
  watchlistSheet: '1-監控清單',                  // 在自動化檔（本檔）
  statusHeader: '檢查結果',
  dateHeader: '檢查日期',
  soonDays: 30,          // 最早一檔活動在幾天內到期就提醒（ℹ️，不是 ⚠️）
  staleSnapshotDays: 21, // 官網快照超過幾天沒更新就註明
  triggerHour: 9,        // 每月 1 號幾點跑（專案時區）
  timeZone: 'Asia/Taipei',
  colors: { stop: '#f8d7da', warn: '#fff3cd', info: null, ok: '#d4edda' }
};

const HL_LEVEL_RANK = { ok: 0, info: 1, warn: 2, stop: 3 };
const HL_ICON = { ok: '✅', info: 'ℹ️', warn: '⚠️', stop: '⛔' };

/************** 主程式（觸發器叫醒的就是它） **************/
function checkHighlights() {
  const todayIso = Utilities.formatDate(new Date(), HL_CHECK_CONFIG.timeZone, 'yyyy-MM-dd');
  // 每一步包一層標籤（2026-12-02：第一次實跑只得到 Google 的「server error occurred」，看不出哪一步壞）
  const cardsData = hlStep_('讀網站的 cards.data', hlFetchCardsData_);
  const sheet = hlStep_('開資料檔的 Highlights 工作表', function () {
    const sh = getCardsSheet_().getParent().getSheetByName(HL_CHECK_CONFIG.highlightsSheet);
    if (!sh) throw new Error('資料檔裡找不到「' + HL_CHECK_CONFIG.highlightsSheet + '」工作表');
    return sh;
  });
  const read = hlStep_('讀 Highlights 的內容', function () { return hlReadHighlightRows_(sheet); });
  const snapshots = hlStep_('讀 1-監控清單的官網快照', hlBuildSnapshotIndex_);
  const results = hlStep_('比對', function () { return hlCheckEvaluate_(cardsData, read.rows, snapshots, todayIso); });
  hlStep_('寫回 Highlights', function () { hlWriteResults_(sheet, read, results, todayIso); });

  const summary = hlSummaryText_(results, read.rows, todayIso, sheet.getParent().getUrl());
  let note = '';
  try {
    const to = (typeof MONITOR_CONFIG !== 'undefined' && MONITOR_CONFIG.notifyEmail) || Session.getActiveUser().getEmail();
    if (to) MailApp.sendEmail(to, summary.subject, summary.body);
  } catch (e) {
    note += '\n⚠️ 通知信沒寄出：' + (e && e.message || e);
  }
  // 每月 1 號的排程：手動跑一次就順便設好（2026-12-02 站長要求拿掉獨立的「啟用」按鈕）。
  // 失敗不影響檢查本身，只在視窗裡註明
  try {
    if (hlEnsureMonthlyTrigger_()) note += '\n已設定每月 1 號自動檢查。';
  } catch (e) {
    note += '\n⚠️ 每月 1 號的自動排程沒設成功：' + (e && e.message || e);
  }
  try {
    SpreadsheetApp.getUi().alert(summary.subject + '\n\n結果寫在資料檔 Highlights 工作表的「' +
      HL_CHECK_CONFIG.statusHeader + '」欄。' + note);
  } catch (e) { /* 觸發器執行時沒有 UI，略過 */ }
  return results;
}

function hlStep_(label, fn) {
  try {
    return fn();
  } catch (e) {
    throw new Error('推薦活動檢查在「' + label + '」這一步失敗：' + (e && e.message || e));
  }
}

/************** 每月 1 號的觸發器：沒有才建，已經有就不動（不會變兩個） **************/
// 回傳 true＝這次新建。時區用專案設定（不另外指定 inTimezone，減少一個會出錯的呼叫）
function hlEnsureMonthlyTrigger_() {
  const exists = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === 'checkHighlights';
  });
  if (exists) return false;
  ScriptApp.newTrigger('checkHighlights').timeBased().onMonthDay(1).atHour(HL_CHECK_CONFIG.triggerHour).create();
  return true;
}

/************** 讀網站目前的 cards.data（base64 JSON） **************/
function hlFetchCardsData_() {
  const res = UrlFetchApp.fetch(HL_CHECK_CONFIG.dataUrl + '?t=' + Date.now(), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) {
    throw new Error('讀不到網站的 cards.data（HTTP ' + res.getResponseCode() + '），這次沒有檢查也沒有改任何東西');
  }
  const json = Utilities.newBlob(Utilities.base64Decode(res.getContentText().trim())).getDataAsString('UTF-8');
  const data = JSON.parse(json);
  if (!data || !Array.isArray(data.cards)) throw new Error('cards.data 格式不對（沒有 cards 陣列），這次沒有檢查也沒有改任何東西');
  return data;
}

/************** 讀 Highlights：只回傳 active 的列給檢查，欄位位置一併記下 **************/
function hlReadHighlightRows_(sheet) {
  const values = sheet.getDataRange().getValues();
  const headers = (values[0] || []).map(function (h) { return String(h).trim(); });
  const col = function (name) { return headers.indexOf(name); };
  const c = { merchant: col('merchant'), rate: col('rate'), card_id: col('card_id'), active: col('active') };
  if (c.merchant < 0 || c.card_id < 0 || c.active < 0) {
    throw new Error('Highlights 第一列找不到 merchant／card_id／active 欄，這次沒有檢查也沒有改任何東西');
  }
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    const merchant = String(r[c.merchant] || '').trim();
    const cardId = String(r[c.card_id] || '').trim();
    if (!merchant && !cardId) continue; // 空行，同 readHighlights
    const a = r[c.active];
    if (!(a === true || String(a).toUpperCase() === 'TRUE')) continue; // 停用中的列不檢查
    rows.push({ row: i + 1, merchant: merchant, card_id: cardId, rate: c.rate >= 0 ? r[c.rate] : '' });
  }
  return { headers: headers, activeCol: c.active + 1, rows: rows, lastRow: values.length };
}

/************** 讀「1-監控清單」的快照，歸到卡片身上（只讀不寫） **************/
// 同 register-link-finder.gs 的 regLinkBuildSnapshotIndex_，另外帶 last_checked、只收 active 的列。
function hlBuildSnapshotIndex_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HL_CHECK_CONFIG.watchlistSheet);
  if (!sheet) return {};
  const data = sheet.getDataRange().getValues();
  if (data.length < 2) return {};
  const h = data[0].map(function (x) { return String(x).trim(); });
  const cSnap = h.indexOf('last_snapshot'), cId = h.indexOf('card_id'), cCards = h.indexOf('cards');
  const cUrl = h.indexOf('url'), cChecked = h.indexOf('last_checked'), cActive = h.indexOf('active');
  if (cSnap < 0) return {};
  const byCard = {};
  for (let i = 1; i < data.length; i++) {
    if (cActive >= 0) {
      const a = data[i][cActive];
      if (!(a === true || String(a).toUpperCase() === 'TRUE')) continue;
    }
    const text = String(data[i][cSnap] || '').trim();
    if (!text) continue;
    const ids = [];
    if (cId >= 0 && String(data[i][cId] || '').trim()) ids.push(String(data[i][cId]).trim());
    if (cCards >= 0) {
      String(data[i][cCards] || '').split(/[,，、]/).forEach(function (x) {
        const t = x.trim();
        if (t && ids.indexOf(t) < 0) ids.push(t);
      });
    }
    const checked = cChecked >= 0 ? data[i][cChecked] : '';
    const snap = {
      url: cUrl >= 0 ? String(data[i][cUrl] || '').trim() : '',
      text: text,
      checkedIso: checked instanceof Date
        ? Utilities.formatDate(checked, HL_CHECK_CONFIG.timeZone, 'yyyy-MM-dd')
        : hlToIso_(String(checked || '').trim().split(/[ T]/)[0])
    };
    ids.forEach(function (id) { (byCard[id] = byCard[id] || []).push(snap); });
  }
  return byCard;
}

/************** 核心判斷（純函式：不碰試算表，離線測試直接呼叫） **************/
// rows：[{ row, merchant, card_id, rate }]（只有 active 的列）
// snapshotsByCard：{ card_id: [{ url, text, checkedIso }] }
// 回傳：[{ row, level: 'stop'|'warn'|'info'|'ok', disable: bool, lines: [文字] }]
function hlCheckEvaluate_(cardsData, rows, snapshotsByCard, todayIso) {
  const cards = (cardsData && cardsData.cards) || [];
  const options = (cardsData && cardsData.quickSearchOptions) || [];
  return rows.map(function (h) {
    const out = { row: h.row, merchant: h.merchant, card_id: h.card_id, level: 'ok', disable: false, lines: [] };
    const add = function (level, text) {
      out.lines.push(HL_ICON[level] + ' ' + text);
      if (HL_LEVEL_RANK[level] > HL_LEVEL_RANK[out.level]) out.level = level;
    };

    const card = cards.find(function (c) { return c.id === h.card_id; });
    if (!card) { add('warn', '網站資料裡找不到卡片 id「' + h.card_id + '」'); return out; }
    if (!h.merchant) { add('warn', 'merchant 沒填'); return out; }

    const keywords = hlMerchantKeywords_(h.merchant, options);
    const groups = hlFindGroups_(card, keywords);
    if (groups.length === 0) {
      add('warn', '卡片資料裡找不到「' + h.merchant + '」的活動，網站上這則不會顯示。請確認通路名稱，或活動已從卡片資料移除');
      return out;
    }

    const live = [], upcoming = [], ended = [];
    groups.forEach(function (g) {
      const b = hlPeriodBounds_(g);
      const st = (!b.start && !b.end) ? 'always'
        : (b.end && todayIso > b.end) ? 'expired'
        : (b.start && todayIso < b.start) ? 'upcoming' : 'active';
      if (st === 'expired') ended.push(b); else if (st === 'upcoming') upcoming.push(b); else live.push(b);
    });

    if (live.length === 0 && upcoming.length === 0) {
      const last = ended.map(function (b) { return b.end; }).sort().pop();
      out.disable = true;
      add('stop', '活動已在 ' + hlDisplayDate_(last) + ' 結束，已自動把 active 改成 FALSE。' +
        '活動有延長或換新的話，更新卡片資料、匯出後把 active 改回 TRUE');
      return out;
    }
    if (live.length === 0) {
      const first = upcoming.map(function (b) { return b.start; }).sort()[0];
      add('warn', '活動 ' + hlDisplayDate_(first) + ' 才開始（網站只顯示 30 天內開始的活動）');
    } else {
      const ends = live.map(function (b) { return b.end; }).filter(Boolean).sort();
      if (ends.length) {
        const days = hlDaysBetween_(todayIso, ends[0]);
        if (days <= HL_CHECK_CONFIG.soonDays) {
          // 只是 ℹ️：到期當天網站會自己藏（js/home-ui.js isSpotlightActivityGone），不會變成錯誤資訊。
          // 季底／年底大量活動同一天到期，標 ⚠️ 會把真正要處理的列淹掉（2026-12 實測 22 則有 18 則 12/31 到期）
          add('info', '最早一檔活動 ' + hlDisplayDate_(ends[0]) + ' 到期（剩 ' + (days + 1) + ' 天），記得看銀行有沒有續辦');
        }
      }
    }

    // ② 官網快照：只在活動還有效時看（已停用的列不必再看官網）
    const snaps = (snapshotsByCard && snapshotsByCard[h.card_id]) || [];
    if (snaps.length === 0) {
      add('info', '監控清單沒有這張卡的官網快照，無法比對官網');
      return out;
    }
    const norm = snaps.map(function (s) { return hlNorm_(s.text); });
    const hasMerchant = norm.some(function (t) {
      return keywords.some(function (k) { return k.length >= 2 && t.indexOf(k) >= 0; });
    });
    if (!hasMerchant) {
      add('warn', '官網快照找不到「' + h.merchant + '」，活動可能已下架或改名，請到官網確認：' +
        snaps.map(function (s) { return s.url; }).filter(Boolean).join(' '));
    } else {
      const rateText = hlRateText_(h.rate);
      if (rateText && !norm.some(function (t) { return t.indexOf(rateText + '%') >= 0 || t.indexOf(rateText + '％') >= 0; })) {
        add('info', '官網快照沒看到「' + rateText + '%」（推薦的回饋率是多檔疊加的話可以忽略）');
      }
    }
    const newest = snaps.map(function (s) { return s.checkedIso; }).filter(Boolean).sort().pop();
    if (newest && hlDaysBetween_(newest, todayIso) > HL_CHECK_CONFIG.staleSnapshotDays) {
      add('info', '官網快照是 ' + hlDisplayDate_(newest) + ' 抓的，可能不是最新');
    }
    return out;
  });
}

// 通路關鍵字：merchant 剛好是快捷搜尋的 displayName（如「所有計程車」）就展開成它的 merchants，
// 同 js/home-ui.js findSpotlightCardActivities。
function hlMerchantKeywords_(merchant, options) {
  const m = hlNorm_(merchant);
  const opt = (options || []).find(function (o) { return o && o.displayName && hlNorm_(o.displayName) === m; });
  const list = (opt && Array.isArray(opt.merchants) && opt.merchants.length) ? opt.merchants : [merchant];
  const out = [];
  list.forEach(function (k) { const n = hlNorm_(k); if (n && out.indexOf(n) < 0) out.push(n); });
  return out;
}

// 卡片 cashbackRates 裡涵蓋這些關鍵字的活動（含已過期的，才分得出「過期」與「對不到」）。
// 先找完全相同的 item，找不到再退一步用「互相包含」，同前端的兩段式比對。
function hlFindGroups_(card, keywords) {
  const rates = Array.isArray(card.cashbackRates) ? card.cashbackRates : [];
  const itemsOf = function (g) {
    return (Array.isArray(g.items) ? g.items : []).map(hlNorm_).filter(function (x) { return x.length >= 2; });
  };
  const keys = keywords.filter(function (k) { return k.length >= 2; });
  let hit = rates.filter(function (g) {
    return itemsOf(g).some(function (it) { return keys.indexOf(it) >= 0; });
  });
  if (hit.length === 0) {
    hit = rates.filter(function (g) {
      return itemsOf(g).some(function (it) {
        return keys.some(function (k) { return it.indexOf(k) >= 0 || k.indexOf(it) >= 0; });
      });
    });
  }
  return hit;
}

// periodStart/periodEnd 可能缺，從 period（"YYYY/M/D~YYYY/M/D"）補；同 js/core-utils.js backfillPeriodBounds
function hlPeriodBounds_(g) {
  let start = hlToIso_(g.periodStart), end = hlToIso_(g.periodEnd);
  if (typeof g.period === 'string' && g.period.indexOf('~') >= 0) {
    const parts = g.period.split('~');
    if (!start) start = hlToIso_(parts[0].trim());
    if (!end) end = hlToIso_(parts[1].trim());
  }
  return { start: start, end: end };
}

function hlToIso_(s) {
  s = String(s || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/);
  if (!m) return '';
  return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
}

function hlDisplayDate_(iso) {
  if (!iso) return '（日期不明）';
  const p = iso.split('-');
  return p[0] + '/' + Number(p[1]) + '/' + Number(p[2]);
}

function hlDaysBetween_(fromIso, toIso) {
  const d = function (iso) { const p = iso.split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); };
  return Math.round((d(toIso) - d(fromIso)) / 86400000);
}

function hlNorm_(s) {
  return String(s || '').toLowerCase().replace(/臺/g, '台').replace(/\s+/g, '');
}

function hlRateText_(rate) {
  const n = parseFloat(rate);
  return (isNaN(n) || n <= 0) ? '' : String(n);
}

/************** 寫回 Highlights：只動 檢查結果／檢查日期／已過期列的 active **************/
function hlWriteResults_(sheet, read, results, todayIso) {
  let statusCol = read.headers.indexOf(HL_CHECK_CONFIG.statusHeader) + 1;
  let dateCol = read.headers.indexOf(HL_CHECK_CONFIG.dateHeader) + 1;
  let lastCol = read.headers.length;
  if (!statusCol) { statusCol = ++lastCol; sheet.getRange(1, statusCol).setValue(HL_CHECK_CONFIG.statusHeader); }
  if (!dateCol) { dateCol = ++lastCol; sheet.getRange(1, dateCol).setValue(HL_CHECK_CONFIG.dateHeader); }

  results.forEach(function (r) {
    const text = r.lines.length ? r.lines.join('\n') : HL_ICON.ok + ' 正常';
    const cell = sheet.getRange(r.row, statusCol);
    cell.setValue(text);
    cell.setBackground(HL_CHECK_CONFIG.colors[r.level]);
    sheet.getRange(r.row, dateCol).setValue(todayIso);
    if (r.disable) sheet.getRange(r.row, read.activeCol).setValue(false);
  });
}

/************** 通知信 **************/
function hlSummaryText_(results, rows, todayIso, sheetUrl) {
  const by = { stop: [], warn: [], info: [], ok: [] };
  results.forEach(function (r) { by[r.level].push(r); });
  const subject = ('【推薦活動月檢 ' + todayIso + '】' +
    (by.stop.length ? '⛔ ' + by.stop.length + ' 則已停用 ' : '') +
    (by.warn.length ? '⚠️ ' + by.warn.length + ' 則要確認 ' : '') +
    (!by.stop.length && !by.warn.length ? '✅ 沒有要處理的 ' : '') +
    (by.info.length ? 'ℹ️ ' + by.info.length + ' 則參考' : '')).trim();
  const block = function (title, list) {
    if (!list.length) return '';
    return '\n' + title + '\n' + list.map(function (r) {
      return '・第 ' + r.row + ' 列　' + r.merchant + '／' + r.card_id + '\n' +
        r.lines.map(function (l) { return '　　' + l; }).join('\n');
    }).join('\n') + '\n';
  };
  const body = [
    '共檢查 ' + rows.length + ' 則 active 的推薦活動（比對網站目前的 cards.data 與 1-監控清單的官網快照）。',
    '⛔ 已過期、已自動停用：' + by.stop.length + '　⚠️ 要確認：' + by.warn.length +
      '　ℹ️ 參考：' + by.info.length + '　✅ 正常：' + by.ok.length,
    block('⛔ 已停用（active 改成 FALSE，資料列都還在）', by.stop) +
    block('⚠️ 要確認', by.warn) +
    block('ℹ️ 參考', by.info),
    '處理方式：更新卡片資料並匯出後，把 Highlights 的 active 改回 TRUE。不想等下個月，' +
      '可以用「🤖 權益自動化 → 其他工具 → 推薦活動檢查：立即跑一次」重新檢查。',
    '試算表：' + sheetUrl
  ].join('\n');
  return { subject: subject, body: body };
}
