# Agent 每日开发工作流

日常开发统一在 `dev` 分支演进，禁止直接提交或合并到 `main`。

## 1. 准备环境与领取任务

1. **创建隔离 worktree（不改动主工作区）**：
   ```bash
   pnpm worktree:new <topic>
   ```
   基于最新 `origin/dev` 创建分支 `agent/<YYYY-MM-DD>-<topic>` 与隔离 worktree（`/tmp/anyfile-worktree-<topic>`），自动执行 `pnpm install --frozen-lockfile`、复用主工作区 `public/vendor/` 并运行 `pnpm generate:agent`，不干扰用户主工作区的分支与未提交改动。
2. **领取任务**：用户直接指定的任务优先；否则从根目录 `ROADMAP.md` 的 `## 需求` 领取最靠上的 `[ ]` 条目。动手前按 `AGENTS.md` 文档路由阅读相关规范（如新增格式/插件必读 `docs/plugin-development.md`）。
3. **需求有效性核查（先核实再动手）**：对照当前 `origin/dev` 源码与提交记录，核实该需求是否属实且仍需处理。若判定为**已修复/已实现**、**误报**或**不合理/无需处理**，不再写代码：直接在 `ROADMAP.md` 中标记状态并写明判定依据（已修复/已实现改为 `[x]`，误报或不合理改为 `[!]` 交由每周 review 清理），仅提交 `ROADMAP.md`、按第 3.4 节合并推送到 `dev` 并清理 worktree 后直接退出（无需跑构建与测试门禁）。

## 2. 开发与协作规则

- **聚焦范围**：执行中发现与当前任务无关的项目问题，不要顺手修改，按格式追加到 `ROADMAP.md` 的 `## 待处理建议` 下，交由每周需求评估处理。
- **同步站内文案与领域文档**：为**已有插件**补齐新能力（如新压缩格式、属性面板、只读 SQL、内嵌图片渲染等）时，同步更新对应的 `src/content/formats/*.ts`、`src/content/plugins.ts`（`en` 与 `zh-CN`）及 `docs/domains/*.md`，避免线上页面残留过时的“暂不支持”描述。
- **并行编排**：复杂任务中可拆分为独立子任务（如跨插件批量改造、多路调研或修复）时，优先使用多 Agent 并行编排（workflow / subagent / swarm）。
- **门禁纪律**：门禁失败时修代码，不改门禁。确需放宽预算、跳过或删除测试时，必须在提交说明中单独写明理由，交由每周 review 裁定。

## 3. 更新 ROADMAP、验证与合并

1. **同步更新 `ROADMAP.md`**（任务来自需求池时，**与代码改动合并在同一 commit 中，不要单独提交**）：
   - 完成：将 `[ ]` 改为 `[x]`。
   - 受阻：将 `[ ]` 改为 `[!]`，并在备注写明具体阻塞原因。
2. **合并回 `dev` 前必须本地通过门禁**：
   - 必跑：`pnpm check`
   - 改动注册、依赖、Worker/WASM、运行时资产或 `next.config.ts` 时加跑：`pnpm build`
   - 改动 `viewer/agent` 或插件 `./extract` 打包边界时加跑：`pnpm --filter @anyfile/agent build`
   - 新增或更新 `r2` 运行时资产时，按 `docs/plugin-development.md`「完成定义」上传并验证。
3. **提交说明**：写清三项——做了什么、验证了什么、哪些需要人工浏览器验收（标准见 `docs/plugin-development.md`「浏览器验收」）。
4. **合并回 `dev`、推送并清理 worktree**（不提 PR，不触碰主工作区脏改动）：
   在 worktree 目录内执行：
   ```bash
   pnpm worktree:land
   ```
   自动拉取最新 `origin/dev`、合入并推送到 `origin/dev`、清理临时 worktree 与分支（主工作区干净时同步快进本地 `dev`）。仅当任务受阻或中途放弃（无需合并）时，手动从主仓库目录清理：
   ```bash
   git worktree remove --force /tmp/anyfile-worktree-<topic> && git branch -D agent/<YYYY-MM-DD>-<topic>
   ```

## 4. 自主决策与用户确认

- **默认自主推进**：常规实现细节、技术选型与明确问题直接按合理方式决策并落地，不等待用户确认。
- **仅在必要时提问**：仅当涉及产品/架构重大取舍、缺少外部凭据或真实私有样例、或存在无法自行解除的阻塞时，才向用户确认。
- **提问前发飞书提醒**：向用户提问前，先执行以下命令发送简明提醒（将 `--text` 替换为具体待确认事项）：
  ```bash
  lark-cli im +messages-send --user-id ou_a943cca571fcd87db12f30a8289a3e6b --text "<简明说明需要确认的事项>" --as bot --json
  ```
