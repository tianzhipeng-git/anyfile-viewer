# Agent 每日开发工作流

日常开发统一在 `dev` 分支演进，禁止直接提交或合并到 `main`。

## 1. 准备环境与领取任务

1. **保护现场**：若当前不在 `dev` 分支或工作区有未提交变更，记录原分支名并执行 `git stash push -u -m "wip-before-daily-dev"`，待全部工作结束后再切回原分支并 `git stash pop` 恢复。
2. **基于最新 `dev` 创建任务分支**：
   ```bash
   git fetch origin && git checkout dev && git pull --ff-only origin dev
   git checkout -b agent/<YYYY-MM-DD>-<topic>
   ```
   每个任务独立分支，一个分支只做一件事。
3. **领取任务**：用户直接指定的任务优先；否则从根目录 `ROADMAP.md` 的 `## 需求` 领取最靠上的 `[ ]` 条目。动手前按 `AGENTS.md` 文档路由阅读相关规范（如新增格式/插件必读 `docs/plugin-development.md`）。

## 2. 开发与协作规则

- **聚焦范围**：执行中发现与当前任务无关的项目问题，不要顺手修改，按格式追加到 `ROADMAP.md` 的 `## 待处理建议` 下，交由每周需求评估处理。
- **并行编排**：复杂任务中可拆分为独立子任务（如跨插件批量改造、多路调研或修复）时，优先使用多 Agent 并行编排（workflow / subagent / swarm）。
- **门禁纪律**：门禁失败时修代码，不改门禁。确需放宽预算、扩大 allowlist、跳过或删除测试时，必须在提交说明中单独写明理由，交由每周 review 裁定。

## 3. 更新 ROADMAP、验证与合并

1. **同步更新 `ROADMAP.md`**（任务来自需求池时，**与代码改动合并在同一 commit 中，不要为改状态单独提交**）：
   - 完成：将 `[ ]` 改为 `[x]`，备注末尾追加 `<YYYY-MM-DD>`（无需手填 commit hash，与代码同提交即可关联）。
   - 受阻：将 `[ ]` 改为 `[!]`，并在备注写明具体阻塞原因。
2. **合并回 `dev` 前必须本地通过门禁**：
   - 必跑：`pnpm check`
   - 改动注册、依赖、Worker/WASM、运行时资产或 `next.config.ts` 时加跑：`pnpm build`
   - 改动 `viewer/agent` 或插件 `./extract` 打包边界时加跑：`pnpm --filter @anyfile/agent build`
   - 新增或更新 `r2` 运行时资产时，按 `docs/plugin-development.md`「完成定义」上传并验证。
3. **提交说明**：写清三项——做了什么、验证了什么、哪些需要人工浏览器验收（标准见 `docs/plugin-development.md`「浏览器验收」）。
4. **本地合并回 `dev` 并推送**（不提 PR）：
   ```bash
   git fetch origin && git checkout dev && git pull --ff-only origin dev
   git merge --no-ff agent/<YYYY-MM-DD>-<topic>
   git push origin dev
   git branch -d agent/<YYYY-MM-DD>-<topic>
   ```
   全部完成后，若第 1 步保存了现场，切回原分支并执行 `git stash pop` 恢复。

## 4. 自主决策与用户确认

- **默认自主推进**：常规实现细节、技术选型与明确问题直接按合理方式决策并落地，不等待用户确认。
- **仅在必要时提问**：仅当涉及产品/架构重大取舍、缺少外部凭据或真实私有样例、或存在无法自行解除的阻塞时，才向用户确认。
- **提问前发飞书提醒**：向用户提问前，先执行以下命令发送简明提醒（将 `--text` 替换为具体待确认事项）：
  ```bash
  lark-cli im +messages-send --user-id ou_a943cca571fcd87db12f30a8289a3e6b --text "<简明说明需要确认的事项>" --as bot --json
  ```
