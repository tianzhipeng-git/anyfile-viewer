import {
  AgentError,
  ViewerError,
  abortError,
  isViewerAbortError,
  parsePositionCursor,
  renderMarkdownTablePage,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
} from "@anyfile/viewer-protocol";

import { activityTimestamp, activityTypeLabel } from "./model";
import { readFitDocument, type FitSource } from "./parse";
import type { FitDocument } from "./types";

const PLUGIN_ID = "garmin-fit";

function isoDate(value: Date | undefined) {
  return value ? value.toISOString() : "";
}

function number(value: number | undefined, digits = 2) {
  if (value === undefined || !Number.isFinite(value)) return "";
  return String(Number(value.toFixed(digits)));
}

function sourceOf(context: ExtractContext): FitSource {
  return {
    size: context.source.size,
    read: (offset, length, signal) => context.source.read(offset, length, signal),
  };
}

async function loadDocument(context: ExtractContext): Promise<FitDocument> {
  if (context.signal.aborted) throw abortError();
  try {
    return await readFitDocument(sourceOf(context), context.signal);
  } catch (error) {
    if (isViewerAbortError(error)) throw error;
    if (error instanceof ViewerError) {
      const code = error.code === "resource-limit" ? "resource-limit" : "invalid-file";
      throw new AgentError(code, error.message, { pluginId: PLUGIN_ID, cause: error });
    }
    throw error;
  }
}

function tablePage(
  columns: readonly string[],
  rows: readonly (readonly string[])[],
  params: ReadParams,
): ReadResult {
  const start = parsePositionCursor(params.cursor, "row:", PLUGIN_ID);
  if (start > rows.length) throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId: PLUGIN_ID });
  const needle = params.filter?.trim().toLowerCase();
  const result = renderMarkdownTablePage({
    columns,
    rows: rows.slice(start).map((row) => (!needle || row.some((cell) => cell.toLowerCase().includes(needle)) ? row : null)),
    start,
    maxBytes: params.maxBytes,
    cursorPrefix: "row:",
  });
  return needle ? { ...result, filterApplied: true } : result;
}

function summaryRows(document: FitDocument): string[][] {
  const session = document.sessions[0];
  return [
    ["Format", "FIT"],
    ["File type", document.fileId?.type ?? ""],
    ["Manufacturer", document.fileId?.manufacturer ?? ""],
    ["Product", document.fileId?.product ?? ""],
    ["Serial number", document.fileId?.serialNumber ?? ""],
    ["Created", isoDate(document.fileId?.created)],
    ["Protocol version", document.protocolVersion],
    ["Profile version", String(document.profileVersion)],
    ["Integrity verified", document.integrityVerified ? "yes" : "no"],
    ["Sport", activityTypeLabel(document) ?? ""],
    ["Start time", isoDate(activityTimestamp(document))],
    ["Elapsed (s)", number(session?.elapsedSeconds, 0)],
    ["Distance (m)", number(session?.distanceMeters, 1)],
    ["Calories", number(session?.calories, 0)],
    ["Average heart rate (bpm)", number(session?.averageHeartRate, 0)],
    ["Max heart rate (bpm)", number(session?.maxHeartRate, 0)],
    ["Ascent (m)", number(session?.ascentMeters, 0)],
    ["Descent (m)", number(session?.descentMeters, 0)],
    ["Sessions", String(document.sessions.length)],
    ["Laps", String(document.laps.length)],
    ["Records", String(document.records.length)],
    ["Events", String(document.events.length)],
  ];
}

const TARGETS = [
  { id: "summary", title: "File and session summary", kind: "table" },
  { id: "sessions", title: "Session summaries", kind: "table" },
  { id: "laps", title: "Laps", kind: "table" },
  { id: "records", title: "Record samples", kind: "table" },
  { id: "events", title: "Timer and marker events", kind: "table" },
  { id: "devices", title: "Device information", kind: "table" },
  { id: "messages", title: "Message counts", kind: "table" },
] as const;

function rowCount(document: FitDocument, target: string): number {
  switch (target) {
    case "summary": return summaryRows(document).length;
    case "sessions": return document.sessions.length;
    case "laps": return document.laps.length;
    case "records": return document.records.length;
    case "events": return document.events.length;
    case "devices": return document.devices.length;
    case "messages": return document.messageCounts.length;
    default: return 0;
  }
}

const garminFitExtractor: StructuredExtractor = {
  async inspect(context): Promise<InspectPayload> {
    const document = await loadDocument(context);
    const session = document.sessions[0];
    return {
      metadata: {
        format: "fit",
        fileType: document.fileId?.type ?? null,
        manufacturer: document.fileId?.manufacturer ?? null,
        product: document.fileId?.product ?? null,
        serialNumber: document.fileId?.serialNumber ?? null,
        created: isoDate(document.fileId?.created) || null,
        protocolVersion: document.protocolVersion,
        profileVersion: document.profileVersion,
        integrityVerified: document.integrityVerified,
        sport: session?.sport ?? null,
        startTime: isoDate(activityTimestamp(document)) || null,
        elapsedSeconds: session?.elapsedSeconds ?? null,
        distanceMeters: session?.distanceMeters ?? null,
        averageHeartRate: session?.averageHeartRate ?? null,
        maxHeartRate: session?.maxHeartRate ?? null,
        sessionCount: document.sessions.length,
        lapCount: document.laps.length,
        recordCount: document.records.length,
        eventCount: document.events.length,
        deviceCount: document.devices.length,
        messageCount: document.totalMessages,
      },
      targets: TARGETS.map((target) => ({ ...target, size: rowCount(document, target.id) })),
    };
  },

  async read(context, params): Promise<ReadResult> {
    const document = await loadDocument(context);
    const target = params.target ?? "summary";
    if (target === "summary") return tablePage(["Property", "Value"], summaryRows(document), params);
    if (target === "sessions") {
      return tablePage(
        ["Sport", "Sub sport", "Start", "Elapsed (s)", "Distance (m)", "Calories", "Avg speed (m/s)", "Avg HR", "Max HR", "Ascent (m)", "Descent (m)", "Laps"],
        document.sessions.map((session) => [
          session.sport ?? "",
          session.subSport ?? "",
          isoDate(session.startTime),
          number(session.elapsedSeconds, 0),
          number(session.distanceMeters, 1),
          number(session.calories, 0),
          number(session.averageSpeed, 3),
          number(session.averageHeartRate, 0),
          number(session.maxHeartRate, 0),
          number(session.ascentMeters, 0),
          number(session.descentMeters, 0),
          number(session.lapCount, 0),
        ]),
        params,
      );
    }
    if (target === "laps") {
      return tablePage(
        ["Lap", "Start", "Elapsed (s)", "Distance (m)", "Avg speed (m/s)", "Avg HR", "Max HR", "Avg cadence", "Ascent (m)"],
        document.laps.map((lap) => [
          String(lap.index),
          isoDate(lap.startTime),
          number(lap.elapsedSeconds, 0),
          number(lap.distanceMeters, 1),
          number(lap.averageSpeed, 3),
          number(lap.averageHeartRate, 0),
          number(lap.maxHeartRate, 0),
          number(lap.averageCadence, 0),
          number(lap.ascentMeters, 0),
        ]),
        params,
      );
    }
    if (target === "records") {
      return tablePage(
        ["Time", "Distance (m)", "Speed (m/s)", "Heart rate", "Cadence", "Power (W)", "Altitude (m)", "Temperature (C)"],
        document.records.map((record) => [
          isoDate(record.time),
          number(record.distanceMeters, 1),
          number(record.speed, 3),
          number(record.heartRate, 0),
          number(record.cadence, 0),
          number(record.power, 0),
          number(record.altitudeMeters, 1),
          number(record.temperature, 0),
        ]),
        params,
      );
    }
    if (target === "events") {
      return tablePage(
        ["Time", "Event", "Event type"],
        document.events.map((event) => [isoDate(event.time), event.event ?? "", event.eventType ?? ""]),
        params,
      );
    }
    if (target === "devices") {
      return tablePage(
        ["Index", "Manufacturer", "Product", "Serial", "Software", "Battery (V)", "Time"],
        document.devices.map((device) => [
          number(device.index, 0),
          device.manufacturer ?? "",
          device.product ?? "",
          device.serialNumber ?? "",
          number(device.softwareVersion, 2),
          number(device.batteryVoltage, 2),
          isoDate(device.timestamp),
        ]),
        params,
      );
    }
    if (target === "messages") {
      return tablePage(
        ["Message", "Count"],
        document.messageCounts.map((entry) => [entry.name, String(entry.count)]),
        params,
      );
    }
    throw new AgentError("target-not-found", `Unknown FIT target: "${target}".`, { pluginId: PLUGIN_ID });
  },
};

export default garminFitExtractor;
