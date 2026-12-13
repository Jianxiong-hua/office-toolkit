"use client";

import { useCallback, useMemo, useState } from "react";
import { ChartColumn, RotateCcw } from "lucide-react";
import { ToolLayout } from "@/components/layout/ToolLayout";
import { FileDropZone } from "@/components/tools/FileDropZone";
import { Segmented } from "@/components/tools/Field";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { formatFileSize, loadImage, readFileAsDataURL } from "@/lib/file";
import {
  computeHistogram,
  computeRegionStats,
  sampleLineProfile,
  type Selection,
} from "@/lib/image/analyzer";
import type { FileItem } from "@/types";
import { AnalyzerCanvas, type LineAnchor, type ShapeTool } from "./AnalyzerCanvas";
import { HistogramPanel } from "./HistogramPanel";
import { RegionStatsPanel } from "./RegionStatsPanel";
import { ProfilePanel } from "./ProfilePanel";

const ACCEPT = {
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/webp": [".webp"],
  "image/bmp": [".bmp"],
  "image/gif": [".gif"],
};

const TOOL_OPTIONS: { value: ShapeTool; label: string }[] = [
  { value: "rect", label: "矩形" },
  { value: "circle", label: "圆形" },
  { value: "line", label: "画线" },
];

const HINTS: Record<ShapeTool, string> = {
  rect: "在图片上按住拖动，框选要统计的区域",
  circle: "在图片上按下作为圆心，拖到半径位置松开",
  line: "在图片上按住拖动画一条线，松手后显示沿线像素变化",
};

export default function ImageAnalyzerPage() {
  const [file, setFile] = useState<FileItem | null>(null);
  const [imageUrl, setImageUrl] = useState("");
  const [imageData, setImageData] = useState<ImageData | null>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [tool, setTool] = useState<ShapeTool>("rect");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [line, setLine] = useState<LineAnchor | null>(null);
  const [scope, setScope] = useState<"full" | "selection">("full");

  const handleFilesAdded = async (items: FileItem[]) => {
    const item = items[0];
    if (!item) return;
    setError(null);
    try {
      const url = await readFileAsDataURL(item.file);
      const img = await loadImage(url);
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("无法创建画布上下文");
      ctx.drawImage(img, 0, 0);

      setImageData(ctx.getImageData(0, 0, canvas.width, canvas.height));
      setNatural({ width: canvas.width, height: canvas.height });
      setImageUrl(url);
      setFile(item);
      setSelection(null);
      setLine(null);
      setScope("full");
    } catch {
      setError("图片读取失败，请确认文件是 PNG / JPG / WebP / BMP / GIF 图片");
    }
  };

  const handleReset = () => {
    setFile(null);
    setImageUrl("");
    setImageData(null);
    setNatural(null);
    setSelection(null);
    setLine(null);
    setScope("full");
    setError(null);
  };

  const handleToolChange = (next: ShapeTool) => {
    setTool(next);
    if (next === "line") {
      setSelection(null);
    } else {
      setLine(null);
    }
    if (next === "line" && scope === "selection") setScope("full");
  };

  const handleClearShape = () => {
    setSelection(null);
    setLine(null);
    setScope("full");
  };

  // 画完选区自动切到「选区」口径，清除后回「全图」；开关仍可手动切回全图对比
  const handleSelectionChange = useCallback((next: Selection | null) => {
    setSelection(next);
    setScope(next ? "selection" : "full");
  }, []);

  const fullHistogram = useMemo(
    () => (imageData ? computeHistogram(imageData) : null),
    [imageData]
  );

  // 仅在选择「选区」口径时才算选区直方图，避免拖动时白白遍历一遍像素
  const selectionHistogram = useMemo(
    () =>
      imageData && selection && scope === "selection"
        ? computeHistogram(imageData, selection)
        : null,
    [imageData, selection, scope]
  );

  // 没有选区时统计整幅图，面板始终有数字可看
  const regionStats = useMemo(
    () => (imageData ? computeRegionStats(imageData, selection ?? undefined) : null),
    [imageData, selection]
  );

  const profile = useMemo(
    () =>
      imageData && line
        ? sampleLineProfile(
            imageData,
            { x: line.x0, y: line.y0 },
            { x: line.x1, y: line.y1 }
          )
        : null,
    [imageData, line]
  );

  const histogram = scope === "selection" ? selectionHistogram : fullHistogram;
  const hasSelection = selection !== null;

  return (
    <ToolLayout
      title="图片分析器"
      description="直方图、区域颜色均值、线剖面三合一，全部本地计算不上传"
    >
      {error && (
        <div className="mb-6">
          <ErrorAlert message={error} onClose={() => setError(null)} />
        </div>
      )}

      {!file || !natural ? (
        <FileDropZone
          accept={ACCEPT}
          maxFiles={1}
          onFilesAdded={handleFilesAdded}
          label="拖拽图片到此处，或点击选择"
        />
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-3">
              <ChartColumn className="h-5 w-5 shrink-0 text-brand-500" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-gray-900">
                  {file.name}
                </p>
                <p className="text-xs text-gray-400">
                  {formatFileSize(file.size)} · {natural.width} × {natural.height} px
                </p>
              </div>
              <button
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-200"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                更换图片
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="w-full sm:w-64">
                <Segmented
                  value={tool}
                  options={TOOL_OPTIONS}
                  onChange={handleToolChange}
                />
              </div>
              <button
                onClick={handleClearShape}
                disabled={!hasSelection && !line}
                className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300"
              >
                清除图形
              </button>
            </div>

            <AnalyzerCanvas
              imageUrl={imageUrl}
              imageData={imageData}
              naturalWidth={natural.width}
              naturalHeight={natural.height}
              tool={tool}
              selection={selection}
              line={line}
              onSelectionChange={handleSelectionChange}
              onLineChange={setLine}
            />

            <p className="text-xs text-gray-400">
              {HINTS[tool]}，滚轮可缩放以便精确落点
            </p>
          </div>

          <HistogramPanel
            data={histogram}
            scope={scope}
            onScopeChange={setScope}
            hasSelection={hasSelection}
          />

          <div className="grid gap-4 lg:grid-cols-2">
            <RegionStatsPanel stats={regionStats} hasSelection={hasSelection} />
            <ProfilePanel profile={profile} />
          </div>
        </div>
      )}
    </ToolLayout>
  );
}
