/** YUV → RGBA（查表实现，逐像素只做加法与 clamp） */

import { computeGeometry, type YuvFormat } from "./formats";

export type ColorMatrix = "bt601" | "bt709" | "bt2020";
export type ColorRange = "limited" | "full";

export const MATRIX_OPTIONS: { value: ColorMatrix; label: string }[] = [
  { value: "bt709", label: "BT.709" },
  { value: "bt601", label: "BT.601" },
  { value: "bt2020", label: "BT.2020" },
];

export const RANGE_OPTIONS: { value: ColorRange; label: string }[] = [
  { value: "full", label: "full（0-255）" },
  { value: "limited", label: "limited（16-235 / 16-240）" },
];

interface Coeffs {
  /** R 的 V 系数 */
  rv: number;
  /** G 的 U / V 系数 */
  gu: number;
  gv: number;
  /** B 的 U 系数 */
  bu: number;
}

const COEFFS: Record<ColorMatrix, Coeffs> = {
  bt709: { rv: 1.5748, gu: 0.1873, gv: 0.4681, bu: 1.8556 },
  bt601: { rv: 1.402, gu: 0.344136, gv: 0.714136, bu: 1.772 },
  bt2020: { rv: 1.4746, gu: 0.164553, gv: 0.571353, bu: 1.8814 },
};

interface Luts {
  yBase: Float32Array;
  uG: Float32Array;
  uB: Float32Array;
  vR: Float32Array;
  vG: Float32Array;
}

function buildLuts(matrix: ColorMatrix, range: ColorRange): Luts {
  const coeff = COEFFS[matrix];
  const yMul = range === "limited" ? 255 / 219 : 1;
  const yOff = range === "limited" ? 16 : 0;
  const cMul = range === "limited" ? 255 / 224 : 1;

  const yBase = new Float32Array(256);
  const uG = new Float32Array(256);
  const uB = new Float32Array(256);
  const vR = new Float32Array(256);
  const vG = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    yBase[i] = (i - yOff) * yMul;
    const u = (i - 128) * cMul;
    const v = (i - 128) * cMul;
    uG[i] = -coeff.gu * u;
    uB[i] = coeff.bu * u;
    vR[i] = coeff.rv * v;
    vG[i] = -coeff.gv * v;
  }
  return { yBase, uG, uB, vR, vG };
}

export interface YuvConvertOptions {
  width: number;
  height: number;
  format: YuvFormat;
  stride: number;
  matrix: ColorMatrix;
  range: ColorRange;
}

export type YuvConvertResult = { ok: true; rgba: Uint8ClampedArray } | { ok: false; error: string };

/**
 * 解析 YUV 并转成 RGBA。
 * Uint8ClampedArray 赋值自带 clamp 与四舍五入，所以逐像素直接写浮点和即可。
 */
export function yuvToRgba(buffer: ArrayBuffer, options: YuvConvertOptions): YuvConvertResult {
  const { width, height, format, stride, matrix, range } = options;
  const geometry = computeGeometry({ width, height, format, stride });
  if (!geometry.ok) return { ok: false, error: geometry.error };
  const { geo } = geometry;
  const info = geo.info;

  if (buffer.byteLength !== geo.total) {
    const diff = buffer.byteLength - geo.total;
    return {
      ok: false,
      error: `文件 ${buffer.byteLength.toLocaleString()} 字节，期望 ${geo.total.toLocaleString()} 字节（${format} ${width}×${height}${
        geo.strideY !== width ? `，行跨度 ${geo.strideY}` : ""
      }），${diff > 0 ? `多 ${diff.toLocaleString()}` : `少 ${(-diff).toLocaleString()}`} 字节`,
    };
  }

  const src = new Uint8Array(buffer);
  const out = new Uint8ClampedArray(width * height * 4);
  const luts = buildLuts(matrix, range);
  const { yBase, uG, uB, vR, vG } = luts;

  if (info.layout === "gray") {
    for (let y = 0; y < height; y += 1) {
      const rowY = y * geo.strideY;
      for (let x = 0; x < width; x += 1) {
        const value = src[rowY + x];
        const o = (y * width + x) * 4;
        out[o] = value;
        out[o + 1] = value;
        out[o + 2] = value;
        out[o + 3] = 255;
      }
    }
    return { ok: true, rgba: out };
  }

  if (info.layout === "packed") {
    const yFirst = info.interleave === "uv"; // YUYV: Y0 U Y1 V；UYVY: U Y0 V Y1
    for (let y = 0; y < height; y += 1) {
      const rowY = y * geo.strideY;
      for (let x = 0; x < width; x += 2) {
        const p = rowY + x * 2;
        const y0 = src[yFirst ? p : p + 1];
        const u = src[yFirst ? p + 1 : p];
        const y1 = src[yFirst ? p + 2 : p + 3];
        const v = src[yFirst ? p + 3 : p + 2];

        const o0 = (y * width + x) * 4;
        const base0 = yBase[y0];
        out[o0] = base0 + vR[v];
        out[o0 + 1] = base0 + uG[u] + vG[v];
        out[o0 + 2] = base0 + uB[u];
        out[o0 + 3] = 255;

        const o1 = o0 + 4;
        const base1 = yBase[y1];
        out[o1] = base1 + vR[v];
        out[o1 + 1] = base1 + uG[u] + vG[v];
        out[o1 + 2] = base1 + uB[u];
        out[o1 + 3] = 255;
      }
    }
    return { ok: true, rgba: out };
  }

  if (info.layout === "semi") {
    const uvBase = geo.ySize;
    const uvFirst = info.interleave === "uv";
    for (let y = 0; y < height; y += 1) {
      const rowY = y * geo.strideY;
      const rowC = Math.floor(y / info.sh) * geo.strideC;
      for (let x = 0; x < width; x += 1) {
        const uvIdx = uvBase + rowC + Math.floor(x / info.sw) * 2;
        const yv = src[rowY + x];
        const u = src[uvFirst ? uvIdx : uvIdx + 1];
        const v = src[uvFirst ? uvIdx + 1 : uvIdx];
        const o = (y * width + x) * 4;
        const base = yBase[yv];
        out[o] = base + vR[v];
        out[o + 1] = base + uG[u] + vG[v];
        out[o + 2] = base + uB[u];
        out[o + 3] = 255;
      }
    }
    return { ok: true, rgba: out };
  }

  // planar：Y 平面 + 两个色度平面（YV12 的 U/V 互换）
  const uPlaneBase = info.swapChroma ? geo.ySize + geo.cSize : geo.ySize;
  const vPlaneBase = info.swapChroma ? geo.ySize : geo.ySize + geo.cSize;
  for (let y = 0; y < height; y += 1) {
    const rowY = y * geo.strideY;
    const rowC = Math.floor(y / info.sh) * geo.strideC;
    for (let x = 0; x < width; x += 1) {
      const cx = Math.floor(x / info.sw);
      const yv = src[rowY + x];
      const u = src[uPlaneBase + rowC + cx];
      const v = src[vPlaneBase + rowC + cx];
      const o = (y * width + x) * 4;
      const base = yBase[yv];
      out[o] = base + vR[v];
      out[o + 1] = base + uG[u] + vG[v];
      out[o + 2] = base + uB[u];
      out[o + 3] = 255;
    }
  }
  return { ok: true, rgba: out };
}
