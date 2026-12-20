import { EVENT_TYPES, EVENTS, FILE_TYPES, SPORTS, SUB_SPORTS } from "./enums";
import { FIT_EPOCH_MS, type FitDecodedMessage, type FitDecodeResult } from "./fit";
import { MANUFACTURERS } from "./manufacturers";
import { FIT_GLOBAL_MESSAGES, messageName } from "./profile";
import type {
  FitDevice,
  FitDocument,
  FitEvent,
  FitFileId,
  FitLap,
  FitMessageCount,
  FitRecord,
  FitSession,
} from "./types";

type MessageValues = FitDecodedMessage["values"];
type LabelTable = Readonly<Record<number, string>>;

function numberField(values: MessageValues, field: number, scale = 1, offset = 0): number | undefined {
  const raw = values.get(field);
  if (typeof raw !== "number") return undefined;
  return raw / scale - offset;
}

function dateField(values: MessageValues, field = 253): Date | undefined {
  const raw = values.get(field);
  if (typeof raw !== "number" || raw <= 0) return undefined;
  return new Date(FIT_EPOCH_MS + raw * 1000);
}

function textField(values: MessageValues, field: number): string | undefined {
  const raw = values.get(field);
  if (typeof raw !== "string") return undefined;
  const text = raw.trim();
  return text.length > 0 ? text : undefined;
}

function labelField(table: LabelTable, values: MessageValues, field: number): string | undefined {
  const raw = values.get(field);
  if (typeof raw !== "number") return undefined;
  return table[raw] ?? String(raw);
}

/** Messages of one global number, in file order. */
function messagesIn(decoded: FitDecodeResult, global: number): FitDecodedMessage[] {
  return decoded.messages.filter((message) => message.global === global);
}

function buildFileId(decoded: FitDecodeResult): FitFileId | undefined {
  const fileId = messagesIn(decoded, FIT_GLOBAL_MESSAGES.fileId)[0];
  if (!fileId) return undefined;
  const productName = textField(fileId.values, 8);
  const productId = numberField(fileId.values, 2);
  return {
    type: labelField(FILE_TYPES, fileId.values, 0),
    manufacturer: labelField(MANUFACTURERS, fileId.values, 1),
    product: productName ?? (productId === undefined ? undefined : String(productId)),
    serialNumber: numberField(fileId.values, 3)?.toString(),
    created: dateField(fileId.values, 4),
  };
}

function buildSession(values: MessageValues): FitSession {
  return {
    sport: labelField(SPORTS, values, 5),
    subSport: labelField(SUB_SPORTS, values, 6),
    startTime: dateField(values, 2),
    elapsedSeconds: numberField(values, 7, 1000),
    timerSeconds: numberField(values, 8, 1000),
    distanceMeters: numberField(values, 9, 100),
    calories: numberField(values, 11),
    averageSpeed: numberField(values, 14, 1000),
    maxSpeed: numberField(values, 15, 1000),
    averageHeartRate: numberField(values, 16),
    maxHeartRate: numberField(values, 17),
    averageCadence: numberField(values, 18),
    maxCadence: numberField(values, 19),
    averagePower: numberField(values, 20),
    maxPower: numberField(values, 21),
    normalizedPower: numberField(values, 34),
    ascentMeters: numberField(values, 22),
    descentMeters: numberField(values, 23),
    averageTemperature: numberField(values, 57),
    minHeartRate: numberField(values, 64),
    lapCount: numberField(values, 26),
  };
}

function buildLap(values: MessageValues, index: number): FitLap {
  return {
    index,
    startTime: dateField(values, 2),
    elapsedSeconds: numberField(values, 7, 1000),
    timerSeconds: numberField(values, 8, 1000),
    distanceMeters: numberField(values, 9, 100),
    calories: numberField(values, 11),
    averageSpeed: numberField(values, 13, 1000),
    maxSpeed: numberField(values, 14, 1000),
    averageHeartRate: numberField(values, 15),
    maxHeartRate: numberField(values, 16),
    averageCadence: numberField(values, 17),
    maxCadence: numberField(values, 18),
    averagePower: numberField(values, 19),
    ascentMeters: numberField(values, 21),
    descentMeters: numberField(values, 22),
  };
}

function buildRecord(values: MessageValues): FitRecord {
  return {
    time: dateField(values, 253),
    distanceMeters: numberField(values, 5, 100),
    speed: numberField(values, 73, 1000) ?? numberField(values, 6, 1000),
    heartRate: numberField(values, 3),
    cadence: numberField(values, 4),
    power: numberField(values, 7),
    altitudeMeters: numberField(values, 78, 5, 500) ?? numberField(values, 2, 5, 500),
    temperature: numberField(values, 13),
  };
}

function buildEvent(values: MessageValues): FitEvent {
  return {
    time: dateField(values, 253),
    event: labelField(EVENTS, values, 0),
    eventType: labelField(EVENT_TYPES, values, 1),
  };
}

function buildDevices(decoded: FitDecodeResult): FitDevice[] {
  return messagesIn(decoded, FIT_GLOBAL_MESSAGES.deviceInfo).map(({ values }) => {
    const productName = textField(values, 27);
    const productId = numberField(values, 4);
    return {
      index: numberField(values, 0),
      manufacturer: labelField(MANUFACTURERS, values, 2),
      product: productName ?? (productId === undefined ? undefined : String(productId)),
      serialNumber: numberField(values, 3)?.toString(),
      softwareVersion: numberField(values, 5, 100),
      batteryVoltage: numberField(values, 10, 256),
      timestamp: dateField(values, 253),
    };
  });
}

function buildCounts(decoded: FitDecodeResult): FitMessageCount[] {
  const counts = new Map<number, number>();
  for (const message of decoded.messages) counts.set(message.global, (counts.get(message.global) ?? 0) + 1);
  return [...counts.entries()]
    .map(([global, count]) => ({ name: messageName(global), count }))
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name));
}

export function buildFitDocument(decoded: FitDecodeResult): FitDocument {
  return {
    protocolVersion: `${decoded.protocolMajor}.${decoded.protocolMinor}`,
    profileVersion: decoded.profileVersion,
    integrityVerified: decoded.integrityVerified,
    fileId: buildFileId(decoded),
    devices: buildDevices(decoded),
    sessions: messagesIn(decoded, FIT_GLOBAL_MESSAGES.session).map(({ values }) => buildSession(values)),
    laps: messagesIn(decoded, FIT_GLOBAL_MESSAGES.lap).map(({ values }, index) => buildLap(values, index + 1)),
    records: messagesIn(decoded, FIT_GLOBAL_MESSAGES.record).map(({ values }) => buildRecord(values)),
    events: messagesIn(decoded, FIT_GLOBAL_MESSAGES.event).map(({ values }) => buildEvent(values)),
    messageCounts: buildCounts(decoded),
    totalMessages: decoded.messages.length,
  };
}

/** Activity kind used by titles and `./extract` summaries. */
export function activityTypeLabel(document: FitDocument): string | undefined {
  const activity = document.fileId?.type;
  if (activity && activity !== "activity") return activity;
  return document.sessions[0]?.sport ?? activity;
}

export function activityTimestamp(document: FitDocument): Date | undefined {
  return document.sessions[0]?.startTime ?? document.fileId?.created ?? document.records[0]?.time;
}
