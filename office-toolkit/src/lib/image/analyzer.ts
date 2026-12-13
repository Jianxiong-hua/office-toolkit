/**
 * 图片像素统计分析（纯函数，不依赖 React）
 *
 * 全部计算都在调用方提供的全图 ImageData 上做，不碰 DOM。
 * 约定：透明像素（alpha = 0）一律不计入统计，避免 PNG 透明区域把平均值拉低。
 */

import { rgbToHex, rgbToHsv, type Hsv } from "@/lib/color/convert";
import { rgbToLab, rgbToYCbCr, type Lab, type YCbCr } from "@/lib/color/spaces";

export interface RectSelection {
  kind: "rect";
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CircleSelection {
  kind: "circle";
  cx: number;
  cy: number;
  radius: number;
}

export type Selection = RectSelection | CircleSelection;

export interface Point {
  x: number;
  y: number;
}

export type HistogramChannel = "r" | "g" | "b" | "y";

export interface HistogramData {
  /** 每个通道 256 个 bin 的像素计数 */
  bins: Record<HistogramChannel, Uint32Array>;
  /** 实际计入的像素数（alpha > 0） */
  counted: number;
  /** 统计范围内的总像素数 */
  total: number;
}

export interface RegionStats {
  counted: number;
  /** 选区几何面积（像素），与 counted 的差值来自透明像素 */
  area: number;
  rgb: { r: number; g: number; b: number };
  hex: string;
  hsv: Hsv;
  lab: Lab;
  ycbcr: YCbCr;
}

export interface LinePoint {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  /** BT.601 亮度 */
  luma: number;
}

export interface LineProfile {
  points: LinePoint[];
  start: Point;
  end: Point;
  /** 两端欧氏距离（像素） */
  distance: number;
  /** 因全透明被跳过的取样点数 */
  skipped: number;
}

/** BT.601 亮度，与 YCbCr 的 Y 同一口径 */
function luma(r: number, g: number, b: number): number {
  return Math.round(0.299 * r + 0.587 * g + 0.114 * b);
}

interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 选区在图像内裁剪后的整数包围盒；无选区时返回整幅图 */
function selectionBounds(
  width: number,
  height: number,
  selection?: Selection
): Bounds {
  if (!selection) {
    return { x0: 0, y0: 0, x1: width - 1, y1: height - 1 };
  }
  if (selection.kind === "rect") {
    return {
      x0: Math.max(0, Math.floor(selection.x)),
      y0: Math.max(0, Math.floor(selection.y)),
      x1: Math.min(width - 1, Math.ceil(selection.x + selection.width) - 1),
      y1: Math.min(height - 1, Math.ceil(selection.y + selection.height) - 1),
    };
  }
  return {
    x0: Math.max(0, Math.floor(selection.cx - selection.radius)),
    y0: Math.max(0, Math.floor(selection.cy - selection.radius)),
    x1: Math.min(width - 1, Math.ceil(selection.cx + selection.radius)),
    y1: Math.min(height - 1, Math.ceil(selection.cy + selection.radius)),
  };
}

/** 整数像素点是否落在选区内 */
function containsPixel(selection: Selection, x: number, y: number): boolean {
  if (selection.kind === "rect") {
    return (
      x >= selection.x &&
      x < selection.x + selection.width &&
      y >= selection.y &&
      y < selection.y + selection.height
    );
  }
  const dx = x - selection.cx;
  const dy = y - selection.cy;
  return dx * dx + dy * dy <= selection.radius * selection.radius;
}

/** 选区的几何面积（像素），已按图像边界裁剪 */
export function selectionArea(
  width: number,
  height: number,
  selection: Selection
): number {
  const b = selectionBounds(width, height, selection);
  const w = Math.max(0, b.x1 - b.x0 + 1);
  const h = Math.max(0, b.y1 - b.y0 + 1);
  if (selection.kind === "rect") return w * h;
  // 圆：用包围盒内的完整圆面积近似（半径未超出图像时精确）
  return Math.round(Math.PI * selection.radius * selection.radius);
}

/**
 * 直方图：统计整幅图或选区内的 R / G / B / 亮度分布。
 * 不传 selection 即全图。
 */
export function computeHistogram(
  image: ImageData,
  selection?: Selection
): HistogramData {
  const bins: Record<HistogramChannel, Uint32Array> = {
    r: new Uint32Array(256),
    g: new Uint32Array(256),
    b: new Uint32Array(256),
    y: new Uint32Array(256),
  };
  const { data, width, height } = image;
  const bounds = selectionBounds(width, height, selection);

  let counted = 0;
  for (let y = bounds.y0; y <= bounds.y1; y++) {
    const rowStart = y * width;
    for (let x = bounds.x0; x <= bounds.x1; x++) {
      if (selection && !containsPixel(selection, x, y)) continue;
      const i = (rowStart + x) * 4;
      if (data[i + 3] === 0) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      bins.r[r]++;
      bins.g[g]++;
      bins.b[b]++;
      bins.y[luma(r, g, b)]++;
      counted++;
    }
  }

  // total 必须是「统计范围内的像素数」：选区模式下用选区面积，不是全图像素数
  return {
    bins,
    counted,
    total: selection ? selectionArea(width, height, selection) : width * height,
  };
}

/**
 * 区域平均值：累加平均 RGB，再把平均色一次性转成 HSV / Lab / YCbCr。
 * 不传 selection 即统计整幅图。无有效像素时返回 null。
 */
export function computeRegionStats(
  image: ImageData,
  selection?: Selection
): RegionStats | null {
  const { data, width, height } = image;
  const bounds = selectionBounds(width, height, selection);

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let counted = 0;

  for (let y = bounds.y0; y <= bounds.y1; y++) {
    const rowStart = y * width;
    for (let x = bounds.x0; x <= bounds.x1; x++) {
      if (selection && !containsPixel(selection, x, y)) continue;
      const i = (rowStart + x) * 4;
      if (data[i + 3] === 0) continue;
      sumR += data[i];
      sumG += data[i + 1];
      sumB += data[i + 2];
      counted++;
    }
  }

  if (counted === 0) return null;

  const r = Math.round(sumR / counted);
  const g = Math.round(sumG / counted);
  const b = Math.round(sumB / counted);

  return {
    counted,
    area: selection ? selectionArea(width, height, selection) : width * height,
    rgb: { r, g, b },
    hex: rgbToHex(r, g, b),
    hsv: rgbToHsv(r, g, b),
    lab: rgbToLab(r, g, b),
    ycbcr: rgbToYCbCr(r, g, b),
  };
}

/**
 * 线剖面：沿 Bresenham 路径逐整数像素取样。
 * 端点会被夹到图像内；透明像素跳过并计入 skipped。
 */
export function sampleLineProfile(
  image: ImageData,
  from: Point,
  to: Point
): LineProfile {
  const { data, width, height } = image;
  const clampX = (v: number) => Math.min(width - 1, Math.max(0, Math.round(v)));
  const clampY = (v: number) => Math.min(height - 1, Math.max(0, Math.round(v)));

  const sx = clampX(from.x);
  const sy = clampY(from.y);
  const ex = clampX(to.x);
  const ey = clampY(to.y);

  const points: LinePoint[] = [];
  let skipped = 0;

  let x = sx;
  let y = sy;
  const dx = Math.abs(ex - sx);
  const dy = Math.abs(ey - sy);
  const stepX = sx < ex ? 1 : -1;
  const stepY = sy < ey ? 1 : -1;
  let err = dx - dy;

  for (;;) {
    const i = (y * width + x) * 4;
    if (data[i + 3] === 0) {
      skipped++;
    } else {
      points.push({
        x,
        y,
        r: data[i],
        g: data[i + 1],
        b: data[i + 2],
        luma: luma(data[i], data[i + 1], data[i + 2]),
      });
    }
    if (x === ex && y === ey) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += stepX;
    }
    if (e2 < dx) {
      err += dx;
      y += stepY;
    }
  }

  return {
    points,
    start: { x: sx, y: sy },
    end: { x: ex, y: ey },
    distance: Math.hypot(ex - sx, ey - sy),
    skipped,
  };
}
