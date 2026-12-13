// checkWatchlist「只取文件裡的一段」（section_start / section_end）＋ PDF 偵測的驗證腳本（2026-12-13）
//
// 跑法：node tools/test-watchlist-section.js  （零依賴，不用 npm install）
// 什麼時候要跑：改了 apps-script/watchlist-monitor.gs 的 extractSection_／findLoose_／isPdfResponse_、
//              checkWatchlist 的抓取快取（fetchCache），或 checkWatchlistConfig 的重複網址／PDF 檢查。
//
// 做法同 tools/test-watchlist-chunking.js：Apps Script 服務全換成假的，把 watchlist-monitor.gs 整份 eval 進來實跑。
//
// 守住的不變式：
//   1. 段落比對忽略空白（PDF 轉文字常在字中間插空白）；>> 逐段縮小範圍；結尾那句不含在段落裡
//   2. 找不到開頭／結尾 → 當成抓取失敗：不寫 last_snapshot、fail_streak +1、信裡講是哪一句
//   3. 段落在 45,000 字之後也取得到（先切段落、再截長度）
//   4. 同一網址好幾列，同一輪只抓一次
//   5. 直接抓到 PDF → 丟錯；fetch_via 留空時自動改走 Jina
//   6. 體檢：同網址不同段落（含一列整頁＋一列切段落）不算重複；.pdf 沒填 jina 要報

// 刻意不用 'use strict'：sloppy 模式的 eval 才會把受測檔的 function 宣告帶到這一層
const fs = require('fs');
const path = require('path');

global.PropertiesService = { getScriptProperties: () => {
  const st = global.__props || (global.__props = {});
  return { getProperty: k => (k in st ? st[k] : null), setProperty: (k, v) => { st[k] = String(v); },
    deleteProperty: k => { delete st[k]; } };
}};
global.ScriptApp = { getProjectTriggers: () => [], deleteTrigger: () => {},
  newTrigger: () => ({ timeBased: () => ({ after: () => ({ create: () => ({ getUniqueId: () => 'x' }) }) }) }) };
global.MailApp = { sendEmail: (to, subject, body) => mails.push({ subject, body }) };
global.Session = { getActiveUser: () => ({ getEmail: () => 'test@example.com' }) };
global.Utilities = { sleep: () => {} };
const alerts = [];
const mails = [];

function mkSheet(name, data) {
  return {
    getName: () => name,
    getDataRange: () => ({ getValues: () => data.map(r => r.slice()) }),
    getRange: (r, c) => ({
      setValue: v => { while (data[r - 1].length < c) data[r - 1].push(''); data[r - 1][c - 1] = v; },
      setValues: () => {}, setFontWeight: () => {}, setBackground: () => {},
      setBorder: () => {}, getValues: () => [[]], setWrap: () => {}
    }),
    getLastRow: () => data.length, getLastColumn: () => (data[0] || []).length,
    appendRow: r => data.push(r), setColumnWidth: () => {}, setFrozenRows: () => {},
    getMaxColumns: () => 30, insertColumnsAfter: () => {}
  };
}
let sheets = {};
global.SpreadsheetApp = {
  getActiveSpreadsheet: () => ({ getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = mkSheet(n, [])) }),
  getUi: () => ({ alert: (title, msg) => alerts.push(msg), ButtonSet: { OK: 'OK' } })
};

// 假文件：前面塞 5 萬字別的卡，eco 那段在 45,000 字之後（真實 PDF 第 58/112 頁的情況）
const filler = ('其他卡片條款 回饋 1% 循環利息 年費 ').repeat(2600);   // > 45,000 字
const AOV = '星展傳說對決聯名卡 基本回饋注意事項： 1. 活動期間 4. 不包含： 1) 歐洲地區實體商店刷卡消費 2) 各項代扣繳費用 ';
const ECO = '星展 eco 永續卡國內及國外一般消費 1% 現金積點回饋活動注意 事項： 1. 活動期間 4. 不包含： 1) 各項代扣繳費用 3) 儲值 ';
const DOC = '目錄 星展傳說對決聯名卡 星展eco永續卡 基本回饋注意事項 ' + AOV + '星展分期說明 ' + filler + ECO + '星展其他卡片 結尾';

let fetched = [];
let pdfMode = false;
global.UrlFetchApp = { fetch: (u) => {
  fetched.push(u);
  if (pdfMode && u.indexOf('https://r.jina.ai/') !== 0) {
    return { getResponseCode: () => 200, getContentText: () => '%PDF-1.7\n' + 'x'.repeat(500), getHeaders: () => ({ 'Content-Type': 'application/pdf' }) };
  }
  return { getResponseCode: () => 200, getContentText: () => DOC, getHeaders: () => ({}) };
}};

const SRC = path.join(__dirname, '..', 'apps-script', 'watchlist-monitor.gs');
eval(fs.readFileSync(SRC, 'utf8'));

let failed = 0;
const ok = (label, got, want) => {
  const pass = String(got) === String(want);
  if (!pass) failed++;
  console.log((pass ? '  ✅ ' : '  ❌ ') + label + ': ' + got + (pass ? '' : ' (應為 ' + want + ')'));
};
const throwsMsg = fn => { try { fn(); return ''; } catch (e) { return e.message; } };

console.log('=== 1. extractSection_ / findLoose_ ===');
ok('空白不算（原文「注意 事項」、填「注意事項」）',
  extractSection_(DOC, '星展 eco 永續卡國內及國外一般消費 1% 現金積點回饋活動注意事項', '星展其他卡片').indexOf('1) 各項代扣繳費用') > 0, true);
ok('結尾那句不含在段落裡', /星展其他卡片/.test(extractSection_(DOC, '星展eco永續卡國內及國外一般消費', '星展其他卡片')), false);
const aov = extractSection_(DOC, '星展傳說對決聯名卡 >> 基本回饋注意事項', '星展分期說明');
ok('>> 串接：跳過目錄裡的卡名，取到正文那段', aov.indexOf('歐洲地區實體商店') > 0 && aov.indexOf('目錄') < 0, true);
ok('沒用 >> 時取第一次出現（目錄）', extractSection_(DOC, '基本回饋注意事項', '星展傳說對決聯名卡 基本').indexOf('歐洲') < 0, true);
ok('找不到開頭 → 丟錯且講是哪一句', /section_start 找不到「不存在的標題」/.test(throwsMsg(() => extractSection_(DOC, '不存在的標題', ''))), true);
ok('找不到結尾 → 丟錯', /section_end 找不到/.test(throwsMsg(() => extractSection_(DOC, '星展傳說對決聯名卡', '不存在的結尾'))), true);
ok('結尾只在開頭之前出現 → 也算找不到', /section_end 找不到/.test(throwsMsg(() => extractSection_(DOC, '星展其他卡片', '目錄'))), true);
ok('正規式特殊字元照字面比', findLoose_('a(1%)+b', '(1%)+', 0).index, 1);
ok('只填結尾 → 從頭取到結尾前', extractSection_('甲乙丙丁', '', '丙'), '甲乙');

console.log('=== 2. checkWatchlist：同網址兩列各取一段 ===');
const PDF = 'https://example.com/Cardbook.pdf';
const H = ['card_id', 'bank', 'url', 'last_snapshot', 'last_checked', 'active', 'fetch_via', 'keywords', 'section_start', 'section_end'];
function setup(rows) {
  sheets = { '1-監控清單': mkSheet('1-監控清單', [H.slice()].concat(rows)), '2-變動通知': mkSheet('2-變動通知', []) };
  fetched = []; mails.length = 0; global.__props = {};
  return sheets['1-監控清單'];
}
function grid() { return sheets['1-監控清單'].getDataRange().getValues(); }
setup([
  ['dbs-eco', '星展', PDF, '', '', 'TRUE', 'jina', '一般消費', '星展 eco 永續卡國內及國外一般消費 1% 現金積點回饋活動注意事項', '星展其他卡片'],
  ['dbs-aov', '星展', PDF, '', '', 'TRUE', 'jina', '一般消費', '星展傳說對決聯名卡 >> 基本回饋注意事項', '星展分期說明'],
  ['dbs-x', '星展', PDF, '', '', 'TRUE', 'jina', '一般消費', '這句不存在', '']
]);
checkWatchlist();
let g = grid();
ok('三列同網址只抓一次', fetched.length, 1);
ok('走 Jina', fetched[0].indexOf('https://r.jina.ai/') === 0, true);
ok('eco 快照＝45,000 字之後的那段', g[1][3].indexOf('星展 eco 永續卡') === 0 && g[1][3].indexOf('儲值') > 0 && g[1][3].length < 200, true);
ok('aov 快照從最後一個 >> 錨點開始、只有自己的段落', g[2][3].indexOf('基本回饋注意事項') === 0 && g[2][3].indexOf('歐洲地區實體商店') > 0 && g[2][3].indexOf('eco') < 0, true);
ok('找不到開頭的列：不寫快照', g[3][3], '');
const failCol = g[0].indexOf('fail_streak');
ok('找不到開頭的列：fail_streak=1', failCol >= 0 ? g[3][failCol] : 'no col', 1);
ok('信裡講是哪一句找不到', mails.some(m => m.body.indexOf('section_start 找不到「這句不存在」') >= 0), true);

console.log('=== 3. PDF 偵測：直接抓到 PDF → 自動改走 Jina ===');
pdfMode = true;
setup([['dbs-eco', '星展', PDF, '', '', 'TRUE', '', '一般消費', '星展傳說對決聯名卡', '星展分期說明']]);
checkWatchlist();
g = grid();
ok('先直接抓、再走 Jina', fetched.length === 2 && fetched[1].indexOf('https://r.jina.ai/') === 0, true);
ok('快照不是亂碼', g[1][3].indexOf('星展傳說對決聯名卡') === 0, true);
ok('fetch_via=direct 時明講是 PDF', /這是 PDF 檔/.test(throwsMsg(() => fetchPageText_(PDF, 'direct'))), true);
pdfMode = false;

console.log('=== 4. 體檢 checkWatchlistConfig ===');
setup([
  ['', '星展', PDF, '', '', 'TRUE', 'jina', '一般消費', '星展 eco 永續卡', ''],
  ['', '星展', PDF, '', '', 'TRUE', 'jina', '一般消費', '星展傳說對決聯名卡', ''],
  ['', '星展', PDF, '', '', 'TRUE', '', '一般消費', '星展傳說 對決聯名卡', ''],
  ['', '星展', PDF, '', '', 'TRUE', 'jina', '', '', ''],
  ['', '星展', 'https://example.com/a.html', '', '', 'TRUE', '', '', '', ''],
  ['', '星展', 'https://example.com/a.html', '', '', 'TRUE', '', '', '', '']
]);
alerts.length = 0;
checkWatchlistConfig();
const msg = alerts.join('\n');
const blockOf = t => { const i = msg.indexOf(t); return i < 0 ? '' : msg.slice(i, msg.indexOf('【', i + 1) < 0 ? undefined : msg.indexOf('【', i + 1)); };
const dup = blockOf('url 重複');
ok('不同段落不算重複（第 2、3 列沒進重複名單）', /^\s*第 [23] 列/m.test(dup), false);
ok('段落只差空白算重複（第 4 列＝第 3 列）', /第 4 列 ＝ 第 3 列/.test(dup), true);
ok('一般網址重複照報（第 7 列＝第 6 列）', /第 7 列 ＝ 第 6 列/.test(dup), true);
ok('.pdf 沒填 jina 要報（第 4 列）', /第 4 列：fetch_via=留空/.test(blockOf('網址是 PDF')), true);
ok('一列整頁＋同網址別列切段落不算問題（第 5 列不在重複名單）', /^\s*第 5 列/m.test(dup), false);

console.log(failed ? '\n❌ ' + failed + ' 項未通過' : '\n✅ 全部通過');
process.exit(failed ? 1 : 0);
