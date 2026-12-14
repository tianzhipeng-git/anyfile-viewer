import { defineFormat } from "./define-format";

export const mboxFormat = defineFormat(
  "mbox",
  "documents",
  3,
  {
    name: "Mbox mailbox",
    title: "Open MBOX Mailbox Files Online",
    description: "Read an .mbox mailbox locally: every message with sender, subject, date, body and attachment list, with search.",
    introduction:
      "Open an exported mail archive from Thunderbird, Apple Mail or Google Takeout before importing or deleting it. Anyfile indexes the mbox separator lines and decodes message headers and MIME bodies in your browser, listing each message with its sender, subject and date without uploading the file.",
    canShow: [
      "An indexed list of every message with sender, subject, date and attachment count",
      "Each message's decoded plain-text or HTML body and its raw headers",
      "Quoted-printable and Base64 MIME parts, multipart alternatives and attachments",
      "Attachment file names, MIME types and decoded sizes",
      "Type-ahead filtering across senders, subjects and dates",
    ],
    limitations: [
      "Attachments are listed but not downloaded or rendered",
      "Encrypted, DRM-protected or password-protected messages are not decrypted",
      "Archives of 512 MiB or larger are rejected; mailboxes with more than 2,000 messages cap the summary list at 2,000 entries and skip archive-wide statistics",
      "Malformed messages that do not follow RFC 5322 may show garbled subjects or bodies",
    ],
    faq: [
      {
        question: "Does opening an MBOX file import it into my mail app?",
        answer:
          "No. The archive is parsed in the browser for reading only, so nothing is imported and the file is never uploaded.",
      },
      {
        question: "Why is a message body missing?",
        answer:
          "The viewer shows decoded text. Binary-only messages, encrypted parts and unsupported charsets may have little or no displayable text.",
      },
      {
        question: "Can I open a Thunderbird or Google Takeout export?",
        answer:
          "Yes. Any file that begins with mbox `From ` separator lines, such as Thunderbird folders and Google Takeout mail exports, is recognised and indexed.",
      },
    ],
  },
  {
    name: "Mbox 邮箱归档",
    title: "在线打开 MBOX 邮箱归档",
    description: "在本地读取 .mbox 邮箱归档：查看每封邮件的发件人、主题、日期、正文与附件清单，并支持搜索。",
    introduction:
      "在导入或删除导出邮件前，先打开 Thunderbird、Apple Mail 或 Google Takeout 生成的邮箱归档。Anyfile 在浏览器中索引 mbox 分隔行并解码邮件头与 MIME 正文，按发件人、主题与日期列出每封邮件，文件不会上传。",
    canShow: [
      "索引全部邮件的列表，含发件人、主题、日期与附件数量",
      "每封邮件解码后的纯文本或 HTML 正文，以及原始邮件头",
      "quoted-printable 与 Base64 的 MIME 部分、multipart 备选内容与附件",
      "附件的文件名、MIME 类型与解码后大小",
      "按发件人、主题与日期即时筛选",
    ],
    limitations: [
      "附件只会列出，不会下载或渲染",
      "加密、DRM 保护或受密码保护的邮件不会被解密",
      "达到或超过 512 MiB 的归档会被拒绝；邮件数超过 2,000 封时摘要列表仅展示前 2,000 封且不统计整档信息",
      "不符合 RFC 5322 的异常邮件可能显示乱码主题或正文",
    ],
    faq: [
      {
        question: "打开 MBOX 文件会把它导入我的邮件应用吗？",
        answer: "不会。归档只在浏览器中解析用于阅读，不会导入任何应用，也不会上传到服务器。",
      },
      {
        question: "为什么某封邮件看不到正文？",
        answer: "查看器展示解码后的文本。纯二进制邮件、加密部分和不支持的字符集可能几乎没有可显示文本。",
      },
      {
        question: "能打开 Thunderbird 或 Google Takeout 的导出吗？",
        answer: "可以。以 mbox「From 」分隔行开头的文件（例如 Thunderbird 文件夹与 Google Takeout 邮件导出）都会被识别并索引。",
      },
    ],
  },
);
