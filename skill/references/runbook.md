# 操作手册（Antigravity 原生版）

先加载本地环境变量：

```sh
source "${DAILY_ENV:-./config/daily-env.sh}"
cd "$NEWSPAPER"
```

所有写稿、读图、外部资讯和导览均由 Antigravity（Gemini）及其并行 `invoke_subagent`（`TypeName: "self"`）子任务完成，不再配置任何 `DAILY_LLM_*` 或外部代理。单批并发控制在 ≤ 8 个；大群多图时分批 `read_file` 看图（每次 6–10 张）。

## 1. 采集（1 条命令）

```sh
node "$BOT/scripts/daily.mjs" collect "$D"
```

编排如下（日志在 `$BATCH/logs/`）：

| 顺序 | 步骤 | 说明 |
|---|---|---|
| 1 | `collect-batch` | 导出北京时间整日消息（`raw.json`、`input.json`） |
| 2 | `collect-images` | 纯本地解码 `.dat` / 提取视频与 ≤10 MB 文件，自动转 WebP（写宽高）与 faststart MP4 到 `$BATCH/$D/media/<group>/` |
| 3 | `release-activity` | 计算日榜与周/月/总榜，自动剔除占位头像 |
| 并行 | `collect-external` | 抓 AIHOT / HF / alphaXiv / HN / X 基础候选 |

- 读微信库的三步自动串行；`collect-external` 失败只告警不停主线。
- **采集窗口规则**：默认严格按目标北京时间自然日 **`$D` 00:00–24:00**（`--strict-day`）采集，确保相邻两期消息边界互不重叠、避免次日凌晨话题重复登上两期日报；仅在需要提前覆盖今日未完窗口时才显式传 `--through-now`。
- 某步失败时用 `--batch "$BATCH" --from-step <step>` 续跑。
- 跑完会打印各群条数与已解图张数。某群 0 条时，可快速确认是当天没人说话还是微信客户端未同步。

## 2. 并行派发子任务出稿

在一个 turn 里并行调用 `invoke_subagent`（`TypeName: "self"`，单批并发 ≤ 8）：

### 群稿子任务（活跃群各 1 个；消息极少的群/专项群可合并为 1 个）

给每个群子任务的任务清单：
- 读 `$BOT/prompts/daily-group.md`（写作规则 + JSON Schema）、`$BOT/prompts/daily-comment.md` 和[选题与排序规范](editorial-standards.md)。各群按价值定序，保留各自原稿、事件直链和消息引用。
- 读 `$BATCH/$D/<group>.input.json`（必要时对照 `<group>.raw.json`）
- 对消息里存在 `image.file` 的图片，直接 `read_file` 打开 `$BATCH/$D/<image.file>` 看图
- 一次性写入 `$BATCH/$D/<group>.draft.json`（含 `heading`、`theme`、`stories`（每条含 `category`、`title`、`text`、`emphasis`、`aiComment`、`evidence_ids`、`discussion_range`、`resources`）和可选 `image_alts`）
- 垂类专项群（`group-6` AI Safety、`group-7` Robot、`group-8` AI4S、`group-10` AI4Game、`group-11` JEPA，以当期配置为准）若当天无实质讨论，写 `{"heading":"","theme":"","stories":[]}` 即可，打包时会自动省略空版
- 写完用 `node` 校验 JSON 合法且必填字段齐全；提示子任务不要再启动子 agent

### 外部资讯子任务（与群稿同时并行）

- 读 `$EXTERNAL/discovery.json`、`$BOT/skill/references/external-sources.md`、`$BOT/prompts/external-editor.md` 和 `$BOT/prompts/daily-comment.md`
- 按“先扫、再挑、只核实入选的”补查重点来源并核实入选条目的一手原文（严格对齐目标日期的北京时间 24 小时窗口，补跑多天时避免跨日重复）
- 写出 `$EXTERNAL/selection.json` 和 `$EXTERNAL/reviewed-final.json`（每条包含 `emphasis` 和 `aiComment`，`links[].url` 逐字来自 `selection.json`）
- 写完用 `node` 校验 JSON 合法与链接一致性

## 3. 策展今日头条、个性化事件配图、打包、自动挂载媒体与本地预览

在全部群稿写出后，主 agent 统览当期各群 `draft.json` 的事件价值、发言热度与跨群重合度，选出 **1–4 条当日头条**写入 `$BATCH/$D/desk.json`（`{"leads":[{"title","short","category","summary","illustration?","refs":[["group-X",1],...]}]}`），将跨群共议事件聚合为头条专题、并将单群重磅高热讨论提上头版。

同时检查当期头条、重点社区专题与外部资讯的配图命中情况（`lib/news-scenes.mjs` 中的 `eventArt` / `SCENE_KEYS`）：
- 头条与重点事件应优先命中多色个性化事件插画，避免大面积退化为通用单色图标（如重复的 `discussion` / `model`）。
- 已有合适场景时可在 `desk.json` 的 `illustration` 指定具体场景名（如 `jepa-reverse`、`deepseek-flash`）；遇到当期独有新事件时，直接向 `$NEWSPAPER/lib/news-scenes.mjs` 补充自包含的多色事件 SVG 场景（`viewBox="0 0 180 140"`，仅用语义色变量，不插值原文/链接，数字标签须用受限正则并补反例单测），再运行 `node --test "$NEWSPAPER/test/news-art.test.mjs"` 校验。

随后执行：

```sh
node "$BOT/scripts/daily.mjs" finish "$D" --batch "$BATCH" --external "$EXTERNAL"
```

这条命令依次执行：
1. `package-daily.mjs`：把各群 `draft.json` 打包为 `$BATCH/issues.json`，自动裁剪不合规范的 `emphasis`，按 `discussion_range`（或 `evidence_ids` 首尾）截出匿名讨论记录，仅把**入选讨论**里的图片（含宽高）/视频/≤10 MB 文件按内容 MD5 去重复制到 `$BATCH/attachments/`，最后写出 `$BATCH/bot-input.json`。
2. `fetch-link-previews.mjs --batch "$BATCH"`：增量抓取本期讨论新增裸链的 OpenGraph/oEmbed 预览到 `newspaper/data/link-previews.json`（网络失败只告警不阻断）。
3. `newspaper/scripts/prepare-preview.mjs`：自动带上 `--news --attachment-dir "$BATCH"`，将新版写入 `$BATCH/news-preview/`。多期同时处理时，串行执行各期 finish，避免并发写共享链接预览缓存。

用空闲端口在本机启动服务，按实际端口交付链接。

```sh
node "$NEWSPAPER/scripts/preview-agents.mjs" "$BATCH/news-preview" 8780
```

打开 `/edition/<日期>/`，从头条、社区专题、外部资讯分别进入话题，抽查引用能定位到原始讨论，返回后保留阅读位置。同时检查频道、往期、资料库、搜索和主站入口。核对生成页的期次和条数，桌面与手机宽度都要检查。

## 4. 写发群导览草稿

主 agent 读 `$BATCH/bot-input.json` 和 `$BOT/prompts/daily-bot.md`，直接写出 `$REPORTS/$D-AgentHub导览草稿.md`，再跑一次格式与字数校准：

```sh
node "$BOT/scripts/check-bot.mjs" "$BATCH/bot-input.json" "$REPORTS/$D-AgentHub导览草稿.md" --fix
```

只做本地预览时到这里即可交付（附预览路径与导览草稿路径）。

## 5. 发布上线（获准后）

获准发布后执行（绝不自动往微信群发消息）：

```sh
# 单日发布
node "$BOT/scripts/daily.mjs" publish "$D" --batch "$BATCH" --external "$EXTERNAL" --verify

# 多日补发：前几期只做本地入库和提交，最后一期统一 push + deploy + verify
node "$BOT/scripts/daily.mjs" publish "$D1" --batch "$BATCH1" --external "$EXTERNAL1" --no-push
node "$BOT/scripts/daily.mjs" publish "$D2" --batch "$BATCH2" --external "$EXTERNAL2" --verify
```

最终发布走 `newspaper/scripts/release.mjs`。先确认 `FEEDBACK_API_URL` 和既有 Cloudflare 账号配置可用。默认不登记 D1。若已获准登记且配置好 `WRANGLER_BIN`，追加 `--local-build`。前几期使用 `--no-push` 时不追加此选项，保留本地暂存，最后一期统一检查。只预览时不运行发布命令。

1. 先入库并公开构建，按新目录补算有变化的向量，再构建一次。只有配置 `CLOUDFLARE_ACCOUNT_ID` 才调用向量服务。没有账号时仍要验证现有向量完整。
2. 发布脚本依次运行 `node scripts/check-release-coverage.mjs --dir dist` 与 `node test/build.mjs --public`，三项资料都要覆盖最新周报周日。检查不通过时查看 `$BATCH/logs/release.log`，按[周报手册](weekly.md)补齐缺口，再从现有数据重新构建验证，避免重复导入。只有已授权发布的公开目录可以送到已配置的 Cloudflare Workers AI。候选、原始聊天、身份信息和密钥不得送入向量服务或提交到仓库。额度不足、认证失败或覆盖检查失败时停止推送，保留批次并报告缺口，不自动购买额度或升级套餐。
3. 通过后完成单元测试、提交和推送。等待 GitHub Actions 部署完成，用 `--verify` 核对当期网页。检查线上 `search/vectors.json` 的 `missing` 为零、`sha256` 与本地一致。抽查检索 API 的 `query.semantic`，若为 `unavailable` 就报告本次只用了关键词检索。导览是草稿，未发群。

### 修旧刊期

直接编辑 `$NEWSPAPER/data/editions/<date>.json` 或重新导入外部资讯，不动 `data/public-activity/`。单独修订或补资料后，在 `$NEWSPAPER` 运行 `node scripts/release.mjs --skip-d1` 和 `npm test`，同样检查覆盖、提交范围和部署结果。
