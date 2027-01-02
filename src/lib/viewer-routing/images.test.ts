import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findViewerRegistrations, resolveViewerRegistrations } from "@anyfile/viewer-protocol";
import { viewerRegistrations } from "../viewer-registrations";

describe("image and font routing", () => {
  it("routes native DICOM images before Hex and keeps metadata-only variants inspectable", async () => {
    for (const [name, level] of [["synthetic-multiframe.dcm", 3], ["synthetic-metadata-only.dcm", 1]] as const) {
      const file = new File([readFileSync(join(process.cwd(), "viewer/plugins/dicom/examples", name))], name.toUpperCase());
      const result = await resolveViewerRegistrations(file, viewerRegistrations, { signal: new AbortController().signal });
      expect(result.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
        .toEqual([["dicom", level], ["hex-viewer", 1]]);
    }
    const invalid = await resolveViewerRegistrations(new File(["not a DICOM file"], "bad.dcm"), viewerRegistrations, { signal: new AbortController().signal });
    expect(invalid.map(({ registration }) => registration.manifest.id)).toEqual(["hex-viewer"]);
  });

  it("orders raster, RAW, SVG and font candidates consistently", () => {
    for (const extension of ["ttf", "otf", "woff", "woff2"]) {
      expect(findViewerRegistrations(`brand.${extension}`, viewerRegistrations).map(({ manifest }) => manifest.id))
        .toEqual(["font-viewer", "hex-viewer"]);
    }
    expect(findViewerRegistrations("photo.avif", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["browser-image", "hex-viewer"]);
    expect(findViewerRegistrations("photo.jpg", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["dji-osmo", "gopro-max", "insta360", "browser-image", "hex-viewer"]);
    expect(findViewerRegistrations("photo.jxl", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["modern-raster", "hex-viewer"]);
    expect(findViewerRegistrations("photo.heic", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["modern-raster", "hex-viewer"]);
    expect(findViewerRegistrations("photo.heif", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["browser-image", "modern-raster", "hex-viewer"]);
    expect(findViewerRegistrations("photo.dng", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["insta360", "camera-raw", "hex-viewer"]);
    expect(findViewerRegistrations("photo.rw2", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["camera-raw", "hex-viewer"]);
    for (const extension of ["nrw", "sr2", "srf", "orf", "pef"]) {
      expect(findViewerRegistrations(`photo.${extension}`, viewerRegistrations).map(({ manifest }) => manifest.id))
        .toEqual(["camera-raw", "hex-viewer"]);
    }
    expect(findViewerRegistrations("scan.tiff", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["general-raster", "hex-viewer"]);
    expect(findViewerRegistrations("scan.tf8", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["general-raster", "hex-viewer"]);
    expect(findViewerRegistrations("slide.ome.tiff", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["general-raster", "hex-viewer"]);
    expect(findViewerRegistrations("map.geotiff", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["general-raster", "hex-viewer"]);
    expect(findViewerRegistrations("texture.vst", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["general-raster", "hex-viewer"]);
    expect(findViewerRegistrations("vector.svg", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["safe-svg", "ace-code-text", "hex-viewer"]);
    expect(findViewerRegistrations("vector.svgz", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["safe-svg", "hex-viewer"]);
    expect(findViewerRegistrations("render.exr", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["hdr-image", "hex-viewer"]);
    expect(findViewerRegistrations("studio.hdr", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["hdr-image", "hex-viewer"]);
    expect(findViewerRegistrations("sky.rgbe", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["hdr-image", "hex-viewer"]);
    expect(findViewerRegistrations("handoff.fig", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["design-source", "hex-viewer"]);
    expect(findViewerRegistrations("screens.sketch", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["design-source", "hex-viewer"]);
    expect(findViewerRegistrations("painting.ora", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["ora-krita", "hex-viewer"]);
    expect(findViewerRegistrations("painting.kra", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["ora-krita", "hex-viewer"]);
  });

  it("routes valid OpenEXR and Radiance HDR files to hdr-image and falls back to hex when disguised", async () => {
    const exr = new File([readFileSync(join(process.cwd(), "viewer/plugins/hdr-image/examples/all-half-values.exr"))], "scene.exr");
    const exrResolved = await resolveViewerRegistrations(exr, viewerRegistrations, { signal: new AbortController().signal });
    expect(exrResolved.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["hdr-image", 4], ["hex-viewer", 1]]);

    const hdr = new File([readFileSync(join(process.cwd(), "viewer/plugins/hdr-image/examples/studio-gradient.hdr"))], "env.hdr");
    const hdrResolved = await resolveViewerRegistrations(hdr, viewerRegistrations, { signal: new AbortController().signal });
    expect(hdrResolved.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["hdr-image", 4], ["hex-viewer", 1]]);

    const bad = await resolveViewerRegistrations(new File(["not an exr"], "disguised.exr"), viewerRegistrations, { signal: new AbortController().signal });
    expect(bad.map(({ registration }) => registration.manifest.id)).toEqual(["hex-viewer"]);
  });

  it("routes valid Figma .fig and Sketch .sketch files to design-source and falls back to hex when disguised", async () => {
    const fig = new File([readFileSync(join(process.cwd(), "viewer/plugins/design-source/examples/OpenFigs.fig"))], "handoff.fig");
    const figResolved = await resolveViewerRegistrations(fig, viewerRegistrations, { signal: new AbortController().signal });
    expect(figResolved.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["design-source", 3], ["hex-viewer", 1]]);

    const sketch = new File([readFileSync(join(process.cwd(), "viewer/plugins/design-source/examples/artboard-backgrounds.sketch"))], "screens.sketch");
    const sketchResolved = await resolveViewerRegistrations(sketch, viewerRegistrations, { signal: new AbortController().signal });
    expect(sketchResolved.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["design-source", 3], ["hex-viewer", 1]]);

    const badFig = await resolveViewerRegistrations(new File(["not a fig"], "disguised.fig"), viewerRegistrations, { signal: new AbortController().signal });
    expect(badFig.map(({ registration }) => registration.manifest.id)).toEqual(["hex-viewer"]);
  });

  it("routes real OpenRaster and Krita files to ora-krita and falls back to hex when disguised", async () => {
    for (const name of ["fill_outlines.ora", "Comics-USTemplate.kra"] as const) {
      const file = new File([readFileSync(join(process.cwd(), "viewer/plugins/ora-krita/examples", name))], name);
      const resolved = await resolveViewerRegistrations(file, viewerRegistrations, { signal: new AbortController().signal });
      expect(resolved.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
        .toEqual([["ora-krita", 3], ["hex-viewer", 1]]);
    }
    for (const name of ["disguised.ora", "disguised.kra"] as const) {
      const bad = await resolveViewerRegistrations(new File(["not a layered image"], name), viewerRegistrations, { signal: new AbortController().signal });
      expect(bad.map(({ registration }) => registration.manifest.id)).toEqual(["hex-viewer"]);
    }
  });

  it("routes valid NIfTI (.nii, .nii.gz) and NRRD (.nrrd) volumes to medical-volume before archive and hex", async () => {
    for (const name of ["brain-phantom.nii", "brain-phantom.nii.gz", "phantom-3d.nrrd"] as const) {
      const file = new File([readFileSync(join(process.cwd(), "viewer/plugins/medical-volume/examples", name))], name);
      const resolved = await resolveViewerRegistrations(file, viewerRegistrations, { signal: new AbortController().signal });
      expect(resolved[0]?.registration.manifest.id).toBe("medical-volume");
      expect(resolved[0]?.supportLevel).toBe(4);
    }

    const badNii = await resolveViewerRegistrations(new File(["not a nifti"], "disguised.nii"), viewerRegistrations, { signal: new AbortController().signal });
    expect(badNii.map(({ registration }) => registration.manifest.id)).toEqual(["hex-viewer"]);
  });

  it("routes valid DDS, KTX, and KTX2 textures to gpu-texture and falls back to hex when disguised", async () => {
    for (const name of [
      "checker-bc1-mipmaps.dds",
      "skybox-cubemap-rgba8.dds",
      "gradient-bc7.ktx2",
      "pattern-rgba8.ktx",
    ] as const) {
      const file = new File([readFileSync(join(process.cwd(), "viewer/plugins/gpu-texture/examples", name))], name);
      const resolved = await resolveViewerRegistrations(file, viewerRegistrations, { signal: new AbortController().signal });
      expect(resolved.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
        .toEqual([["gpu-texture", 4], ["hex-viewer", 1]]);
    }

    for (const name of ["disguised.dds", "disguised.ktx", "disguised.ktx2"] as const) {
      const bad = await resolveViewerRegistrations(new File(["not a gpu texture"], name), viewerRegistrations, { signal: new AbortController().signal });
      expect(bad.map(({ registration }) => registration.manifest.id)).toEqual(["hex-viewer"]);
    }
  });

  it("routes valid CorelDRAW (.cdr, .cmx) drawings to coreldraw and rejects disguised inputs", async () => {
    for (const name of ["fdo65220-2.cdr", "fdo65220-2-riff.cdr", "fdo63782-1.cmx"] as const) {
      const file = new File([readFileSync(join(process.cwd(), "viewer/plugins/coreldraw/examples", name))], name);
      const resolved = await resolveViewerRegistrations(file, viewerRegistrations, { signal: new AbortController().signal });
      expect(resolved[0]?.registration.manifest.id).toBe("coreldraw");
      expect(resolved[0]?.supportLevel).toBe(4);
    }

    const fakeCdr = await resolveViewerRegistrations(new File(["not a coreldraw file"], "disguised.cdr"), viewerRegistrations, {
      signal: new AbortController().signal,
    });
    expect(fakeCdr.map(({ registration }) => registration.manifest.id)).toEqual(["hex-viewer"]);
  });

  it("routes valid FITS files to fits and falls back to hex when disguised", async () => {
    for (const name of ["orion-nebula.fits", "star-catalog.fits"] as const) {
      const file = new File([readFileSync(join(process.cwd(), "viewer/plugins/fits/examples", name))], name);
      const resolved = await resolveViewerRegistrations(file, viewerRegistrations, { signal: new AbortController().signal });
      expect(resolved.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
        .toEqual([["fits", 3], ["hex-viewer", 1]]);
    }
    const bad = await resolveViewerRegistrations(new File(["not a fits file"], "disguised.fits"), viewerRegistrations, { signal: new AbortController().signal });
    expect(bad.map(({ registration }) => registration.manifest.id)).toEqual(["hex-viewer"]);
  });
});
