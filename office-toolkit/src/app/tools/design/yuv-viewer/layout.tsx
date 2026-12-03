import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "YUV 图查看",
  description:
    "在线查看裸 YUV 数据：支持 I420 / YV12 / NV12 / NV21 / I422 / NV16 / I444 / YUYV / UYVY / Y8 等格式，可选 BT.601 / BT.709 / BT.2020 与 full / limited 范围，支持行跨度与批量导出 PNG。全部在浏览器本地完成，数据不上传。",
  keywords: [
    "YUV 查看",
    "YUV 转 PNG",
    "NV12",
    "I420",
    "YUYV",
    "BT.709",
    "ISP 调试",
  ],
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
