/** YUV 格式描述与几何计算（纯函数） */

export type YuvFormat =
  | "I420"
  | "YV12"
  | "NV12"
  | "NV21"
  | "I422"
  | "NV16"
  | "I444"
  | "YUYV"
  | "UYVY"
  | "Y8";

export type YuvLayout = "planar" | "semi" | "packed" | "gray";

export interface YuvFormatInfo {
  id: YuvFormat;
  label: string;
  layout: YuvLayout;
  /** 色度水平抽样：1 = 不抽样，2 = 半宽 */
  sw: number;
  /** 色度垂直抽样 */
  sh: number;
  /** planar：U/V 平面是否互换（YV12） */
  swapChroma: boolean;
  /** semi / packed：U 与 V 的先后顺序 */
  interleave: "uv" | "vu" | "none";
}

export const YUV_FORMATS: YuvFormatInfo[] = [
  { id: "I420", label: "I420 / YUV420P / IYUV", layout: "planar", sw: 2, sh: 2, swapChroma: false, interleave: "none" },
  { id: "YV12", label: "YV12（U/V 与 I420 互换）", layout: "planar", sw: 2, sh: 2, swapChroma: true, interleave: "none" },
  { id: "NV12", label: "NV12（Y 平面 + UV 交织）", layout: "semi", sw: 2, sh: 2, swapChroma: false, interleave: "uv" },
  { id: "NV21", label: "NV21（Y 平面 + VU 交织）", layout: "semi", sw: 2, sh: 2, swapChroma: false, interleave: "vu" },
  { id: "I422", label: "I422 / YUV422P", layout: "planar", sw: 2, sh: 1, swapChroma: false, interleave: "none" },
  { id: "NV16", label: "NV16（422 半平面）", layout: "semi", sw: 2, sh: 1, swapChroma: false, interleave: "uv" },
  { id: "I444", label: "I444 / YUV444P", layout: "planar", sw: 1, sh: 1, swapChroma: false, interleave: "none" },
  { id: "YUYV", label: "YUYV / YUY2（422 打包）", layout: "packed", sw: 2, sh: 1, swapChroma: false, interleave: "uv" },
  { id: "UYVY", label: "UYVY（422 打包）", layout: "packed", sw: 2, sh: 1, swapChroma: false, interleave: "vu" },
  { id: "Y8", label: "Y8 / GRAY / Y800（灰度）", layout: "gray", sw: 1, sh: 1, swapChroma: false, interleave: "none" },
];

export function getFormat(id: YuvFormat): YuvFormatInfo {
  const found = YUV_FORMATS.find((item) => item.id === id);
  if (!found) throw new Error(`未知 YUV 格式：${id}`);
  return found;
}

export interface YuvParams {
  width: number;
  height: number;
  format: YuvFormat;
  /** 0 = 紧凑（按宽度算） */
  stride: number;
}

export interface YuvGeometry {
  info: YuvFormatInfo;
  /** Y 平面每行字节数 */
  strideY: number;
  /** 色度平面每行字节数（packed/gray 为 0） */
  strideC: number;
  chromaWidth: number;
  chromaHeight: number;
  ySize: number;
  /** planar：单个色度平面大小；semi：色度交织平面大小；packed/gray：0 */
  cSize: number;
  total: number;
}

export type GeometryResult =
  | { ok: true; geo: YuvGeometry; error?: never }
  | { ok: false; error: string; geo?: never };

export function computeGeometry(params: YuvParams): GeometryResult {
  const { width, height } = params;
  const info = getFormat(params.format);
  const stride = params.stride > 0 ? params.stride : 0;

  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return { ok: false, error: "宽和高必须是正整数" };
  }
  if (info.sw > 1 && width % info.sw !== 0) {
    return { ok: false, error: `${info.id} 要求宽为 ${info.sw} 的整数倍（当前 ${width}）` };
  }
  if (info.sh > 1 && height % info.sh !== 0) {
    return { ok: false, error: `${info.id} 要求高为 ${info.sh} 的整数倍（当前 ${height}）` };
  }
  if (info.layout === "packed" && width % 2 !== 0) {
    return { ok: false, error: `${info.id} 打包格式要求宽为偶数（当前 ${width}）` };
  }

  const minStrideY = info.layout === "packed" ? width * 2 : width;
  const strideY = stride || minStrideY;
  if (strideY < minStrideY) {
    return { ok: false, error: `行跨度 ${strideY} 字节小于该格式的最小值 ${minStrideY}` };
  }

  const chromaWidth = Math.ceil(width / info.sw);
  const chromaHeight = Math.ceil(height / info.sh);

  let strideC = 0;
  if (info.layout === "planar") {
    if (strideY % info.sw !== 0) {
      return { ok: false, error: `行跨度 ${strideY} 不能被 ${info.sw} 整除，无法推算色度行跨度` };
    }
    strideC = strideY / info.sw;
  } else if (info.layout === "semi") {
    if (strideY % 2 !== 0) {
      return { ok: false, error: `行跨度 ${strideY} 必须为偶数（色度按 2 字节交织）` };
    }
    strideC = strideY;
  }

  const ySize = strideY * height;
  let cSize = 0;
  let total = ySize;

  if (info.layout === "planar") {
    cSize = strideC * chromaHeight;
    total = ySize + cSize * 2;
  } else if (info.layout === "semi") {
    cSize = strideC * chromaHeight;
    total = ySize + cSize;
  }

  return {
    ok: true,
    geo: { info, strideY, strideC, chromaWidth, chromaHeight, ySize, cSize, total },
  };
}

/** 该格式在给定尺寸下的每像素字节数（用于预估成品体积） */
export function bytesPerPixel(id: YuvFormat): number {
  const info = getFormat(id);
  return 1 + 2 / (info.sw * info.sh);
}
