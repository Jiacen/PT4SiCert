import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SiCert — 西门子认证题库管理系统",
  description: "西门子认证题库管理、双引擎查重、众评审阅、智能组卷与考试星导出平台",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen bg-[#f4f6f8] text-slate-900">{children}</body>
    </html>
  );
}
