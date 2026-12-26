/** Display model shared by the web viewer and `./extract`. */

export interface FitFileId {
  readonly type?: string;
  readonly manufacturer?: string;
  readonly product?: string;
  readonly serialNumber?: string;
  readonly created?: Date;
}

export interface FitDevice {
  readonly index?: number;
  readonly manufacturer?: string;
  readonly product?: string;
  readonly serialNumber?: string;
  readonly softwareVersion?: number;
  readonly batteryVoltage?: number;
  readonly timestamp?: Date;
}

export interface FitSession {
  readonly sport?: string;
  readonly subSport?: string;
  readonly startTime?: Date;
  readonly elapsedSeconds?: number;
  readonly timerSeconds?: number;
  readonly distanceMeters?: number;
  readonly calories?: number;
  readonly averageSpeed?: number;
  readonly maxSpeed?: number;
  readonly averageHeartRate?: number;
  readonly maxHeartRate?: number;
  readonly minHeartRate?: number;
  readonly averageCadence?: number;
  readonly maxCadence?: number;
  readonly averagePower?: number;
  readonly maxPower?: number;
  readonly normalizedPower?: number;
  readonly ascentMeters?: number;
  readonly descentMeters?: number;
  readonly averageTemperature?: number;
  readonly lapCount?: number;
}

export interface FitLap {
  readonly index: number;
  readonly startTime?: Date;
  readonly elapsedSeconds?: number;
  readonly timerSeconds?: number;
  readonly distanceMeters?: number;
  readonly calories?: number;
  readonly averageSpeed?: number;
  readonly maxSpeed?: number;
  readonly averageHeartRate?: number;
  readonly maxHeartRate?: number;
  readonly averageCadence?: number;
  readonly maxCadence?: number;
  readonly averagePower?: number;
  readonly ascentMeters?: number;
  readonly descentMeters?: number;
}

export interface FitRecord {
  readonly time?: Date;
  readonly distanceMeters?: number;
  readonly speed?: number;
  readonly heartRate?: number;
  readonly cadence?: number;
  readonly power?: number;
  readonly altitudeMeters?: number;
  readonly temperature?: number;
}

export interface FitEvent {
  readonly time?: Date;
  readonly event?: string;
  readonly eventType?: string;
}

export interface FitMessageCount {
  readonly name: string;
  readonly count: number;
}

export interface FitDocument {
  readonly protocolVersion: string;
  readonly profileVersion: number;
  readonly integrityVerified: boolean;
  readonly fileId?: FitFileId;
  readonly devices: readonly FitDevice[];
  readonly sessions: readonly FitSession[];
  readonly laps: readonly FitLap[];
  readonly records: readonly FitRecord[];
  readonly events: readonly FitEvent[];
  readonly messageCounts: readonly FitMessageCount[];
  readonly totalMessages: number;
}
