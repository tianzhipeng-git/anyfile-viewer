import {
  AgentError,
  abortError,
  mapExtractorError,
  markdownDocumentHeader,
  readFilteredLines,
  readFilteredTable,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import type { MinidumpReport } from "./model";
import { parseMinidump } from "./minidump";

const PLUGIN_ID = "minidump";

function mapError(error: unknown): never {
  return mapExtractorError(error, PLUGIN_ID, {
    preserveErrorMessage: true,
    fallbackMessage: "Failed to parse crash dump.",
  });
}

async function loadReport(context: ExtractContext): Promise<MinidumpReport> {
  if (context.signal.aborted) throw abortError();
  try {
    return await parseMinidump(context.file, context.signal);
  } catch (error) {
    mapError(error);
  }
}

function overviewTitle(report: MinidumpReport): string {
  const { system } = report;
  if (!system) return "Minidump";
  return `Minidump: ${system.platform} ${system.osVersion} (build ${system.build}), ${system.architecture}`;
}

function exceptionFields(report: MinidumpReport): Record<string, string> {
  const { exception } = report;
  if (!exception) return {};
  const fields: Record<string, string> = {
    "Faulting Thread": String(exception.threadId),
    "Exception Code": `${exception.code} ${exception.codeName}`.trim(),
    "Exception Flags": exception.flags,
    "Exception Address": exception.address,
  };
  exception.parameters.forEach((value, index) => {
    fields[`Parameter ${index}`] = value;
  });
  return fields;
}

function overviewLines(report: MinidumpReport): string[] {
  const { system, process, exception } = report;
  const fields: Record<string, string> = {
    "File Size": `${report.fileSize} bytes`,
    "Dump Version": report.version,
    "Dump Time": report.timestamp || "-",
    Architecture: system?.architecture ?? "-",
    "Operating System": system ? `${system.platform} ${system.osVersion} (build ${system.build})` : "-",
    Processors: system ? String(system.processors) : "-",
    "Process ID": process ? String(process.pid) : "-",
    Exception: exception ? `${exception.code} ${exception.codeName} at ${exception.address}`.trim() : "none",
    Threads: String(report.threadCount),
    Modules: String(report.moduleCount),
    "Captured Memory Ranges": String(report.memoryRangeCount),
  };
  if (report.memoryMap) {
    fields["Virtual Memory"] = `${report.memoryMap.regions} regions, ${report.memoryMap.committedBytes} committed bytes`;
  }
  const lines = markdownDocumentHeader(overviewTitle(report), fields).split("\n");
  lines.push("", "## Exception", "", ...Object.entries(exceptionFields(report)).map(([key, value]) => `- **${key}**: ${value}`));
  if (report.notices.length > 0) {
    lines.push("", "## Notices", "", ...report.notices.map((notice) => `- ${notice}`));
  }
  return lines;
}

function readTarget(report: MinidumpReport, target: string, params: ReadParams): ReadResult {
  switch (target) {
    case "streams":
      return readFilteredTable(
        ["Stream", "Type", "Size", "Offset"],
        report.streams.filter((stream) => stream.type !== 0)
          .map((stream) => [stream.name, String(stream.type), String(stream.size), `0x${stream.rva.toString(16)}`] as const),
        params,
        PLUGIN_ID,
      );
    case "threads":
      if (report.threads.length === 0) break;
      return readFilteredTable(
        ["Thread ID", "Name", "Priority", "Suspends", "TEB", "Stack Start", "Stack Size"],
        report.threads.map((thread) => [
          String(thread.id), thread.name, String(thread.priority), String(thread.suspendCount),
          thread.teb, thread.stackStart, String(thread.stackSize),
        ] as const),
        params,
        PLUGIN_ID,
      );
    case "modules":
      if (report.modules.length === 0) break;
      return readFilteredTable(
        ["Base", "Size", "Name", "Version", "Timestamp"],
        report.modules.map((module) => [
          module.base, String(module.size), module.name, module.version, module.timestamp,
        ] as const),
        params,
        PLUGIN_ID,
      );
    case "memory":
      if (report.memoryRanges.length === 0) break;
      return readFilteredTable(
        ["Start", "Size", "Data Offset"],
        report.memoryRanges.map((range) => [range.start, String(range.size), range.dataOffset] as const),
        params,
        PLUGIN_ID,
      );
    case "exception": {
      if (!report.exception) break;
      const lines = markdownDocumentHeader("Exception", exceptionFields(report)).split("\n");
      return readFilteredLines(lines, params, PLUGIN_ID);
    }
  }
  throw new AgentError("target-not-found", `Crash dump target not found: "${params.target}".`, { pluginId: PLUGIN_ID });
}

const minidumpExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const report = await loadReport(context);
    const targets: TargetEntry[] = [{ id: "overview", title: "Crash Dump Overview", kind: "summary" }];
    if (report.exception) targets.push({ id: "exception", title: "Exception", kind: "detail" });
    if (report.threads.length > 0) targets.push({ id: "threads", title: "Threads", kind: "table", size: report.threadCount });
    if (report.modules.length > 0) targets.push({ id: "modules", title: "Modules", kind: "table", size: report.moduleCount });
    if (report.memoryRanges.length > 0) targets.push({ id: "memory", title: "Captured Memory Ranges", kind: "table", size: report.memoryRangeCount });
    targets.push({ id: "streams", title: "Stream Directory", kind: "table", size: report.streams.length });

    const { system, process, exception } = report;
    const metadata: Record<string, string | number | string[]> = {
      format: "Minidump",
      fileSize: report.fileSize,
      dumpVersion: report.version,
      dumpTime: report.timestamp,
      architecture: system?.architecture ?? "",
      os: system ? `${system.platform} ${system.osVersion} (build ${system.build})` : "",
      processId: process?.pid ?? 0,
      exceptionCode: exception?.code ?? "",
      exceptionName: exception?.codeName ?? "",
      exceptionAddress: exception?.address ?? "",
      threadCount: report.threadCount,
      moduleCount: report.moduleCount,
      memoryRangeCount: report.memoryRangeCount,
      streamCount: report.streams.filter((stream) => stream.type !== 0).length,
    };
    if (report.notices.length > 0) metadata.notices = [...report.notices];
    return { metadata, targets };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const report = await loadReport(context);
    const target = params.target ?? "overview";
    if (target === "overview") return readFilteredLines(overviewLines(report), params, PLUGIN_ID);
    return readTarget(report, target, params);
  },
};

export default minidumpExtractor;
