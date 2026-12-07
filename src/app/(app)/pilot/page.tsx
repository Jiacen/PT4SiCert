"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PlayCircle, CheckCircle2, FileBarChart } from "lucide-react";

interface PilotRunRow {
  id: number;
  paper_id: number;
  paper_code: string;
  paper_title: string;
  tester_name: string;
  status: string;
  total_seconds: number | null;
  correct_count: number;
  total_count: number;
  flagged_count: number;
  obtained_score: number;
  max_score: number;
  pass_score: number;
  is_passed: boolean | null;
  answered_count: number;
  is_mine: boolean;
  created_at: string;
}

export default function PilotListPage() {
  const [runs, setRuns] = useState<PilotRunRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/pilot")
      .then((r) => r.json())
      .then((d) => setRuns(d.runs || []))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">考前试做验卷任务</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          管理员在试卷详情页指派试做后，被指派讲师在此进入一屏一题沉浸式模拟考试并产出试卷健康报告
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
            <tr>
              <th className="px-4 py-2.5">试卷编号 / 标题</th>
              <th className="px-3 py-2.5 w-28">试做讲师</th>
              <th className="px-3 py-2.5 text-center w-24">作答进度</th>
              <th className="px-3 py-2.5 text-center w-28">成绩 / 标疑</th>
              <th className="px-3 py-2.5 w-24">状态</th>
              <th className="px-4 py-2.5 text-right w-36">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                  加载中...
                </td>
              </tr>
            ) : runs.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                  暂无被指派的试做任务。管理员可在「试卷与导出 → 试卷详情」中指派内部讲师试做。
                </td>
              </tr>
            ) : (
              runs.map((r) => {
                const pct =
                  r.total_count > 0 ? Math.round((r.correct_count / r.total_count) * 100) : 0;
                return (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <span className="font-mono font-semibold text-[#007a7c] mr-2">
                        {r.paper_code}
                      </span>
                      <span className="font-medium text-slate-900">{r.paper_title}</span>
                    </td>
                    <td className="px-3 py-3 text-slate-700">{r.tester_name}</td>
                    <td className="px-3 py-3 text-center font-mono tabular-nums">
                      {r.answered_count} / {r.total_count}
                    </td>
                    <td className="px-3 py-3 text-center font-mono tabular-nums">
                      {r.status === "completed" ? (
                        <span className="inline-flex items-center gap-1.5">
                          <b className={r.is_passed === false ? "text-rose-600" : "text-emerald-700"}>
                            {r.obtained_score}/{r.max_score}分
                          </b>
                          {r.is_passed !== null && (
                            <span
                              className={`text-[10px] px-1 py-0.5 rounded border ${
                                r.is_passed
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : "bg-rose-50 text-rose-700 border-rose-200"
                              }`}
                            >
                              {r.is_passed ? "及格" : "未及格"}
                            </span>
                          )}
                          <span className="text-slate-500">· 标疑 {r.flagged_count}</span>
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {r.status === "completed" ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                          <CheckCircle2 className="w-3 h-3" /> 已完成
                        </span>
                      ) : r.status === "in_progress" ? (
                        <span className="text-sky-700 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded">
                          作答中
                        </span>
                      ) : (
                        <span className="text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                          待开始
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/pilot/${r.id}`}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white font-medium"
                      >
                        {r.status === "completed" ? (
                          <>
                            <FileBarChart className="w-3.5 h-3.5" /> 健康报告
                          </>
                        ) : (
                          <>
                            <PlayCircle className="w-3.5 h-3.5" /> {r.is_mine ? "开始试做" : "查看"}
                          </>
                        )}
                      </Link>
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
