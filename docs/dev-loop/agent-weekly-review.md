# 每周 review：dev → main

每周一次，把 `dev` 合并到 `main`（自动部署 Vercel）。目标是发现日常门禁抓不到的问题：门禁被放宽、架构腐化、需要真实浏览器验收的改动。

## 1. 准备

```bash
git fetch origin
git checkout dev && git pull
pnpm install --frozen-lockfile && pnpm prepare:assets && pnpm check && pnpm build
git log --oneline origin/main..dev          # 本周提交
git diff --stat origin/main...dev | tail -1  # 改动规模
```

`dev` 的 CI 最近一次必须是绿的；不是绿的先修，不合并。

## 2. 门禁是否被放宽（逐项看 diff）

```bash
R=origin/main...dev
git diff $R -- scripts/check-repo.mjs scripts/check-*.mjs vitest.config.mts eslint.config.mjs tsconfig.json .github/
git diff $R -- viewer/plugin-policies.json 'viewer/plugins/*/policy.json'  # 预算是否被调高或新增例外
git diff $R --diff-filter=D --name-only -- '*.test.ts'  # 删除的测试
git diff $R | grep -nE '^\+.*\b(it|describe|test)\.(skip|only|todo)\b|eslint-disable|@ts-(ignore|expect-error)|as any'
```

allowlist 只能变短；预算调高、测试删除或跳过，必须在对应提交说明里有理由且理由成立，否则回退。

## 3. 依赖与许可证

```bash
git diff $R -- package.json 'viewer/**/package.json' pnpm-lock.yaml | grep -E '^[+-]\s+"' 
git diff $R --stat -- third_party/ tools/ THIRD_PARTY_NOTICES.md licenses/
```

- 新依赖锁定精确版本、确实必要，许可证与项目兼容（GPL 类需按 cad-dwg 的方式分发源码）。
- `third_party/` 变化必须有对应的 `tools/` 配方变化，不能是手改产物。
- 看 `.next/diagnostics/viewer-bundle-report.json`：首包和各插件体积有无异常增长。

## 4. 架构与代码review

- 新插件：README、`examples/` 真实样例与来源说明、测试是否像 `docs/plugin-development.md` 要求的那样断言具体内容，而不只是“没有抛错”。
- 重复：新代码是否复制了其他插件的大段逻辑（应抽到 `viewer/*` 共享包）。
- 共享包改动是否覆盖了所有调用方。
- 接近 1000 行的文件：`git ls-files 'src/*' 'viewer/*' | xargs wc -l | sort -rn | head`，提前安排拆分。

## 5. 审查页面与内容

```bash
git diff $R --stat -- src/content/ src/app/
pnpm audit:content  # 依赖第 1 节 pnpm build 产物，输出 docs/tasks/seo-content-audit/latest/report.md
```

本周新增插件、格式或功能涉及内容页时，按 `docs/seo/content-pages.md` 与 `docs/seo/i18n.md` 审查：
- 看 `report.md`：新增或改动页面有无高相似、核心正文过少、公共模板占比过高或元数据/canonical 异常。
- 读新增页面的 `en`/`zh-CN` 文案：确认无模板套壳、关键词堆砌与机翻味，事实（支持等级、限制、上游开源信息）与实现一致，类别页/格式页/插件页互链与 sitemap 完整。

## 6. 文档

- 是否出现日期化验证流水、实施过程记录、`docs/<plugin>.md` 之类本应写进插件 README 的文件。
- 领域文档中的支持矩阵是否与实际能力一致。
- `AGENTS.md` 和本目录规范是否需要因本周暴露的问题而更新——反复出现的问题应变成规则或门禁。
- 处理需求池文件- `ROADMAP.md`：本周完成了哪些、新增了哪些。
    - 已完成条目确实达到描述的范围；`[!]` 受阻条目决定重新拆分、降级或删除。
    - 调研 Agent 新增条目的证据是否可信、难度是否合理；调整优先级顺序。
    - 合并前在 `dev` 上删除本周已发布的 `[x]` 条目。

## 7. 架构升级契机
及时的甄别和发现, 现有的架构设计、抽象和契约是否已经过时、落后, 阻碍到项目继续扩展, 提出架构升级方案供用户选择. 
这是我们每周review工作的重点.

## 8. 真实浏览器验收
从本周提交说明里收集“需人工浏览器验收”的条目：

用 `pnpm build && pnpm start` 在 Chrome 打开 `/en/view` 和 `/zh-CN/view`，用插件 `examples/` 中的样例逐项检查：打开、缩放/翻页/播放、窄窗口、切换文件、损坏文件的错误状态、DevTools 网络面板中无 `POST`/`PUT` 上传且无意外同源 404。未通过的条目修复或回退后再合并。

使用 Chrome DevTools MCP 时，可通过临时本地只读 CORS 静态服务配合 `fetch` + `DataTransfer` 将 `viewer/plugins/*/examples/` 样例注入 `<input type="file">`（禁止把二进制样例转 base64 读入上下文）。如果可以自行用浏览器验收的直接验收, 无法验收的留待用户人工确认.

## 9. 用户协商
- review 过程中发现的明确小问题（无需产品或架构决策，如确定性 bug、文档/配置不一致、笔误、脚本过滤遗漏等），直接修复并通过检查验证，不要就此向用户请求确认。
- 能通过本地 CLI、skill 或 MCP 直接核查与执行的事项（如用 `wrangler` 检查/上传 R2 资产、运行 Chrome 浏览器验收等），直接执行并验证，不要让用户代劳或反复确认。
- 只将涉及产品/架构决策、架构升级方案选择以及真正的阻塞点留待与用户协商。

在提出待确认问题前, 使用如下命令通知用户: 
`lark-cli im +messages-send --user-id ou_a943cca571fcd87db12f30a8289a3e6b --text "<简明说明需要确认的事项>" --as bot --json`

## 10. 合并与上线

1. 用 `gh pr create --base main --head dev` 创建 PR，描述中附本周摘要与第 2–9 节结论。
2. 用 `gh pr checks <pr> --watch` 等待 `check`、`build` 全部通过。
3. 用 `gh api repos/{owner}/{repo}/pulls/<pr>/comments` 与 `.../reviews` 拉取自动/人工 PR 评论（如 `chatgpt-codex-connector[bot]`），逐条批判性评估；有效问题直接在 `dev` 修复、验证并推送，直至 CI 全绿且无未处理的有效建议。
4. 如本次改动触发 npm 发包（规则见 `docs/release.md`），合并前按 SemVer 递增 `viewer/agent/package.json` 的 `version`。
5. 用 `gh pr merge <pr> --merge` 合并（`Create a merge commit`，不要 Squash merge，也不要删除 `dev` 分支，以保持 `dev` 与 `main` 历史对齐且可干净 revert）。
6. Vercel 部署完成后，在线上对本周新增格式页、插件页和查看页做冒烟，确认 R2/jsDelivr 运行时资产可正常加载。
7. 如第 4 步递增了版本号，按 `docs/release.md` 在 `main` 上推送 `agent-v<version>` tag 自动发布 `anyfile-cli`（若改动了 `skills/anyfile/SKILL.md` 同步推送 `anyfile-skills`）。
8. 线上出问题时，在 GitHub 上 revert 合并提交恢复 `main`，修复在 `dev` 上进行。
