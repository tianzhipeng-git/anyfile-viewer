import { defineFormat } from "./define-format";

export const bsonFormat = defineFormat(
  "bson",
  "code-data",
  4,
  {
    name: "BSON document",
    title: "Open BSON Files Online",
    description: "Inspect a BSON (MongoDB dump) document as an expandable tree right in your browser.",
    introduction: "BSON is the binary document format stored by MongoDB, including documents written by mongodump as .bson files. Anyfile decodes the length-prefixed document locally and shows every field as an expandable tree with instant filtering.",
    canShow: ["Documents, arrays, numbers, strings, binary blobs and dates", "Instant filtering by key or value", "Read-only structured listing for AI agents"],
    limitations: ["One top-level document per file; the whole file must be a single BSON document", "Documents above 64 MiB are rejected"],
    faq: [{ question: "Can Anyfile restore a MongoDB backup?", answer: "No. It only reads a single .bson document for inspection; use mongorestore to load a dump into a database." }],
  },
  {
    name: "BSON 文档",
    title: "在线打开 BSON 文件",
    description: "在浏览器中以可展开树查看 BSON（MongoDB 导出）文档。",
    introduction: "BSON 是 MongoDB 存储的二进制文档格式，mongodump 导出的 .bson 文件也使用该格式。Anyfile 在本地解码带长度前缀的文档，把每个字段以可展开树呈现并支持即时筛选。",
    canShow: ["文档、数组、数字、字符串、二进制块与日期", "按键或值即时筛选", "面向 AI Agent 的只读结构化清单"],
    limitations: ["每个文件只含一个顶层文档；整个文件必须是单个 BSON 文档", "超过 64 MiB 的文档会被拒绝"],
    faq: [{ question: "Anyfile 能恢复 MongoDB 备份吗？", answer: "不能。它只读取单个 .bson 文档以供检查；把导出装载进数据库请使用 mongorestore。" }],
  },
  { possibleLevels: [4] },
);

export const cborFormat = defineFormat(
  "cbor",
  "code-data",
  4,
  {
    name: "CBOR document",
    title: "Open CBOR Files Online",
    description: "Inspect a CBOR document as an expandable tree right in your browser.",
    introduction: "CBOR is a compact binary encoding used by IoT, COSE and RPC payloads. Anyfile decodes the self-describing CBOR item locally and shows maps, arrays and scalars as an expandable tree with instant filtering.",
    canShow: ["Maps, arrays, integers, floats, strings, byte strings and tagged timestamps", "Instant filtering by key or value", "Read-only structured listing for AI agents"],
    limitations: ["One top-level CBOR item per file; trailing bytes are ignored", "Documents above 64 MiB are rejected"],
    faq: [{ question: "How is the CBOR format detected?", answer: "The viewer routes .cbor files to the CBOR decoder and checks the leading byte shape; unknown markers are rejected with a clear error." }],
  },
  {
    name: "CBOR 文档",
    title: "在线打开 CBOR 文件",
    description: "在浏览器中以可展开树查看 CBOR 文档。",
    introduction: "CBOR 是 IoT、COSE 与 RPC 载荷常用的紧凑二进制编码。Anyfile 在本地解码自描述 CBOR 项，把映射、数组与标量以可展开树呈现并支持即时筛选。",
    canShow: ["映射、数组、整数、浮点、字符串、字节串与带标签时间戳", "按键或值即时筛选", "面向 AI Agent 的只读结构化清单"],
    limitations: ["每个文件只含一个顶层 CBOR 项；其后的字节被忽略", "超过 64 MiB 的文档会被拒绝"],
    faq: [{ question: "CBOR 格式如何识别？", answer: "查看器把 .cbor 文件交给 CBOR 解码器并检查前导字节形态；未知标记会以明确错误拒绝。" }],
  },
  { possibleLevels: [4] },
);

export const msgpackFormat = defineFormat(
  "msgpack",
  "code-data",
  4,
  {
    name: "MessagePack document",
    title: "Open MessagePack Files Online",
    description: "Inspect a MessagePack document as an expandable tree right in your browser.",
    introduction: "MessagePack is a compact binary serialization used by RPC, caches and embedded systems. Anyfile decodes the self-describing MessagePack value locally and shows maps, arrays and scalars as an expandable tree with instant filtering.",
    canShow: ["Maps, arrays, integers, floats, strings, binary data and timestamps", "Instant filtering by key or value", "Read-only structured listing for AI agents"],
    limitations: ["One top-level value per file; trailing bytes are ignored", "Documents above 64 MiB are rejected"],
    faq: [{ question: "Does it support the MessagePack timestamp extension?", answer: "Yes. The 32, 64 and 96-bit timestamp extension forms are decoded to an ISO date." }],
  },
  {
    name: "MessagePack 文档",
    title: "在线打开 MessagePack 文件",
    description: "在浏览器中以可展开树查看 MessagePack 文档。",
    introduction: "MessagePack 是 RPC、缓存与嵌入式系统常用的紧凑二进制序列化格式。Anyfile 在本地解码自描述 MessagePack 值，把映射、数组与标量以可展开树呈现并支持即时筛选。",
    canShow: ["映射、数组、整数、浮点、字符串、二进制数据与时间戳", "按键或值即时筛选", "面向 AI Agent 的只读结构化清单"],
    limitations: ["每个文件只含一个顶层值；其后的字节被忽略", "超过 64 MiB 的文档会被拒绝"],
    faq: [{ question: "支持 MessagePack 时间戳扩展吗？", answer: "支持。32、64 与 96 位时间戳扩展形式都会解码为 ISO 日期。" }],
  },
  { possibleLevels: [4] },
  undefined,
  ["mpk"],
);
