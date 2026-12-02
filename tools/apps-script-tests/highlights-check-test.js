#!/usr/bin/env node
// 推薦活動月檢（apps-script/highlights-check.gs）離線測試。
// 用假的 Apps Script 服務在 Node vm 裡載入；不連 Google、不抓網站。
//   1. 判斷邏輯（hlCheckEvaluate_）：過期／快到期／未開始／對不到／官網快照比對
//   2. 寫回（checkHighlights 端到端）：只動「檢查結果／檢查日期／過期列的 active」，不刪列、不改其他欄
//   3. 跟前端對照：用 repo 的 cards.data，前端會藏起來的推薦（isSpotlightActivityGone），
//      月檢不能說「正常」——兩邊對「活動還在不在」的判斷要一致
// 用法：node tools/apps-script-tests/highlights-check-test.js   （全過 exit 0）
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..', '..');
let failed = 0, passed = 0;
function ok(c, m) { if (c) passed++; else { failed++; console.error('  ✗ ' + m); } }
function eq(a, b, m) { ok(JSON.stringify(a) === JSON.stringify(b), m + '\n      期望 ' + JSON.stringify(b) + '\n      實際 ' + JSON.stringify(a)); }

function makeSheet(grid, name) {
  const log = [];
  const width = () => Math.max(...grid.map(r => r.length));
  const sheet = {
    grid, log,
    getName: () => name,
    getDataRange: () => sheet.getRange(1, 1, grid.length, width()),
    getParent: () => sheet._parent,
    getRange: (r, c, nr, nc) => {
      nr = nr || 1; nc = nc || 1;
      return {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => {
          const v = (grid[r - 1 + i] || [])[c - 1 + j]; return v === undefined ? '' : v; })),
        setValue: (v) => { log.push(`set ${r},${c}=${JSON.stringify(v)}`); while (grid[r - 1].length < c) grid[r - 1].push(''); grid[r - 1][c - 1] = v; },
        setBackground: (v) => { log.push(`bg ${r},${c}=${v}`); },
      };
    },
  };
  return sheet;
}

function load(opts) {
  opts = opts || {};
  const mails = [];
  const triggers = opts.triggers || [];
  const ctx = {
    Utilities: {
      formatDate: (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d),
      base64Decode: s => Buffer.from(s, 'base64'),
      newBlob: b => ({ getDataAsString: () => Buffer.from(b).toString('utf8') }),
    },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => Buffer.from(JSON.stringify(opts.cardsData || { cards: [] })).toString('base64') }) },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ getSheetByName: n => (opts.autoSheets || {})[n] || null }),
      getUi: () => { throw new Error('no ui'); },
    },
    MailApp: { sendEmail: (to, s, b) => mails.push({ to, s, b }) },
    ScriptApp: {
      getProjectTriggers: () => triggers.map(h => ({ getHandlerFunction: () => h })),
      newTrigger: h => { const b = { timeBased: () => b, onMonthDay: () => b, atHour: () => b, create: () => { if (opts.triggerFails) throw new Error('server error'); triggers.push(h); } }; return b; },
    },
    Session: { getActiveUser: () => ({ getEmail: () => 'me@example.com' }) },
    getCardsSheet_: () => ({ getParent: () => opts.dataSs }),
    console, Date,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'apps-script', 'highlights-check.gs'), 'utf8'), ctx);
  ctx.mails = mails;
  ctx.triggers = triggers;
  return ctx;
}

// ---------- 1. 判斷邏輯 ----------
console.log('1. 判斷邏輯');
const TODAY = '2026-12-01';
const data = {
  quickSearchOptions: [{ displayName: '所有計程車', merchants: ['台灣大車隊', 'Uber'] }],
  cards: [
    { id: 'a', cashbackRates: [
      { items: ['全聯'], rate: 5, periodStart: '2026-01-01', periodEnd: '2026-11-30' },     // 過期
      { items: ['蝦皮購物'], rate: 3, period: '2026/1/1~2027/6/30' },                       // 只有 period 字串
      { items: ['momo購物網'], rate: 4, periodStart: '2026-10-01', periodEnd: '2026-12-15' }, // 快到期
      { items: ['台灣大車隊'], rate: 2 },                                                     // 無期限
      { items: ['新光三越'], rate: 6, periodStart: '2027-01-10', periodEnd: '2027-03-31' },  // 未開始
      { items: ['臺灣高鐵'], rate: 3, periodEnd: '2027-12-31' },
    ] },
  ],
};
const snaps = { a: [{ url: 'https://bank/a', text: '蝦皮 購物 3 % 回饋…momo購物網 4% 台灣大車隊 台灣高鐵', checkedIso: '2026-11-28' }] };
const rows = [
  { row: 2, merchant: '全聯', card_id: 'a', rate: 5 },
  { row: 3, merchant: '蝦皮購物', card_id: 'a', rate: 3 },
  { row: 4, merchant: 'momo購物網', card_id: 'a', rate: 4 },
  { row: 5, merchant: '所有計程車', card_id: 'a', rate: 2 },
  { row: 6, merchant: '新光三越', card_id: 'a', rate: 6 },
  { row: 7, merchant: '家樂福', card_id: 'a', rate: 1 },
  { row: 8, merchant: '全聯', card_id: 'zz', rate: 5 },
  { row: 9, merchant: '台灣高鐵', card_id: 'a', rate: 8.5 },
];
const g = load();
const res = g.hlCheckEvaluate_(data, rows, snaps, TODAY);
const at = r => res.find(x => x.row === r);
eq([at(2).level, at(2).disable], ['stop', true], '全部活動過期 → ⛔ 並停用');
ok(/2026\/11\/30 結束/.test(at(2).lines[0]), '停用訊息寫出結束日');
eq([at(3).level, at(3).disable], ['ok', false], '只有 period 字串、官網有通路與 3% → ✅（空白不影響比對）');
eq([at(4).level, at(4).disable], ['info', false], '30 天內到期 → 只是 ℹ️（網站到期當天自己藏）');
ok(/2026\/12\/15 到期（剩 15 天）/.test(at(4).lines.join()), '到期提醒天數含當天');
eq(at(5).level, 'info', '快捷搜尋展開成台灣大車隊：對得到；官網沒有「2%」→ 只是 ℹ️');
ok(/2%/.test(at(5).lines.join()), 'ℹ️ 訊息帶回饋率');
eq([at(6).level, at(6).disable], ['warn', false], '還沒開始 → ⚠️ 不停用');
eq([at(7).level, at(7).disable], ['warn', false], '通路對不到 → ⚠️ 不停用（可能是名稱問題）');
eq([at(8).level, at(8).disable], ['warn', false], '卡片 id 不存在 → ⚠️ 不停用');
eq(at(9).level, 'info', '臺／台視為同字；8.5% 對不到只是 ℹ️');

const noSnap = g.hlCheckEvaluate_(data, [rows[1]], {}, TODAY)[0];
eq(noSnap.level, 'info', '監控清單沒有這張卡 → ℹ️');
const gone = g.hlCheckEvaluate_(data, [rows[1]], { a: [{ url: 'u', text: '別的活動 3%', checkedIso: '2026-11-28' }] }, TODAY)[0];
eq([gone.level, gone.disable], ['warn', false], '官網快照找不到通路 → ⚠️ 不停用');
ok(gone.lines.join().indexOf('u') >= 0, '⚠️ 訊息附上官網網址');
const stale = g.hlCheckEvaluate_(data, [rows[1]], { a: [{ url: 'u', text: '蝦皮購物 3%', checkedIso: '2026-10-01' }] }, TODAY)[0];
ok(stale.level === 'info' && /2026\/10\/1 抓的/.test(stale.lines.join()), '快照超過 21 天 → ℹ️ 註明日期');

// ---------- 2. 端到端寫回 ----------
console.log('2. 寫回 Highlights');
const grid = [
  ['merchant', 'rate', 'description', 'card_name', 'card_id', 'order', 'active', 'featured'],
  ['全聯', 5, '無腦刷！', 'A卡', 'a', 1, true, false],
  ['蝦皮購物', 3, '', 'A卡', 'a', 0, 'TRUE', false],
  ['家樂福', 1, '', 'A卡', 'a', 0, false, false],          // 停用中：不檢查、不寫
  ['', '', '', '', '', '', '', ''],                          // 空行
];
const before = JSON.parse(JSON.stringify(grid));
const hs = makeSheet(grid, 'Highlights');
const dataSs = { getSheetByName: n => (n === 'Highlights' ? hs : null), getUrl: () => 'https://sheet' };
hs._parent = dataSs;
const watch = makeSheet([
  ['card_id', 'url', 'cards', 'last_snapshot', 'last_checked', 'active'],
  ['a', 'https://bank/a', '', '蝦皮購物 3% 回饋', new Date('2026-11-28T10:00:00+08:00'), true],
  ['', 'https://bank/all', 'a', '全聯 5%', '2026-11-28', false],  // 停用的監控列不讀
], '1-監控清單');
const g2 = load({ cardsData: data, dataSs, autoSheets: { '1-監控清單': watch } });
const realNow = Date.now;
g2.Date.now = realNow;
const out = g2.checkHighlights();
eq(grid[0].slice(8), ['檢查結果', '檢查日期'], '沒有這兩欄 → 加在最右邊');
eq(grid[1][6], false, '過期列 active 改成 FALSE');
ok(String(grid[1][8]).indexOf('⛔') === 0, '過期列寫 ⛔');
eq(grid[2][6], 'TRUE', '正常列 active 不動');
ok(String(grid[2][8]).indexOf('✅') === 0, '正常列寫 ✅');
eq(grid[3].slice(0, 8), before[3], '停用中的列完全不動');
eq(grid[3][8], undefined, '停用中的列不寫檢查結果');
eq(grid.length, before.length, '沒有刪列也沒有加列');
for (let r = 0; r < before.length; r++) {
  for (let c = 0; c < 8; c++) {
    if (r === 1 && c === 6) continue;
    if (grid[r][c] !== before[r][c]) ok(false, `第 ${r + 1} 列第 ${c + 1} 欄被改了`);
  }
}
ok(hs.log.every(l => !/^set 1,[1-8]=/.test(l)), '標題列原有欄位沒被改');
eq(g2.mails.length, 1, '寄一封通知信');
ok(/⛔ 1 則已停用/.test(g2.mails[0].s), '信件主旨寫出停用數');
ok(g2.mails[0].b.indexOf('第 2 列') >= 0, '信件內文指出第幾列');
eq(out.length, 2, '只檢查 active 的兩列');
eq(g2.triggers, ['checkHighlights'], '第一次跑順便建好每月觸發器');

// 第二次跑：欄位已存在，不再加欄；過期列已停用，不再檢查，⛔ 結果保留
const g3 = load({ cardsData: data, dataSs, autoSheets: { '1-監控清單': watch } });
g3.checkHighlights();
eq(grid[0].length, 10, '第二次跑不重複加欄');
const g3b = load({ cardsData: data, dataSs, autoSheets: { '1-監控清單': watch }, triggers: ['checkHighlights'] });
g3b.checkHighlights();
eq(g3b.triggers.length, 1, '已經有觸發器就不再建');
const g3c = load({ cardsData: data, dataSs, autoSheets: { '1-監控清單': watch }, triggerFails: true });
let trigThrew = false;
try { g3c.checkHighlights(); } catch (e) { trigThrew = true; }
ok(!trigThrew, '建觸發器失敗不影響檢查本身');
eq(g3c.mails.length, 1, '建觸發器失敗照樣寄信');
ok(String(grid[1][8]).indexOf('⛔') === 0, '已停用的列保留上次的 ⛔ 結果');

// 讀不到網站資料 → 丟錯、什麼都不改
const g4 = load({ dataSs, autoSheets: {} });
g4.UrlFetchApp.fetch = () => ({ getResponseCode: () => 503, getContentText: () => '' });
const snapshot = JSON.stringify(grid);
let threw = false;
try { g4.checkHighlights(); } catch (e) { threw = /HTTP 503/.test(e.message) && /「讀網站的 cards\.data」這一步失敗/.test(e.message); }
ok(threw, '抓不到 cards.data → 丟出看得懂的錯誤，並寫出是哪一步');
eq(JSON.stringify(grid), snapshot, '抓不到資料時試算表一格都不動');

// ---------- 3. 跟前端對照（repo 的 cards.data、今天的日期） ----------
console.log('3. 跟前端的「活動還在不在」對照');
const raw = fs.readFileSync(path.join(root, 'cards.data'), 'utf8').trim();
const live = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
const { createEngine } = require('../lib/merchant-cards');
const engine = createEngine(JSON.parse(JSON.stringify(live)));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const spots = (live.spotlights || []).filter(s => s && s.active !== false);
const gas = load().hlCheckEvaluate_(live, spots.map((s, i) => ({ row: i + 2, merchant: s.merchant, card_id: s.card_id, rate: s.rate })), {}, today);
spots.forEach((s, i) => {
  const hidden = engine.isSpotlightActivityGone(s);
  const r = gas[i];
  if (r.lines.some(l => /才開始/.test(l))) return; // 30 天內開始的前端會顯示、更晚的不顯示；月檢一律只提醒，不比
  const gasGone = r.level === 'stop' || r.lines.some(l => /卡片資料裡找不到「/.test(l));
  ok(hidden === gasGone, `「${s.merchant}」(${s.card_id})：前端${hidden ? '會' : '不會'}隱藏，月檢卻判成 ${r.level}（${r.lines.join(' / ')}）`);
});
console.log(`   對照 ${spots.length} 則推薦活動`);

console.log(failed ? `\n❌ ${failed} 項失敗、${passed} 項通過` : `\n✅ 全部通過（${passed} 項）`);
process.exit(failed ? 1 : 0);
