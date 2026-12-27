"use client";

import { useEffect, useState } from "react";
import { Plus, Shield, Edit3, Check, X, Dices, Copy, Eye, EyeOff, Trash2 } from "lucide-react";
import { getRoleDefinition, ROLE_DEFINITIONS, RoleKey } from "@/lib/permissions";

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  email: string | null;
  is_super_admin: boolean;
  role: RoleKey;
  permissions: string[];
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [currentUserId, setCurrentUserId] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [okMsg, setOkMsg] = useState("");
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [copiedCreds, setCopiedCreds] = useState(false);
  const [role, setRole] = useState<RoleKey>("author");
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  async function loadUsers() {
    setLoading(true);
    setError("");
    try {
      const [res, meRes] = await Promise.all([fetch("/api/admin/users"), fetch("/api/auth/me")]);
      const [data, meData] = await Promise.all([res.json(), meRes.json()]);
      if (!res.ok) throw new Error(data.error || "加载失败");
      setUsers(data.users || []);
      setCurrentUserId(Number(meData?.user?.id || 0));
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }

  async function handleDeleteUser(u: UserRow) {
    if (deletingId !== null) return;
    if (
      !confirm(
        `确定永久删除账号「${u.display_name} (@${u.username})」吗？\n\n注：仅零历史出题/审题/试做/组卷记录的误建或测试账号允许删除；已有记录的账号将被拦截并提示改用「停用」。`
      )
    ) {
      return;
    }
    setError("");
    setOkMsg("");
    setDeletingId(u.id);
    try {
      const res = await fetch(`/api/admin/users/${u.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "删除账号失败");
        return;
      }
      setOkMsg(`已安全删除空账号「${u.display_name} (@${u.username})」`);
      await loadUsers();
    } catch (e) {
      setError(e instanceof Error ? e.message : "删除账号失败");
    } finally {
      setDeletingId(null);
    }
  }

  useEffect(() => {
    loadUsers();
  }, []);

  function generateRandomPassword(len = 10): string {
    const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    const lower = "abcdefghjkmnpqrstuvwxyz";
    const digits = "23456789";
    const all = upper + lower + digits;
    const arr = new Uint32Array(len);
    crypto.getRandomValues(arr);
    const chars = [
      upper[arr[0] % upper.length],
      lower[arr[1] % lower.length],
      digits[arr[2] % digits.length],
    ];
    for (let i = 3; i < len; i++) {
      chars.push(all[arr[i] % all.length]);
    }
    return chars.sort(() => (crypto.getRandomValues(new Uint32Array(1))[0] % 2 ? 1 : -1)).join("");
  }

  function handleGeneratePwd() {
    setPassword(generateRandomPassword(10));
    setShowPassword(true);
    setCopiedCreds(false);
  }

  async function copyCredentials() {
    const text = `SiCert 登录账号：${username}\n初始密码：${password}\n（登录后可在左下角点击钥匙图标自行修改密码）`;
    await navigator.clipboard.writeText(text);
    setCopiedCreds(true);
    setTimeout(() => setCopiedCreds(false), 2000);
  }

  function openCreate() {
    setEditing(null);
    setUsername("");
    setDisplayName("");
    setEmail("");
    setPassword(generateRandomPassword(10));
    setShowPassword(true);
    setCopiedCreds(false);
    setRole("author");
    setIsActive(true);
    setFormError("");
    setModalOpen(true);
  }

  function openEdit(u: UserRow) {
    setEditing(u);
    setUsername(u.username);
    setDisplayName(u.display_name);
    setEmail(u.email || "");
    setPassword("");
    setShowPassword(false);
    setCopiedCreds(false);
    setRole(u.role || (u.is_super_admin ? "super_admin" : "author"));
    setIsActive(u.is_active);
    setFormError("");
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormError("");
    try {
      const url = editing ? `/api/admin/users/${editing.id}` : "/api/admin/users";
      const method = editing ? "PATCH" : "POST";
      const payload = editing
        ? {
            display_name: displayName,
            email,
            password: password || undefined,
            role,
            is_active: isActive,
          }
        : {
            username,
            display_name: displayName,
            email,
            password,
            role,
            is_active: isActive,
          };

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || "保存失败");
        return;
      }
      setModalOpen(false);
      await loadUsers();
    } catch {
      setFormError("网络请求失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">账号与角色管理</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            采用 4 选 1 逐级递进岗位角色（L1 评委老师 ⊂ L2 出题老师 ⊂ L3 审核管理员 ⊂ L4 超级管理员）；仅零历史记录账号允许删除，其余请使用「停用」
          </p>
        </div>
        <button
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white px-3.5 py-2 text-sm font-medium cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          新建内部账号
        </button>
      </div>

      {okMsg && (
        <div className="rounded border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {okMsg}
        </div>
      )}

      {error && (
        <div className="rounded border border-red-300 bg-red-50 px-4 py-2.5 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
            <tr>
              <th className="px-4 py-2.5 font-medium">账号 / 姓名</th>
              <th className="px-4 py-2.5 font-medium">邮箱</th>
              <th className="px-4 py-2.5 font-medium">岗位角色</th>
              <th className="px-4 py-2.5 font-medium">状态</th>
              <th className="px-4 py-2.5 font-medium">最近登录</th>
              <th className="px-4 py-2.5 font-medium text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  加载中...
                </td>
              </tr>
            ) : (
              users.map((u) => {
                const roleDef = getRoleDefinition(u.role || (u.is_super_admin ? "super_admin" : "author"));
                return (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900 flex items-center gap-1.5">
                        {roleDef.key === "super_admin" && <Shield className="w-4 h-4 text-[#007a7c]" />}
                        <span>{u.display_name}</span>
                      </div>
                      <div className="text-xs text-slate-500 font-mono">@{u.username}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{u.email || "—"}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded text-xs font-medium border ${roleDef.badgeCls}`}
                      >
                        {roleDef.level} {roleDef.label}
                      </span>
                      <div className="text-[11px] text-slate-400 mt-1">{roleDef.summary}</div>
                    </td>
                    <td className="px-4 py-3">
                      {u.is_active ? (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                          <Check className="w-3 h-3" /> 启用
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded">
                          <X className="w-3 h-3" /> 已停用
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 tabular-nums">
                      {u.last_login_at ? new Date(u.last_login_at).toLocaleString("zh-CN") : "从未登录"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => openEdit(u)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#007a7c] hover:text-[#005c5e] px-2 py-1 rounded hover:bg-teal-50 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> 编辑
                        </button>
                        {u.id !== currentUserId && (
                          <button
                            onClick={() => handleDeleteUser(u)}
                            disabled={deletingId === u.id}
                            title="仅允许删除零历史业务记录的误建/测试账号"
                            className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-700 px-2 py-1 rounded hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {deletingId === u.id ? "删除中" : "删除"}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {editing ? `编辑账号：${editing.username}` : "新建内部账号"}
              </h2>
              <button
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4">
              {formError && (
                <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    用户名（支持手机号或英文账号）*
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editing)}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="如 13800138000 或 zhang.san"
                    className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    姓名（中文或拼音均可）*
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="如 张老师 或 Zhang San"
                    className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">邮箱（选填）</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="zhang.san@siemens.com"
                    className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {editing ? "重置密码（留空不修改）" : "初始密码（默认随机生成，登录后可自助修改）*"}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1">
                      <input
                        type={showPassword ? "text" : "password"}
                        required={!editing}
                        minLength={6}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          setCopiedCreds(false);
                        }}
                        placeholder={editing ? "留空保持原密码" : "至少 6 位"}
                        className="w-full rounded border border-slate-300 pl-3 pr-8 py-1.5 text-sm font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        title={showPassword ? "隐藏密码" : "显示密码"}
                        className="absolute right-2 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleGeneratePwd}
                      title="随机生成高强度密码"
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs text-slate-700 cursor-pointer"
                    >
                      <Dices className="w-3.5 h-3.5" /> 随机
                    </button>
                    {password && (
                      <button
                        type="button"
                        onClick={copyCredentials}
                        title="复制账号与初始密码发给同事"
                        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-teal-300 bg-teal-50 hover:bg-teal-100 text-xs text-teal-800 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        {copiedCreds ? "已复制" : "复制"}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 4 选 1 岗位角色单选 */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    岗位角色（4 选 1 单选 · 从 L1 到 L4 权限逐级包含）*
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isActive}
                      onChange={(e) => setIsActive(e.target.checked)}
                      className="rounded border-slate-300 text-[#007a7c]"
                    />
                    启用账号
                  </label>
                </div>

                <div className="space-y-2">
                  {ROLE_DEFINITIONS.map((r) => {
                    const selected = role === r.key;
                    return (
                      <label
                        key={r.key}
                        className={`flex items-start gap-3 rounded-lg p-3 border cursor-pointer transition-colors ${
                          selected
                            ? "border-[#007a7c] bg-teal-50/50 ring-1 ring-[#007a7c]"
                            : "border-slate-200 bg-white hover:border-slate-300"
                        }`}
                      >
                        <input
                          type="radio"
                          name="user-role"
                          checked={selected}
                          onChange={() => setRole(r.key)}
                          className="mt-1 text-[#007a7c]"
                        />
                        <div className="flex-1 text-xs space-y-1">
                          <div className="flex items-center gap-2">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${r.badgeCls}`}>
                              {r.level}
                            </span>
                            <span className="font-semibold text-sm text-slate-900">{r.label}</span>
                            <span className="text-slate-500">{r.summary}</span>
                          </div>
                          <div className="text-slate-600">
                            <span className="text-emerald-700 font-medium">可见菜单：</span>
                            {r.allowedMenus}
                          </div>
                          <div className="text-slate-500">
                            <span className="text-rose-700 font-medium">权限限制：</span>
                            {r.restrictions}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-1.5 text-sm rounded border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-1.5 text-sm rounded bg-[#007a7c] hover:bg-[#005c5e] text-white font-medium disabled:opacity-60 cursor-pointer"
                >
                  {saving ? "保存中..." : "保存账号"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
