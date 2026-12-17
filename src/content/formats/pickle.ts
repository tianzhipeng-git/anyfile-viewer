import { defineFormat } from "./define-format";

export const pickleFormat = defineFormat("pkl", "developer-artifacts", 2,
  {
    name: "Python pickle",
    title: "Open Python Pickle Files Online",
    description: "Inspect pickle and PyTorch checkpoint files in your browser: opcodes, global references and suspicious flags.",
    introduction: "A .pkl or .pt file is a bytecode stream that normally runs code when loaded. Anyfile reads the stream's opcodes and global names only — it never unpickles anything — and flags names that are common code-execution hooks.",
    canShow: ["Opcode list with offsets and decoded arguments", "Every global reference, with suspicious names flagged", "PyTorch ZIP checkpoint entries and tensor rebuild calls"],
    limitations: ["Static inspection only; values are not rebuilt and nothing is executed", "Raw pickle streams up to 256 MiB; legacy multi-stream PyTorch archives show the first stream only", "A suspicious flag is a heuristic hint, not a malware verdict"],
    faq: [{ question: "Does opening a pickle file run its code?", answer: "No. Anyfile only reads the opcode stream and global names; it never loads or executes the pickle." }, { question: "What makes a global reference suspicious?", answer: "Names such as os.system, subprocess helpers or builtins.eval are commonly used to run commands, so Anyfile flags them for manual review." }],
  },
  {
    name: "Python pickle 文件",
    title: "在线打开 Python pickle 文件",
    description: "在浏览器中检查 Python pickle 与 PyTorch 检查点：操作码、全局引用与可疑标记，文件无需上传。",
    introduction: ".pkl 或 .pt 文件是一段在加载时会执行代码的字节码流。Anyfile 只读取操作码与全局名称（绝不解包执行），并标记常见的代码执行入口。",
    canShow: ["带偏移与参数的操作码清单", "全部全局引用，并标记可疑名称", "PyTorch ZIP 检查点条目与张量重建调用"],
    limitations: ["仅静态检查：不还原数值，也不执行任何内容", "原始 pickle 流上限 256 MiB；旧版多段 PyTorch 归档只显示第一段", "可疑标记只是启发式提示，并非恶意判定"],
    faq: [{ question: "打开 pickle 文件会执行其中的代码吗？", answer: "不会。Anyfile 只读取操作码流与全局名称，从不加载或执行 pickle。" }, { question: "什么样的全局引用算可疑？", answer: "os.system、subprocess 系列函数或 builtins.eval 等名称常被用来执行命令，Anyfile 会标记它们供人工复核。" }],
  },
  {},
  [{ name: "pickletools", url: "https://docs.python.org/3/library/pickletools.html", reason: { en: "Use Python's built-in pickletools to disassemble a pickle in a terminal without loading it.", "zh-CN": "需要在终端中反汇编 pickle 而不加载它时，可使用 Python 内置的 pickletools。" } }],
  ["pickle", "pt", "pth"],
);
