# Subtitle Viewer (`@anyfile/subtitle-viewer`)

Local read-only viewer and Agent `./extract` provider for timed subtitle and lyric formats.

## Supported Formats

- **SubRip** (`.srt`)
- **WebVTT** (`.vtt`)
- **SubStation Alpha** (`.ass`, `.ssa`)
- **YouTube SubViewer** (`.sbv`)
- **MicroDVD / SubViewer 2.0** (`.sub`, text-based only; binary VobSub `.sub` is rejected)
- **Synchronized Lyrics** (`.lrc`)
- **Timed Text Markup Language** (`.ttml`, `.dfxp`)

## Architecture & Shared Integration

- Pure TypeScript parser and cue lookup live in `@anyfile/viewer-rendering/subtitles` (zero DOM dependencies, shared by Web and Node `./extract`).
- Media players (`browser-video`, `non-native-video`, `ffmpeg-video`, `browser-audio`, `non-native-audio`, `ffmpeg-audio`) reuse `@anyfile/viewer-rendering/media-subtitles` to automatically discover matching workspace subtitle files (`<stem>.<ext>` and `<stem>[._-]<lang>.<ext>`) via `WorkspaceReader`, render a track switcher, and display synchronized captions/lyrics.
- Standalone Web view uses `@anyfile/viewer-ui` (`createInspectorShell`, paginated cue table, transcript view, metadata tab, and live text/speaker filter).
- Agent `./extract` exposes `cues`, `transcript`, and `summary` targets with pagination and `filter` support.

## Limits

- Input budget: 32 MiB (`resource-limit` above cap); probe reads at most 64 KiB.
- Cue cap: 100,000 cues per file (truncated with notice if exceeded).
- ASS/SSA override tags, WebVTT styling blocks, and HTML formatting tags are stripped to safe plain text; advanced karaoke/positioning/vector drawing commands are not rendered.
- Binary subtitle formats (VobSub `.sub`/`.idx`, PGS `.sup`) are rejected.

## Verification

```bash
pnpm test viewer/plugins/subtitles
```
