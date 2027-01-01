export type MeshWorkerErrorCode = "resource-limit" | "runtime-unavailable" | "invalid-file";

export interface SerializedWorkerError {
  readonly code: MeshWorkerErrorCode;
  readonly message?: string;
}

export function classifyWorkerError(error: unknown, isResourceLimit = false): SerializedWorkerError {
  const message = error instanceof Error && error.message ? error.message : undefined;
  if (isResourceLimit || error instanceof RangeError) {
    return { code: "resource-limit", message };
  }
  if (error instanceof ReferenceError) {
    return { code: "runtime-unavailable", message };
  }
  return { code: "invalid-file", message };
}
