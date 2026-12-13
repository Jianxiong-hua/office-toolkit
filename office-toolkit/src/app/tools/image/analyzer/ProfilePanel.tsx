"use client";

import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import type { LineProfile } from "@/lib/image/analyzer";

type ProfileChannel = "r" | "g" | "b" | "y";

const CHANNELS: { key: ProfileChannel; label: string; stroke: string }[] = [
  { key: "r", label: "R", stroke: "#ef4444" },
  { key: "g", label: "G", stroke: "#22c55e" },
  { key: "b", label: "B", stroke: "#3b82f6" },
  { key: "y", label: "亮度", stroke: "#4b5563" },
];

/** 纵轴刻度（从上到下），数值即通道值 */
const Y_TICKS = [255, 192, 128, 64, 0];

interface ProfilePanelProps {
  profile: LineProfile | null;
}

export function ProfilePanel({ profile }: ProfilePanelProps) {
  const [enabled, setEnabled] = useState<Record<ProfileChannel, boolean>>({
    r: true,
    g: true,
    b: true,
    y: true,
  });
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);

  const visible = CHANNELS.filter((channel) => enabled[channel.key]);

  const series = useMemo(() => {
    if (!profile || profile.points.length === 0) return [];
    return visible.map((channel) => ({
      key: channel.key,
      stroke: channel.stroke,
      points: profile.points
        .map((point, index) => {
          const value = channel.key === "y" ? point.luma : point[channel.key];
          return `${index},${255 - value}`;
        })
        .join(" "),
    }));
  }, [profile, visible]);

  const toggle = (key: ProfileChannel) =>
    setEnabled((prev) => ({ ...prev, [key]: !prev[key] }));

  const lastIndex = Math.max(1, (profile?.points.length ?? 1) - 1);

  const handleMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!profile || profile.points.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const ratioX = (e.clientX - rect.left) / rect.width;
    const ratioY = (e.clientY - rect.top) / rect.height;
    const index = Math.min(
      profile.points.length - 1,
      Math.max(0, Math.round(ratioX * lastIndex))
    );
    setHoverIndex(index);
    setHoverPos({ x: ratioX * 100, y: ratioY * 100 });
  };

  const hovered = hoverIndex === null ? null : profile?.points[hoverIndex] ?? null;
  // 浮层跟随鼠标，靠近右/下边缘时翻到另一侧，避免溢出卡片
  const flipX = hoverPos !== null && hoverPos.x > 55;
  const flipY = hoverPos !== null && hoverPos.y > 50;

  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-6 shadow-sm space-y-4">
      <h2 className="text-base font-semibold text-gray-900">线剖面</h2>

      {!profile ? (
        <p className="py-12 text-center text-sm text-gray-400">
          在图片上画一条线后，显示沿线像素值变化
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            {CHANNELS.map((channel) => (
              <button
                key={channel.key}
                type="button"
                onClick={() => toggle(channel.key)}
                aria-pressed={enabled[channel.key]}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                  enabled[channel.key]
                    ? "border-brand-200 bg-brand-50 text-brand-700"
                    : "border-gray-200 bg-white text-gray-400 hover:bg-gray-50"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: enabled[channel.key]
                      ? channel.stroke
                      : "#d1d5db",
                  }}
                />
                {channel.label}
                {enabled[channel.key] && <Check className="h-3 w-3" />}
              </button>
            ))}
          </div>

          {series.length > 0 && profile.points.length > 1 ? (
            <div className="flex gap-2">
              <div className="flex h-[180px] flex-col justify-between text-[10px] leading-none text-gray-400">
                {Y_TICKS.map((tick) => (
                  <span key={tick}>{tick}</span>
                ))}
              </div>
              <div className="relative min-w-0 flex-1">
                <svg
                  viewBox={`0 0 ${lastIndex} 255`}
                  preserveAspectRatio="none"
                  className="h-[180px] w-full cursor-crosshair"
                  onMouseMove={handleMove}
                  onMouseLeave={() => {
                    setHoverIndex(null);
                    setHoverPos(null);
                  }}
                >
                  {Y_TICKS.map((tick) => (
                    <line
                      key={tick}
                      x1={0}
                      y1={255 - tick}
                      x2={lastIndex}
                      y2={255 - tick}
                      stroke="#f3f4f6"
                      strokeWidth={1}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                  {series.map((item) => (
                    <polyline
                      key={item.key}
                      points={item.points}
                      fill="none"
                      stroke={item.stroke}
                      strokeWidth={item.key === "y" ? 1.5 : 1}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                  {hoverIndex !== null && (
                    <line
                      x1={hoverIndex}
                      y1={0}
                      x2={hoverIndex}
                      y2={255}
                      stroke="#6b7280"
                      strokeWidth={1}
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                </svg>

                {hovered && hoverPos && (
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
                      #{hoverIndex} ({hovered.x}, {hovered.y})
                    </div>
                    {visible.map((channel) => {
                      const value =
                        channel.key === "y" ? hovered.luma : hovered[channel.key];
                      return (
                        <div key={channel.key} className="font-mono">
                          <span style={{ color: channel.stroke }}>
                            {channel.label}
                          </span>{" "}
                          {value}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <p className="py-12 text-center text-sm text-gray-400">
              这条线上没有有效像素
            </p>
          )}

          <div className="space-y-1 text-xs text-gray-400">
            <p>
              取样点 {profile.points.length} · 线长 {profile.distance.toFixed(1)} px ·
              起 ({profile.start.x}, {profile.start.y}) → 止 ({profile.end.x},{" "}
              {profile.end.y})
            </p>
            <p>
              纵轴为通道值 0-255，横轴为沿线像素序号 0…
              {Math.max(0, profile.points.length - 1)}
              {profile.skipped > 0 && ` · ${profile.skipped} 个透明像素已跳过`}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
