import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { hasAnyPermission } from "@/lib/permissions";
import { normalizeStem } from "@/lib/normalize";
import { findBlockedMatches } from "@/lib/blocked-check";
import { runSemanticDedupJudge } from "@/lib/ai";

const dedupSchema = z.object({
  stem: z.string().trim().min(2, "题干过短，至少 2 个字符"),
  subject_id: z.number().int().positive().nullable().optional(),
  topic_id: z.number().int().positive().nullable().optional(),
  options_summary: z.string().optional().default(""),
  options_texts: z.array(z.string()).optional().default([]),
  exclude_question_id: z.number().int().positive().optional(),
  use_ai: z.boolean().optional().default(true),
});

/** 自动触发 AI 判官的词法阈值（题干或选项任一达到 50% 即建议升级 AI 复核） */
const AUTO_AI_THRESHOLD = 0.5;
/** 启用选项路词法召回的最小有效归一化字符数，避免短数字选项误报 */
const MIN_OPTION_SIG_LEN = 12;

function buildSortedOptionSig(texts: string[]): string {
  const cleaned = texts
    .map((t) => t.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ""))
    .filter(Boolean)
    .sort();
  return cleaned.join("");
}

export async function POST(req: NextRequest) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (!hasAnyPermission(auth.user, ["question:create_own", "question:edit_any", "question:import"])) {
    return NextResponse.json({ error: "当前角色无权使用题库查重接口" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const parsed = dedupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const norm = normalizeStem(d.stem);
    const optionSig = buildSortedOptionSig(d.options_texts);
    const hasOptionSig = optionSig.length >= MIN_OPTION_SIG_LEN;

    if (norm.length < 2 && !hasOptionSig) {
      return NextResponse.json({
        ai_used: false,
        ai_model: null,
        fallback_reason: null,
        max_lexical_score: 0,
        max_option_score: 0,
        trigger_ai_recommended: false,
        candidates: [],
        blocked_hits: [],
      });
    }

    // Level 1: 双路词法召回 Top 15
    // 路 1：题干 pg_trgm（>= 0.16）；
    // 路 2：选项排序合并文本 pg_trgm（>= 0.35，专治“题干换表达/改英文但选项相同或乱序相同”）
    const params: unknown[] = [norm, optionSig, hasOptionSig];
    let excludeClause = "";
    if (d.exclude_question_id) {
      params.push(d.exclude_question_id);
      excludeClause = `AND q.id <> $${params.length}`;
    }

    let subjectBoost = "0";
    if (d.subject_id) {
      params.push(d.subject_id);
      subjectBoost = `CASE WHEN q.subject_id = $${params.length} THEN 0.08 ELSE 0 END`;
    }

    let topicBoost = "0";
    if (d.topic_id) {
      params.push(d.topic_id);
      topicBoost = `CASE WHEN q.topic_id = $${params.length} THEN 0.04 ELSE 0 END`;
    }

    const res = await query<{
      id: string;
      short_code: string;
      subject_id: string;
      subject_name: string;
      topic_id: string;
      topic_name: string;
      question_type: string;
      difficulty: string;
      review_status: string;
      stem: string;
      mutex_group_id: string | null;
      mutex_group_name: string | null;
      lexical_score: number;
      option_score: number;
      options_summary: string;
    }>(
      `WITH base AS (
         SELECT q.id, q.short_code, q.subject_id, s.name AS subject_name,
                q.topic_id, t.name AS topic_name, q.question_type, q.difficulty,
                q.review_status, q.stem, q.mutex_group_id, mg.name AS mutex_group_name,
                similarity(q.normalized_stem, $1)::float8 AS lexical_score,
                CASE
                  WHEN $3::boolean THEN COALESCE((
                    SELECT similarity(
                      string_agg(
                        regexp_replace(lower(o.option_text), '[^a-z0-9\\u4e00-\\u9fa5]+', '', 'g'),
                        '' ORDER BY regexp_replace(lower(o.option_text), '[^a-z0-9\\u4e00-\\u9fa5]+', '', 'g')
                      ),
                      $2
                    )::float8
                    FROM question_options o
                    WHERE o.question_id = q.id AND trim(o.option_text) <> ''
                    HAVING length(
                      string_agg(regexp_replace(lower(o.option_text), '[^a-z0-9\\u4e00-\\u9fa5]+', '', 'g'), '')
                    ) >= ${MIN_OPTION_SIG_LEN}
                  ), 0)
                  ELSE 0
                END AS option_score,
                (${subjectBoost} + ${topicBoost})::float8 AS boost,
                COALESCE((
                  SELECT string_agg(o.option_label || ':' || left(o.option_text, 60), ' / ' ORDER BY o.sort_order)
                  FROM question_options o WHERE o.question_id = q.id
                ), '') AS options_summary
         FROM questions q
         JOIN subjects s ON s.id = q.subject_id
         JOIN topics t ON t.id = q.topic_id
         LEFT JOIN mutex_groups mg ON mg.id = q.mutex_group_id
         WHERE q.review_status <> 'retired'
           ${excludeClause}
           AND (
             q.normalized_stem = $1
             OR similarity(q.normalized_stem, $1) >= 0.16
             OR $3::boolean
           )
       )
       SELECT id, short_code, subject_id, subject_name, topic_id, topic_name,
              question_type, difficulty, review_status, stem, mutex_group_id,
              mutex_group_name, lexical_score, option_score, options_summary
       FROM base
       WHERE lexical_score >= 0.16
          OR ($3::boolean AND option_score >= 0.35)
       ORDER BY (GREATEST(lexical_score, option_score) + boost) DESC
       LIMIT 15`,
      params
    );

    const rows = res.rows.map((r) => ({
      id: Number(r.id),
      short_code: r.short_code,
      subject_id: Number(r.subject_id),
      subject_name: r.subject_name,
      topic_id: Number(r.topic_id),
      topic_name: r.topic_name,
      question_type: r.question_type,
      difficulty: r.difficulty,
      review_status: r.review_status,
      stem: r.stem,
      mutex_group_id: r.mutex_group_id ? Number(r.mutex_group_id) : null,
      mutex_group_name: r.mutex_group_name,
      lexical_score: Number(r.lexical_score.toFixed(4)),
      option_score: Number(r.option_score.toFixed(4)),
      options_summary: r.options_summary,
    }));

    const maxLexicalScore = rows.reduce((m, r) => Math.max(m, r.lexical_score), 0);
    const maxOptionScore = rows.reduce((m, r) => Math.max(m, r.option_score), 0);
    const triggerAiRecommended =
      maxLexicalScore >= AUTO_AI_THRESHOLD || maxOptionScore >= AUTO_AI_THRESHOLD;

    const blockedHits = await findBlockedMatches(norm, {
      minSimilarity: 0.65,
      excludeQuestionId: d.exclude_question_id,
    });

    if (rows.length === 0 || !d.use_ai) {
      return NextResponse.json({
        ai_used: false,
        ai_model: null,
        fallback_reason: d.use_ai ? null : "已选择纯词法查重",
        max_lexical_score: maxLexicalScore,
        max_option_score: maxOptionScore,
        trigger_ai_recommended: triggerAiRecommended,
        candidates: rows.map((r) => ({
          ...r,
          ai_verdict: null as "duplicate" | "variant" | "distinct" | null,
          ai_reason: "",
        })),
        blocked_hits: blockedHits,
      });
    }

    // Level 2: AI 语义判官（失败或未配置自动降级纯词法）
    const aiOut = await runSemanticDedupJudge(
      d.stem,
      d.options_summary,
      rows.map((r) => ({
        id: r.id,
        short_code: r.short_code,
        stem: r.stem,
        options_summary: r.options_summary,
      }))
    );

    const verdictRank = { duplicate: 0, variant: 1, distinct: 2 };
    const enriched = rows
      .map((r) => {
        const j = aiOut.judgments.get(r.id);
        return {
          ...r,
          ai_verdict: j?.verdict ?? null,
          ai_reason: j?.reason ?? "",
        };
      })
      .sort((a, b) => {
        if (aiOut.ai_used) {
          const ra = a.ai_verdict ? verdictRank[a.ai_verdict] : 3;
          const rb = b.ai_verdict ? verdictRank[b.ai_verdict] : 3;
          if (ra !== rb) return ra - rb;
        }
        return (
          Math.max(b.lexical_score, b.option_score) -
          Math.max(a.lexical_score, a.option_score)
        );
      });

    return NextResponse.json({
      ai_used: aiOut.ai_used,
      ai_model: aiOut.ai_model,
      fallback_reason: aiOut.fallback_reason,
      max_lexical_score: maxLexicalScore,
      max_option_score: maxOptionScore,
      trigger_ai_recommended: triggerAiRecommended,
      candidates: enriched,
      blocked_hits: blockedHits,
    });
  } catch (err) {
    console.error("Dedup error:", err);
    return NextResponse.json({ error: "查重服务异常" }, { status: 500 });
  }
}
