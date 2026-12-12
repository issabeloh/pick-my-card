/* ============================================================
 * Pick My Card — Cloud Functions：官方 Threads 最新動態同步（index.js 只負責排程）
 *
 * threadsFeedSync：每 6 小時（台北時間 03/09/15/21 點 23 分）
 *   1. 用 Threads API 抓 @pickmycard_tw 最新的主貼文（不含回覆；略過轉發、略過含 #站外 的貼文）
 *   2. 縮圖下載後縮成 144px webp，存進自己的 Storage（public/threads/<貼文 id>.webp）。
 *      Meta 的圖片網址幾小時就過期，前端不能直接引用。
 *   3. 寫 Firestore public/threadsFeed（前端首頁「官方 Threads 最新動態」讀這份，任何人可讀）
 *   4. 每天記一次追蹤者人數到 public/threadsStats（給 GA4 按鈕點擊對照趨勢）
 *   5. token 上次續期超過 7 天就自動續期（long-lived token 效期 60 天）
 *   6. 抓貼文連續失敗超過 2 天 → 寄提醒（沿用每日摘要的 Email／Webhook 設定），之後每 7 天最多一封
 *
 * token 存放：
 *   - 起始 token 由站長放進 Secret Manager 的 THREADS_ACCESS_TOKEN（申請步驟見 functions/README.md）
 *   - 之後續期出來的 token 存在 Firestore _meta/threadsToken（只有 Admin SDK 讀得到）
 *   - 站長換了 secret（例如 token 過期重新申請）→ 偵測到 secret 變了就改用新的
 *
 * 前端讀法與顯示規則見 docs/project/ui-display.md 第 4b 節。
 * 測試：node tools/threads-sync-test.js（假的 Threads API／Firestore／Storage，不連網）
 * ============================================================ */
'use strict';

const crypto = require('crypto');

const API = 'https://graph.threads.net/v1.0';
const REFRESH_URL = 'https://graph.threads.net/refresh_access_token';
const MAX_POSTS = 3;
const FETCH_LIMIT = 15;                 // 多抓一些，扣掉轉發、#站外 後還有 3 篇
const HIDE_TAG = '#站外';
const THUMB_SIZE = 144;                 // 72px 顯示的兩倍（高解析螢幕）
const THUMB_PREFIX = 'public/threads/';
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_TEXT_CHARS = 300;
const REFRESH_AFTER_MS = 7 * 86400000;
const ALERT_AFTER_MS = 2 * 86400000;
const REALERT_AFTER_MS = 7 * 86400000;
const FOLLOWER_HISTORY_DAYS = 120;

// 抓貼文的欄位。alt_text 文件有列但版本間不一定都支援：完整版失敗就退回基本版
const FIELDS_FULL = 'id,media_type,media_url,thumbnail_url,text,timestamp,permalink,alt_text';
const FIELDS_BASIC = 'id,media_type,media_url,thumbnail_url,text,timestamp,permalink';
const CHILD_FIELDS = 'id,media_type,media_url,thumbnail_url';

class ThreadsApiError extends Error {}

function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }

function taipeiDate(ms) {
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
}

// 錯誤訊息不能帶 token（會進 logs、提醒信）
function redact(text, token) {
  const s = String(text || '');
  return token ? s.split(token).join('<token>') : s;
}

async function getJson(fetchImpl, url, token) {
  const res = await fetchImpl(url);
  const body = await res.text();
  if (!res.ok) throw new ThreadsApiError(`Threads API ${res.status}: ${redact(body, token).slice(0, 300)}`);
  try { return JSON.parse(body); } catch (e) { throw new ThreadsApiError('Threads API 回傳不是 JSON'); }
}

function apiUrl(path, params, token) {
  const q = new URLSearchParams({ ...params, access_token: token });
  return `${API}${path}?${q.toString()}`;
}

// ── token：讀 Firestore，secret 換過就改用 secret；太久沒續期就續期 ──
async function resolveToken({ db, seedToken, fetchImpl, now, logger }) {
  if (!seedToken || String(seedToken).trim().length < 20) {
    throw new ThreadsApiError('THREADS_ACCESS_TOKEN 沒設定（見 functions/README.md「官方 Threads 最新動態」）');
  }
  const seed = String(seedToken).trim();
  const ref = db.doc('_meta/threadsToken');
  const snap = await ref.get();
  let state = snap.exists ? snap.data() : null;
  if (!state || state.seedHash !== sha256(seed) || !state.token) {
    state = { token: seed, seedHash: sha256(seed), refreshedAt: now, expiresAt: null, source: 'secret' };
    await ref.set(state);
    logger.info('threadsFeedSync：改用 Secret Manager 的 token');
  }
  if (now - Number(state.refreshedAt || 0) > REFRESH_AFTER_MS) {
    try {
      const q = new URLSearchParams({ grant_type: 'th_refresh_token', access_token: state.token });
      const r = await getJson(fetchImpl, `${REFRESH_URL}?${q.toString()}`, state.token);
      if (r && r.access_token) {
        state = { ...state, token: r.access_token, refreshedAt: now,
          expiresAt: r.expires_in ? now + Number(r.expires_in) * 1000 : null, source: 'refresh' };
        await ref.set(state);
        logger.info('threadsFeedSync：token 已續期', { expiresAt: state.expiresAt ? new Date(state.expiresAt).toISOString() : null });
      }
    } catch (err) {
      // 續期失敗不擋這次同步（舊 token 可能還有效）；一直失敗的話抓貼文也會開始失敗，那邊會提醒
      logger.error('threadsFeedSync：token 續期失敗', { error: redact(err.message, state.token) });
    }
  }
  return state.token;
}

async function fetchPosts({ fetchImpl, token }) {
  let data;
  try {
    data = await getJson(fetchImpl, apiUrl('/me/threads', { fields: FIELDS_FULL, limit: String(FETCH_LIMIT) }, token), token);
  } catch (err) {
    data = await getJson(fetchImpl, apiUrl('/me/threads', { fields: FIELDS_BASIC, limit: String(FETCH_LIMIT) }, token), token);
  }
  return Array.isArray(data && data.data) ? data.data : [];
}

function selectPosts(raw) {
  return raw
    .filter(p => p && p.id && p.permalink && p.timestamp && Number.isFinite(Date.parse(p.timestamp)))
    .filter(p => p.media_type !== 'REPOST_FACADE')
    .filter(p => !String(p.text || '').includes(HIDE_TAG))
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    .slice(0, MAX_POSTS);
}

// 每篇貼文要縮的那張圖：圖片＝本身；影片＝封面；多圖＝第一張（影片的話用封面）
async function resolveMedia({ fetchImpl, token, post }) {
  if (post.media_type === 'IMAGE') return { source: post.media_url, count: 1 };
  if (post.media_type === 'VIDEO') return { source: post.thumbnail_url, count: 1 };
  if (post.media_type === 'CAROUSEL_ALBUM') {
    const data = await getJson(fetchImpl, apiUrl(`/${encodeURIComponent(post.id)}/children`, { fields: CHILD_FIELDS }, token), token);
    const kids = Array.isArray(data && data.data) ? data.data : [];
    const first = kids[0] || {};
    return { source: first.media_type === 'VIDEO' ? first.thumbnail_url : first.media_url, count: kids.length };
  }
  return { source: null, count: 0 };
}

function downloadUrl(bucketName, path, dlToken) {
  return `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodeURIComponent(path)}?alt=media&token=${dlToken}`;
}

// 已經存過的縮圖直接沿用（貼文 id 不變、圖不會變），只有新貼文才下載＋縮圖
async function ensureThumb({ fetchImpl, bucket, resize, postId, source }) {
  if (!source || !/^https:\/\//.test(source)) return null;
  const path = `${THUMB_PREFIX}${String(postId).replace(/[^A-Za-z0-9_-]/g, '')}.webp`;
  const file = bucket.file(path);
  const [exists] = await file.exists();
  if (exists) {
    const [meta] = await file.getMetadata();
    const t = meta && meta.metadata && meta.metadata.firebaseStorageDownloadTokens;
    if (t) return downloadUrl(bucket.name, path, String(t).split(',')[0]);
  }
  const res = await fetchImpl(source);
  if (!res.ok) throw new Error(`下載縮圖 ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_IMAGE_BYTES) throw new Error(`圖片太大（${buf.length} bytes）`);
  const out = await resize(buf, THUMB_SIZE);
  const dlToken = crypto.randomUUID();
  await file.save(out, {
    resumable: false,
    contentType: 'image/webp',
    metadata: {
      contentType: 'image/webp',
      cacheControl: 'public, max-age=31536000, immutable',
      metadata: { firebaseStorageDownloadTokens: dlToken }
    }
  });
  return downloadUrl(bucket.name, path, dlToken);
}

// 刪掉已經不在最新 3 篇裡的縮圖（都是這支函式自己產生的、隨時能重生）
async function cleanupThumbs({ bucket, keepIds, logger }) {
  const keep = new Set(keepIds.map(id => `${THUMB_PREFIX}${String(id).replace(/[^A-Za-z0-9_-]/g, '')}.webp`));
  const [files] = await bucket.getFiles({ prefix: THUMB_PREFIX });
  for (const f of files) {
    if (!keep.has(f.name)) {
      try { await f.delete(); } catch (err) { logger.warn('threadsFeedSync：舊縮圖刪不掉', { file: f.name }); }
    }
  }
}

async function recordFollowers({ db, fetchImpl, token, now, logger }) {
  const ref = db.doc('public/threadsStats');
  const snap = await ref.get();
  const history = (snap.exists && Array.isArray(snap.data().followers)) ? snap.data().followers : [];
  const today = taipeiDate(now);
  if (history.some(h => h.date === today)) return;   // 一天記一次
  try {
    const data = await getJson(fetchImpl, apiUrl('/me/threads_insights', { metric: 'followers_count' }, token), token);
    const item = Array.isArray(data && data.data) ? data.data.find(d => d.name === 'followers_count') : null;
    const count = item && item.total_value ? Number(item.total_value.value) : NaN;
    if (!Number.isFinite(count)) throw new Error('回傳裡找不到 followers_count');
    const next = history.concat([{ date: today, count }]).slice(-FOLLOWER_HISTORY_DAYS);
    await ref.set({ followers: next, updatedAt: now });
  } catch (err) {
    // 追蹤者人數只是報表用，失敗不影響貼文
    logger.warn('threadsFeedSync：追蹤者人數沒記到', { error: redact(err.message, token) });
  }
}

async function maybeAlert({ db, now, error, sendAlert, logger }) {
  const ref = db.doc('_meta/threadsSync');
  const snap = await ref.get();
  const st = snap.exists ? snap.data() : {};
  const lastSuccessAt = Number(st.lastSuccessAt || 0);
  const failingFor = lastSuccessAt ? now - lastSuccessAt : Infinity;
  const update = { lastError: error, lastErrorAt: now, consecutiveFailures: Number(st.consecutiveFailures || 0) + 1 };
  const alertedAt = Number(st.alertedAt || 0);
  const alertedThisStreak = alertedAt > lastSuccessAt;
  if (failingFor > ALERT_AFTER_MS && (!alertedThisStreak || now - alertedAt > REALERT_AFTER_MS)) {
    const since = lastSuccessAt ? new Date(lastSuccessAt).toISOString() : '從來沒有成功過';
    const text = `[Pick My Card] 官方 Threads 最新動態同步失敗\n\n上次成功：${since}\n錯誤：${error}\n\n` +
      '網站上的 Threads 區塊會停在上次成功的內容，最新一篇超過 60 天就自動隱藏。\n' +
      '最常見原因是 token 過期：照 functions/README.md「官方 Threads 最新動態」重新申請 token、更新 THREADS_ACCESS_TOKEN。';
    try {
      await sendAlert('官方 Threads 最新動態同步失敗', text);
      update.alertedAt = now;
    } catch (err) {
      logger.error('threadsFeedSync：提醒寄不出去', { error: String(err && err.message || err) });
    }
  }
  await ref.set(update, { merge: true });
}

// 主流程。依賴全部從參數進來，測試用假的換掉（tools/threads-sync-test.js）
async function runThreadsSync({ db, bucket, fetchImpl, resize, seedToken, now, sendAlert, logger, serverTimestamp }) {
  let token = '';
  try {
    token = await resolveToken({ db, seedToken, fetchImpl, now, logger });
    const posts = selectPosts(await fetchPosts({ fetchImpl, token }));
    const out = [];
    for (const p of posts) {
      let thumb = null, count = 0;
      try {
        const media = await resolveMedia({ fetchImpl, token, post: p });
        count = media.count;
        thumb = await ensureThumb({ fetchImpl, bucket, resize, postId: p.id, source: media.source });
      } catch (err) {
        // 縮圖失敗只少一張圖，貼文照樣上（前端沒縮圖就是純文字卡）
        logger.warn('threadsFeedSync：縮圖失敗', { post: p.id, error: redact(err.message, token) });
      }
      out.push({
        id: String(p.id),
        permalink: String(p.permalink),
        timestamp: new Date(Date.parse(p.timestamp)).toISOString(),
        text: String(p.text || '').slice(0, MAX_TEXT_CHARS),
        mediaType: String(p.media_type || 'TEXT_POST'),
        mediaCount: count,
        thumb,
        alt: p.alt_text ? String(p.alt_text).slice(0, 200) : ''
      });
    }
    await db.doc('public/threadsFeed').set({ posts: out, updatedAt: serverTimestamp() });
    await cleanupThumbs({ bucket, keepIds: out.map(p => p.id), logger });
    await recordFollowers({ db, fetchImpl, token, now, logger });
    await db.doc('_meta/threadsSync').set({ lastSuccessAt: now, consecutiveFailures: 0, lastCount: out.length }, { merge: true });
    logger.info('threadsFeedSync：完成', { posts: out.length });
    return { ok: true, posts: out.length };
  } catch (err) {
    const msg = redact(err && err.message || err, token).slice(0, 500);
    logger.error('threadsFeedSync：失敗（網站維持上次的內容）', { error: msg });
    await maybeAlert({ db, now, error: msg, sendAlert, logger });
    return { ok: false, error: msg };
  }
}

module.exports = { runThreadsSync, selectPosts, threadsRelative: { taipeiDate, redact }, HIDE_TAG };
