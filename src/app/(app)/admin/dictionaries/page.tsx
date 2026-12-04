"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Edit3, FolderTree, BookOpen, Layers, AlertTriangle } from "lucide-react";

interface DisplayGroup {
  id: number;
  name: string;
  sort_order: number;
}
interface Subject {
  id: number;
  display_group_id: number;
  code: string;
  name: string;
  sort_order: number;
  is_active: boolean;
  question_count: number;
  approved_count: number;
}
interface Topic {
  id: number;
  subject_id: number;
  name: string;
  description: string;
  sort_order: number;
  is_active: boolean;
  question_count: number;
}
interface Course {
  id: number;
  code: string;
  title: string;
  display_group_id: number | null;
  is_active: boolean;
}

export default function AdminDictionariesPage() {
  const [tab, setTab] = useState<"subjects" | "groups" | "courses">("subjects");
  const [groups, setGroups] = useState<DisplayGroup[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [onlyWithQuestions, setOnlyWithQuestions] = useState(false);
  const [selectedSubjectId, setSelectedSubjectId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Quick inline forms
  const [newSubject, setNewSubject] = useState({ display_group_id: 0, code: "", name: "" });
  const [newTopicName, setNewTopicName] = useState("");
  const [newGroupName, setNewGroupName] = useState("");
  const [newCourse, setNewCourse] = useState({ code: "", title: "", display_group_id: 0 });
  const [editingTopic, setEditingTopic] = useState<{ id: number; name: string } | null>(null);

  async function loadAll() {
    setLoading(true);
    try {
      const res = await fetch("/api/dictionaries");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "加载字典失败");
      setGroups(data.display_groups || []);
      setSubjects(data.subjects || []);
      setTopics(data.topics || []);
      setCourses(data.courses || []);
      if (data.display_groups?.length > 0 && newSubject.display_group_id === 0) {
        setNewSubject((prev) => ({ ...prev, display_group_id: data.display_groups[0].id }));
        setNewCourse((prev) => ({ ...prev, display_group_id: data.display_groups[0].id }));
      }
      if (!selectedSubjectId && data.subjects?.length > 0) {
        setSelectedSubjectId(data.subjects[0].id);
      }
    } catch (e) {
      setFeedback({ type: "err", text: e instanceof Error ? e.message : "加载失败" });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visibleSubjects = useMemo(
    () => (onlyWithQuestions ? subjects.filter((s) => s.question_count > 0) : subjects),
    [subjects, onlyWithQuestions]
  );

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === selectedSubjectId) || null,
    [subjects, selectedSubjectId]
  );

  const selectedTopics = useMemo(
    () => topics.filter((t) => t.subject_id === selectedSubjectId),
    [topics, selectedSubjectId]
  );

  async function callDictApi(method: "POST" | "PATCH" | "DELETE", bodyOrQuery: unknown) {
    setFeedback(null);
    let url = "/api/admin/dictionaries";
    const init: RequestInit = { method };
    if (method === "DELETE") {
      const q = bodyOrQuery as { entity: string; id: number };
      url += `?entity=${encodeURIComponent(q.entity)}&id=${q.id}`;
    } else {
      init.headers = { "Content-Type": "application/json" };
      init.body = JSON.stringify(bodyOrQuery);
    }
    const res = await fetch(url, init);
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: data.error || "操作失败" });
      return false;
    }
    await loadAll();
    return true;
  }

  async function handleAddSubject(e: React.FormEvent) {
    e.preventDefault();
    if (!newSubject.display_group_id || !newSubject.code || !newSubject.name) return;
    const ok = await callDictApi("POST", {
      entity: "subject",
      data: {
        display_group_id: newSubject.display_group_id,
        code: newSubject.code,
        name: newSubject.name,
        sort_order: subjects.length + 1,
      },
    });
    if (ok) {
      setNewSubject((prev) => ({ ...prev, code: "", name: "" }));
      setFeedback({ type: "ok", text: "产品/技术对象已添加" });
    }
  }

  async function handleAddTopic(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSubjectId || !newTopicName.trim()) return;
    const ok = await callDictApi("POST", {
      entity: "topic",
      data: {
        subject_id: selectedSubjectId,
        name: newTopicName.trim(),
        sort_order: selectedTopics.length + 1,
      },
    });
    if (ok) {
      setNewTopicName("");
      setFeedback({ type: "ok", text: "一级考点已添加" });
    }
  }

  async function handleSaveTopicEdit() {
    if (!editingTopic || !selectedSubjectId) return;
    const target = selectedTopics.find((t) => t.id === editingTopic.id);
    if (!target) return;
    const ok = await callDictApi("PATCH", {
      entity: "topic",
      data: {
        id: target.id,
        subject_id: target.subject_id,
        name: editingTopic.name.trim(),
        description: target.description,
        sort_order: target.sort_order,
        is_active: target.is_active,
      },
    });
    if (ok) {
      setEditingTopic(null);
      setFeedback({ type: "ok", text: "一级考点已更新" });
    }
  }

  async function handleDelete(entity: "group" | "subject" | "topic" | "course", id: number, label: string) {
    if (!confirm(`确定删除「${label}」吗？已有题目的产品/考点将被系统自动拦截。`)) return;
    const ok = await callDictApi("DELETE", { entity, id });
    if (ok) {
      setFeedback({ type: "ok", text: `已删除「${label}」` });
    }
  }

  async function handleAddGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    const ok = await callDictApi("POST", {
      entity: "group",
      data: { name: newGroupName.trim(), sort_order: groups.length + 1 },
    });
    if (ok) {
      setNewGroupName("");
      setFeedback({ type: "ok", text: "展示分组已添加" });
    }
  }

  async function handleAddCourse(e: React.FormEvent) {
    e.preventDefault();
    if (!newCourse.code.trim() || !newCourse.title.trim()) return;
    const ok = await callDictApi("POST", {
      entity: "course",
      data: {
        code: newCourse.code.trim(),
        title: newCourse.title.trim(),
        display_group_id: newCourse.display_group_id || null,
      },
    });
    if (ok) {
      setNewCourse((prev) => ({ ...prev, code: "", title: "" }));
      setFeedback({ type: "ok", text: "课程代号已添加" });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">动态字典管理</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            每道题严格二级分类（产品/技术对象 → 标准化一级考点）；删除有题产品或考点时系统自动阻止
          </p>
        </div>

        <div className="flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-md">
          <button
            onClick={() => setTab("subjects")}
            className={`px-3 py-1.5 text-xs font-medium rounded flex items-center gap-1.5 cursor-pointer ${
              tab === "subjects" ? "bg-[#007a7c] text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <FolderTree className="w-3.5 h-3.5" /> 产品与一级考点 ({subjects.length})
          </button>
          <button
            onClick={() => setTab("groups")}
            className={`px-3 py-1.5 text-xs font-medium rounded flex items-center gap-1.5 cursor-pointer ${
              tab === "groups" ? "bg-[#007a7c] text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Layers className="w-3.5 h-3.5" /> 界面展示分组 ({groups.length})
          </button>
          <button
            onClick={() => setTab("courses")}
            className={`px-3 py-1.5 text-xs font-medium rounded flex items-center gap-1.5 cursor-pointer ${
              tab === "courses" ? "bg-[#007a7c] text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" /> SiCourse 课程代号 ({courses.length})
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded border px-4 py-2.5 text-sm flex items-center gap-2 ${
            feedback.type === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800"
              : "border-red-300 bg-red-50 text-red-700"
          }`}
        >
          {feedback.type === "err" && <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {tab === "subjects" && (
        <div className="grid grid-cols-12 gap-4">
          {/* 左侧：按 7 分组列出 33 产品 */}
          <div className="col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col max-h-[75vh]">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <span className="text-sm font-semibold text-slate-800">产品 / 技术对象</span>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyWithQuestions}
                  onChange={(e) => setOnlyWithQuestions(e.target.checked)}
                  className="rounded border-slate-300 text-[#007a7c]"
                />
                仅看有题产品
              </label>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {loading ? (
                <div className="p-6 text-center text-sm text-slate-400">加载中...</div>
              ) : (
                groups.map((g) => {
                  const groupSubjects = visibleSubjects.filter((s) => s.display_group_id === g.id);
                  if (groupSubjects.length === 0) return null;
                  return (
                    <div key={g.id} className="p-2.5">
                      <div className="px-2 py-1 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                        {g.sort_order}. {g.name}
                      </div>
                      <div className="space-y-0.5 mt-1">
                        {groupSubjects.map((s) => {
                          const topicCnt = topics.filter((t) => t.subject_id === s.id).length;
                          const isSel = s.id === selectedSubjectId;
                          return (
                            <div
                              key={s.id}
                              onClick={() => setSelectedSubjectId(s.id)}
                              className={`flex items-center justify-between px-2.5 py-2 rounded text-sm cursor-pointer transition-colors ${
                                isSel
                                  ? "bg-[#007a7c] text-white"
                                  : "hover:bg-slate-100 text-slate-800"
                              }`}
                            >
                              <div className="min-w-0 truncate">
                                <span className="font-medium">{s.name}</span>
                                <span
                                  className={`ml-2 text-[11px] font-mono ${
                                    isSel ? "text-teal-100" : "text-slate-400"
                                  }`}
                                >
                                  {s.code}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 text-xs tabular-nums">
                                <span
                                  className={`px-1.5 py-0.5 rounded ${
                                    isSel
                                      ? "bg-white/20 text-white"
                                      : topicCnt === 0
                                      ? "bg-amber-50 text-amber-700 border border-amber-200"
                                      : "bg-slate-100 text-slate-600"
                                  }`}
                                >
                                  {topicCnt} 考点
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded ${
                                    isSel ? "bg-white/20 text-white" : "bg-teal-50 text-teal-800"
                                  }`}
                                >
                                  {s.question_count} 题
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <form
              onSubmit={handleAddSubject}
              className="p-3 border-t border-slate-200 bg-slate-50 space-y-2"
            >
              <div className="text-xs font-medium text-slate-700">新增产品 / 技术对象</div>
              <div className="grid grid-cols-12 gap-2">
                <select
                  value={newSubject.display_group_id}
                  onChange={(e) =>
                    setNewSubject((p) => ({ ...p, display_group_id: Number(e.target.value) }))
                  }
                  className="col-span-5 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="短码 如 S1500H"
                  value={newSubject.code}
                  onChange={(e) => setNewSubject((p) => ({ ...p, code: e.target.value }))}
                  className="col-span-3 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                />
                <input
                  type="text"
                  placeholder="产品名称"
                  value={newSubject.name}
                  onChange={(e) => setNewSubject((p) => ({ ...p, name: e.target.value }))}
                  className="col-span-4 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                />
              </div>
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1 rounded bg-slate-800 hover:bg-slate-900 text-white py-1.5 text-xs font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> 添加产品
              </button>
            </form>
          </div>

          {/* 右侧：当前选中产品的一级考点 */}
          <div className="col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col max-h-[75vh]">
            {selectedSubject ? (
              <>
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {selectedSubject.name}
                      <span className="ml-2 text-xs font-mono text-slate-500">
                        短编号前缀 Q-{selectedSubject.code}-XXXX
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      当前共有 {selectedSubject.question_count} 道题目（已审核 {selectedSubject.approved_count} 道），{selectedTopics.length} 个一级考点
                    </div>
                  </div>
                  <button
                    onClick={() => handleDelete("subject", selectedSubject.id, selectedSubject.name)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> 删除此产品
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-2">
                  {selectedTopics.length === 0 ? (
                    <div className="rounded border border-dashed border-amber-300 bg-amber-50/70 p-6 text-center text-sm text-amber-800">
                      该产品当前尚未配置一级考点（如 SIMOTION / SICAR 预留项），请在下方直接添加。
                    </div>
                  ) : (
                    selectedTopics.map((t, idx) => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between gap-3 border border-slate-200 rounded px-3 py-2.5 hover:border-slate-300"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <span className="text-xs text-slate-400 font-mono w-5">{idx + 1}.</span>
                          {editingTopic?.id === t.id ? (
                            <div className="flex items-center gap-2 flex-1">
                              <input
                                type="text"
                                value={editingTopic.name}
                                onChange={(e) =>
                                  setEditingTopic({ id: t.id, name: e.target.value })
                                }
                                className="flex-1 rounded border border-teal-400 px-2 py-1 text-sm"
                              />
                              <button
                                onClick={handleSaveTopicEdit}
                                className="px-2.5 py-1 rounded bg-[#007a7c] text-white text-xs cursor-pointer"
                              >
                                保存
                              </button>
                              <button
                                onClick={() => setEditingTopic(null)}
                                className="px-2 py-1 rounded border border-slate-300 text-xs cursor-pointer"
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <span className="text-sm text-slate-800 truncate">{t.name}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600 tabular-nums">
                            {t.question_count} 题
                          </span>
                          <button
                            onClick={() => setEditingTopic({ id: t.id, name: t.name })}
                            className="p-1 text-slate-500 hover:text-[#007a7c] cursor-pointer"
                            title="重命名考点"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDelete("topic", t.id, t.name)}
                            className="p-1 text-slate-500 hover:text-red-600 cursor-pointer"
                            title="删除考点"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <form
                  onSubmit={handleAddTopic}
                  className="p-3.5 border-t border-slate-200 bg-slate-50 flex gap-2"
                >
                  <input
                    type="text"
                    value={newTopicName}
                    onChange={(e) => setNewTopicName(e.target.value)}
                    placeholder={`为「${selectedSubject.name}」新增标准化一级考点...`}
                    className="flex-1 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white px-4 py-1.5 text-sm font-medium cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> 添加一级考点
                  </button>
                </form>
              </>
            ) : (
              <div className="p-8 text-center text-slate-400 text-sm">请从左侧选择一个产品</div>
            )}
          </div>
        </div>
      )}

      {tab === "groups" && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 max-w-2xl">
          <div className="text-xs text-slate-500">
            展示分组仅为字典归类与界面折叠使用，不写入题目表，调整分组不影响已有题目数据。
          </div>
          <div className="space-y-2">
            {groups.map((g) => {
              const cnt = subjects.filter((s) => s.display_group_id === g.id).length;
              return (
                <div
                  key={g.id}
                  className="flex items-center justify-between border border-slate-200 rounded px-3.5 py-2.5"
                >
                  <div>
                    <span className="font-medium text-sm text-slate-900">
                      {g.sort_order}. {g.name}
                    </span>
                    <span className="ml-2 text-xs text-slate-500">含 {cnt} 个产品/技术对象</span>
                  </div>
                  <button
                    onClick={() => handleDelete("group", g.id, g.name)}
                    className="text-xs text-red-600 hover:text-red-800 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> 删除
                  </button>
                </div>
              );
            })}
          </div>
          <form onSubmit={handleAddGroup} className="flex gap-2 pt-2 border-t border-slate-100">
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="新增界面展示分组名称"
              className="flex-1 rounded border border-slate-300 px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="px-4 py-1.5 rounded bg-[#007a7c] text-white text-sm font-medium cursor-pointer"
            >
              添加分组
            </button>
          </form>
        </div>
      )}

      {tab === "courses" && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <form
            onSubmit={handleAddCourse}
            className="p-4 border-b border-slate-200 bg-slate-50 flex flex-wrap gap-2 items-center"
          >
            <input
              type="text"
              placeholder="课程代号 如 A7115"
              value={newCourse.code}
              onChange={(e) => setNewCourse((p) => ({ ...p, code: e.target.value }))}
              className="w-40 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono"
            />
            <input
              type="text"
              placeholder="课程名称 如 S7-1200 系统"
              value={newCourse.title}
              onChange={(e) => setNewCourse((p) => ({ ...p, title: e.target.value }))}
              className="flex-1 min-w-56 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm"
            />
            <select
              value={newCourse.display_group_id}
              onChange={(e) =>
                setNewCourse((p) => ({ ...p, display_group_id: Number(e.target.value) }))
              }
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value={0}>不指定方向</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="px-4 py-1.5 rounded bg-[#007a7c] text-white text-sm font-medium cursor-pointer"
            >
              新增课程代号
            </button>
          </form>

          <div className="max-h-[65vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-left text-slate-600 sticky top-0">
                <tr>
                  <th className="px-4 py-2 font-medium w-32">代号</th>
                  <th className="px-4 py-2 font-medium">课程名称</th>
                  <th className="px-4 py-2 font-medium w-48">技术方向</th>
                  <th className="px-4 py-2 font-medium w-24 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {courses.map((c) => {
                  const grp = groups.find((g) => g.id === c.display_group_id);
                  return (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono font-medium text-[#005c5e]">{c.code}</td>
                      <td className="px-4 py-2 text-slate-800">{c.title}</td>
                      <td className="px-4 py-2 text-xs text-slate-500">{grp?.name || "—"}</td>
                      <td className="px-4 py-2 text-right">
                        <button
                          onClick={() => handleDelete("course", c.id, `${c.code} ${c.title}`)}
                          className="text-xs text-red-600 hover:text-red-800 cursor-pointer"
                        >
                          删除
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
