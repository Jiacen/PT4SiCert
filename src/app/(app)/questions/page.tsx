"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Plus,
  Lock,
  Unlock,
  Image as ImageIcon,
  UserCheck,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
} from "lucide-react";
import { hasPermission } from "@/lib/permissions";

interface QuestionListItem {
  id: number;
  short_code: string;
  subject_id: number;
  subject_name: string;
  topic_id: number;
  topic_name: string;
  question_type: "single" | "multiple" | "blank";
  difficulty: "easy" | "medium" | "hard";
  stem: string;
  correct_answer: string;
  author_name: string;
  review_status: string;
  is_locked: boolean;
  quality_summary: string;
  exposure_count: number;
  mutex_group_name: string | null;
  has_media: boolean;
  has_analysis: boolean;
  option_count: number;
  updated_at: string;
}

interface DictSubject {
  id: number;
  display_group_id: number;
  name: string;
  question_count: number;
}
interface DictTopic {
  id: number;
  subject_id: number;
  name: string;
}
interface DictUser {
  id: number;
  display_name: string;
  username: string;
}

const TYPE_LABEL: Record<string, string> = { single: "单选", multiple: "多选", blank: "填空" };
const DIFF_LABEL: Record<string, string> = { easy: "简单", medium: "普通", hard: "困难" };
const STATUS_META: Record<string, { label: string; cls: string }> = {
  approved: { label: "已审核", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  pending: { label: "待审核", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  draft: { label: "草稿", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  needs_revision: { label: "待修改", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  retired: { label: "已停用", cls: "bg-slate-200 text-slate-500 border-slate-300" },
};

const QUALITY_META: Record<string, { label: string; cls: string }> = {
  good: { label: "好", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  neutral: { label: "中立", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  bad: { label: "不好", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};

export default function QuestionsPage() {
  const [items, setItems] = useState<QuestionListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [loading, setLoading] = useState(true);

  const [subjects, setSubjects] = useState<DictSubject[]>([]);
  const [topics, setTopics] = useState<DictTopic[]>([]);
  const [users, setUsers] = useState<DictUser[]>([]);

  // Filters
  const [q, setQ] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [topicId, setTopicId] = useState("");
  const [questionType, setQuestionType] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [reviewStatus, setReviewStatus] = useState("");
  const [qualitySummary, setQualitySummary] = useState("");
  const [hasMedia, setHasMedia] = useState(false);

  // Batch selection & permissions
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [batchAuthorId, setBatchAuthorId] = useState<number>(0);
  const [batchDifficulty, setBatchDifficulty] = useState<"easy" | "medium" | "hard">("medium");
  const [perms, setPerms] = useState({ canCreate: false, canManage: false, canLock: false });
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    Promise.all([
      fetch("/api/dictionaries").then((r) => r.json()),
      fetch("/api/auth/me").then((r) => r.json()),
    ]).then(([d, me]) => {
      setSubjects(d.subjects || []);
      setTopics(d.topics || []);
      setUsers(d.users || []);
      if (d.users?.length > 0) setBatchAuthorId(d.users[0].id);
      const u = me.user;
      setPerms({
        canCreate: hasPermission(u, "question:create_own"),
        canManage: hasPermission(u, "question:edit_any") || hasPermission(u, "review:adjudicate"),
        canLock: hasPermission(u, "question:lock_retire"),
      });
    });
  }, []);

  const filteredTopics = useMemo(
    () => (subjectId ? topics.filter((t) => t.subject_id === Number(subjectId)) : []),
    [topics, subjectId]
  );

  const loadQuestions = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("page_size", String(pageSize));
    if (q.trim()) params.set("q", q.trim());
    if (subjectId) params.set("subject_id", subjectId);
    if (topicId) params.set("topic_id", topicId);
    if (questionType) params.set("question_type", questionType);
    if (difficulty) params.set("difficulty", difficulty);
    if (reviewStatus) params.set("review_status", reviewStatus);
    if (qualitySummary) params.set("quality_summary", qualitySummary);
    if (hasMedia) params.set("has_media", "true");

    try {
      const res = await fetch(`/api/questions?${params.toString()}`, {
        signal: controller.signal,
      });
      const data = await res.json();
      if (seq !== reqSeqRef.current) return;
      setItems(data.items || []);
      setTotal(data.total || 0);
      setSelectedIds([]);
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [page, q, subjectId, topicId, questionType, difficulty, reviewStatus, qualitySummary, hasMedia]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadQuestions();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadQuestions]);

  function toggleAll() {
    if (selectedIds.length === items.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map((x) => x.id));
    }
  }

  function toggleOne(id: number) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function runBatch(payload: Record<string, unknown>, okMsg: string) {
    setFeedback(null);
    const res = await fetch("/api/questions/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: data.error || "批量操作失败" });
      return;
    }
    const skippedNote =
      typeof data.skipped_locked === "number" && data.skipped_locked > 0
        ? `；另有 ${data.skipped_locked} 道已锁定题已跳过`
        : "";
    setFeedback({ type: "ok", text: `${okMsg}（影响 ${data.affected} 题${skippedNote}）` });
    await loadQuestions();
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">题库管理</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            支持短编号（如 Q-S1200-0001）与全文秒查、多维筛选、批量指派提交人与锁定防误改
          </p>
        </div>
        {perms.canCreate && (
          <Link
            href="/questions/new"
            className="inline-flex items-center gap-1.5 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white px-4 py-2 text-sm font-medium"
          >
            <Plus className="w-4 h-4" /> 在线出题 (Ctrl+V 贴图)
          </Link>
        )}
      </div>

      {/* 筛选栏 */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="输入短编号（如 Q-G120-0001）、题干关键词、旧子知识点或外部供稿人秒查..."
              className="w-full rounded border border-slate-300 pl-9 pr-3 py-1.5 text-sm focus:border-[#007a7c] focus:outline-none"
            />
          </div>

          <select
            value={subjectId}
            onChange={(e) => {
              setSubjectId(e.target.value);
              setTopicId("");
              setPage(1);
            }}
            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm max-w-56"
          >
            <option value="">全部产品 ({subjects.length})</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.question_count})
              </option>
            ))}
          </select>

          <select
            value={topicId}
            disabled={!subjectId}
            onChange={(e) => {
              setTopicId(e.target.value);
              setPage(1);
            }}
            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm max-w-56 disabled:bg-slate-100"
          >
            <option value="">全部一级考点</option>
            {filteredTopics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={questionType}
            onChange={(e) => {
              setQuestionType(e.target.value);
              setPage(1);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1"
          >
            <option value="">全部题型</option>
            <option value="single">单选题</option>
            <option value="multiple">多选题</option>
            <option value="blank">填空题</option>
          </select>

          <select
            value={difficulty}
            onChange={(e) => {
              setDifficulty(e.target.value);
              setPage(1);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1"
          >
            <option value="">全部难度</option>
            <option value="easy">简单</option>
            <option value="medium">普通</option>
            <option value="hard">困难</option>
          </select>

          <select
            value={reviewStatus}
            onChange={(e) => {
              setReviewStatus(e.target.value);
              setPage(1);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1"
          >
            <option value="">全部审核状态</option>
            <option value="approved">已审核</option>
            <option value="pending">待审核</option>
            <option value="needs_revision">待修改</option>
            <option value="draft">草稿</option>
            <option value="retired">已停用</option>
          </select>

          <select
            value={qualitySummary}
            onChange={(e) => {
              setQualitySummary(e.target.value);
              setPage(1);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1"
          >
            <option value="">全部质量评价</option>
            <option value="good">好</option>
            <option value="neutral">中立</option>
            <option value="bad">不好</option>
          </select>

          <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={hasMedia}
              onChange={(e) => {
                setHasMedia(e.target.checked);
                setPage(1);
              }}
              className="rounded border-slate-300 text-[#007a7c]"
            />
            仅看含配图题
          </label>

          <div className="ml-auto text-slate-500 tabular-nums">
            共命中 <span className="font-semibold text-slate-900">{total}</span> 道题
          </div>
        </div>
      </div>

      {/* 批量操作条（仅对有管理/锁定权限的账号展示） */}
      {(perms.canManage || perms.canLock) && (selectedIds.length > 0 || (perms.canManage && subjectId)) && (
        <div className="bg-slate-900 text-white rounded-lg px-4 py-2.5 flex flex-wrap items-center gap-2.5 text-xs">
          <span className="font-medium">
            {selectedIds.length > 0
              ? `已勾选 ${selectedIds.length} 题`
              : "可按当前筛选产品一键批量指派提交人"}
          </span>

          {perms.canManage && (
            <div className="flex items-center gap-1.5 ml-1">
              <select
                value={batchAuthorId}
                onChange={(e) => setBatchAuthorId(Number(e.target.value))}
                className="rounded bg-slate-800 border border-slate-700 px-2 py-1 text-xs text-white"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.display_name} (@{u.username})
                  </option>
                ))}
              </select>
              <button
                onClick={() =>
                  runBatch(
                    selectedIds.length > 0
                      ? { action: "reassign_author", question_ids: selectedIds, author_id: batchAuthorId }
                      : { action: "reassign_author", subject_id: Number(subjectId), author_id: batchAuthorId },
                    "已批量指派提交人"
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#007a7c] hover:bg-[#009999] cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5" />
                {selectedIds.length > 0 ? "指派勾选题目" : "指派当前产品全量题"}
              </button>
            </div>
          )}

          {selectedIds.length > 0 && perms.canManage && (
            <div className="flex items-center gap-1.5 border-l border-slate-700 pl-2.5">
              <select
                value={batchDifficulty}
                onChange={(e) => setBatchDifficulty(e.target.value as "easy" | "medium" | "hard")}
                className="rounded bg-slate-800 border border-slate-700 px-2 py-1 text-xs text-white"
              >
                <option value="easy">简单</option>
                <option value="medium">普通</option>
                <option value="hard">困难</option>
              </select>
              <button
                onClick={() =>
                  runBatch(
                    { action: "set_difficulty", question_ids: selectedIds, difficulty: batchDifficulty },
                    `已修改难度为「${DIFF_LABEL[batchDifficulty]}」`
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-sky-700 hover:bg-sky-600 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" /> 修改难度
              </button>
            </div>
          )}

          {selectedIds.length > 0 && (
            <>
              {perms.canLock && (
                <>
                  <button
                    onClick={() =>
                      runBatch(
                        { action: "set_locked", question_ids: selectedIds, is_locked: true },
                        "已批量锁定"
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-700 hover:bg-slate-600 cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" /> 锁定
                  </button>
                  <button
                    onClick={() =>
                      runBatch(
                        { action: "set_locked", question_ids: selectedIds, is_locked: false },
                        "已批量解锁"
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-700 hover:bg-slate-600 cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5" /> 解锁
                  </button>
                </>
              )}
              {perms.canManage && (
                <button
                  onClick={() =>
                    runBatch(
                      { action: "set_status", question_ids: selectedIds, review_status: "approved" },
                      "已批量设为已审核"
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-600 cursor-pointer"
                >
                  <CheckCircle className="w-3.5 h-3.5" /> 批量通过
                </button>
              )}
            </>
          )}
        </div>
      )}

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

      {/* 题目表格 */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-left text-slate-600 text-xs">
            <tr>
              {(perms.canManage || perms.canLock) && (
                <th className="px-3 py-2.5 w-9">
                  <input
                    type="checkbox"
                    checked={items.length > 0 && selectedIds.length === items.length}
                    onChange={toggleAll}
                  />
                </th>
              )}
              <th className="px-3 py-2.5 w-36 font-medium">短编号</th>
              <th className="px-3 py-2.5 font-medium">题干摘要</th>
              <th className="px-3 py-2.5 w-52 font-medium">产品 / 一级考点</th>
              <th className="px-3 py-2.5 w-24 font-medium">题型 / 难度</th>
              <th className="px-3 py-2.5 w-32 font-medium">状态 / 质量</th>
              <th className="px-3 py-2.5 w-28 font-medium">提交人</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                  正在检索题库...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                  当前筛选条件下暂无题目
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const st = STATUS_META[item.review_status] || {
                  label: item.review_status,
                  cls: "bg-slate-100 text-slate-600 border-slate-200",
                };
                return (
                  <tr key={item.id} className="hover:bg-slate-50/80">
                    {(perms.canManage || perms.canLock) && (
                      <td className="px-3 py-2.5 align-top">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(item.id)}
                          onChange={() => toggleOne(item.id)}
                        />
                      </td>
                    )}
                    <td className="px-3 py-2.5 align-top">
                      <Link
                        href={`/questions/${item.id}`}
                        className="font-mono text-xs font-semibold text-[#007a7c] hover:underline block"
                      >
                        {item.short_code}
                      </Link>
                      <div className="flex items-center gap-1 mt-1">
                        {item.is_locked && (
                          <span
                            title="已锁定防误改"
                            className="inline-flex items-center text-[10px] px-1 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200"
                          >
                            <Lock className="w-2.5 h-2.5 mr-0.5" /> 锁
                          </span>
                        )}
                        {item.has_media && (
                          <span
                            title="含私有配图"
                            className="inline-flex items-center text-[10px] px-1 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200"
                          >
                            <ImageIcon className="w-2.5 h-2.5 mr-0.5" /> 图
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 align-top max-w-lg">
                      <Link
                        href={`/questions/${item.id}`}
                        className="text-slate-900 hover:text-[#007a7c] line-clamp-2 leading-snug block"
                      >
                        {item.stem}
                      </Link>
                      <div className="text-[11px] text-slate-400 mt-1 flex items-center gap-3">
                        <span>答案：{item.correct_answer}</span>
                        {item.question_type !== "blank" && <span>{item.option_count} 选项</span>}
                        {item.has_analysis && <span className="text-teal-600">含解析</span>}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 align-top text-xs">
                      <div className="font-medium text-slate-800">{item.subject_name}</div>
                      <div className="text-slate-500 mt-0.5">{item.topic_name}</div>
                    </td>
                    <td className="px-3 py-2.5 align-top text-xs">
                      <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 mr-1">
                        {TYPE_LABEL[item.question_type]}
                      </span>
                      <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                        {DIFF_LABEL[item.difficulty]}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-top text-xs space-x-1">
                      <span className={`inline-block px-1.5 py-0.5 rounded border ${st.cls}`}>
                        {st.label}
                      </span>
                      {(() => {
                        const qm = QUALITY_META[item.quality_summary] || QUALITY_META.neutral;
                        return (
                          <span className={`inline-block px-1.5 py-0.5 rounded border ${qm.cls}`}>
                            {qm.label}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="px-3 py-2.5 align-top text-xs text-slate-600">
                      {item.author_name}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* 分页 */}
      <div className="flex items-center justify-between text-xs text-slate-600">
        <div>
          第 {page} / {totalPages} 页（共 {total} 条）
        </div>
        <div className="flex items-center gap-2">
          <button
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-300 bg-white disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" /> 上一页
          </button>
          <button
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-300 bg-white disabled:opacity-40 cursor-pointer"
          >
            下一页 <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
