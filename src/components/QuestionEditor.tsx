"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ImagePlus,
  Trash2,
  SearchCheck,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Lock,
} from "lucide-react";

interface DisplayGroup {
  id: number;
  name: string;
}
interface Subject {
  id: number;
  display_group_id: number;
  code: string;
  name: string;
}
interface Topic {
  id: number;
  subject_id: number;
  name: string;
}
interface Course {
  id: number;
  code: string;
  title: string;
}

export interface OptionState {
  option_label: "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";
  option_text: string;
  media_id: number | null;
}

export interface InitialQuestionData {
  id?: number;
  short_code?: string;
  subject_id: number;
  topic_id: number;
  question_type: "single" | "multiple" | "blank";
  difficulty: "easy" | "medium" | "hard";
  stem: string;
  stem_media_ids: number[];
  options: OptionState[];
  correct_answer: string;
  analysis: string;
  analysis_media_ids: number[];
  course_ids: number[];
  internal_note: string;
  external_author_name: string;
  mutex_group_id: number | null;
  review_status?: string;
  is_locked?: boolean;
}

interface DedupCandidate {
  id: number;
  short_code: string;
  subject_name: string;
  topic_name: string;
  question_type: string;
  difficulty: string;
  review_status: string;
  stem: string;
  mutex_group_id: number | null;
  mutex_group_name: string | null;
  lexical_score: number;
  ai_verdict: "duplicate" | "variant" | "distinct" | null;
  ai_reason: string;
}

interface BlockedDedupHit {
  source: "retired" | "blacklist";
  match_type: "exact" | "fuzzy";
  should_hard_block: boolean;
  short_code: string;
  stem_preview: string;
  reason_type: string;
  reason_display: string;
  similarity: number;
  message: string;
}

const OPTION_LABELS: Array<"A" | "B" | "C" | "D" | "E" | "F" | "G" | "H"> = [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
];

function defaultOptions(): OptionState[] {
  return ["A", "B", "C", "D"].map((lbl) => ({
    option_label: lbl as "A" | "B" | "C" | "D",
    option_text: "",
    media_id: null,
  }));
}

export default function QuestionEditor({
  initial,
  defaultSubjectId,
  resubmitAfterEdit = false,
  readOnly = false,
  canSaveAndApprove = false,
  nextQueueAction = null,
  onSaved,
}: {
  initial?: InitialQuestionData;
  defaultSubjectId?: number;
  resubmitAfterEdit?: boolean;
  readOnly?: boolean;
  canSaveAndApprove?: boolean;
  nextQueueAction?: { label: string; onClick: () => void } | null;
  onSaved?: (meta?: { approved?: boolean }) => void;
}) {
  const router = useRouter();
  const isEdit = Boolean(initial?.id);
  const actuallyLocked = Boolean(initial?.is_locked);
  const isLocked = actuallyLocked || readOnly;

  const [groups, setGroups] = useState<DisplayGroup[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);

  const [subjectId, setSubjectId] = useState<number>(initial?.subject_id || defaultSubjectId || 0);
  const [topicId, setTopicId] = useState<number>(initial?.topic_id || 0);
  const [questionType, setQuestionType] = useState<"single" | "multiple" | "blank">(
    initial?.question_type || "single"
  );
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard">(
    initial?.difficulty || "medium"
  );
  useEffect(() => {
    if (initial?.difficulty) {
      setDifficulty(initial.difficulty);
    }
  }, [initial?.id, initial?.difficulty]);
  const [stem, setStem] = useState(initial?.stem || "");
  const [stemMediaIds, setStemMediaIds] = useState<number[]>(initial?.stem_media_ids || []);
  const [options, setOptions] = useState<OptionState[]>(
    initial?.options && initial.options.length > 0 ? initial.options : defaultOptions()
  );
  const [correctAnswer, setCorrectAnswer] = useState(initial?.correct_answer || "");
  const [analysis, setAnalysis] = useState(initial?.analysis || "");
  const [analysisMediaIds, setAnalysisMediaIds] = useState<number[]>(
    initial?.analysis_media_ids || []
  );
  const [courseIds, setCourseIds] = useState<number[]>(initial?.course_ids || []);
  const [courseSearch, setCourseSearch] = useState("");
  const [internalNote, setInternalNote] = useState(initial?.internal_note || "");
  const [externalAuthorName, setExternalAuthorName] = useState(
    initial?.external_author_name || ""
  );

  const [dictsLoaded, setDictsLoaded] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Dual-engine dedup state
  const [dedupLoading, setDedupLoading] = useState(false);
  const [dedupResult, setDedupResult] = useState<{
    ai_used: boolean;
    ai_model: string | null;
    fallback_reason: string | null;
    candidates: DedupCandidate[];
    blocked_hits?: BlockedDedupHit[];
  } | null>(null);

  useEffect(() => {
    async function loadDicts() {
      try {
        const dRes = await fetch("/api/dictionaries");
        const dData = await dRes.json();
        setGroups(dData.display_groups || []);
        setSubjects(dData.subjects || []);
        setTopics(dData.topics || []);
        setCourses(dData.courses || []);
      } finally {
        setDictsLoaded(true);
      }
    }
    loadDicts();
  }, []);

  const subjectTopics = useMemo(
    () => topics.filter((t) => t.subject_id === subjectId),
    [topics, subjectId]
  );

  useEffect(() => {
    if (!dictsLoaded || !subjectId) return;
    if (subjectTopics.length > 0 && !subjectTopics.some((t) => t.id === topicId)) {
      setTopicId(subjectTopics[0].id);
    } else if (subjectTopics.length === 0) {
      setTopicId(0);
    }
  }, [dictsLoaded, subjectId, subjectTopics, topicId]);

  const effectiveOptionCount = useMemo(
    () => options.filter((o) => o.option_text.trim().length > 0 || o.media_id !== null).length,
    [options]
  );

  const filteredCourses = useMemo(() => {
    const q = courseSearch.trim().toLowerCase();
    if (!q) return courses.slice(0, 12);
    return courses
      .filter((c) => c.code.toLowerCase().includes(q) || c.title.toLowerCase().includes(q))
      .slice(0, 20);
  }, [courses, courseSearch]);

  async function uploadImageFile(file: File): Promise<number | null> {
    setUploadingCount((c) => c + 1);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/media/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "图片上传失败");
      return Number(data.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "图片上传失败");
      return null;
    } finally {
      setUploadingCount((c) => Math.max(0, c - 1));
    }
  }

  async function handlePasteImage(
    e: React.ClipboardEvent,
    onUploaded: (mediaId: number) => void
  ) {
    if (isLocked) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith("image/")) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          const mid = await uploadImageFile(file);
          if (mid) onUploaded(mid);
          return;
        }
      }
    }
  }

  function addOptionRow() {
    if (options.length >= 8) return;
    const used = new Set(options.map((o) => o.option_label));
    const nextLbl = OPTION_LABELS.find((l) => !used.has(l));
    if (!nextLbl) return;
    setOptions([...options, { option_label: nextLbl, option_text: "", media_id: null }]);
  }

  function removeOptionRow(label: string) {
    if (options.length <= 4) return;
    setOptions(options.filter((o) => o.option_label !== label));
  }

  function toggleAnswerLetter(lbl: string) {
    if (isLocked) return;
    if (questionType === "single") {
      setCorrectAnswer(lbl);
      return;
    }
    const set = new Set(correctAnswer.toUpperCase().replace(/[^A-H]/g, "").split(""));
    if (set.has(lbl)) set.delete(lbl);
    else set.add(lbl);
    setCorrectAnswer(Array.from(set).sort().join(""));
  }

  const dedupReqSeqRef = useRef(0);
  const autoCheckedInitialRef = useRef(false);
  const lastAutoSubjectRef = useRef<number>(initial?.subject_id || 0);

  async function runDedup(useAi: boolean, silent = false) {
    if (stem.trim().length < 4) {
      if (!silent) setError("请先输入至少 4 个字符的题干再查重");
      return;
    }
    const seq = ++dedupReqSeqRef.current;
    if (!silent) setError("");
    setDedupLoading(true);
    try {
      const optSummary = options
        .filter((o) => o.option_text.trim())
        .map((o) => `${o.option_label}:${o.option_text.trim().slice(0, 30)}`)
        .join(" / ");
      const res = await fetch("/api/questions/dedup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stem,
          subject_id: subjectId || null,
          topic_id: topicId || null,
          options_summary: optSummary,
          exclude_question_id: initial?.id,
          use_ai: useAi,
        }),
      });
      const data = await res.json();
      if (seq !== dedupReqSeqRef.current) return;
      if (!res.ok) throw new Error(data.error || "查重失败");
      setDedupResult(data);
    } catch (e) {
      if (seq !== dedupReqSeqRef.current) return;
      if (!silent) setError(e instanceof Error ? e.message : "查重失败");
    } finally {
      if (seq === dedupReqSeqRef.current) {
        setDedupLoading(false);
      }
    }
  }

  // 自动毫秒级词法防撞查重：1) 打开「待审核」题目时自动查一次；2) 编辑页切换「产品/技术对象」时自动重查
  useEffect(() => {
    if (!isEdit || !subjectId || stem.trim().length < 4) return;
    const isInitialPending =
      !autoCheckedInitialRef.current && initial?.review_status === "pending";
    const subjectSwitched =
      lastAutoSubjectRef.current > 0 && lastAutoSubjectRef.current !== subjectId;
    if (!isInitialPending && !subjectSwitched) return;

    autoCheckedInitialRef.current = true;
    lastAutoSubjectRef.current = subjectId;
    const timer = setTimeout(() => {
      runDedup(false, true);
    }, 150);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, subjectId, initial?.id, initial?.review_status]);

  async function handleSubmit(saveAsDraft: boolean, approveAfterSave = false) {
    setError("");
    setSuccessMsg("");
    if (uploadingCount > 0) {
      setError("图片仍在上传中，请稍候片刻再提交保存");
      return;
    }
    if (!subjectId || !topicId) {
      setError("请选择「产品 / 技术对象」与「一级考点」（若该产品暂无考点，请先在动态字典中添加）");
      return;
    }
    if (questionType !== "blank" && effectiveOptionCount < 4) {
      setError(`硬规范校验失败：选择题有效选项（文字或图片）不得少于 4 项，当前仅 ${effectiveOptionCount} 项`);
      return;
    }
    if (!correctAnswer.trim()) {
      setError("请设置正确答案");
      return;
    }

    setSaving(true);
    try {
      const url = isEdit ? `/api/questions/${initial!.id}` : "/api/questions";
      const method = isEdit ? "PATCH" : "POST";
      const payload = {
        subject_id: subjectId,
        topic_id: topicId,
        question_type: questionType,
        difficulty,
        stem,
        stem_media_ids: stemMediaIds,
        options: questionType === "blank" ? [] : options,
        correct_answer: correctAnswer,
        analysis,
        analysis_media_ids: analysisMediaIds,
        course_ids: courseIds,
        internal_note: internalNote,
        external_author_name: externalAuthorName,
        mutex_group_id: initial?.mutex_group_id ?? null,
        review_status: isEdit
          ? approveAfterSave
            ? "approved"
            : resubmitAfterEdit
            ? "pending"
            : undefined
          : saveAsDraft
          ? "draft"
          : "pending",
      };

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存失败");

      if (isEdit) {
        const codeNote =
          data.short_code_changed && data.short_code
            ? `（短编号已同步更新为 ${data.short_code}）`
            : "";
        setSuccessMsg(
          approveAfterSave
            ? `修改已保存并审核通过${codeNote}`
            : resubmitAfterEdit
            ? `已修改完成并重新提交审核${codeNote}`
            : `题目修改已保存并记录审计日志${codeNote}`
        );
        window.dispatchEvent(new Event("sicert:refresh-nav-counts"));
        if (onSaved) onSaved({ approved: approveAfterSave });
        router.refresh();
      } else {
        window.dispatchEvent(new Event("sicert:refresh-nav-counts"));
        router.push(`/questions/${data.id}`);
        router.refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid grid-cols-12 gap-5">
      {/* 左侧主编辑区 */}
      <div className="col-span-12 lg:col-span-8 space-y-4">
        {actuallyLocked ? (
          <div className="rounded border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0" />
            <span>本题已处于「防误改锁定」状态，需先在详情顶部由管理员解锁后才能编辑保存。</span>
          </div>
        ) : readOnly ? (
          <div className="rounded border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-700 flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0 text-slate-500" />
            <span>
              当前账号对本题为只读模式（不可直接修改他人题目）。如需纠错或建议调整难度，请前往「做题式众评」提交意见。
            </span>
          </div>
        ) : null}
        {error && (
          <div className="rounded border border-red-300 bg-red-50 px-4 py-2.5 text-sm text-red-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {successMsg && (
          <div className="rounded border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}
        {uploadingCount > 0 && (
          <div className="rounded border border-teal-200 bg-teal-50 px-4 py-2 text-xs text-teal-800">
            正在上传 {uploadingCount} 张粘贴图片，上传完成后即可提交...
          </div>
        )}

        {/* 4 必填核心分类卡片 */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
            核心分类与考核属性（4 项必填）
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                1. 产品 / 技术对象 *
              </label>
              <select
                disabled={isLocked}
                value={subjectId}
                onChange={(e) => setSubjectId(Number(e.target.value))}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-2 text-sm"
              >
                <option value={0}>请选择产品 / 技术对象...</option>
                {groups.map((g) => (
                  <optgroup key={g.id} label={g.name}>
                    {subjects
                      .filter((s) => s.display_group_id === g.id)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.code})
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                2. 标准化一级考点 *
              </label>
              <select
                disabled={isLocked || subjectTopics.length === 0}
                value={topicId}
                onChange={(e) => setTopicId(Number(e.target.value))}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-2 text-sm disabled:bg-slate-100"
              >
                {subjectTopics.length === 0 ? (
                  <option value={0}>
                    {subjectId ? "该产品暂未配置一级考点（请先去动态字典添加）" : "请先选产品"}
                  </option>
                ) : (
                  subjectTopics.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">3. 题型 *</label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ["single", "单选题"],
                    ["multiple", "多选题"],
                    ["blank", "填空题"],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    disabled={isLocked}
                    onClick={() => {
                      setQuestionType(val);
                      if (val === "single" && correctAnswer.length > 1) {
                        setCorrectAnswer(correctAnswer.slice(0, 1));
                      }
                    }}
                    className={`py-1.5 rounded border text-sm font-medium cursor-pointer ${
                      questionType === val
                        ? "border-[#007a7c] bg-[#007a7c] text-white"
                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                4. 绝对难度尺 *
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ["easy", "简单"],
                    ["medium", "普通"],
                    ["hard", "困难"],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    disabled={isLocked}
                    onClick={() => setDifficulty(val)}
                    className={`py-1.5 rounded border text-sm font-medium cursor-pointer ${
                      difficulty === val
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 题干 + Ctrl+V 贴图 */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="text-sm font-semibold text-slate-900">
              题干内容 *{" "}
              <span className="text-xs font-normal text-slate-500">
                （在输入框内直接 Ctrl+V 粘贴截图，图片精准绑定至题干私有目录）
              </span>
            </label>
            {!isLocked && (
              <label className="inline-flex items-center gap-1 text-xs text-[#007a7c] hover:text-[#005c5e] cursor-pointer">
                <ImagePlus className="w-3.5 h-3.5" />
                选择图片
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      const mid = await uploadImageFile(file);
                      if (mid) setStemMediaIds((p) => [...p, mid]);
                    }
                    e.target.value = "";
                  }}
                />
              </label>
            )}
          </div>
          <textarea
            disabled={isLocked}
            rows={4}
            value={stem}
            onChange={(e) => setStem(e.target.value)}
            onPaste={(e) =>
              handlePasteImage(e, (mid) =>
                setStemMediaIds((p) => (p.includes(mid) ? p : [...p, mid]))
              )
            }
            placeholder="请输入题干内容，支持直接 Ctrl+V 粘贴剪贴板截图..."
            className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-[#007a7c] focus:outline-none focus:ring-1 focus:ring-[#007a7c]"
          />

          {stemMediaIds.length > 0 && (
            <div className="flex flex-wrap gap-3 pt-1">
              {stemMediaIds.map((mid) => (
                <div
                  key={mid}
                  className="relative group border border-slate-200 rounded p-1 bg-slate-50"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/media/${mid}`}
                    alt={`题干配图 #${mid}`}
                    className="max-h-36 max-w-xs object-contain rounded"
                  />
                  {!isLocked && (
                    <button
                      type="button"
                      onClick={() => setStemMediaIds((p) => p.filter((x) => x !== mid))}
                      className="absolute -top-2 -right-2 bg-red-600 text-white rounded-full p-1 shadow cursor-pointer"
                      title="移除图片"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 选项列表 / 填空答案 */}
        {questionType !== "blank" ? (
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-sm font-semibold text-slate-900">选项与正确答案 *</span>
                <span
                  className={`ml-2 text-xs px-2 py-0.5 rounded font-medium ${
                    effectiveOptionCount >= 4
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-red-50 text-red-700 border border-red-200"
                  }`}
                >
                  有效选项 {effectiveOptionCount} / 至少 4 项
                </span>
              </div>
              {!isLocked && options.length < 8 && (
                <button
                  type="button"
                  onClick={addOptionRow}
                  className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-50 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> 添加选项 (最多 H)
                </button>
              )}
            </div>

            <div className="space-y-2.5">
              {options.map((opt) => {
                const isSelected = correctAnswer.toUpperCase().includes(opt.option_label);
                return (
                  <div
                    key={opt.option_label}
                    className={`border rounded-md p-2.5 transition-colors ${
                      isSelected ? "border-emerald-400 bg-emerald-50/40" : "border-slate-200"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isLocked}
                        onClick={() => toggleAnswerLetter(opt.option_label)}
                        title="点击设为正确答案"
                        className={`w-8 h-8 rounded font-bold text-sm shrink-0 cursor-pointer transition-colors ${
                          isSelected
                            ? "bg-emerald-600 text-white"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        {opt.option_label}
                      </button>

                      <input
                        type="text"
                        disabled={isLocked}
                        value={opt.option_text}
                        onChange={(e) =>
                          setOptions((prev) =>
                            prev.map((x) =>
                              x.option_label === opt.option_label
                                ? { ...x, option_text: e.target.value }
                                : x
                            )
                          )
                        }
                        onPaste={(e) =>
                          handlePasteImage(e, (mid) =>
                            setOptions((prev) =>
                              prev.map((x) =>
                                x.option_label === opt.option_label ? { ...x, media_id: mid } : x
                              )
                            )
                          )
                        }
                        placeholder={`选项 ${opt.option_label} 文字（可直接 Ctrl+V 贴纯图或图文混排）`}
                        className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                      />

                      {!isLocked && (
                        <label
                          className="p-1.5 rounded border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                          title="为此选项上传配图"
                        >
                          <ImagePlus className="w-4 h-4" />
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              if (file) {
                                const mid = await uploadImageFile(file);
                                if (mid) {
                                  setOptions((prev) =>
                                    prev.map((x) =>
                                      x.option_label === opt.option_label
                                        ? { ...x, media_id: mid }
                                        : x
                                    )
                                  );
                                }
                              }
                              e.target.value = "";
                            }}
                          />
                        </label>
                      )}

                      {!isLocked && options.length > 4 && (
                        <button
                          type="button"
                          onClick={() => removeOptionRow(opt.option_label)}
                          className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                          title="删除该选项"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    {opt.media_id && (
                      <div className="mt-2 ml-10 relative inline-block border border-slate-200 rounded p-1 bg-white">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/media/${opt.media_id}`}
                          alt={`选项 ${opt.option_label} 配图`}
                          className="max-h-28 max-w-xs object-contain"
                        />
                        {!isLocked && (
                          <button
                            type="button"
                            onClick={() =>
                              setOptions((prev) =>
                                prev.map((x) =>
                                  x.option_label === opt.option_label ? { ...x, media_id: null } : x
                                )
                              )
                            }
                            className="absolute -top-2 -right-2 bg-red-600 text-white rounded-full p-0.5 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="text-xs text-slate-600 pt-1">
              当前正确答案：
              <span className="font-mono font-bold text-emerald-700 ml-1">
                {correctAnswer || "未选择（请点击左侧字母按钮）"}
              </span>
            </div>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
            <label className="block text-sm font-semibold text-slate-900">
              填空题正确答案 *{" "}
              <span className="text-xs font-normal text-slate-500">
                （多空用 | 分隔，同义词用 &amp;&amp; 分隔，如：PROFINET|100Mbps&amp;&amp;100M）
              </span>
            </label>
            <input
              type="text"
              disabled={isLocked}
              value={correctAnswer}
              onChange={(e) => setCorrectAnswer(e.target.value)}
              placeholder="例如：27648|5530"
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
        )}

        {/* 答案解析 + 选填业务属性 */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
          <div>
            <label className="block text-sm font-semibold text-slate-900 mb-1">
              答案解析{" "}
              <span className="text-xs font-normal text-slate-500">（选填，支持 Ctrl+V 贴图）</span>
            </label>
            <textarea
              disabled={isLocked}
              rows={3}
              value={analysis}
              onChange={(e) => setAnalysis(e.target.value)}
              onPaste={(e) =>
                handlePasteImage(e, (mid) =>
                  setAnalysisMediaIds((p) => (p.includes(mid) ? p : [...p, mid]))
                )
              }
              placeholder="解析要点，将在做题式审阅揭晓..."
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
            />
            {analysisMediaIds.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-2">
                {analysisMediaIds.map((mid) => (
                  <div key={mid} className="relative border border-slate-200 rounded p-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/media/${mid}`} alt="解析图" className="max-h-28 object-contain" />
                    {!isLocked && (
                      <button
                        type="button"
                        onClick={() => setAnalysisMediaIds((p) => p.filter((x) => x !== mid))}
                        className="absolute -top-2 -right-2 bg-red-600 text-white rounded-full p-0.5 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                外部供稿人（选填）
              </label>
              <input
                type="text"
                disabled={isLocked}
                value={externalAuthorName}
                onChange={(e) => setExternalAuthorName(e.target.value)}
                placeholder="例如 某外部合作讲师姓名"
                className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">内部备注（选填）</label>
              <input
                type="text"
                disabled={isLocked}
                value={internalNote}
                onChange={(e) => setInternalNote(e.target.value)}
                placeholder="零散说明或来源备注"
                className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              关联 SiCourse 课程代号（选填多选）
            </label>
            <input
              type="text"
              disabled={isLocked}
              value={courseSearch}
              onChange={(e) => setCourseSearch(e.target.value)}
              placeholder="输入课程代号或名称检索，如 A7115 / D7210..."
              className="w-full rounded border border-slate-300 px-3 py-1.5 text-xs mb-2"
            />
            {courseIds.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {courseIds.map((cid) => {
                  const c = courses.find((x) => x.id === cid);
                  if (!c) return null;
                  return (
                    <span
                      key={cid}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-50 border border-teal-200 text-teal-800 text-xs"
                    >
                      <span className="font-mono font-semibold">{c.code}</span> {c.title}
                      {!isLocked && (
                        <button
                          type="button"
                          onClick={() => setCourseIds((p) => p.filter((x) => x !== cid))}
                          className="ml-0.5 text-teal-600 hover:text-red-600 cursor-pointer"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            )}
            <div className="flex flex-wrap gap-1">
              {filteredCourses.map((c) => {
                const picked = courseIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    disabled={isLocked}
                    onClick={() =>
                      setCourseIds((prev) =>
                        picked ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                      )
                    }
                    className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer ${
                      picked
                        ? "border-[#007a7c] bg-[#007a7c] text-white"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300"
                    }`}
                  >
                    {c.code} {c.title}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* 吸底保存操作条（免来回滚屏） */}
        {!isLocked && (
          <div className="sticky bottom-3 z-10 bg-white/95 backdrop-blur border border-slate-200 rounded-lg px-4 py-2.5 shadow-md flex items-center justify-between gap-3 flex-wrap">
            <div className="text-xs min-w-0 flex-1">
              {error ? (
                <span className="text-red-600 font-medium">{error}</span>
              ) : successMsg ? (
                <span className="inline-flex items-center gap-2.5 flex-wrap text-emerald-700 font-medium">
                  <span>✓ {successMsg}</span>
                  {nextQueueAction && (
                    <button
                      type="button"
                      onClick={nextQueueAction.onClick}
                      className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
                    >
                      {nextQueueAction.label} →
                    </button>
                  )}
                </span>
              ) : (
                <span className="text-slate-400">修改题干、选项或答案后，可在此直接保存</span>
              )}
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {!isEdit && (
                <button
                  type="button"
                  disabled={saving || uploadingCount > 0}
                  onClick={() => handleSubmit(true)}
                  className="px-4 py-2 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium disabled:opacity-60 cursor-pointer"
                >
                  存为草稿
                </button>
              )}
              <button
                type="button"
                disabled={saving || uploadingCount > 0}
                onClick={() => handleSubmit(false, false)}
                className={`px-4 py-2 rounded text-sm font-medium disabled:opacity-60 cursor-pointer ${
                  canSaveAndApprove
                    ? "border border-[#007a7c] text-[#007a7c] bg-white hover:bg-teal-50"
                    : "bg-[#007a7c] hover:bg-[#005c5e] text-white"
                }`}
              >
                {uploadingCount > 0
                  ? "图片上传中..."
                  : saving
                  ? "正在保存..."
                  : resubmitAfterEdit
                  ? "保存并重新提交审核"
                  : isEdit
                  ? "保存修改"
                  : "提交入库（进入待审核）"}
              </button>
              {isEdit && canSaveAndApprove && (
                <button
                  type="button"
                  disabled={saving || uploadingCount > 0}
                  onClick={() => handleSubmit(false, true)}
                  className="px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium disabled:opacity-60 cursor-pointer"
                >
                  {saving ? "处理中..." : "保存修改并审核通过"}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 右侧：双引擎查重面板 */}
      <div className="col-span-12 lg:col-span-4 space-y-3">
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 sticky top-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-semibold text-sm text-slate-900">
              <Sparkles className="w-4 h-4 text-[#007a7c]" />
              双引擎智能查重
            </div>
            <span className="text-[11px] text-slate-500">pg_trgm + AI 判官</span>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            第一级毫秒召回 Top 15 词法相似题；第二级调用已配置的大模型判定
            「高度重复 / 相似参考 / 考点不同」并给出中文理由，助您避免重复出题。
          </p>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={dedupLoading}
              onClick={() => runDedup(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white px-3 py-2 text-xs font-medium disabled:opacity-60 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {dedupLoading ? "查重中..." : "AI 双引擎查重"}
            </button>
            <button
              type="button"
              disabled={dedupLoading}
              onClick={() => runDedup(false)}
              className="inline-flex items-center justify-center gap-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-3 py-2 text-xs font-medium disabled:opacity-60 cursor-pointer"
            >
              <SearchCheck className="w-3.5 h-3.5" />
              纯词法快查
            </button>
          </div>

          {dedupResult && (
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <div className="text-[11px] px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 text-slate-600">
                {dedupResult.ai_used ? (
                  <span className="text-emerald-700 font-medium">
                    ✓ AI 语义判官已启用（模型：{dedupResult.ai_model}）
                  </span>
                ) : (
                  <span className="text-amber-700">
                    {dedupResult.fallback_reason || "纯词法 pg_trgm 模式"}
                  </span>
                )}
              </div>

              {dedupResult.blocked_hits && dedupResult.blocked_hits.length > 0 && (
                <div className="rounded-md border border-rose-300 bg-rose-50/80 p-2.5 space-y-1.5 text-xs">
                  <div className="font-semibold text-rose-800 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    命中已停用 / 历史淘汰黑名单（{dedupResult.blocked_hits.length} 条）
                  </div>
                  {dedupResult.blocked_hits.map((bh, idx) => (
                    <div
                      key={`${bh.source}-${bh.short_code}-${idx}`}
                      className="rounded bg-white/90 border border-rose-200 px-2 py-1.5 space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-rose-800">
                          {bh.short_code}
                          <span className="ml-1 font-sans font-normal text-[11px] text-rose-600">
                            （{bh.source === "retired" ? "已停用" : "黑名单"} · {Math.round(bh.similarity * 100)}%）
                          </span>
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px]">
                          {bh.reason_display}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 line-clamp-2">{bh.stem_preview}</div>
                    </div>
                  ))}
                </div>
              )}

              {dedupResult.candidates.length === 0 &&
              (!dedupResult.blocked_hits || dedupResult.blocked_hits.length === 0) ? (
                <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded p-3">
                  未检测到相似历史题目，可放心录入。
                </div>
              ) : dedupResult.candidates.length > 0 ? (
                <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-0.5">
                  {dedupResult.candidates.map((c) => {
                    const badge =
                      c.ai_verdict === "duplicate"
                        ? { text: "高度重复", cls: "bg-red-100 text-red-800 border-red-300" }
                        : c.ai_verdict === "variant"
                        ? { text: "相似参考", cls: "bg-amber-100 text-amber-900 border-amber-300" }
                        : c.ai_verdict === "distinct"
                        ? { text: "考点不同", cls: "bg-slate-100 text-slate-600 border-slate-200" }
                        : { text: "词法相似", cls: "bg-sky-50 text-sky-800 border-sky-200" };

                    return (
                      <div
                        key={c.id}
                        className="border border-slate-200 rounded-md p-2.5 space-y-1.5 text-xs bg-white hover:border-slate-300"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <a
                            href={`/questions/${c.id}`}
                            target="_blank"
                            rel="noreferrer"
                            className="font-mono font-semibold text-[#007a7c] hover:underline"
                          >
                            {c.short_code}
                          </a>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              词法 {Math.round(c.lexical_score * 100)}%
                            </span>
                            <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${badge.cls}`}>
                              {badge.text}
                            </span>
                          </div>
                        </div>

                        <div className="text-[11px] text-slate-500">
                          {c.subject_name} · {c.topic_name}
                        </div>

                        <div className="text-slate-800 line-clamp-3 leading-snug">{c.stem}</div>

                        {c.ai_reason && (
                          <div className="text-[11px] text-slate-600 bg-slate-50 rounded px-2 py-1">
                            AI 理由：{c.ai_reason}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
