# YUV 图查看（设计）

日期：2026-12-03
状态：设计已确认，未开工
入口：`/tools/design/yuv-viewer/`（归类「图像设计/计算工具」，与「RAW 图查看」同区）

## 目标

把裸 YUV 数据按指定格式解析、做色彩空间转换（矩阵 + 范围可选），以 PNG 预览与导出；支持单张与批量，全部在浏览器本地完成。

| 项 | 取值 |
| --- | --- |
| 输入 | 任意二进制文件（`.yuv` / `.nv12` / `.bin` / 无扩展名），参数手动指定 |
| 格式 | 8 bit，10 种（见下表） |
| 色彩矩阵 | BT.601 / BT.709 / BT.2020，默认 **BT.709** |
| 取值范围 | limited（16-235/16-240）/ full（0-255），默认 **full** |
| 行跨度 | 可填 stride（默认 0 = 紧凑），应对 32/64 字节对齐的 dump |
| 输出 | 预览（缩放 / 1:1 / 拖动）+ 导出 PNG；批量走与 RAW 工具相同的双闸门 |

## 已确认决策（2026-12-03）

| # | 决策 | 说明 |
| --- | --- | --- |
| 1 | **只做 8 bit** | P010/P016 等 10 bit 变体先不做；接口上预留（格式表里加一条即可） |
| 2 | 默认 **BT.709 + full** | 用户主力是 709 素材；601 与 limited 仍可切 |
| 3 | **支持 stride** | 默认 0（= 紧凑，按宽度算）；填了按行对齐读取，色度平面行跨度取 `stride / 2` |
| 4 | 代码复用走 **方案 A：抽共享组件** | 把 RAW 页里约 450 行通用的「列表 + 预览 + 批量」抽成 `FrameBatchView`，RAW 与 YUV 各自只提供参数面板与单帧转换函数 |
| 5 | 路径与命名 | `/tools/design/yuv-viewer/`，名称「YUV 图查看」 |

## 格式表（首版 10 种）

`sw` = 色度水平抽样（1 或 2），`sh` = 垂直抽样。

| id | 名称 | 类别 | sw | sh | 每像素字节 | 平面布局 |
| --- | --- | --- | --- | --- | --- | --- |
| `I420` | I420 / YUV420P / IYUV | planar | 2 | 2 | 1.5 | Y、U、V 三个平面 |
| `YV12` | YV12 | planar | 2 | 2 | 1.5 | Y、V、U（U/V 与 I420 互换） |
| `NV12` | NV12 | semi-planar | 2 | 2 | 1.5 | Y 平面 + 交织 UV |
| `NV21` | NV21 | semi-planar | 2 | 2 | 1.5 | Y 平面 + 交织 VU |
| `I422` | I422 / YUV422P | planar | 2 | 1 | 2 | Y、U、V，色度为半宽全高 |
| `NV16` | NV16 | semi-planar | 2 | 1 | 2 | Y + 交织 UV（422） |
| `I444` | I444 / YUV444P | planar | 1 | 1 | 3 | Y、U、V 全采样 |
| `YUYV` | YUYV / YUY2 | packed | 2 | 1 | 2 | `Y0 U Y1 V` 每 4 字节 2 像素 |
| `UYVY` | UYVY | packed | 2 | 1 | 2 | `U Y0 V Y1` |
| `Y8` | Y8 / GRAY / Y800 | gray | — | — | 1 | 只有 Y 平面，直接当灰度 |

## 字节数计算与校验

```
strideY = stride > 0 ? stride : (packed ? width * 2 : width)
chromaWidth  = width / sw
chromaHeight = height / sh
strideC = planar 类：strideY / sw（必须是整数，否则报错）
        = semi-planar 类：strideY（交织行与 Y 同行宽）
        = packed：无独立色度平面

planar:      y = strideY * height;  c = strideC * chromaHeight * 2（U、V 各一段）
semi-planar: y = strideY * height;  uv = strideY * chromaHeight
packed:      total = strideY * height（strideY ≥ width * 2）
gray:        total = strideY * height
```

校验规则：
- 文件字节数必须 **等于** 期望值，不等则报错并给出差值（与 RAW 工具一致的口径）
- 420 / 422 格式要求宽高为偶数；`stride` 必须 ≥ 该格式的最小行字节数，且 420/422 要求 `stride % 2 === 0`
- 宽高上限沿用 RAW 工具（单张 ≤ 40 MP）

## 色彩转换

用查表实现，逐像素只做加法与 clamp：

```
limited:  Y' = (Y - 16) * 255 / 219      U' = (U - 128) * 255 / 224      V' = (V - 128) * 255 / 224
full:     Y' = Y                          U' = U - 128                     V' = V - 128

BT.709:   R = Y' + 1.5748 V'    G = Y' - 0.1873 U' - 0.4681 V'    B = Y' + 1.8556 U'
BT.601:   R = Y' + 1.4020 V'    G = Y' - 0.3441 U' - 0.7141 V'    B = Y' + 1.7720 U'
BT.2020:  R = Y' + 1.4746 V'    G = Y' - 0.1646 U' - 0.5714 V'    B = Y' + 1.8814 U'
```

建三张表：`yBase[256]`（Y'）、`uR/uG/uB[256]`、`vR/vG/vB[256]`，逐像素 `R = clamp(yBase[Y] + uR[U] + vR[V])`。4K 4 MP 量级应在 100~300 ms。

- **不做 gamma、不做去马赛克**：YUV 已是显示域数据，插值在采集端完成
- 灰度格式 Y8 不做色彩转换，直接 `R=G=B=Y`

## 共享组件重构（方案 A）

从 `raw-viewer/page.tsx` 抽出 `src/components/tools/FrameBatchView.tsx`：

```ts
interface ConvertResult {
  ok: boolean;
  rgba?: Uint8ClampedArray;
  elapsedMs?: number;
  error?: string;
}

<FrameBatchView
  title="RAW 图查看"                     // ToolLayout 标题/描述也由它渲染
  description="…"
  suffix="demosaic"                     // 输出文件名后缀
  paramsPanel={<>…参数控件…</>}          // 批量时用 <fieldset disabled> 自动置灰
  paramsKey={`${w}|${h}|${depth}|…`}     // 参数变化即清空预览
  expectedBytes={expected}               // 与文件大小比对
  expectedLabel={<>期望每张 … 字节</>}
  estimateBytes={entries.length * w * h} // 内存闸门用的预估成品体积
  convert={(file) => Promise<ConvertResult>}
/>
```

组件内部保留：文件列表、选中项预览、缩放/适应窗口/1:1/拖动、单张下载、批量转换（内存 ZIP / 超阈值选目录）、进度与取消、失败清单、命名去重。

**这一改动的风险是 RAW 工具回归**，验收清单见文末；转换核心与阈值常量都不动。

## 文件清单

| 动作 | 文件 | 说明 |
| --- | --- | --- |
| 新增 | `src/lib/yuv/formats.ts` | 10 种格式描述、字节数计算、参数校验 |
| 新增 | `src/lib/yuv/convert.ts` | YUV → RGBA（LUT + 3 矩阵 × 2 范围） |
| 新增 | `src/components/tools/FrameBatchView.tsx` | 从 RAW 页抽出的通用列表/预览/批量组件 |
| 修改 | `src/app/tools/design/raw-viewer/page.tsx` | 改用 `FrameBatchView`，只保留参数面板与 `convert` |
| 新增 | `src/app/tools/design/yuv-viewer/page.tsx` | 参数面板（宽、高、格式、矩阵、范围、stride）+ 转换函数 |
| 新增 | `src/app/tools/design/yuv-viewer/layout.tsx` | metadata（文案待确认） |
| 修改 | `src/config/tools.ts` | 新增 `design-yuv-viewer` 条目（文案待确认） |

## 风险与代价

| 风险 | 处理 |
| --- | --- |
| 格式表里各家的「格式名 → 实际排布」存在方言（如某些 SDK 的 NV12 其实是 NV21） | 每种格式在 UI 下拉里同时写出别名（`NV12（Y 平面 + UV 交织）`），并在文档给出辨认方法：错选时画面颜色错乱但亮度轮廓正常 |
| stride 理解错（有人给的是「像素」而非「字节」） | UI 标注「字节」，且默认 0 = 紧凑；填错时画面出现斜条纹 |
| 色彩矩阵选错 | 颜色偏差但结构正常；文档给出快速判别（看肤色/纯红纯蓝是否溢出） |
| RAW 页重构引入回归 | 重构后按验收清单逐条走查；转换核心不动，风险集中在 UI 与批量流程 |
| 大图内存 | 沿用 RAW 的 40 MP / 200 MB 上限与双闸门 |

## 验收标准

**YUV 工具**
1. `I420` 1280×720 的纯色数据（Y=126,U=202,V=24，BT.709 full 下应接近纯红）→ 预览为红色
2. 同一份数据切 `BT.601` 与 `BT.709`、`full` 与 `limited`，颜色按公式变化且可复算
3. 同一幅画面的 I420 与 NV12 / NV21 版本（色度排布不同）解析出的图像一致
4. `YUYV` 与 `UYVY` 的打包格式解析出的图像一致（同一帧转成两种打包）
5. `I422` / `I444` / `Y8` 各自能正确出图，`Y8` 为灰度
6. 填 stride = 宽度 + 16 的带 padding 数据 → 画面正常无斜条纹；不填 stride 则出现斜条纹（说明 stride 生效）
7. 文件字节数与期望不符 → 报错并给出差值；420 格式给奇数宽高 → 明确报错
8. 批量：3 个文件 → 逐张进度、结束给出 ZIP；>50 张或 >200 MB → 要求选目录
9. `npm run validate` / `npm run build` 通过；`/tools/design/yuv-viewer/` 200；首页出现卡片；sitemap 含该路径

**RAW 工具回归**
10. 单张：默认 1920×1080 / 12 bit / RGGB / 线性 生成预览正常，缩放与 1:1 可用
11. 批量 ≤50 张 → 内存 ZIP；>50 张 → 提示选择目录（Chrome/Edge）
12. 列表增删、参数变化后预览清空、转换中参数置灰与取消 —— 行为与重构前一致

## 待确认的对外文案

工具名称、卡片描述、tags、icon、`layout.tsx` 的 title / description / keywords、版本号与 changelog 条目 —— 写入前逐项给用户过目。

## 实施记录（2026-12-03）

| 动作 | 文件 | 说明 |
| --- | --- | --- |
| 新增 | `src/lib/yuv/formats.ts` | 10 种格式描述、几何计算（含 stride）、参数校验 |
| 新增 | `src/lib/yuv/convert.ts` | YUV → RGBA，LUT + 3 矩阵 × 2 范围 |
| 新增 | `src/components/tools/FrameBatchView.tsx` | 从 RAW 页抽出的通用外壳：列表 / 预览 / 缩放 / 批量 / 双闸门 / 进度取消 |
| 新增 | `src/components/tools/Field.tsx` | `Field` / `Segmented` / `CONTROL_CLASS`，两个工具共用 |
| 新增 | `src/components/tools/AnyFileDropZone.tsx` | 原 `raw-viewer/RawDropZone.tsx` 上移共享（旧文件删除） |
| 修改 | `src/app/tools/design/raw-viewer/page.tsx` | 800 行 → 190 行，只保留参数面板与 `convert` |
| 新增 | `src/app/tools/design/yuv-viewer/page.tsx`、`layout.tsx` | YUV 页：参数面板（宽高 / 格式 / 矩阵 / 范围 / 行跨度）+ `convert` |
| 修改 | `src/config/tools.ts` | 新增 `design-yuv-viewer` 条目 |

### 实现期决策（原方案之外）

1. **`convert` 必须返回宽高**：初版只返回 RGBA，组件无法知道图像尺寸去 `createImageData`（RGBA 长度反推尺寸不可靠）。改为 `{ ok, rgba, width, height, elapsedMs }`。
2. **预览触发时机与旧版对齐**：参数变化只清空预览、不自动重算——否则在「宽」输入框里每敲一个数字都会跑一次完整转换（12 MP 约 1.8 s），必然卡死。仅选中项变化时自动出预览。
3. **主按钮按张数分流**：1 张 = 「生成预览」（只画 canvas，可单独下载）；≥2 张 = 「全部转换」（走批量）。初版把按钮一律接到批量，单张时会给用户一个 1 文件 ZIP 而没有预览，属回归，已修。
4. **一次性解码用于预览与批量的同一函数**：`renderPreview` 与 `handleBatch` 都调用注册的 `convert`，不出现两套解码路径。
5. `GeometryResult` 的成功分支加 `error?: never`：否则 `if (!geometry.ok) return { ok:false, error: geometry.error }` 在对端类型上取不到 `error` 字段（TS 报错）。

### 验证

- **YUV 纯函数断言 45 条全通过**：
  - 10 种格式的字节数（8×6）与紧凑/带 stride 两种情形
  - 校验：420 奇数宽高报错、422 奇数高允许、跨度过小/奇数报错
  - 已知值：limited Y=16 → 黑、Y=235 → 白；full 128/128/128 → 灰；BT.709 指定 (Y,U,V) → 与公式手算一致
  - **合成往返**：10 种格式 × (BT.709/full, BT.601/limited) 共 18 组，PSNR 全部达标（420/422 ≥ 32 dB、I444 ≥ 45 dB、Y8 ≥ 30 dB）
  - 跨格式一致性：I420 / NV12 / YV12 输出**逐字节相同**；YUYV / UYVY 亦逐字节相同
  - 带 16 字节 padding 的 stride 数据与紧凑数据输出完全一致
  - 字节数不匹配报错
- `npm run validate` 通过；`npm run build` 通过（`out/tools/design/yuv-viewer/index.html` 生成，`out/sitemap.xml` 含该路径，RAW 页仍正常导出）
- dev：`/tools/design/yuv-viewer/` 200（格式 / 矩阵 / 行跨度控件齐备）、`/tools/design/raw-viewer/` 200、首页出现「YUV 图查看」卡片
- **未验证**（需人工在浏览器点）：YUV 单张预览与批量、stride 填错时的斜条纹表现、RAW 页重构后的完整交互（单张 / 批量内存 ZIP / >50 张目录写入 / 取消）
