/** Message and field metadata for the FIT messages this viewer surfaces. */

export const FIT_GLOBAL_MESSAGES = {
  fileId: 0,
  session: 18,
  lap: 19,
  record: 20,
  event: 21,
  deviceInfo: 23,
  activity: 34,
} as const;

interface FieldMeta {
  readonly name: string;
  /** FIT profile scale and offset: display value = raw / scale - offset. */
  readonly scale?: number;
  readonly offset?: number;
}

/** Field numbers come from the FIT profile; scale/offset mirror the profile definitions. */
export const MESSAGE_FIELDS: Readonly<Record<number, Readonly<Record<number, FieldMeta>>>> = {
  [FIT_GLOBAL_MESSAGES.fileId]: {
    0: { name: "type" },
    1: { name: "manufacturer" },
    2: { name: "product" },
    3: { name: "serial_number" },
    4: { name: "time_created" },
    8: { name: "product_name" },
  },
  [FIT_GLOBAL_MESSAGES.session]: {
    253: { name: "timestamp" },
    2: { name: "start_time" },
    5: { name: "sport" },
    6: { name: "sub_sport" },
    7: { name: "total_elapsed_time", scale: 1000 },
    8: { name: "total_timer_time", scale: 1000 },
    9: { name: "total_distance", scale: 100 },
    11: { name: "total_calories" },
    14: { name: "avg_speed", scale: 1000 },
    15: { name: "max_speed", scale: 1000 },
    16: { name: "avg_heart_rate" },
    17: { name: "max_heart_rate" },
    18: { name: "avg_cadence" },
    19: { name: "max_cadence" },
    20: { name: "avg_power" },
    21: { name: "max_power" },
    22: { name: "total_ascent" },
    23: { name: "total_descent" },
    26: { name: "num_laps" },
    34: { name: "normalized_power" },
    57: { name: "avg_temperature" },
    64: { name: "min_heart_rate" },
  },
  [FIT_GLOBAL_MESSAGES.lap]: {
    253: { name: "timestamp" },
    2: { name: "start_time" },
    7: { name: "total_elapsed_time", scale: 1000 },
    8: { name: "total_timer_time", scale: 1000 },
    9: { name: "total_distance", scale: 100 },
    11: { name: "total_calories" },
    13: { name: "avg_speed", scale: 1000 },
    14: { name: "max_speed", scale: 1000 },
    15: { name: "avg_heart_rate" },
    16: { name: "max_heart_rate" },
    17: { name: "avg_cadence" },
    18: { name: "max_cadence" },
    19: { name: "avg_power" },
    21: { name: "total_ascent" },
    22: { name: "total_descent" },
  },
  [FIT_GLOBAL_MESSAGES.record]: {
    253: { name: "timestamp" },
    0: { name: "position_lat", scale: 11930464.711111112 },
    1: { name: "position_long", scale: 11930464.711111112 },
    2: { name: "altitude", scale: 5, offset: 500 },
    3: { name: "heart_rate" },
    4: { name: "cadence" },
    5: { name: "distance", scale: 100 },
    6: { name: "speed", scale: 1000 },
    7: { name: "power" },
    13: { name: "temperature" },
    73: { name: "enhanced_speed", scale: 1000 },
    78: { name: "enhanced_altitude", scale: 5, offset: 500 },
  },
  [FIT_GLOBAL_MESSAGES.event]: {
    253: { name: "timestamp" },
    0: { name: "event" },
    1: { name: "event_type" },
  },
  [FIT_GLOBAL_MESSAGES.deviceInfo]: {
    253: { name: "timestamp" },
    0: { name: "device_index" },
    2: { name: "manufacturer" },
    3: { name: "serial_number" },
    4: { name: "product" },
    5: { name: "software_version", scale: 100 },
    10: { name: "battery_voltage", scale: 256 },
    27: { name: "product_name" },
  },
  [FIT_GLOBAL_MESSAGES.activity]: {
    253: { name: "timestamp" },
    1: { name: "num_sessions" },
    2: { name: "type" },
    3: { name: "event" },
    4: { name: "event_type" },
  },
};

export function messageName(global: number): string {
  for (const [name, value] of Object.entries(FIT_GLOBAL_MESSAGES)) {
    if (value === global) return name;
  }
  return `message_${global}`;
}
