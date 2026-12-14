import * as duckdb from "@duckdb/duckdb-wasm/blocking";
import type { BinarySource } from "@anyfile/viewer-protocol";

type DuckDBModule = Parameters<duckdb.DuckDBRuntime["openFile"]>[0];

export interface ReadOnlySourceRuntime {
  readonly runtime: duckdb.DuckDBRuntime;
  bindSource(virtualName: string, source: BinarySource): void;
  clearSource(): void;
}

function getFileInfo(mod: DuckDBModule, fileId: number): duckdb.DuckDBFileInfo | null {
  const [status, dataPtr, dataLen] = duckdb.callSRet(
    mod,
    "duckdb_web_fs_get_file_info_by_id",
    ["number", "number"],
    [fileId, 0],
  );
  if (status !== 0 || dataLen === 0) return null;
  const raw = duckdb.readString(mod, dataPtr, dataLen);
  return JSON.parse(raw) as duckdb.DuckDBFileInfo;
}

/**
 * Custom read-only DuckDBRuntime backed by `BinarySource.readSync`.
 * Avoids `NODE_RUNTIME`'s `O_CREAT | O_RDWR` open flags and blocks all
 * writes and access to any path other than the single bound virtual file.
 */
export function createReadOnlySourceRuntime(): ReadOnlySourceRuntime {
  let boundName: string | undefined;
  let boundSource: BinarySource | undefined;
  const openHandles = new Map<number, BinarySource>();

  const denyWrite = (mod: DuckDBModule): void => {
    duckdb.failWith(mod, "Permission Error: read-only mode");
  };

  const runtime: duckdb.DuckDBRuntime = {
    ...duckdb.DEFAULT_RUNTIME,
    _udfFunctions: new Map(),

    getDefaultDataProtocol(): number {
      return duckdb.DuckDBDataProtocol.NODE_FS;
    },

    openFile(mod, fileId, flags) {
      try {
        const info = getFileInfo(mod, fileId);
        if (!info || info.dataProtocol !== duckdb.DuckDBDataProtocol.NODE_FS) {
          duckdb.failWith(mod, "Permission Error: unsupported data protocol");
          return 0 as unknown as void;
        }
        if (!boundSource || !boundName || (info.fileName !== boundName && info.dataUrl !== boundName)) {
          if (flags & duckdb.FileFlags.FILE_FLAGS_NULL_IF_NOT_EXISTS) {
            return 0 as unknown as void;
          }
          duckdb.failWith(mod, "Permission Error: external file access is disabled");
          return 0 as unknown as void;
        }
        if (flags & duckdb.FileFlags.FILE_FLAGS_WRITE) {
          denyWrite(mod);
          return 0 as unknown as void;
        }
        openHandles.set(fileId, boundSource);
        const ptr = mod._malloc(16);
        mod.HEAPF64[(ptr >> 3) + 0] = boundSource.size;
        mod.HEAPF64[(ptr >> 3) + 1] = 0;
        return ptr as unknown as void;
      } catch (error) {
        duckdb.failWith(mod, error instanceof Error ? error.message : String(error));
        return 0 as unknown as void;
      }
    },

    readFile(mod, fileId, bufferPtr, bytes, location) {
      const source = openHandles.get(fileId);
      if (!source) {
        duckdb.failWith(mod, `File ${fileId} is not open`);
        return 0;
      }
      try {
        if (bytes <= 0) return 0;
        const target = mod.HEAPU8.subarray(bufferPtr, bufferPtr + bytes);
        return source.readSync(location, target);
      } catch (error) {
        duckdb.failWith(mod, error instanceof Error ? error.message : String(error));
        return 0;
      }
    },

    closeFile(_mod, fileId) {
      openHandles.delete(fileId);
    },

    dropFile(_mod, pathPtr, pathLen) {
      const name = duckdb.readString(_mod, pathPtr, pathLen);
      if (name === boundName) {
        openHandles.clear();
      }
    },

    syncFile() {
      // Read-only: no-op
    },

    getLastFileModificationTime() {
      return 0;
    },

    checkFile(mod, pathPtr, pathLen) {
      if (!boundName) return false;
      const name = duckdb.readString(mod, pathPtr, pathLen);
      return name === boundName;
    },

    writeFile(mod) {
      denyWrite(mod);
      return 0;
    },

    truncateFile(mod) {
      denyWrite(mod);
    },

    removeFile(mod) {
      denyWrite(mod);
    },

    moveFile(mod) {
      denyWrite(mod);
    },

    createDirectory(mod) {
      denyWrite(mod);
    },

    removeDirectory(mod) {
      denyWrite(mod);
    },

    checkDirectory() {
      return false;
    },

    listDirectoryEntries() {
      return false;
    },

    glob(mod, pathPtr, pathLen) {
      if (!boundName) return;
      const pattern = duckdb.readString(mod, pathPtr, pathLen);
      if (pattern === boundName) {
        mod.ccall("duckdb_web_fs_glob_add_path", null, ["string"], [boundName]);
      }
    },
  };

  return {
    runtime,
    bindSource(virtualName: string, source: BinarySource) {
      openHandles.clear();
      boundName = virtualName;
      boundSource = source;
    },
    clearSource() {
      openHandles.clear();
      boundName = undefined;
      boundSource = undefined;
    },
  };
}
