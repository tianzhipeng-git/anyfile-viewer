# Examples

Real sample documents generated with standard libraries for the self-describing
binary formats, each encoding the same record (`name`, `version`, `active`,
`ratio`, `tags`, `nested`, `created`, `count`).

| File | Format | Produced with |
|---|---|---|
| `sample.bson` | BSON | Python `bson` (PyMongo) `bson.encode` |
| `sample.cbor` | CBOR | Python `cbor2` `cbor2.dumps` |
| `sample.msgpack` | MessagePack | Python `msgpack` `msgpack.packb` |

Use as test fixtures only.
