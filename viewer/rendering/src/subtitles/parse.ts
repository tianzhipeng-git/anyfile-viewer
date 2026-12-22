import {
  cleanAssText,
  cleanMarkupText,
  decodeHtmlEntities,
  decodeSubtitleBytes,
  isBinarySubtitleBytes,
  normalizeLineEndings,
  parseClockTimestamp,
  parseTtmlTimestamp,
} from "./parse-time";
import {
  MAX_SUBTITLE_CUES,
  SUBTITLE_FORMAT_LABELS,
  type SubtitleCue,
  type SubtitleDetection,
  type SubtitleDocument,
  type SubtitleFileFormat,
} from "./types";

const SRT_TIMING_RE = /^(\d{1,3}:\d{2}:\d{2}[.,]\d{1,3})\s*-->\s*(\d{1,3}:\d{2}:\d{2}[.,]\d{1,3})/;
const VTT_TIMING_RE = /^((?:\d{1,3}:)?\d{2}:\d{2}\.\d{3})\s*-->\s*((?:\d{1,3}:)?\d{2}:\d{2}\.\d{3})/;
const SBV_TIMING_RE = /^(\d{1,3}:\d{2}:\d{2}[.,]\d{1,3})\s*,\s*(\d{1,3}:\d{2}:\d{2}[.,]\d{1,3})\s*$/;
const MICRODVD_LINE_RE = /^\{(\d+)\}\{(\d+)\}(.*)$/;
const LRC_TAG_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const LRC_META_RE = /^\[(ti|ar|al|au|by|length|offset|re|ve):([^\]]*)\]$/i;

function extensionOf(fileName: string): string {
  const lower = fileName.toLowerCase();
  const dot = lower.lastIndexOf(".");
  return dot >= 0 ? lower.slice(dot) : "";
}

export function detectSubtitleFormat(headBytes: Uint8Array, fileName: string): SubtitleDetection | null {
  if (headBytes.byteLength === 0 || isBinarySubtitleBytes(headBytes)) return null;
  const text = normalizeLineEndings(decodeSubtitleBytes(headBytes));
  const trimmed = text.trimStart();
  if (!trimmed) return null;
  const ext = extensionOf(fileName);

  // 1. WebVTT header
  if (/^WEBVTT(?:[ \t\n]|$)/.test(trimmed)) {
    return { format: "vtt", reason: "WEBVTT header" };
  }

  // 2. ASS / SSA script sections
  if (/^\[Script Info\]/im.test(trimmed) && (/^\[Events\]/im.test(trimmed) || /^Dialogue:/im.test(trimmed) || /^\[V4\+? Styles\]/im.test(trimmed))) {
    const isSsa = ext === ".ssa" || (/^\[V4 Styles\]/im.test(trimmed) && !/^\[V4\+ Styles\]/im.test(trimmed));
    return { format: isSsa ? "ssa" : "ass", reason: "SubStation Alpha sections" };
  }

  // 3. TTML / DFXP XML
  if (/<\s*(?:[a-z0-9_-]+:)?tt[\s>]/i.test(trimmed) && (/\bttml\b|\bdfxp\b|www\.w3\.org\/ns\/ttml|www\.w3\.org\/2006\/10\/ttaf1/i.test(trimmed) || /<\s*(?:[a-z0-9_-]+:)?p\b[^>]*\bbegin\s*=/i.test(trimmed))) {
    return { format: "ttml", reason: "TTML root element" };
  }

  // Line-based inspection for SRT / SBV / SUB / LRC
  const lines = trimmed.split("\n").slice(0, 120);
  let hasSrtTiming = false;
  let hasSbvTiming = false;
  let hasMicroDvd = false;
  let lrcTimingLines = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (SRT_TIMING_RE.test(line)) { hasSrtTiming = true; break; }
    if (SBV_TIMING_RE.test(line)) { hasSbvTiming = true; break; }
    if (MICRODVD_LINE_RE.test(line)) { hasMicroDvd = true; break; }
    LRC_TAG_RE.lastIndex = 0;
    if (LRC_TAG_RE.test(line)) lrcTimingLines += 1;
  }

  if (hasSrtTiming) return { format: ext === ".vtt" ? "vtt" : "srt", reason: "SubRip timestamp range" };
  if (hasSbvTiming) {
    if (ext === ".sub" || /^\[INFORMATION\]/im.test(trimmed)) return { format: "sub", reason: "SubViewer 2.0 timestamp range" };
    return { format: "sbv", reason: "YouTube SBV timestamp range" };
  }
  if (hasMicroDvd) return { format: "sub", reason: "MicroDVD frame range" };
  if (lrcTimingLines >= 1 && (ext === ".lrc" || lrcTimingLines >= 2)) {
    return { format: "lrc", reason: "LRC timestamp tags" };
  }
  return null;
}

function finalizeDocument(
  format: SubtitleFileFormat,
  cues: SubtitleCue[],
  metadata: Array<readonly [string, string]>,
  truncated: boolean,
  title?: string,
): SubtitleDocument {
  cues.sort((a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds || a.index - b.index);
  const reindexed = cues.map((cue, idx) => ({ ...cue, index: idx + 1 }));
  let durationSeconds = 0;
  for (const cue of reindexed) {
    if (cue.endSeconds > durationSeconds) durationSeconds = cue.endSeconds;
  }
  return {
    format,
    formatLabel: SUBTITLE_FORMAT_LABELS[format],
    title,
    metadata,
    cues: reindexed,
    durationSeconds,
    truncated,
  };
}

function parseSrtOrVtt(text: string, format: "srt" | "vtt"): SubtitleDocument {
  const blocks = normalizeLineEndings(text).split(/\n{2,}/);
  const cues: SubtitleCue[] = [];
  const metadata: Array<readonly [string, string]> = [];
  let title: string | undefined;
  let truncated = false;
  const timingRe = format === "vtt" ? VTT_TIMING_RE : SRT_TIMING_RE;

  for (let b = 0; b < blocks.length; b += 1) {
    const rawBlock = blocks[b]!.trim();
    if (!rawBlock) continue;
    const lines = rawBlock.split("\n");
    const first = lines[0]!.trim();

    if (format === "vtt" && b === 0 && /^WEBVTT(?:[ \t]|$)/.test(first)) {
      const headerDesc = first.slice(6).trim();
      if (headerDesc) title = headerDesc;
      for (let i = 1; i < lines.length; i += 1) {
        const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.+)$/.exec(lines[i]!.trim());
        if (kv) metadata.push([kv[1]!, kv[2]!]);
      }
      continue;
    }
    if (format === "vtt" && (/^NOTE(?:[ \t]|$)/.test(first) || /^STYLE\b/.test(first) || /^REGION\b/.test(first))) {
      continue;
    }

    let timingIdx = -1;
    for (let i = 0; i < Math.min(lines.length, 3); i += 1) {
      if (timingRe.test(lines[i]!.trim()) || SRT_TIMING_RE.test(lines[i]!.trim())) {
        timingIdx = i;
        break;
      }
    }
    if (timingIdx < 0) continue;

    const timingLine = lines[timingIdx]!.trim();
    const match = timingRe.exec(timingLine) ?? SRT_TIMING_RE.exec(timingLine);
    if (!match) continue;
    const startSeconds = parseClockTimestamp(match[1]!);
    const endSeconds = parseClockTimestamp(match[2]!);
    if (startSeconds === null || endSeconds === null || endSeconds < startSeconds) continue;

    const body = lines.slice(timingIdx + 1).join("\n");
    const cleaned = cleanMarkupText(body);
    if (!cleaned.text) continue;
    if (cues.length >= MAX_SUBTITLE_CUES) { truncated = true; break; }
    cues.push({
      index: cues.length + 1,
      startSeconds,
      endSeconds,
      text: cleaned.text,
      speaker: cleaned.speaker,
    });
  }

  return finalizeDocument(format, cues, metadata, truncated, title);
}

function parseAss(text: string, format: "ass" | "ssa"): SubtitleDocument {
  const lines = normalizeLineEndings(text).split("\n");
  const cues: SubtitleCue[] = [];
  const metadata: Array<readonly [string, string]> = [];
  let title: string | undefined;
  let section = "";
  let fieldNames: string[] = [];
  let truncated = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(";")) continue;
    if (line.startsWith("[") && line.endsWith("]")) {
      section = line.slice(1, -1).trim().toLowerCase();
      continue;
    }
    if (section === "script info") {
      const colon = line.indexOf(":");
      if (colon > 0) {
        const key = line.slice(0, colon).trim();
        const value = line.slice(colon + 1).trim();
        if (key && value) {
          metadata.push([key, value]);
          if (key.toLowerCase() === "title") title = value;
        }
      }
      continue;
    }
    if (section === "events") {
      if (/^Format\s*:/i.test(line)) {
        fieldNames = line.slice(line.indexOf(":") + 1).split(",").map((part) => part.trim().toLowerCase());
        continue;
      }
      if (/^Dialogue\s*:/i.test(line)) {
        const payload = line.slice(line.indexOf(":") + 1).trimStart();
        const expected = fieldNames.length > 0 ? fieldNames : ["layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text"];
        const parts: string[] = [];
        let cursor = 0;
        for (let i = 0; i < expected.length - 1; i += 1) {
          const comma = payload.indexOf(",", cursor);
          if (comma < 0) break;
          parts.push(payload.slice(cursor, comma).trim());
          cursor = comma + 1;
        }
        parts.push(payload.slice(cursor));
        if (parts.length < expected.length) continue;

        const fieldMap = new Map<string, string>();
        for (let i = 0; i < expected.length; i += 1) fieldMap.set(expected[i]!, parts[i]!);
        const startSeconds = parseClockTimestamp(fieldMap.get("start") ?? "");
        const endSeconds = parseClockTimestamp(fieldMap.get("end") ?? "");
        if (startSeconds === null || endSeconds === null || endSeconds < startSeconds) continue;
        const cleaned = cleanAssText(fieldMap.get("text") ?? "");
        if (!cleaned) continue;
        if (cues.length >= MAX_SUBTITLE_CUES) { truncated = true; break; }
        const speaker = fieldMap.get("name") || fieldMap.get("actor") || undefined;
        const style = fieldMap.get("style") || undefined;
        cues.push({
          index: cues.length + 1,
          startSeconds,
          endSeconds,
          text: cleaned,
          speaker: speaker && speaker !== "" ? speaker : undefined,
          style: style && style !== "" ? style : undefined,
        });
      }
    }
  }

  return finalizeDocument(format, cues, metadata, truncated, title);
}

function parseSbvOrSubViewer(text: string, format: "sbv" | "sub"): SubtitleDocument {
  const blocks = normalizeLineEndings(text).split(/\n{2,}/);
  const cues: SubtitleCue[] = [];
  const metadata: Array<readonly [string, string]> = [];
  let title: string | undefined;
  let truncated = false;

  for (const rawBlock of blocks) {
    const trimmed = rawBlock.trim();
    if (!trimmed) continue;
    const lines = trimmed.split("\n");
    if (lines[0]!.trim().toUpperCase() === "[INFORMATION]") {
      for (let i = 1; i < lines.length; i += 1) {
        const kv = /^\[([A-Z]+)\](.+)$/.exec(lines[i]!.trim());
        if (kv) {
          const key = kv[1]!;
          const val = kv[2]!.trim();
          metadata.push([key, val]);
          if (key === "TITLE") title = val;
        }
      }
      continue;
    }
    const match = SBV_TIMING_RE.exec(lines[0]!.trim());
    if (!match) continue;
    const startSeconds = parseClockTimestamp(match[1]!);
    const endSeconds = parseClockTimestamp(match[2]!);
    if (startSeconds === null || endSeconds === null || endSeconds < startSeconds) continue;
    const body = lines.slice(1).join("\n").replace(/\[br\]/gi, "\n");
    const cleaned = cleanMarkupText(body);
    if (!cleaned.text) continue;
    if (cues.length >= MAX_SUBTITLE_CUES) { truncated = true; break; }
    cues.push({ index: cues.length + 1, startSeconds, endSeconds, text: cleaned.text });
  }

  return finalizeDocument(format, cues, metadata, truncated, title);
}

function parseMicroDvd(text: string): SubtitleDocument {
  const lines = normalizeLineEndings(text).split("\n");
  const cues: SubtitleCue[] = [];
  const metadata: Array<readonly [string, string]> = [];
  let fps = 25;
  let truncated = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = MICRODVD_LINE_RE.exec(line);
    if (!match) continue;
    const startFrame = Number(match[1]);
    const endFrame = Number(match[2]);
    const body = match[3]!.trim();
    if (startFrame <= 1 && endFrame <= 1 && /^\d+(?:\.\d+)?$/.test(body)) {
      const parsedFps = Number(body);
      if (Number.isFinite(parsedFps) && parsedFps > 1 && parsedFps <= 240) {
        fps = parsedFps;
        metadata.push(["FPS", String(fps)]);
        continue;
      }
    }
    if (endFrame < startFrame) continue;
    const cleaned = body.replace(/\{[^}]*\}/g, "").replace(/\|/g, "\n").trim();
    if (!cleaned) continue;
    if (cues.length >= MAX_SUBTITLE_CUES) { truncated = true; break; }
    cues.push({
      index: cues.length + 1,
      startSeconds: startFrame / fps,
      endSeconds: endFrame / fps,
      text: cleaned,
    });
  }
  if (metadata.length === 0) metadata.push(["FPS", `${fps} (default)`]);
  return finalizeDocument("sub", cues, metadata, truncated);
}

function parseLrc(text: string): SubtitleDocument {
  const lines = normalizeLineEndings(text).split("\n");
  const metadata: Array<readonly [string, string]> = [];
  const rawEntries: Array<{ startSeconds: number; text: string }> = [];
  let title: string | undefined;
  let offsetSeconds = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const meta = LRC_META_RE.exec(line);
    if (meta) {
      const key = meta[1]!.toLowerCase();
      const val = meta[2]!.trim();
      if (val) {
        metadata.push([key, val]);
        if (key === "ti") title = val;
        if (key === "offset") {
          const ms = Number(val);
          if (Number.isFinite(ms)) offsetSeconds = ms / 1000;
        }
      }
      continue;
    }

    const timestamps: number[] = [];
    LRC_TAG_RE.lastIndex = 0;
    let lastEnd = 0;
    let m: RegExpExecArray | null;
    while ((m = LRC_TAG_RE.exec(line)) !== null) {
      const minutes = Number(m[1]);
      const seconds = Number(m[2]);
      const frac = m[3] ?? "";
      const millis = frac.length === 0 ? 0 : Number(frac.padEnd(3, "0"));
      timestamps.push(Math.max(0, minutes * 60 + seconds + millis / 1000 + offsetSeconds));
      lastEnd = m.index + m[0].length;
    }
    if (timestamps.length === 0) continue;
    const lyricText = line.slice(lastEnd).replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, "").trim();
    if (!lyricText) continue;
    for (const startSeconds of timestamps) {
      rawEntries.push({ startSeconds, text: lyricText });
    }
  }

  rawEntries.sort((a, b) => a.startSeconds - b.startSeconds);
  const truncated = rawEntries.length > MAX_SUBTITLE_CUES;
  const bounded = truncated ? rawEntries.slice(0, MAX_SUBTITLE_CUES) : rawEntries;
  const cues: SubtitleCue[] = bounded.map((entry, idx) => {
    const next = bounded[idx + 1];
    const endSeconds = next && next.startSeconds > entry.startSeconds
      ? next.startSeconds
      : entry.startSeconds + 5;
    return {
      index: idx + 1,
      startSeconds: entry.startSeconds,
      endSeconds,
      text: entry.text,
    };
  });

  return finalizeDocument("lrc", cues, metadata, truncated, title);
}

function extractXmlAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`(?:^|\\s)(?:[a-z0-9_-]+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = re.exec(attrs);
  return match ? decodeHtmlEntities(match[1] ?? match[2] ?? "") : undefined;
}

function parseTtml(text: string): SubtitleDocument {
  const normalized = normalizeLineEndings(text);
  const metadata: Array<readonly [string, string]> = [];
  let title: string | undefined;

  const titleMatch = /<\s*(?:[a-z0-9_-]+:)?title\b[^>]*>([\s\S]*?)<\s*\/\s*(?:[a-z0-9_-]+:)?title\s*>/i.exec(normalized);
  if (titleMatch?.[1]) {
    title = decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, "").trim());
    if (title) metadata.push(["Title", title]);
  }
  const langMatch = /<\s*(?:[a-z0-9_-]+:)?tt\b([^>]*)>/i.exec(normalized);
  const lang = langMatch?.[1] ? extractXmlAttr(langMatch[1], "lang") : undefined;
  if (lang) metadata.push(["Language", lang]);

  const cues: SubtitleCue[] = [];
  let truncated = false;
  const pRe = /<\s*(?:[a-z0-9_-]+:)?p\b([^>]*)>([\s\S]*?)<\s*\/\s*(?:[a-z0-9_-]+:)?p\s*>/gi;
  let match: RegExpExecArray | null;
  while ((match = pRe.exec(normalized)) !== null) {
    const attrs = match[1] ?? "";
    const beginRaw = extractXmlAttr(attrs, "begin");
    if (!beginRaw) continue;
    const startSeconds = parseTtmlTimestamp(beginRaw);
    if (startSeconds === null) continue;
    const endRaw = extractXmlAttr(attrs, "end");
    const durRaw = extractXmlAttr(attrs, "dur");
    let endSeconds = endRaw ? parseTtmlTimestamp(endRaw) : null;
    if (endSeconds === null && durRaw) {
      const dur = parseTtmlTimestamp(durRaw);
      if (dur !== null) endSeconds = startSeconds + dur;
    }
    if (endSeconds === null || endSeconds < startSeconds) endSeconds = startSeconds + 3;
    const cleaned = cleanMarkupText(match[2] ?? "");
    if (!cleaned.text) continue;
    if (cues.length >= MAX_SUBTITLE_CUES) { truncated = true; break; }
    cues.push({
      index: cues.length + 1,
      startSeconds,
      endSeconds,
      text: cleaned.text,
      style: extractXmlAttr(attrs, "style") || undefined,
    });
  }

  return finalizeDocument("ttml", cues, metadata, truncated, title);
}

export function parseSubtitleBytes(
  bytes: Uint8Array,
  fileName: string,
  forcedFormat?: SubtitleFileFormat,
): SubtitleDocument {
  if (isBinarySubtitleBytes(bytes)) {
    throw new Error("Binary file is not a supported text subtitle format.");
  }
  const detected = forcedFormat ?? detectSubtitleFormat(bytes.subarray(0, 65536), fileName)?.format;
  if (!detected) {
    throw new Error("Unrecognized or unsupported subtitle format.");
  }
  const text = decodeSubtitleBytes(bytes);
  switch (detected) {
    case "srt": return parseSrtOrVtt(text, "srt");
    case "vtt": return parseSrtOrVtt(text, "vtt");
    case "ass": return parseAss(text, "ass");
    case "ssa": return parseAss(text, "ssa");
    case "sbv": return parseSbvOrSubViewer(text, "sbv");
    case "sub": {
      const trimmed = normalizeLineEndings(text).trimStart();
      return /^\{(\d+)\}\{(\d+)\}/m.test(trimmed) ? parseMicroDvd(text) : parseSbvOrSubViewer(text, "sub");
    }
    case "lrc": return parseLrc(text);
    case "ttml": return parseTtml(text);
  }
}

/**
 * Returns all cues active at `timeSeconds` (startSeconds <= timeSeconds < endSeconds).
 * Assumes `cues` is sorted by `startSeconds` ascending (guaranteed by `parseSubtitleBytes`).
 */
export function findActiveCues(cues: readonly SubtitleCue[], timeSeconds: number): SubtitleCue[] {
  if (cues.length === 0 || !Number.isFinite(timeSeconds) || timeSeconds < 0) return [];
  // Binary search for the rightmost cue with startSeconds <= timeSeconds.
  let lo = 0;
  let hi = cues.length - 1;
  let rightBound = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid]!.startSeconds <= timeSeconds) {
      rightBound = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (rightBound < 0) return [];
  const active: SubtitleCue[] = [];
  // Scan backwards for overlapping cues (stop after a reasonable gap or start of list).
  for (let i = rightBound; i >= 0; i -= 1) {
    const cue = cues[i]!;
    if (cue.startSeconds <= timeSeconds && timeSeconds < cue.endSeconds) {
      active.push(cue);
    } else if (timeSeconds - cue.startSeconds > 300) {
      break;
    }
  }
  active.reverse();
  return active;
}
