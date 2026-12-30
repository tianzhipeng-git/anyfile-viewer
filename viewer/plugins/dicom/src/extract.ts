import { parseDicom, readPart10Header, type DataSet } from "./dicom-parser";
import {
  downscaleRgba,
  AgentError,
  abortError,
  mapExtractorError,
  parsePageTarget,
  readFilteredLines,
  readFilteredTable,
  type ExtractContext,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type RgbaImage,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import { readFrameFromReader } from "./decoder";
import { indexEncapsulatedFrames, type RangeReader } from "./encapsulated";
import { inspectDicom, isParseableSyntax, type DicomSource } from "./header";
import { dicomTagRows } from "./tag-table";
import { MAX_HEADER_BYTES } from "./types";

const PLUGIN_ID = "dicom";
const MAX_FRAME_TARGETS = 1000;
const BIG_ENDIAN = "1.2.840.10008.1.2.2";
const SYNTAX_NAMES: Record<string, string> = {
  "1.2.840.10008.1.2": "Implicit VR Little Endian",
  "1.2.840.10008.1.2.1": "Explicit VR Little Endian",
  "1.2.840.10008.1.2.1.99": "Deflated Explicit VR Little Endian",
  "1.2.840.10008.1.2.2": "Explicit VR Big Endian",
  "1.2.840.10008.1.2.4.50": "JPEG Baseline",
  "1.2.840.10008.1.2.4.51": "JPEG Extended",
  "1.2.840.10008.1.2.4.57": "JPEG Lossless",
  "1.2.840.10008.1.2.4.70": "JPEG Lossless SV1",
  "1.2.840.10008.1.2.4.80": "JPEG-LS Lossless",
  "1.2.840.10008.1.2.4.81": "JPEG-LS Near-Lossless",
  "1.2.840.10008.1.2.4.90": "JPEG 2000 Lossless",
  "1.2.840.10008.1.2.4.91": "JPEG 2000",
  "1.2.840.10008.1.2.5": "RLE Lossless",
};
/** Descriptive study/series tags exposed by `inspect`; patient identifiers are never included. */
const DESCRIPTIVE_TAGS: Record<string, string> = {
  studyDescription: "x00081030",
  seriesDescription: "x0008103e",
  bodyPartExamined: "x00180015",
  manufacturer: "x00080070",
  manufacturerModelName: "x00081090",
  seriesNumber: "x00200011",
  instanceNumber: "x00200013",
  imageType: "x00080008",
};
const REASONS: Record<string, string> = {
  syntax: "this transfer syntax needs a codec that is not available (compressed or deflated pixel data)",
  pixels: "this pixel format (palette, YBR, 1-bit, float...) is not supported",
  transform: "this image uses Modality/VOI LUT or per-frame transformations",
  noImage: "the file contains no image pixel data",
};

interface Loaded {
  readonly dicom: DicomSource;
  readonly data: DataSet;
}

function mapError(error: unknown): never {
  return mapExtractorError(error, PLUGIN_ID, {
    fallbackMessage: "Invalid DICOM data.",
  });
}

async function guarded<T>(context: ExtractContext, run: () => Promise<T>): Promise<T> {
  if (context.signal.aborted) throw abortError();
  try {
    return await run();
  } catch (error) {
    if (context.signal.aborted) throw abortError();
    mapError(error);
  }
}

function sourceRangeReader(context: ExtractContext): RangeReader {
  return (offset, length) => context.source.read(offset, length, context.signal);
}

async function load(context: ExtractContext, indexEncapsulated = false): Promise<Loaded> {
  const { source, signal } = context;
  const bytes = await source.read(0, Math.min(source.size, MAX_HEADER_BYTES), signal);
  const dicom = inspectDicom(bytes, source.size);
  if (indexEncapsulated && !dicom.info.reason && dicom.compression !== "none") {
    dicom.encapsulated = await indexEncapsulatedFrames(
      sourceRangeReader(context),
      source.size,
      dicom.offset,
      dicom.info.frames,
      dicom.compression !== "rle",
    );
  }
  // Deflated/unknown data sets: only the file meta group is parsed.
  const data = isParseableSyntax(dicom.info.syntax)
    ? parseDicom(bytes, { untilTag: "x7fe00010" })
    : readPart10Header(bytes);
  return { dicom, data };
}

const frameCount = ({ dicom }: Loaded) => (dicom.info.reason ? 0 : dicom.info.frames);

function frameLines({ dicom }: Loaded, index: number): string[] {
  const { info } = dicom;
  const window = dicom.window ? `center ${dicom.window.center}, width ${dicom.window.width}` : "automatic (pixel range)";
  return [
    `# Frame ${index + 1} / ${info.frames}`,
    "",
    `- **Dimensions**: ${info.width} x ${info.height}`,
    `- **Photometric interpretation**: ${info.photometric}`,
    `- **Bits allocated / stored**: ${info.bits} / ${dicom.stored}`,
    `- **Rescale**: slope ${dicom.slope}, intercept ${dicom.intercept}`,
    `- **Default window**: ${window} (${dicom.voi})`,
    `- **Pixel data**: ${dicom.compression === "none" ? `${dicom.offset + index * dicom.frameBytes} (${dicom.frameBytes} bytes)` : `encapsulated (${SYNTAX_NAMES[info.syntax] ?? info.syntax})`}`,
  ];
}

function readTags(loaded: Loaded, params: ReadParams): ReadResult {
  const rows = dicomTagRows(loaded.data, loaded.dicom.info.syntax === BIG_ENDIAN);
  return readFilteredTable(["Tag", "Keyword", "VR", "Value"], rows, params, PLUGIN_ID);
}

const dicomExtractor: StructuredExtractor = {
  inspect(context: ExtractContext): Promise<InspectPayload> {
    return guarded(context, async () => {
      const loaded = await load(context);
      const { dicom, data } = loaded;
      const { info } = dicom;
      const metadata: Record<string, JsonValue> = {
        transferSyntax: info.syntax,
        ...(SYNTAX_NAMES[info.syntax] ? { transferSyntaxName: SYNTAX_NAMES[info.syntax] } : {}),
        sopClassUID: info.sopClass,
        modality: info.modality,
        studyDate: info.date,
      };
      for (const [name, tag] of Object.entries(DESCRIPTIVE_TAGS)) {
        const value = data.string(tag);
        if (value) metadata[name] = value;
      }
      Object.assign(metadata, {
        rows: info.height,
        columns: info.width,
        frames: info.frames,
        bitsAllocated: info.bits,
        ...(dicom.stored ? { bitsStored: dicom.stored } : {}),
        samplesPerPixel: data.uint16("x00280002") ?? null,
        photometricInterpretation: info.photometric,
        ...(dicom.window ? { windowCenter: dicom.window.center, windowWidth: dicom.window.width } : {}),
        renderable: !info.reason,
        ...(info.reason ? { metadataOnlyReason: REASONS[info.reason] } : {}),
        identifyingTagsMasked: true,
        sizeBytes: context.source.size,
      });
      const frames = frameCount(loaded);
      const targets: TargetEntry[] = [{ id: "tags", title: "DICOM tag table (identifying values masked)", kind: "table" }];
      for (let index = 0; index < Math.min(frames, MAX_FRAME_TARGETS); index += 1) {
        targets.push({ id: `frame:${index + 1}`, title: `Frame ${index + 1}`, kind: "frame" });
      }
      return { metadata, targets, ...(frames > MAX_FRAME_TARGETS ? { targetsTruncated: true } : {}) };
    });
  },

  read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    return guarded(context, async () => {
      const loaded = await load(context);
      if (params.target === undefined || params.target === "tags") return readTags(loaded, params);
      const index = parsePageTarget(params.target, frameCount(loaded), PLUGIN_ID, "frame");
      return readFilteredLines(frameLines(loaded, index), params, PLUGIN_ID);
    });
  },

  renderImage(context: ExtractContext, params: { readonly target?: string; readonly maxDimension: number }): Promise<RgbaImage> {
    return guarded(context, async () => {
      if (!Number.isFinite(params.maxDimension) || params.maxDimension < 1) {
        throw new AgentError("invalid-argument", `maxDimension must be a positive number, received ${params.maxDimension}.`, { pluginId: PLUGIN_ID });
      }
      const loaded = await load(context, true);
      const { dicom } = loaded;
      if (dicom.info.reason) {
        throw new AgentError("unsupported-capability", `Metadata only: ${REASONS[dicom.info.reason]}.`, { pluginId: PLUGIN_ID });
      }
      const index = params.target === undefined ? 0 : parsePageTarget(params.target, frameCount(loaded), PLUGIN_ID, "frame");
      const { rgba } = await readFrameFromReader(sourceRangeReader(context), dicom, index);
      return downscaleRgba({ width: dicom.info.width, height: dicom.info.height, data: rgba }, params.maxDimension, PLUGIN_ID);
    });
  },
};

export default dicomExtractor;
