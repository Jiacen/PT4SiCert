import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { requireApiUser, SESSION_COOKIE_NAME } from "@/lib/auth";
import { hashPassword, sha256Hex, verifyPassword } from "@/lib/crypto";

const changePwdSchema = z.object({
  current_password: z.string().min(1, "请输入当前密码"),
  new_password: z.string().min(6, "新密码至少 6 位").max(128),
});

export async function POST(req: NextRequest) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = changePwdSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const { current_password, new_password } = parsed.data;
    if (current_password === new_password) {
      return NextResponse.json({ error: "新密码不能与当前密码相同" }, { status: 400 });
    }

    const uRes = await query<{ password_hash: string }>(
      `SELECT password_hash FROM users WHERE id = $1`,
      [auth.user.id]
    );
    if (uRes.rows.length === 0) {
      return NextResponse.json({ error: "用户不存在" }, { status: 404 });
    }
    if (!verifyPassword(current_password, uRes.rows[0].password_hash)) {
      return NextResponse.json({ error: "当前密码不正确" }, { status: 400 });
    }

    const nextHash = hashPassword(new_password);
    await query(
      `UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2`,
      [nextHash, auth.user.id]
    );

    // 清除当前用户其他设备上的旧会话，保留当前会话
    const currentToken = req.cookies.get(SESSION_COOKIE_NAME)?.value || "";
    if (currentToken) {
      await query(
        `DELETE FROM user_sessions WHERE user_id = $1 AND token_hash <> $2`,
        [auth.user.id, sha256Hex(currentToken)]
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Change password error:", err);
    return NextResponse.json({ error: "修改密码失败" }, { status: 500 });
  }
}
