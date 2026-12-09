"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Archive, ArchiveRestore, Download, Eye, Plus, Trash2 } from "lucide-react";
import { hasPermission } from "@/lib/permissions";

interface PaperRow {
  id: number;
  paper_code: string;
  title: string;
  blueprint_code: string | null;
  export_as_indefinite: boolean;
  status: string;
  creator_name: string;
  question_count: number;
  pilot_total: number;
  pilot_done: number;
  exported_at: string | null;
  created_at: string;
}

const STATUS_META: Record<string, { label: string; cls: string }> = {
  draft: { label: "草稿", cls: "bg-slate-100 text-slate-700 border-slate-200" },
  piloting: { label: "试做中", cls: "bg-sky-50 text-sky-800 border-sky-200" },
  locked: { label: "已锁定", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  exported: { label: "已导出", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  archived: { label: "已归档", cls: "bg-slate-200 text-slate-500 border-slate-300" },
};

export default function PapersPage() {
  const [papers, setPapers] = useState<PaperRow[]>([]);
  const [canExport, setCanExport] = useState(false);
  const [canManage, setCanManage] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function loadPapers() {
    setLoading(true);
    try {
      const [res, meRes] = await Promise.all([fetch("/api/papers"), fetch("/api/auth/me")]);
      const [data, me] = await Promise.all([res.json(), meRes.json()]);
      setPapers(data.papers || []);
      setCanExport(hasPermission(me.user, "paper:export"));
      setCanManage(hasPermission(me.user, "paper:manage"));
      setIsSuperAdmin(Boolean(me.user?.is_super_admin));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPapers();
  }, []);

  const activePapers = useMemo(() => papers.filter((p) => p.status !== "archived"), [papers]);
  const archivedPapers = useMemo(() => papers.filter((p) => p.status === "archived"), [papers]);
  const visiblePapers = tab === "active" ? activePapers : archivedPapers;

  async function handleArchive(p: PaperRow, archive: boolean) {
    setFeedback(null);
    const res = await fetch(`/api/papers/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: archive ? "archived" : "restore" }),
    });
    if (!res.ok) {
      const d = await res.json();
      setFeedback({ type: "err", text: d.error || "操作失败" });
      return;
    }
    setFeedback({
      type: "ok",
      text: archive ? `已将「${p.title}」移入归档` : `已将「${p.title}」从归档恢复`,
    });
    await loadPapers();
  }

  async function handleDelete(p: PaperRow) {
    const tip =
      p.status === "draft"
        ? `确定永久删除草稿试卷「${p.title}」吗？相关题目曝光次数将自动回退。`
        : `确定永久删除试卷「${p.title}」吗？删除后不可恢复，试做记录也会一并清除并回退曝光次数。如仅想收起留档请点「归档」。`;
    if (!confirm(tip)) return;
    setFeedback(null);
    const res = await fetch(`/api/papers/${p.id}`, { method: "DELETE" });
    if (!res.ok) {
      const d = await res.json();
      setFeedback({ type: "err", text: d.error || "删除失败" });
      return;
    }
    setFeedback({ type: "ok", text: `已删除试卷「${p.title}」` });
    await loadPapers();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            {canExport ? "试卷管理与考试星导出" : "试卷管理"}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {canExport
              ? "查看历史组卷、单题换题、指派内部试做验卷、归档历史卷，并一键导出考试星零报错 .docx"
              : "查看历史组卷、单题换题与指派内部试做验卷（导出、归档与删除仅限超级管理员）"}
          </p>
        </div>
        {canManage && (
          <Link
            href="/blueprints"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-sm font-medium"
          >
            <Plus className="w-4 h-4" /> 前往组卷模板组新卷
          </Link>
        )}
      </div>

      {/* 活跃 / 已归档切换标签 */}
      <div className="flex items-center gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab("active")}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
            tab === "active"
              ? "border-[#007a7c] text-[#007a7c]"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          活跃试卷（{activePapers.length}）
        </button>
        <button
          type="button"
          onClick={() => setTab("archived")}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
            tab === "archived"
              ? "border-[#007a7c] text-[#007a7c]"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          已归档试卷（{archivedPapers.length}）
        </button>
      </div>

      {feedback && (
        <div
          className={`rounded border px-4 py-2 text-sm ${
            feedback.type === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800"
              : "border-red-300 bg-red-50 text-red-700"
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-600">
            <tr>
              <th className="px-4 py-2.5 w-36">试卷编号</th>
              <th className="px-4 py-2.5">试卷标题 / 蓝图</th>
              <th className="px-3 py-2.5 text-center w-20">题数</th>
              <th className="px-3 py-2.5 text-center w-24">试做进度</th>
              <th className="px-3 py-2.5 w-24">状态</th>
              <th className="px-3 py-2.5 w-36">创建时间</th>
              <th className="px-4 py-2.5 text-right w-64">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                  加载中...
                </td>
              </tr>
            ) : visiblePapers.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                  {tab === "active"
                    ? "暂无活跃试卷，请前往「组卷模板」一键智能组卷。"
                    : "暂无已归档试卷。老试卷可点「归档」收存至此。"}
                </td>
              </tr>
            ) : (
              visiblePapers.map((p) => {
                const pilotAllDone =
                  p.status === "piloting" && p.pilot_total > 0 && p.pilot_done >= p.pilot_total;
                const st = pilotAllDone
                  ? { label: "试做完成", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" }
                  : STATUS_META[p.status] || STATUS_META.draft;
                return (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono font-semibold text-[#007a7c]">
                      <Link href={`/papers/${p.id}`} className="hover:underline">
                        {p.paper_code}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <Link href={`/papers/${p.id}`} className="font-medium text-slate-900 hover:text-[#007a7c]">
                        {p.title}
                      </Link>
                      <div className="text-[11px] text-slate-400 mt-0.5 space-x-2">
                        {p.blueprint_code && <span>模板：{p.blueprint_code}</span>}
                        <span>出卷人：{p.creator_name}</span>
                        {p.export_as_indefinite && (
                          <span className="text-purple-700 font-medium">不定项混排</span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-center font-mono tabular-nums font-semibold">
                      {p.question_count}
                    </td>
                    <td className="px-3 py-3 text-center font-mono tabular-nums text-slate-600">
                      {p.pilot_total > 0 ? `${p.pilot_done}/${p.pilot_total}` : "未指派"}
                    </td>
                    <td className="px-3 py-3">
                      <span className={`px-2 py-0.5 rounded border ${st.cls}`}>{st.label}</span>
                    </td>
                    <td className="px-3 py-3 text-slate-500 tabular-nums">
                      {new Date(p.created_at).toLocaleString("zh-CN")}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2.5 flex-wrap justify-end">
                        <Link
                          href={`/papers/${p.id}`}
                          className="inline-flex items-center gap-1 text-[#007a7c] hover:underline"
                        >
                          <Eye className="w-3.5 h-3.5" /> 详情
                        </Link>
                        {canExport && (
                          <a
                            href={`/api/papers/${p.id}/export-ksx`}
                            className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-medium"
                          >
                            <Download className="w-3.5 h-3.5" /> 导出考试星
                          </a>
                        )}
                        {isSuperAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleArchive(p, p.status !== "archived")}
                              className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              {p.status === "archived" ? (
                                <>
                                  <ArchiveRestore className="w-3.5 h-3.5" /> 恢复
                                </>
                              ) : (
                                <>
                                  <Archive className="w-3.5 h-3.5" /> 归档
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(p)}
                              className="inline-flex items-center gap-1 text-red-600 hover:text-red-800 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> 删除
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
