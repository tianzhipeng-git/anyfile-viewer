# Subtitle Examples

Original CC0-1.0 test fixtures created for `@anyfile/subtitle-viewer`:

- `sample.srt`: SubRip subtitle file with multiline cues and inline HTML tags.
- `sample.vtt`: WebVTT caption file with header metadata, `NOTE` block, cue settings, and `<v Speaker>` voice tags.
- `sample.ass`: Advanced SubStation Alpha script with `[Script Info]`, `[V4+ Styles]`, `[Events]`, override tags, speaker names, and commas inside dialogue.
- `sample.lrc`: Synchronized LRC lyrics file with metadata tags and repeated multi-timestamp chorus line.
- `sample.sbv`: YouTube SubViewer (`.sbv`) caption file.
- `sample.ttml`: W3C TTML XML caption file with clock and metric duration attributes.
- `disguised-vobsub.sub`: Negative binary MPEG-PS VobSub `.sub` header that must be rejected by `probeSubtitle`.
