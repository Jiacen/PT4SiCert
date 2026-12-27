"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BookOpen,
  PlusSquare,
  BarChart3,
  Users,
  BookMarked,
  Sliders,
  SlidersHorizontal,
  LogOut,
  Shield,
  ClipboardCheck,
  Gavel,
  Wrench,
  Upload,
  LayoutGrid,
  FileText,
  PlayCircle,
  Archive,
  KeyRound,
  HelpCircle,
  X,
} from "lucide-react";
import type { SessionUser } from "@/lib/auth";
import {
  canAccessRoute,
  getDefaultHomePath,
  getRoleDefinition,
  getUserRole,
  hasAnyPermission,
  hasPermission,
} from "@/lib/permissions";

interface AppShellProps {
  user: SessionUser;
  children: React.ReactNode;
}

export default function AppShell({ user, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [pwdOpen, setPwdOpen] = useState(false);
  const [curPwd, setCurPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [pwdMsg, setPwdMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [pwdSaving, setPwdSaving] = useState(false);
  const [navCounts, setNavCounts] = useState({
    my_revisions: 0,
    unvoted_pending: 0,
    my_pending_pilots: 0,
    disputes: 0,
    pending_review: 0,
    adjudicate_total: 0,
  });

  useEffect(() => {
    let active = true;
    const fetchCounts = () => {
      fetch("/api/nav-counts")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (active && d) setNavCounts(d);
        })
        .catch(() => {});
    };
    fetchCounts();
    const onFocus = () => fetchCounts();
    window.addEventListener("focus", onFocus);
    window.addEventListener("sicert:refresh-nav-counts", onFocus);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("sicert:refresh-nav-counts", onFocus);
    };
  }, [pathname]);

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdMsg(null);
    if (newPwd.length < 6) {
      setPwdMsg({ type: "err", text: "新密码至少 6 位" });
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdMsg({ type: "err", text: "两次输入的新密码不一致" });
      return;
    }
    setPwdSaving(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current_password: curPwd, new_password: newPwd }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPwdMsg({ type: "err", text: data.error || "修改失败" });
        return;
      }
      setPwdMsg({ type: "ok", text: "密码修改成功！" });
      setCurPwd("");
      setNewPwd("");
      setConfirmPwd("");
      setTimeout(() => {
        setPwdOpen(false);
        setPwdMsg(null);
      }, 1000);
    } catch {
      setPwdMsg({ type: "err", text: "请求异常，请重试" });
    } finally {
      setPwdSaving(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  interface NavItem {
    href: string;
    label: string;
    icon: typeof BookOpen;
    visible: boolean;
    badge?: number;
    badgeCls?: string;
    badgeTitle?: string;
  }

  const adjudicateTotal = navCounts.adjudicate_total;

  const navGroups: Array<{ title: string; items: NavItem[] }> = [
    {
      title: "",
      items: [
        {
          href: "/dashboard",
          label: "运营与实测看板",
          icon: BarChart3,
          visible: user.is_super_admin || hasPermission(user, "analytics:manage"),
        },
      ],
    },
    {
      title: "题库与出题",
      items: [
        {
          href: "/questions",
          label: "题库管理",
          icon: BookOpen,
          visible: hasPermission(user, "question:view_all"),
        },
        {
          href: "/questions/new",
          label: "在线出题",
          icon: PlusSquare,
          visible: hasPermission(user, "question:create_own"),
        },
        {
          href: "/import",
          label: "批量导入",
          icon: Upload,
          visible: hasPermission(user, "question:import"),
        },
        {
          href: "/my-revisions",
          label: "待我修改",
          icon: Wrench,
          visible: hasPermission(user, "question:create_own"),
          badge: navCounts.my_revisions,
          badgeCls: "bg-rose-500 text-white",
          badgeTitle: `有 ${navCounts.my_revisions} 道被退回的题目待修改`,
        },
      ],
    },
    {
      title: "审阅与试做",
      items: [
        {
          href: "/review",
          label: "做题式众评",
          icon: ClipboardCheck,
          visible: hasPermission(user, "review:vote"),
          badge: navCounts.unvoted_pending,
          badgeCls: "bg-slate-700 text-teal-200",
          badgeTitle: `你尚未众评投票的无分歧待审核题共 ${navCounts.unvoted_pending} 道（你已投过票但尚未终审通过的题仍留在终审队列中）`,
        },
        {
          href: "/pilot",
          label: "考前试做",
          icon: PlayCircle,
          visible: hasPermission(user, "paper:pilot"),
          badge: navCounts.my_pending_pilots,
          badgeCls: "bg-sky-500 text-white",
          badgeTitle: `有 ${navCounts.my_pending_pilots} 份指派给您的试做卷未完成`,
        },
        {
          href: "/review/adjudicate",
          label: "终审与分歧",
          icon: Gavel,
          visible: hasPermission(user, "review:adjudicate"),
          badge: adjudicateTotal,
          badgeCls:
            navCounts.disputes > 0
              ? "bg-rose-500 text-white"
              : "bg-amber-500/20 text-amber-300 border border-amber-500/40",
          badgeTitle: `分歧待复核 ${navCounts.disputes} 题 · 待审核 ${navCounts.pending_review} 题`,
        },
      ],
    },
    {
      title: hasPermission(user, "paper:export") ? "组卷与交付" : "组卷管理",
      items: [
        {
          href: "/blueprints",
          label: "组卷模板",
          icon: LayoutGrid,
          visible: hasPermission(user, "paper:manage"),
        },
        {
          href: "/papers",
          label: hasPermission(user, "paper:export") ? "试卷与导出" : "试卷管理",
          icon: FileText,
          visible: hasAnyPermission(user, ["paper:manage", "paper:export"]),
        },
      ],
    },
    {
      title: "系统后台",
      items: [
        {
          href: "/admin/dictionaries",
          label: "动态字典",
          icon: BookMarked,
          visible: user.is_super_admin && hasPermission(user, "dict:manage"),
        },
        {
          href: "/admin/users",
          label: "账号与角色",
          icon: Users,
          visible: user.is_super_admin && hasPermission(user, "user:manage"),
        },
        {
          href: "/admin/settings",
          label: "AI 模型设置",
          icon: Sliders,
          visible: user.is_super_admin,
        },
        {
          href: "/admin/thresholds",
          label: "阈值标准",
          icon: SlidersHorizontal,
          visible: user.is_super_admin,
        },
        {
          href: "/backup",
          label: "全库备份",
          icon: Archive,
          visible: user.is_super_admin,
        },
      ],
    },
  ]
    .map((g) => ({ ...g, items: g.items.filter((i) => i.visible) }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="min-h-screen flex bg-[#f4f6f8]">
      <aside className="w-56 shrink-0 bg-slate-900 text-slate-100 flex flex-col border-r border-slate-800">
        <Link
          href={getDefaultHomePath(user)}
          title="返回我的默认首页"
          className="h-14 px-4 flex items-center gap-2.5 border-b border-slate-800 hover:bg-slate-800/70 transition-colors"
        >
          <div className="w-7 h-7 rounded bg-[#009999] flex items-center justify-center font-bold text-xs text-white shrink-0">
            SC
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold tracking-wide truncate">SiCert 题库系统</div>
          </div>
        </Link>

        <nav className="flex-1 py-3 px-2.5 space-y-4 overflow-y-auto">
          {navGroups.map((group, gIdx) => (
            <div
              key={group.title || `top-${gIdx}`}
              className={`space-y-0.5 ${!group.title ? "pb-2 border-b border-slate-800/80" : ""}`}
            >
              {group.title && (
                <div className="px-2.5 pb-1 text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                  {group.title}
                </div>
              )}
              {group.items.map((item) => {
                const Icon = item.icon;
                const active =
                  item.href === "/questions"
                    ? pathname === "/questions" ||
                      (pathname.startsWith("/questions/") && pathname !== "/questions/new")
                    : item.href === "/review"
                    ? pathname === "/review"
                    : pathname === item.href || pathname.startsWith(item.href + "/");
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-2.5 px-3 py-1.5 rounded text-sm transition-colors ${
                      active
                        ? "bg-[#007a7c] text-white font-medium"
                        : "text-slate-300 hover:bg-slate-800 hover:text-white"
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="flex-1 truncate">{item.label}</span>
                    {typeof item.badge === "number" && item.badge > 0 && (
                      <span
                        title={item.badgeTitle}
                        className={`ml-auto shrink-0 px-1.5 py-0.5 rounded-full text-[10px] leading-none font-mono font-semibold tabular-nums ${
                          active
                            ? "bg-white/20 text-white"
                            : item.badgeCls || "bg-slate-700 text-slate-200"
                        }`}
                      >
                        {item.badge > 999 ? "999+" : item.badge}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="px-2.5 py-2 border-t border-slate-800/80">
          <Link
            href="/guide"
            className={`flex items-center gap-2.5 px-3 py-1.5 rounded text-sm transition-colors ${
              pathname === "/guide" || pathname.startsWith("/guide/")
                ? "bg-[#007a7c] text-white font-medium"
                : "text-slate-300 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <HelpCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">用户使用手册</span>
          </Link>
        </div>

        <div className="p-3 border-t border-slate-800">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-medium text-white truncate flex items-center gap-1">
                {user.is_super_admin && <Shield className="w-3.5 h-3.5 text-teal-400 shrink-0" />}
                <span>{user.display_name}</span>
              </div>
              <div className="text-[11px] text-slate-400 truncate">@{user.username}</div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => {
                  setCurPwd("");
                  setNewPwd("");
                  setConfirmPwd("");
                  setPwdMsg(null);
                  setPwdOpen(true);
                }}
                title="修改密码"
                className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
              </button>
              <button
                onClick={handleLogout}
                title="退出登录"
                className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <main className="flex-1 p-6 max-w-[1600px] w-full mx-auto">
          {canAccessRoute(user, pathname) ? (
            children
          ) : (
            <div className="max-w-xl mx-auto mt-12 bg-white border border-rose-200 rounded-xl shadow-sm p-7 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0">
                  <Shield className="w-5 h-5 text-rose-600" />
                </div>
                <div className="space-y-1">
                  <h1 className="text-base font-semibold text-slate-900">无权访问此页面</h1>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    您当前的岗位角色为{" "}
                    <span className="inline-flex items-center px-2 py-0.5 rounded border border-slate-200 bg-slate-50 font-medium text-slate-800">
                      {getRoleDefinition(getUserRole(user)).label}
                    </span>{" "}
                    ，无权访问当前路径（<code className="text-slate-700">{pathname}</code>）。如需开通相关权限，请联系超级管理员。
                  </p>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                <Link
                  href={getDefaultHomePath(user)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-xs font-medium"
                >
                  返回我的工作台
                </Link>
              </div>
            </div>
          )}
        </main>
      </div>

      {pwdOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">修改登录密码</h2>
              <button
                onClick={() => setPwdOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleChangePassword} className="p-5 space-y-3.5 text-sm">
              {pwdMsg && (
                <div
                  className={`rounded border px-3 py-2 text-xs ${
                    pwdMsg.type === "ok"
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                      : "border-red-300 bg-red-50 text-red-700"
                  }`}
                >
                  {pwdMsg.text}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">当前密码 *</label>
                <input
                  type="password"
                  required
                  value={curPwd}
                  onChange={(e) => setCurPwd(e.target.value)}
                  className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  新密码（至少 6 位）*
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">确认新密码 *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setPwdOpen(false)}
                  className="px-4 py-1.5 rounded border border-slate-300 text-xs cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={pwdSaving}
                  className="px-4 py-1.5 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-xs font-medium cursor-pointer"
                >
                  {pwdSaving ? "保存中..." : "确认修改"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
