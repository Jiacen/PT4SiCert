"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Archive,
  ArchiveRestore,
  Download,
  Lock,
  RefreshCw,
  Trash2,
  UserPlus,
  Flag,
  CheckCircle2,
  X,
} from "lucide-react";
import { hasPermission } from "@/lib/permissions";

interface PaperItem {
  item_id: number;
  seq_no: number;
  question_id: number;
  short_code: string;
  subject_name: string;
  topic_name: string;
  question_type: "single" | "multiple" | "blank";
  difficulty: "easy" | "medium" | "hard";
  stem: string;
  stem_media_ids: number[];
  correct_answer: string;
  analysis: string;
  options: Array<{ option_label: string; option_text: string; media_id: number | null }>;
}

interface PilotRun {
  id: number;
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
  completed_at: string | null;
}

interface PaperDetailResponse {
  paper: {
    id: number;
    paper_code: string;
    title: string;
    export_as_indefinite: boolean;
    status: string;
    creator_name: string;
    blueprint_snapshot: {
      warnings?: string[];
      kaas_easy_mode?: boolean;
      kaas_easy_summary?: {
        target_legacy: number;
        target_new: number;
        actual_legacy: number;
        actual_new: number;
        exposure_threshold: number;
      } | null;
    };
  };
  items: PaperItem[];
  pilot_runs: PilotRun[];
  flagged_items: Array<{
    run_id: number;
    tester_name: string;
    question_id: number;
    short_code: string;
    flag_comment: string;
    is_correct: boolean | null;
  }>;
}

interface SwapCandidate {
  id: number;
  short_code: string;
  topic_name: string;
  difficulty: string;
  quality_summary: string;
  exposure_count: number;
  stem: string;
  similar_conflict?: { seq_no: number; short_code: string; reason: string } | null;
}

const TYPE_LBL: Record<string, string> = { single: "单选", multiple: "多选", blank: "填空" };
const DIFF_LBL: Record<string, string> = { easy: "简单", medium: "普通", hard: "困难" };
const STATUS_LBL: Record<string, string> = {
  draft: "草稿",
  piloting: "试做中",
  locked: "已锁定",
  exported: "已导出",
  archived: "已归档",
};

export default function PaperDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const paperId = Number(params.id);

  const [data, setData] = useState<PaperDetailResponse | null>(null);
  const [users, setUsers] = useState<Array<{ id: number; display_name: string; username?: string }>>([]);
  const [canExport, setCanExport] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [testerId, setTesterId] = useState<number>(0);
  const [assigningPilot, setAssigningPilot] = useState(false);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Swap modal
  const [swapItem, setSwapItem] = useState<PaperItem | null>(null);
  const [swapCands, setSwapCands] = useState<SwapCandidate[]>([]);
  const [swapLoading, setSwapLoading] = useState(false);
  const swapReqSeqRef = useRef(0);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, dRes, meRes] = await Promise.all([
        fetch(`/api/papers/${paperId}`),
        fetch("/api/dictionaries"),
        fetch("/api/auth/me"),
      ]);
      const [pData, dData, meData] = await Promise.all([pRes.json(), dRes.json(), meRes.json()]);
      if (pRes.ok) setData(pData);
      setUsers(dData.users || []);
      setCanExport(hasPermission(meData.user, "paper:export"));
      setIsSuperAdmin(Boolean(meData.user?.is_super_admin));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paperId]);

  useEffect(() => {
    if (paperId > 0) loadDetail();
  }, [paperId, loadDetail]);

  async function toggleIndefinite() {
    if (!data) return;
    await fetch(`/api/papers/${paperId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ export_as_indefinite: !data.paper.export_as_indefinite }),
    });
    await loadDetail();
  }

  async function lockPaper() {
    if (!confirm("锁定试卷后将禁止再单题换题，确定锁定吗？")) return;
    await fetch(`/api/papers/${paperId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "locked" }),
    });
    setFeedback({ type: "ok", text: "试卷已锁定" });
    await loadDetail();
  }

  async function toggleArchivePaper() {
    if (!data) return;
    const isArchived = data.paper.status === "archived";
    await fetch(`/api/papers/${paperId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: isArchived ? "restore" : "archived" }),
    });
    setFeedback({ type: "ok", text: isArchived ? "已从归档恢复该试卷" : "已将该试卷移入归档" });
    await loadDetail();
  }

  async function deletePaper() {
    if (!data) return;
    if (
      !confirm(
        `确定永久删除试卷「${data.paper.title}」吗？删除后不可恢复并回退题目曝光次数。如仅想收存请点「归档」。`
      )
    ) {
      return;
    }
    const res = await fetch(`/api/papers/${paperId}`, { method: "DELETE" });
    if (!res.ok) {
      const b = await res.json();
      setFeedback({ type: "err", text: b.error || "删除失败" });
      return;
    }
    router.push("/papers");
  }

  async function assignPilot() {
    if (!testerId || assigningPilot) return;
    const chosenUser = users.find((u) => u.id === testerId);
    setFeedback(null);
    setAssigningPilot(true);
    try {
      const res = await fetch("/api/pilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paper_id: paperId, tester_id: testerId }),
      });
      const body = await res.json();
      if (!res.ok) {
        setFeedback({ type: "err", text: body.error || "指派试做失败" });
        return;
      }
      setTesterId(0);
      setFeedback({
        type: "ok",
        text: `已指派给「${chosenUser?.display_name || "所选老师"}」，对方可在「考前试做」开始作答`,
      });
      await loadDetail();
    } finally {
      setAssigningPilot(false);
    }
  }

  async function openSwap(item: PaperItem) {
    const seq = ++swapReqSeqRef.current;
    setSwapItem(item);
    setSwapCands([]);
    setSwapLoading(true);
    try {
      const res = await fetch(`/api/papers/${paperId}/swap?item_id=${item.item_id}`);
      const body = await res.json();
      if (seq !== swapReqSeqRef.current) return;
      setSwapCands(body.candidates || []);
    } finally {
      if (seq === swapReqSeqRef.current) {
        setSwapLoading(false);
      }
    }
  }

  async function doSwap(newQId: number) {
    if (!swapItem) return;
    const res = await fetch(`/api/papers/${paperId}/swap`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ item_id: swapItem.item_id, new_question_id: newQId }),
    });
    const body = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: body.error || "换题失败" });
      return;
    }
    setSwapItem(null);
    setFeedback({ type: "ok", text: `第 ${swapItem.seq_no} 题已替换为新题目` });
    await loadDetail();
  }

  if (loading) return <div className="p-10 text-center text-slate-400">正在加载试卷...</div>;
  if (!data) return <div className="p-10 text-center text-red-600">试卷不存在</div>;

  const { paper, items, pilot_runs, flagged_items } = data;
  const canSwap = !["locked", "exported", "archived"].includes(paper.status);
  const singleCnt = items.filter((i) => i.question_type === "single").length;
  const multiCnt = items.filter((i) => i.question_type === "multiple").length;
  const blankCnt = items.filter((i) => i.question_type === "blank").length;
  const easyCnt = items.filter((i) => i.difficulty === "easy").length;
  const medCnt = items.filter((i) => i.difficulty === "medium").length;
  const hardCnt = items.filter((i) => i.difficulty === "hard").length;

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <Link href="/papers" className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-[#007a7c] mb-1">
            <ArrowLeft className="w-3.5 h-3.5" /> 返回试卷列表
          </Link>
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="font-mono text-sm font-bold text-[#007a7c]">{paper.paper_code}</span>
            <h1 className="text-xl font-semibold text-slate-900">{paper.title}</h1>
            {paper.blueprint_snapshot?.kaas_easy_mode &&
              paper.blueprint_snapshot?.kaas_easy_summary && (
                <span
                  title={`老题判定：首批 KAAS 原题或曝光 ≥ ${paper.blueprint_snapshot.kaas_easy_summary.exposure_threshold} 次`}
                  className="text-xs px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200 font-medium"
                >
                  KAAS 简单模式：经典老题 {paper.blueprint_snapshot.kaas_easy_summary.actual_legacy} 题（
                  {Math.round(
                    (paper.blueprint_snapshot.kaas_easy_summary.actual_legacy /
                      Math.max(1, items.length)) *
                      100
                  )}
                  %）· 新题 {paper.blueprint_snapshot.kaas_easy_summary.actual_new} 题（
                  {Math.round(
                    (paper.blueprint_snapshot.kaas_easy_summary.actual_new /
                      Math.max(1, items.length)) *
                      100
                  )}
                  %）
                </span>
              )}
          </div>
          <div className="text-xs text-slate-500 mt-1 space-x-3">
            <span>共 {items.length} 题（单 {singleCnt} / 多 {multiCnt} / 填 {blankCnt}）</span>
            <span>难度（简 {easyCnt} / 普 {medCnt} / 难 {hardCnt}）</span>
            <span>
              状态：
              {paper.status === "piloting" &&
              pilot_runs.length > 0 &&
              pilot_runs.every((r) => r.status === "completed")
                ? "试做完成"
                : STATUS_LBL[paper.status] || paper.status}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap text-xs">
          {canExport && (
            <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-200 bg-white cursor-pointer">
              <input
                type="checkbox"
                checked={paper.export_as_indefinite}
                onChange={toggleIndefinite}
              />
              选择题不定项混排导出（考试星按多选）
            </label>
          )}
          {canSwap && (
            <button
              onClick={lockPaper}
              className="inline-flex items-center gap-1 px-3 py-2 rounded border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" /> 锁定试卷
            </button>
          )}
          {isSuperAdmin && (
            <>
              <button
                onClick={toggleArchivePaper}
                className="inline-flex items-center gap-1 px-3 py-2 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {paper.status === "archived" ? (
                  <>
                    <ArchiveRestore className="w-3.5 h-3.5" /> 取消归档
                  </>
                ) : (
                  <>
                    <Archive className="w-3.5 h-3.5" /> 归档试卷
                  </>
                )}
              </button>
              <button
                onClick={deletePaper}
                className="inline-flex items-center gap-1 px-3 py-2 rounded border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> 删除
              </button>
            </>
          )}
          {canExport ? (
            <a
              href={`/api/papers/${paper.id}/export-ksx`}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white font-medium"
            >
              <Download className="w-4 h-4" /> 导出考试星 .docx
            </a>
          ) : (
            <span className="inline-flex items-center gap-1 px-3 py-2 rounded border border-slate-200 bg-slate-50 text-slate-500">
              <Lock className="w-3.5 h-3.5" /> 导出、归档与删除仅限超级管理员
            </span>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded border px-4 py-2.5 text-sm ${
            feedback.type === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800"
              : "border-red-300 bg-red-50 text-red-700"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {paper.blueprint_snapshot?.warnings && paper.blueprint_snapshot.warnings.length > 0 && (
        <div className="rounded border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 space-y-0.5">
          <div className="font-semibold">组卷提示：</div>
          {paper.blueprint_snapshot.warnings.map((w, i) => (
            <div key={i}>• {w}</div>
          ))}
        </div>
      )}

      {/* 考前试做验卷 & 健康报告面板 */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="text-sm font-semibold text-slate-900">考前试做验卷与试卷健康报告</div>
          <div className="flex items-center gap-2 text-xs">
            <select
              value={testerId}
              onChange={(e) => setTesterId(Number(e.target.value))}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
            >
              <option value={0}>请选择试做老师...</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.display_name}
                </option>
              ))}
            </select>
            <button
              onClick={assignPilot}
              disabled={!testerId || assigningPilot}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-slate-900 text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <UserPlus className="w-3.5 h-3.5" /> {assigningPilot ? "指派中..." : "指派试做验卷"}
            </button>
          </div>
        </div>

        {pilot_runs.length === 0 ? (
          <div className="text-xs text-slate-400">
            尚未指派内部老师试做验卷。可在上方指派 1~2 位讲师一屏一题模拟作答。
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {pilot_runs.map((run) => {
              const scorePct =
                run.total_count > 0 ? Math.round((run.correct_count / run.total_count) * 100) : 0;
              return (
                <div key={run.id} className="border border-slate-200 rounded p-3 flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                      {run.status === "completed" && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                      {run.tester_name}
                      <span className="font-normal text-slate-500">
                        （{run.status === "completed" ? "已完成" : run.status === "in_progress" ? "作答中" : "待开始"}）
                      </span>
                    </div>
                    {run.status === "completed" && (
                      <div className="text-slate-600 mt-1 space-x-3 tabular-nums">
                        <span>
                          得分：
                          <b className={run.is_passed === false ? "text-rose-600" : "text-emerald-700"}>
                            {run.obtained_score ?? 0}/{run.max_score ?? 100}分
                          </b>{" "}
                          (全对 {run.correct_count}/{run.total_count} · {scorePct}%)
                        </span>
                        <span>总用时：{Math.round((run.total_seconds || 0) / 60)} 分钟</span>
                        <span className={run.flagged_count > 0 ? "text-rose-600 font-semibold" : ""}>
                          标疑：{run.flagged_count} 题
                        </span>
                      </div>
                    )}
                  </div>
                  <Link
                    href={`/pilot/${run.id}`}
                    className="text-[#007a7c] hover:underline shrink-0"
                  >
                    {run.status === "completed" ? "查看报告" : "去试做"}
                  </Link>
                </div>
              );
            })}
          </div>
        )}

        {flagged_items.length > 0 && (
          <div className="rounded border border-rose-200 bg-rose-50 p-3 space-y-1 text-xs text-rose-900">
            <div className="font-semibold flex items-center gap-1">
              <Flag className="w-3.5 h-3.5 text-rose-600" /> 试做标疑题清单（{flagged_items.length} 条）
            </div>
            {flagged_items.map((f, i) => (
              <div key={i}>
                • <span className="font-mono font-semibold">{f.short_code}</span>（{f.tester_name}）：
                {f.flag_comment || "标疑待复核"}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 整卷题目明细 */}
      <div className="space-y-3">
        {items.map((it) => (
          <div key={it.item_id} className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5 text-sm">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono font-bold text-slate-900">第 {it.seq_no} 题</span>
                <Link href={`/questions/${it.question_id}`} target="_blank" className="font-mono text-[#007a7c] hover:underline">
                  {it.short_code}
                </Link>
                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                  {TYPE_LBL[it.question_type]}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                  {DIFF_LBL[it.difficulty]}
                </span>
                <span className="text-slate-500">
                  {it.subject_name} · {it.topic_name}
                </span>
              </div>
              {canSwap && (
                <button
                  onClick={() => openSwap(it)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-50 text-slate-700 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" /> 单题换题
                </button>
              )}
            </div>

            <div className="text-slate-900 whitespace-pre-wrap">{it.stem}</div>

            {it.stem_media_ids.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {it.stem_media_ids.map((mid) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={mid}
                    src={`/api/media/${mid}`}
                    alt="题干图"
                    className="max-h-40 rounded border border-slate-200"
                  />
                ))}
              </div>
            )}

            {it.options.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-700">
                {it.options.map((o) => (
                  <div
                    key={o.option_label}
                    className={`rounded px-2.5 py-1.5 border ${
                      it.correct_answer.includes(o.option_label)
                        ? "border-emerald-300 bg-emerald-50/60"
                        : "border-slate-100 bg-slate-50/50"
                    }`}
                  >
                    <span className="font-mono font-bold mr-1.5">{o.option_label}、</span>
                    <span>{o.option_text}</span>
                    {o.media_id && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/media/${o.media_id}`}
                        alt={o.option_label}
                        className="mt-1 max-h-24 rounded border border-slate-200 bg-white"
                      />
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="text-xs text-slate-500 pt-1">
              标准答案：<span className="font-mono font-bold text-emerald-700">{it.correct_answer}</span>
              {it.analysis && <span className="ml-4">解析：{it.analysis}</span>}
            </div>
          </div>
        ))}
      </div>

      {/* 单题换题弹窗 */}
      {swapItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 w-full max-w-2xl max-h-[85vh] overflow-y-auto p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                替换第 {swapItem.seq_no} 题（原题 {swapItem.short_code} · {swapItem.subject_name}）
              </h3>
              <button
                onClick={() => {
                  ++swapReqSeqRef.current;
                  setSwapItem(null);
                  setSwapCands([]);
                }}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {swapLoading ? (
              <div className="py-8 text-center text-slate-400 text-sm">正在查找同类型替换候选...</div>
            ) : swapCands.length === 0 ? (
              <div className="py-8 text-center text-slate-400 text-sm">暂无更多可用的同产品同题型候选题目</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {swapCands.map((c) => (
                  <div key={c.id} className="py-3 flex items-start justify-between gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-semibold text-[#007a7c]">{c.short_code}</span>
                        <span className="text-slate-500">{c.topic_name}</span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100">{DIFF_LBL[c.difficulty]}</span>
                        <span className="text-slate-400">曝光 {c.exposure_count} 次</span>
                        {c.similar_conflict && (
                          <span
                            title={c.similar_conflict.reason}
                            className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-300 font-medium"
                          >
                            ⚠ 与本卷第 {c.similar_conflict.seq_no} 题（{c.similar_conflict.short_code}）相似
                          </span>
                        )}
                      </div>
                      <div className="text-slate-800">{c.stem}</div>
                    </div>
                    <button
                      onClick={() => doSwap(c.id)}
                      className="shrink-0 px-3 py-1.5 rounded bg-[#007a7c] text-white hover:bg-[#005c5e] cursor-pointer"
                    >
                      换这题
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
