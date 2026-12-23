---
name: overseas-social-research
description: >
  海外社媒调研 / 出海市场验证器。基于 Monid 数据接口，检索 TikTok、Instagram、YouTube、Reddit、X 上的公开帖子与评论，
  分析需求、痛点、竞品方案与情绪，给出 0-100 综合评分并生成自包含 HTML 调研报告。
  触发词：海外社媒调研、出海选品验证、验证这个海外想法、海外市场验证、TikTok/Instagram/YouTube/Reddit 调研、
  overseas social research、market validation、global social listening。
---

# 海外社媒调研（overseas-social-research）

## 你的任务

用户给一个研究问题或商业想法（例如「便携榨汁杯在欧美有没有市场」「TikTok 上 deepseek 的声量」），你完成 4 步：

1. **明确问题** — 把想法转成 1 个英文搜索词 + 可选同义词，确认平台与时间范围
2. **采集数据** — 运行 `scripts/collect.mjs`，由它调用 Monid 完成搜索、排序、抓评论、写数据与摘要
3. **AI 分析** — 读摘要（digest），判断相关性、提炼痛点/信号/情绪，给出评分，写成 `analysis.json`
4. **生成报告** — 运行 `scripts/render.mjs` 产出 HTML 报告，给用户一句话结论

脚本内已封装全部接口细节（端点选择、参数、成本控制、去重、归一化）。**不要手写 curl 逐个调**，除非脚本失败需要排障。

---

## 凭证与环境

- **Monid CLI**（必需）：`npm install -g @monid-ai/cli@latest`，Node ≥ 18。本项目已安装。
- **API Key**：从工作目录 `.env` 的 `MONID_API_KEY` 读取；已在 `monid keys add` 中激活过则可直接用。
  - 检查：`monid whoami` 能返回用户/workspace 即可。
  - 缺失时向用户索取 Key，写入工作目录 `.env`（`MONID_API_KEY=<key>`），只回显前 4 位；**任何真实密钥都不能写进 SKILL.md / 脚本 / 报告**。
- **运行目录**：在工作目录（workspace 根）执行脚本，产物落在 `data/` 与 `reports/`。
- **Skill 目录**：下文 `<skill-dir>/scripts/...` 指本 skill 的安装目录，按你的 Agent 约定取值，例如 `.agent/skills/overseas-social-research`、`.claude/skills/overseas-social-research`、`.workbuddy/skills/overseas-social-research` 或 `~/.agent/skills/...`。
- **成本**：Monid workspace 钱包按次计费。免费额度可用时，快速模式约 **$0.001**；`sft /free/*` 额度耗尽时脚本自动切付费兜底，快速模式约 **$0.005–0.012**、完整模式最坏约 **$0.02**。运行前若钱包余额为 0，先提示用户充值（`monid balance`）。

> Git Bash 下手动调 CLI 时，`-e /xxx` 会被路径改写，需加前缀 `MSYS_NO_PATHCONV=1`（脚本内已处理）。

---

## 数据源（Monid 端点）

| 平台 | 搜索（主 / 兜底） | 评论（主 / 兜底） |
|---|---|---|
| TikTok | `unlimitedscrapers /tiktok/search-keyword` $0.00027 | `sft /free/tiktok/comments` / `unlimitedscrapers /tiktok/comments` $0.0004 |
| Instagram | `litescrape /instagram/search-popular` $0.00015 → 空/404 时回退 `scrapecreators /instagram/search-hashtag` $0.0019（返回真实点赞+评论） | `sft /free/instagram/comments` / `scrapecreators /instagram/post-comments` $0.0019 |
| YouTube | `sft /free/youtube/search` → 回退 `crawl4ai /youtube/search` $0.00027 | `sft /free/youtube/comments` / `dataforseo /serp/youtube-comments` $0.002 |
| Reddit | `litescrape /reddit/search` $0.00015 | `sft /free/reddit/comments` / `anyapi /reddit.post_comments` $0.0005 |
| X (Twitter) | `sft /free/x/search` → 回退 `scrapecreators /twitter/search-posts` $0.0019（无日期过滤） | `sft /free/x/replies` → 付费回退 `anyapi /twitter.replies` $0.0002 |
| Facebook（可选，需显式指定） | `anyapi /facebook.search_posts` route=socialcrawl $0.00102/条（每次最多 20 条，约 $0.0204；无排序参数；full 模式用 `--keywords` 第 1 个词再搜一轮） | 仅付费 `anyapi /facebook.post_comments` $0.0012/首屏（约 8–10 条） |

- `sft /free/*` 共用免费额度：**50 次/小时、200 次/天（按 workspace）**。脚本自动处理：额度耗尽后评论切付费兜底（含 X）；YouTube / X 搜索自动走付费回退；Instagram 主题页 404 时自动回退 hashtag 搜索。快速模式约 12 次免费调用，完整模式约 22 次。
- 兜底开关由脚本内部判断（检测到 `Rate limited on sft` 即切换），无需手动传参；`meta.endpointCalls` 会记录每次实际调用的端点，报告与结论里可据此说明数据口径。
- Facebook 不在默认平台列表，需传 `--platforms facebook`；搜索每次最多 20 条且无排序参数，评论只抓首屏（8–10 条），样本偏小需在报告标注置信度。
- 互动口径（各平台不同，脚本已写入 `engagementBasis`，报告只做平台内比较）：
  - TikTok = 赞 + 藏×2 + 转×3 + 评×3
  - YouTube = 赞 + 评×3；Reddit = upvotes + 评×2；X = 赞 + 回复×3 + 转发×3；Facebook = 反应 + 评×3 + 转×3（无播放量）
  - Instagram 主端点（search-popular）只返回 `play_count`，**互动 = 播放量，不是点赞**；hashtag 回退端点返回真实 `like_count`/`comment_count`（互动 = 赞 + 评×3）。按帖的 `engagementBasis` 为准，两者不可混比

---

## 工作流

### Step 0：明确研究问题

- 把用户的中文想法翻成**目标市场的英文搜索词**（美国/英国/东南亚/欧洲通用英文；日本可换日文）。
- 可选同义词：`--keywords "mini blender,blender bottle"` 提高召回（任一命中即算相关）。
- 时间范围 `--time`：默认 `last-3-months`；看趋势用 `this-month` / `this-week`；老品类可 `last-6-months`。
- 模式：
  - ⚡ `fast`（默认，2–3 分钟）：每平台评论取 Top 2 帖，Reddit 25 条，适合快速判断
  - 🐢 `full`（4–6 分钟）：每平台 Top 4 帖，TikTok 额外合并 most-liked 结果，Reddit 50 条，适合要出正式报告
- 如果用户没说清目标国家/语言，按英文关键词 + 全球数据先跑，别反复追问。

### Step 1：采集

```bash
node <skill-dir>/scripts/collect.mjs \
  --query "portable blender" \
  --mode fast \
  --time last-3-months \
  --out data/overseas_portable_blender.json
```

- 输出：
  - `data/overseas_<slug>_<时间戳>.json` — 全量结构化数据（`meta` / `summary.byPlatform` / `posts[]` / `comments[]`）
  - 同名 `.digest.md` — 给模型读的紧凑摘要（平台概览表 + 每平台 Top 5 帖 + 高赞评论 22 条 + 分析提示）
- 控制台会打印统计与失败的端点调用；个别平台失败（如 YT 404）属于上游波动，用已有平台继续分析并在报告里说明，不要臆造数据。

### Step 2：读摘要

读 `.digest.md`（必要时读 JSON 里的 `comments` 原文）。**只信任标记 `RELEVANT` 的帖子**；`NOT VERIFIED` 视为噪声（Reddit / X 常见）。注意摘要里每条帖子/评论都有平台、作者、互动数据，后续结论要能对应到具体来源。

### Step 3：AI 分析（核心）

默认用你自身能力完成，不需要外部 LLM。

**3a. 逐帖提取**（在脑中或草稿里完成，不要求逐条输出）
- 用户痛点 / 反对意见（如「清洗麻烦」「重」「漏液」）
- 提到的现有解决方案与品牌（竞品、替代品、价格）
- 市场信号（购买意愿、促销热度、渠道、地区差异）
- 评论中的真实使用场景与原话（作为证据引用）
- 情感倾向（positive / negative / neutral）

**3b. 综合评分（0–100）**，按 5 个维度（总分 100）：

| 维度 | 权重 | 看什么 |
|---|---:|---|
| 讨论热度与需求信号 | 25 | 相关帖数量、播放/点赞/评论量级、评论里是否有人主动求链接/求推荐 |
| 痛点强度与普遍性 | 25 | 痛点是否高频、具体、反复出现在不同平台的评论里 |
| 竞争缺口 / 现有方案不满足度 | 20 | 现有品牌是否被吐槽、是否集中在少数大牌、是否有未被满足的细分 |
| 商业可行性与付费路径 | 15 | 价格讨论、购买渠道（TikTok Shop/Amazon/独立站）、冲动消费属性 |
| 传播 / 趋势动能 | 15 | 近期发帖密度、UGC 模仿、分享/收藏比、达人参与度 |

评分区间：80–100 🟢 市场机会很大｜60–79 🟡 有一定市场潜力｜40–59 🟠 需要进一步验证｜0–39 🔴 市场风险较高。

**硬性要求**：每个维度给分时至少能对应 1 条 digest 里的证据；数据缺失的平台（如 Reddit 仅 2 条相关、IG 无点赞）不能当成强证据；整体样本小/时间短时在 `summary` 里明确写「置信度有限」。

**3c. 评论四维标签**（每条 3–6 个短句，尽量用用户原话意译并注明来源，如 `「look heavy」— [tiktok] @gwammie6`）：
- `audience_scene` 人群与场景：谁、在什么场景用/讨论
- `functional_value` 功能价值：功能、性能、规格需求
- `assurance_value` 保障价值：信任、安全、售后、耐用、认证
- `experience_value` 体验价值：情感、审美、便携、社交展示

**3d. 用户画像**：3–5 个，含 `name` / `profile`（年龄、地区、身份）/ `need` / `motivation`（可加 `behavior`）。

**3e. 分平台情绪与观察**：每平台 1 条 `platform_notes`，标明 sentiment。

**3f. 写 `analysis.json`**（保存到数据文件旁，如 `data/overseas_portable_blender.analysis.json`）：

```json
{
  "score": 72,
  "verdict": "🟡 有一定市场潜力",
  "summary": "2–4 句核心结论，必须引用具体平台与数据……",
  "pain_points": ["……（— [reddit] @user）", "……"],
  "existing_solutions": ["……"],
  "market_signals": [{"text": "……", "evidence": "[tiktok] @user 视频 1.2M 播放、5.4K 分享"}],
  "opportunities": ["……"],
  "recommendations": ["……"],
  "comment_tags": {
    "audience_scene": ["……"],
    "functional_value": ["……"],
    "assurance_value": ["……"],
    "experience_value": ["……"]
  },
  "personas": [{"name": "……", "profile": "……", "need": "……", "motivation": "……"}],
  "platform_notes": [{"platform": "tiktok", "sentiment": "positive", "note": "……"}]
}
```

- **话题 / 品牌类调研（非选品）**：可加 `"labels": {"pain_points":"主要批评与争议", "existing_solutions":"竞争格局与替代方案", "market_signals":"关键信号与证据", "opportunities":"机会与启示", "recommendations":"应对建议", "comment_tags":"讨论维度拆解", "personas":"核心讨论人群"}` 覆盖报告小节标题；评分五维的含义在 `summary` 里说明即可。

### Step 4：生成报告

```bash
node <skill-dir>/scripts/render.mjs \
  --data data/overseas_portable_blender.json \
  --analysis data/overseas_portable_blender.analysis.json \
  --out reports/portable_blender_20261223_1840.html
```

- 脚本会写出单文件 HTML（内联 CSS，离线可看），含：评分、核心结论、痛点/方案/信号/机会/建议、平台数据表、各平台热帖 Top 3、高赞评论摘录、四维标签、用户画像、分平台情绪、方法与口径说明。
- 把报告路径（及预览/打开方式）给用户；支持预览面板的工具直接打开。
- 最终回复：**先一句话结论（分数 + 判断）→ 2–4 条关键发现（带平台证据）→ 报告路径**。不要贴大段内容。

---

## 排障

| 现象 | 处理 |
|---|---|
| `monid: error: No active API key` | 读取 `.env` 的 `MONID_API_KEY`；`printf '%s' "$KEY" \| monid keys add -l workspace` 或 `MONID_API_KEY=... monid run ...` |
| `endpoint ... looks like a path Git Bash rewrote` | 命令前加 `MSYS_NO_PATHCONV=1` |
| `sft /free/*` 报 `Rate limited` | 免费额度 50/h、200/天共享。脚本已自动切换五个平台的评论付费兜底与 YT/X 搜索回退。无需重跑；若想省额度可减少 `--max-posts` |
| YouTube 免费搜索 404 | 脚本已自动回退 `crawl4ai /youtube/search`（$0.00027），无需处理 |
| Reddit 相关帖很少 | Reddit 搜索本身按词匹配返回少且杂；在报告中如实写「Reddit 样本不足」，或换更短的搜索词重跑 |
| 某个平台 0 结果 | 检查关键词是否太窄；可加 `--keywords` 同义词重跑，不要用不存在的数字补齐 |
| Monid CLI 找不到 | `npm install -g @monid-ai/cli@latest`，或设 `MONID_CLI_JS=<.../dist/cli.js>` |

---

## 注意事项

- **不编造数据**：报告里的每个数字都必须来自 `data/*.json`；没有就写「无数据 / 样本不足」。
- **样本偏差**：这是关键词搜索结果 + 评论样本，不等于整体市场规模；结论要写成「样本显示…」，报告末尾已带免责声明。
- **跨平台不可直接比互动量**：IG 是播放量、Reddit 是 upvotes、TikTok/YouTube/X 是加权互动；比较时用同平台排名或量级描述。
- **语言**：内容可能是英语、西语、俄语、越南语等，理解原意后可用中文写结论，但引用证据时保留原文关键词。
- **成本**：先跑 `fast`；用户要正式报告再 `full`；不要对同一关键词反复重跑（重跑≈再付费）。
- 分析产物（`*.analysis.json`）与 HTML 报告统一放 `data/`、`reports/`。

---

## 与用户对话的方式

- 开始前：
  - 确认/补全：英文关键词、目标市场、时间范围、fast 还是 full。
  - 已配置好的 Monid 不重复询问 Key；缺失才索取。
- 执行中：报进度（「搜索 5 个平台」→「抓取 10 篇热帖评论」→「生成报告」）。
- 完成后：一句话结论 + 关键发现 + 报告文件，别贴整篇报告。
- 用户问评分原理：说明 5 维度权重与证据规则。

### 示例对话

用户：「帮我看看便携榨汁杯在欧美有没有市场」
你：「好的，我用海外社媒快速调研：英文关键词用 `portable blender`，覆盖 TikTok/Instagram/YouTube/Reddit/X 近 3 个月数据。先跑快速模式（约 2–3 分钟），出结果后可直接看报告。」
[collect → 读 digest → 写 analysis.json → render → 展示报告]
你：「完成：评分 68/100（🟡 有一定市场潜力）。关键发现：……报告在 reports/portable_blender_xxx.html。」
