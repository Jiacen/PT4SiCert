import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { query } from "./db";
import { sha256Hex } from "./crypto";
import { hasPermission, PermissionKey } from "./permissions";

export const SESSION_COOKIE_NAME = "sicert_session";
const SESSION_TTL_DAYS = 14;

export interface SessionUser {
  id: number;
  username: string;
  display_name: string;
  email: string | null;
  is_super_admin: boolean;
  permissions: string[];
  is_active: boolean;
}

export async function createSession(userId: number): Promise<{ token: string; expiresAt: Date }> {
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  await query(
    `INSERT INTO user_sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, $3)`,
    [userId, tokenHash, expiresAt.toISOString()]
  );

  await query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [userId]);
  return { token, expiresAt };
}

export async function destroySessionByToken(token: string): Promise<void> {
  if (!token) return;
  const tokenHash = sha256Hex(token);
  await query(`DELETE FROM user_sessions WHERE token_hash = $1`, [tokenHash]);
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const tokenHash = sha256Hex(token);
  const res = await query<{
    id: string;
    username: string;
    display_name: string;
    email: string | null;
    is_super_admin: boolean;
    permissions: string[];
    is_active: boolean;
  }>(
    `SELECT u.id, u.username, u.display_name, u.email, u.is_super_admin, u.permissions, u.is_active
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1
       AND s.expires_at > now()
       AND u.is_active = true
     LIMIT 1`,
    [tokenHash]
  );

  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  return {
    id: Number(row.id),
    username: row.username,
    display_name: row.display_name,
    email: row.email,
    is_super_admin: row.is_super_admin,
    permissions: row.permissions ?? [],
    is_active: row.is_active,
  };
}

export async function requireApiUser(): Promise<
  { user: SessionUser; error: null } | { user: null; error: NextResponse }
> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      user: null,
      error: NextResponse.json({ error: "请先登录" }, { status: 401 }),
    };
  }
  return { user, error: null };
}

export async function requireApiPermission(
  perm: PermissionKey
): Promise<{ user: SessionUser; error: null } | { user: null; error: NextResponse }> {
  const auth = await requireApiUser();
  if (auth.error) return auth;
  if (!hasPermission(auth.user, perm)) {
    return {
      user: null,
      error: NextResponse.json({ error: `权限不足，需要 ${perm}` }, { status: 403 }),
    };
  }
  return auth;
}

export function setSessionCookie(response: NextResponse, token: string, expiresAt: Date): void {
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE === "true",
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}
