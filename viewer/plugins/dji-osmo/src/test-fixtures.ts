const encoder = new TextEncoder();

function concatenate(...chunks: readonly Uint8Array[]) {
  const result = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}

function jpegSegment(marker: number, payload: Uint8Array) {
  const result = new Uint8Array(payload.length + 4);
  result.set([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]);
  result.set(payload, 4);
  return result;
}

export function djiOsmoPhotoBytes(model = "OQ001") {
  const make = encoder.encode("Osmo\0");
  const modelBytes = encoder.encode(`${model}\0`);
  const ifdBytes = 2 + 2 * 12 + 4;
  const tiff = new Uint8Array(8 + ifdBytes + make.length + modelBytes.length);
  const view = new DataView(tiff.buffer);
  tiff.set(encoder.encode("II"), 0);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, 2, true);
  const writeAscii = (offset: number, tag: number, value: Uint8Array, valueOffset: number) => {
    view.setUint16(offset, tag, true);
    view.setUint16(offset + 2, 2, true);
    view.setUint32(offset + 4, value.length, true);
    view.setUint32(offset + 8, valueOffset, true);
    tiff.set(value, valueOffset);
  };
  const values = 8 + ifdBytes;
  writeAscii(10, 0x010f, make, values);
  writeAscii(22, 0x0110, modelBytes, values + make.length);
  const sof = new Uint8Array([8, 0x1e, 0x50, 0x3c, 0xa0, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
  const xmp = encoder.encode('http://ns.adobe.com/xap/1.0/\0<rdf:Description GPano:ProjectionType="equirectangular" GPano:UsePanoramaViewer="True">');
  return concatenate(new Uint8Array([0xff, 0xd8]), jpegSegment(0xe1, concatenate(encoder.encode("Exif\0\0"), tiff)), jpegSegment(0xe1, xmp), jpegSegment(0xc0, sof), new Uint8Array([0xff, 0xda]));
}

function box(type: string, payload = new Uint8Array()) {
  const result = new Uint8Array(8 + payload.length);
  new DataView(result.buffer).setUint32(0, result.length);
  result.set(encoder.encode(type), 4);
  result.set(payload, 8);
  return result;
}

function fullBox(type: string, payload: Uint8Array) {
  return box(type, concatenate(new Uint8Array(4), payload));
}

function track(handlerType: "vide" | "soun" | "meta", sampleEntry: Uint8Array, name: string, extraStblBoxes: readonly Uint8Array[] = []) {
  const handler = new Uint8Array(12 + name.length);
  handler.set(encoder.encode(handlerType), 8);
  handler.set(encoder.encode(name), 12);
  const stsd = fullBox("stsd", concatenate(new Uint8Array([0, 0, 0, 1]), sampleEntry));
  return box("trak", box("mdia", concatenate(box("hdlr", handler), box("minf", box("stbl", concatenate(stsd, ...extraStblBoxes))))));
}

function videoEntry(format: "hvc1" | "avc1" | "jpeg", width: number, height: number) {
  const prefix = new Uint8Array(78);
  const view = new DataView(prefix.buffer);
  view.setUint16(24, width);
  view.setUint16(26, height);
  if (format === "hvc1") return box(format, concatenate(prefix, box("hvcC")));
  if (format === "avc1") return box(format, concatenate(prefix, box("avcC", new Uint8Array([1, 0x64, 0x00, 0x33]))));
  return box(format, prefix);
}

function audioEntry(channels = 2, sampleRate = 48000) {
  const prefix = new Uint8Array(28);
  const view = new DataView(prefix.buffer);
  view.setUint16(16, channels);
  view.setUint16(24, sampleRate);
  return box("mp4a", concatenate(prefix, fullBox("esds", new Uint8Array([0x05, 0x01, 0x10]))));
}

function extendedMdat(payloadBytes: number) {
  const result = new Uint8Array(16 + payloadBytes);
  const view = new DataView(result.buffer);
  view.setUint32(0, 1);
  result.set(encoder.encode("mdat"), 4);
  view.setBigUint64(8, BigInt(result.length));
  return result;
}

export interface DjiOsmoVideoFixtureOptions {
  signature?: boolean;
  headSignatureText?: string;
  moovMarkerText?: string;
  includeDjmdTrack?: boolean;
  includeCamd?: boolean;
  brand?: "isom" | "qt  ";
  videoCodec?: "hvc1" | "avc1";
  videoTracks?: number;
  width?: number;
  height?: number;
  audioChannels?: number | null;
  audioSampleRate?: number;
  leadingFreeBytes?: number;
  betweenMdatAndMoovBytes?: number;
  moovFirst?: boolean;
  stszPaddingBytes?: number;
  /** Raw JPEG payload for the `covr` cover thumbnail; also writes the leading `free` span table. */
  coverJpeg?: Uint8Array;
}

export function djiOsmoVideoBytes(options: DjiOsmoVideoFixtureOptions = {}) {
  const brand = options.brand ?? "isom";
  const ftyp = box("ftyp", concatenate(encoder.encode(brand), new Uint8Array(4), encoder.encode(brand === "qt  " ? "qt  " : "isomiso2mp41")));
  const signatureEnabled = options.signature !== false;
  const headText = options.headSignatureText ?? (signatureEnabled ? "dvtm_oq101.proto\0Osmo 360" : "ordinary camera");
  const headPayload = options.leadingFreeBytes
    ? concatenate(new Uint8Array(options.leadingFreeBytes), encoder.encode(headText))
    : encoder.encode(headText);
  const signature = box("free", headPayload);
  const width = options.width ?? 3840;
  const height = options.height ?? 3840;
  const videoCodec = options.videoCodec ?? "hvc1";
  const stszPad = options.stszPaddingBytes ? [box("stsz", new Uint8Array(options.stszPaddingBytes))] : [];
  const videos = Array.from({ length: options.videoTracks ?? 2 }, (_value, index) =>
    track("vide", videoEntry(videoCodec, width, height), "VideoHandler", index === 0 ? stszPad : []),
  );
  const audioTracks = options.audioChannels === null
    ? []
    : [track("soun", audioEntry(options.audioChannels ?? 2, options.audioSampleRate ?? 48000), "SoundHandler")];
  const metaTracks = options.includeDjmdTrack
    ? [track("meta", box("djmd", new Uint8Array(8)), "DJI.Meta")]
    : [];
  const moovMarkerText = options.moovMarkerText ?? (signatureEnabled ? "djmd dbgi" : "");
  const moovFree = moovMarkerText ? [box("free", encoder.encode(moovMarkerText))] : [];
  const moov = box("moov", concatenate(
    ...videos,
    ...audioTracks,
    track("vide", videoEntry("jpeg", 688, 344), "Thumbnail"),
    ...metaTracks,
    ...moovFree,
  ));
  const mdat = extendedMdat(96 * 1024);
  const between = options.betweenMdatAndMoovBytes ? [box("free", new Uint8Array(options.betweenMdatAndMoovBytes))] : [];
  const camd = options.includeCamd ? [box("camd", encoder.encode("Osmo"))] : [];
  if (!options.coverJpeg) {
    return options.moovFirst
      ? concatenate(ftyp, signature, moov, mdat, ...camd)
      : concatenate(ftyp, signature, mdat, ...between, moov, ...camd);
  }
  // Mirrors real Osmo 360 files: a leading `free` span table (covr, snal, camd) and a
  // `covr { data { type=13 locale=0, JPEG } }` box appended after the media boxes.
  const coverBox = box("covr", box("data", concatenate(new Uint8Array([0, 0, 0, 13, 0, 0, 0, 0]), options.coverJpeg)));
  const tableEntry = new Uint8Array(16);
  tableEntry.set(encoder.encode("covr"), 0);
  const body = options.moovFirst
    ? concatenate(moov, mdat, ...camd)
    : concatenate(mdat, ...between, moov, ...camd);
  const table = box("free", tableEntry);
  const coverOffset = ftyp.length + signature.length + table.length + body.length;
  new DataView(tableEntry.buffer).setUint32(8, coverOffset);
  new DataView(tableEntry.buffer).setUint32(12, options.coverJpeg.length);
  return concatenate(ftyp, signature, box("free", tableEntry), body, coverBox);
}
