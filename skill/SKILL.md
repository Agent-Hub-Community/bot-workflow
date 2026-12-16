---
name: agenthub-daily
description: "基于 Antigravity（Gemini）与并行子任务（`invoke_subagent`）生成 Agent Hub 社区日报或周报：一条本地命令完成微信采集、图片解码、活跃榜和外部资讯候选抓取，随后并行派发子任务直接写各群定稿和外部资讯，自动挂载图片/视频/文件到讨论记录、生成新版三段式导览草稿、本地预览并在获准后补齐语义向量发布上线（绝不自动往微信群发消息）。"
---

# Agent Hub 日报与周报（Antigravity 原生流程）

写稿、读图和导览由 Antigravity（Gemini）及其并行子任务完成，不需要额外的写稿模型 API。出稿时核实来源和隐私，发布前检查三项周增量及搜索向量。只有已授权发布的公开目录可以送到已配置的 Cloudflare Workers AI。候选、原始聊天、身份信息和密钥不得送入向量服务或提交到仓库。额度不足、认证失败或覆盖检查失败时停止推送，保留批次并报告缺口，不自动购买额度或升级套餐。

> **子任务派发规范**：
> - 在同一个 turn 内并行调用 `invoke_subagent`（`TypeName: "self"`），单批并发控制在 **≤ 8 个**（消息很少的小群/专项群可合并给 1 个子任务，重图大群分批 `read_file` 看图、每次 6–10 张）。
> - 如本机维护有个人路径与默认发布策略，请在私有配置目录建立本地覆层（仅覆写 `SKILL.md` 并软链复用本目录 `references/`），勿将个人路径或私有配置写回公开仓库。

## 路径与环境变量

先加载本地环境变量文件（参考 `bot-workflow/config/env.example` 创建，存放于私有配置目录，勿提交到公开仓库）：

```sh
source "${DAILY_ENV:-./config/daily-env.sh}"
```

| 变量 | 含义 |
|---|---|
| `$NEWSPAPER` | `newspaper` 仓库根目录（日常命令默认站在这里跑） |
| `$BOT` | `bot-workflow` 仓库根目录 |
| `$PIPELINE` | `$BOT/pipeline`，本地微信采集、解图和活跃榜脚本 |
| `$REPORTS` | 导览草稿输出目录 |
| `$BATCH` | 单日批次目录，默认 `$NEWSPAPER/scratch/day-D-runN` |
| `$EXTERNAL` | 外部资讯目录，默认 `$NEWSPAPER/scratch/external-D-runN` |
| `$SITE` | 线上地址 `https://agent-hub-community.github.io/newspaper/` |

`D` 是刊期日期（`YYYY-MM-DD`，默认取上一个完整的北京时间自然日）。
- **采集时间窗**：默认严格按目标北京时间自然日 **`D 00:00–24:00`**（`--strict-day`）采集，杜绝相邻两期在次日凌晨发生消息重叠、同一话题连上两天头版；仅在用户明确需要把当日未满 24 小时的讨论提前并入时，才显式传 `--through-now`。

## 用户常见说法与执行范围

| 用户怎么说 | 做到哪一步 |
|---|---|
| “跑一下昨日日报” / “生成日报” | 跑完采集、并行 subagent 写群稿和外部资讯、策展头条与个性化配图、自动挂载媒体、本地预览和三段式导览草稿，不推上线。 |
| “生成并发布昨日日报” | 一路做到入库、补齐语义向量、公开构建复检、推送部署和上线版导览，中间不停下来问。 |
| “上线吧” / “推上去呗” | 把本轮做好的那期直接入库、补向量、验证并推送部署，不重采、不重写。 |
| “来一下周报” | 按[周报流程](references/weekly.md)由并行 subagent 完成各群周报、外部资讯、周榜、资料库、机会、黑话和预览。 |
| “只改某条 / 标题 / 锐评” | 直接改对应 `draft.json` 或 `data/editions/<date>.json`，重跑 `finish` 或构建，不重采。 |

“发布／上线”只允许更新网站仓库和 D1 反馈库，**绝不代表往微信群发消息**。

## 日报与周报共用的交付规则

使用 `invoke_subagent`（`TypeName: "self"`）并行派稿。每个任务注明刊期、输入、输出和负责的群，等文件落盘后核对，不能只看任务已启动。不同刊期各用独立批次与端口。微信读取串行，同一自然日已有完整采集可以复用。若本机拒绝访问或文件缺失，保留已完成的批次，说明缺口，不能用空稿冒充完成。

每次派稿附上[选题与排序规范](references/editorial-standards.md)。群稿、外部资讯和周报按事件价值与讨论证据选题，不固定篇数、头条数或问句模板。保留具体名称、数字、单位、来源与可追溯引用，供共用版面排序、聚合、配图和定位原始讨论。只合并同一事件的进展。

本地预览统一从 `$BATCH/news-preview/` 提供服务。按[日报手册](references/runbook.md)或[周报手册](references/weekly.md)验收，预览时不导入正式刊期。发布需要明确授权。

## 日报 4 步流程

命令细节见[操作手册](references/runbook.md)，写作风格见[写作标准](references/editorial-standards.md)。

1. **采集与解图（1 条命令，零模型调用，约 10–25 秒）**
   ```sh
   source "${DAILY_ENV:-./config/daily-env.sh}"
   node "$BOT/scripts/daily.mjs" collect "$D"
   ```
   串行完成 `collect-batch`（导出各群聊天）→ `collect-images`（纯本地解 `.dat` 图到 `$BATCH/$D/media/<group>/`）→ `prepare-release-activity`（算活跃榜并自动过滤微信占位头像），同时并行抓取外部资讯基础候选（`collect-external`）。

2. **并行派发子任务一步出稿**
   在一个 turn 里并行调用 `invoke_subagent`（`TypeName: "self"`，单批并发 ≤ 8）：
   - **每个有较多消息的群各派 1 个子任务**（以当期实际输入文件为准，消息很少的群/专项群可合并为 1 个子任务）：读 `$BOT/prompts/daily-group.md`、`$BOT/prompts/daily-comment.md`、`$BATCH/$D/<group>.input.json`、同目录 `raw.json`，并按需用 `read_file` 查看 `$BATCH/$D/media/<group>/` 下最关键的图片（分批读图，避免单步过长），一次性写出完成版 `$BATCH/$D/<group>.draft.json`（含 `heading`、`theme`、`stories`、`tldr`、`points`、`emphasis`、`aiComment`、`evidence_ids` / `discussion_range`、`resources`、`image_alts`），写完用 `node` 自检 JSON 合法性。
   - **同时派 1 个外部资讯子任务**：读 `$EXTERNAL/discovery.json`、[资讯补查](references/external-sources.md)、`$BOT/prompts/external-editor.md` 和 `$BOT/prompts/daily-comment.md`，逐源补查并核实一手原文，按独立事件收录，不设新闻条数上限，写出 `$EXTERNAL/selection.json` 和 `$EXTERNAL/reviewed-final.json`（含 `tldr`、`points`、`sources`、`emphasis` 和 `aiComment`），写完用 `node` 校验 JSON 与链接一致。

3. **策展头条、个性化事件配图、打包挂载媒体、本地预览与导览草稿**
   - 全部群稿落盘后，主 agent 统览各群 `draft.json` 的讨论热度、事件价值与跨群共鸣，按需选出 **1–4 条当日头条**写入 `$BATCH/$D/desk.json`，并检查/补充 `$NEWSPAPER/lib/news-scenes.mjs` 个性化多色事件插画。
   ```sh
   node "$BOT/scripts/daily.mjs" finish "$D" --batch "$BATCH" --external "$EXTERNAL"
   ```
   自动打包 `issues.json`（并校验挂载 `desk.json` 头条）、把已解图片和视频/语音/文件卡片挂载到对应聊天记录（`$BATCH/attachments/...`）、生成本地预览（`$BATCH/news-preview`）和导览输入（`$BATCH/bot-input.json`）。
   主 agent 读 `$BATCH/bot-input.json` 和 `$BOT/prompts/daily-bot.md`，直接写出新版三段式 `$REPORTS/$D-AgentHub导览草稿.md`，并用 `node "$BOT/scripts/check-bot.mjs" "$BATCH/bot-input.json" "$REPORTS/$D-AgentHub导览草稿.md" --fix` 校准版式和字数。

4. 获准后按[发布手册](references/runbook.md#5-发布上线获准后)发布。
   ```sh
   node "$BOT/scripts/daily.mjs" publish "$D" --batch "$BATCH" --external "$EXTERNAL" --verify
   ```
   多日补发只有前几期加 `--no-push`。最后一期统一构建、补算、复检和部署。不要直接推送暂存提交。

## 媒体、链接预览与性能红线（硬规范）

- **仅挂载入选讨论的媒体**：`package-daily.mjs` / `weekly-attach-discussions.mjs` 只复制进入讨论记录的文件；单文件硬上限 **10 MB**（超限自动降级为元信息卡片，`test/build.mjs` 强制校验）。
- **自动压缩与零 CLS**：`collect-images.mjs` 解码后自动将图片转为 WebP（最长边 ≤ 1440px）并写入 `width`/`height`，将视频重编码为 H.264（最大宽 960px + `+faststart`）。
- **链接预览增量缓存**：`daily.mjs finish` 与 `publish` 自动调用 `fetch-link-previews.mjs --batch "$BATCH"` 增量更新 `newspaper/data/link-previews.json`（构建期输出 `link-previews.js`，兼容严格 CSP 与 `file://`）。
- **前端性能预算**：禁用中文字体分片（仅保留 `Inter Variable` + 系统原生中文字体）；日报原始讨论拆分为按需懒加载 `issues/<date>.discussions.js`；CSS/JS 按页面合并压缩，`discussion-panel.js` / `share-image.js` / `ranking.js` / `link-previews.js` 均按需懒加载；不再引入点赞/点踩等首屏外部 API 请求。

## 资料库、机会与黑话

周报必做[三项增量](references/weekly.md)，各自从上次核实的 `through` 次日补到本周日。日报、周报、单独更新和旧刊修订每次发布前都要核对三项已覆盖最新周报周日，且公开目录的语义向量零缺失。执行 `node scripts/check-release-coverage.mjs --dir dist`，失败时补齐数据或向量并重新构建。
