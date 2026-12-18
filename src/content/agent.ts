import type { PublishedLocale } from "@/i18n/config";

export interface AgentToolRow {
  readonly mcp: string;
  readonly cli: string;
  readonly summary: string;
}

export interface AgentConnectPath {
  readonly title: string;
  readonly audience: string;
  readonly body: string;
  readonly code: string;
}

export interface AgentPageContent {
  readonly title: string;
  readonly description: string;
  readonly intro: string;
  readonly ctaViewer: string;
  readonly ctaGitHub: string;
  readonly toolsTitle: string;
  readonly toolsDescription: string;
  readonly toolColMcp: string;
  readonly toolColCli: string;
  readonly toolColSummary: string;
  readonly tools: readonly AgentToolRow[];
  readonly connectTitle: string;
  readonly connectDescription: string;
  readonly paths: readonly AgentConnectPath[];
  readonly renderingTitle: string;
  readonly renderingBody: readonly string[];
  readonly cacheTitle: string;
  readonly cacheBody: string;
  readonly cacheCode: string;
  readonly securityTitle: string;
  readonly securityBody: readonly string[];
}

const english: AgentPageContent = {
  title: "anyfile for AI Agents: Skill, CLI & MCP",
  description:
    "Let Coding Agents and MCP clients inspect, extract, query, and render unfamiliar local binary files without uploading them.",
  intro:
    "anyfile brings the web viewer’s local multi-format engine to AI agents. Instead of one tool per file format, it offers five uniform read-only operations, inspect, read, search, query, and render, backed by the same format plugins as the web viewer.",
  ctaViewer: "Open web viewer",
  ctaGitHub: "anyfile-cli on npm",
  toolsTitle: "Unified tools",
  toolsDescription:
    "CLI subcommands and MCP tools share the same core runtime, pagination cursors, byte budgets, and structured error codes.",
  toolColMcp: "MCP tool",
  toolColCli: "CLI command",
  toolColSummary: "Purpose",
  tools: [
    {
      mcp: "inspect_file",
      cli: "anyfile inspect <path>",
      summary:
        "Identify format (including magic-byte fallback), capabilities, metadata, and target IDs.",
    },
    {
      mcp: "read_file",
      cli: "anyfile read <path> [--target id] [--cursor c] [--filter kw] [--max-bytes n]",
      summary:
        "Read structured Markdown, tables, or JSON by target with bounded pagination (default 48 KiB, max 256 KiB).",
    },
    {
      mcp: "search_file",
      cli: "anyfile search <path> --query <kw> [--target id...] [--case-sensitive] [--json]",
      summary:
        "Search a keyword across all readable targets (pages, sheets, folders, tables) in one call and return matching target IDs with bounded snippets.",
    },
    {
      mcp: "query_file",
      cli: "anyfile query <path> --sql <sql> [--max-bytes n]",
      summary:
        "Run read-only SQL queries (filtering, column projection, aggregation, joins) on supported database and spreadsheet files such as SQLite, DuckDB, Parquet, Excel, CSV, and TSV.",
    },
    {
      mcp: "render_file",
      cli: "anyfile render <path> [--target id...] [--max-dim px] (--out preview.png | --out-dir dir)",
      summary:
        "Render one or more bounded PNG previews (default 1600 px, max 4096 px) for images, documents, CAD, or 3D models, reusing one browser session for batch targets.",
    },
  ],
  connectTitle: "Two ways to connect",
  connectDescription:
    "Both paths run the same npm package, anyfile-cli, on your machine and require Node.js 24 or later. Pick the one that matches your agent.",
  paths: [
    {
      title: "Skill + CLI",
      audience: "For agents that can run shell commands: Claude Code, Codex, Cursor, Gemini CLI, and similar.",
      body: "Install the anyfile skill into your project or user skills folder. It tells the agent when a file needs anyfile and how to follow the inspect → read / search / query / render workflow. The agent runs the CLI on demand through npx -y anyfile-cli, or you can install it globally with npm i -g anyfile-cli.",
      code: `npx skills add tianzhipeng-git/anyfile-skills

# Claude Code can also use the plugin marketplace
/plugin marketplace add tianzhipeng-git/anyfile-skills
/plugin install anyfile@anyfile-skills

# What the agent runs
anyfile inspect ./archive.pst
anyfile read ./archive.pst --target <target-id>
anyfile query ./data.duckdb --sql "SELECT * FROM items LIMIT 20"
anyfile render ./drawing.dwg --out preview.png`,
    },
    {
      title: "MCP server",
      audience: "For clients without a shell: Claude Desktop, chat apps, and other MCP hosts.",
      body: "Add the stdio server to your client configuration. Only the startup directory and each --allow-dir root are readable. The five tools return the same results and error codes as the CLI, and render_file returns the PNG as image content.",
      code: `{
  "mcpServers": {
    "anyfile": {
      "command": "npx",
      "args": ["-y", "anyfile-cli", "mcp", "--allow-dir", "/abs/path/to/files"]
    }
  }
}`,
    },
  ],
  renderingTitle: "Visual rendering paths",
  renderingBody: [
    "Pure-pixel formats with Node decoders (such as PSD, EXR/HDR, DICOM, HEIC, JPEG XL, and camera RAW) encode PNG directly inside a Node worker thread without launching a browser.",
    "Layout, document, CAD, and 3D formats (such as OFD, PDF, DjVu, DXF/DWG, STEP, IFC, and glTF) render offline via an already-installed local Chromium-based browser (Chrome, Edge, Brave, or Chromium) over Node 24 native WebSocket CDP. Set ANYFILE_BROWSER_PATH to override browser discovery, or ANYFILE_BROWSER_ARGS (for example --no-sandbox) to pass extra launch flags.",
  ],
  cacheTitle: "Shared runtime assets & offline pre-warming",
  cacheBody:
    "Heavy WASM decoders are fetched on demand from https://assets.anyfile.top/vendor/ into ~/.cache/anyfile/vendor/ (override with ANYFILE_CACHE_DIR) and verified against a bundled SHA-256 manifest before use. In air-gapped or offline environments, pre-warm assets ahead of time:",
  cacheCode: `anyfile cache add all
anyfile cache list`,
  securityTitle: "Security and privacy boundaries",
  securityBody: [
    "Strict read-only access: files are opened read-only, paths are canonicalized with realpath against the allowed directory list, and SQL engines enforce read-only mode without external file or network access.",
    "Isolated execution: extraction runs inside worker_threads with memory limits and wall-clock timeouts; headless Chromium connects only to a loopback 127.0.0.1 server with one-time tokens and cannot reach the public internet.",
    "No file uploads: user file contents never leave the machine. Asset downloads only request versioned public WASM runtimes and never include user filenames or content.",
  ],
};

const chinese: AgentPageContent = {
  title: "anyfile：AI Agent 接入（Skill、CLI 与 MCP）",
  description:
    "让 Coding Agent 与 MCP 客户端在本地只读识别、提取、查询并渲染冷门与专有二进制文件，无需上传文件。",
  intro:
    "anyfile 把 Web 查看器的本地多格式引擎开放给 AI Agent。它不按格式拆分工具，而是提供 inspect、read、search、query、render 五个统一的只读操作，与 Web 查看器共享同一套格式插件。",
  ctaViewer: "打开 Web 查看器",
  ctaGitHub: "npm 上的 anyfile-cli",
  toolsTitle: "统一工具集",
  toolsDescription:
    "CLI 子命令与 MCP 工具共享同一核心运行时、分页游标、字节预算与结构化错误码。",
  toolColMcp: "MCP 工具",
  toolColCli: "CLI 子命令",
  toolColSummary: "用途",
  tools: [
    {
      mcp: "inspect_file",
      cli: "anyfile inspect <path>",
      summary: "识别文件格式（含无后缀 Magic Bytes 兜底）、支持能力、元数据与可读目标索引。",
    },
    {
      mcp: "read_file",
      cli: "anyfile read <path> [--target id] [--cursor c] [--filter kw] [--max-bytes n]",
      summary: "按目标分块读取结构化 Markdown、表格或 JSON，默认预算 48 KiB、硬上限 256 KiB。",
    },
    {
      mcp: "search_file",
      cli: "anyfile search <path> --query <kw> [--target id...] [--case-sensitive] [--json]",
      summary: "一次调用跨所有可读目标（PDF 页、Excel 工作表、PST 文件夹、数据表等）检索关键字，返回命中目标 ID 与有界上下文片段。",
    },
    {
      mcp: "query_file",
      cli: "anyfile query <path> --sql <sql> [--max-bytes n]",
      summary: "对支持 SQL 查询的数据库与表格文件（如 SQLite、DuckDB、Parquet、Excel、CSV、TSV）执行只读筛选、列投影、聚合与连接查询。",
    },
    {
      mcp: "render_file",
      cli: "anyfile render <path> [--target id...] [--max-dim px] (--out preview.png | --out-dir dir)",
      summary: "为图像、文档、CAD 或 3D 模型生成单张或批量有界 PNG 预览（默认最大边 1600 px，上限 4096 px；多目标复用单次浏览器会话）。",
    },
  ],
  connectTitle: "两种接入方式",
  connectDescription: "两种方式都在本机运行同一个 npm 包 anyfile-cli，需要 Node.js 24 及以上。按你使用的 Agent 选择其一。",
  paths: [
    {
      title: "Skill + CLI",
      audience: "适用于能执行命令行的 Agent：Claude Code、Codex、Cursor、Gemini CLI 等。",
      body: "把 anyfile Skill 安装到项目或用户的 skills 目录。它告诉 Agent 哪些文件需要用 anyfile，以及如何按 inspect → read / search / query / render 的流程处理。Agent 会按需通过 npx -y anyfile-cli 调用 CLI，也可以用 npm i -g anyfile-cli 全局安装。",
      code: `npx skills add tianzhipeng-git/anyfile-skills

# Claude Code 也可以通过插件市场安装
/plugin marketplace add tianzhipeng-git/anyfile-skills
/plugin install anyfile@anyfile-skills

# Agent 实际执行的命令
anyfile inspect ./archive.pst
anyfile read ./archive.pst --target <target-id>
anyfile query ./data.duckdb --sql "SELECT * FROM items LIMIT 20"
anyfile render ./drawing.dwg --out preview.png`,
    },
    {
      title: "MCP 服务",
      audience: "适用于不能执行命令行的客户端：Claude Desktop、聊天应用及其他 MCP 宿主。",
      body: "在客户端配置中添加 stdio 服务。只有启动目录和每个 --allow-dir 目录可读。五个工具的结果与错误码和 CLI 一致，render_file 以图片内容返回 PNG。",
      code: `{
  "mcpServers": {
    "anyfile": {
      "command": "npx",
      "args": ["-y", "anyfile-cli", "mcp", "--allow-dir", "/abs/path/to/files"]
    }
  }
}`,
    },
  ],
  renderingTitle: "双路径视觉出图",
  renderingBody: [
    "具备 Node 纯像素解码器的格式（如 PSD、EXR/HDR、DICOM、HEIC、JPEG XL、相机 RAW）直接在 Node worker 线程内解码并编码为 PNG，不启动浏览器。",
    "复杂版式文档、CAD 与 3D 格式（如 OFD、PDF、DjVu、DXF/DWG、STEP、IFC、glTF）通过本机已安装的 Chromium 内核浏览器（Chrome / Edge / Brave / Chromium）配合 Node 24 原生 WebSocket CDP 离线渲染。可通过 ANYFILE_BROWSER_PATH 指定浏览器路径，或通过 ANYFILE_BROWSER_ARGS（如 --no-sandbox）追加启动参数。",
  ],
  cacheTitle: "共享运行时资产与离线预热",
  cacheBody:
    "大型 WASM 解码器按需从 https://assets.anyfile.top/vendor/ 下载至 ~/.cache/anyfile/vendor/（可用 ANYFILE_CACHE_DIR 覆盖），并经内置 SHA-256 清单校验后使用。离线或内网环境可提前预热缓存：",
  cacheCode: `anyfile cache add all
anyfile cache list`,
  securityTitle: "安全与隐私边界",
  securityBody: [
    "严格只读：所有文件均以只读方式打开，路径经 realpath 规范化并校验目录白名单；SQL 引擎强制只读并禁用外部文件与网络访问。",
    "执行隔离：结构化提取运行在带内存上限与墙钟超时的 worker_threads 中；无头 Chromium 仅连接 127.0.0.1 本地隔离服务与一次性 Token 端点，进程本身禁止访问公网。",
    "文件不离开本机：任何文件内容都不上传。资产下载仅拉取固定版本的公共运行时文件，不携带用户文件名或内容。",
  ],
};

export function agentPageContent(locale: PublishedLocale): AgentPageContent {
  return locale === "zh-CN" ? chinese : english;
}
