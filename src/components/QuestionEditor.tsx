"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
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
  FileEdit,
  RotateCcw,
  Clock,
  ArrowRight,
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
  updated_at?: string;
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
  option_score?: number;
  ai_verdict: "duplicate" | "variant" | "distinct" | null;
  ai_reason: string;
}

interface LocalDraftSnapshot {
  saved_at: string;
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
}

interface MyDbDraftItem {
  id: number;
  short_code: string;
  subject_name: string;
  stem: string;
  updated_at: string;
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
  const [conflictInfo, setConflictInfo] = useState<{
    message: string;
    saveAsDraft: boolean;
    approveAfterSave: boolean;
  } | null>(null);
  const expectedUpdatedAtRef = useRef<string>(initial?.updated_at || "");
  const loadedQuestionIdRef = useRef<number | undefined>(initial?.id);
  useEffect(() => {
    if (initial?.id !== loadedQuestionIdRef.current) {
      loadedQuestionIdRef.current = initial?.id;
      expectedUpdatedAtRef.current = initial?.updated_at || "";
      setConflictInfo(null);
    }
  }, [initial?.id, initial?.updated_at]);

  // Dual-engine dedup state
  const [dedupLoading, setDedupLoading] = useState(false);
  const [dedupResult, setDedupResult] = useState<{
    ai_used: boolean;
    ai_model: string | null;
    fallback_reason: string | null;
    max_lexical_score?: number;
    max_option_score?: number;
    trigger_ai_recommended?: boolean;
    auto_mode?: "lexical" | "ai" | null;
    candidates: DedupCandidate[];
    blocked_hits?: BlockedDedupHit[];
  } | null>(null);

  // Auto-save local draft & unsubmitted DB draft reminder (only on /questions/new)
  const [draftStorageKey, setDraftStorageKey] = useState<string | null>(null);
  const [pendingLocalDraft, setPendingLocalDraft] = useState<LocalDraftSnapshot | null>(null);
  const [autoSavedAt, setAutoSavedAt] = useState<string | null>(null);
  const [myDbDrafts, setMyDbDrafts] = useState<MyDbDraftItem[]>([]);
  const [myDbDraftTotal, setMyDbDraftTotal] = useState(0);
  const [draftBannerCollapsed, setDraftBannerCollapsed] = useState(false);
  const submittedRef = useRef(false);
  const restoredTopicIdRef = useRef<number | null>(null);
  const hasRestoredOrEditedRef = useRef(false);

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
    if (
      restoredTopicIdRef.current &&
      subjectTopics.some((t) => t.id === restoredTopicIdRef.current)
    ) {
      setTopicId(restoredTopicIdRef.current);
      restoredTopicIdRef.current = null;
      return;
    }
    if (subjectTopics.length > 0 && !subjectTopics.some((t) => t.id === topicId)) {
      setTopicId(subjectTopics[0].id);
    } else if (subjectTopics.length === 0) {
      setTopicId(0);
    }
  }, [dictsLoaded, subjectId, subjectTopics, topicId]);

  const hasDraftContent = useMemo(() => {
    if (isEdit || isLocked) return false;
    return (
      stem.trim().length > 0 ||
      stemMediaIds.length > 0 ||
      options.some((o) => o.option_text.trim().length > 0 || o.media_id !== null) ||
      correctAnswer.trim().length > 0 ||
      analysis.trim().length > 0 ||
      analysisMediaIds.length > 0 ||
      internalNote.trim().length > 0 ||
      externalAuthorName.trim().length > 0
    );
  }, [
    isEdit,
    isLocked,
    stem,
    stemMediaIds,
    options,
    correctAnswer,
    analysis,
    analysisMediaIds,
    internalNote,
    externalAuthorName,
  ]);

  // Keep latest draft snapshot in ref for synchronous flush on page switch / unload
  const latestDraftRef = useRef<{
    key: string | null;
    hasContent: boolean;
    hasPendingBanner: boolean;
    snapshot: LocalDraftSnapshot;
  }>({
    key: null,
    hasContent: false,
    hasPendingBanner: false,
    snapshot: {
      saved_at: "",
      subject_id: 0,
      topic_id: 0,
      question_type: "single",
      difficulty: "medium",
      stem: "",
      stem_media_ids: [],
      options: defaultOptions(),
      correct_answer: "",
      analysis: "",
      analysis_media_ids: [],
      course_ids: [],
      internal_note: "",
      external_author_name: "",
    },
  });
  latestDraftRef.current = {
    key: draftStorageKey,
    hasContent: hasDraftContent,
    hasPendingBanner: Boolean(pendingLocalDraft),
    snapshot: {
      saved_at: new Date().toISOString(),
      subject_id: subjectId,
      topic_id: topicId,
      question_type: questionType,
      difficulty,
      stem,
      stem_media_ids: stemMediaIds,
      options,
      correct_answer: correctAnswer,
      analysis,
      analysis_media_ids: analysisMediaIds,
      course_ids: courseIds,
      internal_note: internalNote,
      external_author_name: externalAuthorName,
    },
  };

  // Load current user's local draft snapshot + DB unsubmitted draft list on /questions/new
  useEffect(() => {
    if (isEdit || readOnly) return;
    let active = true;
    async function initDrafts() {
      try {
        const meRes = await fetch("/api/auth/me");
        const meData = await meRes.json();
        const uid = Number(meData?.user?.id || 0);
        if (!active || !uid) return;
        const storageKey = `sicert:new-question-draft:u${uid}`;
        setDraftStorageKey(storageKey);

        try {
          const raw = window.localStorage.getItem(storageKey);
          if (raw) {
            const parsed = JSON.parse(raw) as LocalDraftSnapshot;
            const meaningful =
              Boolean(parsed?.stem?.trim()) ||
              Boolean(parsed?.stem_media_ids?.length) ||
              Boolean(parsed?.options?.some((o) => o.option_text?.trim() || o.media_id)) ||
              Boolean(parsed?.correct_answer?.trim()) ||
              Boolean(parsed?.analysis?.trim()) ||
              Boolean(parsed?.analysis_media_ids?.length) ||
              Boolean(parsed?.internal_note?.trim()) ||
              Boolean(parsed?.external_author_name?.trim());
            if (meaningful) {
              setPendingLocalDraft(parsed);
            } else {
              window.localStorage.removeItem(storageKey);
            }
          }
        } catch {
          // ignore malformed localStorage
        }

        const qRes = await fetch(
          `/api/questions?review_status=draft&author_id=${uid}&page=1&page_size=10`
        );
        const qData = await qRes.json();
        if (active && qRes.ok) {
          setMyDbDrafts(
            (qData.items || []).map(
              (item: {
                id: number;
                short_code: string;
                subject_name: string;
                stem: string;
                updated_at: string;
              }) => ({
                id: Number(item.id),
                short_code: item.short_code,
                subject_name: item.subject_name,
                stem: item.stem,
                updated_at: item.updated_at,
              })
            )
          );
          setMyDbDraftTotal(Number(qData.total || 0));
        }
      } catch {
        // ignore network hiccup on draft fetch
      }
    }
    initDrafts();
    return () => {
      active = false;
    };
  }, [isEdit, readOnly]);

  // Debounced localStorage auto-save while typing on /questions/new
  useEffect(() => {
    if (isEdit || readOnly || !draftStorageKey || submittedRef.current) return;
    // Never overwrite an unrestored previous draft while the form is still blank
    if (pendingLocalDraft && !hasDraftContent) return;
    if (!hasDraftContent) return;

    hasRestoredOrEditedRef.current = true;
    const timer = setTimeout(() => {
      try {
        const snap: LocalDraftSnapshot = {
          ...latestDraftRef.current.snapshot,
          saved_at: new Date().toISOString(),
        };
        window.localStorage.setItem(draftStorageKey, JSON.stringify(snap));
        setAutoSavedAt(
          new Date().toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })
        );
        if (pendingLocalDraft) setPendingLocalDraft(null);
      } catch {
        // ignore quota errors
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [
    isEdit,
    readOnly,
    draftStorageKey,
    hasDraftContent,
    pendingLocalDraft,
    subjectId,
    topicId,
    questionType,
    difficulty,
    stem,
    stemMediaIds,
    options,
    correctAnswer,
    analysis,
    analysisMediaIds,
    courseIds,
    internalNote,
    externalAuthorName,
  ]);

  // Flush local draft synchronously on route switch (unmount) or tab close + warn on beforeunload
  useEffect(() => {
    if (isEdit || readOnly) return;
    const flushDraft = () => {
      const cur = latestDraftRef.current;
      if (submittedRef.current || !cur.key || !cur.hasContent) return;
      if (cur.hasPendingBanner && !hasRestoredOrEditedRef.current) return;
      try {
        window.localStorage.setItem(
          cur.key,
          JSON.stringify({ ...cur.snapshot, saved_at: new Date().toISOString() })
        );
      } catch {
        // ignore
      }
    };
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      flushDraft();
      const cur = latestDraftRef.current;
      if (!submittedRef.current && cur.hasContent) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("pagehide", flushDraft);
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      flushDraft();
      window.removeEventListener("pagehide", flushDraft);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [isEdit, readOnly]);

  function handleRestoreLocalDraft() {
    if (!pendingLocalDraft) return;
    const d = pendingLocalDraft;
    hasRestoredOrEditedRef.current = true;
    restoredTopicIdRef.current = d.topic_id || null;
    if (d.subject_id) setSubjectId(d.subject_id);
    if (d.topic_id) setTopicId(d.topic_id);
    setQuestionType(d.question_type || "single");
    setDifficulty(d.difficulty || "medium");
    setStem(d.stem || "");
    setStemMediaIds(Array.isArray(d.stem_media_ids) ? d.stem_media_ids : []);
    setOptions(Array.isArray(d.options) && d.options.length > 0 ? d.options : defaultOptions());
    setCorrectAnswer(d.correct_answer || "");
    setAnalysis(d.analysis || "");
    setAnalysisMediaIds(Array.isArray(d.analysis_media_ids) ? d.analysis_media_ids : []);
    setCourseIds(Array.isArray(d.course_ids) ? d.course_ids : []);
    setInternalNote(d.internal_note || "");
    setExternalAuthorName(d.external_author_name || "");
    setPendingLocalDraft(null);
    setSuccessMsg("已恢复上次自动暂存的草稿，可继续编辑并提交");
  }

  function handleDiscardLocalDraft() {
    if (draftStorageKey) {
      try {
        window.localStorage.removeItem(draftStorageKey);
      } catch {
        // ignore
      }
    }
    setPendingLocalDraft(null);
    setAutoSavedAt(null);
  }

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
  const lastAutoAiKeyRef = useRef("");
  const lastAutoLexKeyRef = useRef("");
  const initEditFingerprintRef = useRef(
    isEdit
      ? `${initial?.subject_id || 0}|${initial?.topic_id || 0}|${(initial?.stem || "").trim()}|${(initial?.options || []).map((o) => o.option_text.trim()).join("||")}`
      : ""
  );

  const optionsTextsKey = useMemo(
    () =>
      questionType === "blank"
        ? ""
        : options
            .map((o) => o.option_text.trim())
            .filter(Boolean)
            .join("||"),
    [questionType, options]
  );

  const optionsNormLen = useMemo(
    () =>
      optionsTextsKey
        .toLowerCase()
        .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "").length,
    [optionsTextsKey]
  );

  async function runDedup(
    useAi: boolean,
    silent = false,
    autoMode: "lexical" | "ai" | null = null
  ) {
    const trimmedStem = stem.trim();
    if (trimmedStem.length < 2) {
      if (!silent) setError("请先输入至少 2 个字符的题干再查重");
      return;
    }
    const seq = ++dedupReqSeqRef.current;
    if (!silent) setError("");
    setDedupLoading(true);
    try {
      const optTexts =
        questionType === "blank"
          ? []
          : options.map((o) => o.option_text.trim()).filter(Boolean);
      const optSummary =
        questionType === "blank"
          ? ""
          : options
              .filter((o) => o.option_text.trim())
              .map((o) => `${o.option_label}:${o.option_text.trim().slice(0, 60)}`)
              .join(" / ");
      const res = await fetch("/api/questions/dedup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stem: trimmedStem,
          subject_id: subjectId || null,
          topic_id: topicId || null,
          options_summary: optSummary,
          options_texts: optTexts,
          exclude_question_id: initial?.id,
          use_ai: useAi,
        }),
      });
      const data = await res.json();
      if (seq !== dedupReqSeqRef.current) return;
      if (!res.ok) throw new Error(data.error || "查重失败");
      setDedupResult({ ...data, auto_mode: autoMode });

      // 两级梯次自动升级：自动词法命中题干 ≥50% 或 选项 ≥50% 时，静默自动激活 AI 判官
      if (!useAi && autoMode === "lexical" && data.trigger_ai_recommended) {
        const aiKey = `${subjectId}|${trimmedStem}|${optTexts.join("||")}`;
        if (lastAutoAiKeyRef.current !== aiKey) {
          lastAutoAiKeyRef.current = aiKey;
          // 异步升级为 AI 判官，当前先立刻展示词法结果不阻塞界面
          runDedup(true, true, "ai");
        }
      }
    } catch (e) {
      if (seq !== dedupReqSeqRef.current) return;
      if (!silent) setError(e instanceof Error ? e.message : "查重失败");
    } finally {
      if (seq === dedupReqSeqRef.current) {
        setDedupLoading(false);
      }
    }
  }

  // 自动两级查重：
  // 1) 题干 >= 8 字，或 题干 >= 2 字且选项合并 >= 12 字（捕捉“题干改英文/换表述但选项相同”）；
  // 2) 新建页实时自动跑；编辑页在打开待审核/草稿题时立即跑，或在用户修改内容/切换产品后自动跑；
  // 3) 停顿 800ms 先跑纯词法（0 Token），命中 ≥ 50% 自动唤醒 AI 语义判官。
  useEffect(() => {
    if (isLocked) return;
    const trimmedStem = stem.trim();
    const readyForAuto =
      trimmedStem.length >= 8 || (trimmedStem.length >= 2 && optionsNormLen >= 12);
    if (!readyForAuto) {
      if (!isEdit && trimmedStem.length < 4 && optionsNormLen < 12) {
        setDedupResult(null);
      }
      return;
    }

    const currentFp = `${subjectId}|${topicId}|${trimmedStem}|${optionsTextsKey}`;
    if (isEdit) {
      const isInitialPendingOrDraft =
        initial?.review_status === "pending" || initial?.review_status === "draft";
      const unchangedFromInitial = currentFp === initEditFingerprintRef.current;
      if (unchangedFromInitial && !isInitialPendingOrDraft) {
        return;
      }
    }

    if (lastAutoLexKeyRef.current === currentFp) return;

    const delay =
      isEdit && currentFp === initEditFingerprintRef.current ? 180 : 800;
    const timer = setTimeout(() => {
      lastAutoLexKeyRef.current = currentFp;
      runDedup(false, true, "lexical");
    }, delay);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isEdit,
    isLocked,
    subjectId,
    topicId,
    stem,
    optionsTextsKey,
    optionsNormLen,
    initial?.id,
    initial?.review_status,
  ]);

  async function handleSubmit(
    saveAsDraft: boolean,
    approveAfterSave = false,
    forceOverwrite = false
  ) {
    setError("");
    setSuccessMsg("");
    setConflictInfo(null);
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
        expected_updated_at:
          isEdit && expectedUpdatedAtRef.current ? expectedUpdatedAtRef.current : undefined,
        force_overwrite: isEdit ? forceOverwrite : undefined,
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
      if (res.status === 409 && isEdit) {
        setConflictInfo({
          message: data.error || "该题刚刚已被他人修改，请先刷新查看最新版本。",
          saveAsDraft,
          approveAfterSave,
        });
        return;
      }
      if (!res.ok) throw new Error(data.error || "保存失败");

      if (isEdit) {
        if (data.updated_at) {
          expectedUpdatedAtRef.current = data.updated_at;
        }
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
        submittedRef.current = true;
        if (draftStorageKey) {
          try {
            window.localStorage.removeItem(draftStorageKey);
          } catch {
            // ignore
          }
        }
        setPendingLocalDraft(null);
        setAutoSavedAt(null);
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
        {!isEdit && !readOnly && (pendingLocalDraft || myDbDrafts.length > 0) && (
          <div className="rounded-lg border border-amber-300 bg-amber-50/90 p-3.5 space-y-2.5 text-xs text-amber-950">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 font-semibold text-sm text-amber-900">
                <FileEdit className="w-4 h-4 text-amber-700 shrink-0" />
                <span>您有尚未完成提交的草稿</span>
              </div>
              <button
                type="button"
                onClick={() => setDraftBannerCollapsed((v) => !v)}
                className="text-[11px] text-amber-700 hover:text-amber-900 underline cursor-pointer"
              >
                {draftBannerCollapsed ? "展开查看" : "暂时收起"}
              </button>
            </div>

            {!draftBannerCollapsed && (
              <div className="space-y-2.5">
                {pendingLocalDraft && (
                  <div className="rounded-md bg-white/95 border border-amber-200 px-3 py-2.5 flex items-center justify-between gap-3 flex-wrap">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 font-medium text-amber-900">
                        <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>
                          上次离开前自动暂存的未完成题目（
                          {new Date(pendingLocalDraft.saved_at).toLocaleString("zh-CN", {
                            month: "2-digit",
                            day: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                          ）
                        </span>
                      </div>
                      <div className="text-slate-600 truncate">
                        {pendingLocalDraft.stem?.trim() || "（已填写部分选项 / 贴图，尚未填写题干）"}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleRestoreLocalDraft}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white font-medium cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        恢复继续编辑
                      </button>
                      <button
                        type="button"
                        onClick={handleDiscardLocalDraft}
                        className="px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer"
                      >
                        丢弃暂存
                      </button>
                    </div>
                  </div>
                )}

                {myDbDrafts.length > 0 && (
                  <div className="rounded-md bg-white/95 border border-amber-200 px-3 py-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-medium text-amber-900">
                        已保存为草稿、待您完善并提交审核的题目（共 {myDbDraftTotal} 道）：
                      </span>
                      {myDbDraftTotal > 5 && (
                        <Link
                          href="/questions?review_status=draft"
                          className="text-[11px] font-medium text-[#007a7c] hover:underline"
                        >
                          查看全部 {myDbDraftTotal} 道草稿 →
                        </Link>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      {myDbDrafts.slice(0, 5).map((d) => (
                        <div
                          key={d.id}
                          className="flex items-center justify-between gap-3 py-1 border-t border-amber-100 first:border-t-0 first:pt-0"
                        >
                          <div className="min-w-0 flex-1 flex items-center gap-2">
                            <span className="font-mono font-semibold text-slate-700 shrink-0">
                              {d.short_code}
                            </span>
                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                              {d.subject_name}
                            </span>
                            <span className="text-slate-700 truncate">{d.stem}</span>
                          </div>
                          <Link
                            href={`/questions/${d.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#007a7c] text-[#007a7c] hover:bg-teal-50 font-medium shrink-0"
                          >
                            去完善并提交 <ArrowRight className="w-3 h-3" />
                          </Link>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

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
              {conflictInfo ? (
                <div className="flex items-center gap-2 flex-wrap text-amber-900 font-medium">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>{conflictInfo.message}</span>
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="px-2.5 py-1 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-xs font-medium cursor-pointer"
                  >
                    刷新最新版本
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      handleSubmit(conflictInfo.saveAsDraft, conflictInfo.approveAfterSave, true)
                    }
                    className="px-2.5 py-1 rounded border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-medium cursor-pointer"
                  >
                    仍覆盖保存
                  </button>
                </div>
              ) : error ? (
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
              ) : autoSavedAt ? (
                <span className="inline-flex items-center gap-1 text-slate-500">
                  <Clock className="w-3.5 h-3.5 text-teal-600" />
                  已自动暂存草稿（{autoSavedAt}），切换页面不会丢失
                </span>
              ) : (
                <span className="text-slate-400">
                  {isEdit
                    ? "修改题干、选项或答案后，可在此直接保存"
                    : "编辑过程中自动暂存本地草稿，填写完整后可直接提交审核"}
                </span>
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
                  ? initial?.review_status === "draft"
                    ? "保存并提交审核"
                    : "保存并重新提交审核"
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
            输入题干或选项后将自动查重；发现疑似重复时自动启用 AI 语义复核，助您避免重复出题。
          </p>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={dedupLoading}
              onClick={() => runDedup(true, false, null)}
              className="inline-flex items-center justify-center gap-1.5 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white px-3 py-2 text-xs font-medium disabled:opacity-60 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {dedupLoading ? "查重中..." : "AI 双引擎查重"}
            </button>
            <button
              type="button"
              disabled={dedupLoading}
              onClick={() => runDedup(false, false, null)}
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
                    ✓ AI 语义判官已完成复核（{dedupResult.ai_model}）
                  </span>
                ) : dedupResult.auto_mode === "lexical" && !dedupResult.trigger_ai_recommended ? (
                  <span className="text-slate-600">
                    ✓ 已自动查重（最高相似度{" "}
                    {Math.round(
                      Math.max(
                        dedupResult.max_lexical_score || 0,
                        dedupResult.max_option_score || 0
                      ) * 100
                    )}
                    %）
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
                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              题干 {Math.round(c.lexical_score * 100)}%
                            </span>
                            {(c.option_score ?? 0) >= 0.35 && (
                              <span
                                className={`text-[11px] px-1.5 py-0.5 rounded tabular-nums font-medium ${
                                  (c.option_score ?? 0) >= 0.5
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-slate-100 text-slate-600"
                                }`}
                              >
                                选项 {Math.round((c.option_score ?? 0) * 100)}%
                              </span>
                            )}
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
