#!/usr/bin/env node
/**
 * render.mjs - Render the overseas social research HTML report.
 *
 * Usage:
 *   node render.mjs --data data/overseas_xxx.json --analysis data/overseas_xxx.analysis.json \
 *                   [--out reports/xxx_20261223_1830.html]
 *
 * The analysis JSON is produced by the agent (see SKILL.md for the schema).
 * Output is a single self-contained HTML file (inline CSS, no external assets).
 */
import fs from 'node:fs';
import path from 'node:path';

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
const DATA_PATH = path.resolve(arg('data', ''));
const ANALYSIS_PATH = path.resolve(arg('analysis', ''));
if (!arg('data') || !arg('analysis')) { console.error('Error: --data and --analysis are required'); process.exit(1); }

const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
const analysis = JSON.parse(fs.readFileSync(ANALYSIS_PATH, 'utf8'));
const meta = data.meta || {};
const summary = data.summary || {};
const posts = data.posts || [];
const comments = data.comments || [];

const pad = n => String(n).padStart(2, '0');
const now = new Date();
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
const slug = (meta.query || 'report').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'report';
const OUT = path.resolve(arg('out', path.join('reports', `${slug}_${stamp}.html`)));
fs.mkdirSync(path.dirname(OUT), { recursive: true });

// ---------- utils ----------
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = x => { const n = Number(x); return Number.isFinite(n) ? n : 0; };
const fmt = n => n === null || n === undefined ? '—' :
  n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n);
function list(v) { return Array.isArray(v) ? v.filter(x => x !== null && x !== undefined && x !== '') : (v ? [v] : []); }

const score = Math.max(0, Math.min(100, Math.round(num(analysis.score))));
const band = score >= 80 ? { key: 'high', color: '#2F6B45', bg: '#EAF4EE', label: '🟢 市场机会很大' }
  : score >= 60 ? { key: 'mid', color: '#B07A12', bg: '#FFF6E0', label: '🟡 有一定市场潜力' }
  : score >= 40 ? { key: 'fair', color: '#C05A1E', bg: '#FFF0E4', label: '🟠 需要进一步验证' }
  : { key: 'low', color: '#A02B2B', bg: '#FBEAEA', label: '🔴 市场风险较高' };
const verdict = analysis.verdict || band.label;

const platforms = meta.platforms || Object.keys(summary.byPlatform || {});
const bp = summary.byPlatform || {};
const PLATFORM_LABEL = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube', reddit: 'Reddit', x: 'X (Twitter)', facebook: 'Facebook' };

// ---------- sections ----------
function bullets(items, cls = '') {
  const arr = list(items);
  if (!arr.length) return `<p class="empty">未提取到</p>`;
  return `<ul class="${cls}">` + arr.map(x => {
    if (x && typeof x === 'object') {
      const text = x.text || x.point || x.idea || JSON.stringify(x);
      const ev = x.evidence ? `<span class="ev">证据：${esc(x.evidence)}</span>` : '';
      return `<li>${esc(text)}${ev}</li>`;
    }
    return `<li>${esc(x)}</li>`;
  }).join('') + `</ul>`;
}

const stats = [
  ['相关帖子', `${summary.relevantPosts ?? 0}/${summary.totalPosts ?? 0}`, '相关/检索总数'],
  ['抓取评论', String(summary.totalCommentsFetched ?? 0), '高赞样本'],
  ['覆盖平台', String(platforms.length), platforms.join(' · ')],
  ['平均互动', String(Math.round(platforms.reduce((s, p) => s + num((bp[p] || {}).avgEngagement), 0) / Math.max(1, platforms.length))), '各平台相关帖均值'],
];

const platformRows = platforms.map(p => {
  const s = bp[p] || {};
  return `<tr>
    <td><span class="pill">${esc(PLATFORM_LABEL[p] || p)}</span></td>
    <td>${s.posts ?? 0}</td><td>${s.relevant ?? 0}</td><td>${s.commentsFetched ?? 0}</td>
    <td>${fmt(s.totalViews)}</td><td>${fmt(s.totalLikes)}</td><td>${fmt(s.totalComments)}</td><td>${fmt(s.avgEngagement)}</td>
  </tr>`;
}).join('');

function postCards(p) {
  const listP = posts.filter(x => x.platform === p);
  const rel = listP.filter(x => x.relevant);
  const top = (rel.length ? rel : listP).slice().sort((a, b) => num(b.engagement) - num(a.engagement)).slice(0, 3);
  if (!top.length) return '';
  return `<div class="cards">` + top.map((v, i) => {
    const m = v.metrics || {};
    const statsHtml = [
      m.views !== null && m.views !== undefined ? `<span>👁 ${fmt(m.views)}</span>` : '',
      m.likes !== null && m.likes !== undefined ? `<span>❤ ${fmt(m.likes)}</span>` : '',
      m.comments !== null && m.comments !== undefined ? `<span>💬 ${fmt(m.comments)}</span>` : '',
      m.shares !== null && m.shares !== undefined ? `<span>🔁 ${fmt(m.shares)}</span>` : '',
      m.saves !== null && m.saves !== undefined && m.saves ? `<span>⭐ ${fmt(m.saves)}</span>` : '',
    ].filter(Boolean).join('');
    return `<div class="post-card">
      <div class="post-rank">Top${i + 1}</div>
      <div class="post-body">
        <div class="post-title">${esc(v.text || v.title || '(no text)')}</div>
        <div class="post-meta">@${esc(v.author || 'unknown')} · ${esc(String(v.publishedAt || 'date n/a').slice(0, 10))}${v.relevant ? '' : ' · <span class="warn">未确认相关</span>'}</div>
        <div class="post-stats">${statsHtml}<span class="eng">互动 ${fmt(v.engagement)}</span></div>
        <a class="post-link" href="${esc(v.url || '#')}" target="_blank" rel="noopener">${esc(v.url || '')}</a>
      </div>
    </div>`;
  }).join('') + `</div>`;
}

const postsHtml = platforms.map(p => {
  const cards = postCards(p);
  if (!cards) return '';
  return `<h3 class="sub-h">${esc(PLATFORM_LABEL[p] || p)}</h3>${cards}`;
}).join('');

// Top comments: 3 per platform (instead of 10 globally) so one loud platform can't crowd out the rest.
const topComments = platforms.flatMap(p =>
  comments.filter(c => c.text && c.platform === p).sort((a, b) => num(b.likes) - num(a.likes)).slice(0, 3)
);
const commentsHtml = topComments.length ? topComments.map(c => `<div class="cmt">
  <div class="cmt-head"><span class="pill sm">${esc(PLATFORM_LABEL[c.platform] || c.platform)}</span> @${esc(c.author)} · ❤ ${fmt(c.likes)}</div>
  <div class="cmt-text">${esc(c.text)}</div>
</div>`).join('') : `<p class="empty">未抓取到评论</p>`;

const tags = analysis.comment_tags || {};
const TAG_LABEL = [
  ['audience_scene', '人群与场景'], ['functional_value', '功能价值'],
  ['assurance_value', '保障价值'], ['experience_value', '体验价值'],
];
const tagsHtml = `<div class="tags">` + TAG_LABEL.map(([k, label]) =>
  `<div class="tag-card"><h4>${label}</h4>${bullets(tags[k])}</div>`).join('') + `</div>`;

const personas = list(analysis.personas);
const personasHtml = personas.length ? `<div class="per-grid">` + personas.map(p => `<div class="per-card">
  <div class="per-name">${esc(p.name || '用户画像')}</div>
  <div class="per-age">${esc(p.profile || p.age || '')}</div>
  ${p.need ? `<div class="per-row"><b>需求</b>${esc(p.need)}</div>` : ''}
  ${p.motivation ? `<div class="per-row"><b>动机</b>${esc(p.motivation)}</div>` : ''}
  ${p.behavior ? `<div class="per-row"><b>行为</b>${esc(p.behavior)}</div>` : ''}
</div>`).join('') + `</div>` : `<p class="empty">未生成画像</p>`;

const notes = list(analysis.platform_notes);
const notesHtml = notes.length ? notes.map(n => {
  const s = String(n.sentiment || 'neutral').toLowerCase();
  const cls = s.startsWith('pos') ? 'pos' : s.startsWith('neg') ? 'neg' : 'neu';
  const label = cls === 'pos' ? '积极' : cls === 'neg' ? '消极' : '中性/混合';
  return `<div class="note-row"><span class="pill sm">${esc(PLATFORM_LABEL[n.platform] || n.platform || '')}</span><span class="sent ${cls}">${label}</span><span>${esc(n.note || '')}</span></div>`;
}).join('') : `<p class="empty">未提供</p>`;

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(meta.query || '')} · 海外社媒调研报告</title>
<style>
:root{--orange:#D9762E;--green:#2F5D3A;--bg:#FBF7F0;--card:#fff;--ink:#2B2B2B;--muted:#7a7066;--line:#eee6da;}
*{box-sizing:border-box}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--ink);line-height:1.7}
.wrap{max-width:1000px;margin:0 auto;padding:32px 22px 60px}
header{border-bottom:3px solid var(--orange);padding-bottom:18px;margin-bottom:24px}
h1{font-size:26px;margin:0 0 6px;color:var(--green)}
.sub{color:var(--muted);font-size:13.5px}
.score-box{display:flex;align-items:center;gap:22px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:22px 26px;margin:22px 0;box-shadow:0 4px 18px rgba(0,0,0,.05)}
.score-num{font-size:58px;font-weight:800;line-height:1;min-width:110px;text-align:center}
.score-num small{font-size:16px;font-weight:600;color:var(--muted)}
.score-meta{font-size:14.5px}
.score-meta .lbl{font-size:20px;font-weight:700;margin-bottom:4px}
.badge{display:inline-block;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:600}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:20px 0}
.stat{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;text-align:center}
.stat .v{font-size:24px;font-weight:800;color:var(--orange)}
.stat .k{font-size:13px;color:var(--muted);margin-top:2px}
.stat .d{font-size:11px;color:#a39a8e;margin-top:2px;word-break:break-word}
.section{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:22px 24px;margin:18px 0;box-shadow:0 4px 18px rgba(0,0,0,.04)}
.section h2{font-size:19px;color:var(--green);margin:0 0 12px;border-left:5px solid var(--orange);padding-left:12px}
.section p{margin:0 0 8px}
ul{margin:6px 0;padding-left:20px}li{margin:6px 0}
.empty{color:#a39a8e;font-size:13px;margin:0}
.ev{display:block;font-size:12px;color:var(--muted);margin-top:2px}
table{width:100%;border-collapse:collapse;font-size:13.5px}
th,td{padding:9px 10px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}
th:first-child,td:first-child{text-align:left}
th{font-size:12px;color:var(--muted);font-weight:600}
.pill{display:inline-block;background:#F6EFE4;color:var(--green);border-radius:999px;padding:2px 10px;font-size:12px;font-weight:700}
.pill.sm{padding:1px 8px;font-size:11px;margin-right:6px}
.sub-h{font-size:15px;color:var(--orange);margin:18px 0 8px}
.cards{display:flex;flex-direction:column;gap:10px}
.post-card{display:flex;gap:14px;background:#fffaf3;border:1px solid #f0e6d8;border-radius:14px;padding:14px}
.post-rank{font-size:14px;font-weight:800;color:#fff;background:var(--orange);border-radius:10px;min-width:52px;height:52px;display:flex;align-items:center;justify-content:center;flex:none}
.post-title{font-weight:700;font-size:14.5px;line-height:1.5;word-break:break-word}
.post-meta{font-size:12px;color:var(--muted);margin:3px 0}
.post-stats{font-size:13px;color:var(--green);display:flex;gap:12px;flex-wrap:wrap}
.post-stats .eng{font-weight:700}
.pill.sm.warn,.warn{color:#B07A12}
.post-link{display:inline-block;font-size:11.5px;color:#9a8f80;margin-top:4px;word-break:break-all;text-decoration:none}
.post-link:hover{text-decoration:underline}
.cmt{padding:10px 0;border-bottom:1px dashed var(--line)}
.cmt:last-child{border-bottom:0}
.cmt-head{font-size:12px;color:var(--muted)}
.cmt-text{font-size:14px;margin-top:2px;white-space:pre-wrap;word-break:break-word}
.tags{display:grid;grid-template-columns:repeat(2,1fr);gap:14px}
.tag-card{background:#fffaf3;border:1px solid #f0e6d8;border-radius:12px;padding:14px}
.tag-card h4{margin:0 0 6px;color:var(--orange);font-size:15px}
.per-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.per-card{background:#fffaf3;border:1px solid #f0e6d8;border-radius:12px;padding:13px}
.per-name{font-weight:700;color:var(--green)}
.per-age{font-size:12px;color:var(--muted);margin-bottom:6px}
.per-row{font-size:13px;margin:3px 0}
.per-row b{color:var(--orange);margin-right:6px}
.note-row{display:flex;gap:8px;align-items:flex-start;font-size:13.5px;padding:6px 0;border-bottom:1px dashed var(--line)}
.note-row:last-child{border-bottom:0}
.sent{font-size:12px;border-radius:999px;padding:1px 8px;font-weight:600;flex:none}
.sent.pos{background:#EAF4EE;color:#2F6B45}.sent.neg{background:#FBEAEA;color:#A02B2B}.sent.neu{background:#F3EFE8;color:#7a7066}
.meta{font-size:12px;color:var(--muted);text-align:center;margin-top:28px;line-height:1.8}
.caveat{font-size:12px;color:var(--muted);background:#fffaf3;border:1px dashed #e7dccb;border-radius:10px;padding:10px 12px;margin-top:10px}
@media(max-width:720px){.grid{grid-template-columns:repeat(2,1fr)}.tags,.per-grid{grid-template-columns:1fr}.score-box{flex-direction:column;text-align:center}.table-wrap{overflow-x:auto}}
</style></head>
<body><div class="wrap">
<header>
  <h1>${esc(meta.query || '')} · 海外社媒调研报告</h1>
  <div class="sub">关键词：${esc(meta.query || '')}${list(meta.extraKeywords).length ? '（扩展：' + esc(meta.extraKeywords.join(', ')) + '）' : ''} ｜ 平台：${esc(platforms.map(p => PLATFORM_LABEL[p] || p).join(' / '))} ｜ 时间：${esc(meta.timeRange || '')} ｜ 模式：${meta.mode === 'full' ? '完整模式' : '快速模式'} ｜ 数据来源：Monid</div>
</header>

<div class="score-box">
  <div class="score-num" style="color:${band.color}">${score}<small>/100</small></div>
  <div class="score-meta">
    <div class="lbl" style="color:${band.color}">${esc(verdict)}</div>
    <div>综合评分基于讨论热度、需求与痛点强度、竞争缺口、付费/转化可行性、扩散性五个维度，由 Agent 结合抓取到的帖子与评论分析得出。</div>
  </div>
</div>

<div class="grid">
  ${stats.map(([v, k, d]) => `<div class="stat"><div class="v">${esc(v)}</div><div class="k">${esc(k)}</div><div class="d">${esc(d)}</div></div>`).join('')}
</div>

<div class="section"><h2>核心结论</h2><p>${esc(analysis.summary || '（analysis 未提供 summary）').replace(/\n/g, '<br>')}</p></div>

${(() => {
  const L = analysis.labels || {};
  const H = (k, d) => `<div class="section"><h2>${esc(L[k] || d)}</h2>`;
  return [
    H('pain_points', '关键痛点') + bullets(analysis.pain_points) + '</div>',
    H('existing_solutions', '现有解决方案') + bullets(analysis.existing_solutions) + '</div>',
    H('market_signals', '市场信号与证据') + bullets(analysis.market_signals) + '</div>',
    H('opportunities', '市场机会') + bullets(analysis.opportunities) + '</div>',
    H('recommendations', '行动建议') + bullets(analysis.recommendations) + '</div>',
  ].join('\n');
})()}

<div class="section"><h2>平台数据概览</h2>
  <div class="table-wrap"><table>
  <thead><tr><th>平台</th><th>帖子</th><th>相关</th><th>评论抓取</th><th>总播放</th><th>总点赞</th><th>总评论</th><th>均互动</th></tr></thead>
  <tbody>${platformRows}</tbody>
  </table></div>
  <div class="caveat">各平台互动口径：TikTok = 赞 + 藏×2 + 转×3 + 评×3；YouTube = 赞 + 评×3；Reddit = 赞 + 评×2；X = 赞 + 回复×3 + 转发×3；Instagram 主端点只返回播放量（互动按播放量计），hashtag 回退端点返回真实点赞与评论（按 赞 + 评×3），以各帖标注为准，不可混比。</div>
</div>

<div class="section"><h2>各平台热帖 Top 3</h2>${postsHtml || '<p class="empty">无帖子</p>'}</div>

<div class="section"><h2>高赞评论摘录</h2>${commentsHtml}</div>

<div class="section"><h2>${esc((analysis.labels||{}).comment_tags||"评论标签分析（四维）")}</h2>${tagsHtml}</div>

<div class="section"><h2>${esc((analysis.labels||{}).personas||"典型用户画像")}</h2>${personasHtml}</div>

<div class="section"><h2>分平台情绪与观察</h2>${notesHtml}</div>

<div class="meta">
  生成时间：${esc(now.toLocaleString('zh-CN', { hour12: false }))} ｜ 数据来源：Monid（monid.ai）· TikTok / Instagram / YouTube / Reddit / X 公开数据<br>
  数据文件：${esc(path.basename(DATA_PATH))} ｜ 声明：评分是基于公开帖子与评论样本的 AI 判断，反映的是样本内信号，不等同于市场规模或销量预测。
</div>
</div></body></html>`;

fs.writeFileSync(OUT, html);
console.log(`Report written to ${OUT}`);
