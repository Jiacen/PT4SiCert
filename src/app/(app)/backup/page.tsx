"use client";

import { useEffect, useState } from "react";
import { Archive, Download, FileSpreadsheet, FileText, Image as ImageIcon, ShieldAlert } from "lucide-react";

export default function BackupPage() {
  const [downloading, setDownloading] = useState(false);
  const [allowed, setAllowed] = useState<boolean | null>(null);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => setAllowed(Boolean(d?.user?.is_super_admin)))
      .catch(() => setAllowed(false));
  }, []);

  if (allowed === false) {
    return (
      <div className="max-w-xl rounded-lg border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800 flex items-start gap-3">
        <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
        <div>
          <div className="font-semibold">无权访问此页面</div>
          <p className="text-xs text-rose-700 mt-1">「全库备份」仅限超级管理员操作。</p>
        </div>
      </div>
    );
  }

  async function handleDownload() {
    setDownloading(true);
    try {
      const res = await fetch("/api/backup/export");
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        alert(d.error || "导出全库备份失败");
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get("content-disposition") || "";
      const m = cd.match(/filename\*=UTF-8''(.+)$/i);
      const fname = m ? decodeURIComponent(m[1]) : "SiCert_FullBackup.zip";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">全库数据 ZIP 一键备份</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          将当前全库题目明细、标准字典快照、Markdown 可读文档与全部私有原始图片打包为一个 ZIP 文件下载存档
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="border border-slate-200 rounded p-3.5 space-y-1">
            <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
            <div className="font-semibold text-slate-900">questions.xlsx</div>
            <div className="text-slate-500">含全量题目、选项、答案、解析、状态、质量及图片文件名映射</div>
          </div>
          <div className="border border-slate-200 rounded p-3.5 space-y-1">
            <FileText className="w-5 h-5 text-sky-600" />
            <div className="font-semibold text-slate-900">questions.md</div>
            <div className="text-slate-500">结构化 Markdown 文档，脱离平台亦可用 Obsidian / 编辑器直接查阅</div>
          </div>
          <div className="border border-slate-200 rounded p-3.5 space-y-1">
            <ImageIcon className="w-5 h-5 text-[#007a7c]" />
            <div className="font-semibold text-slate-900">media/ 图片目录</div>
            <div className="text-slate-500">包含全库引用的所有私有原始图片文件（零临时失效链接）</div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-3 border-t border-slate-100">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Archive className="w-4 h-4 text-slate-400" />
            仅限超级管理员下载全库备份。
          </div>
          <button
            onClick={handleDownload}
            disabled={downloading}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-sm font-medium disabled:opacity-60 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            {downloading ? "正在打包全库备份..." : "一键下载全库 ZIP 备份"}
          </button>
        </div>
      </div>
    </div>
  );
}
