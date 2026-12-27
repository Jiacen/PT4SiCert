/**
 * SiCert 4 选 1 岗位角色权限模型（单选角色，防泄题、防越权）
 * - reviewer    评委老师：仅「做题式众评」「考前试做」2 个菜单
 * - author      出题老师：题库与出题全套（改本人未锁定题）+ 众评（提难度建议）+ 考前试做
 * - manager     审核管理员：出题 + 审阅与试做全套（终审/改任意题与难度/锁定）+ 蓝图与组卷（严禁导出试卷/全库备份/缺口看板/系统后台）
 * - super_admin 超级管理员：全部功能（唯一可导出考试星 .docx、全库备份、库存缺口看板与系统后台）
 */

export type RoleKey = "reviewer" | "author" | "manager" | "super_admin";

export interface RoleDefinition {
  key: RoleKey;
  level: "L1" | "L2" | "L3" | "L4";
  label: string;
  badgeCls: string;
  summary: string;
  allowedMenus: string;
  restrictions: string;
}

export const ROLE_DEFINITIONS: readonly RoleDefinition[] = [
  {
    key: "reviewer",
    level: "L1",
    label: "评委老师",
    badgeCls: "bg-sky-50 text-sky-800 border-sky-200",
    summary: "基础评审：只做题式众评打分与考前试做，不接触全库列表",
    allowedMenus: "做题式众评（打分 + 提难度建议）、考前试做（仅指派给自己的卷）、用户使用手册",
    restrictions: "看不到题库管理，不可出题、改题、组卷、导出或进后台",
  },
  {
    key: "author",
    level: "L2",
    label: "出题老师",
    badgeCls: "bg-slate-100 text-slate-800 border-slate-200",
    summary: "领域专家：包含 L1 评委老师全部权限，可出题、批量导入并维护本人/指派题目",
    allowedMenus: "【包含 L1 全部】+ 题库管理（浏览全库/仅改本人名下未锁定题）、在线出题、批量导入、待我修改",
    restrictions: "不可改他人题目/难度/审核状态，不可组卷、导出或进后台",
  },
  {
    key: "manager",
    level: "L3",
    label: "审核管理员",
    badgeCls: "bg-amber-50 text-amber-800 border-amber-200",
    summary: "技术守门人：包含 L2 出题老师全部权限，负责终审把关、组卷换题与派试做",
    allowedMenus: "【包含 L2 全部】+ 改任意题/难度/状态/锁定、终审与分歧、组卷模板、试卷管理（详情/组卷/换题/指派试做）",
    restrictions: "不可导出、归档或删除试卷；不可查看运营与实测看板；不可访问系统后台及全库备份",
  },
  {
    key: "super_admin",
    level: "L4",
    label: "超级管理员",
    badgeCls: "bg-teal-50 text-teal-800 border-teal-200",
    summary: "最高权限：包含 L3 审核管理员全部权限，统筹交付、看板与系统后台",
    allowedMenus: "【包含 L3 全部】+ 运营与实测看板、试卷导出/归档/删除、系统后台（动态字典 / 账号与角色 / AI 模型设置 / 阈值标准 / 全库备份）",
    restrictions: "无限制",
  },
] as const;

export type LegacyPermissionKey =
  | "question:create_own"
  | "question:view_all"
  | "question:edit_any"
  | "question:import"
  | "review:vote"
  | "review:adjudicate"
  | "question:lock_retire"
  | "paper:pilot"
  | "paper:manage"
  | "paper:export"
  | "analytics:manage"
  | "dict:manage"
  | "user:manage";

export type PermissionKey = LegacyPermissionKey | `role:${RoleKey}`;

export const ALL_PERMISSION_KEYS: PermissionKey[] = ["role:super_admin"];

const ROLE_CAPABILITIES: Record<RoleKey, readonly LegacyPermissionKey[]> = {
  reviewer: ["review:vote", "paper:pilot"],
  author: [
    "question:create_own",
    "question:view_all",
    "question:import",
    "review:vote",
    "paper:pilot",
  ],
  manager: [
    "question:create_own",
    "question:view_all",
    "question:import",
    "question:edit_any",
    "review:vote",
    "review:adjudicate",
    "question:lock_retire",
    "paper:pilot",
    "paper:manage",
  ],
  super_admin: [
    "question:create_own",
    "question:view_all",
    "question:edit_any",
    "question:import",
    "review:vote",
    "review:adjudicate",
    "question:lock_retire",
    "paper:pilot",
    "paper:manage",
    "paper:export",
    "analytics:manage",
    "dict:manage",
    "user:manage",
  ],
};

/** 从用户的 is_super_admin 与 permissions 数组解析出唯一岗位角色（兼容历史旧数据） */
export function getUserRole(
  user: { is_super_admin: boolean; permissions?: string[] | null } | null | undefined
): RoleKey {
  if (!user) return "reviewer";
  if (user.is_super_admin) return "super_admin";
  const perms = user.permissions || [];
  if (perms.includes("role:super_admin")) return "super_admin";
  if (
    perms.includes("role:manager") ||
    perms.includes("question:manage") ||
    perms.includes("review:adjudicate") ||
    perms.includes("question:edit_any") ||
    perms.includes("paper:manage")
  ) {
    return "manager";
  }
  if (
    perms.includes("role:author") ||
    perms.includes("question:author") ||
    perms.includes("question:create_own") ||
    perms.includes("question:import")
  ) {
    return "author";
  }
  return "reviewer";
}

export function getRoleDefinition(role: RoleKey): RoleDefinition {
  return ROLE_DEFINITIONS.find((r) => r.key === role) || ROLE_DEFINITIONS[0];
}

export function roleToStorage(role: RoleKey): { is_super_admin: boolean; permissions: string[] } {
  if (role === "super_admin") {
    return { is_super_admin: true, permissions: ["role:super_admin"] };
  }
  return { is_super_admin: false, permissions: [`role:${role}`] };
}

export function hasPermission(
  user: { is_super_admin: boolean; permissions: string[] } | null | undefined,
  perm: PermissionKey
): boolean {
  if (!user) return false;
  const role = getUserRole(user);
  if (role === "super_admin") return true;
  if (perm === `role:${role}`) return true;
  return ROLE_CAPABILITIES[role].includes(perm as LegacyPermissionKey);
}

export function hasAnyPermission(
  user: { is_super_admin: boolean; permissions: string[] } | null | undefined,
  perms: PermissionKey[]
): boolean {
  if (!user) return false;
  return perms.some((p) => hasPermission(user, p));
}

export function getDefaultHomePath(
  user: { is_super_admin: boolean; permissions: string[] } | null | undefined
): string {
  if (!user) return "/login";
  const role = getUserRole(user);
  if (role === "super_admin") return "/dashboard";
  if (role === "reviewer") return "/review";
  return "/questions";
}

/**
 * 统一的页面级路由访问权限守卫（与侧边栏菜单与后端 API 权限严格同源）。
 * 在 AppShell 渲染子页面之前同步拦截，避免低权限用户直达 URL 时渲染页面壳或触发多余 403 请求。
 */
export function canAccessRoute(
  user: { is_super_admin: boolean; permissions: string[] } | null | undefined,
  pathname: string
): boolean {
  if (!user) return false;
  const role = getUserRole(user);
  if (role === "super_admin") return true;

  const p = pathname.split("?")[0].replace(/\/+$/, "") || "/";
  if (p === "/" || p === "/guide" || p.startsWith("/guide/")) return true;
  if (p === "/dashboard" || p.startsWith("/dashboard/")) {
    return hasPermission(user, "analytics:manage");
  }
  if (p === "/admin" || p.startsWith("/admin/")) {
    return false;
  }
  if (p === "/backup" || p.startsWith("/backup/")) {
    return false;
  }
  if (p === "/blueprints" || p.startsWith("/blueprints/")) {
    return hasPermission(user, "paper:manage");
  }
  if (p === "/papers" || p.startsWith("/papers/")) {
    return hasAnyPermission(user, ["paper:manage", "paper:export"]);
  }
  if (p === "/review/adjudicate" || p.startsWith("/review/adjudicate/")) {
    return hasPermission(user, "review:adjudicate");
  }
  if (p === "/review" || p.startsWith("/review/")) {
    return hasPermission(user, "review:vote");
  }
  if (p === "/pilot" || p.startsWith("/pilot/")) {
    return hasPermission(user, "paper:pilot");
  }
  if (p === "/questions/new" || p.startsWith("/questions/new/")) {
    return hasPermission(user, "question:create_own");
  }
  if (p === "/questions" || p.startsWith("/questions/")) {
    return hasPermission(user, "question:view_all");
  }
  if (p === "/import" || p.startsWith("/import/")) {
    return hasPermission(user, "question:import");
  }
  if (p === "/my-revisions" || p.startsWith("/my-revisions/")) {
    return hasPermission(user, "question:create_own");
  }
  if (p === "/mutex-groups" || p.startsWith("/mutex-groups/")) {
    return hasPermission(user, "question:view_all");
  }
  return true;
}
