"use client";

import { useState } from "react";
import { CONTROL_CLASS, Field, Segmented } from "@/components/tools/Field";
import { FrameBatchView, type FrameConvertResult } from "@/components/tools/FrameBatchView";
import {
  BIT_DEPTHS,
  MAX_FILE_BYTES,
  MAX_PIXELS,
  bytesPerPixel,
  expectedByteLength,
  parseRawBuffer,
  type BitAlignment,
  type BitDepth,
  type Endianness,
} from "@/lib/raw/parse";
import { BAYER_PATTERNS, demosaicMhcToRgba, type BayerPattern } from "@/lib/raw/demosaic";
import { GAMMA_OPTIONS, buildLut, type GammaMode } from "@/lib/raw/tonemap";

export default function RawViewerPage() {
  const [width, setWidth] = useState("1920");
  const [height, setHeight] = useState("1080");
  const [depth, setDepth] = useState<BitDepth>(12);
  const [endianness, setEndianness] = useState<Endianness>("little");
  const [alignment, setAlignment] = useState<BitAlignment>("lsb");
  const [pattern, setPattern] = useState<BayerPattern>("RGGB");
  const [gamma, setGamma] = useState<GammaMode>("linear");

  const w = Number(width);
  const h = Number(height);
  const sizeValid = Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0;
  const expected = sizeValid ? expectedByteLength({ width: w, height: h, depth }) : 0;
  const showAlignment = depth === 10 || depth === 12 || depth === 14;

  const convert = async (file: File): Promise<FrameConvertResult> => {
    if (!sizeValid) return { ok: false, error: "请填写正确的宽和高" };
    if (w * h > MAX_PIXELS) {
      return {
        ok: false,
        error: `${((w * h) / 1e6).toFixed(1)} MP 超过上限 ${MAX_PIXELS / 1e6} MP`,
      };
    }
    if (file.size > MAX_FILE_BYTES) {
      return { ok: false, error: `文件超过 ${MAX_FILE_BYTES / 1024 / 1024} MB 上限` };
    }
    const buffer = await file.arrayBuffer();
    const parsed = parseRawBuffer(buffer, { width: w, height: h, depth, endianness, alignment });
    if (!parsed.ok) return { ok: false, error: parsed.error };

    const started = performance.now();
    const lut = buildLut(depth, gamma);
    const rgba = demosaicMhcToRgba(parsed.data, w, h, pattern, lut);
    return {
      ok: true,
      rgba,
      width: w,
      height: h,
      elapsedMs: Math.round(performance.now() - started),
    };
  };

  return (
    <FrameBatchView
      title="RAW 图查看"
      description="把裸像素（Bayer RAW）数据按指定 gamma 映射到 8 位，用 Malvar-He-Cutler 去马赛克插值后以 PNG 显示与下载，支持批量转换，全部在浏览器本地计算。"
      suffix="demosaic"
      zipPrefix="raw-demosaic"
      paramsKey={`${w}|${h}|${depth}|${endianness}|${alignment}|${pattern}|${gamma}`}
      expectedBytes={expected}
      expectedLabel={
        sizeValid
          ? `期望每张 ${expected.toLocaleString()} 字节（${w}×${h}×${bytesPerPixel(depth)}）`
          : "请填写宽和高"
      }
      estimatePerFileBytes={sizeValid ? w * h : 0}
      dropHint=".raw / .bin / 无扩展名均可，不做格式猜测；尺寸与位深需手动指定"
      convert={convert}
      paramsPanel={
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
          <Field label="位深">
            <select
              value={depth}
              onChange={(event) => setDepth(Number(event.target.value) as BitDepth)}
              className={CONTROL_CLASS}
            >
              {BIT_DEPTHS.map((item) => (
                <option key={item} value={item}>
                  {item} bit（{bytesPerPixel(item)} 字节/像素）
                </option>
              ))}
            </select>
          </Field>
          <Field label="Bayer 排列" hint="按左上角起算">
            <select
              value={pattern}
              onChange={(event) => setPattern(event.target.value as BayerPattern)}
              className={CONTROL_CLASS}
            >
              {BAYER_PATTERNS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </Field>
          <Field label="字节序" hint="仅 16 bit 存储时有意义">
            <Segmented
              value={endianness}
              onChange={setEndianness}
              options={[
                { value: "little", label: "小端" },
                { value: "big", label: "大端" },
              ]}
            />
          </Field>
          {showAlignment && (
            <Field label="数值对齐" hint={`${depth} bit 在 16 bit 字里`}>
              <Segmented
                value={alignment}
                onChange={setAlignment}
                options={[
                  { value: "lsb", label: "低位" },
                  { value: "msb", label: "高位" },
                ]}
              />
            </Field>
          )}
          <Field label="映射曲线">
            <select
              value={gamma}
              onChange={(event) => setGamma(event.target.value as GammaMode)}
              className={CONTROL_CLASS}
            >
              {GAMMA_OPTIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
      }
    />
  );
}
