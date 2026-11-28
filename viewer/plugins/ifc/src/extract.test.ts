// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AgentError, DEFAULT_READ_MAX_BYTES, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function createRoomContext() {
  const filePath = resolve(EXAMPLES, "room.ifc");
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, "room.ifc", filePath),
    file: new File([bytes], "room.ifc"),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("ifc ./extract compliance", () => {
  it("passes extractor compliance on room.ifc example", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "room.ifc",
        filePath: resolve(EXAMPLES, "room.ifc"),
        invalidBytes: new TextEncoder().encode("not an ifc file"),
        filter: "wall",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts STEP header fields, entity counts, and named elements", async () => {
    const context = createRoomContext();
    const inspected = await extractor.inspect(context);

    expect(inspected.metadata).toMatchObject({
      schema: "IFC4",
      fileName: "room.ifc",
      projectName: "Room fixture",
      originatingSystem: "Anyfile",
      totalEntities: 53,
      namedElementCount: 6,
    });

    const header = await extractor.read(context, { target: "header", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(header.contentType).toBe("json");
    expect(JSON.parse(header.content)).toMatchObject({
      schemas: ["IFC4"],
      name: "room.ifc",
      implementationLevel: "2;1",
    });

    const entities = await extractor.read(context, { target: "entities", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(entities.content).toContain("IFCBUILDINGELEMENTPROXY");

    const elements = await extractor.read(context, { target: "elements", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(elements.content).toContain("North wall");
    expect(elements.content).toContain("Floor");

    const proxies = await extractor.read(context, {
      target: "type:IFCBUILDINGELEMENTPROXY",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(proxies.contentType).toBe("text");
    expect(proxies.content).toContain("#26=IFCBUILDINGELEMENTPROXY");

    await expect(
      extractor.read(context, { target: "type:NO_SUCH_ENTITY", maxBytes: DEFAULT_READ_MAX_BYTES }),
    ).rejects.toMatchObject({ code: "target-not-found" } satisfies Partial<AgentError>);
  });
});
