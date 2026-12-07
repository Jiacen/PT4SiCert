"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Layers, Plus, Trash2, Unlink, Search } from "lucide-react";

interface MemberQuestion {
  id: number;
  short_code: string;
  stem: string;
  question_type: string;
  difficulty: string;
  review_status: string;
}

interface MutexGroup {
  id: number;
  name: string;
  subject_id: number;
  subject_name: string;
  notes: string;
  creator_name: string | null;
  created_at: string;
  members: MemberQuestion[];
}

interface DictSubject {
  id: number;
  name: string;
}

export default function MutexGroupsPage() {
  const [groups, setGroups] = useState<MutexGroup[]>([]);
  const [subjects, setSubjects] = useState<DictSubject[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [subjectId, setSubjectId] = useState(0);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");

  // Quick add question to group
  const [addingToGroupId, setAddingToGroupId] = useState<number | null>(null);
  const [searchCode, setSearchCode] = useState("");
  const [searchHits, setSearchHits] = useState<
    Array<{ id: number; short_code: string; stem: string; subject_name: string }>
  >([]);

  async function loadAll() {
    setLoading(true);
    try {
      const [gRes, dRes] = await Promise.all([
        fetch("/api/mutex-groups"),
        fetch("/api/dictionaries"),
      ]);
      const gData = await gRes.json();
      const dData = await dRes.json();
      setGroups(gData.groups || []);
      setSubjects(dData.subjects || []);
      if (dData.subjects?.length > 0 && subjectId === 0) {
        setSubjectId(dData.subjects[0].id);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!name.trim() || !subjectId) return;
    const res = await fetch("/api/mutex-groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim(), subject_id: subjectId, notes: notes.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "创建失败");
      return;
    }
    setName("");
    setNotes("");
    await loadAll();
  }

  async function handleRemoveMember(groupId: number, questionId: number) {
    await fetch(`/api/mutex-groups/${groupId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ remove_question_ids: [questionId] }),
    });
    await loadAll();
  }

  async function handleAddMember(groupId: number, questionId: number) {
    await fetch(`/api/mutex-groups/${groupId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ add_question_ids: [questionId] }),
    });
    setSearchCode("");
    setSearchHits([]);
    setAddingToGroupId(null);
    await loadAll();
  }

  async function handleDeleteGroup(groupId: number, groupName: string) {
    if (!confirm(`确定解散互斥变式组「${groupName}」吗？组内题目本身不会被删除。`)) return;
    const res = await fetch(`/api/mutex-groups/${groupId}`, { method: "DELETE" });
    if (!res.ok) {
      const d = await res.json();
      setError(d.error || "解散失败");
      return;
    }
    await loadAll();
  }

  async function runQuestionSearch(qText: string) {
    setSearchCode(qText);
    if (qText.trim().length < 2) {
      setSearchHits([]);
      return;
    }
    const res = await fetch(`/api/questions?q=${encodeURIComponent(qText.trim())}&page_size=10`);
    const data = await res.json();
    setSearchHits(data.items || []);
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">互斥变式组管理</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          同一知识点的优质变式题可共同入库并编入同一互斥变式组；组卷引擎强制保证同组题目单套试卷最多出现 1 题并跨期轮换。
        </p>
      </div>

      {error && (
        <div className="rounded border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* 新建变式组 */}
      <form
        onSubmit={handleCreate}
        className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap gap-2.5 items-end"
      >
        <div className="flex-1 min-w-52">
          <label className="block text-xs font-medium text-slate-700 mb-1">变式组名称 *</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：S7-1200 模拟量量程数值换算变式组"
            className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
          />
        </div>
        <div className="w-56">
          <label className="block text-xs font-medium text-slate-700 mb-1">所属产品 *</label>
          <select
            value={subjectId}
            onChange={(e) => setSubjectId(Number(e.target.value))}
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
          >
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="w-60">
          <label className="block text-xs font-medium text-slate-700 mb-1">说明（选填）</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="例如：同一考点不同参数版本"
            className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
          />
        </div>
        <button
          type="submit"
          className="inline-flex items-center gap-1 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white px-4 py-1.5 text-sm font-medium cursor-pointer"
        >
          <Plus className="w-4 h-4" /> 新建变式组
        </button>
      </form>

      {/* 列表 */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-slate-400">
          加载中...
        </div>
      ) : groups.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-lg p-10 text-center text-sm text-slate-500">
          <Layers className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          暂无互斥变式组。您可以在上方新建，或在「在线出题」执行双引擎查重时一键将变式题编入同一组。
        </div>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => (
            <div key={g.id} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between flex-wrap gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-slate-900">{g.name}</span>
                    <span className="text-xs px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200">
                      {g.subject_name}
                    </span>
                    <span className="text-xs text-slate-500">共 {g.members.length} 题</span>
                  </div>
                  {g.notes && <div className="text-xs text-slate-500 mt-0.5">{g.notes}</div>}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      setAddingToGroupId(addingToGroupId === g.id ? null : g.id)
                    }
                    className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded border border-teal-300 bg-white text-[#007a7c] hover:bg-teal-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> 添加题目
                  </button>
                  <button
                    onClick={() => handleDeleteGroup(g.id, g.name)}
                    className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> 解散
                  </button>
                </div>
              </div>

              {addingToGroupId === g.id && (
                <div className="p-3 bg-teal-50/40 border-b border-slate-200 space-y-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2" />
                    <input
                      type="text"
                      value={searchCode}
                      onChange={(e) => runQuestionSearch(e.target.value)}
                      placeholder="输入短编号（如 Q-S1200-0010）或题干关键词检索要编入的题目..."
                      className="w-full rounded border border-slate-300 bg-white pl-9 pr-3 py-1.5 text-xs"
                    />
                  </div>
                  {searchHits.length > 0 && (
                    <div className="space-y-1 max-h-48 overflow-y-auto">
                      {searchHits.map((h) => (
                        <div
                          key={h.id}
                          className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1.5 text-xs"
                        >
                          <div className="truncate">
                            <span className="font-mono font-semibold text-[#007a7c] mr-2">
                              {h.short_code}
                            </span>
                            <span className="text-slate-700">{h.stem}</span>
                          </div>
                          <button
                            onClick={() => handleAddMember(g.id, h.id)}
                            className="shrink-0 px-2 py-0.5 rounded bg-[#007a7c] text-white cursor-pointer"
                          >
                            编入
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="divide-y divide-slate-100">
                {g.members.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-slate-400">该组暂无关联题目</div>
                ) : (
                  g.members.map((m) => (
                    <div
                      key={m.id}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/questions/${m.id}?from=%2Fmutex-groups`}
                          className="font-mono font-semibold text-[#007a7c] hover:underline mr-2"
                        >
                          {m.short_code}
                        </Link>
                        <span className="text-slate-800">{m.stem}</span>
                      </div>
                      <button
                        onClick={() => handleRemoveMember(g.id, m.id)}
                        className="shrink-0 inline-flex items-center gap-1 text-slate-500 hover:text-red-600 cursor-pointer"
                      >
                        <Unlink className="w-3.5 h-3.5" /> 移出
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
