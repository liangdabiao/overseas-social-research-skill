#!/usr/bin/env node
/**
 * collect.mjs - Overseas social media data collector built on the Monid CLI.
 *
 * Searches TikTok / Instagram / YouTube / Reddit / X / Facebook for a keyword, ranks the
 * posts by engagement, pulls comments for the top posts, normalizes everything
 * into one JSON file and writes a compact digest for the agent to analyze.
 *
 * Usage:
 *   node collect.mjs --query "portable blender" [options]
 *
 * Options:
 *   --query <text>         Required. Search keyword (English works best).
 *   --keywords <a,b>       Extra synonyms / related words (full mode: TikTok adds most-liked, Facebook runs #1 as a 2nd query).
 *   --platforms <list>     Comma list of tiktok,instagram,youtube,reddit,x,facebook (default: first five; facebook is opt-in, paid ~$0.02/call).
 *   --mode fast|full       fast = 2 posts/platform comments, full = 4 (default: fast).
 *   --time <range>         this-week | this-month | last-3-months | last-6-months | all-time
 *                          (default: last-3-months; YouTube is never date-filtered).
 *   --out <file>           Output JSON path (default: data/overseas_<slug>_<ts>.json).
 *   --max-posts <n>        Override how many posts per platform get comments.
 *   --concurrency <n>      Parallel Monid calls (default: 4).
 *   --help                 Show this help.
 *
 * Requirements: Node >= 18, Monid CLI installed globally (npm i -g @monid-ai/cli),
 * MONID_API_KEY in the workspace .env (or already configured via `monid keys add`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// ---------- args ----------
const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h') || argv.length === 0) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0].replace(/^[\s\S]*?\/\*\*/, ''));
  process.exit(0);
}
function arg(name, fallback) {
  const i = argv.indexOf('--' + name);
  if (i === -1) return fallback;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error(`Missing value for --${name}`);
  return v;
}
const QUERY = arg('query');
if (!QUERY) { console.error('Error: --query is required'); process.exit(1); }
const EXTRA = (arg('keywords', '') || '').split(',').map(s => s.trim()).filter(Boolean);
const PLATFORMS = (arg('platforms', 'tiktok,instagram,youtube,reddit,x') || '')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const MODE = arg('mode', 'fast');
if (!['fast', 'full'].includes(MODE)) throw new Error('--mode must be fast or full');
const TIME = arg('time', 'last-3-months');
const CONCURRENCY = Math.max(1, Number(arg('concurrency', '4')) || 4);
const MAX_POSTS = Number(arg('max-posts', MODE === 'fast' ? '2' : '4')) || (MODE === 'fast' ? 2 : 4);
for (const p of PLATFORMS) {
  if (!['tiktok', 'instagram', 'youtube', 'reddit', 'x', 'facebook'].includes(p)) throw new Error(`Unknown platform: ${p}`);
}

const TS = new Date();
const pad = n => String(n).padStart(2, '0');
const STAMP = `${TS.getFullYear()}${pad(TS.getMonth() + 1)}${pad(TS.getDate())}_${pad(TS.getHours())}${pad(TS.getMinutes())}`;
const SLUG = slugify(QUERY);
const OUT = path.resolve(arg('out', path.join('data', `overseas_${SLUG}_${STAMP}.json`)));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const DIGEST = OUT.replace(/\.json$/i, '.digest.md');

// ---------- helpers ----------
function slugify(s) {
  return s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'query';
}
function num(x) { const n = Number(x); return Number.isFinite(n) ? n : 0; }
function relDate(s) {
  if (!s) return null;
  const m = String(s).match(/(\d+)\s*(year|month|week|day|hour|minute)s?\s+ago/i);
  if (!m) return s;
  const d = new Date(TS), n = Number(m[1]), unit = m[2].toLowerCase();
  if (unit === 'year') d.setFullYear(d.getFullYear() - n);
  else if (unit === 'month') d.setMonth(d.getMonth() - n);
  else if (unit === 'week') d.setDate(d.getDate() - 7 * n);
  else if (unit === 'day') d.setDate(d.getDate() - n);
  else if (unit === 'hour') d.setHours(d.getHours() - n);
  else if (unit === 'minute') d.setMinutes(d.getMinutes() - n);
  return d.toISOString();
}
function pick(...vals) { for (const v of vals) if (v !== undefined && v !== null && v !== '') return v; return ''; }

// ---------- Monid CLI ----------
function findCli() {
  if (process.env.MONID_CLI_JS && fs.existsSync(process.env.MONID_CLI_JS)) return process.env.MONID_CLI_JS;
  let root = '';
  try { root = execSync('npm root -g', { encoding: 'utf8' }).trim(); } catch { /* ignore */ }
  const candidates = [
    root && path.join(root, '@monid-ai', 'cli', 'dist', 'cli.js'),
    path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@monid-ai', 'cli', 'dist', 'cli.js'),
    '/usr/local/lib/node_modules/@monid-ai/cli/dist/cli.js',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error('Monid CLI not found. Run: npm install -g @monid-ai/cli@latest');
}
const CLI_JS = findCli();
const TMP = fs.mkdtempSync(path.join(process.env.TEMP || process.env.TMPDIR || '/tmp', 'monid-skill-'));
let tmpSeq = 0;
let FREE_LIMITED = false; // set when sft free quota rejects a call, switches comments to paid fallbacks

/** Run one Monid endpoint. Returns parsed JSON or null on failure. */
async function monid(provider, endpoint, opts = {}) {
  const { query, input, wait = 90, retry = 1 } = opts;
  for (let attempt = 0; attempt <= retry; attempt++) {
    const res = await monidOnce(provider, endpoint, { query, input, wait });
    if (res && res.__fatal) return null;
    if (res) return res;
    // transient failure: retry once after a short pause
    if (attempt < retry) await new Promise(r => setTimeout(r, 1500));
  }
  return null;
}

async function monidOnce(provider, endpoint, opts = {}) {
  const { query, input, wait = 90 } = opts;
  const id = ++tmpSeq;
  const args = [CLI_JS, 'run', '-p', provider, '-e', endpoint];
  if (input) {
    const f = path.join(TMP, `in_${id}.json`);
    fs.writeFileSync(f, JSON.stringify(input));
    args.push('--input-file', f);
  }
  if (query) {
    const f = path.join(TMP, `q_${id}.json`);
    fs.writeFileSync(f, JSON.stringify(query));
    args.push('--query-file', f);
  }
  const outFile = path.join(TMP, `out_${id}.json`);
  args.push('-o', outFile, '-w', String(wait));
  let stderr = '';
  try {
    await execFileAsync(process.execPath, args, {
      timeout: (wait + 25) * 1000,
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, MSYS_NO_PATHCONV: '1' },
    });
  } catch (e) {
    stderr = (e.stderr || e.message || '').toString();
    if (/Rate limited/i.test(stderr)) FREE_LIMITED = true;
  }
  if (!fs.existsSync(outFile)) {
    console.error(`  ! ${provider}${endpoint} failed: ${stderr.split('\n').slice(0, 3).join(' ').trim()}`);
    return null;
  }
  try {
    const data = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    if (data && data.error) {
      console.error(`  ! ${provider}${endpoint}: ${data.error.code || ''} ${data.error.message || ''}`.trim());
      // 4xx-style errors won't change on retry (e.g. topic page missing); let the caller fall back.
      return { __fatal: /not_found|invalid|bad_request|unauthor|forbidden/i.test(data.error.code || '') };
    }
    return data;
  } catch {
    return null;
  }
}

async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const i = next++;
      try { results[i] = await worker(items[i], i); } catch (e) { results[i] = null; console.error('  ! ' + e.message); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

// ---------- time ----------
function sinceDate() {
  const d = new Date(TS);
  d.setHours(0, 0, 0, 0);
  if (TIME === 'this-week') d.setDate(d.getDate() - 7);
  else if (TIME === 'this-month') d.setDate(1);
  else if (TIME === 'last-3-months') d.setDate(d.getDate() - 90);
  else if (TIME === 'last-6-months') d.setDate(d.getDate() - 180);
  else return null;
  return d;
}
const SINCE = sinceDate();
const TT_TIME = ['this-week', 'this-month', 'last-3-months', 'last-6-months', 'all-time'].includes(TIME) ? TIME : 'last-3-months';
const RD_TIME = { 'this-week': 'week', 'this-month': 'month', 'last-3-months': 'year', 'last-6-months': 'year', 'all-time': 'all' }[TIME] || 'year';

// ---------- relevance ----------
const STOP = new Set(['the', 'and', 'for', 'with', 'best', 'how', 'to', 'of', 'in', 'on', 'a', 'an', 'is', 'are',
  'my', 'your', 'vs', 'or', 'at', 'from', 'by', 'top', 'review', 'reviews', 'near', 'me', 'you', 'it', 'this', 'that', 'best']);
const TOKEN_RE = /[\p{L}\p{N}]+/gu;
const uniq = a => [...new Set(a)];
const PRIMARY = uniq((QUERY.toLowerCase().match(TOKEN_RE) || []).filter(t => t.length > 2 && !STOP.has(t)));
if (PRIMARY.length === 0) PRIMARY.push(...(QUERY.toLowerCase().match(TOKEN_RE) || [QUERY.toLowerCase()]));
const EXTRA_TERMS = uniq((EXTRA.join(' ').toLowerCase().match(TOKEN_RE) || []).filter(t => t.length > 2 && !STOP.has(t)));
const NEED = PRIMARY.length <= 1 ? 1 : Math.max(1, Math.ceil(PRIMARY.length * 0.6));

function isRelevant(text) {
  if (!text) return false;
  const t = String(text).toLowerCase();
  if (EXTRA_TERMS.some(term => t.includes(term))) return true;
  let matched = 0;
  for (const term of PRIMARY) if (t.includes(term)) matched++;
  return matched >= NEED;
}

// ---------- collectors ----------
const posts = [];
const comments = [];
const calls = [];

async function collectTikTok() {
  const variants = MODE === 'fast' ? ['relevance'] : ['relevance', 'most-liked'];
  const seen = new Set();
  for (const sortBy of variants) {
    const r = await monid('unlimitedscrapers', '/tiktok/search-keyword', {
      query: { query: QUERY, date_posted: TT_TIME, sort_by: sortBy, fields: 'clean', count: 30 },
    });
    calls.push({ platform: 'tiktok', endpoint: 'unlimitedscrapers /tiktok/search-keyword', ok: !!r });
    const arr = r?.data || r?.items || [];
    for (const v of arr) {
      const id = String(v.id || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const stats = v.stats || {};
      const author = v.author?.username || v.author?.nickname || 'unknown';
      const text = v.desc || '';
      const hashtags = Array.isArray(v.hashtags) ? v.hashtags.map(h => '#' + h).join(' ') : '';
      const metrics = {
        views: num(stats.views), likes: num(stats.likes), comments: num(stats.comments),
        shares: num(stats.shares), saves: num(stats.saves),
      };
      posts.push({
        platform: 'tiktok', id, url: v.url || (id ? `https://www.tiktok.com/@${author}/video/${id}` : ''),
        author, text,
        publishedAt: v.create_time || null,
        region: v.region || null,
        metrics,
        engagement: metrics.likes + metrics.saves * 2 + metrics.shares * 3 + metrics.comments * 3,
        engagementBasis: 'likes + saves*2 + shares*3 + comments*3',
        relevant: isRelevant(text + ' ' + hashtags),
      });
    }
  }
}

async function collectInstagram() {
  const r = await monid('litescrape', '/instagram/search-popular', { query: { query: QUERY } });
  calls.push({ platform: 'instagram', endpoint: 'litescrape /instagram/search-popular', ok: !!r });
  let arr = r?.posts || [];
  let alt = false;
  // search-popular resolves the query to an IG topic page; niche topics (e.g. "deepseek") 404 upstream.
  // Fallback: hashtag search (paid, $0.0019/call, returns real likes + comments instead of play_count).
  if (!arr.length) {
    const tag = (QUERY.toLowerCase().match(/[a-z0-9]+/g) || []).join('');
    const fb = tag ? await monid('scrapecreators', '/instagram/search-hashtag', { query: { hashtag: tag, media_type: 'all' }, retry: 0 }) : null;
    calls.push({ platform: 'instagram', endpoint: 'scrapecreators /instagram/search-hashtag (fallback)', ok: !!fb });
    if (fb?.posts?.length) { arr = fb.posts; alt = true; }
  }
  for (const v of arr) {
    const url = v.url || (v.shortcode ? `https://www.instagram.com/p/${v.shortcode}/` : '');
    const author = v.owner?.username || 'unknown';
    const text = v.caption || '';
    const published = v.taken_at
      ? (typeof v.taken_at === 'string'
          ? v.taken_at
          : new Date(num(v.taken_at) < 1e12 ? num(v.taken_at) * 1000 : num(v.taken_at)).toISOString())
      : null;
    if (alt) {
      const metrics = { views: num(v.video_play_count) || null, likes: num(v.like_count), comments: num(v.comment_count), shares: null, saves: null };
      posts.push({
        platform: 'instagram', id: v.shortcode || v.id || url, url, author, text,
        publishedAt: published, mediaType: v.product_type || null,
        metrics,
        engagement: metrics.likes + metrics.comments * 3,
        engagementBasis: 'likes + comments*3 (hashtag fallback)',
        relevant: isRelevant(text) || isRelevant(url),
      });
      continue;
    }
    const views = num(v.play_count);
    posts.push({
      platform: 'instagram', id: v.shortcode || v.id || url, url,
      author, text, publishedAt: published, mediaType: v.type || null,
      metrics: { views, likes: null, comments: null, shares: null, saves: null },
      engagement: views,
      engagementBasis: 'views (Instagram search returns play_count only)',
      relevant: isRelevant(text) || isRelevant(url),
    });
  }
}

async function collectYouTube() {
  let r = await monid('sft', '/free/youtube/search', { input: { query: QUERY, limit: MODE === 'fast' ? 8 : 10 } });
  calls.push({ platform: 'youtube', endpoint: 'sft /free/youtube/search', ok: !!r });
  if (r?.videos?.length) {
    for (const v of r.videos) {
      const id = v.id || '';
      const title = v.title || '';
      const desc = v.text || '';
      const metrics = { views: num(v.views), likes: num(v.likes), comments: num(v.comments), shares: null, saves: null };
      posts.push({
        platform: 'youtube', id, url: v.url || (id ? `https://www.youtube.com/watch?v=${id}` : ''),
        author: v.channel?.handle ? '@' + v.channel.handle.replace(/^@/, '') : (v.channel?.name || 'unknown'),
        authorName: v.channel?.name || null,
        text: title, description: desc, publishedAt: v.postedAt || null,
        metrics,
        engagement: metrics.likes + metrics.comments * 3,
        engagementBasis: 'likes + comments*3',
        relevant: isRelevant(title + ' ' + desc),
      });
    }
    return;
  }
  // Fallback: crawl4ai returns views/channel but no likes/comments.
  const fb = await monid('crawl4ai', '/youtube/search', { input: { query: QUERY, limit: MODE === 'fast' ? 8 : 10 } });
  calls.push({ platform: 'youtube', endpoint: 'crawl4ai /youtube/search', ok: !!fb });
  for (const v of fb?.rows || []) {
    const id = v.video_id || '';
    const title = v.title || '';
    const desc = v.description || '';
    const metrics = { views: num(String(v.views || '').replace(/[^\d.]/g, '')), likes: null, comments: null, shares: null, saves: null };
    posts.push({
      platform: 'youtube', id, url: v.url || (id ? `https://www.youtube.com/watch?v=${id}` : ''),
      author: v.channel || 'unknown',
      text: title, description: desc, publishedAt: relDate(v.published),
      metrics,
      engagement: metrics.views,
      engagementBasis: 'views (crawl4ai fallback; likes/comments unavailable)',
      relevant: isRelevant(title + ' ' + desc),
    });
  }
}

async function collectReddit() {
  const r = await monid('litescrape', '/reddit/search', {
    query: { q: QUERY, limit: MODE === 'fast' ? 25 : 50, sort: 'relevance', time: RD_TIME },
  });
  calls.push({ platform: 'reddit', endpoint: 'litescrape /reddit/search', ok: !!r });
  for (const v of r?.posts || []) {
    const text = v.title || '';
    const metrics = { views: null, likes: num(v.score), comments: num(v.num_comments), shares: null, saves: null };
    posts.push({
      platform: 'reddit', id: String(v.id || ''), url: v.link || '',
      author: (v.author || '').replace(/^\/u\//, '') || 'unknown',
      text, subreddit: v.subreddit || null, publishedAt: v.published_at || null,
      metrics,
      engagement: metrics.likes + metrics.comments * 2,
      engagementBasis: 'score(upvotes) + comments*2',
      relevant: isRelevant(text),
    });
  }
}

async function collectX() {
  let q = QUERY;
  if (SINCE) {
    const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    q += ` after:${ymd(SINCE)}`;
  }
  const r = await monid('sft', '/free/x/search', { input: { query: q, limit: 10 } });
  calls.push({ platform: 'x', endpoint: 'sft /free/x/search', ok: !!r });
  for (const v of r?.posts || []) {
    const metrics = { views: num(v.views), likes: num(v.likes), comments: num(v.comments), shares: num(v.reposts), saves: null };
    const text = v.text || '';
    posts.push({
      platform: 'x', id: String(v.id || ''), url: v.url || '',
      author: v.author?.handle || 'unknown', text, publishedAt: v.postedAt || null,
      metrics,
      engagement: metrics.likes + metrics.comments * 3 + metrics.shares * 3,
      engagementBasis: 'likes + replies*3 + reposts*3',
      relevant: isRelevant(text),
    });
  }
  if (r?.posts?.length) return;
  // Fallback when the free sft quota is exhausted: paid X search (Google-indexed posts, no date filter).
  const fb = await monid('scrapecreators', '/twitter/search-posts', { query: { query: QUERY }, retry: 0 });
  calls.push({ platform: 'x', endpoint: 'scrapecreators /twitter/search-posts (paid fallback)', ok: !!fb });
  for (const v of fb?.posts || []) {
    const lg = v.legacy || {};
    const url = v.url || (v.rest_id ? `https://x.com/i/status/${v.rest_id}` : '');
    const handle = (url.match(/x\.com\/([^/]+)\//) || [])[1] || 'unknown';
    const text = lg.full_text || '';
    const views = typeof v.views === 'object' ? num(v.views?.count) : num(v.views);
    const metrics = { views, likes: num(lg.favorite_count), comments: num(lg.reply_count), shares: num(lg.retweet_count), saves: null };
    const created = lg.created_at ? new Date(lg.created_at) : null;
    posts.push({
      platform: 'x', id: String(v.rest_id || lg.id_str || ''), url,
      author: handle, text, publishedAt: created && !isNaN(created) ? created.toISOString() : null,
      metrics,
      engagement: metrics.likes + metrics.comments * 3 + metrics.shares * 3,
      engagementBasis: 'likes + replies*3 + reposts*3',
      relevant: isRelevant(text),
    });
  }
}

/**
 * Facebook: paid only (no free sft endpoint). anyapi /facebook.search_posts, route=socialcrawl
 * ($0.00102/result, max $0.0204 per 20-post call, ~79% uptime). full mode runs a 2nd query from --keywords.
 */
async function collectFacebook() {
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const queries = MODE === 'full' && EXTRA.length ? [QUERY, EXTRA[0]] : [QUERY];
  const seen = new Set();
  for (const q of queries) {
    const input = { query: q, limit: 20, route: 'socialcrawl' };
    if (SINCE) input.startDate = ymd(SINCE);
    input.endDate = ymd(TS);
    const r = await monid('anyapi', '/facebook.search_posts', { input, retry: 0 });
    calls.push({ platform: 'facebook', endpoint: `anyapi /facebook.search_posts (q=${q}, socialcrawl)`, ok: !!r });
    for (const v of r?.data?.items || []) {
      const id = String(v.id || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const text = v.text || '';
      const metrics = { views: null, likes: num(v.reactionCount), comments: num(v.commentCount), shares: num(v.shareCount), saves: null };
      posts.push({
        platform: 'facebook', id, url: v.url || '',
        author: v.authorName || 'unknown', text,
        publishedAt: v.createdUtc ? new Date(num(v.createdUtc) * 1000).toISOString() : null,
        metrics,
        engagement: metrics.likes + metrics.comments * 3 + metrics.shares * 3,
        engagementBasis: 'reactions + comments*3 + shares*3',
        relevant: isRelevant(text),
      });
    }
  }
}

const SEARCH = { tiktok: collectTikTok, instagram: collectInstagram, youtube: collectYouTube, reddit: collectReddit, x: collectX, facebook: collectFacebook };

function normFreeComments(platform, res) {
  if (!res) return [];
  const arr = platform === 'x' ? res.replies : res.comments;
  return (arr || []).map(c => ({
    author: platform === 'x' ? (c.author?.handle || 'unknown') : (c.author || 'unknown'),
    text: c.text || '',
    likes: c.likes,
    replies: platform === 'x' ? c.comments : c.replies,
    postedAt: c.postedAt || null,
  })).filter(c => c.text);
}

/** Paid comment fallbacks, used only when the free sft quota is exhausted. */
async function paidComments(post, limit) {
  if (post.platform === 'tiktok') {
    const r = await monid('unlimitedscrapers', '/tiktok/comments', { query: { url: post.url, count: limit, fields: 'clean' }, retry: 0 });
    calls.push({ platform: 'tiktok', endpoint: 'unlimitedscrapers /tiktok/comments (paid fallback)', ok: !!r, postId: post.id });
    return (r?.data || []).map(c => ({ author: c.author?.username || 'unknown', text: c.text || '', likes: c.likes, replies: c.reply_count, postedAt: c.create_time }));
  }
  if (post.platform === 'instagram') {
    const r = await monid('scrapecreators', '/instagram/post-comments', { query: { url: post.url }, retry: 0 });
    calls.push({ platform: 'instagram', endpoint: 'scrapecreators /instagram/post-comments (paid fallback)', ok: !!r, postId: post.id });
    return (r?.comments || []).map(c => ({ author: c.user?.username || 'unknown', text: c.text || '', likes: c.comment_like_count, replies: c.child_comment_count, postedAt: c.created_at }));
  }
  if (post.platform === 'youtube') {
    const r = await monid('dataforseo', '/serp/youtube-comments', { input: { video_id: post.id, location_code: 2840, language_code: 'en' }, retry: 0 });
    calls.push({ platform: 'youtube', endpoint: 'dataforseo /serp/youtube-comments (paid fallback)', ok: !!r, postId: post.id });
    const page = Array.isArray(r) ? r[0] : r;
    return (page?.items || []).map(c => ({ author: (c.author_name || '').replace(/^@/, '') || 'unknown', text: c.text || '', likes: c.likes_count, replies: c.reply_count, postedAt: c.timestamp }));
  }
  if (post.platform === 'reddit') {
    const r = await monid('anyapi', '/reddit.post_comments', { input: { url: post.url }, retry: 0 });
    calls.push({ platform: 'reddit', endpoint: 'anyapi /reddit.post_comments (paid fallback)', ok: !!r, postId: post.id });
    return (r?.data?.comments || []).map(c => ({ author: c.author || 'unknown', text: c.body || '', likes: c.score, replies: 0,
      postedAt: c.createdUtc ? new Date(Number(c.createdUtc) * 1000).toISOString() : null }));
  }
  if (post.platform === 'x') {
    const r = await monid('anyapi', '/twitter.replies', { input: { url: post.url, limit }, retry: 0 });
    calls.push({ platform: 'x', endpoint: 'anyapi /twitter.replies (paid fallback)', ok: !!r, postId: post.id });
    return (r?.data?.items || []).map(c => ({ author: c.authorHandle || 'unknown', text: c.text || '', likes: c.likeCount, replies: c.replyCount,
      postedAt: c.createdUtc ? new Date(Number(c.createdUtc) * 1000).toISOString() : null }));
  }
  if (post.platform === 'facebook') {
    const r = await monid('anyapi', '/facebook.post_comments', { input: { url: post.url, pages: 1 }, retry: 0 });
    calls.push({ platform: 'facebook', endpoint: 'anyapi /facebook.post_comments', ok: !!r, postId: post.id });
    return (r?.data?.comments || []).map(c => ({ author: c.author || 'unknown', text: c.text || '', likes: c.reactions, replies: c.replies,
      postedAt: c.createdUtc ? new Date(Number(c.createdUtc) * 1000).toISOString() : null }));
  }
  return [];
}

const FREE_EP = {
  tiktok: ['/free/tiktok/comments', url => ({ video: url, limit: 20 })],
  instagram: ['/free/instagram/comments', url => ({ post: url, limit: 20 })],
  youtube: ['/free/youtube/comments', url => ({ video: url, limit: 20 })],
  reddit: ['/free/reddit/comments', url => ({ post: url, limit: 20 })],
  x: ['/free/x/replies', url => ({ post: url, limit: 20 })],
};

async function fetchComments(post, limit = 20) {
  let list = [];
  let ep = '';
  if (!FREE_LIMITED) {
    const [pathname, mk] = FREE_EP[post.platform] || [];
    if (pathname) {
      const body = mk(post.platform === 'youtube' ? post.id : post.url);
      if (body.limit) body.limit = limit;
      const res = await monid('sft', pathname, { input: body, retry: 0 });
      ep = 'sft ' + pathname;
      calls.push({ platform: post.platform, endpoint: ep, ok: !!res, postId: post.id });
      list = normFreeComments(post.platform, res);
    }
  }
  // Free quota exhausted, free call rate-limited, or platform has no free endpoint (facebook): use paid.
  if (!list.length && (FREE_LIMITED || !FREE_EP[post.platform])) {
    list = await paidComments(post, limit);
  }
  for (const c of list) {
    comments.push({ platform: post.platform, postId: post.id, postUrl: post.url, ...c });
  }
  post.commentsFetched = list.length > 0;
}

// ---------- run ----------
console.log(`[1/3] Searching "${QUERY}" on ${PLATFORMS.join(', ')} (${MODE} mode, time=${TIME}) ...`);
// Searches run one platform at a time: some providers (litescrape) are flaky when hit concurrently.
for (const p of PLATFORMS) await SEARCH[p]();
console.log(`  searches done: ${calls.filter(c => c.ok).length}/${PLATFORMS.length} ok`);

// rank: relevant first, then engagement desc, then newest
const byRank = (a, b) => (Number(b.relevant) - Number(a.relevant)) || (b.engagement - a.engagement);
posts.sort(byRank);

const forComments = [];
for (const p of PLATFORMS) {
  const list = posts.filter(x => x.platform === p);
  const relevant = list.filter(x => x.relevant);
  const chosen = (relevant.length ? relevant : list).slice(0, MAX_POSTS);
  for (const post of chosen) {
    if (post.platform === 'youtube' && !post.id) continue;
    forComments.push(post);
  }
}
console.log(`[2/3] Fetching comments for ${forComments.length} posts ...`);
await pool(forComments, Math.min(CONCURRENCY, 4), async post => { await fetchComments(post); });

// ---------- summary ----------
const byPlatform = {};
for (const p of PLATFORMS) {
  const list = posts.filter(x => x.platform === p);
  const rel = list.filter(x => x.relevant);
  const cm = comments.filter(c => c.platform === p);
  const sum = (arr, f) => arr.reduce((s, x) => s + num(f(x)), 0);
  byPlatform[p] = {
    posts: list.length,
    relevant: rel.length,
    commentsFetched: cm.length,
    topPostsAnalyzed: list.filter(x => x.commentsFetched !== undefined).length,
    totalViews: sum(rel, x => x.metrics.views),
    totalLikes: sum(rel, x => x.metrics.likes),
    totalShares: sum(rel, x => x.metrics.shares),
    totalComments: sum(rel, x => x.metrics.comments),
    avgEngagement: rel.length ? Math.round(sum(rel, x => x.engagement) / rel.length) : 0,
  };
}
const dataset = {
  meta: {
    query: QUERY, extraKeywords: EXTRA, terms: { primary: PRIMARY, extra: EXTRA_TERMS, neededMatches: NEED }, platforms: PLATFORMS, mode: MODE, timeRange: TIME,
    generatedAt: TS.toISOString(), source: 'Monid (monid.ai)', endpointCalls: calls,
  },
  summary: {
    totalPosts: posts.length,
    relevantPosts: posts.filter(x => x.relevant).length,
    totalCommentsFetched: comments.length,
    byPlatform,
  },
  posts,
  comments,
};
fs.writeFileSync(OUT, JSON.stringify(dataset, null, 2));

// ---------- digest ----------
const fmt = n => n === null || n === undefined ? '-' :
  n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n);
const cut = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

let md = `# Digest: "${QUERY}" (${TIME}, ${MODE} mode)\n\n`;
md += `Generated: ${dataset.meta.generatedAt}\nPosts: ${dataset.summary.totalPosts} total, ${dataset.summary.relevantPosts} relevant | Comments fetched: ${dataset.summary.totalCommentsFetched}\n\n`;
md += `## Platform summary\n\n| Platform | Posts | Relevant | Comments fetched | Total views | Total likes | Avg engagement |\n|---|---:|---:|---:|---:|---:|---:|\n`;
for (const p of PLATFORMS) {
  const s = byPlatform[p];
  md += `| ${p} | ${s.posts} | ${s.relevant} | ${s.commentsFetched} | ${fmt(s.totalViews)} | ${fmt(s.totalLikes)} | ${fmt(s.avgEngagement)} |\n`;
}

md += `\n## Top posts per platform (relevant first, ranked by engagement)\n`;
for (const p of PLATFORMS) {
  const list = posts.filter(x => x.platform === p);
  const rel = list.filter(x => x.relevant);
  const top = (rel.length ? rel : list).slice(0, 5);
  md += `\n### ${p} (${rel.length}/${list.length} relevant)\n`;
  if (!top.length) { md += `_no results_\n`; continue; }
  top.forEach((v, i) => {
    const m = v.metrics;
    const parts = [`views ${fmt(m.views)}`, `likes ${fmt(m.likes)}`, `comments ${fmt(m.comments)}`];
    if (m.shares !== null) parts.push(`shares ${fmt(m.shares)}`);
    if (m.saves !== null && m.saves) parts.push(`saves ${fmt(m.saves)}`);
    md += `${i + 1}. [${v.platform}] @${v.author} · ${String(v.publishedAt || 'date n/a').slice(0, 10)} · ${parts.join(' · ')} · engagement ${fmt(v.engagement)} (${v.engagementBasis})\n`;
    md += `   ${v.relevant ? 'RELEVANT' : 'NOT VERIFIED'} · ${cut(v.text, 260)}${!v.text && v.description ? cut(v.description, 200) : ''}\n   ${v.url}\n`;
  });
}

md += `\n## Top comments (ranked by likes, max 22)\n`;
const topComments = [...comments].sort((a, b) => b.likes - a.likes).slice(0, 22);
if (!topComments.length) md += `_no comments fetched_\n`;
for (const c of topComments) {
  md += `- [${c.platform}] @${c.author} (${fmt(c.likes)} likes): ${cut(c.text, 260)}\n`;
}

md += `\n## Notes for analysis\n`;
md += `- Weights: engagement is platform-specific (see parentheses). Instagram exposes views only; never read IG engagement as likes. Reddit results are keyword-noisy: rely on posts flagged RELEVANT, ignore NOT VERIFIED ones.\n`;
md += `- Cite evidence as [platform] @author (metric) so conclusions stay auditable.\n`;
fs.writeFileSync(DIGEST, md);

// ---------- console ----------
console.log(`[3/3] Done.`);
console.log(`Data:   ${OUT}`);
console.log(`Digest: ${DIGEST}`);
console.log(`Stats:  ${dataset.summary.relevantPosts}/${dataset.summary.totalPosts} relevant posts, ${dataset.summary.totalCommentsFetched} comments, ${calls.filter(c => c.ok).length}/${calls.length} endpoint calls ok`);
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(0);
