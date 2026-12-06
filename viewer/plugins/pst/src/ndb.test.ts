import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { inflate } from "./ndb";

const signal = new AbortController().signal;

describe("4K page block inflate", () => {
  it("decompresses a block whose inflated size matches the declared size", async () => {
    const payload = new Uint8Array(4096).fill(0x41);
    const out = await inflate(new Uint8Array(deflateSync(payload)), 4096, signal);
    expect(out).toEqual(payload);
  });

  it("rejects and stops a stream that expands past the declared size", async () => {
    // A 1 MiB bomb declares a small inflated size; it must be cut off, not materialized.
    const bomb = new Uint8Array(1024 * 1024).fill(0x5a);
    await expect(inflate(new Uint8Array(deflateSync(bomb)), 4096, signal)).rejects.toMatchObject({ code: "invalid-file" });
  });

  it("rejects a stream that is shorter than the declared size", async () => {
    const short = new Uint8Array(100).fill(0x42);
    await expect(inflate(new Uint8Array(deflateSync(short)), 4096, signal)).rejects.toMatchObject({ code: "invalid-file" });
  });

  it("propagates abort while inflating", async () => {
    const controller = new AbortController();
    const pending = inflate(new Uint8Array(deflateSync(new Uint8Array(4096))), 4096, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});
