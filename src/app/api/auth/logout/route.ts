import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie, destroySessionByToken, SESSION_COOKIE_NAME } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value || "";
    if (token) {
      await destroySessionByToken(token);
    }
    const response = NextResponse.json({ ok: true });
    clearSessionCookie(response);
    return response;
  } catch (err) {
    console.error("Logout error:", err);
    const response = NextResponse.json({ ok: true });
    clearSessionCookie(response);
    return response;
  }
}
