# 三维网格与场景查看器 (`mesh-3d`)

在浏览器本地查看通用三维网格和 glTF 场景。

## 基本介绍

- **插件 ID**：`mesh-3d`
- **格式入口**：`.stl`、`.obj`、`.ply`、`.off`、`.glb`、`.gltf`、`.fbx`、`.dae`、`.skp`
- **能力**：STL、OBJ/MTL、PLY、OFF、glTF 2.0/GLB、FBX（ASCII ≥7000 / binary ≥6400）、COLLADA DAE、SketchUp SKP（SketchUp 4–2020 MFC 与 2021+ VFF）；共享三维视口、漫游与动画控制。
- **数据处理**：文件在浏览器本地只读处理，不上传。

## 实现原理

1. [src/index.ts](src/index.ts) 按扩展名动态加载各格式适配器，全部格式（STL、OBJ、OFF、PLY、glTF/GLB、FBX/DAE、SKP）均在独立可终止 Worker 中解析，并通过 `Transferable` `TypedArray` 回传几何缓冲。
2. OBJ/OFF/PLY/glTF 在 `mesh.worker.ts` 中按 2 MiB 分块流式扫描输入（`Blob` 切片直接传 Worker，主线程不整文件读入）并写入 `Float32Array`/`Uint32Array`；glTF/GLB 外部 `.bin` 通过主线程受控工作区 RPC 提供，支持 `KHR_draco_mesh_compression`（同源 `/vendor/three/0.185.1/draco/` WASM 解码器）、`EXT_meshopt_compression`/`KHR_meshopt_compression`（`MeshoptDecoder`）与 `KHR_texture_basisu`（主线程按像素预算通过 `/vendor/three/0.185.1/basis/` 转码 KTX2 为 RGBA），其余图片纹理同样延后到主线程按像素预算解码。
3. FBX/DAE 在 `scene.worker.ts` 中使用流式分块预算扫描、DAE `<float_array>` 流式提取至 `Float32Array`、Three.js 解析器（窄补丁见 [patches/three-worker.md](../../../patches/three-worker.md)）与 `linkedom@0.18.13` Worker XML DOM，几何以 `Transferable` `TypedArray` 回传，纹理在主线程按像素预算解码。
4. SKP 直接将 `Blob` 传给独立 Worker，使用 `openskp@1.11.0` 解析 VFF TLV 与 MFC 定义，将 `InstancedScene` 零拷贝 `Transferable` 回传主线程并直接构建 Three.js `InstancedMesh`/`Mesh`（跳过 GLB 序列化与二次 Worker 重解析）；纹理超出内存或像素预算时自动降级为纯材质色几何预览。
5. OBJ 的 MTL/纹理、glTF 与 FBX/DAE 关联资源仅通过授权工作区解析；文件内远程或越界 URL 不发起请求，纹理仅接受 PNG/JPEG/WebP/KTX2。

## 依赖

| 包 | 用途 |
|---|---|
| `@anyfile/rendering-3d` | 共享三维视口、漫游、相机交互与场景资源管理 |
| `@anyfile/runtime-assets` | 同源/缓存 WASM 运行时模块加载（Draco 与 Basis Universal 解码器） |
| `@anyfile/viewer-protocol` | 插件协议、错误类型与本地化辅助 |
| `three@0.185.1` | 三维几何、FBX/DAE/glTF 加载器、Meshopt/Draco/Basis 解码资产与 WebGL 渲染 |
| `openskp@1.11.0` | SketchUp SKP Worker 解析（MFC v3–2020 与 VFF 2021+） |
| `linkedom@0.18.13` | COLLADA DAE Worker 内轻量 XML DOM |

各格式按需加载，共享视口与场景资源管理由 `@anyfile/rendering-3d` 提供。

## 已知限制

- 输入预算：SKP 最大 512 MiB，OBJ 最大 256 MiB，其他格式主文件最大 128 MiB；共享场景上限 600 万顶点、256 MiB 缓冲、16,384 次绘制；glTF/SKP/FBX/DAE 总解码纹理 64 Mi 像素（SKP 超预算时自动省略纹理仅渲染几何与材质色）。
- SKP 单条目展开上限 768 MiB、总展开 1024 MiB、16,384 归档条目、100,000 节点、16,384 实例化绘制、解析超时 120 s；FBX/DAE 限制 1,200 万标量、10 万节点与 120 s 超时。
- 没有工作区时无法补全缺失的关联文件；未支持独立 SKP 边线/动态组件、高级着色器与物理/运动学，OFF 多边形假定为凸多边形；不提供编辑、修复或转换。

## 开发与验证

- [格式声明](src/manifest.ts)、[内容探测](src/probe.ts)、[打开入口](src/index.ts)。
- 扩展名用于收集候选，实际选择按探测等级及同级注册顺序确定；MIME 仅作说明，详见[插件协议](../../../docs/viewer-plugin-protocol.md)。
- [样例说明](examples/README.md)：查看样例范围、来源或生成方法。
- [3D 与 CAD 架构及支持矩阵](../../../docs/domains/3d.md)。

在仓库根目录运行插件测试：

```bash
pnpm test viewer/plugins/mesh-3d
# 可选本地大 SKP 模型回归（不入库）
SKP_TEST_FILE=/abs/model.skp pnpm test viewer/plugins/mesh-3d
```
