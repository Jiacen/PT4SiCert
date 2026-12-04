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

export default function DashboardPage() {
  const [multiplier, setMultiplier] = useState<number>(3);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedBpCode, setSelectedBpCode] = useState<string>("");
  const [groupFilter, setGroupFilter] = useState<string>("ALL");
  const [subjectFilter, setSubjectFilter] = useState<string>("ALL");
  const [onlyNonZero, setOnlyNonZero] = useState<boolean>(false);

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
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">库存缺口热力图与运营看板</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            对照 5 套 KAAS 官方蓝图实时标红库存缺口，直接用于向各位讲师派单补题
          </p>
        </div>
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
      </div>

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
              {activeBlueprint.name}（目标 {activeBlueprint.total_questions} 题：40单 + 30多；35简 + 23普 + 12难）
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
                      {r.safe_target}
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
                        <span className="text-red-700">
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
                      href={`/questions/${q.id}`}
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
  );
}
