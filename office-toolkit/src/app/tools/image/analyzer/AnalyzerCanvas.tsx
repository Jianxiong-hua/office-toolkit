"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { ImageWorkbench } from "@/components/tools/ImageWorkbench";
import { rgbToHex } from "@/lib/color/convert";
import type { Point, Selection } from "@/lib/image/analyzer";

export type ShapeTool = "rect" | "circle" | "line";

export interface LineAnchor {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface AnalyzerCanvasProps {
  imageUrl: string;
  imageData: ImageData | null;
  naturalWidth: number;
  naturalHeight: number;
  tool: ShapeTool;
  selection: Selection | null;
  line: LineAnchor | null;
  onSelectionChange: (selection: Selection | null) => void;
  onLineChange: (line: LineAnchor | null) => void;
}

/**
 * 分析画布：图片显示 + 选区/画线交互层。
 *
 * 坐标换算依赖 SVG 自身的 getBoundingClientRect()（其 CSS 尺寸即显示尺寸），
 * 因此不需要手工累加 ImageWorkbench 的滚动偏移。
 * 拖动过程中的回调按 rAF 节流，避免每次 pointermove 都触发一次统计。
 */
export function AnalyzerCanvas({
  imageUrl,
  imageData,
  naturalWidth,
  naturalHeight,
  tool,
  selection,
  line,
  onSelectionChange,
  onLineChange,
}: AnalyzerCanvasProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragStartRef = useRef<Point | null>(null);
  const pendingRef = useRef<Point | null>(null);
  const rafRef = useRef<number | null>(null);
  const [displayScale, setDisplayScale] = useState(1);
  const [hoverPoint, setHoverPoint] = useState<Point | null>(null);

  /** 客户端坐标 → 原图像素坐标（越界夹到边缘） */
  const toImagePoint = useCallback(
    (clientX: number, clientY: number): Point | null => {
      const svg = svgRef.current;
      if (!svg) return null;
      const rect = svg.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      const x = ((clientX - rect.left) / rect.width) * naturalWidth;
      const y = ((clientY - rect.top) / rect.height) * naturalHeight;
      return {
        x: Math.min(naturalWidth - 1, Math.max(0, Math.round(x))),
        y: Math.min(naturalHeight - 1, Math.max(0, Math.round(y))),
      };
    },
    [naturalWidth, naturalHeight]
  );

  const emit = useCallback(
    (start: Point, end: Point) => {
      if (tool === "line") {
        onLineChange({ x0: start.x, y0: start.y, x1: end.x, y1: end.y });
        return;
      }
      if (tool === "rect") {
        const width = Math.abs(end.x - start.x) + 1;
        const height = Math.abs(end.y - start.y) + 1;
        onSelectionChange({
          kind: "rect",
          x: Math.min(start.x, end.x),
          y: Math.min(start.y, end.y),
          width,
          height,
        });
        return;
      }
      const radius = Math.round(Math.hypot(end.x - start.x, end.y - start.y));
      onSelectionChange(
        radius < 1 ? null : { kind: "circle", cx: start.x, cy: start.y, radius }
      );
    },
    [tool, onSelectionChange, onLineChange]
  );

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const point = toImagePoint(e.clientX, e.clientY);
    if (!point) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = point;
    pendingRef.current = point;
    setHoverPoint(point);
    emit(point, point);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const point = toImagePoint(e.clientX, e.clientY);
    if (!point) return;
    setHoverPoint(point);

    const start = dragStartRef.current;
    if (!start) return;
    pendingRef.current = point;
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const latest = pendingRef.current;
      const from = dragStartRef.current;
      if (latest && from) emit(from, latest);
    });
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const point = toImagePoint(e.clientX, e.clientY) ?? start;
    emit(start, point);
    dragStartRef.current = null;
    pendingRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleRadius = 3 / Math.max(displayScale, 0.01);

  const hoverPixel = useMemo(() => {
    if (!imageData || !hoverPoint) return null;
    const index = (hoverPoint.y * imageData.width + hoverPoint.x) * 4;
    const data = imageData.data;
    return {
      r: data[index],
      g: data[index + 1],
      b: data[index + 2],
      a: data[index + 3],
    };
  }, [imageData, hoverPoint]);

  const hoverHex = hoverPixel
    ? rgbToHex(hoverPixel.r, hoverPixel.g, hoverPixel.b)
    : "";

  return (
    <div className="space-y-2">
      <ImageWorkbench
        naturalWidth={naturalWidth}
        naturalHeight={naturalHeight}
        onScaleChange={setDisplayScale}
      >
        <div className="absolute inset-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt="待分析图片"
            draggable={false}
            className="absolute inset-0 h-full w-full select-none"
            style={{ imageRendering: displayScale >= 2 ? "pixelated" : "auto" }}
          />
          <svg
            ref={svgRef}
            viewBox={`0 0 ${naturalWidth} ${naturalHeight}`}
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={() => setHoverPoint(null)}
          >
            {selection?.kind === "rect" && (
              <rect
                x={selection.x}
                y={selection.y}
                width={selection.width}
                height={selection.height}
                fill="rgba(37, 99, 235, 0.14)"
                stroke="#2563eb"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {selection?.kind === "circle" && (
              <circle
                cx={selection.cx}
                cy={selection.cy}
                r={selection.radius}
                fill="rgba(37, 99, 235, 0.14)"
                stroke="#2563eb"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {line && (
              <>
                <line
                  x1={line.x0}
                  y1={line.y0}
                  x2={line.x1}
                  y2={line.y1}
                  stroke="#2563eb"
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                />
                <circle cx={line.x0} cy={line.y0} r={handleRadius} fill="#2563eb" />
                <circle
                  cx={line.x1}
                  cy={line.y1}
                  r={handleRadius}
                  fill="#ffffff"
                  stroke="#2563eb"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              </>
            )}
          </svg>
        </div>
      </ImageWorkbench>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-gray-50 px-3 py-1.5 text-xs">
        <span className="text-gray-400">当前位置</span>
        {hoverPoint && hoverPixel ? (
          <>
            <span className="font-mono text-gray-500">
              ({hoverPoint.x}, {hoverPoint.y})
            </span>
            <span
              className="h-3.5 w-3.5 rounded border border-gray-300"
              style={{ backgroundColor: hoverHex }}
            />
            <span className="font-mono font-medium text-gray-900">{hoverHex}</span>
            <span className="font-mono font-medium text-red-700">
              R {hoverPixel.r}
            </span>
            <span className="font-mono font-medium text-green-700">
              G {hoverPixel.g}
            </span>
            <span className="font-mono font-medium text-blue-700">
              B {hoverPixel.b}
            </span>
            {hoverPixel.a === 0 && <span className="text-gray-400">（透明）</span>}
          </>
        ) : (
          <span className="text-gray-400">
            把鼠标移到图片上查看该像素的坐标与 RGB
          </span>
        )}
      </div>
    </div>
  );
}
