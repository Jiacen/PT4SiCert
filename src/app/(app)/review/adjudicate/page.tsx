"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  ShieldCheck,
  Ban,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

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
  author_name: string;
  good_count: number;
  neutral_count: number;
  bad_count: number;
  quality_summary: string;
  reviews: VoteEntry[];
}

interface GroupStat {
  id: number;
  name: string;
  dispute_count: number;
  pending_count: number;
}

const VOTE_LABEL: Record<string, { text: string; cls: string }> = {
  good: { text: "好", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  neutral: { text: "中立", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  bad: { text: "不好", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};

const PAGE_SIZE = 25;

function buildAdjudicateUrl(tab: "disputes" | "pending", groupId: number, page: number): string {
  const sp = new URLSearchParams();
  sp.set("tab", tab);
  if (groupId > 0) sp.set("group_id", String(groupId));
  if (page > 1) sp.set("page", String(page));
  return `/review/adjudicate?${sp.toString()}`;
}

function AdjudicateInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const tab: "disputes" | "pending" =
    searchParams.get("tab") === "pending" ? "pending" : "disputes";
  const rawGroup = Number(searchParams.get("group_id") || "0");
  const groupId = Number.isInteger(rawGroup) && rawGroup > 0 ? rawGroup : 0;
  const rawPage = Number(searchParams.get("page") || "1");
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;

  const updateQuery = useCallback(
    (nextTab: "disputes" | "pending", nextGroupId: number, nextPage: number) => {
      router.replace(buildAdjudicateUrl(nextTab, nextGroupId, nextPage), { scroll: false });
    },
    [router]
  );

  const currentListUrl = buildAdjudicateUrl(tab, groupId, page);
  const fromParam = encodeURIComponent(currentListUrl);

  const [groups, setGroups] = useState<GroupStat[]>([]);
  const [items, setItems] = useState<AdjudicateItem[]>([]);
  const [filteredTotal, setFilteredTotal] = useState(0);
  const [disputeTotal, setDisputeTotal] = useState(0);
  const [pendingTotal, setPendingTotal] = useState(0);

  const [selectedPending, setSelectedPending] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [sendBackTarget, setSendBackTarget] = useState<AdjudicateItem | null>(null);
  const [sendBackComment, setSendBackComment] = useState("");

  const loadPage = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("tab", tab);
      params.set("page", String(page));
      params.set("page_size", String(PAGE_SIZE));
      if (groupId > 0) params.set("group_id", String(groupId));

      const res = await fetch(`/api/reviews/adjudicate?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "加载终审队列失败");
      setGroups(data.groups || []);
      setItems(data.items || []);
      setFilteredTotal(Number(data.filtered_total || 0));
      setDisputeTotal(Number(data.dispute_total || 0));
      setPendingTotal(Number(data.pending_total || 0));
      setSelectedPending([]);

      // 若当前页超出最新总页数（例如整页审批完），自动回退到上一页
      const maxPage = Math.max(1, Math.ceil(Number(data.filtered_total || 0) / PAGE_SIZE));
      if (page > maxPage) {
        updateQuery(tab, groupId, maxPage);
      }
    } catch (e) {
      setFeedback({ type: "err", text: e instanceof Error ? e.message : "加载失败" });
    } finally {
      setLoading(false);
    }
  }, [tab, groupId, page, updateQuery]);

  useEffect(() => {
    loadPage();
  }, [loadPage]);

  async function runAction(
    action: "approve" | "send_back" | "resolve_dispute" | "retire",
    ids: number[],
    revisionComment = ""
  ) {
    setFeedback(null);
    const res = await fetch("/api/reviews/adjudicate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        question_ids: ids,
        revision_comment: revisionComment,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: data.error || "操作失败" });
      return false;
    }
    setFeedback({ type: "ok", text: `终审操作完成（影响 ${data.affected} 题）` });
    window.dispatchEvent(new Event("sicert:refresh-nav-counts"));
    await loadPage();
    return true;
  }

  function openSendBack(item: AdjudicateItem) {
    const firstBad = item.reviews.find((r) => r.vote === "bad" && r.comment);
    setSendBackTarget(item);
    setSendBackComment(firstBad?.comment || "");
  }

  const totalPages = Math.max(1, Math.ceil(filteredTotal / PAGE_SIZE));
  const activeTabTotal = tab === "disputes" ? disputeTotal : pendingTotal;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">终审与分歧队列</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            按 7 大专业方向分组筛选，每页 25 题集中裁决分歧差评与批量审批待审新题
          </p>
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
          const cnt = tab === "disputes" ? g.dispute_count : g.pending_count;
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
                        if (confirm(`确定停用题目 ${item.short_code} 吗？`)) {
                          runAction("retire", [item.id]);
                        }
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
                  <th className="px-3 py-2.5 w-32">短编号</th>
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

      {/* 退回修改意见弹窗 */}
      {sendBackTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 w-full max-w-lg p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              退回修改：{sendBackTarget.short_code}
            </h3>
            <p className="text-xs text-slate-500">
              退回后该题将转为「待修改」并推送至提交人（{sendBackTarget.author_name}）的「待我修改」工作台。
            </p>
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
                  const ok = await runAction("send_back", [sendBackTarget.id], sendBackComment);
                  if (ok) setSendBackTarget(null);
                }}
                className="px-4 py-1.5 rounded bg-rose-600 text-white text-sm font-medium cursor-pointer"
              >
                确认退回给提交人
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
