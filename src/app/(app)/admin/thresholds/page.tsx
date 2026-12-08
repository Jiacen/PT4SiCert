"use client";

import { useEffect, useState } from "react";
import { RotateCcw, Save, ShieldAlert, SlidersHorizontal } from "lucide-react";
import type { AnalyticsThresholds } from "@/lib/thresholds";

export default function AdminThresholdsPage() {
  const [thresholds, setThresholds] = useState<AnalyticsThresholds | null>(null);
  const [defaultThresholds, setDefaultThresholds] = useState<AnalyticsThresholds | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const res = await fetch("/api/admin/settings/thresholds");
        if (res.status === 403) {
          if (active) setForbidden(true);
          return;
        }
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "加载阈值标准失败");
        if (active && data.thresholds) {
          setThresholds(data.thresholds);
          setDefaultThresholds(data.defaults || data.thresholds);
        }
      } catch (err) {
        if (active) {
          setMsg({ type: "err", text: err instanceof Error ? err.message : "加载失败" });
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!thresholds) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/settings/thresholds", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(thresholds),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存阈值失败");
      setThresholds(data.thresholds);
      setMsg({ type: "ok", text: "难度建议与质量评定阈值已保存并立即生效" });
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "保存失败" });
    } finally {
      setSaving(false);
    }
  }

  if (forbidden) {
    return (
      <div className="max-w-xl rounded-lg border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800 flex items-start gap-3">
        <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
        <div>
          <div className="font-semibold">无权访问此页面</div>
          <p className="text-xs text-rose-700 mt-1">「阈值标准」仅限超级管理员查看与配置。</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">阈值标准</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          配置基于内部盲做与考前试做实测数据的难度调整建议阈值，以及众评质量升「好」的门槛标准。
        </p>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-slate-400 text-sm">
          加载配置中...
        </div>
      ) : thresholds ? (
        <form
          onSubmit={handleSave}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-5"
        >
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-1.5">
                <SlidersHorizontal className="w-4 h-4 text-[#007a7c]" />
                难度建议与质量评定阈值配置
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                基于内部盲做与考前试做实测数据给出难度调整建议（只提示、不自动改题），以及众评质量升「好」门槛
              </p>
            </div>
            {defaultThresholds && (
              <button
                type="button"
                onClick={() => {
                  setThresholds({ ...defaultThresholds });
                  setMsg(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs text-slate-700 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> 恢复推荐默认值
              </button>
            )}
          </div>

          {msg && (
            <div
              className={`rounded border px-3.5 py-2 text-xs ${
                msg.type === "ok"
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-red-300 bg-red-50 text-red-700"
              }`}
            >
              {msg.text}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                最小有效作答样本数（人次）
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={thresholds.min_sample_size}
                onChange={(e) =>
                  setThresholds({ ...thresholds, min_sample_size: Number(e.target.value) || 5 })
                }
                className="w-full rounded border border-slate-300 px-3 py-1.5 font-mono"
              />
              <p className="text-[11px] text-slate-400 mt-0.5">达到该有效人次才触发难度建议与预警</p>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                建议调为「简单」得分率线（%）
              </label>
              <input
                type="number"
                min={50}
                max={99}
                value={thresholds.easy_rate_pct}
                onChange={(e) =>
                  setThresholds({ ...thresholds, easy_rate_pct: Number(e.target.value) || 85 })
                }
                className="w-full rounded border border-slate-300 px-3 py-1.5 font-mono"
              />
              <p className="text-[11px] text-slate-400 mt-0.5">内部实测 ≥ 此比例提示偏易（默认 85%）</p>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                建议调为「困难」得分率线（%）
              </label>
              <input
                type="number"
                min={10}
                max={90}
                value={thresholds.hard_rate_pct}
                onChange={(e) =>
                  setThresholds({ ...thresholds, hard_rate_pct: Number(e.target.value) || 55 })
                }
                className="w-full rounded border border-slate-300 px-3 py-1.5 font-mono"
              />
              <p className="text-[11px] text-slate-400 mt-0.5">内部实测 ≤ 此比例提示偏难（默认 55%）</p>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                疑似错题 / 答案有误红线（%）
              </label>
              <input
                type="number"
                min={5}
                max={80}
                value={thresholds.suspect_error_rate_pct}
                onChange={(e) =>
                  setThresholds({
                    ...thresholds,
                    suspect_error_rate_pct: Number(e.target.value) || 30,
                  })
                }
                className="w-full rounded border border-slate-300 px-3 py-1.5 font-mono"
              />
              <p className="text-[11px] text-slate-400 mt-0.5">内部实测 &lt; 此比例双预警核查答案（默认 30%）</p>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                多选题漏选集中预警线（%）
              </label>
              <input
                type="number"
                min={10}
                max={95}
                value={thresholds.multi_partial_warn_pct}
                onChange={(e) =>
                  setThresholds({
                    ...thresholds,
                    multi_partial_warn_pct: Number(e.target.value) || 50,
                  })
                }
                className="w-full rounded border border-slate-300 px-3 py-1.5 font-mono"
              />
              <p className="text-[11px] text-slate-400 mt-0.5">多选全对 &lt; 30% 且少选 ≥ 此比例标黄（默认 50%）</p>
            </div>

            <div className="sm:col-span-2 lg:col-span-1 grid grid-cols-2 gap-2">
              <div>
                <label className="block font-medium text-slate-700 mb-1">升「好」最少好评数</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={thresholds.quality_good_min_votes}
                  onChange={(e) =>
                    setThresholds({
                      ...thresholds,
                      quality_good_min_votes: Number(e.target.value) || 2,
                    })
                  }
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">升「好」好评率 (%)</label>
                <input
                  type="number"
                  min={30}
                  max={100}
                  value={thresholds.quality_good_min_ratio_pct}
                  onChange={(e) =>
                    setThresholds({
                      ...thresholds,
                      quality_good_min_ratio_pct: Number(e.target.value) || 60,
                    })
                  }
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
                />
              </div>
              <p className="col-span-2 text-[11px] text-slate-400">
                无未解决差评且同时满足两项才升「好」（默认 ≥2 票且 ≥60%）
              </p>
            </div>
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-sm font-medium disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {saving ? "保存中..." : "保存阈值配置"}
            </button>
          </div>
        </form>
      ) : (
        <div className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {msg?.text || "无法加载阈值配置"}
        </div>
      )}
    </div>
  );
}
