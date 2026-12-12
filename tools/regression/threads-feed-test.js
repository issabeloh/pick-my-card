#!/usr/bin/env node
/**
 * 官方 Threads 最新動態測試（2026-12-12 新增）：推薦活動底下的 #threads-feed。
 *
 * 用法（repo 根目錄；playwright 用環境預裝的即可）：
 *   node tools/regression/threads-feed-test.js     # 任何一條失敗 → exit 1
 *
 * 測什麼（逐條 assert，沒有基準檔）：
 *   1. Firebase 替身（getDoc 回「不存在」）＋捲到推薦活動 → 整塊維持 hidden，沒有錯誤
 *   2. 正常資料 → 3 張卡、照時間新到舊、只取最新 3 篇、相對時間／日期格式、縮圖與標籤（影片／1/N）
 *   3. 安全：貼文文字裡的 HTML 被 escape、javascript: 連結的貼文被丟掉、縮圖網址不合法就不畫縮圖
 *   4. 最新一篇超過 60 天 → 整塊 hidden；剛好 59 天 → 顯示
 *   5. 縮圖讀不到 → 縮圖拿掉、卡片照樣顯示
 *   6. 手機（390px）是橫向捲動、桌機（1280px）是三欄
 * 時鐘凍結在 fixture 的 frozenDate，相對時間才不會每天變。
 */
'use strict';
const path = require('path');
const { REPO, startServer, firebaseStub, freezeClockScript, readFixtureMeta } = require('./run-regression.js');
let chromium;
try { ({ chromium } = require(path.join(REPO, 'node_modules', 'playwright'))); }
catch (e) { ({ chromium } = require('playwright')); }

const failures = [];
function check(cond, msg) { if (!cond) failures.push(msg); console.log(`${cond ? '✅' : '❌'} ${msg}`); }

async function openPage(browser, base, frozenDate, viewport) {
  const page = await browser.newPage({ viewport });
  await page.addInitScript(freezeClockScript(frozenDate));
  await page.addInitScript(() => { localStorage.setItem('pmc_onboard_done', '1'); });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message.slice(0, 200)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push('console.error: ' + m.text().slice(0, 200)); });
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(base)) return route.continue();
    if (url.includes('gstatic.com/firebasejs')) {
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: firebaseStub(url) });
    }
    return route.abort();
  });
  await page.goto(`${base}/index.html?start`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof renderThreadsFeed === 'function' && typeof cardsData !== 'undefined' && cardsData && cardsData.cards,
    null, { timeout: 20000 });
  return { page, errors };
}

(async () => {
  const meta = readFixtureMeta();
  const now = Date.parse(meta.frozenDate);
  const daysAgo = d => new Date(now - d * 86400000).toISOString();
  const hoursAgo = h => new Date(now - h * 3600000).toISOString();
  const srv = await startServer(false);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch();
  const IMG = `${base}/assets/images/icon-192.png`;

  try {
    // ---- 1. 真實路徑：替身沒有資料 → 維持隱藏 ----
    {
      const { page, errors } = await openPage(browser, base, meta.frozenDate, { width: 1280, height: 900 });
      await page.waitForFunction(() => document.getElementById('spotlight-section').style.display !== 'none', null, { timeout: 15000 }).catch(() => {});
      await page.evaluate(() => document.getElementById('spotlight-section').scrollIntoView());
      await page.waitForTimeout(1500);
      const st = await page.evaluate(() => ({ hidden: document.getElementById('threads-feed').hidden, requested: threadsFeedRequested }));
      check(st.requested === true, '1. 捲到推薦活動後有發出讀取');
      check(st.hidden === true, '1. 沒有資料時整塊維持 hidden');
      check(errors.length === 0, `1. 沒有錯誤${errors.length ? '：' + errors.join(' | ') : ''}`);
      await page.close();
    }

    // ---- 2–6. 直接餵資料給 renderThreadsFeed ----
    const { page, errors } = await openPage(browser, base, meta.frozenDate, { width: 1280, height: 900 });
    const render = data => page.evaluate(d => { renderThreadsFeed(d); }, data);
    const state = () => page.evaluate(() => {
      const s = document.getElementById('threads-feed');
      return {
        hidden: s.hidden,
        cards: [...document.querySelectorAll('.tf-card')].map(a => ({
          href: a.getAttribute('href'),
          text: a.querySelector('.tf-text').textContent,
          textHtml: a.querySelector('.tf-text').innerHTML,
          when: (a.querySelector('.tf-when time') || {}).textContent || '',
          thumb: !!a.querySelector('.tf-thumb img'),
          badge: (a.querySelector('.tf-badge') || {}).textContent || ''
        }))
      };
    });

    await render({ posts: [
      { permalink: 'https://www.threads.com/@pickmycard_tw/post/C', timestamp: daysAgo(9), text: '純文字', mediaType: 'TEXT_POST' },
      { permalink: 'https://www.threads.com/@pickmycard_tw/post/A', timestamp: hoursAgo(5), text: '多圖', mediaType: 'CAROUSEL_ALBUM', mediaCount: 4, thumb: IMG },
      { permalink: 'https://www.threads.com/@pickmycard_tw/post/B', timestamp: daysAgo(3), text: '', mediaType: 'VIDEO', mediaCount: 1, thumb: IMG },
      { permalink: 'https://www.threads.com/@pickmycard_tw/post/D', timestamp: daysAgo(20), text: '第四篇不該出現', mediaType: 'TEXT_POST' }
    ] });
    let s = await state();
    check(!s.hidden && s.cards.length === 3, `2. 顯示最新 3 張（實際 ${s.cards.length}）`);
    check(s.cards.map(c => c.href.slice(-1)).join('') === 'ABC', `2. 新到舊排序（實際 ${s.cards.map(c => c.href.slice(-1)).join('')}）`);
    check(s.cards[0].when === '5 小時前', `2. 小時格式（實際「${s.cards[0].when}」）`);
    check(s.cards[1].when === '3 天前', `2. 天數格式（實際「${s.cards[1].when}」）`);
    check(/^\d{1,2}\/\d{1,2}$/.test(s.cards[2].when), `2. 一週以上顯示 M/D（實際「${s.cards[2].when}」）`);
    check(s.cards[0].thumb && s.cards[0].badge === '1/4', `2. 多圖貼文有縮圖＋「1/4」（實際 ${s.cards[0].thumb}／${s.cards[0].badge}）`);
    check(s.cards[1].thumb && s.cards[1].badge === '影片', `2. 影片貼文有縮圖＋「影片」（實際 ${s.cards[1].thumb}／${s.cards[1].badge}）`);
    check(s.cards[1].text === '分享了一段影片', `2. 沒有文字的影片貼文顯示替代文字（實際「${s.cards[1].text}」）`);
    check(!s.cards[2].thumb, '2. 純文字貼文沒有縮圖');

    await render({ posts: [
      { permalink: 'javascript:alert(1)', timestamp: hoursAgo(1), text: '壞連結', mediaType: 'TEXT_POST' },
      { permalink: 'https://www.threads.com/@pickmycard_tw/post/X', timestamp: hoursAgo(2), text: '<img src=x onerror=alert(1)>', mediaType: 'IMAGE', thumb: 'javascript:alert(1)' }
    ] });
    s = await state();
    check(s.cards.length === 1 && s.cards[0].href.endsWith('/X'), '3. javascript: 連結的貼文被丟掉');
    check(s.cards[0] && s.cards[0].text === '<img src=x onerror=alert(1)>' && !/<img/.test(s.cards[0].textHtml), '3. 貼文文字的 HTML 被 escape');
    check(s.cards[0] && !s.cards[0].thumb, '3. 不合法的縮圖網址不畫縮圖');

    await render({ posts: [{ permalink: 'https://www.threads.com/@pickmycard_tw/post/O', timestamp: daysAgo(61), text: '太舊', mediaType: 'TEXT_POST' }] });
    s = await state();
    check(s.hidden, '4. 最新一篇 61 天前 → 整塊 hidden');
    await render({ posts: [{ permalink: 'https://www.threads.com/@pickmycard_tw/post/N', timestamp: daysAgo(59), text: '還行', mediaType: 'TEXT_POST' }] });
    s = await state();
    check(!s.hidden && s.cards.length === 1, '4. 最新一篇 59 天前 → 顯示');
    await render({ posts: [] });
    check((await state()).hidden, '4. 空資料 → hidden');

    await render({ posts: [{ permalink: 'https://www.threads.com/@pickmycard_tw/post/E', timestamp: hoursAgo(3), text: '破圖', mediaType: 'IMAGE', thumb: `${base}/no-such-image.webp` }] });
    await page.waitForTimeout(800);
    s = await state();
    check(!s.hidden && s.cards.length === 1 && !s.cards[0].thumb, '5. 縮圖讀不到 → 拿掉縮圖、卡片照樣顯示');

    // ---- 6. 版面 ----
    await render({ posts: ['A', 'B', 'C'].map((k, i) => ({ permalink: `https://www.threads.com/@pickmycard_tw/post/${k}`, timestamp: daysAgo(i + 1), text: '版面測試文字'.repeat(6), mediaType: 'TEXT_POST' })) });
    await page.evaluate(() => document.getElementById('threads-feed').scrollIntoView());
    const desk = await page.evaluate(() => {
      const t = document.getElementById('threads-feed-track');
      const tops = [...t.children].map(c => Math.round(c.getBoundingClientRect().top));
      return { display: getComputedStyle(t).display, sameRow: new Set(tops).size === 1, overflow: t.scrollWidth > t.clientWidth + 1 };
    });
    check(desk.display === 'grid' && desk.sameRow && !desk.overflow, `6. 桌機一排三張（${JSON.stringify(desk)}）`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const mob = await page.evaluate(() => {
      const t = document.getElementById('threads-feed-track');
      const r = document.getElementById('threads-feed').getBoundingClientRect();
      return { display: getComputedStyle(t).display, scrolls: t.scrollWidth > t.clientWidth + 1, sectionFits: r.width <= window.innerWidth + 1 };
    });
    check(mob.display === 'flex' && mob.scrolls && mob.sectionFits, `6. 手機橫向捲動、不撐破版面（${JSON.stringify(mob)}）`);

    check(errors.length === 0, `沒有 pageerror／console.error${errors.length ? '：' + errors.join(' | ') : ''}`);
    await page.close();
  } finally {
    await browser.close();
    srv.close();
  }

  if (failures.length) { console.log(`\n❌ ${failures.length} 條失敗`); process.exit(1); }
  console.log('\n✅ Threads 最新動態測試全部通過');
})().catch(e => { console.error(e); process.exit(1); });
