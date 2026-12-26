# 视频工具支持 H.265/HEVC（手机视频）设计

日期：2026-12-14 ｜ 状态：用户确认方案 A + 预览提示 + 版本 1.15.2

## 背景

用户反馈手机拍摄的视频在「视频压缩 / 视频极速压缩 / 视频转 GIF」中无法使用。手机（尤其 iPhone）常拍 H.265/HEVC。

## 现状瓶颈（已实测）

- 三个工具上传后先调 `src/lib/video/probe.ts` 的 `readVideoMeta`，它用 `<video>` 读时长/宽高
- Windows 上的 Chrome 无 HEVC 解码能力，`<video>` 加载 HEVC 触发 error（`DEMUXER_ERROR_NO_SUPPORTED_STREAMS`），`readVideoMeta` 抛 `无法读取该视频文件`
- 复现（CDP 驱动真实页面）：
  - H.264 MP4：正常（640×360 / 2.0 秒）
  - HEVC 8-bit (hvc1)：三个工具均报「无法读取该视频文件」
  - HEVC 10-bit：显示 `0×0 2.0 秒`（宽高读不到）
- **转码引擎本身没有问题**：用同版本 `@ffmpeg/core@0.12.10` 在真实浏览器里转 H.264——HEVC 8-bit 成功（code 0，37,989 字节）、HEVC 10-bit 成功（54,728 字节）

## 候选方案与取舍

| 方案 | 做法 | 代价 |
|---|---|---|
| **A（选定）** | `readVideoMeta` 对 MP4/MOV 改用项目已有的 mp4box 解析容器（只读 moov），其余容器仍 `<video>` | 只改 probe.ts；MKV/AVI 仍不支持（手机用不到）；HDR 色调映射不做 |
| B | 只有「视频压缩」在 `<video>` 失败时继续往下走 | 拿不到时长，裁剪/进度/码率封顶全失效；只救一个工具 |
| C | 额外写 EBML 解析支持 MKV | 改动大、收益小 |

## 约束与已知坑（实测）

1. **`<video>` 的宽高是旋转后的显示尺寸，mp4box 的 `video.width/height` 是编码尺寸**。实测带 90° 旋转矩阵的 MP4：mp4box 640×360，`<video>` 360×640 → probe 必须按矩阵交换。判据：`matrix[0]/65536` 与 `matrix[4]/65536` 均 ≈0（90/270 度旋转）；180° 与翻转不交换。
2. **moov 可能在文件尾部**（手机视频常见）：先喂 256KB 文件头，再按顶层 box 顺序跳过 mdat 只读 moov（照 extractFrames.ts 已有写法）。
3. mp4box 解析失败（损坏/非 ISOBMFF）时回退原 `<video>` 路径，保持原有报错语义。
4. `readMp4Meta` 必须能安全返回 null（不抛），由调用方回退。
5. 极速压缩 / GIF 极速模式仍只支持 H.264：probe 修好后它们能走到原有的 `codec` 判断，给出「仅支持 H.264…请使用视频压缩」提示（原提示逻辑不动）。
6. 预览区 `<video>` 对 HEVC 仍无法播放：加 `onError` 提示「该编码浏览器无法预览，不影响转换」，不影响 `<video>` 拿不到的元数据（已由 mp4box 提供）。

## 改动范围

- `office-toolkit/src/lib/video/probe.ts`：`readVideoMeta` 改为 mp4/m4v/mov 走 `readMp4Meta`（mp4box），否则/失败走原 `<video>`
- 4 个视频页的预览 `<video>` 加 `onError` 提示并换文件时重置：`compress`、`compress-fast`、`gif`、`frames`
- `changelog/page.tsx` 新增 `1.15.2`，`package.json` 1.15.1 → 1.15.2

## 验收标准

1. HEVC 8-bit MP4 上传到「视频压缩」：显示 640×360 / 2.0 秒，**点开始转换成功产出**
2. HEVC 10-bit：显示 640×360 / 2.0 秒，转换成功
3. HEVC `.mov`（qt 容器）：同上
4. 旋转视频：宽高显示为旋转后的 360×640（与 `<video>` 语义一致）
5. 预览区出现「无法预览但可转换」提示；换文件后提示复位
6. 「视频极速压缩」上传 HEVC：能看到元数据，点转换报「仅支持 H.264…请使用视频压缩」
7. H.264 视频行为不变（回归）
8. `npm run validate` 通过，dev 页面 200

## 决策记录

1. **mp4box 解析失败 / 无视频轨时回退 `<video>`**：保持原有错误语义，不把损坏文件误报成「无视频轨」。
2. **旋转交换判据**：`matrix[0]/65536` 与 `matrix[4]/65536` 均 ≈0（90/270 度）才交换宽高；180 度/翻转不交换。实测 rot-h264（90°）mp4box 640×360 → probe 返回 360×640，与 `<video>` 一致。
3. **预览提示用双判据**：`onError`（8-bit HEVC 触发）或 `onLoadedMetadata` 时 `videoWidth === 0`（10-bit HEVC 走后者：不报 error 但宽高为 0）。只靠 onError 时 10-bit 不会亮提示，实测发现后补上。
4. **提示文案**：「浏览器无法预览该视频编码（常见于 H.265/HEVC），不影响转换，可直接开始」；换文件时复位。
5. **只改 probe.ts + 4 个页面**，不动 fastCompress / fastGif / extractFrames 的解析逻辑；极速压缩与 GIF 极速模式原有的 codec 检查原样生效。

## 实现后回写：改动与验证结果

### 改动文件

| 文件 | 改动 |
|---|---|
| `office-toolkit/src/lib/video/probe.ts` | 新增 `readMp4Meta`（mp4box 只读 moov，含旋转宽高交换）；`readVideoMeta` 对 mp4/m4v/mov 先走它，否则/失败走原 `<video>` |
| `office-toolkit/src/app/tools/video/compress/page.tsx` | 预览 `<video>` 加 `onError` / `onLoadedMetadata` 提示 + 换文件复位 |
| `office-toolkit/src/app/tools/video/compress-fast/page.tsx` | 同上 |
| `office-toolkit/src/app/tools/video/gif/page.tsx` | 同上 |
| `office-toolkit/src/app/tools/video/frames/page.tsx` | 同上 |

### 验证结果

- 真实页面（CDP 驱动）+ 实测样本：

| 用例 | 结果 |
|---|---|
| compress + HEVC 8-bit MP4 | 元数据 640×360 / 2.0 秒；预览提示出现；**点开始转换成功（转换完成）** |
| compress + HEVC 10-bit MP4 | 元数据 640×360 / 2.0 秒；预览提示出现；**点开始转换成功** |
| compress + HEVC `.mov`（qt 容器） | 元数据 640×360 / 2.0 秒；预览提示出现 |
| compress + 90° 旋转 H.264 | 显示 360×640（与 `<video>` 语义一致） |
| compress + H.264 对照 | 元数据正常；**无**预览提示（不误报）；行为不变 |
| compress-fast + HEVC | 元数据正常 + 预览提示；点转换报「仅支持 H.264 编码的视频（检测到 hvc1.1.6.L63.90），请使用「视频压缩」工具」 |
| gif + HEVC 8-bit / 10-bit | 元数据正常 + 预览提示 |

- `npm run validate` 通过。
- **未验证**：gif 兼容模式实际转出 GIF、frames 页实际提取。两者的路径已核查：gif 页默认关闭极速模式（=ffmpeg 兼容，同 compress 的引擎），HEVC 可直接转；frames 页对 HEVC 先试快路径会失败，随后自动回退兼容模式（`extractFrames` 失败且未产出时回退）。
