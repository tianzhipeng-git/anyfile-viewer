import { createInterface } from "node:readline";
import { AgentError } from "@anyfile/viewer-protocol";
import { AgentService } from "./agent-core";
import { toAgentFileError } from "./budget";
import { AGENT_VERSION } from "./version";

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const SERVER_INSTRUCTIONS =
  "Read-only access to local files that plain text tools cannot read (binary, proprietary, archive, database, CAD, 3D, image formats). " +
  "If you do not know the file paths (e.g. a directory of mixed or extension-less files), call list_directory to enumerate entries, then pass the file paths to inspect_file (which accepts a `paths` array to inspect several files at once). " +
  "Always call inspect_file first; it returns capabilities and target ids. Pass target ids and nextCursor values back exactly as returned. " +
  "Use read_file for structured text, search_file to find keywords across all targets (pages, sheets, folders, tables) in one call, query_file for read-only SQL when capabilities include \"query\", and render_file for a PNG preview of visual formats. " +
  "For files embedded inside archives (ZIP/TAR/TGZ/JMOD), Outlook PST email attachments, or Office documents (DOCX/PPTX embedded objects and media), pass `entry` (or `entries` for nested containers) directly to inspect_file/read_file/search_file/query_file/render_file without extracting to disk.";

const READ_ONLY_ANNOTATIONS = { readOnlyHint: true, openWorldHint: false } as const;

const ENTRY_PROPERTIES = {
  entry: {
    type: "string",
    description:
      "Optional embedded entry id inside an archive or Office document (e.g. \"docs/report.pdf\", \"entry:word/media/image1.png\") or Outlook PST email attachment (\"attachment:<msgHex>:<attHex>\") to open directly without extracting.",
  },
  entries: {
    type: "array",
    items: { type: "string" },
    description:
      "Optional ordered chain of nested entry ids for multi-level containers (e.g. [\"inner.zip\", \"report.pdf\"]).",
  },
} as const;

interface JsonRpcRequest {
  readonly jsonrpc?: string;
  readonly id?: string | number | null;
  readonly method: string;
  readonly params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: "list_directory",
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "List the immediate entries (files and subdirectories, with sizes) of a directory inside an allowed root. Use this to discover files to inspect when paths are unknown, e.g. a directory of mixed or extension-less files. Large directories are paginated: pass `filter` to narrow by name, and pass the returned `nextCursor` back with `cursor` to page through results.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to the directory to list." },
        filter: { type: "string", description: "Optional case-insensitive substring to match against entry names." },
        limit: { type: "number", description: "Max entries per page (default 200, max 1000)." },
        cursor: { type: "string", description: "Opaque nextCursor from a previous list_directory call." },
      },
      required: ["path"],
    },
  },
  {
    name: "inspect_file",
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "Inspect one local file (via `path`, or an embedded archive member / email attachment via `entry`/`entries`) or several files at once (via `paths`) to identify each file's format, supported capabilities (read/query/render), render engines (`renderEngines`: `chromium` always, plus `node-pixel` for natively-rendered formats), metadata, and readable targets.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to the local file." },
        paths: {
          type: "array",
          items: { type: "string" },
          description: "Multiple file paths to inspect in one call. Use instead of `path` (mutually exclusive with `entry`/`entries`).",
        },
        ...ENTRY_PROPERTIES,
      },
    },
  },
  {
    name: "read_file",
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "Read structured text, Markdown, or JSON from a local file (or an embedded archive member / email attachment via `entry`/`entries`) with optional cursor pagination, keyword filter, and byte budget.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to the local file." },
        ...ENTRY_PROPERTIES,
        target: { type: "string", description: "Target id copied from inspect_file targets." },
        cursor: { type: "string", description: "Opaque nextCursor from a previous read_file call." },
        filter: { type: "string", description: "Optional keyword filter." },
        maxBytes: { type: "number", description: "Max UTF-8 bytes to return (default 49152, max 262144)." },
      },
      required: ["path"],
    },
  },
  {
    name: "search_file",
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "Search for a keyword across all readable targets (e.g. PDF pages, Excel sheets, PST folders, database tables) of a local file (or an embedded archive member / email attachment via `entry`/`entries`) in a single call. Returns matching target ids and bounded snippets so you can jump directly to relevant targets with read_file or render_file.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to the local file." },
        ...ENTRY_PROPERTIES,
        query: { type: "string", description: "Non-empty keyword substring to search for." },
        targets: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional subset of target ids from inspect_file to restrict the search to. Omit to scan all readable targets.",
        },
        caseSensitive: { type: "boolean", description: "Match case sensitively (default false)." },
        maxMatches: {
          type: "number",
          description: "Max total matching snippets to return across all targets (default 50, max 500).",
        },
        maxMatchesPerTarget: {
          type: "number",
          description: "Max matching snippets per target before moving on to the next target (default 10, max 100).",
        },
        maxBytes: { type: "number", description: "Max UTF-8 bytes for the serialized result (default 49152, max 262144)." },
      },
      required: ["path", "query"],
    },
  },
  {
    name: "query_file",
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "Run a read-only SQL query against a supported database or spreadsheet file (SQLite, DuckDB/Parquet/Arrow, Excel/CSV/TSV, including files embedded inside an archive or email attachment via `entry`/`entries`).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to the local database or spreadsheet file." },
        ...ENTRY_PROPERTIES,
        sql: { type: "string", description: "Read-only SQL SELECT/WITH/PRAGMA query." },
        target: { type: "string", description: "Optional target database/schema or worksheet id (e.g. \"sheet:Sales\")." },
        cursor: { type: "string", description: "Opaque nextCursor from a previous query_file call." },
        maxBytes: { type: "number", description: "Max UTF-8 bytes to return (default 49152, max 262144)." },
      },
      required: ["path", "sql"],
    },
  },
  {
    name: "render_file",
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "Render a local file (or an embedded archive member / email attachment via `entry`/`entries`) to one or more bounded PNG images. Pass `targets` to render multiple pages or views in a single call while reusing one browser session.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to the local file." },
        ...ENTRY_PROPERTIES,
        target: { type: "string", description: "Optional target id (e.g. page or view) from inspect_file." },
        targets: {
          type: "array",
          items: { type: "string" },
          description:
            "Multiple target ids to render in one call, reusing a single browser and document load. A contiguous run may be written as a range (e.g. \"page:1-5\"). Mutually exclusive with `target`.",
        },
        maxDimension: { type: "number", description: "Max width or height in pixels (default 1600, max 4096)." },
      },
      required: ["path"],
    },
  },
] as const;

function parseMcpEntries(args: Record<string, unknown>): readonly string[] | undefined {
  if (args.entries !== undefined) {
    if (!Array.isArray(args.entries) || args.entries.some((item) => typeof item !== "string")) {
      throw new AgentError("invalid-argument", "Parameter `entries` must be an array of strings.");
    }
    return args.entries.length > 0 ? args.entries : undefined;
  }
  if (typeof args.entry === "string" && args.entry.length > 0) {
    return [args.entry];
  }
  return undefined;
}

export interface McpServerOptions {
  readonly allowedRoots: readonly string[];
  readonly input?: NodeJS.ReadableStream;
  readonly output?: NodeJS.WritableStream;
}

export async function runMcpServer(options: McpServerOptions): Promise<number> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const service = new AgentService({
    allowedRoots: options.allowedRoots,
    persistent: true,
  });

  const send = (payload: Record<string, unknown>) => {
    output.write(`${JSON.stringify({ jsonrpc: "2.0", ...payload })}\n`);
  };

  async function handleToolCall(name: string, args: Record<string, unknown>) {
    try {
      if (name === "list_directory") {
        const path = typeof args.path === "string" ? args.path : "";
        if (!path) {
          throw new AgentError("invalid-argument", "Missing required parameter: path.");
        }
        const result = await service.listDirectory(path, {
          filter: typeof args.filter === "string" ? args.filter : undefined,
          limit: typeof args.limit === "number" ? args.limit : undefined,
          cursor: typeof args.cursor === "string" ? args.cursor : undefined,
        });
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      }

      const path = typeof args.path === "string" ? args.path : "";
      const paths = args.paths;

      if (name === "inspect_file") {
        if (paths !== undefined) {
          if (!Array.isArray(paths) || paths.length === 0 || paths.some((item) => typeof item !== "string" || !item)) {
            throw new AgentError("invalid-argument", "Parameter `paths` must be a non-empty array of strings.");
          }
          if (path) {
            throw new AgentError("invalid-argument", "Pass either `path` or `paths`, not both.");
          }
          if (args.entry !== undefined || args.entries !== undefined) {
            throw new AgentError("invalid-argument", "`entry`/`entries` cannot be combined with `paths`.");
          }
          const results: Array<{ path: string; result?: unknown; error?: unknown }> = [];
          for (const itemPath of paths as string[]) {
            try {
              results.push({ path: itemPath, result: await service.inspectFile(itemPath) });
            } catch (error) {
              results.push({ path: itemPath, error: toAgentFileError(error) });
            }
          }
          return {
            content: [{ type: "text", text: JSON.stringify(results, null, 2) }],
          };
        }
        if (!path) {
          throw new AgentError("invalid-argument", "Missing required parameter: path (or paths).");
        }
        const result = await service.inspectFile(path, { entries: parseMcpEntries(args) });
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      }

      if (!path) {
        throw new AgentError("invalid-argument", "Missing required parameter: path.");
      }
      const entries = parseMcpEntries(args);

      if (name === "read_file") {
        const result = await service.readFile(path, {
          entries,
          target: typeof args.target === "string" ? args.target : undefined,
          cursor: typeof args.cursor === "string" ? args.cursor : undefined,
          filter: typeof args.filter === "string" ? args.filter : undefined,
          maxBytes: typeof args.maxBytes === "number" ? args.maxBytes : undefined,
        });
        const meta = {
          pluginId: result.pluginId,
          contentType: result.contentType,
          truncated: result.truncated,
          ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
          ...(result.filterApplied !== undefined ? { filterApplied: result.filterApplied } : {}),
        };
        return {
          content: [
            { type: "text", text: `${result.content}\n\n---\n${JSON.stringify(meta)}` },
          ],
        };
      }

      if (name === "search_file") {
        const query = typeof args.query === "string" ? args.query : "";
        if (!query.trim()) {
          throw new AgentError("invalid-argument", "Missing required parameter: query.");
        }
        if (args.targets !== undefined) {
          if (
            !Array.isArray(args.targets) ||
            args.targets.length === 0 ||
            args.targets.some((item) => typeof item !== "string" || !item.trim())
          ) {
            throw new AgentError("invalid-argument", "Parameter `targets` must be a non-empty array of strings.");
          }
        }
        const result = await service.searchFile(path, {
          entries,
          query,
          targets: args.targets as string[] | undefined,
          caseSensitive: typeof args.caseSensitive === "boolean" ? args.caseSensitive : undefined,
          maxMatches: typeof args.maxMatches === "number" ? args.maxMatches : undefined,
          maxMatchesPerTarget: typeof args.maxMatchesPerTarget === "number" ? args.maxMatchesPerTarget : undefined,
          maxBytes: typeof args.maxBytes === "number" ? args.maxBytes : undefined,
        });
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      }

      if (name === "query_file") {
        const sql = typeof args.sql === "string" ? args.sql : "";
        if (!sql.trim()) {
          throw new AgentError("invalid-argument", "Missing required parameter: sql.");
        }
        const result = await service.queryFile(path, {
          entries,
          sql,
          target: typeof args.target === "string" ? args.target : undefined,
          cursor: typeof args.cursor === "string" ? args.cursor : undefined,
          maxBytes: typeof args.maxBytes === "number" ? args.maxBytes : undefined,
        });
        const meta = {
          pluginId: result.pluginId,
          contentType: result.contentType,
          truncated: result.truncated,
          ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
        };
        return {
          content: [
            { type: "text", text: `${result.content}\n\n---\n${JSON.stringify(meta)}` },
          ],
        };
      }

      if (name === "render_file") {
        const maxDimension = typeof args.maxDimension === "number" ? args.maxDimension : undefined;
        if (args.targets !== undefined) {
          if (args.target !== undefined) {
            throw new AgentError("invalid-argument", "Pass either `target` or `targets`, not both.");
          }
          if (
            !Array.isArray(args.targets) ||
            args.targets.length === 0 ||
            args.targets.some((item) => typeof item !== "string" || !item)
          ) {
            throw new AgentError("invalid-argument", "Parameter `targets` must be a non-empty array of strings.");
          }
          const batch = await service.renderFileBatch(path, {
            entries,
            targets: args.targets as string[],
            maxDimension,
          });
          const content: Array<
            { readonly type: "image"; readonly data: string; readonly mimeType: "image/png" } |
            { readonly type: "text"; readonly text: string }
          > = [];
          const results: Array<Record<string, unknown>> = [];
          let imageIndex = 0;
          for (const item of batch.items) {
            if (item.result) {
              content.push({
                type: "image",
                data: Buffer.from(item.result.png).toString("base64"),
                mimeType: "image/png",
              });
              results.push({
                target: item.target,
                imageIndex,
                width: item.result.width,
                height: item.result.height,
                ...(item.result.targetIgnored ? { targetIgnored: true } : {}),
              });
              imageIndex += 1;
            } else {
              results.push({
                target: item.target,
                error: item.error,
              });
            }
          }
          content.push({
            type: "text",
            text: JSON.stringify({ pluginId: batch.pluginId, engine: batch.engine, results }),
          });
          return { content };
        }

        const result = await service.renderFile(path, {
          entries,
          target: typeof args.target === "string" ? args.target : undefined,
          maxDimension,
        });
        const meta = {
          pluginId: result.pluginId,
          engine: result.engine,
          width: result.width,
          height: result.height,
          ...(result.targetIgnored ? { targetIgnored: true } : {}),
        };
        return {
          content: [
            { type: "image", data: Buffer.from(result.png).toString("base64"), mimeType: "image/png" },
            { type: "text", text: JSON.stringify(meta) },
          ],
        };
      }

      throw new AgentError("invalid-argument", `Unknown tool: ${name}`);
    } catch (error) {
      return {
        isError: true,
        content: [{ type: "text", text: JSON.stringify(toAgentFileError(error)) }],
      };
    }
  }

  const rl = createInterface({ input, crlfDelay: Infinity });
  let receivedSignal: NodeJS.Signals | null = null;
  let disposePromise: Promise<void> | null = null;
  const disposeOnce = () => {
    disposePromise ??= service.dispose().catch(() => undefined);
    return disposePromise;
  };
  const onSignal = (signal: NodeJS.Signals) => {
    if (receivedSignal) return;
    receivedSignal = signal;
    rl.close();
    void disposeOnce();
  };
  const onSigint = () => onSignal("SIGINT");
  const onSigterm = () => onSignal("SIGTERM");
  process.once("SIGINT", onSigint);
  process.once("SIGTERM", onSigterm);

  try {
    for await (const rawLine of rl) {
      if (receivedSignal) break;
      const line = rawLine.trim();
      if (!line) continue;

      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        send({ id: null, error: { code: -32700, message: "Parse error" } });
        continue;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        send({ id: null, error: { code: -32600, message: "Invalid Request" } });
        continue;
      }
      const req = parsed as JsonRpcRequest;

      // Notifications have no id and expect no response.
      if (req.id === undefined) continue;

      if (req.method === "initialize") {
        const requested = req.params?.protocolVersion;
        send({
          id: req.id,
          result: {
            protocolVersion:
              typeof requested === "string" && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
                ? requested
                : SUPPORTED_PROTOCOL_VERSIONS[0],
            capabilities: { tools: {} },
            serverInfo: { name: "anyfile", version: AGENT_VERSION },
            instructions: SERVER_INSTRUCTIONS,
          },
        });
      } else if (req.method === "ping") {
        send({ id: req.id, result: {} });
      } else if (req.method === "tools/list") {
        send({ id: req.id, result: { tools: MCP_TOOLS } });
      } else if (req.method === "tools/call") {
        const params = req.params ?? {};
        const name = typeof params.name === "string" ? params.name : "";
        const args =
          params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
            ? (params.arguments as Record<string, unknown>)
            : {};
        const result = await handleToolCall(name, args);
        if (receivedSignal) break;
        send({ id: req.id, result });
      } else {
        send({
          id: req.id,
          error: { code: -32601, message: `Method not found: ${req.method}` },
        });
      }
    }
    return receivedSignal === "SIGINT" ? 130 : receivedSignal === "SIGTERM" ? 143 : 0;
  } finally {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
    rl.close();
    await disposeOnce();
  }
}
