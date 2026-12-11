import { ViewerError } from "@anyfile/viewer-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import { runWorkerTask } from "./run-worker-task";

class MockWorker {
  terminated = false;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  posted: { request: unknown; transfer?: Transferable[] }[] = [];
  throwOnPost = false;

  postMessage(request: unknown, transfer?: Transferable[]) {
    if (this.throwOnPost) throw new Error("post failed");
    this.posted.push({ request, transfer });
  }

  terminate() {
    this.terminated = true;
  }

  reply(data: unknown) {
    this.onmessage?.(new MessageEvent("message", { data }));
  }

  fail() {
    this.onerror?.();
  }
}

function setup() {
  const worker = new MockWorker();
  const controller = new AbortController();
  return { worker, controller };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("runWorkerTask", () => {
  it("resolves the worker result envelope and terminates the worker", async () => {
    const { worker, controller } = setup();
    const pending = runWorkerTask<{ n: number }, number>({
      createWorker: () => worker as unknown as Worker,
      request: { n: 5 },
      signal: controller.signal,
    });
    expect(worker.posted[0].request).toEqual({ n: 5 });
    worker.reply({ result: 42 });
    await expect(pending).resolves.toBe(42);
    expect(worker.terminated).toBe(true);
  });

  it("forwards transferables to postMessage", async () => {
    const { worker, controller } = setup();
    const buffer = new ArrayBuffer(8);
    void runWorkerTask({
      createWorker: () => worker as unknown as Worker,
      request: {},
      transfer: [buffer],
      signal: controller.signal,
    });
    expect(worker.posted[0].transfer).toEqual([buffer]);
  });

  it("rejects the worker error envelope as ViewerError", async () => {
    const { worker, controller } = setup();
    const pending = runWorkerTask({
      createWorker: () => worker as unknown as Worker,
      request: {},
      signal: controller.signal,
    });
    worker.reply({ error: { code: "invalid-file", message: "boom" } });
    await expect(pending).rejects.toMatchObject({ code: "invalid-file", message: "boom" });
    expect(worker.terminated).toBe(true);
  });

  it("rejects on timeout and terminates the worker", async () => {
    vi.useFakeTimers();
    const { worker, controller } = setup();
    const pending = runWorkerTask({
      createWorker: () => worker as unknown as Worker,
      request: {},
      signal: controller.signal,
      timeoutMs: 1000,
    });
    vi.advanceTimersByTime(1000);
    await expect(pending).rejects.toBeInstanceOf(ViewerError);
    expect(worker.terminated).toBe(true);
  });

  it("rejects with AbortError when the signal aborts", async () => {
    const { worker, controller } = setup();
    const pending = runWorkerTask({
      createWorker: () => worker as unknown as Worker,
      request: {},
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(worker.terminated).toBe(true);
  });

  it("rejects pre-aborted signals without creating a worker", async () => {
    const worker = new MockWorker();
    const controller = new AbortController();
    controller.abort();
    await expect(
      runWorkerTask({ createWorker: () => worker as unknown as Worker, request: {}, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(worker.terminated).toBe(false);
  });

  it("rejects when the worker emits an error event", async () => {
    const { worker, controller } = setup();
    const pending = runWorkerTask({
      createWorker: () => worker as unknown as Worker,
      request: {},
      signal: controller.signal,
    });
    worker.fail();
    await expect(pending).rejects.toBeInstanceOf(ViewerError);
    expect(worker.terminated).toBe(true);
  });

  it("rejects an empty response envelope", async () => {
    const { worker, controller } = setup();
    const pending = runWorkerTask({
      createWorker: () => worker as unknown as Worker,
      request: {},
      signal: controller.signal,
    });
    worker.reply({});
    await expect(pending).rejects.toMatchObject({ code: "invalid-file" });
  });
});
