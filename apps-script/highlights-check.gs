/**
 * 推薦活動（Highlights）每月檢查 — highlights-check.gs
 * 2026-12-02 新增；同日改版：拿掉官網快照比對、改成寫「活動截止日」＋試算表條件格式提醒（站長決定）。
 *
 * 為什麼存在：首頁的推薦活動是站長手寫、掛名推薦的。活動到期、active 卻還是 TRUE，網站就在推拿不到的回饋
 * （首頁到期當天會自己藏，見 js/home-ui.js isSpotlightActivityGone；這裡負責讓試算表也跟上）。
 *
 * 怎麼找到推薦對應的活動（同首頁 findSpotlightCardActivities）：
 *   Highlights 一列的 card_id → 網站目前的 cards.data 找到那張卡 → 在卡片的活動（cashbackRates）裡找
 *   「適用通路（items）」含這列 merchant 的活動：先找完全相同，找不到再找互相包含；merchant 剛好是
 *   快捷搜尋名稱（如「所有計程車」）就展開成它涵蓋的商家。忽略大小寫、空白，臺＝台。
 *
 * 每次執行（每月 1 號觸發器，或選單「推薦活動檢查：立即跑一次」）只寫資料檔 Highlights 的四種格子：
 *   ・`活動截止日`：對到的、還在效期內的活動裡最早的結束日（同首頁推薦卡顯示的期限）；沒有結束日寫「無期限」。
 *     這欄有條件格式：14 天內到期變黃、已過期變紅——每天打開試算表就看得到，不必等下次執行。
 *   ・`檢查結果`：⛔ 對到的活動全部已結束（同時把 active 改成 FALSE）；⚠️ 卡片／通路對不到、活動還沒開始；其餘 ✅。
 *   ・`檢查日期`。
 *   ・過期列的 `active`。
 *   **絕不刪列、不改其他欄**。active=FALSE 的列不檢查，三欄保留上次的內容（看得到當初為什麼停用）。
 *   有列被停用才寄信；其他提醒只留在試算表上（站長：「在 sheet 內提醒我就好」）。
 *
 * 2026-12-02 第一版另外比對 1-監控清單的官網快照文字，實跑 7 則 ⚠️ 大多是誤報（推薦寫「日本松本清」、
 * 官網寫「松本清」就對不上；「國外實體消費」這種分類說法官網根本不會出現），站長決定拿掉。
 *
 * 沿用的接縫：getCardsSheet_()（benefits-parser.gs，openById 資料檔）。
 * 離線測試：node tools/apps-script-tests/highlights-check-test.js
 */

const HL_CHECK_CONFIG = {
  dataUrl: 'https://pickmycard.app/cards.data', // 比對「網站目前的資料」，不是試算表還沒匯出的版本
  highlightsSheet: 'Highlights',                // 在資料檔
  statusHeader: '檢查結果',
  dateHeader: '檢查日期',
  deadlineHeader: '活動截止日',
  noDeadlineText: '無期限',
  remindDays: 14,        // 活動截止日在幾天內變黃（條件格式，試算表自己每天算）
  triggerHour: 9,        // 每月 1 號幾點跑（專案時區）
  timeZone: 'Asia/Taipei',
  colors: { stop: '#f8d7da', warn: '#fff3cd', ok: '#d4edda', soon: '#fff3cd', past: '#f8d7da' }
};

const HL_LEVEL_RANK = { ok: 0, warn: 2, stop: 3 };
const HL_ICON = { ok: '✅', warn: '⚠️', stop: '⛔' };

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
  const results = hlStep_('比對', function () { return hlCheckEvaluate_(cardsData, read.rows, todayIso); });
  hlStep_('寫回 Highlights', function () { hlWriteResults_(sheet, read, results, todayIso); });

  const summary = hlSummaryText_(results, read.rows, todayIso, sheet.getParent().getUrl());
  let note = '';
  if (results.some(function (r) { return r.disable; })) {
    try {
      const to = (typeof MONITOR_CONFIG !== 'undefined' && MONITOR_CONFIG.notifyEmail) || Session.getActiveUser().getEmail();
      if (to) MailApp.sendEmail(to, summary.subject, summary.body);
    } catch (e) {
      note += '\n⚠️ 通知信沒寄出：' + (e && e.message || e);
    }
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
      HL_CHECK_CONFIG.deadlineHeader + '」「' + HL_CHECK_CONFIG.statusHeader + '」欄。' + note);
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

/************** 核心判斷（純函式：不碰試算表，離線測試直接呼叫） **************/
// rows：[{ row, merchant, card_id }]（只有 active 的列）
// 回傳：[{ row, merchant, card_id, level: 'stop'|'warn'|'ok', disable, deadline: ISO｜'none'｜'', lines: [文字] }]
//   deadline：'none'＝對到的活動都沒有結束日；''＝對不到活動、不寫
function hlCheckEvaluate_(cardsData, rows, todayIso) {
  const cards = (cardsData && cardsData.cards) || [];
  const options = (cardsData && cardsData.quickSearchOptions) || [];
  return rows.map(function (h) {
    const out = { row: h.row, merchant: h.merchant, card_id: h.card_id, level: 'ok', disable: false, deadline: '', lines: [] };
    const add = function (level, text) {
      out.lines.push(HL_ICON[level] + ' ' + text);
      if (HL_LEVEL_RANK[level] > HL_LEVEL_RANK[out.level]) out.level = level;
    };

    const card = cards.find(function (c) { return c.id === h.card_id; });
    if (!card) { add('warn', '網站資料裡找不到卡片 id「' + h.card_id + '」'); return out; }
    if (!h.merchant) { add('warn', 'merchant 沒填'); return out; }

    const groups = hlFindGroups_(card, hlMerchantKeywords_(h.merchant, options));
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
      out.deadline = ended.map(function (b) { return b.end; }).sort().pop();
      out.disable = true;
      add('stop', '活動已在 ' + hlDisplayDate_(out.deadline) + ' 結束，已自動把 active 改成 FALSE。' +
        '活動有延長或換新的話，更新卡片資料、匯出後把 active 改回 TRUE');
      return out;
    }
    const pool = live.length ? live : upcoming;
    const ends = pool.map(function (b) { return b.end; }).filter(Boolean).sort();
    out.deadline = ends.length ? ends[0] : 'none';
    if (live.length === 0) {
      const first = upcoming.map(function (b) { return b.start; }).sort()[0];
      add('warn', '活動 ' + hlDisplayDate_(first) + ' 才開始（網站只顯示 30 天內開始的活動）');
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

/************** 寫回 Highlights：只動 活動截止日／檢查結果／檢查日期／過期列的 active **************/
function hlWriteResults_(sheet, read, results, todayIso) {
  const headers = read.headers.slice();
  const colOf = function (name) {
    let c = headers.indexOf(name) + 1;
    if (!c) { headers.push(name); c = headers.length; sheet.getRange(1, c).setValue(name); }
    return c;
  };
  const deadlineCol = colOf(HL_CHECK_CONFIG.deadlineHeader);
  const statusCol = colOf(HL_CHECK_CONFIG.statusHeader);
  const dateCol = colOf(HL_CHECK_CONFIG.dateHeader);

  results.forEach(function (r) {
    const dl = sheet.getRange(r.row, deadlineCol);
    if (r.deadline === 'none') {
      dl.setValue(HL_CHECK_CONFIG.noDeadlineText);
    } else if (r.deadline) {
      const p = r.deadline.split('-').map(Number);
      dl.setValue(new Date(p[0], p[1] - 1, p[2], 12)).setNumberFormat('yyyy/m/d'); // 中午：避開時區把日期推前一天
    } else {
      dl.setValue('');
    }
    const cell = sheet.getRange(r.row, statusCol);
    cell.setValue(r.lines.length ? r.lines.join('\n') : HL_ICON.ok + ' 正常');
    cell.setBackground(HL_CHECK_CONFIG.colors[r.level]);
    sheet.getRange(r.row, dateCol).setValue(todayIso);
    if (r.disable) sheet.getRange(r.row, read.activeCol).setValue(false);
  });
  hlEnsureDeadlineFormatting_(sheet, deadlineCol);
}

// 活動截止日的條件格式：已過期紅、remindDays 天內黃。試算表每天自己用 TODAY() 重算。
// 每次執行先拿掉「只套在這一欄」的舊規則再加回去，不會越疊越多；其他欄的規則不動。
function hlEnsureDeadlineFormatting_(sheet, col) {
  const range = sheet.getRange(2, col, Math.max(sheet.getMaxRows() - 1, 1), 1);
  const a1 = range.getA1Notation().split(':')[0];
  const keep = sheet.getConditionalFormatRules().filter(function (rule) {
    return !rule.getRanges().every(function (rg) { return rg.getColumn() === col && rg.getNumColumns() === 1; });
  });
  const past = SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=AND(ISNUMBER(' + a1 + '),' + a1 + '<TODAY())')
    .setBackground(HL_CHECK_CONFIG.colors.past).setRanges([range]).build();
  const soon = SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=AND(ISNUMBER(' + a1 + '),' + a1 + '-TODAY()<=' + HL_CHECK_CONFIG.remindDays + ')')
    .setBackground(HL_CHECK_CONFIG.colors.soon).setRanges([range]).build();
  sheet.setConditionalFormatRules(keep.concat([past, soon]));
}

/************** 通知信（只在有列被停用時寄） **************/
function hlSummaryText_(results, rows, todayIso, sheetUrl) {
  const by = { stop: [], warn: [], ok: [] };
  results.forEach(function (r) { by[r.level].push(r); });
  const soon = results.filter(function (r) {
    return r.deadline && r.deadline !== 'none' && r.level !== 'stop' &&
      hlDaysBetween_(todayIso, r.deadline) <= HL_CHECK_CONFIG.remindDays;
  });
  const subject = ('【推薦活動月檢 ' + todayIso + '】' +
    (by.stop.length ? '⛔ ' + by.stop.length + ' 則已停用 ' : '') +
    (by.warn.length ? '⚠️ ' + by.warn.length + ' 則要確認 ' : '') +
    (soon.length ? '📅 ' + soon.length + ' 則 ' + HL_CHECK_CONFIG.remindDays + ' 天內到期 ' : '') +
    (!by.stop.length && !by.warn.length && !soon.length ? '✅ 沒有要處理的' : '')).trim();
  const block = function (title, list) {
    if (!list.length) return '';
    return '\n' + title + '\n' + list.map(function (r) {
      return '・第 ' + r.row + ' 列　' + r.merchant + '／' + r.card_id + '\n' +
        r.lines.map(function (l) { return '　　' + l; }).join('\n');
    }).join('\n') + '\n';
  };
  const body = [
    '共檢查 ' + rows.length + ' 則 active 的推薦活動（比對網站目前的 cards.data）。',
    block('⛔ 已停用（active 改成 FALSE，資料列都還在）', by.stop) +
    block('⚠️ 要確認', by.warn),
    '處理方式：更新卡片資料並匯出後，把 Highlights 的 active 改回 TRUE。快到期的活動看「' +
      HL_CHECK_CONFIG.deadlineHeader + '」欄的顏色（黃＝' + HL_CHECK_CONFIG.remindDays + ' 天內到期、紅＝已過期）。',
    '試算表：' + sheetUrl
  ].join('\n');
  return { subject: subject, body: body };
}
