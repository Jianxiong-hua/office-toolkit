"use client";

import type { RegionStats } from "@/lib/image/analyzer";

interface RegionStatsPanelProps {
  stats: RegionStats | null;
  hasSelection: boolean;
}

const fmt = (value: number) => value.toFixed(1);

export function RegionStatsPanel({ stats, hasSelection }: RegionStatsPanelProps) {
  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-6 shadow-sm space-y-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-gray-900">区域平均值</h2>
        {stats && (
          <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-500">
            {hasSelection ? "选区" : "全图"}
          </span>
        )}
      </div>

      {!stats ? (
        <p className="py-12 text-center text-sm text-gray-400">
          图中没有有效像素（全部透明）
        </p>
      ) : (
        <>
          <div className="flex items-center gap-3">
            <span
              className="h-10 w-10 shrink-0 rounded-lg border border-gray-200"
              style={{ backgroundColor: stats.hex }}
            />
            <div className="min-w-0">
              <p className="font-mono text-sm font-medium text-gray-900">
                {stats.hex}
              </p>
              <p className="text-xs text-gray-400">
                计入 {stats.counted.toLocaleString()} / {stats.area.toLocaleString()} 像素
                {stats.counted < stats.area && "（透明像素已排除）"}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-[3.5rem_1fr] gap-x-4 gap-y-2.5 text-sm">
            <span className="text-gray-500">RGB</span>
            <span className="font-mono text-gray-900">
              R {stats.rgb.r} · G {stats.rgb.g} · B {stats.rgb.b}
            </span>

            <span className="text-gray-500">HSV</span>
            <span className="font-mono text-gray-900">
              H {fmt(stats.hsv.h)}° · S {fmt(stats.hsv.s)} · V {fmt(stats.hsv.v)}
            </span>

            <span className="text-gray-500">Lab</span>
            <span className="font-mono text-gray-900">
              L {fmt(stats.lab.l)} · a {fmt(stats.lab.a)} · b {fmt(stats.lab.b)}
            </span>

            <span className="text-gray-500">YCbCr</span>
            <span className="font-mono text-gray-900">
              Y {fmt(stats.ycbcr.y)} · Cb {fmt(stats.ycbcr.cb)} · Cr {fmt(stats.ycbcr.cr)}
            </span>
          </div>

          <p className="text-xs text-gray-400">
            {hasSelection ? "选区" : "全图"}统计：四个空间均为「先求平均 RGB，再转换」的结果，与上方 HEX 一致。
          </p>
        </>
      )}
    </div>
  );
}
