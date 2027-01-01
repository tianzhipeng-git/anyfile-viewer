import { defineFormat } from "./define-format";

export const pbixFormat = defineFormat("pbix", "code-data", 3,
  {
    name: "Power BI report",
    title: "Open PBIX & PBIT Power BI Files Online",
    description: "Inspect Power BI (.pbix, .pbit) tables, DAX measures, Power Query scripts and report pages locally.",
    introduction: "Power BI Desktop saves reports as .pbix files and reusable templates as .pbit files. Anyfile inspects the package locally on your device so you can review tables, relationships, DAX formulas, Power Query scripts and page visuals on macOS, Linux or Windows without installing Power BI Desktop.",
    canShow: [
      "Tables, columns, data types, relationships and Row-Level Security roles from .pbit templates",
      "DAX measures, calculated columns, calculated tables and Power Query M scripts",
      "Report pages, visual types, titles, bound fields, filters and live connection details",
    ],
    limitations: [
      "Read-only structure inspection; interactive charts and live DAX calculations are not rendered",
      "Binary data models inside .pbix files are summarized rather than queried for table rows",
      "Encrypted packages are rejected; metadata entries are bounded for safety",
    ],
    faq: [
      {
        question: "Can I open a .pbix file on Mac without Power BI Desktop?",
        answer: "Yes. Anyfile reads the report structure, pages, visuals, connections and Power Query scripts directly in your browser on macOS, Linux or Windows without uploading the file.",
      },
      {
        question: "Why does a .pbit template show more model detail than a .pbix file?",
        answer: "Power BI .pbit templates include a readable model schema with all tables, columns, DAX measures and relationships, while .pbix files often store the model in a compressed binary format.",
      },
    ],
  },
  {
    name: "Power BI 报表",
    title: "在线打开 PBIX 与 PBIT Power BI 报表文件",
    description: "无需上传即可在浏览器本地检视 Power BI（.pbix、.pbit）数据表、DAX 度量值、Power Query 脚本与页面结构。",
    introduction: "Power BI Desktop 将报表保存为 .pbix 文件、将模板保存为 .pbit 文件。Anyfile 在当前设备本地解析报表包，让你在 macOS、Linux 或 Windows 上无需安装 Power BI Desktop 即可审查数据表、表关系、DAX 公式、Power Query 脚本与页面视觉对象。",
    canShow: [
      ".pbit 模板中的数据表、字段类型、表关系与行级安全角色",
      "DAX 度量值、计算列、计算表与 Power Query M 脚本",
      "报表页面、视觉对象类型、标题、绑定字段、筛选器与实时连接信息",
    ],
    limitations: [
      "仅提供只读结构检视，不渲染交互图表或执行实时 DAX 计算",
      ".pbix 内的二进制数据模型仅展示摘要，不查询明细数据行",
      "不支持加密包，且对单个元数据条目设有安全大小上限",
    ],
    faq: [
      {
        question: "没有安装 Power BI Desktop 时能在 Mac 上打开 .pbix 文件吗？",
        answer: "可以。Anyfile 直接在浏览器本地读取报表页面、视觉对象、连接信息与 Power Query 脚本，全程无需上传企业涉密报表。",
      },
      {
        question: "为什么 .pbit 模板比 .pbix 显示更多数据模型细节？",
        answer: ".pbit 模板包含完整可读的模型定义（表、字段、DAX 度量与关系），而 .pbix 通常将数据模型以专有二进制格式保存。",
      },
    ],
  },
  {},
  undefined,
  ["pbit"],
);

export const twbFormat = defineFormat("twb", "code-data", 3,
  {
    name: "Tableau workbook",
    title: "Open TWB & TWBX Tableau Files Online",
    description: "Inspect Tableau (.twb, .twbx) data sources, custom SQL, calculated fields, worksheets and dashboards locally.",
    introduction: "Tableau Desktop stores workbook definitions in .twb files and bundles data assets in .twbx packaged workbooks. Anyfile reads both locally in your browser so you can audit data connections, custom SQL, calculated formulas, parameters, worksheets and dashboards without uploading confidential analytics.",
    canShow: [
      "Data source connections, servers, databases, table joins and custom SQL queries",
      "Physical columns, calculated field formulas and workbook parameters",
      "Worksheets (rows, columns, mark types, filters), dashboards and bundled package files",
    ],
    limitations: [
      "Read-only structure and formula inspection; interactive Tableau charts are not rendered",
      "Embedded .hyper or .tde extracts inside .twbx packages are listed without querying row data",
      "Standalone .twb files are limited to 64 MiB; encrypted archives are rejected",
    ],
    faq: [
      {
        question: "Does opening a Tableau workbook connect to my database?",
        answer: "No. Anyfile only reads the local .twb or .twbx file you select; it never connects to databases or sends workbook metadata over the network.",
      },
      {
        question: "What is the difference between .twb and .twbx?",
        answer: "A .twb file contains the workbook definition alone, while a .twbx packaged workbook bundles the .twb alongside local data files, images or extracts.",
      },
    ],
  },
  {
    name: "Tableau 工作簿",
    title: "在线打开 TWB 与 TWBX Tableau 报表文件",
    description: "无需上传即可在本地检视 Tableau（.twb、.twbx）数据源、自定义 SQL、计算字段、工作表与仪表板结构。",
    introduction: "Tableau Desktop 使用 .twb 保存工作簿定义，使用 .twbx 打包工作簿与数据资产。Anyfile 直接在浏览器本地读取这两类文件，方便你安全审查数据连接、自定义 SQL、计算公式、参数、工作表与仪表板，无需上传涉密业务数据。",
    canShow: [
      "数据源连接、服务器、数据库、表连接关系与自定义 SQL 查询",
      "字段列表、计算字段公式与工作簿参数",
      "工作表（行列字段、标记类型、筛选器）、仪表板布局与打包文件清单",
    ],
    limitations: [
      "仅提供只读结构与公式检视，不渲染交互式 Tableau 图表",
      ".twbx 内嵌的 .hyper 或 .tde 数据提取仅列出条目，不查询明细数据行",
      "独立 .twb 文件上限 64 MiB；不支持加密压缩包",
    ],
    faq: [
      {
        question: "打开 Tableau 工作簿时会连接数据库吗？",
        answer: "不会。Anyfile 只在本地读取你选择的 .twb 或 .twbx 文件，不会连接数据库，也不会向外发送任何报表元数据。",
      },
      {
        question: ".twb 和 .twbx 有什么区别？",
        answer: ".twb 仅包含工作簿结构与公式定义，而 .twbx 打包工作簿会将 .twb 与本地数据文件、图片或数据提取一并打包。",
      },
    ],
  },
  {},
  undefined,
  ["twbx"],
);
