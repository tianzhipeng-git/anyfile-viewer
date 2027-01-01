import { mkdir, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { AgentError } from "@anyfile/viewer-protocol";
import { AgentService, expandRenderTargets } from "./agent-core";
import { toAgentFileError } from "./budget";
import { addVendorCache, clearVendorCache, listVendorCache } from "./cache";
import { collectDoctorReport, collectFormatListing } from "./cli-introspect";
import { runMcpServer } from "./mcp";
import { formatSearchMarkdown } from "./search";
import { AGENT_VERSION } from "./version";

const BOOLEAN_FLAGS = new Set(["help", "json", "case-sensitive"]);

export function parseFlags(args: readonly string[]): {
  readonly positionals: string[];
  readonly flags: Map<string, string[]>;
} {
  const positionals: string[] = [];
  const flags = new Map<string, string[]>();
  let endOfOptions = false;
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (!endOfOptions && token === "--") {
      endOfOptions = true;
      continue;
    }
    if (!endOfOptions && token.startsWith("--")) {
      const eq = token.indexOf("=");
      let key: string;
      let value: string;
      if (eq !== -1) {
        key = token.slice(2, eq);
        value = token.slice(eq + 1);
      } else {
        key = token.slice(2);
        if (BOOLEAN_FLAGS.has(key)) {
          value = "true";
        } else {
          const next = args[i + 1];
          if (next === undefined) {
            throw new AgentError("invalid-argument", `Missing value for option: --${key}`);
          }
          value = next;
          i += 1;
        }
      }
      if (!key) {
        throw new AgentError("invalid-argument", "Invalid empty option name.");
      }
      const list = flags.get(key) ?? [];
      list.push(value);
      flags.set(key, list);
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

function getFlag(flags: Map<string, string[]>, key: string): string | undefined {
  const values = flags.get(key);
  return values?.[values.length - 1];
}

function parsePositiveIntFlag(raw: string | undefined, flagName: string): number | undefined {
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new AgentError("invalid-argument", `Invalid --${flagName} value: ${raw}`);
  }
  return parsed;
}

export function buildBatchOutputFileName(index: number, total: number, target: string): string {
  const padWidth = Math.max(2, String(total).length);
  const prefix = String(index + 1).padStart(padWidth, "0");
  const safe = target
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .slice(0, 60);
  return `${prefix}-${safe || "target"}.png`;
}

function printUsage(): void {
  process.stdout.write(
    [
      "Usage: anyfile <command> [options]",
      "",
      "Commands:",
      "  inspect <path...> [--entry <id>...]                     Identify format, capabilities, render engines, and targets (pass several paths to batch)",
      "  read <path> [--entry <id>...] [--target t] [--cursor c] [--filter kw] [--max-bytes n] [--out file]",
      "  search <path> --query <kw> [--entry <id>...] [--target t...] [--case-sensitive] [--max-matches n] [--max-per-target n] [--max-bytes n] [--json] [--out file]",
      "  query <path> --sql <sql> [--entry <id>...] [--target t] [--cursor c] [--max-bytes n] [--out file]",
      "  render <path> [--entry <id>...] [--target t...] [--max-dim px] [--out file | --out-dir dir] Render bounded PNG image(s)",
      "  cache <list|add <pluginIds...|all>|clear>             Manage local /vendor/ runtime asset cache",
      "  formats [--json]                                      List supported plugins and their extensions",
      "  doctor [--json]                                       Diagnose Node, browser, and runtime asset cache",
      "  mcp [--allow-dir <dir>...]                            Start MCP stdio server",
      "  --version                                             Print version",
      "",
      "  read/query add --json to print one JSON object (content, pluginId, truncated, nextCursor) to stdout.",
      "  render repeats --target with --out-dir <dir> to render multiple pages/views in one browser session; a contiguous run may be written as --target page:1-5.",
      "",
    ].join("\n"),
  );
}

/**
 * Emits a read/query result. With `--json` (and no `--out`) prints one JSON object so callers can
 * parse content and `nextCursor` from stdout alone; `--out` always writes content to the file.
 */
async function emitContentResult(
  result: { content: string; pluginId: string; contentType: string; truncated: boolean; nextCursor?: string },
  outPath: string | undefined,
  json: boolean,
): Promise<void> {
  if (outPath) {
    await writeFile(resolve(outPath), result.content, "utf8");
    const summary = {
      out: resolve(outPath),
      pluginId: result.pluginId,
      contentType: result.contentType,
      bytesWritten: Buffer.byteLength(result.content, "utf8"),
      truncated: result.truncated,
      ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
    };
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }
  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  process.stdout.write(result.content.endsWith("\n") ? result.content : `${result.content}\n`);
  if (result.nextCursor) {
    process.stderr.write(`nextCursor: ${result.nextCursor}\n`);
  }
}

export async function runCli(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h") {
    printUsage();
    return 0;
  }
  if (command === "--version" || command === "-v") {
    process.stdout.write(`${AGENT_VERSION}\n`);
    return 0;
  }

  let positionals: string[];
  let flags: Map<string, string[]>;
  try {
    ({ positionals, flags } = parseFlags(rest));
  } catch (error) {
    process.stderr.write(`${JSON.stringify(toAgentFileError(error))}\n`);
    return 1;
  }

  if (command === "mcp") {
    // With explicit --allow-dir roots, do not implicitly include cwd: MCP clients
    // often launch from "/" or the home directory, which would defeat the whitelist.
    const allowDirs = flags.get("allow-dir");
    const allowedRoots = allowDirs && allowDirs.length > 0 ? allowDirs : [process.cwd()];
    return await runMcpServer({ allowedRoots });
  }

  if (command === "cache") {
    const sub = positionals[0] ?? "list";
    try {
      if (sub === "list") {
        const info = await listVendorCache();
        process.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
        return 0;
      }
      if (sub === "add") {
        const info = await addVendorCache(positionals.slice(1));
        process.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
        return 0;
      }
      if (sub === "clear") {
        const info = await clearVendorCache();
        process.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
        return 0;
      }
      throw new AgentError("invalid-argument", `Unsupported cache subcommand: ${sub}`);
    } catch (error) {
      process.stderr.write(`${JSON.stringify(toAgentFileError(error))}\n`);
      return 1;
    }
  }

  if (command === "formats") {
    const listing = collectFormatListing();
    if (flags.has("json")) {
      process.stdout.write(`${JSON.stringify(listing, null, 2)}\n`);
    } else {
      const formatCaps = (item: (typeof listing)[number]) => {
        const tags: string[] = [];
        if (item.extract) tags.push("extract");
        if (item.sql) tags.push("sql");
        if (item.openEntry) tags.push("entries");
        if (item.renderEngines.length > 0) tags.push(`render:${item.renderEngines.join("+")}`);
        return tags.length > 0 ? tags.join(",") : "-";
      };
      const formatExts = (exts: readonly string[]) =>
        exts.map((ext) => (ext.startsWith(".") || ext === "*" ? ext : `.${ext}`)).join(" ");
      process.stdout.write(`${listing.map((item) => `${item.id}\t${formatCaps(item)}\t${formatExts(item.extensions)}`).join("\n")}\n`);
    }
    return 0;
  }

  if (command === "doctor") {
    const report = await collectDoctorReport();
    if (flags.has("json")) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(
        [
          `anyfile-cli ${report.version}`,
          `node          ${report.node} (${report.platform} ${report.arch})`,
          `browser       ${report.browser ?? `not found: ${report.browserError ?? "unknown"}`}`,
          `vendor cache  ${report.vendorCacheRoot} (${report.vendorCacheEntries} files, ${report.vendorCacheBytes} bytes)`,
          `plugins       ${report.pluginCount}`,
          "",
        ].join("\n"),
      );
    }
    return 0;
  }

  const isInspectBatch = command === "inspect" && positionals.length > 1;
  if (!isInspectBatch && positionals.length > 1) {
    process.stderr.write(`${JSON.stringify(toAgentFileError(new AgentError("invalid-argument", `Unexpected extra argument: ${positionals[1]}`)))}\n`);
    return 1;
  }

  const targetPath = positionals[0];
  if (!targetPath) {
    process.stderr.write(`${JSON.stringify(toAgentFileError(new AgentError("invalid-argument", "Missing file path argument.")))}\n`);
    return 1;
  }

  const targetPaths = isInspectBatch ? positionals : [targetPath];
  const allowedRoots = await Promise.all(targetPaths.map(async (path) => {
    const resolvedTarget = resolve(path);
    try {
      return dirname(await realpath(resolvedTarget));
    } catch {
      // Let resolveAllowedFile report access-denied for non-existent paths.
      return dirname(resolvedTarget);
    }
  }));
  const service = new AgentService({
    allowedRoots: [...new Set(allowedRoots)],
    persistent: false,
  });

  let receivedSignal: NodeJS.Signals | null = null;
  let disposePromise: Promise<void> | null = null;
  const disposeOnce = () => {
    disposePromise ??= service.dispose().catch(() => undefined);
    return disposePromise;
  };
  const onSignal = (signal: NodeJS.Signals) => {
    if (receivedSignal) return;
    receivedSignal = signal;
    void disposeOnce();
  };
  const onSigint = () => onSignal("SIGINT");
  const onSigterm = () => onSignal("SIGTERM");
  process.once("SIGINT", onSigint);
  process.once("SIGTERM", onSigterm);

  try {
    const entries = flags.get("entry");
    if (command === "inspect") {
      if (isInspectBatch) {
        if (entries) {
          throw new AgentError("invalid-argument", "--entry cannot be combined with multiple paths.");
        }
        const results: Array<{ path: string; result?: unknown; error?: unknown }> = [];
        for (const path of targetPaths) {
          try {
            results.push({ path, result: await service.inspectFile(path) });
          } catch (error) {
            results.push({ path, error: toAgentFileError(error) });
          }
        }
        process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
        return 0;
      }
      const result = await service.inspectFile(targetPath, { entries });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return 0;
    }

    if (command === "read") {
      const maxBytes = parsePositiveIntFlag(getFlag(flags, "max-bytes"), "max-bytes");
      const result = await service.readFile(targetPath, {
        entries,
        target: getFlag(flags, "target"),
        cursor: getFlag(flags, "cursor"),
        filter: getFlag(flags, "filter"),
        maxBytes,
      });
      await emitContentResult(result, getFlag(flags, "out"), flags.has("json"));
      return 0;
    }

    if (command === "search") {
      const query = getFlag(flags, "query");
      if (!query || !query.trim()) {
        throw new AgentError("invalid-argument", "Missing required --query option.");
      }
      const maxMatches = parsePositiveIntFlag(getFlag(flags, "max-matches"), "max-matches");
      const maxMatchesPerTarget = parsePositiveIntFlag(getFlag(flags, "max-per-target"), "max-per-target");
      const maxBytes = parsePositiveIntFlag(getFlag(flags, "max-bytes"), "max-bytes");
      const result = await service.searchFile(targetPath, {
        entries,
        query,
        targets: flags.get("target"),
        caseSensitive: flags.has("case-sensitive"),
        maxMatches,
        maxMatchesPerTarget,
        maxBytes,
      });
      const outPath = getFlag(flags, "out");
      const json = flags.has("json");
      if (outPath) {
        const body = json ? `${JSON.stringify(result, null, 2)}\n` : `${formatSearchMarkdown(result)}\n`;
        await writeFile(resolve(outPath), body, "utf8");
        const summary = {
          out: resolve(outPath),
          pluginId: result.pluginId,
          query: result.query,
          totalMatches: result.totalMatches,
          targetsScanned: result.targetsScanned,
          targetsTotal: result.targetsTotal,
          truncated: result.truncated,
          bytesWritten: Buffer.byteLength(body, "utf8"),
        };
        process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
      } else if (json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      } else {
        process.stdout.write(`${formatSearchMarkdown(result)}\n`);
      }
      return 0;
    }

    if (command === "query") {
      const sql = getFlag(flags, "sql");
      if (!sql) {
        throw new AgentError("invalid-argument", "Missing required --sql option.");
      }
      const maxBytes = parsePositiveIntFlag(getFlag(flags, "max-bytes"), "max-bytes");
      const result = await service.queryFile(targetPath, {
        entries,
        sql,
        target: getFlag(flags, "target"),
        cursor: getFlag(flags, "cursor"),
        maxBytes,
      });
      await emitContentResult(result, getFlag(flags, "out"), flags.has("json"));
      return 0;
    }

    if (command === "render") {
      const maxDimension = parsePositiveIntFlag(getFlag(flags, "max-dim"), "max-dim");
      const targets = expandRenderTargets(flags.get("target") ?? []);
      const outPath = getFlag(flags, "out");
      const outDir = getFlag(flags, "out-dir");

      if (outPath && outDir) {
        throw new AgentError("invalid-argument", "Pass either --out or --out-dir, not both.");
      }
      if (targets.length > 1 && !outDir) {
        throw new AgentError("invalid-argument", "Rendering multiple --target values requires --out-dir <dir>.");
      }

      if (outDir) {
        if (targets.length === 0) {
          throw new AgentError("invalid-argument", "--out-dir requires at least one --target.");
        }
        const batch = await service.renderFileBatch(targetPath, {
          entries,
          targets,
          maxDimension,
        });
        const resolvedOutDir = resolve(outDir);
        await mkdir(resolvedOutDir, { recursive: true });
        const results: Array<Record<string, unknown>> = [];
        for (let i = 0; i < batch.items.length; i += 1) {
          const item = batch.items[i];
          if (item.result) {
            const fileOut = join(resolvedOutDir, buildBatchOutputFileName(i, batch.items.length, item.target));
            await writeFile(fileOut, item.result.png);
            results.push({
              target: item.target,
              out: fileOut,
              width: item.result.width,
              height: item.result.height,
              bytesWritten: item.result.png.byteLength,
              ...(item.result.targetIgnored ? { targetIgnored: true } : {}),
            });
          } else {
            results.push({
              target: item.target,
              error: item.error,
            });
          }
        }
        process.stdout.write(
          `${JSON.stringify({ pluginId: batch.pluginId, engine: batch.engine, outDir: resolvedOutDir, results }, null, 2)}\n`,
        );
        return 0;
      }

      const result = await service.renderFile(targetPath, {
        entries,
        target: targets[0],
        maxDimension,
      });
      if (outPath) {
        await writeFile(resolve(outPath), result.png);
        const summary = {
          out: resolve(outPath),
          pluginId: result.pluginId,
          engine: result.engine,
          width: result.width,
          height: result.height,
          bytesWritten: result.png.byteLength,
          ...(result.targetIgnored ? { targetIgnored: true } : {}),
        };
        process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
      } else {
        process.stdout.write(result.png);
        if (result.targetIgnored) {
          process.stderr.write("Note: target selection is not supported by this plugin; rendered default view.\n");
        }
      }
      return 0;
    }

    throw new AgentError("invalid-argument", `Unknown command: ${command}`);
  } catch (error) {
    if (receivedSignal) {
      return receivedSignal === "SIGINT" ? 130 : 143;
    }
    process.stderr.write(`${JSON.stringify(toAgentFileError(error))}\n`);
    return 1;
  } finally {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
    await disposeOnce();
  }
}
