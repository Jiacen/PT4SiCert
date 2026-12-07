"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  XCircle,
  Zap,
  Save,
  KeyRound,
  ShieldAlert,
  SlidersHorizontal,
  RotateCcw,
} from "lucide-react";
import type { AnalyticsThresholds } from "@/lib/thresholds";

interface AiPreset {
  id: string;
  name: string;
  base_url: string;
  model: string;
  note: string;
}

interface AiConfigView {
  enabled: boolean;
  source: "database" | "env" | "none";
  provider_preset: string;
  base_url: string;
  model: string;
  masked_api_key: string;
  has_key: boolean;
  last_test_ok: boolean | null;
  last_test_at: string | null;
  last_test_latency_ms: number | null;
  last_test_model: string | null;
  last_test_error: string | null;
}

export default function AdminAiSettingsPage() {
  const [config, setConfig] = useState<AiConfigView | null>(null);
  const [presets, setPresets] = useState<AiPreset[]>([]);
  const [providerPreset, setProviderPreset] = useState("deepseek");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latency_ms?: number;
    model_reply?: string;
    error?: string;
    used_model?: string;
  } | null>(null);

  // Analytics & quality thresholds (super_admin)
  const [thresholds, setThresholds] = useState<AnalyticsThresholds | null>(null);
  const [defaultThresholds, setDefaultThresholds] = useState<AnalyticsThresholds | null>(null);
  const [savingTh, setSavingTh] = useState(false);
  const [thMsg, setThMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function loadThresholds() {
    try {
      const res = await fetch("/api/admin/settings/thresholds");
      const data = await res.json();
      if (res.ok && data.thresholds) {
        setThresholds(data.thresholds);
        setDefaultThresholds(data.defaults || data.thresholds);
      }
    } catch {
      // ignore
    }
  }

  async function handleSaveThresholds(e: React.FormEvent) {
    e.preventDefault();
    if (!thresholds) return;
    setSavingTh(true);
    setThMsg(null);
    try {
      const res = await fetch("/api/admin/settings/thresholds", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(thresholds),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存阈值失败");
      setThresholds(data.thresholds);
      setThMsg({ type: "ok", text: "难度建议与质量评定阈值已保存并立即生效" });
    } catch (err) {
      setThMsg({ type: "err", text: err instanceof Error ? err.message : "保存失败" });
    } finally {
      setSavingTh(false);
    }
  }

  async function loadConfig() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/settings/ai");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "加载 AI 配置失败");
      setConfig(data.config);
      setPresets(data.presets || []);
      setProviderPreset(data.config.provider_preset || "deepseek");
      setBaseUrl(data.config.base_url || "");
      setModel(data.config.model || "");
      setEnabled(Boolean(data.config.enabled));
    } catch (e) {
      setMessage({ type: "err", text: e instanceof Error ? e.message : "加载失败" });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadConfig();
    loadThresholds();
  }, []);

  function applyPreset(p: AiPreset) {
    setProviderPreset(p.id);
    if (p.base_url) setBaseUrl(p.base_url);
    if (p.model) setModel(p.model);
    setTestResult(null);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/settings/ai", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider_preset: providerPreset,
          base_url: baseUrl,
          model,
          api_key: apiKey.trim() || undefined,
          enabled,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存失败");
      setConfig(data.config);
      setApiKey("");
      setMessage({ type: "ok", text: "AI 模型配置已加密保存，立即生效（无需重启服务）" });
    } catch (err) {
      setMessage({ type: "err", text: err instanceof Error ? err.message : "保存失败" });
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/admin/settings/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          base_url: baseUrl,
          model,
          api_key: apiKey.trim() || undefined,
        }),
      });
      const text = await res.text();
      try {
        const data = JSON.parse(text);
        setTestResult(data);
        if (data.last_test_at !== undefined) {
          setConfig((prev) =>
            prev
              ? {
                  ...prev,
                  last_test_ok: data.last_test_ok,
                  last_test_at: data.last_test_at,
                  last_test_latency_ms: data.last_test_latency_ms,
                  last_test_model: data.last_test_model,
                  last_test_error: data.last_test_error,
                }
              : prev
          );
        }
      } catch {
        setTestResult({
          ok: false,
          error: `服务端返回 HTTP ${res.status}（非 JSON，请检查本机 5432 数据库 SSH 隧道是否断开）`,
        });
      }
    } catch {
      setTestResult({ ok: false, error: "无法连接本地服务（请确认 localhost:3001 正在运行）" });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">AI 语义查重模型设置</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          配置任意 OpenAI 兼容服务商用于双引擎查重语义判官；API Key 使用 AES-256-GCM 加密入库，前端仅展示脱敏值。
        </p>
      </div>

      {config && (
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3.5 text-xs text-slate-700 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {!config.enabled ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 font-medium border border-slate-200">
                  ● 已停用（当前仅使用 pg_trgm 纯词法查重）
                </span>
              ) : !config.has_key ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 font-medium border border-amber-200">
                  ● 未配置密钥（自动降级纯词法查重）
                </span>
              ) : config.last_test_ok === true ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 font-semibold border border-emerald-200">
                  ● 已启用 · 连通正常（{config.last_test_model || config.model}，{config.last_test_latency_ms} ms）
                </span>
              ) : config.last_test_ok === false ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-50 text-red-700 font-semibold border border-red-200">
                  ● 已启用 · 上次测试失败
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-sky-50 text-sky-800 font-medium border border-sky-200">
                  ● 已启用 · 尚未测试连通性
                </span>
              )}
              {config.last_test_at && (
                <span className="text-[11px] text-slate-400 tabular-nums">
                  最近测试：{new Date(config.last_test_at).toLocaleString("zh-CN")}
                </span>
              )}
            </div>
            <div className="font-mono text-slate-600">
              密钥：{config.has_key ? config.masked_api_key : "未设置"}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 border-t border-slate-100 pt-2">
            <div>
              生效来源：
              <span className="font-medium text-slate-700">
                {config.source === "database"
                  ? "后台数据库配置（最高优先级）"
                  : config.source === "env"
                  ? ".env.local 环境变量（默认兜底）"
                  : "未配置"}
              </span>
            </div>
            {config.last_test_ok === false && config.last_test_error && (
              <div className="text-red-600 truncate max-w-md">
                失败详情：{config.last_test_error}
              </div>
            )}
          </div>
        </div>
      )}

      {message && (
        <div
          className={`rounded border px-4 py-2.5 text-sm ${
            message.type === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800"
              : "border-red-300 bg-red-50 text-red-700"
          }`}
        >
          {message.text}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-slate-400">
          加载配置中...
        </div>
      ) : (
        <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase tracking-wider mb-2">
              快速填充服务商预设
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {presets.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  onClick={() => applyPreset(p)}
                  className={`text-left px-3 py-2 rounded border text-xs transition-colors cursor-pointer ${
                    providerPreset === p.id
                      ? "border-[#007a7c] bg-teal-50 text-[#005c5e] font-medium"
                      : "border-slate-200 hover:border-slate-300 text-slate-700"
                  }`}
                >
                  <div>{p.name}</div>
                  <div className="text-[11px] text-slate-400 truncate mt-0.5">{p.model || "自定义"}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between border-y border-slate-100 py-3">
            <div>
              <div className="text-sm font-medium text-slate-900">启用 AI 语义查重判官</div>
              <div className="text-xs text-slate-500">
                关闭或调用失败时，系统自动降级为 PostgreSQL pg_trgm 纯词法查重，不阻塞录题
              </div>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-[#007a7c]"
              />
              <span className="text-sm font-medium text-slate-800">{enabled ? "已启用" : "已停用"}</span>
            </label>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Base URL（OpenAI 兼容端点根地址）
              </label>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.deepseek.com"
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">模型名称 (Model)</label>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="例如 deepseek-chat / deepseek-flash / qwen-plus"
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                API Key（留空表示保留当前已存密钥）
              </label>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={
                  config?.has_key
                    ? `已配置 (${config.masked_api_key})，如需更换请粘贴新 Key`
                    : "请输入 sk-..."
                }
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm font-mono"
              />
              <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1">
                <ShieldAlert className="w-3.5 h-3.5 text-slate-400" />
                密钥仅在服务端使用 AES-256-GCM 加密写入 system_settings 表，明文永不回传浏览器。
              </p>
            </div>
          </div>

          {testResult && (
            <div
              className={`rounded-md border p-3.5 text-sm flex items-start gap-2.5 ${
                testResult.ok
                  ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                  : "border-red-300 bg-red-50 text-red-800"
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5 text-xs">
                <div className="font-semibold text-sm">
                  {testResult.ok ? "连通性测试通过" : "连通性测试失败"}
                </div>
                <div>
                  模型：<span className="font-mono">{testResult.used_model || model}</span>
                  {testResult.latency_ms !== undefined && (
                    <span className="ml-3">耗时：{testResult.latency_ms} ms</span>
                  )}
                </div>
                {testResult.model_reply && <div>返回：{testResult.model_reply}</div>}
                {testResult.error && <div className="break-all">错误：{testResult.error}</div>}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-medium disabled:opacity-60 cursor-pointer"
            >
              <Zap className="w-4 h-4 text-amber-500" />
              {testing ? "正在测试..." : "测试连通性"}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-sm font-medium disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {saving ? "保存中..." : "保存配置"}
            </button>
          </div>
        </form>
      )}

      {/* 难度建议与质量评定阈值配置（仅超管） */}
      {thresholds && (
        <form
          onSubmit={handleSaveThresholds}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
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
                  setThMsg(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs text-slate-700 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> 恢复推荐默认值
              </button>
            )}
          </div>

          {thMsg && (
            <div
              className={`rounded border px-3.5 py-2 text-xs ${
                thMsg.type === "ok"
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-red-300 bg-red-50 text-red-700"
              }`}
            >
              {thMsg.text}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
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
              disabled={savingTh}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-sm font-medium disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {savingTh ? "保存中..." : "保存阈值配置"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
