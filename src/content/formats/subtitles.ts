import { defineFormat } from "./define-format";

export const srtFormat = defineFormat(
  "srt",
  "images-video",
  4,
  {
    name: "SubRip subtitles",
    title: "Open SRT Subtitle Files Online",
    description: "Read SRT subtitles in your browser with timed cues, search and plain transcript view.",
    introduction: "SubRip (.srt) is the most common text subtitle format for movies, lectures and recordings. Anyfile opens .srt files directly on your device, shows every timestamped line in a searchable table or clean transcript, and automatically pairs matching subtitles when you play a video from the same folder.",
    canShow: [
      "Every timed cue with start time, end time and cleaned subtitle text",
      "A plain transcript view for reading or copying dialogue quickly",
      "Instant search across all subtitle lines and metadata summary",
      "Automatic subtitle overlay when playing a matching video or audio file in the same folder",
    ],
    limitations: [
      "Read-only viewing; timing shifts, editing and format conversion are not included",
      "Inline formatting tags are stripped to plain text",
      "Files above 32 MiB are rejected and lists above 100,000 cues are truncated",
    ],
    faq: [
      { question: "Can I view subtitles while playing a video?", answer: "Yes. Open the folder containing both the video and its matching .srt file, then play the video to see the subtitle track automatically loaded with a track switcher." },
      { question: "Are my subtitle files uploaded?", answer: "No. Everything is read locally in your browser." },
    ],
  },
  {
    name: "SubRip 字幕",
    title: "在线打开 SRT 字幕文件",
    description: "在浏览器中本地查看 SRT 字幕的时间轴条目、全文检索与纯文本转录。",
    introduction: "SubRip（.srt）是影视、课程与录音最常用的文本字幕格式。Anyfile 在本地直接解析 .srt 文件，以可搜索的时间轴表格或纯文本展示全部字幕，并在打开同目录音视频时自动加载匹配字幕。",
    canShow: [
      "每条字幕的开始时间、结束时间与清理后的正文内容",
      "便于快速通读与复制的纯文本转录视图",
      "按正文关键词即时筛选，并展示总时长与条目统计",
      "打开包含同名字幕的文件夹播放音视频时自动叠加显示并可切换轨道",
    ],
    limitations: [
      "仅支持只读查看，不提供时间轴调校、编辑或格式转换",
      "行内样式标签会清理为纯文本展示",
      "超过 32 MiB 的文件会被拒绝，超过 100,000 条字幕会截断显示",
    ],
    faq: [
      { question: "播放视频时能自动加载同名字幕吗？", answer: "可以。打开包含视频与同名 .srt 文件的文件夹，播放视频时会自动发现并挂载字幕，并在顶部栏提供轨道切换。" },
      { question: "字幕文件会上传到服务器吗？", answer: "不会，所有解析与显示都在本地浏览器完成。" },
    ],
  },
  undefined,
  undefined,
  ["sbv", "sub"],
);

export const vttFormat = defineFormat(
  "vtt",
  "images-video",
  4,
  {
    name: "WebVTT captions",
    title: "Open WebVTT (.vtt) Files Online",
    description: "Read WebVTT caption tracks locally with timestamps, speakers, search and transcript view.",
    introduction: "WebVTT (.vtt) is the standard web caption and transcript format used by video players and meeting recordings. Anyfile reads cues, speaker voice labels and header notes locally, and pairs matching .vtt files automatically during folder media playback.",
    canShow: [
      "Timed captions with start/end times and speaker names from voice tags",
      "Searchable cue table, plain transcript and file header metadata",
      "Automatic pairing when playing matching videos or audio in the same folder",
    ],
    limitations: [
      "Read-only preview without caption editing or re-timing",
      "Embedded CSS styling blocks and positioning regions are ignored",
      "Files above 32 MiB are rejected",
    ],
    faq: [
      { question: "Does it show speaker names from WebVTT voice tags?", answer: "Yes. Speaker names written in voice tags are extracted into a dedicated speaker column and transcript prefix." },
    ],
  },
  {
    name: "WebVTT 字幕",
    title: "在线打开 WebVTT（.vtt）字幕",
    description: "在本地读取 WebVTT 字幕轨道，查看时间戳、说话人、全文搜索与纯文本。",
    introduction: "WebVTT（.vtt）是网页视频与会议录屏常用的标准字幕格式。Anyfile 在本地解析时间轴条目、说话人标签与头部元数据，并在打开文件夹播放音视频时自动挂载匹配的 .vtt 字幕。",
    canShow: [
      "带开始/结束时间与说话人名称的字幕条目",
      "可搜索的条目表、纯文本视图与文件头元数据",
      "同目录音视频播放时自动发现并切换字幕轨道",
    ],
    limitations: [
      "仅支持只读查看，不提供字幕编辑或重排时间轴",
      "忽略内嵌样式块与画面定位区域设置",
      "超过 32 MiB 的文件会被拒绝",
    ],
    faq: [
      { question: "支持提取 WebVTT 中的说话人标签吗？", answer: "支持，语音标签中的说话人名称会单独列在说话人列与纯文本前缀中。" },
    ],
  },
);

export const assFormat = defineFormat(
  "ass",
  "images-video",
  4,
  {
    name: "SubStation Alpha subtitles",
    title: "Open ASS & SSA Subtitle Files Online",
    description: "Inspect ASS and SSA subtitle dialogue, speakers, script info and timing locally.",
    introduction: "ASS and SSA (.ass, .ssa) are rich script subtitle formats widely used for anime and fansubs. Anyfile parses Script Info and Dialogue events locally into a clean, searchable table and pairs them automatically with matching videos in your folder.",
    canShow: [
      "Timed dialogue lines with speaker/actor names and script metadata",
      "Clean plain-text lines with override tags removed for easy reading",
      "Automatic overlay and track switching during folder video playback",
    ],
    limitations: [
      "Visual override effects, custom fonts, karaoke timing and vector drawings are not rendered",
      "Read-only inspection; files above 32 MiB are rejected",
    ],
    faq: [
      { question: "Are ASS formatting codes shown in the text?", answer: "Override tags are stripped so dialogue reads cleanly, while line breaks and speaker names are preserved." },
    ],
  },
  {
    name: "SubStation Alpha 字幕",
    title: "在线打开 ASS / SSA 字幕文件",
    description: "在本地查看 ASS 与 SSA 字幕的对白时间轴、角色名、脚本信息与纯文本。",
    introduction: "ASS 与 SSA（.ass、.ssa）是动漫与影视字幕组常用的脚本字幕格式。Anyfile 在本地解析脚本信息与对白事件，以清爽可搜索的表格呈现，并在播放同目录视频时自动加载。",
    canShow: [
      "带时间戳、说话人/角色名与脚本元数据的对白条目",
      "自动清理特效标签后的纯文本对白，方便阅读与搜索",
      "在文件夹中播放匹配视频时自动叠加显示并支持切换轨道",
    ],
    limitations: [
      "不渲染自定义字体、卡拉 OK 特效、定位坐标与矢量绘图指令",
      "仅支持只读查看，超过 32 MiB 的文件会被拒绝",
    ],
    faq: [
      { question: "对白里的特效代码会影响阅读吗？", answer: "花括号内的特效标签会被自动清理，同时保留换行与角色名。" },
    ],
  },
  undefined,
  undefined,
  ["ssa"],
);

export const lrcFormat = defineFormat(
  "lrc",
  "images-video",
  4,
  {
    name: "Synchronized lyrics",
    title: "Open LRC Lyrics Files Online",
    description: "View LRC synchronized lyrics with timestamps, song tags and automatic audio pairing.",
    introduction: "LRC (.lrc) stores time-synced song lyrics and track metadata such as title, artist and album. Anyfile reads .lrc files locally and automatically displays matching lyrics while playing audio files in the same folder.",
    canShow: [
      "Timestamped lyric lines expanded cleanly when multiple timestamps share a chorus line",
      "Song metadata tags including title, artist, album and timing offset",
      "Live synchronized lyrics when playing a matching audio track from the same folder",
    ],
    limitations: [
      "Word-by-word enhanced karaoke highlights are simplified to line-level timing",
      "Read-only preview; files above 32 MiB are rejected",
    ],
    faq: [
      { question: "Will LRC lyrics sync with my MP3 or FLAC file?", answer: "Yes. Open the folder containing both the audio file and its matching .lrc file, and the lyrics appear automatically during playback." },
    ],
  },
  {
    name: "LRC 同步歌词",
    title: "在线打开 LRC 歌词文件",
    description: "在本地查看 LRC 同步歌词时间戳与歌曲标签，并在播放同目录音频时自动同步显示。",
    introduction: "LRC（.lrc）用于保存带时间戳的同步歌词及歌名、歌手、专辑等标签。Anyfile 在本地解析 .lrc 文件，并在打开文件夹播放同名音频时自动同步展示歌词。",
    canShow: [
      "按时间排序的歌词条目，自动展开同一行上的多个重复时间戳",
      "歌曲标题、歌手、专辑与时间偏移等元数据标签",
      "播放同目录同名音频时自动同步显示歌词并支持开关切换",
    ],
    limitations: [
      "逐字卡拉 OK 时间标记会简化为逐行显示",
      "仅支持只读查看，超过 32 MiB 的文件会被拒绝",
    ],
    faq: [
      { question: "播放 MP3 或 FLAC 时能同步显示 LRC 歌词吗？", answer: "可以。打开同时包含音频与同名 .lrc 文件的文件夹，播放音频时会自动同步显示歌词。" },
    ],
  },
);

export const ttmlFormat = defineFormat(
  "ttml",
  "images-video",
  4,
  {
    name: "TTML subtitles",
    title: "Open TTML & DFXP Subtitle Files Online",
    description: "Read W3C TTML and DFXP timed text captions locally with search and transcript view.",
    introduction: "TTML and DFXP (.ttml, .dfxp) are XML-based broadcast and streaming caption formats. Anyfile reads timed paragraphs and metadata locally in your browser without uploading the file.",
    canShow: [
      "Timed caption entries parsed from clock or metric duration expressions",
      "Searchable cue table, plain transcript and document title/language metadata",
      "Automatic sidecar pairing when playing matching media in the same folder",
    ],
    limitations: [
      "Layout regions, styling animations and broadcast profile rules are not rendered",
      "Read-only inspection; files above 32 MiB are rejected",
    ],
    faq: [
      { question: "Does it support both .ttml and .dfxp files?", answer: "Yes, both extensions are recognized and parsed with the same timed-text reader." },
    ],
  },
  {
    name: "TTML 字幕",
    title: "在线打开 TTML / DFXP 字幕文件",
    description: "在本地读取 W3C TTML 与 DFXP 字幕文件，支持时间轴查看、搜索与纯文本转录。",
    introduction: "TTML 与 DFXP（.ttml、.dfxp）是广电与流媒体常用的 XML 字幕格式。Anyfile 在本地解析时间轴段落与文档元数据，文件全程保留在当前设备。",
    canShow: [
      "支持时钟格式与秒/毫秒/帧时长表达式的时间轴条目",
      "可搜索条目表、纯文本视图以及标题与语言元数据",
      "播放同目录匹配音视频时自动挂载字幕",
    ],
    limitations: [
      "不渲染画面定位区域、动画与广电样式规则",
      "仅支持只读查看，超过 32 MiB 的文件会被拒绝",
    ],
    faq: [
      { question: "同时支持 .ttml 和 .dfxp 吗？", answer: "支持，两种扩展名均由同一时间轴字幕解析器读取。" },
    ],
  },
  undefined,
  undefined,
  ["dfxp"],
);

export const subtitleFormats = [srtFormat, vttFormat, assFormat, lrcFormat, ttmlFormat];
