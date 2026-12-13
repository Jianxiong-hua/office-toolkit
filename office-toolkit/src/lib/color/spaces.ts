/**
 * 颜色空间转换（Lab / YCbCr）
 *
 * HSV 的转换在 lib/color/convert.ts（取色器共用），此处只补充图像分析需要的两个空间。
 * 全部为纯函数，输入均为 sRGB 8bit（0-255）。
 */

export interface Lab {
  l: number; // 0-100
  a: number; // 约 -128 ~ 127
  b: number; // 约 -128 ~ 127
}

export interface YCbCr {
  y: number; // 0-255
  cb: number; // 0-255，128 为中性
  cr: number; // 0-255，128 为中性
}

/** sRGB 8bit 通道值 → 线性光强度 0-1 */
function srgbToLinear(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Lab 压缩函数：t > 0.008856 时开立方，否则线性段 */
function labF(t: number): number {
  return t > 0.008856 ? Math.cbrt(t) : (903.3 * t + 16) / 116;
}

/**
 * sRGB → CIE Lab（D65 白点）。
 * 用于区域平均色的感知描述。
 */
export function rgbToLab(r: number, g: number, b: number): Lab {
  const rl = srgbToLinear(r);
  const gl = srgbToLinear(g);
  const bl = srgbToLinear(b);

  // 线性 sRGB → XYZ（D65）
  const x = 0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl;
  const y = 0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl;
  const z = 0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl;

  // D65 参考白
  const fx = labF(x / 0.95047);
  const fy = labF(y / 1.0);
  const fz = labF(z / 1.08883);

  return {
    l: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

/**
 * sRGB → YCbCr（BT.601 full range）。
 * Y 即业界常用的亮度口径（0.299R + 0.587G + 0.114B）。
 * 结果夹到 0-255：纯饱和色按公式算出的 Cb/Cr 会到 255.5（超白），
 * 直接展示会让使用者以为算错了。
 */
export function rgbToYCbCr(r: number, g: number, b: number): YCbCr {
  const clamp = (value: number) => Math.min(255, Math.max(0, value));
  return {
    y: clamp(0.299 * r + 0.587 * g + 0.114 * b),
    cb: clamp(128 - 0.168736 * r - 0.331264 * g + 0.5 * b),
    cr: clamp(128 + 0.5 * r - 0.418688 * g - 0.081312 * b),
  };
}
