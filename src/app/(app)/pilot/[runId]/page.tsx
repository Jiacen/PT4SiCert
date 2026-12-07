"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Flag,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  XCircle,
  Clock,
  Send,
} from "lucide-react";

interface PilotItem {
  seq_no: number;
  question_id: number;
  short_code: string;
  subject_name: string;
  topic_name: string;
  question_type: "single" | "multiple" | "blank";
  difficulty: "easy" | "medium" | "hard";
  stem: string;
  stem_media_ids: number[];
  options: Array<{ option_label: string; option_text: string; media_id: number | null }>;
  submitted_answer: string;
  is_correct: boolean | null;
  earned_score: number | null;
  max_score: number;
  score_ratio: number | null;
  correct_answer: string | null;
  analysis: string | null;
  elapsed_seconds: number | null;
  is_flagged: boolean;
  flag_comment: string;
}

interface PilotRunDetail {
  run: {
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
    score_single: number;
    score_multiple: number;
    score_blank: number;
    is_tester: boolean;
  };
  items: PilotItem[];
}

export default function PilotRunnerPage() {
  const params = useParams<{ runId: string }>();
  const runId = Number(params.runId);

  const [data, setData] = useState<PilotRunDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [idx, setIdx] = useState(0);
  const [saving, setSaving] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const qStartRef = useRef<number>(Date.now());
  const examStartRef = useRef<number>(Date.now());

  const loadRun = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/pilot/${runId}`);
      const d = await res.json();
      if (res.ok) setData(d);
    } finally {
      setLoading(false);
    }
  }, [runId]);

  useEffect(() => {
    if (runId > 0) loadRun();
  }, [runId, loadRun]);

  if (loading) return <div className="p-10 text-center text-slate-400">正在加载试做试卷...</div>;
  if (!data) return <div className="p-10 text-center text-red-600">试做任务不存在或无权访问</div>;

  const { run, items } = data;

  // Completed => Health Report View
  if (run.status === "completed") {
    const scorePct =
      run.max_score > 0
        ? Math.round((run.obtained_score / run.max_score) * 100)
        : run.total_count > 0
        ? Math.round((run.correct_count / run.total_count) * 100)
        : 0;
    const flagged = items.filter((i) => i.is_flagged);
    const partialCount = items.filter(
      (i) => i.score_ratio !== null && i.score_ratio > 0 && i.score_ratio < 1
    ).length;
    const singleItems = items.filter((i) => i.question_type === "single");
    const multipleItems = items.filter((i) => i.question_type === "multiple");
    const blankItems = items.filter((i) => i.question_type === "blank");
    const sumEarned = (list: PilotItem[]) =>
      Math.round(list.reduce((s, it) => s + (it.earned_score ?? 0), 0) * 100) / 100;
    const sumMax = (list: PilotItem[]) =>
      Math.round(list.reduce((s, it) => s + (it.max_score ?? 0), 0) * 100) / 100;

    return (
      <div className="space-y-5 max-w-5xl mx-auto">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <Link href={`/papers/${run.paper_id}`} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-[#007a7c] mb-1">
              <ArrowLeft className="w-3.5 h-3.5" /> 返回试卷详情
            </Link>
            <h1 className="text-xl font-semibold text-slate-900">
              试卷健康报告 · {run.paper_code}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {run.paper_title} · 试做人：{run.tester_name} · 评分规则：单选 {run.score_single} 分 / 多选 {run.score_multiple} 分（少选得 {Math.round((run.score_multiple / 2) * 100) / 100} 分，错/多选 0 分）· 及格线 {run.pass_score} 分
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500 flex items-center justify-between">
              <span>专家试做实得总分</span>
              {run.is_passed !== null && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                    run.is_passed
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-rose-50 text-rose-700 border-rose-200"
                  }`}
                >
                  {run.is_passed ? "及格" : "未及格"}
                </span>
              )}
            </div>
            <div
              className={`text-2xl font-bold mt-1 tabular-nums ${
                run.is_passed === false ? "text-rose-600" : "text-emerald-700"
              }`}
            >
              {run.obtained_score} <span className="text-sm font-normal text-slate-400">/ {run.max_score} 分</span>
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              全对 {run.correct_count} 题{partialCount > 0 ? ` · 少选半对 ${partialCount} 题` : ""} / 共 {run.total_count} 题（{scorePct}%）
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500">分题型得分拆解</div>
            <div className="mt-1.5 space-y-0.5 text-xs text-slate-700 tabular-nums">
              {singleItems.length > 0 && (
                <div>单选：<b>{sumEarned(singleItems)}</b> / {sumMax(singleItems)} 分</div>
              )}
              {multipleItems.length > 0 && (
                <div>多选：<b>{sumEarned(multipleItems)}</b> / {sumMax(multipleItems)} 分</div>
              )}
              {blankItems.length > 0 && (
                <div>填空：<b>{sumEarned(blankItems)}</b> / {sumMax(blankItems)} 分</div>
              )}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500">实际总作答用时</div>
            <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
              {Math.max(1, Math.round((run.total_seconds || 0) / 60))} 分钟
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              平均每题 {run.total_count > 0 ? Math.round((run.total_seconds || 0) / run.total_count) : 0} 秒
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500">标疑题数量</div>
            <div className={`text-2xl font-bold mt-1 tabular-nums ${flagged.length > 0 ? "text-rose-600" : "text-emerald-700"}`}>
              {flagged.length}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {flagged.length === 0 ? "无标疑，可锁定导出" : "已标疑题不计入老师后台错题扣分"}
            </div>
          </div>
        </div>

        {flagged.length > 0 && (
          <div className="bg-white border border-rose-200 rounded-lg p-4 space-y-2">
            <div className="text-sm font-semibold text-rose-800 flex items-center gap-1.5">
              <Flag className="w-4 h-4" /> 标疑题清单（{flagged.length} 题）
            </div>
            <div className="divide-y divide-rose-100 text-xs">
              {flagged.map((f) => (
                <div key={f.question_id} className="py-2 flex items-start justify-between gap-4">
                  <div>
                    <span className="font-mono font-bold mr-2">第 {f.seq_no} 题 ({f.short_code})</span>
                    <span className="text-slate-800">{f.stem}</span>
                    <div className="text-rose-700 mt-1 font-medium">
                      疑点说明：{f.flag_comment || "已标疑"}
                    </div>
                  </div>
                  <Link
                    href={`/questions/${f.question_id}`}
                    target="_blank"
                    className="shrink-0 text-[#007a7c] hover:underline"
                  >
                    查看原题
                  </Link>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 逐题作答复盘 */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-sm font-semibold text-slate-900">
            逐题作答明细
          </div>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
              <tr>
                <th className="px-3 py-2 w-14">题号</th>
                <th className="px-3 py-2 w-32">短编号</th>
                <th className="px-3 py-2">题干摘要</th>
                <th className="px-3 py-2 w-24">作答 / 正解</th>
                <th className="px-3 py-2 w-28 text-center">得分 / 结果</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((it) => {
                const isPartial =
                  it.score_ratio !== null && it.score_ratio > 0 && it.score_ratio < 1;
                return (
                  <tr key={it.question_id} className={it.is_flagged ? "bg-rose-50/40" : ""}>
                    <td className="px-3 py-2 font-mono">{it.seq_no}</td>
                    <td className="px-3 py-2 font-mono text-[#007a7c]">{it.short_code}</td>
                    <td className="px-3 py-2 text-slate-800 line-clamp-1">{it.stem}</td>
                    <td className="px-3 py-2 font-mono">
                      <span
                        className={
                          it.is_correct
                            ? "text-emerald-700"
                            : isPartial
                            ? "text-amber-700 font-semibold"
                            : "text-rose-600 font-bold"
                        }
                      >
                        {it.submitted_answer || "空"}
                      </span>{" "}
                      / <span className="text-slate-600">{it.correct_answer}</span>
                    </td>
                    <td className="px-3 py-2 text-center font-mono tabular-nums">
                      {it.is_correct ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" /> +{it.earned_score ?? it.max_score}
                        </span>
                      ) : isPartial ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[11px]">
                          +{it.earned_score} 少选
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-600">
                          <XCircle className="w-3.5 h-3.5" /> 0/{it.max_score}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Active one-screen-per-question simulation
  const cur = items[idx];

  function updateLocal(patch: Partial<PilotItem>) {
    setData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)),
      };
    });
  }

  function toggleChoice(lbl: string) {
    if (!cur || !run.is_tester) return;
    if (cur.question_type === "single") {
      updateLocal({ submitted_answer: lbl });
    } else {
      const set = new Set(cur.submitted_answer.split("").filter(Boolean));
      if (set.has(lbl)) set.delete(lbl);
      else set.add(lbl);
      updateLocal({ submitted_answer: Array.from(set).sort().join("") });
    }
  }

  async function saveCurrent(itemToSave: PilotItem) {
    if (!run.is_tester) return;
    const sec = Math.max(1, Math.round((Date.now() - qStartRef.current) / 1000));
    qStartRef.current = Date.now();
    setSaving(true);
    try {
      const res = await fetch(`/api/pilot/${runId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_answer",
          question_id: itemToSave.question_id,
          submitted_answer: itemToSave.submitted_answer,
          elapsed_seconds: sec,
          is_flagged: itemToSave.is_flagged,
          flag_comment: itemToSave.flag_comment,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error((d as { error?: string }).error || "保存作答失败");
      }
    } finally {
      setSaving(false);
    }
  }

  async function goTo(nextIdx: number) {
    try {
      if (cur) await saveCurrent(cur);
      setIdx(nextIdx);
      qStartRef.current = Date.now();
    } catch (e) {
      alert(e instanceof Error ? e.message : "保存作答失败，请检查输入后重试");
    }
  }

  async function handleFinish() {
    if (!confirm("确定交卷并生成试卷健康报告吗？")) return;
    setFinishing(true);
    try {
      if (cur) await saveCurrent(cur);
      const totalSec = Math.max(1, Math.round((Date.now() - examStartRef.current) / 1000));
      const res = await fetch(`/api/pilot/${runId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "complete", total_seconds: totalSec }),
      });
      if (!res.ok) {
        const d = await res.json();
        alert(d.error || "交卷失败");
        return;
      }
      await loadRun();
    } catch (e) {
      alert(e instanceof Error ? e.message : "保存作答失败，已取消交卷");
    } finally {
      setFinishing(false);
    }
  }

  const answeredCount = items.filter((i) => i.submitted_answer.trim().length > 0).length;

  return (
    <div className="max-w-4xl mx-auto space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-3 flex items-center justify-between flex-wrap gap-3">
        <div>
          <div className="text-sm font-semibold text-slate-900">
            考前试做验卷：{run.paper_code} — {run.paper_title}
          </div>
          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
            当前第 <b>{idx + 1}</b> / {items.length} 题 · 已作答 {answeredCount} 题 · 满分 {run.max_score} 分（及格 {run.pass_score} 分）
            {saving && <span className="ml-2 text-teal-600">保存中...</span>}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs text-slate-500">
            <Clock className="w-3.5 h-3.5" /> 盲做模拟中
          </span>
          {run.is_tester && (
            <button
              onClick={handleFinish}
              disabled={finishing}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" /> {finishing ? "交卷中..." : "交卷并产出健康报告"}
            </button>
          )}
        </div>
      </div>

      {/* 一屏一题作答卡 */}
      {cur && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <span className="font-mono font-bold text-[#007a7c] text-sm">第 {cur.seq_no} 题</span>
              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                {cur.question_type === "single"
                  ? `单选题 · ${cur.max_score} 分`
                  : cur.question_type === "multiple"
                  ? `多选题 · ${cur.max_score} 分（少选得 ${Math.round((cur.max_score / 2) * 100) / 100} 分）`
                  : `填空题 · ${cur.max_score} 分`}
              </span>
              <span>{cur.subject_name}</span>
            </div>

            <button
              type="button"
              disabled={!run.is_tester}
              onClick={() => updateLocal({ is_flagged: !cur.is_flagged })}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs cursor-pointer ${
                cur.is_flagged
                  ? "border-rose-400 bg-rose-50 text-rose-700 font-medium"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              <Flag className="w-3.5 h-3.5" /> {cur.is_flagged ? "已标疑" : "标记本题有疑点"}
            </button>
          </div>

          <div className="text-base font-medium text-slate-900 whitespace-pre-wrap leading-relaxed">
            {cur.stem}
          </div>

          {cur.stem_media_ids.length > 0 && (
            <div className="flex flex-wrap gap-3">
              {cur.stem_media_ids.map((mid) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={mid}
                  src={`/api/media/${mid}`}
                  alt="题干图"
                  className="max-h-60 rounded border border-slate-200 object-contain"
                />
              ))}
            </div>
          )}

          {cur.question_type !== "blank" ? (
            <div className="space-y-2.5">
              {cur.options.map((o) => {
                const picked = cur.submitted_answer.includes(o.option_label);
                return (
                  <button
                    key={o.option_label}
                    type="button"
                    onClick={() => toggleChoice(o.option_label)}
                    className={`w-full text-left border rounded-lg px-4 py-3 flex items-start gap-3 cursor-pointer ${
                      picked
                        ? "border-[#007a7c] bg-teal-50/70 ring-1 ring-[#007a7c]"
                        : "border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    <span
                      className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
                        picked ? "bg-[#007a7c] text-white" : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {o.option_label}
                    </span>
                    <div className="flex-1 space-y-2">
                      {o.option_text && <div className="text-sm text-slate-900">{o.option_text}</div>}
                      {o.media_id && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={`/api/media/${o.media_id}`}
                          alt={o.option_label}
                          className="max-h-36 rounded border border-slate-200 bg-white"
                        />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <input
              type="text"
              disabled={!run.is_tester}
              value={cur.submitted_answer}
              onChange={(e) => updateLocal({ submitted_answer: e.target.value })}
              placeholder="请输入填空作答（多空用 | 分隔）..."
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
            />
          )}

          {cur.is_flagged && (
            <div className="rounded border border-rose-200 bg-rose-50/60 p-3">
              <label className="block text-xs font-medium text-rose-800 mb-1">
                标疑说明（将汇总进试卷健康报告）：
              </label>
              <input
                type="text"
                disabled={!run.is_tester}
                value={cur.flag_comment}
                onChange={(e) => updateLocal({ flag_comment: e.target.value })}
                placeholder="例如：题干措辞有歧义 / 配图模糊 / 选项 C 似乎也正确"
                className="w-full rounded border border-rose-300 bg-white px-3 py-1.5 text-xs"
              />
            </div>
          )}

          <div className="flex items-center justify-between pt-3 border-t border-slate-100">
            <button
              type="button"
              disabled={idx === 0}
              onClick={() => goTo(idx - 1)}
              className="inline-flex items-center gap-1 px-4 py-2 rounded border border-slate-300 text-xs disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" /> 上一题
            </button>
            {idx + 1 < items.length ? (
              <button
                type="button"
                onClick={() => goTo(idx + 1)}
                className="inline-flex items-center gap-1 px-5 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-xs font-medium cursor-pointer"
              >
                保存并下一题 <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              run.is_tester && (
                <button
                  type="button"
                  onClick={handleFinish}
                  disabled={finishing}
                  className="inline-flex items-center gap-1 px-5 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" /> 交卷并产出健康报告
                </button>
              )
            )}
          </div>
        </div>
      )}

      {/* 题号快速跳转卡 */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5">
        <div className="text-[11px] text-slate-500 mb-2">题号导航（绿=已答，红框=已标疑）</div>
        <div className="flex flex-wrap gap-1.5">
          {items.map((it, i) => (
            <button
              key={it.question_id}
              type="button"
              onClick={() => goTo(i)}
              className={`w-8 h-7 rounded text-xs font-mono cursor-pointer border ${
                i === idx
                  ? "bg-slate-900 text-white border-slate-900"
                  : it.submitted_answer.trim()
                  ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                  : "bg-slate-50 text-slate-600 border-slate-200"
              } ${it.is_flagged ? "ring-2 ring-rose-400" : ""}`}
            >
              {it.seq_no}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
