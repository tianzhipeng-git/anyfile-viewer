/** Stream types defined by the MINIDUMP_STREAM_TYPE enumeration plus common extensions. */
const STREAM_NAMES: Readonly<Record<number, string>> = {
  0: "Unused",
  3: "ThreadList",
  4: "ModuleList",
  5: "MemoryList",
  6: "Exception",
  7: "SystemInfo",
  8: "ThreadExList",
  9: "Memory64List",
  10: "CommentA",
  11: "CommentW",
  12: "HandleData",
  13: "FunctionTable",
  14: "UnloadedModuleList",
  15: "MiscInfo",
  16: "MemoryInfoList",
  17: "ThreadInfoList",
  18: "HandleOperationList",
  19: "Token",
  20: "JavaScriptData",
  21: "SystemMemoryInfo",
  22: "ProcessVmCounters",
  23: "IptTrace",
  24: "ThreadNames",
};

export function describeStream(type: number): string {
  return STREAM_NAMES[type] ?? `Stream ${type}`;
}

const ARCHITECTURES: Readonly<Record<number, string>> = {
  0: "x86",
  5: "ARM",
  6: "Itanium",
  9: "x86-64",
  12: "ARM64",
};

export function describeArchitecture(code: number): string {
  return ARCHITECTURES[code] ?? `Unknown (${code})`;
}

const PLATFORMS: Readonly<Record<number, string>> = {
  0: "Win32s",
  1: "Windows 9x",
  2: "Windows NT",
  3: "Windows CE",
};

export function describePlatform(code: number): string {
  return PLATFORMS[code] ?? `Unknown (${code})`;
}

const SUITE_BITS: readonly (readonly [number, string])[] = [
  [0x0001, "Small Business"],
  [0x0002, "Enterprise"],
  [0x0004, "BackOffice"],
  [0x0008, "Communications"],
  [0x0010, "Terminal Services"],
  [0x0020, "Small Business Restricted"],
  [0x0040, "Appliance"],
  [0x0080, "Datacenter"],
  [0x0100, "Single User Terminal Services"],
  [0x0200, "Home"],
  [0x0400, "Blade"],
  [0x0800, "Embedded NT"],
  [0x1000, "Embedded Restricted"],
  [0x2000, "Embedded Restricted"],
  [0x4000, "Terminal Services App"],
];

export function describeSuite(mask: number): string {
  if (mask === 0) return "";
  const names = SUITE_BITS.filter(([bit]) => (mask & bit) !== 0).map(([, name]) => name);
  return names.length > 0 ? `${hex(mask)} (${names.join(", ")})` : hex(mask);
}

const WINDOWS_EXCEPTIONS: Readonly<Record<number, string>> = {
  0x40000015: "FATAL_APP_EXIT",
  0x80000003: "BREAKPOINT",
  0x80000004: "SINGLE_STEP",
  0xc0000005: "ACCESS_VIOLATION",
  0xc0000006: "IN_PAGE_ERROR",
  0xc0000008: "INVALID_HANDLE",
  0xc000000d: "INVALID_PARAMETER",
  0xc0000017: "NO_MEMORY",
  0xc000001d: "ILLEGAL_INSTRUCTION",
  0xc0000025: "NONCONTINUABLE_EXCEPTION",
  0xc0000026: "INVALID_DISPOSITION",
  0xc000008c: "ARRAY_BOUNDS_EXCEEDED",
  0xc000008d: "FLT_DENORMAL_OPERAND",
  0xc000008e: "FLT_DIVIDE_BY_ZERO",
  0xc000008f: "FLT_INEXACT_RESULT",
  0xc0000090: "FLT_INVALID_OPERATION",
  0xc0000091: "FLT_OVERFLOW",
  0xc0000092: "FLT_STACK_CHECK",
  0xc0000093: "FLT_UNDERFLOW",
  0xc0000094: "INT_DIVIDE_BY_ZERO",
  0xc0000095: "INT_OVERFLOW",
  0xc0000096: "PRIV_INSTRUCTION",
  0xc00000fd: "STACK_OVERFLOW",
  0xc0000135: "DLL_NOT_FOUND",
  0xc0000139: "ENTRYPOINT_NOT_FOUND",
  0xc0000142: "DLL_INIT_FAILED",
  0xc0000374: "HEAP_CORRUPTION",
  0xc0000409: "STACK_BUFFER_OVERRUN",
  0xc0000420: "ASSERTION_FAILURE",
  0xc0000602: "FAIL_FAST_EXCEPTION",
  0xe06d7363: "MSVC_CPP_EXCEPTION",
};

/** Breakpad stores POSIX signal numbers for Linux and macOS dumps, and 0xFFFFFFFF for on-demand dumps. */
const SIGNALS: readonly string[] = [
  "SIGHUP", "SIGINT", "SIGQUIT", "SIGILL", "SIGTRAP", "SIGABRT", "SIGBUS", "SIGFPE",
  "SIGKILL", "SIGUSR1", "SIGSEGV", "SIGUSR2", "SIGPIPE", "SIGALRM", "SIGTERM",
];

export function describeExceptionCode(code: number): string {
  if (code === 0xffffffff) return "DUMP_REQUESTED";
  return WINDOWS_EXCEPTIONS[code] ?? SIGNALS[code - 1] ?? "";
}

const FILETIME_EPOCH_OFFSET_MS = 11_644_473_600_000;

export function formatFiletime(value: bigint): string {
  const milliseconds = Number(value / 10_000n) - FILETIME_EPOCH_OFFSET_MS;
  return Number.isFinite(milliseconds) && milliseconds > 0 ? new Date(milliseconds).toISOString() : "";
}

export function formatEpochSeconds(value: number): string {
  return value > 0 ? new Date(value * 1000).toISOString() : "";
}

export function hex(value: number | bigint, minDigits = 0): string {
  const text = value.toString(16);
  return `0x${text.padStart(minDigits, "0")}`;
}
