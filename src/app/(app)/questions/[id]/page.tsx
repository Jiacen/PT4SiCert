"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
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
  ThumbsUp,
  MinusCircle,
  ThumbsDown,
  MessageSquare,
} from "lucide-react";
import QuestionEditor, { InitialQuestionData, OptionState } from "@/components/QuestionEditor";
import { hasPermission } from "@/lib/permissions";
import {
  parseRetireReason,
  RETIRE_REASON_OPTIONS,
  type RetireReasonType,
} from "@/lib/retire-reasons";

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

interface ReviewItem {
  id: number;
  reviewer_id: number;
  reviewer_name: string;
  vote: "good" | "neutral" | "bad";
  comment: string;
  is_dispute_resolved: boolean;
  updated_at: string;
}

const VOTE_META: Record<
  "good" | "neutral" | "bad",
  { label: string; badgeCls: string; activeCls: string }
> = {
  good: {
    label: "好",
    badgeCls: "bg-emerald-50 text-emerald-700 border-emerald-200",
    activeCls: "bg-emerald-600 text-white border-emerald-600",
  },
  neutral: {
    label: "中立",
    badgeCls: "bg-slate-100 text-slate-700 border-slate-200",
    activeCls: "bg-slate-700 text-white border-slate-700",
  },
  bad: {
    label: "不好",
    badgeCls: "bg-rose-50 text-rose-700 border-rose-200",
    activeCls: "bg-rose-600 text-white border-rose-600",
  },
};

interface AdjudicateQueueContext {
  tab: "disputes" | "pending" | "retired";
  group_id: number;
  group_name: string;
  remaining_count: number;
  current_in_queue: boolean;
  position: number | null;
  next_id: number | null;
}

const ADJ_TAB_LABEL: Record<string, string> = {
  disputes: "分歧待复核",
  pending: "待审核队列",
  retired: "已停用",
};

function parseAdjudicateParams(
  fromHref: string
): { tab: string; groupId: number; sort: string } | null {
  const [pathOnly, qs] = fromHref.split("?");
  if (pathOnly !== "/review/adjudicate") return null;
  const sp = new URLSearchParams(qs || "");
  const tab = sp.get("tab") || "auto";
  const g = Number(sp.get("group_id") || "0");
  const rawSort = sp.get("sort") || "";
  const sort = rawSort === "short_code_asc" || rawSort === "short_code_desc" ? rawSort : "";
  return { tab, groupId: Number.isInteger(g) && g > 0 ? g : 0, sort };
}

function resolveBackTarget(rawFrom: string | null): { href: string; label: string; isAdjudicate: boolean } {
  if (!rawFrom || !rawFrom.startsWith("/") || rawFrom.startsWith("//") || rawFrom.includes("\\")) {
    return { href: "/questions", label: "返回题库列表", isAdjudicate: false };
  }
  const pathOnly = rawFrom.split("?")[0];
  if (pathOnly === "/review/adjudicate") {
    return { href: rawFrom, label: "返回终审与分歧", isAdjudicate: true };
  }
  if (pathOnly === "/review") {
    return { href: rawFrom, label: "返回做题式众评", isAdjudicate: false };
  }
  if (pathOnly === "/my-revisions") {
    return { href: rawFrom, label: "返回待我修改", isAdjudicate: false };
  }
  if (pathOnly === "/dashboard") {
    return { href: rawFrom, label: "返回运营看板", isAdjudicate: false };
  }
  if (pathOnly.startsWith("/papers")) {
    return { href: rawFrom, label: "返回试卷详情", isAdjudicate: false };
  }
  if (pathOnly.startsWith("/pilot")) {
    return { href: rawFrom, label: "返回试做报告", isAdjudicate: false };
  }
  if (pathOnly === "/mutex-groups") {
    return { href: rawFrom, label: "返回互斥变式组", isAdjudicate: false };
  }
  return { href: rawFrom, label: "返回题库列表", isAdjudicate: false };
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
  created_by?: number | null;
  author_name: string;
  legacy_keywords: string;
  review_status: string;
  is_locked: boolean;
  has_unresolved_dispute?: boolean;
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
  reviews?: ReviewItem[];
  my_review?: { vote: "good" | "neutral" | "bad"; comment: string; updated_at: string } | null;
  can_vote_quality?: boolean;
}

const DIFF_LABEL: Record<string, string> = { easy: "简单", medium: "普通", hard: "困难" };

function QuestionDetailInner() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const qId = Number(params.id);
  const backTarget = resolveBackTarget(searchParams.get("from"));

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

  // Retire reason panel
  const [retireOpen, setRetireOpen] = useState(false);
  const [retireReasonType, setRetireReasonType] = useState<Exclude<RetireReasonType, "other">>("duplicate");
  const [retireReasonNote, setRetireReasonNote] = useState("");

  // Quick reassign author
  const [selectedAuthorId, setSelectedAuthorId] = useState<number>(0);

  // Quality vote state
  const [myVote, setMyVote] = useState<"good" | "neutral" | "bad" | "">("");
  const [myVoteComment, setMyVoteComment] = useState("");
  const [voteBusy, setVoteBusy] = useState(false);
  const [voteMsg, setVoteMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Continuous adjudicate queue context
  const [queueCtx, setQueueCtx] = useState<AdjudicateQueueContext | null>(null);

  const loadQueueContext = useCallback(async () => {
    const adj = parseAdjudicateParams(backTarget.href);
    if (!adj || !Number.isInteger(qId) || qId <= 0) {
      setQueueCtx(null);
      return;
    }
    try {
      const sp = new URLSearchParams();
      sp.set("mode", "context");
      sp.set("tab", adj.tab);
      if (adj.groupId > 0) sp.set("group_id", String(adj.groupId));
      if (adj.sort) sp.set("sort", adj.sort);
      sp.set("current_id", String(qId));
      const res = await fetch(`/api/reviews/adjudicate?${sp.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as AdjudicateQueueContext;
      setQueueCtx(data);
    } catch {
      // ignore non-critical context fetch errors
    }
  }, [backTarget.href, qId]);

  const loadDetail = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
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
        setMyVote(q.my_review?.vote || "");
        setMyVoteComment(q.my_review?.comment || "");
      } catch (e) {
        setError(e instanceof Error ? e.message : "加载失败");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [qId]
  );

  useEffect(() => {
    if (Number.isInteger(qId) && qId > 0) {
      setActionMsg(null);
      setVoteMsg(null);
      setRevisionOpen(false);
      setRetireOpen(false);
      loadDetail();
      loadQueueContext();
    }
  }, [qId, loadDetail, loadQueueContext]);

  const goToNextInQueue = useCallback(() => {
    if (!queueCtx?.next_id) return;
    router.push(`/questions/${queueCtx.next_id}?from=${encodeURIComponent(backTarget.href)}`);
  }, [queueCtx, router, backTarget.href]);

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
    if (type === "ok" && !backTarget.isAdjudicate) {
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
      await loadDetail(true);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleChangeStatus(
    nextStatus: "pending" | "approved" | "needs_revision" | "retired",
    opts?: {
      comment?: string;
      assigneeId?: number;
      returnAfter?: boolean;
      retireReasonType?: Exclude<RetireReasonType, "other">;
      retireReasonNote?: string;
    }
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
      } else if (nextStatus === "retired") {
        payload.retire_reason_type = opts?.retireReasonType || "duplicate";
        payload.retire_reason_note = opts?.retireReasonNote?.trim() || "";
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
      setRetireOpen(false);
      setRetireReasonNote("");
      window.dispatchEvent(new Event("sicert:refresh-nav-counts"));
      if (opts?.returnAfter) {
        router.push(backTarget.href);
        return;
      }
      const stLabel = STATUS_META[nextStatus]?.label || nextStatus;
      flash("ok", `已将本题状态更新为「${stLabel}」`);
      await Promise.all([loadDetail(true), loadQueueContext()]);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSubmitQualityVote() {
    if (!detail) return;
    if (!myVote) {
      setVoteMsg({ type: "err", text: "请先选择质量评价：好 / 中立 / 不好" });
      return;
    }
    if (myVote === "bad" && !myVoteComment.trim()) {
      setVoteMsg({ type: "err", text: "评为「不好」时请填写具体问题或修改建议" });
      return;
    }
    setVoteBusy(true);
    setVoteMsg(null);
    try {
      const res = await fetch("/api/reviews/vote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question_id: detail.id,
          vote: myVote,
          comment: myVoteComment.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setVoteMsg({ type: "err", text: data.error || "提交质量评分失败" });
        return;
      }
      const lbl = VOTE_META[myVote].label;
      const disputeTip =
        myVote === "bad"
          ? "，本题已自动推入「分歧待复核」交由对应专业审核老师复核"
          : `，当前聚合质量：${QUALITY_META[data.quality_summary]?.label || data.quality_summary}（好${data.good_count} / 中${data.neutral_count} / 差${data.bad_count}）`;
      setVoteMsg({
        type: "ok",
        text: `已提交你的质量评分「${lbl}」${disputeTip}`,
      });
      window.dispatchEvent(new Event("sicert:refresh-nav-counts"));
      await Promise.all([loadDetail(true), loadQueueContext()]);
    } catch (e) {
      setVoteMsg({ type: "err", text: e instanceof Error ? e.message : "提交失败" });
    } finally {
      setVoteBusy(false);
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
      await loadDetail(true);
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
        <Link href={backTarget.href} className="text-sm text-[#007a7c] hover:underline">
          ← {backTarget.label}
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
        await loadDetail(true);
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
        <div className="flex items-center justify-between flex-wrap gap-2">
          <Link
            href={backTarget.href}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-[#007a7c]"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> {backTarget.label}
          </Link>

          {backTarget.isAdjudicate && queueCtx && (
            <div className="flex items-center gap-2.5 text-xs flex-wrap">
              <span className="px-2.5 py-1 rounded-full bg-teal-50 border border-teal-200 text-teal-900">
                当前队列：<b>{ADJ_TAB_LABEL[queueCtx.tab] || queueCtx.tab}</b> ·{" "}
                <b>{queueCtx.group_name}</b>（剩余 <b>{queueCtx.remaining_count}</b> 题）
              </span>
              {queueCtx.next_id ? (
                <button
                  type="button"
                  onClick={goToNextInQueue}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#007a7c] bg-white hover:bg-teal-50 text-[#007a7c] font-medium cursor-pointer"
                >
                  下一题 <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <span className="text-emerald-700 font-medium">
                  {queueCtx.remaining_count === 0 ? "本组已全部处理完毕" : "已是本组最后 1 题"}
                </span>
              )}
            </div>
          )}
        </div>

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

        {detail.review_status === "retired" && detail.revision_comment && (
          <div className="rounded border border-slate-300 bg-slate-100 px-3 py-2 text-xs text-slate-700 flex items-center gap-2">
            <Ban className="w-4 h-4 shrink-0 text-slate-500" />
            <span>停用原因：{parseRetireReason(detail.revision_comment).display || detail.revision_comment}</span>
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
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {detail.review_status === "retired" ? "恢复为已审核" : "通过审核"}
                </button>
              )}

              {perms.canAdjudicate && detail.review_status !== "retired" && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => {
                    setRevisionComment(detail.revision_comment || "");
                    setRevisionAssignee(detail.author_id);
                    setRetireOpen(false);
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

              {perms.canAdjudicate &&
                (detail.review_status === "approved" || detail.review_status === "retired") && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => handleChangeStatus("pending")}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {detail.review_status === "retired" ? "恢复为待审核" : "设为待审核"}
                  </button>
                )}

              {perms.canLockRetire && detail.review_status !== "retired" && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => {
                    setRevisionOpen(false);
                    setRetireOpen((v) => !v);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium border disabled:opacity-50 cursor-pointer ${
                    retireOpen
                      ? "border-slate-700 bg-slate-700 text-white"
                      : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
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
                        {u.display_name}
                        {u.username ? ` (@${u.username})` : ""}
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

          {/* 停用原因展开区（4 项快捷原因） */}
          {retireOpen && (
            <div className="rounded-lg border border-slate-300 bg-slate-50 p-3 space-y-2.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="text-xs font-medium text-slate-800">
                  请选择停用原因（停用后不再抽题，后续导入也将按此原因自动防重导拦截）：
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {RETIRE_REASON_OPTIONS.map((opt) => {
                  const active = retireReasonType === opt.type;
                  return (
                    <button
                      key={opt.type}
                      type="button"
                      onClick={() => setRetireReasonType(opt.type)}
                      title={opt.hint}
                      className={`px-2.5 py-1 rounded-full border text-xs cursor-pointer transition-colors ${
                        active
                          ? "bg-slate-800 text-white border-slate-800 font-medium"
                          : "bg-white text-slate-700 border-slate-300 hover:border-slate-500"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  type="text"
                  value={retireReasonNote}
                  onChange={(e) => setRetireReasonNote(e.target.value)}
                  placeholder="可选补充说明，如：与 Q-G120-0071 重复 / 非西门子产品内容..."
                  className="flex-1 min-w-[220px] rounded border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => setRetireOpen(false)}
                  className="px-3 py-1.5 rounded border border-slate-300 bg-white text-xs text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() =>
                    handleChangeStatus("retired", {
                      retireReasonType,
                      retireReasonNote,
                    })
                  }
                  className="px-3.5 py-1.5 rounded bg-slate-800 hover:bg-slate-900 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
                >
                  {busyAction ? "处理中..." : "确认停用本题"}
                </button>
              </div>
            </div>
          )}

          {/* 退回待修改展开区 */}
          {revisionOpen && (
            <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3 space-y-2.5">
              <div className="text-xs font-medium text-rose-900">
                退回为「待修改」后，负责老师打开左侧「待我修改」工作台即可看到本题及以下修改意见：
                {currentUser && revisionAssignee === currentUser.id && (
                  <span className="ml-1.5 text-amber-800 font-normal">
                    （当前提交人为本人，如需交给他人请在右侧改派）
                  </span>
                )}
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
                        指派给：{u.display_name}
                        {u.username ? ` (@${u.username})` : ""}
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
              className={`rounded border px-3 py-1.5 text-xs flex items-center justify-between gap-3 flex-wrap ${
                actionMsg.type === "ok"
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-red-300 bg-red-50 text-red-700"
              }`}
            >
              <span>{actionMsg.text}</span>
              {actionMsg.type === "ok" && backTarget.isAdjudicate && queueCtx?.next_id && (
                <button
                  type="button"
                  onClick={goToNextInQueue}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer shrink-0"
                >
                  进入下一题（剩余 {queueCtx.remaining_count} 题）
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* 众评质量反馈与评语明细 */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 text-xs">
            <MessageSquare className="w-4 h-4 text-[#007a7c]" />
            <span className="font-semibold text-slate-900">题目质量投票与众评反馈</span>
            <span className={`px-1.5 py-0.5 rounded border font-medium ${qm.cls}`}>
              当前聚合：{qm.label}（好 {detail.good_count} / 中 {detail.neutral_count} / 差 {detail.bad_count}）
            </span>
          </div>
          <span className="text-[11px] text-slate-400">
            每人独立 1 票自动聚合；详情页投票为明答审阅，不计入盲做实测得分率
          </span>
        </div>

        {detail.can_vote_quality ? (
          <div className="flex flex-wrap items-center gap-2 bg-slate-50/80 border border-slate-200 rounded-md p-2.5">
            <span className="text-xs font-medium text-slate-600 shrink-0">
              {detail.my_review ? "修改我的评分：" : "我的质量评分："}
            </span>
            <div className="inline-flex items-center gap-1.5">
              {(["good", "neutral", "bad"] as const).map((v) => {
                const vm = VOTE_META[v];
                const active = myVote === v;
                return (
                  <button
                    key={v}
                    type="button"
                    disabled={voteBusy}
                    onClick={() => setMyVote(v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                      active ? vm.activeCls : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
                    }`}
                  >
                    {v === "good" && <ThumbsUp className="w-3 h-3" />}
                    {v === "neutral" && <MinusCircle className="w-3 h-3" />}
                    {v === "bad" && <ThumbsDown className="w-3 h-3" />}
                    {vm.label}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={myVoteComment}
              onChange={(e) => setMyVoteComment(e.target.value)}
              placeholder={
                myVote === "bad"
                  ? "评为「不好」必填：请写明题干/选项/答案问题或修改建议..."
                  : "可选评语：如表述清晰、建议补充解析或调整难度..."
              }
              className="flex-1 min-w-[220px] rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
            />
            {(() => {
              const voteUnchanged = Boolean(
                detail.my_review &&
                  myVote === detail.my_review.vote &&
                  myVoteComment.trim() === (detail.my_review.comment || "").trim()
              );
              return (
                <button
                  type="button"
                  disabled={voteBusy || !myVote || voteUnchanged}
                  onClick={handleSubmitQualityVote}
                  className={`px-3 py-1 rounded text-xs font-medium shrink-0 ${
                    voteUnchanged
                      ? "bg-slate-200 text-slate-500 cursor-default"
                      : myVote === "bad"
                      ? "bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-45 cursor-pointer"
                      : "bg-[#007a7c] hover:bg-[#005c5e] text-white disabled:opacity-45 cursor-pointer"
                  }`}
                >
                  {voteBusy
                    ? "提交中..."
                    : voteUnchanged
                    ? myVote === "bad"
                      ? "✓ 已推入分歧待复核"
                      : "✓ 已提交"
                    : myVote === "bad"
                    ? "标为不好 · 推入分歧待复核"
                    : detail.my_review
                    ? "更新我的投票"
                    : "提交质量评分"}
                </button>
              );
            })()}
          </div>
        ) : (
          <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded px-3 py-2">
            {detail.review_status === "draft"
              ? "草稿题目尚未提交审核，暂不可进行质量投票。"
              : detail.review_status === "retired"
              ? "题目已停用，不可进行质量投票。"
              : currentUser &&
                !currentUser.is_super_admin &&
                detail.created_by != null &&
                currentUser.id === detail.created_by
              ? "防自评规则：本人亲手新建或导入的题目不可自评，需由其他老师或超级管理员投票评价。"
              : "当前角色无质量投票权限，仅可查看已有众评记录。"}
          </div>
        )}

        {voteMsg && (
          <div
            className={`rounded border px-3 py-1.5 text-xs flex items-center justify-between gap-3 flex-wrap ${
              voteMsg.type === "ok"
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "border-red-300 bg-red-50 text-red-700"
            }`}
          >
            <span>{voteMsg.text}</span>
            {voteMsg.type === "ok" && backTarget.isAdjudicate && queueCtx?.next_id && (
              <button
                type="button"
                onClick={goToNextInQueue}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer shrink-0"
              >
                进入下一题（剩余 {queueCtx.remaining_count} 题）
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {(detail.reviews || []).length > 0 && (
          <div className="space-y-1.5 max-h-48 overflow-y-auto pt-0.5">
            <div className="text-[11px] font-medium text-slate-500">
              已有众评明细（{(detail.reviews || []).length} 条）：
            </div>
            {(detail.reviews || []).map((rv) => {
              const vm = VOTE_META[rv.vote] || VOTE_META.neutral;
              return (
                <div
                  key={rv.id}
                  className="flex items-start justify-between gap-3 text-xs bg-slate-50/70 rounded px-2.5 py-1.5 border border-slate-100"
                >
                  <div className="flex items-start gap-2 flex-wrap">
                    <span className="font-medium text-slate-800">{rv.reviewer_name}</span>
                    <span className={`px-1.5 py-0.5 rounded border text-[11px] ${vm.badgeCls}`}>
                      {vm.label}
                    </span>
                    {rv.vote === "bad" && rv.is_dispute_resolved && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 text-[11px]">
                        已消警
                      </span>
                    )}
                    <span className="text-slate-700">{rv.comment || "（无评语）"}</span>
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                    {new Date(rv.updated_at).toLocaleString("zh-CN")}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <QuestionEditor
        key={`${detail.id}-${detail.is_locked}-${canEditThisQuestion}`}
        initial={detail}
        resubmitAfterEdit={
          detail.review_status === "needs_revision" || detail.review_status === "draft"
        }
        readOnly={!canEditThisQuestion}
        canSaveAndApprove={
          perms.canAdjudicate &&
          detail.review_status !== "retired" &&
          (detail.review_status !== "approved" || Boolean(detail.has_unresolved_dispute))
        }
        nextQueueAction={
          backTarget.isAdjudicate && queueCtx?.next_id
            ? {
                label: `进入下一题（剩余 ${queueCtx.remaining_count} 题）`,
                onClick: goToNextInQueue,
              }
            : null
        }
        onSaved={(meta) => {
          if (meta?.approved) {
            flash("ok", "题目修改已保存并审核通过");
          }
          loadDetail(true);
          loadQueueContext();
        }}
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

export default function QuestionDetailPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-slate-400">正在加载题目详情...</div>}>
      <QuestionDetailInner />
    </Suspense>
  );
}
