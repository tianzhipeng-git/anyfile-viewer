import { afterEach, expect, it, vi } from "vitest";
import { ViewerError } from "@anyfile/viewer-protocol";
import { parseInMeshWorker } from "./mesh-client";
import { classifyWorkerError } from "./worker-error";

class FakeMeshWorker {
  static current: FakeMeshWorker;
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  terminate = vi.fn();
  postMessage = vi.fn();
  constructor() {
    FakeMeshWorker.current = this;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("transfers ArrayBuffer input and terminates after completion", async () => {
  vi.stubGlobal("Worker", FakeMeshWorker);
  const bytes = new ArrayBuffer(8);
  const pending = parseInMeshWorker("off", bytes, new AbortController().signal);
  const worker = FakeMeshWorker.current;
  expect(worker.postMessage).toHaveBeenCalledWith({ type: "parse", format: "off", bytes }, [bytes]);
  worker.onmessage!({ data: { type: "done", result: { positions: new Float32Array(0), indices: new Uint32Array(0) } } });
  await expect(pending).resolves.toEqual({ positions: new Float32Array(0), indices: new Uint32Array(0) });
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it("passes Blob input without copying to ArrayBuffer", async () => {
  vi.stubGlobal("Worker", FakeMeshWorker);
  const blob = new Blob(["v 0 0 0\n"]);
  const pending = parseInMeshWorker("obj", blob, new AbortController().signal);
  const worker = FakeMeshWorker.current;
  expect(worker.postMessage).toHaveBeenCalledWith({ type: "parse", format: "obj", source: blob });
  worker.onmessage!({ data: { type: "done", result: { primitives: [], mtllibs: [] } } });
  await expect(pending).resolves.toEqual({ primitives: [], mtllibs: [] });
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it("resolves external buffer requests for glTF inside the worker protocol", async () => {
  vi.stubGlobal("Worker", FakeMeshWorker);
  const bin = new ArrayBuffer(16);
  const resolveBuffer = vi.fn(async () => bin);
  const pending = parseInMeshWorker("gltf", new Blob(["{}"]), new AbortController().signal, { resolveBuffer });
  const worker = FakeMeshWorker.current;
  worker.onmessage!({ data: { type: "need-buffer", id: 7, uri: "tetra.bin" } });
  await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledWith({ type: "buffer", id: 7, bytes: bin }, [bin]));
  worker.onmessage!({ data: { type: "done", result: { geometries: [] } } });
  await expect(pending).resolves.toEqual({ geometries: [] });
  expect(resolveBuffer).toHaveBeenCalledWith("tetra.bin");
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it("terminates worker on abort and timeout", async () => {
  vi.stubGlobal("Worker", FakeMeshWorker);
  const controller = new AbortController();
  const aborted = parseInMeshWorker("ply", new Blob([]), controller.signal);
  const w1 = FakeMeshWorker.current;
  controller.abort();
  await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
  expect(w1.terminate).toHaveBeenCalledOnce();
  expect(w1.onmessage).toBeNull();

  vi.useFakeTimers();
  const timedOut = expect(parseInMeshWorker("obj", new Blob([]), new AbortController().signal)).rejects.toBeInstanceOf(RangeError);
  const w2 = FakeMeshWorker.current;
  await vi.advanceTimersByTimeAsync(120_000);
  await timedOut;
  expect(w2.terminate).toHaveBeenCalledOnce();
});

it.each(["invalid-file", "resource-limit"])("maps worker %s errors and terminates", async (code) => {
  vi.stubGlobal("Worker", FakeMeshWorker);
  const pending = parseInMeshWorker("obj", new Blob([]), new AbortController().signal);
  FakeMeshWorker.current.onmessage!({ data: { type: "error", code } });
  await expect(pending).rejects.toBeInstanceOf(code === "resource-limit" ? RangeError : Error);
  expect(FakeMeshWorker.current.terminate).toHaveBeenCalledOnce();
});

it("does not downgrade ReferenceError to invalid-file", async () => {
  expect(classifyWorkerError(new ReferenceError("window is not defined"))).toEqual({
    code: "runtime-unavailable",
    message: "window is not defined",
  });
  expect(classifyWorkerError(new RangeError("too large"))).toEqual({
    code: "resource-limit",
    message: "too large",
  });
  expect(classifyWorkerError(new TypeError("malformed field"))).toEqual({
    code: "invalid-file",
    message: "malformed field",
  });

  vi.stubGlobal("Worker", FakeMeshWorker);
  const pending = parseInMeshWorker("obj", new Blob([]), new AbortController().signal);
  FakeMeshWorker.current.onmessage!({
    data: { type: "error", code: "runtime-unavailable", message: "window is not defined" },
  });
  await expect(pending).rejects.toMatchObject({
    name: "ViewerError",
    code: "runtime-unavailable",
    message: "window is not defined",
  });
  expect(FakeMeshWorker.current.terminate).toHaveBeenCalledOnce();

  const crashed = parseInMeshWorker("obj", new Blob([]), new AbortController().signal);
  FakeMeshWorker.current.onerror!();
  await expect(crashed).rejects.toBeInstanceOf(ViewerError);
  await expect(crashed).rejects.toMatchObject({ code: "runtime-unavailable" });
});
