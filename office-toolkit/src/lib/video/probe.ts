import { AppError } from "@/types";
import type { VideoMeta } from "@/types/video";
import { createFile, MP4BoxBuffer, type ISOFile } from "mp4box";

/** 走 mp4box 容器解析的扩展名（ISO-BMFF） */
const MP4_EXTS = new Set(["mp4", "m4v", "mov"]);

type TrackInfo = Parameters<NonNullable<ISOFile["onReady"]>>[0];

/**
 * 读 MP4/MOV 容器元信息（不走 <video>）。
 *
 * 手机拍的 H.265/HEVC 在 Chrome 上无法用 <video> 播放，原实现会直接报「无法读取该视频文件」；
 * 但时长与宽高都在容器的 moov 里，用 mp4box 只读 moov 即可拿到。
 * 只读 moov：先喂文件头，再按顶层 box 顺序跳过 mdat（手机视频 moov 常在文件尾部）。
 * 解析不出来返回 null，由调用方回退到 <video>。
 */
async function readMp4Meta(file: File): Promise<VideoMeta | null> {
  const mp4file = createFile(false);
  let readyFired = false;

  const info = await new Promise<TrackInfo | null>((resolve) => {
    mp4file.onError = () => resolve(null);
    mp4file.onReady = (i) => {
      readyFired = true;
      resolve(i);
    };

    void (async () => {
      try {
        const headBytes = Math.min(256 * 1024, file.size);
        const head = await file.slice(0, headBytes).arrayBuffer();
        mp4file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(head, 0));

        let pos = 0;
        while (!readyFired && pos < file.size) {
          const hdr = await file.slice(pos, pos + 16).arrayBuffer();
          if (hdr.byteLength < 8) break;
          const dv = new DataView(hdr);
          let size = dv.getUint32(0);
          const type = String.fromCharCode(...new Uint8Array(hdr, 4, 4));
          if (size === 1) {
            if (hdr.byteLength < 16) break;
            size = Number(dv.getBigUint64(8));
          } else if (size === 0) {
            size = file.size - pos;
          }
          if (size < 8) break;
          if (type === "moov" && pos + size > headBytes) {
            const moov = await file.slice(pos, pos + size).arrayBuffer();
            mp4file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(moov, pos));
          }
          pos += size;
        }
        if (!readyFired) resolve(null);
      } catch {
        resolve(null);
      }
    })();
  });

  if (!info) return null;
  const track = info.videoTracks[0];
  if (!track?.video) return null;

  // mp4box 给的是编码尺寸；<video> 的 videoWidth/Height 是应用旋转矩阵后的显示尺寸。
  // 与旧行为保持同一口径：矩阵对角线为 0（90/270 度旋转）时交换宽高，180 度/翻转不交换。
  let width = track.video.width;
  let height = track.video.height;
  if (track.matrix && track.matrix.length >= 6) {
    const a = track.matrix[0] / 65536;
    const d = track.matrix[4] / 65536;
    if (Math.abs(a) < 0.01 && Math.abs(d) < 0.01) {
      [width, height] = [height, width];
    }
  }
  if (!width || !height) return null;

  return {
    duration:
      info.duration > 0 && info.timescale > 0
        ? info.duration / info.timescale
        : 0,
    width,
    height,
  };
}

/**
 * 用 <video> 元素读取视频元信息（WebM/MKV/AVI 以及 mp4box 解析失败时）。
 * 时长无法解析时（如部分 webm）返回 0，由调用方按「未知」处理。
 */
function readVideoMetaByTag(file: File): Promise<VideoMeta> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;

    const cleanup = () => URL.revokeObjectURL(url);

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      cleanup();
      resolve({
        duration,
        width: video.videoWidth,
        height: video.videoHeight,
      });
    };
    video.onerror = () => {
      cleanup();
      reject(
        new AppError(
          "UNSUPPORTED_FORMAT",
          "无法读取该视频文件",
          "请确认文件未损坏，且为 MP4 / WebM / MOV / MKV 等常见格式"
        )
      );
    };

    video.src = url;
  });
}

/**
 * 读取视频元信息（时长 / 宽高）。
 * MP4/MOV 走 mp4box（不依赖浏览器能否播放该编码，如手机拍的 H.265）；
 * 其余容器或解析失败回退 <video>。
 */
export async function readVideoMeta(file: File): Promise<VideoMeta> {
  const dot = file.name.lastIndexOf(".");
  const ext = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : "";
  if (MP4_EXTS.has(ext)) {
    const meta = await readMp4Meta(file);
    if (meta) return meta;
  }
  return readVideoMetaByTag(file);
}
