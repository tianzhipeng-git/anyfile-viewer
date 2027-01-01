import { pbixFormat, twbFormat } from "./bi-report";
import { mindMapFormats } from "./mind-map";
import { h5Format, matFormat, ncFormat } from "./scientific-data";
import { nativeBinaryFormats } from "./native-binary";
import { sceneExchangeFormats } from "./scene-exchange";
import { ifcFormat } from "./ifc";
import { visioFormats } from "./visio";
import { mppFormat } from "./mpp";
import { pubFormat } from "./pub";
import { cdrFormat, cmxFormat } from "./cdr";
import { dicomFormat } from "./dicom";
import { niiFormat, nrrdFormat } from "./medical-volume";
import { dwgFormat } from "./dwg";
import { mobiFormats, comicArchiveFormats } from "./ebook-archives";
import { fb2Format } from "./fb2";
import { ttfFormat, woffFormat } from "./fonts";
import { cadExchangeFormats } from "./cad-exchange";
import { pointFormats } from "./point-cloud";
import { meshFormats } from "./mesh-3d";
import { subtitleFormats } from "./subtitles";
import type { FormatContent } from "../types";

import { goPro360Format } from "./360";
import { goPro36pFormat } from "./36p";
import { lotus123Format } from "./123";
import { threeGpFormat } from "./3gp";
import { sevenZipFormat } from "./7z";
import { aacFormat } from "./aac";
import { aiFormat } from "./ai";
import { aifFormat } from "./aif";
import { aviFormat } from "./avi";
import { aabFormat } from "./aab";
import { apngFormat } from "./apng";
import { apkFormat } from "./apk";
import { arwFormat } from "./arw";
import { arrowFormat } from "./arrow";
import { avifFormat } from "./avif";
import { bmpFormat } from "./bmp";
import { brFormat } from "./br";
import { bz2Format } from "./bz2";
import { isoFormat } from "./iso";
import { bsonFormat, cborFormat, msgpackFormat } from "./self-describing-binary";
import { cbzFormat } from "./cbz";
import { chmFormat } from "./chm";
import { cr2Format } from "./cr2";
import { cr3Format } from "./cr3";
import { crwFormat } from "./crw";
import { csvFormat } from "./csv";
import { curFormat } from "./cur";
import { dbfFormat } from "./dbf";
import { deflateFormat } from "./deflate";
import { difFormat } from "./dif";
import { dngFormat } from "./dng";
import { djvuFormat } from "./djvu";
import { docFormat } from "./doc";
import { dxfFormat } from "./dxf";
import { docxFormat } from "./docx";
import { duckdbFormat } from "./duckdb";
import { ipynbFormat } from "./ipynb";
import { earFormat } from "./ear";
import { eggFormat } from "./egg";
import { epubFormat } from "./epub";
import { epsFormat } from "./eps";
import { xpsFormat } from "./xps";
import { ofdFormat } from "./ofd";
import { ofxFormat } from "./ofx";
import { pickleFormat } from "./pickle";
import { etFormat } from "./et";
import { flacFormat } from "./flac";
import { flvFormat } from "./flv";
import { fodsFormat } from "./fods";
import { geotiffFormat } from "./geotiff";
import { gifFormat } from "./gif";
import { gzFormat } from "./gz";
import { harFormat } from "./har";
import { mboxFormat } from "./mbox";
import { exrFormat, hdrFormat } from "./hdr-image";
import { ddsFormat, ktxFormat } from "./gpu-texture";
import { figFormat, sketchFormat } from "./design-source";
import { torrentFormat } from "./torrent";
import { plistFormat } from "./plist";
import { safetensorsFormat } from "./safetensors";
import { fitFormat } from "./fit";
import { minidumpFormat } from "./minidump";
import { fitsFormat } from "./fits";
import { ggufFormat } from "./gguf";
import { certificateFormat } from "./certificates";
import { icsFormat, vcfFormat } from "./calendar";
import { ostFormat, pstFormat } from "./pst";
import { heicFormat } from "./heic";
import { icoFormat } from "./ico";
import { inspFormat } from "./insp";
import { insvFormat } from "./insv";
import { ipaFormat } from "./ipa";
import { jarFormat } from "./jar";
import { jmodFormat } from "./jmod";
import { jpgFormat } from "./jpg";
import { jsonFormat } from "./json";
import { jsonlFormat } from "./jsonl";
import { jxlFormat } from "./jxl";
import { keyFormat } from "./key";
import { kmzFormat } from "./kmz";
import { kraFormat } from "./kra";
import { logFormat } from "./log";
import { lz4Format } from "./lz4";
import { lrvFormat } from "./lrv";
import { lrfFormat } from "./lrf";
import { m2tsFormat } from "./m2ts";
import { m4aFormat } from "./m4a";
import { mapFormat } from "./map";
import { mdFormat } from "./md";
import { mkaFormat } from "./mka";
import { mkvFormat } from "./mkv";
import { movFormat } from "./mov";
import { mpgFormat } from "./mpg";
import { mp3Format } from "./mp3";
import { mp4Format } from "./mp4";
import { nefFormat } from "./nef";
import { npyFormat } from "./npy";
import { npzFormat } from "./npz";
import { numbersFormat } from "./numbers";
import { nupkgFormat } from "./nupkg";
import { odfFormat } from "./odf";
import { odgFormat } from "./odg";
import { odpFormat } from "./odp";
import { odsFormat } from "./ods";
import { odtFormat } from "./odt";
import { oggFormat } from "./ogg";
import { ogvFormat } from "./ogv";
import { omeTiffFormat } from "./ome-tiff";
import { opusFormat } from "./opus";
import { oraFormat } from "./ora";
import { orfFormat } from "./orf";
import { osvFormat } from "./osv";
import { pagesFormat } from "./pages";
import { parquetFormat } from "./parquet";
import { pdfFormat } from "./pdf";
import { pefFormat } from "./pef";
import { pngFormat } from "./png";
import { psbFormat } from "./psb";
import { psdFormat } from "./psd";
import { psFormat } from "./ps";
import { pnmFormat } from "./pnm";
import { pptFormat } from "./ppt";
import { prnFormat } from "./prn";
import { pptxFormat } from "./pptx";
import { pyzFormat } from "./pyz";
import { pxdFormat } from "./pxd";
import { qpwFormat } from "./qpw";
import { rafFormat } from "./raf";
import { rarFormat } from "./rar";
import { rawFormat } from "./raw";
import { rtfFormat } from "./rtf";
import { rwlFormat } from "./rwl";
import { rw2Format } from "./rw2";
import { slkFormat } from "./slk";
import { scene3dFormats } from "./scene-3d";
import { snupkgFormat } from "./snupkg";
import { sqliteFormat } from "./sqlite";
import { dtaFormat, porFormat, sas7bdatFormat, savFormat, xptFormat } from "./stat-data";
import { svgFormat } from "./svg";
import { tarFormat } from "./tar";
import { tgaFormat } from "./tga";
import { tiffFormat } from "./tiff";
import { tsFormat } from "./ts";
import { tsvFormat } from "./tsv";
import { txtFormat } from "./txt";
import { usdzFormat } from "./usdz";
import { vsixFormat } from "./vsix";
import { wasmFormat } from "./wasm";
import { warFormat } from "./war";
import { wavFormat } from "./wav";
import { wmaFormat } from "./wma";
import { wmvFormat } from "./wmv";
import { wb1Format } from "./wb1";
import { webpFormat } from "./webp";
import { webmFormat } from "./webm";
import { whlFormat } from "./whl";
import { wk1Format } from "./wk1";
import { wq1Format } from "./wq1";
import { xlrFormat } from "./xlr";
import { xlsFormat } from "./xls";
import { xlsbFormat } from "./xlsb";
import { xlsmFormat } from "./xlsm";
import { xlsxFormat } from "./xlsx";
import { xmlFormat } from "./xml";
import { xzFormat } from "./xz";
import { xpiFormat } from "./xpi";
import { zipFormat } from "./zip";
import { zlibFormat } from "./zlib";
import { zstFormat } from "./zst";

export const formatContents: readonly FormatContent[] = [
  ...mindMapFormats,
  ...visioFormats,
  pubFormat,
  dicomFormat,
  ...sceneExchangeFormats, ifcFormat, dwgFormat, ...cadExchangeFormats, ...meshFormats,
  ...pointFormats,
  goPro360Format,
  goPro36pFormat,
  lotus123Format,
  threeGpFormat,
  sevenZipFormat,
  aacFormat,
  aiFormat,
  aifFormat,
  aabFormat,
  apngFormat,
  apkFormat,
  arwFormat,
  arrowFormat,
  avifFormat,
  aviFormat,
  bmpFormat,
  brFormat,
  bz2Format,
  isoFormat,
  bsonFormat, cborFormat, msgpackFormat,
  cbzFormat,
  cr2Format,
  cr3Format,
  crwFormat,
  csvFormat,
  curFormat,
  dbfFormat,
  deflateFormat,
  difFormat,
  dngFormat,
  docFormat,
  dxfFormat,
  docxFormat,
  duckdbFormat,
  ipynbFormat,
  earFormat,
  eggFormat,
  epubFormat, chmFormat, djvuFormat, ...mobiFormats, ...comicArchiveFormats,
  fb2Format,
  epsFormat,
  xpsFormat,
  ofdFormat,
  ofxFormat,
  pickleFormat,
  etFormat,
  figFormat,
  flacFormat,
  flvFormat,
  fodsFormat,
  geotiffFormat,
  gifFormat,
  gzFormat,
  harFormat,
  mboxFormat,
  exrFormat,
  hdrFormat,
  ddsFormat,
  ktxFormat,
  h5Format,
  ncFormat,
  matFormat,
  torrentFormat,
  plistFormat,
  safetensorsFormat,
  ggufFormat,
  fitFormat,
  minidumpFormat,
  fitsFormat,
  certificateFormat,
  icsFormat, vcfFormat, pstFormat, ostFormat,
  heicFormat,
  icoFormat,
  inspFormat,
  insvFormat,
  ipaFormat,
  jarFormat,
  jmodFormat,
  jpgFormat,
  jsonFormat,
  jsonlFormat,
  jxlFormat,
  keyFormat,
  kmzFormat,
  kraFormat,
  logFormat,
  lz4Format,
  lrvFormat,
  lrfFormat,
  m2tsFormat,
  m4aFormat,
  mapFormat,
  mdFormat,
  mkaFormat,
  mkvFormat,
  movFormat,
  mpgFormat,
  mp3Format,
  mp4Format,
  mppFormat,
  nefFormat,
  niiFormat,
  npyFormat,
  npzFormat,
  nrrdFormat,
  numbersFormat,
  nupkgFormat,
  odfFormat,
  odgFormat,
  odpFormat,
  odsFormat,
  odtFormat,
  oggFormat,
  ogvFormat,
  omeTiffFormat,
  opusFormat,
  oraFormat,
  orfFormat,
  osvFormat,
  pagesFormat,
  parquetFormat,
  pdfFormat,
  pefFormat,
  pngFormat,
  psbFormat,
  psdFormat,
  psFormat,
  pnmFormat,
  pptFormat,
  prnFormat,
  pptxFormat,
  pyzFormat,
  pxdFormat,
  qpwFormat,
  rafFormat,
  rarFormat,
  rawFormat,
  rtfFormat,
  rwlFormat,
  rw2Format,
  sketchFormat,
  slkFormat,
  snupkgFormat,
  sqliteFormat,
  savFormat,
  porFormat,
  dtaFormat,
  sas7bdatFormat,
  xptFormat,
  ...subtitleFormats,
  svgFormat,
  cdrFormat,
  cmxFormat,
  tarFormat,
  tgaFormat,
  tiffFormat,
  tsFormat,
  tsvFormat,
  ttfFormat,
  txtFormat,
  usdzFormat,
  ...scene3dFormats,
  vsixFormat,
  wasmFormat,
  ...nativeBinaryFormats,
  warFormat,
  wavFormat,
  wmaFormat,
  wmvFormat,
  wb1Format,
  woffFormat,
  webmFormat,
  webpFormat,
  whlFormat,
  wk1Format,
  wq1Format,
  xlrFormat,
  xlsFormat,
  xlsbFormat,
  xlsmFormat,
  xlsxFormat,
  xmlFormat,
  xzFormat,
  xpiFormat,
  pbixFormat,
  twbFormat,
  zipFormat,
  zlibFormat,
  zstFormat,
];
