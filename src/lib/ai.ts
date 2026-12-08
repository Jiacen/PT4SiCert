import { query } from "./db";
import { decryptSecret, encryptSecret, maskApiKey } from "./crypto";

export interface AiProviderStoredJson {
  provider_preset?: string;
  base_url?: string;
  model?: string;
  encrypted_api_key?: string;
  enabled?: boolean;
  last_test_ok?: boolean | null;
  last_test_at?: string | null;
  last_test_latency_ms?: number | null;
  last_test_model?: string | null;
  last_test_error?: string | null;
}

export interface EffectiveAiConfig {
  enabled: boolean;
  source: "database" | "env" | "none";
  provider_preset: string;
  base_url: string;
  model: string;
  api_key: string;
  masked_api_key: string;
  last_test_ok: boolean | null;
  last_test_at: string | null;
  last_test_latency_ms: number | null;
  last_test_model: string | null;
  last_test_error: string | null;
}

export const AI_PROVIDER_PRESETS = [
  {
    id: "deepseek",
    name: "DeepSeek",
    base_url: "https://api.deepseek.com",
    model: "deepseek-chat",
    note: "支持 deepseek-chat / deepseek-flash（按账号开通模型填写）",
  },
  {
    id: "kimi",
    name: "Kimi (Moonshot)",
    base_url: "https://api.moonshot.cn/v1",
    model: "moonshot-v1-8k",
    note: "月之暗面 OpenAI 兼容接口",
  },
  {
    id: "bailian",
    name: "阿里云百炼 (DashScope)",
    base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    note: "通义千问 OpenAI 兼容模式",
  },
  {
    id: "custom",
    name: "自定义 OpenAI 兼容服务商",
    base_url: "",
    model: "",
    note: "任意兼容 /chat/completions 的服务商",
  },
] as const;

export async function getEffectiveAiConfig(): Promise<EffectiveAiConfig> {
  const res = await query<{ value_json: AiProviderStoredJson }>(
    `SELECT value_json FROM system_settings WHERE key = 'ai_provider' LIMIT 1`
  );

  if (res.rows.length > 0) {
    const val = res.rows[0].value_json ?? {};
    const enabled = val.enabled !== false;
    let apiKey = "";
    if (val.encrypted_api_key) {
      try {
        apiKey = decryptSecret(val.encrypted_api_key);
      } catch {
        apiKey = "";
      }
    }
    const baseUrl = (val.base_url || "").trim();
    const model = (val.model || "").trim();
    const testMeta = {
      last_test_ok: val.last_test_ok ?? null,
      last_test_at: val.last_test_at ?? null,
      last_test_latency_ms: val.last_test_latency_ms ?? null,
      last_test_model: val.last_test_model ?? null,
      last_test_error: val.last_test_error ?? null,
    };
    if (!enabled) {
      return {
        enabled: false,
        source: "database",
        provider_preset: val.provider_preset || "custom",
        base_url: baseUrl,
        model,
        api_key: "",
        masked_api_key: maskApiKey(apiKey),
        ...testMeta,
      };
    }
    if (baseUrl && model && apiKey) {
      return {
        enabled: true,
        source: "database",
        provider_preset: val.provider_preset || "custom",
        base_url: baseUrl,
        model,
        api_key: apiKey,
        masked_api_key: maskApiKey(apiKey),
        ...testMeta,
      };
    }
    // 如果数据库只存了部分字段（比如未重填 key），尝试回落 .env.local
    const envKey = (process.env.DEEPSEEK_API_KEY || "").trim();
    if (baseUrl && model && envKey) {
      return {
        enabled: true,
        source: "database",
        provider_preset: val.provider_preset || "deepseek",
        base_url: baseUrl,
        model,
        api_key: envKey,
        masked_api_key: maskApiKey(envKey),
        ...testMeta,
      };
    }
  }

  const envBase = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").trim();
  const envModel = (process.env.DEEPSEEK_MODEL || "deepseek-chat").trim();
  const envKey = (process.env.DEEPSEEK_API_KEY || "").trim();
  const prevTest = res.rows[0]?.value_json;
  const fallbackTestMeta = {
    last_test_ok: prevTest?.last_test_ok ?? null,
    last_test_at: prevTest?.last_test_at ?? null,
    last_test_latency_ms: prevTest?.last_test_latency_ms ?? null,
    last_test_model: prevTest?.last_test_model ?? null,
    last_test_error: prevTest?.last_test_error ?? null,
  };

  if (envBase && envModel && envKey) {
    return {
      enabled: true,
      source: "env",
      provider_preset: "deepseek",
      base_url: envBase,
      model: envModel,
      api_key: envKey,
      masked_api_key: maskApiKey(envKey),
      ...fallbackTestMeta,
    };
  }

  return {
    enabled: false,
    source: "none",
    provider_preset: "deepseek",
    base_url: envBase,
    model: envModel,
    api_key: "",
    masked_api_key: "",
    ...fallbackTestMeta,
  };
}

export async function saveAiConfig(
  input: {
    provider_preset: string;
    base_url: string;
    model: string;
    api_key?: string;
    clear_api_key?: boolean;
    enabled: boolean;
  },
  updatedBy: number
): Promise<EffectiveAiConfig> {
  const existingRes = await query<{ value_json: AiProviderStoredJson }>(
    `SELECT value_json FROM system_settings WHERE key = 'ai_provider' LIMIT 1`
  );
  const prev = existingRes.rows[0]?.value_json ?? {};

  let encryptedKey = prev.encrypted_api_key || "";
  if (input.clear_api_key) {
    encryptedKey = "";
  } else if (input.api_key && input.api_key.trim().length > 0) {
    encryptedKey = encryptSecret(input.api_key.trim());
  }

  const configChanged =
    prev.base_url !== input.base_url.trim().replace(/\/+$/, "") ||
    prev.model !== input.model.trim() ||
    Boolean(input.api_key && input.api_key.trim()) ||
    Boolean(input.clear_api_key);

  const nextJson: AiProviderStoredJson = {
    provider_preset: input.provider_preset || "custom",
    base_url: input.base_url.trim().replace(/\/+$/, ""),
    model: input.model.trim(),
    encrypted_api_key: encryptedKey,
    enabled: input.enabled,
    last_test_ok: configChanged ? null : prev.last_test_ok ?? null,
    last_test_at: configChanged ? null : prev.last_test_at ?? null,
    last_test_latency_ms: configChanged ? null : prev.last_test_latency_ms ?? null,
    last_test_model: configChanged ? null : prev.last_test_model ?? null,
    last_test_error: configChanged ? null : prev.last_test_error ?? null,
  };

  await query(
    `INSERT INTO system_settings (key, value_json, updated_by, updated_at)
     VALUES ('ai_provider', $1::jsonb, $2, now())
     ON CONFLICT (key) DO UPDATE
       SET value_json = EXCLUDED.value_json,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
    [JSON.stringify(nextJson), updatedBy]
  );

  return getEffectiveAiConfig();
}

export async function recordAiTestStatus(
  result: { ok: boolean; latency_ms: number; used_model: string; error?: string },
  updatedBy: number
): Promise<void> {
  const existingRes = await query<{ value_json: AiProviderStoredJson }>(
    `SELECT value_json FROM system_settings WHERE key = 'ai_provider' LIMIT 1`
  );
  const prev = existingRes.rows[0]?.value_json ?? {};
  const nextJson: AiProviderStoredJson = {
    ...prev,
    last_test_ok: result.ok,
    last_test_at: new Date().toISOString(),
    last_test_latency_ms: result.latency_ms,
    last_test_model: result.used_model,
    last_test_error: result.ok ? null : (result.error || "").slice(0, 200),
  };
  await query(
    `INSERT INTO system_settings (key, value_json, updated_by, updated_at)
     VALUES ('ai_provider', $1::jsonb, $2, now())
     ON CONFLICT (key) DO UPDATE
       SET value_json = EXCLUDED.value_json,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
    [JSON.stringify(nextJson), updatedBy]
  );
}

function buildChatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  if (trimmed.endsWith("/v1")) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

function formatFetchError(err: unknown): string {
  if (!(err instanceof Error)) return "网络请求失败";
  const cause = (err as Error & { cause?: { code?: string; message?: string } }).cause;
  const code = cause?.code || "";
  if (code === "UNABLE_TO_GET_ISSUER_CERT_LOCALLY" || code === "SELF_SIGNED_CERT_IN_CHAIN") {
    return `${code}（本地网络存在企业代理/SSL 中间人证书，如 Zscaler，请配置 NODE_EXTRA_CA_CERTS 或切直连网络）`;
  }
  if (code) {
    return `${err.message}: ${code}`;
  }
  if (cause?.message && cause.message !== err.message) {
    return `${err.message}: ${cause.message}`;
  }
  return err.message;
}

export async function testAiConnectivity(override?: {
  base_url?: string;
  model?: string;
  api_key?: string;
}): Promise<{ ok: boolean; latency_ms: number; model_reply?: string; error?: string; used_model: string }> {
  const current = await getEffectiveAiConfig();
  const baseUrl = (override?.base_url || current.base_url || "").trim();
  const model = (override?.model || current.model || "").trim();
  const apiKey = (override?.api_key?.trim() || current.api_key || "").trim();

  if (!baseUrl || !model || !apiKey) {
    return {
      ok: false,
      latency_ms: 0,
      error: "AI 配置不完整（请填写 Base URL、模型名与 API Key）",
      used_model: model,
    };
  }

  const endpoint = buildChatCompletionsUrl(baseUrl);
  const start = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 32,
        messages: [
          { role: "system", content: "You are a connectivity test endpoint. Reply with OK only." },
          { role: "user", content: "Reply OK" },
        ],
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    const latency = Date.now() - start;
    const text = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        latency_ms: latency,
        error: `HTTP ${res.status}: ${text.slice(0, 240)}`,
        used_model: model,
      };
    }

    const parsed = JSON.parse(text) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const reply = parsed.choices?.[0]?.message?.content?.trim() || "(empty)";
    return { ok: true, latency_ms: latency, model_reply: reply, used_model: model };
  } catch (err) {
    return {
      ok: false,
      latency_ms: Date.now() - start,
      error: formatFetchError(err),
      used_model: model,
    };
  }
}

export interface SemanticJudgeCandidate {
  id: number;
  short_code: string;
  stem: string;
  options_summary: string;
}

export interface SemanticJudgment {
  id: number;
  verdict: "duplicate" | "variant" | "distinct";
  reason: string;
}

export async function runSemanticDedupJudge(
  targetStem: string,
  targetOptionsSummary: string,
  candidates: SemanticJudgeCandidate[]
): Promise<{
  ai_used: boolean;
  ai_model: string | null;
  fallback_reason: string | null;
  judgments: Map<number, SemanticJudgment>;
}> {
  const judgments = new Map<number, SemanticJudgment>();
  if (candidates.length === 0) {
    return { ai_used: false, ai_model: null, fallback_reason: null, judgments };
  }

  const cfg = await getEffectiveAiConfig();
  if (!cfg.enabled || !cfg.api_key || !cfg.base_url || !cfg.model) {
    return {
      ai_used: false,
      ai_model: null,
      fallback_reason: "未启用或未配置 AI 模型，已自动降级为纯词法查重",
      judgments,
    };
  }

  const endpoint = buildChatCompletionsUrl(cfg.base_url);
  const candidateBlock = candidates
    .map(
      (c, idx) =>
        `${idx + 1}. [ID=${c.id} | ${c.short_code}] 题干：${c.stem}${c.options_summary ? ` | 选项：${c.options_summary}` : ""}`
    )
    .join("\n");

  const systemPrompt = `你是西门子工业自动化认证题库查重判官。给定「待录入新题」（含题干与已填选项）与若干「已有候选旧题」（含题干与选项），请**同时综合比对题干与选项**，逐一判断每道候选旧题与新题的关系：
- "duplicate"：核心考点与考查内容本质相同，属于重复题，不应重复入库。特别注意：即使题干换了措辞、语序，或做了**中英文改写/互译**，只要核心问法与选项实质高度一致，必须判为 "duplicate" 并在理由中点明。
- "variant"：考查同一核心知识点但换了问法、参数、场景，或**题干相似但选项设置/正误角度实质不同**，适合保留作为变式参考（并在理由中说明差异点）。
- "distinct"：考查不同知识点，或仅因共有产品型号/通用术语导致字面相似（例如题干句式相近但选项完全无关）。

严格只输出合法 JSON 对象，不要包含 Markdown 代码块或多余解释，格式如下：
{"results":[{"id":123,"verdict":"duplicate|variant|distinct","reason":"不超过35字的中文理由"}]}`;

  const userPrompt = `【待录入新题】\n题干：${targetStem}\n${targetOptionsSummary ? `选项：${targetOptionsSummary}\n` : ""}\n【已有候选旧题】\n${candidateBlock}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.api_key}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      const errText = await res.text();
      return {
        ai_used: false,
        ai_model: cfg.model,
        fallback_reason: `AI 接口返回 HTTP ${res.status}，已自动降级为纯词法查重（${errText.slice(0, 80)}）`,
        judgments,
      };
    }

    const body = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = body.choices?.[0]?.message?.content?.trim() || "";
    const jsonText = rawContent
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
    const parsed = JSON.parse(jsonText) as {
      results?: Array<{ id: number; verdict: string; reason: string }>;
    };

    for (const item of parsed.results ?? []) {
      const verdict =
        item.verdict === "duplicate" || item.verdict === "variant" || item.verdict === "distinct"
          ? item.verdict
          : "distinct";
      judgments.set(Number(item.id), {
        id: Number(item.id),
        verdict,
        reason: String(item.reason || "").slice(0, 120),
      });
    }

    return {
      ai_used: true,
      ai_model: cfg.model,
      fallback_reason: null,
      judgments,
    };
  } catch (err) {
    return {
      ai_used: false,
      ai_model: cfg.model,
      fallback_reason: `AI 调用异常（${formatFetchError(err)}），已自动降级为纯词法查重`,
      judgments,
    };
  }
}
