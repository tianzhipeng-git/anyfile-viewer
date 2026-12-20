/** Crash dumps containing full memory images can reach hundreds of MiB; streams are read by range, never whole-file. */
export const MAX_FILE_BYTES = 512 * 1024 * 1024;
export const MAX_STREAMS = 256;
/** Upper bound for a single stream read; larger streams are parsed from their leading bytes and flagged as truncated. */
export const MAX_STREAM_BYTES = 4 * 1024 * 1024;
export const MAX_THREADS = 4096;
export const MAX_MODULES = 2048;
export const MAX_MEMORY_RANGES = 4096;
/** Module and thread names are read one string at a time; cap the count so huge dumps stay responsive. */
export const MAX_NAMES = 512;
export const MAX_NAME_BYTES = 1024;
