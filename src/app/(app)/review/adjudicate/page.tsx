"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  ShieldCheck,
  Ban,
  ChevronLeft,
  ChevronRight,
  ArchiveRestore,
  Trash2,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import { hasPermission } from "@/lib/permissions";
import {
  parseRetireReason,
  RETIRE_REASON_LABEL,
  RETIRE_REASON_OPTIONS,
  type RetireReasonType,
} from "@/lib/retire-reasons";

interface VoteEntry {
  reviewer_name: string;
  vote: string;
  comment: string;
  is_dispute_resolved: boolean;
  updated_at: string;
}

interface AdjudicateItem {
  id: number;
  short_code: string;
  subject_name: string;
  topic_name: string;
  group_name: string;
  question_type: string;
  difficulty: string;
  stem: string;
  correct_answer: string;
  review_status: string;
  revision_comment?: string;
  author_id: number;
  author_name: string;
  good_count: number;
  neutral_count: number;
  bad_count: number;
  quality_summary: string;
  reviews: VoteEntry[];
}

interface BlockedStemItem {
  id: number;
  original_short_code: string;
  stem_preview: string;
  reason_type: RetireReasonType;
  reason_text: string;
  blocked_by_name: string | null;
  created_at: string;
}

interface GroupStat {
  id: number;
  name: string;
  dispute_count: number;
  pending_count: number;
  retired_count: number;
}

interface ActiveUser {
  id: number;
  username?: string;
  display_name: string;
  is_active: boolean;
}

type AdjTab = "disputes" | "pending" | "retired";
type ShortCodeSort = "" | "short_code_asc" | "short_code_desc";

const TAB_HINT: Record<AdjTab, string> = {
  disputes:
    "分歧待复核：汇总所有收到「不好」评价且尚未消警的争议题（含待审核与已审核题），与待审核队列互斥不重复。",
  pending:
    "待审核队列：无未解分歧的新录入或修订重提题（标为「不好」的题会自动移入「分歧待复核」）；点短编号可按专业分组连续审题。",
  retired:
    "已停用题目：停用后不会参与组卷抽题，也不计入左侧待办角标；需要时可随时一键恢复为待审核或已审核。",
};

const REVIEW_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: "待审核", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  approved: { label: "已审核", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  needs_revision: { label: "待修改", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  draft: { label: "草稿", cls: "bg-slate-100 text-slate-600 border-slate-200" },
};

const VOTE_LABEL: Record<string, { text: string; cls: string }> = {
  good: { text: "好", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  neutral: { text: "中立", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  bad: { text: "不好", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};

const PAGE_SIZE = 25;

function buildAdjudicateUrl(
  tab: AdjTab,
  groupId: number,
  page: number,
  sort: ShortCodeSort = ""
): string {
  const sp = new URLSearchParams();
  sp.set("tab", tab);
  if (groupId > 0) sp.set("group_id", String(groupId));
  if (page > 1) sp.set("page", String(page));
  if (sort) sp.set("sort", sort);
  return `/review/adjudicate?${sp.toString()}`;
}

function AdjudicateInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawTabParam = searchParams.get("tab");
  const explicitTab: AdjTab | null =
    rawTabParam === "pending" || rawTabParam === "disputes" || rawTabParam === "retired"
      ? rawTabParam
      : null;
  const rawGroup = Number(searchParams.get("group_id") || "0");
  const groupId = Number.isInteger(rawGroup) && rawGroup > 0 ? rawGroup : 0;
  const rawPage = Number(searchParams.get("page") || "1");
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const rawSortParam = searchParams.get("sort");
  const sort: ShortCodeSort =
    rawSortParam === "short_code_asc" || rawSortParam === "short_code_desc" ? rawSortParam : "";

  const [resolvedTab, setResolvedTab] = useState<AdjTab>(explicitTab || "disputes");
  const tab: AdjTab = explicitTab || resolvedTab;

  const updateQuery = useCallback(
    (nextTab: AdjTab, nextGroupId: number, nextPage: number, nextSort: ShortCodeSort = sort) => {
      setResolvedTab(nextTab);
      router.replace(buildAdjudicateUrl(nextTab, nextGroupId, nextPage, nextSort), { scroll: false });
    },
    [router, sort]
  );

  const toggleShortCodeSort = useCallback(() => {
    const nextSort: ShortCodeSort =
      sort === "" ? "short_code_asc" : sort === "short_code_asc" ? "short_code_desc" : "";
    updateQuery(tab, groupId, 1, nextSort);
  }, [sort, tab, groupId, updateQuery]);

  const currentListUrl = buildAdjudicateUrl(tab, groupId, page, sort);
  const fromParam = encodeURIComponent(currentListUrl);

  const [groups, setGroups] = useState<GroupStat[]>([]);
  const [items, setItems] = useState<AdjudicateItem[]>([]);
  const [filteredTotal, setFilteredTotal] = useState(0);
  const [disputeTotal, setDisputeTotal] = useState(0);
  const [pendingTotal, setPendingTotal] = useState(0);
  const [retiredTotal, setRetiredTotal] = useState(0);
  const [blockedTotal, setBlockedTotal] = useState(0);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const [blockedItems, setBlockedItems] = useState<BlockedStemItem[]>([]);
  const [blockedLoading, setBlockedLoading] = useState(false);

  const [users, setUsers] = useState<ActiveUser[]>([]);
  const [currentUserId, setCurrentUserId] = useState<number>(0);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [canLockRetire, setCanLockRetire] = useState(false);

  const [selectedPending, setSelectedPending] = useState<number[]>([]);
  const [selectedRetired, setSelectedRetired] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [sendBackTarget, setSendBackTarget] = useState<AdjudicateItem | null>(null);
  const [sendBackComment, setSendBackComment] = useState("");
  const [sendBackAssigneeId, setSendBackAssigneeId] = useState<number>(0);
  const [retireTarget, setRetireTarget] = useState<AdjudicateItem | null>(null);
  const [retireReasonType, setRetireReasonType] = useState<Exclude<RetireReasonType, "other">>("duplicate");
  const [retireReasonNote, setRetireReasonNote] = useState("");

  useEffect(() => {
    Promise.all([
      fetch("/api/auth/me").then((r) => r.json()),
      fetch("/api/dictionaries").then((r) => r.json()),
    ])
      .then(([me, dict]) => {
        const u = me.user;
        if (u) {
          setCurrentUserId(Number(u.id));
          setIsSuperAdmin(Boolean(u.is_super_admin));
          setCanLockRetire(hasPermission(u, "question:lock_retire"));
        }
        setUsers((dict.users || []).filter((x: ActiveUser) => x.is_active));
      })
      .catch(() => {});
  }, []);

  const pageReqSeqRef = useRef(0);
  const pageAbortRef = useRef<AbortController | null>(null);

  const loadPage = useCallback(async () => {
    const seq = ++pageReqSeqRef.current;
    pageAbortRef.current?.abort();
    const controller = new AbortController();
    pageAbortRef.current = controller;

    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("tab", explicitTab || "auto");
      params.set("page", String(page));
      params.set("page_size", String(PAGE_SIZE));
      if (groupId > 0) params.set("group_id", String(groupId));
      if (sort) params.set("sort", sort);

      const res = await fetch(`/api/reviews/adjudicate?${params.toString()}`, {
        signal: controller.signal,
      });
      const data = await res.json();
      if (seq !== pageReqSeqRef.current) return;
      if (!res.ok) throw new Error(data.error || "加载终审队列失败");
      const actualTab: AdjTab =
        data.tab === "pending" || data.tab === "retired" ? data.tab : "disputes";
      setResolvedTab(actualTab);
      setGroups(data.groups || []);
      setItems(data.items || []);
      setFilteredTotal(Number(data.filtered_total || 0));
      setDisputeTotal(Number(data.dispute_total || 0));
      setPendingTotal(Number(data.pending_total || 0));
      setRetiredTotal(Number(data.retired_total || 0));
      setBlockedTotal(Number(data.blocked_total || 0));
      setSelectedPending([]);
      setSelectedRetired([]);

      // 若当前页超出最新总页数（例如整页审批完），自动回退到上一页
      const maxPage = Math.max(1, Math.ceil(Number(data.filtered_total || 0) / PAGE_SIZE));
      if (page > maxPage) {
        updateQuery(actualTab, groupId, maxPage);
      }
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return;
      if (seq !== pageReqSeqRef.current) return;
      setFeedback({ type: "err", text: e instanceof Error ? e.message : "加载失败" });
    } finally {
      if (seq === pageReqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [explicitTab, groupId, page, sort, updateQuery]);

  const loadBlockedList = useCallback(async () => {
    setBlockedLoading(true);
    try {
      const res = await fetch("/api/reviews/adjudicate?mode=blocked");
      const data = await res.json();
      if (res.ok) {
        setBlockedItems(data.items || []);
        setBlockedTotal((data.items || []).length);
      }
    } finally {
      setBlockedLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPage();
  }, [loadPage]);

  useEffect(() => {
    if (blockedOpen && isSuperAdmin) {
      loadBlockedList();
    }
  }, [blockedOpen, isSuperAdmin, loadBlockedList]);

  async function runAction(
    action:
      | "approve"
      | "send_back"
      | "resolve_dispute"
      | "retire"
      | "restore_pending"
      | "restore_approved"
      | "delete_retired"
      | "unblock_stems",
    ids: number[],
    revisionComment = "",
    assignAuthorId?: number,
    retireOpts?: { reasonType: Exclude<RetireReasonType, "other">; note: string }
  ) {
    setFeedback(null);
    const payload: Record<string, unknown> =
      action === "unblock_stems"
        ? { action, blocked_ids: ids }
        : {
            action,
            question_ids: ids,
            revision_comment: revisionComment,
          };
    if (action === "send_back" && assignAuthorId && assignAuthorId > 0) {
      payload.assign_author_id = assignAuthorId;
    }
    if (action === "retire" && retireOpts) {
      payload.retire_reason_type = retireOpts.reasonType;
      payload.retire_reason_note = retireOpts.note;
    }
    const res = await fetch("/api/reviews/adjudicate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: data.error || "操作失败" });
      return false;
    }
    if (action === "delete_retired") {
      const skipped = Number(data.skipped_used || 0);
      const skippedCodes = Array.isArray(data.skipped_used_codes)
        ? data.skipped_used_codes.join("、")
        : "";
      const text =
        skipped > 0
          ? `已永久删除 ${data.affected} 道停用题（已自动加入防重导黑名单）；另有 ${skipped} 道（${skippedCodes}）曾出过正式试卷或试做，已自动跳过保护`
          : `已永久删除 ${data.affected} 道停用题，题干指纹已自动加入淘汰防重导黑名单`;
      setFeedback({ type: data.affected > 0 ? "ok" : "err", text });
      if (blockedOpen) loadBlockedList();
    } else if (action === "unblock_stems") {
      setFeedback({ type: "ok", text: `已从防重导黑名单移出 ${data.affected} 条记录` });
      await loadBlockedList();
      return true;
    } else {
      setFeedback({ type: "ok", text: `操作完成（影响 ${data.affected} 题）` });
    }
    window.dispatchEvent(new Event("sicert:refresh-nav-counts"));
    await loadPage();
    return true;
  }

  function openSendBack(item: AdjudicateItem) {
    const firstBad = item.reviews.find((r) => r.vote === "bad" && r.comment);
    setSendBackTarget(item);
    setSendBackComment(firstBad?.comment || "");
    setSendBackAssigneeId(item.author_id);
  }

  const totalPages = Math.max(1, Math.ceil(filteredTotal / PAGE_SIZE));
  const activeTabTotal =
    tab === "disputes" ? disputeTotal : tab === "pending" ? pendingTotal : retiredTotal;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">终审与分歧队列</h1>
          <p className="text-sm text-slate-500 mt-0.5">{TAB_HINT[tab]}</p>
        </div>

        <div className="flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-md text-xs">
          <button
            onClick={() => updateQuery("disputes", groupId, 1)}
            className={`px-3 py-1.5 rounded font-medium cursor-pointer ${
              tab === "disputes" ? "bg-rose-600 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            分歧待复核 ({disputeTotal})
          </button>
          <button
            onClick={() => updateQuery("pending", groupId, 1)}
            className={`px-3 py-1.5 rounded font-medium cursor-pointer ${
              tab === "pending" ? "bg-[#007a7c] text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            待审核队列 ({pendingTotal})
          </button>
          <button
            onClick={() => updateQuery("retired", groupId, 1)}
            title="已停用的题目不参与组卷，也不计入左侧红点待办角标"
            className={`px-3 py-1.5 rounded font-medium cursor-pointer ${
              tab === "retired" ? "bg-slate-700 text-white" : "text-slate-500 hover:bg-slate-100"
            }`}
          >
            已停用 ({retiredTotal})
          </button>
        </div>
      </div>

      {/* 7 大专业展示分组筛选胶囊 */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-slate-500 font-medium mr-1">专业分组：</span>
        <button
          type="button"
          onClick={() => updateQuery(tab, 0, 1)}
          className={`px-2.5 py-1 rounded-full border cursor-pointer transition-colors ${
            groupId === 0
              ? "bg-[#007a7c] text-white border-[#007a7c] font-medium"
              : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
          }`}
        >
          全部分组 ({activeTabTotal})
        </button>
        {groups.map((g) => {
          const cnt =
            tab === "disputes"
              ? g.dispute_count
              : tab === "pending"
              ? g.pending_count
              : g.retired_count;
          const active = groupId === g.id;
          return (
            <button
              key={g.id}
              type="button"
              onClick={() => updateQuery(tab, g.id, 1)}
              className={`px-2.5 py-1 rounded-full border cursor-pointer transition-colors ${
                active
                  ? "bg-[#007a7c] text-white border-[#007a7c] font-medium"
                  : cnt > 0
                  ? "bg-white text-slate-800 border-slate-300 hover:border-teal-400"
                  : "bg-slate-50 text-slate-400 border-slate-200 hover:bg-slate-100"
              }`}
            >
              {g.name} ({cnt})
            </button>
          );
        })}
        {tab === "disputes" && (
          <button
            type="button"
            onClick={toggleShortCodeSort}
            title={
              sort === "short_code_asc"
                ? "当前：按短编号升序（点击切换降序）"
                : sort === "short_code_desc"
                ? "当前：按短编号降序（点击恢复默认排序）"
                : "点击按短编号升序排序"
            }
            className={`ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-full border cursor-pointer transition-colors ${
              sort
                ? "bg-teal-50 text-[#007a7c] border-teal-300 font-medium"
                : "bg-white text-slate-600 border-slate-300 hover:border-teal-400"
            }`}
          >
            短编号排序
            {sort === "short_code_asc" ? (
              <ArrowUp className="w-3.5 h-3.5" />
            ) : sort === "short_code_desc" ? (
              <ArrowDown className="w-3.5 h-3.5" />
            ) : (
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
            )}
          </button>
        )}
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

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-slate-400">
          加载中...
        </div>
      ) : tab === "disputes" ? (
        items.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
            <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
            当前分组下无未消警的分歧差评题。
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((item) => (
              <div key={item.id} className="bg-white border border-rose-200 rounded-lg p-4 space-y-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <AlertTriangle className="w-4 h-4 text-rose-600" />
                      <Link
                        href={`/questions/${item.id}?from=${fromParam}`}
                        className="font-mono font-semibold text-sm text-[#007a7c] hover:underline"
                      >
                        {item.short_code}
                      </Link>
                      {REVIEW_STATUS_BADGE[item.review_status] && (
                        <span
                          className={`text-[11px] px-1.5 py-0.5 rounded border font-medium ${
                            REVIEW_STATUS_BADGE[item.review_status].cls
                          }`}
                        >
                          {REVIEW_STATUS_BADGE[item.review_status].label}
                        </span>
                      )}
                      <span className="text-xs px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        {item.group_name}
                      </span>
                      <span className="text-xs text-slate-500">
                        {item.subject_name} · {item.topic_name}
                      </span>
                      <span className="text-xs text-slate-500">提交人：{item.author_name}</span>
                    </div>
                    <div className="text-sm text-slate-900 mt-1.5">{item.stem}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 text-xs">
                    <button
                      onClick={() => openSendBack(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> 退回修改
                    </button>
                    <button
                      onClick={() => runAction("resolve_dispute", [item.id])}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" /> 消警保留
                    </button>
                    <button
                      onClick={() => {
                        setRetireTarget(item);
                        setRetireReasonType("defective");
                        setRetireReasonNote("");
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <Ban className="w-3.5 h-3.5" /> 停用
                    </button>
                  </div>
                </div>

                {/* 每位审阅人独立投票记录 */}
                <div className="bg-slate-50 rounded p-3 space-y-1.5 text-xs">
                  <div className="font-medium text-slate-600">
                    众评投票明细（好 {item.good_count} / 中 {item.neutral_count} / 差 {item.bad_count}）：
                  </div>
                  {item.reviews.map((rv, i) => {
                    const vm = VOTE_LABEL[rv.vote] || VOTE_LABEL.neutral;
                    return (
                      <div key={i} className="flex items-start justify-between gap-3">
                        <div>
                          <span className="font-medium text-slate-800 mr-2">{rv.reviewer_name}</span>
                          <span className={`px-1.5 py-0.5 rounded border mr-2 ${vm.cls}`}>
                            {vm.text}
                          </span>
                          <span className="text-slate-700">{rv.comment || "（无评语）"}</span>
                        </div>
                        <span className="text-slate-400 shrink-0 tabular-nums">
                          {new Date(rv.updated_at).toLocaleString("zh-CN")}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )
      ) : tab === "retired" ? (
        <div className="space-y-3">
          {isSuperAdmin && selectedRetired.length > 0 && (
            <div className="bg-slate-900 text-white rounded-lg px-4 py-2.5 flex items-center justify-between text-xs">
              <span>已勾选本页 {selectedRetired.length} 道已停用题目（仅删除未出过卷的题目，删除后不可恢复）</span>
              <button
                onClick={() => {
                  if (
                    confirm(
                      `确定永久删除勾选的 ${selectedRetired.length} 道已停用题目吗？\n删除后将彻底清除且不可恢复（曾出过试卷的题目会自动跳过保护）。`
                    )
                  ) {
                    runAction("delete_retired", selectedRetired);
                  }
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-rose-600 hover:bg-rose-500 font-medium cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> 批量永久删除
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
                <tr>
                  {isSuperAdmin && (
                    <th className="px-3 py-2.5 w-9">
                      <input
                        type="checkbox"
                        checked={items.length > 0 && selectedRetired.length === items.length}
                        onChange={() =>
                          setSelectedRetired(
                            selectedRetired.length === items.length ? [] : items.map((p) => p.id)
                          )
                        }
                      />
                    </th>
                  )}
                  <th className="px-3 py-2.5 w-36">
                    <button
                      type="button"
                      onClick={toggleShortCodeSort}
                      title={
                        sort === "short_code_asc"
                          ? "当前：短编号升序（点击切换降序）"
                          : sort === "short_code_desc"
                          ? "当前：短编号降序（点击恢复默认排序）"
                          : "点击按短编号升序排序"
                      }
                      className={`inline-flex items-center gap-1 cursor-pointer select-none hover:text-[#007a7c] ${
                        sort ? "text-[#007a7c] font-semibold" : ""
                      }`}
                    >
                      短编号
                      {sort === "short_code_asc" ? (
                        <ArrowUp className="w-3.5 h-3.5" />
                      ) : sort === "short_code_desc" ? (
                        <ArrowDown className="w-3.5 h-3.5" />
                      ) : (
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                  </th>
                  <th className="px-3 py-2.5">题干摘要</th>
                  <th className="px-3 py-2.5 w-52">产品 / 考点</th>
                  <th className="px-3 py-2.5 w-28">众评票数</th>
                  <th className="px-3 py-2.5 w-64 text-right">恢复 / 删除</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={isSuperAdmin ? 6 : 5} className="px-4 py-10 text-center text-slate-400">
                      当前分组下暂无已停用题目
                    </td>
                  </tr>
                ) : (
                  items.map((item) => (
                    <tr key={item.id} className="bg-slate-50/40 hover:bg-slate-100/60">
                      {isSuperAdmin && (
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            checked={selectedRetired.includes(item.id)}
                            onChange={() =>
                              setSelectedRetired((prev) =>
                                prev.includes(item.id)
                                  ? prev.filter((x) => x !== item.id)
                                  : [...prev, item.id]
                              )
                            }
                          />
                        </td>
                      )}
                      <td className="px-3 py-2.5 font-mono font-semibold text-slate-600">
                        <Link href={`/questions/${item.id}?from=${fromParam}`} className="hover:text-[#007a7c] hover:underline">
                          {item.short_code}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 max-w-lg">
                        <div className="line-clamp-2 line-through decoration-slate-400">{item.stem}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-2 flex-wrap">
                          <span>答案：{item.correct_answer} · 提交人：{item.author_name}</span>
                          {item.revision_comment && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                              停用原因：{parseRetireReason(item.revision_comment).display}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        <div className="font-medium">{item.subject_name}</div>
                        <div className="text-slate-400">{item.topic_name}</div>
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-500">
                        好{item.good_count} / 中{item.neutral_count} / 差{item.bad_count}
                      </td>
                      <td className="px-3 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                        {canLockRetire ? (
                          <>
                            <button
                              onClick={() => runAction("restore_pending", [item.id])}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 cursor-pointer"
                            >
                              <ArchiveRestore className="w-3 h-3" /> 恢复待审
                            </button>
                            <button
                              onClick={() => runAction("restore_approved", [item.id])}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                            >
                              恢复已审
                            </button>
                            {isSuperAdmin && (
                              <button
                                onClick={() => {
                                  if (
                                    confirm(
                                      `确定永久删除已停用题目 ${item.short_code} 吗？\n删除后将彻底清除且不可恢复。`
                                    )
                                  ) {
                                    runAction("delete_retired", [item.id]);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-300 bg-white text-rose-700 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" /> 删除
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-400">仅查看</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* 超级管理员：淘汰防重导黑名单折叠面板 */}
          {isSuperAdmin && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => setBlockedOpen((v) => !v)}
                className="w-full px-4 py-2.5 flex items-center justify-between text-xs hover:bg-slate-50 cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                  <ShieldAlert className="w-4 h-4 text-slate-500" />
                  淘汰防重导黑名单（{blockedTotal} 条）
                  <span className="font-normal text-slate-400">
                    — 永久删除停用题后自动留存题干指纹，防止后续重跑清洗或 Word 导入死灰复燃
                  </span>
                </span>
                {blockedOpen ? (
                  <ChevronUp className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                )}
              </button>
              {blockedOpen && (
                <div className="border-t border-slate-200">
                  {blockedLoading ? (
                    <div className="p-4 text-center text-xs text-slate-400">加载黑名单中...</div>
                  ) : blockedItems.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400">
                      暂无已删除淘汰题指纹记录
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto text-xs">
                      {blockedItems.map((b) => (
                        <div
                          key={b.id}
                          className="px-4 py-2 flex items-center justify-between gap-3 hover:bg-slate-50/70"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono font-semibold text-slate-600">
                                {b.original_short_code || "已删历史题"}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[11px]">
                                {parseRetireReason(b.reason_text).display ||
                                  RETIRE_REASON_LABEL[b.reason_type] ||
                                  "已淘汰"}
                              </span>
                              <span className="text-[11px] text-slate-400">
                                {b.blocked_by_name || "系统"} ·{" "}
                                {new Date(b.created_at).toLocaleDateString("zh-CN")}
                              </span>
                            </div>
                            <div className="text-slate-600 line-clamp-1 mt-0.5">{b.stem_preview}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (
                                confirm(
                                  `确定将「${b.original_short_code || "该题"}」移出防重导黑名单吗？移出后允许再次导入该题。`
                                )
                              ) {
                                runAction("unblock_stems", [b.id]);
                              }
                            }}
                            className="shrink-0 px-2.5 py-1 rounded border border-slate-300 text-slate-600 hover:bg-slate-100 cursor-pointer"
                          >
                            移出黑名单
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {selectedPending.length > 0 && (
            <div className="bg-slate-900 text-white rounded-lg px-4 py-2.5 flex items-center justify-between text-xs">
              <span>已勾选本页 {selectedPending.length} 道待审核题目</span>
              <button
                onClick={() => runAction("approve", selectedPending)}
                className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 font-medium cursor-pointer"
              >
                一键批量审核通过
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 w-9">
                    <input
                      type="checkbox"
                      checked={items.length > 0 && selectedPending.length === items.length}
                      onChange={() =>
                        setSelectedPending(
                          selectedPending.length === items.length ? [] : items.map((p) => p.id)
                        )
                      }
                    />
                  </th>
                  <th className="px-3 py-2.5 w-36">
                    <button
                      type="button"
                      onClick={toggleShortCodeSort}
                      title={
                        sort === "short_code_asc"
                          ? "当前：短编号升序（点击切换降序）"
                          : sort === "short_code_desc"
                          ? "当前：短编号降序（点击恢复默认排序）"
                          : "点击按短编号升序排序"
                      }
                      className={`inline-flex items-center gap-1 cursor-pointer select-none hover:text-[#007a7c] ${
                        sort ? "text-[#007a7c] font-semibold" : ""
                      }`}
                    >
                      短编号
                      {sort === "short_code_asc" ? (
                        <ArrowUp className="w-3.5 h-3.5" />
                      ) : sort === "short_code_desc" ? (
                        <ArrowDown className="w-3.5 h-3.5" />
                      ) : (
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                  </th>
                  <th className="px-3 py-2.5">题干摘要</th>
                  <th className="px-3 py-2.5 w-52">产品 / 考点</th>
                  <th className="px-3 py-2.5 w-28">众评票数</th>
                  <th className="px-3 py-2.5 w-36 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                      当前分组下暂无待审核题目
                    </td>
                  </tr>
                ) : (
                  items.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={selectedPending.includes(item.id)}
                          onChange={() =>
                            setSelectedPending((prev) =>
                              prev.includes(item.id)
                                ? prev.filter((x) => x !== item.id)
                                : [...prev, item.id]
                            )
                          }
                        />
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-[#007a7c]">
                        <Link href={`/questions/${item.id}?from=${fromParam}`} className="hover:underline">
                          {item.short_code}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 text-slate-800 max-w-lg">
                        <div className="line-clamp-2">{item.stem}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          答案：{item.correct_answer} · 提交人：{item.author_name}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-800">{item.subject_name}</div>
                        <div className="text-slate-500">{item.topic_name}</div>
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums">
                        <span className="text-emerald-700">好{item.good_count}</span> /{" "}
                        <span>中{item.neutral_count}</span> /{" "}
                        <span className="text-rose-600">差{item.bad_count}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right space-x-1.5">
                        <button
                          onClick={() => runAction("approve", [item.id])}
                          className="px-2 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                        >
                          通过
                        </button>
                        <button
                          onClick={() => openSendBack(item)}
                          className="px-2 py-1 rounded border border-rose-300 text-rose-700 hover:bg-rose-50 cursor-pointer"
                        >
                          退回
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 分页条（每页 25 题） */}
      {filteredTotal > 0 && (
        <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
          <div>
            第 <b className="text-slate-900">{page}</b> / {totalPages} 页（当前筛选共{" "}
            <b className="text-slate-900">{filteredTotal}</b> 条，每页 {PAGE_SIZE} 题）
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => updateQuery(tab, groupId, Math.max(1, page - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> 上一页
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => updateQuery(tab, groupId, Math.min(totalPages, page + 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              下一页 <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 停用原因弹窗（分歧队列停用） */}
      {retireTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 w-full max-w-lg p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              停用题目：{retireTarget.short_code}
            </h3>
            <p className="text-xs text-slate-500">
              停用后该题不再参与组卷，后续批量导入也将按此原因自动防重导拦截。
            </p>
            <div className="flex flex-wrap gap-1.5">
              {RETIRE_REASON_OPTIONS.map((opt) => {
                const active = retireReasonType === opt.type;
                return (
                  <button
                    key={opt.type}
                    type="button"
                    onClick={() => setRetireReasonType(opt.type)}
                    className={`px-3 py-1.5 rounded-full border text-xs cursor-pointer ${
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
            <input
              type="text"
              value={retireReasonNote}
              onChange={(e) => setRetireReasonNote(e.target.value)}
              placeholder="可选补充说明..."
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setRetireTarget(null)}
                className="px-4 py-1.5 rounded border border-slate-300 text-sm cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={async () => {
                  const ok = await runAction("retire", [retireTarget.id], "", undefined, {
                    reasonType: retireReasonType,
                    note: retireReasonNote,
                  });
                  if (ok) setRetireTarget(null);
                }}
                className="px-4 py-1.5 rounded bg-slate-800 text-white text-sm font-medium cursor-pointer"
              >
                确认停用
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 退回修改意见弹窗 */}
      {sendBackTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 w-full max-w-lg p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              退回修改：{sendBackTarget.short_code}
            </h3>
            <p className="text-xs text-slate-500">
              退回后该题将转为「待修改」并推送至所选负责老师的「待我修改」工作台。
            </p>
            {users.length > 0 && (
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">指派负责修改老师</label>
                <select
                  value={sendBackAssigneeId}
                  onChange={(e) => setSendBackAssigneeId(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.display_name}
                      {u.username ? ` (@${u.username})` : ""}
                      {u.id === sendBackTarget.author_id ? "（原提交人）" : ""}
                    </option>
                  ))}
                </select>
                {currentUserId > 0 && sendBackAssigneeId === currentUserId && (
                  <p className="text-[11px] text-amber-700">
                    提示：当前选中的是您本人；如需交给其他专业老师修改，请改选对应老师。
                  </p>
                )}
              </div>
            )}
            <textarea
              rows={3}
              value={sendBackComment}
              onChange={(e) => setSendBackComment(e.target.value)}
              placeholder="请写明具体问题或修改建议..."
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setSendBackTarget(null)}
                className="px-4 py-1.5 rounded border border-slate-300 text-sm cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={async () => {
                  const ok = await runAction(
                    "send_back",
                    [sendBackTarget.id],
                    sendBackComment,
                    sendBackAssigneeId !== sendBackTarget.author_id ? sendBackAssigneeId : undefined
                  );
                  if (ok) setSendBackTarget(null);
                }}
                className="px-4 py-1.5 rounded bg-rose-600 text-white text-sm font-medium cursor-pointer"
              >
                确认退回修改
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdjudicatePage() {
  return (
    <Suspense
      fallback={
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-slate-400">
          加载终审队列中...
        </div>
      }
    >
      <AdjudicateInner />
    </Suspense>
  );
}
