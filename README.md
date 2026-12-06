# Anyfile Viewer

**Open more kinds of files, right in your browser.**

English · [简体中文](README.zh-CN.md)

[Open the viewer](https://www.anyfile.top/en/view) · [Explore formats](https://www.anyfile.top/en/formats) · [Capability matrix](docs/format-matrix.md) · [AI Agent Skill & MCP](https://www.anyfile.top/en/agent) · [Report an issue](https://github.com/tianzhipeng-git/anyfile-viewer/issues)

Anyfile Viewer is a free, open-source file viewer that reads and previews local files on your device. No desktop installation, no account, and no file uploads for previewing.

The goal is broad format coverage with useful, fast, read-only previews. It focuses on viewing rather than editing, with lightweight startup and bounded resource use for large files.

Start with [SketchUp SKP models](https://www.anyfile.top/en/formats/skp), [Photoshop PSB previews](https://www.anyfile.top/en/formats/psb), [Insta360 originals](https://www.anyfile.top/en/viewers/insta360) or [APNG animations](https://www.anyfile.top/en/formats/apng). Each guide explains the supported files and viewing limits.

No file handy? [Open an original APNG sample](https://www.anyfile.top/en/view#file=https%3A%2F%2Fwww.anyfile.top%2Fsamples%2Fanimation%2Fanimated.apng) to try the viewer. Pause and frame controls are available when your browser supports frame decoding.

## What you can open

| Category | Examples |
| --- | --- |
| Documents & spreadsheets | PDF, DOCX, PPTX, XLSX, XLS, XLSB, ODS, Numbers |
| Images & design | JPEG, PNG, WebP, SVG, TIFF, HEIC/HEIF, JPEG XL, camera RAW, PSD, PXD, EPS/PostScript |
| Audio & video | MP3, WAV, FLAC, Ogg, MP4, WebM, MOV, MKV, and selected non-native codecs |
| 360° camera media | Supported Insta360, GoPro MAX, and DJI Osmo 360 photos and videos |
| Ebooks & comics | EPUB, unencrypted MOBI/AZW3, FictionBook, CBZ, CBR |
| Data & databases | CSV, JSON, Parquet, Arrow, DuckDB, SQLite, HAR |
| CAD, 3D & point clouds | DXF, DWG, STEP, IGES, OBJ, glTF/GLB, STL, 3MF, LAS/LAZ, PCD |
| Code & developer files | Source code, configuration files, NumPy arrays, source maps, WebAssembly structure |
| Archives & packages | File listings and metadata for ZIP, RAR, 7z, TAR, and supported package formats |
| Other binary files | Hexadecimal inspection as a fallback |

These are examples, not a complete compatibility list. Preview depth varies by format: some viewers render full pages or interactive models, while others show embedded previews, structure, or metadata. Media playback depends on the codec inside the container and the browser. Large files remain subject to device memory and browser limits.

See the [searchable format directory](https://www.anyfile.top/en/formats) or the repository [Web/Agent capability matrix](docs/format-matrix.md) for individual capabilities and limitations.

## Use it

1. Open the [viewer workspace](https://www.anyfile.top/en/view).
2. Select files, drag them into the workspace, or open a folder where the browser supports it.
3. Choose a file in the sidebar to load its viewer.

The interface is available in English and Simplified Chinese. Folder access and some decoding features depend on browser capabilities.

### Local processing and privacy

Selected files are read, decoded, and rendered in your browser; their contents are not uploaded for conversion or previewing. Viewer code, WebAssembly decoders, and other runtime assets may be downloaded on demand, so local processing does not mean fully offline operation.

The hosted site uses Google Analytics 4 after visitor consent, and Vercel Speed Insights for page performance. Product events exclude file names and contents. See [measurement setup](docs/product-measurement.md) for event definitions and reporting. Feedback is sent only when you submit the form and does not attach your files. See the [privacy policy](https://www.anyfile.top/en/privacy) for details.

## Use with AI Agents

The same local, read-only format engine is published on npm as [`anyfile-cli`](viewer/agent/README.md) for Coding Agents and MCP clients. There are two ways to connect it:

**Skill + CLI** for agents with a shell (Claude Code, Codex, Cursor, Gemini CLI, …). The [skill](skills/anyfile/SKILL.md) teaches the agent the inspect → read / query / render workflow, and the agent runs the CLI through `npx -y anyfile-cli`:

```bash
npx skills add tianzhipeng-git/anyfile-skills

# Claude Code can also use the plugin marketplace
/plugin marketplace add tianzhipeng-git/anyfile-skills
/plugin install anyfile@anyfile-skills
```

**MCP** for clients without a shell (Claude Desktop, chat apps). It provides the tools `inspect_file`, `read_file`, `query_file`, and `render_file`:

```json
{ "mcpServers": { "anyfile": { "command": "npx", "args": ["-y", "anyfile-cli", "mcp", "--allow-dir", "/abs/path/to/files"] } } }
```

Requires Node.js 24+. See the [AI Agent guide](https://www.anyfile.top/en/agent) for details.

## Run locally

Requires **Node.js 24.x** and **pnpm 10.32.1**.

```bash
git clone https://github.com/tianzhipeng-git/anyfile-viewer.git
cd anyfile-viewer
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000). The root redirects to `/en`; the Chinese workspace is at `/zh-CN/view`.

`pnpm dev` and `pnpm build` prepare the required browser assets automatically. Ordinary application builds use the checked-in or package-provided runtime artifacts and do not compile native dependencies from source.

Optional environment variables in `.env.local`:

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SITE_URL` | Site URL used for metadata; defaults to localhost in development and `https://www.anyfile.top` in production. |
| `NEXT_PUBLIC_FEEDBACK_ENDPOINT` | Enables feedback submission to the separate Cloudflare Worker + D1 service. Omit it to leave submission disabled. |

Feedback setup and deployment are covered in the [feedback service README](services/feedback/README.md).

### Validate and build

```bash
pnpm test
pnpm lint
pnpm build
pnpm start
```

`pnpm test` runs application and workspace package tests. The production build also checks viewer bundle boundaries, initial JavaScript size, and runtime asset policies.

To test one plugin:

```bash
pnpm test viewer/plugins/pdf
```

Deploy as a Next.js application and preserve the response headers in `next.config.ts`, including the viewer's cross-origin isolation headers. See the [loading and deployment guide](docs/viewer-loading-and-deployment.md).

## Project structure

Built with Next.js, React, TypeScript, and a pnpm workspace. Format implementations load on demand through a shared viewer protocol.

| Path | Responsibility |
| --- | --- |
| `src/app/[locale]/` | Localized pages: home, categories, formats, plugin details, and viewer workspace |
| `src/components/` | Website shell and file workspace |
| `src/content/` | Format catalog and bilingual page content |
| `src/lib/viewer-registrations.ts`, `src/lib/registrations/` | Web host dynamic `load()` bindings grouped by domain |
| `viewer/registry/` | Shared plugin routing order, manifests, and `./probe` table |
| `viewer/agent/` | `@anyfile/agent` CLI, MCP stdio server, `worker_threads` pool, and Vite `renderer-host`; `dist/` is the npm package `anyfile-cli` |
| `skills/anyfile/` | Agent Skill source, mirrored to [anyfile-skills](https://github.com/tianzhipeng-git/anyfile-skills) for installation |
| `viewer/plugins/` | Individual format viewers, optional `./extract`, and per-plugin `policy.json` |
| `viewer/protocol/` | Host/plugin interfaces and validation |
| `viewer/ui/`, `viewer/rendering*/` | Shared UI and rendering infrastructure |
| `viewer/runtime-assets/`, `viewer/plugin-policies.json` | Runtime asset loading and global budgets |
| `tools/`, `third_party/` | Source-build recipes and audited third-party artifacts |
| `services/feedback/` | Optional feedback backend |

## Contributing

Bug reports, new format viewers, and improvements to existing previews are welcome. For a reproducible issue, include the file extension, browser version, expected result, and actual behavior. Use a non-sensitive sample if one is needed.

Before changing a viewer, read the relevant project guides (currently in Chinese):

- [Plugin protocol](docs/viewer-plugin-protocol.md) — manifests, selection, workspace access, and lifecycle.
- [Rendering guidelines](docs/viewer-rendering-guidelines.md) — layout, asynchronous rendering, accessibility, and content safety.
- [Loading and deployment](docs/viewer-loading-and-deployment.md) — dynamic imports, Workers/WASM, runtime assets, and response headers.
- [Shared UI and rendering architecture](docs/viewer-ui-and-rendering-architecture.md) — shared packages and renderer boundaries.
- [Source-built dependencies](docs/viewer-source-built-dependencies.md) — build recipes, patches, and vendored artifacts.

Keep previews local and read-only, load heavy dependencies on demand, and document the supported subset of a format honestly.

## License

Project-owned code is licensed under [Apache-2.0](LICENSE). Third-party libraries and runtime assets retain their own licenses; see [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

### Public files, README buttons and embeds

At the top of the workspace sidebar, click **Open link** to open a public file and copy a preview link, README badge or iframe HTML. Any public HTTPS file URL is supported (CORS required, up to 128 MiB). Downloads happen directly in your browser; local files are never uploaded or shared.

```markdown
[![Open in Anyfile](https://www.anyfile.top/brand/open-in-anyfile.svg)](https://www.anyfile.top/en/view#file=https%3A%2F%2Fraw.githubusercontent.com%2Fmwaskom%2Fseaborn-data%2Fmaster%2Firis.csv)
```

Websites can embed `/en/embed#file=…` (or `/zh-CN/embed#file=…`). Some formats require an isolated parent page or the **Open in new window** link. Authentication, redirects and related remote files are unsupported. See the [public integration guide](https://www.anyfile.top/en/integrations) or [repository documentation](docs/public-file-embedding.md).
