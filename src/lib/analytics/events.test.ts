import { describe, expect, it, vi } from "vitest";
import { createOpenAttempt, fileProperties, formatFromName, formatFromUrl, safePath, safeReferrer, taskEntry, trackRemoteOpenFailure } from "./events";

const file = () => new File(["private content"], "customer-secret.psb");
describe("product measurement", () => {
  it("does not count initialization as successful content and records unmeasured with init duration", () => {
    const now = vi.spyOn(performance, "now");
    now.mockReturnValueOnce(100).mockReturnValueOnce(250).mockReturnValueOnce(90_000);
    try {
      const emit = vi.fn();
      const attempt = createOpenAttempt(file(), "user", "formats_psb", emit);
      attempt.selectPlugin("photoshop-document");
      attempt.initialized();
      expect(emit.mock.calls.map(([name]) => name)).toEqual(["open_started", "viewer_initialized"]);
      expect(emit.mock.calls[1]?.[1]).toMatchObject({ plugin: "photoshop-document", duration_ms: 150 });
      attempt.stop();
      expect(emit.mock.lastCall?.[1]).toMatchObject({ outcome: "unmeasured", reason_code: "no-preview-signal", duration_ms: 150 });
    } finally {
      now.mockRestore();
    }
  });
  it("deduplicates successful preview, ignores late callbacks and never cancels a success", () => {
    const emit = vi.fn();
    const attempt = createOpenAttempt(file(), "user", "formats_psb", emit);
    attempt.report({ outcome: "success", kind: "static" });
    attempt.report({ outcome: "success", kind: "static" });
    attempt.stop();
    attempt.report({ outcome: "failure", reason: "invalid-file" });
    expect(emit.mock.calls.filter(([name]) => name === "open_result")).toHaveLength(1);
    expect(emit.mock.lastCall?.[1]).toMatchObject({ outcome: "success", preview_kind: "static", file_source: "user" });
  });
  it("records failure once and distinguishes superseded vs pagehide cancellation", () => {
    const emit = vi.fn();
    const failed = createOpenAttempt(file(), "user", "direct", emit);
    failed.fail("resource-limit"); failed.stop();
    const superseded = createOpenAttempt(file(), "user", "direct", emit);
    superseded.stop(); superseded.report({ outcome: "success", kind: "static" });
    const abandoned = createOpenAttempt(file(), "user", "direct", emit);
    abandoned.stop("pagehide");
    expect(emit.mock.calls.filter(([name]) => name === "open_result").map(([, p]) => [p.outcome, p.reason_code])).toEqual([
      ["failure", "resource-limit"],
      ["cancelled", "superseded"],
      ["cancelled", "pagehide"],
    ]);
  });
  it("separates sample files and Hex fallback reasons from target task completion", () => {
    const emit = vi.fn();
    const attempt = createOpenAttempt(new File([], "notes.xmind"), "sample", "formats_psb", emit);
    attempt.selectPlugin("hex-viewer", "unsupported-format"); attempt.initialized(); attempt.stop();
    expect(emit.mock.lastCall?.[1]).toMatchObject({
      format: "xmind",
      outcome: "fallback",
      preview_kind: "hex",
      reason_code: "unsupported-format",
      file_source: "sample",
    });
  });
  it("counts playback once, independently of the first frame, and reports later failures", () => {
    const emit = vi.fn();
    const attempt = createOpenAttempt(file(), "user", "direct", emit);
    attempt.report({ outcome: "success", kind: "video_frame" });
    attempt.report({ outcome: "success", kind: "video_playback" });
    attempt.report({ outcome: "success", kind: "video_playback" });
    attempt.report({ outcome: "failure", reason: "open-failed" });
    attempt.report({ outcome: "failure", reason: "open-failed" });
    expect(emit.mock.calls.map(([name]) => name)).toEqual(["open_started", "open_result", "video_playback", "preview_error"]);
  });
  it("extracts privacy-safe formats while never including file names, private tokens, query strings, or remote paths", () => {
    expect(fileProperties(file())).toEqual({ format: "psb", size_bucket: "under_1mb" });
    expect(fileProperties(new File([], "private.tar.gz")).format).toBe("tar.gz");
    expect(formatFromName("Dockerfile")).toBe("dockerfile");
    expect(formatFromName(".env")).toBe("env");
    expect(formatFromName("project.xmind")).toBe("xmind");
    expect(formatFromName("scene.c4d")).toBe("c4d");
    expect(formatFromName("README")).toBe("none");
    expect(formatFromName(".DS_Store")).toBe("none");
    expect(formatFromName("file.customer-secret")).toBe("unknown");
    expect(formatFromName("backup.2026-12-02")).toBe("unknown");
    expect(formatFromName("record.123456")).toBe("unknown");
    expect(formatFromName("doc.机密")).toBe("unknown");
    expect(formatFromUrl("https://secret.example/private/report.xmind?token=abc")).toBe("xmind");
    expect(safePath("/en/view?url=https://secret.example/private#password")).toBe("/en/view");
    expect(safePath("/en/agent")).toBe("/en/agent");
    expect(safePath("/zh-CN/agent")).toBe("/zh-CN/agent");
    expect(safePath("/en/formats/private-name")).toBe("/en/other");
    expect(safeReferrer("https://example.com/private?token=secret")).toBe("https://example.com");
    expect(safeReferrer("file:///private/name")).toBe("");
    const emit = vi.fn();
    createOpenAttempt(file(), "user", "direct", emit).fail("invalid-file");
    expect(JSON.stringify(emit.mock.calls)).not.toMatch(/customer-secret|private content/);
  });
  it("tracks remote open failures without leaking the source URL", () => {
    const emit = vi.fn();
    trackRemoteOpenFailure("https://secret.example/private/doc.xmind?token=1", "fetch-failed", "public_url", performance.now(), emit);
    trackRemoteOpenFailure("https://secret.example/private/doc.xmind?token=1", "invalid-url", "public_url", performance.now(), emit);
    expect(emit.mock.calls.map(([name, p]) => [name, p.format, p.outcome, p.reason_code])).toEqual([
      ["open_started", "xmind", undefined, undefined],
      ["open_result", "xmind", "failure", "fetch-failed"],
      ["open_started", "unknown", undefined, undefined],
      ["open_result", "unknown", "failure", "invalid-url"],
    ]);
    expect(JSON.stringify(emit.mock.calls)).not.toMatch(/secret\.example|private|token/);
  });
  it("retains valid task entries including panorama and category routes", () => {
    expect(taskEntry("/en/viewers/dji-osmo-360")).toBe("viewers_dji-osmo-360");
    expect(taskEntry("/zh-CN/categories/360-cameras")).toBe("categories_360-cameras");
    expect(taskEntry("https://example.com/private")).toBe("direct");
  });
});


describe("animation interaction measurement", () => {
  it("separates autoplay from explicit actions and deduplicates each action per opening", () => {
    const emit = vi.fn();
    const attempt = createOpenAttempt(new File([], "private.gif"), "sample", "formats_gif", emit);
    attempt.selectPlugin("browser-image");
    attempt.report({ outcome: "success", kind: "animation" });
    expect(emit.mock.calls.map(([name]) => name)).toEqual(["open_started", "open_result"]);
    attempt.interact({ kind: "animation_control", action: "pause" });
    attempt.interact({ kind: "animation_control", action: "pause" });
    attempt.interact({ kind: "animation_control", action: "next_frame" });
    attempt.interact({ kind: "animation_control", action: "speed_change" });
    attempt.interact({ kind: "animation_control", action: "speed_change" });
    attempt.stop();
    attempt.interact({ kind: "animation_control", action: "play" });
    expect(emit.mock.calls.filter(([name]) => name === "animation_control").map(([, p]) => p.action)).toEqual(["pause", "next_frame", "speed_change"]);
    expect(emit.mock.lastCall?.[1]).toMatchObject({ file_source: "sample", plugin: "browser-image" });
    expect(JSON.stringify(emit.mock.calls)).not.toContain("private.gif");
  });
});
