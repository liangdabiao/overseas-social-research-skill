# 海外社媒调研 Skill（overseas-social-research）

把一个想法、品类或关键词丢进海外社媒，看看当地用户在聊什么、抱怨什么、竞品是谁、有没有人愿意付费，最后产出一份可交付的 HTML 调研报告。

基于 [Monid](https://monid.ai) 数据接口，一次覆盖 **TikTok / Instagram / YouTube / Reddit / X** 五个平台；脚本负责采集与归一化，AI 负责分析、评分与写作。

---

## 真实案例：DeepSeek 海外社媒讨论与评价（2026-12）

一次 `full` 模式实测，产物全部在 [`examples/deepseek-2026-12/`](examples/deepseek-2026-12/)：

| 平台 | 相关帖 | 抓取评论 | 总播放 | 总点赞 |
|---|---:|---:|---:|---:|
| TikTok | 16 | 80 | 5.77M | 1.08M |
| Instagram | 10 | 19 | — | 2.3K |
| YouTube | 10 | 80 | 1.85M | 25.1K |
| Reddit | 7 | 100 | — | 4.1K |
| X (Twitter) | 8 | 144 | 25.22M | 157.1K |

- 评分：**84/100 🟢**（声量强劲，口碑以「开源 + 性价比」为主线，平台分化明显）
- 关键发现：
  - X 上官方账号主导，V4.1-Flash-1214 单帖 6.45M 播放、50.4K 赞；高赞回复集中在开源叙事（`OpenAI… ended up staying closed` 3,993 赞）
  - YouTube 是最有信息量的平台：12/15–12/18 四条测评合计 1.56M 播放，既肯定性价比（`Deepseek is the reason we have cheap Luna and Haiku models` 236 赞），也热议「无审查」与华为昇腾
  - TikTok 声量最高但娱乐化：点赞 Top 5 全为俄语梗图，最高一条 1.03M 播放、287.6K 赞
  - Reddit 技术圈最挑剔：r/LocalLLaMA 质疑「12/16GB 显存本地跑」的夸大宣传（1.9K 赞），另有《Claude $20 is better than DeepSeek api》等争议帖
- 产物：[HTML 报告](examples/deepseek-2026-12/deepseek_overseas_20261223.html) · [analysis.json](examples/deepseek-2026-12/analysis.json) · [digest.md](examples/deepseek-2026-12/digest.md) · [原始数据](examples/deepseek-2026-12/data.json)

> 报告为单文件 HTML，离线可直接打开。该案例也说明本 Skill 不只做「选品验证」，同样适合品牌/话题/竞品调研（见下文「自定义报告标题」）。

---

## 能做什么

- 一次检索 5 个平台的公开帖子，按相关性 + 互动量排序，并去重
- 自动抓取重点帖子的评论（各平台免费额度耗尽时自动切付费兜底）
- 生成紧凑 `digest.md` 供 AI 阅读，输出结构化 `analysis.json`
- 按 5 个维度给出 0–100 综合评分与判断，提炼痛点、争议、竞品、信号、画像与分平台情绪
- 渲染自包含 HTML 报告（内联 CSS，离线可读，带证据引用与数据口径说明）

---

## 安装

### 1. 前置条件

- **Node.js ≥ 18**
- **Monid CLI**（数据来源，按次计费，注册后送起始额度）：

```bash
npm install -g @monid-ai/cli@latest
monid whoami    # 未登录会提示没有 active key
```

- **Monid API Key**：在 [monid.ai](https://monid.ai) 控制台获取，写入工作目录 `.env`：

```
MONID_API_KEY=monid_live_xxxxxxxx
```

并激活一次（写入本机凭据库）：

```bash
printf '%s' "$MONID_API_KEY" | monid keys add -l default
monid balance   # 查看余额
```

### 2. 安装 Skill 到你的 Agent

本 Skill 是纯 Markdown + Node 脚本，**不绑定任何特定 Agent**。把本仓库放进你所用工具的 skills 目录即可（Codex、Claude Code、WorkBuddy、Cursor 或自建 Agent 都按同一套约定）：

```bash
git clone https://github.com/liangdabiao/overseas-social-research-skill.git
```

| Agent / 工具 | 项目级目录 | 用户级目录 |
|---|---|---|
| 通用约定（`.agent`） | `.agent/skills/overseas-social-research/` | `~/.agent/skills/overseas-social-research/` |
| Claude Code | `.claude/skills/overseas-social-research/` | `~/.claude/skills/overseas-social-research/` |
| WorkBuddy | `.workbuddy/skills/overseas-social-research/` | `~/.workbuddy/skills/overseas-social-research/` |
| 其他（Cursor / Codex / 自建） | `.agent/skills/overseas-social-research/`，或直接放项目根 | `~/.agent/skills/overseas-social-research/` |

```bash
# 以通用 .agent 目录为例（其他 Agent 换成上表对应路径即可）
mkdir -p .agent/skills/overseas-social-research
cp -r overseas-social-research-skill/SKILL.md \
      overseas-social-research-skill/README.md \
      overseas-social-research-skill/scripts \
      .agent/skills/overseas-social-research/
```

如果你的 Agent 没有 skills 目录机制，也可以直接把 `SKILL.md` 的内容作为规则/指令交给它（或让它每次先读 `SKILL.md`），脚本照常运行。

安装后新开一轮对话，说一句「帮我调研 XX 在海外有没有市场」，或输入 `/overseas-social-research`（支持 slash 命令的 Agent），即会自动加载。

> Git Bash（Windows）下手动调 Monid CLI 时，`-e /xxx` 可能被路径改写，需在命令前加 `MSYS_NO_PATHCONV=1`；脚本内部已处理。

---

## 使用

### 对话触发

```
帮我看看便携榨汁杯在欧美有没有市场
/overseas-social-research 调研 deepseek 近三个月在海外社媒的讨论和评价
```

AI 会按 4 步执行：明确关键词 → 运行采集脚本 → 读 digest 写 `analysis.json` → 渲染 HTML 并汇报一句话结论。

### 手动运行

```bash
# 0) 指向你安装 Skill 的目录（例：~/.agent/skills/overseas-social-research）
SKILL_DIR=~/.agent/skills/overseas-social-research

# 1) 采集（关键词 / 平台 / 时间 / 模式）
node "$SKILL_DIR/scripts/collect.mjs" \
  --query "portable blender" \
  --keywords "mini blender,blender bottle" \
  --platforms tiktok,instagram,youtube,reddit,x \
  --mode fast \
  --time last-3-months

# 2) 读 data/overseas_portable_blender_<ts>.digest.md，写同名 .analysis.json（schema 见 SKILL.md）

# 3) 渲染报告
node "$SKILL_DIR/scripts/render.mjs" \
  --data data/overseas_portable_blender_<ts>.json \
  --analysis data/overseas_portable_blender_<ts>.analysis.json \
  --out reports/portable_blender.html
```

### collect.mjs 参数

| 参数 | 说明 | 默认 |
|---|---|---|
| `--query` | 必填，搜索词（英文效果最好） | — |
| `--keywords` | 同义词/相关词，逗号分隔，提高召回 | 空 |
| `--platforms` | `tiktok,instagram,youtube,reddit,x` 子集 | 全部 |
| `--mode` | `fast`（每平台 Top 2 帖评论）或 `full`（Top 4） | `fast` |
| `--time` | `this-week` / `this-month` / `last-3-months` / `last-6-months` / `all-time` | `last-3-months` |
| `--max-posts` | 覆盖每平台抓评论的帖数 | 2 / 4 |
| `--concurrency` | Monid 并发数 | 4 |
| `--out` | 输出 JSON 路径 | `data/overseas_<slug>_<ts>.json` |

### 模式选择

| 模式 | 耗时 | 数据量 | 适用 |
|---|---|---|---|
| ⚡ fast（默认） | 2–3 分钟 | 每平台 Top 2 帖评论，Reddit 25 条 | 快速判断值不值得做 |
| 🐢 full | 4–6 分钟 | 每平台 Top 4 帖评论，TikTok 合并 most-liked，Reddit 50 条 | 正式报告 / 决策 |

### 输出

- `reports/{关键词}_{时间戳}.html` — 调研报告（单文件，离线可看）
- `data/overseas_{关键词}_{时间戳}.json` — 全量结构化数据（`meta` / `summary` / `posts` / `comments`）
- `data/overseas_{关键词}_{时间戳}.digest.md` — 供 AI 分析的紧凑摘要
- `data/overseas_{关键词}_{时间戳}.analysis.json` — AI 分析结果（评分、结论、证据）

---

## 评分模型

| 维度 | 权重 | 看什么 |
|---|---:|---|
| 讨论热度与需求信号 | 25 | 相关帖数量、播放/点赞/评论量级、评论里是否有人主动求链接/求推荐 |
| 痛点强度与普遍性 | 25 | 痛点是否高频、具体、跨平台重复出现 |
| 竞争缺口 / 现有方案不满足度 | 20 | 现有品牌是否被吐槽、是否集中少数大牌、是否有未满足细分 |
| 商业可行性与付费路径 | 15 | 价格讨论、购买渠道、冲动消费属性 |
| 传播 / 趋势动能 | 15 | 近期发帖密度、UGC 模仿、分享/收藏比、达人参与度 |

| 分数 | 判断 |
|---|---|
| 80–100 | 🟢 市场机会很大 / 声量口碑强劲 |
| 60–79 | 🟡 有一定市场潜力 |
| 40–59 | 🟠 需要进一步验证 |
| 0–39 | 🔴 市场风险较高 |

硬性要求：每个维度至少对应 1 条 digest 证据；缺失平台不能当强证据；样本小要在结论里写「置信度有限」。

### 自定义报告标题（话题 / 品牌调研）

`analysis.json` 可加 `labels` 覆盖报告小节标题，例如把「关键痛点 / 市场机会」换成「主要批评与争议 / 机会与启示」，参考 [`examples/deepseek-2026-12/analysis.json`](examples/deepseek-2026-12/analysis.json)：

```json
"labels": {
  "pain_points": "主要批评与争议",
  "existing_solutions": "竞争格局与替代方案",
  "market_signals": "关键信号与证据",
  "opportunities": "机会与启示",
  "recommendations": "对品牌 / 观察者的建议",
  "comment_tags": "讨论维度拆解",
  "personas": "核心讨论人群"
}
```

---

## 数据源与成本

数据来自 **Monid**（[monid.ai](https://monid.ai)）统一接口，按次计费：

| 平台 | 搜索（主 → 回退） | 评论（免费 → 付费兜底） |
|---|---|---|
| TikTok | `unlimitedscrapers /tiktok/search-keyword`（$0.00027，full 模式另拉 most-liked） | `sft /free/tiktok/comments` → `unlimitedscrapers /tiktok/comments`（$0.0004） |
| Instagram | `litescrape /instagram/search-popular`（$0.00015）→ 404/空结果回退 `scrapecreators /instagram/search-hashtag`（$0.0019） | `sft /free/instagram/comments` → `scrapecreators /instagram/post-comments`（$0.0019） |
| YouTube | `sft /free/youtube/search` → `crawl4ai /youtube/search`（$0.00027） | `sft /free/youtube/comments` → `dataforseo /serp/youtube-comments`（$0.002） |
| Reddit | `litescrape /reddit/search`（$0.00015） | `sft /free/reddit/comments` → `anyapi /reddit.post_comments`（$0.0005） |
| X (Twitter) | `sft /free/x/search` → `scrapecreators /twitter/search-posts`（$0.0019，无日期过滤） | `sft /free/x/replies` → `anyapi /twitter.replies`（$0.0002） |

- `sft /free/*` 共用免费额度：**50 次/小时、200 次/天（按 workspace）**。脚本检测到限流后自动切付费兜底，无需手动处理。
- 单次运行成本：免费额度可用时约 **$0.001**；全靠付费兜底时 fast 约 **$0.005–0.012**、full 最坏约 **$0.02**。
- 运行前可用 `monid balance` 查看余额；余额为 0 时先充值。

---

## 口径与限制

- **互动口径各平台不同**，只在平台内比较：TikTok = 赞 + 藏×2 + 转×3 + 评×3；YouTube = 赞 + 评×3；Reddit = upvotes + 评×2；X = 赞 + 回复×3 + 转发×3。Instagram 主端点只返回播放量（互动按播放量计），hashtag 回退端点返回真实点赞与评论（赞 + 评×3），以各帖 `engagementBasis` 为准，二者不可混比。
- **相关性过滤**：默认要求命中搜索词全部词元的 60%（单词搜索为 1 个），`RELEVANT` 之外标 `NOT VERIFIED`，分析时不采信。
- **样本偏差**：关键词搜索结果 + 评论样本，不等于市场规模；结论统一写成「样本显示…」。
- **已知盲区**：
  - X 免费搜索走 Google 索引，结果常以官方/大号为主，独立讨论会被低估；需结合 Reddit/YouTube 判断真实口碑。
  - Reddit 关键词搜索返回少且杂，相关帖可能只有个位数，样本不足时要在报告中如实写明。
  - Instagram 话题页不存在时主端点 404，回退 hashtag 搜索后数据量仍可能偏小。
- **不编造数据**：报告里的每个数字都来自 `data/*.json`；没有就写「无数据 / 样本不足」。
- **语言**：内容可能是英语、俄语、西语等，结论可用中文，引用证据保留原文关键词。

---

## 目录结构

```
overseas-social-research-skill/
├── SKILL.md                     # 给 AI 的工作流、评分规则、analysis schema、排障
├── README.md                    # 本文件
├── scripts/
│   ├── collect.mjs              # 搜索 + 排序 + 抓评论 + 归一化 + 生成 digest
│   └── render.mjs               # data + analysis → 单文件 HTML 报告
└── examples/
    └── deepseek-2026-12/        # 实测案例：DeepSeek 海外社媒调研
        ├── deepseek_overseas_20261223.html
        ├── analysis.json
        ├── digest.md
        └── data.json
```

---

## License

MIT
