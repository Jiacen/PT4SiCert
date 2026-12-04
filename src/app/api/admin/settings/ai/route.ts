import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireApiUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import {
  AI_PROVIDER_PRESETS,
  getEffectiveAiConfig,
  recordAiTestStatus,
  saveAiConfig,
  testAiConnectivity,
} from "@/lib/ai";

const saveSchema = z.object({
  provider_preset: z.string().trim().default("deepseek"),
  base_url: z.string().trim().url("Base URL 必须是合法的 http(s) 地址").or(z.literal("")),
  model: z.string().trim().max(120),
  api_key: z.string().optional(),
  clear_api_key: z.boolean().optional().default(false),
  enabled: z.boolean(),
});

async function requireSettingsAdmin() {
  const auth = await requireApiUser();
  if (auth.error) return auth;
  if (!auth.user.is_super_admin && !hasPermission(auth.user, "user:manage")) {
    return {
      user: null,
      error: NextResponse.json({ error: "仅超级管理员或账号管理员可配置 AI 模型" }, { status: 403 }),
    };
  }
  return auth;
}

export async function GET() {
  const auth = await requireSettingsAdmin();
  if (auth.error) return auth.error;

  const cfg = await getEffectiveAiConfig();
  return NextResponse.json({
    config: {
      enabled: cfg.enabled,
      source: cfg.source,
      provider_preset: cfg.provider_preset,
      base_url: cfg.base_url,
      model: cfg.model,
      masked_api_key: cfg.masked_api_key,
      has_key: Boolean(cfg.api_key),
      last_test_ok: cfg.last_test_ok,
      last_test_at: cfg.last_test_at,
      last_test_latency_ms: cfg.last_test_latency_ms,
      last_test_model: cfg.last_test_model,
      last_test_error: cfg.last_test_error,
    },
    presets: AI_PROVIDER_PRESETS,
  });
}

export async function PUT(req: NextRequest) {
  const auth = await requireSettingsAdmin();
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = saveSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const updated = await saveAiConfig(parsed.data, auth.user.id);
    return NextResponse.json({
      config: {
        enabled: updated.enabled,
        source: updated.source,
        provider_preset: updated.provider_preset,
        base_url: updated.base_url,
        model: updated.model,
        masked_api_key: updated.masked_api_key,
        has_key: Boolean(updated.api_key),
        last_test_ok: updated.last_test_ok,
        last_test_at: updated.last_test_at,
        last_test_latency_ms: updated.last_test_latency_ms,
        last_test_model: updated.last_test_model,
        last_test_error: updated.last_test_error,
      },
    });
  } catch (err) {
    console.error("Save AI settings error:", err);
    return NextResponse.json({ error: "保存 AI 配置失败" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSettingsAdmin();
  if (auth.error) return auth.error;

  try {
    const body = await req.json().catch(() => ({}));
    const result = await testAiConnectivity({
      base_url: typeof body.base_url === "string" ? body.base_url : undefined,
      model: typeof body.model === "string" ? body.model : undefined,
      api_key: typeof body.api_key === "string" ? body.api_key : undefined,
    });
    await recordAiTestStatus(result, auth.user.id);
    const latest = await getEffectiveAiConfig();
    return NextResponse.json(
      {
        ...result,
        last_test_ok: latest.last_test_ok,
        last_test_at: latest.last_test_at,
        last_test_latency_ms: latest.last_test_latency_ms,
        last_test_model: latest.last_test_model,
        last_test_error: latest.last_test_error,
      },
      { status: result.ok ? 200 : 502 }
    );
  } catch (err) {
    console.error("Test AI error:", err);
    return NextResponse.json({ ok: false, error: "测试请求异常" }, { status: 500 });
  }
}
