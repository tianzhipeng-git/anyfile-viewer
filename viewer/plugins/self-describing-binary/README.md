# BSON / CBOR / MessagePack viewer

Inspects self-describing binary documents — BSON (MongoDB `.bson` dumps), CBOR and
MessagePack — as an expandable value tree without installing any CLI or uploading
the file. Small hand-written decoders run entirely in the browser.

## Capabilities

- Decodes a single top-level document into a filterable tree: maps, arrays,
  integers, floats, strings, byte strings, timestamps, booleans and nulls.
- BSON is confirmed structurally (length-prefixed document whose declared size
  matches the file); CBOR and MessagePack are routed by extension plus a leading-byte
  shape check, since neither format carries magic bytes.
- Recognises the CBOR epoch-datetime tag and the MessagePack timestamp extension,
  rendering both as ISO dates.
- Agent `./extract`: `inspect` reports the detected format and top-level targets;
  `read` returns a paginated, filterable JSON view of the root or a single top-level key.

## Limits

- One top-level document per file; trailing records after the first value are ignored.
- Documents are buffered in full and capped at 64 MiB, 500,000 values and 2,048
  nesting levels.

## Implementation

- `src/values.ts`: shared `DataValue` tree, errors and decode budget.
- `src/bson-decode.ts`, `src/cbor-decode.ts`, `src/msgpack-decode.ts`: the three decoders.
- `src/detect.ts`: format sniffing and dispatch.
- `src/load.ts`: bounded whole-file read from `Blob` (Web) or `BinarySource` (Agent).
- `src/probe.ts`: bounded header probe.
- `src/index.ts` / `src/ui.ts`: viewer entry and the inspector tree UI.
- `src/extract.ts`: Agent structured extractor.

## Verify

```bash
pnpm test viewer/plugins/self-describing-binary
```
