import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { probeCadExchange } from "./probe";

function example(name: string) {
  return new File([readFileSync(join(__dirname, "../examples", name))], name);
}

describe("cad-exchange real samples", () => {
  it("recognizes the STEP AP214 pump manifold as STEP content", async () => {
    const file = example("pump-manifold.step");
    await expect(
      probeCadExchange({ file, signal: new AbortController().signal }),
    ).resolves.toBe(3);
    const header = new TextDecoder().decode(
      new Uint8Array(readFileSync(join(__dirname, "../examples/pump-manifold.step")).subarray(0, 64)),
    );
    expect(header).toContain("ISO-10303-21;");
  });
});
