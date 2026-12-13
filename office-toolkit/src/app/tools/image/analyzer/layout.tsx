import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "图片分析器",
  description:
    "免费在线图片像素分析：查看 RGB 与亮度直方图，框选或圈选区域统计 RGB / HSV / Lab / YCbCr 平均值，画一条线查看沿线像素值变化。全部在浏览器本地计算，图片不上传。",
  keywords: [
    "图片直方图",
    "直方图分析",
    "像素分析",
    "区域平均色",
    "线剖面",
    "Lab",
    "HSV",
    "YCbCr",
  ],
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
