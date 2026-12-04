import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";
import { hashPassword } from "@/lib/crypto";
import { getUserRole, RoleKey, roleToStorage } from "@/lib/permissions";

const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2, "用户名至少 2 个字符")
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/, "用户名仅支持字母、数字、点、下划线与连字符"),
  display_name: z.string().trim().min(1, "请输入姓名").max(64),
  email: z.string().trim().email("邮箱格式不正确").optional().or(z.literal("")),
  password: z.string().min(6, "密码至少 6 位").max(128),
  role: z.enum(["reviewer", "author", "manager", "super_admin"]).optional(),
  is_super_admin: z.boolean().optional(),
  permissions: z.array(z.string()).optional(),
  is_active: z.boolean().optional().default(true),
});

export async function GET() {
  const auth = await requireApiPermission("user:manage");
  if (auth.error) return auth.error;

  const res = await query<{
    id: string;
    username: string;
    display_name: string;
    email: string | null;
    is_super_admin: boolean;
    permissions: string[];
    is_active: boolean;
    last_login_at: string | null;
    created_at: string;
  }>(
    `SELECT id, username, display_name, email, is_super_admin, permissions, is_active, last_login_at, created_at
     FROM users
     ORDER BY is_super_admin DESC, id ASC`
  );

  return NextResponse.json({
    users: res.rows.map((r) => {
      const role = getUserRole(r);
      return {
        ...r,
        id: Number(r.id),
        role,
      };
    }),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiPermission("user:manage");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = createUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const role: RoleKey =
      data.role ||
      getUserRole({
        is_super_admin: Boolean(data.is_super_admin),
        permissions: data.permissions || [],
      });

    if (role === "super_admin" && !auth.user.is_super_admin) {
      return NextResponse.json({ error: "仅超级管理员可授予超级管理员身份" }, { status: 403 });
    }

    const storage = roleToStorage(role);
    const passwordHash = hashPassword(data.password);
    const emailVal = data.email ? data.email : null;

    const res = await query<{ id: string }>(
      `INSERT INTO users (username, display_name, email, password_hash, is_super_admin, permissions, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        data.username,
        data.display_name,
        emailVal,
        passwordHash,
        storage.is_super_admin,
        storage.permissions,
        data.is_active,
      ]
    );

    return NextResponse.json({ id: Number(res.rows[0].id), role }, { status: 201 });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === "23505") {
      return NextResponse.json({ error: "用户名或邮箱已存在" }, { status: 409 });
    }
    console.error("Create user error:", err);
    return NextResponse.json({ error: "创建用户失败" }, { status: 500 });
  }
}
