import { defineFormat } from "./define-format";

export const logFormat = defineFormat(
  "log",
  "developer-artifacts",
  4,
  {
    name: "Log file",
    title: "Open Large LOG Files Online",
    description: "Inspect huge .log, .syslog and .trace files locally with instant scrolling, level colors and regex search.",
    introduction:
      "Server and application logs often grow to gigabytes and contain sensitive production details that should never be uploaded. Anyfile reads small local slices on demand so huge logs open immediately, highlights severity levels, and filters matches with substring or regular expressions right on your device.",
    canShow: [
      "Instant scrolling across multi-gigabyte log files without freezing",
      "Color-coded severity markers for FATAL, ERROR, WARN, INFO, DEBUG and TRACE lines",
      "Streaming substring and regular expression search with highlighted matches",
      "One-click level filters and structured inspection for JSON log entries",
      "Character encoding switching for UTF-8, GB18030, Shift_JIS and Latin-1 logs",
    ],
    limitations: [
      "Read-only inspection: log files are not edited or saved back",
      "Very long single lines are capped at 4 KiB in the list and 64 KiB in the detail drawer",
      "Search results cap at 200,000 matching lines per query to keep memory bounded",
      "Binary or compressed logs must be decompressed before viewing",
    ],
    faq: [
      {
        question: "Can I open a 2 GB log file without crashing my browser?",
        answer:
          "Yes. Only the visible slice around your current scroll position is read from disk, so multi-gigabyte logs open immediately without loading the entire file into memory.",
      },
      {
        question: "Are my production logs uploaded anywhere?",
        answer:
          "No. Everything stays on your device, including streaming search and regular expression filtering.",
      },
      {
        question: "Does it support JSON-formatted logs?",
        answer:
          "Yes. If a log file contains JSON objects per line, severity levels are detected automatically and clicking any row displays its formatted fields.",
      },
    ],
  },
  {
    name: "日志文件",
    title: "在线打开超大 LOG 日志文件 — 本地秒开与正则搜索",
    description: "在本地秒开数 GB 的 .log、.syslog 与 .trace 日志，支持级别高亮、流式正则搜索与行详情查看。",
    introduction:
      "服务端与应用日志动辄数 GB 且包含敏感业务信息，不宜上传到外部服务。Anyfile 按需读取本地文件切片，无需整文件加载即可秒开超大日志，自动高亮严重级别，并在本机流式执行关键字与正则筛选。",
    canShow: [
      "数 GB 日志文件秒开与平滑虚拟滚动，不卡死浏览器",
      "自动高亮 FATAL、ERROR、WARN、INFO、DEBUG 与 TRACE 级别",
      "流式关键字与正则表达式搜索，实时统计并高亮命中片段",
      "按日志级别一键筛选，并支持 JSON 日志行的结构化字段展开",
      "支持 UTF-8、GB18030/GBK、Shift_JIS 与 Latin-1 等编码切换",
    ],
    limitations: [
      "仅提供只读排查，不修改或写回原日志文件",
      "超长单行在列表中截取前 4 KiB，详情面板最多显示 64 KiB",
      "单次流式筛选最多保留前 200,000 条匹配记录以控制内存",
      "压缩日志需先解压后再打开",
    ],
    faq: [
      {
        question: "打开几个 GB 的日志文件会让浏览器卡死吗？",
        answer: "不会。查看器只按当前滚动位置读取小块文件切片，无需将整个文件载入内存即可秒开。",
      },
      {
        question: "生产环境日志会被上传到服务器吗？",
        answer: "不会。文件读取、级别筛选与流式正则搜索全部在本地设备上完成。",
      },
      {
        question: "支持 JSON 格式的结构化日志吗？",
        answer: "支持。按行存储 JSON 对象的日志会自动识别日志级别，点击任意行即可展开格式化字段。",
      },
    ],
  },
  {},
  undefined,
  ["syslog", "err", "trace"],
);
