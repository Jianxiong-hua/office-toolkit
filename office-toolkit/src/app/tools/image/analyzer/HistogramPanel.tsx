"use client";

import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import type { HistogramChannel, HistogramData } from "@/lib/image/analyzer";

const CHANNEL_COLORS: Record<HistogramChannel, string> = {
  r: "#ef4444",
  g: "#22c55e",
  b: "#3b82f6",
  y: "#4b5563",
};

const CHANNEL_LABELS: Record<HistogramChannel, string> = {
  r: "R",
  g: "G",
  b: "B",
  y: "亮度",
};

/** 读数文字用深一档的颜色，小字号下才有足够对比度 */
const CHANNEL_TEXT_COLORS: Record<HistogramChannel, string> = {
  r: "#b91c1c",
  g: "#15803d",
  b: "#1d4ed8",
  y: "#374151",
};

/** 按钮显示顺序 */
const CHANNEL_BUTTONS: HistogramChannel[] = ["r", "g", "b", "y"];

/** 绘制顺序固定：亮度在最底层，R/G/B 依次叠上，避免灰柱盖住彩色柱 */
const CHANNEL_DRAW_ORDER: HistogramChannel[] = ["y", "r", "g", "b"];

/** 横轴刻度：每 32 一格，便于读出峰值落在哪个 bin */
const AXIS_TICKS = [0, 32, 64, 96, 128, 160, 192, 224, 255];

interface HistogramPanelProps {
  data: HistogramData | null;
  scope: "full" | "selection";
  onScopeChange: (scope: "full" | "selection") => void;
  hasSelection: boolean;
}

/**
 * 把 256 个 bin 画成实心柱子（每个 bin 一根，宽 1 个单位、紧贴）。
 * 与 PS / ImageJ 一致：柱状图而非折线，便于看出分布集中在哪几个 bin。
 */
function buildBarsPath(bins: Uint32Array, peak: number): string {
  let d = "";
  for (let i = 0; i < 256; i++) {
    const height = peak > 0 ? (bins[i] / peak) * 96 : 0;
    if (height <= 0) continue;
    const top = (100 - height).toFixed(2);
    d += `M${i},100V${top}H${i + 1}V100Z`;
  }
  return d;
}

export function HistogramPanel({
  data,
  scope,
  onScopeChange,
  hasSelection,
}: HistogramPanelProps) {
  const [enabled, setEnabled] = useState<Record<HistogramChannel, boolean>>({
    r: true,
    g: true,
    b: true,
    y: true,
  });
  const [hoverBin, setHoverBin] = useState<number | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);

  const selectedCount = CHANNEL_BUTTONS.filter((channel) => enabled[channel]).length;
  const stacked = selectedCount > 1;
  const activeChannels = CHANNEL_BUTTONS.filter((channel) => enabled[channel]);

  // 选中哪些通道就叠加哪些，纵轴按选中的通道共同归一化
  const bars = useMemo(() => {
    if (!data) return [];
    const channels = CHANNEL_DRAW_ORDER.filter((channel) => enabled[channel]);
    if (channels.length === 0) return [];

    let peak = 0;
    for (const channel of channels) {
      const bins = data.bins[channel];
      for (let i = 0; i < 256; i++) {
        if (bins[i] > peak) peak = bins[i];
      }
    }
    if (peak === 0) peak = 1;

    const fillOpacity = channels.length > 1 ? 0.45 : 0.9;

    return channels.map((channel) => ({
      channel,
      color: CHANNEL_COLORS[channel],
      fillOpacity,
      d: buildBarsPath(data.bins[channel], peak),
    }));
  }, [data, enabled]);

  const toggle = (channel: HistogramChannel) =>
    setEnabled((prev) => ({ ...prev, [channel]: !prev[channel] }));

  const handleMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const ratioX = (e.clientX - rect.left) / rect.width;
    const ratioY = (e.clientY - rect.top) / rect.height;
    setHoverBin(Math.min(255, Math.max(0, Math.floor(ratioX * 256))));
    setHoverPos({ x: ratioX * 100, y: ratioY * 100 });
  };

  // 浮层跟随鼠标，靠近右/下边缘时翻到另一侧，避免溢出卡片
  const flipX = hoverPos !== null && hoverPos.x > 55;
  const flipY = hoverPos !== null && hoverPos.y > 50;

  // 峰值：在已勾选的通道里找计数最大的 bin，常驻显示，不用悬停也能看到
  const peakInfo = useMemo(() => {
    if (!data) return null;
    let best: { channel: HistogramChannel; bin: number; count: number } | null = null;
    for (const channel of CHANNEL_BUTTONS) {
      if (!enabled[channel]) continue;
      const bins = data.bins[channel];
      for (let i = 0; i < 256; i++) {
        if (!best || bins[i] > best.count) {
          best = { channel, bin: i, count: bins[i] };
        }
      }
    }
    return best && best.count > 0 ? best : null;
  }, [data, enabled]);

  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-6 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-gray-900">直方图</h2>
        <div className="inline-flex rounded-lg border border-gray-200 p-0.5">
          <button
            type="button"
            onClick={() => onScopeChange("full")}
            className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
              scope === "full"
                ? "bg-brand-600 text-white"
                : "text-gray-600 hover:bg-gray-50"
            }`}
          >
            全图
          </button>
          <button
            type="button"
            onClick={() => onScopeChange("selection")}
            disabled={!hasSelection}
            className={`rounded-md px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed ${
              scope === "selection"
                ? "bg-brand-600 text-white"
                : hasSelection
                  ? "text-gray-600 hover:bg-gray-50"
                  : "text-gray-300"
            }`}
          >
            选区
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {CHANNEL_BUTTONS.map((channel) => (
          <button
            key={channel}
            type="button"
            onClick={() => toggle(channel)}
            aria-pressed={enabled[channel]}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
              enabled[channel]
                ? "border-brand-200 bg-brand-50 text-brand-700"
                : "border-gray-200 bg-white text-gray-400 hover:bg-gray-50"
            }`}
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{
                backgroundColor: enabled[channel]
                  ? CHANNEL_COLORS[channel]
                  : "#d1d5db",
              }}
            />
            {CHANNEL_LABELS[channel]}
            {enabled[channel] && <Check className="h-3 w-3" />}
          </button>
        ))}
      </div>

      {data && data.counted > 0 && bars.length > 0 ? (
        <>
          <div className="relative">
            <svg
              viewBox="0 0 256 100"
              preserveAspectRatio="none"
              className="h-[180px] w-full cursor-crosshair"
              onMouseMove={handleMove}
              onMouseLeave={() => {
                setHoverBin(null);
                setHoverPos(null);
              }}
            >
              {AXIS_TICKS.map((tick) => (
                <line
                  key={tick}
                  x1={tick}
                  y1={0}
                  x2={tick}
                  y2={100}
                  stroke="#f3f4f6"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {bars.map((bar) => (
                <path
                  key={bar.channel}
                  d={bar.d}
                  fill={bar.color}
                  fillOpacity={bar.fillOpacity}
                />
              ))}
              {/* 峰值位置标记：橙色细线，与灰色悬停线区分 */}
              {peakInfo && (
                <line
                  x1={peakInfo.bin + 0.5}
                  y1={0}
                  x2={peakInfo.bin + 0.5}
                  y2={100}
                  stroke="#f59e0b"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {hoverBin !== null && (
                <line
                  x1={hoverBin + 0.5}
                  y1={0}
                  x2={hoverBin + 0.5}
                  y2={100}
                  stroke="#6b7280"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>

            {hoverBin !== null && hoverPos && (
              <div
                className="pointer-events-none absolute z-10 rounded-md border border-gray-200 bg-white/80 px-2 py-1 text-[11px] leading-tight text-gray-700 shadow-sm"
                style={{
                  left: `${hoverPos.x}%`,
                  top: `${hoverPos.y}%`,
                  transform: `translate(${
                    flipX ? "calc(-100% - 10px)" : "10px"
                  }, ${flipY ? "calc(-100% - 10px)" : "10px"})`,
                }}
              >
                <div className="font-mono font-semibold text-gray-900">
                  bin {hoverBin}
                </div>
                {activeChannels.map((channel) => (
                  <div key={channel} className="font-mono">
                    <span style={{ color: CHANNEL_TEXT_COLORS[channel] }}>
                      {CHANNEL_LABELS[channel]}
                    </span>{" "}
                    {data.bins[channel][hoverBin].toLocaleString()}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-between text-[10px] text-gray-400">
            {AXIS_TICKS.map((tick) => (
              <span key={tick}>{tick}</span>
            ))}
          </div>

          <p className="text-xs text-gray-400">
            统计像素 {data.counted.toLocaleString()} / {data.total.toLocaleString()}
            {data.counted < data.total && "（透明像素已排除）"}
            {stacked && " · 多条柱子叠加，重叠处会互相遮挡，取消勾选可单独查看"}
          </p>
        </>
      ) : (
        <p className="py-12 text-center text-sm text-gray-400">
          {!data || data.counted === 0
            ? data
              ? "该范围内没有有效像素"
              : "上传图片后显示直方图"
            : "请至少勾选一个通道"}
        </p>
      )}
    </div>
  );
}
