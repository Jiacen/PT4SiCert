import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireApiUser } from "@/lib/auth";
import { getUserRole } from "@/lib/permissions";
import {
  DEFAULT_THRESHOLDS,
  getAnalyticsThresholds,
  saveAnalyticsThresholds,
} from "@/lib/thresholds";

const thresholdsSchema = z.object({
  min_sample_size: z.number().int().min(1).max(100),
  easy_rate_pct: z.number().int().min(50).max(99),
  hard_rate_pct: z.number().int().min(10).max(90),
  suspect_error_rate_pct: z.number().int().min(5).max(80),
  multi_partial_warn_pct: z.number().int().min(10).max(95),
  quality_good_min_votes: z.number().int().min(1).max(20),
  quality_good_min_ratio_pct: z.number().int().min(30).max(100),
});

export async function GET() {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (getUserRole(auth.user) !== "super_admin") {
    return NextResponse.json({ error: "仅超级管理员可查看阈值配置" }, { status: 403 });
  }
  const thresholds = await getAnalyticsThresholds();
  return NextResponse.json({ thresholds, defaults: DEFAULT_THRESHOLDS });
}

export async function PUT(req: NextRequest) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (getUserRole(auth.user) !== "super_admin") {
    return NextResponse.json({ error: "仅超级管理员可修改阈值配置" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const parsed = thresholdsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "阈值参数无效" },
        { status: 400 }
      );
    }
    const d = parsed.data;
    if (d.hard_rate_pct >= d.easy_rate_pct - 4) {
      return NextResponse.json(
        { error: "「困难线」必须至少低于「简单线」5 个百分点" },
        { status: 400 }
      );
    }
    if (d.suspect_error_rate_pct > d.hard_rate_pct) {
      return NextResponse.json(
        { error: "「疑似错题线」不能高于「困难线」" },
        { status: 400 }
      );
    }
    const saved = await saveAnalyticsThresholds(d, auth.user.id);
    return NextResponse.json({ ok: true, thresholds: saved });
  } catch (err) {
    console.error("Save thresholds error:", err);
    return NextResponse.json({ error: "保存阈值配置失败" }, { status: 500 });
  }
}
