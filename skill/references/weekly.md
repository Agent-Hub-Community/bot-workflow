# 周报流程（Antigravity 原生版）

周报按北京时间自然周（周一 `00:00` 到下周一 `00:00`）整理一周的内容：每个有周报版面的群各占一版，外加一周外部资讯和各群独立周榜，同步核对资料库、机会和黑话的周增量。全程由 Antigravity（Gemini）及并行 `invoke_subagent` 子任务完成，写稿无需另配模型 API。发布补向量使用已配置的 Workers AI。

## 1. 定时间窗口与批次目录

```sh
node "$BOT/skill/scripts/weekly-window.mjs"
node "$BOT/skill/scripts/weekly-window.mjs" --from 2026-10-19 --through 2026-10-25
```

批次目录放在 `$NEWSPAPER/scratch/weekly-FROM_THROUGH-runN/`（记作 `$BATCH`）。

## 2. 准备七天群聊输入、解图与周榜

先加载 `config/daily-env.sh`，进入 `$NEWSPAPER`，把窗口中的起止日期设为 `FROM` 和 `THROUGH`，为本期创建独立的 `BATCH` 目录。可复用平时日报已采好的 `<date>/<group>.input.json` / `raw.json`，缺的日期补采并解图，再算各群周榜：

```sh
# 全新批次。已复用部分日期时只补缺少的日期，核对七天完整后再算周榜。
node "$PIPELINE/collect-batch.mjs" "$FROM" "$THROUGH" "$BATCH" || exit 1
for dir in "$BATCH"/????-??-??; do
  node "$PIPELINE/collect-images.mjs" "${dir##*/}" "$BATCH" || exit 1
done
node "$PIPELINE/prepare-weekly-rank.mjs" "$BATCH"
```

## 3. 并行派发子任务写各群周报与外部资讯

在一个 turn 里并行调用 `invoke_subagent`（`TypeName: "self"`，单批并发建议不超过 8 个）：

- **每个群 1 个 subagent**（按 `newspaper/lib/groups.mjs` 中 `weeklyGroups(THROUGH)` 的实际名单派发，包含已启用的六群、AI4Game、JEPA 等）：
  - 读 `$BOT/prompts/weekly-editor.md` 和该群七天的 `<date>/<group>.input.json`（有图直接 `read_file` 看 `$BATCH/<date>/media/<group>/`）。
  - 按[选题与排序规范](editorial-standards.md)在本群内定序。跨日只串联同一事件的实质进展，跨群保留各自原稿、事件直链和消息引用。定序后按故事下标核对证据。
  - 直接写出两份文件：
    1. `$BATCH/review/<group>.page.json`：`{ title, intro, stories: [{ title, text, review, emphasis, dates, kind, timeline, resources }] }`
    2. `$BATCH/evidence/<group>.evidence.json`：`{ "group": "<group>", "evidence": { "0": ["YYYY-MM-DD:m0012", ...] } }`（每条故事对应的原始消息 ref 列表，复读刷屏只留一两条代表，其余跑题消息不收）。
- **1 个外部资讯 subagent**：汇总本周行业大事、重要发布与论文，核实一手来源后直接写出 `$BATCH/external-page.json`。

## 4. 组装周报、挂载讨论媒体与链接预览

```sh
node "$BOT/scripts/assemble-weekly-reader.mjs" "$BATCH" --from "$FROM" --through "$THROUGH"
node "$BOT/scripts/weekly-attach-discussions.mjs" "$BATCH/reader/reader.json" "$BATCH" "$BATCH/evidence" "$BATCH/discussion-audit.json"
```

`weekly-attach-discussions.mjs` 会自动把入选讨论里由 `collect-images.mjs` 解码优化好的图片（WebP + 宽高）、视频（faststart MP4）与 ≤10 MB 文件复制到 `$BATCH/attachments/` 并挂载到 `story.discussion`。

## 5. 核查并补齐资料库、机会与黑话（必做）

每期完整周报都要核查三份数据。开始写稿时，在 `$NEWSPAPER` 读取各自的 `through`，按实际进度安排三个独立任务。把 `THROUGH` 设为本期周日，补历史时取待补的最后一个已结束周日。阶段稿不提前写满整周。

```sh
node --input-type=module - "$THROUGH" <<'JS'
import { readFile } from 'node:fs/promises';
const end = process.argv[2];
const valid = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(d).toISOString().slice(0, 10) === d;
if (!valid(end) || new Date(end).getUTCDay() !== 0) throw Error('请设置周日 THROUGH');
for (const name of ['library', 'opportunities', 'glossary']) {
  const {through} = JSON.parse(await readFile('data/' + name + '.json'));
  if (!valid(through)) throw Error(name + ' 缺少有效 through，先核对历史');
  const since = new Date(Date.parse(through) + 86400000).toISOString().slice(0, 10);
  console.log(name, through, since > end ? '已覆盖' : since + ' 至 ' + end);
}
JS
```

- 分别从各自的次日开始，跨周缺口逐日补齐。核对该日已启用群的输入，区分无消息与缺文件。缺失或损坏的先补采，同一微信账号串行读取。已覆盖的跳过，重跑旧周不得倒退日期。
- 采集脚本只限制起点，实际输出可能超出周日。逐日核对来源、分享和讨论记录，只合并已核完整的日期，不能把未核对的后续日期写进 `through`。候选、身份映射、原始聊天和审查记录只留在被 Git 忽略的 `scratch/`。复用目录前确认没有其他任务在写，黑话采集会重建旧分片。
- 三个任务可并行审阅，每份数据由一个任务合并。按 `docs/review/` 对应规范核实原始来源，按资源身份去重并保留多群、跨日的真实分享，机会核实有效期，群内别称需有语境支撑。排除个人联系方式、私密链接、未获准公开的头像和私人对话。
- 在批次目录记下每项起止、缺失输入、候选数、新增、合并和排除理由。确实无新增也要记录依据。只有核完连续区间才能推进 `through`，不能只改日期。任一项未覆盖本周日，继续补缺或说明阻塞，保留草稿，不发布。

按上一步核对结果，把三项起点分别设为 `LIB_SINCE`、`OPP_SINCE`、`TERM_SINCE`。只执行有缺口的部分，预览时在独立副本组装，保留正式数据。资料库收集和审阅使用本轮专用的 `scratch/library/`。若目录已被使用，先在隔离副本执行，避免覆盖。机会任务可先筛文本，但合并前必须再采集一次，并复核本轮资料库审阅排出的招聘或活动卡片。该脚本固定读取 `scratch/library/candidates.json` 和 `scratch/library/curated/`，即使指定了其他输出目录。

```sh
node "$PIPELINE/collect-library-candidates.mjs" --since "${LIB_SINCE:?}"
# 按 docs/review/library.md 写入scratch/library/curated/*.json
node scripts/check-library-review.mjs &&
node scripts/assemble-library.mjs

node "$PIPELINE/collect-opportunity-candidates.mjs" --since "${OPP_SINCE:?}" --out "$BATCH/opportunities/candidates.json"
# 按 docs/review/opportunities.md 写入本批 opportunities/reviewed.json
node scripts/assemble-opportunities.mjs --dir "$BATCH/opportunities"

node "$PIPELINE/collect-glossary-chunks.mjs" --since "${TERM_SINCE:?}"
# 按 docs/review/glossary.md 核实本轮 scratch/glossary/ 分片后合并 data/glossary.json
```

## 6. 写周报导览、本地构建与发布

主 agent 根据 `$BATCH/reader/reader.json` 和 `$BOT/prompts/daily-bot.md` + `$BOT/prompts/weekly-bot.md` 直接写出 `$REPORTS/FROM_THROUGH-AgentHub周报导览草稿.md`。

本地预览直接加载周稿和本批附件，预览和正式入库共用校验。用空闲端口启动服务。

```sh
cd "$NEWSPAPER"
node build.mjs --news --draft-week "$BATCH/reader" --attachment-dir "$BATCH" &&
node "$NEWSPAPER/scripts/preview-agents.mjs" "$BATCH/news-preview" 8781
```

打开 `/weeks/<周日日期>/`，核对七天范围、各群覆盖、跨日时间线、原始讨论和周报往期。按[日报手册](runbook.md)检查共享入口。仅预览到此为止。

明确获准发布后再入库、构建并发布：

```sh
node scripts/import-reviewed-weekly.mjs "$BATCH/reader" &&
node "$BOT/scripts/fetch-link-previews.mjs" &&
node scripts/release.mjs &&
npm test
```

`release.mjs` 公开构建后按配置补算，再构建并运行 `node scripts/check-release-coverage.mjs --dir dist` 和公开测试。未获准登记 D1 时加 `--skip-d1`。核对 `git status` 与差异，只提交本期授权的 `data/` 文件，包含三项增量和更新后的 `semantic-vectors.json`。等待部署完成，抽查线上资料库、机会、黑话的覆盖日期与新增条目，按[发布手册](runbook.md)验证检索。
