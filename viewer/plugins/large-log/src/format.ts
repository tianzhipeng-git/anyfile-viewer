export type StreamFileMode = "log" | "jsonl" | "csv" | "tsv" | "text";

export type LogLevel = "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "unknown";

export const ALL_LOG_LEVELS: readonly LogLevel[] = [
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "unknown",
];

export type LevelCounts = Record<LogLevel, number>;

export function createEmptyLevelCounts(): LevelCounts {
  return { fatal: 0, error: 0, warn: 0, info: 0, debug: 0, trace: 0, unknown: 0 };
}

export function detectFileMode(fileName: string, sampleText: string): StreamFileMode {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".jsonl") || lower.endsWith(".ndjson") || lower.endsWith(".ldjson")) {
    return "jsonl";
  }
  if (lower.endsWith(".csv")) return "csv";
  if (lower.endsWith(".tsv")) return "tsv";

  // Check if a .log / .txt / .out file is actually JSON Lines.
  const lines = sampleText.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(0, 8);
  if (lines.length > 0) {
    let jsonObjectCount = 0;
    for (const line of lines) {
      if (tryParseJsonObject(line) !== null) jsonObjectCount += 1;
    }
    if (jsonObjectCount >= Math.ceil(lines.length * 0.7)) {
      return "jsonl";
    }
  }

  if (lower.endsWith(".log") || lower.endsWith(".syslog") || lower.endsWith(".err") || lower.endsWith(".trace")) {
    return "log";
  }

  // If a .txt file has prominent log level tokens, treat it as log mode.
  if (lines.some((line) => detectLogLevelFromText(line) !== "unknown")) {
    return "log";
  }
  return "text";
}

export function tryParseJsonObject(line: string): Record<string, unknown> | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Not a valid JSON object line.
  }
  return null;
}

function normalizeLevelString(raw: string): LogLevel {
  const upper = raw.trim().toUpperCase();
  if (upper === "FATAL" || upper === "CRITICAL" || upper === "CRIT" || upper === "PANIC" || upper === "EMERG" || upper === "EMERGENCY" || upper === "ALERT") {
    return "fatal";
  }
  if (upper === "ERROR" || upper === "ERR" || upper === "SEVERE" || upper === "FAIL" || upper === "FAILED") {
    return "error";
  }
  if (upper === "WARN" || upper === "WARNING" || upper === "WRN") {
    return "warn";
  }
  if (upper === "INFO" || upper === "INF" || upper === "NOTICE") {
    return "info";
  }
  if (upper === "DEBUG" || upper === "DBG") {
    return "debug";
  }
  if (upper === "TRACE" || upper === "TRC" || upper === "VERBOSE" || upper === "SILLY") {
    return "trace";
  }
  return "unknown";
}

function normalizeNumericLevel(value: number): LogLevel {
  // Pino / Bunyan numeric levels: 10=trace, 20=debug, 30=info, 40=warn, 50=error, 60=fatal
  if (value >= 60) return "fatal";
  if (value >= 50) return "error";
  if (value >= 40) return "warn";
  if (value >= 30) return "info";
  if (value >= 20) return "debug";
  if (value >= 10) return "trace";
  return "unknown";
}

const LEVEL_KEYS = ["level", "severity", "lvl", "log_level", "logLevel"] as const;

export function detectLogLevelFromJson(obj: Record<string, unknown>): LogLevel {
  for (const key of LEVEL_KEYS) {
    const val = obj[key];
    if (typeof val === "string") {
      const level = normalizeLevelString(val);
      if (level !== "unknown") return level;
    } else if (typeof val === "number") {
      const level = normalizeNumericLevel(val);
      if (level !== "unknown") return level;
    }
  }
  const nested = obj.log;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const nestedLevel = (nested as Record<string, unknown>).level;
    if (typeof nestedLevel === "string") {
      return normalizeLevelString(nestedLevel);
    }
  }
  return "unknown";
}

// Matches common log level markers: [ERROR], level=warn, "level":"info", ISO ... WARN ..., syslog ERR:
const TEXT_LEVEL_RE = /(?:^|[\s[\](:,="'])(FATAL|CRITICAL|CRIT|PANIC|EMERG|ALERT|ERROR|ERR|SEVERE|WARN|WARNING|WRN|INFO|INF|NOTICE|DEBUG|DBG|TRACE|TRC)(?=$|[\s[\]):,="'/])/i;

export function detectLogLevelFromText(line: string): LogLevel {
  const head = line.length > 256 ? line.slice(0, 256) : line;
  const match = TEXT_LEVEL_RE.exec(head);
  if (!match) return "unknown";
  return normalizeLevelString(match[1]);
}

export function detectLogLevel(line: string, parsedJson?: Record<string, unknown> | null): LogLevel {
  if (parsedJson) {
    const fromJson = detectLogLevelFromJson(parsedJson);
    if (fromJson !== "unknown") return fromJson;
  } else if (line.length > 2 && line.charCodeAt(0) === 0x7b /* { */) {
    const obj = tryParseJsonObject(line);
    if (obj) {
      const fromJson = detectLogLevelFromJson(obj);
      if (fromJson !== "unknown") return fromJson;
    }
  }
  return detectLogLevelFromText(line);
}

/**
 * Parses a single RFC 4180 CSV or TSV line into cell strings.
 */
export function parseDelimitedLine(line: string, delimiter: "," | "\t"): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"' && current.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

export const ENCODING_OPTIONS = [
  { value: "utf-8", label: "UTF-8" },
  { value: "gb18030", label: "GB18030 / GBK" },
  { value: "shift_jis", label: "Shift_JIS" },
  { value: "windows-1252", label: "Windows-1252" },
  { value: "iso-8859-1", label: "ISO-8859-1" },
] as const;

export function createTextDecoder(encoding: string): TextDecoder {
  try {
    return new TextDecoder(encoding || "utf-8", { fatal: false });
  } catch {
    return new TextDecoder("utf-8", { fatal: false });
  }
}
