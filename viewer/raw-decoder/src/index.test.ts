// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import type { VendorAssets } from "@anyfile/viewer-protocol";

import { checkRawDimensions, LIBRAW_VENDOR_DIR, loadLibRawFromVendor, summarizeRawMetadata } from "./index";

describe("RAW metadata", () => {
  it("maps the camera fields exposed by libraw-wasm", () => {
    expect(summarizeRawMetadata({
      camera_make: " Canon ",
      camera_model: " EOS R5 ",
      width: 8192,
      height: 5464,
      iso_speed: 400,
    })).toEqual({ make: "Canon", model: "EOS R5", width: 8192, height: 5464, iso: 400 });
  });

  it("keeps full RAW development within the 64 MiPixel memory limit", () => {
    expect(checkRawDimensions(8_192, 8_192)).toBe(67_108_864);
    expect(() => checkRawDimensions(8_193, 8_192)).toThrow(/64-megapixel/);
  });
});

describe("loadLibRawFromVendor", () => {
  it("loads the vendored LibRaw Embind module in Node", async () => {
    const requested: string[] = [];
    const base = createNodeVendorAssets();
    const vendor: VendorAssets = {
      url: async (path) => {
        requested.push(path);
        return base.url(path);
      },
      bytes: async (path) => {
        requested.push(path);
        return base.bytes(path);
      },
    };

    const mod = await loadLibRawFromVendor(vendor);
    expect(requested).toEqual([`${LIBRAW_VENDOR_DIR}/libraw.js`, `${LIBRAW_VENDOR_DIR}/libraw.wasm`]);
    expect(typeof mod.LibRaw).toBe("function");
    const instance = new mod.LibRaw();
    instance.delete?.();
  }, 30_000);

  it("propagates vendor lookup errors", async () => {
    const failingVendor: VendorAssets = {
      url: async () => { throw new Error("missing libraw.js"); },
      bytes: async () => new Uint8Array(),
    };
    await expect(loadLibRawFromVendor(failingVendor)).rejects.toThrow("missing libraw.js");
  });
});
