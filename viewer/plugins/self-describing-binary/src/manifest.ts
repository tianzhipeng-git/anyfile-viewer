import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const selfDescribingBinaryManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "self-describing-binary",
  name: { en: "BSON / CBOR / MessagePack viewer", "zh-CN": "BSON / CBOR / MessagePack 查看器" },
  formats: [
    {
      name: { en: "BSON document", "zh-CN": "BSON 文档" },
      extensions: [".bson"],
      mimeTypes: ["application/bson"],
    },
    {
      name: { en: "CBOR document", "zh-CN": "CBOR 文档" },
      extensions: [".cbor"],
      mimeTypes: ["application/cbor"],
    },
    {
      name: { en: "MessagePack document", "zh-CN": "MessagePack 文档" },
      extensions: [".msgpack", ".mpk"],
      mimeTypes: ["application/msgpack", "application/x-msgpack"],
    },
  ],
  workspaceAccess: "none",
} as const satisfies ViewerPluginManifest;
