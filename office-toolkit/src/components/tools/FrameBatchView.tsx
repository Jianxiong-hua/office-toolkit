"use client";

import type JSZip from "jszip";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2, Minus, Plus, Maximize2, Trash2, X } from "lucide-react";
import { ToolLayout } from "@/components/layout/ToolLayout";
import { AppError } from "@/types";
import { downloadBlob, generateOutputFilename } from "@/lib/file";
import {
  ensureUniqueSubdirectory,
  pickDirectory,
  supportsDirectoryPicker,
  writeBlobInto,
} from "@/lib/fs/save";
import { AnyFileDropZone } from "./AnyFileDropZone";

/** 走内存 ZIP 的条件：张数 ≤ 50 且预估成品 ≤ 200 MB（两个都要满足） */
const MEMORY_MAX_FILES = 50;
const MEMORY_MAX_BYTES = 200 * 1024 * 1024;

const MIN_ZOOM = 0.02;
const MAX_ZOOM = 16;

export interface FrameConvertOk {
  ok: true;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  elapsedMs: number;
}
export interface FrameConvertErr {
  ok: false;
  error: string;
}
export type FrameConvertResult = FrameConvertOk | FrameConvertErr;

export interface FrameBatchViewProps {
  title: string;
  description: string;
  /** 输出文件名后缀，如 demosaic / yuv */
  suffix: string;
  /** ZIP 与输出目录名前缀，如 raw-demosaic */
  zipPrefix: string;
  /** 参数控件；转换过程中会被 fieldset 统一置灰 */
  paramsPanel: React.ReactNode;
  /** 参数签名，任一变化即清空预览 */
  paramsKey: string;
  /** 期望的单文件字节数，0 表示参数未就绪 */
  expectedBytes: number;
  /** 参数区下方的说明行 */
  expectedLabel: React.ReactNode;
  /** 单张成品体积预估（内存闸门用） */
  estimatePerFileBytes: number;
  dropHint?: string;
  /** 单文件转换：解析 + 解码，返回 RGBA */
  convert: (file: File) => Promise<FrameConvertResult>;
}

interface Entry {
  id: string;
  file: File;
}

interface PreviewMeta {
  width: number;
  height: number;
  elapsedMs: number;
}

interface BatchState {
  running: boolean;
  done: number;
  total: number;
  elapsedMs: number;
  succeeded: number;
  failures: { name: string; reason: string }[];
  zipBlob: Blob | null;
  dirLabel: string | null;
  cancelled: boolean;
}

function SectionCard({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-gray-900">{title}</h2>
        {aside && <div className="flex flex-wrap items-center gap-2 text-xs text-gray-400">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

function toPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"));
}

/** 同名时加 -2 / -3 后缀 */
function uniqueName(name: string, used: Set<string>): string {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let i = 2; i < 10000; i += 1) {
    const candidate = `${base}-${i}${ext}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  used.add(name);
  return name;
}

/**
 * 裸数据帧查看的通用外壳：文件列表 + 选中项预览 + 批量转换导出。
 * 各工具只提供「参数面板」与「单帧转换函数」，避免批量/预览逻辑出现两份。
 */
export function FrameBatchView({
  title,
  description,
  suffix,
  zipPrefix,
  paramsPanel,
  paramsKey,
  expectedBytes,
  expectedLabel,
  estimatePerFileBytes,
  dropHint,
  convert,
}: FrameBatchViewProps) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<PreviewMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [batch, setBatch] = useState<BatchState | null>(null);
  const [zoom, setZoom] = useState(1);
  const [fitMode, setFitMode] = useState(true);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const exportCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const cancelRef = useRef(false);

  const selected = entries.find((entry) => entry.id === selectedId) ?? null;
  const running = batch?.running ?? false;

  const mismatchedCount = useMemo(
    () => (expectedBytes > 0 ? entries.filter((entry) => entry.file.size !== expectedBytes).length : 0),
    [entries, expectedBytes]
  );

  const estimateBytes = entries.length * estimatePerFileBytes;
  const overMemory = entries.length > MEMORY_MAX_FILES || estimateBytes > MEMORY_MAX_BYTES;
  const needsDirectory = entries.length > 0 && overMemory;
  const directorySupported = useMemo(() => supportsDirectoryPicker(), []);
  const blocked = needsDirectory && !directorySupported;

  const fitToViewport = useCallback((imageWidth: number, imageHeight: number) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const scale = Math.min(
      (viewport.clientWidth - 16) / imageWidth,
      (viewport.clientHeight - 16) / imageHeight,
      1
    );
    setZoom(Math.max(MIN_ZOOM, scale));
  }, []);

  const handleFiles = (incoming: File[]) => {
    if (!incoming.length) return;
    const added = incoming.map((file) => ({
      id: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 8)}`,
      file,
    }));
    setEntries((prev) => [...prev, ...added]);
    setError(null);
    setBatch(null);
    if (!selectedId) {
      setSelectedId(added[0].id);
    }
  };

  /** 转换并绘制选中项的预览 */
  const renderPreview = useCallback(
    async (file: File) => {
      setPreviewing(true);
      setError(null);
      setPreview(null);
      try {
        const result = await convert(file);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = result.width;
        canvas.height = result.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          setError("当前浏览器无法创建 canvas 上下文");
          return;
        }
        const imageData = ctx.createImageData(result.width, result.height);
        imageData.data.set(result.rgba);
        ctx.putImageData(imageData, 0, 0);
        setPreview({ width: result.width, height: result.height, elapsedMs: result.elapsedMs });
        fitToViewport(result.width, result.height);
        setFitMode(true);
      } catch {
        setError("处理失败，可能是内存不足");
      } finally {
        setPreviewing(false);
      }
    },
    [convert, fitToViewport]
  );

  // 选中项变化时自动出预览
  useEffect(() => {
    const entry = entries.find((item) => item.id === selectedId);
    if (!entry) {
      setPreview(null);
      return;
    }
    void renderPreview(entry.file);
    // 只在选中项变化时触发；参数变化只清空预览，避免每敲一个字符就跑一次转换
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // 参数变化：旧的预览已失效
  useEffect(() => {
    setPreview(null);
  }, [paramsKey]);

  const removeEntry = (id: string) => {
    setEntries((prev) => {
      const next = prev.filter((entry) => entry.id !== id);
      if (selectedId === id) {
        setSelectedId(next[0]?.id ?? null);
        setPreview(null);
      }
      return next;
    });
  };

  const clearEntries = () => {
    setEntries([]);
    setSelectedId(null);
    setPreview(null);
    setBatch(null);
    setError(null);
  };

  const handleBatch = async () => {
    if (!entries.length || running || blocked) return;
    setError(null);

    let dir: FileSystemDirectoryHandle | null = null;
    let dirLabel: string | null = null;
    if (needsDirectory) {
      try {
        const parent = await pickDirectory();
        const subName = `${zipPrefix}-${entries.length}张`;
        dir = await ensureUniqueSubdirectory(parent, subName);
        dirLabel = `${parent.name}/${subName}`;
      } catch (e) {
        if (e instanceof AppError && e.code === "CANCELLED") return;
        setError(e instanceof Error ? e.message : "无法创建输出目录");
        return;
      }
    }

    const zip: JSZip | null = needsDirectory ? null : new (await import("jszip")).default();
    const failures: BatchState["failures"] = [];
    const usedNames = new Set<string>();
    let succeeded = 0;
    let width = 0;
    let height = 0;
    let canvas: HTMLCanvasElement | null = null;
    let ctx: CanvasRenderingContext2D | null = null;
    const startedAt = Date.now();

    cancelRef.current = false;
    setBatch({
      running: true,
      done: 0,
      total: entries.length,
      elapsedMs: 0,
      succeeded: 0,
      failures: [],
      zipBlob: null,
      dirLabel,
      cancelled: false,
    });

    for (let index = 0; index < entries.length; index += 1) {
      if (cancelRef.current) break;
      const entry = entries[index];
      try {
        const result = await convert(entry.file);
        if (!result.ok) {
          failures.push({ name: entry.file.name, reason: result.error });
        } else {
          if (!canvas || !ctx || width !== result.width || height !== result.height) {
            canvas = exportCanvasRef.current ?? document.createElement("canvas");
            exportCanvasRef.current = canvas;
            canvas.width = result.width;
            canvas.height = result.height;
            width = result.width;
            height = result.height;
            ctx = canvas.getContext("2d");
          }
          if (!ctx) {
            failures.push({ name: entry.file.name, reason: "当前浏览器无法创建 canvas 上下文" });
          } else {
            const imageData = ctx.createImageData(result.width, result.height);
            imageData.data.set(result.rgba);
            ctx.putImageData(imageData, 0, 0);
            const blob = await toPngBlob(canvas);
            if (!blob) {
              failures.push({ name: entry.file.name, reason: "PNG 编码失败（图像尺寸可能超出浏览器限制）" });
            } else {
              const name = uniqueName(
                generateOutputFilename(entry.file.name, suffix, "png"),
                usedNames
              );
              if (dir) await writeBlobInto(dir, name, blob);
              else zip?.file(name, blob);
              succeeded += 1;
            }
          }
        }
      } catch (e) {
        failures.push({
          name: entry.file.name,
          reason: e instanceof Error ? e.message : "处理失败",
        });
      }
      setBatch((prev) =>
        prev
          ? {
              ...prev,
              done: index + 1,
              succeeded,
              elapsedMs: Date.now() - startedAt,
              failures: [...failures],
            }
          : prev
      );
      // 让出主线程，进度与「取消」按钮才能响应
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    let zipBlob: Blob | null = null;
    if (zip && succeeded > 0) {
      zipBlob = await zip.generateAsync({ type: "blob", compression: "STORE" });
    }

    setBatch((prev) =>
      prev
        ? {
            ...prev,
            running: false,
            elapsedMs: Date.now() - startedAt,
            succeeded,
            failures: [...failures],
            zipBlob,
            cancelled: cancelRef.current,
          }
        : prev
    );
  };

  /** 主按钮：单张→只出预览；多张→整批转换 */
  const handlePrimary = () => {
    if (!entries.length || running) return;
    if (entries.length > 1) {
      void handleBatch();
      return;
    }
    void renderPreview(entries[0].file);
  };

  const handleDownloadSingle = () => {
    const canvas = canvasRef.current;
    if (!canvas || !preview || !selected) return;
    canvas.toBlob((blob) => {
      if (!blob) {
        setError("导出 PNG 失败（图像尺寸可能超出当前浏览器限制）");
        return;
      }
      downloadBlob(blob, generateOutputFilename(selected.file.name, suffix, "png"));
    }, "image/png");
  };

  const handleDownloadZip = () => {
    if (!batch?.zipBlob) return;
    downloadBlob(batch.zipBlob, `${zipPrefix}-${batch.succeeded}张.zip`);
  };

  const zoomBy = (factor: number) => {
    setFitMode(false);
    setZoom((current) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current * factor)));
  };

  const estimateMb = (estimateBytes / 1024 / 1024).toFixed(0);
  const memoryLabel =
    entries.length > 0
      ? overMemory
        ? `本批 ${entries.length} 张，预估 ${estimateMb} MB，超出内存打包阈值 → 需选择输出目录`
        : `本批 ${entries.length} 张，预估 ${estimateMb} MB → 内存打包成 ZIP`
      : "";

  return (
    <ToolLayout title={title} description={description}>
      <div className="space-y-5">
        <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
          <AnyFileDropZone
            count={entries.length}
            disabled={running}
            hint={dropHint}
            onFiles={handleFiles}
          />

          <fieldset disabled={running} className="m-0 mt-5 min-w-0 border-0 p-0">
            {paramsPanel}
          </fieldset>

          <div className="mt-4 text-sm text-gray-500">
            {expectedLabel}
            {mismatchedCount > 0 && (
              <span className="ml-2 text-amber-600">· {mismatchedCount} 个文件字节数不匹配</span>
            )}
          </div>

          {memoryLabel && (
            <p className={`mt-1 text-sm ${overMemory ? "text-amber-600" : "text-gray-500"}`}>
              {memoryLabel}
            </p>
          )}
          {blocked && (
            <p className="mt-1 text-sm text-red-600">
              本批次超出内存打包阈值，且当前浏览器不支持选择文件夹（需要 Chrome / Edge）。
              请分批处理（每批 ≤ {MEMORY_MAX_FILES} 张），或换用 Chrome / Edge。
            </p>
          )}

          {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handlePrimary}
              disabled={running || !entries.length || (entries.length > 1 && blocked)}
              className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-gray-300"
            >
              {(running || previewing) && <Loader2 className="h-4 w-4 animate-spin" />}
              {running ? "转换中…" : previewing ? "正在生成预览…" : entries.length > 1 ? "全部转换" : "生成预览"}
            </button>
            {running && (
              <button
                type="button"
                onClick={() => {
                  cancelRef.current = true;
                }}
                className="inline-flex items-center gap-2 rounded-xl border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                <X className="h-4 w-4" />
                取消
              </button>
            )}
            {entries.length > 0 && !running && (
              <button
                type="button"
                onClick={clearEntries}
                className="inline-flex items-center gap-2 rounded-xl border border-gray-200 px-4 py-2 text-sm font-medium text-gray-500 hover:bg-gray-50"
              >
                <Trash2 className="h-4 w-4" />
                清空列表
              </button>
            )}
            {preview && !running && (
              <button
                type="button"
                onClick={handleDownloadSingle}
                className="inline-flex items-center gap-2 rounded-xl border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                <Download className="h-4 w-4" />
                下载这张 PNG
              </button>
            )}
          </div>

          {batch && (
            <div className="mt-4 rounded-xl bg-gray-50 px-4 py-3 text-sm text-gray-600">
              <p>
                第 {batch.done} / {batch.total} 张 · 已用 {(batch.elapsedMs / 1000).toFixed(1)} s · 成功{" "}
                {batch.succeeded} 张
                {batch.failures.length > 0 && ` · 失败 ${batch.failures.length} 张`}
                {batch.cancelled && " · 已取消"}
              </p>
              {batch.failures.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-amber-700">
                  {batch.failures.slice(0, 20).map((item) => (
                    <li key={item.name} className="break-all">
                      {item.name}：{item.reason}
                    </li>
                  ))}
                  {batch.failures.length > 20 && <li>…… 另有 {batch.failures.length - 20} 条</li>}
                </ul>
              )}
              {batch.zipBlob && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <span>
                    ZIP {(batch.zipBlob.size / 1024 / 1024).toFixed(1)} MB（{batch.succeeded} 张）
                  </span>
                  <button
                    type="button"
                    onClick={handleDownloadZip}
                    className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
                  >
                    <Download className="h-4 w-4" />
                    下载 ZIP
                  </button>
                </div>
              )}
              {!batch.running && batch.dirLabel && (
                <p className="mt-3 text-xs text-green-700">
                  已写入文件夹 {batch.dirLabel}（{batch.succeeded} 张）
                </p>
              )}
            </div>
          )}
        </section>

        {entries.length > 0 && (
          <SectionCard
            title={`文件列表（${entries.length}）`}
            aside={selected ? `当前：${selected.file.name}` : "点击某项预览"}
          >
            <ul className="max-h-64 divide-y divide-gray-100 overflow-auto">
              {entries.map((entry) => {
                const matched = expectedBytes === 0 || entry.file.size === expectedBytes;
                return (
                  <li
                    key={entry.id}
                    className={`flex items-center gap-3 px-1 py-2 text-sm ${
                      entry.id === selectedId ? "bg-brand-50" : ""
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(entry.id)}
                      disabled={running}
                      className="min-w-0 flex-1 truncate text-left font-mono text-xs text-gray-700 hover:text-brand-600 disabled:cursor-not-allowed"
                    >
                      {entry.file.name}
                    </button>
                    <span className={`shrink-0 text-xs ${matched ? "text-gray-400" : "text-amber-600"}`}>
                      {(entry.file.size / 1024).toFixed(0)} KB{matched ? "" : " · 尺寸不符"}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeEntry(entry.id)}
                      disabled={running}
                      title="移除"
                      className="shrink-0 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 disabled:cursor-not-allowed"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </SectionCard>
        )}

        <SectionCard
          title="预览"
          aside={
            preview && (
              <>
                <span>
                  {Math.round(zoom * 100)}% · 原始 {preview.width}×{preview.height} · {preview.elapsedMs} ms
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => zoomBy(1 / 1.25)}
                    title="缩小"
                    className="rounded-md border border-gray-200 p-1 text-gray-600 hover:bg-gray-50"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => zoomBy(1.25)}
                    title="放大"
                    className="rounded-md border border-gray-200 p-1 text-gray-600 hover:bg-gray-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      fitToViewport(preview.width, preview.height);
                      setFitMode(true);
                    }}
                    className={`rounded-md border border-gray-200 px-2 py-1 hover:bg-gray-50 ${
                      fitMode ? "text-brand-600" : "text-gray-600"
                    }`}
                  >
                    适应窗口
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1);
                      setFitMode(false);
                    }}
                    className={`rounded-md border border-gray-200 px-2 py-1 hover:bg-gray-50 ${
                      zoom === 1 && !fitMode ? "text-brand-600" : "text-gray-600"
                    }`}
                  >
                    1:1
                  </button>
                  <Maximize2 className="ml-1 h-3.5 w-3.5" />
                </div>
              </>
            )
          }
        >
          <div
            ref={viewportRef}
            onPointerDown={(event) => {
              const viewport = viewportRef.current;
              if (!viewport || !preview) return;
              dragRef.current = {
                x: event.clientX,
                y: event.clientY,
                left: viewport.scrollLeft,
                top: viewport.scrollTop,
              };
            }}
            onPointerMove={(event) => {
              const viewport = viewportRef.current;
              const drag = dragRef.current;
              if (!viewport || !drag) return;
              viewport.scrollLeft = drag.left - (event.clientX - drag.x);
              viewport.scrollTop = drag.top - (event.clientY - drag.y);
            }}
            onPointerUp={() => {
              dragRef.current = null;
            }}
            onPointerLeave={() => {
              dragRef.current = null;
            }}
            className="h-[60vh] overflow-auto rounded-xl bg-gray-50 p-2"
          >
            <canvas
              ref={canvasRef}
              style={
                preview
                  ? {
                      width: `${preview.width * zoom}px`,
                      height: `${preview.height * zoom}px`,
                      imageRendering: zoom >= 1 ? "pixelated" : "auto",
                    }
                  : undefined
              }
              className={preview ? "cursor-grab" : "hidden"}
            />
            {!preview && (
              <div className="flex h-full items-center justify-center text-sm text-gray-400">
                {previewing ? "正在生成预览…" : "拖入文件后点列表项即可预览"}
              </div>
            )}
          </div>
        </SectionCard>
      </div>
    </ToolLayout>
  );
}


