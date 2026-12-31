#!/usr/bin/env node
/* ============================================================
 * 單筆／累計金額查詢、滿額送固定金額（fixed）、basicUnit 的計算驗算（2026-12-31）
 *
 * 用法：node tools/regression/accumulation-test.js   （零依賴，不開瀏覽器）
 *
 * 用 tools/lib/merchant-cards.js 的 createEngine 把 js/ 原封不動載進 Node vm，
 * 塞一份「照規格驗算表填」的假資料（凍結資料 fixture.data 裡還沒有這些新寫法），
 * 逐條比對規格「PMC 單筆／累計金額查詢與滿額回饋格式規格」驗算例子的回饋金額。
 * 查詢模式由 getAmountMode() 決定；這裡直接把它換成回傳測試指定的模式。
 * 失敗 → exit 1。
 * ============================================================ */
const vm = require('vm');
const { createEngine } = require('../lib/merchant-cards');

const always = { period: '' };
const slot = (o) => Object.assign({ category: '', items: [], hideInDisplay: false }, always, o);
const cardsData = {
  cards: [
    {
      id: 'test-happy', name: '測試快樂卡', basicCashback: 1, basicUnit: 100,
      cashbackRates: [
        slot({ slot: 1, category: '指定通路滿額', rate: 300, cashbackModel: 'fixed+cumulative', cap: 5000, minSpend: 5000, items: ['測試商城', 'line pay測試'] }),
        slot({ slot: 2, category: '帳單滿額禮', rate: 100, cashbackModel: 'fixed+cumulative', minSpend: 15000, maxSpend: 30000, items: ['帳單測試'] }),
        slot({ slot: 3, category: '帳單滿額禮', rate: 400, cashbackModel: 'fixed+cumulative', cap: 30000, minSpend: 30000, items: ['帳單測試'] }),
        slot({ slot: 4, category: '海外每滿 3 萬', rate: 600, cashbackModel: 'fixed+cumulative', cap: 300000, minSpend: 30000, items: ['日本測試'] }),
        slot({ slot: 5, category: '日韓滿 6 萬', rate: 600, cashbackModel: 'fixed+cumulative', cap: 60000, minSpend: 60000, items: ['日本測試'] }),
        slot({ slot: 6, category: '滿額加基本', rate: 300, cashbackModel: 'fixed+basic+cumulative', cap: 5000, minSpend: 5000, items: ['加基本測試'] }),
        slot({ slot: 7, category: '海外滿額回饋', rate: 600, cashbackModel: 'fixed+cumulative', cap: 300000, minSpend: 30000, items: ['疊加測試'] }),
        slot({ slot: 8, category: '海外滿額回饋', rate: 600, cashbackModel: 'fixed+cumulative', cap: 60000, minSpend: 60000, items: ['疊加測試'] })
      ]
    },
    {
      id: 'test-jihe', name: '測試吉鶴卡', basicCashback: 0,
      cashbackRates: [
        slot({ slot: 1, category: '國內滿 2 萬', rate: 2, cashbackModel: 'cumulative', cap: 30000, minSpend: 20000, items: ['國內測試'] })
      ]
    },
    {
      id: 'test-ileo', name: '測試單筆門檻卡', basicCashback: 0,
      cashbackRates: [
        slot({ slot: 1, category: '單筆滿千加碼', rate: 1, cashbackModel: 'rate+basic', minSpend: 1000, items: ['國內測試'] }),
        slot({ slot: 2, category: '單筆未滿一千', rate: 0.5, cashbackModel: 'rate+basic', maxSpend: 1000, items: ['國內測試'] })
      ]
    }
  ],
  quickSearchOptions: []
};

const engine = createEngine(cardsData);
let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? '✅' : '❌'} ${name}：${JSON.stringify(got)}${ok ? '' : `（應為 ${JSON.stringify(want)}）`}`);
};
const setMode = (m) => { engine.__mode = m; vm.runInContext('getAmountMode = function () { return __mode; };', engine); };
const card = (id) => engine.__cardsData.cards.find(c => c.id === id);
async function run(mode, item, amount, cardIds) {
  setMode(mode);
  const cards = cardIds.map(card);
  return engine.calculateHitResults([{ originalItem: item }], cards, amount, { upcoming: false });
}
const sum = (rs) => rs.reduce((s, r) => s + r.cashbackAmount, 0);
const bySlot = (rs) => rs.map(r => `${r.matchedRateGroup.slot}:${r.cashbackAmount}`).sort();

(async () => {
  // 載入時拆字串
  const s1 = card('test-happy').cashbackRates[0];
  eq('fixed+cumulative 拆成 model=null、accumulation=cumulative、isFixed', [s1.cashbackModel, s1.accumulation, s1.isFixed], [null, 'cumulative', true]);
  eq('fixed+basic+cumulative 剩 basic', card('test-happy').cashbackRates[5].cashbackModel, 'basic');
  eq('cumulative 單獨＝原本空白', [card('test-jihe').cashbackRates[0].cashbackModel, card('test-jihe').cashbackRates[0].accumulation], [null, 'cumulative']);
  eq('沒有新寫法的槽不動', card('test-ileo').cashbackRates[0].cashbackModel, 'rate+basic');

  // 快樂卡指定通路
  let r = await run('single', '測試商城', 110, ['test-happy']);
  eq('單筆 110：不匹配', r.results.length, 0);
  setMode('single');
  const unmet = await engine.calculateUnmetSpendResults([{ originalItem: '測試商城' }], [card('test-happy')], 110);
  eq('單筆 110：未達門檻區 300 元（門檻 5,000）', unmet.map(u => [u.unmetSpend, u.cashbackAmount]), [[5000, 300]]);
  r = await run('single', '測試商城', 5150, ['test-happy']);
  eq('單筆 5,150：300 元', sum(r.results), 300);
  eq('單筆 5,150：回饋率＝300÷5,150', r.results[0].rate, Math.round(300 / 5150 * 10000) / 100);
  eq('結果帶 accumulation／isFixed', [r.results[0].accumulation, r.results[0].isFixed], ['cumulative', true]);
  r = await run('cumulative', '測試商城', 3000, ['test-happy']);
  eq('累計 3,000：不匹配', r.results.length, 0);
  r = await run('cumulative', '測試商城', 8000, ['test-happy']);
  eq('累計 8,000：300 元', sum(r.results), 300);

  // 帳單滿額禮級距
  r = await run('cumulative', '帳單測試', 20000, ['test-happy']);
  eq('累計 20,000：1.5 萬那組 100 元', bySlot(r.results), ['2:100']);
  r = await run('cumulative', '帳單測試', 35000, ['test-happy']);
  eq('累計 35,000：3 萬那組 400 元', bySlot(r.results), ['3:400']);

  // 遠銀海外
  r = await run('cumulative', '日本測試', 70000, ['test-happy']);
  eq('累計 70,000：2×600＋1×600＝1,800', sum(r.results), 1800);
  r = await run('cumulative', '日本測試', 400000, ['test-happy']);
  eq('累計 400,000：每滿 3 萬那組封頂 6,000', bySlot(r.results), ['4:6000', '5:600']);

  // 疊加型：同活動名的兩槽合成一張卡
  r = await run('cumulative', '疊加測試', 70000, ['test-happy']);
  eq('疊加 累計 70,000：合成一張卡 1,800 元', r.results.map(x => x.cashbackAmount), [1800]);
  eq('疊加：計算明細兩層', r.results[0].calculationLayers.length, 2);
  eq('疊加：回饋率＝1,800÷70,000', r.results[0].rate, Math.round(1800 / 70000 * 10000) / 100);
  eq('疊加：門檻行用最低門檻那槽', r.results[0].matchedRateGroup.minSpend, 30000);
  r = await run('cumulative', '疊加測試', 40000, ['test-happy']);
  eq('疊加 累計 40,000：只中第一槽 600 元', r.results.map(x => x.cashbackAmount), [600]);

  // fixed+basic：300＋基本 1%（basicUnit 100：5,150 → 5,100 × 1%＝51）
  r = await run('single', '加基本測試', 5150, ['test-happy']);
  eq('fixed+basic 5,150：300＋51', sum(r.results), 351);

  // 吉鶴（期間寫法的百分比槽）
  r = await run('single', '國內測試', 15000, ['test-jihe']);
  eq('吉鶴 單筆 15,000：0 元', sum(r.results), 0);
  r = await run('cumulative', '國內測試', 25000, ['test-jihe']);
  eq('吉鶴 累計 25,000：500 元', sum(r.results), 500);
  r = await run('cumulative', '國內測試', 35000, ['test-jihe']);
  eq('吉鶴 累計 35,000：cap 30,000 → 600 元', sum(r.results), 600);

  // 單筆門檻在累計模式不算；單筆未滿當作符合
  r = await run('cumulative', '國內測試', 5000, ['test-ileo']);
  eq('單筆門檻卡 累計 5,000：滿千那組不算、未滿那組照算（0.5%）', bySlot(r.results), ['2:25']);
  eq('單筆門檻卡 累計 5,000：狀態列提示 1 筆', r.singleThresholdSkipped, 1);
  r = await run('single', '國內測試', 5000, ['test-ileo']);
  eq('單筆門檻卡 單筆 5,000：跟現在一樣只有滿千那組', bySlot(r.results), ['1:50']);
  eq('單筆模式不提示', r.singleThresholdSkipped, 0);

  // basicUnit：110 元 → 1 點；空白照比例
  setMode('single');
  eq('basicUnit 100：110 元得 1', engine.buildBasicCashbackResult(card('test-happy'), 110).cashbackAmount, 1);
  eq('basicUnit 空白：照比例（0% 卡 0 元）', engine.buildBasicCashbackResult(card('test-jihe'), 110).cashbackAmount, 0);

  // 參考回饋率（詳情頁排序、推薦活動用）
  eq('fixed 參考率 300÷5,000＝6%', engine.getDisplayRate(card('test-happy'), s1, 300, null), 6);
  eq('fixed+basic 參考率 6%＋1%', engine.getDisplayRate(card('test-happy'), card('test-happy').cashbackRates[5], 300, null), 7);

  // 釘選／配卡組合頁用的回饋率：fixed 存參考率，不隨金額變
  r = await run('single', '測試商城', 5150, ['test-happy']);
  eq('fixed 釘選回饋率＝參考率 6%', engine.pinRateOf(r.results[0]), 6);
  r = await run('single', '國內測試', 5000, ['test-ileo']);
  eq('其他槽釘選回饋率＝結果回饋率', engine.pinRateOf(r.results[0]), r.results[0].rate);
  // withSingleAmountMode：配卡組合頁、行動支付頁固定當單筆
  vm.runInContext('getAmountMode = function () { return amountModeOverride || __mode; };', engine);
  engine.__mode = 'cumulative';
  const forced = await engine.withSingleAmountMode(() => engine.calculateCardCashback(card('test-ileo'), '國內測試', 5000));
  eq('withSingleAmountMode 內當單筆', forced.map(x => x.matchedRateGroup.slot), [1]);

  console.log(failed ? `\n❌ ${failed} 項不符` : '\n✅ 全部符合');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
