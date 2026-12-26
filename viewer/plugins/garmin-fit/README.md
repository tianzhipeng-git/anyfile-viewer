# Garmin FIT 运动记录查看器 (`garmin-fit`)

## 基本介绍

- **插件 ID**：`garmin-fit`
- **格式入口**：`.fit`

在浏览器中只读查看 Garmin FIT 文件：文件类型、记录设备、创建时间、运动摘要（运动类型、总时长、距离、心率、卡路里、爬升）、每圈分段，以及记录点中的速度、步频、功率、海拔与温度。文件不上传，也不与任何训练服务同步。

## 实现原理

1. `src/probe.ts` 只读前 14 字节：校验头部长度（12/14）、`.FIT` 签名，以及“头部 + 数据段 + 2 字节 CRC”是否落在文件范围内；数据段长度为 0 时按“数据延续到文件尾”处理。
2. `src/fit.ts` 逐条解码 FIT 记录：定义消息（字节序、全局消息号、字段定义、developer 字段）与数据消息（普通头与压缩时间戳头，压缩头的 timestamp 从头部时间偏移推回上一次时间戳）；按 FIT 算法校验尾部 CRC，CRC 不匹配只标记 `integrityVerified = false`，不阻断查看。
3. `src/profile.ts` 保存本查看器展示的消息字段号与 profile 的 scale/offset，`src/model.ts` 按 profile 缩放后组装 `FitDocument`（文件标识、设备、session、lap、record、event、消息计数）。
4. `src/ui.ts` 用共享 Inspector UI Kit 渲染概览、运动摘要、记录点表与圈段表；记录点最多渲染前 2000 行，完整序列交给 Agent `./extract`。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/viewer-protocol` | 插件协议、错误类型、`readBlob` 与本地化辅助 |
| `@anyfile/viewer-ui` | 共享 Inspector UI Kit 原语与宿主主题变量 |

没有第三方解析器、Worker、WASM 或网络请求，仅使用 `DataView`/`TextDecoder`/DOM API。

## 已知限制

- 只读检查：不编辑、不上传、不同步。
- 文件整块读取，上限 64 MiB（长录像通常远小于此）；超出以 `resource-limit` 报错，解析失败以 `invalid-file` 报错。
- 最多解码 20 万条消息，超出按 `resource-limit` 拒绝。
- 设置、训练计划与监测类 FIT 文件没有 record/lap 消息，只展示消息摘要与文件/设备信息。
- 不解析 developer 字段、坐标投影、GPS 轨迹地图与曲线图表。

## Agent extract

[src/extract.ts](src/extract.ts)（`./extract`）复用 `readFitDocument()`，经 `BinarySource.read` 读取同一份纯解析逻辑。

- `inspect`：格式、文件类型、厂商、产品、序列号、创建时间、协议/profile 版本、CRC 是否匹配、运动类型、开始时间、总时长、距离、心率、session/lap/record/event/device 数量与消息总数。
- `read`（`row:` 游标分页的 Markdown 表，全部支持 `filter`）：`summary`（默认）、`sessions`、`laps`、`records`、`events`、`devices`、`messages`。距离为米、速度为 m/s、时间为 ISO 8601。
- 不支持：`query`、`renderImage`。

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)。
- [样例目录](examples/)：`running-45min.fit`（Forerunner 255 跑步活动，2700 个记录点、5 圈）。

```bash
pnpm test viewer/plugins/garmin-fit
```
