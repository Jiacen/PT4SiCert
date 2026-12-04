import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";
import { hashPassword } from "@/lib/crypto";
import { getUserRole, RoleKey, roleToStorage } from "@/lib/permissions";

const updateUserSchema = z.object({
  display_name: z.string().trim().min(1).max(64).optional(),
  email: z.string().trim().email("邮箱格式不正确").optional().or(z.literal("")),
  password: z.string().min(6, "新密码至少 6 位").max(128).optional().or(z.literal("")),
  role: z.enum(["reviewer", "author", "manager", "super_admin"]).optional(),
  is_super_admin: z.boolean().optional(),
  permissions: z.array(z.string()).optional(),
  is_active: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission("user:manage");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const targetId = Number(id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return NextResponse.json({ error: "无效用户 ID" }, { status: 400 });
  }

  try {
    const body = await req.json();
    const parsed = updateUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const existingRes = await query<{
      id: string;
      is_super_admin: boolean;
      permissions: string[];
      is_active: boolean;
    }>(`SELECT id, is_super_admin, permissions, is_active FROM users WHERE id = $1`, [targetId]);
    if (existingRes.rows.length === 0) {
      return NextResponse.json({ error: "用户不存在" }, { status: 404 });
    }
    const existing = existingRes.rows[0];
    const data = parsed.data;

    let nextRole: RoleKey | undefined;
    if (data.role) {
      nextRole = data.role;
    } else if (data.is_super_admin !== undefined || data.permissions !== undefined) {
      nextRole = getUserRole({
        is_super_admin: data.is_super_admin ?? existing.is_super_admin,
        permissions: data.permissions ?? existing.permissions,
      });
    }

    const nextIsSuper =
      nextRole !== undefined ? nextRole === "super_admin" : existing.is_super_admin;

    if ((existing.is_super_admin || nextIsSuper) && !auth.user.is_super_admin) {
      return NextResponse.json({ error: "仅超级管理员可修改超级管理员账号" }, { status: 403 });
    }

    if (targetId === auth.user.id && data.is_active === false) {
      return NextResponse.json({ error: "不能停用当前登录账号" }, { status: 400 });
    }

    if (existing.is_super_admin && (!nextIsSuper || data.is_active === false)) {
      const cntRes = await query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM users WHERE is_super_admin = true AND is_active = true AND id <> $1`,
        [targetId]
      );
      if (Number(cntRes.rows[0].cnt) === 0) {
        return NextResponse.json({ error: "系统至少需保留 1 位启用中的超级管理员" }, { status: 400 });
      }
    }

    const sets: string[] = ["updated_at = now()"];
    const vals: unknown[] = [];

    if (data.display_name !== undefined) {
      vals.push(data.display_name);
      sets.push(`display_name = $${vals.length}`);
    }
    if (data.email !== undefined) {
      vals.push(data.email ? data.email : null);
      sets.push(`email = $${vals.length}`);
    }
    if (data.password) {
      vals.push(hashPassword(data.password));
      sets.push(`password_hash = $${vals.length}`);
    }
    if (nextRole !== undefined) {
      const storage = roleToStorage(nextRole);
      vals.push(storage.is_super_admin);
      sets.push(`is_super_admin = $${vals.length}`);
      vals.push(storage.permissions);
      sets.push(`permissions = $${vals.length}`);
    }
    if (data.is_active !== undefined) {
      vals.push(data.is_active);
      sets.push(`is_active = $${vals.length}`);
    }

    vals.push(targetId);
    await query(`UPDATE users SET ${sets.join(", ")} WHERE id = $${vals.length}`, vals);

    if (data.is_active === false) {
      await query(`DELETE FROM user_sessions WHERE user_id = $1`, [targetId]);
    }

    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === "23505") {
      return NextResponse.json({ error: "邮箱已被其他账号使用" }, { status: 409 });
    }
    console.error("Update user error:", err);
    return NextResponse.json({ error: "更新用户失败" }, { status: 500 });
  }
}
