"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, Lock, User } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "登录失败");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("网络请求异常，请稍后重试");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-md bg-white border border-slate-200 shadow-2xl rounded-lg overflow-hidden">
        <div className="bg-[#005c5e] px-6 py-5 text-white">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-6 h-6 text-teal-200" />
            <div>
              <h1 className="text-lg font-semibold tracking-wide">SiCert</h1>
              <p className="text-xs text-teal-100/90">西门子认证题库管理系统（内部专用）</p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">账号 / 邮箱</label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                required
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="例如 admin"
                className="w-full rounded border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-[#007a7c] focus:outline-none focus:ring-1 focus:ring-[#007a7c]"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">密码</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入登录密码"
                className="w-full rounded border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-[#007a7c] focus:outline-none focus:ring-1 focus:ring-[#007a7c]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded bg-[#007a7c] hover:bg-[#005c5e] disabled:opacity-60 text-white text-sm font-medium py-2.5 transition-colors cursor-pointer"
          >
            {loading ? "正在登录..." : "登录系统"}
          </button>

          <p className="text-xs text-slate-500 text-center pt-1">
            仅限西门子内部讲师与认证管理员使用；第三方 Partner 不开放账号。
          </p>
        </form>
      </div>
    </div>
  );
}
