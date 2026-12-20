import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { validateManifest, type Locale } from "@anyfile/viewer-protocol";
import { createViewerTestContext, type ViewerTestContext } from "@anyfile/viewer-test";

import { fitCrc } from "./fit";
import { garminFitViewer } from "./index";
import { garminFitManifest } from "./manifest";
import { MAX_FIT_BYTES } from "./parse";

const HERE = dirname(fileURLToPath(import.meta.url));
const SAMPLE = new Uint8Array(readFileSync(join(HERE, "../examples/running-45min.fit")));

const contexts: ViewerTestContext[] = [];

function contextFor(contents: BlobPart | Uint8Array, name = "running-45min.fit", locale: Locale = "en") {
  const test = createViewerTestContext(new File([contents instanceof Uint8Array ? contents.slice().buffer as ArrayBuffer : contents], name));
  contexts.push(test);
  return { ...test, context: { ...test.context, locale } };
}

/** A FIT file that only carries a file_id message, like a device settings export. */
function fileIdOnlyFile(type = 2) {
  const body = [0x40, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, type];
  const header = new Uint8Array(14);
  header[0] = 14;
  header[1] = 0x10;
  new DataView(header.buffer).setUint32(4, body.length, true);
  header.set(new TextEncoder().encode(".FIT"), 8);
  const payload = new Uint8Array([...header, ...body]);
  const crc = fitCrc(payload, 0, payload.length);
  const file = new Uint8Array(payload.length + 2);
  file.set(payload, 0);
  new DataView(file.buffer).setUint16(payload.length, crc, true);
  return file;
}

function recordRows(test: ViewerTestContext) {
  return [...test.container.querySelectorAll(".anyfile-garmin-fit-viewer__records tbody tr")]
    .filter((row) => !row.querySelector(".anyfile-inspector__note"));
}

afterEach(() => {
  for (const context of contexts.splice(0)) context.cleanup();
});

describe("garmin-fit manifest", () => {
  it("publishes a valid manifest claiming only .fit", () => {
    expect(() => validateManifest(garminFitManifest)).not.toThrow();
    expect(garminFitViewer.manifest.id).toBe("garmin-fit");
    expect(garminFitManifest.formats.flatMap((format) => format.extensions)).toEqual([".fit"]);
  });
});

describe("garmin-fit viewer", () => {
  it("renders the activity summary, record table and laps from the real sample", async () => {
    const test = contextFor(SAMPLE);
    const reportPreview = vi.fn();
    const controller = await garminFitViewer.open({ ...test.context, reportPreview });
    const text = test.container.textContent ?? "";

    expect(text).toContain("Forerunner 255");
    expect(text).toContain("Running");
    expect(text).toContain("7.45 km");
    expect(text).toContain("44:59");
    expect(text).toContain("152 bpm");
    expect(recordRows(test)).toHaveLength(2000);
    expect(test.container.querySelectorAll(".anyfile-garmin-fit-viewer__laps tbody tr")).toHaveLength(5);
    expect(text).toContain("only the first 2000 are shown");
    expect(test.progress.at(-1)?.stage).toBe("ready");
    expect(reportPreview).toHaveBeenCalledExactlyOnceWith({ outcome: "success", kind: "structure" });

    await controller.dispose();
    await controller.dispose();
    expect(test.container.childElementCount).toBe(0);
    expect(test.outside.dataset.viewerTestOutside).toBe("untouched");
  });

  it("localizes the overview in Chinese", async () => {
    const test = contextFor(SAMPLE, "running-45min.fit", "zh-CN");
    const controller = await garminFitViewer.open(test.context);
    expect(test.container.textContent).toContain("运动摘要");
    expect(test.container.textContent).toContain("记录点");
    await controller.dispose();
  });

  it("keeps the activity readable when the trailing checksum is damaged", async () => {
    const damaged = SAMPLE.slice();
    damaged[damaged.length - 1] ^= 0xff;
    const test = contextFor(damaged);
    const controller = await garminFitViewer.open(test.context);
    expect(test.container.textContent).toContain("trailing checksum does not match");
    expect(recordRows(test)).toHaveLength(2000);
    await controller.dispose();
  });

  it("shows a notice instead of an empty table for files without records", async () => {
    const test = contextFor(fileIdOnlyFile(), "settings.fit");
    const controller = await garminFitViewer.open(test.context);
    expect(test.container.textContent).toContain("no record messages");
    expect(test.container.textContent).toContain("Settings");
    await controller.dispose();
  });

  it("rejects foreign and truncated files without leaving DOM behind", async () => {
    const foreign = contextFor(new TextEncoder().encode("plain text, certainly not FIT"), "bad.fit");
    await expect(garminFitViewer.open(foreign.context)).rejects.toMatchObject({ code: "invalid-file" });
    expect(foreign.container.childElementCount).toBe(0);

    const truncated = contextFor(SAMPLE.slice(0, 512), "cut.fit", "zh-CN");
    await expect(garminFitViewer.open(truncated.context)).rejects.toMatchObject({
      code: "invalid-file",
      message: expect.stringContaining("FIT"),
    });
    expect(truncated.container.childElementCount).toBe(0);
  });

  it("rejects oversized files before reading them", async () => {
    const oversized = {
      name: "huge.fit",
      size: MAX_FIT_BYTES + 1,
      slice() {
        throw new Error("the viewer must not read an oversized file");
      },
    } as unknown as File;
    const test = createViewerTestContext(oversized);
    contexts.push(test);
    await expect(garminFitViewer.open(test.context)).rejects.toMatchObject({ code: "resource-limit" });
    expect(test.container.childElementCount).toBe(0);
  });

  it("disposes an active view when aborted after opening", async () => {
    const test = contextFor(SAMPLE);
    await garminFitViewer.open(test.context);
    expect(test.container.childElementCount).toBe(1);
    test.abortController.abort();
    expect(test.container.childElementCount).toBe(0);
  });

  it("honours an abort during opening", async () => {
    const test = contextFor(SAMPLE);
    test.abortController.abort();
    await expect(garminFitViewer.open(test.context)).rejects.toMatchObject({ name: "AbortError" });
    expect(test.container.childElementCount).toBe(0);
  });
});
