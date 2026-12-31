#!/usr/bin/env node
/* ============================================================
 * 計算引擎前後比對（不開瀏覽器版，2026-12-31）
 *
 * 用法：node tools/regression/engine-compare.js --base <git ref> [--data fixture|cards] [--limit N]
 *
 * search-compare.js 與 run-regression.js 都要 Playwright 瀏覽器；容器裡沒有瀏覽器時（下載被擋），
 * 用這支在 Node vm 裡比「改動前（--base）」與「工作目錄」兩版 js/ 的計算結果：
 * 同一份資料、同一組搜尋詞（search-terms.txt＋資料裡所有活動商家名）、四種金額，
 * 逐筆比 findSearchHits → calculateHitResults（含未達門檻）與無匹配時的 buildBasicCashbackResult。
 * 只比「單筆」模式（預設模式、跟改版前同一條路）。有差異 → 列出前 30 筆並 exit 1。
 * 它不比畫面（HTML、狀態列文字），畫面仍要靠瀏覽器回歸。
 * ============================================================ */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const base = opt('--base');
if (!base) { console.error('需要 --base <git ref>'); process.exit(2); }
const dataName = opt('--data', 'cards');
const limit = Number(opt('--limit', '0')) || 0;
const AMOUNTS = [100, 1000, 6000, 30000];

function loadData() {
  const file = dataName === 'fixture' ? path.join(REPO, 'tools/regression/fixture.data') : path.join(REPO, 'cards.data');
  return JSON.parse(Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64').toString('utf8'));
}

function snapshot(r) {
  return {
    card: r.card && r.card.id, slot: r.matchedRateGroup ? r.matchedRateGroup.slot : null,
    rate: r.rate, amt: r.cashbackAmount, cap: r.cap == null ? null : r.cap,
    items: (r.matchedItems || [r.matchedItem]).slice().sort(),
    layers: (r.calculationLayers || []).map(l => [l.name, l.rate, l.applicableAmount, l.cashback, l.cap == null ? null : l.cap]),
    unmet: r.unmetSpend || null
  };
}

async function runAll(repoDir, terms) {
  const { createEngine } = require(path.join(repoDir, 'tools/lib/merchant-cards.js'));
  const engine = createEngine(loadData());
  const cards = engine.getCardsForComparison();
  const out = {};
  for (const term of terms) {
    const hits = engine.findSearchHits(term, { exactOnly: false, quickOption: null });
    for (const amount of AMOUNTS) {
      let rows;
      if (!hits || hits.length === 0) {
        rows = cards.map(c => snapshot(engine.buildBasicCashbackResult(c, amount)));
      } else {
        const res = await engine.calculateHitResults(hits, cards, amount);
        rows = [...res.results, ...(res.unmet || []), ...(res.upcoming || [])].map(snapshot);
      }
      out[`${term}|${amount}`] = JSON.stringify(rows);
    }
  }
  return out;
}

(async () => {
  const data = loadData();
  const terms = new Set(fs.readFileSync(path.join(REPO, 'tools/regression/search-terms.txt'), 'utf8')
    .split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#')));
  (data.cards || []).forEach(c => (c.cashbackRates || []).forEach(g => (g.items || []).forEach(i => terms.add(String(i)))));
  let list = [...terms];
  if (limit) list = list.slice(0, limit);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmc-engine-base-'));
  execFileSync('git', ['-C', REPO, 'worktree', 'add', '--detach', tmp, base], { stdio: 'ignore' });
  try {
    console.log(`比對 ${list.length} 個詞 × ${AMOUNTS.length} 種金額（資料：${dataName}.data，base＝${base}）`);
    const before = await runAll(tmp, list);
    const after = await runAll(REPO, list);
    const diffs = Object.keys(before).filter(k => before[k] !== after[k]);
    if (diffs.length === 0) { console.log('✅ 零差異'); return; }
    console.log(`❌ ${diffs.length} 組不同（列前 30）：`);
    diffs.slice(0, 30).forEach(k => console.log(`- ${k}\n  前：${before[k].slice(0, 400)}\n  後：${after[k].slice(0, 400)}`));
    process.exitCode = 1;
  } finally {
    execFileSync('git', ['-C', REPO, 'worktree', 'remove', '--force', tmp], { stdio: 'ignore' });
  }
})().catch(e => { console.error(e); process.exit(2); });
