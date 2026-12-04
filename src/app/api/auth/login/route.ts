import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { verifyPassword } from "@/lib/crypto";
import { createSession, setSessionCookie } from "@/lib/auth";

const loginSchema = z.object({
  username: z.string().trim().min(1, "请输入用户名"),
  password: z.string().min(1, "请输入密码"),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const { username, password } = parsed.data;
    const res = await query<{
      id: string;
      username: string;
      display_name: string;
      email: string | null;
      password_hash: string;
      is_super_admin: boolean;
      permissions: string[];
      is_active: boolean;
    }>(
      `SELECT id, username, display_name, email, password_hash, is_super_admin, permissions, is_active
       FROM users
       WHERE lower(username) = lower($1) OR lower(email) = lower($1)
       LIMIT 1`,
      [username]
    );

    if (res.rows.length === 0) {
      return NextResponse.json({ error: "账号或密码错误" }, { status: 401 });
    }

    const user = res.rows[0];
    if (!user.is_active) {
      return NextResponse.json({ error: "该账号已停用，请联系管理员" }, { status: 403 });
    }

    if (!verifyPassword(password, user.password_hash)) {
      return NextResponse.json({ error: "账号或密码错误" }, { status: 401 });
    }

    const { token, expiresAt } = await createSession(Number(user.id));
    const response = NextResponse.json({
      user: {
        id: Number(user.id),
        username: user.username,
        display_name: user.display_name,
        email: user.email,
        is_super_admin: user.is_super_admin,
        permissions: user.permissions ?? [],
      },
    });
    setSessionCookie(response, token, expiresAt);
    return response;
  } catch (err) {
    console.error("Login error:", err);
    return NextResponse.json({ error: "登录服务异常" }, { status: 500 });
  }
}
