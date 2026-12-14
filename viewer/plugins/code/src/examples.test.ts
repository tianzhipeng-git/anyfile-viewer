import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readBlob } from "@anyfile/viewer-protocol";

import { modeForFileName } from "./modes";
import { probeCode } from "./probe";

function example(name: string) {
  return new File([readFileSync(join(__dirname, "../examples", name))], name);
}

describe("code real samples", () => {
  it("probes the Python source as main content and reads it back exactly", async () => {
    const file = example("sample.py");
    await expect(
      probeCode({ file, signal: new AbortController().signal }),
    ).resolves.toBe(3);
    const text = new TextDecoder().decode(await readBlob(file, new AbortController().signal));
    expect(text).toContain("def median(values: list[float]) -> float:");
    expect(text.split("\n")).toHaveLength(23);
    expect(modeForFileName("sample.py")).toBe("python");
  });

  it("probes and highlights the JSON config", async () => {
    const file = example("sample.json");
    await expect(
      probeCode({ file, signal: new AbortController().signal }),
    ).resolves.toBe(3);
    const text = new TextDecoder().decode(await readBlob(file, new AbortController().signal));
    expect(JSON.parse(text)).toMatchObject({ name: "anyfile-example", private: true });
    expect(modeForFileName("sample.json")).toBe("json");
  });

  it("routes the extensionless Dockerfile by file name", async () => {
    const file = example("Dockerfile");
    await expect(
      probeCode({ file, signal: new AbortController().signal }),
    ).resolves.toBe(3);
    const text = new TextDecoder().decode(await readBlob(file, new AbortController().signal));
    expect(text).toContain("FROM oven/bun:1 AS build");
  });
});
