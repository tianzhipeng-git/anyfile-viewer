# 发版与版本规范

本仓库同时维护两个发布目标：**Web 站点**（`main` 分支自动部署 Vercel）与 **npm 包 `anyfile-cli`**（由 `viewer/agent/dist/` 构建发布）。

## 1. 版本号归属

- **唯一版本源**：`viewer/agent/package.json` 的 `version` 是 `anyfile-cli` 的唯一版本源，同时驱动 `anyfile --version`、MCP Server 版本号与构建产物 `viewer/agent/dist/package.json`。
- **外层 `package.json` 不联动**：根 `package.json`（`anyfile-viewer`）为 `private: true` 的私有 Web 站点根，不对外发布，也不与 `anyfile-cli` 同步版本号（Web 部署以 Git commit 和 Next.js `BUILD_ID` 标识）。各内部 `viewer/*` 与 `viewer/plugins/*` 包均为 `private: true` 的 workspace 内部包。

## 2. npm 包 `anyfile-cli` 包含内容

由 `viewer/agent/scripts/build.mjs` 生成到 `viewer/agent/dist/`，**不含 Next.js 站点页面，也不含大体积 WASM 二进制**：

- **Node 核心与 `./extract` chunks**：`cli.mjs`、`cli-main.mjs`、`index.mjs`、`worker.mjs` 与各插件 `extractors/<id>.mjs`（workspace 内部代码已由 esbuild 打包，外部 npm 依赖为 `happy-dom` 与 `webp-wasm`）。
- **渲染宿主 `renderer-host/`**：单一 Vite 构建产物，打包全部浏览器查看器插件与 worker，供 `anyfile render` 通过本机 Chromium 离屏出图。
- **资产清单 `vendor-manifest.json`**：复制自 `public/vendor/manifest.json`，记录 `/vendor/` 大 WASM 资产的 SHA-256 与字节数；运行时按需下载至 `~/.cache/anyfile/vendor/` 并校验。
- **元数据与文档**：生成的 `package.json`、`README.md`、`SKILL.md`（复制自 `skills/anyfile/SKILL.md`）、`LICENSE`、`licenses/`。

## 3. 何时需要发布 npm 包

- **需要发布**（本次 `dev → main` 包含以下任意路径改动时）：
  - `viewer/agent/`（CLI / MCP / worker 池 / 渲染宿主 / 缓存逻辑）
  - `viewer/plugins/`（新增插件或修改任意插件）
  - `viewer/{protocol,registry,runtime-assets,rendering*,ui}/` 等共享包
  - `public/vendor/manifest.json` 或 `scripts/prepare-*-assets.mjs`
  - `skills/anyfile/SKILL.md`（同时需同步 `anyfile-skills` 仓库）
- **不需要发布**：仅修改 `src/`（站点页面/SEO/文案）、`public/sw.js`、`docs/`、`ROADMAP.md` 或构建/门禁脚本。
- **发布节奏**：跟随每周 `dev → main` 合并节奏发布；仅 CLI/MCP 出现线上严重缺陷时单独发补丁。

## 4. SemVer 版本递增规则

以 `viewer/agent/package.json` 为准：

| 版本位 | 示例 | 适用场景 |
|---|---|---|
| **Patch** | `0.2.0 → 0.2.1` | Bug 修复、稳定性/安全加固、已有插件解析或渲染修复、仅更新 `vendor-manifest.json` 或文档/SKILL 文案 |
| **Minor** | `0.2.1 → 0.3.0` | 新增格式插件或 `./extract` 能力、新增 CLI 参数/子命令或 MCP 字段、向后兼容的能力增强 |
| **Major** | `0.x → 1.0.0` | CLI 参数/输出结构或 MCP schema 破坏性变更，或提升 Node.js 最低版本要求 |

## 5. 发布顺序与自动发布流程

**硬性顺序：先发 Web（合并 `dev → main` 且 Vercel 与 R2 `/vendor/` 就绪），再发 npm**，避免新版 `anyfile-cli` 的 `vendor-manifest.json` 指向尚未上线的 `/vendor/` 资产。

### 自动发布（标准方式）

`.github/workflows/publish-agent.yml` 通过 npm Trusted Publishing（GitHub Actions OIDC + `--provenance`）自动发布，无需长期 `NPM_TOKEN`：

1. 在 `dev` 按第 4 节递增 `viewer/agent/package.json` 的 `version` 并提交。
2. 将 `dev` 通过 Merge Commit 合并到 `main`，等待 Vercel 部署完成并确认 R2 `/vendor/` 资产可访问。
3. 在 `main` 最新提交上推送匹配的 tag：
   ```bash
   git checkout main && git pull
   git tag agent-v<version>
   git push origin agent-v<version>
   ```
4. Workflow 自动执行：校验 tag 与 `viewer/agent/package.json` 版本一致 → `pnpm install --frozen-lockfile` → `pnpm prepare:assets` → `pnpm --filter @anyfile/agent build` → `pnpm test viewer/agent`（含 `dist-smoke`）→ `npm publish viewer/agent/dist --provenance --access public`。
5. 若本次修改了 `skills/anyfile/SKILL.md`，执行 `pnpm sync:skills` 并在 `anyfile-skills` 仓库提交推送。

> Trusted Publisher 配置（一次性）：npmjs.com → `anyfile-cli` → Settings → Trusted Publisher → GitHub Actions，绑定仓库 `tianzhipeng-git/anyfile-viewer` 与 workflow `publish-agent.yml`。

### 手动发布（兜底）

仅在 GitHub Actions 不可用时，在 `main` 最新提交本地执行：

```bash
pnpm prepare:assets
pnpm --filter @anyfile/agent build
pnpm test viewer/agent
npm publish viewer/agent/dist
```
