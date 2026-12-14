import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { probeMbox } from "./probe";

const SAMPLE = readFileSync(resolve(process.cwd(), "examples/mailbox.mbox"));

function ctx(bytes: Uint8Array, name = "mailbox.mbox") {
  return { file: new File([new Uint8Array(bytes)], name), signal: new AbortController().signal };
}

describe("probeMbox", () => {
  it("recognises a real mbox archive", async () => {
    expect(await probeMbox(ctx(SAMPLE))).toBe(3);
  });

  it("rejects empty, plain text and non-mailbox files", async () => {
    expect(await probeMbox(ctx(new Uint8Array()))).toBe(0);
    expect(await probeMbox(ctx(new TextEncoder().encode("hello world\nnot a mailbox")))).toBe(0);
    expect(await probeMbox(ctx(new TextEncoder().encode("From something without a date or headers\njust a body")))).toBe(0);
  });

  it("does not treat a body-only 'From ' line as a mailbox", async () => {
    const body = "From times to times we meet\n\nThis is not a mailbox.";
    expect(await probeMbox(ctx(new TextEncoder().encode(body)))).toBe(0);
  });
});
