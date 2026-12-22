// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ViewerError, type WorkspaceEntry, type WorkspaceReader } from "@anyfile/viewer-protocol";
import {
  assertReadsWithin,
  createTrackedFile,
  createViewerTestContext,
  expectPreviewReported,
} from "@anyfile/viewer-test";
import {
  findActiveCues,
  MAX_SUBTITLE_BYTES,
  parseSubtitleBytes,
  SUBTITLE_PROBE_BYTES,
} from "@anyfile/viewer-rendering/subtitles";
import {
  attachMediaSubtitles,
  discoverWorkspaceSubtitles,
} from "@anyfile/viewer-rendering/media-subtitles";

import { subtitleViewer } from "./index";
import { probeSubtitle } from "./probe";

function fixtureBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(`examples/${name}`));
}

function fixtureFile(name: string): File {
  return new File([fixtureBytes(name).slice()], name);
}

function makeWorkspace(files: Record<string, File>): WorkspaceReader {
  const entries = Object.keys(files).map((relativePath): WorkspaceEntry => {
    const slash = relativePath.lastIndexOf("/");
    const name = slash >= 0 ? relativePath.slice(slash + 1) : relativePath;
    return { name, relativePath, kind: "file" };
  });
  return {
    async open(relativePath) {
      return files[relativePath] ?? null;
    },
    async *list(relativeDirectory = "") {
      const prefix = relativeDirectory ? `${relativeDirectory.replace(/\/+$/, "")}/` : "";
      for (const entry of entries) {
        if (!entry.relativePath.startsWith(prefix)) continue;
        const rest = entry.relativePath.slice(prefix.length);
        if (!rest.includes("/")) yield entry;
      }
    },
  };
}

describe("subtitle parser & probe", () => {
  it("probes all real subtitle fixtures and rejects binary VobSub", async () => {
    for (const name of ["sample.srt", "sample.vtt", "sample.ass", "sample.lrc", "sample.sbv", "sample.ttml"]) {
      const tracked = createTrackedFile(fixtureBytes(name), name);
      const level = await probeSubtitle({ file: tracked.file, signal: new AbortController().signal });
      expect(level, name).toBe(4);
      assertReadsWithin(tracked.reads, [{ start: 0, end: SUBTITLE_PROBE_BYTES }]);
    }

    const vobsub = fixtureFile("disguised-vobsub.sub");
    expect(await probeSubtitle({ file: vobsub, signal: new AbortController().signal })).toBe(0);

    const plainText = new File(["Just a random note without timestamps.\n"], "notes.srt");
    expect(await probeSubtitle({ file: plainText, signal: new AbortController().signal })).toBe(0);
  });

  it("parses SRT, VTT, ASS, LRC, SBV, MicroDVD, TTML and UTF-16 BOM accurately", () => {
    const srt = parseSubtitleBytes(fixtureBytes("sample.srt"), "sample.srt");
    expect(srt.format).toBe("srt");
    expect(srt.cues).toHaveLength(3);
    expect(srt.cues[0]?.text).toBe("Welcome to Anyfile\nLocal subtitle preview.");
    expect(srt.cues[1]?.text).toContain("formatting stripped cleanly.");

    const vtt = parseSubtitleBytes(fixtureBytes("sample.vtt"), "sample.vtt");
    expect(vtt.format).toBe("vtt");
    expect(vtt.title).toBe("Sample Captions");
    expect(vtt.cues).toHaveLength(2);
    expect(vtt.cues[0]?.speaker).toBe("Alice");
    expect(vtt.cues[1]?.speaker).toBe("Bob");

    const ass = parseSubtitleBytes(fixtureBytes("sample.ass"), "sample.ass");
    expect(ass.format).toBe("ass");
    expect(ass.title).toBe("Anyfile ASS Sample");
    expect(ass.cues).toHaveLength(2);
    expect(ass.cues[0]?.speaker).toBe("Narrator");
    expect(ass.cues[0]?.text).toBe("Opening line\nwith a line break.");
    expect(ass.cues[1]?.text).toBe("Action! Comma, inside dialogue.");

    const lrc = parseSubtitleBytes(fixtureBytes("sample.lrc"), "sample.lrc");
    expect(lrc.format).toBe("lrc");
    expect(lrc.title).toBe("Local Dawn");
    expect(lrc.cues).toHaveLength(4);
    expect(lrc.cues[1]?.text).toBe("Repeated chorus line");
    expect(lrc.cues[3]?.startSeconds).toBeCloseTo(12, 2);

    const ttml = parseSubtitleBytes(fixtureBytes("sample.ttml"), "sample.ttml");
    expect(ttml.format).toBe("ttml");
    expect(ttml.title).toBe("Anyfile TTML Sample");
    expect(ttml.cues).toHaveLength(2);
    expect(ttml.cues[1]?.endSeconds).toBeCloseTo(6.5, 2);

    const microDvd = parseSubtitleBytes(
      new TextEncoder().encode("{1}{1}25\n{25}{75}First|Line\n"),
      "clip.sub",
    );
    expect(microDvd.format).toBe("sub");
    expect(microDvd.cues).toHaveLength(1);
    expect(microDvd.cues[0]?.startSeconds).toBe(1);
    expect(microDvd.cues[0]?.endSeconds).toBe(3);
    expect(microDvd.cues[0]?.text).toBe("First\nLine");

    const srtStr = "1\n00:00:01,000 --> 00:00:02,000\nUTF-16 Cue\n";
    const utf16 = new Uint8Array(2 + srtStr.length * 2);
    utf16[0] = 0xff;
    utf16[1] = 0xfe;
    for (let i = 0; i < srtStr.length; i += 1) {
      utf16[2 + i * 2] = srtStr.charCodeAt(i) & 0xff;
      utf16[2 + i * 2 + 1] = srtStr.charCodeAt(i) >> 8;
    }
    const decoded = parseSubtitleBytes(utf16, "utf16.srt");
    expect(decoded.cues[0]?.text).toBe("UTF-16 Cue");

    expect(findActiveCues(srt.cues, 1.0).map((c) => c.index)).toEqual([1]);
    expect(findActiveCues(srt.cues, 3.0)).toEqual([]);
    expect(findActiveCues(srt.cues, 4.0).map((c) => c.index)).toEqual([2]);
  });
});

describe("subtitleViewer UI & lifecycle", () => {
  it("renders cues, filters, switches tabs, reports preview, and disposes cleanly", async () => {
    const file = fixtureFile("sample.vtt");
    const test = createViewerTestContext(file);
    const controller = await subtitleViewer.open({ ...test.context, locale: "en" });

    expectPreviewReported(test, ["structure"]);
    expect(test.container.textContent).toContain("Hello from WebVTT!");
    expect(test.container.textContent).toContain("Alice");

    const filterInput = test.container.querySelector("input") as HTMLInputElement | null;
    expect(filterInput).not.toBeNull();
    filterInput!.value = "Bob";
    filterInput!.dispatchEvent(new Event("input"));
    expect(test.container.textContent).toContain("Speaker tags");
    expect(test.container.textContent).not.toContain("Hello from WebVTT!");

    const tabs = Array.from(test.container.querySelectorAll(".anyfile-inspector__tab")) as HTMLButtonElement[];
    expect(tabs.length).toBe(3);
    tabs[1]!.click();
    expect(test.container.querySelector("pre")?.textContent).toContain("Bob:");

    tabs[2]!.click();
    expect(test.container.textContent).toContain("WebVTT");

    await controller.dispose();
    await controller.dispose();
    expect(test.container.children).toHaveLength(0);
    test.cleanup();
  });

  it("rejects oversized files, invalid files, and aborted opens", async () => {
    const oversized = { name: "huge.srt", size: MAX_SUBTITLE_BYTES + 1, slice: () => new Blob([]) } as unknown as File;
    const oversizedCtx = createViewerTestContext(oversized);
    await expect(subtitleViewer.open(oversizedCtx.context)).rejects.toMatchObject({
      name: "ViewerError",
      code: "resource-limit",
    });
    expect(oversizedCtx.container.children).toHaveLength(0);
    oversizedCtx.cleanup();

    const invalidCtx = createViewerTestContext(fixtureFile("disguised-vobsub.sub"));
    await expect(subtitleViewer.open(invalidCtx.context)).rejects.toBeInstanceOf(ViewerError);
    expect(invalidCtx.container.children).toHaveLength(0);
    invalidCtx.cleanup();

    const abortedCtx = createViewerTestContext(fixtureFile("sample.srt"));
    abortedCtx.abortController.abort();
    await expect(subtitleViewer.open(abortedCtx.context)).rejects.toMatchObject({ name: "AbortError" });
    expect(abortedCtx.container.children).toHaveLength(0);
    abortedCtx.cleanup();
  });
});

describe("workspace sidecar subtitle discovery & media overlay", () => {
  it("discovers matching same-stem and language-tagged subtitle files, switches tracks, and updates captions", async () => {
    const workspace = makeWorkspace({
      "videos/movie.mp4": new File([new Uint8Array(16)], "movie.mp4"),
      "videos/movie.srt": fixtureFile("sample.srt"),
      "videos/movie.en.vtt": fixtureFile("sample.vtt"),
      "videos/movie_zh.ass": fixtureFile("sample.ass"),
      "videos/other.srt": fixtureFile("sample.srt"),
    });

    const matches = await discoverWorkspaceSubtitles({
      fileName: "movie.mp4",
      relativePath: "videos/movie.mp4",
      workspace,
    });
    expect(matches[0]?.name).toBe("movie.srt");
    expect(matches[0]?.exactStem).toBe(true);
    expect(new Set(matches.map((m) => m.name))).toEqual(new Set(["movie.srt", "movie.en.vtt", "movie_zh.ass"]));

    const toolbar = document.createElement("div");
    const overlayHost = document.createElement("div");
    document.body.append(toolbar, overlayHost);

    const abort = new AbortController();
    const ctrl = attachMediaSubtitles({
      file: new File([new Uint8Array(16)], "movie.mp4"),
      relativePath: "videos/movie.mp4",
      workspace,
      locale: "zh-CN",
      signal: abort.signal,
      toolbarContainer: toolbar,
      overlayContainer: overlayHost,
      mode: "video-stage",
    });

    const count = await ctrl.ready;
    expect(count).toBe(3);

    const select = toolbar.querySelector("select[data-subtitle-selector]") as HTMLSelectElement;
    expect(select).not.toBeNull();
    expect(select.value).toBe("videos/movie.srt");

    const overlay = overlayHost.querySelector("[data-subtitle-overlay]") as HTMLElement;
    expect(overlay).not.toBeNull();

    ctrl.updateTime(1.0);
    expect(overlay.dataset.active).toBe("true");
    expect(overlay.textContent).toContain("Welcome to Anyfile");

    select.value = "videos/movie.en.vtt";
    select.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 20));
    expect(overlay.textContent).toContain("Alice: Hello from WebVTT!");

    select.value = "";
    select.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 10));
    expect(overlay.dataset.active).toBe("false");
    expect(overlay.textContent).toBe("");

    ctrl.dispose();
    expect(toolbar.querySelector("select")).toBeNull();
    expect(overlayHost.querySelector("[data-subtitle-overlay]")).toBeNull();
    toolbar.remove();
    overlayHost.remove();
  });
});
