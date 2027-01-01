import { describe, expect, it } from "vitest";

import { PUBLISHED_LOCALES } from "../i18n/config";
import { localizedPageMetadata } from "../lib/seo";
import { getCategory, getFormat, getPanoramaViewer, publishedCategories, publishedFormats, publishedPanoramaViewers } from ".";

const SEARCH_JARGON_PATTERN = /docx-preview|PDF\.js|WebAssembly|WebCodecs|Web Audio|browser Worker|浏览器 Worker/i;
const PREVIEW_JARGON_PATTERN = /tessellat|virtualized|deserializ|docx-preview|PDF\.js|WebAssembly|WebCodecs|schema|离散化|虚拟化|反序列化|渲染器/iu;

function assertNoBannedTerms(pageId: string, field: string, text: string, pattern: RegExp): void {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const matches = [...new Set(Array.from(text.matchAll(new RegExp(pattern.source, flags)), (m) => m[0]))];
  expect(
    matches,
    `[${pageId}] field "${field}" contains banned jargon term(s): ${matches.map((m) => JSON.stringify(m)).join(", ")}`,
  ).toEqual([]);
}

describe("user-facing search copy", () => {
  it("keeps DOCX search and visible copy about reading documents", () => {
    const format = getFormat("docx", "en")!;
    expect(format.searchTitle).toBe("Open DOCX Documents Online — Free, No Upload");
    expect(format.description).toBe("Read Word DOCX documents in your browser, including text, tables and images. Free, with no uploads, signup or software installation.");
    expect(format.description).not.toMatch(/XML|ZIP|docx-preview|render/i);
    expect(format.introduction).toContain("docx-preview");
    expect(getFormat("docx", "zh-CN")!.description).toContain("免费使用，无需上传、注册或安装软件");
  });

  it("uses consistent, distinct search copy across all published landing pages", () => {
    for (const locale of PUBLISHED_LOCALES) {
      const pages = [
        ...publishedFormats.map(({ extension }) => ({ id: `${locale} format:${extension}`, page: getFormat(extension, locale)! })),
        ...publishedCategories.map(({ slug }) => ({ id: `${locale} category:${slug}`, page: getCategory(slug, locale)! })),
        ...publishedPanoramaViewers.map(({ viewerId }) => ({ id: `${locale} panorama:${viewerId}`, page: getPanoramaViewer(viewerId, locale)! })),
      ];
      expect(new Set(pages.map(({ page }) => page.searchTitle)).size).toBe(pages.length);
      for (const { id, page } of pages) {
        expect(page.searchTitle, `[${id}] field "searchTitle"`).not.toContain("Anyfile");
        expect(page.searchTitle, `[${id}] field "searchTitle"`).toContain(locale === "en" ? "Free, No Upload" : "免费，无需上传");
        assertNoBannedTerms(id, "description", page.description, SEARCH_JARGON_PATTERN);
        const metadata = localizedPageMetadata({ locale, title: page.searchTitle, description: page.description });
        expect(metadata).toMatchObject({
          title: page.searchTitle,
          description: page.description,
          openGraph: { title: page.searchTitle, description: page.description },
          twitter: { title: page.searchTitle, description: page.description },
        });
      }
    }
  });

  it("keeps every format and category preview concise and free of implementation jargon", () => {
    for (const locale of PUBLISHED_LOCALES) {
      const pages = [
        ...publishedFormats.map(({ extension }) => ({ id: `${locale} format:${extension}`, page: getFormat(extension, locale)! })),
        ...publishedCategories.map(({ slug }) => ({ id: `${locale} category:${slug}`, page: getCategory(slug, locale)! })),
      ];
      expect(new Set(pages.map(({ page }) => page.description)).size).toBe(pages.length);
      for (const { id, page } of pages) {
        expect(page.searchTitle.length, `[${id}] field "searchTitle" (${page.searchTitle.length} > 65)`).toBeLessThanOrEqual(65);
        expect(page.description.length, `[${id}] field "description" (${page.description.length} > 170)`).toBeLessThanOrEqual(170);
        assertNoBannedTerms(id, "description", page.description, PREVIEW_JARGON_PATTERN);
      }
    }
    expect(getCategory("3d-models", "zh-CN")!.title).toContain("3D");
    expect(getCategory("ebooks", "en")!.description).toContain("ebooks");
    expect(getFormat("step", "en")!.description).toContain("rotate");
    expect(getFormat("las", "en")!.description).toContain("sampled preview");
  });

  it("preserves restricted viewing tasks and canonical aliases", () => {
    expect(getFormat("zip", "en")!.description).toContain("no extraction or editing");
    expect(getFormat("odg", "en")!.description).toContain("File listing only, not a drawing preview");
    expect(getFormat("usdz", "en")!.description).toContain("USDZ 3D packages");
    expect(getFormat("tif", "en")!.searchTitle).toBe(getFormat("tiff", "en")!.searchTitle);
  });
});
