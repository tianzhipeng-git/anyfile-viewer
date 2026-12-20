import { selectMessages, type Locale } from "@anyfile/viewer-protocol";
import {
  createDataTable,
  createInspectorShell,
  createKeyValueList,
  createNotice,
  createSection,
  type KeyValueItem,
} from "@anyfile/viewer-ui";

import { activityTypeLabel } from "./model";
import type { FitDocument } from "./types";

/** Long activities keep thousands of records; the Agent `./extract` covers the full series. */
const MAX_RECORD_ROWS = 2000;

const PACE_SPORTS = new Set(["running", "walking", "hiking", "trail_running"]);

function copyFor(locale: Locale) {
  return selectMessages(locale, {
    "zh-CN": {
      overview: "概览",
      session: "运动摘要",
      records: "记录点",
      laps: "圈段",
      fileType: "文件类型",
      device: "设备",
      manufacturer: "厂商",
      product: "产品",
      serial: "序列号",
      created: "创建时间",
      protocol: "协议版本",
      profile: "配置版本",
      messages: "消息总数",
      sport: "运动类型",
      subSport: "子类型",
      startTime: "开始时间",
      elapsed: "总时长",
      timer: "运动时长",
      distance: "距离",
      calories: "卡路里",
      avgHeartRate: "平均心率",
      maxHeartRate: "最高心率",
      avgCadence: "平均步频",
      avgPower: "平均功率",
      ascent: "累计爬升",
      descent: "累计下降",
      temperature: "平均温度",
      temperatureShort: "温度",
      lapCount: "圈段数",
      lap: "圈段",
      time: "时间",
      speed: "速度",
      pace: "配速",
      heartRate: "心率",
      cadence: "步频",
      power: "功率",
      altitude: "海拔",
      noRecords: "该文件没有运动记录点（record）消息，仅包含摘要或设置数据。",
      noLaps: "该文件没有圈段（lap）消息。",
      checksum: "文件尾部校验和不匹配，文件可能被截断。",
      hiddenRecords: "记录点过多，仅显示前 2000 条。",
      noValue: "—",
      unitKph: "km/h",
      unitPerKm: "/km",
    },
    en: {
      overview: "Overview",
      session: "Session",
      records: "Records",
      laps: "Laps",
      fileType: "File type",
      device: "Device",
      manufacturer: "Manufacturer",
      product: "Product",
      serial: "Serial",
      created: "Created",
      protocol: "Protocol",
      profile: "Profile",
      messages: "Messages",
      sport: "Sport",
      subSport: "Sub sport",
      startTime: "Start",
      elapsed: "Elapsed",
      timer: "Moving time",
      distance: "Distance",
      calories: "Calories",
      avgHeartRate: "Average HR",
      maxHeartRate: "Max HR",
      avgCadence: "Average cadence",
      avgPower: "Average power",
      ascent: "Ascent",
      descent: "Descent",
      temperature: "Average temperature",
      temperatureShort: "Temp.",
      lapCount: "Laps",
      lap: "Lap",
      time: "Time",
      speed: "Speed",
      pace: "Pace",
      heartRate: "HR",
      cadence: "Cadence",
      power: "Power",
      altitude: "Altitude",
      noRecords: "This file has no record messages; it only carries summary or settings data.",
      noLaps: "This file has no lap messages.",
      checksum: "The trailing checksum does not match; the file may be truncated.",
      hiddenRecords: "Too many records; only the first 2000 are shown.",
      noValue: "—",
      unitKph: "km/h",
      unitPerKm: "/km",
    },
  });
}

function label(value: string | undefined) {
  if (!value) return undefined;
  const words = value.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function duration(seconds: number | undefined) {
  if (seconds === undefined || !Number.isFinite(seconds)) return undefined;
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}

function meters(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return `${Math.round(value).toLocaleString()} m`;
}

function distance(meters: number | undefined) {
  if (meters === undefined || !Number.isFinite(meters)) return undefined;
  return `${(meters / 1000).toFixed(2)} km`;
}

function pace(speed: number | undefined) {
  if (!speed || !Number.isFinite(speed) || speed <= 0) return undefined;
  const secondsPerKm = Math.round(1000 / speed);
  const minutes = Math.floor(secondsPerKm / 60);
  return `${minutes}:${String(secondsPerKm % 60).padStart(2, "0")} /km`;
}

function speedKph(speed: number | undefined) {
  if (speed === undefined || !Number.isFinite(speed)) return undefined;
  return `${(speed * 3.6).toFixed(1)} km/h`;
}

function temperature(celsius: number | undefined) {
  if (celsius === undefined || !Number.isFinite(celsius)) return undefined;
  return `${Math.round(celsius)} °C`;
}

export function createFitView(document: FitDocument, fileName: string, locale: Locale) {
  const copy = copyFor(locale);
  const session = document.sessions[0];
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const clockFormat = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const formatClock = (value: Date | undefined) => (value ? clockFormat.format(value) : undefined);
  const formatDate = (value: Date | undefined) => (value ? dateFormat.format(value) : undefined);
  const isPaceSport = PACE_SPORTS.has(session?.sport ?? "");
  const fallback = copy.noValue;

  const headerStats = [
    label(activityTypeLabel(document)),
    duration(session?.elapsedSeconds ?? session?.timerSeconds),
    distance(session?.distanceMeters),
    session?.averageHeartRate === undefined ? undefined : `${Math.round(session.averageHeartRate)} bpm`,
  ].filter((value): value is string => Boolean(value));

  const shell = createInspectorShell({
    className: "anyfile-garmin-fit-viewer",
    title: fileName,
    subtitle: formatDate(session?.startTime ?? document.fileId?.created),
    stats: headerStats,
    layout: "split",
  });

  const fileId = document.fileId;
  const overview: KeyValueItem[] = [
    { label: copy.fileType, value: label(fileId?.type) ?? fallback },
    { label: copy.manufacturer, value: label(fileId?.manufacturer) ?? fallback },
    { label: copy.product, value: fileId?.product ?? fallback },
    { label: copy.serial, value: fileId?.serialNumber ?? "", mono: true, hidden: !fileId?.serialNumber },
    { label: copy.created, value: formatDate(fileId?.created) ?? fallback },
    { label: copy.protocol, value: document.protocolVersion, mono: true },
    { label: copy.profile, value: String(document.profileVersion), mono: true },
    { label: copy.messages, value: document.totalMessages.toLocaleString(locale) },
  ];
  shell.sidebar!.append(createSection(copy.overview, createKeyValueList(overview, { variant: "cards" }), { headingLevel: 3 }));

  if (session) {
    const items: KeyValueItem[] = [
      { label: copy.sport, value: label(session.sport) ?? fallback },
      { label: copy.subSport, value: label(session.subSport) ?? "", hidden: !session.subSport || session.subSport === "generic" },
      { label: copy.startTime, value: formatDate(session.startTime) ?? fallback },
      { label: copy.elapsed, value: duration(session.elapsedSeconds) ?? fallback },
      { label: copy.timer, value: duration(session.timerSeconds) ?? "", hidden: session.timerSeconds === undefined },
      { label: copy.distance, value: distance(session.distanceMeters) ?? fallback },
      { label: copy.calories, value: session.calories === undefined ? "" : Math.round(session.calories).toLocaleString(locale), hidden: session.calories === undefined },
      { label: copy.avgHeartRate, value: session.averageHeartRate === undefined ? "" : `${Math.round(session.averageHeartRate)} bpm`, hidden: session.averageHeartRate === undefined },
      { label: copy.maxHeartRate, value: session.maxHeartRate === undefined ? "" : `${Math.round(session.maxHeartRate)} bpm`, hidden: session.maxHeartRate === undefined },
      {
        label: isPaceSport ? copy.pace : copy.speed,
        value: (isPaceSport ? pace(session.averageSpeed) : speedKph(session.averageSpeed)) ?? fallback,
      },
      { label: copy.avgCadence, value: session.averageCadence === undefined ? "" : Math.round(session.averageCadence).toString(), hidden: session.averageCadence === undefined },
      { label: copy.avgPower, value: session.averagePower === undefined ? "" : `${Math.round(session.averagePower)} W`, hidden: session.averagePower === undefined },
      { label: copy.ascent, value: session.ascentMeters === undefined ? "" : `${Math.round(session.ascentMeters)} m`, hidden: session.ascentMeters === undefined },
      { label: copy.descent, value: session.descentMeters === undefined ? "" : `${Math.round(session.descentMeters)} m`, hidden: session.descentMeters === undefined },
      { label: copy.temperature, value: temperature(session.averageTemperature) ?? "", hidden: session.averageTemperature === undefined },
      { label: copy.lapCount, value: session.lapCount === undefined ? "" : String(Math.round(session.lapCount)), hidden: session.lapCount === undefined },
    ];
    shell.sidebar!.append(createSection(copy.session, createKeyValueList(items), { headingLevel: 3 }));
  }

  if (!document.integrityVerified) shell.viewport.append(createNotice(copy.checksum, "warning"));

  const hasPower = document.records.some((record) => record.power !== undefined);
  const speedLabel = isPaceSport ? copy.pace : copy.speed;
  const formatSpeed = isPaceSport ? pace : speedKph;

  if (document.records.length === 0) {
    shell.viewport.append(createSection(copy.records, createNotice(copy.noRecords), { headingLevel: 3 }));
  } else {
    const records = createDataTable({
      className: "anyfile-garmin-fit-viewer__records",
      ariaLabel: copy.records,
      emptyMessage: copy.noRecords,
      columns: [
        { label: copy.time, nowrap: true },
        { label: copy.distance, align: "end", mono: true, nowrap: true },
        { label: speedLabel, align: "end", mono: true, nowrap: true },
        { label: copy.heartRate, align: "end", mono: true, width: "72px" },
        { label: copy.cadence, align: "end", mono: true, width: "80px" },
        { label: copy.altitude, align: "end", mono: true, nowrap: true },
        ...(hasPower ? [{ label: copy.power, align: "end" as const, mono: true, width: "76px" }] : []),
        { label: copy.temperatureShort, align: "end", mono: true, width: "84px" },
      ],
      rows: document.records.slice(0, MAX_RECORD_ROWS).map((record) => [
        formatClock(record.time) ?? fallback,
        meters(record.distanceMeters) ?? fallback,
        formatSpeed(record.speed) ?? fallback,
        record.heartRate === undefined ? fallback : String(Math.round(record.heartRate)),
        record.cadence === undefined ? fallback : String(Math.round(record.cadence)),
        record.altitudeMeters === undefined ? fallback : `${Math.round(record.altitudeMeters)} m`,
        ...(hasPower ? [record.power === undefined ? fallback : `${Math.round(record.power)} W`] : []),
        temperature(record.temperature) ?? fallback,
      ]),
      note: document.records.length > MAX_RECORD_ROWS ? copy.hiddenRecords : undefined,
    });
    shell.viewport.append(createSection(copy.records, records.element, { headingLevel: 3 }));
    shell.onDispose(() => records.dispose());
  }

  if (document.laps.length > 0) {
    const laps = createDataTable({
      className: "anyfile-garmin-fit-viewer__laps",
      ariaLabel: copy.laps,
      columns: [
        { label: copy.lap, width: "56px", align: "end", mono: true },
        { label: copy.startTime, nowrap: true },
        { label: copy.elapsed, align: "end", mono: true, nowrap: true },
        { label: copy.distance, align: "end", mono: true, nowrap: true },
        { label: speedLabel, align: "end", mono: true, nowrap: true },
        { label: copy.avgHeartRate, align: "end", mono: true, width: "96px" },
        { label: copy.maxHeartRate, align: "end", mono: true, width: "96px" },
      ],
      rows: document.laps.map((entry) => [
        String(entry.index),
        formatDate(entry.startTime) ?? fallback,
        duration(entry.elapsedSeconds) ?? fallback,
        distance(entry.distanceMeters) ?? fallback,
        formatSpeed(entry.averageSpeed) ?? fallback,
        entry.averageHeartRate === undefined ? fallback : `${Math.round(entry.averageHeartRate)}`,
        entry.maxHeartRate === undefined ? fallback : `${Math.round(entry.maxHeartRate)}`,
      ]),
    });
    shell.viewport.append(createSection(copy.laps, laps.element, { headingLevel: 3 }));
    shell.onDispose(() => laps.dispose());
  }

  return { root: shell.root, dispose: () => shell.dispose() };
}
