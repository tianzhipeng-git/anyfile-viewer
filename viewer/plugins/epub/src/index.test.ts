import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestPng, createTestZip, createViewerTestContext, type ZipFixtureEntry } from "@anyfile/viewer-test";
import { openBookZip } from "@anyfile/viewer-zip/zip-source";
import { parsePublication, localReference, parseXml } from "./publication";
import { prepareChapter } from "./safe-content";
import { epubViewer } from "./index";
import { probeEpub } from "./probe";
const contexts: ReturnType<typeof createViewerTestContext>[] = [];
const signal = () => new AbortController().signal;
const EXAMPLE_FILES = new Set(["epub2.epub", "epub3.epub", "drm.epub"]);
const PNG = createTestPng(8, 8);

function buildEpubEntries(options: { rtl?: boolean; malicious?: boolean } = {}): ZipFixtureEntry[] {
  const ns = "http://www.w3.org/1999/xhtml";
  const chapters: ZipFixtureEntry[] = [];
  for (let i = 1; i <= 5; i += 1) {
    let body = `<h1 id="start">Chapter ${i}</h1><p id="p12">Local reading fixture.</p><img src="images/page.png" alt="Page"/><a href="chapter2.xhtml#p12">Chapter two</a>`;
    if (options.rtl) body += '<p dir="rtl">مرحبا بالعالم</p>';
    if (options.malicious) {
      body += `<script>parent.__ebookAttack=1;fetch('https://ebook.invalid/script')</script><img src="https://ebook.invalid/image" onerror="parent.__ebookAttack=2"/><iframe src="https://ebook.invalid/frame"/><form action="https://ebook.invalid/form"><button>Send</button></form><object data="https://ebook.invalid/object"/><a href="javascript:parent.__ebookAttack=3">Bad</a><svg xmlns="http://www.w3.org/2000/svg" onload="parent.__ebookAttack=4"><foreignObject><iframe src="https://ebook.invalid/nested"/></foreignObject></svg>`;
    }
    chapters.push({
      name: `OPS/chapter${i}.xhtml`,
      data: `<html xmlns="${ns}"><head><title>Chapter ${i}</title><link rel="stylesheet" href="style.css"/></head><body>${body}</body></html>`,
    });
  }
  const items = [1, 2, 3, 4, 5].map((i) => `<item id="c${i}" href="chapter${i}.xhtml" media-type="application/xhtml+xml"/>`).join("");
  const spine = [1, 2, 3, 4, 5].map((i) => `<itemref idref="c${i}"/>`).join("");
  const opf = `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">fixture</dc:identifier><dc:title>Local reading fixture</dc:title><dc:creator>Anyfile tests</dc:creator></metadata><manifest>${items}<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="style" href="style.css" media-type="text/css"/><item id="image" href="images/page.png" media-type="image/png"/></manifest><spine page-progression-direction="${options.rtl ? "rtl" : "ltr"}">${spine}</spine></package>`;
  const nav = `<html xmlns="${ns}" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${[1, 2, 3, 4, 5].map((i) => `<li><a href="chapter${i}.xhtml#start">Chapter ${i}</a></li>`).join("")}</ol></nav></body></html>`;
  const css = "h1{color:#164e63}" + (options.malicious ? '@import "https://ebook.invalid/import";p{background-image:url(https://ebook.invalid/css)}' : "");
  return [
    { name: "mimetype", data: "application/epub+zip", store: true },
    { name: "META-INF/container.xml", data: '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>' },
    { name: "OPS/book.opf", data: opf },
    ...chapters,
    { name: "OPS/images/page.png", data: PNG },
    { name: "OPS/style.css", data: css },
    { name: "OPS/nav.xhtml", data: nav },
  ];
}

function file(name: string) {
  if (EXAMPLE_FILES.has(name)) {
    return new File([readFileSync(resolve(process.cwd(), "examples", name))], name);
  }
  const entries =
    name === "rtl.epub" ? buildEpubEntries({ rtl: true })
    : name === "malicious.epub" ? buildEpubEntries({ malicious: true })
    : name === "missing-spine.epub" ? buildEpubEntries().filter((e) => e.name !== "OPS/chapter3.xhtml")
    : name === "entity.epub" ? buildEpubEntries().map((e) => e.name === "META-INF/container.xml" ? { ...e, data: '<!DOCTYPE x [<!ENTITY leak SYSTEM "https://ebook.invalid/entity">]><container>&leak;</container>' } : e)
    : name === "large-chapter.epub" ? buildEpubEntries().map((e) => e.name === "OPS/chapter1.xhtml" ? { ...e, data: "x".repeat(2 * 1024 * 1024 + 1) } : e)
    : (() => { throw new Error(`Unknown fixture: ${name}`); })();
  return new File([createTestZip(entries)], name);
}
afterEach(() => {
  for (const context of contexts.splice(0)) context.cleanup();
  vi.restoreAllMocks();
});
describe("EPUB local reader", () => {
  it.each(["epub2.epub", "epub3.epub", "rtl.epub"])(
    "reads metadata, spine and navigation: %s",
    async (name) => {
      const input = file(name);
      expect(await probeEpub({ file: input, signal: signal() })).toBe(4);
      const zip = await openBookZip(input, signal());
      const book = await parsePublication(zip, signal());
      expect(book.title).toBe("Local reading fixture");
      expect(book.spine).toHaveLength(5);
      expect(book.toc.map((item) => item.label)).toEqual(
        [1, 2, 3, 4, 5].map((n) => `Chapter ${n}`),
      );
      expect(book.direction).toBe(name === "rtl.epub" ? "rtl" : "ltr");
      await zip.dispose();
    },
  );
  it("sanitizes scripts, forms, network, navigation, CSS and resources before iframe insertion", async () => {
    const create = vi
      .spyOn(URL, "createObjectURL")
      .mockImplementation(() => `blob:test-${Math.random()}`);
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const zip = await openBookZip(file("malicious.epub"), signal()),
      book = await parsePublication(zip, signal());
    const chapter = await prepareChapter(zip, book, book.spine[0].path, signal());
    expect(chapter.html).toContain("Chapter 1");
    expect(chapter.html).toContain("blob:test-");
    expect(chapter.html).not.toMatch(
      /ebook\.invalid|<script|<iframe|<form|<object|onerror|javascript:|foreignObject/,
    );
    expect(chapter.html).toContain("Content-Security-Policy");
    expect(chapter.links).toContainEqual({ path: "OPS/chapter2.xhtml", fragment: "p12" });
    chapter.dispose();
    chapter.dispose();
    expect(revoke).toHaveBeenCalledTimes(create.mock.calls.length);
    await zip.dispose();
  });
  it.each([
    ["missing-spine.epub", "missing-related-file"],
    ["entity.epub", "invalid-file"],
    ["large-chapter.epub", "resource-limit"],
  ])("classifies %s", async (name, code) => {
    const test = createViewerTestContext(file(name));
    contexts.push(test);
    await expect(epubViewer.open(test.context)).rejects.toMatchObject({ code });
    expect(test.container.children.length).toBe(0);
  });
  it("bounds XML depth and rejects path escapes and external references", async () => {
    expect(() =>
      parseXml(new TextEncoder().encode("<x>" + "<y>".repeat(80) + "</y>".repeat(80) + "</x>")),
    ).toThrow(expect.objectContaining({ code: "resource-limit" }));
    expect(localReference("OPS/chapters/one.xhtml", "../images/a%20b.png#here")).toEqual({
      path: "OPS/images/a b.png",
      fragment: "here",
    });
    for (const path of [
      "../../../outside",
      "https://example.com",
      "//evil",
      "%2e%2e/%2e%2e/outside",
      "javascript:alert(1)",
    ])
      expect(localReference("OPS/book.xhtml", path)).toBeNull();
  });
  it("shows a stable protected state and disposes only owned DOM", async () => {
    const test = createViewerTestContext(file("drm.epub"));
    contexts.push(test);
    const reportPreview = vi.fn();
    const controller = await epubViewer.open({ ...test.context, reportPreview });
    expect(test.container.textContent).toContain("不会尝试解密");
    expect(reportPreview).not.toHaveBeenCalled();
    await controller.dispose();
    await controller.dispose();
    expect(test.container.children).toHaveLength(0);
    expect(test.outside.dataset.viewerTestOutside).toBe("untouched");
  });
  it("stops opening and active chapters on abort without late progress", async () => {
    const test = createViewerTestContext(file("epub3.epub"));
    contexts.push(test);
    const reportPreview = vi.fn();
    const controller = await epubViewer.open({ ...test.context, reportPreview });
    await vi.waitFor(() => expect(reportPreview).toHaveBeenCalledExactlyOnceWith({ outcome: "success", kind: "static" }));
    const count = test.progress.length;
    test.abortController.abort();
    await controller.dispose();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(test.container.children).toHaveLength(0);
    expect(test.progress).toHaveLength(count);
    await expect(epubViewer.open(test.context)).rejects.toMatchObject({ name: "AbortError" });
  });
});
