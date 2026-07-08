import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '创作工坊',
  description: 'AI 图片 · 视频一站式创作工坊',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
