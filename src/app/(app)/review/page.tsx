"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Eye,
  EyeOff,
  ThumbsUp,
  MinusCircle,
  ThumbsDown,
  Clock,
  CheckCircle2,
  XCircle,
  SkipForward,
  ExternalLink,
} from "lucide-react";
import { hasPermission } from "@/lib/permissions";

interface ReviewOption {
  option_label: string;
  option_text: string;
  media_id: number | null;
}

interface ReviewQuestion {
  id: number;
  short_code: string;
  subject_id: number;
  subject_name: string;
  topic_id: number;
  topic_name: string;
  question_type: "single" | "multiple" | "blank";
  difficulty: "easy" | "medium" | "hard";
  stem: string;
  stem_media_ids: number[];
  correct_answer: string;
  analysis: string;
  analysis_media_ids: number[];
  review_status: string;
  is_locked?: boolean;
  good_count: number;
  neutral_count: number;
  bad_count: number;
  quality_summary: string;
  content_version?: number;
  author_id?: number;
  author_name: string;
  is_assigned_to_me?: boolean;
  my_vote: string | null;
  my_comment: string | null;
  options: ReviewOption[];
}

interface DictGroup {
  id: number;
  name: string;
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

const TYPE_LABEL: Record<string, string> = { single: "单选题", multiple: "多选题", blank: "填空题" };
const DIFF_LABEL: Record<string, string> = { easy: "简单", medium: "普通", hard: "困难" };
const STATUS_LABEL: Record<string, string> = { pending: "待审核", approved: "已审核" };

export default function CrowdReviewPage() {
  const [displayGroups, setDisplayGroups] = useState<DictGroup[]>([]);
  const [subjects, setSubjects] = useState<DictSubject[]>([]);
  const [topics, setTopics] = useState<DictTopic[]>([]);
  const [canAdjudicate, setCanAdjudicate] = useState(false);
  const [canDirectEditDifficulty, setCanDirectEditDifficulty] = useState(false);
  const [canCreateOwn, setCanCreateOwn] = useState(false);
  const [canViewQuestions, setCanViewQuestions] = useState(false);

  // Filters
  const [groupId, setGroupId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [topicId, setTopicId] = useState("");
  const [reviewStatus, setReviewStatus] = useState("all_active");
  const [unvotedOnly, setUnvotedOnly] = useState(true);
  const [assignedToMe, setAssignedToMe] = useState(false);

  // Queue state
  const [queue, setQueue] = useState<ReviewQuestion[]>([]);
  const [totalRemaining, setTotalRemaining] = useState(0);
  const [excludedOwnCount, setExcludedOwnCount] = useState(0);
  const [idx, setIdx] = useState(0);
  const [loading, setLoading] = useState(true);

  // Mode & per-question state
  const [blindMode, setBlindMode] = useState(true);
  const [revealed, setRevealed] = useState(false);
  const [pickedLetters, setPickedLetters] = useState<string[]>([]);
  const [blankInput, setBlankInput] = useState("");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [badMode, setBadMode] = useState(false);
  const [comment, setComment] = useState("");
  const [pickedDifficulty, setPickedDifficulty] = useState<"" | "easy" | "medium" | "hard">("");
  const [alsoAdjudicate, setAlsoAdjudicate] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("sicert_review_also_adjudicate");
      if (saved === "1") setAlsoAdjudicate(true);
    } catch {
      // ignore storage errors
    }
  }, []);

  function toggleAlsoAdjudicate(checked: boolean) {
    setAlsoAdjudicate(checked);
    try {
      window.localStorage.setItem("sicert_review_also_adjudicate", checked ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<string>("");
  const [errMsg, setErrMsg] = useState("");
  const startTimeRef = useRef<number>(Date.now());
  const queueReqSeqRef = useRef<number>(0);
  const queueAbortRef = useRef<AbortController | null>(null);
  const editedInNewTabRef = useRef<boolean>(false);

  useEffect(() => {
    Promise.all([fetch("/api/dictionaries").then((r) => r.json()), fetch("/api/auth/me").then((r) => r.json())]).then(
      ([d, me]) => {
        setDisplayGroups(d.display_groups || []);
        setSubjects(d.subjects || []);
        setTopics(d.topics || []);
        const u = me.user;
        setCanAdjudicate(hasPermission(u, "review:adjudicate"));
        setCanDirectEditDifficulty(
          hasPermission(u, "review:adjudicate") || hasPermission(u, "question:edit_any")
        );
        setCanCreateOwn(hasPermission(u, "question:create_own"));
        setCanViewQuestions(hasPermission(u, "question:view_all"));
      }
    );
  }, []);

  const filteredSubjects = useMemo(
    () =>
      subjects.filter(
        (s) => s.question_count > 0 && (!groupId || s.display_group_id === Number(groupId))
      ),
    [subjects, groupId]
  );

  const filteredTopics = useMemo(
    () => (subjectId ? topics.filter((t) => t.subject_id === Number(subjectId)) : []),
    [topics, subjectId]
  );

  const loadQueue = useCallback(async () => {
    const reqSeq = ++queueReqSeqRef.current;
    queueAbortRef.current?.abort();
    const controller = new AbortController();
    queueAbortRef.current = controller;

    setLoading(true);
    setErrMsg("");
    const params = new URLSearchParams();
    params.set("review_status", reviewStatus);
    params.set("unvoted_only", String(unvotedOnly));
    if (assignedToMe) params.set("assigned_to_me", "true");
    params.set("limit", "25");
    if (groupId) params.set("group_id", groupId);
    if (subjectId) params.set("subject_id", subjectId);
    if (topicId) params.set("topic_id", topicId);

    try {
      const res = await fetch(`/api/reviews/queue?${params.toString()}`, {
        signal: controller.signal,
      });
      const data = await res.json();
      if (reqSeq !== queueReqSeqRef.current) return;
      if (!res.ok) throw new Error(data.error || "加载审阅队列失败");
      setQueue(data.items || []);
      setTotalRemaining(Number(data.total_remaining ?? (data.items || []).length));
      setExcludedOwnCount(Number(data.excluded_own_count || 0));
      setIdx(0);
      resetQuestionState();
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return;
      if (reqSeq !== queueReqSeqRef.current) return;
      setErrMsg(e instanceof Error ? e.message : "加载失败");
    } finally {
      if (reqSeq === queueReqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [groupId, subjectId, topicId, reviewStatus, unvotedOnly, assignedToMe]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    const onFocus = () => {
      if (editedInNewTabRef.current) {
        editedInNewTabRef.current = false;
        loadQueue();
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadQueue]);

  function resetQuestionState() {
    setRevealed(false);
    setPickedLetters([]);
    setBlankInput("");
    setElapsedSec(0);
    setBadMode(false);
    setComment("");
    setPickedDifficulty("");
    startTimeRef.current = Date.now();
  }

  const current = queue[idx] || null;
  const isRevealed = !blindMode || revealed;

  function togglePick(lbl: string) {
    if (!current || isRevealed) return;
    if (current.question_type === "single") {
      setPickedLetters([lbl]);
    } else {
      setPickedLetters((prev) =>
        prev.includes(lbl) ? prev.filter((x) => x !== lbl) : [...prev, lbl].sort()
      );
    }
  }

  function handleRevealAnswer() {
    setElapsedSec(Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000)));
    setRevealed(true);
  }

  const userBlindAnswer = current
    ? current.question_type === "blank"
      ? blankInput.trim()
      : [...pickedLetters].sort().join("")
    : "";

  const isBlindCorrect = useMemo(() => {
    if (!current || !blindMode || !revealed || !userBlindAnswer) return null;
    if (current.question_type === "blank") {
      const expectedParts = current.correct_answer.split("|").map((p) => p.split("&&").map((s) => s.trim().toLowerCase()));
      const actualParts = userBlindAnswer.split("|").map((s) => s.trim().toLowerCase());
      if (expectedParts.length !== actualParts.length) return false;
      return expectedParts.every((syns, i) => syns.includes(actualParts[i]));
    }
    return userBlindAnswer.toUpperCase() === current.correct_answer.toUpperCase();
  }, [current, blindMode, revealed, userBlindAnswer]);

  async function submitVote(vote: "good" | "neutral" | "bad") {
    if (!current) return;
    setErrMsg("");
    if (vote === "bad" && !comment.trim()) {
      setBadMode(true);
      setErrMsg("点「不好」时请先填写一句具体的修改或问题意见");
      return;
    }

    const sec = revealed
      ? elapsedSec
      : Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
    const adjudicateAction =
      canAdjudicate && alsoAdjudicate
        ? vote === "bad"
          ? "send_back"
          : "approve"
        : "none";

    const submittedQueueSeq = queueReqSeqRef.current;
    setSubmitting(true);
    try {
      const res = await fetch("/api/reviews/vote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question_id: current.id,
          vote,
          comment: comment.trim(),
          blind_answer: blindMode && userBlindAnswer ? userBlindAnswer : null,
          is_blind_correct: isBlindCorrect,
          question_content_version: current.content_version,
          elapsed_seconds: sec,
          adjudicate_action: adjudicateAction,
          suggested_difficulty:
            pickedDifficulty && pickedDifficulty !== current.difficulty ? pickedDifficulty : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (submittedQueueSeq !== queueReqSeqRef.current) return;
        throw new Error(data.error || "提交投票失败");
      }

      window.dispatchEvent(new Event("sicert:refresh-nav-counts"));
      if (submittedQueueSeq !== queueReqSeqRef.current) return;

      const lbl = vote === "good" ? "好" : vote === "bad" ? "不好（已标分歧）" : "中立";
      const diffNote = data.difficulty_changed
        ? ` · 难度已更新为「${DIFF_LABEL[data.difficulty]}」`
        : pickedDifficulty && pickedDifficulty !== current.difficulty
        ? ` · 已附带难度建议「${DIFF_LABEL[pickedDifficulty]}」`
        : "";
      setToast(`已提交 ${current.short_code} 众评：${lbl}${diffNote}`);
      setTimeout(() => setToast(""), 2500);

      if (idx + 1 < queue.length) {
        setIdx(idx + 1);
        if (unvotedOnly) {
          setTotalRemaining((n) => Math.max(0, n - 1));
        }
        resetQuestionState();
      } else {
        await loadQueue();
      }
    } catch (e) {
      if (submittedQueueSeq === queueReqSeqRef.current) {
        setErrMsg(e instanceof Error ? e.message : "提交失败");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">一屏一题 · 做题式众评审阅</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            每人每题独立 1 票（好 / 中立 / 不好），互不覆盖；出现差评自动推入管理员分歧复核队列
          </p>
        </div>

        <button
          type="button"
          onClick={() => setBlindMode((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-medium cursor-pointer ${
            blindMode
              ? "border-[#007a7c] bg-teal-50 text-[#005c5e]"
              : "border-slate-300 bg-white text-slate-700"
          }`}
        >
          {blindMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          {blindMode ? "当前：盲做模式（先做再揭晓）" : "当前：明答快审模式"}
        </button>
      </div>

      {/* 队列筛选栏 */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center gap-2 text-xs">
        <select
          value={groupId}
          onChange={(e) => {
            setGroupId(e.target.value);
            setSubjectId("");
            setTopicId("");
          }}
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 max-w-48"
        >
          <option value="">全部专业分组 (7)</option>
          {displayGroups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>

        <select
          value={subjectId}
          onChange={(e) => {
            setSubjectId(e.target.value);
            setTopicId("");
          }}
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 max-w-52"
        >
          <option value="">全部产品</option>
          {filteredSubjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.question_count})
            </option>
          ))}
        </select>

        <select
          value={topicId}
          disabled={!subjectId}
          onChange={(e) => setTopicId(e.target.value)}
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 max-w-52 disabled:bg-slate-100"
        >
          <option value="">全部一级考点</option>
          {filteredTopics.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>

        <select
          value={reviewStatus}
          onChange={(e) => setReviewStatus(e.target.value)}
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
        >
          <option value="all_active">待审核 + 已审核（待审优先）</option>
          <option value="pending">仅审「待审核」新题</option>
          <option value="approved">仅巡检「已审核」老题</option>
        </select>

        <label className="inline-flex items-center gap-1.5 px-2 py-1 cursor-pointer">
          <input
            type="checkbox"
            checked={unvotedOnly}
            onChange={(e) => setUnvotedOnly(e.target.checked)}
          />
          仅看我尚未评价的题
        </label>

        <label
          title="仅展示管理员指派给您负责维护/审校的题目"
          className="inline-flex items-center gap-1.5 px-2 py-1 cursor-pointer"
        >
          <input
            type="checkbox"
            checked={assignedToMe}
            onChange={(e) => setAssignedToMe(e.target.checked)}
          />
          仅看指派给我的题
        </label>

        <div className="ml-auto text-slate-500 tabular-nums">
          {queue.length > 0 ? (
            totalRemaining > queue.length ? (
              <>
                本批第 <b className="text-slate-800">{idx + 1}</b> / {queue.length} 题 · 共剩{" "}
                <b className="text-[#007a7c]">{totalRemaining}</b> 题
              </>
            ) : (
              <>
                队列进度：<b className="text-slate-800">{idx + 1}</b> / {queue.length}
              </>
            )
          ) : (
            "队列进度：0 / 0"
          )}
        </div>
      </div>

      {toast && (
        <div className="rounded border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
          {toast}
        </div>
      )}
      {errMsg && (
        <div className="rounded border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-700">
          {errMsg}
        </div>
      )}

      {/* 一屏一题主卡片 */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-slate-400">
          正在加载审阅队列...
        </div>
      ) : !current ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-2">
          <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
          <div className="text-base font-medium text-slate-800">当前筛选条件下暂无待评题目</div>
          <p className="text-xs text-slate-500">
            可切换产品、状态或调整上方勾选项继续巡检。
          </p>
          {excludedOwnCount > 0 && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-1.5 inline-block mt-1">
              提示：当前筛选下另有 {excludedOwnCount} 道题为您亲手新建或导入，按防自评规则已自动跳过（需由其他老师评审）。
            </p>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          {/* 顶部元信息 */}
          <div className="px-6 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between flex-wrap gap-2 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono font-bold text-[#007a7c] text-sm">{current.short_code}</span>
              <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-800 font-medium">
                {TYPE_LABEL[current.question_type]}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                难度：{DIFF_LABEL[current.difficulty]}
              </span>
              <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                {STATUS_LABEL[current.review_status] || current.review_status}
              </span>
              <span className="text-slate-500">
                {current.subject_name} · {current.topic_name}
              </span>
              {current.is_assigned_to_me && (
                <span className="px-2 py-0.5 rounded bg-teal-50 text-[#005c5e] border border-teal-200 font-medium">
                  指派给我
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 text-slate-500">
              <span>
                当前众评：好 {current.good_count} / 中 {current.neutral_count} / 差 {current.bad_count}
              </span>
              {canViewQuestions && (
                <Link
                  href={`/questions/${current.id}`}
                  target="_blank"
                  onClick={() => {
                    if (
                      !current.is_locked &&
                      (canDirectEditDifficulty || (canCreateOwn && current.is_assigned_to_me))
                    ) {
                      editedInNewTabRef.current = true;
                    }
                  }}
                  className={
                    !current.is_locked &&
                    (canDirectEditDifficulty || (canCreateOwn && current.is_assigned_to_me))
                      ? "inline-flex items-center gap-1 px-2.5 py-1 rounded bg-teal-50 border border-teal-300 text-[#005c5e] hover:bg-teal-100 font-medium"
                      : "inline-flex items-center gap-1 text-[#007a7c] hover:underline"
                  }
                >
                  {!current.is_locked &&
                  (canDirectEditDifficulty || (canCreateOwn && current.is_assigned_to_me))
                    ? "编辑此题"
                    : "查看原题"}{" "}
                  <ExternalLink className="w-3 h-3" />
                </Link>
              )}
            </div>
          </div>

          {/* 题干与选项 */}
          <div className="p-6 space-y-5">
            <div className="text-base text-slate-900 leading-relaxed whitespace-pre-wrap font-medium">
              {current.stem}
            </div>

            {current.stem_media_ids.length > 0 && (
              <div className="flex flex-wrap gap-3">
                {current.stem_media_ids.map((mid) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={mid}
                    src={`/api/media/${mid}`}
                    alt="题干配图"
                    className="max-h-64 max-w-full rounded border border-slate-200 object-contain"
                  />
                ))}
              </div>
            )}

            {current.question_type !== "blank" ? (
              <div className="space-y-2.5">
                {current.options.map((opt) => {
                  const picked = pickedLetters.includes(opt.option_label);
                  const isCorrectOpt = current.correct_answer.includes(opt.option_label);
                  let cls = "border-slate-200 bg-white hover:border-teal-400";
                  if (isRevealed) {
                    if (isCorrectOpt) cls = "border-emerald-500 bg-emerald-50/70";
                    else if (picked && !isCorrectOpt) cls = "border-red-400 bg-red-50/70";
                    else cls = "border-slate-200 bg-slate-50/50 opacity-80";
                  } else if (picked) {
                    cls = "border-[#007a7c] bg-teal-50/70 ring-1 ring-[#007a7c]";
                  }

                  return (
                    <button
                      key={opt.option_label}
                      type="button"
                      onClick={() => togglePick(opt.option_label)}
                      className={`w-full text-left border rounded-lg px-4 py-3 flex items-start gap-3 transition-colors cursor-pointer ${cls}`}
                    >
                      <span
                        className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs shrink-0 mt-0.5 ${
                          isRevealed && isCorrectOpt
                            ? "bg-emerald-600 text-white"
                            : picked
                            ? "bg-[#007a7c] text-white"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {opt.option_label}
                      </span>
                      <div className="flex-1 space-y-2">
                        {opt.option_text && (
                          <div className="text-sm text-slate-900 whitespace-pre-wrap">
                            {opt.option_text}
                          </div>
                        )}
                        {opt.media_id && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/media/${opt.media_id}`}
                            alt={`选项 ${opt.option_label}`}
                            className="max-h-40 rounded border border-slate-200 object-contain bg-white"
                          />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div>
                <input
                  type="text"
                  disabled={isRevealed}
                  value={blankInput}
                  onChange={(e) => setBlankInput(e.target.value)}
                  placeholder="请输入填空作答（多空用 | 分隔）..."
                  className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            )}

            {/* 盲做提交按钮 */}
            {blindMode && !revealed && (
              <div className="flex items-center justify-between flex-wrap gap-2 pt-2">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleRevealAnswer}
                    className="px-5 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-sm font-medium cursor-pointer"
                  >
                    提交试答并揭晓答案
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleRevealAnswer();
                      setBadMode(true);
                    }}
                    className="px-3.5 py-2 rounded border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-medium cursor-pointer"
                  >
                    题目有误，直接标「不好 / 退回」
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (idx + 1 < queue.length) {
                      setIdx(idx + 1);
                      resetQuestionState();
                    }
                  }}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  <SkipForward className="w-3.5 h-3.5" /> 先跳过此题
                </button>
              </div>
            )}

            {/* 揭晓标准答案与解析 */}
            {isRevealed && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="font-semibold text-slate-900">标准答案：</span>
                    <span className="font-mono font-bold text-emerald-700 text-base">
                      {current.correct_answer}
                    </span>
                    {isBlindCorrect !== null && (
                      <span
                        className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded font-medium ${
                          isBlindCorrect
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-red-100 text-red-700"
                        }`}
                      >
                        {isBlindCorrect ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" /> 盲做答对
                          </>
                        ) : (
                          <>
                            <XCircle className="w-3.5 h-3.5" /> 盲做选了 {userBlindAnswer}
                          </>
                        )}
                      </span>
                    )}
                  </div>
                  {elapsedSec > 0 && (
                    <span className="inline-flex items-center gap-1 text-xs text-slate-500 tabular-nums">
                      <Clock className="w-3.5 h-3.5" /> 用时 {elapsedSec} 秒
                    </span>
                  )}
                </div>

                <div className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                  <span className="font-semibold text-slate-900">答案解析：</span>
                  {current.analysis || "（暂无解析）"}
                </div>

                {isBlindCorrect === false && (
                  <div className="rounded border border-amber-200 bg-amber-50/80 px-3 py-1.5 text-[11px] text-amber-900">
                    若认为本题题干、选项或标准答案有误，请点击下方「不好」并写明原因——争议纠错样本不计入个人错题统计；若后续管理员修订了题干或答案也会自动平反。
                  </div>
                )}

                {current.analysis_media_ids.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {current.analysis_media_ids.map((mid) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        key={mid}
                        src={`/api/media/${mid}`}
                        alt="解析配图"
                        className="max-h-40 rounded border border-slate-200 object-contain bg-white"
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 底部众评打分栏 */}
          {isRevealed && (
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 space-y-3">
              {canAdjudicate && (
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={alsoAdjudicate}
                    onChange={(e) => toggleAlsoAdjudicate(e.target.checked)}
                    className="rounded border-slate-300 text-[#007a7c]"
                  />
                  <span>
                    我是终审员：投「好/中立」同时将待审题一步设为 <b>已审核</b>；投「不好」同时退回提交人
                    <b> 待修改</b>
                  </span>
                </label>
              )}

              {/* 难度校正（有权限者直接生效） / 难度建议（普通老师仅提交建议） */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-slate-700">
                  {canDirectEditDifficulty ? "难度校正：" : "建议调整难度（选填）："}
                </span>
                {canDirectEditDifficulty ? (
                  <>
                    {(["easy", "medium", "hard"] as const).map((d) => {
                      const active = (pickedDifficulty || current.difficulty) === d;
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setPickedDifficulty(d === current.difficulty ? "" : d)}
                          className={`px-2.5 py-1 rounded border font-medium cursor-pointer ${
                            active
                              ? "border-[#007a7c] bg-[#007a7c] text-white"
                              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          {DIFF_LABEL[d]}
                          {d === current.difficulty ? "（当前）" : ""}
                        </button>
                      );
                    })}
                    {pickedDifficulty && pickedDifficulty !== current.difficulty && (
                      <span className="text-[#007a7c] font-medium">
                        提交众评时将直接更新为「{DIFF_LABEL[pickedDifficulty]}」
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setPickedDifficulty("")}
                      className={`px-2.5 py-1 rounded border cursor-pointer ${
                        !pickedDifficulty
                          ? "border-slate-600 bg-slate-700 text-white font-medium"
                          : "border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      保持原难度（{DIFF_LABEL[current.difficulty]}）
                    </button>
                    {(["easy", "medium", "hard"] as const)
                      .filter((d) => d !== current.difficulty)
                      .map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setPickedDifficulty(d)}
                          className={`px-2.5 py-1 rounded border cursor-pointer ${
                            pickedDifficulty === d
                              ? "border-amber-500 bg-amber-50 text-amber-900 font-medium"
                              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          建议改为{DIFF_LABEL[d]}
                        </button>
                      ))}
                    {pickedDifficulty && (
                      <span className="text-slate-500">
                        将随众评意见提交给终审管理员参考，不直接改动原题
                      </span>
                    )}
                  </>
                )}
              </div>

              <div>
                <input
                  type="text"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder={
                    badMode
                      ? "请必填修改意见（将推送给管理员与提交人）..."
                      : "可选评语（若点「不好」则必须填写一句具体问题/修改意见）"
                  }
                  className={`w-full rounded border bg-white px-3 py-2 text-sm ${
                    badMode ? "border-red-400 ring-1 ring-red-200" : "border-slate-300"
                  }`}
                />
              </div>

              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => submitVote("good")}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium disabled:opacity-60 cursor-pointer"
                  >
                    <ThumbsUp className="w-4 h-4" /> 好（推荐抽题）
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => submitVote("neutral")}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-sm font-medium disabled:opacity-60 cursor-pointer"
                  >
                    <MinusCircle className="w-4 h-4" /> 中立（正常可用）
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => submitVote("bad")}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium disabled:opacity-60 cursor-pointer"
                  >
                    <ThumbsDown className="w-4 h-4" /> 不好（标分歧/退回）
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (idx + 1 < queue.length) {
                      setIdx(idx + 1);
                      resetQuestionState();
                    }
                  }}
                  className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  跳过本题 →
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
