#!/usr/bin/env node
/**
 * threadsFeedSync（functions/threads-feed.js）測試（2026-12-12 新增）。零依賴、不連網、不用模擬器：
 * Threads API、Firestore、Storage、縮圖、寄提醒全部用記憶體裡的假物件。
 *
 * 用法（repo 根目錄）：node tools/threads-sync-test.js     # 任何一條失敗 → exit 1
 *
 * 測什麼：
 *   1. 第一次跑：用 secret 的 token、寫 public/threadsFeed（最新 3 篇、略過轉發與 #站外、新到舊）、
 *      圖片／影片封面／多圖第一張各縮一張、純文字沒縮圖、記追蹤者人數、清掉舊縮圖
 *   2. 第二次跑：已存在的縮圖不重新下載；同一天不重記追蹤者
 *   3. 8 天後：token 自動續期；換了 secret → 改用新 token
 *   4. alt_text 欄位不被接受 → 退回基本欄位照樣成功
 *   5. 縮圖下載失敗 → 那篇沒有縮圖，其他照常
 *   6. API 一直失敗：不覆寫上次的內容；未滿 2 天不提醒、滿 2 天提醒一次、隔天不重複、7 天後再提醒
 *   7. 錯誤訊息與 log 不含 token
 */
'use strict';
const path = require('path');
const { runThreadsSync, selectPosts } = require(path.join(__dirname, '..', 'functions', 'threads-feed.js'));

const failures = [];
function check(cond, msg) { if (!cond) failures.push(msg); console.log(`${cond ? '✅' : '❌'} ${msg}`); }

// ── 假 Firestore ──
function fakeDb() {
  const docs = new Map();
  return {
    docs,
    doc(p) {
      return {
        async get() { const d = docs.get(p); return { exists: d !== undefined, data: () => d && JSON.parse(JSON.stringify(d)) }; },
        async set(data, opt) { docs.set(p, opt && opt.merge ? { ...(docs.get(p) || {}), ...data } : data); }
      };
    }
  };
}
// ── 假 Storage ──
function fakeBucket() {
  const files = new Map();
  const mk = name => ({
    name,
    async exists() { return [files.has(name)]; },
    async getMetadata() { return [files.get(name).meta]; },
    async save(buf, opt) { files.set(name, { buf, meta: opt.metadata }); },
    async delete() { files.delete(name); }
  });
  return { name: 'test-bucket', files, file: mk, async getFiles({ prefix }) { return [[...files.keys()].filter(k => k.startsWith(prefix)).map(mk)]; } };
}
// ── 假 Threads API ──
const SECRET = 'SEEDTOKEN_aaaaaaaaaaaaaaaaaaaaaaaa';
function fakeApi(opts = {}) {
  const calls = [];
  const posts = opts.posts || [
    { id: '1', media_type: 'TEXT_POST', text: '純文字', timestamp: '2026-12-10T01:00:00+0000', permalink: 'https://www.threads.com/@pickmycard_tw/post/1' },
    { id: '2', media_type: 'IMAGE', media_url: 'https://cdn.example/2.jpg', text: '圖片', alt_text: '一張表', timestamp: '2026-12-11T01:00:00+0000', permalink: 'https://www.threads.com/@pickmycard_tw/post/2' },
    { id: '3', media_type: 'REPOST_FACADE', timestamp: '2026-12-12T01:00:00+0000', permalink: 'https://www.threads.com/@x/post/3' },
    { id: '4', media_type: 'VIDEO', thumbnail_url: 'https://cdn.example/4.jpg', media_url: 'https://cdn.example/4.mp4', text: '', timestamp: '2026-12-11T05:00:00+0000', permalink: 'https://www.threads.com/@pickmycard_tw/post/4' },
    { id: '5', media_type: 'TEXT_POST', text: '私事 #站外', timestamp: '2026-12-12T02:00:00+0000', permalink: 'https://www.threads.com/@pickmycard_tw/post/5' },
    { id: '6', media_type: 'CAROUSEL_ALBUM', text: '多圖', timestamp: '2026-12-09T01:00:00+0000', permalink: 'https://www.threads.com/@pickmycard_tw/post/6' }
  ];
  async function fetchImpl(url) {
    calls.push(url);
    const ok = (obj) => ({ ok: true, status: 200, text: async () => JSON.stringify(obj), arrayBuffer: async () => new ArrayBuffer(8) });
    const bad = (status, body) => ({ ok: false, status, text: async () => body, arrayBuffer: async () => new ArrayBuffer(0) });
    if (opts.down) return bad(500, `{"error":{"message":"down for ${url.split('access_token=')[1] || ''}"}}`);
    if (url.startsWith('https://cdn.example/')) {
      if (opts.brokenImage && url.includes(opts.brokenImage)) return bad(403, 'expired');
      return ok({});
    }
    if (url.startsWith('https://graph.threads.net/refresh_access_token')) return ok({ access_token: 'REFRESHED_bbbbbbbbbbbbbbbbbbbbbb', token_type: 'bearer', expires_in: 5184000 });
    if (url.includes('/me/threads_insights')) return ok({ data: [{ name: 'followers_count', total_value: { value: opts.followers || 321 } }] });
    if (url.includes('/me/threads?')) {
      if (opts.rejectAltText && url.includes('alt_text')) return bad(400, '{"error":{"message":"Tried accessing nonexisting field (alt_text)"}}');
      return ok({ data: posts });
    }
    if (/\/6\/children\?/.test(url)) return ok({ data: [{ id: '61', media_type: 'IMAGE', media_url: 'https://cdn.example/61.jpg' }, { id: '62', media_type: 'IMAGE', media_url: 'https://cdn.example/62.jpg' }, { id: '63', media_type: 'VIDEO', thumbnail_url: 'https://cdn.example/63.jpg' }] });
    return bad(404, 'unknown ' + url);
  }
  return { fetchImpl, calls };
}

function makeEnv() {
  const logs = [];
  const logger = { info: (m, o) => logs.push(['info', m, o]), warn: (m, o) => logs.push(['warn', m, o]), error: (m, o) => logs.push(['error', m, o]) };
  const alerts = [];
  let resizes = 0;
  return {
    db: fakeDb(), bucket: fakeBucket(), logs, alerts, logger,
    resizeCount: () => resizes,
    resize: async (buf, size) => { resizes++; return Buffer.from(`webp${size}`); },
    sendAlert: async (subject, text) => { alerts.push({ subject, text }); },
    serverTimestamp: () => 'SERVER_TS'
  };
}
const run = (env, api, now, seedToken = SECRET) => runThreadsSync({
  db: env.db, bucket: env.bucket, fetchImpl: api.fetchImpl, resize: env.resize, seedToken, now,
  sendAlert: env.sendAlert, logger: env.logger, serverTimestamp: env.serverTimestamp
});

(async () => {
  const T0 = Date.parse('2026-12-12T04:00:00Z');
  const DAY = 86400000;

  // ---- 1. 第一次跑 ----
  const env = makeEnv();
  env.bucket.files.set('public/threads/old.webp', { buf: Buffer.from('x'), meta: {} });
  let api = fakeApi();
  let r = await run(env, api, T0);
  const feed = env.db.docs.get('public/threadsFeed');
  check(r.ok && feed && feed.posts.length === 3, `1. 成功並寫入 3 篇（實際 ${feed && feed.posts.length}）`);
  check(feed.posts.map(p => p.id).join(',') === '4,2,1', `1. 略過轉發與 #站外、新到舊（實際 ${feed.posts.map(p => p.id).join(',')}）`);
  const byId = Object.fromEntries(feed.posts.map(p => [p.id, p]));
  check(/firebasestorage\.googleapis\.com\/v0\/b\/test-bucket\/o\/public%2Fthreads%2F2\.webp\?alt=media&token=/.test(byId['2'].thumb || ''), '1. 圖片貼文縮圖網址是自己的 Storage');
  check(byId['2'].alt === '一張表' && byId['2'].mediaCount === 1, '1. 圖片貼文帶 alt_text、mediaCount 1');
  check(!!byId['4'].thumb && byId['4'].mediaType === 'VIDEO', '1. 影片貼文用封面當縮圖');
  check(api.calls.some(u => u === 'https://cdn.example/4.jpg') && !api.calls.some(u => u.includes('4.mp4')), '1. 影片下載的是封面、不是影片檔');
  check(byId['1'].thumb === null, '1. 純文字貼文沒有縮圖');
  check(feed.updatedAt === 'SERVER_TS', '1. updatedAt 用伺服器時間');
  check(!env.bucket.files.has('public/threads/old.webp'), '1. 舊縮圖被清掉');
  check([...env.bucket.files.keys()].sort().join(',') === 'public/threads/2.webp,public/threads/4.webp', `1. Storage 只留現在用到的縮圖（${[...env.bucket.files.keys()].join(',')}）`);
  const stats = env.db.docs.get('public/threadsStats');
  check(stats && stats.followers.length === 1 && stats.followers[0].count === 321 && stats.followers[0].date === '2026-12-12', '1. 記下今天的追蹤者人數（台北日期）');
  check(env.db.docs.get('_meta/threadsToken').token === SECRET, '1. token 來自 secret');

  // 多圖：把 6 擠進前三名再跑一次（另開環境）
  {
    const e2 = makeEnv();
    const a2 = fakeApi({ posts: fakeApiPosts().filter(p => ['6', '1'].includes(p.id)) });
    await run(e2, a2, T0);
    const p6 = e2.db.docs.get('public/threadsFeed').posts.find(p => p.id === '6');
    check(p6 && p6.mediaCount === 3 && !!p6.thumb && a2.calls.includes('https://cdn.example/61.jpg'), '1. 多圖貼文用第一張、mediaCount＝張數');
  }

  // ---- 2. 第二次跑（6 小時後） ----
  const before = env.resizeCount();
  api = fakeApi();
  r = await run(env, api, T0 + 6 * 3600000);
  check(r.ok && env.resizeCount() === before, `2. 已存在的縮圖不重新縮（縮圖次數 ${before} → ${env.resizeCount()}）`);
  check(!api.calls.some(u => u.startsWith('https://cdn.example/')), '2. 沒有重新下載圖片');
  check(!api.calls.some(u => u.includes('threads_insights')), '2. 同一天不重記追蹤者');

  // ---- 3. token 續期與換 secret ----
  api = fakeApi();
  await run(env, api, T0 + 8 * DAY);
  check(api.calls.some(u => u.startsWith('https://graph.threads.net/refresh_access_token')), '3. 8 天後有續期');
  check(env.db.docs.get('_meta/threadsToken').token === 'REFRESHED_bbbbbbbbbbbbbbbbbbbbbb', '3. 續期後改用新 token');
  check(api.calls.filter(u => u.includes('/me/threads?')).every(u => u.includes('REFRESHED_')), '3. 抓貼文用的是續期後的 token');
  check(env.db.docs.get('public/threadsStats').followers.length === 2, '3. 隔天又記一筆追蹤者');
  api = fakeApi();
  await run(env, api, T0 + 9 * DAY, 'NEWSECRET_cccccccccccccccccccccc');
  check(env.db.docs.get('_meta/threadsToken').token === 'NEWSECRET_cccccccccccccccccccccc', '3. 換了 secret → 改用新的 token');

  // ---- 4. alt_text 不被接受 ----
  {
    const e4 = makeEnv();
    const a4 = fakeApi({ rejectAltText: true });
    const r4 = await run(e4, a4, T0);
    check(r4.ok && e4.db.docs.get('public/threadsFeed').posts.length === 3, '4. alt_text 被拒 → 退回基本欄位照樣成功');
  }

  // ---- 5. 縮圖下載失敗 ----
  {
    const e5 = makeEnv();
    const r5 = await run(e5, fakeApi({ brokenImage: '2.jpg' }), T0);
    const ps = e5.db.docs.get('public/threadsFeed').posts;
    check(r5.ok && ps.find(p => p.id === '2').thumb === null && !!ps.find(p => p.id === '4').thumb, '5. 一張縮圖失敗只影響那篇');
  }

  // ---- 6. 一直失敗 ----
  {
    const e6 = makeEnv();
    await run(e6, fakeApi(), T0);                        // 先成功一次
    const saved = JSON.stringify(e6.db.docs.get('public/threadsFeed'));
    let r6 = await run(e6, fakeApi({ down: true }), T0 + 1 * DAY);
    check(!r6.ok && JSON.stringify(e6.db.docs.get('public/threadsFeed')) === saved, '6. 失敗時不覆寫上次的內容');
    check(e6.alerts.length === 0, '6. 失敗未滿 2 天不提醒');
    await run(e6, fakeApi({ down: true }), T0 + 2 * DAY + 3600000);
    check(e6.alerts.length === 1, `6. 滿 2 天提醒一次（實際 ${e6.alerts.length}）`);
    await run(e6, fakeApi({ down: true }), T0 + 3 * DAY);
    check(e6.alerts.length === 1, '6. 隔天不重複提醒');
    await run(e6, fakeApi({ down: true }), T0 + 10 * DAY);
    check(e6.alerts.length === 2, '6. 7 天後再提醒一次');
    await run(e6, fakeApi(), T0 + 11 * DAY);
    await run(e6, fakeApi({ down: true }), T0 + 14 * DAY);
    check(e6.alerts.length === 3, '6. 恢復成功後又壞掉超過 2 天 → 新的一輪提醒');

    // ---- 7. token 不外洩 ----
    const everything = JSON.stringify(e6.logs) + JSON.stringify(e6.alerts) + JSON.stringify(e6.db.docs.get('_meta/threadsSync'));
    check(!everything.includes(SECRET), '7. log、提醒、狀態文件都不含 token');
  }

  // 沒設 secret
  {
    const e8 = makeEnv();
    const r8 = await run(e8, fakeApi(), T0, '');
    check(!r8.ok && /THREADS_ACCESS_TOKEN/.test(r8.error), '沒設定 secret → 失敗並說明原因');
  }

  check(selectPosts([{ id: 'x', permalink: 'p', timestamp: 'not a date' }]).length === 0, 'selectPosts 丟掉時間格式錯的貼文');

  if (failures.length) { console.log(`\n❌ ${failures.length} 條失敗`); process.exit(1); }
  console.log('\n✅ threadsFeedSync 測試全部通過');
})().catch(e => { console.error(e); process.exit(1); });

function fakeApiPosts() {
  return [
    { id: '1', media_type: 'TEXT_POST', text: '純文字', timestamp: '2026-12-10T01:00:00+0000', permalink: 'https://www.threads.com/@pickmycard_tw/post/1' },
    { id: '6', media_type: 'CAROUSEL_ALBUM', text: '多圖', timestamp: '2026-12-09T01:00:00+0000', permalink: 'https://www.threads.com/@pickmycard_tw/post/6' }
  ];
}
