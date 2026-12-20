export interface MinidumpStream {
  readonly type: number;
  readonly name: string;
  readonly size: number;
  readonly rva: number;
}

export interface MinidumpModule {
  readonly base: string;
  readonly size: number;
  readonly name: string;
  readonly timestamp: string;
  readonly version: string;
}

export interface MinidumpThread {
  readonly id: number;
  readonly name: string;
  readonly suspendCount: number;
  readonly priority: number;
  readonly teb: string;
  readonly stackStart: string;
  readonly stackSize: number;
}

export interface MinidumpException {
  readonly threadId: number;
  readonly code: string;
  readonly codeName: string;
  readonly flags: string;
  readonly address: string;
  readonly parameters: readonly string[];
}

export interface MinidumpSystem {
  readonly architecture: string;
  readonly processorLevel: number;
  readonly processorRevision: string;
  readonly processors: number;
  readonly platform: string;
  readonly osVersion: string;
  readonly build: number;
  readonly servicePack: string;
  readonly suite: string;
}

export interface MinidumpProcess {
  readonly pid: number;
  readonly createTime: string;
  readonly userTime: string;
  readonly kernelTime: string;
}

export interface MinidumpMemoryRange {
  readonly start: string;
  readonly size: number;
  readonly dataOffset: string;
}

export interface MinidumpMemoryMap {
  readonly regions: number;
  readonly committedBytes: number;
  readonly truncated: boolean;
}

export interface MinidumpReport {
  readonly fileSize: number;
  readonly version: string;
  readonly implementation: number;
  readonly timestamp: string;
  readonly flags: string;
  readonly streams: readonly MinidumpStream[];
  readonly system?: MinidumpSystem;
  readonly process?: MinidumpProcess;
  readonly exception?: MinidumpException;
  readonly threads: readonly MinidumpThread[];
  readonly threadCount: number;
  readonly threadsTruncated: boolean;
  readonly modules: readonly MinidumpModule[];
  readonly moduleCount: number;
  readonly modulesTruncated: boolean;
  readonly memoryRanges: readonly MinidumpMemoryRange[];
  readonly memoryRangeCount: number;
  readonly memoryRangesTruncated: boolean;
  readonly memoryMap?: MinidumpMemoryMap;
  readonly notices: readonly string[];
}
