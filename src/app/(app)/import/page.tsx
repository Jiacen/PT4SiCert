"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download, Upload, AlertTriangle, CheckCircle2, FileText } from "lucide-react";
import { hasPermission } from "@/lib/permissions";

interface DictSubject {
  id: number;
  name: string;
}
interface DictTopic {
  id: number;
  subject_id: number;
  name: string;
}

interface PreviewItem {
  row_index: number;
  subject_id: number | null;
  subject_name_raw: string;
  topic_id: number | null;
  topic_name_raw: string;
  question_type: "single" | "multiple" | "blank";
  difficulty: "easy" | "medium" | "hard";
  stem: string;
  stem_media_ids: number[];
  options: Array<{
    option_label: "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";
    option_text: string;
    media_id: number | null;
  }>;
  correct_answer: string;
  analysis: string;
  external_author_name: string;
  internal_note: string;
  errors: string[];
  dedup_hits: Array<{
    id: number;
    short_code: string;
    stem: string;
    lexical_score: number;
    ai_verdict: string | null;
    ai_reason: string;
  }>;
}

export default function BulkImportPage() {
  const [subjects, setSubjects] = useState<DictSubject[]>([]);
  const [topics, setTopics] = useState<DictTopic[]>([]);
  const [canApproveDirectly, setCanApproveDirectly] = useState(false);

  // Batch defaults
  const [defaultSubjectId, setDefaultSubjectId] = useState<number>(0);
  const [defaultTopicId, setDefaultTopicId] = useState<number>(0);
  const [defaultDifficulty, setDefaultDifficulty] = useState<"easy" | "medium" | "hard">("medium");
  const [externalAuthor, setExternalAuthor] = useState("");
  const [useAiDedup, setUseAiDedup] = useState(true);
  const [targetStatus, setTargetStatus] = useState<"pending" | "approved">("pending");

  // Upload & preview
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [items, setItems] = useState<PreviewItem[]>([]);
  const [checkedRows, setCheckedRows] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [committedResult, setCommittedResult] = useState<{
    imported_count: number;
    short_codes: string[];
  } | null>(null);

  useEffect(() => {
    Promise.all([fetch("/api/dictionaries").then((r) => r.json()), fetch("/api/auth/me").then((r) => r.json())]).then(
      ([d, me]) => {
        setSubjects(d.subjects || []);
        setTopics(d.topics || []);
        const u = me.user;
        setCanApproveDirectly(hasPermission(u, "review:adjudicate"));
      }
    );
  }, []);

  const defaultTopics = useMemo(
    () => topics.filter((t) => t.subject_id === defaultSubjectId),
    [topics, defaultSubjectId]
  );

  async function handleFileUpload(file: File) {
    setError("");
    setCommittedResult(null);
    setParsing(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (defaultSubjectId) fd.append("default_subject_id", String(defaultSubjectId));
      if (defaultTopicId) fd.append("default_topic_id", String(defaultTopicId));
      fd.append("default_difficulty", defaultDifficulty);
      fd.append("external_author_name", externalAuthor);
      fd.append("use_ai_dedup", String(useAiDedup));

      const res = await fetch("/api/import/preview", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "解析失败");
      const list = (data.items || []) as PreviewItem[];
      setItems(list);
      setCheckedRows(list.filter((x) => x.errors.length === 0).map((x) => x.row_index));
    } catch (e) {
      setError(e instanceof Error ? e.message : "解析失败");
    } finally {
      setParsing(false);
    }
  }

  function updateItemField(rowIndex: number, patch: Partial<PreviewItem>) {
    setItems((prev) =>
      prev.map((it) => {
        if (it.row_index !== rowIndex) return it;
        const next = { ...it, ...patch };
        // Re-evaluate basic missing subject/topic errors
        const errs = next.errors.filter(
          (e) => e !== "未匹配到产品/技术对象" && e !== "未匹配到一级考点"
        );
        if (!next.subject_id) errs.push("未匹配到产品/技术对象");
        if (!next.topic_id) errs.push("未匹配到一级考点");
        return { ...next, errors: errs };
      })
    );
  }

  async function handleCommit() {
    setError("");
    const selected = items.filter((it) => checkedRows.includes(it.row_index));
    if (selected.length === 0) {
      setError("请至少勾选 1 道校验通过的题目");
      return;
    }
    const invalid = selected.find((it) => it.errors.length > 0 || !it.subject_id || !it.topic_id);
    if (invalid) {
      setError(`第 ${invalid.row_index} 题仍有校验错误（${invalid.errors.join("；")}），请先修正或取消勾选`);
      return;
    }

    setCommitting(true);
    try {
      const res = await fetch("/api/import/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_status: canApproveDirectly ? targetStatus : "pending",
          items: selected.map((s) => ({
            subject_id: s.subject_id,
            topic_id: s.topic_id,
            question_type: s.question_type,
            difficulty: s.difficulty,
            stem: s.stem,
            stem_media_ids: s.stem_media_ids,
            options: s.options,
            correct_answer: s.correct_answer,
            analysis: s.analysis,
            external_author_name: s.external_author_name,
            internal_note: s.internal_note,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "入库失败");
      setCommittedResult(data);
      setItems([]);
      setCheckedRows([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "入库失败");
    } finally {
      setCommitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Word 模板批量导入</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          先下载标准 Word 模板填题（纯文字与含图题通用）→ 上传自动拆图、硬校验 ≥4 选项并执行双引擎查重 → 预览确认后一键入库
        </p>
      </div>

      {/* Step 1: 下载标准 Word 模板 */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <FileText className="w-8 h-8 text-sky-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-sm text-slate-900">
              标准 Word 导入模板（.docx，纯文字 / 含图通用）
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              支持单选、多选、填空；题干与各选项中可直接粘贴接线图/程序截图，上传时自动提取并精准绑定私有图片。同批题目可在下方统一指定默认产品与考点。
            </p>
          </div>
        </div>
        <a
          href="/api/import/template"
          className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded border border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100 text-xs font-medium"
        >
          <Download className="w-3.5 h-3.5" /> 下载 Word 模板 (.docx)
        </a>
      </div>

      {/* Step 2: 批量默认属性 + 上传 */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="text-sm font-semibold text-slate-900">上传解析设置（文件内未填写产品/考点时自动回落此处默认值）</div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">默认产品 / 技术对象</label>
            <select
              value={defaultSubjectId}
              onChange={(e) => {
                setDefaultSubjectId(Number(e.target.value));
                setDefaultTopicId(0);
              }}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
            >
              <option value={0}>不设默认（按文件内填写）</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">默认一级考点</label>
            <select
              value={defaultTopicId}
              disabled={!defaultSubjectId}
              onChange={(e) => setDefaultTopicId(Number(e.target.value))}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 disabled:bg-slate-100"
            >
              <option value={0}>不设默认</option>
              {defaultTopics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">默认难度</label>
            <select
              value={defaultDifficulty}
              onChange={(e) => setDefaultDifficulty(e.target.value as "easy" | "medium" | "hard")}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
            >
              <option value="easy">简单</option>
              <option value="medium">普通</option>
              <option value="hard">困难</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">批量外部供稿人（选填）</label>
            <input
              type="text"
              value={externalAuthor}
              onChange={(e) => setExternalAuthor(e.target.value)}
              placeholder="如 某外部合作讲师"
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={useAiDedup}
              onChange={(e) => setUseAiDedup(e.target.checked)}
            />
            解析时自动执行双引擎查重（pg_trgm + AI 语义判官）
          </label>

          <label className="inline-flex items-center gap-2 px-4 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-sm font-medium cursor-pointer">
            <Upload className="w-4 h-4" />
            {parsing ? "正在解析与查重..." : "选择 Word (.docx) 文件并预览"}
            <input
              type="file"
              accept=".docx"
              disabled={parsing}
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileUpload(f);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </div>

      {error && (
        <div className="rounded border border-red-300 bg-red-50 px-4 py-2.5 text-sm text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {committedResult && (
        <div className="rounded border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 space-y-1">
          <div className="font-semibold flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            成功入库 {committedResult.imported_count} 道题目！
          </div>
          <div className="text-xs font-mono text-emerald-800">
            生成短编号：{committedResult.short_codes.slice(0, 10).join("、")}
            {committedResult.short_codes.length > 10 ? " 等..." : ""}
          </div>
          <div>
            <Link href="/questions" className="text-xs font-medium text-[#007a7c] hover:underline">
              前往题库管理查看 →
            </Link>
          </div>
        </div>
      )}

      {/* Step 3: 预览确认表 */}
      {items.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm font-semibold text-slate-900">
              解析预览：共 {items.length} 题（已勾选 {checkedRows.length} 题准备入库）
            </div>

            <div className="flex items-center gap-3 text-xs">
              {canApproveDirectly && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={targetStatus === "approved"}
                    onChange={(e) => setTargetStatus(e.target.checked ? "approved" : "pending")}
                  />
                  作为「已审核」直接入库
                </label>
              )}
              <button
                type="button"
                disabled={committing || checkedRows.length === 0}
                onClick={handleCommit}
                className="px-4 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white font-medium disabled:opacity-50 cursor-pointer"
              >
                {committing ? "正在写入题库..." : `确认入库 (${checkedRows.length} 题)`}
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {items.map((it) => {
              const rowTopics = topics.filter((t) => t.subject_id === it.subject_id);
              const checked = checkedRows.includes(it.row_index);
              return (
                <div
                  key={it.row_index}
                  className={`p-4 space-y-2 text-xs ${it.errors.length > 0 ? "bg-red-50/40" : ""}`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setCheckedRows((prev) =>
                          prev.includes(it.row_index)
                            ? prev.filter((x) => x !== it.row_index)
                            : [...prev, it.row_index]
                        )
                      }
                      className="mt-1"
                    />
                    <div className="flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-slate-500">#{it.row_index}</span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                          {it.question_type === "single"
                            ? "单选"
                            : it.question_type === "multiple"
                            ? "多选"
                            : "填空"}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                          答案：{it.correct_answer || "空"}
                        </span>
                        <select
                          value={it.subject_id ?? 0}
                          onChange={(e) => {
                            const sid = Number(e.target.value) || null;
                            const firstTopic = topics.find((t) => t.subject_id === sid)?.id ?? null;
                            updateItemField(it.row_index, { subject_id: sid, topic_id: firstTopic });
                          }}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5"
                        >
                          <option value={0}>请选择产品...</option>
                          {subjects.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                        <select
                          value={it.topic_id ?? 0}
                          onChange={(e) =>
                            updateItemField(it.row_index, { topic_id: Number(e.target.value) || null })
                          }
                          className="rounded border border-slate-300 bg-white px-2 py-0.5"
                        >
                          <option value={0}>请选择考点...</option>
                          {rowTopics.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="text-sm text-slate-900 font-medium">{it.stem}</div>

                      {it.stem_media_ids.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {it.stem_media_ids.map((mid) => (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              key={mid}
                              src={`/api/media/${mid}`}
                              alt="题干图"
                              className="max-h-24 rounded border border-slate-200"
                            />
                          ))}
                        </div>
                      )}

                      {it.options.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-slate-600">
                          {it.options.map((o) => (
                            <div key={o.option_label} className="flex items-center gap-1.5">
                              <span className="font-mono font-bold">{o.option_label}.</span>
                              <span>{o.option_text}</span>
                              {o.media_id && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={`/api/media/${o.media_id}`}
                                  alt={o.option_label}
                                  className="h-10 rounded border border-slate-200"
                                />
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {it.errors.length > 0 && (
                        <div className="text-red-700 font-medium">
                          ✕ 校验未通过：{it.errors.join("；")}
                        </div>
                      )}

                      {it.dedup_hits.length > 0 && (
                        <div className="rounded border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 space-y-0.5 text-amber-900">
                          <div className="font-semibold">
                            ⚠ 查重预警（发现 {it.dedup_hits.length} 道相似历史题）：
                          </div>
                          {it.dedup_hits.slice(0, 2).map((h) => (
                            <div key={h.id}>
                              • <span className="font-mono font-semibold">{h.short_code}</span>（词法{" "}
                              {Math.round(h.lexical_score * 100)}%
                              {h.ai_verdict ? ` · AI:${h.ai_verdict}` : ""}）：{h.stem.slice(0, 60)}
                              {h.ai_reason ? ` — ${h.ai_reason}` : ""}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
