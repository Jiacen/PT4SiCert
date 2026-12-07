"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  Lock,
  Unlock,
  History,
  Tag,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  Ban,
  Clock,
  UserCheck,
  Sparkles,
} from "lucide-react";
import QuestionEditor, { InitialQuestionData, OptionState } from "@/components/QuestionEditor";
import { hasPermission } from "@/lib/permissions";

const STATUS_META: Record<string, { label: string; cls: string }> = {
  approved: { label: "已审核", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  pending: { label: "待审核", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  draft: { label: "草稿", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  needs_revision: { label: "待修改", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  retired: { label: "已停用", cls: "bg-slate-200 text-slate-500 border-slate-300" },
};

const QUALITY_META: Record<string, { label: string; cls: string }> = {
  good: { label: "好", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  neutral: { label: "中立", cls: "bg-slate-100 text-slate-700 border-slate-200" },
  bad: { label: "不好（待复核）", cls: "bg-red-50 text-red-700 border-red-200" },
};

interface AuditLogItem {
  id: number;
  action: string;
  summary: string;
  actor_name: string | null;
  created_at: string;
}

interface UserOption {
  id: number;
  username?: string;
  display_name: string;
  is_active: boolean;
}

interface QuestionPerformance {
  sample_count: number;
  avg_score_rate_pct: number | null;
  full_correct_rate_pct: number | null;
  partial_rate_pct: number | null;
  avg_elapsed_seconds: number | null;
  disputed_count: number;
  min_sample_size: number;
  suggested_difficulty: "easy" | "medium" | "hard" | null;
  reason: string | null;
  suspect_wrong_key: boolean;
  multi_partial_warn: boolean;
}

interface QuestionDetail extends InitialQuestionData {
  id: number;
  short_code: string;
  subject_name: string;
  topic_name: string;
  author_id: number;
  author_name: string;
  legacy_keywords: string;
  review_status: string;
  is_locked: boolean;
  revision_comment: string;
  good_count: number;
  neutral_count: number;
  bad_count: number;
  quality_summary: string;
  exposure_count: number;
  content_version?: number;
  performance?: QuestionPerformance;
  courses: Array<{ id: number; code: string; title: string }>;
  audit_logs: AuditLogItem[];
}

const DIFF_LABEL: Record<string, string> = { easy: "简单", medium: "普通", hard: "困难" };

export default function QuestionDetailPage() {
  const params = useParams<{ id: string }>();
  const qId = Number(params.id);

  const [detail, setDetail] = useState<QuestionDetail | null>(null);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [currentUser, setCurrentUser] = useState<{
    id: number;
    is_super_admin: boolean;
    permissions: string[];
  } | null>(null);
  const [perms, setPerms] = useState({
    canAdjudicate: false,
    canLockRetire: false,
    canReassign: false,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionMsg, setActionMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  // Send-back / needs_revision panel
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [revisionComment, setRevisionComment] = useState("");
  const [revisionAssignee, setRevisionAssignee] = useState<number>(0);

  // Quick reassign author
  const [selectedAuthorId, setSelectedAuthorId] = useState<number>(0);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/questions/${qId}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "加载题目失败");
      const q = data.question;
      setDetail({
        ...q,
        options: (q.options || []) as OptionState[],
        course_ids: (q.courses || []).map((c: { id: number }) => c.id),
      });
      setSelectedAuthorId(Number(q.author_id));
      setRevisionAssignee(Number(q.author_id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, [qId]);

  useEffect(() => {
    if (Number.isInteger(qId) && qId > 0) loadDetail();
  }, [qId, loadDetail]);

  useEffect(() => {
    Promise.all([
      fetch("/api/auth/me").then((r) => r.json()),
      fetch("/api/dictionaries").then((r) => r.json()),
    ])
      .then(([me, dict]) => {
        const u = me.user;
        setCurrentUser(u || null);
        setPerms({
          canAdjudicate: hasPermission(u, "review:adjudicate"),
          canLockRetire: hasPermission(u, "question:lock_retire"),
          canReassign:
            hasPermission(u, "question:edit_any") ||
            hasPermission(u, "review:adjudicate") ||
            hasPermission(u, "user:manage"),
        });
        setUsers((dict.users || []).filter((x: UserOption) => x.is_active));
      })
      .catch(() => {});
  }, []);

  function flash(type: "ok" | "err", text: string) {
    setActionMsg({ type, text });
    if (type === "ok") {
      setTimeout(() => setActionMsg((prev) => (prev?.text === text ? null : prev)), 3500);
    }
  }

  async function handleToggleLock() {
    if (!detail) return;
    setBusyAction(true);
    try {
      const res = await fetch("/api/questions/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_locked",
          question_ids: [detail.id],
          is_locked: !detail.is_locked,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        flash("err", data.error || "切换锁定状态失败");
        return;
      }
      flash("ok", detail.is_locked ? "已解锁本题" : "已锁定本题（防误改）");
      await loadDetail();
    } finally {
      setBusyAction(false);
    }
  }

  async function handleChangeStatus(
    nextStatus: "pending" | "approved" | "needs_revision" | "retired",
    opts?: { comment?: string; assigneeId?: number }
  ) {
    if (!detail) return;
    if (nextStatus === "needs_revision" && !opts?.comment?.trim()) {
      flash("err", "设为「待修改」时请填写修改意见，方便负责老师准确修改");
      return;
    }
    setBusyAction(true);
    setActionMsg(null);
    try {
      const payload: Record<string, unknown> = {
        action: "set_status",
        question_ids: [detail.id],
        review_status: nextStatus,
      };
      if (nextStatus === "needs_revision") {
        payload.revision_comment = opts?.comment?.trim() || "";
        if (opts?.assigneeId && opts.assigneeId !== detail.author_id) {
          payload.assign_author_id = opts.assigneeId;
        }
      }

      const res = await fetch("/api/questions/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        flash("err", data.error || "变更状态失败");
        return;
      }
      setRevisionOpen(false);
      setRevisionComment("");
      const stLabel = STATUS_META[nextStatus]?.label || nextStatus;
      flash("ok", `已将本题状态更新为「${stLabel}」`);
      await loadDetail();
    } finally {
      setBusyAction(false);
    }
  }

  async function handleReassignAuthor() {
    if (!detail || !selectedAuthorId || selectedAuthorId === detail.author_id) return;
    setBusyAction(true);
    setActionMsg(null);
    try {
      const res = await fetch("/api/questions/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reassign_author",
          question_ids: [detail.id],
          author_id: selectedAuthorId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        flash("err", data.error || "指派责任老师失败");
        return;
      }
      const target = users.find((u) => u.id === selectedAuthorId);
      flash("ok", `已将本题责任老师指派为：${target?.display_name || selectedAuthorId}`);
      await loadDetail();
    } finally {
      setBusyAction(false);
    }
  }

  if (loading) {
    return <div className="p-8 text-center text-slate-400">正在加载题目详情...</div>;
  }
  if (error || !detail) {
    return (
      <div className="space-y-3">
        <Link href="/questions" className="text-sm text-[#007a7c] hover:underline">
          ← 返回题库列表
        </Link>
        <div className="rounded border border-red-300 bg-red-50 p-4 text-sm text-red-700">
          {error || "题目不存在"}
        </div>
      </div>
    );
  }

  const stMeta = STATUS_META[detail.review_status] || {
    label: detail.review_status,
    cls: "bg-slate-100 text-slate-700 border-slate-200",
  };
  const qm = QUALITY_META[detail.quality_summary] || QUALITY_META.neutral;
  const showControlBar = perms.canAdjudicate || perms.canLockRetire || perms.canReassign;

  const isEditorAdmin = Boolean(currentUser && hasPermission(currentUser, "question:edit_any"));
  const isOwnerAuthor = Boolean(
    currentUser &&
      !isEditorAdmin &&
      currentUser.id === detail.author_id &&
      hasPermission(currentUser, "question:create_own")
  );
  const canEditThisQuestion = Boolean(
    isEditorAdmin || (isOwnerAuthor && detail.review_status !== "retired")
  );

  async function handleAdoptSuggestedDifficulty(targetDiff: "easy" | "medium" | "hard") {
    if (!detail) return;
    setBusyAction(true);
    setActionMsg(null);
    try {
      const res = await fetch("/api/questions/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_difficulty",
          question_ids: [detail.id],
          difficulty: targetDiff,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "调整难度失败");
      if (d.skipped_locked > 0) {
        setActionMsg({ type: "err", text: "该题已锁定，请先解锁后再采纳难度建议" });
      } else {
        setActionMsg({ type: "ok", text: `已采纳建议，将难度调整为「${DIFF_LABEL[targetDiff]}」` });
        await loadDetail();
      }
    } catch (e) {
      setActionMsg({ type: "err", text: e instanceof Error ? e.message : "操作失败" });
    } finally {
      setBusyAction(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Link
          href="/questions"
          className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-[#007a7c]"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> 返回题库列表
        </Link>

        <div className="flex items-center gap-2.5 flex-wrap">
          <h1 className="text-xl font-semibold font-mono text-slate-900">{detail.short_code}</h1>
          <span className={`text-xs px-2 py-0.5 rounded border font-medium ${stMeta.cls}`}>
            状态：{stMeta.label}
          </span>
          <span className={`text-xs px-2 py-0.5 rounded border font-medium ${qm.cls}`}>
            质量：{qm.label}（好{detail.good_count} / 中{detail.neutral_count} / 差{detail.bad_count}）
          </span>
          <span className="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-700">
            提交人：{detail.author_name}
          </span>
          <span className="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-700 tabular-nums">
            累计出卷：{detail.exposure_count} 次
          </span>
          {detail.is_locked && (
            <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded border border-amber-300 bg-amber-50 text-amber-800 font-medium">
              <Lock className="w-3 h-3" /> 已锁定
            </span>
          )}
        </div>

        {detail.review_status === "needs_revision" && detail.revision_comment && (
          <div className="rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>退回修改意见：{detail.revision_comment}</span>
          </div>
        )}

        {isOwnerAuthor && detail.review_status === "approved" && !detail.is_locked && (
          <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              提示：当前题目已通过审核。若你修改并保存，系统将自动把状态退回为「待审核」由管理员重新复核。
            </span>
          </div>
        )}

        {isOwnerAuthor && detail.review_status === "retired" && (
          <div className="rounded border border-slate-300 bg-slate-100 px-3 py-2 text-xs text-slate-700 flex items-center gap-2">
            <Ban className="w-4 h-4 shrink-0" />
            <span>该题目已被管理员停用，当前仅可只读查看；如需恢复请联系审核管理员。</span>
          </div>
        )}

        {detail.performance &&
          (detail.performance.sample_count > 0 || detail.performance.disputed_count > 0) && (
            <div className="rounded-lg border border-teal-200 bg-teal-50/60 px-3.5 py-2.5 text-xs flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-slate-700">
                <span className="inline-flex items-center gap-1 font-semibold text-teal-900">
                  <Sparkles className="w-3.5 h-3.5 text-[#007a7c]" />
                  当前版本(v{detail.content_version || 1})内部实测：
                </span>
                <span>
                  有效样本 <b>{detail.performance.sample_count}</b> 人
                  {detail.performance.disputed_count > 0
                    ? `（另排除争议 ${detail.performance.disputed_count} 次）`
                    : ""}
                </span>
                {detail.performance.avg_score_rate_pct !== null && (
                  <span>
                    得分率 <b>{detail.performance.avg_score_rate_pct}%</b>
                  </span>
                )}
                {detail.performance.avg_elapsed_seconds !== null && (
                  <span>均耗 {detail.performance.avg_elapsed_seconds}s</span>
                )}
                {detail.performance.suspect_wrong_key && (
                  <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-semibold">
                    疑似答案/题干有误
                  </span>
                )}
                {detail.performance.multi_partial_warn && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                    多选漏选集中
                  </span>
                )}
                {detail.performance.suggested_difficulty && (
                  <span className="text-[#007a7c] font-semibold">
                    → 建议调为「{DIFF_LABEL[detail.performance.suggested_difficulty]}」
                  </span>
                )}
              </div>
              {detail.performance.suggested_difficulty &&
                (perms.canAdjudicate || isEditorAdmin) && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() =>
                      handleAdoptSuggestedDifficulty(detail.performance!.suggested_difficulty!)
                    }
                    className="px-2.5 py-1 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-[11px] font-medium disabled:opacity-50 cursor-pointer"
                  >
                    一键采纳为「{DIFF_LABEL[detail.performance.suggested_difficulty]}」
                  </button>
                )}
            </div>
          )}

        {detail.legacy_keywords && (
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Tag className="w-3.5 h-3.5 text-slate-400" />
            <span>历史只读搜索词：{detail.legacy_keywords}</span>
          </div>
        )}
      </div>

      {/* 状态流转与责任老师指派条 */}
      {showControlBar && (
        <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* 左侧：状态手动切换按钮 */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-600 mr-1">审核状态操作：</span>

              {perms.canAdjudicate && detail.review_status !== "approved" && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => handleChangeStatus("approved")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> 设为已审核
                </button>
              )}

              {perms.canAdjudicate && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => {
                    setRevisionComment(detail.revision_comment || "");
                    setRevisionAssignee(detail.author_id);
                    setRevisionOpen((v) => !v);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium border disabled:opacity-50 cursor-pointer ${
                    revisionOpen || detail.review_status === "needs_revision"
                      ? "border-rose-400 bg-rose-600 text-white hover:bg-rose-700"
                      : "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {detail.review_status === "needs_revision" ? "更新待修改意见" : "退回待修改"}
                </button>
              )}

              {perms.canAdjudicate && detail.review_status !== "pending" && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => handleChangeStatus("pending")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                >
                  <Clock className="w-3.5 h-3.5" /> 设为待审核
                </button>
              )}

              {perms.canLockRetire && detail.review_status !== "retired" && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => {
                    if (confirm(`确定停用题目 ${detail.short_code} 吗？停用后不会再被抽题。`)) {
                      handleChangeStatus("retired");
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" /> 停用本题
                </button>
              )}
            </div>

            {/* 右侧：责任老师指派 + 锁定 */}
            <div className="flex flex-wrap items-center gap-2">
              {perms.canReassign && users.length > 0 && (
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-xs text-slate-600">责任老师：</span>
                  <select
                    value={selectedAuthorId}
                    onChange={(e) => setSelectedAuthorId(Number(e.target.value))}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.display_name} (@{u.username})
                      </option>
                    ))}
                  </select>
                  {selectedAuthorId !== detail.author_id && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={handleReassignAuthor}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium bg-[#007a7c] hover:bg-[#005c5e] text-white disabled:opacity-50 cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5" /> 保存指派
                    </button>
                  )}
                </div>
              )}

              {perms.canLockRetire && (
                <button
                  type="button"
                  onClick={handleToggleLock}
                  disabled={busyAction}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border disabled:opacity-50 cursor-pointer ${
                    detail.is_locked
                      ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {detail.is_locked ? (
                    <>
                      <Unlock className="w-3.5 h-3.5" /> 解锁本题
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" /> 锁定防误改
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* 退回待修改展开区 */}
          {revisionOpen && (
            <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3 space-y-2.5">
              <div className="text-xs font-medium text-rose-900">
                退回为「待修改」后，负责老师打开左侧「待我修改」工作台即可看到本题及以下修改意见：
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  value={revisionComment}
                  onChange={(e) => setRevisionComment(e.target.value)}
                  placeholder="必填修改意见，如：TIA Portal V13 版本过旧，请更新为现行版本..."
                  className="md:col-span-2 rounded border border-rose-300 bg-white px-3 py-1.5 text-xs"
                />
                {perms.canReassign && users.length > 0 && (
                  <select
                    value={revisionAssignee}
                    onChange={(e) => setRevisionAssignee(Number(e.target.value))}
                    className="rounded border border-rose-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        指派给：{u.display_name} (@{u.username})
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRevisionOpen(false)}
                  className="px-3 py-1 rounded border border-slate-300 bg-white text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() =>
                    handleChangeStatus("needs_revision", {
                      comment: revisionComment,
                      assigneeId: revisionAssignee,
                    })
                  }
                  className="px-3.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
                >
                  {busyAction ? "提交中..." : "确认设为「待修改」"}
                </button>
              </div>
            </div>
          )}

          {actionMsg && (
            <div
              className={`rounded border px-3 py-1.5 text-xs ${
                actionMsg.type === "ok"
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-red-300 bg-red-50 text-red-700"
              }`}
            >
              {actionMsg.text}
            </div>
          )}
        </div>
      )}

      <QuestionEditor
        key={`${detail.id}-${detail.is_locked}-${detail.review_status}-${canEditThisQuestion}`}
        initial={detail}
        resubmitAfterEdit={
          detail.review_status === "needs_revision" || detail.review_status === "draft"
        }
        readOnly={!canEditThisQuestion}
        onSaved={loadDetail}
      />

      {/* 审计日志 */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
          <History className="w-4 h-4 text-slate-500" />
          操作审计日志（最近 30 条）
        </div>
        {detail.audit_logs.length === 0 ? (
          <div className="text-xs text-slate-400">暂无日志记录</div>
        ) : (
          <div className="divide-y divide-slate-100 text-xs">
            {detail.audit_logs.map((log) => (
              <div key={log.id} className="py-2 flex items-center justify-between gap-4">
                <div>
                  <span className="font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 mr-2">
                    {log.action}
                  </span>
                  <span className="text-slate-800">{log.summary}</span>
                </div>
                <div className="text-slate-400 shrink-0 tabular-nums">
                  {log.actor_name || "系统"} · {new Date(log.created_at).toLocaleString("zh-CN")}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
