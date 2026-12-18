# 每周需求评估与 ROADMAP 扩展

每周执行一次，基于真实用户反馈、线上埋点、代码库建议与格式选型策略，评审并补充根目录 `ROADMAP.md` 的需求池。

## 1. 准备环境

在临时隔离 worktree 中基于最新 `origin/dev` 编辑 `ROADMAP.md`（不改动主工作区；本次仅改文档，无需执行 `pnpm install`）：

```bash
git fetch origin
git worktree add --detach /tmp/anyfile-worktree-weekly-demand origin/dev
```

## 2. 收集与分析需求来源

优先并行采集以下 6 类信号，过滤噪音并提炼为可执行需求：

1. **评审 `ROADMAP.md` 的 `## 待处理建议`**
   - 逐条核实当前代码库状态：已解决、重复、过时或不合理的直接删除；确认有效且方向明确的精简为正式条目移入 `## 需求` 并从建议列表移除；存在产品或架构取舍争议的标记待与用户确认。
2. **用户 Feedback（Cloudflare D1）**
   - 使用 `cloudflare` 技能查询 `Tzpabc@gmail.com's Account` 下 `feedback` 数据库的 `feedback` 表（排除测试邮箱，取近 7 天）：
     ```sql
     SELECT * FROM feedback
     WHERE email <> '847379570@qq.com'
       AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')
     ORDER BY created_at DESC;
     ```
   - 分析有效反馈（格式缺失、打开报错、体验痛点），去噪后转化为需求，备注写明反馈依据。
3. **GA4 线上埋点分析（Property `556331864`）**
   - 埋点定义见 `src/lib/analytics/events.ts`；使用根目录 `.env` 中 `gcp_*` 服务账号凭据调用 GA4 Data API 查询最近 7 天数据。
   - 重点排查真实用户（排除 `file_source = sample`）的异常信号并转为需求：
     - `open_result` 中 `outcome = fallback`：按 `reason_code` 区分需求类型——`unsupported-format` 按 `format` 排序作为新格式需求依据；`probe-error` 立即作为查看器探测异常 bug 排查；`probe-rejected:<magic>` 结合 `format` 与实际容器头 `<magic>` 区分升级方向（例如容器与后缀一致如 `mp4`+`isobmff`/`dwg`+`dwg` 说明变体或编解码不支持；`jpg`+`heic`/`doc`+`rtf` 说明常见错改后缀；`pdf`+`html` 或 `empty` 多为无效文件噪音）；`workspace-required` 排查文件夹引导痛点；排除 `user-selected` 噪音；
     - `open_result` 中高频 `failure` 的 `format`、`plugin`、`reason_code` 与 `size_bucket`（含 `file_source = remote` 的 `fetch-failed` / `resource-limit`）；
     - `preview_error` 集中出现的插件与错误原因；
     - 大文件场景下异常高的耗时（`duration_ms`，含 `viewer_initialized`）或加载放弃率（`cancelled`，尤其是 `reason_code = pagehide`）。
     - 其他事件可能体现出的需求。
   - 备注写明对应指标数据作为证据。
   - **对照 `origin/dev` 校验是否已修复**：所有来自 Feedback 与 GA4 的故障、失败或回退信号，入池前必须核查 `origin/dev` 源码及近 7 天内提交（含 `origin/main..origin/dev` 未发布提交与近期 `dev -> main` 合并）；若 `origin/dev` 已修复（仅因未上线或刚上线导致 7 天窗口仍有修复前日志），不写入 `ROADMAP.md`，待下周数据复观；若仅部分修复，须将条目严格收窄至未修复范围。
4. **文档与仓库记录的能力缺口**
   - 检查 `docs/domains/*.md` 中的支持矩阵与未实施项、插件 `README.md` 已知限制，以及 `scripts/check-repo.mjs` 中待收敛的 allowlist（如缺样例、未发布站点页）。
5. **Agent 宿主（`@anyfile/agent`）能力补齐**
   - 排查高频办公、文档、数据、工程与归档格式中缺少 `./extract` 结构化读取或按 `target` 渲染的插件，以及 CLI/MCP 易用性缺口。
   - **排除项**：纯文本/代码、常见静态图片等 Agent 原生已可直接读取的格式，不要为了补齐而补齐。
6. **新格式拓展调研**
   - 思考针对Web宿主/人类用户的需求, 按三问筛选（有搜索需求、痛点强且依赖大型桌面软件或隐私敏感不愿上传、工程成本匹配回报），排除系统已支持与刻意不做深的格式。
   - 思考针对Agent宿主, AI Agent可能被要求查看哪些文件格式, Agent无法直接支持或者用短代码快速支持的格式.

## 3. 更新 `ROADMAP.md` 规则

- **条目格式**：严格沿用 `- [ ] 难度 | 需求 | 备注`（`低`/`中`/`高` 定义见 `ROADMAP.md` 顶部）。
- **明确对象，不写实现**：只描述要解决的问题与目标范围，不写具体实现细节；每条需求须点明具体插件 ID、格式扩展名或文件路径，禁止使用“8 个插件”等模糊数量表述。
- **不碰已完成与受阻项**：只新增、调整或重排 `[ ]` 条目并清理 `## 待处理建议`；保留 `[x]` 与 `[!]` 条目交由每周 review 处理。
- **去重、已支持与已修复校验**：追加格式类需求前，必须先检查代码库尚未支持（`grep -rn '"\.<ext>"' viewer/plugins/*/src/`）且需求池无重复；追加来自 Feedback/GA4 的故障、失败或回退类需求前，必须对照 `origin/dev` 源码及近 7 天提交（含 `origin/main..origin/dev` 与近期 `dev -> main` 合并）核实尚未修复——已修复项不入池（待下周复观），部分修复项仅保留未修复范围；备注必须写明需求证据（Feedback/GA4 数据、搜索量、论坛痛点、依赖大型桌面软件等）。
- **排序原则**：越靠上优先级越高。总体按「线上真实故障与高频用户痛点 > 高投入产出比补齐 > 新格式拓展」排序；新格式遵循「格式多优先于支持深」，优先有明确证据且需依赖大型桌面软件或隐私敏感的格式。
- **池规模与分布**：更新后 `[ ]` 待办保持 **20 条以上**，且 `低`/`中`/`高` 难度分布均匀。

## 4. 自主决策与用户确认

- **默认自主推进**：证据充分的故障修复、明确补齐项、已过时建议的清理与常规排序调整直接落地。
- **仅在必要时提问**：仅当 `## 待处理建议` 存在重大产品/架构取舍，或外部数据源（D1 / GA4）凭据异常无法读取时，向用户确认。
- **提问前发飞书提醒**：向用户提问前，先执行以下命令通知用户（将 `--text` 替换为具体待确认事项）：
  ```bash
  lark-cli im +messages-send --user-id ou_a943cca571fcd87db12f30a8289a3e6b --text "<简明说明需要确认的事项>" --as bot --json
  ```

## 5. 校验、提交与清理

1. 在 `/tmp/anyfile-worktree-weekly-demand` 中用 `git diff ROADMAP.md` 核对：格式统一、无重复条目、无实现细节堆砌、Feedback/GA4 故障类条目已核实于 `origin/dev` 尚未修复、待办数量 ≥ 20 且难度均衡。
2. 确认仅改动 `ROADMAP.md` 后直接提交并推送到 `origin/dev`（提交说明简述各来源新增/清理/重排摘要）：
   ```bash
   cd /tmp/anyfile-worktree-weekly-demand
   git add ROADMAP.md
   git commit -m "chore(roadmap): weekly demand triage and replenishment"
   git push origin HEAD:dev
   ```
3. 无论成功还是中途失败，退出前都从主仓库目录清理临时 worktree：
   ```bash
   git worktree remove --force /tmp/anyfile-worktree-weekly-demand
   ```
