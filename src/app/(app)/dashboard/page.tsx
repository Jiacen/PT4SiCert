"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  PlusSquare,
  Flame,
  Users,
  BarChart3,
  Award,
  Sparkles,
  ChevronDown,
  ChevronRight,
  ShieldCheck,
} from "lucide-react";

interface GapRule {
  rule_id: number;
  display_label: string;
  subject_id: number;
  subject_name: string;
  quota: { total: number; single: number; multiple: number; easy: number; medium: number; hard: number };
  safe_target: number;
  available: {
    approved_total: number;
    pending_total: number;
    single: number;
    multiple: number;
    easy: number;
    medium: number;
    hard: number;
  };
  shortages: string[];
  status: "critical" | "warning" | "healthy";
}

interface BlueprintGap {
  id: number;
  code: string;
  name: string;
  total_questions: number;
  target_single?: number;
  target_multiple?: number;
  target_blank?: number;
  target_easy?: number;
  target_medium?: number;
  target_hard?: number;
  critical_rules: number;
  warning_rules: number;
  rules: GapRule[];
}

interface HeatmapRow {
  group_name: string;
  subject_id: number;
  subject_code: string;
  subject_name: string;
  topic_id: number | null;
  topic_name: string | null;
  approved_total: number;
  pending_total: number;
  single_approved: number;
  multiple_approved: number;
  blank_approved: number;
  easy_approved: number;
  medium_approved: number;
  hard_approved: number;
}

interface DashboardData {
  safety_multiplier: number;
  summary: {
    total: number;
    approved: number;
    pending: number;
    needs_revision: number;
    retired: number;
    locked: number;
    with_media: number;
    with_analysis: number;
    mutex_groups_count: number;
  };
  heatmap: HeatmapRow[];
  blueprint_gaps: BlueprintGap[];
  high_exposure: Array<{
    id: number;
    short_code: string;
    subject_name: string;
    topic_name: string;
    stem: string;
    exposure_count: number;
    quality_summary: string;
  }>;
  workload: Array<{
    id: number;
    display_name: string;
    username: string;
    total_authored: number;
    approved_authored: number;
    pending_authored: number;
    review_votes: number;
  }>;
}

function heatCellClass(val: number): string {
  if (val === 0) return "bg-red-50 text-red-600 font-semibold";
  if (val <= 3) return "bg-amber-50 text-amber-800 font-medium";
  if (val <= 10) return "bg-teal-50 text-teal-800";
  return "bg-emerald-100 text-emerald-900 font-semibold";
}

interface QuestionPerfItem {
  id: number;
  short_code: string;
  subject_id: number;
  subject_name: string;
  topic_name: string;
  question_type: "single" | "multiple" | "blank";
  difficulty: "easy" | "medium" | "hard";
  review_status: string;
  is_locked: boolean;
  stem: string;
  content_version: number;
  sample_count: number;
  avg_score_rate_pct: number | null;
  full_correct_rate_pct: number | null;
  partial_rate_pct: number | null;
  avg_elapsed_seconds: number | null;
  disputed_count: number;
  suggested_difficulty: "easy" | "medium" | "hard" | null;
  reason: string | null;
  suspect_wrong_key: boolean;
  multi_partial_warn: boolean;
}

interface TeacherPerfItem {
  user_id: number;
  username: string;
  display_name: string;
  role: string;
  role_label: string;
  is_active: boolean;
  clean_blind_count: number;
  blind_avg_score_pct: number | null;
  blind_avg_seconds: number | null;
  exempted_count: number;
  pilot_completed_runs: number;
  pilot_avg_score: number | null;
  pilot_pass_rate_pct: number | null;
  pilot_clean_q_count: number;
  pilot_clean_score_pct: number | null;
  overall_clean_attempts: number;
  overall_score_pct: number | null;
  dispute_flags_total: number;
  confirmed_revisions_caught: number;
  by_subject: Array<{
    subject_id: number;
    subject_name: string;
    attempts: number;
    avg_score_pct: number;
  }>;
}

interface PerformanceData {
  thresholds: {
    min_sample_size: number;
    easy_rate_pct: number;
    hard_rate_pct: number;
    suspect_error_rate_pct: number;
    multi_partial_warn_pct: number;
  };
  summary: {
    tracked_questions: number;
    questions_with_suggestion: number;
    suspect_wrong_questions: number;
    tracked_teachers: number;
  };
  question_stats: QuestionPerfItem[];
  teacher_stats: TeacherPerfItem[];
}

const DIFF_ZH: Record<string, string> = { easy: "简单", medium: "普通", hard: "困难" };
const TYPE_ZH: Record<string, string> = { single: "单选", multiple: "多选", blank: "填空" };

export default function DashboardPage() {
  const [dashTab, setDashTab] = useState<"gaps" | "questions" | "teachers">("gaps");
  const [multiplier, setMultiplier] = useState<number>(3);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedBpCode, setSelectedBpCode] = useState<string>("");
  const [groupFilter, setGroupFilter] = useState<string>("ALL");
  const [subjectFilter, setSubjectFilter] = useState<string>("ALL");
  const [onlyNonZero, setOnlyNonZero] = useState<boolean>(false);

  // Performance analytics state (super_admin only)
  const [perf, setPerf] = useState<PerformanceData | null>(null);
  const [perfLoading, setPerfLoading] = useState(false);
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [perfSubjFilter, setPerfSubjFilter] = useState("ALL");
  const [adoptingId, setAdoptingId] = useState<number | null>(null);
  const [perfMsg, setPerfMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [expandedTeacherIds, setExpandedTeacherIds] = useState<number[]>([]);

  async function loadPerformance() {
    setPerfLoading(true);
    try {
      const res = await fetch("/api/dashboard/performance");
      if (res.ok) {
        const d: PerformanceData = await res.json();
        setPerf(d);
      }
    } finally {
      setPerfLoading(false);
    }
  }

  useEffect(() => {
    loadPerformance();
  }, []);

  async function adoptDifficulty(q: QuestionPerfItem) {
    if (!q.suggested_difficulty) return;
    setAdoptingId(q.id);
    setPerfMsg(null);
    try {
      const res = await fetch("/api/questions/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_difficulty",
          question_ids: [q.id],
          difficulty: q.suggested_difficulty,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "采纳失败");
      if (d.skipped_locked > 0) {
        setPerfMsg({
          type: "err",
          text: `${q.short_code} 当前已锁定，请先在题目详情页解锁后再调整难度`,
        });
      } else {
        setPerfMsg({
          type: "ok",
          text: `已将 ${q.short_code} 难度调整为「${DIFF_ZH[q.suggested_difficulty]}」`,
        });
        await loadPerformance();
      }
    } catch (e) {
      setPerfMsg({ type: "err", text: e instanceof Error ? e.message : "操作失败" });
    } finally {
      setAdoptingId(null);
    }
  }

  useEffect(() => {
    setLoading(true);
    fetch(`/api/dashboard/gaps?safety_multiplier=${multiplier}`)
      .then((r) => r.json())
      .then((d: DashboardData) => {
        setData(d);
        if (!selectedBpCode && d.blueprint_gaps?.length > 0) {
          setSelectedBpCode(d.blueprint_gaps[0].code);
        }
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiplier]);

  const activeBlueprint = useMemo(
    () => data?.blueprint_gaps.find((b) => b.code === selectedBpCode) || data?.blueprint_gaps[0] || null,
    [data, selectedBpCode]
  );

  const allGroups = useMemo(() => {
    if (!data) return [];
    return Array.from(new Set(data.heatmap.map((h) => h.group_name)));
  }, [data]);

  const subjectsInGroup = useMemo(() => {
    if (!data) return [];
    const seen = new Map<number, string>();
    for (const row of data.heatmap) {
      if (groupFilter !== "ALL" && row.group_name !== groupFilter) continue;
      if (!seen.has(row.subject_id)) seen.set(row.subject_id, row.subject_name);
    }
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [data, groupFilter]);

  const groupedHeatmap = useMemo(() => {
    if (!data) return [];
    const filtered = data.heatmap.filter((row) => {
      if (groupFilter !== "ALL" && row.group_name !== groupFilter) return false;
      if (subjectFilter !== "ALL" && String(row.subject_id) !== subjectFilter) return false;
      if (onlyNonZero && row.approved_total === 0 && row.pending_total === 0) return false;
      return true;
    });

    const blocks: Array<{
      subject_id: number;
      subject_name: string;
      group_name: string;
      approved_sum: number;
      pending_sum: number;
      rows: HeatmapRow[];
    }> = [];
    const bySubj = new Map<number, (typeof blocks)[number]>();
    for (const row of filtered) {
      let b = bySubj.get(row.subject_id);
      if (!b) {
        b = {
          subject_id: row.subject_id,
          subject_name: row.subject_name,
          group_name: row.group_name,
          approved_sum: 0,
          pending_sum: 0,
          rows: [],
        };
        bySubj.set(row.subject_id, b);
        blocks.push(b);
      }
      b.approved_sum += row.approved_total;
      b.pending_sum += row.pending_total;
      b.rows.push(row);
    }
    return blocks;
  }, [data, groupFilter, subjectFilter, onlyNonZero]);

  if (loading && !data) {
    return <div className="p-10 text-center text-slate-400">正在汇总题库库存与蓝图缺口...</div>;
  }
  if (!data) {
    return <div className="p-8 text-center text-red-600">加载库存看板失败</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">运营看板与实测分析（仅超级管理员）</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            库存缺口热力图、题目实测难度建议，以及基于盲做与考前试做的内部教师实测水平分析
          </p>
        </div>
        {dashTab === "gaps" && (
          <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-md px-3 py-1.5 text-xs">
            <span className="text-slate-600 font-medium">库存安全倍数：</span>
            {[1.5, 3, 5].map((m) => (
              <button
                key={m}
                onClick={() => setMultiplier(m)}
                className={`px-2 py-1 rounded font-mono cursor-pointer ${
                  multiplier === m
                    ? "bg-[#007a7c] text-white font-semibold"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {m}x
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 3 大超级管理员分析视图切换 */}
      <div className="flex items-center gap-2 border-b border-slate-200 flex-wrap">
        <button
          type="button"
          onClick={() => setDashTab("gaps")}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
            dashTab === "gaps"
              ? "border-[#007a7c] text-[#007a7c]"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <BarChart3 className="w-4 h-4" /> 库存缺口热力图
        </button>
        <button
          type="button"
          onClick={() => setDashTab("questions")}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
            dashTab === "questions"
              ? "border-[#007a7c] text-[#007a7c]"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <Sparkles className="w-4 h-4" /> 题目实测与难度建议
          {perf && perf.summary.questions_with_suggestion + perf.summary.suspect_wrong_questions > 0 && (
            <span className="ml-1 px-1.5 py-0.5 text-[10px] rounded-full bg-amber-100 text-amber-800 font-mono">
              {perf.summary.questions_with_suggestion}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setDashTab("teachers")}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
            dashTab === "teachers"
              ? "border-[#007a7c] text-[#007a7c]"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <Award className="w-4 h-4" /> 教师实测水平分析（私密）
        </button>
      </div>

      {dashTab === "gaps" && (
        <div className="space-y-6">

      {/* KPI 总览 */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: "全库总题数", value: data.summary.total, cls: "text-slate-900" },
          { label: "已审核可用", value: data.summary.approved, cls: "text-emerald-700" },
          { label: "待审核（待复核）", value: data.summary.pending, cls: "text-amber-700" },
          { label: "含私有配图", value: data.summary.with_media, cls: "text-sky-700" },
          { label: "含答案解析", value: data.summary.with_analysis, cls: "text-teal-700" },
          { label: "已锁定防误改", value: data.summary.locked, cls: "text-slate-700" },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="bg-white border border-slate-200 rounded-lg px-3.5 py-3"
          >
            <div className="text-[11px] text-slate-500">{kpi.label}</div>
            <div className={`text-2xl font-bold tabular-nums mt-1 ${kpi.cls}`}>{kpi.value}</div>
          </div>
        ))}
      </div>

      {/* 1. 5 套 KAAS 蓝图配额缺口标红对照 */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              KAAS 预设蓝图配额缺口诊断（当前安全倍数 {multiplier}x）
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              红色 = 已审核题池不足单卷配额（连 1 套都凑不齐）；琥珀色 = 低于 {multiplier}x 安全轮换倍数
            </p>
          </div>
        </div>

        {/* 蓝图选择标签 */}
        <div className="p-3 border-b border-slate-100 flex flex-wrap gap-2">
          {data.blueprint_gaps.map((bp) => {
            const active = activeBlueprint?.code === bp.code;
            return (
              <button
                key={bp.code}
                onClick={() => setSelectedBpCode(bp.code)}
                className={`px-3 py-2 rounded border text-left text-xs transition-colors cursor-pointer ${
                  active
                    ? "border-[#007a7c] bg-teal-50 text-[#005c5e]"
                    : "border-slate-200 bg-white hover:border-slate-300 text-slate-700"
                }`}
              >
                <div className="font-semibold">{bp.code}</div>
                <div className="flex items-center gap-2 mt-1 text-[11px]">
                  {bp.critical_rules > 0 ? (
                    <span className="text-red-600 font-semibold">
                      严重缺口 {bp.critical_rules} 行
                    </span>
                  ) : bp.warning_rules > 0 ? (
                    <span className="text-amber-700 font-medium">
                      安全预警 {bp.warning_rules} 行
                    </span>
                  ) : (
                    <span className="text-emerald-700 font-medium">全部达标</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {activeBlueprint && (
          <div className="overflow-x-auto">
            <div className="px-4 py-2.5 bg-slate-50/70 text-xs font-medium text-slate-700 border-b border-slate-100">
              {activeBlueprint.name}（目标 {activeBlueprint.total_questions} 题：
              {[
                (activeBlueprint.target_single ?? 0) > 0 ? `${activeBlueprint.target_single}单` : null,
                (activeBlueprint.target_multiple ?? 0) > 0 ? `${activeBlueprint.target_multiple}多` : null,
                (activeBlueprint.target_blank ?? 0) > 0 ? `${activeBlueprint.target_blank}填` : null,
              ]
                .filter(Boolean)
                .join(" + ")}
              ；{activeBlueprint.target_easy ?? 0}简 + {activeBlueprint.target_medium ?? 0}普 +{" "}
              {activeBlueprint.target_hard ?? 0}难）
            </div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                <tr>
                  <th className="px-3 py-2">状态</th>
                  <th className="px-3 py-2">产品 / 规则行考点</th>
                  <th className="px-3 py-2 text-center">单卷配额</th>
                  <th className="px-3 py-2 text-center">安全目标 ({multiplier}x)</th>
                  <th className="px-3 py-2 text-center">已审核 / 待审</th>
                  <th className="px-3 py-2 text-center">单选 (有/需)</th>
                  <th className="px-3 py-2 text-center">多选 (有/需)</th>
                  <th className="px-3 py-2 text-center">简 / 普 / 难 (可用)</th>
                  <th className="px-3 py-2">缺口诊断与派单</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeBlueprint.rules.map((r) => (
                  <tr
                    key={r.rule_id}
                    className={
                      r.status === "critical"
                        ? "bg-red-50/60"
                        : r.status === "warning"
                        ? "bg-amber-50/40"
                        : ""
                    }
                  >
                    <td className="px-3 py-2.5">
                      {r.status === "critical" ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-100 text-red-800 border border-red-300 font-semibold">
                          <AlertOctagon className="w-3 h-3" /> 严重缺口
                        </span>
                      ) : r.status === "warning" ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-medium">
                          <AlertTriangle className="w-3 h-3" /> 低于{multiplier}x
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3" /> 充足
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-900">{r.subject_name}</div>
                      <div className="text-slate-500">{r.display_label}</div>
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                      {r.quota.total}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono tabular-nums font-semibold">
                      <div>{r.safe_target}</div>
                      {r.available.approved_total < r.safe_target && (
                        <div className="text-[10px] font-normal text-amber-700">
                          还缺 {r.safe_target - r.available.approved_total}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                      <span
                        className={
                          r.available.approved_total < r.quota.total
                            ? "text-red-700 font-bold"
                            : "text-slate-900 font-semibold"
                        }
                      >
                        {r.available.approved_total}
                      </span>
                      <span className="text-slate-400"> / +{r.available.pending_total}待审</span>
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                      <span
                        className={
                          r.available.single < r.quota.single ? "text-red-700 font-bold" : ""
                        }
                      >
                        {r.available.single}
                      </span>
                      /{r.quota.single}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                      <span
                        className={
                          r.available.multiple < r.quota.multiple ? "text-red-700 font-bold" : ""
                        }
                      >
                        {r.available.multiple}
                      </span>
                      /{r.quota.multiple}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                      <span className={r.available.easy < r.quota.easy ? "text-red-700 font-bold" : ""}>
                        {r.available.easy}
                      </span>
                      /{r.quota.easy} ·{" "}
                      <span
                        className={r.available.medium < r.quota.medium ? "text-red-700 font-bold" : ""}
                      >
                        {r.available.medium}
                      </span>
                      /{r.quota.medium} ·{" "}
                      <span className={r.available.hard < r.quota.hard ? "text-red-700 font-bold" : ""}>
                        {r.available.hard}
                      </span>
                      /{r.quota.hard}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className={r.shortages.length > 0 ? "text-red-700" : "text-emerald-700"}>
                          {r.shortages.length > 0 ? r.shortages.join("，") : "库存健康"}
                        </span>
                        {r.status !== "healthy" && (
                          <Link
                            href={`/questions/new?subject_id=${r.subject_id}`}
                            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-[#007a7c] text-white hover:bg-[#005c5e]"
                          >
                            <PlusSquare className="w-3 h-3" /> 去补题
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 2. 33 产品 × 一级考点 × 题型 × 难度 库存热力图 */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              全库库存热力图（33 产品 × 一级考点 × 题型 × 难度）
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              色阶按已审核库存着色：红 = 0 题，琥珀 = 1–3 题，青 = 4–10 题，绿 &gt; 10 题
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={groupFilter}
              onChange={(e) => {
                setGroupFilter(e.target.value);
                setSubjectFilter("ALL");
              }}
              className="rounded border border-slate-300 bg-white px-2.5 py-1"
            >
              <option value="ALL">全部 7 个展示分组</option>
              {allGroups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 max-w-56"
            >
              <option value="ALL">全部产品（{subjectsInGroup.length}）</option>
              {subjectsInGroup.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.name}
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-slate-200 bg-white cursor-pointer">
              <input
                type="checkbox"
                checked={onlyNonZero}
                onChange={(e) => setOnlyNonZero(e.target.checked)}
              />
              仅看有题考点
            </label>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[56vh] overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0 z-10">
              <tr>
                <th className="px-3 py-2 text-left w-56 border-r border-slate-200">产品 / 分组</th>
                <th className="px-3 py-2 text-left">标准化一级考点</th>
                <th className="px-2 py-2 text-center w-16">已审核</th>
                <th className="px-2 py-2 text-center w-16">待审核</th>
                <th className="px-2 py-2 text-center w-14">单选</th>
                <th className="px-2 py-2 text-center w-14">多选</th>
                <th className="px-2 py-2 text-center w-14">填空</th>
                <th className="px-2 py-2 text-center w-14">简单</th>
                <th className="px-2 py-2 text-center w-14">普通</th>
                <th className="px-2 py-2 text-center w-14">困难</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {groupedHeatmap.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                    当前筛选条件下暂无考点数据
                  </td>
                </tr>
              ) : (
                groupedHeatmap.map((block, bIdx) =>
                  block.rows.map((row, rIdx) => (
                    <tr
                      key={`${row.subject_id}-${row.topic_id ?? rIdx}`}
                      className={`hover:bg-slate-50/60 ${
                        bIdx > 0 && rIdx === 0 ? "border-t-2 border-slate-200" : ""
                      }`}
                    >
                      {rIdx === 0 && (
                        <td
                          rowSpan={block.rows.length}
                          className="px-3 py-2.5 align-top bg-white border-r border-slate-200"
                        >
                          <div className="font-semibold text-slate-900">{block.subject_name}</div>
                          <div className="text-[11px] text-slate-400 mt-0.5">{block.group_name}</div>
                          <div className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-600 bg-slate-50 border border-slate-200 rounded px-1.5 py-0.5">
                            <span>已审 {block.approved_sum}</span>
                            {block.pending_sum > 0 && (
                              <span className="text-amber-700">+{block.pending_sum}待审</span>
                            )}
                          </div>
                        </td>
                      )}
                      <td className="px-3 py-2 text-slate-700">
                        {row.topic_name || <span className="text-amber-600 italic">（考点暂空）</span>}
                      </td>
                      <td className={`px-2 py-2 text-center font-mono tabular-nums ${heatCellClass(row.approved_total)}`}>
                        {row.approved_total}
                      </td>
                      <td className="px-2 py-2 text-center font-mono tabular-nums text-amber-700">
                        {row.pending_total > 0 ? `+${row.pending_total}` : "0"}
                      </td>
                      <td className={`px-2 py-2 text-center font-mono tabular-nums ${heatCellClass(row.single_approved)}`}>
                        {row.single_approved}
                      </td>
                      <td className={`px-2 py-2 text-center font-mono tabular-nums ${heatCellClass(row.multiple_approved)}`}>
                        {row.multiple_approved}
                      </td>
                      <td className="px-2 py-2 text-center font-mono tabular-nums text-slate-500">
                        {row.blank_approved}
                      </td>
                      <td className={`px-2 py-2 text-center font-mono tabular-nums ${heatCellClass(row.easy_approved)}`}>
                        {row.easy_approved}
                      </td>
                      <td className={`px-2 py-2 text-center font-mono tabular-nums ${heatCellClass(row.medium_approved)}`}>
                        {row.medium_approved}
                      </td>
                      <td className={`px-2 py-2 text-center font-mono tabular-nums ${heatCellClass(row.hard_approved)}`}>
                        {row.hard_approved}
                      </td>
                    </tr>
                  ))
                )
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. 高曝光题（仅累计出卷 ≥ 5 次时显示） & 同事工作量统计 */}
      <div
        className={`grid grid-cols-1 gap-5 ${
          data.high_exposure.length > 0 ? "lg:grid-cols-2" : ""
        }`}
      >
        {data.high_exposure.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Flame className="w-4 h-4 text-orange-500" />
              高曝光题目 Top 15（累计出卷 ≥ 5 次）
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {data.high_exposure.map((q) => (
                <div key={q.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/questions/${q.id}?from=%2Fdashboard`}
                      className="font-mono font-semibold text-[#007a7c] hover:underline mr-2"
                    >
                      {q.short_code}
                    </Link>
                    <span className="text-slate-500 mr-2">[{q.subject_name}]</span>
                    <span className="text-slate-800 line-clamp-1">{q.stem}</span>
                  </div>
                  <span className="shrink-0 font-mono px-2 py-0.5 rounded bg-orange-50 text-orange-800 border border-orange-200 tabular-nums">
                    {q.exposure_count} 次
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Users className="w-4 h-4 text-[#007a7c]" />
            内部同事出题与众评工作量统计
          </div>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
              <tr>
                <th className="px-4 py-2">姓名</th>
                <th className="px-3 py-2 text-right">负责总题数</th>
                <th className="px-3 py-2 text-right">已审核</th>
                <th className="px-3 py-2 text-right">待审核</th>
                <th className="px-4 py-2 text-right">众评票数</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.workload.map((w) => (
                <tr key={w.id}>
                  <td className="px-4 py-2.5 font-medium text-slate-900">
                    {w.display_name}{" "}
                    <span className="text-slate-400 font-mono font-normal">@{w.username}</span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">
                    {w.total_authored}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                    {w.approved_authored}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700">
                    {w.pending_authored}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {w.review_votes}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
        </div>
      )}

      {/* Tab 2: 题目实测与难度建议 */}
      {dashTab === "questions" && (
        <div className="space-y-4">
          {perf && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 text-xs text-slate-600 flex items-center justify-between flex-wrap gap-2">
              <div>
                当前阈值：最小有效样本 <b>{perf.thresholds.min_sample_size}</b> 人次 · 简单线{" "}
                <b>≥{perf.thresholds.easy_rate_pct}%</b> · 困难线{" "}
                <b>≤{perf.thresholds.hard_rate_pct}%</b> · 疑似错题红线{" "}
                <b>&lt;{perf.thresholds.suspect_error_rate_pct}%</b>（仅统计当前最新内容版本且排除差评/标疑的争议样本）
              </div>
              <Link href="/admin/thresholds" className="text-[#007a7c] hover:underline font-medium">
                去阈值标准页面调整 →
              </Link>
            </div>
          )}

          {perfMsg && (
            <div
              className={`rounded border px-4 py-2 text-xs ${
                perfMsg.type === "ok"
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-rose-300 bg-rose-50 text-rose-700"
              }`}
            >
              {perfMsg.text}
            </div>
          )}

          <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={perfSubjFilter}
                onChange={(e) => setPerfSubjFilter(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
              >
                <option value="ALL">全部产品</option>
                {Array.from(
                  new Map(
                    (perf?.question_stats || []).map((q) => [q.subject_id, q.subject_name])
                  ).entries()
                ).map(([sid, sName]) => (
                  <option key={sid} value={String(sid)}>
                    {sName}
                  </option>
                ))}
              </select>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={onlyAlerts}
                  onChange={(e) => setOnlyAlerts(e.target.checked)}
                />
                仅看有难度建议或质量预警的题目
              </label>
            </div>
            <div className="text-slate-500">
              已有实测作答记录题目：<b>{perf?.summary.tracked_questions ?? 0}</b> 道 · 触发难度建议：
              <b className="text-amber-700">{perf?.summary.questions_with_suggestion ?? 0}</b> 道 · 疑似错题：
              <b className="text-rose-600">{perf?.summary.suspect_wrong_questions ?? 0}</b> 道
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                <tr>
                  <th className="px-3 py-2.5 w-32">短编号 / 版本</th>
                  <th className="px-3 py-2.5">产品 / 题干摘要</th>
                  <th className="px-3 py-2.5 w-20 text-center">当前难度</th>
                  <th className="px-3 py-2.5 w-28 text-center">有效样本 / 争议</th>
                  <th className="px-3 py-2.5 w-28 text-center">实测得分率</th>
                  <th className="px-3 py-2.5 w-56">系统建议与预警</th>
                  <th className="px-3 py-2.5 w-28 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {perfLoading && !perf ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                      正在汇总题目实测数据...
                    </td>
                  </tr>
                ) : (
                  (() => {
                    const rows = (perf?.question_stats || []).filter((q) => {
                      if (perfSubjFilter !== "ALL" && String(q.subject_id) !== perfSubjFilter)
                        return false;
                      if (
                        onlyAlerts &&
                        !q.suggested_difficulty &&
                        !q.suspect_wrong_key &&
                        !q.multi_partial_warn
                      )
                        return false;
                      return true;
                    });
                    if (rows.length === 0) {
                      return (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                            暂无符合条件的题目实测记录。待老师在「做题式众评（盲做）」或「考前试做」答题后将自动累计。
                          </td>
                        </tr>
                      );
                    }
                    return rows.map((q) => (
                      <tr key={q.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-mono">
                          <Link
                            href={`/questions/${q.id}?from=%2Fdashboard`}
                            className="font-semibold text-[#007a7c] hover:underline"
                          >
                            {q.short_code}
                          </Link>
                          <div className="text-[10px] text-slate-400">
                            {TYPE_ZH[q.question_type]} · v{q.content_version}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="text-[11px] text-slate-500">
                            {q.subject_name} / {q.topic_name}
                          </div>
                          <div className="text-slate-800 line-clamp-1 mt-0.5">{q.stem}</div>
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                            {DIFF_ZH[q.difficulty]}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                          <b>{q.sample_count}</b> 人
                          {q.disputed_count > 0 && (
                            <span className="ml-1 text-rose-600" title="已自动排除的差评/标疑争议作答">
                              ({q.disputed_count}疑)
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                          {q.avg_score_rate_pct !== null ? (
                            <span
                              className={
                                q.suspect_wrong_key
                                  ? "text-rose-600 font-bold"
                                  : q.avg_score_rate_pct >= (perf?.thresholds.easy_rate_pct ?? 85)
                                  ? "text-emerald-700 font-semibold"
                                  : "text-slate-800 font-semibold"
                              }
                            >
                              {q.avg_score_rate_pct}%
                            </span>
                          ) : (
                            "—"
                          )}
                          {q.avg_elapsed_seconds !== null && (
                            <div className="text-[10px] text-slate-400">均 {q.avg_elapsed_seconds}s</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 space-y-1">
                          {q.suspect_wrong_key && (
                            <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-medium mr-1">
                              <AlertOctagon className="w-3 h-3" /> 疑似答案/题干有误
                            </div>
                          )}
                          {q.multi_partial_warn && (
                            <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[11px] mr-1">
                              <AlertTriangle className="w-3 h-3" /> 多选漏选集中
                            </div>
                          )}
                          {q.suggested_difficulty ? (
                            <div className="text-teal-800 font-medium">
                              建议调为「{DIFF_ZH[q.suggested_difficulty]}」
                            </div>
                          ) : q.sample_count < (perf?.thresholds.min_sample_size ?? 5) ? (
                            <span className="text-slate-400">
                              样本积累中（需 ≥{perf?.thresholds.min_sample_size ?? 5} 人）
                            </span>
                          ) : (
                            <span className="text-emerald-700">当前难度合理</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {q.suggested_difficulty ? (
                            <button
                              type="button"
                              disabled={adoptingId === q.id}
                              onClick={() => adoptDifficulty(q)}
                              className="px-2.5 py-1 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-[11px] font-medium disabled:opacity-50 cursor-pointer"
                            >
                              {adoptingId === q.id
                                ? "处理中..."
                                : `采纳为${DIFF_ZH[q.suggested_difficulty]}`}
                            </button>
                          ) : (
                            <Link
                              href={`/questions/${q.id}?from=%2Fdashboard`}
                              className="text-[#007a7c] hover:underline"
                            >
                              查看详情
                            </Link>
                          )}
                        </td>
                      </tr>
                    ));
                  })()
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: 教师实测水平分析（仅超管私密可见） */}
      {dashTab === "teachers" && (
        <div className="space-y-4">
          <div className="rounded-lg border border-teal-200 bg-teal-50/70 px-4 py-3 text-xs text-teal-900 flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-[#007a7c] shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-semibold">
                仅超级管理员可见 · 公平统计原则（争议免责 + 修订自动平反）
              </div>
              <div className="text-teal-800/90">
                1) 仅统计真实盲做（切换明答快审不计入）与已交卷的考前试做；2) 老师盲做/试做答错但提交了「不好」或「标疑」说明，或事后管理员确实修订了该题题干/选项/答案，均<b>自动免除错题扣分</b>，并记入正向的「纠错发现贡献」；3) 点击任意行可展开查看各产品线细分正确率，避免跨专业答题误判。
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                <tr>
                  <th className="px-3 py-2.5">姓名 / 角色</th>
                  <th className="px-3 py-2.5 text-center">有效盲做（题 / 得分率）</th>
                  <th className="px-3 py-2.5 text-center">考前试做（卷 / 均分 / 及格率）</th>
                  <th className="px-3 py-2.5 text-center">综合有效得分率</th>
                  <th className="px-3 py-2.5 text-center">纠错贡献（标疑差评 / 推动修订）</th>
                  <th className="px-3 py-2.5 text-center">免责平反题</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {perfLoading && !perf ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                      正在汇总教师实测水平数据...
                    </td>
                  </tr>
                ) : (perf?.teacher_stats || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                      暂无教师作答记录
                    </td>
                  </tr>
                ) : (
                  (perf?.teacher_stats || []).map((t) => {
                    const expanded = expandedTeacherIds.includes(t.user_id);
                    const toggle = () =>
                      setExpandedTeacherIds((prev) =>
                        prev.includes(t.user_id)
                          ? prev.filter((id) => id !== t.user_id)
                          : [...prev, t.user_id]
                      );
                    return (
                      <tr key={t.user_id} className="hover:bg-slate-50/60 align-top">
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            onClick={toggle}
                            className="flex items-center gap-1.5 text-left cursor-pointer"
                          >
                            {t.by_subject.length > 0 ? (
                              expanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-[#007a7c]" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                              )
                            ) : (
                              <span className="w-3.5 inline-block" />
                            )}
                            <div>
                              <span className="font-semibold text-slate-900">{t.display_name}</span>
                              <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                {t.role_label}
                              </span>
                              {!t.is_active && (
                                <span className="ml-1 text-[10px] text-rose-500">(已停用)</span>
                              )}
                            </div>
                          </button>
                          {expanded && t.by_subject.length > 0 && (
                            <div className="mt-2 ml-5 flex flex-wrap gap-1.5">
                              {t.by_subject.map((sb) => (
                                <span
                                  key={sb.subject_id}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] text-slate-700"
                                >
                                  <span>{sb.subject_name}</span>
                                  <b
                                    className={
                                      sb.avg_score_pct >= 80
                                        ? "text-emerald-700"
                                        : sb.avg_score_pct < 60
                                        ? "text-rose-600"
                                        : "text-slate-900"
                                    }
                                  >
                                    {sb.avg_score_pct}%
                                  </b>
                                  <span className="text-slate-400">({sb.attempts}题)</span>
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                          {t.clean_blind_count > 0 ? (
                            <>
                              <b>{t.clean_blind_count}</b> 题 ·{" "}
                              <span className="text-[#007a7c] font-semibold">
                                {t.blind_avg_score_pct}%
                              </span>
                              {t.blind_avg_seconds !== null && (
                                <div className="text-[10px] text-slate-400">
                                  均 {t.blind_avg_seconds}s/题
                                </div>
                              )}
                            </>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                          {t.pilot_completed_runs > 0 ? (
                            <>
                              <b>{t.pilot_completed_runs}</b> 卷 ·{" "}
                              <span className="font-semibold text-emerald-700">
                                {t.pilot_avg_score} 分
                              </span>
                              <div className="text-[10px] text-slate-500">
                                及格率 {t.pilot_pass_rate_pct}%
                              </div>
                            </>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                          {t.overall_score_pct !== null ? (
                            <span
                              className={`text-sm font-bold ${
                                t.overall_score_pct >= 80
                                  ? "text-emerald-700"
                                  : t.overall_score_pct < 60
                                  ? "text-rose-600"
                                  : "text-slate-800"
                              }`}
                            >
                              {t.overall_score_pct}%
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                          {t.dispute_flags_total > 0 ? (
                            <span>
                              <b>{t.dispute_flags_total}</b> 次
                              {t.confirmed_revisions_caught > 0 && (
                                <span className="ml-1 text-emerald-700 font-semibold">
                                  （{t.confirmed_revisions_caught} 题已采纳修订）
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums text-slate-600">
                          {t.exempted_count}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
