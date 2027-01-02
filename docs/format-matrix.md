# Supported Formats & Web/Agent Capability Matrix

Auto-generated from `viewer/plugins/*` manifests and `./extract` exports (`pnpm generate:format-matrix`).
Browse the searchable online directory at [`/en/formats`](https://www.anyfile.top/en/formats) / [`/zh-CN/formats`](https://www.anyfile.top/zh-CN/formats).

## Summary

| Metric | Count |
| --- | ---: |
| Registered viewer plugins | 82 |
| Unique declared extensions | 496 |
| Agent structured extraction (`inspect` / `read`) | 77 |
| Agent read-only SQL (`query`) | 4 |
| Agent fast Node PNG render (`renderImage`) | 14 |
| Agent headless Chromium render (`render`) | 67 |

## Plugin Capability Matrix

| Plugin ID | Directory | Extensions | Web | Agent `read` | Agent `query` | Agent `render` | Entries | Workspace |
| --- | --- | --- | :---: | :---: | :---: | --- | :---: | --- |
| `ace-code-text` | [`code`](../viewer/plugins/code/README.md) | `.abap`, `.abc`, `.as`, `.asm`, `.astro`, `.au3`, `.awk`, `.bas`, `.bat`, `.c`, `.cc`, `.clj`, `.coffee`, `.cpp`, `.cs`, `.css`, `.csv`, `.dart`, `.diff`, `.dockerfile`, `.dtd`, `.ejs`, `.elm`, `.erb`, `.erl`, `.ex`, `.exs`, `.fs`, `.fsx`, `.gcode`, `.gherkin`, `.gitignore`, `.glsl`, `.go`, `.graphql`, `.groovy`, `.h`, `.handlebars`, `.hbs`, `.hcl`, `.hh`, `.hpp`, `.hs`, `.htm`, `.html`, `.hxml`, `.ini`, `.ino`, `.ion`, `.jade`, `.java`, `.jl`, `.js`, `.json`, `.json5`, `.jsx`, `.kt`, `.kts`, `.less`, `.liquid`, `.lisp`, `.log`, `.lua`, `.m`, `.mak`, `.make`, `.markdown`, `.matlab`, `.md`, `.mk`, `.mm`, `.nim`, `.nix`, `.njk`, `.opf`, `.php`, `.pl`, `.pm`, `.prisma`, `.proto`, `.ps1`, `.py`, `.r`, `.raku`, `.rb`, `.rhtml`, `.rs`, `.sass`, `.scala`, `.scss`, `.sh`, `.sql`, `.styl`, `.svg`, `.swift`, `.tcl`, `.tex`, `.textile`, `.toml`, `.ts`, `.tsx`, `.twig`, `.txt`, `.v`, `.vbs`, `.vhd`, `.vhdl`, `.vue`, `.xml`, `.xq`, `.xquery`, `.yaml`, `.yml`, `.zig` | Yes | Yes | — | Chromium PNG | — | none |
| `apple-plist` | [`plist`](../viewer/plugins/plist/README.md) | `.plist` | Yes | Yes | — | Chromium PNG | — | none |
| `archive-metadata-viewer` | [`archive`](../viewer/plugins/archive/README.md) | `.7z`, `.aab`, `.apk`, `.br`, `.bz2`, `.bzip2`, `.cb7`, `.cbr`, `.cbt`, `.cbz`, `.crate`, `.deflate`, `.dfl`, `.docx`, `.ear`, `.egg`, `.epub`, `.gz`, `.gzip`, `.ipa`, `.jar`, `.jmod`, `.kmz`, `.lz4`, `.nupkg`, `.odf`, `.odg`, `.odp`, `.ods`, `.odt`, `.ppsx`, `.pptx`, `.pyz`, `.pyzw`, `.rar`, `.snupkg`, `.tar`, `.tar.bz2`, `.tar.gz`, `.tar.lz4`, `.tar.xz`, `.tar.zst`, `.tar.zstd`, `.tbz`, `.tbz2`, `.tgz`, `.txz`, `.tzst`, `.usdz`, `.vsix`, `.war`, `.whl`, `.xlsx`, `.xpi`, `.xz`, `.zip`, `.zip64`, `.zlib`, `.zst`, `.zstd`, `.zz` | Yes | Yes | — | Chromium PNG | Yes | none |
| `bi-report` | [`bi-report`](../viewer/plugins/bi-report/README.md) | `.pbit`, `.pbix`, `.twb`, `.twbx` | Yes | Yes | — | Chromium PNG | Yes | none |
| `bittorrent-metadata` | [`torrent`](../viewer/plugins/torrent/README.md) | `.torrent` | Yes | Yes | — | Chromium PNG | — | none |
| `browser-audio` | [`browser-audio`](../viewer/plugins/browser-audio/README.md) | `.aac`, `.adts`, `.fla`, `.flac`, `.m4a`, `.mp3`, `.mp4`, `.oga`, `.ogg`, `.opus`, `.wav`, `.wave`, `.webm` | Yes | Yes | — | Chromium PNG | — | optional |
| `browser-image` | [`browser-image`](../viewer/plugins/browser-image/README.md) | `.apng`, `.avif`, `.bmp`, `.cur`, `.dib`, `.gif`, `.heif`, `.heifs`, `.hif`, `.ico`, `.jfi`, `.jfif`, `.jif`, `.jpe`, `.jpeg`, `.jpg`, `.pjp`, `.pjpeg`, `.png`, `.webp` | Yes | — | — | Chromium PNG | — | none |
| `browser-video` | [`browser-video`](../viewer/plugins/browser-video/README.md) | `.3g2`, `.3gp`, `.lrf`, `.lrv`, `.m4v`, `.mov`, `.mp4`, `.qt`, `.webm` | Yes | Yes | — | Chromium PNG | — | optional |
| `cad-2d` | [`cad-2d`](../viewer/plugins/cad-2d/README.md) | `.dxf` | Yes | Yes | — | Chromium PNG | — | none |
| `cad-dwg` | [`cad-dwg`](../viewer/plugins/cad-dwg/README.md) | `.dwg` | Yes | Yes | — | Chromium PNG | — | none |
| `cad-exchange` | [`cad-exchange`](../viewer/plugins/cad-exchange/README.md) | `.brep`, `.iges`, `.igs`, `.step`, `.stp` | Yes | Yes | — | Chromium PNG | — | none |
| `calendar-contacts` | [`calendar-contacts`](../viewer/plugins/calendar-contacts/README.md) | `.ics`, `.vcf` | Yes | Yes | — | Chromium PNG | — | none |
| `camera-raw` | [`camera-raw`](../viewer/plugins/camera-raw/README.md) | `.arw`, `.cr2`, `.cr3`, `.crw`, `.dng`, `.nef`, `.nrw`, `.orf`, `.pef`, `.raf`, `.raw`, `.rw2`, `.rwl`, `.sr2`, `.srf` | Yes | Yes | — | Node PNG | — | none |
| `chm-reader` | [`chm`](../viewer/plugins/chm/README.md) | `.chm` | Yes | Yes | — | Chromium PNG | — | none |
| `comic-book-reader` | [`comic-book`](../viewer/plugins/comic-book/README.md) | `.cb7`, `.cbr`, `.cbt`, `.cbz` | Yes | Yes | — | Node PNG | Yes | none |
| `coreldraw` | [`coreldraw`](../viewer/plugins/coreldraw/README.md) | `.cdr`, `.cdt`, `.cmx` | Yes | Yes | — | Chromium PNG | — | none |
| `design-source` | [`design-source`](../viewer/plugins/design-source/README.md) | `.fig`, `.sketch` | Yes | Yes | — | Chromium PNG | — | none |
| `dev-array-viewer` | [`dev-array`](../viewer/plugins/dev-array/README.md) | `.npy`, `.npz` | Yes | Yes | — | Chromium PNG | — | none |
| `dev-native-binary-viewer` | [`dev-native-binary`](../viewer/plugins/dev-native-binary/README.md) | `.a`, `.bundle`, `.dll`, `.dylib`, `.elf`, `.exe`, `.lib`, `.node`, `.o`, `.obj`, `.out`, `.rlib`, `.so` | Yes | Yes | — | Chromium PNG | — | none |
| `dev-source-map-viewer` | [`dev-source-map`](../viewer/plugins/dev-source-map/README.md) | `.map` | Yes | Yes | — | Chromium PNG | — | none |
| `dev-wasm-viewer` | [`dev-wasm`](../viewer/plugins/dev-wasm/README.md) | `.wasm` | Yes | Yes | — | Chromium PNG | — | none |
| `dicom` | [`dicom`](../viewer/plugins/dicom/README.md) | `.dcm`, `.dicom` | Yes | Yes | — | Node PNG | — | none |
| `dji-osmo` | [`dji-osmo`](../viewer/plugins/dji-osmo/README.md) | `.jpeg`, `.jpg`, `.osv` | Yes | — | — | Chromium PNG | — | none |
| `djvu-reader` | [`djvu`](../viewer/plugins/djvu/README.md) | `.djv`, `.djvu` | Yes | Yes | — | Chromium PNG | — | none |
| `duckdb-data` | [`duckdb`](../viewer/plugins/duckdb/README.md) | `.arrow`, `.arrows`, `.csv`, `.csv.gz`, `.csv.zst`, `.ddb`, `.duckdb`, `.feather`, `.ipc`, `.json`, `.json.gz`, `.json.zst`, `.jsonl`, `.jsonl.gz`, `.jsonl.zst`, `.ndjson`, `.ndjson.gz`, `.ndjson.zst`, `.parq`, `.parquet`, `.pq`, `.tab`, `.tab.gz`, `.tab.zst`, `.tsv`, `.tsv.gz`, `.tsv.zst` | Yes | Yes | Yes | Chromium PNG | — | none |
| `epub-reader` | [`epub`](../viewer/plugins/epub/README.md) | `.epub` | Yes | Yes | — | Chromium PNG | — | none |
| `excel-workbook` | [`excel`](../viewer/plugins/excel/README.md) | `.123`, `.csv`, `.dbf`, `.dif`, `.et`, `.fods`, `.numbers`, `.ods`, `.prn`, `.qpw`, `.slk`, `.tsv`, `.wb1`, `.wb2`, `.wb3`, `.wk1`, `.wk2`, `.wk3`, `.wk4`, `.wks`, `.wq1`, `.wq2`, `.xlr`, `.xls`, `.xlsb`, `.xlsm`, `.xlsx`, `.xlw`, `.xml` | Yes | Yes | Yes | Chromium PNG | Yes | none |
| `ffmpeg-audio` | [`ffmpeg-audio`](../viewer/plugins/ffmpeg-audio/README.md) | `.aif`, `.aifc`, `.aiff`, `.m4a`, `.wav`, `.wma` | Yes | Yes | — | Chromium PNG | — | optional |
| `ffmpeg-video` | [`ffmpeg-video`](../viewer/plugins/ffmpeg-video/README.md) | `.asf`, `.avi`, `.flv`, `.mpeg`, `.mpg`, `.vob`, `.wmv` | Yes | Yes | — | Chromium PNG | — | optional |
| `fictionbook-reader` | [`fictionbook`](../viewer/plugins/fictionbook/README.md) | `.fb2`, `.fb2.zip`, `.zip` | Yes | Yes | — | Chromium PNG | — | none |
| `fits` | [`fits`](../viewer/plugins/fits/README.md) | `.fits`, `.fts` | Yes | Yes | — | Node PNG | — | none |
| `font-viewer` | [`font`](../viewer/plugins/font/README.md) | `.otf`, `.ttf`, `.woff`, `.woff2` | Yes | Yes | — | Chromium PNG | — | none |
| `garmin-fit` | [`garmin-fit`](../viewer/plugins/garmin-fit/README.md) | `.fit` | Yes | Yes | — | Chromium PNG | — | none |
| `general-raster` | [`general-raster`](../viewer/plugins/general-raster/README.md) | `.btf`, `.btiff`, `.geotif`, `.geotiff`, `.gtif`, `.gtiff`, `.icb`, `.ome.btf`, `.ome.tf2`, `.ome.tf8`, `.ome.tif`, `.ome.tiff`, `.pam`, `.pbm`, `.pgm`, `.pnm`, `.ppm`, `.ptif`, `.ptiff`, `.tf8`, `.tga`, `.tif`, `.tiff`, `.vda`, `.vst` | Yes | Yes | — | Node PNG | — | none |
| `gopro-max` | [`gopro-max`](../viewer/plugins/gopro-max/README.md) | `.360`, `.36p`, `.jpeg`, `.jpg` | Yes | — | — | Chromium PNG | — | none |
| `gpu-texture` | [`gpu-texture`](../viewer/plugins/gpu-texture/README.md) | `.dds`, `.ktx`, `.ktx2` | Yes | Yes | — | Node PNG | — | none |
| `hdr-image` | [`hdr-image`](../viewer/plugins/hdr-image/README.md) | `.exr`, `.hdr`, `.rgbe` | Yes | Yes | — | Node PNG | — | none |
| `hex-viewer` | [`hex`](../viewer/plugins/hex/README.md) | `*` | Yes | — | — | — | — | none |
| `http-archive` | [`har`](../viewer/plugins/har/README.md) | `.har` | Yes | Yes | — | Chromium PNG | — | none |
| `ifc` | [`ifc`](../viewer/plugins/ifc/README.md) | `.ifc` | Yes | Yes | — | Chromium PNG | — | none |
| `insta360` | [`insta360`](../viewer/plugins/insta360/README.md) | `.dng`, `.insp`, `.insv`, `.jpeg`, `.jpg`, `.lrv` | Yes | — | — | Chromium PNG | — | optional |
| `iso-image` | [`iso`](../viewer/plugins/iso/README.md) | `.iso` | Yes | Yes | — | Chromium PNG | Yes | none |
| `iwork` | [`iwork`](../viewer/plugins/iwork/README.md) | `.key`, `.pages` | Yes | Yes | — | Chromium PNG | — | none |
| `jupyter-notebook` | [`jupyter-notebook`](../viewer/plugins/jupyter-notebook/README.md) | `.ipynb` | Yes | Yes | — | Node PNG | Yes | none |
| `large-log-stream` | [`large-log`](../viewer/plugins/large-log/README.md) | `.csv`, `.err`, `.jsonl`, `.ldjson`, `.log`, `.ndjson`, `.syslog`, `.trace`, `.tsv`, `.txt` | Yes | Yes | — | Chromium PNG | — | none |
| `legacy-office` | [`legacy-office`](../viewer/plugins/legacy-office/README.md) | `.doc`, `.ppt`, `.rtf` | Yes | Yes | — | Chromium PNG | — | none |
| `mbox-archive` | [`mbox`](../viewer/plugins/mbox/README.md) | `.mbox` | Yes | Yes | — | Chromium PNG | Yes | none |
| `medical-volume` | [`medical-volume`](../viewer/plugins/medical-volume/README.md) | `.nhdr`, `.nii`, `.nii.gz`, `.nrrd` | Yes | Yes | — | Node PNG | — | optional |
| `mesh-3d` | [`mesh-3d`](../viewer/plugins/mesh-3d/README.md) | `.dae`, `.fbx`, `.glb`, `.gltf`, `.obj`, `.off`, `.ply`, `.skp`, `.stl` | Yes | Yes | — | Chromium PNG | — | optional |
| `microsoft-project` | [`mpp`](../viewer/plugins/mpp/README.md) | `.mpp` | Yes | Yes | — | Chromium PNG | — | none |
| `microsoft-publisher` | [`publisher`](../viewer/plugins/publisher/README.md) | `.pub` | Yes | Yes | — | Chromium PNG | — | none |
| `mind-map` | [`mind-map`](../viewer/plugins/mind-map/README.md) | `.mm`, `.mmap`, `.xmind` | Yes | Yes | — | Chromium PNG | — | optional |
| `minidump` | [`minidump`](../viewer/plugins/minidump/README.md) | `.dmp`, `.mdmp` | Yes | Yes | — | Chromium PNG | — | none |
| `ml-weights` | [`ml-weights`](../viewer/plugins/ml-weights/README.md) | `.gguf`, `.safetensors` | Yes | Yes | — | Chromium PNG | — | none |
| `mobi-reader` | [`mobi`](../viewer/plugins/mobi/README.md) | `.azw`, `.azw3`, `.mobi`, `.pdb`, `.prc` | Yes | Yes | — | Chromium PNG | — | none |
| `modern-raster` | [`modern-raster`](../viewer/plugins/modern-raster/README.md) | `.heic`, `.heif`, `.heifs`, `.hif`, `.jxl` | Yes | Yes | — | Node PNG | — | none |
| `non-native-audio` | [`non-native-audio`](../viewer/plugins/non-native-audio/README.md) | `.mka`, `.wav`, `.wave` | Yes | Yes | — | Chromium PNG | — | optional |
| `non-native-video` | [`non-native-video`](../viewer/plugins/non-native-video/README.md) | `.m2t`, `.m2ts`, `.mk3d`, `.mkv`, `.mov`, `.mts`, `.ogg`, `.ogv`, `.qt`, `.ts` | Yes | Yes | — | Chromium PNG | — | optional |
| `ofd-reader` | [`ofd`](../viewer/plugins/ofd/README.md) | `.ofd` | Yes | Yes | — | Chromium PNG | — | none |
| `ofx-statement` | [`ofx-statement`](../viewer/plugins/ofx-statement/README.md) | `.ofx`, `.qbo`, `.qfx` | Yes | Yes | — | Chromium PNG | — | none |
| `opendocument` | [`opendocument`](../viewer/plugins/opendocument/README.md) | `.odp`, `.odt` | Yes | Yes | — | Chromium PNG | Yes | none |
| `ora-krita` | [`ora-krita`](../viewer/plugins/ora-krita/README.md) | `.kra`, `.ora` | Yes | Yes | — | Node PNG | — | none |
| `outlook-pst` | [`pst`](../viewer/plugins/pst/README.md) | `.ost`, `.pst` | Yes | Yes | — | Chromium PNG | Yes | none |
| `pdfjs-pdf` | [`pdf`](../viewer/plugins/pdf/README.md) | `.ai`, `.pdf` | Yes | Yes | — | Chromium PNG | Yes | none |
| `photoshop-document` | [`photoshop`](../viewer/plugins/photoshop/README.md) | `.psb`, `.psd` | Yes | Yes | — | Node PNG | — | none |
| `pickle-inspector` | [`pickle-inspector`](../viewer/plugins/pickle-inspector/README.md) | `.pickle`, `.pkl`, `.pt`, `.pth` | Yes | Yes | — | Chromium PNG | — | none |
| `pixelmator-pxd` | [`pixelmator-pxd`](../viewer/plugins/pixelmator-pxd/README.md) | `.pxd` | Yes | Yes | — | Node PNG | — | none |
| `point-cloud` | [`point-cloud`](../viewer/plugins/point-cloud/README.md) | `.las`, `.laz`, `.pcd`, `.xyz` | Yes | Yes | — | Chromium PNG | — | none |
| `postscript-document` | [`postscript`](../viewer/plugins/postscript/README.md) | `.ai`, `.eps`, `.epsf`, `.epsi`, `.ps` | Yes | Yes | — | Chromium PNG | — | none |
| `powerpoint-presentation` | [`powerpoint`](../viewer/plugins/powerpoint/README.md) | `.ppsx`, `.pptx` | Yes | Yes | — | Chromium PNG | Yes | none |
| `print-3d` | [`print-3d`](../viewer/plugins/print-3d/README.md) | `.3mf`, `.amf` | Yes | Yes | — | Chromium PNG | — | none |
| `safe-svg` | [`svg`](../viewer/plugins/svg/README.md) | `.svg`, `.svgz` | Yes | Yes | — | Chromium PNG | — | none |
| `scene-3d` | [`scene-3d`](../viewer/plugins/scene-3d/README.md) | `.splat`, `.spz`, `.usd`, `.usda`, `.usdc`, `.usdz` | Yes | Yes | — | Chromium PNG | — | none |
| `scientific-data` | [`scientific-data`](../viewer/plugins/scientific-data/README.md) | `.h5`, `.hdf5`, `.mat`, `.nc`, `.nc4` | Yes | Yes | — | Node PNG | — | none |
| `self-describing-binary` | [`self-describing-binary`](../viewer/plugins/self-describing-binary/README.md) | `.bson`, `.cbor`, `.mpk`, `.msgpack` | Yes | Yes | — | Chromium PNG | — | none |
| `sqlite-database` | [`sqlite`](../viewer/plugins/sqlite/README.md) | `.db`, `.sqlite`, `.sqlite3` | Yes | Yes | Yes | Chromium PNG | — | none |
| `statistical-data` | [`stat-data`](../viewer/plugins/stat-data/README.md) | `.dta`, `.por`, `.sas7bdat`, `.sav`, `.xpt`, `.zsav` | Yes | Yes | Yes | Chromium PNG | — | none |
| `subtitle-viewer` | [`subtitles`](../viewer/plugins/subtitles/README.md) | `.ass`, `.dfxp`, `.lrc`, `.sbv`, `.srt`, `.ssa`, `.sub`, `.ttml`, `.vtt` | Yes | Yes | — | Chromium PNG | — | none |
| `visio` | [`visio`](../viewer/plugins/visio/README.md) | `.vsd`, `.vsdx` | Yes | Yes | — | Chromium PNG | — | none |
| `word-document` | [`word`](../viewer/plugins/word/README.md) | `.docx` | Yes | Yes | — | Chromium PNG | Yes | none |
| `x509-certificate` | [`certificate`](../viewer/plugins/certificate/README.md) | `.cer`, `.crt`, `.csr`, `.der`, `.p7b`, `.p7c`, `.pem` | Yes | Yes | — | Chromium PNG | — | none |
| `xps-reader` | [`xps`](../viewer/plugins/xps/README.md) | `.oxps`, `.xps` | Yes | Yes | — | Chromium PNG | — | none |
