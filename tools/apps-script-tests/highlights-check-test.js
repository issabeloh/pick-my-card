#!/usr/bin/env node
// 推薦活動月檢（apps-script/highlights-check.gs）離線測試。
// 用假的 Apps Script 服務在 Node vm 裡載入；不連 Google、不抓網站。
//   1. 判斷邏輯（hlCheckEvaluate_）：過期／活動截止日／未開始／對不到
//   2. 寫回（checkHighlights 端到端）：只動「活動截止日／檢查結果／檢查日期／過期列的 active」，
//      不刪列、不改其他欄；條件格式不疊加；觸發器只建一次；只在有停用時寄信
//   3. 跟前端對照：用 repo 的 cards.data，前端會藏起來的推薦（isSpotlightActivityGone），
//      月檢不能說「正常」——兩邊對「活動還在不在」的判斷要一致
// 用法：node tools/apps-script-tests/highlights-check-test.js   （全過 exit 0）
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..', '..');
let failed = 0, passed = 0;
function ok(c, m) { if (c) passed++; else { failed++; console.error('  ✗ ' + m); } }
function eq(a, b, m) { ok(JSON.stringify(a) === JSON.stringify(b), m + '\n      期望 ' + JSON.stringify(b) + '\n      實際 ' + JSON.stringify(a)); }

const colName = n => { let s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
function makeSheet(grid) {
  const log = [];
  let rules = [{ col: 2, tag: 'other' }];   // 別欄原有的條件格式，不能被拿掉
  const width = () => Math.max(...grid.map(r => r.length));
  const sheet = {
    grid, log, get rules() { return rules; },
    getMaxRows: () => 100,
    getDataRange: () => sheet.getRange(1, 1, grid.length, width()),
    getParent: () => sheet._parent,
    getConditionalFormatRules: () => rules.map(r => ({ _r: r, getRanges: () => [{ getColumn: () => r.col, getNumColumns: () => 1 }] })),
    setConditionalFormatRules: list => { rules = list.map(x => x._r || x); },
    getRange: (r, c, nr, nc) => {
      nr = nr || 1; nc = nc || 1;
      const rng = {
        _col: c,
        getA1Notation: () => colName(c) + r + (nr > 1 || nc > 1 ? ':' + colName(c + nc - 1) + (r + nr - 1) : ''),
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => {
          const v = (grid[r - 1 + i] || [])[c - 1 + j]; return v === undefined ? '' : v; })),
        setValue: (v) => { log.push(`set ${r},${c}`); while (grid[r - 1].length < c) grid[r - 1].push(''); grid[r - 1][c - 1] = v; return rng; },
        setNumberFormat: () => rng,
        setBackground: () => rng,
      };
      return rng;
    },
  };
  return sheet;
}

function load(opts) {
  opts = opts || {};
  const mails = [];
  const triggers = opts.triggers || [];
  const ruleBuilder = () => { const b = { f: '', whenFormulaSatisfied: f => { b.f = f; return b; }, setBackground: () => b, setRanges: rg => { b.col = rg[0]._col; return b; }, build: () => ({ col: b.col, f: b.f }) }; return b; };
  const ctx = {
    Utilities: {
      formatDate: (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d),
      base64Decode: s => Buffer.from(s, 'base64'),
      newBlob: b => ({ getDataAsString: () => Buffer.from(b).toString('utf8') }),
    },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => Buffer.from(JSON.stringify(opts.cardsData || { cards: [] })).toString('base64') }) },
    SpreadsheetApp: { getUi: () => { throw new Error('no ui'); }, newConditionalFormatRule: ruleBuilder },
    MailApp: { sendEmail: (to, s, b) => mails.push({ to, s, b }) },
    Session: { getActiveUser: () => ({ getEmail: () => 'me@example.com' }) },
    ScriptApp: {
      getProjectTriggers: () => triggers.map(h => ({ getHandlerFunction: () => h })),
      newTrigger: h => { const b = { timeBased: () => b, onMonthDay: () => b, atHour: () => b, create: () => { if (opts.triggerFails) throw new Error('server error'); triggers.push(h); } }; return b; },
    },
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
      { items: ['momo購物網'], rate: 4, periodStart: '2026-10-01', periodEnd: '2026-12-15' },
      { items: ['momo購物網'], rate: 2, periodStart: '2026-01-01', periodEnd: '2027-03-31' },  // 同通路兩檔取最早
      { items: ['momo購物網'], rate: 9, periodStart: '2026-01-01', periodEnd: '2026-06-30' },  // 已結束的不算
      { items: ['台灣大車隊'], rate: 2 },                                                     // 無期限
      { items: ['新光三越'], rate: 6, periodStart: '2027-01-10', periodEnd: '2027-03-31' },  // 未開始
      { items: ['臺灣高鐵'], rate: 3, periodEnd: '2027-12-31' },
    ] },
  ],
};
const rows = [
  { row: 2, merchant: '全聯', card_id: 'a' },
  { row: 3, merchant: '蝦皮', card_id: 'a' },
  { row: 4, merchant: 'momo購物網', card_id: 'a' },
  { row: 5, merchant: '所有計程車', card_id: 'a' },
  { row: 6, merchant: '新光三越', card_id: 'a' },
  { row: 7, merchant: '家樂福', card_id: 'a' },
  { row: 8, merchant: '全聯', card_id: 'zz' },
  { row: 9, merchant: '台灣高鐵', card_id: 'a' },
];
const g = load();
const res = g.hlCheckEvaluate_(data, rows, TODAY);
const at = r => res.find(x => x.row === r);
eq([at(2).level, at(2).disable, at(2).deadline], ['stop', true, '2026-11-30'], '全部活動過期 → ⛔ 停用，截止日寫結束日');
ok(/2026\/11\/30 結束/.test(at(2).lines[0]), '停用訊息寫出結束日');
eq([at(3).level, at(3).deadline, at(3).lines], ['ok', '2027-06-30', []], '「蝦皮」包含比對到「蝦皮購物」；只有 period 字串也讀得到截止日');
eq([at(4).level, at(4).deadline], ['ok', '2026-12-15'], '同通路多檔取最早到期、已結束的那檔不算；快到期不再寫進檢查結果（交給條件格式）');
eq([at(5).level, at(5).deadline], ['ok', 'none'], '快捷搜尋展開成台灣大車隊；活動沒結束日 → 無期限');
eq([at(6).level, at(6).disable, at(6).deadline], ['warn', false, '2027-03-31'], '還沒開始 → ⚠️ 不停用，截止日照寫');
eq([at(7).level, at(7).disable, at(7).deadline], ['warn', false, ''], '通路對不到 → ⚠️ 不停用、不寫截止日');
eq([at(8).level, at(8).disable], ['warn', false], '卡片 id 不存在 → ⚠️ 不停用');
eq([at(9).level, at(9).deadline], ['ok', '2027-12-31'], '臺／台視為同字');

// ---------- 2. 端到端寫回 ----------
console.log('2. 寫回 Highlights');
const grid = [
  ['merchant', 'rate', 'description', 'card_id', 'card_name', 'order', 'featured', 'active', '檢查結果', '檢查日期'],
  ['全聯', 5, '無腦刷！', 'a', 'A卡', 1, false, true, '舊內容', '2026-11-01'],
  ['蝦皮', 3, '', 'a', 'A卡', '', false, 'TRUE', '', ''],
  ['所有計程車', 2, '', 'a', 'A卡', '', false, 'TRUE', '', ''],
  ['家樂福', 1, '', 'a', 'A卡', '', false, false, '⛔ 上次停用的原因', '2026-11-01'],   // 停用中：不檢查、不寫
  ['', '', '', '', '', '', '', '', '', ''],                                              // 空行
];
const before = JSON.parse(JSON.stringify(grid));
const hs = makeSheet(grid);
const dataSs = { getSheetByName: n => (n === 'Highlights' ? hs : null), getUrl: () => 'https://sheet' };
hs._parent = dataSs;
const g2 = load({ cardsData: data, dataSs });
const out = g2.checkHighlights();
eq(grid[0].slice(8), ['檢查結果', '檢查日期', '活動截止日'], '已有的兩欄沿用，活動截止日加在最右邊');
eq(grid[1][7], false, '過期列 active 改成 FALSE');
ok(String(grid[1][8]).indexOf('⛔') === 0, '過期列寫 ⛔');
ok(grid[1][10] instanceof Date && grid[1][10].getDate() === 30, '過期列截止日寫成日期值（11/30）');
eq(grid[2][7], 'TRUE', '正常列 active 不動');
eq(grid[2][8], '✅ 正常', '正常列寫 ✅');
ok(grid[2][10] instanceof Date && grid[2][10].getFullYear() === 2027, '正常列截止日寫成日期值');
eq(grid[3][10], '無期限', '沒有結束日寫「無期限」');
eq(grid[4].slice(0, 10), before[4], '停用中的列完全不動');
eq(grid.length, before.length, '沒有刪列也沒有加列');
for (let r = 0; r < before.length; r++) {
  for (let c = 0; c < 8; c++) {
    if (r === 1 && c === 7) continue;
    if (grid[r][c] !== before[r][c]) ok(false, `第 ${r + 1} 列第 ${c + 1} 欄被改了`);
  }
}
eq(hs.rules.map(r => r.col), [2, 11, 11], '條件格式：別欄的規則留著，活動截止日欄加兩條（過期、快到期）');
ok(/K2<TODAY\(\)/.test(hs.rules[1].f) && /K2-TODAY\(\)<=14/.test(hs.rules[2].f), '條件格式公式指向活動截止日欄');
eq(out.length, 3, '只檢查 active 的三列');
eq(g2.triggers, ['checkHighlights'], '第一次跑順便建好每月觸發器');
eq(g2.mails.length, 1, '有列被停用 → 寄一封信');
ok(/⛔ 1 則已停用/.test(g2.mails[0].s) && g2.mails[0].b.indexOf('第 2 列') >= 0, '信件寫出停用數與第幾列');

// 第二次跑：不重複加欄、條件格式不疊加、觸發器不重建、沒有新停用就不寄信
const g3 = load({ cardsData: data, dataSs, triggers: ['checkHighlights'] });
g3.checkHighlights();
eq(grid[0].length, 11, '第二次跑不重複加欄');
eq(hs.rules.length, 3, '條件格式不越疊越多');
eq(g3.triggers.length, 1, '已經有觸發器就不再建');
eq(g3.mails.length, 0, '沒有新停用 → 不寄信');
ok(String(grid[1][8]).indexOf('⛔') === 0, '已停用的列保留上次的 ⛔ 結果');

const g3c = load({ cardsData: data, dataSs, triggerFails: true });
let trigThrew = false;
try { g3c.checkHighlights(); } catch (e) { trigThrew = true; }
ok(!trigThrew, '建觸發器失敗不影響檢查本身');

// 讀不到網站資料 → 丟錯、什麼都不改
const g4 = load({ dataSs });
g4.UrlFetchApp.fetch = () => ({ getResponseCode: () => 503, getContentText: () => '' });
const snapshot = JSON.stringify(grid);
let threw = false;
try { g4.checkHighlights(); } catch (e) { threw = /HTTP 503/.test(e.message) && /「讀網站的 cards\.data」這一步失敗/.test(e.message); }
ok(threw, '抓不到 cards.data → 丟出看得懂的錯誤，並寫出是哪一步');
eq(JSON.stringify(grid), snapshot, '抓不到資料時試算表一格都不動');

// ---------- 3. 跟前端對照（repo 的 cards.data、今天的日期） ----------
console.log('3. 跟前端的「活動還在不在」與截止日對照');
const raw = fs.readFileSync(path.join(root, 'cards.data'), 'utf8').trim();
const live = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
const { createEngine } = require('../lib/merchant-cards');
const engine = createEngine(JSON.parse(JSON.stringify(live)));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const spots = (live.spotlights || []).filter(s => s && s.active !== false);
const gas = load().hlCheckEvaluate_(live, spots.map((s, i) => ({ row: i + 2, merchant: s.merchant, card_id: s.card_id })), today);
spots.forEach((s, i) => {
  const r = gas[i];
  if (r.lines.some(l => /才開始/.test(l))) return; // 30 天內開始的前端會顯示、更晚的不顯示；月檢一律只提醒，不比
  const hidden = engine.isSpotlightActivityGone(s);
  const gasGone = r.level === 'stop' || r.lines.some(l => /卡片資料裡找不到「/.test(l));
  ok(hidden === gasGone, `「${s.merchant}」(${s.card_id})：前端${hidden ? '會' : '不會'}隱藏，月檢卻判成 ${r.level}（${r.lines.join(' / ')}）`);
  if (!hidden && r.deadline && r.deadline !== 'none') {
    const front = (engine.resolveSpotlightDeadline(s) || '').replace(/\//g, '-');
    ok(front === r.deadline, `「${s.merchant}」(${s.card_id})：首頁顯示期限 ${front}，月檢寫 ${r.deadline}`);
  }
});
console.log(`   對照 ${spots.length} 則推薦活動`);

console.log(failed ? `\n❌ ${failed} 項失敗、${passed} 項通過` : `\n✅ 全部通過（${passed} 項）`);
process.exit(failed ? 1 : 0);
