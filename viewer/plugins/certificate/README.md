# X.509 证书查看器 (`x509-certificate`)

## 基本介绍

- **插件 ID**：`x509-certificate`
- **格式入口**：`.pem`、`.crt`、`.cer`、`.der`、`.csr`、`.p7b`、`.p7c`

在浏览器本地解析 X.509 v1–v3 证书，展示使用者与颁发者、有效期、序列号、签名与公钥算法、扩展以及 DER 指纹。PEM 包中的多张证书以标签页切换。同一查看器还只读解析 PKCS#10 证书签名请求（`.csr`，展示请求的使用者、公钥、签名算法与请求扩展）与 PKCS#7 SignedData 证书包（`.p7b`/`.p7c`，提取其中内嵌的全部证书并按证书标签页切换）。

## 实现原理

- `src/asn1.ts`：有界 DER 读取器（单字节 tag、定长长度、节点预算），不依赖第三方 ASN.1 库。
- `src/certificate.ts`：映射 `TBSCertificate`、可分辨名称、有效期（UTCTime/GeneralizedTime）与标准扩展（基本约束、密钥用途、扩展密钥用途、使用者可选名称、SKI/AKI、CRL 分发点、AIA、证书策略），并用 `crypto.subtle` 计算 SHA-256/SHA-1 指纹。
- `src/container.ts`：按外层结构区分证书、CSR 与 PKCS#7 容器。CSR 解析 `CertificationRequestInfo` 的使用者、公钥与 `extensionRequest` 属性中的请求扩展；PKCS#7 从 `SignedData` 的 `[0]` 证书集合中逐个复用 `parseCertificate` 解析。
- `src/probe.ts`：只读取前 16 KiB，按 PEM 标签（`CERTIFICATE` / `CERTIFICATE REQUEST` / `PKCS7`）或 DER 外层序列（证书、CSR、SignedData）确定等级 4；私钥与其他 PEM 块返回 0。
- UI 全部通过 `textContent` 构建，不插入证书内容以外的 HTML，也不请求证书中的任何地址。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/viewer-protocol` | 插件协议、错误类型与本地化辅助 |
| `@anyfile/viewer-ui` | 共享 Inspector UI Kit 原语与宿主主题变量 |

没有第三方解析器、Worker、WASM 或网络请求。

## Agent extract

[src/extract.ts](src/extract.ts) 在 Node worker 内复用 `certificate.ts` 的 DER/PEM 解析：

- `inspect`：编码（PEM/DER）、种类（`kind`：`certificate` / `csr` / `pkcs7`）、证书数（PKCS#7 为内嵌证书数）、PEM 块类型、是否含私钥及其类型、首张证书的使用者/颁发者/到期时间；对 CSR 输出使用者、版本、签名算法、公钥与请求扩展清单。
- `read` 目标：`all`（默认；CSR 文件为 `csr`）、`cert:<n>`（版本、序列号、使用者、颁发者、有效期与当前状态、签名算法、公钥类型与位数/曲线、CA、密钥用途、SAN、密钥标识、策略、CRL/OCSP/CA Issuers、SHA-256/SHA-1 指纹、全部扩展）、`keys`（非证书 PEM 块）；`line:` 游标分页，支持 `filter`。CSR 输出使用者、公钥、签名算法、请求扩展与指纹。
- 私钥只报告 PEM 标签、算法（PKCS#8 读取 AlgorithmIdentifier）与是否加密，从不输出密钥材料。不支持 `render`。

## 已知限制

- 只做只读结构检查：不验证签名、信任链、吊销状态，也不评估证书策略；CSR 只展示其声明内容，不验证其持有者私钥。
- 支持证书、PKCS#10 CSR（`.csr`）与 PKCS#7 SignedData 证书包（`.p7b`/`.p7c`）；PKCS#12（`.p12`/`.pfx`）容器不在范围内。
- PKCS#7 只提取其中内嵌的证书，不解码 `SignerInfo` 签名、属性或加密内容。
- 单文件上限 8 MiB，单个包最多解析 40 张证书。
- 浏览器缺少 `crypto.subtle` 时不显示指纹，其他字段照常展示。

## 开发与验证

- [格式声明](src/manifest.ts)、[探测](src/probe.ts)、[DER 读取器](src/asn1.ts)、[证书解析](src/certificate.ts)、[CSR 与 PKCS#7 容器](src/container.ts)、[界面](src/ui.ts)。
- [样例目录](examples/)：包含下载的公开根证书、用 OpenSSL 生成的证书链与 DER 文件、CSR（PEM/DER）、PKCS#7 证书包，以及负样例。
- 手工复核可用 `openssl x509 -in <file> -noout -text` 对照字段。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/certificate
```
