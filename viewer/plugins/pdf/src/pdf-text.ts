import type { PagedTextLayer, PagedTextWord } from "@anyfile/viewer-rendering/paged";
import type { PDFPageProxy } from "pdfjs-dist";

const MAX_WORDS = 20_000;
// A transform-derived box is a tight glyph run; pad it a little so the selectable
// span roughly matches the visible glyphs and short runs stay clickable.
const HEIGHT_PADDING = 1.15;

interface RawTextItem {
  readonly str?: string;
  readonly transform?: readonly number[];
  readonly width?: number;
}

/** Multiply two affine `[a, b, c, d, e, f]` matrices (m1 × m2), matching pdf.js `Util.transform`. */
function multiplyTransform(m1: readonly number[], m2: readonly number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

/**
 * Selectable text boxes, one per PDF.js text run, expressed as page fractions
 * (`scale: 1`) for the shared paged text layer. Uses the unscaled page viewport
 * so coordinates stay independent of the current zoom.
 */
export async function extractPageText(
  page: PDFPageProxy,
  signal?: AbortSignal,
): Promise<PagedTextLayer | null> {
  const content = await page.getTextContent({
    includeMarkedContent: false,
    disableNormalization: false,
  });
  if (signal?.aborted) return null;
  const viewport = page.getViewport({ scale: 1 });
  const pageWidth = viewport.width;
  const pageHeight = viewport.height;
  if (!(pageWidth > 0) || !(pageHeight > 0)) return null;

  const words: PagedTextWord[] = [];
  for (const raw of content.items as RawTextItem[]) {
    if (words.length >= MAX_WORDS) break;
    const text = raw.str;
    if (!text || !text.trim() || !raw.transform) continue;
    // Viewport transform flips the PDF y-axis to top-left CSS orientation.
    const tx = multiplyTransform(viewport.transform, raw.transform);
    const fontSize = Math.hypot(tx[2], tx[3]);
    if (!(fontSize > 0)) continue;
    const x = tx[4];
    const y = tx[5] - fontSize;
    const w = Math.max(raw.width ?? 0, fontSize * 0.2);
    const h = fontSize * HEIGHT_PADDING;
    words.push({
      x: x / pageWidth,
      y: y / pageHeight,
      w: w / pageWidth,
      h: h / pageHeight,
      text,
    });
  }
  return words.length ? { scale: 1, words } : null;
}
