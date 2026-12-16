# 外部资讯补查与选题

`$BOT/scripts/collect-external.mjs` 只抓了一层基础候选（AIHOT 热榜和按时间翻页的最新流、HF 当日论文、alphaXiv 热门、HN Top 60、X 高互动 40 条）。做完整日报或周报时，还要按下面这张表把其他入口扫一遍，点开原文核实后才能定稿。

| 来源 | 怎么查、注意什么 |
|---|---|
| AIHOT | 先读 discovery.json 的 aihotLatest，缺失、partial 或失败时补查最新流 `/api/v1/items?mode=all&window=7d&by=published&limit=100`，顺着 `page.nextCursor` 往回翻到目标日之前。注意 AIHOT 上的 `publishedAt` 往往是入库或转载时间，要顺着里面的原始链接点回首发页面看真时间。 |
| X | 搜当天大事件关键词和主要实验室、作者的官方号，按原帖的 `created_at` 折算成北京时间核对。 |
| Hugging Face | 看 Daily Papers 和官方 Blog / 社区文章。周末空榜时看最近一个有内容的日期，但别把前几天的老论文硬改写成今天刚发的。 |
| Hacker News / YC | 扫 Top、New、Show HN，再单独看一眼 YC 官方新发的文章。注意 HN（`news.ycombinator.com`）和 YC 聚合页是同一拨来源，别当成两家独立佐证。 |
| 一手技术博客 | 顺手扫一圈常出干货的源（见下方 RSS 列表），挑当天有实质内容的更新。 |

## 常查的一手博客与订阅源

- Google Research：`https://research.google/blog/rss/`
- vLLM：`https://vllm.ai/blog/rss.xml`
- Simon Willison：`https://simonwillison.net/atom/everything/`
- Latent Space：`https://www.latent.space/feed`
- PyTorch：`https://pytorch.org/blog/feed/`
- BAIR：`https://bair.berkeley.edu/blog/feed.xml`
- Sebastian Raschka：`https://magazine.sebastianraschka.com/feed`
- Anthropic Engineering：`https://www.anthropic.com/engineering`
- arXiv cs.AI：`https://rss.arxiv.org/rss/cs.AI`（周末常为空，用论文的 `/abs/` 页核对版本与日期）

## 选题与核实规则

- 外部资讯不设条数上限或最低配额。先按来源和时间窗扫完候选，合并同一事件，再分批核实所有有独立信息增量的候选，按重要性排序。网页首屏展示量、接口每页数量、热榜样本数均不限制选稿。不能因为已选够一屏或写满某个数量就停止。
- 补查主要模型厂商的官方公告、工程博客和工具的 GitHub Releases，覆盖研究、产品、基础设施及行业动态。注明测试版和适用条件。把各来源覆盖时间、故障、未核实项及淘汰理由留在 selection.json 的 coverageNotes 和 rejected 中，区分缺数据和没有新闻。
- 入选的每条新闻都要点开一手原文（或官方发布材料）读过，不能光凭热榜标题或二道贩子的两句摘要就写。
- 厂商自己发的性能跑分、降本比例写明是“官方公布”或“官方测试”，别写成已经过第三方独立复现；预告、内测、逐步放量和正式上线要分清楚。
- 同一件事（比如某模型发布同时带了博客、权重和几个子功能）合写成一条，附上 1 到 3 个最核心的链接，别拆成三四条占版面。
- 日报 schema 里标为 `kind: "paper"` 的“双榜推荐”论文，需要同时在当天 HF 和 alphaXiv 进前五（填真实 `paperRanks`）；如果是某团队当天新发的技术报告或开源工作、不在双榜前五里，按普通 `kind: "news"` 写即可，别编排名。
- 仅在核实后收录。没有合格事件就留空版，不拿旧闻充数。所有入选报道按重要性从高到低排入 `stories`，全量交稿，不再分“精选”“新增”。

## 日报分析与动向

- 与一篇报道直接相关的分析写进该篇正文。另有独立事实和一手材料、足以单独成文时，可单列一篇报道。同一分析不在正文和动向中重复。
- 多篇报道共同支持的观察可放在 `trends`，沿用每期 0–3 条的校验，无合适观察时填写 `[]`。每条含 `title`、`text` 和 `related`。
- `related` 使用最终排序后的 `stories` 序号，从 1 开始。首项是放置观察的文章，后续项是补充链接。例如本期有 5 篇时，`[4, 2]` 把观察放在第 4 篇并链接第 2 篇。交稿前逐项核对报道内容及序号，避免重排后错链、重复或越界。
