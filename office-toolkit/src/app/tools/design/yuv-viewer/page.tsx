"use client";

import { useState } from "react";
import { CONTROL_CLASS, Field } from "@/components/tools/Field";
import { FrameBatchView, type FrameConvertResult } from "@/components/tools/FrameBatchView";
import { YUV_FORMATS, computeGeometry, type YuvFormat } from "@/lib/yuv/formats";
import {
  MATRIX_OPTIONS,
  RANGE_OPTIONS,
  yuvToRgba,
  type ColorMatrix,
  type ColorRange,
} from "@/lib/yuv/convert";

/** 单张像素上限：与 RAW 工具同一口径（RGBA 输出 4 B/px） */
const MAX_PIXELS = 40_000_000;
const MAX_FILE_BYTES = 200 * 1024 * 1024;

export default function YuvViewerPage() {
  const [width, setWidth] = useState("1920");
  const [height, setHeight] = useState("1080");
  const [format, setFormat] = useState<YuvFormat>("I420");
  const [matrix, setMatrix] = useState<ColorMatrix>("bt709");
  const [range, setRange] = useState<ColorRange>("full");
  const [stride, setStride] = useState("");

  const w = Number(width);
  const h = Number(height);
  const strideValue = Number(stride) || 0;

  const geometry = computeGeometry({ width: w, height: h, format, stride: strideValue });
  const expected = geometry.ok ? geometry.geo.total : 0;

  const convert = async (file: File): Promise<FrameConvertResult> => {
    if (!geometry.ok) return { ok: false, error: geometry.error };
    if (w * h > MAX_PIXELS) {
      return { ok: false, error: `${((w * h) / 1e6).toFixed(1)} MP 超过上限 ${MAX_PIXELS / 1e6} MP` };
    }
    if (file.size > MAX_FILE_BYTES) {
      return { ok: false, error: `文件超过 ${MAX_FILE_BYTES / 1024 / 1024} MB 上限` };
    }
    const buffer = await file.arrayBuffer();
    const started = performance.now();
    const result = yuvToRgba(buffer, {
      width: w,
      height: h,
      format,
      stride: strideValue,
      matrix,
      range,
    });
    if (!result.ok) return { ok: false, error: result.error };
    return {
      ok: true,
      rgba: result.rgba,
      width: w,
      height: h,
      elapsedMs: Math.round(performance.now() - started),
    };
  };

  return (
    <FrameBatchView
      title="YUV 图查看"
      description="把裸 YUV 数据按指定格式解析、做色彩空间转换后以 PNG 显示与下载，支持批量转换，全部在浏览器本地计算。"
      suffix="yuv"
      zipPrefix="yuv"
      paramsKey={`${w}|${h}|${format}|${matrix}|${range}|${strideValue}`}
      expectedBytes={expected}
      expectedLabel={
        geometry.ok ? (
          <>
            期望每张 {expected.toLocaleString()} 字节（{format} {w}×{h}
            {geometry.geo.strideY !== w ? `，行跨度 ${geometry.geo.strideY}` : ""}）
          </>
        ) : (
          <span className="text-amber-600">{geometry.error}</span>
        )
      }
      estimatePerFileBytes={geometry.ok ? w * h : 0}
      dropHint=".yuv / .nv12 / .bin / 无扩展名均可；格式、尺寸与行跨度需手动指定"
      convert={convert}
      paramsPanel={
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="宽">
            <input
              value={width}
              onChange={(event) => setWidth(event.target.value.replace(/[^\d]/g, ""))}
              inputMode="numeric"
              placeholder="如 1920"
              className={CONTROL_CLASS}
            />
          </Field>
          <Field label="高">
            <input
              value={height}
              onChange={(event) => setHeight(event.target.value.replace(/[^\d]/g, ""))}
              inputMode="numeric"
              placeholder="如 1080"
              className={CONTROL_CLASS}
            />
          </Field>
          <Field label="格式">
            <select
              value={format}
              onChange={(event) => setFormat(event.target.value as YuvFormat)}
              className={CONTROL_CLASS}
            >
              {YUV_FORMATS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="色彩矩阵" hint="BT.709 用于 HD，BT.601 用于 SD">
            <select
              value={matrix}
              onChange={(event) => setMatrix(event.target.value as ColorMatrix)}
              className={CONTROL_CLASS}
            >
              {MATRIX_OPTIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="取值范围">
            <select
              value={range}
              onChange={(event) => setRange(event.target.value as ColorRange)}
              className={CONTROL_CLASS}
            >
              {RANGE_OPTIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="行跨度" hint="字节，留空或 0 = 紧凑">
            <input
              value={stride}
              onChange={(event) => setStride(event.target.value.replace(/[^\d]/g, ""))}
              inputMode="numeric"
              placeholder="如 2048"
              className={CONTROL_CLASS}
            />
          </Field>
        </div>
      }
    />
  );
}
