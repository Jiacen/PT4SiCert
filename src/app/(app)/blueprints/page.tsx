"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Plus,
  Edit3,
  Copy,
  Play,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  X,
  Scale,
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Tag,
} from "lucide-react";
import { allocateByWeights } from "@/lib/blueprint-schema";
import { autoBalanceScoresTo100, calcTotalPaperScore, round2 } from "@/lib/scoring";

interface BlueprintRule {
  id?: number;
  display_label: string;
  subject_id: number;
  subject_name?: string;
  topic_ids: number[];
  need: number;
  avoid_target?: number;
  weight_pct: number;
  balance_across_topics: boolean;
  available?: { total: number; single: number; multiple: number; blank: number };
  stock_status?: "ample" | "partial" | "short";
  sufficient?: boolean;
}

interface Blueprint {
  id: number;
  code: string;
  name: string;
  description: string;
  tags: string[];
  is_archived: boolean;
  total_questions: number;
  target_single: number;
  target_multiple: number;
  target_blank: number;
  target_easy: number;
  target_medium: number;
  target_hard: number;
  score_single: number;
  score_multiple: number;
  score_blank: number;
  pass_score: number;
  easy_pct: number;
  medium_pct: number;
  hard_pct: number;
  prefer_good_quality: boolean;
  avoid_recent_papers: number;
  export_as_indefinite: boolean;
  kaas_easy_mode?: boolean;
  is_preset: boolean;
  rotation_factor?: number;
  stock_status?: "ample" | "partial" | "short";
  all_rules_sufficient: boolean;
  pool_available?: { total: number; single: number; multiple: number; blank: number };
  rules: BlueprintRule[];
}

interface EditableTopicRule {
  display_label: string;
  subject_id: number;
  topic_ids: number[];
  weight_pct: number;
  balance_across_topics: boolean;
}

interface DictSubject {
  id: number;
  name: string;
}
interface DictTopic {
  id: number;
  subject_id: number;
  name: string;
}
interface PastPaper {
  id: number;
  paper_code: string;
  title: string;
}

const PAGE_SIZE = 10;

export default function BlueprintsPage() {
  const router = useRouter();
  const [blueprints, setBlueprints] = useState<Blueprint[]>([]);
  const [subjects, setSubjects] = useState<DictSubject[]>([]);
  const [topics, setTopics] = useState<DictTopic[]>([]);
  const [pastPapers, setPastPapers] = useState<PastPaper[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // List view state: active vs archived, tag filter, expanded IDs (default all collapsed!), pagination
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [selectedTag, setSelectedTag] = useState<string>("ALL");
  const [expandedIds, setExpandedIds] = useState<number[]>([]);
  const [page, setPage] = useState<number>(1);

  // Edit/Create modal state
  const [editOpen, setEditOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingOriginalCode, setEditingOriginalCode] = useState<string>("");
  const [editingOriginalName, setEditingOriginalName] = useState<string>("");
  const [clonedFromCode, setClonedFromCode] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [newTagInput, setNewTagInput] = useState("");
  const [targetSingle, setTargetSingle] = useState(40);
  const [targetMultiple, setTargetMultiple] = useState(30);
  const [targetBlank, setTargetBlank] = useState(0);
  const [scoreSingle, setScoreSingle] = useState(1);
  const [scoreMultiple, setScoreMultiple] = useState(2);
  const [scoreBlank, setScoreBlank] = useState(2);
  const [passScore, setPassScore] = useState(60);
  const [scoreHint, setScoreHint] = useState("");
  const [easyPct, setEasyPct] = useState(50);
  const [mediumPct, setMediumPct] = useState(33);
  const [hardPct, setHardPct] = useState(17);
  const [preferGood, setPreferGood] = useState(true);
  const [avoidRecent, setAvoidRecent] = useState(2);
  const [exportIndef, setExportIndef] = useState(false);
  const [kaasEasyMode, setKaasEasyMode] = useState(false);
  const [topicRules, setTopicRules] = useState<EditableTopicRule[]>([]);
  const [savingBp, setSavingBp] = useState(false);
  const [modalError, setModalError] = useState("");
  const modalFormRef = useRef<HTMLFormElement | null>(null);

  // Generate paper modal
  const [genBp, setGenBp] = useState<Blueprint | null>(null);
  const [genTitle, setGenTitle] = useState("");
  const [genAvoidIds, setGenAvoidIds] = useState<number[]>([]);
  const [genIndef, setGenIndef] = useState(false);
  const [genAvoidSimilar, setGenAvoidSimilar] = useState(true);
  const [genKaasEasyMode, setGenKaasEasyMode] = useState(false);
  const [genError, setGenError] = useState("");
  const [generating, setGenerating] = useState(false);

  async function loadAll() {
    setLoading(true);
    try {
      const [bRes, dRes, pRes] = await Promise.all([
        fetch("/api/blueprints"),
        fetch("/api/dictionaries"),
        fetch("/api/papers"),
      ]);
      const [bData, dData, pData] = await Promise.all([bRes.json(), dRes.json(), pRes.json()]);
      setBlueprints(bData.blueprints || []);
      setSubjects(dData.subjects || []);
      setTopics(dData.topics || []);
      setPastPapers(pData.papers || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  const activeList = useMemo(() => blueprints.filter((b) => !b.is_archived), [blueprints]);
  const archivedList = useMemo(() => blueprints.filter((b) => b.is_archived), [blueprints]);
  const tabList = tab === "active" ? activeList : archivedList;

  // 所有已存在的标签（用于弹窗一键复用）
  const allKnownTags = useMemo(() => {
    const s = new Set<string>(["KAAS"]);
    for (const bp of blueprints) {
      for (const t of bp.tags || []) {
        if (t.trim()) s.add(t.trim());
      }
    }
    return Array.from(s);
  }, [blueprints]);

  // 当前标签页下各标签统计（用于列表顶部筛选）
  const tabTagStats = useMemo(() => {
    const map = new Map<string, number>();
    for (const bp of tabList) {
      for (const t of bp.tags || []) {
        const clean = t.trim();
        if (!clean) continue;
        map.set(clean, (map.get(clean) || 0) + 1);
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [tabList]);

  const filteredList = useMemo(() => {
    if (selectedTag === "ALL") return tabList;
    return tabList.filter((b) => (b.tags || []).includes(selectedTag));
  }, [tabList, selectedTag]);

  const totalPages = Math.max(1, Math.ceil(filteredList.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedList = useMemo(
    () => filteredList.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredList, safePage]
  );

  const totalQuestionsPreview = targetSingle + targetMultiple + targetBlank;
  const totalScorePreview = calcTotalPaperScore(
    targetSingle,
    targetMultiple,
    targetBlank,
    scoreSingle,
    scoreMultiple,
    scoreBlank
  );
  const scoreIsExact100 = Math.abs(totalScorePreview - 100) <= 0.01;
  const diffPctSum = easyPct + mediumPct + hardPct;
  const topicPctSum = topicRules.reduce((acc, r) => acc + (Number(r.weight_pct) || 0), 0);

  const previewDiffCounts = useMemo(
    () => allocateByWeights(totalQuestionsPreview, [easyPct, mediumPct, hardPct]),
    [totalQuestionsPreview, easyPct, mediumPct, hardPct]
  );

  const previewRowCounts = useMemo(
    () =>
      allocateByWeights(
        totalQuestionsPreview,
        topicRules.map((r) => Math.max(0, Number(r.weight_pct) || 0))
      ),
    [totalQuestionsPreview, topicRules]
  );

  function toggleExpand(id: number) {
    setExpandedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function addCustomTag(raw?: string) {
    const val = (raw ?? newTagInput).trim();
    if (!val) return;
    if (val.length > 32) {
      setModalError("单个标签长度不超过 32 字");
      return;
    }
    setTags((prev) => (prev.includes(val) ? prev : [...prev, val]));
    if (raw === undefined) setNewTagInput("");
  }

  function removeTag(tagToRemove: string) {
    setTags((prev) => prev.filter((t) => t !== tagToRemove));
  }

  function applyQuestionCounts(nextS: number, nextM: number, nextB: number) {
    setTargetSingle(nextS);
    setTargetMultiple(nextM);
    setTargetBlank(nextB);
    if (nextS + nextM + nextB <= 0) {
      setScoreHint("");
      return;
    }
    const bal = autoBalanceScoresTo100(nextS, nextM, nextB, {
      score_single: scoreSingle,
      score_multiple: scoreMultiple,
      score_blank: scoreBlank,
    });
    if (bal.ok) {
      setScoreSingle(bal.score_single);
      setScoreMultiple(bal.score_multiple);
      setScoreBlank(bal.score_blank);
      setScoreHint(bal.note);
    } else {
      setScoreHint(bal.note);
    }
  }

  function handleAutoBalanceScore() {
    const bal = autoBalanceScoresTo100(targetSingle, targetMultiple, targetBlank, {
      score_single: 1,
      score_multiple: 2,
      score_blank: 2,
    });
    if (bal.ok) {
      setScoreSingle(bal.score_single);
      setScoreMultiple(bal.score_multiple);
      setScoreBlank(bal.score_blank);
      setScoreHint(bal.note);
      setModalError("");
    } else {
      setScoreHint(bal.note);
      setModalError(bal.note);
    }
  }

  function buildCloneCode(baseCode: string): string {
    const existingCodes = new Set(blueprints.map((b) => b.code.toLowerCase()));
    const cleanBase = baseCode.replace(/[^A-Za-z0-9._-]/g, "").replace(/-COPY(?:-\d+)?$/i, "") || "TPL";
    const makeCandidate = (suffix: string) => {
      const maxBaseLen = Math.max(1, 64 - suffix.length);
      return `${cleanBase.slice(0, maxBaseLen)}${suffix}`;
    };
    let candidate = makeCandidate("-COPY");
    let seq = 2;
    const maxSeq = existingCodes.size + 2;
    while (existingCodes.has(candidate.toLowerCase()) && seq <= maxSeq) {
      candidate = makeCandidate(`-COPY-${seq}`);
      seq++;
    }
    return candidate;
  }

  function openNewBlueprint() {
    setEditingId(null);
    setEditingOriginalCode("");
    setEditingOriginalName("");
    setClonedFromCode(null);
    setCode(`TPL-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}`);
    setName("");
    setDescription("");
    setTags(selectedTag !== "ALL" ? [selectedTag] : []);
    setNewTagInput("");
    setTargetSingle(40);
    setTargetMultiple(30);
    setTargetBlank(0);
    setScoreSingle(1);
    setScoreMultiple(2);
    setScoreBlank(2);
    setPassScore(60);
    setScoreHint("");
    setEasyPct(50);
    setMediumPct(33);
    setHardPct(17);
    setPreferGood(true);
    setAvoidRecent(2);
    setExportIndef(false);
    setKaasEasyMode(false);
    setTopicRules([
      {
        display_label: "",
        subject_id: subjects[0]?.id || 1,
        topic_ids: [],
        weight_pct: 100,
        balance_across_topics: false,
      },
    ]);
    setModalError("");
    setEditOpen(true);
  }

  function openEditBlueprint(bp: Blueprint) {
    setEditingId(bp.id);
    setEditingOriginalCode(bp.code);
    setEditingOriginalName(bp.name);
    setClonedFromCode(null);
    setCode(bp.code);
    setName(bp.name);
    setDescription(bp.description);
    setTags([...(bp.tags || [])]);
    setNewTagInput("");
    setTargetSingle(bp.target_single);
    setTargetMultiple(bp.target_multiple);
    setTargetBlank(bp.target_blank);
    setScoreSingle(bp.score_single ?? 1);
    setScoreMultiple(bp.score_multiple ?? 2);
    setScoreBlank(bp.score_blank ?? 2);
    setPassScore(bp.pass_score ?? 60);
    setScoreHint("");
    setEasyPct(bp.easy_pct);
    setMediumPct(bp.medium_pct);
    setHardPct(bp.hard_pct);
    setPreferGood(bp.prefer_good_quality);
    setAvoidRecent(bp.avoid_recent_papers);
    setExportIndef(bp.export_as_indefinite);
    setKaasEasyMode(Boolean(bp.kaas_easy_mode));
    setTopicRules(
      bp.rules.map((r) => ({
        display_label: r.display_label,
        subject_id: r.subject_id,
        topic_ids: [...r.topic_ids],
        weight_pct: r.weight_pct,
        balance_across_topics: r.balance_across_topics,
      }))
    );
    setModalError("");
    setEditOpen(true);
  }

  function openCloneBlueprint(bp: Blueprint) {
    setEditingId(null);
    setEditingOriginalCode("");
    setEditingOriginalName("");
    setClonedFromCode(bp.code);
    setCode(buildCloneCode(bp.code));
    setName(`${bp.name}（副本）`.slice(0, 160));
    setDescription(bp.description);
    setTags([...(bp.tags || [])]);
    setNewTagInput("");
    setTargetSingle(bp.target_single);
    setTargetMultiple(bp.target_multiple);
    setTargetBlank(bp.target_blank);
    setScoreSingle(bp.score_single ?? 1);
    setScoreMultiple(bp.score_multiple ?? 2);
    setScoreBlank(bp.score_blank ?? 2);
    setPassScore(bp.pass_score ?? 60);
    setScoreHint("");
    setEasyPct(bp.easy_pct);
    setMediumPct(bp.medium_pct);
    setHardPct(bp.hard_pct);
    setPreferGood(bp.prefer_good_quality);
    setAvoidRecent(bp.avoid_recent_papers);
    setExportIndef(bp.export_as_indefinite);
    setKaasEasyMode(Boolean(bp.kaas_easy_mode));
    setTopicRules(
      bp.rules.map((r) => ({
        display_label: r.display_label,
        subject_id: r.subject_id,
        topic_ids: [...r.topic_ids],
        weight_pct: r.weight_pct,
        balance_across_topics: r.balance_across_topics,
      }))
    );
    setModalError("");
    setEditOpen(true);
  }

  function addTopicRow() {
    setTopicRules((prev) => [
      ...prev,
      {
        display_label: "",
        subject_id: prev[prev.length - 1]?.subject_id || subjects[0]?.id || 1,
        topic_ids: [],
        weight_pct: 0,
        balance_across_topics: false,
      },
    ]);
  }

  function distributeWeightsEvenly() {
    if (topicRules.length === 0) return;
    const even = allocateByWeights(
      100,
      topicRules.map(() => 1)
    );
    setTopicRules((prev) => prev.map((r, i) => ({ ...r, weight_pct: even[i] })));
  }

  async function submitBlueprint(forceCreateNew: boolean) {
    setModalError("");
    const cleanCode = code.trim();
    const cleanName = name.trim();
    if (cleanName.length < 2) {
      setModalError("请输入组卷模板名称（至少 2 个字）");
      return;
    }
    if (cleanCode.length < 2) {
      setModalError("请输入模板代号（至少 2 个字符）");
      return;
    }
    if (totalQuestionsPreview <= 0) {
      setModalError("整卷总题数（单选 + 多选 + 填空）必须大于 0");
      return;
    }
    if (!scoreIsExact100) {
      setModalError(
        `卷面满分必须等于 100 分，当前为 ${totalScorePreview} 分，请点击「自动配平 100 分」或调整各题型分值`
      );
      return;
    }
    if (Math.abs(diffPctSum - 100) > 0.5) {
      setModalError(`整卷难度占比合计为 ${diffPctSum}%，请调整为 100%`);
      return;
    }
    if (topicRules.length === 0) {
      setModalError("请至少保留 1 条考点范围");
      return;
    }
    if (Math.abs(topicPctSum - 100) > 0.5) {
      setModalError(`各考点占比合计为 ${topicPctSum}%，请调整为 100%（可点「一键均分占比」）`);
      return;
    }

    // 若输入框里还有未点添加的标签文字，顺手并入
    const finalTags = Array.from(
      new Set([...tags, ...(newTagInput.trim() ? [newTagInput.trim()] : [])])
    );

    const preparedRules = topicRules.map((r) => {
      if (r.display_label.trim()) return r;
      const subjName = subjects.find((s) => s.id === r.subject_id)?.name || "产品";
      const tNames =
        r.topic_ids.length === 0
          ? "全部考点"
          : topics
              .filter((t) => r.topic_ids.includes(t.id))
              .map((t) => t.name)
              .join("、");
      return { ...r, display_label: `${subjName} · ${tNames}`.slice(0, 110) };
    });

    const isCreatingNew = forceCreateNew || !editingId;
    setSavingBp(true);
    try {
      const url = isCreatingNew ? "/api/blueprints" : `/api/blueprints/${editingId}`;
      const method = isCreatingNew ? "POST" : "PUT";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: cleanCode,
          name: cleanName,
          description,
          tags: finalTags,
          target_single: targetSingle,
          target_multiple: targetMultiple,
          target_blank: targetBlank,
          score_single: round2(scoreSingle),
          score_multiple: round2(scoreMultiple),
          score_blank: round2(scoreBlank),
          pass_score: round2(passScore),
          easy_pct: easyPct,
          medium_pct: mediumPct,
          hard_pct: hardPct,
          prefer_good_quality: preferGood,
          avoid_recent_papers: avoidRecent,
          export_as_indefinite: exportIndef,
          kaas_easy_mode: finalTags.some((t) => t.toUpperCase() === "KAAS") ? kaasEasyMode : false,
          topic_rules: preparedRules,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存组卷模板失败");
      setEditOpen(false);
      setClonedFromCode(null);
      if (isCreatingNew) {
        setTab("active");
        if (data.id) {
          setExpandedIds((prev) => (prev.includes(data.id) ? prev : [...prev, data.id]));
        }
      }
      setFeedback({
        type: "ok",
        text: isCreatingNew ? `已另存为新组卷模板「${cleanName}」` : "组卷模板已保存",
      });
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSavingBp(false);
    }
  }

  async function saveBlueprint(e: React.FormEvent) {
    e.preventDefault();
    await submitBlueprint(false);
  }

  async function handleSaveAsNewFromEdit() {
    // 若编辑时还没改代号，先无缝切换为「复制创建新模板」并自动生成新代号，避免误报 409 冲突
    if (
      editingOriginalCode &&
      code.trim().toLowerCase() === editingOriginalCode.trim().toLowerCase()
    ) {
      const srcCode = editingOriginalCode;
      setEditingId(null);
      setClonedFromCode(srcCode);
      setCode(buildCloneCode(srcCode));
      if (name.trim() === editingOriginalName.trim()) {
        setName(`${name.trim()}（副本）`.slice(0, 160));
      }
      setEditingOriginalCode("");
      setEditingOriginalName("");
      setModalError("");
      modalFormRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    await submitBlueprint(true);
  }

  async function toggleArchiveBlueprint(bp: Blueprint) {
    setFeedback(null);
    const nextArchived = !bp.is_archived;
    const res = await fetch(`/api/blueprints/${bp.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_archived: nextArchived }),
    });
    if (!res.ok) {
      const d = await res.json();
      setFeedback({ type: "err", text: d.error || "操作失败" });
      return;
    }
    setFeedback({
      type: "ok",
      text: nextArchived ? `已将「${bp.name}」移入归档` : `已从归档恢复「${bp.name}」`,
    });
    await loadAll();
  }

  async function deleteBlueprint(bp: Blueprint) {
    if (
      !confirm(
        `确定永久删除组卷模板「${bp.name}」吗？历史已生成的试卷不受影响；若只是暂时不用，建议点「归档」。`
      )
    ) {
      return;
    }
    setFeedback(null);
    const res = await fetch(`/api/blueprints/${bp.id}`, { method: "DELETE" });
    if (!res.ok) {
      const d = await res.json();
      setFeedback({ type: "err", text: d.error || "删除失败" });
      return;
    }
    setFeedback({ type: "ok", text: `已删除组卷模板「${bp.name}」` });
    await loadAll();
  }

  function openGenerateModal(bp: Blueprint) {
    setGenBp(bp);
    setGenTitle(`${bp.name} — ${new Date().toISOString().slice(0, 10)}`);
    setGenAvoidIds([]);
    setGenIndef(bp.export_as_indefinite);
    setGenAvoidSimilar(true);
    setGenKaasEasyMode(Boolean(bp.kaas_easy_mode));
    setGenError("");
  }

  async function handleGeneratePaper(e: React.FormEvent) {
    e.preventDefault();
    if (!genBp) return;
    setGenerating(true);
    setGenError("");
    setFeedback(null);
    const isKaasBp = (genBp.tags || []).some((t) => t.trim().toUpperCase() === "KAAS");
    try {
      const res = await fetch("/api/papers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          blueprint_id: genBp.id,
          title: genTitle,
          avoid_paper_ids: genAvoidIds,
          export_as_indefinite: genIndef,
          avoid_similar_in_paper: genAvoidSimilar,
          ...(isKaasBp ? { kaas_easy_mode: genKaasEasyMode } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "组卷失败");
      setGenBp(null);
      router.push(`/papers/${data.id}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "组卷失败";
      setGenError(msg);
      setFeedback({ type: "err", text: msg });
    } finally {
      setGenerating(false);
    }
  }

  function renderTopicScope(r: BlueprintRule): string {
    if (r.topic_ids.length === 0) return "该产品全部考点";
    const names = topics.filter((t) => r.topic_ids.includes(t.id)).map((t) => t.name);
    if (names.length > 0) return names.join("、");
    return r.display_label || "指定考点";
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">组卷模板</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            默认折叠展示便于浏览（每页 10 个），点击任意模板即可展开查看各考点占比与实时库存；支持自定义分类标签、归档与一键组卷
          </p>
        </div>
        <button
          onClick={openNewBlueprint}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-sm font-medium cursor-pointer"
        >
          <Plus className="w-4 h-4" /> 新建组卷模板
        </button>
      </div>

      {/* 活跃 / 已归档切换标签 + 自定义分类标签筛选 */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 border-b border-slate-200">
          <button
            type="button"
            onClick={() => {
              setTab("active");
              setSelectedTag("ALL");
              setPage(1);
            }}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
              tab === "active"
                ? "border-[#007a7c] text-[#007a7c]"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            活跃模板（{activeList.length}）
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("archived");
              setSelectedTag("ALL");
              setPage(1);
            }}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
              tab === "archived"
                ? "border-[#007a7c] text-[#007a7c]"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            已归档模板（{archivedList.length}）
          </button>
        </div>

        {/* 分类标签筛选条 */}
        {tabTagStats.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="inline-flex items-center gap-1 text-slate-500 font-medium mr-1">
              <Tag className="w-3.5 h-3.5" /> 分类标签：
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedTag("ALL");
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-full border cursor-pointer transition-colors ${
                selectedTag === "ALL"
                  ? "bg-[#007a7c] text-white border-[#007a7c] font-medium"
                  : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
              }`}
            >
              全部（{tabList.length}）
            </button>
            {tabTagStats.map(([tName, cnt]) => {
              const active = selectedTag === tName;
              return (
                <button
                  key={tName}
                  type="button"
                  onClick={() => {
                    setSelectedTag(tName);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-full border cursor-pointer transition-colors ${
                    active
                      ? "bg-[#007a7c] text-white border-[#007a7c] font-medium"
                      : "bg-white text-slate-800 border-slate-300 hover:border-teal-400"
                  }`}
                >
                  {tName}（{cnt}）
                </button>
              );
            })}
          </div>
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
        <div className="p-10 text-center text-slate-400">正在加载组卷模板与实时库存...</div>
      ) : pagedList.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-400">
          {tab === "active"
            ? "当前条件下暂无组卷模板，可点击右上角「新建组卷模板」。"
            : "暂无已归档模板。老模板可点击「归档」收存至此。"}
        </div>
      ) : (
        <div className="space-y-2.5">
          {pagedList.map((bp) => {
            const isExpanded = expandedIds.includes(bp.id);
            const typeParts: string[] = [];
            if (bp.target_single > 0) typeParts.push(`单选 ${bp.target_single}`);
            if (bp.target_multiple > 0) typeParts.push(`多选 ${bp.target_multiple}`);
            if (bp.target_blank > 0) typeParts.push(`填空 ${bp.target_blank}`);

            return (
              <div
                key={bp.id}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden transition-shadow hover:shadow-xs"
              >
                {/* 折叠态头部（严格左右分布，右侧按钮单行绝不换行） */}
                <div
                  className={`px-4 py-3 flex items-center justify-between gap-3 ${
                    isExpanded ? "bg-slate-50 border-b border-slate-200" : "bg-white hover:bg-slate-50/70"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleExpand(bp.id)}
                    className="flex items-start gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
                  >
                    <span className="mt-0.5 text-slate-400 shrink-0">
                      {isExpanded ? (
                        <ChevronDown className="w-4 h-4 text-[#007a7c]" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-[#007a7c] bg-teal-50 border border-teal-200 px-2 py-0.5 rounded shrink-0">
                          {bp.code}
                        </span>
                        <h2 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                          {bp.name}
                        </h2>
                        {(bp.tags || []).map((t) => (
                          <span
                            key={t}
                            className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-medium shrink-0"
                          >
                            {t}
                          </span>
                        ))}
                        {bp.stock_status === "ample" ? (
                          <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                            <CheckCircle2 className="w-3 h-3" /> 库存充足
                            {bp.avoid_recent_papers > 0
                              ? `（${bp.rotation_factor}x）`
                              : "，可直接组卷"}
                          </span>
                        ) : bp.stock_status === "partial" ? (
                          <span
                            title={`可正常组出 1 套卷，但部分考点/题型未达到避重近 ${bp.avoid_recent_papers} 期所需的 ${bp.rotation_factor}x 容量，连续组卷时会复用部分旧题`}
                            className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 shrink-0"
                          >
                            <AlertTriangle className="w-3 h-3" /> 可组卷（未达避重{" "}
                            {bp.rotation_factor}x）
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 shrink-0">
                            <AlertTriangle className="w-3 h-3" /> 库存不足
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-slate-600 mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-0.5">
                        <span>
                          <b className="text-slate-800">总题数 {bp.total_questions} 题</b>（
                          {typeParts.join(" · ") || "0 题"}）
                        </span>
                        <span>
                          难度：简 {bp.easy_pct}%（{bp.target_easy}）· 普 {bp.medium_pct}%（
                          {bp.target_medium}）· 难 {bp.hard_pct}%（{bp.target_hard}）
                        </span>
                        <span className="text-slate-600">
                          分值：
                          {[
                            bp.target_single > 0 ? `单 ${bp.score_single ?? 1}` : null,
                            bp.target_multiple > 0 ? `多 ${bp.score_multiple ?? 2}` : null,
                            bp.target_blank > 0 ? `填 ${bp.score_blank ?? 2}` : null,
                          ]
                            .filter(Boolean)
                            .join(" / ")}
                          （及格 {bp.pass_score ?? 60} 分）
                        </span>
                        <span className="text-slate-500">避重：近 {bp.avoid_recent_papers} 期</span>
                        <span className="text-slate-400">共 {bp.rules.length} 个考点行</span>
                        {bp.export_as_indefinite && (
                          <span className="text-purple-700 font-medium">不定项混排</span>
                        )}
                        {bp.kaas_easy_mode &&
                          (bp.tags || []).some((t) => t.trim().toUpperCase() === "KAAS") && (
                            <span
                              title="默认开启 KAAS 简单模式：约 50% 经典老题保底 + 50% 新题避重"
                              className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[11px] font-medium"
                            >
                              简单模式（50% 老题保底）
                            </span>
                          )}
                      </div>
                    </div>
                  </button>

                  {/* 单行操作按钮区（whitespace-nowrap shrink-0） */}
                  <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openEditBlueprint(bp)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> 编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => openCloneBlueprint(bp)}
                      title="继承此模板全部设置，复制并另存为新模板"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-teal-200 bg-teal-50/60 hover:bg-teal-50 text-xs font-medium text-teal-800 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" /> 复制
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleArchiveBlueprint(bp)}
                      title={bp.is_archived ? "从归档恢复为活跃模板" : "归档收存此模板"}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                    >
                      {bp.is_archived ? (
                        <>
                          <ArchiveRestore className="w-3.5 h-3.5" /> 恢复
                        </>
                      ) : (
                        <>
                          <Archive className="w-3.5 h-3.5" /> 归档
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteBlueprint(bp)}
                      title="删除此组卷模板"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-red-200 bg-white hover:bg-red-50 text-xs font-medium text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> 删除
                    </button>
                    {!bp.is_archived && (
                      <button
                        type="button"
                        onClick={() => openGenerateModal(bp)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-xs font-medium cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" /> 智能组卷
                      </button>
                    )}
                  </div>
                </div>

                {/* 展开后的 4 列考点占比表 */}
                {isExpanded && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50/70 border-b border-slate-100 text-slate-500 text-left">
                        <tr>
                          <th className="px-4 py-2 w-10">#</th>
                          <th className="px-3 py-2 w-48">产品 / 技术对象</th>
                          <th className="px-3 py-2">包含的一级考点</th>
                          <th className="px-3 py-2 text-center w-36">考点占比（折算题数）</th>
                          <th className="px-4 py-2 text-right w-64">实时已审核库存</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {bp.rules.map((r, i) => {
                          const avail = r.available || { total: 0, single: 0, multiple: 0, blank: 0 };
                          const st = r.stock_status || (r.sufficient ? "ample" : "short");
                          const needGap = Math.max(0, r.need - avail.total);
                          const avoidGap = r.avoid_target ? Math.max(0, r.avoid_target - avail.total) : 0;
                          const availParts: string[] = [];
                          if (bp.target_single > 0) availParts.push(`单 ${avail.single}`);
                          if (bp.target_multiple > 0) availParts.push(`多 ${avail.multiple}`);
                          if (bp.target_blank > 0) availParts.push(`填 ${avail.blank}`);
                          return (
                            <tr
                              key={i}
                              className={
                                st === "short"
                                  ? "bg-rose-50/50"
                                  : st === "partial"
                                  ? "bg-amber-50/35"
                                  : ""
                              }
                            >
                              <td className="px-4 py-2 font-mono text-slate-400">{i + 1}</td>
                              <td className="px-3 py-2 font-medium text-slate-800">{r.subject_name}</td>
                              <td className="px-3 py-2 text-slate-700">
                                {renderTopicScope(r)}
                                {(r.topic_ids.length === 0 || r.topic_ids.length > 1) && (
                                  <span
                                    title={
                                      r.balance_across_topics
                                        ? "行内多考点尽量按数量均分抽取"
                                        : "行内多考点合并为同一题池按自然比例混合随机抽取"
                                    }
                                    className="inline-block ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px] font-medium align-middle"
                                  >
                                    {r.balance_across_topics ? "均分抽题" : "混合随机"}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-center font-mono tabular-nums">
                                <span className="font-semibold text-slate-900">{r.weight_pct}%</span>
                                <span className="text-slate-400 ml-1">（{r.need} 题）</span>
                              </td>
                              <td className="px-4 py-2 text-right tabular-nums">
                                <span
                                  className={
                                    st === "ample"
                                      ? "text-emerald-700 font-semibold"
                                      : st === "partial"
                                      ? "text-amber-700 font-semibold"
                                      : "text-rose-700 font-semibold"
                                  }
                                >
                                  {avail.total} 题
                                </span>
                                {availParts.length > 0 && (
                                  <span className="text-slate-400 ml-1.5">
                                    （{availParts.join(" / ")}）
                                  </span>
                                )}
                                {st === "short" && (
                                  <span className="block text-[10px] text-rose-600 mt-0.5">
                                    {bp.avoid_recent_papers > 0 && r.avoid_target
                                      ? `距组 1 套还缺 ${needGap} 题 · ${bp.rotation_factor}x 目标 ${r.avoid_target} 题（还缺 ${avoidGap} 题）`
                                      : `目标 ${r.need} 题，还缺 ${needGap} 题`}
                                  </span>
                                )}
                                {st === "partial" && r.avoid_target && (
                                  <span className="block text-[10px] text-amber-700 mt-0.5">
                                    {bp.rotation_factor}x 目标 {r.avoid_target} 题，还缺 {avoidGap} 题
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 分页条（每页 10 个模板） */}
      {filteredList.length > 0 && (
        <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
          <div>
            第 <b className="text-slate-900">{safePage}</b> / {totalPages} 页（共{" "}
            <b className="text-slate-900">{filteredList.length}</b> 个模板，每页 {PAGE_SIZE} 个）
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> 上一页
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              下一页 <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 新建 / 编辑组卷模板弹窗 */}
      {editOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h2 className="text-base font-semibold text-slate-900">
                {editingId
                  ? "编辑组卷模板"
                  : clonedFromCode
                  ? `复制为新组卷模板（源自 ${clonedFromCode}）`
                  : "新建组卷模板"}
              </h2>
              <button
                onClick={() => setEditOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form ref={modalFormRef} onSubmit={saveBlueprint} className="p-5 space-y-5 overflow-y-auto text-xs">
              {clonedFromCode && !editingId && (
                <div className="rounded border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs text-teal-800">
                  已继承「<b>{clonedFromCode}</b>」的全部题型、分值、难度与考点配置。请确认下方新模板名称与代号，可自由修改细节，保存后将创建独立新模板，<b>不会影响原模板</b>。
                </div>
              )}

              {modalError && (
                <div className="rounded border border-red-300 bg-red-50 px-3.5 py-2 text-sm text-red-700">
                  {modalError}
                </div>
              )}

              {/* 1. 基本信息 */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">组卷模板名称 *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="如：S7-1200 认证考试 / G120 训练营结业卷"
                    className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">模板代号 *</label>
                  <input
                    type="text"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm font-mono"
                  />
                </div>
              </div>

              {/* 分类标签（可点选已有标签复用，也可随时新建） */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-[#007a7c]" />
                    分类标签（选填，便于按项目/考试类型筛选）
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newTagInput}
                      onChange={(e) => setNewTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addCustomTag();
                        }
                      }}
                      placeholder="输入新标签名，如 2C训练营"
                      className="w-44 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => addCustomTag()}
                      className="px-2.5 py-1 rounded border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-800 font-medium cursor-pointer"
                    >
                      + 添加标签
                    </button>
                  </div>
                </div>

                {/* 已选标签 */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500">已选标签：</span>
                  {tags.length === 0 ? (
                    <span className="text-[11px] text-slate-400">暂无（可点下方已有标签或输入新建）</span>
                  ) : (
                    tags.map((t) => (
                      <span
                        key={t}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[11px] font-medium"
                      >
                        {t}
                        <button
                          type="button"
                          onClick={() => removeTag(t)}
                          className="hover:text-indigo-200 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))
                  )}
                </div>

                {/* 已有标签快捷复用 */}
                {allKnownTags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/70">
                    <span className="text-[11px] text-slate-500">已有标签（点击复用）：</span>
                    {allKnownTags.map((t) => {
                      const picked = tags.includes(t);
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => (picked ? removeTag(t) : addCustomTag(t))}
                          className={`px-2 py-0.5 rounded-full border text-[11px] cursor-pointer ${
                            picked
                              ? "bg-indigo-100 text-indigo-800 border-indigo-300 font-medium"
                              : "bg-white text-slate-600 border-slate-300 hover:border-indigo-400"
                          }`}
                        >
                          {picked ? "✓ " : "+ "}
                          {t}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 2. 题型与总题数 + 3. 整体难度占比 */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">1. 题型与整卷题量</span>
                    <span className="font-mono text-sm font-bold text-[#007a7c]">
                      总计 {totalQuestionsPreview} 题
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">单选题（题）</label>
                      <input
                        type="number"
                        min={0}
                        value={targetSingle}
                        onChange={(e) =>
                          applyQuestionCounts(
                            Math.max(0, Number(e.target.value) || 0),
                            targetMultiple,
                            targetBlank
                          )
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">多选题（题）</label>
                      <input
                        type="number"
                        min={0}
                        value={targetMultiple}
                        onChange={(e) =>
                          applyQuestionCounts(
                            targetSingle,
                            Math.max(0, Number(e.target.value) || 0),
                            targetBlank
                          )
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">填空题（题）</label>
                      <input
                        type="number"
                        min={0}
                        value={targetBlank}
                        onChange={(e) =>
                          applyQuestionCounts(
                            targetSingle,
                            targetMultiple,
                            Math.max(0, Number(e.target.value) || 0)
                          )
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                      />
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">2. 整体难度占比（%）</span>
                    <span
                      className={`font-mono text-xs font-semibold ${
                        Math.abs(diffPctSum - 100) <= 0.5 ? "text-emerald-700" : "text-rose-600"
                      }`}
                    >
                      合计 {diffPctSum}%{Math.abs(diffPctSum - 100) > 0.5 ? "（需为 100%）" : ""}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">
                        简单 %（约 {previewDiffCounts[0] ?? 0} 题）
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={easyPct}
                        onChange={(e) => setEasyPct(Math.max(0, Number(e.target.value) || 0))}
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">
                        普通 %（约 {previewDiffCounts[1] ?? 0} 题）
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={mediumPct}
                        onChange={(e) => setMediumPct(Math.max(0, Number(e.target.value) || 0))}
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">
                        困难 %（约 {previewDiffCounts[2] ?? 0} 题）
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={hardPct}
                        onChange={(e) => setHardPct(Math.max(0, Number(e.target.value) || 0))}
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* 2.5 活分值与满分 100 分校验（供考前试做真实计分） */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <span className="font-semibold text-slate-900">
                      3. 试卷分值与及格线（强制满分 100 分）
                    </span>
                    <span className="ml-2 text-[11px] text-slate-500">
                      多选题固定规则：全对得满分，少选得一半（如 2 分题得 1 分），错选/多选得 0 分
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-mono text-xs font-bold px-2 py-0.5 rounded border ${
                        scoreIsExact100
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-rose-50 text-rose-700 border-rose-200"
                      }`}
                    >
                      当前总分：{totalScorePreview} / 100 分
                    </span>
                    <button
                      type="button"
                      onClick={handleAutoBalanceScore}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-teal-300 bg-white hover:bg-teal-50 text-teal-800 font-medium cursor-pointer"
                    >
                      <Scale className="w-3.5 h-3.5" /> 自动配平 100 分
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">
                      单选分值（共 {round2(targetSingle * scoreSingle)} 分）
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      max={100}
                      disabled={targetSingle === 0}
                      value={scoreSingle}
                      onChange={(e) => {
                        setScoreSingle(Math.max(0, Number(e.target.value) || 0));
                        setScoreHint("");
                      }}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono disabled:bg-slate-100 disabled:text-slate-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">
                      多选分值（少选得 {round2(scoreMultiple / 2)} 分 · 共{" "}
                      {round2(targetMultiple * scoreMultiple)} 分）
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      max={100}
                      disabled={targetMultiple === 0}
                      value={scoreMultiple}
                      onChange={(e) => {
                        setScoreMultiple(Math.max(0, Number(e.target.value) || 0));
                        setScoreHint("");
                      }}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono disabled:bg-slate-100 disabled:text-slate-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">
                      填空分值（共 {round2(targetBlank * scoreBlank)} 分）
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      max={100}
                      disabled={targetBlank === 0}
                      value={scoreBlank}
                      onChange={(e) => {
                        setScoreBlank(Math.max(0, Number(e.target.value) || 0));
                        setScoreHint("");
                      }}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono disabled:bg-slate-100 disabled:text-slate-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">及格分数线（分）</label>
                    <input
                      type="number"
                      step="1"
                      min={1}
                      max={100}
                      value={passScore}
                      onChange={(e) => setPassScore(Math.min(100, Math.max(1, Number(e.target.value) || 60)))}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                    />
                  </div>
                </div>
                {scoreHint && (
                  <div className={`text-[11px] ${scoreIsExact100 ? "text-teal-700" : "text-rose-600 font-medium"}`}>
                    {scoreHint}
                  </div>
                )}
              </div>

              {/* 4. 考点范围与各考点占比 */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <span className="font-semibold text-slate-900">
                      4. 试卷考点与各考点占比（%）
                    </span>
                    <span
                      className={`ml-2 font-mono font-semibold ${
                        Math.abs(topicPctSum - 100) <= 0.5 ? "text-emerald-700" : "text-rose-600"
                      }`}
                    >
                      当前合计：{topicPctSum}%
                      {Math.abs(topicPctSum - 100) > 0.5 ? "（需调整为 100%）" : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={distributeWeightsEvenly}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-medium cursor-pointer"
                    >
                      <Scale className="w-3.5 h-3.5" /> 一键均分占比
                    </button>
                    <button
                      type="button"
                      onClick={addTopicRow}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-800 font-medium cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> 添加考点
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {topicRules.map((r, idx) => {
                    const subjTopics = topics.filter((t) => t.subject_id === r.subject_id);
                    const autoCount = previewRowCounts[idx] ?? 0;
                    return (
                      <div
                        key={idx}
                        className="border border-slate-200 rounded-lg p-3 bg-white space-y-2"
                      >
                        <div className="grid grid-cols-12 gap-2.5 items-center">
                          <div className="col-span-5 sm:col-span-4">
                            <label className="block text-[11px] text-slate-500 mb-0.5">
                              产品 / 技术对象
                            </label>
                            <select
                              value={r.subject_id}
                              onChange={(e) => {
                                const sid = Number(e.target.value);
                                setTopicRules((prev) =>
                                  prev.map((x, i) =>
                                    i === idx
                                      ? { ...x, subject_id: sid, topic_ids: [], display_label: "" }
                                      : x
                                  )
                                );
                              }}
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                            >
                              {subjects.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="col-span-4 sm:col-span-3">
                            <label className="block text-[11px] text-slate-500 mb-0.5">
                              考点占比（%）
                            </label>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min={1}
                                max={100}
                                value={r.weight_pct}
                                onChange={(e) =>
                                  setTopicRules((prev) =>
                                    prev.map((x, i) =>
                                      i === idx
                                        ? {
                                            ...x,
                                            weight_pct: Math.max(0, Number(e.target.value) || 0),
                                          }
                                        : x
                                    )
                                  )
                                }
                                className="w-20 rounded border border-slate-300 px-2 py-1.5 font-mono text-xs"
                              />
                              <span className="text-slate-500 font-mono whitespace-nowrap">
                                % → <b className="text-slate-800">{autoCount} 题</b>
                              </span>
                            </div>
                          </div>

                          <div className="col-span-3 sm:col-span-5 flex items-end justify-end h-full">
                            {topicRules.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setTopicRules((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-slate-400 hover:text-red-600 px-2 py-1 rounded hover:bg-red-50 cursor-pointer"
                              >
                                删除此行
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
                          <span className="text-[11px] text-slate-500 mr-1">
                            一级考点（不选 = 全部）：
                          </span>
                          {subjTopics.length === 0 ? (
                            <span className="text-[11px] text-slate-400">该产品暂无一级考点</span>
                          ) : (
                            subjTopics.map((t) => {
                              const picked = r.topic_ids.includes(t.id);
                              return (
                                <button
                                  key={t.id}
                                  type="button"
                                  onClick={() =>
                                    setTopicRules((prev) =>
                                      prev.map((x, i) =>
                                        i === idx
                                          ? {
                                              ...x,
                                              display_label: "",
                                              topic_ids: picked
                                                ? x.topic_ids.filter((id) => id !== t.id)
                                                : [...x.topic_ids, t.id],
                                            }
                                          : x
                                      )
                                    )
                                  }
                                  className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                                    picked
                                      ? "bg-teal-600 text-white border-teal-600"
                                      : "bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300"
                                  }`}
                                >
                                  {t.name}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 5. 抽题与导出选项 */}
              <div className="flex flex-wrap items-center gap-5 pt-2 border-t border-slate-100 text-slate-700">
                <label className="inline-flex items-center gap-1.5">
                  避开近
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={avoidRecent}
                    onChange={(e) => setAvoidRecent(Math.max(0, Number(e.target.value) || 0))}
                    className="w-14 rounded border border-slate-300 px-2 py-1 font-mono"
                  />
                  期试卷已用题
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={preferGood}
                    onChange={(e) => setPreferGood(e.target.checked)}
                  />
                  优先抽「好」质量题
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exportIndef}
                    onChange={(e) => setExportIndef(e.target.checked)}
                  />
                  选择题不定项混排导出（2C 取证卷适用）
                </label>
              </div>

              {[...tags, ...(newTagInput.trim() ? [newTagInput.trim()] : [])].some(
                (t) => t.trim().toUpperCase() === "KAAS"
              ) && (
                <div className="rounded-md border border-sky-200 bg-sky-50/60 px-3 py-2.5">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={kaasEasyMode}
                      onChange={(e) => setKaasEasyMode(e.target.checked)}
                      className="rounded border-slate-300 text-sky-700"
                    />
                    <span className="font-medium text-slate-900">
                      开启 KAAS 简单模式（50% 经典老题保底 + 50% 新题避重）
                    </span>
                  </label>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditOpen(false)}
                  className="px-4 py-2 rounded border border-slate-300 cursor-pointer"
                >
                  取消
                </button>
                {editingId !== null && (
                  <button
                    type="button"
                    disabled={savingBp}
                    onClick={handleSaveAsNewFromEdit}
                    title="保留原模板不变，将当前表单配置另存为一份新模板"
                    className="inline-flex items-center gap-1 px-4 py-2 rounded border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-800 font-medium disabled:opacity-60 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> 另存为新模板
                  </button>
                )}
                <button
                  type="submit"
                  disabled={savingBp}
                  className="px-5 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white font-medium disabled:opacity-60 cursor-pointer"
                >
                  {savingBp
                    ? "保存中..."
                    : clonedFromCode && !editingId
                    ? "保存为新模板"
                    : "保存组卷模板"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 组卷确认弹窗 */}
      {genBp && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">按模板智能组卷</h2>
              <button
                onClick={() => setGenBp(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleGeneratePaper} className="p-5 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">试卷标题 *</label>
                <input
                  type="text"
                  required
                  value={genTitle}
                  onChange={(e) => setGenTitle(e.target.value)}
                  className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="rounded bg-slate-50 border border-slate-200 p-3 space-y-1 text-slate-600">
                <div>
                  模板：<b className="text-slate-900">{genBp.name}</b>（共 {genBp.total_questions} 题）
                </div>
                <div>
                  题型：单选 {genBp.target_single} / 多选 {genBp.target_multiple} / 填空{" "}
                  {genBp.target_blank}
                </div>
                <div>
                  难度：简单 {genBp.easy_pct}%（{genBp.target_easy}）/ 普通 {genBp.medium_pct}%（
                  {genBp.target_medium}）/ 困难 {genBp.hard_pct}%（{genBp.target_hard}）
                </div>
                <div>默认自动避开本模板最近 {genBp.avoid_recent_papers} 期试卷已用题</div>
              </div>

              {pastPapers.length > 0 && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    额外避开指定历史试卷（选填）：
                  </label>
                  <div className="max-h-32 overflow-y-auto border border-slate-200 rounded p-2 space-y-1">
                    {pastPapers.slice(0, 15).map((p) => (
                      <label key={p.id} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={genAvoidIds.includes(p.id)}
                          onChange={(e) =>
                            setGenAvoidIds((prev) =>
                              e.target.checked
                                ? [...prev, p.id]
                                : prev.filter((id) => id !== p.id)
                            )
                          }
                        />
                        <span className="font-mono text-slate-500">{p.paper_code}</span>
                        <span className="text-slate-800 truncate">{p.title}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-md border border-teal-200 bg-teal-50/50 p-3 space-y-1">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={genAvoidSimilar}
                    onChange={(e) => {
                      setGenAvoidSimilar(e.target.checked);
                      setGenError("");
                    }}
                    className="mt-0.5 rounded border-slate-300 text-[#007a7c]"
                  />
                  <span>
                    <span className="font-medium text-slate-900">
                      同卷自动避开相似/变式题（推荐，默认开启）
                    </span>
                    <span className="block text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      自动避开题干或选项高度相似的变式题，避免同一张卷出现撞题；若个别考点库存紧张导致抽题不足，可取消勾选后再组卷。
                    </span>
                  </span>
                </label>
              </div>

              {(genBp.tags || []).some((t) => t.trim().toUpperCase() === "KAAS") && (
                <div className="rounded-md border border-sky-200 bg-sky-50/60 px-3 py-2.5">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={genKaasEasyMode}
                      onChange={(e) => {
                        setGenKaasEasyMode(e.target.checked);
                        setGenError("");
                      }}
                      className="rounded border-slate-300 text-sky-700"
                    />
                    <span className="font-medium text-slate-900">
                      开启 KAAS 简单模式（50% 经典老题保底 + 50% 新题避重）
                    </span>
                  </label>
                </div>
              )}

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={genIndef}
                  onChange={(e) => setGenIndef(e.target.checked)}
                />
                选择题不定项混排导出（导出考试星时所有选择题均按多选题格式输出）
              </label>

              {genError && (
                <div className="rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 leading-relaxed">
                  {genError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setGenBp(null)}
                  className="px-4 py-2 rounded border border-slate-300 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={generating}
                  className="px-5 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white font-medium disabled:opacity-60 cursor-pointer"
                >
                  {generating ? "正在智能抽题..." : "立即生成试卷"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
