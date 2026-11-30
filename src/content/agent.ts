import type { PublishedLocale } from "@/i18n/config";

export interface AgentToolRow {
  readonly mcp: string;
  readonly cli: string;
  readonly summary: string;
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
  readonly cliTitle: string;
  readonly cliDescription: string;
  readonly cliCode: string;
  readonly mcpTitle: string;
  readonly mcpDescription: string;
  readonly mcpCode: string;
  readonly skillTitle: string;
  readonly skillBody: string;
  readonly renderingTitle: string;
  readonly renderingBody: readonly string[];
  readonly cacheTitle: string;
  readonly cacheBody: string;
  readonly cacheCode: string;
  readonly securityTitle: string;
  readonly securityBody: readonly string[];
}

const english: AgentPageContent = {
  title: "AI Agent CLI & MCP",
  description:
    "Let Coding Agents and MCP clients inspect, extract, query, and render unfamiliar local binary files without uploading them.",
  intro:
    "@anyfile/agent brings Anyfile’s local multi-format engine to terminal Coding Agents and desktop/IDE MCP clients. Instead of adding one tool per file format, it exposes four uniform read-only operations backed by the same format plugins as the web viewer.",
  ctaViewer: "Open web viewer",
  ctaGitHub: "View on GitHub",
  toolsTitle: "Four unified tools",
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
      mcp: "query_file",
      cli: "anyfile query <path> --sql <sql> [--max-bytes n]",
      summary:
        "Run read-only SQL queries on supported database files such as SQLite and DuckDB.",
    },
    {
      mcp: "render_file",
      cli: "anyfile render <path> [--target id] [--max-dim px] --out preview.png",
      summary:
        "Render a bounded PNG preview (default 1600 px, max 4096 px) for images, documents, CAD, or 3D models.",
    },
  ],
  cliTitle: "CLI quick start (for Coding Agents)",
  cliDescription:
    "Build @anyfile/agent locally with Node.js 24.x and pnpm, then inspect first and pass exact target IDs returned by inspect.",
  cliCode: `pnpm --filter @anyfile/agent build

node viewer/agent/dist/cli.mjs inspect ./archive.pst
node viewer/agent/dist/cli.mjs read ./archive.pst --target <target-id>
node viewer/agent/dist/cli.mjs query ./data.duckdb --sql "SELECT * FROM items LIMIT 20"
node viewer/agent/dist/cli.mjs render ./drawing.ofd --out preview.png`,
  mcpTitle: "MCP stdio server (for desktop & IDE clients)",
  mcpDescription:
    "Launch the built-in stdio MCP server and grant explicit read-only directory roots with --allow-dir. By default only the current working directory is allowed.",
  mcpCode: `{
  "mcpServers": {
    "anyfile": {
      "command": "node",
      "args": [
        "/abs/path/to/anyfile-viewer/viewer/agent/dist/cli.mjs",
        "mcp",
        "--allow-dir",
        "/abs/path/to/your/workspace"
      ]
    }
  }
}`,
  skillTitle: "Bundled SKILL.md",
  skillBody:
    "The package ships with viewer/agent/SKILL.md so terminal Coding Agents know when to invoke inspect, how to copy opaque target IDs and cursors, when to use --out to avoid flooding stdout, and how to recover from structured error codes.",
  renderingTitle: "Visual rendering paths",
  renderingBody: [
    "Pure-pixel formats with Node decoders (such as PSD, EXR/HDR, DICOM, HEIC, JPEG XL, and camera RAW) encode PNG directly inside a Node worker thread without launching a browser.",
    "Layout, document, CAD, and 3D formats (such as OFD, PDF, DjVu, DXF/DWG, STEP, IFC, and glTF) render offline via an already-installed local Chromium-based browser (Chrome, Edge, Brave, or Chromium) over Node 24 native WebSocket CDP. Set ANYFILE_BROWSER_PATH to override browser discovery, or ANYFILE_BROWSER_ARGS (for example --no-sandbox) to pass extra launch flags.",
  ],
  cacheTitle: "Shared runtime assets & offline pre-warming",
  cacheBody:
    "Heavy WASM decoders are fetched on demand from https://assets.anyfile.top/vendor/ into ~/.cache/anyfile/vendor/ (override with ANYFILE_CACHE_DIR) and verified against a bundled SHA-256 manifest before use. In air-gapped or offline environments, pre-warm assets ahead of time:",
  cacheCode: `node viewer/agent/dist/cli.mjs cache add all
node viewer/agent/dist/cli.mjs cache list`,
  securityTitle: "Security and privacy boundaries",
  securityBody: [
    "Strict read-only access: files are opened read-only, paths are canonicalized with realpath against the allowed directory list, and SQL engines enforce read-only mode without external file or network access.",
    "Isolated execution: extraction runs inside worker_threads with memory limits and wall-clock timeouts; headless Chromium connects only to a loopback 127.0.0.1 server with one-time tokens and cannot reach the public internet.",
    "No file uploads: user file contents never leave the machine. Asset downloads only request versioned public WASM runtimes and never include user filenames or content.",
  ],
};

const chinese: AgentPageContent = {
  title: "AI Agent 接入（CLI 与 MCP）",
  description:
    "让 Coding Agent 与 MCP 客户端在本地只读识别、提取、查询并渲染冷门与专有二进制文件，无需上传文件。",
  intro:
    "@anyfile/agent 将 Anyfile 的本地多格式引擎开放给终端 Coding Agent 和桌面/IDE MCP 客户端。对外不按格式拆分工具，而是收敛为四个统一的只读操作，与 Web 查看器共享同一套插件。",
  ctaViewer: "打开 Web 查看器",
  ctaGitHub: "查看 GitHub 仓库",
  toolsTitle: "四个统一工具",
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
      mcp: "query_file",
      cli: "anyfile query <path> --sql <sql> [--max-bytes n]",
      summary: "对支持 SQL 引擎的数据库文件（如 SQLite、DuckDB）执行只读 SQL 查询。",
    },
    {
      mcp: "render_file",
      cli: "anyfile render <path> [--target id] [--max-dim px] --out preview.png",
      summary: "为图像、文档、CAD 或 3D 模型生成有界 PNG 预览（默认最大边 1600 px，上限 4096 px）。",
    },
  ],
  cliTitle: "CLI 快速上手（适用于 Coding Agent）",
  cliDescription:
    "在 Node.js 24.x 与 pnpm 环境下本地构建 @anyfile/agent；使用时先执行 inspect，再直接复制返回的 target ID 调用后续命令。",
  cliCode: `pnpm --filter @anyfile/agent build

node viewer/agent/dist/cli.mjs inspect ./archive.pst
node viewer/agent/dist/cli.mjs read ./archive.pst --target <target-id>
node viewer/agent/dist/cli.mjs query ./data.duckdb --sql "SELECT * FROM items LIMIT 20"
node viewer/agent/dist/cli.mjs render ./drawing.ofd --out preview.png`,
  mcpTitle: "MCP stdio 服务（适用于桌面端与 IDE 客户端）",
  mcpDescription:
    "启动内置的 stdio MCP 服务，并通过 --allow-dir 显式授予只读目录白名单；未指定时仅允许访问启动时的当前工作目录。",
  mcpCode: `{
  "mcpServers": {
    "anyfile": {
      "command": "node",
      "args": [
        "/abs/path/to/anyfile-viewer/viewer/agent/dist/cli.mjs",
        "mcp",
        "--allow-dir",
        "/abs/path/to/your/workspace"
      ]
    }
  }
}`,
  skillTitle: "内置 SKILL.md",
  skillBody:
    "包内附带 viewer/agent/SKILL.md，指导终端 Coding Agent 遇到陌生或专有二进制文件时先 inspect、准确传递不透明 target 与 cursor、按需使用 --out 避免刷屏，以及按标准错误码处理失败。",
  renderingTitle: "双路径视觉出图",
  renderingBody: [
    "具备 Node 纯像素解码器的格式（如 PSD、EXR/HDR、DICOM、HEIC、JPEG XL、相机 RAW）直接在 Node worker 线程内解码并编码为 PNG，不启动浏览器。",
    "复杂版式文档、CAD 与 3D 格式（如 OFD、PDF、DjVu、DXF/DWG、STEP、IFC、glTF）通过本机已安装的 Chromium 内核浏览器（Chrome / Edge / Brave / Chromium）配合 Node 24 原生 WebSocket CDP 离线渲染。可通过 ANYFILE_BROWSER_PATH 指定浏览器路径，或通过 ANYFILE_BROWSER_ARGS（如 --no-sandbox）追加启动参数。",
  ],
  cacheTitle: "共享运行时资产与离线预热",
  cacheBody:
    "大型 WASM 解码器按需从 https://assets.anyfile.top/vendor/ 下载至 ~/.cache/anyfile/vendor/（可用 ANYFILE_CACHE_DIR 覆盖），并经内置 SHA-256 清单校验后使用。离线或内网环境可提前预热缓存：",
  cacheCode: `node viewer/agent/dist/cli.mjs cache add all
node viewer/agent/dist/cli.mjs cache list`,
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
